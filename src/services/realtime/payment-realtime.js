const {
  runAfterTransactionCommit
} = require("../../database/transaction");

const {
  REALTIME_EVENTS
} = require("./realtime-events");

const {
  realtimeService
} = require("./realtime-service");

const PAYMENT_REALTIME_EVENTS = new Set([
  REALTIME_EVENTS.PAYMENT_UPDATED
]);

function createPaymentRealtimePublisher(service = realtimeService) {
  return function publishPaymentRealtimeEvent({
    eventName = REALTIME_EVENTS.PAYMENT_UPDATED,
    bookingId,
    customerId
  } = {}) {
    const normalizedBookingId = Number(bookingId || 0);
    const normalizedCustomerId = Number(customerId || 0);

    if (
      !PAYMENT_REALTIME_EVENTS.has(eventName) ||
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

const publishPaymentRealtimeEvent =
  createPaymentRealtimePublisher();

function createPaymentRealtimeScheduler({
  queueAfterCommit = runAfterTransactionCommit,
  publish = publishPaymentRealtimeEvent
} = {}) {
  return function queuePaymentRealtimeEventAfterCommit(
    connection,
    {
      eventName = REALTIME_EVENTS.PAYMENT_UPDATED,
      bookingId,
      customerId
    } = {}
  ) {
    return queueAfterCommit(connection, () => publish({
      eventName,
      bookingId,
      customerId
    }));
  };
}

const queuePaymentRealtimeEventAfterCommit =
  createPaymentRealtimeScheduler();

module.exports = {
  PAYMENT_REALTIME_EVENTS,
  createPaymentRealtimePublisher,
  publishPaymentRealtimeEvent,
  createPaymentRealtimeScheduler,
  queuePaymentRealtimeEventAfterCommit
};
