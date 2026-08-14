const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const {
  normalizeDateOnly,
  validateEventStartDateTime
} = require("../src/utils/shared/date-time");

test("1. normalizeDateOnly preserves valid date-only strings", () => {
  assert.equal(normalizeDateOnly("2099-10-01"), "2099-10-01");
  assert.equal(normalizeDateOnly("2099-10-01 00:00:00"), "2099-10-01");
  assert.equal(normalizeDateOnly("not-a-date"), "");
});

test("2. normalizeDateOnly accepts a valid MySQL-style Date", () => {
  const mysqlDate = new Date(2099, 9, 2, 0, 0, 0, 0);
  assert.equal(normalizeDateOnly(mysqlDate), "2099-10-02");
});

test("3. normalizeDateOnly rejects an invalid Date", () => {
  assert.equal(normalizeDateOnly(new Date(Number.NaN)), "");
});

test("4. Date normalization uses local components without UTC date shifting", () => {
  class MysqlDate extends Date {
    toISOString() {
      throw new Error("UTC conversion must not be used for date-only values");
    }
  }
  const localMidnight = new MysqlDate(2099, 9, 3, 0, 0, 0, 0);
  const expected = [
    localMidnight.getFullYear(),
    String(localMidnight.getMonth() + 1).padStart(2, "0"),
    String(localMidnight.getDate()).padStart(2, "0")
  ].join("-");
  assert.equal(normalizeDateOnly(localMidnight), expected);
});

test("5. event start validation retains its existing invalid and valid behavior", () => {
  assert.equal(validateEventStartDateTime("invalid", "18:00"), "Event start time is required.");
  assert.equal(validateEventStartDateTime(new Date(2099, 9, 4), "18:00"), "");
});

test("6. prepared checkout awaits the existing availability service with self-exclusion", () => {
  const source = read("src/services/checkout/prepared-booking-checkout.js");
  assert.match(
    source,
    /await\s+validateBookingAvailabilityInTransaction\s*\(\s*connection,\s*normalizedItems,\s*startDate,\s*endDate,\s*\{\s*excludeBookingId:\s*Number\(booking\.id\)/s
  );
  assert.equal((source.match(/validateBookingAvailabilityInTransaction\s*\(/g) || []).length, 1);
});

test("7. one authoritative date normalizer and availability implementation remain", () => {
  const sourceFiles = [
    "src/utils/shared/date-time.js",
    "src/services/booking/booking-availability.js",
    "src/services/checkout/prepared-booking-checkout.js"
  ].map(read).join("\n");
  assert.equal((sourceFiles.match(/function\s+normalizeDateOnly\s*\(/g) || []).length, 1);
  assert.equal((sourceFiles.match(/async\s+function\s+validateBookingAvailabilityInTransaction\s*\(/g) || []).length, 1);
});

test("8. sales finalization records one sales-order transaction from trusted persisted values", () => {
  const source = read("src/services/sales/sales-order-payments.js");
  assert.match(source, /INSERT INTO transactions/);
  assert.match(source, /sales_order_id/);
  assert.match(source, /booking_id/);
  assert.match(source, /order\.total_amount/);
  assert.match(source, /WHERE sales_order_id = \?/);
});

test("9. Dashboard and Business Insights consume the trusted collection ledger", () => {
  assert.match(read("src/routes/admin/admin-dashboard-routes.js"), /loadTrustedCollectionSummary/);
  assert.match(read("src/routes/ai/business-insights/admin-business-insight-main-routes.js"), /loadTrustedCollectionSummary/);
  assert.match(read("src/services/finance/trusted-collection-ledger.js"), /FROM transactions t/);
});
