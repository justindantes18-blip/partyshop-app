const express = require("express");
const {
  requireBackOffice
} = require("../../middleware/auth");
const {
  logServerError
} = require("../../utils/shared/logger");
const {
  publishBookingConflictInvalidation
} = require("../../services/realtime/booking-conflict-realtime");

function createBookingVenueRoutingRoutes({
  authorize = requireBackOffice,
  rateLimiter = (_req, _res, next) => next(),
  analyzeBookingVenue,
  publishConflictInvalidation = publishBookingConflictInvalidation
} = {}) {
  const router = express.Router();

  router.post(
    "/bookings/:id/venue-routing/analyze",
    authorize,
    rateLimiter,
    async (req, res) => {
      const bookingId = Number(req.params.id || 0);
      if (!Number.isInteger(bookingId) || bookingId <= 0) {
        return res.status(400).json({ message: "A valid Booking ID is required." });
      }
      res.set("Cache-Control", "no-store");
      if (typeof analyzeBookingVenue !== "function") {
        return res.json({
          status: "unavailable",
          reason: "routing_analysis_unavailable",
          booking_id: bookingId
        });
      }
      try {
        const result = await analyzeBookingVenue(bookingId);
        if (result?.geocoding?.reused === false) {
          try {
            publishConflictInvalidation();
          } catch (error) {
            logServerError("publish Booking Conflict routing invalidation", error);
          }
        }
        return res.json(result);
      } catch (error) {
        const statusCode = Number(error?.statusCode || 500);
        if (statusCode >= 400 && statusCode < 500) {
          return res.status(statusCode).json({
            status: "needs_review",
            message: String(error.message || "Unable to analyze the Booking venue."),
            booking_id: bookingId
          });
        }
        logServerError("analyze Booking venue road routing", error);
        return res.json({
          status: "unavailable",
          reason: "routing_analysis_unavailable",
          booking_id: bookingId
        });
      }
    }
  );

  return router;
}

module.exports = {
  createBookingVenueRoutingRoutes
};
