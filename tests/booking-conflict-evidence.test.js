const test =
  require("node:test");

const assert =
  require("node:assert/strict");

const fs =
  require("node:fs");

const path =
  require("node:path");

const {
  EXCLUDED_BOOKING_STATUSES,
  CONFLICT_FACTOR_TYPES,
  REVIEW_STATE,
  normalizeConflictFilters,
  actualTransitionGapMinutes,
  createBookingConflictEvidenceService
} = require(
  "../src/services/booking/booking-conflict-evidence"
);

const root =
  path.resolve(
    __dirname,
    ".."
  );

const source =
  fs.readFileSync(
    path.join(
      root,
      "src/services/booking/booking-conflict-evidence.js"
    ),
    "utf8"
  );

function target(
  overrides = {}
) {
  return {
    id: 20,

    booking_code:
      "BK-TARGET",

    status:
      "confirmed",

    event_date:
      "2026-08-21",

    event_start_time:
      "08:00:00",

    event_end_date:
      "2026-08-21",

    event_end_time:
      "12:00:00",

    ...overrides
  };
}

function previous(
  overrides = {}
) {
  return {
    id: 10,

    booking_code:
      "BK-PREVIOUS",

    status:
      "confirmed",

    event_date:
      "2026-08-21",

    event_start_time:
      "00:30:00",

    event_end_date:
      "2026-08-21",

    event_end_time:
      "02:30:00",

    ...overrides
  };
}

function timing(
  overrides = {}
) {
  return {
    status:
      "estimated",

    services: [
      {
        service_id: 5,

        service_name:
          "Catering",

        category:
          "Catering",

        preparation_minutes:
          240,

        setup_minutes:
          45,

        confidence:
          "high",

        timing_source:
          "ai_estimate",

        timing_reason:
          "Trusted booking configuration.",

        timing_available:
          true,

        fingerprint_valid:
          true,

        ...overrides
      }
    ]
  };
}

function routeResult(
  minutes,
  direction
) {
  return {
    status:
      "verified",

    direction,

    route: {
      status:
        "verified",

      distance_meters:
        12000,

      duration_seconds:
        minutes * 60,

      distance_km:
        12,

      travel_minutes:
        minutes,

      provider:
        "mock",

      profile:
        "driving-car",

      reused:
        false
    }
  };
}

function queryFor({
  targets = [
    target()
  ],

  prior =
    previous(),

  capture = []
} = {}) {
  return async (
    sql,
    params
  ) => {
    capture.push({
      sql,
      params
    });

    if (
      /b\.id <> \?/i.test(
        sql
      ) &&
      /booking_service_team_snapshots/i.test(
        sql
      )
    ) {
      return prior
        ? [
            prior
          ]
        : [];
    }

    if (
      /FROM bookings b/i.test(
        sql
      )
    ) {
      return targets;
    }

    throw new Error(
      `Unexpected SQL: ${sql}`
    );
  };
}

function loader(
  options = {}
) {
  return createBookingConflictEvidenceService({
    query:
      options.query ||
      queryFor(
        options
      ),

    now:
      () =>
        new Date(
          "2026-08-21T00:00:00.000Z"
        ),

    loadTiming:
      options.loadTiming ||
      (
        async () =>
          timing()
      ),

    loadRoute:
      options.loadRoute ||
      (
        async (
          _id,
          direction
        ) =>
          routeResult(
            direction ===
            "venue_to_partyshop"
              ? 40
              : 35,
            direction
          )
      ),

    routingService: {},

    ...options.dependencies
  });
}

test(
  "conflict evidence uses only operational timing conflict types",
  () => {
    assert.deepEqual(
      CONFLICT_FACTOR_TYPES,
      [
        "preparation_timing_conflict",
        "travel_setup_timing_conflict",
        "operational_turnaround_conflict",
        "compound_booking_conflict"
      ]
    );

    for (
      const oldType
      of [
        "rental_quantity_shortage",
        "partial_return_dependency",
        "overdue_return_dependency",
        "damaged_inventory_dependency",
        "lost_inventory_dependency",
        "return_timing_conflict",
        "staff_pickup_return_time_unknown",
        "consecutive_rental_dependency"
      ]
    ) {
      assert.doesNotMatch(
        source,
        new RegExp(
          oldType
        )
      );
    }

    assert.doesNotMatch(
      source,
      /JOIN\s+booking_items|JOIN\s+inventory/i
    );
  }
);

test(
  "awaiting-payment and failed/cancelled provisional states are excluded",
  () => {
    assert.equal(
      EXCLUDED_BOOKING_STATUSES.has(
        "awaiting_payment"
      ),
      true
    );

    assert.equal(
      EXCLUDED_BOOKING_STATUSES.has(
        "cancelled"
      ),
      true
    );

    assert.equal(
      EXCLUDED_BOOKING_STATUSES.has(
        "failed"
      ),
      true
    );
  }
);

test(
  "filters remain bounded and exact Booking filters do not invent a date range",
  () => {
    const exact =
      normalizeConflictFilters(
        {
          booking_id: 20
        },

        new Date(
          "2026-08-21T00:00:00Z"
        )
      );

    assert.equal(
      exact.bookingId,
      20
    );

    assert.equal(
      exact.startDate,
      null
    );

    assert.equal(
      exact.endDate,
      null
    );

    assert.throws(
      () =>
        normalizeConflictFilters({
          start_date:
            "2026-01-01",

          end_date:
            "2026-05-01"
        }),

      /90 days/i
    );
  }
);

test(
  "verified preparation shortfall is preserved as advisory operational risk",
  async () => {
    const result =
      await loader()({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      1
    );

    const conflict =
      result.conflicts[0];

    assert.equal(conflict.state, "operational_risk");
    assert.equal(conflict.conflict_detected, false);
    assert.equal(conflict.needs_review, true);
    assert.equal(conflict.advisory, true);

    assert.equal(
      conflict.conflict_type,
      "preparation_timing_conflict"
    );

    assert.equal(
      conflict.shortfall_minutes,
      30
    );

    assert.equal(
      conflict
        .affected_booking
        .booking_code,
      "BK-TARGET"
    );

    assert.equal(
      conflict
        .previous_booking
        .booking_code,
      "BK-PREVIOUS"
    );

    assert.equal(
      conflict
        .driving_service
        .service_name,
      "Catering"
    );

    assert.equal(
      conflict
        .routes
        .previous_venue_to_partyshop
        .travel_minutes,
      40
    );

    assert.equal(
      conflict
        .routes
        .partyshop_to_target_venue
        .travel_minutes,
      35
    );
  }
);

test(
  "verified feasible timing is omitted from attention rows and counted clear",
  async () => {
    const result =
      await loader({
        prior:
          previous({
            event_end_time:
              "00:10:00"
          })
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      0
    );

    assert.equal(
      result.clear_count,
      1
    );
  }
);

test(
  "low-confidence service timing becomes Needs Review rather than No Conflict",
  async () => {
    const result =
      await loader({
        loadTiming:
          async () =>
            timing({
              confidence:
                "low"
            })
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      1
    );

    assert.equal(
      result.conflicts[0]
        .state,
      REVIEW_STATE.NEEDS_REVIEW
    );

    assert.equal(
      result.conflicts[0]
        .needs_review,
      true
    );
  }
);

test(
  "missing route evidence becomes Needs Review",
  async () => {
    const result =
      await loader({
        loadRoute:
          async (
            _id,
            direction
          ) =>
            direction ===
            "venue_to_partyshop"

              ? {
                  status:
                    "needs_review",

                  reason:
                    "verified_venue_coordinates_unavailable",

                  route:
                    null
                }

              : routeResult(
                  35,
                  direction
                )
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      1
    );

    assert.equal(
      result.conflicts[0]
        .state,
      REVIEW_STATE.NEEDS_REVIEW
    );

    assert.equal(
      result.conflicts[0]
        .routes
        .previous_venue_to_partyshop
        .status,
      "needs_review"
    );
  }
);

test(
  "rental-only Booking is not applicable to operational Service conflict analysis",
  async () => {
    const result =
      await loader({
        loadTiming:
          async () => ({
            status:
              "not_applicable",

            services: []
          })
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      0
    );

    assert.equal(
      result.not_applicable_count,
      1
    );
  }
);

test(
  "no previous operational Service Booking means no inter-booking conflict",
  async () => {
    const result =
      await loader({
        prior: null
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      0
    );

    assert.equal(
      result.clear_count,
      1
    );
  }
);

test("a deterministic 2-to-3-hour gap remains in the panel as an Operational Advisory", async () => {
  const result = await loader({
    targets: [target({ event_start_time: "05:00:00" })],
    loadTiming: async () => timing({ preparation_minutes: 0, setup_minutes: 0 }),
    loadRoute: async (_id, direction) => routeResult(10, direction)
  })({ booking_id: 20 });

  assert.equal(actualTransitionGapMinutes(previous(), target({ event_start_time: "05:00:00" })), 150);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].state, "operational_advisory");
  assert.equal(result.conflicts[0].review_kind, "operational_advisory");
  assert.equal(result.conflicts[0].advisory_type, "TIGHT_TRANSITION");
  assert.equal(result.conflicts[0].transition_gap_minutes, 150);
  assert.equal(result.conflicts[0].conflict_detected, false);
});

test("unavailable ORS does not remove or promote a deterministic Tight Transition advisory", async () => {
  const result = await loader({
    targets: [target({ event_start_time: "05:00:00" })],
    loadTiming: async () => timing({ preparation_minutes: 0, setup_minutes: 0 }),
    loadRoute: async () => ({
      status: "needs_review",
      reason: "verified_venue_coordinates_unavailable",
      route: null
    })
  })({ booking_id: 20 });

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].state, "operational_advisory");
  assert.equal(result.conflicts[0].advisory_type, "TIGHT_TRANSITION");
  assert.equal(result.conflicts[0].conflict_detected, false);
  assert.equal(result.conflicts[0].routes.previous_venue_to_partyshop.travel_status, "unavailable");
});

test("a same-team booking more than eight hours away is ignored before route loading", async () => {
  let routeCalls = 0;
  const result = await loader({
    targets: [target({ event_date: "2026-08-22", event_start_time: "05:00:00" })],
    loadRoute: async () => {
      routeCalls += 1;
      return routeResult(10, "venue_to_partyshop");
    }
  })({ booking_id: 20 });

  assert.equal(routeCalls, 0);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.clear_count, 1);
});

test(
  "candidate lookup is bounded, Service-based, and never inventory-based",
  async () => {
    const capture = [];

    const result =
      await loader({
        query:
          queryFor({
            capture
          })
      })({
        booking_id: 20
      });

    assert.equal(
      result.conflicts.length,
      1
    );

    const targetQuery =
      capture.find(
        entry =>
          /bss_target/i.test(
            entry.sql
          )
      );

    const priorQuery =
      capture.find(
        entry =>
          /b\.id <> \?/i.test(
            entry.sql
          )
      );

    assert.ok(
      targetQuery
    );

    assert.ok(
      priorQuery
    );

    assert.match(
      targetQuery.sql,
      /LIMIT\s+100\b/i
    );

    assert.match(
      priorQuery.sql,
      /LIMIT\s+1\b/i
    );

    assert.doesNotMatch(
      `${targetQuery.sql}\n${priorQuery.sql}`,
      /booking_items|inventory/i
    );
  }
);
