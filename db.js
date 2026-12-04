const mysql = require("mysql2");

const pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database:
    process.env.DB_NAME ||
    "partyshop_db",

  /*
   * Treat MySQL DATETIME and TIMESTAMP
   * values as UTC when converting between
   * MySQL and JavaScript.
   */
  timezone: "Z",

  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,

  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  connectTimeout: 10000
});

pool.on(
  "connection",
  connection => {
    connection.query(
      "SET time_zone = '+00:00'",
      error => {
        if (error) {
          console.error(
            "Unable to set database timezone:",
            error.code ||
            error.name ||
            "UNKNOWN_ERROR"
          );
        }
      }
    );
  }
);

/*
 * Verify that the database is reachable when
 * the application starts.
 */
pool.ready = new Promise((resolve, reject) => pool.getConnection(
  (error, connection) => {
    if (error) {
      console.error(
        "Database connection failed:",
        error.code || "UNKNOWN_ERROR"
      );

      reject(error);
      return;
    }

    connection.query(
      `
        SELECT
          @@session.time_zone
            AS session_time_zone,

          UTC_TIMESTAMP()
            AS utc_now,

          NOW()
            AS session_now
      `,
      (timezoneError, rows) => {
        if (!timezoneError && rows?.[0]?.session_time_zone !== "+00:00") {
          timezoneError = Object.assign(new Error("Database UTC initialization failed."), {
            code: "DB_TIMEZONE_MISMATCH"
          });
        }
        if (timezoneError) {
          console.error(
            "Database timezone check failed:",
            timezoneError.code ||
            timezoneError.name ||
            "UNKNOWN_ERROR"
          );
          connection.destroy();
          reject(timezoneError);
          return;
        } else {
          console.log(
            "Database connected:",
            {
              sessionTimezone:
                rows?.[0]
                  ?.session_time_zone ||
                "unknown",

          utcMode:
            rows?.[0]?.utc_now instanceof Date &&
            rows?.[0]?.session_now instanceof Date &&
            rows[0].utc_now.getTime() ===
            rows[0].session_now.getTime()
            }
          );
        }

        connection.release();
        resolve();
      }
    );
  }
));
// Imports outside the server may only use the pool. The server awaits the
// original promise before listening; attach a handler immediately as well.
pool.ready.catch(() => {});

module.exports = pool;
