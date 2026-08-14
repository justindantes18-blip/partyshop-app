const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");

const {
  VALID_ACCOUNT_ROLES
} = require("../../config/roles");

const {
  SESSION_COOKIE_NAME
} = require("../../config/session");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  safeSessionUser,
  destroyCurrentSession,
  requireAuth,
  requireSelf
} = require("../../middleware/auth");

const {
  createBoundedRequestLimiter,
  requestIpKey
} = require("../../middleware/rate-limit");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  normalizeAuthEmail,
  isValidAuthEmail,
  normalizeAuthFullName,
  isValidAuthFullName,
  isValidNewAuthPassword,
  isUsableBcryptHash,
  createAuthActionError
} = require("../../utils/shared/auth-validation");

const authEntryRoutes =
  express.Router();

const authPasswordRoutes =
  express.Router();

const AUTH_BCRYPT_COST = 10;

const AUTH_RATE_LIMIT_WINDOW_MS =
  15 * 60 * 1000;

const LOGIN_INVALID_CREDENTIALS_MESSAGE =
  "Invalid email or password";

const LOGIN_DUMMY_PASSWORD_HASH =
  bcrypt.hashSync(
    "PartyShop login timing placeholder",
    AUTH_BCRYPT_COST
  );

const loginIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      AUTH_RATE_LIMIT_WINDOW_MS,

    maxRequests: 15,

    keyForRequest: (req) =>
      `login-ip:${requestIpKey(req)}`,

    message:
      "Too many sign-in attempts. Please try again later."
  });

const loginEmailLimiter =
  createBoundedRequestLimiter({
    windowMs:
      AUTH_RATE_LIMIT_WINDOW_MS,

    maxRequests: 10,

    keyForRequest: (req) => {
      const email =
        normalizeAuthEmail(
          req.body?.email
        );

      if (!email) {
        return "";
      }

      const fingerprint = crypto
        .createHash("sha256")
        .update(email)
        .digest("hex");

      return (
        `login-email:${fingerprint}`
      );
    },

    message:
      "Too many sign-in attempts. Please try again later."
  });

const signupIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      60 * 60 * 1000,

    maxRequests: 5,

    keyForRequest: (req) =>
      `signup-ip:${requestIpKey(req)}`,

    message:
      "Too many account creation attempts. Please try again later."
  });

const changePasswordIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      AUTH_RATE_LIMIT_WINDOW_MS,

    maxRequests: 10,

    keyForRequest: (req) =>
      `change-password-ip:${requestIpKey(
        req
      )}`,

    message:
      "Too many password change attempts. Please try again later."
  });

const changePasswordUserLimiter =
  createBoundedRequestLimiter({
    windowMs:
      AUTH_RATE_LIMIT_WINDOW_MS,

    maxRequests: 5,

    keyForRequest: (req) => {
      const userId = Number(
        req.authUser?.id || 0
      );

      return userId > 0
        ? `change-password-user:${userId}`
        : "";
    },

    message:
      "Too many password change attempts. Please try again later."
  });

authEntryRoutes.post(
  "/signup",
  signupIpLimiter,
  async (req, res) => {
    const fullName =
      normalizeAuthFullName(
        req.body?.full_name
      );

    const email =
      normalizeAuthEmail(
        req.body?.email
      );

    const password =
      req.body?.password;

    if (
      !isValidAuthFullName(fullName)
    ) {
      return res.status(400).json({
        message:
          "Enter a valid full name."
      });
    }

    if (!isValidAuthEmail(email)) {
      return res.status(400).json({
        message:
          "Enter a valid email address."
      });
    }

    if (
      !isValidNewAuthPassword(
        password
      )
    ) {
      return res.status(400).json({
        message:
          "Password must be between 8 and 128 characters and contain at least one non-whitespace character."
      });
    }

    try {
      const existingUsers =
        await dbQuery(
          `SELECT id
           FROM users
           WHERE LOWER(email) = ?
           LIMIT 1`,
          [email]
        );

      if (existingUsers.length) {
        return res.status(409).json({
          message:
            "Email already exists."
        });
      }

      const hashedPassword =
        await bcrypt.hash(
          password,
          AUTH_BCRYPT_COST
        );

      await dbQuery(
        `INSERT INTO users
         (
           full_name,
           email,
           password,
           role,
           status
         )
         VALUES
         (
           ?,
           ?,
           ?,
           'customer',
           'active'
         )`,
        [
          fullName,
          email,
          hashedPassword
        ]
      );

      return res.json({
        message: "Signup successful"
      });
    } catch (error) {
      if (
        error?.code ===
        "ER_DUP_ENTRY"
      ) {
        return res.status(409).json({
          message:
            "Email already exists."
        });
      }

      logServerError(
        "create customer account",
        error
      );

      return res.status(500).json({
        message:
          "Unable to create the account right now."
      });
    }
  }
);

authEntryRoutes.post(
  "/login",
  loginIpLimiter,
  loginEmailLimiter,
  async (req, res) => {
    const email =
      normalizeAuthEmail(
        req.body?.email
      );

    const password =
      req.body?.password;

    const passwordInputValid =
      typeof password === "string" &&
      password.length > 0 &&
      password.length <= 128;

    let user = null;

    try {
      if (isValidAuthEmail(email)) {
        const results =
          await dbQuery(
            `SELECT
               id,
               full_name,
               email,
               phone,
               address,
               profile_image,
               password,
               role,
               status
             FROM users
             WHERE LOWER(email) = ?
             LIMIT 1`,
            [email]
          );

        user = results[0] || null;
      }
    } catch (error) {
      logServerError(
        "load login account",
        error
      );

      return res.status(500).json({
        message:
          "Unable to sign in right now."
      });
    }

    const role = String(
      user?.role || ""
    )
      .trim()
      .toLowerCase();

    const status = String(
      user?.status || ""
    )
      .trim()
      .toLowerCase();

    const accountEligible =
      Boolean(user) &&
      status === "active" &&
      VALID_ACCOUNT_ROLES.has(role);

    const storedHashUsable =
      isUsableBcryptHash(
        user?.password
      );

    const comparisonHash =
      accountEligible &&
      storedHashUsable &&
      passwordInputValid
        ? user.password
        : LOGIN_DUMMY_PASSWORD_HASH;

    let passwordMatches = false;

    try {
      passwordMatches =
        await bcrypt.compare(
          passwordInputValid
            ? password
            : "",
          comparisonHash
        );
    } catch (error) {
      logServerError(
        "verify login password",
        error
      );
    }

    if (
      !isValidAuthEmail(email) ||
      !passwordInputValid ||
      !accountEligible ||
      !storedHashUsable ||
      !passwordMatches
    ) {
      return res.status(401).json({
        message:
          LOGIN_INVALID_CREDENTIALS_MESSAGE
      });
    }

    const sessionUser =
      safeSessionUser({
        ...user,
        role
      });

    req.session.regenerate(
      (regenerateError) => {
        if (regenerateError) {
          logServerError(
            "regenerate login session",
            regenerateError
          );

          return res
            .status(500)
            .json({
              message:
                "Unable to create a secure login session."
            });
        }

        req.session.user =
          sessionUser;

        req.session.save(
          (saveError) => {
            if (saveError) {
              logServerError(
                "save login session",
                saveError
              );

              return res
                .status(500)
                .json({
                  message:
                    "Unable to save the login session."
                });
            }

            return res.json({
              message:
                "Login successful",

              user: sessionUser
            });
          }
        );
      }
    );
  }
);

authEntryRoutes.get(
  "/auth/me",
  requireAuth,
  (req, res) => {
    return res.json({
      authenticated: true,
      user: req.authUser
    });
  }
);

authEntryRoutes.post(
  "/logout",
  (req, res) => {
    if (!req.session) {
      res.clearCookie(
        SESSION_COOKIE_NAME,
        {
          httpOnly: true,
          sameSite: "lax",

          secure:
            process.env.NODE_ENV ===
            "production",

          path: "/"
        }
      );

      return res.json({
        message:
          "Logged out successfully."
      });
    }

    req.session.destroy((error) => {
      if (error) {
        logServerError(
          "destroy logout session",
          error
        );

        return res
          .status(500)
          .json({
            message:
              "Unable to log out."
          });
      }

      res.clearCookie(
        SESSION_COOKIE_NAME,
        {
          httpOnly: true,
          sameSite: "lax",

          secure:
            process.env.NODE_ENV ===
            "production",

          path: "/"
        }
      );

      return res.json({
        message:
          "Logged out successfully."
      });
    });
  }
);

authPasswordRoutes.put(
  [
    "/change-password",
    "/change-password/:id"
  ],
  requireAuth,
  (req, res, next) => {
    if (req.params.id === undefined) {
      req.params.id = String(
        req.authUser.id
      );
    }

    next();
  },
  requireSelf,
  changePasswordIpLimiter,
  changePasswordUserLimiter,
  async (req, res) => {
    const id = Number(
      req.authUser.id
    );

    const currentPassword =
      req.body?.currentPassword;

    const newPassword =
      req.body?.newPassword;

    const confirmPassword =
      req.body?.confirmPassword;

    if (
      typeof currentPassword !==
        "string" ||
      typeof newPassword !==
        "string" ||
      typeof confirmPassword !==
        "string" ||
      !currentPassword ||
      !newPassword ||
      !confirmPassword
    ) {
      return res.status(400).json({
        message:
          "All password fields are required."
      });
    }

    if (
      currentPassword.length > 128
    ) {
      return res.status(400).json({
        message:
          "Current password is incorrect."
      });
    }

    if (
      !isValidNewAuthPassword(
        newPassword
      )
    ) {
      return res.status(400).json({
        message:
          "Password must be between 8 and 128 characters and contain at least one non-whitespace character."
      });
    }

    if (
      newPassword !== confirmPassword
    ) {
      return res.status(400).json({
        message:
          "New passwords do not match."
      });
    }

    if (
      newPassword === currentPassword
    ) {
      return res.status(400).json({
        message:
          "Choose a password different from your current password."
      });
    }

    try {
      await withDbTransaction(
        async (connection) => {
          const users =
            await transactionQuery(
              connection,
              `SELECT
                 id,
                 email,
                 password,
                 role,
                 status
               FROM users
               WHERE id = ?
               LIMIT 1
               FOR UPDATE`,
              [id]
            );

          const user = users[0];

          const role = String(
            user?.role || ""
          )
            .trim()
            .toLowerCase();

          const status = String(
            user?.status || ""
          )
            .trim()
            .toLowerCase();

          if (
            !user ||
            status !== "active" ||
            !VALID_ACCOUNT_ROLES.has(
              role
            )
          ) {
            throw createAuthActionError(
              403,
              "Account access is unavailable."
            );
          }

          let currentPasswordMatches =
            false;

          try {
            currentPasswordMatches =
              await bcrypt.compare(
                currentPassword,

                isUsableBcryptHash(
                  user.password
                )
                  ? user.password
                  : LOGIN_DUMMY_PASSWORD_HASH
              );
          } catch {
            currentPasswordMatches =
              false;
          }

          if (
            !currentPasswordMatches ||
            !isUsableBcryptHash(
              user.password
            )
          ) {
            throw createAuthActionError(
              400,
              "Current password is incorrect."
            );
          }

          const hashedPassword =
            await bcrypt.hash(
              newPassword,
              AUTH_BCRYPT_COST
            );

          const updateResult =
            await transactionQuery(
              connection,

              `UPDATE users
               SET password = ?
               WHERE id = ?`,

              [
                hashedPassword,
                id
              ]
            );

          if (
            Number(
              updateResult
                ?.affectedRows || 0
            ) !== 1
          ) {
            throw new Error(
              "Password update did not complete."
            );
          }

          await transactionQuery(
            connection,

            `DELETE FROM password_resets
             WHERE LOWER(email) =
                   LOWER(?)`,

            [user.email]
          );

          await transactionQuery(
            connection,

            `DELETE FROM user_sessions
             WHERE JSON_VALID(data)
               AND CAST(
                 JSON_UNQUOTE(
                   JSON_EXTRACT(
                     data,
                     '$.user.id'
                   )
                 )
                 AS UNSIGNED
               ) = ?`,

            [id]
          );
        }
      );

      await destroyCurrentSession(
        req,
        res
      );

      return res.json({
        message:
          "Password updated successfully. Please sign in again."
      });
    } catch (error) {
      if (
        error?.isPublicAuthError
      ) {
        return res
          .status(error.statusCode)
          .json({
            message: error.message
          });
      }

      logServerError(
        "change account password",
        error
      );

      return res.status(500).json({
        message:
          "Unable to update the password right now."
      });
    }
  }
);

module.exports = {
  authEntryRoutes,
  authPasswordRoutes
};
