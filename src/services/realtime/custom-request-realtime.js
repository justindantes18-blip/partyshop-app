const {
  runAfterTransactionCommit
} = require("../../database/transaction");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("./realtime-events");

const {
  realtimeService
} = require("./realtime-service");

const CUSTOM_REQUEST_REALTIME_EVENTS = new Set([
  REALTIME_EVENTS.CUSTOM_REQUEST_CREATED,
  REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
  REALTIME_EVENTS.CUSTOM_REQUEST_MESSAGE_CREATED
]);

function createCustomRequestRealtimePublisher(
  service = realtimeService,
  { logError = logServerError } = {}
) {
  return function publishCustomRequestRealtimeEvent({
    eventName,
    requestId,
    customerId
  } = {}) {
    const normalizedRequestId = Number(requestId || 0);
    const normalizedCustomerId = Number(customerId || 0);

    if (
      !CUSTOM_REQUEST_REALTIME_EVENTS.has(eventName) ||
      !Number.isInteger(normalizedRequestId) ||
      normalizedRequestId <= 0 ||
      !Number.isInteger(normalizedCustomerId) ||
      normalizedCustomerId <= 0
    ) {
      return { customer: 0, backoffice: 0 };
    }

    const payload = { requestId: normalizedRequestId };

    try {
      return {
        customer: service.publishToCustomer(
          normalizedCustomerId,
          eventName,
          payload
        ),
        backoffice: service.publishToBackoffice(eventName, payload)
      };
    } catch (error) {
      logError("publish Custom Request realtime event", error);
      return { customer: 0, backoffice: 0 };
    }
  };
}

const publishCustomRequestRealtimeEvent =
  createCustomRequestRealtimePublisher();

function createCustomRequestRealtimeScheduler({
  queueAfterCommit = runAfterTransactionCommit,
  publish = publishCustomRequestRealtimeEvent
} = {}) {
  return function queueCustomRequestRealtimeEventAfterCommit(
    connection,
    event = {}
  ) {
    return queueAfterCommit(connection, () => publish(event));
  };
}

const queueCustomRequestRealtimeEventAfterCommit =
  createCustomRequestRealtimeScheduler();

module.exports = {
  CUSTOM_REQUEST_REALTIME_EVENTS,
  createCustomRequestRealtimePublisher,
  publishCustomRequestRealtimeEvent,
  createCustomRequestRealtimeScheduler,
  queueCustomRequestRealtimeEventAfterCommit
};
