const express = require("express");

const {
  requireAdmin
} = require("../../middleware/auth");

const {
  createAccountManagementService
} = require("../../services/admin/account-management");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  createBoundedRequestLimiter,
  requestIpKey
} = require("../../middleware/rate-limit");

function createAccountManagementRoutes({
  authorize = requireAdmin,
  service = createAccountManagementService(),
  resetLimiter = createBoundedRequestLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 5,
    keyForRequest: req => {
      const adminId = Number(req.authUser?.id || req.session?.user?.id || 0);
      const actor = adminId > 0 ? `admin:${adminId}` : `ip:${requestIpKey(req)}`;
      return `admin-account-reset:${actor}:target:${String(req.params?.id || "unknown")}`;
    },
    message: "Too many password reset requests for this account. Please wait before trying again."
  })
} = {}) {
  const router = express.Router();

  function handle(action) {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");

      try {
        await action(req, res);
      } catch (error) {
        const status = Number(
          error?.statusCode || 500
        );

        if (status >= 500) {
          logServerError(
            "manage PartyShop accounts",
            error
          );
        }

        res.status(status).json({
          code:
            status < 500
              ? String(error?.code || "ACCOUNT_REQUEST_INVALID")
              : "ACCOUNT_MANAGEMENT_UNAVAILABLE",
          message:
            status < 500
              ? String(error?.message || "Account request could not be completed.")
              : error?.code === "ACCOUNT_RESET_EMAIL_FAILED"
                ? error.message
                : "Account Management is unavailable right now."
        });
      }
    };
  }

  router.use(
    "/admin/accounts",
    authorize
  );

  router.get(
    "/admin/accounts",
    handle(async (req, res) => {
      const accounts =
        await service.listAccounts({
          role: req.query.role,
          search: req.query.search,
          status: req.query.status
        });

      res.json({
        accounts,
        count: accounts.length
      });
    })
  );

  router.post(
    "/admin/accounts",
    handle(async (req, res) => {
      const result =
        await service.createAccount(
          req.authUser,
          req.body || {}
        );

      res.status(201).json({
        ...result,
        message: result.setup_email_sent && result.account_activated
          ? "Account created and activated. A secure password setup email was sent."
          : result.setup_email_sent
            ? "The setup email was sent, but the account remains inactive because activation or audit recording did not complete. Review server logs before activating it."
            : "Account created in inactive status, but the password setup email was not delivered. Check email configuration, retry the password reset, then activate the account."
      });
    })
  );

  router.patch(
    "/admin/accounts/:id",
    handle(async (req, res) => {
      const account =
        await service.updateAccount(
          req.authUser,
          req.params.id,
          req.body || {}
        );

      res.json({
        account,
        message: "Account information updated."
      });
    })
  );

  router.patch(
    "/admin/accounts/:id/status",
    handle(async (req, res) => {
      const result =
        await service.setAccountStatus(
          req.authUser,
          req.params.id,
          req.body?.status,
          {
            confirmOwnerDeactivation:
              req.body?.confirm_owner_deactivation === true
          }
        );

      res.json({
        ...result,
        message: result.unchanged
          ? "Account status is already up to date."
          : `Account ${result.account.status === "active" ? "activated" : "deactivated"}.`
      });
    })
  );

  router.post(
    "/admin/accounts/:id/password-reset",
    resetLimiter,
    handle(async (req, res) => {
      const result =
        await service.initiatePasswordReset(
          req.authUser,
          req.params.id
        );

      res.json({
        ...result,
        message: result.audit_recorded === false
          ? "A secure password reset email was sent, but its delivery audit could not be recorded. Review server logs."
          : "A secure password reset email was sent."
      });
    })
  );

  return router;
}

const accountManagementRoutes =
  createAccountManagementRoutes();

module.exports = {
  createAccountManagementRoutes,
  accountManagementRoutes
};
