const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const ledger = read("public/js/admin/features/ops-ledger.js");
const app = read("public/js/admin/ops-app.js");
const html = read("public/admin.html");
const css = read("public/css/admin.css");
const printCss = read("public/css/admin-print.css");
const customerReceipts = read("public/js/customer/features/receipts.js");

function renderContext() {
  const context = {
    URLSearchParams,
    firstValue(record, keys, fallback = "") {
      for (const key of keys) {
        if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== "") return record[key];
      }
      return fallback;
    },
    formatPeso: value => `PHP ${Number(value || 0).toFixed(2)}`,
    badge: value => `<span class="status">${String(value)}</span>`,
    esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"),
    normalize: value => String(value || "").trim().toLowerCase()
  };
  vm.createContext(context);
  vm.runInContext(read("public/js/admin/core/ops-formatters.js"), context);
  vm.runInContext(ledger, context);
  return context;
}

test("each Transactions table row exposes one Receipt action and no row-level Print action", () => {
  assert.match(ledger, /data-view-receipt="\$\{esc\(id\)\}"[^>]*>[\s\S]*?Receipt<\/button>/);
  assert.match(ledger, /data-view-sales-order="\$\{esc\(id\)\}"[^>]*>[\s\S]*?Receipt<\/button>/);
  assert.doesNotMatch(ledger, /data-print-receipt|data-print-sales-order/);
  assert.equal((ledger.match(/class="table-link-btn receipt-action-btn"/g) || []).length, 2);
});

test("Receipt loads into the management modal before any temporary print window is opened", () => {
  const openSlice = ledger.slice(ledger.indexOf("async function openTransactionRecord"), ledger.indexOf("function writeReceiptPrintWindow"));
  assert.match(openSlice, /await loadTransactionDetail/);
  assert.match(openSlice, /openManagementModal\(activeAdminReceipt\.title, activeAdminReceipt\.reference, activeAdminReceipt\.bodyHtml\)/);
  assert.doesNotMatch(openSlice, /window\.open|location\.(?:href|assign)|showPage/);
  assert.match(html, /id="managementModalHeaderActions"[^>]*hidden/);
  assert.match(ledger, /data-print-active-receipt[\s\S]*?>[\s\S]*?Print<\/button>/);
  assert.match(css, /\.receipt-viewer-modal \.management-modal-footer\s*\{\s*display:\s*none/);
});

test("the active modal receipt determines the exact print document without refetching", () => {
  const printSlice = ledger.slice(ledger.indexOf("function printActiveAdminReceipt"), ledger.indexOf("function setupBackendActionButtons"));
  assert.match(printSlice, /if \(!activeAdminReceipt\)/);
  assert.match(printSlice, /writeReceiptPrintWindow\(win, activeAdminReceipt\)/);
  assert.doesNotMatch(printSlice, /fetch|loadTransactionDetail|loadSalesOrderDetail/);
  assert.match(ledger, /addEventListener\("afterprint", \(\) => win\.close\(\)/);
  assert.match(ledger, /win\.print\(\)/);
});

test("Booking, Sales Order, and Combined Checkout use precise receipt titles and scoped content", () => {
  for (const title of ["Booking Payment Receipt", "Sales Order Receipt", "Combined Payment Receipt"]) {
    assert.match(ledger, new RegExp(title));
  }
  const booking = ledger.slice(ledger.indexOf("function bookingReceiptDetailHtml"), ledger.indexOf("function combinedPaymentDetailHtml"));
  for (const field of ["Booking Code", "Receipt Number", "Payment Stage", "Payment Method", "Amount Collected", "Booking Cumulative Paid", "Balance After", "Payment Status", "Booking Status", "Payment Date"]) {
    assert.match(booking, new RegExp(field));
  }
  assert.doesNotMatch(booking, /Event Schedule|Rental Return|Release Status|renderBookingOrderTable/);

  const combined = ledger.slice(ledger.indexOf("function combinedPaymentDetailHtml"), ledger.indexOf("function salesOrderReceiptHtml"));
  for (const field of ["Transaction Type", "Booking Code", "Linked Shop Order", "Checkout Code", "Payment Stage", "Booking Portion", "Shop Order Portion", "Total Collected", "Combined Remaining Balance", "Paid Date"]) {
    assert.match(combined, new RegExp(field));
  }
  assert.doesNotMatch(combined, /salesOrderItemsHtml|bookingReceiptItemsHtml/);

  const sales = ledger.slice(ledger.indexOf("function salesOrderReceiptHtml"), ledger.indexOf("function genericPaymentReceiptHtml"));
  assert.match(sales, /Purchased Shop Items/);
  assert.match(sales, /salesOrderItemsHtml\(items\)/);
  assert.match(sales, /Linked Booking/);
  assert.match(sales, /Combined Checkout/);
});

test("all three trusted receipt renderers produce polished documents with their expected records", () => {
  const context = renderContext();
  const booking = context.bookingReceiptDetailHtml({ booking: { booking_code: "BK-100", customer_name: "Jamie", booking_amount_paid: 500, booking_subtotal: 1000, payment_status: "partial", status: "confirmed" } }, { receipt_no: "RCPT-1", payment_type: "downpayment", amount: 500, balance_after: 500, payment_method: "GCash", paid_at: "2026-08-14", payment_status: "partial" });
  assert.match(booking, /Booking Payment Receipt/);
  assert.match(booking, /BK-100/);
  assert.match(booking, /RCPT-1/);
  assert.match(booking, /Down Payment/);
  assert.doesNotMatch(booking, /downpayment/);

  const combined = context.combinedPaymentDetailHtml({ booking_code: "BK-200", order_code: "SO-200", checkout_code: "CHK-200", customer_name: "Morgan", allocation_payment_type: "partial_payment", payment_type: "combined_checkout", booking_portion: 300, shop_order_portion: 200, collected_amount: 500, combined_remaining_balance: 500, payment_method: "GCash", payment_status: "partial", status: "paid", paid_at: "2026-08-14", booking_id: 2, sales_order_id: 3 });
  assert.match(combined, /Combined Payment Receipt/);
  assert.match(combined, /BK-200/);
  assert.match(combined, /SO-200/);
  assert.match(combined, /Transaction Type[\s\S]*Combined Checkout/);
  assert.match(combined, /Payment Stage[\s\S]*Partial Payment/);
  assert.doesNotMatch(combined, /Payment Stage[\s\S]{0,100}Combined Checkout/);
  assert.doesNotMatch(combined, /partial_payment/);

  const sales = context.salesOrderReceiptHtml({ order_code: "SO-300", receipt_code: "SOR-300", customer_name: "Taylor", total_amount: 750, amount_paid: 750, payment_status: "paid", status: "processing" }, [{ item_name: "Balloons", qty: 3, unit_price: 250, subtotal: 750 }]);
  assert.match(sales, /Sales Order Receipt/);
  assert.match(sales, /SO-300/);
  assert.match(sales, /Balloons/);
});

test("printed output is a standalone A4 receipt document without management chrome or controls", () => {
  const writer = ledger.slice(ledger.indexOf("function writeReceiptPrintWindow"), ledger.indexOf("function printActiveAdminReceipt"));
  assert.match(writer, /receipt\.printHtml/);
  assert.match(writer, /admin-print\.css/);
  assert.doesNotMatch(writer, /admin-sidebar|topbar|managementModal|Close button|data-print-active-receipt/);
  assert.match(printCss, /@page \{ size: A4/);
  assert.match(printCss, /\.payment-record-actions \{ display: none; \}/);
  assert.match(printCss, /\.admin-receipt-document/);
});

test("customer receipt modal and print workflow remain intact and independently authorized", () => {
  assert.match(customerReceipts, /receipt-print-btn/);
  assert.match(customerReceipts, /function printCustomerBookingReceipt/);
  assert.match(customerReceipts, /booking-receipt-print\.css/);
  assert.match(customerReceipts, /customer-combined-receipt-modal/);
  assert.doesNotMatch(customerReceipts, /admin-booking-receipt/);
});

test("receipt presentation remains read-only and closing resets receipt-only modal state", () => {
  const receiptSlice = ledger.slice(ledger.indexOf("function transactionById"));
  assert.doesNotMatch(receiptSlice, /method:\s*["'](?:POST|PUT|PATCH|DELETE)/i);
  assert.match(app, /classList\.remove\([\s\S]*?"receipt-viewer-modal"/);
  assert.match(app, /typeof clearActiveAdminReceipt === "function"/);
});
