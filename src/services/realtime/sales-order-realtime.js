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

const SALES_ORDER_REALTIME_EVENTS = new Set([
  REALTIME_EVENTS.SALES_ORDER_CREATED,
  REALTIME_EVENTS.SALES_ORDER_UPDATED,
  REALTIME_EVENTS.SALES_ORDER_PAYMENT_UPDATED
]);

function createSalesOrderRealtimePublisher(
  service = realtimeService,
  { logError = logServerError } = {}
) {
  return function publishSalesOrderRealtimeEvent({
    eventName,
    salesOrderId,
    customerId
  } = {}) {
    const normalizedSalesOrderId = Number(salesOrderId || 0);
    const normalizedCustomerId = Number(customerId || 0);

    if (
      !SALES_ORDER_REALTIME_EVENTS.has(eventName) ||
      !Number.isInteger(normalizedSalesOrderId) ||
      normalizedSalesOrderId <= 0 ||
      !Number.isInteger(normalizedCustomerId) ||
      normalizedCustomerId <= 0
    ) {
      return { customer: 0, backoffice: 0 };
    }

    const payload = { salesOrderId: normalizedSalesOrderId };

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
      logError("publish Sales Order realtime event", error);
      return { customer: 0, backoffice: 0 };
    }
  };
}

const publishSalesOrderRealtimeEvent =
  createSalesOrderRealtimePublisher();

function createSalesOrderRealtimeScheduler({
  queueAfterCommit = runAfterTransactionCommit,
  publish = publishSalesOrderRealtimeEvent
} = {}) {
  return function queueSalesOrderRealtimeEventAfterCommit(
    connection,
    event = {}
  ) {
    return queueAfterCommit(connection, () => publish(event));
  };
}

const queueSalesOrderRealtimeEventAfterCommit =
  createSalesOrderRealtimeScheduler();

module.exports = {
  SALES_ORDER_REALTIME_EVENTS,
  createSalesOrderRealtimePublisher,
  publishSalesOrderRealtimeEvent,
  createSalesOrderRealtimeScheduler,
  queueSalesOrderRealtimeEventAfterCommit
};
