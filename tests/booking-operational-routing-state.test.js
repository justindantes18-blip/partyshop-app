const test = require("node:test");
const assert = require("node:assert/strict");

const {
  operationalRouteRequirements,
  logTravelUnavailable,
  createBookingOperationalReviewEvidenceService
} = require("../src/services/booking/booking-operational-review-evidence");

const {
  BOOKING_ROUTE_DIRECTIONS
} = require("../src/services/booking/booking-venue-routing");

function scheduleWithPrevious(gapMinutes = 120, teamCode = "PHOTO_VIDEO") {
  return {
    authoritative: true,
    overall_status: "CLEAR",
    booking: {
      booking_id: 20,
      booking_code: "BK-20",
      event_date: "2026-09-10",
      event_start_time: "17:30:00",
      event_end_date: "2026-09-10",
      event_end_time: "21:30:00"
    },
    teams: [{
      service_team_id: 1,
      team_code: teamCode,
      team_name: `${teamCode} Team`,
      minimum_buffer_minutes: 60,
      service_requirements: [{
        service_id: 1,
        service_name: "Photography",
        preparation_minutes: 20,
        setup_minutes: 30
      }],
      previous_booking: {
        booking_id: 10,
        booking_code: "BK-10",
        event_start_at: "2026-09-10T10:00:00",
        event_end_at: "2026-09-10T15:30:00"
      },
      previous_transition: {
        status: "CLEAR",
        timeline: {
          actual_gap_minutes: gapMinutes,
          minimum_buffer_minutes: 60
        }
      }
    }]
  };
}

function evidenceQueryRecorder() {
  const queries = [];
  const rows = new Map([
    [10, {
      id: 10,
      booking_code: "BK-10",
      event_date: "2026-09-10",
      event_start_time: "10:00:00",
      event_end_date: "2026-09-10",
      event_end_time: "15:30:00",
      venue_barangay: "Bagong Silang",
      venue_city: "City of San Pedro",
      venue_province: "Laguna"
    }],
    [20, {
      id: 20,
      booking_code: "BK-20",
      event_date: "2026-09-10",
      event_start_time: "17:30:00",
      event_end_date: "2026-09-10",
      event_end_time: "21:30:00",
      venue_barangay: "Dita",
      venue_city: "City of Santa Rosa",
      venue_province: "Laguna"
    }]
  ]);
  return {
    queries,
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i);
      if (/FROM bookings b/.test(sql)) return [rows.get(Number(params[0]))];
      if (/FROM booking_service_selections/.test(sql)) return [];
      if (/FROM booking_items/.test(sql)) return [];
      throw new Error(`Unexpected evidence query: ${sql}`);
    }
  };
}

function verifiedRoute(minutes, meters) {
  return {
    status: "verified",
    reason: null,
    route: {
      status: "verified",
      duration_seconds: minutes * 60,
      distance_meters: meters,
      provider: "mock-ors"
    }
  };
}

test("passive Operational Schedule routing requests only the verified-coordinate legs needed within eight hours", async () => {
  const calls = [];
  const recorder = evidenceQueryRecorder();
  const load = createBookingOperationalReviewEvidenceService({
    query: recorder.query,
    loadSchedule: async () => scheduleWithPrevious(120),
    loadRoute: async (bookingId, direction) => {
      calls.push([bookingId, direction]);
      return direction === BOOKING_ROUTE_DIRECTIONS.VENUE_TO_PARTYSHOP
        ? verifiedRoute(25, 20000)
        : verifiedRoute(27, 22300);
    }
  });

  const result = await load(20);
  assert.deepEqual(calls.sort(), [
    [10, BOOKING_ROUTE_DIRECTIONS.VENUE_TO_PARTYSHOP],
    [20, BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE]
  ]);
  assert.equal(result.overall_status, "CLEAR");
  assert.equal(result.operational_review.transitions[0].travel_status, "available");
  assert.equal(result.operational_review.transitions[0].estimated_travel_minutes, 52);
  assert.ok(recorder.queries.length > 0);
});

test("passive routing can be disabled without geocoding, writes, or a scheduling-result change", async () => {
  let routeCalls = 0;
  const recorder = evidenceQueryRecorder();
  const load = createBookingOperationalReviewEvidenceService({
    query: recorder.query,
    loadSchedule: async () => scheduleWithPrevious(120),
    loadRoute: async () => {
      routeCalls += 1;
      return verifiedRoute(1, 1);
    }
  });
  const originalEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const result = await load(20, { allowStoredRouting: false });
    assert.equal(routeCalls, 0);
    assert.equal(result.overall_status, "CLEAR");
    assert.equal(result.operational_review.normal_booking_result, "CLEAR");
    assert.equal(result.operational_review.transitions[0].travel_status, "unavailable");
  } finally {
    process.env.NODE_ENV = originalEnvironment;
  }
});

test("a transition beyond eight hours creates no Operational route request or reference", async () => {
  let routeCalls = 0;
  const recorder = evidenceQueryRecorder();
  const schedule = scheduleWithPrevious(481);
  const requirements = operationalRouteRequirements(schedule);
  assert.equal(requirements.size, 0);
  const load = createBookingOperationalReviewEvidenceService({
    query: recorder.query,
    loadSchedule: async () => schedule,
    loadRoute: async () => {
      routeCalls += 1;
      return verifiedRoute(1, 1);
    }
  });

  const result = await load(20);
  assert.equal(routeCalls, 0);
  assert.equal(result.operational_review.transitions.length, 0);
  assert.equal(result.operational_review.related_booking_references.length, 0);
});

test("every Service Team uses previous venue to shop and shop to next venue route legs", () => {
  for (const teamCode of [
    "PHOTO_VIDEO",
    "CATERING",
    "HOST_EMCEE",
    "ENTERTAINMENT",
    "DECORATION_SETUP",
    "SOUND_LIGHTS"
  ]) {
    const requirements = operationalRouteRequirements(scheduleWithPrevious(150, teamCode));
    assert.deepEqual([...requirements.get(10)], [BOOKING_ROUTE_DIRECTIONS.VENUE_TO_PARTYSHOP]);
    assert.deepEqual([...requirements.get(20)], [BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE]);
  }
});

test("safe travel diagnostics log in development and stay silent in production", () => {
  const originalEnvironment = process.env.NODE_ENV;
  const originalWarn = console.warn;
  const logged = [];
  console.warn = (...args) => logged.push(args);
  try {
    process.env.NODE_ENV = "development";
    logTravelUnavailable({
      bookingId: 20,
      direction: BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE,
      result: { status: "unavailable", reason: "provider_timeout", route: null }
    });
    assert.equal(logged.length, 1);
    assert.deepEqual(logged[0][1], {
      booking_id: 20,
      direction: "partyshop_to_venue",
      reason: "provider_timeout"
    });

    process.env.NODE_ENV = "production";
    logTravelUnavailable({
      bookingId: 20,
      direction: BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE,
      result: { status: "unavailable", reason: "provider_timeout", route: null }
    });
    assert.equal(logged.length, 1);
  } finally {
    console.warn = originalWarn;
    process.env.NODE_ENV = originalEnvironment;
  }
});
