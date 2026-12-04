const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  CHECKOUT_ATTEMPT_STATUS,
  ACTIVE_CAPACITY_PROTECTION_STATUSES,
  TERMINAL_RELEASE_STATUSES,
  isCapacityProtectingCheckoutAttemptStatus,
  isTerminalReleaseCheckoutAttemptStatus
} = require("../src/services/checkout/checkout-attempt-status");

const {
  STALE_CANDIDATE_STATUSES,
  STALE_CLEANUP_BATCH_SIZE
} = require("../src/services/booking/rental-checkout-holds");

test("awaiting_payment with prepared, provider ambiguity, or manual review protects rental quantity", () => {
  for (const status of [
    CHECKOUT_ATTEMPT_STATUS.PREPARED,
    CHECKOUT_ATTEMPT_STATUS.PROVIDER_AMBIGUOUS,
    CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW
  ]) {
    assert.equal(isCapacityProtectingCheckoutAttemptStatus(status), true);
  }
});

test("definitive failed attempts are terminal release states", () => {
  assert.equal(isTerminalReleaseCheckoutAttemptStatus(CHECKOUT_ATTEMPT_STATUS.FAILED), true);
  assert.equal(isCapacityProtectingCheckoutAttemptStatus(CHECKOUT_ATTEMPT_STATUS.FAILED), false);
  assert.ok(TERMINAL_RELEASE_STATUSES.includes("cancelled"));
});

test("rental availability and Service Team holds share unresolved provider protection", () => {
  const rental = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-availability.js"), "utf8");
  const teams = fs.readFileSync(path.join(__dirname, "../src/services/booking/service-team-reservations.js"), "utf8");
  const dates = fs.readFileSync(path.join(__dirname, "../src/services/booking/event-date-reservations.js"), "utf8");
  assert.match(rental, /ACTIVE_CAPACITY_PROTECTION_STATUS_SQL/);
  assert.match(teams, /UNRESOLVED_PROVIDER_STATUS_SQL/);
  assert.match(dates, /UNRESOLVED_PROVIDER_STATUS_SQL/);
  assert.ok(ACTIVE_CAPACITY_PROTECTION_STATUSES.includes("provider_ambiguous"));
  assert.ok(ACTIVE_CAPACITY_PROTECTION_STATUSES.includes("provider_manual_review"));
});

test("normal expired prepared checkout still has the existing definitive release path", () => {
  const cleanup = fs.readFileSync(path.join(__dirname, "../src/services/booking/rental-checkout-holds.js"), "utf8");
  assert.match(cleanup, /currentDisposition === "expired"/);
  assert.match(cleanup, /releaseEventDates/);
  assert.match(cleanup, /releaseServiceTeams/);
  assert.match(cleanup, /SET status = 'failed'/);
});

test("manual review remains protected without consuming the bounded automatic cleanup batch", () => {
  assert.equal(STALE_CLEANUP_BATCH_SIZE, 50);
  assert.equal(STALE_CANDIDATE_STATUSES.includes(CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW), false);
  assert.equal(STALE_CANDIDATE_STATUSES.includes(CHECKOUT_ATTEMPT_STATUS.PROVIDER_AMBIGUOUS), true);
  assert.equal(isCapacityProtectingCheckoutAttemptStatus(CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW), true);
});
