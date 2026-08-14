const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  calculateTrustedCheckoutPayment
} = require("../src/utils/checkout/checkout-payment");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

test("50% applies once to the whole combined total and allocates proportionally", () => {
  const payment = calculateTrustedCheckoutPayment({
    bookingSubtotal: 1500,
    salesSubtotal: 500,
    paymentOption: "downpayment"
  });

  assert.deepEqual(payment, {
    bookingPaymentRequired: 750,
    salesPaymentRequired: 250,
    paymentRequiredNow: 1000,
    remainingBookingBalance: 1000,
    remainingCombinedBalance: 1000
  });
});

test("full payment applies to the whole combined total", () => {
  const payment = calculateTrustedCheckoutPayment({
    bookingSubtotal: 1500,
    salesSubtotal: 500,
    paymentOption: "full"
  });

  assert.equal(payment.bookingPaymentRequired, 1500);
  assert.equal(payment.salesPaymentRequired, 500);
  assert.equal(payment.paymentRequiredNow, 2000);
  assert.equal(payment.remainingCombinedBalance, 0);
});

test("frontend rental-only classification ignores Shop Items", () => {
  const checkoutUi = read("public/js/customer/features/checkout.js");
  assert.match(checkoutUi, /filter\(item => String\(item\.item_type \|\| ""\)\.toLowerCase\(\) !== "for_sale"\)/);
  assert.match(checkoutUi, /\["for_rent", "event_addon"\]\.includes/);
});

test("combined balance payment remains one group payment and stock is deducted once", () => {
  const route = read("src/routes/booking/booking-paymongo-checkout-routes.js");
  const finalizer = read("src/services/checkout/combined-checkout-payments.js");
  const salesPayments = read("src/services/sales/sales-order-payments.js");

  assert.match(route, /payment_for: "combined_checkout"/);
  assert.match(route, /payment_type: "remaining_balance"/);
  assert.match(finalizer, /bookingOutstanding - bookingAllocation[\s\S]*salesOutstanding - salesAllocation/);
  assert.match(salesPayments, /if \(Number\(order\.stock_deducted \|\| 0\) !== 1\)/);
});

test("combined status sums Booking amount and Sales amount_paid for the latest PayMongo payment", () => {
  const statusRoute = read("src/routes/checkout/combined-checkout-status-routes.js");
  assert.match(statusRoute, /WHEN t\.booking_id = cg\.booking_id[\s\S]*COALESCE\(t\.amount, t\.amount_paid, 0\)/);
  assert.match(statusRoute, /WHEN t\.sales_order_id = cg\.sales_order_id[\s\S]*COALESCE\(t\.amount_paid, t\.amount, 0\)/);

  const payment = calculateTrustedCheckoutPayment({
    bookingSubtotal: 1500,
    salesSubtotal: 250,
    paymentOption: "50_percent"
  });
  assert.equal(payment.paymentRequiredNow, 875);
  assert.equal(payment.bookingPaymentRequired, 750);
  assert.equal(payment.salesPaymentRequired, 125);
  assert.equal(payment.remainingCombinedBalance, 875);
});

test("combined success modal exposes one Booking and one Combined Receipt action", () => {
  const paymentsUi = read("public/js/customer/features/payments.js");
  assert.match(paymentsUi, /isCombinedCheckout[\s\S]*Combined Booking[\s\S]*View Combined Receipt/);
  const combinedBranch = paymentsUi.match(/isCombinedCheckout\s*\? `([\s\S]*?)`\s*: isCustomPackage/)?.[1] || "";
  assert.doesNotMatch(combinedBranch, /Shop Order|View Order|openCustomerSalesReceipt/);
});
