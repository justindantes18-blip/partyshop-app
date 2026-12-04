const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  validateEventDateTimeRange
} = require("../src/utils/shared/date-time");

const {
  deriveTrustedRentalReturnSchedule,
  normalizeRentalReturnMethod
} = require("../src/services/booking/booking-return-policy");

const {
  buildBookingReadiness
} = require("../src/services/booking/booking-readiness");

const {
  buildCheckoutRequestHash
} = require("../src/utils/checkout/checkout-attempt");

const {
  resolveTrustedBookingEventSchedule
} = require("../src/services/booking/booking-event-schedule");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const rental = { inventory_id: 7, item_type: "for_rent", item_name: "Chair" };
const eventAddon = { inventory_id: 8, item_type: "event_addon", item_name: "Backdrop" };

test("event schedule accepts valid same-day and multi-day ranges", () => {
  assert.equal(validateEventDateTimeRange("2026-08-25", "14:00", "2026-08-25", "18:00"), "");
  assert.equal(validateEventDateTimeRange("2026-08-25", "22:00", "2026-08-26", "08:00"), "");
  assert.equal(validateEventDateTimeRange("2026-08-20", "13:00", "2026-08-31", "13:00"), "");
  assert.equal(validateEventDateTimeRange("2026-08-20", "17:00", "2026-08-31", "13:00"), "");
});

test("event schedule rejects a same-day end before or equal to its start and requires end time", () => {
  assert.match(validateEventDateTimeRange("2026-08-25", "18:00", "2026-08-25", "14:00"), /must be later/i);
  assert.match(validateEventDateTimeRange("2026-08-25", "14:00", "2026-08-25", "14:00"), /must be later/i);
  assert.match(validateEventDateTimeRange("2026-08-25", "14:00", "2026-08-25", ""), /end time is required/i);
});

test("included Service durations do not establish a minimum event length", () => {
  const sameDay = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-25",
    eventStartTime: "14:00",
    submittedEventEndDate: "2099-01-01",
    submittedEventEndTime: "23:59",
    trustedStructuredServices: [{ service_id: 1, duration_hours: 4 }]
  });
  assert.deepEqual([sameDay.eventEndDate, sameDay.eventEndTime], ["2099-01-01", "23:59"]);
  assert.deepEqual([sameDay.minimumEventEndDate, sameDay.minimumEventEndTime], [null, null]);
  assert.equal(sameDay.durationControlled, false);

  const crossMidnight = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-25",
    eventStartTime: "23:00",
    submittedEventEndDate: "2026-08-26",
    submittedEventEndTime: "02:00",
    trustedStructuredServices: [{ service_id: 1, duration_hours: 3 }]
  });
  assert.deepEqual([crossMidnight.eventEndDate, crossMidnight.eventEndTime], ["2026-08-26", "02:00"]);

  const longest = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-25",
    eventStartTime: "14:00",
    submittedEventEndDate: "2026-08-25",
    submittedEventEndTime: "19:00",
    trustedStructuredServices: [{ duration_hours: 3 }, { duration_hours: 5 }]
  });
  assert.deepEqual([longest.eventEndDate, longest.eventEndTime], ["2026-08-25", "19:00"]);
  const shorterThanIncluded = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-25",
    eventStartTime: "14:00",
    submittedEventEndDate: "2026-08-25",
    submittedEventEndTime: "18:59",
    trustedStructuredServices: [{ duration_hours: 3 }, { duration_hours: 5 }]
  });
  assert.deepEqual(
    [shorterThanIncluded.eventEndDate, shorterThanIncluded.eventEndTime],
    ["2026-08-25", "18:59"]
  );
});

test("rental-only schedules retain the validated customer end", () => {
  const schedule = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-20",
    eventStartTime: "13:00",
    submittedEventEndDate: "2026-08-31",
    submittedEventEndTime: "13:00"
  });
  assert.equal(schedule.durationControlled, false);
  assert.deepEqual([schedule.eventEndDate, schedule.eventEndTime], ["2026-08-31", "13:00"]);
});

test("rental return method normalization accepts only the policy allowlist", () => {
  assert.equal(normalizeRentalReturnMethod(" STAFF_PICKUP "), "staff_pickup");
  assert.equal(normalizeRentalReturnMethod("customer_return"), "customer_return");
  assert.equal(normalizeRentalReturnMethod("delivery"), "");
});

test("trusted rentals require a return method while service-only bookings do not", () => {
  assert.throws(() => deriveTrustedRentalReturnSchedule({
    eventEndDate: "2026-08-25",
    trustedBookingItems: [rental]
  }), /Return to Store or Staff Pickup/i);

  assert.deepEqual(deriveTrustedRentalReturnSchedule({
    eventEndDate: "2026-08-25",
    rentalReturnMethod: "staff_pickup",
    trustedBookingItems: [{ item_type: "event_service" }]
  }), {
    hasRentals: false,
    rentalReturnMethod: null,
    rentalReturnDate: null,
    rentalReturnTime: null,
    rentalPickupDate: null,
    rentalPickupWindowStart: null,
    rentalPickupWindowEnd: null
  });
});

test("customer return derives the fixed next-day store deadline", () => {
  const schedule = deriveTrustedRentalReturnSchedule({
    eventEndDate: "2026-08-25",
    rentalReturnMethod: "customer_return",
    trustedEventAddons: [eventAddon]
  });
  assert.deepEqual(schedule, {
    hasRentals: true,
    rentalReturnMethod: "customer_return",
    rentalReturnDate: "2026-08-26",
    rentalReturnTime: "09:00:00",
    rentalPickupDate: null,
    rentalPickupWindowStart: null,
    rentalPickupWindowEnd: null
  });
});

test("staff pickup derives the fixed next-day window and ignores client schedule overrides", () => {
  const schedule = deriveTrustedRentalReturnSchedule({
    eventEndDate: "2026-08-25",
    rentalReturnMethod: "staff_pickup",
    trustedBookingItems: [rental],
    rentalPickupDate: "2099-01-01",
    rentalPickupWindowStart: "23:00:00",
    rentalPickupWindowEnd: "23:30:00"
  });
  assert.deepEqual(schedule, {
    hasRentals: true,
    rentalReturnMethod: "staff_pickup",
    rentalReturnDate: null,
    rentalReturnTime: null,
    rentalPickupDate: "2026-08-26",
    rentalPickupWindowStart: "08:30:00",
    rentalPickupWindowEnd: "09:00:00"
  });
});

function readinessFixture(booking) {
  return buildBookingReadiness({
    now: new Date("2026-08-20T04:00:00Z"),
    booking: {
      event_date: "2026-08-18",
      event_end_date: "2026-08-18",
      status: "confirmed",
      payment_status: "paid",
      amount: 1000,
      amount_paid: 1000,
      required_payment: 1000,
      release_status: "released",
      return_status: "pending_return",
      ...booking
    },
    bookingItems: [{
      ...rental,
      required_quantity: 1,
      release_status: "released",
      return_status: "pending_return"
    }],
    availability: new Map([[7, { available_quantity: 1 }]]),
    fulfillment: { payment: { total: 1000, amount_paid: 1000, balance: 0, status: "paid" }, services: { items: [] } }
  });
}

test("staff pickup uses its pickup date instead of a stale customer-return date", () => {
  const result = readinessFixture({
    rental_return_method: "staff_pickup",
    rental_return_date: "2026-08-19",
    rental_pickup_date: "2026-08-21",
    rental_pickup_window_start: "08:30",
    rental_pickup_window_end: "09:00"
  });
  assert.equal(result.rentals.recovery_date, "2026-08-21");
  assert.equal(result.rentals.items[0].overdue_unreturned, false);
  assert.ok(!result.blockers.some(item => item.type === "overdue_rental_return"));
});

test("legacy NULL return method preserves the existing rental-return behavior", () => {
  const result = readinessFixture({
    rental_return_method: null,
    rental_return_date: "2026-08-19"
  });
  assert.equal(result.rentals.return_method, null);
  assert.equal(result.rentals.recovery_date, "2026-08-19");
  assert.equal(result.rentals.items[0].overdue_unreturned, true);
});

test("booking-only and combined checkout both use the shared trusted policy and hash schedule choices", () => {
  const bookingRoute = read("src/routes/booking/booking-create-routes.js");
  const combinedRoute = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const bookingCreation = read("src/services/booking/booking-creation.js");

  assert.match(bookingRoute, /deriveTrustedRentalReturnSchedule/);
  assert.match(combinedRoute, /deriveTrustedRentalReturnSchedule/);
  assert.match(bookingCreation, /deriveTrustedRentalReturnSchedule/);
  assert.match(bookingRoute, /resolveTrustedBookingEventSchedule/);
  assert.match(combinedRoute, /resolveTrustedBookingEventSchedule/);
  assert.match(bookingCreation, /resolveTrustedBookingEventSchedule/);
  assert.match(bookingRoute, /event_end_time, rental_return_method/);
  assert.doesNotMatch([bookingRoute, combinedRoute, bookingCreation].join("\n"), /req\.body\?\.rental_pickup|booking\.rental_pickup/);

  const base = {
    event_date: "2026-08-25",
    event_start_time: "14:00",
    event_end_date: "2026-08-25",
    event_end_time: "18:00",
    rental_return_method: "customer_return"
  };
  const hash = payload => buildCheckoutRequestHash({ customerId: 7, checkoutMode: "booking", payload });
  assert.notEqual(hash(base), hash({ ...base, event_end_time: "19:00" }));
  assert.notEqual(hash(base), hash({ ...base, rental_return_method: "staff_pickup" }));
});
