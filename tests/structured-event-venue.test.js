const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createPsgcDirectory } = require("../src/services/location/psgc-directory");
const {
  formatStructuredVenue,
  validateStructuredVenue,
  validateStoredStructuredVenue
} = require("../src/services/location/structured-venue");
const { buildCheckoutRequestHash } = require("../src/utils/checkout/checkout-attempt");

const fixture = {
  metadata: { version: "TEST_FIXTURE_ONLY" },
  provinces: [{ code: "0100000000", name: "Test Province" }],
  cities: [{ code: "0100100000", name: "Test City", province_code: "0100000000" }],
  barangays: [{ code: "0100100001", name: "Test Barangay", city_code: "0100100000", province_code: "0100000000" }]
};
const directory = createPsgcDirectory({ snapshot: fixture });
const valid = {
  venue_name: "Celebration Hall",
  venue_house_unit: "Unit 4",
  venue_street: "Acacia Street",
  venue_province: "Test Province",
  venue_province_code: "0100000000",
  venue_city: "Test City",
  venue_city_code: "0100100000",
  venue_barangay: "Test Barangay",
  venue_barangay_code: "0100100001"
};

test("PSGC directory exposes only valid cascading fixture rows", () => {
  assert.equal(directory.available, true);
  assert.deepEqual(directory.list("city", { parentCode: "0100000000" }).map(row => row.name), ["Test City"]);
  assert.deepEqual(directory.list("barangay", { parentCode: "0100100000" }).map(row => row.name), ["Test Barangay"]);
});

test("production PSGC presents Laguna first without automatically selecting it", () => {
  const productionDirectory = createPsgcDirectory();
  assert.deepEqual(
    productionDirectory.list("province", { limit: 100 }).map(row => row.name),
    ["Laguna", "Batangas", "Cavite"]
  );

  const checkout = fs.readFileSync(path.join(__dirname, "../public/js/customer/features/checkout.js"), "utf8");
  const provinceInputTemplate = checkout.split("\n").find(line => line.includes('[["province", "Province"]')) || "";
  assert.doesNotMatch(provinceInputTemplate, /\bvalue\s*=/);
  assert.doesNotMatch(checkout, /Laguna/);
});

test("structured venue resolves official names and builds the canonical string server-side", () => {
  const result = validateStructuredVenue({ ...valid, venue_province: "test province" }, { directory });
  assert.equal(result.venue_province, "Test Province");
  assert.equal(result.venue, "Celebration Hall, Unit 4, Acacia Street, Barangay Test Barangay, Test City, Test Province");
  assert.equal(result.is_structured, true);
});

test("optional name and house fields can be omitted while street remains required", () => {
  assert.equal(formatStructuredVenue({ ...valid, venue_name: "", venue_house_unit: "" }), "Acacia Street, Barangay Test Barangay, Test City, Test Province");
  assert.throws(() => validateStructuredVenue({ ...valid, venue_street: "" }, { directory }), /Street/);
});

test("mismatched codes, hierarchy, and submitted names are rejected", () => {
  assert.throws(() => validateStructuredVenue({ ...valid, venue_city_code: "0200100000" }, { directory }), /valid Province/);
  assert.throws(() => validateStructuredVenue({ ...valid, venue_city: "Tampered City" }, { directory }), /do not match/);
});

test("an unavailable official directory never accepts a structured venue", () => {
  const unavailable = createPsgcDirectory({ snapshotPath: path.join(__dirname, "missing-psgc.json") });
  assert.equal(unavailable.available, false);
  assert.throws(() => validateStructuredVenue(valid, { directory: unavailable }), error => error.code === "PSGC_DIRECTORY_UNAVAILABLE" && error.statusCode === 503);
});

test("legacy venue records retain their display fallback", () => {
  const result = validateStoredStructuredVenue({ venue: "Legacy Hall, Legacy Address" }, { directory });
  assert.equal(result.venue, "Legacy Hall, Legacy Address");
  assert.equal(result.is_structured, false);
});

test("both booking write paths persist the structured fields without coordinate writes", () => {
  for (const relative of ["src/routes/booking/booking-create-routes.js", "src/services/booking/booking-creation.js"]) {
    const source = fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
    for (const field of ["venue_name", "venue_house_unit", "venue_street", "venue_barangay", "venue_barangay_code", "venue_city", "venue_city_code", "venue_province", "venue_province_code", "venue"]) assert.match(source, new RegExp(`\\b${field}\\b`));
    assert.doesNotMatch(source, /venue_(?:lat|lng|latitude|longitude|geocode)/i);
  }
});

test("checkout uses one structured venue payload and accessible cascading comboboxes", () => {
  const checkout = fs.readFileSync(path.join(__dirname, "../public/js/customer/features/checkout.js"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "../public/js/customer/app.js"), "utf8");
  assert.match(checkout, /role=\"combobox\"/);
  assert.match(checkout, /resetCheckoutVenueDescendants/);
  assert.match(checkout, /PSGC/);
  assert.match(app, /\.\.\.venueDetails/);
  assert.doesNotMatch(`${checkout}\n${app}`, /cco-venue-address/);
});

test("changing structured venue data changes the checkout request hash", () => {
  const first = buildCheckoutRequestHash({ customerId: 7, checkoutMode: "booking", payload: valid });
  const second = buildCheckoutRequestHash({ customerId: 7, checkoutMode: "booking", payload: { ...valid, venue_street: "Updated Street" } });
  assert.notEqual(first, second);
});

test("prepared checkout revalidates stored venue data and customer reads omit official codes", () => {
  const prepared = fs.readFileSync(path.join(__dirname, "../src/services/checkout/prepared-booking-checkout.js"), "utf8");
  const customerReads = [
    "src/routes/booking/booking-routes.js",
    "src/routes/booking/booking-detail-routes.js",
    "src/routes/booking/booking-receipt-routes.js"
  ].map(relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8")).join("\n");
  assert.match(prepared, /validateStoredStructuredVenue\(booking\)/);
  assert.match(customerReads, /venue AS venue_address/);
  assert.doesNotMatch(customerReads, /(?:b\.)?venue_(?:province|city|barangay)_code\s*,/);
});
