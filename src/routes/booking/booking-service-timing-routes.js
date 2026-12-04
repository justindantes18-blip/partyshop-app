const express = require("express");
const { requireBackOffice } = require("../../middleware/auth");
const { resolveAiRequestActor } = require("../../services/ai/runtime/ai-request-attribution");
const { logServerError } = require("../../utils/shared/logger");
const {
  publishBookingConflictInvalidation
} = require("../../services/realtime/booking-conflict-realtime");

function createBookingServiceTimingRoutes({
  authorize = requireBackOffice,
  aiRateLimiter = (_req, _res, next) => next(),
  analyzeBooking,
  resolveActor = resolveAiRequestActor,
  publishConflictInvalidation = publishBookingConflictInvalidation
} = {}) {
  const router = express.Router();
  router.post(
    "/bookings/:id/service-timing-estimates/analyze",
    authorize,
    aiRateLimiter,
    async (req, res) => {
      const bookingId = Number(req.params.id || 0);
      if (!Number.isInteger(bookingId) || bookingId <= 0) {
        return res.status(400).json({ message: "A valid Booking ID is required." });
      }
      if (typeof analyzeBooking !== "function") {
        return res.json({ status: "unavailable", booking_id: bookingId, estimates: [] });
      }
      res.set("Cache-Control", "no-store");
      try {
        const result = await analyzeBooking(bookingId, { actor: resolveActor(req) });
        if (result?.status === "estimated" && result?.reused === false) {
          try {
            publishConflictInvalidation();
          } catch (error) {
            logServerError("publish Booking Conflict timing invalidation", error);
          }
        }
        return res.json(result);
      } catch (error) {
        logServerError("analyze Booking Service timing", error);
        const statusCode = Number(error?.statusCode || 500);
        if (statusCode >= 400 && statusCode < 500) {
          return res.status(statusCode).json({ message: String(error.message || "Unable to load Booking Service timing."), status: "needs_review", estimates: [] });
        }
        return res.json({ status: "unavailable", reason: "AI operational timing is unavailable.", booking_id: bookingId, estimates: [] });
      }
    }
  );
  return router;
}

module.exports = { createBookingServiceTimingRoutes };
