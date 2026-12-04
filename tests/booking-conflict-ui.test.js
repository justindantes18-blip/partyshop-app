const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root =
  path.resolve(
    __dirname,
    ".."
  );

const read =
  relativePath =>
    fs.readFileSync(
      path.join(
        root,
        relativePath
      ),
      "utf8"
    );

const conflictUiSource =
  read(
    "public/js/admin/features/ops-booking-conflicts.js"
  );

const bookingDeskSource =
  read(
    "public/js/admin/features/ops-booking-desk.js"
  );

const adminCss =
  read(
    "public/css/admin.css"
  );

const adminHtml =
  read(
    "public/admin.html"
  );

function escapeHtml(value) {
  return String(
    value ?? ""
  )
    .replaceAll(
      "&",
      "&amp;"
    )
    .replaceAll(
      "<",
      "&lt;"
    )
    .replaceAll(
      ">",
      "&gt;"
    )
    .replaceAll(
      '"',
      "&quot;"
    )
    .replaceAll(
      "'",
      "&#039;"
    );
}

function createUiContext(
  overrides = {}
) {
  const context = {
    console,

    DEBUG:
      false,

    API: {
      bookingConflicts:
        "/api/booking-conflicts",

      bookingConflictAnalyze:
        "/api/booking-conflicts/analyze",

      bookingConflictReview:
        bookingId =>
          `/api/booking-conflicts/${bookingId}/review`,

      bookingServiceTeamSchedule:
        bookingId =>
          `/api/booking-conflicts/${bookingId}/service-team-schedule`,

      bookingVenueRoutingAnalyze:
        bookingId =>
          `/api/bookings/${bookingId}/venue-routing/analyze`
    },

    appState: {
      bookingConflictState:
        "idle",

      data: {
        bookingConflicts:
          [],

        bookings:
          []
      }
    },

    normalize:
      value =>
        String(
          value || ""
        )
          .trim()
          .toLowerCase(),

    asArray:
      value =>
        Array.isArray(
          value
        )
          ? value
          : [],

    firstValue:
      (
        record,
        keys,
        fallback = ""
      ) => {
        for (
          const key
          of keys
        ) {
          const value =
            record?.[key];

          if (
            value !==
              undefined &&
            value !==
              null &&
            value !==
              ""
          ) {
            return value;
          }
        }

        return fallback;
      },

    esc:
      escapeHtml,

    formatCount:
      value =>
        String(value),

    formatDate:
      value =>
        String(
          value || ""
        ),

    formatTime:
      value =>
        String(
          value || ""
        ),

    formatDateTime:
      value =>
        String(
          value || ""
        ),

    getBookingCode:
      booking =>
        booking?.booking_code || "BK-TEST",

    getBookingCustomer:
      booking =>
        booking?.customer_name || "Customer",

    detailList:
      items =>
        `<dl>${
          items
            .map(
              item =>
                `<div><dt>${
                  escapeHtml(
                    item[0]
                  )
                }</dt><dd>${
                  item[2] ||
                  escapeHtml(
                    item[1]
                  )
                }</dd></div>`
            )
            .join("")
        }</dl>`,

    $:
      () =>
        null,

    $all:
      () =>
        [],

    fetchJson:
      async () => ({
        conflicts:
          []
      }),

    ...overrides
  };

  vm.createContext(
    context
  );

  vm.runInContext(
    conflictUiSource,
    context,
    {
      filename:
        "ops-booking-conflicts.js"
    }
  );

  return context;
}

function operationalConflict(
  overrides = {}
) {
  return {
    state:
      "conflict",

    conflict_detected:
      true,

    needs_review:
      false,

    conflict_type:
      "preparation_timing_conflict",

    primary_type:
      "preparation_timing_conflict",

    confidence:
      "verified",

    review_reason:
      null,

    shortfall_minutes:
      30,

    available_margin_minutes:
      null,

    contributing_factors: [
      "preparation_timing_conflict"
    ],

    affected_booking: {
      id:
        20,

      booking_code:
        "BK-TARGET",

      event_date:
        "2026-09-03",

      event_start_time:
        "08:00:00",

      event_end_date:
        "2026-09-03",

      event_end_time:
        "12:00:00"
    },

    previous_booking: {
      id:
        10,

      booking_code:
        "BK-PREVIOUS",

      event_date:
        "2026-09-03",

      event_start_time:
        "00:30:00",

      event_end_date:
        "2026-09-03",

      event_end_time:
        "02:30:00"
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
          "Trusted booking configuration.",

        required_operational_start_at:
          "2026-09-03T02:40:00+08:00",

        required_departure_at:
          "2026-09-03T06:40:00+08:00"
      }
    ],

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
        "Trusted booking configuration.",

      required_operational_start_at:
        "2026-09-03T02:40:00+08:00",

      required_departure_at:
        "2026-09-03T06:40:00+08:00"
    },

    timeline: {
      previous_event_end_at:
        "2026-09-03T02:30:00+08:00",

      previous_operational_clear_at:
        "2026-09-03T03:10:00+08:00",

      minimum_turnaround_minutes:
        null,

      next_operation_may_begin_at:
        null,

      required_operational_start_at:
        "2026-09-03T02:40:00+08:00",

      required_departure_at:
        "2026-09-03T06:40:00+08:00",

      target_event_start_at:
        "2026-09-03T08:00:00+08:00"
    },

    ...overrides
  };
}

function needsReviewConflict(
  overrides = {}
) {
  return operationalConflict({
    state:
      "needs_review",

    conflict_detected:
      false,

    needs_review:
      true,

    conflict_type:
      null,

    primary_type:
      "needs_review",

    confidence:
      "incomplete",

    shortfall_minutes:
      null,

    review_reason:
      "Verified routing is unavailable for this Booking.",

    ...overrides
  });
}

test(
  "Booking Conflict panel remains above lifecycle tabs and keeps the normal nine-column Booking table",
  () => {
    const bookingsStart =
      adminHtml.indexOf(
        'id="page-bookings"'
      );

    const bookingsEnd =
      adminHtml.indexOf(
        'id="page-packages"'
      );

    const bookings =
      adminHtml.slice(
        bookingsStart,
        bookingsEnd
      );

    const panel =
      bookings.indexOf(
        'id="bookingConflictPanel"'
      );

    const lifecycleTabs =
      bookings.indexOf(
        'data-booking-status=""'
      );

    const filters =
      bookings.indexOf(
        'class="filters-grid"'
      );

    const table =
      bookings.indexOf(
        'id="bookingsBody"'
      );

    assert.ok(
      panel >= 0
    );

    assert.ok(
      lifecycleTabs > panel
    );

    assert.ok(
      filters > lifecycleTabs
    );

    assert.ok(
      table > filters
    );

    assert.match(
      bookings,
      /<tbody id="bookingsBody"><tr><td colspan="9"/
    );

    assert.match(
      bookings,
      /Operational schedule risks based on shared Service Teams, trusted timing, and travel evidence, with optional AI assistance/
    );

    const tableHead =
      bookings.slice(
        bookings.lastIndexOf(
          "<thead>",
          table
        ),
        table
      );

    assert.doesNotMatch(
      tableHead,
      /<th>Conflict<\/th>/i
    );
  }
);

test(
  "Booking Conflict feature module loads before Booking Desk",
  () => {
    const conflictIndex =
      adminHtml.indexOf(
        "js/admin/features/ops-booking-conflicts.js"
      );

    const deskIndex =
      adminHtml.indexOf(
        "js/admin/features/ops-booking-desk.js"
      );

    assert.ok(
      conflictIndex >= 0
    );

    assert.ok(
      deskIndex >
      conflictIndex
    );
  }
);

test(
  "no separate Booking Conflict page, navigation item, or lifecycle tab was added",
  () => {
    assert.doesNotMatch(
      adminHtml,
      /data-page-target="[^"]*conflict/i
    );

    assert.doesNotMatch(
      adminHtml,
      /id="page-[^"]*conflict/i
    );

    assert.doesNotMatch(
      adminHtml,
      /data-booking-status="[^"]*conflict/i
    );
  }
);

test(
  "panel loading, clear, and failure states remain distinct",
  () => {
    const ui =
      createUiContext();

    assert.match(
      ui.renderBookingConflictPanelContent(
        "loading",
        []
      ),

      /Loading operational schedule review/
    );

    assert.match(
      ui.renderBookingConflictPanelContent(
        "ready",
        []
      ),

      /No scheduling conflicts or review items currently require attention/
    );

    const failed =
      ui.renderBookingConflictPanelContent(
        "error",
        []
      );

    assert.match(
      failed,
      /Unable to load operational schedule review/
    );

    assert.doesNotMatch(
      failed,
      /No scheduling conflicts or review items currently require attention/
    );
  }
);

test(
  "operational review panel uses Operational Finding, affected resource, risk, and action columns",
  () => {
    const ui =
      createUiContext();

    const html =
      ui.renderBookingConflictPanelContent(
        "ready",
        [
          operationalConflict()
        ]
      );

    for (
      const heading
      of [
        "State",
        "Booking",
        "Operational Finding",
        "Affected Resource",
        "Risk",
        "Action"
      ]
    ) {
      assert.match(
        html,

        new RegExp(
          `<th scope="col">${heading}<\\/th>`
        )
      );
    }

    assert.match(
      html,
      /Conflict Detected/
    );

    assert.match(
      html,
      /BK-TARGET/
    );

    assert.match(
      html,
      /Preparation Timing Conflict/
    );

    assert.match(
      html,
      /30 min short/
    );

    assert.match(
      html,
      /data-review-booking-conflict="20"/
    );

    assert.match(
      html,
      /aria-label="Review BK-TARGET"/
    );

    assert.doesNotMatch(
      html,
      /data-review-booking-conflict="10"/
    );
  }
);

test(
  "Needs Review is amber-state evidence and shows the trusted review reason",
  () => {
    const ui =
      createUiContext();

    const html =
      ui.renderBookingConflictPanelContent(
        "ready",
        [
          needsReviewConflict()
        ]
      );

    assert.match(
      html,
      /Needs Review/
    );

    assert.match(
      html,
      /Verified routing is unavailable for this Booking\./
    );

    assert.match(
      html,
      /is-needs_review/
    );

    assert.doesNotMatch(
      html,
      /Conflict Detected/
    );
  }
);

test(
  "formatter supports only the new operational conflict vocabulary plus safe future labels",
  () => {
    const ui =
      createUiContext();

    const expected = {
      preparation_timing_conflict:
        "Preparation Timing Conflict",

      travel_setup_timing_conflict:
        "Travel / Setup Timing Conflict",

      operational_turnaround_conflict:
        "Time Between Bookings Conflict",

      compound_booking_conflict:
        "Compound Booking Conflict",

      needs_review:
        "Needs Review"
    };

    for (
      const [
        key,
        label
      ]
      of Object.entries(
        expected
      )
    ) {
      assert.equal(
        ui.formatBookingConflictLabel(
          key
        ),
        label
      );
    }

    assert.equal(
      ui.formatBookingConflictLabel(
        "future_operational_issue"
      ),

      "Future Operational Issue"
    );

    assert.doesNotMatch(
      conflictUiSource,

      /rental_quantity_shortage|rental_return_dependency|partial_return_dependency|overdue_return_dependency|damaged_inventory_dependency|lost_inventory_dependency|return_timing_conflict|staff_pickup_return_time_unknown|consecutive_rental_dependency/i
    );
  }
);

test(
  "detailed conflict review shows operational timeline, Service prep, travel, timing result, and AI assessment",
  () => {
    const ui =
      createUiContext();

    const html =
      ui.renderBookingConflictDetails(
        operationalConflict()
      );

    for (
      const text
      of [
        "Operational scheduling review",
        "Review Overview",
        "Operational Timeline",
        "Service Prep Requirements",
        "Travel",
        "Timing Result",
        "AI Assessment",
        "BK-TARGET",
        "BK-PREVIOUS",
        "Catering",
        "4 hr",
        "45 min",
        "Previous Venue to Party Shop",
        "Party Shop to Target Venue",
        "18 km",
        "12 km",
        "40 min",
        "35 min",
        "Scheduling Shortfall",
        "30 min"
      ]
    ) {
      assert.match(
        html,

        new RegExp(
          escapeHtml(
            text
          )
            .replace(
              /[.*+?^${}()|[\]\\]/g,
              "\\$&"
            )
        )
      );
    }

    assert.doesNotMatch(
      html,

      /Verified Inventory Impact|Dependency Timeline|damaged|lost|partial return|rental shortage/i
    );
  }
);

test(
  "compact Booking Details banner uses red Conflict or amber Needs Review without a separate modal",
  () => {
    const ui =
      createUiContext();

    assert.equal(
      ui.renderBookingConflictBanner(
        null
      ),
      ""
    );

    const conflictHtml =
      ui.renderBookingConflictBanner(
        operationalConflict()
      );

    assert.match(
      conflictHtml,
      /booking-conflict-banner wide is-conflict/
    );

    assert.match(
      conflictHtml,
      /Conflict Detected/
    );

    assert.match(
      conflictHtml,
      /Preparation Timing Conflict/
    );

    assert.match(
      conflictHtml,
      /30 min short/
    );

    assert.match(
      conflictHtml,
      /data-view-booking-conflict/
    );

    const reviewHtml =
      ui.renderBookingConflictBanner(
        needsReviewConflict()
      );

    assert.match(
      reviewHtml,
      /booking-conflict-banner wide is-needs_review/
    );

    assert.match(
      reviewHtml,
      /Needs Review/
    );
  }
);

test(
  "Booking table helper adds only a compact conflict/review badge and left-accent class",
  () => {
    const conflictState = {
      bookingConflictState:
        "ready",

      data: {
        bookingConflicts: [
          operationalConflict()
        ],

        bookings:
          []
      }
    };

    const ui =
      createUiContext({
        appState:
          conflictState
      });

    const meta =
      ui.bookingConflictRowMeta({
        id:
          20
      });

    assert.match(
      meta.className,
      /has-booking-conflict/
    );

    assert.match(
      meta.className,
      /is-conflict/
    );

    assert.match(
      meta.badge,
      /Conflict/
    );

    assert.match(
      meta.badge,
      /booking-conflict-inline-dot/
    );

    const normal =
      ui.bookingConflictRowMeta({
        id:
          999
      });

    assert.equal(
      normal.className,
      ""
    );

    assert.equal(
      normal.badge,
      ""
    );
  }
);

test(
  "Booking Readiness stays separate from Booking Conflict evidence",
  () => {
    assert.match(
      bookingDeskSource,

      /renderBookingReadiness\(readiness, preparation\)/
    );

    assert.doesNotMatch(
      bookingDeskSource,

      /renderBookingReadiness\(readiness, preparation, bookingConflict\)/
    );

    const start =
      bookingDeskSource.indexOf(
        "function renderBookingReadiness("
      );

    const end =
      bookingDeskSource.indexOf(
        "function bookingVenueDetails",
        start
      );

    const readinessSource =
      bookingDeskSource.slice(
        start,
        end
      );

    assert.doesNotMatch(
      readinessSource,

      /bookingConflict|conflictInventoryIds|Conflict Detected/
    );

    assert.match(
      readinessSource,

      /Verified rental availability supports this Booking/
    );

    assert.match(
      readinessSource,

      /Scheduled services are event-ready/
    );
  }
);

test(
  "normal Booking view stays normal while Review opens existing Booking Details in conflict-review mode",
  () => {
    assert.match(
      bookingDeskSource,

      /openBookingReviewModal\(view\.dataset\.openBooking, "view"\)/
    );

    assert.match(
      bookingDeskSource,

      /openBookingReviewModal\(trustedConflict\.affected_booking\.id, "conflict_review"\)/
    );

    assert.match(
      bookingDeskSource,

      /mode === "conflict_review"[\s\S]*?focusBookingConflictAnalysis\(\)/
    );

    assert.doesNotMatch(
      bookingDeskSource,

      /function focusBookingConflictAnalysis\s*\(/
    );

    assert.match(
      conflictUiSource,

      /function focusBookingConflictAnalysis\s*\(/
    );
  }
);

test(
  "completed AI assessment is escaped, ordered by priority, and does not expose evidence hashes",
  () => {
    const ui =
      createUiContext();

    const html =
      ui.renderBookingConflictDetails(
        operationalConflict({
          ai_analysis: {
            status:
              "completed",

            evidence_hash:
              "private-hash",

            summary:
              "<img src=x onerror=alert(1)> summary",

            operational_impact:
              "Preparation must be reviewed before the event.",

            recommended_actions: [
              {
                priority:
                  3,

                action:
                  "Third",

                reason:
                  "Later"
              },

              {
                priority:
                  1,

                action:
                  "First",

                reason:
                  "Now"
              },

              {
                priority:
                  2,

                action:
                  "Second",

                reason:
                  "Next"
              }
            ],

            uncertainty_notes: [
              "Confirm <script>alert(1)</script> route evidence."
            ]
          }
        })
      );

    assert.match(
      html,
      /AI Assessment/
    );

    assert.match(
      html,

      /&lt;img src=x onerror=alert\(1\)&gt; summary/
    );

    assert.doesNotMatch(
      html,

      /<img|<script|private-hash/
    );

    assert.ok(
      html.indexOf(
        "First"
      ) <
      html.indexOf(
        "Second"
      )
    );

    assert.ok(
      html.indexOf(
        "Second"
      ) <
      html.indexOf(
        "Third"
      )
    );

    assert.match(
      html,
      /Operational Impact/
    );

    assert.match(
      html,
      /Recommended Review/
    );

    assert.match(
      html,
      /Uncertainty/
    );
  }
);

test(
  "AI-disabled/unavailable states never hide scheduling details",
  () => {
    const ui =
      createUiContext();

    for (
      const status
      of [
        "disabled",
        "unavailable",
        "failed_validation",
        "not_requested"
      ]
    ) {
      const html =
        ui.renderBookingConflictDetails(
          operationalConflict({
            ai_analysis: {
              status
            }
          })
        );

      assert.match(
        html,
        /Operational Timeline/
      );

      assert.match(
        html,
        /Service Prep Requirements/
      );

      assert.match(
        html,
        /Travel/
      );

      assert.match(
        html,
        /Timing Result/
      );

      assert.match(
        html,
        /AI Assessment/
      );

      assert.match(
        html,

        /The schedule details remain available/
      );
    }
  }
);

test(
  "a Booking without legacy conflict evidence still loads the authoritative Service Team schedule",
  async () => {
    let requests =
      0;

    const ui =
      createUiContext({
        fetchJson:
          async () => {
            requests +=
              1;

            return {
              authoritative: true,
              overall_status: "CLEAR",
              teams: []
            };
          }
      });

    const result = await ui.loadBookingConflictAnalysis(999, null);

    assert.equal(requests, 2);

    assert.equal(result.conflict, null);
    assert.equal(result.serviceTeamSchedule.authoritative, true);
  }
);

test(
  "persistent reviewed evidence leaves the immediate queue while keep-flagged evidence remains",
  () => {
    const ui = createUiContext();
    const reviewed = operationalConflict();
    reviewed.review = { review_state: "reviewed" };
    const flagged = operationalConflict();
    flagged.affected_booking = { ...flagged.affected_booking, id: 21 };
    flagged.review = { review_state: "keep_flagged" };

    assert.deepEqual(
      ui.visibleBookingConflicts([reviewed, flagged]).map(item => item.affected_booking.id),
      [21]
    );
  }
);

test("CLEAR travel warnings render as informational Operational Advisory", () => {
  const ui = createUiContext();
  const conflict = operationalConflict({
    state: "operational_advisory",
    review_kind: "operational_advisory",
    schedule_status: "CLEAR",
    conflict_detected: false,
    needs_review: false,
    advisory: true,
    risk_level: "LOW",
    operational_review: {
      normal_booking_result: "CLEAR",
      primary_issue: "Service Team scheduling is clear. Travel-time information could not be estimated for this venue.",
      transitions: [{ normal_booking_result: "CLEAR", travel_status: "unavailable" }]
    }
  });
  const html = ui.renderAiBookingConflictReview({}, null, conflict, {
    overall_status: "CLEAR",
    operational_review: conflict.operational_review,
    teams: []
  });
  assert.match(html, /Operational Advisory/);
  assert.match(html, /Travel Advisory/);
  assert.match(html, /INFORMATIONAL/);
  assert.doesNotMatch(html, /AI Booking Conflict Review/);
  assert.equal(ui.bookingConflictCountLabel([conflict]), "1 operational advisory");
});

test("PREPARATION_REQUIRED and CONFLICT receive distinct modal titles and counts", () => {
  const ui = createUiContext();
  const preparation = operationalConflict({
    review_kind: "schedule_review",
    schedule_status: "PREPARATION_REQUIRED",
    state: "needs_review",
    conflict_detected: false
  });
  const conflict = operationalConflict({
    review_kind: "booking_conflict",
    schedule_status: "CONFLICT"
  });
  const preparationHtml = ui.renderAiBookingConflictReview({}, null, preparation, {
    overall_status: "PREPARATION_REQUIRED",
    operational_review: { normal_booking_result: "PREPARATION_REQUIRED", transitions: [] },
    teams: []
  });
  const conflictHtml = ui.renderAiBookingConflictReview({}, null, conflict, {
    overall_status: "CONFLICT",
    operational_review: { normal_booking_result: "CONFLICT", transitions: [] },
    teams: []
  });
  assert.match(preparationHtml, /Operational Schedule Review/);
  assert.match(preparationHtml, /Preparation Required/);
  assert.doesNotMatch(preparationHtml, /AI Booking Conflict Review/);
  assert.match(conflictHtml, /AI Booking Conflict Review/);
  assert.equal(ui.bookingConflictCountLabel([preparation, conflict]), "1 conflict - 1 schedule review");
});

test(
  "conflict review loads exact authoritative Service Team scheduling evidence",
  async () => {
    const requests =
      [];

    const trusted =
      operationalConflict();

    const ui =
      createUiContext({
        appState: {
          bookingConflictState:
            "ready",

          data: {
            bookingConflicts: [
              trusted
            ],

            bookings:
              []
          }
        },

        fetchJson:
          async (
            url,
            options = {}
          ) => {
            requests.push({
              url,
              options
            });

            if (url.endsWith("/review")) {
              return {
                review_state: "unreviewed",
                reviewed_at: null,
                reviewed_by: null
              };
            }

            return {
              authoritative: true,
              overall_status: "PREPARATION_REQUIRED",
              teams: []
            };
          }
      });

    const result =
      await ui
        .loadBookingConflictAnalysis(
          20,
          trusted
        );

    assert.equal(requests.length, 2);

    assert.equal(
      requests[0].url,

      "/api/booking-conflicts/20/service-team-schedule"
    );

    assert.equal(
      requests[0]
        .options
        .method,

      undefined
    );

    assert.equal(
      requests[1].url,
      "/api/booking-conflicts/20/review"
    );

    assert.equal(
      result
        .conflict
        .affected_booking
        .id,

      20
    );

    assert.equal(
      result.serviceTeamSchedule.overall_status,
      "PREPARATION_REQUIRED"
    );
  }
);

test(
  "panel load remains read-only and never invokes explicit analysis",
  () => {
    const ui =
      createUiContext();

    const loaderSource =
      ui
        .loadBookingConflicts
        .toString();

    assert.match(
      loaderSource,

      /fetchJson\(\s*API\.bookingConflicts/
    );

    assert.doesNotMatch(
      loaderSource,

      /bookingConflictAnalyze/
    );

    assert.doesNotMatch(
      loaderSource,

      /method:\s*["']POST["']/
    );
  }
);

test(
  "Analyze with AI loads deterministic evidence before posting explicit analysis",
  async () => {
    const requests = [];
    const trusted = operationalConflict();
    const ui = createUiContext({
      appState: {
        bookingConflictState: "ready",
        data: { bookingConflicts: [trusted], bookings: [] }
      },
      fetchJson: async (url, options = {}) => {
        requests.push({ url, options });
        if (url.includes("service-team-schedule")) {
          return {
            authoritative: true,
            booking: { booking_id: 20 },
            overall_status: "PREPARATION_REQUIRED",
            teams: []
          };
        }
        return {
          conflicts: [{ ...trusted, ai_analysis: { status: "completed", summary: "Review." } }],
          service_team_scheduling: {
            authoritative: true,
            booking: { booking_id: 20 },
            overall_status: "PREPARATION_REQUIRED",
            teams: [],
            ai_analysis: { status: "completed", summary: "Review." }
          }
        };
      }
    });

    const result = await ui.requestBookingConflictAiAnalysis(20);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, "/api/booking-conflicts/20/service-team-schedule");
    assert.equal(requests[0].options.method, undefined);
    assert.equal(requests[1].url, "/api/booking-conflicts/analyze");
    assert.equal(requests[1].options.method, "POST");
    assert.equal(result.serviceTeamSchedule.overall_status, "PREPARATION_REQUIRED");
    assert.equal(result.serviceTeamSchedule.ai_analysis.status, "completed");
  }
);

test(
  "modal reopening preserves explicit routing evidence while fresh scheduling stays authoritative",
  async () => {
    let scheduleReads = 0;
    const trusted = operationalConflict();
    const analyzedOperationalReview = {
      normal_booking_result: "CLEAR",
      transitions: [{
        team_code: "PHOTO_VIDEO",
        travel_status: "available",
        estimated_travel_minutes: 52,
        inbound_route: { distance_meters: 20000 },
        outbound_route: { distance_meters: 22300 }
      }]
    };
    const ui = createUiContext({
      appState: {
        bookingConflictState: "ready",
        data: { bookingConflicts: [trusted], bookings: [] }
      },
      fetchJson: async (url, options = {}) => {
        if (url.includes("service-team-schedule")) {
          scheduleReads += 1;
          return scheduleReads === 1
            ? {
                authoritative: true,
                overall_status: "CLEAR",
                teams: [{ source: "initial" }],
                operational_review: { transitions: [{ travel_status: "unavailable" }] }
              }
            : {
                authoritative: true,
                overall_status: "PREPARATION_REQUIRED",
                teams: [{ source: "fresh" }],
                operational_review: { transitions: [{ travel_status: "unavailable" }] }
              };
        }
        if (url.endsWith("/review")) return { review_state: "unreviewed" };
        assert.equal(options.method, "POST");
        return {
          conflicts: [trusted],
          service_team_scheduling: {
            authoritative: true,
            overall_status: "CLEAR",
            teams: [{ source: "analyzed-cache" }],
            operational_review: analyzedOperationalReview,
            ai_analysis: { status: "completed", summary: "Advisory explanation." }
          }
        };
      }
    });

    const explicit = await ui.requestBookingConflictAiAnalysis(20);
    assert.equal(explicit.serviceTeamSchedule.operational_review.transitions[0].travel_status, "available");

    const reopened = await ui.loadBookingConflictAnalysis(20, trusted);
    assert.equal(reopened.serviceTeamSchedule.overall_status, "PREPARATION_REQUIRED");
    assert.equal(reopened.serviceTeamSchedule.teams[0].source, "fresh");
    assert.equal(reopened.serviceTeamSchedule.operational_review, analyzedOperationalReview);
    assert.equal(reopened.serviceTeamSchedule.ai_analysis.status, "completed");
  }
);

test("Operational Review View initializes missing venue travel without any AI request", async () => {
  const requests = [];
  let scheduleReads = 0;
  const trusted = operationalConflict();
  const missingSchedule = {
    authoritative: true,
    booking: { booking_id: 20 },
    overall_status: "CLEAR",
    teams: [],
    operational_review: {
      normal_booking_result: "CLEAR",
      transitions: [{
        inbound_booking_id: 10,
        outbound_booking_id: 20,
        inbound_route: {
          travel_status: "unavailable",
          reason: "verified_venue_coordinates_unavailable"
        },
        outbound_route: {
          travel_status: "unavailable",
          reason: "verified_venue_coordinates_unavailable"
        },
        travel_status: "unavailable",
        available_gap_minutes: 150,
        tight_transition: true
      }]
    }
  };
  const refreshedSchedule = {
    ...missingSchedule,
    operational_review: {
      ...missingSchedule.operational_review,
      transitions: [{
        ...missingSchedule.operational_review.transitions[0],
        inbound_route: { travel_status: "available", estimated_travel_minutes: 25 },
        outbound_route: { travel_status: "available", estimated_travel_minutes: 27 },
        travel_status: "available",
        estimated_travel_minutes: 52
      }]
    }
  };
  const ui = createUiContext({
    fetchJson: async (url, options = {}) => {
      requests.push({ url, options });
      if (url.includes("service-team-schedule")) {
        scheduleReads += 1;
        return scheduleReads === 1 ? missingSchedule : refreshedSchedule;
      }
      if (url.endsWith("/review")) return { review_state: "unreviewed" };
      if (url.includes("venue-routing/analyze")) {
        assert.equal(options.method, "POST");
        return { status: "verified", provenance: { ai_used: false } };
      }
      throw new Error(`Unexpected request: ${url}`);
    }
  });

  const result = await ui.loadBookingConflictAnalysis(
    20,
    trusted,
    { initializeTravel: true }
  );
  assert.equal(scheduleReads, 2);
  assert.deepEqual(
    requests.filter(item => item.url.includes("venue-routing/analyze")).map(item => item.url).sort(),
    [
      "/api/bookings/10/venue-routing/analyze",
      "/api/bookings/20/venue-routing/analyze"
    ]
  );
  assert.equal(requests.some(item => item.url.includes("booking-conflicts/analyze")), false);
  assert.equal(result.serviceTeamSchedule.operational_review.transitions[0].travel_status, "available");
  assert.equal(result.serviceTeamSchedule.operational_review.transitions[0].tight_transition, true);
});

test("Operational Review reuses available stored-coordinate routing without venue initialization", async () => {
  const requests = [];
  const schedule = {
    authoritative: true,
    booking: { booking_id: 20 },
    overall_status: "CLEAR",
    teams: [],
    operational_review: {
      transitions: [{
        travel_status: "available",
        inbound_route: { travel_status: "available", reason: null },
        outbound_route: { travel_status: "available", reason: null }
      }]
    }
  };
  const ui = createUiContext({
    fetchJson: async url => {
      requests.push(url);
      if (url.endsWith("/review")) return { review_state: "unreviewed" };
      return schedule;
    }
  });

  const result = await ui.loadBookingConflictAnalysis(20, null, { initializeTravel: true });
  assert.equal(requests.filter(url => url.includes("service-team-schedule")).length, 1);
  assert.equal(requests.some(url => url.includes("venue-routing/analyze")), false);
  assert.equal(result.serviceTeamSchedule, schedule);
});

test("concurrent Operational Review initialization shares one venue-analysis request set", async () => {
  let releasePosts;
  const postGate = new Promise(resolve => { releasePosts = resolve; });
  let postCalls = 0;
  let scheduleReads = 0;
  const schedule = {
    booking: { booking_id: 20 },
    operational_review: {
      transitions: [{
        inbound_booking_id: 10,
        outbound_booking_id: 20,
        inbound_route: { reason: "verified_venue_coordinates_unavailable" },
        outbound_route: { reason: "verified_venue_coordinates_unavailable" }
      }]
    }
  };
  const ui = createUiContext({
    fetchJson: async (url, options = {}) => {
      if (url.includes("venue-routing/analyze")) {
        postCalls += 1;
        assert.equal(options.method, "POST");
        await postGate;
        return { status: "verified" };
      }
      if (url.includes("service-team-schedule")) {
        scheduleReads += 1;
        return schedule;
      }
      throw new Error(`Unexpected request: ${url}`);
    }
  });

  const first = ui.initializeBookingOperationalTravel(schedule);
  const second = ui.initializeBookingOperationalTravel(schedule);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(postCalls, 2);
  releasePosts();
  await Promise.all([first, second]);
  assert.equal(postCalls, 2);
  assert.equal(scheduleReads, 1);
});

test("CLEAR Tight Transition remains a visible informational Operational Advisory", () => {
  const ui = createUiContext();
  const conflict = operationalConflict({
    state: "operational_advisory",
    review_kind: "operational_advisory",
    schedule_status: "CLEAR",
    conflict_detected: false,
    needs_review: false,
    advisory_type: "TIGHT_TRANSITION",
    operational_review: {
      normal_booking_result: "CLEAR",
      advisory_type: "TIGHT_TRANSITION",
      transitions: [{
        normal_booking_result: "CLEAR",
        available_gap_minutes: 150,
        tight_transition: true,
        travel_status: "available"
      }]
    }
  });
  assert.equal(ui.visibleBookingConflicts([conflict]).length, 1);
  assert.equal(ui.bookingConflictFindingLabel(conflict), "Tight Transition");
  assert.match(ui.bookingConflictPanelSummary(conflict), /Tight Transition/);
  assert.equal(ui.bookingConflictRiskLabel(conflict), "INFORMATIONAL");
});

test("available Operational travel renders provider distance independently of AI", () => {
  const ui = createUiContext();
  const html = ui.renderOperationalEvidence({
    normal_booking_result: "CLEAR",
    transitions: [{
      team_name: "Photo & Video Team",
      normal_booking_result: "CLEAR",
      travel_status: "available",
      estimated_travel_minutes: 52,
      inbound_route: {
        travel_status: "available",
        estimated_travel_minutes: 25,
        distance_meters: 20000
      },
      outbound_route: {
        travel_status: "available",
        estimated_travel_minutes: 27,
        distance_meters: 22300
      }
    }]
  });
  assert.match(html, /52 min/);
  assert.match(html, /42\.3 km/);
  assert.match(html, /Previous Venue/);
  assert.match(html, /Party Shop/);
  assert.match(html, /20 km/);
  assert.match(html, /22\.3 km/);
  assert.match(html, /Operational Evidence/);
  assert.doesNotMatch(html, /AI Operational Evidence/);
});

test(
  "AI unavailability preserves deterministic Service Team evidence",
  async () => {
    let requestCount = 0;
    const ui = createUiContext({
      fetchJson: async () => {
        requestCount += 1;
        if (requestCount === 1) {
          return {
            authoritative: true,
            booking: { booking_id: 20 },
            overall_status: "CONFLICT",
            teams: []
          };
        }
        throw new Error("AI disabled");
      }
    });

    await assert.rejects(
      ui.requestBookingConflictAiAnalysis(20),
      error => {
        assert.equal(error.deterministicReview.serviceTeamSchedule.overall_status, "CONFLICT");
        assert.equal(error.deterministicReview.serviceTeamSchedule.ai_analysis.status, "unavailable");
        return true;
      }
    );
  }
);

test("Service Team schedule exposes an explicit Analyze with AI action", () => {
  const ui = createUiContext();
  const html = ui.renderServiceTeamSchedule({
    booking: { booking_id: 20 },
    overall_status: "CLEAR",
    teams: [],
    preparation_checklist: [],
    recommendations: []
  });
  assert.match(html, /data-analyze-booking-conflict-ai="20"/);
  assert.match(html, /Analyze with AI/);
});

test(
  "conflict rendering escapes untrusted Booking, Service, routing, reason, and AI text",
  () => {
    const ui =
      createUiContext();

    const malicious =
      operationalConflict({
        affected_booking: {
          id:
            20,

          booking_code:
            "<svg onload=alert(1)>"
        },

        conflict_type:
          "<script>alert(1)</script>",

        review_reason:
          "<iframe src=x>",

        service_requirements: [
          {
            service_id:
              5,

            service_name:
              "<img src=x onerror=alert(1)>",

            category:
              "<b>Catering</b>",

            preparation_minutes:
              20,

            setup_minutes:
              10,

            confidence:
              "high",

            timing_reason:
              "<script>bad()</script>"
          }
        ],

        driving_service:
          null,

        routes: {
          previous_venue_to_partyshop: {
            status:
              "needs_review",

            reason:
              "<img src=x>"
          },

          partyshop_to_target_venue: {
            status:
              "needs_review",

            reason:
              "<svg onload=x>"
          }
        }
      });

    const output =
      ui.renderBookingConflictPanelContent(
        "ready",
        [
          malicious
        ]
      ) +

      ui.renderBookingConflictDetails(
        malicious
      );

    assert.doesNotMatch(
      output,

      /<(?:svg|script|img|iframe|b)\b/i
    );

    assert.match(
      output,
      /&lt;svg/
    );

    assert.match(
      output,
      /&lt;img/
    );
  }
);

test(
  "responsive styling keeps Review compact, red only for verified conflict, amber for Needs Review, and pulse runs once",
  () => {
    assert.match(
      adminCss,

      /\.booking-conflict-review\s*\{[^}]*white-space:\s*nowrap/s
    );

    assert.match(
      adminCss,

      /\.booking-conflict-banner\.is-conflict\s*\{[^}]*rgba\(255, 77, 104/s
    );

    assert.match(
      adminCss,

      /\.booking-conflict-banner\.is-needs_review\s*\{[^}]*rgba\(255, 178, 56/s
    );

    assert.match(
      adminCss,

      /animation:\s*booking-conflict-once-pulse\s*1s\s*ease-out\s*1/s
    );

    assert.match(
      adminCss,

      /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/s
    );

    assert.match(
      adminCss,

      /@media\s*\(\s*max-width:\s*760px\s*\)[\s\S]*?\.booking-conflict-services,[\s\S]*?grid-template-columns:\s*1fr/s
    );
  }
);

test(
  "conflict UI is Back Office-only and adds no mutation controls or inline handlers",
  () => {
    const customerFeatureDir =
      path.join(
        root,
        "public/js/customer/features"
      );

    const customerSources = [
      read(
        "public/index.html"
      ),

      ...fs
        .readdirSync(
          customerFeatureDir
        )
        .filter(
          name =>
            name.endsWith(
              ".js"
            )
        )
        .map(
          name =>
            read(
              `public/js/customer/features/${name}`
            )
        )
    ].join("\n");

    assert.doesNotMatch(
      customerSources,

      /bookingConflictPanel|data-booking-conflict-analysis|\/api\/booking-conflicts/i
    );

    const panelStart =
      adminHtml.indexOf(
        'id="bookingConflictPanel"'
      );

    const panelEnd =
      adminHtml.indexOf(
        'id="bookingsBody"',
        panelStart
      );

    const panel =
      adminHtml.slice(
        panelStart,
        panelEnd
      );

    assert.doesNotMatch(
      panel,

      /\sstyle=|\sonclick=|\sonchange=/i
    );

    assert.doesNotMatch(
      panel,

      />\s*(?:Resolve|Dismiss|Approve|Fix Automatically)\s*</i
    );

    assert.doesNotMatch(
      conflictUiSource,
      /\.style\./
    );
  }
);

test(
  "Booking Conflict route remains Back Office-authorized and GET remains read-only",
  () => {
    const route =
      read(
        "src/routes/booking/booking-conflict-routes.js"
      );

    assert.match(
      route,

      /router\.get\(\s*["']\/booking-conflicts["'],\s*authorize/s
    );

    assert.match(
      route,

      /router\.post\(\s*["']\/booking-conflicts\/analyze["'],\s*authorize,\s*aiRateLimiter/s
    );

    const getStart =
      route.indexOf(
        "router.get("
      );

    const postStart =
      route.indexOf(
        "router.post("
      );

    const getHandler =
      route.slice(
        getStart,
        postStart
      );

    assert.doesNotMatch(
      getHandler,

      /refreshEvidence|analyzeEvidence|analyzeBookingTiming|analyzeBookingVenue|\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i
    );
  }
);

test("clear travel advisory uses informational finding, View action, and non-overlapping layout", () => {
  assert.match(conflictUiSource, /"Travel Info Unavailable"/);
  assert.match(conflictUiSource, /stateMeta\.key === "advisory" \? "View" : "Review"/);
  assert.match(conflictUiSource, /travelAdvisories/);
  assert.match(adminCss, /\.booking-conflict-state-badge\s*\{[\s\S]*max-width:\s*100%[\s\S]*white-space:\s*normal/);
});

test("Operational Checklist uses semantic bullets with responsive 3-2-1 column cards", () => {
  const ui = createUiContext();
  const checklist = ui.renderOperationalChecklist({
    checklist: [
      { category: "Preparation", items: ["Booking materials staged"] },
      { category: "Team / Capacity", items: ["Alternate lane considered only when trusted capacity supports it"] },
      { category: "Equipment / Items", items: ["Loading order prepared"] },
      { category: "Venue / Travel", items: ["Route assessment reviewed"] },
      { category: "Setup", items: ["Priority requirements identified"] }
    ]
  });

  assert.match(checklist, /<ul><li>Booking materials staged<\/li><\/ul>/);
  assert.doesNotMatch(checklist, /\[\s*\]/);
  assert.ok(checklist.indexOf("Preparation") < checklist.indexOf("Team / Capacity"));
  assert.ok(checklist.indexOf("Team / Capacity") < checklist.indexOf("Equipment / Items"));
  assert.ok(checklist.indexOf("Equipment / Items") < checklist.indexOf("Venue / Travel"));
  assert.ok(checklist.indexOf("Venue / Travel") < checklist.indexOf("Setup"));
  assert.match(adminCss, /\.booking-conflict-checklist > article\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%/);
  assert.match(adminCss, /\.booking-conflict-checklist li\s*\{[\s\S]*?display:\s*list-item;[\s\S]*?overflow-wrap:\s*anywhere/);
  assert.match(adminCss, /@media \(min-width: 900px\)[\s\S]*?\.booking-conflict-checklist\s*\{[\s\S]*?repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(adminCss, /@media \(min-width: 600px\) and \(max-width: 899px\)[\s\S]*?\.booking-conflict-checklist\s*\{[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(adminCss, /@media \(max-width: 520px\)[\s\S]*?#bookingReviewModal \.booking-conflict-checklist\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  const columnsAtWidth = width => width >= 900 ? 3 : width >= 600 ? 2 : 1;
  assert.deepEqual(
    [1920, 1366, 1024, 768, 535, 430, 375].map(columnsAtWidth),
    [3, 3, 3, 2, 1, 1, 1]
  );
});
