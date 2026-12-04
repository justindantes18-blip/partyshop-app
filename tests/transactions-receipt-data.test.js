const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const salesRoute = read("src/routes/admin/admin-sales-routes.js");
const salesOrderRoute = read("src/routes/admin/admin-sales-order-routes.js");
const bookingReceiptRoute = read("src/routes/booking/booking-receipt-routes.js");
const customerSalesOrders = read("src/routes/sales/customer-sales-order-routes.js");
const ledgerUi = read("public/js/admin/features/ops-ledger.js");
const bookingDeskUi = read("public/js/admin/features/ops-booking-desk.js");
const customerBookingsUi = read("public/js/customer/features/bookings.js");
const adminHtml = read("public/admin.html");
const printCss = read("public/css/admin-print.css");
const adminCss = read("public/css/admin.css");

test("Sales Order Receipt modal and its Print action reuse the same trusted detail payload and items", () => {
  assert.match(ledgerUi, /async function loadSalesOrderDetail[\s\S]*?API\.adminSalesOrders/);
  assert.match(ledgerUi, /buildAdminReceiptPresentation[\s\S]*?salesOrderReceiptHtml\(order, detail\.payload\.items \|\| \[\]\)/);
  assert.match(ledgerUi, /printHtml: bodyHtml/);
  assert.match(salesOrderRoute, /res\.json\(\{\s*order:[\s\S]*?items:/);
  assert.match(salesOrderRoute, /selected_color[\s\S]*selected_size[\s\S]*qty[\s\S]*unit_price/);
});

test("sales order detail reports persisted identities, fulfillment, statuses, and latest trusted payment method", () => {
  assert.match(salesOrderRoute, /COALESCE\(NULLIF\(TRIM\(so\.customer_name\)/);
  assert.match(salesOrderRoute, /LEFT JOIN users u ON u\.id = so\.customer_id/);
  assert.match(salesOrderRoute, /WHERE t\.sales_order_id = so\.id[\s\S]*?ORDER BY COALESCE\(t\.paid_at, t\.transaction_date, t\.created_at\) DESC/);
  assert.match(salesOrderRoute, /'Not recorded'[\s\S]*?AS payment_method/);
  for (const field of ["fulfillment_method", "delivery_address", "pickup_date", "pickup_time", "payment_status", "status", "created_at", "paid_at"]) {
    assert.match(salesOrderRoute, new RegExp(field));
  }
});

test("transaction rows expose the correct Booking or Sales Order reference and search either code", () => {
  assert.match(salesRoute, /LEFT JOIN sales_orders so ON so\.id = t\.sales_order_id/);
  assert.match(salesRoute, /COALESCE\(linked_b\.booking_code, b\.booking_code, so\.order_code\) AS reference_code/);
  assert.match(salesRoute, /linked_b\.booking_code AS linked_booking_code/);
  assert.match(salesRoute, /linked_so\.order_code AS linked_order_code/);
  assert.match(adminHtml, /<th>Reference Code<\/th>/);
  assert.match(ledgerUi, /"reference_code"[\s\S]*?"booking_code"[\s\S]*?"sales_order_code"[\s\S]*?"order_code"[\s\S]*?"linked_booking_code"[\s\S]*?"linked_order_code"/);
});

test("customer and back-office receipt access use separate authentication gates with shared read-only loading", () => {
  assert.match(bookingReceiptRoute, /"\/customer-booking-receipt\/:id",\s*requireCustomer,\s*sendBookingReceipt/);
  assert.match(bookingReceiptRoute, /"\/admin-booking-receipt\/:id",\s*requireBackOffice/);
  assert.match(bookingReceiptRoute, /WHERE b\.id = \?[\s\S]*?AND b\.customer_id = \?/);
  assert.match(bookingDeskUi, /\/api\/admin-booking-receipt\//);
  assert.doesNotMatch(bookingDeskUi, /\/api\/customer-booking-receipt\//);
  assert.doesNotMatch(bookingReceiptRoute, /\b(?:INSERT|UPDATE|DELETE)\b/i);
});

test("combined checkout remains represented by one master Booking while linked order code is searchable", () => {
  assert.equal((customerSalesOrders.match(/AND b\.id IS NULL/g) || []).length, 2);
  assert.match(customerBookingsUi, /booking\.linked_order_code/);
  assert.match(customerBookingsUi, /Linked Shop Order/);
});

test("print receipts are A4, branded, itemized, escaped, and CSP-safe", () => {
  assert.match(printCss, /@page \{ size: A4/);
  assert.match(ledgerUi, /admin-receipt-brand">YUS Party Favors/);
  assert.match(ledgerUi, /admin-receipt-logo" src="\/images\/yus-logo\.png"/);
  assert.match(ledgerUi, /function receiptDetailGrid[\s\S]*?esc\(value/);
  assert.match(ledgerUi, /salesOrderItemsHtml[\s\S]*?bookingReceiptItemsHtml/);
  assert.doesNotMatch(ledgerUi, /<script|<style|\son(?:click|load)\s*=/i);
});

test("Transactions tables and receipt modal keep comfortable page-specific proportions", () => {
  assert.match(adminCss, /#transactionsReceiptsCard table\s*\{\s*min-width:\s*1120px/);
  assert.match(adminCss, /#transactionsSalesCard table\s*\{\s*min-width:\s*1160px/);
  assert.match(adminCss, /#transactionsReceiptsCard \.table-wrap[\s\S]*?overflow-x:\s*auto/);
  assert.match(ledgerUi, /class="receipt-record-detail"/);
  assert.match(adminCss, /\.receipt-record-detail \.management-detail-grid\s*\{[\s\S]*?repeat\(2/);
  assert.match(adminCss, /@media \(max-width: 760px\)[\s\S]*?\.receipt-record-detail \.management-detail-grid\s*\{\s*grid-template-columns:\s*1fr/);
  assert.doesNotMatch(adminCss, /#transactions(?:Receipts|Sales)Card[\s\S]{0,180}(?:zoom\s*:|transform\s*:\s*scale)/i);
});

test("receipt modal and Print paths do not mutate historical records", () => {
  const uiSlice = ledgerUi.slice(ledgerUi.indexOf("function transactionById"));
  assert.doesNotMatch(uiSlice, /method:\s*["'](?:POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(salesOrderRoute.slice(salesOrderRoute.indexOf("adminSalesOrderRoutes.get(\"/admin-sales-orders/:id\""), salesOrderRoute.indexOf("adminSalesOrderRoutes.put")), /\b(?:INSERT|UPDATE|DELETE)\b/i);
});
