const {
  dbQuery
} = require("../../database/query");

const {
  completeBooking,
  getBookingFulfillment
} = require("./booking-fulfillment");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  publishBookingRealtimeEvent
} = require("../realtime/booking-realtime");

const {
  logServerError
} = require("../../utils/shared/logger");

function positiveBookingId(value) {
  const bookingId = Number(value);
  return Number.isInteger(bookingId) && bookingId > 0
    ? bookingId
    : null;
}

async function autoCompleteBookingFromQr({
  bookingId,
  actor,
  logAdminActivity,
  query = dbQuery,
  getFulfillment = getBookingFulfillment,
  complete = completeBooking,
  publish = publishBookingRealtimeEvent
} = {}) {
  const normalizedBookingId = positiveBookingId(bookingId);

  if (!normalizedBookingId) {
    throw new Error("A valid Booking ID is required for QR auto-completion.");
  }

  const bookings = await query(
    `SELECT
       id,
       booking_code,
       customer_id,
       release_status,
       status
     FROM bookings
     WHERE id = ?
     LIMIT 1`,
    [normalizedBookingId]
  );

  if (!bookings.length) {
    const error = new Error("Booking not found.");
    error.statusCode = 404;
    throw error;
  }

  const booking = bookings[0];
  const alreadyCompleted =
    String(booking.status || "").toLowerCase() === "completed";
  const deliveryComplete =
    String(booking.release_status || "").toLowerCase() === "delivered";

  if (alreadyCompleted || !deliveryComplete) {
    return {
      attempted: false,
      completed: alreadyCompleted,
      changed: false,
      state: null
    };
  }

  const state = await getFulfillment(normalizedBookingId);

  if (!state.ready_to_complete) {
    return {
      attempted: false,
      completed: false,
      changed: false,
      state
    };
  }

  const result = await complete({
    bookingId: normalizedBookingId
  });

  if (result.changed) {
    publish({
      eventName:
        REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
      bookingId: normalizedBookingId,
      customerId: booking.customer_id
    });

    if (typeof logAdminActivity === "function") {
      logAdminActivity({
        admin_id: Number(actor?.id || 0) || null,
        admin_name: String(actor?.name || "Staff"),
        action_type: "edit",
        module: "bookings",
        target_id: normalizedBookingId,
        target_name: booking.booking_code,
        details:
          `Automatically completed Booking ${booking.booking_code} ` +
          "after a QR action satisfied every trusted fulfillment requirement."
      });
    }
  }

  return {
    attempted: true,
    completed:
      result.changed ||
      String(result.state?.booking_status || "").toLowerCase() === "completed",
    changed: Boolean(result.changed),
    state: result.state
  };
}

async function tryAutoCompleteBookingFromQr(options = {}) {
  try {
    return await autoCompleteBookingFromQr(options);
  } catch (error) {
    logServerError(
      "auto-complete Booking after QR action",
      error
    );

    return {
      attempted: true,
      completed: false,
      changed: false,
      state: null,
      error: true
    };
  }
}

module.exports = {
  autoCompleteBookingFromQr,
  tryAutoCompleteBookingFromQr
};
