const test =
  require("node:test");

const assert =
  require("node:assert/strict");

const {
  exactBookingFilter,
  createBookingConflictAnalysis
} = require(
  "../src/services/booking/booking-conflict-analysis"
);

function evidence({
  state =
    "needs_review",

  targetId =
    20,

  previousId =
    10
} = {}) {
  return {
    requested_booking_id:
      targetId,

    conflicts:
      state
        ? [
            {
              state,

              affected_booking: {
                id:
                  targetId,

                booking_code:
                  "BK-TARGET"
              },

              previous_booking:
                previousId
                  ? {
                      id:
                        previousId,

                      booking_code:
                        "BK-PREVIOUS"
                    }
                  : null,

              related_bookings:
                previousId
                  ? [
                      {
                        id:
                          previousId,

                        booking_code:
                          "BK-PREVIOUS"
                      }
                    ]
                  : []
            }
          ]
        : []
  };
}

test(
  "explicit analysis requires exact Booking identity",
  () => {
    assert.throws(
      () =>
        exactBookingFilter(
          {}
        ),

      /exact Booking ID or Booking code/i
    );

    assert.deepEqual(
      exactBookingFilter({
        booking_id:
          20
      }),

      {
        booking_id:
          20,

        booking_code:
          undefined
      }
    );
  }
);

test(
  "refresh analyzes target timing and both operational venue records before rereading evidence",
  async () => {
    const calls =
      [];

    let reads =
      0;

    const analysis =
      createBookingConflictAnalysis({
        loadEvidence:
          async filters => {
            calls.push([
              "evidence",
              filters
            ]);

            reads += 1;

            return evidence({
              state:
                reads === 1
                  ? "needs_review"
                  : "conflict"
            });
          },

        analyzeBookingTiming:
          async (
            bookingId,
            options
          ) => {
            calls.push([
              "timing",
              bookingId,
              options.actor
            ]);

            return {
              status:
                "estimated"
            };
          },

        analyzeBookingVenue:
          async bookingId => {
            calls.push([
              "venue",
              bookingId
            ]);

            return {
              status:
                "verified",

              booking_id:
                bookingId,

              routes: {
                partyshop_to_venue: {
                  status: "verified",
                  duration_seconds: 1620,
                  distance_meters: 22300
                },
                venue_to_partyshop: {
                  status: "verified",
                  duration_seconds: 1500,
                  distance_meters: 20000
                }
              }
            };
          },

        loadServiceTeamSchedulingEvidence:
          async (
            bookingId,
            options = {}
          ) => {
            calls.push(["schedule", bookingId, options]);
            const schedule = {
              authoritative: true,
              overall_status: "CLEAR",
              booking: { booking_id: 20, booking_code: "BK-TARGET" },
              teams: [{
                previous_booking: { booking_id: 10, booking_code: "BK-PREVIOUS" },
                previous_transition: { timeline: { actual_gap_minutes: 120 } }
              }]
            };
            return options.allowStoredRouting
              ? {
                  ...schedule,
                  operational_review: {
                    normal_booking_result: "CLEAR",
                    transitions: [{
                      travel_status: "available",
                      estimated_travel_minutes: 52
                    }]
                  }
                }
              : schedule;
          }
      });

    const result =
      await analysis
        .refreshBookingConflictEvidence(
          {
            booking_id:
              20
          },

          {
            actor: {
              id:
                7,

              role:
                "staff"
            }
          }
        );

    assert.equal(
      reads,
      2
    );

    assert.deepEqual(
      calls
        .filter(
          call =>
            call[0] ===
            "timing"
        )
        .map(
          call =>
            call[1]
        ),

      [
        20
      ]
    );

    assert.deepEqual(
      calls
        .filter(
          call =>
            call[0] ===
            "venue"
        )
        .map(
          call =>
            call[1]
        )
        .sort(
          (
            left,
            right
          ) =>
            left -
            right
        ),

      [
        10,
        20
      ]
    );

    assert.equal(
      result
        .conflicts[0]
        .state,

      "conflict"
    );

    assert.equal(
      result
        .refresh
        .status,

      "completed"
    );

    assert.equal(
      result.service_team_scheduling.operational_review.transitions[0].travel_status,
      "available"
    );

    assert.equal(
      calls.filter(call => call[0] === "schedule").at(-1)[2].allowStoredRouting,
      true
    );
  }
);

test(
  "provider failures do not block final deterministic reread",
  async () => {
    let reads =
      0;

    const analysis =
      createBookingConflictAnalysis({
        loadEvidence:
          async () => {
            reads += 1;

            return evidence();
          },

        analyzeBookingTiming:
          async () => {
            throw new Error(
              "AI unavailable"
            );
          },

        analyzeBookingVenue:
          async () => {
            throw new Error(
              "routing unavailable"
            );
          }
      });

    const result =
      await analysis
        .refreshBookingConflictEvidence({
          booking_id:
            20
        });

    assert.equal(
      reads,
      2
    );

    assert.equal(
      result
        .refresh
        .status,

      "partial"
    );

    assert.equal(
      result
        .refresh
        .timing
        .status,

      "unavailable"
    );

    assert.ok(
      result
        .refresh
        .venues
        .every(
          item =>
            item.status ===
            "unavailable"
        )
    );

    assert.equal(
      result
        .conflicts[0]
        .state,

      "needs_review"
    );
  }
);

test(
  "no attention row for an exact Booking ID still permits target refresh",
  async () => {
    let reads =
      0;

    let timingCalls =
      0;

    let venueCalls =
      0;

    const analysis =
      createBookingConflictAnalysis({
        loadEvidence:
          async () => {
            reads += 1;

            return {
              requested_booking_id:
                20,

              conflicts:
                []
            };
          },

        analyzeBookingTiming:
          async bookingId => {
            timingCalls += 1;

            assert.equal(
              bookingId,
              20
            );

            return {
              status:
                "not_applicable"
            };
          },

        analyzeBookingVenue:
          async bookingId => {
            venueCalls += 1;

            assert.equal(
              bookingId,
              20
            );

            return {
              status:
                "verified"
            };
          }
      });

    const result =
      await analysis
        .refreshBookingConflictEvidence({
          booking_id:
            20
        });

    assert.equal(
      reads,
      2
    );

    assert.equal(
      timingCalls,
      1
    );

    assert.equal(
      venueCalls,
      1
    );

    assert.equal(
      result
        .conflicts
        .length,

      0
    );
  }
);

test(
  "exact Booking code with no attention row does not guess a database ID",
  async () => {
    let reads =
      0;

    let refreshCalls =
      0;

    const analysis =
      createBookingConflictAnalysis({
        loadEvidence:
          async () => {
            reads += 1;

            return {
              requested_booking_code:
                "BK-ONLY",

              conflicts:
                []
            };
          },

        analyzeBookingTiming:
          async () => {
            refreshCalls += 1;
          },

        analyzeBookingVenue:
          async () => {
            refreshCalls += 1;
          }
      });

    const result =
      await analysis
        .refreshBookingConflictEvidence({
          booking_code:
            "BK-ONLY"
        });

    assert.equal(
      reads,
      1
    );

    assert.equal(
      refreshCalls,
      0
    );

    assert.equal(
      result
        .refresh
        .status,

      "not_required"
    );
  }
);
