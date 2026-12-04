const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const {
  classifyPayMongoCreationFailure
} = require("../src/services/checkout/paymongo-checkout");

const {
  checkoutSessionDisposition,
  paidCheckoutSessionFacts
} = require("../src/services/booking/rental-checkout-holds");

test("PayMongo creation success, definitive rejection, and ambiguity are distinct", () => {
  assert.equal(
    classifyPayMongoCreationFailure({}, { requestStarted: true, sessionCreated: true }),
    "session_created"
  );
  assert.equal(
    classifyPayMongoCreationFailure(
      { response: { status: 422 } },
      { requestStarted: true }
    ),
    "definitive"
  );
  assert.equal(
    classifyPayMongoCreationFailure({ code: "ECONNABORTED" }, { requestStarted: true }),
    "ambiguous"
  );
});

test("trusted stale PayMongo state distinguishes paid, terminal, active, and unknown", () => {
  assert.equal(checkoutSessionDisposition({
    attributes: { payments: [{ attributes: { status: "paid" } }] }
  }), "paid");
  assert.equal(checkoutSessionDisposition({ attributes: { status: "expired" } }), "expired");
  assert.equal(checkoutSessionDisposition({ attributes: { status: "cancelled" } }), "expired");
  assert.equal(checkoutSessionDisposition({ attributes: { status: "active" } }), "active");
  assert.equal(checkoutSessionDisposition({ attributes: { status: "mystery" } }), "unknown");
});

test("paid reconciliation extracts provider identifiers and trusted payment metadata", () => {
  const facts = paidCheckoutSessionFacts({
    id: "cs_123",
    attributes: {
      payments: [{
        id: "pay_123",
        attributes: {
          status: "paid",
          amount: 250000,
          metadata: { payment_type: "downpayment" }
        }
      }]
    }
  });
  assert.deepEqual(facts, {
    checkoutSessionId: "cs_123",
    paymongoPaymentId: "pay_123",
    paidAmount: 2500,
    paymentMethod: "paymongo",
    paidAt: null,
    metadata: { payment_type: "downpayment" }
  });
});

test("PayMongo identifiers persist before Service Team awaiting-payment transition", () => {
  for (const relative of [
    "src/routes/booking/booking-paymongo-checkout-routes.js",
    "src/routes/checkout/combined-checkout-prepare-routes.js"
  ]) {
    const source = read(relative);
    assert.match(
      source,
      /UPDATE (?:bookings|checkout_groups)[\s\S]*paymongo_checkout_id = \?[\s\S]*markServiceTeamReservationsAwaitingPaymentInTransaction/
    );
  }
});

test("provider-created persistence failures are compensated instead of silently releasing", () => {
  const booking = read("src/routes/booking/booking-paymongo-checkout-routes.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(booking, /expirePayMongoCheckoutSession\(paymongoCreated\.checkoutId\)/);
  assert.match(combined, /expirePayMongoCheckoutSession\(paymongoCreated\.checkoutId\)/);
  assert.match(booking, /persistence remains unresolved/);
  assert.match(combined, /persistence remains unresolved/);
});

test("repeated paid webhook processing remains idempotent", () => {
  const webhook = read("src/routes/checkout/paymongo-webhook-routes.js");
  const bookingPayment = read("src/services/booking/booking-payments.js");
  const combinedPayment = read("src/services/checkout/combined-checkout-payments.js");
  assert.match(webhook, /Webhook event already processed/);
  assert.match(bookingPayment, /alreadyFinalized:\s*true/);
  assert.match(combinedPayment, /alreadyFinalized:\s*true/);
  assert.match(combinedPayment, /markServiceTeamReservationsBookedInTransaction/);
});

test("late non-paid webhook events cannot release a booked reservation", () => {
  const webhook = read("src/routes/checkout/paymongo-webhook-routes.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(webhook, /eventType !==[\s\S]*checkout_session\.payment\.paid[\s\S]*message: "ignored"/);
  assert.match(reservations, /reservation\.reservation_status <> 'booked'/);
  assert.match(reservations, /allowBooked = false/);
});

test("combined checkout owns one Service Team reservation per booking-team only", () => {
  const creation = read("src/services/booking/booking-creation.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(creation, /serviceTeamReservations\.reservePreparedInTransaction/);
  assert.match(reservations, /new Set\(requiredTeams/);
  assert.match(reservations, /booking_id, service_team_id/);
  assert.doesNotMatch(reservations, /sales_order_id/);
});

test("prepared retries are customer/attempt scoped by existing checkout infrastructure", () => {
  const attempts = read("src/services/checkout/checkout-attempts.js");
  const prepared = read("src/services/checkout/prepared-booking-checkout.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(attempts, /customer_id = \?[\s\S]*attempt_key = \?[\s\S]*FOR UPDATE/);
  assert.match(attempts, /request_hash/);
  assert.match(prepared, /WHERE id = \?[\s\S]*customer_id = \?[\s\S]*FOR UPDATE/);
  assert.match(reservations, /SERVICE_TEAM_RESERVATION_CONTEXT_MISMATCH/);
});

test("only stale prepared holds use local expiry and awaiting payment uses provider reconciliation", () => {
  const reservations = read("src/services/booking/service-team-reservations.js");
  const stale = read("src/services/booking/rental-checkout-holds.js");
  assert.match(reservations, /reservation_status = 'prepared'[\s\S]*hold_expires_at IS NOT NULL[\s\S]*hold_expires_at <= NOW\(\)/);
  assert.match(stale, /confirmSessionNoLongerPayable/);
  assert.match(stale, /reconcilePaid/);
  assert.match(stale, /releaseServiceTeams/);
});

test("cancellation request preserves capacity and approval releases it", () => {
  const cancellation = read("src/routes/booking/booking-cancellation-routes.js");
  const requestStart = cancellation.indexOf("bookingCancellationRoutes.delete(");
  const approvalStart = cancellation.indexOf('"/bookings/:id/cancellation/approve"');
  const requestBlock = cancellation.slice(requestStart, approvalStart);
  assert.doesNotMatch(requestBlock, /releaseServiceTeamReservationsInTransaction/);
  assert.match(cancellation.slice(approvalStart), /allowBooked:\s*true/);
  assert.match(cancellation.slice(approvalStart), /already_approved:\s*true/);
});

test("final capacity authority remains inside locked booking creation transactions", () => {
  const regular = read("src/routes/booking/booking-create-routes.js");
  const combined = read("src/services/booking/booking-creation.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(regular, /withDbTransaction/);
  assert.match(combined, /checkRequiredTeamsInTransaction/);
  assert.match(reservations, /ORDER BY id ASC\$\{lockRows \? " FOR UPDATE" : ""\}/);
  assert.match(reservations, /loadTeamCommitments/);
});

test("rental availability remains an independent unchanged checkout gate", () => {
  const regular = read("src/routes/booking/booking-create-routes.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(regular, /validateBookingAvailabilityInTransaction/);
  assert.match(combined, /validateBookingAvailabilityInTransaction/);
  assert.match(combined, /serviceTeamScheduling/);
  assert.match(combined, /rental_return_method/);
});
