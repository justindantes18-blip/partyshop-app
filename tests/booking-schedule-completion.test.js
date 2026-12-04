const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

test("duration scheduling is shared, trusted, and independent from rental recovery", () => {
  const policy = read("src/services/booking/booking-event-schedule.js");
  const bookingRoute = read("src/routes/booking/booking-create-routes.js");
  const combinedRoute = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const creation = read("src/services/booking/booking-creation.js");
  assert.doesNotMatch(policy, /service_name|item_name/i);
  assert.match(policy, /trustedStructuredServices/);
  assert.match(policy, /trustedServiceAddons/);
  for (const source of [bookingRoute, combinedRoute, creation]) {
    assert.match(source, /resolveTrustedBookingEventSchedule/);
  }
  assert.ok(bookingRoute.indexOf("endDate = trustedEventSchedule.eventEndDate") < bookingRoute.lastIndexOf("trustedReturnSchedule = deriveTrustedRentalReturnSchedule"));
  assert.ok(combinedRoute.indexOf("endDate = trustedEventSchedule.eventEndDate") < combinedRoute.lastIndexOf("trustedReturnSchedule = deriveTrustedRentalReturnSchedule"));
});

test("checkout rental applicability and duration preview use explicit metadata", () => {
  const checkout = read("public/js/customer/features/checkout.js");
  assert.match(checkout, /hasReturnableRentalInventory/);
  assert.match(checkout, /rawServices, item\.includedServices/);
  assert.match(checkout, /configuration\?\.duration_hours/);
  assert.doesNotMatch(checkout.match(/function getCheckoutDurationPreviewHours[\s\S]*?\n}/)?.[0] || "", /photography|clown|service_name|item_name/i);
  assert.match(checkout, /syncCheckoutDynamicRentalControls/);
  assert.match(checkout, /syncCheckoutDerivedEventEnd/);
});

test("rental schedules are conditional and legacy copy requires legacy schedule evidence", () => {
  const admin = read("public/js/admin/features/ops-booking-desk.js");
  const verify = read("public/js/verify-booking.js");
  const bookings = read("public/js/customer/features/bookings.js");
  const receipts = read("public/js/customer/features/receipts.js");
  assert.match(admin, /hasRentalSchedule/);
  assert.match(admin, /hasRentalLifecycle \?/);
  assert.match(verify, /hasLegacySchedule/);
  assert.match(verify, /Legacy Return Schedule:/);
  assert.match(bookings, /booking\.rental_return_method \|\| booking\.rental_return_date/);
  assert.match(receipts, /rentalReturnMarkup/);
});

test("payment success targets the exact confirmed Booking and ownership remains server enforced", () => {
  const payments = read("public/js/customer/features/payments.js");
  const bookings = read("public/js/customer/features/bookings.js");
  const receipts = read("src/routes/booking/booking-receipt-routes.js");
  assert.equal((payments.match(/closeAlertThen:openCustomerBookingNotification/g) || []).length, 3);
  assert.equal((payments.match(/closeAlertThen:openCustomerBookingReceipt/g) || []).length, 3);
  assert.match(payments, /data-csp-arg-0="\$\{Number\(checkout\.booking_id\)\}"/);
  assert.match(bookings, /customerBookingNotificationTargetId = Number\(bookingId/);
  assert.match(bookings, /await openCustomerBookingDetails\(bookingId\)/);
  assert.match(receipts, /WHERE b\.id = \?[\s\S]*AND b\.customer_id = \?/);
});

test("transaction KPI sizing is external CSS with no font-size CSSOM writes", () => {
  const ledger = read("public/js/admin/features/ops-ledger.js");
  const css = read("public/css/admin.css");
  const html = read("public/admin.html");
  assert.doesNotMatch(ledger, /\.style\.fontSize|fitTransactionKpi/);
  assert.match(html, /kpi-grid five transactions-kpis/);
  assert.match(css, /\.transactions-kpis \.kpi-card strong[\s\S]*font-size:\s*clamp\(17px, 2vw, 30px\)/);
});

test("the completion changes contain no schema mutation or conflict detection", () => {
  const sources = [
    "src/services/booking/booking-event-schedule.js",
    "src/routes/booking/booking-create-routes.js",
    "src/routes/checkout/combined-checkout-prepare-routes.js",
    "src/services/booking/booking-creation.js"
  ].map(read).join("\n");
  assert.doesNotMatch(sources, /ALTER TABLE|CREATE TABLE|DROP TABLE|booking conflict/i);
});
