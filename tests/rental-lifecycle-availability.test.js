const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  calculateRangeRentalAvailability,
  createBookingAvailabilitySnapshotLoader,
  createBookingAvailabilityValidator
} = require("../src/services/booking/booking-availability");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function availability({
  quantity = 6,
  damaged = 0,
  lost = 0,
  reservations = [],
  startDate = "2026-08-15",
  endDate = "2026-08-31"
} = {}) {
  return calculateRangeRentalAvailability({
    stockRows: [{
      id: 1,
      item_name: "Backdrop Set",
      item_type: "for_rent",
      quantity,
      damaged_quantity: damaged,
      lost_quantity: lost
    }],
    reservationRows: reservations.map(row => ({
      inventory_id: 1,
      event_date: "2026-08-15",
      event_end_date: "2026-08-31",
      ...row
    })),
    startDate,
    endDate
  }).get(1);
}

test("separate one-day reservations use the maximum per day, not their range-wide sum", () => {
  const result = availability({
    endDate: "2026-08-16",
    reservations: [
      { qty: 3, event_date: "2026-08-15", event_end_date: "2026-08-15" },
      { qty: 3, event_date: "2026-08-16", event_end_date: "2026-08-16" }
    ]
  });

  assert.equal(result.reserved_quantity, 3);
  assert.equal(result.available_quantity, 3);
});

test("Regular Booking pre-flight and final validator agree on per-day range capacity", async () => {
  const query = async (_connection, sql) => {
    if (/FROM inventory/i.test(sql)) {
      return [{
        id: 1,
        item_name: "Backdrop Set",
        item_type: "for_rent",
        quantity: 6,
        damaged_quantity: 0,
        lost_quantity: 0
      }];
    }
    return [
      { inventory_id: 1, qty: 3, event_date: "2026-08-15", event_end_date: "2026-08-15" },
      { inventory_id: 1, qty: 3, event_date: "2026-08-16", event_end_date: "2026-08-16" }
    ];
  };
  const loadPreflight = createBookingAvailabilitySnapshotLoader({
    query,
    lockRows: false
  });
  const validateFinal = createBookingAvailabilityValidator({ query });
  const request = [{
    inventory_id: 1,
    item_name: "Backdrop Set",
    item_type: "for_rent",
    qty: 3
  }];

  const snapshot = await loadPreflight(null, [1], "2026-08-15", "2026-08-16");
  assert.equal(snapshot.get(1).available_quantity, 3);
  await assert.doesNotReject(() =>
    validateFinal({}, request, "2026-08-15", "2026-08-16")
  );
  await assert.rejects(
    () => validateFinal({}, [{ ...request[0], qty: 4 }], "2026-08-15", "2026-08-16"),
    error => error.statusCode === 409 && /Only 3 Backdrop Set/.test(error.message)
  );
});

test("full early return remains reserved on return date and is reusable next day", () => {
  const reservation = {
    qty: 2,
    qty_returned: 2,
    qty_damaged: 0,
    qty_lost: 0,
    returned_at: "2026-08-20"
  };

  assert.equal(availability({
    reservations: [reservation],
    startDate: "2026-08-20",
    endDate: "2026-08-20"
  }).available_quantity, 4);
  assert.equal(availability({
    reservations: [reservation],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  }).available_quantity, 6);
});

test("partial early return frees only good accounted units after the return date", () => {
  const result = availability({
    reservations: [{
      qty: 4,
      qty_returned: 2,
      qty_damaged: 0,
      qty_lost: 0,
      returned_at: "2026-08-20",
      return_status: "partial_return"
    }],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  });

  assert.equal(result.reserved_quantity, 2);
  assert.equal(result.available_quantity, 4);
});

test("damaged and lost counters reduce usable physical rental capacity", () => {
  assert.equal(availability({ damaged: 1 }).usable_physical_quantity, 5);
  assert.equal(availability({ damaged: 1 }).available_quantity, 5);
  assert.equal(availability({ lost: 1 }).usable_physical_quantity, 5);
  assert.equal(availability({ lost: 1 }).available_quantity, 5);
});

test("accounted damaged unit is not also retained as a future reservation", () => {
  const result = availability({
    damaged: 1,
    reservations: [{
      qty: 4,
      qty_returned: 2,
      qty_damaged: 1,
      qty_lost: 0,
      returned_at: "2026-08-20"
    }],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  });

  assert.equal(result.usable_physical_quantity, 5);
  assert.equal(result.reserved_quantity, 1);
  assert.equal(result.available_quantity, 4);
});

test("accounted lost unit is not also retained as a future reservation", () => {
  const result = availability({
    lost: 1,
    reservations: [{
      qty: 4,
      qty_returned: 2,
      qty_damaged: 0,
      qty_lost: 1,
      returned_at: "2026-08-20"
    }],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  });

  assert.equal(result.usable_physical_quantity, 5);
  assert.equal(result.reserved_quantity, 1);
  assert.equal(result.available_quantity, 4);
});

test("fully accounted return contributes zero future reservation while damage and loss remain unavailable", () => {
  const result = availability({
    damaged: 1,
    lost: 1,
    reservations: [{
      qty: 4,
      qty_returned: 2,
      qty_damaged: 1,
      qty_lost: 1,
      returned_at: "2026-08-20"
    }],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  });

  assert.equal(result.usable_physical_quantity, 4);
  assert.equal(result.reserved_quantity, 0);
  assert.equal(result.available_quantity, 4);
});

test("shared loader supplies item return and inventory condition fields", () => {
  const source = read("src/services/booking/booking-availability.js");
  for (const field of [
    "damaged_quantity",
    "lost_quantity",
    "qty_returned",
    "qty_damaged",
    "qty_lost",
    "returned_at"
  ]) {
    assert.match(source, new RegExp(field));
  }
});

test("Regular Booking pre-flight and final validation use the shared availability service", () => {
  const source = read("src/routes/booking/booking-create-routes.js");
  assert.match(source, /createBookingAvailabilitySnapshotLoader/);
  assert.match(source, /loadRegularBookingAvailabilitySnapshot/);
  assert.match(source, /validateBookingAvailabilityInTransaction/);
  assert.doesNotMatch(source, /SUM\(bi\.qty\)/);
});

test("Staff QR return remains authoritative and does not mutate physical quantity", () => {
  const source = read("src/routes/booking/booking-return-routes.js");
  assert.match(source, /requireValidQrToken,[\s\S]*requireBackOffice/);
  assert.match(source, /getBackOfficeActor\(req\)/);
  assert.match(source, /qty_returned[\s\S]*qty_damaged[\s\S]*qty_lost/);
  assert.match(source, /Previously recorded return quantities cannot be reduced/);
  assert.match(source, /Damaged and lost quantities cannot exceed the released quantity/);
  assert.doesNotMatch(source, /SET\s+(?:i\.)?quantity\s*=/i);
  assert.doesNotMatch(source, /releaseBookingEventDatesInTransaction/);
});

test("return and final availability paths both lock authoritative rental inventory", () => {
  const availability = read("src/services/booking/booking-availability.js");
  const returns = read("src/routes/booking/booking-return-routes.js");
  assert.match(availability, /const lockClause = lockRows \? " FOR UPDATE" : ""/);
  assert.match(availability, /FROM inventory[\s\S]*\$\{lockClause\}/);
  assert.match(returns, /INNER JOIN inventory[\s\S]*FOR UPDATE/);
});

test("Package and Service event reservations are untouched by ordinary rental return", () => {
  const returns = read("src/routes/booking/booking-return-routes.js");
  const regular = read("src/routes/booking/booking-create-routes.js");
  const combinedBooking = read("src/services/booking/booking-creation.js");
  assert.doesNotMatch(returns, /event_date_reservations|releaseBookingEventDatesInTransaction/);
  assert.match(regular, /if \(!rentalOnlyBooking\)[\s\S]*reserveBookingEventDatesInTransaction/);
  assert.match(combinedBooking, /if \(!rentalOnlyBooking\)[\s\S]*reserveBookingEventDatesInTransaction/);
});

test("lifecycle patch contains no schema or CSP mutation", () => {
  const changed = [
    "src/services/booking/booking-availability.js",
    "src/services/booking/rental-checkout-holds.js",
    "src/routes/booking/booking-create-routes.js",
    "src/routes/booking/booking-return-routes.js"
  ].map(read).join("\n");

  assert.doesNotMatch(changed, /ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE/i);
  assert.doesNotMatch(changed, /onclick\s*=|onchange\s*=|onsubmit\s*=|eval\(|new Function|unsafe-inline/i);
});
