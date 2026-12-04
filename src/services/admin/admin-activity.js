const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

function normalizeActivityEntry({
  admin_id = null,
  admin_name = "Admin",
  action_type = "",
  module = "",
  target_id = null,
  target_name = "",
  details = ""
} = {}) {
  const numericActorId = Number(admin_id);
  const numericTargetId = Number(target_id);
  return {
    admin_id: Number.isSafeInteger(numericActorId) && numericActorId > 0 ? numericActorId : null,
    admin_name: String(admin_name || "System").trim().slice(0, 150) || "System",
    action_type: String(action_type || "").trim().slice(0, 80),
    module: String(module || "").trim().slice(0, 80),
    target_id: Number.isSafeInteger(numericTargetId) && numericTargetId > 0 ? numericTargetId : null,
    target_name: String(target_name || "").trim().slice(0, 150),
    details: String(details || "").trim()
  };
}

/** Persist an audit log entry, optionally inside an existing DB transaction. */
async function recordAdminActivity(entry = {}, connection = null) {
  const row = normalizeActivityEntry(entry);
  const sql = `INSERT INTO admin_activity_logs
     (
       admin_id,
       admin_name,
       action_type,
       module,
       target_id,
       target_name,
       details
     )
     VALUES (?, ?, ?, ?, ?, ?, ?)`;
  const params = [
    row.admin_id,
    row.admin_name,
    row.action_type,
    row.module,
    row.target_id,
    row.target_name,
    row.details
  ];
  if (connection) {
    return transactionQuery(connection, sql, params);
  }
  return dbQuery(sql, params);
}

function logAdminActivity(entry = {}) {
  recordAdminActivity(entry).catch(error => {
    logServerError("write admin activity log", error);
  });
}

module.exports = {
  logAdminActivity,
  recordAdminActivity
};
