const express = require("express");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  recordAdminActivity
} = require("../../services/admin/admin-activity");

const {
  updateBookingEventDateReservationStatusInTransaction
} = require("../../services/booking/event-date-reservations");

const {
  markServiceTeamReservationsBookedInTransaction
} = require("../../services/booking/service-team-reservations");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishBookingRealtimeEvent
} = require("../../services/realtime/booking-realtime");

const {
  activateConfirmedCustomizationRequestsInTransaction
} = require("../../services/custom-requests/customization-request-activation");

const bookingStatusRoutes = express.Router();

bookingStatusRoutes.put(
  "/bookings/:id/status",
  requireBackOffice,
  async (req, res) => {
    const bookingId = Number(req.params.id || 0);
    const newStatus = String(req.body.status || "").trim().toLowerCase();

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: "Invalid booking id." });
    }
    if (newStatus === "cancelled") {
      return res.status(409).json({
        message: "Bookings must be cancelled through the cancellation review and approval process."
      });
    }
    if (newStatus === "completed") {
      return res.status(409).json({
        message: "Bookings must be completed through the fulfillment review action."
      });
    }
    if (!["awaiting_payment", "pending", "confirmed"].includes(newStatus)) {
      return res.status(400).json({ message: "Invalid status." });
    }

    try {
      const updatedBooking = await withDbTransaction(async connection => {
        const rows = await transactionQuery(
          connection,
          `SELECT id, booking_code, customer_id, status
           FROM bookings
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [bookingId]
        );
        if (!rows.length) {
          throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
        }

        const currentStatus = String(rows[0].status || "").trim().toLowerCase();
        if (["cancelled", "canceled"].includes(currentStatus)) {
          throw Object.assign(
            new Error("A cancelled booking cannot be reactivated through the status endpoint."),
            { statusCode: 409 }
          );
        }
        if (currentStatus === "completed") {
          throw Object.assign(
            new Error("A completed Booking cannot be reopened through the generic status endpoint."),
            { statusCode: 409 }
          );
        }

        await transactionQuery(
          connection,
          "UPDATE bookings SET status = ? WHERE id = ?",
          [newStatus, bookingId]
        );

        const actor = getBackOfficeActor(req);
        await recordAdminActivity({
          admin_id: actor.id,
          admin_name: `${actor.name} (${actor.role})`,
          action_type: "booking_status_updated",
          module: "bookings",
          target_id: bookingId,
          target_name:
            rows[0].booking_code ||
            `Booking #${bookingId}`,
          details:
            `Booking status changed from ${currentStatus || "unknown"} to ${newStatus}.`
        }, connection);

        if (newStatus === "confirmed") {
          await updateBookingEventDateReservationStatusInTransaction(
            connection,
            { bookingId, reservationStatus: "booked", holdExpiresAt: null }
          );
          await markServiceTeamReservationsBookedInTransaction(connection, bookingId);
          await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId });
        }

        return {
          customerId: Number(rows[0].customer_id)
        };
      });

      publishBookingRealtimeEvent({
        eventName: REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
        bookingId,
        customerId: updatedBooking.customerId
      });

      return res.json({
        message: "Booking status updated successfully.",
        status: newStatus
      });
    } catch (error) {
      const statusCode = Number(error.statusCode) || 500;
      return res.status(statusCode).json({
        message: statusCode < 500
          ? error.message
          : "Unable to update the booking status right now."
      });
    }
  }
);

module.exports = {
  bookingStatusRoutes
};
