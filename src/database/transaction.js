const db = require("../../db");

async function withDbTransaction(work) {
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

    const result = await work(connection);

    await new Promise((resolve, reject) => {
      connection.commit((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    return result;
  } catch (error) {
    await new Promise((resolve) => {
      connection.rollback(() => resolve());
    });

    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  withDbTransaction
};