const db = require("../../../db");

function createNotification(
  {
    user_role,
    user_id = null,
    title,
    message = null,
    type = "system",
    ref_id = null
  },
  connection = null
) {
  return new Promise(
    (resolve, reject) => {
      (connection || db).query(
        `INSERT INTO notifications
         (
           user_role,
           user_id,
           title,
           message,
           type,
           ref_id,
           is_read
         )
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        [
          user_role,
          user_id,
          title,
          message,
          type,
          ref_id
        ],
        (error, result) => {
          if (error) {
            reject(error);
            return;
          }

          resolve(result);
        }
      );
    }
  );
}

module.exports = {
  createNotification
};