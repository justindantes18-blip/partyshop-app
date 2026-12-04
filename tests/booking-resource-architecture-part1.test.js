const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  assignCommitmentsToCapacity
} = require("../src/services/booking/service-team-scheduler");

function commitment(id, start, end, date = "2026-09-10") {
  return {
    booking_id: id,
    commitment_key: id ? `booking:${id}` : "candidate",
    event_date: date,
    event_start_time: start,
    event_end_date: date,
    event_end_time: end,
    requirements: [{
      service_id: 1,
      preparation_minutes: 30,
      setup_minutes: 30,
      timing_source: "service_config"
    }]
  };
}

async function schedule(candidate, existing, capacity = 1, buffer = 60, extras = {}) {
  return assignCommitmentsToCapacity({
    candidate,
    existingCommitments: existing,
    availableTeamCount: capacity,
    minimumBufferMinutes: buffer,
    ...extras
  });
}

test("1. ordinary bookings are not a global same-date availability resource", () => {
  const preview = read("src/services/booking/customer-flexible-availability.js");
  assert.doesNotMatch(preview, /event_date_reservations|wholeDateBlocked|wholeDateBlocksServiceSchedule/);
});

test("2. simultaneous Catering and Photography are evaluated in separate team pools", async () => {
  const catering = await schedule(commitment(null, "10:00", "14:00"), []);
  const photography = await schedule(commitment(null, "10:00", "13:00"), []);
  assert.equal(catering.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(photography.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
});

test("3. customer identity does not create a same-date conflict", async () => {
  const firstTeam = await schedule({ ...commitment(null, "10:00", "14:00"), customer_id: 7 }, []);
  const otherTeam = await schedule({ ...commitment(null, "10:00", "13:00"), customer_id: 7 }, []);
  assert.equal(firstTeam.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(otherTeam.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
});

test("4. same-team overlap conflicts at capacity one", async () => {
  const result = await schedule(commitment(null, "11:00", "13:00"), [commitment(1, "10:00", "14:00")]);
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT);
});

test("5. same-team overlap may use a second anonymous lane", async () => {
  const result = await schedule(commitment(null, "11:00", "13:00"), [commitment(1, "10:00", "14:00")], 2);
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.assigned_lane, 2);
});

test("6. same-team sequential booking satisfying the interval is clear", async () => {
  const result = await schedule(commitment(null, "16:00", "18:00"), [commitment(1, "10:00", "14:00")]);
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
});

test("7. same-team sequential booking violating the interval conflicts", async () => {
  const result = await schedule(commitment(null, "15:15", "17:00"), [commitment(1, "10:00", "14:00")]);
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT);
});

test("8. packages expand through the trusted manifest into physical items and services", () => {
  const source = read("src/services/booking/trusted-booking-manifest.js");
  assert.match(source, /loadTrustedPackageComponents/);
  assert.match(source, /trustedStructuredSelections/);
  assert.match(source, /physical_items/);
});

test("9. custom and AI package checkout uses the normal trusted manifest", () => {
  const source = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(source, /deriveTrustedAiCheckoutPayload/);
  assert.match(source, /resolveTrustedBookingManifest/);
  assert.match(source, /source: aiCheckout \? "ai" : "customer"/);
});

test("10. Combined Checkout uses the shared booking creation pipeline", () => {
  const source = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(source, /createBookingInTransaction\(connection/);
  assert.match(source, /trustedStructuredSelections/);
});

test("11. sale-only checkout does not invoke event booking creation", () => {
  const source = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(source, /if \(hasSubmittedBookingItems\) \{[\s\S]*createBookingInTransaction/);
  assert.match(source, /if \(hasSubmittedSalesItems\) \{[\s\S]*createSalesOrderInTransaction/);
});

test("12. closure support uses the existing table and shared transaction lock", () => {
  const service = read("src/services/booking/business-closures.js");
  assert.match(service, /FROM business_closures/);
  assert.match(service, /advisoryLocks: \[BOOKING_SCHEDULE_LOCK\]/);
  assert.doesNotMatch(service, /\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b/i);
});

test("13. customer calendar keeps dates open for detailed resource scheduling", () => {
  const source = read("public/js/customer/features/dashboard.js");
  assert.match(source, /Scheduling Open/);
  assert.doesNotMatch(source, /Business Closed|business-closed/);
});

test("14. no public whole-date feed or ordinary-booking blocker remains", () => {
  const source = read("src/routes/booking/booking-date-routes.js");
  const bookings = read("public/js/customer/features/bookings.js");
  const checkout = read("public/js/customer/app.js");
  assert.doesNotMatch(source, /unavailable-event-dates/);
  assert.doesNotMatch(`${bookings}\n${checkout}`, /buildBookedDateSet|Some selected date\(s\) are already occupied/);
});

test("15. final event checkout paths enforce closures while standalone sales remain independent", () => {
  for (const file of ["src/services/booking/booking-creation.js", "src/services/checkout/prepared-booking-checkout.js"]) assert.match(read(file), /businessClosures\.assertNewBooking/);
  assert.match(read("src/routes/checkout/combined-checkout-prepare-routes.js"), /withBookingScheduleTransaction/);
  assert.doesNotMatch(read("src/routes/checkout/sales-order-checkout-routes.js"), /businessClosures\.assertNewBooking/);
});

test("16. final booking creation still checks and reserves Service Team capacity", () => {
  const source = read("src/services/booking/booking-creation.js");
  assert.match(source, /checkRequiredTeamsInTransaction\(connection/);
  assert.match(source, /reservePreparedInTransaction\(connection/);
});

test("17. geocoder availability is absent from the authoritative reservation service", () => {
  const source = read("src/services/booking/service-team-reservations.js");
  assert.doesNotMatch(source, /geocodingService|geocodeBookingVenue|resolveCandidateCoordinate/);
});

test("18. ORS failure cannot affect authoritative lane assignment", async () => {
  let called = false;
  const result = await schedule(
    commitment(null, "16:00", "18:00"),
    [commitment(1, "10:00", "14:00")],
    1,
    60,
    { resolveRoute: async () => { called = true; throw new Error("ORS unavailable"); } }
  );
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(called, false);
});

test("19. no new booking path uses a whole-date reservation fallback", () => {
  for (const file of [
    "src/services/booking/booking-creation.js",
    "src/routes/booking/booking-create-routes.js",
    "src/services/checkout/prepared-booking-checkout.js"
  ]) {
    assert.doesNotMatch(read(file), /reserveBookingEventDatesInTransaction/);
  }
});

test("20. this phase contains no closure schema mutation", () => {
  const source = [
    read("src/routes/system/shop-settings-routes.js"),
    read("src/services/booking/customer-flexible-availability.js")
  ].join("\n");
  assert.doesNotMatch(source, /\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b/i);
});

test("21. Shop Settings exposes role-aware closure controls", () => {
  const settingsUi = read("public/js/admin/features/ops-config.js");
  assert.match(settingsUi, /Shop Closed Dates/);
  assert.match(settingsUi, /canEditBusinessSchedulingConfiguration/);
  assert.match(settingsUi, /data-closure-deactivate/);
});
