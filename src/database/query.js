const db = require("../../db");

function dbQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (error, rows) => {
      if (error) {
        reject(error);
        return;
      }

      resolve(rows);
    });
  });
}

function transactionQuery(
  connection,
  sql,
  params = []
) {
  return new Promise((resolve, reject) => {
    connection.query(
      sql,
      params,
      (error, rows) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(rows);
      }
    );
  });
}

module.exports = {
  dbQuery,
  transactionQuery
};