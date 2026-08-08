const db = require("../../../db");

const {
  logServerError
} = require("../../utils/shared/logger");

function logAdminActivity({
  admin_id = null,
  admin_name = "Admin",
  action_type,
  module,
  target_id = null,
  target_name = "",
  details = ""
}) {
  db.query(
    `INSERT INTO admin_activity_logs
     (
       admin_id,
       admin_name,
       action_type,
       module,
       target_id,
       target_name,
       details
     )
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      admin_id,
      admin_name,
      action_type,
      module,
      target_id,
      target_name,
      details
    ],
    (error) => {
      if (error) {
        logServerError(
          "write admin activity log",
          error
        );
      }
    }
  );
}

module.exports = {
  logAdminActivity
};