const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

const queryPath = require.resolve("../src/database/query");
const transactionPath = require.resolve("../src/database/transaction");
const eventDatesPath = require.resolve("../src/services/booking/event-date-reservations");
const serviceTeamsPath = require.resolve("../src/services/booking/service-team-reservations");
const movementsPath = require.resolve("../src/services/inventory/inventory-movements");
const bookingRealtimePath = require.resolve("../src/services/realtime/booking-realtime");
const paymentRealtimePath = require.resolve("../src/services/realtime/payment-realtime");
const notificationsPath = require.resolve("../src/services/notifications/notifications");

const state = {
  bookingStatus: "cancelled",
  financialRecords: [],
  sql: [],
  reservations: [],
  teams: [],
  movements: [],
  bookingEvents: [],
  paymentEvents: []
};

function bookingRow() {
  return {
    id: 77,
    booking_code: "BK-LATE-77",
    customer_id: 25,
    customer_name: "Customer A",
    event_type: "Birthday",
    subtotal: 1000,
    amount: 1000,
    downpayment_required: 500,
    amount_paid: 0,
    payment_status: "unpaid",
    stock_deducted: 0,
    status: state.bookingStatus
  };
}

async function transactionQuery(_connection, sql, params = []) {
  state.sql.push({ sql, params });

  if (/SELECT[\s\S]*FROM bookings[\s\S]*FOR UPDATE/i.test(sql)) {
    return [bookingRow()];
  }
  if (/SELECT COUNT\(\*\) AS total[\s\S]*FROM transactions/i.test(sql)) {
    return [{ total: state.financialRecords.length }];
  }
  if (/SELECT id[\s\S]*FROM transactions[\s\S]*paymongo_payment_id/i.test(sql)) {
    return state.financialRecords.length ? [{ id: 901 }] : [];
  }
  if (/INSERT INTO transactions/i.test(sql)) {
    state.financialRecords.push({ sql, params });
    return { insertId: 901, affectedRows: 1 };
  }
  if (/FROM booking_items bi[\s\S]*JOIN inventory/i.test(sql)) {
    return [];
  }
  return { affectedRows: 1 };
}

require.cache[queryPath] = {
  id: queryPath,
  filename: queryPath,
  loaded: true,
  exports: { transactionQuery, dbQuery: async () => [] }
};
require.cache[transactionPath] = {
  id: transactionPath,
  filename: transactionPath,
  loaded: true,
  exports: {
    withDbTransaction: async work => work({}),
    runAfterTransactionCommit() { return true; }
  }
};
require.cache[eventDatesPath] = {
  id: eventDatesPath,
  filename: eventDatesPath,
  loaded: true,
  exports: {
    async updateBookingEventDateReservationStatusInTransaction(...args) {
      state.reservations.push(args);
    }
  }
};
require.cache[serviceTeamsPath] = {
  id: serviceTeamsPath,
  filename: serviceTeamsPath,
  loaded: true,
  exports: {
    async markServiceTeamReservationsBookedInTransaction(...args) {
      state.teams.push(args);
    }
  }
};
require.cache[movementsPath] = {
  id: movementsPath,
  filename: movementsPath,
  loaded: true,
  exports: {
    async logInventoryMovement(...args) {
      state.movements.push(args);
    }
  }
};
require.cache[bookingRealtimePath] = {
  id: bookingRealtimePath,
  filename: bookingRealtimePath,
  loaded: true,
  exports: {
    queueBookingRealtimeEventAfterCommit(_connection, event) {
      state.bookingEvents.push(event);
    }
  }
};
require.cache[paymentRealtimePath] = {
  id: paymentRealtimePath,
  filename: paymentRealtimePath,
  loaded: true,
  exports: {
    queuePaymentRealtimeEventAfterCommit(_connection, event) {
      state.paymentEvents.push(event);
    }
  }
};
require.cache[notificationsPath] = {
  id: notificationsPath,
  filename: notificationsPath,
  loaded: true,
  exports: { createNotification: async () => ({}) }
};

const {
  finalizeBookingPaymentInTransaction
} = require("../src/services/booking/booking-payments");

const {
  assertBookingAcceptsPayment
} = require("../src/routes/booking/booking-paymongo-checkout-routes");

function resetState(status) {
  state.bookingStatus = status;
  state.financialRecords = [];
  state.sql = [];
  state.reservations = [];
  state.teams = [];
  state.movements = [];
  state.bookingEvents = [];
  state.paymentEvents = [];
}

test("cancelled and canceled bookings are rejected before checkout creation or reuse", () => {
  const checkoutSource = read(
    "src/routes/booking/booking-paymongo-checkout-routes.js"
  );
  const initialStatusLoad = checkoutSource.indexOf(
    "amount_paid, balance, payment_status, checkout_group_id,"
  );
  const initialGuard = checkoutSource.indexOf(
    "assertBookingAcceptsPayment(booking.status)"
  );
  const providerCreation = checkoutSource.indexOf(
    "createPayMongoCheckoutSession({"
  );

  assert.ok(initialStatusLoad >= 0);
  assert.match(
    checkoutSource.slice(initialStatusLoad, initialStatusLoad + 180),
    /status/
  );
  assert.ok(initialGuard > initialStatusLoad && initialGuard < providerCreation);
  assert.match(checkoutSource, /b\.status AS booking_status/);
  assert.match(checkoutSource, /assertBookingAcceptsPayment\(group\.booking_status\)/);
  assert.match(checkoutSource, /\["cancelled", "canceled"\]/);
  assert.match(checkoutSource, /code: "BOOKING_CANCELLED"/);
  assert.ok((checkoutSource.match(/SELECT status[\s\S]{0,180}FOR UPDATE/g) || []).length >= 2);
  for (const status of ["cancelled", "canceled", " CANCELLED "]) {
    assert.throws(
      () => assertBookingAcceptsPayment(status),
      error => error?.statusCode === 409 && error?.code === "BOOKING_CANCELLED"
    );
  }
  assert.doesNotThrow(() => assertBookingAcceptsPayment("pending"));
  assert.doesNotThrow(() => assertBookingAcceptsPayment("confirmed"));
  assert.doesNotThrow(() => assertBookingAcceptsPayment("completed"));
});

test("late PayMongo capture remains auditable while a cancelled booking stays operationally untouched", async () => {
  resetState("cancelled");
  const result = await finalizeBookingPaymentInTransaction({}, {
    bookingId: 77,
    checkoutSessionId: "cs_late_77",
    paymongoPaymentId: "pay_late_77",
    paidAmount: 500,
    paymentType: "remaining_balance"
  });

  assert.equal(result.lateCancelledPayment, true);
  assert.equal(result.booking.status, "cancelled");
  assert.equal(state.financialRecords.length, 1);
  assert.ok(state.financialRecords[0].params.includes("cancelled_booking_capture"));
  assert.ok(state.financialRecords[0].params.includes("paymongo_cancelled_booking_capture"));
  assert.match(
    state.financialRecords[0].params.join(" "),
    /manual reconciliation or refund review required/i
  );
  assert.equal(state.reservations.length, 0);
  assert.equal(state.teams.length, 0);
  assert.equal(state.movements.length, 0);
  assert.equal(state.bookingEvents.length, 0);
  assert.equal(state.paymentEvents.length, 1);
  assert.equal(
    state.sql.some(entry => /UPDATE inventory/i.test(entry.sql)),
    false
  );
  assert.equal(
    state.sql.some(entry => /Reservation confirmed by payment/i.test(entry.sql)),
    false
  );
  const bookingUpdate = state.sql.find(entry => /UPDATE bookings/i.test(entry.sql));
  assert.ok(bookingUpdate);
  assert.doesNotMatch(bookingUpdate.sql, /(?:^|\n)\s*status\s*=/i);
});

test("duplicate late PayMongo finalization does not duplicate its financial record", async () => {
  resetState("canceled");
  const options = {
    bookingId: 77,
    checkoutSessionId: "cs_duplicate_77",
    paymongoPaymentId: "pay_duplicate_77",
    paidAmount: 500,
    paymentType: "downpayment"
  };

  const first = await finalizeBookingPaymentInTransaction({}, options);
  const second = await finalizeBookingPaymentInTransaction({}, options);
  assert.equal(first.lateCancelledPayment, true);
  assert.equal(second.alreadyFinalized, true);
  assert.equal(state.financialRecords.length, 1);
  assert.equal(state.bookingEvents.length, 0);
  assert.equal(state.paymentEvents.length, 1);
});

test("normal active PayMongo booking payment retains confirmation behavior", async () => {
  resetState("pending");
  const result = await finalizeBookingPaymentInTransaction({}, {
    bookingId: 77,
    checkoutSessionId: "cs_normal_77",
    paymongoPaymentId: "pay_normal_77",
    paidAmount: 500,
    paymentType: "downpayment"
  });

  assert.equal(result.lateCancelledPayment, undefined);
  assert.equal(result.alreadyFinalized, false);
  assert.equal(state.financialRecords.length, 1);
  assert.equal(state.reservations.length, 1);
  assert.equal(state.teams.length, 1);
  assert.equal(state.bookingEvents.length, 1);
  assert.equal(state.paymentEvents.length, 1);
  const bookingUpdate = state.sql.find(entry => /UPDATE bookings/i.test(entry.sql));
  assert.match(bookingUpdate.sql, /status = \?/i);
  assert.ok(bookingUpdate.params.includes("confirmed"));
});

test("combined zero-allocation custom package cannot be reactivated after cancellation", () => {
  const source = read("src/services/checkout/combined-checkout-payments.js");
  const cancelledGuard = source.indexOf("const cancelledCustomPackage");
  const confirmationUpdate = source.indexOf("status = 'confirmed'", cancelledGuard);
  assert.ok(cancelledGuard >= 0 && confirmationUpdate > cancelledGuard);
  assert.match(
    source.slice(cancelledGuard, confirmationUpdate),
    /if \(cancelledCustomPackage\)[\s\S]*alreadyFinalized: true[\s\S]*else/
  );
});
