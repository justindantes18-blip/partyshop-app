const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const {
  buildOperationalReview,
  publicRouteEvidence,
  serviceRecommendations,
  scheduleReviewClassification,
  OPERATIONAL_REVIEW_HORIZON_MINUTES,
  operationalTransitionWithinHorizon,
  isTightOperationalTransitionGap
} = require("../src/services/booking/booking-operational-review");

const {
  serviceTeamSchedulingConflict,
  buildCompactConflictInput,
  validateBookingConflictAiOutput,
  createBookingConflictAi
} = require("../src/services/ai/booking-conflicts/booking-conflict-ai");

function route(minutes, meters = 1000) {
  return {
    status: "verified",
    route: {
      status: "verified",
      duration_seconds: minutes * 60,
      distance_meters: meters,
      provider: "openrouteservice"
    }
  };
}

function team({ id, code, previous = null, next = null, gap = 120 } = {}) {
  return {
    service_team_id: id,
    team_code: code,
    team_name: `${code} Team`,
    available_team_count: 2,
    minimum_buffer_minutes: 60,
    service_requirements: [{
      service_id: id,
      service_name: code,
      preparation_minutes: 35,
      setup_minutes: 30
    }],
    previous_booking: previous,
    next_booking: next,
    previous_transition: previous ? {
      status: "CLEAR",
      timeline: { actual_gap_minutes: gap, minimum_buffer_minutes: 60 }
    } : null,
    next_transition: next ? {
      status: "CLEAR",
      timeline: { actual_gap_minutes: gap, minimum_buffer_minutes: 60 }
    } : null
  };
}

function reviewFor(teams, { routes = new Map(), rows = new Map(), facts = new Map() } = {}) {
  const booking = {
    booking_id: 20,
    booking_code: "BK-20",
    event_date: "2026-09-10",
    event_start_time: "16:00:00",
    event_end_date: "2026-09-10",
    event_end_time: "18:00:00"
  };
  if (!rows.has(20)) rows.set(20, { ...booking, id: 20, venue_city: "Calamba", venue_province: "Laguna" });
  return buildOperationalReview({
    schedule: { overall_status: "CLEAR", booking, teams },
    bookingRowsById: rows,
    serviceFactsByBooking: facts,
    routesByBooking: routes
  });
}

test("1. unrelated Catering and Photography timestamps are not relationships", () => {
  const review = reviewFor([team({ id: 1, code: "PHOTO_VIDEO" })]);
  assert.equal(review.related_booking_references.length, 0);
});

test("2. same-team previous Booking is retained as a compact reference", () => {
  const previous = { booking_id: 10, booking_code: "BK-10", event_start_at: "2026-09-10T10:00:00", event_end_at: "2026-09-10T14:00:00" };
  const review = reviewFor([team({ id: 2, code: "CATERING", previous })], {
    rows: new Map([[10, { id: 10, booking_code: "BK-10", venue_barangay: "Barangay 3", venue_city: "Calamba", venue_province: "Laguna" }]])
  });
  assert.equal(review.related_booking_references[0].team_code, "CATERING");
  assert.equal(review.related_booking_references[0].relation, "previous");
});

test("3. a multi-team Package can have multiple resource-aware references", () => {
  const catering = { booking_id: 10, booking_code: "CAT-10" };
  const photo = { booking_id: 11, booking_code: "PV-11" };
  const host = { booking_id: 12, booking_code: "HOST-12" };
  const review = reviewFor([
    team({ id: 1, code: "CATERING", previous: catering }),
    team({ id: 2, code: "PHOTO_VIDEO", previous: photo }),
    team({ id: 3, code: "HOST_EMCEE", next: host })
  ]);
  assert.deepEqual(review.affected_resources, ["CATERING", "PHOTO_VIDEO", "HOST_EMCEE"]);
  assert.equal(review.related_booking_references.length, 3);
});

test("4. unavailable geocoding/routing evidence does not change Booking validity", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "CATERING", previous })]);
  assert.equal(review.normal_booking_result, "CLEAR");
  assert.equal(review.transitions[0].travel_status, "unavailable");
  assert.equal(review.review_kind, "operational_advisory");
  assert.equal(review.conflict_detected, false);
  assert.equal(review.advisory_severity, "INFORMATIONAL");
});

test("5. ORS failure maps to travel unavailable without invented numbers", () => {
  assert.deepEqual(publicRouteEvidence({ status: "unavailable", reason: "provider_failure" }), {
    travel_status: "unavailable",
    estimated_travel_minutes: null,
    duration_seconds: null,
    distance_meters: null,
    provider: null,
    reason: "route_or_location_unavailable"
  });
});

test("5a. verified ORS duration wins over any legacy distance-derived minute field", () => {
  const evidence = publicRouteEvidence({
    status: "verified",
    route: {
      status: "verified",
      duration_seconds: 2400,
      distance_meters: 250000,
      travel_minutes: 750,
      provider: "openrouteservice"
    }
  });

  assert.equal(evidence.travel_status, "available");
  assert.equal(evidence.estimated_travel_minutes, 40);
  assert.equal(evidence.distance_meters, 250000);
});

test("5b. distance remains display evidence but cannot replace missing ORS duration", () => {
  const evidence = publicRouteEvidence({
    status: "verified",
    route: {
      status: "verified",
      duration_seconds: null,
      distance_meters: 1000,
      travel_minutes: 3,
      provider: "openrouteservice"
    }
  });

  assert.equal(evidence.travel_status, "unavailable");
  assert.equal(evidence.estimated_travel_minutes, null);
  assert.equal(evidence.distance_meters, 1000);
});

test("6. strict Barangay matching remains in the geocoder", () => {
  const source = read("src/services/location/venue-geocoding-service.js");
  assert.match(source, /barangay_mismatch/);
  assert.match(source, /inconsistent_or_unresolved_location/);
});

test("7. a City centroid is not accepted as Barangay proof", () => {
  const source = read("src/services/location/venue-geocoding-service.js");
  assert.match(source, /unsupported_layer/);
  assert.match(source, /locality/);
});

test("8. routing input excludes private venue, house, and street fields", () => {
  const source = read("src/services/booking/booking-venue-routing.js");
  const columns = source.slice(source.indexOf("BOOKING_ROUTING_COLUMNS"), source.indexOf("SNAPSHOT_FIELDS"));
  assert.doesNotMatch(columns, /venue_name|venue_house_unit|venue_street/);
});

test("9. preparation and setup are advisory operational evidence", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "CATERING", previous })]);
  assert.equal(review.advisory, true);
  assert.equal(review.transitions[0].preparation_minutes, 35);
  assert.equal(review.transitions[0].setup_minutes, 30);
});

test("10. advisory risk cannot override a CLEAR normal result", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "CATERING", previous, gap: 70 })]);
  assert.equal(review.risk_level, "LOW");
  assert.equal(review.normal_booking_result, "CLEAR");
});

test("10b. a 353-hour CLEAR transition is outside the operational review horizon", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "PHOTO_VIDEO", previous, gap: 353 * 60 })]);
  assert.equal(review.normal_booking_result, "CLEAR");
  assert.equal(review.review_kind, "no_issue");
  assert.equal(review.counts_as_conflict, false);
  assert.equal(review.related_booking_references.length, 0);
  assert.equal(review.transitions.length, 0);
});

test("10e. operational review horizon includes exactly eight hours and excludes eight hours one minute", () => {
  assert.equal(OPERATIONAL_REVIEW_HORIZON_MINUTES, 480);
  assert.equal(operationalTransitionWithinHorizon({ timeline: { actual_gap_minutes: 480 } }), true);
  assert.equal(operationalTransitionWithinHorizon({ timeline: { actual_gap_minutes: 481 } }), false);
  assert.equal(operationalTransitionWithinHorizon({ timeline: { actual_gap_minutes: 32 * 60 } }), false);
});

test("10f. a 90-minute same-team transition remains operationally related", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "CATERING", previous, gap: 90 })]);
  assert.equal(review.related_booking_references.length, 1);
  assert.equal(review.transitions.length, 1);
});

test("2-to-3-hour Tight Transition boundaries are inclusive", () => {
  assert.equal(isTightOperationalTransitionGap(119), false);
  assert.equal(isTightOperationalTransitionGap(120), true);
  assert.equal(isTightOperationalTransitionGap(150), true);
  assert.equal(isTightOperationalTransitionGap(180), true);
  assert.equal(isTightOperationalTransitionGap(181), false);
});

test("a CLEAR 2-hour transition remains an Operational Advisory when ORS is available", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "PHOTO_VIDEO", previous, gap: 120 })], {
    routes: new Map([
      [10, { venue_to_partyshop: route(25, 20000) }],
      [20, { partyshop_to_venue: route(27, 22300) }]
    ])
  });
  const transition = review.transitions[0];
  assert.equal(review.normal_booking_result, "CLEAR");
  assert.equal(review.review_kind, "operational_advisory");
  assert.equal(review.advisory_type, "TIGHT_TRANSITION");
  assert.equal(review.conflict_detected, false);
  assert.equal(review.counts_as_conflict, false);
  assert.equal(transition.tight_transition, true);
  assert.equal(transition.available_gap_minutes, 120);
  assert.equal(transition.inbound_booking_id, 10);
  assert.equal(transition.outbound_booking_id, 20);
  assert.equal(transition.inbound_route.estimated_travel_minutes, 25);
  assert.equal(transition.outbound_route.estimated_travel_minutes, 27);
});

test("Tight Transition remains advisory when ORS is unavailable", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "CATERING", previous, gap: 150 })]);
  assert.equal(review.normal_booking_result, "CLEAR");
  assert.equal(review.review_kind, "operational_advisory");
  assert.equal(review.advisory_type, "TIGHT_TRANSITION");
  assert.equal(review.transitions[0].travel_status, "unavailable");
  assert.equal(review.transitions[0].tight_transition, true);
  assert.equal(review.conflict_detected, false);
});

test("3 hours 1 minute through 8 hours remains related without a Tight Transition advisory", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const review = reviewFor([team({ id: 1, code: "HOST_EMCEE", previous, gap: 181 })], {
    routes: new Map([
      [10, { venue_to_partyshop: route(25, 20000) }],
      [20, { partyshop_to_venue: route(27, 22300) }]
    ])
  });
  assert.equal(review.transitions.length, 1);
  assert.equal(review.related_booking_references.length, 1);
  assert.equal(review.transitions[0].tight_transition, false);
  assert.equal(review.review_kind, "no_issue");
});


test("10c. authoritative schedule classification keeps preparation and conflict distinct", () => {
  assert.deepEqual(
    scheduleReviewClassification(
      { overall_status: "PREPARATION_REQUIRED" },
      { transitions: [{ travel_status: "unavailable" }] }
    ).review_kind,
    "schedule_review"
  );
  assert.equal(
    scheduleReviewClassification(
      { overall_status: "PREPARATION_REQUIRED" },
      { transitions: [] }
    ).counts_as_conflict,
    false
  );
  assert.equal(
    scheduleReviewClassification(
      { overall_status: "CONFLICT" },
      { transitions: [] }
    ).counts_as_conflict,
    true
  );
});

test("10d. Service Team AI adapter cannot turn CLEAR into needs-review conflict", () => {
  const conflict = serviceTeamSchedulingConflict({
    overall_status: "CLEAR",
    operational_review: {
      normal_booking_result: "CLEAR",
      transitions: [{ travel_status: "unavailable" }]
    }
  });
  assert.equal(conflict.state, "operational_advisory");
  assert.equal(conflict.conflict_detected, false);
  assert.equal(conflict.needs_review, false);
});

test("10a. ORS duration drives operational margin without double-counting the configured buffer", () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const routes = new Map([
    [10, { venue_to_partyshop: route(20, 500000) }],
    [20, { partyshop_to_venue: route(20, 10) }]
  ]);
  const review = reviewFor([
    team({ id: 1, code: "CATERING", previous, gap: 120 })
  ], { routes });
  const transition = review.transitions[0];

  assert.equal(transition.normal_booking_result, "CLEAR");
  assert.equal(transition.estimated_travel_minutes, 40);
  assert.equal(transition.estimated_operational_requirement_minutes, 105);
  assert.equal(transition.operational_margin, 15);
  assert.equal(transition.base_turnaround_margin, 60);
  assert.equal(transition.estimated_margin_minutes, 15);
  assert.equal(transition.inbound_route.distance_meters, 500000);
  assert.equal(transition.outbound_route.distance_meters, 10);
});

test("11. AI conflict input preserves a hard CONFLICT result", () => {
  const conflict = serviceTeamSchedulingConflict({
    overall_status: "CONFLICT",
    operational_review: { normal_booking_result: "CONFLICT", affected_resources: ["CATERING"], transitions: [] }
  });
  assert.equal(conflict.conflict_detected, true);
  assert.equal(conflict.normal_booking_result, "CONFLICT");
});

function validAiOutput() {
  return {
    risk_level: "HIGH",
    summary: "The shared team transition is operationally tight.",
    primary_issue: "Preparation, setup, and travel leave limited margin.",
    operational_impact: "Staff should prepare the next Booking before the earlier event ends.",
    affected_resources: ["CATERING"],
    recommended_actions: [
      { priority: 1, title: "Pre-stage materials", reason: "This reduces transition work." },
      { priority: 2, title: "Confirm venue access", reason: "This reduces avoidable delay." }
    ],
    time_efficiency_plan: [
      { stage: "before_previous_booking_ends", actions: ["Prepare the next Booking materials."] },
      { stage: "transition", actions: ["Load the staged materials."] },
      { stage: "arrival_setup", actions: ["Follow the setup sequence."] }
    ],
    checklist: [{ category: "Preparation", items: ["Materials staged"] }],
    uncertainty_notes: []
  };
}

const trustedConflict = {
  state: "needs_review",
  needs_review: false,
  affected_resources: ["CATERING"],
  normal_booking_result: "CLEAR",
  operational_review: { affected_resources: ["CATERING"], transitions: [] }
};

test("12. validated AI output provides multiple recommendations", () => {
  const value = validateBookingConflictAiOutput(validAiOutput(), trustedConflict);
  assert.equal(value.recommended_actions.length, 2);
});

test("13. Catering fallback recommendations are service-specific", () => {
  const recommendations = serviceRecommendations("CATERING");
  assert.match(recommendations.map(item => item.title).join(" "), /Catering/);
});

test("14. unsafe invented food timing is rejected", () => {
  const output = validAiOutput();
  output.time_efficiency_plan[0].actions = ["Hold food for 90 minutes."];
  assert.equal(validateBookingConflictAiOutput(output, trustedConflict), null);
});

test("15. an operational checklist is always produced", () => {
  assert.ok(reviewFor([]).checklist.length >= 5);
});

test("16. a three-stage time-efficiency plan is produced", () => {
  assert.deepEqual(reviewFor([]).time_efficiency_plan.map(item => item.stage), [
    "before_previous_booking_ends", "transition", "arrival_setup"
  ]);
});

test("17. main Booking rows use an advisory conflict marker", () => {
  const source = read("public/js/admin/features/ops-booking-conflicts.js");
  assert.match(source, /Operational Advisory/);
  assert.match(source, /Operational Schedule Review/);
  assert.match(source, /AI Booking Conflict Review/);
  assert.match(source, /has-booking-conflict/);
});

test("18. conflict Review renders one Booking Under Review", () => {
  const source = read("public/js/admin/features/ops-booking-conflicts.js");
  assert.equal((source.match(/<h5>2\. Booking Under Review<\/h5>/g) || []).length, 1);
});

test("19. related Bookings render as compact references", () => {
  const source = read("public/js/admin/features/ops-booking-conflicts.js");
  assert.match(source, /Related Booking Reference/);
  assert.match(source, /booking-conflict-related-card/);
});

test("20. dedicated Review excludes payment, receipt, cancellation, and QR sections", () => {
  const source = read("public/js/admin/features/ops-booking-conflicts.js");
  const review = source.slice(source.indexOf("function renderAiBookingConflictReview"), source.indexOf("function renderBookingConflictDetails"));
  assert.doesNotMatch(review, /Payment Summary|receipt history|Cancellation|QR/);
});

test("21. AI failure retains deterministic evidence and friendly fallback", () => {
  const source = read("public/js/admin/features/ops-booking-conflicts.js");
  assert.match(source, /Operational AI recommendations are temporarily unavailable/);
  assert.match(source, /schedule details remain available/i);
});

test("22. Part 2 implementation contains no database DDL", () => {
  const sources = [
    "src/services/booking/booking-operational-review.js",
    "src/services/booking/service-team-scheduling-evidence.js",
    "src/services/booking/booking-conflict-analysis.js",
    "src/services/ai/booking-conflicts/booking-conflict-ai.js"
  ].map(read).join("\n");
  assert.doesNotMatch(sources, /\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b/i);
});

test("one primary operational review produces one AI request", async () => {
  let calls = 0;
  const ai = createBookingConflictAi({
    aiEnabled: true,
    callOpenAI: async () => {
      calls += 1;
      return JSON.stringify({
        ...validAiOutput(),
        uncertainty_notes: ["Travel assessment is unavailable."]
      });
    },
    extractJsonObjectFromText: value => value
  });
  const response = await ai.analyzeConflictEvidenceResponse({
    conflicts: [{ ...trustedConflict, affected_booking: { booking_code: "BK-20" } }],
    service_team_scheduling: {
      overall_status: "CLEAR",
      booking: { booking_code: "BK-20" },
      operational_review: {
        ...trustedConflict.operational_review,
        normal_booking_result: "CLEAR",
        risk_level: "HIGH",
        primary_issue: "Shared Catering transition needs review.",
        affected_resources: ["CATERING"],
        booking_under_review: { booking_code: "BK-20" },
        related_booking_references: [{}],
        transitions: [{ team_code: "CATERING", travel_status: "unavailable" }],
        recommended_actions: [],
        time_efficiency_plan: [],
        checklist: []
      }
    }
  });
  assert.equal(calls, 1);
  assert.equal(response.service_team_scheduling.ai_analysis.status, "completed");
  assert.equal(response.conflicts[0].ai_analysis.status, "not_requested");
});

test("AI failure does not remove successful ORS travel evidence", async () => {
  const previous = { booking_id: 10, booking_code: "BK-10" };
  const operationalReview = reviewFor([
    team({ id: 1, code: "PHOTO_VIDEO", previous, gap: 120 })
  ], {
    routes: new Map([
      [10, { venue_to_partyshop: route(25, 20000) }],
      [20, { partyshop_to_venue: route(27, 22300) }]
    ])
  });
  const ai = createBookingConflictAi({
    aiEnabled: true,
    callOpenAI: async () => {
      throw new Error("AI unavailable");
    },
    extractJsonObjectFromText: value => value
  });
  const response = await ai.analyzeConflictEvidenceResponse({
    conflicts: [],
    service_team_scheduling: {
      authoritative: true,
      overall_status: "CLEAR",
      booking: { booking_id: 20, booking_code: "BK-20" },
      operational_review: operationalReview
    }
  });

  assert.equal(response.service_team_scheduling.overall_status, "CLEAR");
  assert.equal(response.service_team_scheduling.operational_review.transitions[0].travel_status, "available");
  assert.equal(response.service_team_scheduling.operational_review.transitions[0].estimated_travel_minutes, 52);
  assert.equal(response.service_team_scheduling.ai_analysis.status, "unavailable");
});

test("AI evidence excludes customer and exact-address private fields", () => {
  const compact = buildCompactConflictInput({
    affected_booking: {
      booking_code: "BK-20",
      customer_name: "Private Customer",
      phone: "09170000000",
      venue_name: "Private Venue",
      venue_house_unit: "Unit One",
      venue_street: "Private Street"
    },
    affected_resources: ["CATERING"],
    related_booking_references: [{
      booking_code: "BK-10",
      administrative_location: {
        barangay: "Barangay 3",
        city: "Calamba",
        province: "Laguna"
      }
    }]
  });
  const json = JSON.stringify(compact);
  assert.doesNotMatch(json, /Private Customer|09170000000|Private Venue|Unit One|Private Street/);
  assert.match(json, /Barangay 3|Calamba|Laguna/);
});

test("passive conflict reads stay read-only while explicit admin analysis uses guarded persistence", () => {
  const routing = read("src/services/booking/booking-venue-routing.js");
  const server = read("server.js");
  const analysis = read("src/services/booking/booking-conflict-analysis.js");
  assert.match(routing, /analyzeBookingVenueAdvisory[\s\S]*persistCoordinates:\s*false/);
  assert.match(server, /createBookingConflictAnalysis\([\s\S]*analyzeBookingVenue:\s*\n\s*analyzeBookingVenue,/);
  assert.match(read("src/routes/booking/booking-conflict-routes.js"), /READ-ONLY PANEL LOAD/);
  assert.match(analysis, /advisoryVenueAnalyses/);
});
