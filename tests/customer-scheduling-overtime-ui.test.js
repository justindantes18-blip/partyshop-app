const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  resolveTrustedBookingEventSchedule
} = require("../src/services/booking/booking-event-schedule");
const {
  eventDurationMinutes,
  calculateTrustedServiceOvertime,
  applyTrustedServiceOvertime
} = require("../src/services/booking/service-overtime");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

test("availability preview uses resource checks without whole-date blockers", () => {
  const source = read("src/services/booking/customer-flexible-availability.js");
  assert.match(source, /checkRequiredTeamsReadOnly/);
  assert.match(source, /closures.assertNewBooking/);
  assert.match(source, /Ordinary bookings do not reserve the whole event date/);
  assert.doesNotMatch(source, /event_date_reservations|wholeDateBlocked/i);
});

test("the Check Again customer action is registered", () => {
  const actions = read("public/js/customer/core/actions.js");
  const app = read("public/js/customer/app.js");
  assert.match(actions, /retryCustomerFlexibleAvailabilityPreview:\s*\(\.\.\.args\)/);
  assert.match(app, />Check again<\/button>/);
});

test("preparation and setup dropdowns expose 30 through 480 minutes", () => {
  const ui = read("public/js/admin/features/ops-service-manager.js");
  const backend = read("src/services/services/service-scheduling-configuration.js");
  assert.match(ui, /for \(let minutes = 30; minutes <= 480; minutes \+= 30\)/);
  assert.match(ui, /<select name="preparation_minutes"/);
  assert.match(ui, /<select name="setup_minutes"/);
  assert.doesNotMatch(ui, /<input type="number" name="(?:preparation|setup)_minutes"/);
  assert.match(backend, /Array\.from\(\{ length: 16 \}[\s\S]*\(index \+ 1\) \* 30/);
  assert.match(backend, /ALLOWED_SERVICE_TIMING_MINUTES_SET\.has\(preparationMinutes\)/);
  assert.match(backend, /ALLOWED_SERVICE_TIMING_MINUTES_SET\.has\(setupMinutes\)/);
});

test("service scheduling rejects manipulated timing values above 480", () => {
  const backend = read("src/services/services/service-scheduling-configuration.js");
  assert.match(backend, /const MAX_OPERATIONAL_MINUTES = 480/);
  assert.match(backend, /whole number from \$\{minimum\} to \$\{maximum\}/);
  assert.match(backend, /30-minute choices up to 8 hours/);
});

test("an event shorter than its included Service duration is allowed", () => {
  const schedule = resolveTrustedBookingEventSchedule({
    eventDate: "2026-08-25",
    eventStartTime: "13:00",
    submittedEventEndDate: "2026-08-25",
    submittedEventEndTime: "18:00",
    trustedStructuredServices: [{ duration_hours: 8 }]
  });
  assert.equal(schedule.eventEndTime, "18:00");
  assert.equal(schedule.durationControlled, false);
});

test("the exact included duration has zero overtime", () => {
  assert.deepEqual(
    calculateTrustedServiceOvertime({ duration_hours: 8, trusted_overtime_rate: 750 }, 480),
    {
      actual_event_duration_minutes: 480,
      included_service_duration_hours: 8,
      overtime_hours: 0,
      overtime_rate: 750,
      overtime_charge: 0
    }
  );
});

test("started-hour overtime rounds any excess minute up", () => {
  assert.equal(
    calculateTrustedServiceOvertime({ duration_hours: 8, trusted_overtime_rate: 750 }, 481).overtime_charge,
    750
  );
  assert.equal(
    calculateTrustedServiceOvertime({ duration_hours: 8, trusted_overtime_rate: 750 }, 541).overtime_hours,
    2
  );
});

test("overtime is calculated independently for every selected Service", () => {
  const priced = applyTrustedServiceOvertime([
    { service_id: 1, duration_hours: 8, trusted_overtime_rate: 500, trusted_price_metadata: { base_price: 4000 } },
    { service_id: 2, duration_hours: 4, trusted_overtime_rate: 300, trusted_price_metadata: { base_price: 2000 } }
  ], {
    eventDate: "2026-08-25",
    eventStartTime: "13:00",
    eventEndDate: "2026-08-25",
    eventEndTime: "20:00"
  });
  assert.deepEqual(priced.map(service => service.overtime_hours), [0, 3]);
  assert.deepEqual(priced.map(service => service.overtime_charge), [0, 900]);
});

test("cross-midnight event duration remains supported", () => {
  assert.equal(eventDurationMinutes({
    eventDate: "2026-08-25",
    eventStartTime: "22:30",
    eventEndDate: "2026-08-26",
    eventEndTime: "01:15"
  }), 165);
});

test("customer scheduling failures use friendly wording", () => {
  const availability = read("src/services/booking/customer-flexible-availability.js");
  const manifest = read("src/services/booking/trusted-booking-manifest.js");
  const customer = read("public/js/customer/app.js");
  assert.match(`${availability}\n${manifest}`, /We can't check this service's schedule yet/);
  assert.match(customer, /Schedule check is temporarily unavailable/);
  assert.doesNotMatch(customer, /trusted preparation|active reviewed Service Team/i);
});

test("trusted overtime is included in pricing snapshots and receipts", () => {
  const [service] = applyTrustedServiceOvertime([{
    service_id: 5,
    source_type: "package_included",
    duration_hours: 4,
    trusted_overtime_rate: 250,
    additional_charge: 100,
    trusted_price_metadata: { base_price: 3000 }
  }], {
    eventDate: "2026-08-25",
    eventStartTime: "13:00",
    eventEndDate: "2026-08-25",
    eventEndTime: "18:30"
  });
  assert.equal(service.overtime_hours, 2);
  assert.equal(service.overtime_charge, 500);
  assert.equal(service.trusted_price_metadata.pricing_engine_total, 600);
  assert.match(read("src/services/booking/booking-service-selection-storage.js"), /selection_json/);
  assert.match(read("src/services/booking/trusted-booking-receipt.js"), /overtime_charge/);
  assert.match(read("public/js/customer/features/bookings.js"), /overtime hour/);
});

test("final checkout still performs the Service Team scheduling recheck", () => {
  const bookingRoute = read("src/routes/booking/booking-create-routes.js");
  const combinedBookingCreation = read("src/services/booking/booking-creation.js");
  for (const source of [bookingRoute, combinedBookingCreation]) {
    assert.match(source, /checkRequiredTeamsInTransaction/);
    assert.match(source, /reservePreparedInTransaction/);
  }
});
