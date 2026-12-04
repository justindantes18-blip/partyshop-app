const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  canonicalBookingCollectionTransaction,
  insertBookingCollectionTransactionInTransaction
} = require("../src/services/finance/booking-transaction-finalization");
const {
  buildTrustedCollectionLedgerRows,
  summarizeTrustedCollectionRows
} = require("../src/services/finance/trusted-collection-ledger");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

test("full cash collection has one canonical successful transaction state", async () => {
  let captured;
  const record = await insertBookingCollectionTransactionInTransaction(
    { name: "connection" },
    {
      bookingId: 15,
      receiptNo: "RCPT-BK-15-001",
      paymentType: "full_payment",
      totalAmount: 25000,
      amount: 25000,
      balanceAfter: 0,
      method: "cash",
      paymentStatus: "paid",
      sourceType: "manual_booking_payment",
      sourceLabel: "attempt-key-123456"
    },
    async (connection, sql, params) => {
      captured = { connection, sql, params };
    }
  );

  assert.equal(record.status, "paid");
  assert.equal(record.payment_status, "paid");
  assert.equal(record.amount, 25000);
  assert.equal(record.amount_paid, 25000);
  assert.equal(record.payment_method, "cash");
  assert.match(captured.sql, /amount_paid/);
  assert.match(captured.sql, /payment_status/);
  assert.match(captured.sql, /transaction_date/);
  assert.match(captured.sql, /paid_at/);
  assert.deepEqual(captured.params.slice(4, 11), [
    25000,
    25000,
    0,
    "cash",
    "cash",
    "paid",
    "paid"
  ]);

  const ledgerRows = buildTrustedCollectionLedgerRows({
    transactions: [{
      id: 1,
      ...record,
      paid_at: "2026-08-28 09:00:00"
    }]
  });
  assert.equal(ledgerRows.length, 1);
  assert.equal(summarizeTrustedCollectionRows(ledgerRows).total, 25000);
});

test("PayMongo full collection uses the same canonical state and provider evidence", () => {
  const record = canonicalBookingCollectionTransaction({
    bookingId: 16,
    receiptNo: "RCPT-BK-16-001",
    paymentType: "full_payment",
    totalAmount: 25000,
    amount: 25000,
    balanceAfter: 0,
    method: "gcash",
    paymentStatus: "paid",
    checkoutSessionId: "cs_test_16",
    paymongoPaymentId: "pay_test_16"
  });

  assert.equal(record.status, "paid");
  assert.equal(record.payment_status, "paid");
  assert.equal(record.amount_paid, record.amount);
  assert.equal(record.paymongo_checkout_id, "cs_test_16");
  assert.equal(record.paymongo_payment_id, "pay_test_16");
});

test("partial and final Booking collections preserve collected amount and balance state", () => {
  const partial = canonicalBookingCollectionTransaction({
    bookingId: 20,
    receiptNo: "RCPT-BK-20-001",
    paymentType: "partial_payment",
    totalAmount: 25000,
    amount: 10000,
    balanceAfter: 15000,
    method: "gcash",
    paymentStatus: "partial"
  });
  const final = canonicalBookingCollectionTransaction({
    bookingId: 20,
    receiptNo: "RCPT-BK-20-002",
    paymentType: "final_payment",
    totalAmount: 25000,
    amount: 15000,
    balanceAfter: 0,
    method: "gcash",
    paymentStatus: "paid"
  });

  assert.deepEqual(
    [partial.status, partial.payment_status, partial.amount_paid, partial.balance_after],
    ["paid", "partial", 10000, 15000]
  );
  assert.deepEqual(
    [final.status, final.payment_status, final.amount_paid, final.balance_after],
    ["paid", "paid", 15000, 0]
  );
  assert.equal(partial.amount + final.amount, 25000);
});

test("canonical writer rejects contradictory successful payment states", () => {
  assert.throws(() => canonicalBookingCollectionTransaction({
    bookingId: 21,
    receiptNo: "RCPT-BK-21-001",
    paymentType: "full_payment",
    totalAmount: 25000,
    amount: 25000,
    balanceAfter: 0,
    method: "cash",
    paymentStatus: "pending"
  }), /paid or partial/);

  assert.throws(() => canonicalBookingCollectionTransaction({
    bookingId: 21,
    receiptNo: "RCPT-BK-21-001",
    paymentType: "full_payment",
    totalAmount: 25000,
    amount: 25000,
    balanceAfter: 100,
    method: "cash",
    paymentStatus: "paid"
  }), /cannot retain a balance/);
});

test("cash, direct manual, and PayMongo Booking flows share the canonical writer", () => {
  const manualQr = read("src/routes/booking/booking-manual-payment-routes.js");
  const manualApi = read("src/routes/booking/booking-payment-routes.js");
  const paymongo = read("src/services/booking/booking-payments.js");

  for (const source of [manualQr, manualApi, paymongo]) {
    assert.match(source, /insertBookingCollectionTransactionInTransaction/);
    assert.doesNotMatch(source, /INSERT INTO transactions/);
  }
  assert.match(paymongo, /checkoutSessionId,[\s\S]*paymongoPaymentId/);
  assert.match(manualApi, /currentAmountPaid > 0[\s\S]*"final_payment"/);
});

test("manual Booking updates keep all cumulative payment aliases atomic", () => {
  const manualQr = read("src/routes/booking/booking-manual-payment-routes.js");
  const manualApi = read("src/routes/booking/booking-payment-routes.js");

  for (const source of [manualQr, manualApi]) {
    assert.match(source, /withDbTransaction/);
    assert.match(source, /amount_paid = \?/);
    assert.match(source, /paid_amount = \?/);
    assert.match(source, /balance = \?/);
    assert.match(source, /payment_status = \?/);
    assert.match(source, /paid_at = NOW\(\)/);
  }
});

test("duplicate payment safeguards remain in every Booking finalization flow", () => {
  const manualQr = read("src/routes/booking/booking-manual-payment-routes.js");
  const manualApi = read("src/routes/booking/booking-payment-routes.js");
  const paymongo = read("src/services/booking/booking-payments.js");

  assert.match(manualQr, /source_label = \?[\s\S]*FOR UPDATE/);
  assert.match(manualApi, /source_label = \?[\s\S]*FOR UPDATE/);
  assert.match(paymongo, /paymongo_payment_id = \?[\s\S]*paymongo_checkout_id = \?[\s\S]*FOR UPDATE/);
  assert.match(paymongo, /alreadyFinalized: true/);
});

test("guarded repair reports contradictions and is inert by default", () => {
  const repair = read("docs/booking-transaction-payment-state-repair.sql");

  assert.match(repair, /safe_repair_eligible/);
  assert.match(repair, /booking_payment_status/);
  assert.match(repair, /booking_amount_paid/);
  assert.match(repair, /booking_paid_amount/);
  assert.match(repair, /booking_balance/);
  assert.match(repair, /booking_paid_at/);
  assert.match(repair, /has_idempotency_evidence/);
  assert.match(repair, /has_provider_payment_evidence/);
  assert.match(repair, /SET @apply_verified_transaction_repair = 0/);
  assert.match(repair, /WHERE @apply_verified_transaction_repair = 1/);
  assert.match(repair, /ROLLBACK/);
  assert.doesNotMatch(repair, /WHERE\s+t\.id\s+IN/i);
});

test("Operational Review text is ASCII-safe and admin HTML declares UTF-8", () => {
  const conflictUi = read("public/js/admin/features/ops-booking-conflicts.js");
  const adminHtml = read("public/admin.html");

  assert.match(adminHtml, /<meta charset="UTF-8">/i);
  assert.match(conflictUi, /TIGHT TRANSITION - \$\{formatBookingConflictMinutes/);
  assert.match(conflictUi, /Previous Venue to Party Shop/);
  assert.match(conflictUi, /Party Shop to Next Venue/);
  assert.doesNotMatch(conflictUi, /[^\x00-\x7F]/);
  assert.doesNotMatch(conflictUi, /Ã|Â|â/);
});
