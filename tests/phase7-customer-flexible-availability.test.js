const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  SERVICE_TEAM_SCHEDULING_STATUS
} = require("../src/services/booking/service-team-scheduler");

const {
  PROCEED_SERVICE_STATUSES,
  customerSafeTeamResult,
  createCustomerFlexibleAvailabilityService
} = require("../src/services/booking/customer-flexible-availability");

const {
  createTrustedManifestConsistencyEnvelope
} = require("../src/services/booking/trusted-booking-manifest-consistency");

test("PREPARATION_REQUIRED remains bookable while conflict and uncertainty fail closed", () => {
  assert.equal(PROCEED_SERVICE_STATUSES.has(SERVICE_TEAM_SCHEDULING_STATUS.CLEAR), true);
  assert.equal(PROCEED_SERVICE_STATUSES.has(SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED), true);
  assert.equal(PROCEED_SERVICE_STATUSES.has(SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT), false);
  assert.equal(PROCEED_SERVICE_STATUSES.has(SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY), false);
  assert.equal(PROCEED_SERVICE_STATUSES.has(SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE), false);
});

test("customer preview strips other-customer booking and payment evidence", () => {
  const safe = customerSafeTeamResult({
    team_name: "Photo & Video Team",
    status: "CONFLICT",
    booking_id: 999,
    booking_code: "BK-PRIVATE",
    customer_name: "Private Customer",
    payment_status: "paid",
    notes: "private"
  });
  assert.deepEqual(Object.keys(safe).sort(), ["message", "status", "team_name"]);
  assert.equal(JSON.stringify(safe).includes("PRIVATE"), false);
});

test("customer preview is read-only, deterministic, rate controlled, and separate from AI", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/routes/booking/customer-availability-routes.js"), "utf8");
  const service = fs.readFileSync(path.join(__dirname, "../src/services/booking/customer-flexible-availability.js"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "../public/js/customer/app.js"), "utf8");
  assert.match(service, /checkRequiredTeamsReadOnly/);
  assert.doesNotMatch(service, /withDbTransaction|runTransaction/);
  assert.match(service, /throwOnUnavailable: false/);
  assert.doesNotMatch(route + service, /OpenAI|analyzeBooking|booking-conflict-ai/i);
  assert.match(client, /setTimeout[\s\S]*750/);
  assert.match(client, /AbortController/);
});

test("dashboard uses neutral scheduling wording and no false Event Open promise", () => {
  const dashboard = fs.readFileSync(path.join(__dirname, "../public/js/customer/features/dashboard.js"), "utf8");
  assert.match(dashboard, /Scheduling Open/);
  assert.doesNotMatch(dashboard, /Business Closed|Date Unavailable/);
  assert.doesNotMatch(dashboard, /Event Open|Event Booked|Event bookings reserve dates/);
});

test("final checkout performs a fresh preview and backend transaction remains authoritative", () => {
  const client = fs.readFileSync(path.join(__dirname, "../public/js/customer/app.js"), "utf8");
  const bookingRoute = fs.readFileSync(path.join(__dirname, "../src/routes/booking/booking-create-routes.js"), "utf8");
  assert.match(client, /runCustomerFlexibleAvailabilityPreview\(\{ immediate: true \}\)/);
  assert.match(bookingRoute, /validateBookingAvailabilityInTransaction/);
  assert.match(bookingRoute, /checkRequiredTeamsInTransaction/);
  assert.match(bookingRoute, /withDbTransaction/);
});

test("unavailable routing metadata cannot turn a valid authoritative Service Team result into SYSTEM_UNAVAILABLE", async () => {
  let checkedCandidate = null;
  const preview = createCustomerFlexibleAvailabilityService({
    now: () => new Date("2026-08-01T00:00:00Z"),
    resolveTrustedBookingManifest: async () => ({
      services: [{ service_id: 44 }],
      rental_items: [],
      physical_items: [],
      trustedStructuredSelections: { services: [] },
      trustedServiceAddons: { items: [] },
      consistency: createTrustedManifestConsistencyEnvelope()
    }),
    serviceTeamReservations: {
      checkRequiredTeamsReadOnly: async input => {
        checkedCandidate = input.candidate;
        return {
          scheduler_covered: true,
          overall_status: SERVICE_TEAM_SCHEDULING_STATUS.CLEAR,
          teams: [{ team_name: "Catering Team", status: SERVICE_TEAM_SCHEDULING_STATUS.CLEAR }]
        };
      }
    },
    query: async () => []
  });

  const result = await preview({
    eventType: "Birthday",
    eventDate: "2026-09-12",
    eventStartTime: "10:00",
    eventEndDate: "2026-09-12",
    eventEndTime: "12:00",
    venue: {
      venue_barangay: "Barangay 3",
      venue_city: "City of Calamba",
      venue_province: "Laguna",
      venue_latitude: null,
      venue_longitude: null,
      venue_geocode_status: "unavailable",
      venue_coordinate_fingerprint: null
    }
  });

  assert.equal(checkedCandidate.venue_geocode_status, "unavailable");
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.can_proceed, true);
  assert.notEqual(result.status, SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE);
});
