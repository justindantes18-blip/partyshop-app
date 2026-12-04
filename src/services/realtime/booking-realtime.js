const {
  REALTIME_EVENTS
} = require("./realtime-events");

const {
  realtimeService
} = require("./realtime-service");

const {
  runAfterTransactionCommit
} = require("../../database/transaction");

const BOOKING_REALTIME_EVENTS = new Set([
  REALTIME_EVENTS.BOOKING_CREATED,
  REALTIME_EVENTS.BOOKING_UPDATED,
  REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
  REALTIME_EVENTS.BOOKING_CANCELLATION_REQUESTED,
  REALTIME_EVENTS.BOOKING_CANCELLATION_UPDATED
]);

function createBookingRealtimePublisher(service = realtimeService) {
  return function publishBookingRealtimeEvent({
    eventName,
    bookingId,
    customerId
  } = {}) {
    const normalizedBookingId = Number(bookingId || 0);
    const normalizedCustomerId = Number(customerId || 0);

    if (
      !BOOKING_REALTIME_EVENTS.has(eventName) ||
      !Number.isInteger(normalizedBookingId) ||
      normalizedBookingId <= 0 ||
      !Number.isInteger(normalizedCustomerId) ||
      normalizedCustomerId <= 0
    ) {
      return { customer: 0, backoffice: 0 };
    }

    const payload = { bookingId: normalizedBookingId };
    return {
      customer: service.publishToCustomer(
        normalizedCustomerId,
        eventName,
        payload
      ),
      backoffice: service.publishToBackoffice(eventName, payload)
    };
  };
}

const publishBookingRealtimeEvent =
  createBookingRealtimePublisher();

function createBookingRealtimeScheduler({
  queueAfterCommit = runAfterTransactionCommit,
  publish = publishBookingRealtimeEvent
} = {}) {
  return function queueBookingRealtimeEventAfterCommit(
    connection,
    event
  ) {
    return queueAfterCommit(connection, () => publish(event));
  };
}

const queueBookingRealtimeEventAfterCommit =
  createBookingRealtimeScheduler();

module.exports = {
  BOOKING_REALTIME_EVENTS,
  createBookingRealtimePublisher,
  publishBookingRealtimeEvent,
  createBookingRealtimeScheduler,
  queueBookingRealtimeEventAfterCommit
};
