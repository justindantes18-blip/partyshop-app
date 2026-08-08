const session = require("express-session");

const {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE
} = require("../config/session");

const {
  sessionStore
} = require("../config/session-store");

if (!process.env.SESSION_SECRET) {
  throw new Error(
    "SESSION_SECRET is missing from .env"
  );
}

const sessionMiddleware = session({
  name: SESSION_COOKIE_NAME,
  secret: process.env.SESSION_SECRET,
  store: sessionStore,

  resave: false,
  saveUninitialized: false,
  rolling: true,

  cookie: {
    httpOnly: true,
    sameSite: "lax",

    secure:
      process.env.NODE_ENV ===
      "production",

    maxAge: SESSION_MAX_AGE,
    path: "/"
  }
});

module.exports = {
  sessionMiddleware
};