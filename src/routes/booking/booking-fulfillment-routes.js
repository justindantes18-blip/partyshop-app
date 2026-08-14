const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireAuth,
  requireBookingAccess,
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  qrActionIpLimiter,
  qrActionTokenLimiter,
  requireValidQrToken
} = require("../../middleware/qr");

const {
  completeBooking,
  getBookingFulfillment,
  serializeCustomerBookingFulfillment,
  updateServiceFulfillment
} = require("../../services/booking/booking-fulfillment");

const {
  logServerError
} = require("../../utils/shared/logger");

function sendFulfillmentError(res, error) {
  return res
    .status(Number(error?.statusCode || 500))
    .json({
      message:
        error?.message ||
        "Unable to update Booking fulfillment right now.",
      ...(error?.fulfillment
        ? { fulfillment: error.fulfillment }
        : {})
    });
}

function createBookingFulfillmentRoutes({
  logAdminActivity
} = {}) {
  if (typeof logAdminActivity !== "function") {
    throw new TypeError("logAdminActivity must be a function.");
  }

  const routes = express.Router();

  routes.get(
    "/bookings/:id/fulfillment",
    requireAuth,
    requireBookingAccess,
    async (req, res) => {
      try {
        const isCustomer =
          String(req.authUser?.role || "")
            .trim()
            .toLowerCase() === "customer";

        const fulfillment = await getBookingFulfillment(
          req.bookingAccess.id,
          {
            reconcile: !isCustomer
          }
        );

        return res.json({
          fulfillment: isCustomer
            ? serializeCustomerBookingFulfillment(fulfillment)
            : fulfillment
        });
      } catch (error) {
        logServerError("load Booking fulfillment", error);
        return sendFulfillmentError(res, error);
      }
    }
  );

  async function performServiceAction(req, res, bookingId, action) {
    const actor = getBackOfficeActor(req);

    try {
      const result = await updateServiceFulfillment({
        bookingId,
        fulfillmentId: req.params.fulfillmentId,
        action,
        actor
      });

      if (result.changed) {
        logAdminActivity({
          admin_id: actor.id,
          admin_name: actor.name,
          action_type: "edit",
          module: "bookings",
          target_id: result.booking.id,
          target_name: result.booking.booking_code,
          details:
            `${action === "complete" ? "Completed" : "Reopened"} ` +
            `service fulfillment #${result.fulfillment.id} ` +
            `"${result.fulfillment.service_name}" ` +
            `for Booking ${result.booking.booking_code}.`
        });
      }

      return res.json({
        message:
          action === "complete"
            ? "Service marked completed."
            : "Service reopened.",
        fulfillment: result.state
      });
    } catch (error) {
      logServerError(`${action} Booking service fulfillment`, error);
      return sendFulfillmentError(res, error);
    }
  }

  async function performBookingCompletion(req, res, bookingId) {
    const actor = getBackOfficeActor(req);

    try {
      const result = await completeBooking({ bookingId });

      if (result.changed) {
        logAdminActivity({
          admin_id: actor.id,
          admin_name: actor.name,
          action_type: "edit",
          module: "bookings",
          target_id: result.booking.id,
          target_name: result.booking.booking_code,
          details:
            `Explicitly completed Booking ${result.booking.booking_code} ` +
            "after all fulfillment requirements were verified."
        });
      }

      return res.json({
        message: result.changed
          ? "Booking completed successfully."
          : "Booking was already completed.",
        fulfillment: result.state
      });
    } catch (error) {
      logServerError("complete Booking fulfillment", error);
      return sendFulfillmentError(res, error);
    }
  }

  routes.post(
    "/bookings/:id/service-fulfillments/:fulfillmentId/complete",
    requireBackOffice,
    (req, res) => performServiceAction(
      req,
      res,
      req.params.id,
      "complete"
    )
  );

  routes.post(
    "/bookings/:id/service-fulfillments/:fulfillmentId/reopen",
    requireBackOffice,
    (req, res) => performServiceAction(
      req,
      res,
      req.params.id,
      "reopen"
    )
  );

  routes.post(
    "/bookings/:id/complete",
    requireBackOffice,
    (req, res) => performBookingCompletion(
      req,
      res,
      req.params.id
    )
  );

  const qrMutationMiddleware = [
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    requireBackOffice
  ];

  async function bookingIdForQrToken(token) {
    const rows = await dbQuery(
      `SELECT id
       FROM bookings
       WHERE booking_qr_token = ?
       LIMIT 1`,
      [token]
    );

    if (!rows.length) {
      const error = new Error(INVALID_QR_MESSAGE);
      error.statusCode = 404;
      throw error;
    }

    return rows[0].id;
  }

  routes.post(
    "/booking-verification/:token/service-fulfillments/:fulfillmentId/complete",
    ...qrMutationMiddleware,
    async (req, res) => {
      try {
        const bookingId = await bookingIdForQrToken(req.qrToken);
        return performServiceAction(req, res, bookingId, "complete");
      } catch (error) {
        return sendFulfillmentError(res, error);
      }
    }
  );

  routes.post(
    "/booking-verification/:token/service-fulfillments/:fulfillmentId/reopen",
    ...qrMutationMiddleware,
    async (req, res) => {
      try {
        const bookingId = await bookingIdForQrToken(req.qrToken);
        return performServiceAction(req, res, bookingId, "reopen");
      } catch (error) {
        return sendFulfillmentError(res, error);
      }
    }
  );

  routes.post(
    "/booking-verification/:token/complete",
    ...qrMutationMiddleware,
    async (req, res) => {
      try {
        const bookingId = await bookingIdForQrToken(req.qrToken);
        return performBookingCompletion(req, res, bookingId);
      } catch (error) {
        return sendFulfillmentError(res, error);
      }
    }
  );

  return routes;
}

module.exports = {
  createBookingFulfillmentRoutes
};
