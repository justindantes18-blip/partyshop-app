const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { resolveCanonicalServiceDuration } = require("../src/services/services/canonical-service-duration");
const { createTrustedBookingGuestCountResolver } = require("../src/services/booking/booking-guest-count");

const read = relativePath => fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");

test("canonical duration uses the existing maximum and never invents Catering duration", () => {
  assert.equal(resolveCanonicalServiceDuration({ service: { min_coverage_hours: 2, max_coverage_hours: 8 } }), 8);
  assert.equal(resolveCanonicalServiceDuration({ service: { min_coverage_hours: 2, max_coverage_hours: 8 }, configuredDuration: 3 }), 8);
  assert.equal(resolveCanonicalServiceDuration({ service: { min_coverage_hours: 2, max_coverage_hours: 8 }, packageService: { min_allowed_hours: 3, max_allowed_hours: 6, default_included_hours: 4 } }), 6);
  assert.equal(resolveCanonicalServiceDuration({ service: { min_coverage_hours: 2 }, isCatering: true }), null);
});

test("standalone Catering ignores a manipulated top-level guest count", async () => {
  const resolveGuestCount = createTrustedBookingGuestCountResolver({
    isCateringCategory: value => value === "Catering"
  });
  assert.equal(await resolveGuestCount({
    submittedGuestCount: 9999,
    structuredServices: [{ category: "Catering", catering_pax: 60, min_pax: 50, max_pax: 80 }]
  }), 60);
});

test("checkout has one read-only Catering pax summary and rental advisory traverses both package item shapes", () => {
  const checkout = read("public/js/customer/features/checkout.js");
  assert.doesNotMatch(checkout, /id="cco-catering-guests"/);
  assert.match(checkout, /getTrustedCheckoutCateringPax/);
  assert.match(checkout, /item\?\.includedItems/);
  assert.match(checkout, /item\?\.rawItems/);
  assert.match(checkout, /seenPackageLines/);
});

test("shared hold policy is used by availability, event reservations, and stale cleanup", () => {
  const policy = read("src/services/checkout/checkout-hold-policy.js");
  const availability = read("src/services/booking/booking-availability.js");
  const reservations = read("src/services/booking/event-date-reservations.js");
  const cleanup = read("src/services/booking/rental-checkout-holds.js");
  assert.match(policy, /CHECKOUT_HOLD_MINUTES = 15/);
  for (const source of [availability, reservations]) assert.match(source, /CHECKOUT_HOLD_MINUTES/);
  assert.match(cleanup, /LOWER\(COALESCE\(b\.status, ''\)\) = 'awaiting_payment'/);
  assert.doesNotMatch(cleanup, /INNER JOIN inventory i/);
});
