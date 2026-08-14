const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const databasePath = require.resolve("../db");
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {}
};

const {
  createBookingReturnRoutes,
  deriveFinalReturnQuantities,
  normalizeSubmittedReturnItems,
  validateReturnItemCoverage
} = require("../src/routes/booking/booking-return-routes");

const root = path.resolve(__dirname, "..");
const read = (relativePath) =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

test("normal final return derives every released unit as good", () => {
  assert.deepEqual(
    deriveFinalReturnQuantities({
      releasedQty: 10,
      qtyDamaged: 0,
      qtyLost: 0
    }),
    {
      qtyReturned: 10,
      qtyDamaged: 0,
      qtyLost: 0,
      accountedQty: 10,
      returnedDelta: 10,
      damagedDelta: 0,
      lostDelta: 0
    }
  );
});

test("damage and loss are complete outcomes and produce delta counters", () => {
  const damaged = deriveFinalReturnQuantities({
    releasedQty: 10,
    qtyDamaged: 1,
    qtyLost: 0
  });
  const damagedAndLost = deriveFinalReturnQuantities({
    releasedQty: 10,
    qtyDamaged: 1,
    qtyLost: 1
  });

  assert.equal(damaged.qtyReturned, 9);
  assert.equal(damaged.accountedQty, 10);
  assert.equal(damaged.damagedDelta, 1);
  assert.equal(damagedAndLost.qtyReturned, 8);
  assert.equal(damagedAndLost.accountedQty, 10);
  assert.equal(damagedAndLost.damagedDelta, 1);
  assert.equal(damagedAndLost.lostDelta, 1);
});

test("impossible, negative, and decimal final quantities are rejected", () => {
  assert.throws(
    () => deriveFinalReturnQuantities({
      releasedQty: 10,
      qtyDamaged: 6,
      qtyLost: 5
    }),
    /cannot exceed the released quantity/
  );
  assert.throws(
    () => deriveFinalReturnQuantities({
      releasedQty: 10,
      qtyDamaged: -1,
      qtyLost: 0
    }),
    /whole numbers/
  );
  assert.throws(
    () => deriveFinalReturnQuantities({
      releasedQty: 10,
      qtyDamaged: 0.5,
      qtyLost: 0
    }),
    /whole numbers/
  );
});

test("submitted return details require camel-case IDs, unique IDs, and whole quantities", () => {
  assert.deepEqual(
    normalizeSubmittedReturnItems([
      { bookingItemId: 11, qty_damaged: 1, qty_lost: 0 }
    ]),
    [{ bookingItemId: 11, qtyDamaged: 1, qtyLost: 0, returnNotes: "" }]
  );
  assert.throws(
    () => normalizeSubmittedReturnItems([
      { bookingItemId: 11, qty_damaged: 0, qty_lost: 0 },
      { bookingItemId: 11, qty_damaged: 0, qty_lost: 0 }
    ]),
    /Invalid return item details/
  );
  assert.throws(
    () => normalizeSubmittedReturnItems([
      { bookingItemId: 11, qty_damaged: "1.5", qty_lost: 0 }
    ]),
    /whole numbers/
  );
});

test("every authoritative released item must be submitted exactly once", () => {
  const authoritative = [{ id: 11 }, { id: 12 }];

  assert.doesNotThrow(() => validateReturnItemCoverage(
    [{ bookingItemId: 11 }, { bookingItemId: 12 }],
    authoritative
  ));
  assert.throws(
    () => validateReturnItemCoverage([{ bookingItemId: 11 }], authoritative),
    /represented exactly once/
  );
  assert.throws(
    () => validateReturnItemCoverage(
      [{ bookingItemId: 11 }, { bookingItemId: 99 }],
      authoritative
    ),
    /represented exactly once/
  );
});

test("return route remains staff-authorized, post-release, final-only, and idempotent", () => {
  const router = createBookingReturnRoutes({
    createQrActionError(statusCode, message) {
      const error = new Error(message);
      error.statusCode = statusCode;
      error.isPublicQrError = true;
      return error;
    },
    logInventoryMovement() {},
    logAdminActivity() {}
  });
  const route = router.stack.find((layer) => layer.route)?.route;
  const middlewareNames = route.stack.map((layer) => layer.handle.name);
  const source = read("src/routes/booking/booking-return-routes.js");
  const alreadyReturnedIndex = source.indexOf("alreadyCompleted:");
  const inventoryColumnsIndex = source.indexOf("SHOW COLUMNS FROM inventory");

  assert.ok(middlewareNames.includes("requireValidQrToken"));
  assert.ok(middlewareNames.includes("requireBackOffice"));
  assert.match(source, /must be marked as delivered before it can be marked as returned/);
  assert.ok(alreadyReturnedIndex > 0 && alreadyReturnedIndex < inventoryColumnsIndex);
  assert.doesNotMatch(source, /"partial_return"/);
  assert.match(source, /return_status = \?/);
  assert.match(source, /\[\s*"returned",[\s\S]*returnedBy/);
});

test("return inventory changes use condition deltas and never mutate owned quantity", () => {
  const source = read("src/routes/booking/booking-return-routes.js");

  assert.match(source, /damaged_quantity[\s\S]*\+ \?[\s\S]*damagedDelta/);
  assert.match(source, /lost_quantity[\s\S]*\+ \?[\s\S]*lostDelta/);
  assert.doesNotMatch(source, /SET\s+(?:i\.)?quantity\s*=/i);
  assert.match(source, /stock_before:[\s\S]*item\.quantity[\s\S]*stock_after:[\s\S]*item\.quantity/);
  assert.match(source, /movement_type:\s*"returned"/);
  assert.match(source, /movement_type:\s*"damaged"/);
  assert.match(source, /movement_type:\s*"lost"/);
});

test("QR return UI blocks unchecked or invalid rows and submits no good-returned value", () => {
  const source = read("public/js/verify-booking.js");

  assert.match(source, /checks\.every\(check => check\.checked\)/);
  assert.match(source, /releasedQty - qtyDamaged - qtyLost/);
  assert.match(source, /Damaged and lost cannot exceed/);
  assert.match(source, /return_items: returnAccounting\.items/);
  assert.match(source, /bookingItemId:/);
  assert.match(source, /qty_damaged:/);
  assert.match(source, /qty_lost:/);
  assert.doesNotMatch(source, /qty_returned:/);
  assert.match(source, /min="0" max="\$\{releasedQty\}" step="1"/);
});

test("final return patch leaves next-day availability and event exclusivity untouched", () => {
  const availability = read("src/services/booking/booking-availability.js");
  const returns = read("src/routes/booking/booking-return-routes.js");

  assert.match(availability, /returnDate && date > returnDate/);
  assert.match(availability, /qty_returned[\s\S]*qty_damaged[\s\S]*qty_lost/);
  assert.match(availability, /damaged_quantity[\s\S]*lost_quantity/);
  assert.doesNotMatch(returns, /event_date_reservations|releaseBookingEventDatesInTransaction/);
  assert.doesNotMatch(
    `${returns}\n${read("public/js/verify-booking.js")}`,
    /ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE/i
  );
});
