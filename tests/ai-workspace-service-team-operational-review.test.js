const test = require("node:test");
const assert = require("node:assert/strict");

const {
  trustedServiceTeamOperationalDetails,
  trustedBookingConflictDetails,
  getConflictDetails
} = require("../src/services/ai/workspace/workspace-tools");
const {
  WORKSPACE_SYSTEM_POLICY,
  WORKSPACE_PLANNER_POLICY,
  createWorkspaceService
} = require("../src/services/ai/workspace/workspace-service");

function operationalSchedule({
  status = "CLEAR",
  gap = 150,
  travelStatus = "available",
  includeRelationship = true
} = {}) {
  const timeline = {
    previous_event_end_at: "2026-09-10T12:00:00+08:00",
    next_event_start_at: "2026-09-10T14:30:00+08:00",
    actual_gap_minutes: gap,
    minimum_buffer_minutes: 60,
    preparation_minutes: 30,
    setup_minutes: 30,
    team_ready_at: "2026-09-10T13:00:00+08:00",
    preparation_deadline_at: "2026-09-10T13:30:00+08:00",
    required_arrival_at: "2026-09-10T14:00:00+08:00"
  };
  const route = travelStatus === "available"
    ? {
        travel_status: "available",
        estimated_travel_minutes: 20,
        duration_seconds: 1200,
        distance_meters: 8400,
        provider: "openrouteservice",
        reason: null
      }
    : {
        travel_status: "unavailable",
        estimated_travel_minutes: null,
        duration_seconds: null,
        distance_meters: null,
        provider: null,
        reason: "routing_provider_unavailable"
      };
  const previous = {
    booking_id: 100,
    booking_code: "BK-PREVIOUS",
    event_end_at: timeline.previous_event_end_at
  };
  const booking = {
    booking_id: 105,
    booking_code: "BK-NEXT",
    event_date: "2026-09-10",
    event_start_time: "14:30:00"
  };
  const transition = { status, reason: "trusted_scheduler_result", timeline };
  const reviewTransition = {
    relation: "previous",
    related_booking_id: 100,
    related_booking_code: "BK-PREVIOUS",
    service_team_id: 1,
    team_code: "PHOTO_VIDEO",
    team_name: "Photo & Video Team",
    normal_booking_result: status,
    configured_booking_gap_minutes: 60,
    available_gap_minutes: gap,
    tight_transition: gap >= 120 && gap <= 180,
    advisory_type: gap >= 120 && gap <= 180 ? "TIGHT_TRANSITION" : null,
    advisory_reason: gap >= 120 && gap <= 180
      ? "Tight transition between consecutive Service Team bookings."
      : null,
    preparation_minutes: 30,
    setup_minutes: 30,
    travel_status: travelStatus,
    inbound_route: route,
    outbound_route: { ...route, estimated_travel_minutes: travelStatus === "available" ? 25 : null },
    estimated_travel_minutes: travelStatus === "available" ? 45 : null,
    estimated_operational_requirement_minutes: travelStatus === "available" ? 105 : null,
    estimated_margin_minutes: travelStatus === "available" ? gap - 105 : null
  };

  return {
    authoritative: true,
    overall_status: status,
    booking,
    scheduling_policy: {
      minimum_buffer_minutes: 60,
      transition_basis: "event_interval_plus_booking_gap_preparation_and_setup"
    },
    teams: [{
      service_team_id: 1,
      team_code: "PHOTO_VIDEO",
      team_name: "Photo & Video Team",
      status,
      previous_booking: previous,
      previous_transition: transition,
      next_booking: null,
      next_transition: null
    }],
    operational_review: {
      normal_booking_result: status,
      primary_issue: includeRelationship
        ? "Tight transition between consecutive Service Team bookings."
        : "No adjacent shared-team Booking requires operational review.",
      transitions: includeRelationship ? [reviewTransition] : []
    }
  };
}

test("A-H. Workspace preserves authoritative Service Team and separate Operational Review evidence", () => {
  const clear = trustedServiceTeamOperationalDetails(operationalSchedule());
  assert.equal(clear.authoritative_result, "CLEAR");
  assert.equal(clear.is_authoritative_booking_conflict, false);
  assert.equal(clear.operational_finding, "TIGHT_TRANSITION");
  assert.equal(clear.review_kind, "operational_advisory");
  assert.equal(clear.transitions[0].authoritative_result, "CLEAR");
  assert.equal(clear.transitions[0].transition_gap_minutes, 150);
  assert.equal(clear.transitions[0].team_ready_at, "2026-09-10T13:00:00+08:00");
  assert.equal(clear.transitions[0].required_arrival_at, "2026-09-10T14:00:00+08:00");
  assert.equal(clear.transitions[0].preparation_deadline_at, "2026-09-10T13:30:00+08:00");
  assert.equal(clear.scheduling_policy.operational_relationship_horizon_minutes, 480);
  assert.equal(clear.scheduling_policy.tight_transition_minimum_minutes, 120);
  assert.equal(clear.scheduling_policy.tight_transition_maximum_minutes, 180);

  const preparation = trustedServiceTeamOperationalDetails(
    operationalSchedule({ status: "PREPARATION_REQUIRED" })
  );
  assert.equal(preparation.authoritative_result, "PREPARATION_REQUIRED");
  assert.equal(preparation.is_authoritative_booking_conflict, false);
  assert.equal(preparation.review_kind, "schedule_review");

  const conflict = trustedServiceTeamOperationalDetails(
    operationalSchedule({ status: "CONFLICT" })
  );
  assert.equal(conflict.authoritative_result, "CONFLICT");
  assert.equal(conflict.is_authoritative_booking_conflict, true);

  const unavailable = trustedServiceTeamOperationalDetails(
    operationalSchedule({ travelStatus: "unavailable" })
  );
  assert.equal(unavailable.authoritative_result, "CLEAR");
  assert.equal(unavailable.transitions[0].travel_advisory.authority, "advisory_only");
  assert.equal(unavailable.transitions[0].travel_advisory.travel_status, "unavailable");
  assert.equal(unavailable.transitions[0].travel_advisory.previous_venue_to_party_shop.estimated_travel_minutes, null);

  const travel = clear.transitions[0].travel_advisory;
  assert.equal(travel.previous_venue_to_party_shop.estimated_travel_minutes, 20);
  assert.equal(travel.party_shop_to_next_venue.estimated_travel_minutes, 25);
  assert.equal(travel.estimated_total_road_travel_minutes, 45);
  assert.equal(travel.estimated_operational_requirement_minutes, 105);
  assert.equal(travel.estimated_margin_minutes, 45);

  const beyondHorizon = trustedServiceTeamOperationalDetails(
    operationalSchedule({ gap: 481, includeRelationship: false })
  );
  assert.deepEqual(beyondHorizon.transitions, []);
  assert.equal(beyondHorizon.operational_finding, null);

  const legacyConflict = trustedBookingConflictDetails({
    primary_type: "rental_return_dependency",
    severity: "critical",
    needs_review: true,
    service_team_schedule: operationalSchedule()
  });
  assert.equal(legacyConflict.service_team_operational_review.authoritative_result, "CLEAR");
  assert.equal(legacyConflict.service_team_operational_review.is_authoritative_booking_conflict, false);
});

test("Workspace conflict details expose trusted timestamps, teams, route legs, and advisory authority", async () => {
  const schedule = operationalSchedule();
  const result = await getConflictDetails({ bookingCode: "BK-NEXT" }, {
    getBooking: async () => ({ rows: [{ id: 105, booking_code: "BK-NEXT" }] }),
    loadEvidence: async () => ({ conflicts: [] }),
    loadOperationalReviewEvidence: async bookingId => {
      assert.equal(bookingId, 105);
      return schedule;
    }
  });
  assert.equal(result.details.has_active_conflict, false);
  assert.equal(result.details.service_team_operational_review.authoritative_result, "CLEAR");
  assert.equal(result.rows[0].operational_finding, "TIGHT_TRANSITION");
  assert.equal(result.sections[0].rows[0].affected_resource, "Photo & Video Team");
  assert.equal(
    result.sections[0].rows[0].travel_advisory.party_shop_to_next_venue.distance_meters,
    8400
  );
});

test("Workspace prompt receives current trusted schema and explicitly forbids AI authority", async () => {
  const schedule = operationalSchedule({ travelStatus: "unavailable" });
  const details = trustedServiceTeamOperationalDetails(schedule);
  const calls = [];
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async (input, options) => {
      calls.push({ input, options });
      if (options.instructions === WORKSPACE_PLANNER_POLICY) {
        return JSON.stringify({
          intent: "service_team_operational_review",
          toolRequests: [{ name: "get_conflict_details", arguments: { bookingCode: "BK-NEXT" } }],
          presentation: "auto"
        });
      }
      return '{"answer":"The authoritative result is CLEAR and the Tight Transition is advisory."}';
    },
    executeTool: async () => ({
      tool: "get_conflict_details",
      rows: [{ booking_code: "BK-NEXT", authoritative_result: "CLEAR" }],
      columns: ["booking_code", "authoritative_result"],
      details: { service_team_operational_review: details },
      navigation: "bookings",
      sources: ["Bookings", "Services"],
      freshness: "live",
      data_as_of: "2026-09-10 10:00:00"
    })
  });

  const response = await workspace.answerWorkspaceQuestion({
    message: "Why is BK-NEXT under Operational Review?",
    session: {},
    actor: { type: "user", id: 1 }
  });
  const explanation = calls.find(call => call.options.instructions === WORKSPACE_SYSTEM_POLICY);
  assert.ok(explanation);
  assert.match(explanation.input, /"authoritative_result":"CLEAR"/);
  assert.match(explanation.input, /"operational_finding":"TIGHT_TRANSITION"/);
  assert.match(explanation.input, /"previous_venue_to_party_shop"/);
  assert.match(explanation.input, /"party_shop_to_next_venue"/);
  assert.match(explanation.input, /"travel_status":"unavailable"/);
  assert.match(WORKSPACE_SYSTEM_POLICY, /sole authority for CLEAR, PREPARATION_REQUIRED, and CONFLICT/);
  assert.match(WORKSPACE_SYSTEM_POLICY, /Never turn CLEAR into CONFLICT/);
  assert.equal(response.response.answer, "- The authoritative result is CLEAR and the Tight Transition is advisory.");
});
