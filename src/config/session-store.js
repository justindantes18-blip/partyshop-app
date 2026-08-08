const session = require("express-session");
const MySQLStoreFactory =
  require("express-mysql-session");

const {
  SESSION_MAX_AGE
} = require("./session");

const {
  logServerError
} = require("../utils/shared/logger");

const MySQLStore =
  MySQLStoreFactory(session);

const sessionStore = new MySQLStore({
  host:
    process.env.DB_HOST ||
    "127.0.0.1",

  port: Number(
    process.env.DB_PORT || 3306
  ),

  user:
    process.env.DB_USER ||
    "root",

  password:
    process.env.DB_PASSWORD ||
    "",

  database:
    process.env.DB_NAME ||
    "partyshop_db",

  clearExpired: true,

  checkExpirationInterval:
    15 * 60 * 1000,

  expiration: SESSION_MAX_AGE,

  createDatabaseTable: true,

  schema: {
    tableName: "user_sessions",

    columnNames: {
      session_id: "session_id",
      expires: "expires",
      data: "data"
    }
  }
});

sessionStore
  .onReady()
  .then(() => {
    console.log(
      "MySQL session store is ready."
    );
  })
  .catch((error) => {
    logServerError(
      "initialize session store",
      error
    );
  });

module.exports = {
  sessionStore
};