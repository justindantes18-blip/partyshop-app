const db = require("../../db");

const {
  logServerError
} = require("../utils/shared/logger");

const postCommitCallbacks = new WeakMap();

function runAfterTransactionCommit(connection, callback) {
  if (!connection || typeof callback !== "function") return false;
  const callbacks = postCommitCallbacks.get(connection);
  if (!callbacks) return false;
  callbacks.push(callback);
  return true;
}

function connectionQuery(connection, sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (error, rows) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(rows);
    });
  });
}

function normalizeAdvisoryLocks(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map(value => String(value || "").trim())
    .filter(value => value && value.length <= 64))]
    .sort((left, right) => left.localeCompare(right));
}

async function withDbTransaction(work, {
  advisoryLocks = [],
  advisoryLockTimeoutSeconds = 5
} = {}) {
  const connection = await new Promise(
    (resolve, reject) => {
      db.getConnection((error, conn) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(conn);
      });
    }
  );

  const lockNames = normalizeAdvisoryLocks(advisoryLocks);
  const acquiredLocks = [];
  let destroyConnection = false;
  let result;
  let committedCallbacks = [];
  postCommitCallbacks.set(connection, []);

  try {
    await new Promise((resolve, reject) => {
      connection.beginTransaction((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    for (const lockName of lockNames) {
      const rows = await connectionQuery(
        connection,
        "SELECT GET_LOCK(?, ?) AS acquired",
        [lockName, Math.max(0, Math.min(10, Number(advisoryLockTimeoutSeconds) || 0))]
      );
      if (Number(rows?.[0]?.acquired) !== 1) {
        throw Object.assign(
          new Error("Catalog configuration is being updated. Please try again."),
          { statusCode: 409, code: "CATALOG_MUTATION_BUSY" }
        );
      }
      acquiredLocks.push(lockName);
    }

    result = await work(connection);

    await new Promise((resolve, reject) => {
      connection.commit((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    committedCallbacks = [...(postCommitCallbacks.get(connection) || [])];
    postCommitCallbacks.delete(connection);
  } catch (error) {
    postCommitCallbacks.delete(connection);
    await new Promise((resolve) => {
      connection.rollback(() => resolve());
    });

    throw error;
  } finally {
    postCommitCallbacks.delete(connection);
    for (const lockName of [...acquiredLocks].reverse()) {
      try {
        const rows = await connectionQuery(
          connection,
          "SELECT RELEASE_LOCK(?) AS released",
          [lockName]
        );
        if (Number(rows?.[0]?.released) !== 1) destroyConnection = true;
      } catch (_error) {
        destroyConnection = true;
      }
    }
    if (destroyConnection && typeof connection.destroy === "function") {
      connection.destroy();
    } else {
      connection.release();
    }
  }

  // Publishing may perform network I/O or acquire another pooled connection.
  // Release transaction resources first; callback failure cannot undo a commit.
  for (const callback of committedCallbacks) {
    try { await callback(); }
    catch (error) { logServerError("run post-commit action", error); }
  }
  return result;
}

module.exports = {
  normalizeAdvisoryLocks,
  runAfterTransactionCommit,
  withDbTransaction
};
