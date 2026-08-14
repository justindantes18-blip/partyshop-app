const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  isTrustedRentalOnlyBooking
} = require("../src/services/booking/booking-exclusivity");

const {
  createBookingAvailabilityValidator,
  calculateRangeRentalAvailability
} = require("../src/services/booking/booking-availability");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const regularCreate = read("src/routes/booking/booking-create-routes.js");
const combinedCreate = read("src/services/booking/booking-creation.js");
const combinedPrepare = read("src/routes/checkout/combined-checkout-prepare-routes.js");
const preparedCheckout = read("src/services/checkout/prepared-booking-checkout.js");
const availability = read("src/services/booking/booking-availability.js");
const checkoutAvailability = read("src/routes/checkout/checkout-availability-routes.js");
const combinedPayments = read("src/services/checkout/combined-checkout-payments.js");
const paymongo = read("src/routes/booking/booking-paymongo-checkout-routes.js");

function rental(id, qty, name = "Adult Chairs") {
  return { inventory_id: id, qty, item_name: name, item_type: "for_rent" };
}

function validatorWith({ quantity = 100, reserved = 0 } = {}) {
  const calls = [];
  const validate = createBookingAvailabilityValidator({
    query: async (_connection, sql, params) => {
      calls.push({ sql, params });
      if (/FROM inventory/i.test(sql)) {
        return params[0].map(id => ({ id, item_name: id === 1 ? "Adult Chairs" : `Rental ${id}`, quantity }));
      }
      return reserved > 0 ? [{ inventory_id: 1, reserved_qty: reserved }] : [];
    }
  });
  return { validate, calls };
}

test("rental-only classification uses trusted composition, not a browser flag", () => {
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 20)] }), true);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [{ ...rental(1, 1), item_type: "event_addon" }] }), true);
  assert.equal(isTrustedRentalOnlyBooking({ packageId: 4, inventoryItems: [rental(1, 20)] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 20)], structuredServices: [{ service_id: 8 }] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 20)], serviceAddons: [{ service_id: 9 }] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [] }), false);
  assert.doesNotMatch(read("src/services/booking/booking-exclusivity.js"), /req\.|rentalOnly|checkout_mode|customer_id/);
});

test("same-date rental succeeds when quantity remains", async () => {
  const { validate } = validatorWith({ quantity: 100, reserved: 60 });
  await assert.doesNotReject(() => validate({}, [rental(1, 20)], "2026-08-20", "2026-08-20"));
});

test("same-date rental is rejected with the correct remaining quantity", async () => {
  const { validate } = validatorWith({ quantity: 100, reserved: 60 });
  await assert.rejects(
    () => validate({}, [rental(1, 50)], "2026-08-20", "2026-08-20"),
    error => error.statusCode === 409 && error.message === "Only 40 Adult Chairs are available for the selected dates."
  );
});

test("fully consumed rental quantity retains the existing fully-booked message", async () => {
  const { validate } = validatorWith({ quantity: 100, reserved: 100 });
  await assert.rejects(
    () => validate({}, [rental(1, 1)], "2026-08-20", "2026-08-20"),
    /Adult Chairs is fully booked for the selected dates\./
  );
});

test("duplicate rental inventory IDs are aggregated before validation", async () => {
  const { validate, calls } = validatorWith({ quantity: 100, reserved: 80 });
  await assert.rejects(
    () => validate({}, [rental(1, 10), rental(1, 15)], "2026-08-20", "2026-08-20"),
    /Only 20 Adult Chairs/
  );
  assert.deepEqual(calls[0].params[0], [1]);
});

test("inventory locks are deterministic and prepared bookings count as reservations", async () => {
  const { validate, calls } = validatorWith({ quantity: 100, reserved: 0 });
  await validate({}, [rental(9, 1), rental(2, 1)], "2026-08-20", "2026-08-21");
  assert.deepEqual(calls[0].params[0], [2, 9]);
  assert.match(calls[0].sql, /FROM inventory[\s\S]*FOR UPDATE/);
  assert.match(calls[1].sql, /FROM booking_items[\s\S]*FOR UPDATE/);
  assert.doesNotMatch(calls[1].sql, /SUM\(bi\.qty\)|GROUP BY bi\.inventory_id/);
  assert.match(calls[1].sql, /checkout_attempts[\s\S]*'prepared', 'processing', 'awaiting_payment'/);
  assert.doesNotMatch(calls[1].sql, /ca\.updated_at > DATE_SUB/);
});

test("revalidation excludes the existing Booking's own rental quantity", async () => {
  const { validate, calls } = validatorWith({ quantity: 100, reserved: 80 });
  await validate({}, [rental(1, 20)], "2026-08-20", "2026-08-20", { excludeBookingId: 44 });
  assert.deepEqual(calls[1].params.slice(-2), [44, 44]);
  assert.match(preparedCheckout, /excludeBookingId:\s*Number\(booking\.id\)/);
});

test("competing requests for the final unit serialize on the inventory lock", async () => {
  let reserved = 0;
  let lockTail = Promise.resolve();

  const validate = createBookingAvailabilityValidator({
    query: async (connection, sql) => {
      if (/FROM inventory/i.test(sql)) {
        const prior = lockTail;
        let releaseCurrent = null;
        lockTail = new Promise(resolve => { releaseCurrent = resolve; });
        await prior;
        connection.release = releaseCurrent;
        return [{ id: 1, item_name: "Adult Chair", quantity: 1 }];
      }
      return reserved ? [{ inventory_id: 1, reserved_qty: reserved }] : [];
    }
  });

  async function attempt() {
    const connection = {};
    try {
      await validate(connection, [rental(1, 1, "Adult Chair")], "2026-08-20", "2026-08-20");
      reserved += 1;
      return true;
    } catch {
      return false;
    } finally {
      connection.release?.();
    }
  }

  const results = await Promise.all([attempt(), attempt()]);
  assert.deepEqual(results.sort(), [false, true]);
});

test("regular and combined creation bypass exclusivity only for trusted rental-only composition", () => {
  assert.match(regularCreate, /const rentalOnlyBooking = isTrustedRentalOnlyBooking\([\s\S]*?if \(!rentalOnlyBooking\) \{[\s\S]*?reserveBookingEventDatesInTransaction/);
  assert.match(combinedCreate, /const rentalOnlyBooking = isTrustedRentalOnlyBooking\([\s\S]*?if \(!rentalOnlyBooking\) \{[\s\S]*?reserveBookingEventDatesInTransaction/);
  assert.match(regularCreate, /await validateBookingAvailabilityInTransaction\([\s\S]*?const result = await transactionQuery/);
  assert.match(combinedPrepare, /await validateBookingAvailabilityInTransaction\([\s\S]*?createBookingInTransaction/);
});

test("Package and Service bookings preserve exclusive event-date reservations", () => {
  assert.equal(isTrustedRentalOnlyBooking({ packageId: 3, inventoryItems: [rental(1, 1)] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 1)], structuredServices: [{ service_id: 7 }] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 1)], serviceAddons: [{ service_id: 8 }] }), false);
  assert.match(regularCreate, /if \(!rentalOnlyBooking\)/);
  assert.match(combinedCreate, /if \(!rentalOnlyBooking\)/);
});

test("Rental plus Shop Items stays split across one combined checkout group", () => {
  assert.match(combinedPrepare, /trustedInventory\.bookingItems/);
  assert.match(combinedPrepare, /createBookingInTransaction/);
  assert.match(combinedPrepare, /createSalesOrderInTransaction/);
  assert.match(combinedPrepare, /UPDATE checkout_groups SET booking_id = \?, sales_order_id = \?/);
  assert.doesNotMatch(combinedCreate, /sales_order_items|for_sale/);
});

test("AI rental-only composition uses the same trusted classifier while AI Package or Service remains exclusive", () => {
  assert.match(combinedPrepare, /deriveTrustedAiCheckoutPayload/);
  assert.match(combinedPrepare, /trustedInventory = await buildTrustedBookingInventoryItems/);
  assert.match(combinedPrepare, /trustedStructuredSelections = await validateStructuredServiceSelections/);
  assert.match(combinedCreate, /isTrustedRentalOnlyBooking/);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 2)] }), true);
  assert.equal(isTrustedRentalOnlyBooking({ packageId: 2, inventoryItems: [rental(1, 2)] }), false);
  assert.equal(isTrustedRentalOnlyBooking({ inventoryItems: [rental(1, 2)], structuredServices: [{ service_id: 3 }] }), false);
});

test("prepared rental-only checkout revalidates quantities and removes any legacy exclusive hold", () => {
  assert.match(preparedCheckout, /validateBookingAvailabilityInTransaction\([\s\S]*?excludeBookingId/);
  assert.match(preparedCheckout, /const rentalOnlyBooking = isTrustedRentalOnlyBooking/);
  assert.match(preparedCheckout, /if \(rentalOnlyBooking\) \{[\s\S]*?releaseBookingEventDatesInTransaction/);
  assert.match(preparedCheckout, /else \{[\s\S]*?reserveBookingEventDatesInTransaction/);
});

test("public rental availability and transactional validation count the same prepared reservations", () => {
  assert.match(checkoutAvailability, /createBookingAvailabilitySnapshotLoader/);
  assert.match(availability, /createBookingAvailabilitySnapshotLoader/);
  assert.match(availability, /LOWER\(COALESCE\(ca\.status, ''\)\) IN \('prepared', 'processing', 'awaiting_payment'\)/);
});

test("range availability uses the worst day instead of summing different days", () => {
  const availabilityById = calculateRangeRentalAvailability({
    stockRows: [{ id: 1, item_name: "Backdrop Set", quantity: 6 }],
    reservationRows: [
      { inventory_id: 1, qty: 3, event_date: "2026-08-15", event_end_date: "2026-08-15" },
      { inventory_id: 1, qty: 3, event_date: "2026-08-16", event_end_date: "2026-08-16" }
    ],
    startDate: "2026-08-15",
    endDate: "2026-08-16"
  });

  assert.equal(availabilityById.get(1).reserved_quantity, 3);
  assert.equal(availabilityById.get(1).available_quantity, 3);
});

test("physical quantity six permits reservations until the worst day reaches six", () => {
  const snapshot = reservedQuantity => calculateRangeRentalAvailability({
    stockRows: [{ id: 1, item_name: "Backdrop Set", quantity: 6 }],
    reservationRows: Array.from({ length: reservedQuantity }, () => ({
      inventory_id: 1,
      qty: 1,
      event_date: "2026-08-15",
      event_end_date: "2026-08-31"
    })),
    startDate: "2026-08-15",
    endDate: "2026-08-31"
  }).get(1).available_quantity;

  assert.equal(snapshot(0), 6);
  assert.equal(snapshot(1), 5);
  assert.equal(snapshot(5), 1);
  assert.equal(snapshot(6), 0);
});

test("active checkout holds count while stale and failed attempts are filtered by the shared query", () => {
  assert.match(availability, /ca\.status[\s\S]*'paid'/);
  assert.doesNotMatch(availability, /ca\.updated_at > DATE_SUB/);
  assert.doesNotMatch(availability, /LOWER\(COALESCE\(ca\.status, ''\)\) IN \([^)]*'failed'/);
});

test("PayMongo, idempotency, fulfillment, CSP, and schema behavior are outside the patch", () => {
  assert.match(combinedPrepare, /claimCheckoutAttempt/);
  assert.match(combinedPrepare, /createPayMongoCheckoutSession/);
  assert.match(combinedPayments, /finalizeBookingPaymentInTransaction/);
  assert.match(paymongo, /createPayMongoCheckoutSession/);
  for (const source of [regularCreate, combinedCreate, preparedCheckout, availability, checkoutAvailability]) {
    assert.doesNotMatch(source, /ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE|unsafe-inline|eval\(|new Function|\sonclick\s*=/i);
  }
});
