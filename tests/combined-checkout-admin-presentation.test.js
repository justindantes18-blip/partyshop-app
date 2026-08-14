const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const {
  groupCombinedCheckoutTransactions,
  filterAdminTransactionPresentations
} = require("../src/services/finance/admin-transaction-presentation");

function allocation(overrides = {}) {
  return {
    id: 1,
    checkout_group_id: 44,
    checkout_code: "CHK-COMBINED-44",
    linked_booking_id: 12,
    linked_sales_order_id: 30,
    linked_booking_code: "BK-2026-0012",
    linked_order_code: "SO-2026-0030",
    customer_name: "Alex Rivera",
    paymongo_payment_id: "pay_event_one",
    allocation_payment_type: "partial_payment",
    receipt_no: "RCPT-BK-1",
    booking_id: 12,
    sales_order_id: null,
    amount: 250,
    balance_after: 750,
    ...overrides
  };
}

test("verified Booking and Shop Order allocations become one read-only payment presentation", () => {
  const booking = allocation();
  const shop = allocation({
    id: 2,
    receipt_no: "RCPT-SO-1",
    booking_id: null,
    sales_order_id: 30,
    amount: 150,
    balance_after: 100
  });
  const [group] = groupCombinedCheckoutTransactions([booking, shop]);

  assert.equal(group.is_combined_checkout, true);
  assert.equal(group.payment_type, "combined_checkout");
  assert.equal(group.booking_portion, 250);
  assert.equal(group.shop_order_portion, 150);
  assert.equal(group.collected_amount, 400);
  assert.equal(group.balance_after, 850);
  assert.equal(group.combined_remaining_balance, 850);
  assert.equal(group.checkout_payment_status, "partial");
  assert.equal(group.internal_allocation_count, 2);
  assert.equal(group.underlying_transactions.length, 2);
  assert.match(group.receipt_codes, /RCPT-BK-1/);
  assert.match(group.receipt_codes, /RCPT-SO-1/);
});

test("separate persisted payment events in one checkout group remain separate logical rows", () => {
  const rows = [
    allocation(),
    allocation({ id: 2, booking_id: null, sales_order_id: 30, receipt_no: "RCPT-SO-1", amount: 150 }),
    allocation({ id: 3, paymongo_payment_id: "pay_event_two", receipt_no: "RCPT-BK-2", amount: 100 }),
    allocation({ id: 4, paymongo_payment_id: "pay_event_two", booking_id: null, sales_order_id: 30, receipt_no: "RCPT-SO-2", amount: 50 })
  ];
  const groups = groupCombinedCheckoutTransactions(rows);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.collected_amount), [400, 150]);
});

test("standalone and incompletely linked records are never grouped by coincidence", () => {
  const standalone = allocation({ id: 10, checkout_group_id: null, linked_booking_id: null, linked_sales_order_id: null });
  const bookingOnly = allocation({ id: 11, paymongo_payment_id: "booking_only" });
  const mismatched = allocation({ id: 12, booking_id: null, sales_order_id: 99 });
  const result = groupCombinedCheckoutTransactions([standalone, bookingOnly, mismatched]);
  assert.equal(result.length, 3);
  assert.equal(result[0], standalone);
  assert.equal(result[1], bookingOnly);
  assert.equal(result[2], mismatched);
});

test("one grouped payment is searchable by either business code, receipt, checkout code, or customer", () => {
  const rows = groupCombinedCheckoutTransactions([
    allocation(),
    allocation({ id: 2, booking_id: null, sales_order_id: 30, receipt_no: "RCPT-SO-1", amount: 150 })
  ]);
  for (const search of ["BK-2026-0012", "SO-2026-0030", "RCPT-BK-1", "RCPT-SO-1", "CHK-COMBINED-44", "Alex Rivera"]) {
    assert.equal(filterAdminTransactionPresentations(rows, { search }).length, 1, search);
  }
  assert.equal(filterAdminTransactionPresentations(rows, { paymentType: "partial_payment" }).length, 1);
});

test("Staff presentation separates Booking operations, Shop Order items, and concise combined payment proof", () => {
  const bookingDesk = read("public/js/admin/features/ops-booking-desk.js");
  const ledger = read("public/js/admin/features/ops-ledger.js");
  const salesRoute = read("src/routes/admin/admin-sales-routes.js");
  const salesOrderRoute = read("src/routes/admin/admin-sales-order-routes.js");
  const bookingContents = bookingDesk.slice(bookingDesk.indexOf("function renderWhatTheyOrdered"), bookingDesk.indexOf("function renderLinkedShopOrder"));
  const combinedPayment = ledger.slice(ledger.indexOf("function combinedPaymentDetailHtml"), ledger.indexOf("function salesOrderReceiptHtml"));

  assert.doesNotMatch(bookingContents, /shop_items|Shop Items/);
  assert.match(bookingDesk, /Linked Shop Order/);
  assert.match(bookingDesk, /data-open-linked-sales-order/);
  assert.match(salesOrderRoute, /cg\.booking_id AS linked_booking_id/);
  assert.match(salesOrderRoute, /b\.booking_code AS linked_booking_code/);
  assert.match(combinedPayment, /Booking Portion/);
  assert.match(combinedPayment, /Shop Order Portion/);
  assert.match(combinedPayment, /data-open-payment-booking/);
  assert.match(combinedPayment, /data-open-payment-sales-order/);
  assert.doesNotMatch(combinedPayment, /salesOrderItemsHtml|bookingReceiptItemsHtml/);
  assert.match(ledger, /Combined Payment Receipt/);
  assert.match(salesRoute, /groupCombinedCheckoutTransactions/);
  assert.doesNotMatch(salesRoute, /\b(?:INSERT|UPDATE|DELETE)\b/i);
});
