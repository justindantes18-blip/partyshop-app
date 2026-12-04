const test =
  require("node:test");

const assert =
  require("node:assert/strict");

const fs =
  require("node:fs");

const path =
  require("node:path");

const {
  BOOKING_CONFLICT_INSTRUCTIONS,
  buildCompactConflictInput,
  validateBookingConflictAiOutput,
  createBookingConflictAi
} = require(
  "../src/services/ai/booking-conflicts/booking-conflict-ai"
);

function conflict(
  overrides = {}
) {
  return {
    state:
      "operational_risk",

    conflict_detected:
      false,

    needs_review:
      true,

    advisory:
      true,

    conflict_type:
      "preparation_timing_conflict",

    contributing_factors: [
      "preparation_timing_conflict"
    ],

    review_reason:
      null,

    shortfall_minutes:
      30,

    available_margin_minutes:
      0,

    affected_booking: {
      booking_code:
        "BK-TARGET",

      event_date:
        "2026-08-21",

      event_start_time:
        "08:00:00",

      event_end_date:
        "2026-08-21",

      event_end_time:
        "12:00:00"
    },

    previous_booking: {
      booking_code:
        "BK-PREVIOUS",

      event_date:
        "2026-08-21",

      event_start_time:
        "00:30:00",

      event_end_date:
        "2026-08-21",

      event_end_time:
        "02:30:00"
    },

    timeline: {
      previous_event_end_at:
        "2026-08-21T02:30:00+08:00",

      previous_operational_clear_at:
        "2026-08-21T03:10:00+08:00",

      minimum_turnaround_minutes:
        null,

      next_operation_may_begin_at:
        null,

      required_operational_start_at:
        "2026-08-21T02:40:00+08:00",

      required_departure_at:
        "2026-08-21T06:40:00+08:00",

      target_event_start_at:
        "2026-08-21T08:00:00+08:00"
    },

    routes: {
      previous_venue_to_partyshop: {
        status:
          "verified",

        distance_meters:
          18000,

        duration_seconds:
          2400,

        distance_km:
          18,

        travel_minutes:
          40,

        provider:
          "openrouteservice",

        profile:
          "driving-car"
      },

      partyshop_to_target_venue: {
        status:
          "verified",

        distance_meters:
          12000,

        duration_seconds:
          2100,

        distance_km:
          12,

        travel_minutes:
          35,

        provider:
          "openrouteservice",

        profile:
          "driving-car"
      }
    },

    driving_service: {
      service_id:
        5,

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
        "Trusted configuration.",

      required_operational_start_at:
        "2026-08-21T02:40:00+08:00",

      required_departure_at:
        "2026-08-21T06:40:00+08:00"
    },

    service_requirements: [
      {
        service_id:
          5,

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
          "Trusted configuration.",

        required_operational_start_at:
          "2026-08-21T02:40:00+08:00",

        required_departure_at:
          "2026-08-21T06:40:00+08:00"
      }
    ],

    ...overrides
  };
}

function validOutput() {
  return {
    summary:
      "The verified schedule has a 30 minute preparation shortfall.",

    operational_impact:
      "PartyShop becomes operationally clear after the required preparation start.",

    recommended_actions: [
      {
        priority:
          1,

        action:
          "Review the operational schedule.",

        reason:
          "The verified shortfall is 30 minutes."
      }
    ],

    uncertainty_notes:
      [
        "The verified operational risk needs review by Staff."
      ]
  };
}

test(
  "AI input contains timing/routing evidence and excludes old rental dependency fields",
  () => {
    const input =
      buildCompactConflictInput(
        conflict()
      );

    assert.equal(
      input.shortfall_minutes,
      30
    );

    assert.equal(
      input.routes
        .previous_venue_to_partyshop
        .travel_minutes,
      40
    );

    assert.equal(
      input.driving_service
        .preparation_minutes,
      240
    );

    const serialized =
      JSON.stringify(
        input
      );

    assert.doesNotMatch(
      serialized,
      /inventory|shortage_quantity|returned_quantity|damaged_quantity|lost_quantity|recovery_dependencies/i
    );

    assert.match(
      BOOKING_CONFLICT_INSTRUCTIONS,
      /without inventing severity labels or risk scores/i
    );

    assert.match(
      BOOKING_CONFLICT_INSTRUCTIONS,
      /Travel evidence is operational context only and never overrides the authoritative Booking result\./
    );

    assert.match(
      BOOKING_CONFLICT_INSTRUCTIONS,
      /Never describe an ALLOWED or CLEAR Booking as rejected, blocked, invalid, or cancelled\./
    );
  }
);

test(
  "valid bounded advisory explanation is accepted",
  () => {
    const result =
      validateBookingConflictAiOutput(
        validOutput(),
        conflict()
      );

    assert.ok(
      result
    );

    assert.equal(
      result
        .recommended_actions
        .length,
      1
    );
  }
);

test(
  "model cannot override deterministic server fields",
  () => {
    assert.equal(
      validateBookingConflictAiOutput(
        {
          ...validOutput(),

          conflict_type:
            "no_conflict"
        },

        conflict()
      ),

      null
    );

    assert.equal(
      validateBookingConflictAiOutput(
        {
          ...validOutput(),

          shortfall_minutes:
            10
        },

        conflict()
      ),

      null
    );
  }
);

test(
  "invented numeric claims and automatic actions are rejected",
  () => {
    assert.equal(
      validateBookingConflictAiOutput(
        {
          ...validOutput(),

          summary:
            "The shortfall is 99 minutes."
        },

        conflict()
      ),

      null
    );

    const unsafe =
      validOutput();

    unsafe.recommended_actions = [
      {
        priority:
          1,

        action:
          "Cancel the booking",

        reason:
          "Resolve it automatically."
      }
    ];

    const result =
      validateBookingConflictAiOutput(
        unsafe,
        conflict()
      );

    assert.ok(
      result
    );

    assert.deepEqual(
      result.recommended_actions,
      []
    );
  }
);

test(
  "Needs Review requires an uncertainty note and cannot be upgraded by AI",
  () => {
    const reviewConflict =
      conflict({
        state:
          "needs_review",

        conflict_detected:
          false,

        needs_review:
          true,

        conflict_type:
          null,

        shortfall_minutes:
          null,

        review_reason:
          "Routing unavailable."
      });

    assert.equal(
      validateBookingConflictAiOutput(
        validOutput(),
        reviewConflict
      ),

      null
    );

    const output =
      validOutput();

    output.summary =
      "The route needs review.";

    output.operational_impact =
      "The schedule cannot be verified from the available route evidence.";

    output.recommended_actions =
      [];

    output.uncertainty_notes = [
      "Road travel is unavailable and needs review."
    ];

    assert.ok(
      validateBookingConflictAiOutput(
        output,
        reviewConflict
      )
    );
  }
);

test(
  "AI-disabled analysis never calls the model",
  async () => {
    let calls =
      0;

    const ai =
      createBookingConflictAi({
        aiEnabled:
          false,

        bookingConflictModel:
          "test",

        callOpenAI:
          async () => {
            calls += 1;
          }
      });

    const result =
      await ai
        .analyzeOneConflict(
          conflict()
        );

    assert.equal(
      result.status,
      "disabled"
    );

    assert.equal(
      calls,
      0
    );
  }
);

test(
  "source has no legacy rental conflict factor vocabulary",
  () => {
    const source =
      fs.readFileSync(
        path.join(
          __dirname,
          "../src/services/ai/booking-conflicts/booking-conflict-ai.js"
        ),
        "utf8"
      );

    assert.doesNotMatch(
      source,
      /rental_quantity_shortage|partial_return_dependency|overdue_return_dependency|damaged_inventory_dependency|lost_inventory_dependency|staff_pickup_return_time_unknown/
    );
  }
);
