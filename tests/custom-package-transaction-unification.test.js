const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const prepare = read("src/routes/checkout/combined-checkout-prepare-routes.js");
const bookingCreate = read("src/routes/booking/booking-create-routes.js");
const salesCreate = read("src/routes/checkout/sales-order-checkout-routes.js");
const bookingList = read("src/routes/booking/booking-routes.js");
const bookingDetail = read("src/routes/booking/booking-detail-routes.js");
const bookingReceipt = read("src/routes/booking/booking-receipt-routes.js");
const trustedBookingReceipt = read("src/services/booking/trusted-booking-receipt.js");
const customerOrders = read("src/routes/sales/customer-sales-order-routes.js");
const salesReceipt = read("src/routes/sales/sales-order-receipt-routes.js");
const combinedPayments = read("src/services/checkout/combined-checkout-payments.js");
const salesPayments = read("src/services/sales/sales-order-payments.js");
const bookingPayments = read("src/services/booking/booking-payments.js");
const stockHolds = read("src/services/inventory/product-stock-holds.js");
const server = read("server.js");
const bookingsUi = read("public/js/customer/features/bookings.js");
const receiptsUi = read("public/js/customer/features/receipts.js");
const checkoutUi = read("public/js/customer/features/checkout.js");
const customerApp = read("public/js/customer/app.js");

test("only a validated Builder draft can create the trusted Custom Package identity", () => {
  assert.match(prepare, /isAiCheckoutDraftRequest\(submittedPayload\)\s*\?\s*await deriveTrustedAiCheckoutPayload/);
  assert.match(prepare, /createCustomPackageBookingIdentity\(\{[\s\S]*?trustedCheckout: aiCheckout/);
  assert.match(prepare, /const hasSubmittedBookingItems = Boolean\(aiCheckout\)/);
  assert.match(server, /getTrustedAiCheckoutDraft\(req,[\s\S]*?requireCustomerId: req\.authUser\.id/);
  assert.match(server, /validateTrustedAiConfiguration\([\s\S]*?mode: "checkout"/);
  assert.match(bookingCreate, /aiCheckout\.salesItems\.length[\s\S]*?CUSTOM_PACKAGE_UNIFIED_CHECKOUT_REQUIRED/);
  assert.match(salesCreate, /if \(aiCheckout\)[\s\S]*?CUSTOM_PACKAGE_UNIFIED_CHECKOUT_REQUIRED/);
  assert.match(checkoutUi, /bookingItems\.length > 0 \|\| Boolean\(window\.aiCheckoutDraft\?\.id\)/);
  assert.match(customerApp, /window\.aiCheckoutDraft\?\.id \|\|[\s\S]*?bookingItems\.length/);
});

test("Custom Package checkout remains one payment while preserving internal split totals", () => {
  assert.match(prepare, /name: "Custom Package Payment"/);
  assert.match(prepare, /amount: Math\.round\(trustedPayment\.paymentRequiredNow \* 100\)/);
  assert.match(prepare, /booking_payment_required: trustedPayment\.bookingPaymentRequired/);
  assert.match(prepare, /sales_payment_required: trustedPayment\.salesPaymentRequired/);
  assert.match(prepare, /claimCheckoutAttempt/);
  assert.match(prepare, /readCheckoutAttemptForUpdate/);
});

test("Booking APIs expose the trusted master total, linked Shop Items, and fulfillment", () => {
  assert.match(bookingList, /checkout_sales_subtotal/);
  assert.match(bookingList, /linked_sales_amount_paid/);
  assert.match(bookingDetail, /shop_items:/);
  assert.match(bookingDetail, /shop_fulfillment:/);
  assert.match(bookingReceipt, /loadTrustedBookingReceipt/);
  assert.match(trustedBookingReceipt, /custom_package_snapshot\?\.shop_items/);
  assert.match(trustedBookingReceipt, /requested_quantity/);
  assert.match(trustedBookingReceipt, /coverage_quantity/);
  assert.match(trustedBookingReceipt, /combined_receipt: booking\.is_combined_checkout/);
  assert.match(bookingReceipt, /return res\.json\(\[\{/);
  assert.match(trustedBookingReceipt, /sourceBookingPaid \+ linkedSalesPaid/);
});

test("linked child Sales Orders expose a session-owned Booking link instead of a second customer receipt", () => {
  assert.match(customerOrders, /cg\.sales_order_id = so\.id/);
  assert.match(customerOrders, /b\.customer_id = so\.customer_id/);
  assert.match(customerOrders, /linked_booking_id/);
  assert.match(customerOrders, /WHERE so\.customer_id = \?/);
  assert.match(receiptsUi, /order\.linked_booking_id[\s\S]*?openCustomerBookingReceipt/);
  assert.match(salesReceipt, /cg\.sales_order_id = so\.id/);
  assert.match(salesReceipt, /custom_package_builder/);
  assert.match(customerOrders, /WHERE so\.customer_id = \?/);
});

test("Sales Order remains the exactly-once Shop stock owner", () => {
  assert.match(combinedPayments, /finalizeSalesOrderPaymentInTransaction/);
  assert.match(salesPayments, /stock_deducted/);
  assert.match(salesPayments, /quantity\s*=\s*quantity - \?/);
  assert.match(salesPayments, /alreadyFinalized: true/);
  assert.match(bookingPayments, /protectStockForPayment/);
  assert.match(bookingPayments, /completeProductHolds/);
  assert.match(stockHolds, /LOWER\(i\.item_type\) = 'for_sale'/);
  assert.match(prepare, /trustedManifest\.sale_items/);
  assert.match(prepare, /trustedSalesInput = \[\.\.\.trustedSalesInput, \.\.\.optionalPackageSaleItems\]/);
  assert.match(prepare, /createSalesOrderInTransaction\(connection, \{ customer, sale, trustedSales, checkoutGroupId \}\)/);
  assert.match(combinedPayments,/salesResult[\s\S]*?!salesResult\.alreadyFinalized[\s\S]*?!customPackageMaster[\s\S]*?createSalesOrderPaymentNotifications/);
});

test("customer UI renders one Booking-facing package and one receipt", () => {
  assert.match(bookingsUi, /Includes \$\{selectionCount\} selection/);
  assert.match(bookingsUi, /Shop Item Fulfillment/);
  assert.match(bookingsUi, /Base Package and Rentals/);
  assert.match(receiptsUi, /Custom Package Receipt/);
  assert.doesNotMatch(receiptsUi, /Linked Custom Package Shop Items/);
  assert.doesNotMatch(bookingsUi, /fulfilled through the linked Sales Order/);
});
