const test =
  require("node:test");

const assert =
  require("node:assert/strict");

const {
  calculateOperationalConflict
} = require(
  "../src/services/booking/booking-operational-conflict"
);

function route(
  minutes,
  distanceMeters = 10000
) {
  return {
    status: "verified",

    duration_seconds:
      minutes * 60,

    distance_meters:
      distanceMeters,

    provider: "test"
  };
}

function previous(
  overrides = {}
) {
  return {
    id: 1,

    booking_code:
      "BK-2026-0001",

    event_date:
      "2026-08-20",

    event_end_date:
      "2026-08-20",

    event_end_time:
      "23:30",

    ...overrides
  };
}

function target(
  overrides = {}
) {
  return {
    id: 2,

    booking_code:
      "BK-2026-0002",

    event_date:
      "2026-08-21",

    event_start_time:
      "08:00",

    ...overrides
  };
}

function catering(
  overrides = {}
) {
  return {
    service_id: 10,

    service_name:
      "Premium Catering",

    category:
      "Catering",

    preparation_minutes:
      240,

    setup_minutes:
      45,

    confidence:
      "high",

    fingerprint_valid:
      true,

    ...overrides
  };
}

test(
  "returns no conflict when previous Booking clears before required preparation",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous(),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering()
        ]
      });

    assert.equal(
      result.state,
      "no_conflict"
    );

    assert.equal(
      result.conflict_detected,
      false
    );

    assert.equal(
      result.timeline
        .previous_operational_clear_at,
      "2026-08-21T00:10:00+08:00"
    );

    assert.equal(
      result.timeline
        .required_operational_start_at,
      "2026-08-21T02:40:00+08:00"
    );

    assert.equal(
      result.available_margin_minutes,
      150
    );
  }
);

test(
  "detects preparation timing conflict",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous({
            event_date:
              "2026-08-21",

            event_end_date:
              "2026-08-21",

            event_end_time:
              "02:30"
          }),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering()
        ]
      });

    assert.equal(
      result.state,
      "conflict"
    );

    assert.equal(
      result.conflict_type,
      "preparation_timing_conflict"
    );

    assert.equal(
      result.shortfall_minutes,
      30
    );
  }
);

test(
  "detects travel/setup conflict when operational clear time is after required departure",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous({
            event_date:
              "2026-08-21",

            event_end_date:
              "2026-08-21",

            event_end_time:
              "06:30"
          }),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering()
        ]
      });

    assert.equal(
      result.state,
      "conflict"
    );

    assert.equal(
      result.conflict_type,
      "travel_setup_timing_conflict"
    );

    assert.equal(
      result.timeline
        .required_departure_at,
      "2026-08-21T06:40:00+08:00"
    );
  }
);

test(
  "earliest Service requirement drives the Booking",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous(),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering(),

          {
            service_id: 11,
            service_name:
              "Photography",
            category:
              "Photography & Video",
            preparation_minutes: 20,
            setup_minutes: 30,
            confidence: "high",
            fingerprint_valid: true
          },

          {
            service_id: 12,
            service_name:
              "Host",
            category:
              "Host / Emcee",
            preparation_minutes: 0,
            setup_minutes: 15,
            confidence: "medium",
            fingerprint_valid: true
          }
        ]
      });

    assert.equal(
      result.driving_service
        .service_id,
      10
    );

    assert.equal(
      result.service_requirements
        .length,
      3
    );
  }
);

test(
  "low confidence becomes Needs Review instead of No Conflict",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous(),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering({
            confidence:
              "low"
          })
        ]
      });

    assert.equal(
      result.state,
      "needs_review"
    );

    assert.equal(
      result.needs_review,
      true
    );
  }
);

test(
  "missing routing becomes Needs Review",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous(),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute: {
          status:
            "unavailable"
        },

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: [
          catering()
        ]
      });

    assert.equal(
      result.state,
      "needs_review"
    );

    assert.equal(
      result.routes.previous_venue_to_partyshop.travel_status,
      "unavailable"
    );

    assert.equal(
      result.routes.previous_venue_to_partyshop.estimated_travel_minutes,
      null
    );
  }
);

test(
  "verified ORS duration controls travel while distance remains independent evidence",
  () => {
    const result = calculateOperationalConflict({
      previousBooking: previous(),
      targetBooking: target(),
      previousVenueToPartyShopRoute: route(40, 250000),
      partyShopToTargetVenueRoute: route(35, 100),
      serviceTimings: [catering()]
    });

    assert.equal(result.routes.previous_venue_to_partyshop.travel_minutes, 40);
    assert.equal(result.routes.previous_venue_to_partyshop.estimated_travel_minutes, 40);
    assert.equal(result.routes.previous_venue_to_partyshop.duration_seconds, 2400);
    assert.equal(result.routes.previous_venue_to_partyshop.distance_meters, 250000);
    assert.equal(result.routes.previous_venue_to_partyshop.travel_time_basis, "ors_route_duration");
  }
);

test(
  "operational and base turnaround margins are separate advisory calculations",
  () => {
    const result = calculateOperationalConflict({
      previousBooking: previous({
        event_date: "2026-08-21",
        event_end_date: "2026-08-21",
        event_end_time: "10:00"
      }),
      targetBooking: target({ event_start_time: "12:00" }),
      previousVenueToPartyShopRoute: route(20, 500000),
      partyShopToTargetVenueRoute: route(20, 10),
      serviceTimings: [catering({ preparation_minutes: 35, setup_minutes: 30 })],
      minimumTurnaroundMinutes: 60
    });

    assert.equal(result.state, "no_conflict");
    assert.equal(result.operational_requirement_minutes, 105);
    assert.equal(result.operational_margin, 15);
    assert.equal(result.base_turnaround_margin, 60);
    assert.equal(result.available_margin_minutes, 15);
  }
);

test(
  "distance cannot provide fallback travel time when ORS duration is unavailable",
  () => {
    const result = calculateOperationalConflict({
      previousBooking: previous(),
      targetBooking: target(),
      previousVenueToPartyShopRoute: {
        status: "verified",
        distance_meters: 1000,
        duration_seconds: null
      },
      partyShopToTargetVenueRoute: route(35),
      serviceTimings: [catering()]
    });

    assert.equal(result.state, "needs_review");
    assert.equal(result.routes.previous_venue_to_partyshop.travel_status, "unavailable");
    assert.equal(result.routes.previous_venue_to_partyshop.estimated_travel_minutes, null);
  }
);

test("no fixed-speed travel fallback remains in operational conflict code", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = [
    "../src/services/booking/booking-operational-conflict.js",
    "../src/services/routing/routing-service.js"
  ].map(file => fs.readFileSync(path.join(__dirname, file), "utf8")).join("\n");

  assert.doesNotMatch(source, /20\s*km\/?h|fixed_operational_speed|calculateOperationalTravelMinutes|OPERATIONAL_TRAVEL_SPEED_KMH/i);
});

test(
  "Booking with no operational Services is not applicable",
  () => {
    const result =
      calculateOperationalConflict({
        previousBooking:
          previous(),

        targetBooking:
          target(),

        previousVenueToPartyShopRoute:
          route(40),

        partyShopToTargetVenueRoute:
          route(35),

        serviceTimings: []
      });

    assert.equal(
      result.state,
      "not_applicable"
    );

    assert.equal(
      result.conflict_detected,
      false
    );
  }
);
