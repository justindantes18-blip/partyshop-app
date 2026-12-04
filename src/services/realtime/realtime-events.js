const REALTIME_EVENTS = Object.freeze({
  BUSINESS_CLOSURES_CHANGED: "business_closures.changed",
  NOTIFICATION_CREATED: "notification.created",
  NOTIFICATION_UPDATED: "notification.updated",
  BOOKING_CREATED: "booking.created",
  BOOKING_UPDATED: "booking.updated",
  BOOKING_STATUS_CHANGED: "booking.status_changed",
  BOOKING_CANCELLATION_REQUESTED: "booking.cancellation_requested",
  BOOKING_CANCELLATION_UPDATED: "booking.cancellation_updated",
  PAYMENT_UPDATED: "payment.updated",
  CUSTOM_REQUEST_CREATED: "custom_request.created",
  CUSTOM_REQUEST_UPDATED: "custom_request.updated",
  CUSTOM_REQUEST_MESSAGE_CREATED: "custom_request.message_created",
  SALES_ORDER_CREATED: "sales_order.created",
  SALES_ORDER_UPDATED: "sales_order.updated",
  SALES_ORDER_PAYMENT_UPDATED: "sales_order.payment_updated",
  BOOKING_CONFLICT_INVALIDATED: "booking_conflict.invalidated"
});

const ALLOWED_REALTIME_EVENTS = new Set(
  Object.values(REALTIME_EVENTS)
);

function positiveInteger(value) {
  const number = Number(value || 0);

  return Number.isInteger(number) && number > 0
    ? number
    : null;
}

function sanitizeRealtimePayload(eventName, payload = {}) {
  if (!ALLOWED_REALTIME_EVENTS.has(eventName)) {
    return null;
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  if (eventName === REALTIME_EVENTS.BOOKING_CONFLICT_INVALIDATED || eventName === REALTIME_EVENTS.BUSINESS_CLOSURES_CHANGED) {
    return {};
  }

  if (eventName.startsWith("booking.")) {
    const bookingId = positiveInteger(payload.bookingId);
    return bookingId ? { bookingId } : null;
  }

  if (eventName.startsWith("payment.")) {
    const bookingId = positiveInteger(payload.bookingId);
    return bookingId ? { bookingId } : null;
  }

  if (eventName.startsWith("custom_request.")) {
    const requestId = positiveInteger(payload.requestId);
    return requestId ? { requestId } : null;
  }

  if (eventName.startsWith("sales_order.")) {
    const salesOrderId = positiveInteger(payload.salesOrderId);
    return salesOrderId ? { salesOrderId } : null;
  }

  if (eventName.startsWith("notification.")) {
    const notificationId = positiveInteger(payload.notificationId);

    if (
      eventName === REALTIME_EVENTS.NOTIFICATION_CREATED &&
      !notificationId
    ) {
      return null;
    }

    return notificationId ? { notificationId } : {};
  }

  return null;
}

module.exports = {
  REALTIME_EVENTS,
  ALLOWED_REALTIME_EVENTS,
  sanitizeRealtimePayload
};
