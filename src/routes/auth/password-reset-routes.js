const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { transporter } = require("../../services/auth/auth-mail-service");
const { createPasswordResetEmail } = require("../../services/auth/auth-email-templates");
const { getPublicAppUrl } = require("../../utils/auth/public-url");

const {
  VALID_ACCOUNT_ROLES
} = require("../../config/roles");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  destroyCurrentSession
} = require("../../middleware/auth");

const {
  createBoundedRequestLimiter,
  requestIpKey
} = require("../../middleware/rate-limit");

const {
  logServerError
} = require("../../utils/shared/logger");

const passwordResetRoutes =
  express.Router();

const PASSWORD_RESET_WINDOW_MS =
  15 * 60 * 1000;

const PASSWORD_RESET_PUBLIC_MESSAGE =
  "If an account exists for that email, a password reset link has been sent.";

const PASSWORD_RESET_INVALID_LINK_MESSAGE =
  "This reset link is invalid or has expired. Please request a new reset link.";

const PASSWORD_RESET_PASSWORD_MESSAGE =
  "Password must be between 8 and 128 characters and contain at least one non-whitespace character.";

function normalizePasswordResetEmail(
  value
) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function isValidPasswordResetEmail(
  email
) {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email
    )
  );
}

function isValidPasswordResetToken(
  token
) {
  return /^[a-f0-9]{64}$/i.test(
    String(token || "").trim()
  );
}

function hashPasswordResetToken(
  token
) {
  return crypto
    .createHash("sha256")
    .update(String(token || "").trim())
    .digest("hex");
}

function isPasswordResetTokenActive(
  expiresAt,
  now = Date.now()
) {
  const expiresAtMs = new Date(
    expiresAt
  ).getTime();
  const nowMs = Number(
    now instanceof Date
      ? now.getTime()
      : now
  );

  return (
    Number.isFinite(expiresAtMs) &&
    Number.isFinite(nowMs) &&
    expiresAtMs > nowMs
  );
}

function getPasswordResetBaseUrl(
  environment = process.env
) {
  return getPublicAppUrl(environment);
}

function buildPasswordResetLink(
  rawToken,
  environment = process.env
) {
  return (
    `${getPasswordResetBaseUrl(environment)}/reset-password.html` +
    `?token=${encodeURIComponent(rawToken)}`
  );
}

const forgotPasswordIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      PASSWORD_RESET_WINDOW_MS,

    maxRequests: 5,

    keyForRequest: (req) =>
      `forgot-ip:${requestIpKey(req)}`,

    message:
      "Too many password reset requests. Please try again later."
  });

const forgotPasswordEmailLimiter =
  createBoundedRequestLimiter({
    windowMs:
      PASSWORD_RESET_WINDOW_MS,

    maxRequests: 5,

    keyForRequest: (req) => {
      const email =
        normalizePasswordResetEmail(
          req.body?.email
        );

      if (
        !isValidPasswordResetEmail(
          email
        )
      ) {
        return "";
      }

      const emailKey = crypto
        .createHash("sha256")
        .update(email)
        .digest("hex");

      return `forgot-email:${emailKey}`;
    },

    message:
      "Too many password reset requests. Please try again later."
  });

const resetPasswordIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      PASSWORD_RESET_WINDOW_MS,

    maxRequests: 10,

    keyForRequest: (req) =>
      `reset-ip:${requestIpKey(req)}`,

    message:
      "Too many password reset attempts. Please try again later."
  });

const validateResetTokenIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      PASSWORD_RESET_WINDOW_MS,

    maxRequests: 20,

    keyForRequest: (req) =>
      `reset-validation-ip:${requestIpKey(req)}`,

    message:
      "Too many reset-link checks. Please try again later."
  });

passwordResetRoutes.post(
  "/forgot-password",
  forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter,
  async (req, res) => {
    const email =
      normalizePasswordResetEmail(
        req.body?.email
      );

    if (
      !isValidPasswordResetEmail(
        email
      )
    ) {
      return res.status(400).json({
        message:
          "Enter a valid email address."
      });
    }

    let resetRequest = null;

    try {
      resetRequest =
        await withDbTransaction(
          async (connection) => {
            await transactionQuery(
              connection,

              `DELETE FROM password_resets
               WHERE expires_at <= UTC_TIMESTAMP()`
            );

            const users =
              await transactionQuery(
                connection,

                `SELECT
                   id,
                   email,
                   role,
                   status
                 FROM users
                 WHERE LOWER(email) = ?
                 LIMIT 1
                 FOR UPDATE`,

                [email]
              );

            if (!users.length) {
              return null;
            }

            const user = users[0];

            const role = String(
              user.role || ""
            )
              .trim()
              .toLowerCase();

            const status = String(
              user.status || ""
            )
              .trim()
              .toLowerCase();

            if (
              !VALID_ACCOUNT_ROLES.has(
                role
              ) ||
              status !== "active"
            ) {
              return null;
            }

            await transactionQuery(
              connection,

              `DELETE FROM password_resets
               WHERE email = ?`,

              [user.email]
            );

            const rawToken = crypto
              .randomBytes(32)
              .toString("hex");

            const tokenHash = crypto
              .createHash("sha256")
              .update(rawToken)
              .digest("hex");

            await transactionQuery(
              connection,

              `INSERT INTO password_resets
               (
                 email,
                 token,
                 expires_at
               )
               VALUES (
                 ?,
                 ?,
                 DATE_ADD(
                   UTC_TIMESTAMP(),
                   INTERVAL 15 MINUTE
                 )
               )`,

              [
                user.email,
                tokenHash
              ]
            );

            return {
              email: String(
                user.email || ""
              ).trim(),

              rawToken,
              tokenHash
            };
          }
        );
    } catch (error) {
      logServerError(
        "prepare password reset",
        error
      );

      return res.status(500).json({
        message:
          "Unable to process the password reset request right now."
      });
    }

    if (!resetRequest) {
      return res.json({
        message:
          PASSWORD_RESET_PUBLIC_MESSAGE
      });
    }

    try {
      const resetLink = buildPasswordResetLink(
        resetRequest.rawToken
      );

      await transporter.sendMail({
        from:
          `"PartyShop | YUS Party Favors" ` +
          `<${process.env.EMAIL_USER}>`,

        to: resetRequest.email,

        subject:
          "Reset your password",

        ...createPasswordResetEmail({ resetLink })
      });
    } catch (error) {
      try {
        await dbQuery(
          `DELETE FROM password_resets
           WHERE email = ?
             AND token = ?`,

          [
            resetRequest.email,
            resetRequest.tokenHash
          ]
        );
      } catch (cleanupError) {
        console.error(
          "Password reset email cleanup failed:",
          {
            code: cleanupError?.code
          }
        );
      }

      console.error(
        "Password reset email delivery failed:",
        {
          code: error?.code
        }
      );
    } finally {
      resetRequest.rawToken = "";
      resetRequest.tokenHash = "";
    }

    return res.json({
      message:
        PASSWORD_RESET_PUBLIC_MESSAGE
    });
  }
);

passwordResetRoutes.post(
  "/reset-password/validate",
  validateResetTokenIpLimiter,
  async (req, res) => {
    const token = String(
      req.body?.token || ""
    ).trim();

    if (!isValidPasswordResetToken(token)) {
      return res.status(400).json({
        valid: false,
        message:
          PASSWORD_RESET_INVALID_LINK_MESSAGE
      });
    }

    try {
      const resetRows = await dbQuery(
        `SELECT id, expires_at
         FROM password_resets
         WHERE token = ?
           AND expires_at > UTC_TIMESTAMP()
         ORDER BY id DESC
         LIMIT 1`,
        [hashPasswordResetToken(token)]
      );

      if (
        !resetRows.length ||
        !isPasswordResetTokenActive(
          resetRows[0].expires_at
        )
      ) {
        return res.status(400).json({
          valid: false,
          message:
            PASSWORD_RESET_INVALID_LINK_MESSAGE
        });
      }

      return res.json({
        valid: true
      });
    } catch (error) {
      logServerError(
        "validate password reset link",
        error
      );

      return res.status(500).json({
        valid: false,
        message:
          "Unable to verify the reset link right now."
      });
    }
  }
);

passwordResetRoutes.post(
  "/reset-password",
  resetPasswordIpLimiter,
  async (req, res) => {
    const token = String(
      req.body?.token || ""
    ).trim();

    const newPassword =
      req.body?.newPassword;

    if (
      !isValidPasswordResetToken(token)
    ) {
      return res.status(400).json({
        message:
          PASSWORD_RESET_INVALID_LINK_MESSAGE
      });
    }

    if (
      typeof newPassword !==
        "string" ||
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      !/\S/.test(newPassword)
    ) {
      return res.status(400).json({
        message:
          PASSWORD_RESET_PASSWORD_MESSAGE
      });
    }

    const tokenHash =
      hashPasswordResetToken(token);

    try {
      await withDbTransaction(
        async (connection) => {
          const resetRows =
            await transactionQuery(
              connection,

              `SELECT
                 id,
                 email,
                 expires_at
               FROM password_resets
               WHERE token = ?
                 AND expires_at > UTC_TIMESTAMP()
               ORDER BY id DESC
               LIMIT 1
               FOR UPDATE`,

              [tokenHash]
            );

          if (!resetRows.length) {
            const error = new Error(
              PASSWORD_RESET_INVALID_LINK_MESSAGE
            );

            error.code =
              "PASSWORD_RESET_INVALID_LINK";

            error.statusCode = 400;

            throw error;
          }

          const resetRow =
            resetRows[0];

          if (
            !isPasswordResetTokenActive(
              resetRow.expires_at
            )
          ) {
            const error = new Error(
              PASSWORD_RESET_INVALID_LINK_MESSAGE
            );

            error.code =
              "PASSWORD_RESET_INVALID_LINK";

            error.statusCode = 400;

            throw error;
          }

          const users =
            await transactionQuery(
              connection,

              `SELECT
                 id,
                 role
               FROM users
               WHERE LOWER(email) =
                     LOWER(?)
               LIMIT 1
               FOR UPDATE`,

              [resetRow.email]
            );

          const user = users[0];

          const role = String(
            user?.role || ""
          )
            .trim()
            .toLowerCase();

          if (
            !user ||
            !VALID_ACCOUNT_ROLES.has(
              role
            )
          ) {
            const error = new Error(
              PASSWORD_RESET_INVALID_LINK_MESSAGE
            );

            error.code =
              "PASSWORD_RESET_INVALID_LINK";

            error.statusCode = 400;

            throw error;
          }

          const hashedPassword =
            await bcrypt.hash(
              newPassword,
              10
            );

          const updateResult =
            await transactionQuery(
              connection,

              `UPDATE users
               SET password = ?
               WHERE id = ?`,

              [
                hashedPassword,
                Number(user.id)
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
             WHERE email = ?`,

            [resetRow.email]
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

            [Number(user.id)]
          );
        }
      );

      await destroyCurrentSession(
        req,
        res
      );

      return res.json({
        message:
          "Password reset successful."
      });
    } catch (error) {
      if (
        error?.code ===
        "PASSWORD_RESET_INVALID_LINK"
      ) {
        return res.status(400).json({
          message:
            PASSWORD_RESET_INVALID_LINK_MESSAGE
        });
      }

      logServerError(
        "reset account password",
        error
      );

      return res.status(500).json({
        message:
          "Unable to reset the password right now."
      });
    }
  }
);

module.exports = {
  buildPasswordResetLink,
  getPasswordResetBaseUrl,
  hashPasswordResetToken,
  isPasswordResetTokenActive,
  isValidPasswordResetToken,
  PASSWORD_RESET_WINDOW_MS,
  passwordResetRoutes
};
