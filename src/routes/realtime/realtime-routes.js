const express = require("express");

const {
  requireAuth,
  revalidateRealtimeSession
} = require("../../middleware/auth");

const {
  createRealtimeConnectionLimiters
} = require("../../middleware/rate-limit");

const {
  realtimeService
} = require("../../services/realtime/realtime-service");

function requireRealtimeSameOrigin(req, res, next) {
  const host = req.get("host");
  const expectedOrigin = host ? `${req.protocol}://${host}` : "";
  const origin = String(req.get("origin") || "").trim();
  const referer = String(req.get("referer") || "").trim();
  const fetchSite = String(req.get("sec-fetch-site") || "")
    .trim()
    .toLowerCase();

  let refererOrigin = "";
  if (referer) {
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      return res.status(403).json({
        message: "Realtime request origin could not be verified."
      });
    }
  }

  const crossOrigin =
    (origin && origin !== expectedOrigin) ||
    (refererOrigin && refererOrigin !== expectedOrigin) ||
    (fetchSite && !["same-origin", "none"].includes(fetchSite));

  if (!expectedOrigin || crossOrigin) {
    return res.status(403).json({
      message: "Realtime request origin could not be verified."
    });
  }

  return next();
}

function createRealtimeRoutes({
  requireAuthMiddleware = requireAuth,
  revalidateSession = revalidateRealtimeSession,
  service = realtimeService,
  connectionLimiters = createRealtimeConnectionLimiters()
} = {}) {
  const router = express.Router();

  router.get(
    "/realtime/events",
    connectionLimiters.ipLimiter,
    requireAuthMiddleware,
    connectionLimiters.userLimiter,
    requireRealtimeSameOrigin,
    (req, res) => {
      try {
        service.registerConnection({
          user: req.authUser,
          request: req,
          response: res,
          validateSession: () => revalidateSession(req)
        });
      } catch (error) {
        const statusCode = Number(error?.statusCode || 500);
        return res.status(statusCode).json({
          message: statusCode === 429
            ? "Too many active realtime connections for this account or network. Close unused tabs and try again."
            : statusCode < 500
              ? String(error.message || "Realtime access denied.")
              : "Unable to establish realtime updates."
        });
      }

      return undefined;
    }
  );

  return router;
}

module.exports = {
  requireRealtimeSameOrigin,
  createRealtimeRoutes
};
