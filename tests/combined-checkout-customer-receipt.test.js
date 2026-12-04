const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const bookingReceipt = read("src/routes/booking/booking-receipt-routes.js");
const trustedBookingReceipt = read("src/services/booking/trusted-booking-receipt.js");
const bookingReceiptBackend = `${bookingReceipt}\n${trustedBookingReceipt}`;
const customerOrders = read("src/routes/sales/customer-sales-order-routes.js");
const receiptUi = read("public/js/customer/features/receipts.js");
const bookingUi = read("public/js/customer/features/bookings.js");
const orderUi = read("public/js/customer/features/sales-orders.js");
const css = read("public/css/style.css");
const printCss = read("public/css/booking-receipt-print.css");

const {
  createCustomPackageBookingIdentity,
  withCustomPackageBookingIdentity,
  customerBookingDisplayModel
} = require("../src/services/booking/customer-booking-display");

test("booking-only checkouts retain normal Booking payment receipts", () => {
  assert.match(bookingReceipt, /if \(!bookingDisplay\?\.is_combined_checkout\) \{\s*return res\.json\(normalizedReceipts\)/);
  const display = customerBookingDisplayModel({
    id: 1,
    package_name: "Birthday Package",
    subtotal: 10000,
    amount_paid: 5000,
    balance: 5000
  });
  assert.equal(display.is_combined_checkout, false);
  assert.equal(display.amount_paid, 5000);
});

test("standalone Sales Orders retain their receipt while linked orders are server-filtered", () => {
  assert.match(receiptUi, /Digital Order Receipt/);
  assert.equal((customerOrders.match(/AND b\.id IS NULL/g) || []).length, 2);
});

test("combined Booking, Rentals, and Shop Items render one grouped Combined Receipt", () => {
  assert.match(bookingReceipt, /loadTrustedBookingReceipt/);
  assert.match(trustedBookingReceipt, /combined_receipt: booking\.is_combined_checkout/);
  assert.match(receiptUi, /detailHeading[\s\S]*?"Custom Package Details"[\s\S]*?"Booking Details"/);
  assert.match(receiptUi, /<h3>\$\{detailHeading\}<\/h3>/);
  assert.match(receiptUi, /<h3>Services<\/h3>/);
  assert.match(receiptUi, /<h3>Rentals<\/h3>/);
  assert.match(receiptUi, /<h3>Shop Items<\/h3>/);
  assert.match(receiptUi, /rentals\.length \? `<section/);
  assert.match(receiptUi, /shopItems\.length \? `<section/);
  assert.match(receiptUi, /<h3>Payment Summary<\/h3>/);
});

test("combined totals and paid values are composed only from persisted server records", () => {
  assert.match(bookingReceipt, /cg\.booking_subtotal AS checkout_booking_subtotal/);
  assert.match(bookingReceipt, /cg\.sales_subtotal AS checkout_sales_subtotal/);
  assert.match(bookingReceipt, /so\.amount_paid AS linked_sales_amount_paid/);
  assert.match(trustedBookingReceipt, /bookingRow\.amount_paid \|\| bookingRow\.paid_amount/);
  assert.match(receiptUi, /combinedReceipt\.booking_subtotal/);
  assert.match(receiptUi, /combinedReceipt\.shop_items_subtotal/);
  assert.doesNotMatch(bookingReceiptBackend, /req\.body\.(?:amount|subtotal|customer_id|sales_order_id)/);
});

test("50% combined payment leaves one remaining combined balance", () => {
  const display = customerBookingDisplayModel({
    id: 3,
    checkout_group_id: 7,
    linked_sales_order_id: 9,
    package_name: "Birthday Package",
    checkout_booking_subtotal: 10000,
    checkout_sales_subtotal: 2000,
    amount_paid: 5000,
    linked_sales_amount_paid: 1000,
    balance: 5000
  });
  assert.equal(display.is_combined_checkout, true);
  assert.equal(display.total, 12000);
  assert.equal(display.amount_paid, 6000);
  assert.equal(display.balance, 6000);
  assert.match(receiptUi, /Combined Total/);
  assert.match(receiptUi, /Total Paid/);
  assert.match(receiptUi, /Remaining Balance/);
  assert.match(receiptUi, /Payment Plan/);
});

test("AI Custom Package Builder uses the same combined receipt path", () => {
  const identity = createCustomPackageBookingIdentity({
    trustedCheckout: { configuredTotal: 12000, salesItems: [{ inventory_id: 8, item_name: "Souvenirs", qty: 2 }] }
  });
  const display = customerBookingDisplayModel({
    id: 4,
    checkout_group_id: 8,
    linked_sales_order_id: 10,
    customer_selections: withCustomPackageBookingIdentity({}, identity),
    checkout_booking_subtotal: 10000,
    checkout_sales_subtotal: 2000
  });
  assert.equal(display.is_custom_package, true);
  assert.equal(display.is_combined_checkout, true);
  assert.match(bookingReceipt, /payment_type: "combined_checkout"/);
});

test("receipt and linked-order access stay bound to the authenticated customer", () => {
  assert.match(bookingReceipt, /requireCustomer[\s\S]*?req\.authUser\.id/);
  assert.match(bookingReceipt, /WHERE b\.id = \?[\s\S]*?AND b\.customer_id = \?/);
  assert.match(trustedBookingReceipt, /WHERE so\.checkout_group_id = \?[\s\S]*?AND so\.customer_id = \?/);
  assert.match(customerOrders, /requireCustomer[\s\S]*?req\.authUser\.id/);
  assert.match(customerOrders, /WHERE so\.id = \?[\s\S]*?AND so\.customer_id = \?/);
});

test("opening or refreshing a receipt performs no payment, stock, or record mutation", () => {
  assert.doesNotMatch(bookingReceiptBackend, /\b(?:INSERT|UPDATE|DELETE)\b/i);
  assert.doesNotMatch(customerOrders, /\b(?:INSERT|UPDATE|DELETE)\b/i);
  assert.doesNotMatch(receiptUi, /fetch\([^\n]+\{\s*method:\s*["'](?:POST|PUT|PATCH|DELETE)/i);
});

test("combined presentation preserves CSP and responsive light/dark/print styling", () => {
  for (const source of [receiptUi, bookingUi, orderUi]) {
    assert.doesNotMatch(source, /\son(?:click|change|submit)\s*=/i);
    assert.doesNotMatch(source, /<style|style\s*=|<script|eval\(|new Function/i);
  }
  assert.match(css, /html\[data-theme="dark"\][\s\S]*?customer-payment-receipt-modal/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(printCss, /@media print/);
  assert.match(receiptUi, /booking-receipt-print\.css/);
});

test("receipt work adds no database or schema operations", () => {
  for (const source of [bookingReceiptBackend, customerOrders]) {
    assert.doesNotMatch(source, /CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|\bmigration\b/i);
  }
});
