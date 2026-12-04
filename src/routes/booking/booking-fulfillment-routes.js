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
  assertPostEventFulfillmentAvailable,
  completeBooking,
  getBookingFulfillment,
  serializeCustomerBookingFulfillment,
  updateServiceFulfillment
} = require("../../services/booking/booking-fulfillment");

const {
  loadBookingOperationalState
} = require("../../services/booking/booking-readiness");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishBookingRealtimeEvent
} = require("../../services/realtime/booking-realtime");

const {
  tryAutoCompleteBookingFromQr
} = require("../../services/booking/booking-qr-auto-completion");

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
  logAdminActivity,
  loadOperationalState = loadBookingOperationalState,
  notificationWriter = null
} = {}) {
  if (typeof logAdminActivity !== "function") {
    throw new TypeError("logAdminActivity must be a function.");
  }

  const routes = express.Router();

  routes.get(
    "/bookings/:id/readiness",
    requireBackOffice,
    async (req, res) => {
      try {
        const state = await loadOperationalState(Number(req.params.id));
        if (!state) return res.status(404).json({ message: "Booking not found." });
        res.set("Cache-Control", "no-store");
        return res.json({ readiness: state.readiness, preparation: state.preparation });
      } catch (error) {
        logServerError("load Booking readiness", error);
        return res.status(Number(error?.statusCode || 500)).json({
          message: Number(error?.statusCode) === 400
            ? String(error.message || "Invalid Booking reference.")
            : "Unable to load Booking readiness right now."
        });
      }
    }
  );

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

  async function performServiceAction(
    req,
    res,
    bookingId,
    action,
    { qrWorkflow = false } = {}
  ) {
    const actor = getBackOfficeActor(req);

    try {
      const result = await updateServiceFulfillment({
        bookingId,
        fulfillmentId: req.params.fulfillmentId,
        action,
        actor
      });

      if (result.changed) {
        publishBookingRealtimeEvent({
          eventName: REALTIME_EVENTS.BOOKING_UPDATED,
          bookingId: result.booking.id,
          customerId: result.booking.customer_id
        });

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

      let qrCompletion = null;

      if (qrWorkflow && action === "complete") {
        qrCompletion = await tryAutoCompleteBookingFromQr({
          bookingId: result.booking.id,
          actor,
          logAdminActivity
        });
      }

      if (
        qrCompletion?.changed &&
        typeof notificationWriter === "function"
      ) {
        await notificationWriter({
          user_role: "customer",
          user_id: result.booking.customer_id,
          title: "Booking Completed",
          message:
            `Booking ${result.booking.booking_code} was completed after fulfillment requirements were confirmed.`,
          type: "booking",
          ref_id: result.booking.id
        }).catch(error =>
          logServerError(
            "send booking completion notification",
            error
          )
        );
      }

      return res.json({
        message:
          qrCompletion?.changed
            ? "Service marked completed and Booking completed successfully."
            : action === "complete"
            ? "Service marked completed."
            : "Service reopened.",
        fulfillment:
          qrCompletion?.state || result.state,
        booking_completed:
          Boolean(qrCompletion?.completed)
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
        publishBookingRealtimeEvent({
          eventName: REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
          bookingId: result.booking.id,
          customerId: result.booking.customer_id
        });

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

        if (typeof notificationWriter === "function") {
          await notificationWriter({
            user_role: "customer",
            user_id: result.booking.customer_id,
            title: "Booking Completed",
            message:
              `Booking ${result.booking.booking_code} was completed after fulfillment requirements were confirmed.`,
            type: "booking",
            ref_id: result.booking.id
          }).catch(error =>
            logServerError(
              "send booking completion notification",
              error
            )
          );
        }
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

  async function bookingForQrToken(token) {
    const rows = await dbQuery(
      `SELECT
         id,
         release_status,
         DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date,
         TIME_FORMAT(event_end_time, '%H:%i') AS event_end_time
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

    return rows[0];
  }

  routes.post(
    "/booking-verification/:token/service-fulfillments/:fulfillmentId/complete",
    ...qrMutationMiddleware,
    async (req, res) => {
      try {
        const booking = await bookingForQrToken(req.qrToken);

        if (
          String(booking.release_status || "").toLowerCase() !== "delivered"
        ) {
          const error = new Error(
            "Event Delivery must be confirmed before a service can be marked completed."
          );
          error.statusCode = 409;
          throw error;
        }

        assertPostEventFulfillmentAvailable(booking);

        return performServiceAction(
          req,
          res,
          booking.id,
          "complete",
          { qrWorkflow: true }
        );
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
        const booking = await bookingForQrToken(req.qrToken);
        return performServiceAction(req, res, booking.id, "reopen");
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
        const booking = await bookingForQrToken(req.qrToken);
        return performBookingCompletion(req, res, booking.id);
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
