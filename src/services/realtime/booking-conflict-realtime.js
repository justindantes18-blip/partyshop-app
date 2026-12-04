const {
  REALTIME_EVENTS
} = require("./realtime-events");

const {
  realtimeService
} = require("./realtime-service");

const {
  runAfterTransactionCommit
} = require("../../database/transaction");

function createBookingConflictRealtimePublisher(service = realtimeService) {
  return function publishBookingConflictInvalidation() {
    return service.publishToBackoffice(
      REALTIME_EVENTS.BOOKING_CONFLICT_INVALIDATED,
      {}
    );
  };
}

const publishBookingConflictInvalidation =
  createBookingConflictRealtimePublisher();

function createBookingConflictRealtimeScheduler({
  queueAfterCommit = runAfterTransactionCommit,
  publish = publishBookingConflictInvalidation
} = {}) {
  return function queueBookingConflictInvalidationAfterCommit(connection) {
    return queueAfterCommit(connection, () => publish());
  };
}

const queueBookingConflictInvalidationAfterCommit =
  createBookingConflictRealtimeScheduler();

module.exports = {
  createBookingConflictRealtimePublisher,
  publishBookingConflictInvalidation,
  createBookingConflictRealtimeScheduler,
  queueBookingConflictInvalidationAfterCommit
};
