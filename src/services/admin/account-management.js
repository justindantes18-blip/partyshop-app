const bcrypt = require("bcrypt");
const crypto = require("node:crypto");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  transporter
} = require("../auth/auth-mail-service");

const {
  createPasswordResetEmail
} = require("../auth/auth-email-templates");

const {
  getPublicAppUrl
} = require("../../utils/auth/public-url");

const {
  recordAdminActivity
} = require("./admin-activity");

const {
  createNotification,
  ADMINISTRATIVE_NOTIFICATION_TYPE
} = require("../notifications/notifications");

const ACCOUNT_ADMINISTRATION_MODULE =
  "account_administration";

const MANAGED_ACCOUNT_ROLES = new Set([
  "customer",
  "staff",
  "owner"
]);

const CREATABLE_ACCOUNT_ROLES = new Set([
  "staff",
  "owner"
]);

const ACCOUNT_STATUSES = new Set([
  "active",
  "inactive"
]);

function accountError(
  code,
  message,
  statusCode = 400
) {
  return Object.assign(new Error(message), {
    code,
    statusCode
  });
}

function normalizeEmail(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function normalizePhone(value) {
  return String(value || "")
    .trim()
    .replace(/[\s()-]/g, "");
}

function validateAccountInput(input = {}) {
  const fullName = String(
    input.full_name || ""
  )
    .replace(/\s+/g, " ")
    .trim();

  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const address = String(input.address || "")
    .replace(/\s+/g, " ")
    .trim();

  if (
    fullName.length < 2 ||
    fullName.length > 150
  ) {
    throw accountError(
      "ACCOUNT_NAME_INVALID",
      "Full name must be between 2 and 150 characters."
    );
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw accountError(
      "ACCOUNT_EMAIL_INVALID",
      "Enter a valid email address."
    );
  }

  if (
    phone &&
    !/^\+?\d{7,15}$/.test(phone)
  ) {
    throw accountError(
      "ACCOUNT_PHONE_INVALID",
      "Enter a valid phone number containing 7 to 15 digits."
    );
  }

  if (address.length > 500) {
    throw accountError(
      "ACCOUNT_ADDRESS_INVALID",
      "Address must be 500 characters or fewer."
    );
  }

  return {
    fullName,
    email,
    phone: phone || null,
    address: address || null
  };
}

function requireAdminActor(actor = {}) {
  if (
    String(actor.role || "")
      .trim()
      .toLowerCase() !== "admin"
  ) {
    throw accountError(
      "ADMIN_REQUIRED",
      "Administrator access required.",
      403
    );
  }

  const id = Number(actor.id || 0);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw accountError(
      "ADMIN_REQUIRED",
      "Administrator access required.",
      403
    );
  }

  return {
    id,
    name: String(
      actor.full_name ||
      actor.name ||
      actor.email ||
      "Administrator"
    )
      .trim()
      .slice(0, 150)
  };
}

function presentAccount(row = {}) {
  return {
    id: Number(row.id),
    full_name: String(row.full_name || ""),
    email: String(row.email || ""),
    phone: String(row.phone || ""),
    address: String(row.address || ""),
    role: String(row.role || "")
      .trim()
      .toLowerCase(),
    status: String(row.status || "")
      .trim()
      .toLowerCase(),
    created_at: row.created_at || null,
    updated_at: row.updated_at || null
  };
}

function createAccountManagementService({
  query = dbQuery,
  txQuery = transactionQuery,
  transaction = withDbTransaction,
  hashPassword = (value) => bcrypt.hash(value, 10),
  randomBytes = crypto.randomBytes,
  mailer = transporter,
  activityWriter = recordAdminActivity,
  notificationWriter = createNotification,
  logError = require("../../utils/shared/logger").logServerError,
  environment = process.env
} = {}) {
  function createResetToken() {
    const rawToken = randomBytes(32)
      .toString("hex");

    return {
      rawToken,
      tokenHash: crypto
        .createHash("sha256")
        .update(rawToken)
        .digest("hex")
    };
  }

  async function saveResetToken(
    connection,
    email
  ) {
    const token = createResetToken();

    await txQuery(
      connection,
      `DELETE FROM password_resets
       WHERE email = ?`,
      [email]
    );

    await txQuery(
      connection,
      `INSERT INTO password_resets
       (email, token, expires_at)
       VALUES (
         ?,
         ?,
         DATE_ADD(
           UTC_TIMESTAMP(),
           INTERVAL 15 MINUTE
         )
       )`,
      [email, token.tokenHash]
    );

    return token;
  }

  async function sendResetEmail({
    email,
    rawToken,
    invitation = false
  }) {
    const baseUrl = getPublicAppUrl(
      environment
    );

    const resetLink =
      `${baseUrl}/reset-password.html` +
      `?token=${encodeURIComponent(rawToken)}`;

    await mailer.sendMail({
      from:
        `"PartyShop | YUS Party Favors" ` +
        `<${environment.EMAIL_USER}>`,
      to: email,
      subject: invitation
        ? "Set up your PartyShop account"
        : "Reset your PartyShop password",
      ...createPasswordResetEmail({
        resetLink
      })
    });
  }

  async function clearUndeliveredToken(
    email,
    tokenHash
  ) {
    try {
      await query(
        `DELETE FROM password_resets
         WHERE email = ?
           AND token = ?`,
        [email, tokenHash]
      );
      return true;
    } catch (error) {
      logError("clear undelivered account reset token", error);
      return false;
    }
  }

  async function notifyDeliveryFailure(
    account,
    action
  ) {
    try {
      await notificationWriter({
        user_role: "admin",
        title: "Account email delivery needs attention",
        message:
          `${action} email delivery failed for ` +
          `${account.full_name} (${account.email}). ` +
          "Verify email configuration and retry the password reset.",
        type: ADMINISTRATIVE_NOTIFICATION_TYPE,
        ref_id: account.id
      });
      return true;
    } catch (error) {
      logError("create private account delivery notification", error);
      return false;
    }
  }

  async function listAccounts({
    role = "customer",
    search = "",
    status = ""
  } = {}) {
    const normalizedRole = String(role || "")
      .trim()
      .toLowerCase();

    if (!MANAGED_ACCOUNT_ROLES.has(normalizedRole)) {
      throw accountError(
        "ACCOUNT_ROLE_INVALID",
        "Choose Customers, Staff, or Owners."
      );
    }

    const normalizedStatus = String(status || "")
      .trim()
      .toLowerCase();

    if (
      normalizedStatus &&
      !ACCOUNT_STATUSES.has(normalizedStatus)
    ) {
      throw accountError(
        "ACCOUNT_STATUS_INVALID",
        "Choose a valid account status."
      );
    }

    const normalizedSearch = String(search || "")
      .trim()
      .slice(0, 150)
      .toLowerCase();

    const where = ["role = ?"];
    const params = [normalizedRole];

    if (normalizedStatus) {
      where.push("LOWER(COALESCE(status, '')) = ?");
      params.push(normalizedStatus);
    }

    if (normalizedSearch) {
      where.push(
        "LOWER(CONCAT_WS(' ', full_name, email, phone)) LIKE ?"
      );
      params.push(`%${normalizedSearch}%`);
    }

    const rows = await query(
      `SELECT
         id,
         full_name,
         email,
         phone,
         address,
         role,
         status,
         DATE_FORMAT(
           created_at,
           '%Y-%m-%dT%H:%i:%s.000Z'
         ) AS created_at
       FROM users
       WHERE ${where.join(" AND ")}
       ORDER BY id DESC
       LIMIT 500`,
      params
    );

    return rows.map(presentAccount);
  }

  async function createAccount(
    actor,
    input = {}
  ) {
    const admin = requireAdminActor(actor);
    const role = String(input.role || "")
      .trim()
      .toLowerCase();

    if (!CREATABLE_ACCOUNT_ROLES.has(role)) {
      throw accountError(
        "ACCOUNT_ROLE_INVALID",
        "Only Staff or Owner accounts can be created here."
      );
    }

    const values = validateAccountInput(input);
    let randomPassword = randomBytes(48)
      .toString("base64url");
    const passwordHash =
      await hashPassword(randomPassword);

    let prepared;
    try {
      prepared = await transaction(
        async connection => {
          const duplicates = await txQuery(
            connection,
            `SELECT id
             FROM users
             WHERE LOWER(email) = ?
             LIMIT 1
             FOR UPDATE`,
            [values.email]
          );

          if (duplicates.length) {
            throw accountError(
              "ACCOUNT_EMAIL_DUPLICATE",
              "Email is already used by another account.",
              409
            );
          }

          const result = await txQuery(
            connection,
            `INSERT INTO users
             (
               full_name,
               email,
               password,
               phone,
               address,
               role,
               status
             )
             VALUES (?, ?, ?, ?, ?, ?, 'inactive')`,
            [
              values.fullName,
              values.email,
              passwordHash,
              values.phone,
              values.address,
              role
            ]
          );

          const account = presentAccount({
            id: result.insertId,
            full_name: values.fullName,
            email: values.email,
            phone: values.phone,
            address: values.address,
            role,
            status: "inactive"
          });

          const token = await saveResetToken(
            connection,
            values.email
          );

          await activityWriter({
            admin_id: admin.id,
            admin_name: `${admin.name} (admin)`,
            action_type:
              `${role}_account_created`,
            module:
              ACCOUNT_ADMINISTRATION_MODULE,
            target_id: account.id,
            target_name: account.full_name,
            details:
              `${role === "owner" ? "Owner" : "Staff"} account created with inactive status while password setup delivery is pending.`
          }, connection);

          return {
            account,
            ...token
          };
        }
      );
    } catch (error) {
      if (error?.code === "ER_DUP_ENTRY") {
        throw accountError(
          "ACCOUNT_EMAIL_DUPLICATE",
          "Email is already used by another account.",
          409
        );
      }

      throw error;
    } finally {
      randomPassword = "";
    }

    let emailSent = true;
    let auditRecorded = true;
    try {
      await sendResetEmail({
        email: prepared.account.email,
        rawToken: prepared.rawToken,
        invitation: true
      });
      try {
        await transaction(async connection => {
          const activation = await txQuery(
            connection,
            `UPDATE users SET status = 'active' WHERE id = ? AND status = 'inactive'`,
            [prepared.account.id]
          );
          if (Number(activation?.affectedRows || 0) !== 1) {
            throw accountError(
              "ACCOUNT_ACTIVATION_STATE_CHANGED",
              "The account status changed before onboarding completed.",
              409
            );
          }
          await activityWriter({
            admin_id: admin.id,
            admin_name: `${admin.name} (admin)`,
            action_type: `${role}_account_setup_email_delivered`,
            module: ACCOUNT_ADMINISTRATION_MODULE,
            target_id: prepared.account.id,
            target_name: prepared.account.full_name,
            details: "Password setup email delivered and the new account was activated. No token or password was logged."
          }, connection);
        });
        prepared.account.status = "active";
      } catch (error) {
        auditRecorded = false;
        logError("activate account after setup email delivery", error);
      }
    } catch (deliveryError) {
      emailSent = false;
      const tokenCleared = await clearUndeliveredToken(
        prepared.account.email,
        prepared.tokenHash
      );
      await notifyDeliveryFailure(
        prepared.account,
        "Password setup"
      );
      try {
        await activityWriter({
          admin_id: admin.id,
          admin_name: `${admin.name} (admin)`,
          action_type: `${role}_account_setup_email_failed`,
          module: ACCOUNT_ADMINISTRATION_MODULE,
          target_id: prepared.account.id,
          target_name: prepared.account.full_name,
          details: tokenCleared
            ? "Password setup email delivery failed. The account remained inactive and the undelivered reset token was cleared."
            : "Password setup email delivery failed. The account remained inactive, but reset-token cleanup could not be confirmed; server logs require review."
        });
      } catch (auditError) {
        auditRecorded = false;
        logError("record failed account setup email delivery", auditError);
      }
    } finally {
      prepared.rawToken = "";
      prepared.tokenHash = "";
    }

    return {
      account: prepared.account,
      setup_email_sent: emailSent,
      account_activated: prepared.account.status === "active",
      audit_recorded: auditRecorded
    };
  }

  async function updateAccount(
    actor,
    accountId,
    input = {}
  ) {
    const admin = requireAdminActor(actor);
    const id = Number(accountId || 0);

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw accountError(
        "ACCOUNT_ID_INVALID",
        "Choose a valid account."
      );
    }

    const values = validateAccountInput(input);

    try {
      return await transaction(
        async connection => {
          const rows = await txQuery(
            connection,
            `SELECT
               id,
               full_name,
               email,
               phone,
               address,
               role,
               status
             FROM users
             WHERE id = ?
             LIMIT 1
             FOR UPDATE`,
            [id]
          );

          if (!rows.length) {
            throw accountError(
              "ACCOUNT_NOT_FOUND",
              "Account not found.",
              404
            );
          }

          const current = presentAccount(rows[0]);
          if (!MANAGED_ACCOUNT_ROLES.has(current.role)) {
            throw accountError(
              "ADMIN_ACCOUNT_PROTECTED",
              "Administrator accounts cannot be managed from this module.",
              403
            );
          }

          const duplicates = await txQuery(
            connection,
            `SELECT id
             FROM users
             WHERE LOWER(email) = ?
               AND id <> ?
             LIMIT 1
             FOR UPDATE`,
            [values.email, id]
          );

          if (duplicates.length) {
            throw accountError(
              "ACCOUNT_EMAIL_DUPLICATE",
              "Email is already used by another account.",
              409
            );
          }

          if (current.email !== values.email) {
            await txQuery(
              connection,
              `DELETE FROM password_resets
               WHERE email = ?`,
              [current.email]
            );
          }

          await txQuery(
            connection,
            `UPDATE users
             SET
               full_name = ?,
               email = ?,
               phone = ?,
               address = ?
             WHERE id = ?`,
            [
              values.fullName,
              values.email,
              values.phone,
              values.address,
              id
            ]
          );

          const account = presentAccount({
            ...current,
            full_name: values.fullName,
            email: values.email,
            phone: values.phone,
            address: values.address
          });

          await activityWriter({
            admin_id: admin.id,
            admin_name: `${admin.name} (admin)`,
            action_type:
              `${current.role}_account_updated`,
            module:
              ACCOUNT_ADMINISTRATION_MODULE,
            target_id: id,
            target_name: account.full_name,
            details:
              `${current.role} account contact information updated. Role and account status were unchanged.`
          }, connection);

          return account;
        }
      );
    } catch (error) {
      if (error?.code === "ER_DUP_ENTRY") {
        throw accountError(
          "ACCOUNT_EMAIL_DUPLICATE",
          "Email is already used by another account.",
          409
        );
      }

      throw error;
    }
  }

  async function setAccountStatus(
    actor,
    accountId,
    requestedStatus,
    {
      confirmOwnerDeactivation = false
    } = {}
  ) {
    const admin = requireAdminActor(actor);
    const id = Number(accountId || 0);
    const status = String(requestedStatus || "")
      .trim()
      .toLowerCase();

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw accountError(
        "ACCOUNT_ID_INVALID",
        "Choose a valid account."
      );
    }

    if (!ACCOUNT_STATUSES.has(status)) {
      throw accountError(
        "ACCOUNT_STATUS_INVALID",
        "Choose active or inactive status."
      );
    }

    if (id === admin.id && status === "inactive") {
      throw accountError(
        "ADMIN_SELF_DEACTIVATION_BLOCKED",
        "You cannot deactivate your own administrator account.",
        409
      );
    }

    return transaction(async connection => {
      const rows = await txQuery(
        connection,
        `SELECT
           id,
           full_name,
           email,
           phone,
           address,
           role,
           status
         FROM users
         WHERE id = ?
         LIMIT 1
         FOR UPDATE`,
        [id]
      );

      if (!rows.length) {
        throw accountError(
          "ACCOUNT_NOT_FOUND",
          "Account not found.",
          404
        );
      }

      const current = presentAccount(rows[0]);
      if (!MANAGED_ACCOUNT_ROLES.has(current.role)) {
        throw accountError(
          "ADMIN_ACCOUNT_PROTECTED",
          "Administrator accounts cannot be managed from this module.",
          403
        );
      }

      if (
        current.role === "owner" &&
        status === "inactive" &&
        confirmOwnerDeactivation !== true
      ) {
        throw accountError(
          "OWNER_DEACTIVATION_CONFIRMATION_REQUIRED",
          "Confirm owner-account deactivation before continuing.",
          409
        );
      }

      if (current.status === status) {
        return {
          account: current,
          unchanged: true
        };
      }

      await txQuery(
        connection,
        `UPDATE users
         SET status = ?
         WHERE id = ?`,
        [status, id]
      );

      if (status === "inactive") {
        await txQuery(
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

      const account = presentAccount({
        ...current,
        status
      });

      await activityWriter({
        admin_id: admin.id,
        admin_name: `${admin.name} (admin)`,
        action_type:
          `${current.role}_account_${
            status === "active"
              ? "activated"
              : "deactivated"
          }`,
        module:
          ACCOUNT_ADMINISTRATION_MODULE,
        target_id: id,
        target_name: account.full_name,
        details:
          `${current.role} account status changed from ${current.status || "unknown"} to ${status}.`
      }, connection);

      return {
        account,
        unchanged: false
      };
    });
  }

  async function initiatePasswordReset(
    actor,
    accountId
  ) {
    const admin = requireAdminActor(actor);
    const id = Number(accountId || 0);

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw accountError(
        "ACCOUNT_ID_INVALID",
        "Choose a valid account."
      );
    }

    const prepared = await transaction(
      async connection => {
        const rows = await txQuery(
          connection,
          `SELECT
             id,
             full_name,
             email,
             phone,
             address,
             role,
             status
           FROM users
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [id]
        );

        if (!rows.length) {
          throw accountError(
            "ACCOUNT_NOT_FOUND",
            "Account not found.",
            404
          );
        }

        const account = presentAccount(rows[0]);
        if (!MANAGED_ACCOUNT_ROLES.has(account.role)) {
          throw accountError(
            "ADMIN_ACCOUNT_PROTECTED",
            "Administrator accounts cannot be managed from this module.",
            403
          );
        }

        const token = await saveResetToken(
          connection,
          account.email
        );

        await activityWriter({
          admin_id: admin.id,
          admin_name: `${admin.name} (admin)`,
          action_type: "administrative_password_reset_requested",
          module: ACCOUNT_ADMINISTRATION_MODULE,
          target_id: account.id,
          target_name: account.full_name,
          details: `Password reset requested for ${account.role} account. No reset token or password was logged.`
        }, connection);

        return {
          account,
          ...token
        };
      }
    );

    try {
      await sendResetEmail({
        email: prepared.account.email,
        rawToken: prepared.rawToken
      });
    } catch (deliveryError) {
      const tokenCleared = await clearUndeliveredToken(
        prepared.account.email,
        prepared.tokenHash
      );
      await notifyDeliveryFailure(
        prepared.account,
        "Password reset"
      );

      try {
        await activityWriter({
          admin_id: admin.id,
          admin_name: `${admin.name} (admin)`,
          action_type: "administrative_password_reset_email_failed",
          module: ACCOUNT_ADMINISTRATION_MODULE,
          target_id: prepared.account.id,
          target_name: prepared.account.full_name,
          details: tokenCleared
            ? `Password reset email delivery failed for ${prepared.account.role} account. The undelivered token was cleared.`
            : `Password reset email delivery failed for ${prepared.account.role} account. Token cleanup could not be confirmed; server logs require review.`
        });
      } catch (auditError) {
        logError("record failed administrative reset email delivery", auditError);
      }

      throw accountError(
        "ACCOUNT_RESET_EMAIL_FAILED",
        "The reset email could not be delivered. Verify email configuration and try again.",
        502
      );
    } finally {
      prepared.rawToken = "";
      prepared.tokenHash = "";
    }

    let auditRecorded = true;
    try {
      await activityWriter({
        admin_id: admin.id,
        admin_name: `${admin.name} (admin)`,
        action_type: "administrative_password_reset_email_delivered",
        module: ACCOUNT_ADMINISTRATION_MODULE,
        target_id: prepared.account.id,
        target_name: prepared.account.full_name,
        details: `Password reset email delivered for ${prepared.account.role} account. No reset token or password was logged.`
      });
    } catch (auditError) {
      auditRecorded = false;
      logError("record administrative reset email delivery", auditError);
    }

    return {
      account: prepared.account,
      reset_email_sent: true,
      audit_recorded: auditRecorded
    };
  }

  return {
    listAccounts,
    createAccount,
    updateAccount,
    setAccountStatus,
    initiatePasswordReset
  };
}

module.exports = {
  ACCOUNT_ADMINISTRATION_MODULE,
  MANAGED_ACCOUNT_ROLES,
  CREATABLE_ACCOUNT_ROLES,
  ACCOUNT_STATUSES,
  accountError,
  normalizeEmail,
  normalizePhone,
  validateAccountInput,
  requireAdminActor,
  presentAccount,
  createAccountManagementService
};
