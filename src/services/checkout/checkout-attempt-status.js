const CHECKOUT_ATTEMPT_STATUS = Object.freeze({
  PREPARED: "prepared",
  PROCESSING: "processing",
  AWAITING_PAYMENT: "awaiting_payment",
  PROVIDER_AMBIGUOUS: "provider_ambiguous",
  PROVIDER_MANUAL_REVIEW: "provider_manual_review",
  PAID: "paid",
  FAILED: "failed",
  CANCELLED: "cancelled",
  EXPIRED: "expired"
});

const ACTIVE_CAPACITY_PROTECTION_STATUSES = Object.freeze([
  CHECKOUT_ATTEMPT_STATUS.PREPARED,
  CHECKOUT_ATTEMPT_STATUS.PROCESSING,
  CHECKOUT_ATTEMPT_STATUS.AWAITING_PAYMENT,
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_AMBIGUOUS,
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW,
  CHECKOUT_ATTEMPT_STATUS.PAID
]);

const UNRESOLVED_PROVIDER_STATUSES = Object.freeze([
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_AMBIGUOUS,
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW
]);

const TERMINAL_RELEASE_STATUSES = Object.freeze([
  CHECKOUT_ATTEMPT_STATUS.FAILED,
  CHECKOUT_ATTEMPT_STATUS.CANCELLED,
  CHECKOUT_ATTEMPT_STATUS.EXPIRED
]);

function normalizeCheckoutAttemptStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function isCapacityProtectingCheckoutAttemptStatus(value) {
  return ACTIVE_CAPACITY_PROTECTION_STATUSES.includes(
    normalizeCheckoutAttemptStatus(value)
  );
}

function isUnresolvedProviderCheckoutAttemptStatus(value) {
  return UNRESOLVED_PROVIDER_STATUSES.includes(
    normalizeCheckoutAttemptStatus(value)
  );
}

function isTerminalReleaseCheckoutAttemptStatus(value) {
  return TERMINAL_RELEASE_STATUSES.includes(
    normalizeCheckoutAttemptStatus(value)
  );
}

function checkoutAttemptStatusSqlList(statuses) {
  return (statuses || [])
    .map(status => `'${String(status).replace(/'/g, "''")}'`)
    .join(", ");
}

const ACTIVE_CAPACITY_PROTECTION_STATUS_SQL = checkoutAttemptStatusSqlList(
  ACTIVE_CAPACITY_PROTECTION_STATUSES
);
const UNRESOLVED_PROVIDER_STATUS_SQL = checkoutAttemptStatusSqlList(
  UNRESOLVED_PROVIDER_STATUSES
);

module.exports = {
  CHECKOUT_ATTEMPT_STATUS,
  ACTIVE_CAPACITY_PROTECTION_STATUSES,
  ACTIVE_CAPACITY_PROTECTION_STATUS_SQL,
  UNRESOLVED_PROVIDER_STATUSES,
  UNRESOLVED_PROVIDER_STATUS_SQL,
  TERMINAL_RELEASE_STATUSES,
  normalizeCheckoutAttemptStatus,
  isCapacityProtectingCheckoutAttemptStatus,
  isUnresolvedProviderCheckoutAttemptStatus,
  isTerminalReleaseCheckoutAttemptStatus,
  checkoutAttemptStatusSqlList
};
