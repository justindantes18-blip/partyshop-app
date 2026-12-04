const test = require("node:test");
const assert = require("node:assert/strict");

const {
  WORKSPACE_SYSTEM_POLICY,
  WORKSPACE_PLANNER_POLICY,
  formatWorkspacePhilippineTime,
  formatWorkspacePhilippineDate,
  formatWorkspacePhilippineDateTime,
  formatWorkspaceUserText,
  workspacePromptPresentationValue,
  createWorkspaceService
} = require("../src/services/ai/workspace/workspace-service");
const {
  WORKSPACE_ZERO_TOOL_INTENTS,
  validateWorkspacePlan
} = require("../src/services/ai/workspace/workspace-validation");
const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  normalizeCommitment,
  evaluateServiceTeamTransition
} = require("../src/services/booking/service-team-scheduler");

test("A-C. Workspace presents booking dates and times in Asia/Manila 12-hour format", () => {
  assert.equal(formatWorkspacePhilippineTime("17:30"), "5:30 PM");
  assert.equal(formatWorkspacePhilippineTime("21:30"), "9:30 PM");
  assert.equal(formatWorkspacePhilippineDate("2026-09-18"), "September 18, 2026");
  assert.equal(
    formatWorkspacePhilippineDateTime("2026-09-18T09:30:00Z"),
    "September 18, 2026 at 5:30 PM"
  );
  assert.equal(
    formatWorkspaceUserText("Event 2026-09-18 from 17:30 to 21:30."),
    "Event September 18, 2026 from 5:30 PM to 9:30 PM."
  );
  assert.match(WORKSPACE_SYSTEM_POLICY, /presentation-formatted for Asia\/Manila/);
  assert.match(WORKSPACE_SYSTEM_POLICY, /12-hour AM\/PM/);
});

test("D. Display formatting does not mutate or recalculate authoritative scheduler evidence", async () => {
  const requirement = [{
    service_id: 1,
    service_name: "Photography",
    preparation_minutes: 30,
    setup_minutes: 30
  }];
  const previous = normalizeCommitment({
    booking_id: 1,
    booking_code: "BK-PREVIOUS",
    event_date: "2026-09-18",
    event_start_time: "13:30",
    event_end_date: "2026-09-18",
    event_end_time: "15:30",
    requirements: requirement
  }, "candidate");
  const next = normalizeCommitment({
    booking_id: 2,
    booking_code: "BK-2026-989",
    event_date: "2026-09-18",
    event_start_time: "17:30",
    event_end_date: "2026-09-18",
    event_end_time: "21:30",
    requirements: requirement
  }, "candidate");
  const result = await evaluateServiceTeamTransition({
    previous,
    next,
    minimumBufferMinutes: 60
  });
  const original = JSON.parse(JSON.stringify(result));
  const presented = workspacePromptPresentationValue("", result);

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.timeline.team_ready_at, "2026-09-18T16:30:00+08:00");
  assert.deepEqual(result, original);
  assert.equal(presented.timeline.team_ready_at, "September 18, 2026 at 4:30 PM");
  assert.equal(presented.timeline.required_arrival_at, "September 18, 2026 at 5:00 PM");
});

async function answerConcept(message, intent) {
  let plannerCalls = 0;
  let toolCalls = 0;
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async (_input, options) => {
      assert.equal(options.instructions, WORKSPACE_PLANNER_POLICY);
      plannerCalls += 1;
      return JSON.stringify({ intent, toolRequests: [], presentation: "summary" });
    },
    executeTool: async () => {
      toolCalls += 1;
      throw new Error("Concept questions must not execute record tools.");
    }
  });
  const result = await workspace.answerWorkspaceQuestion({
    message,
    session: {},
    actor: { type: "user", id: 1 }
  });
  return { result, plannerCalls, toolCalls };
}

test("E. Booking Conflict comparison is a valid trusted zero-tool concept answer", async () => {
  const { result, plannerCalls, toolCalls } = await answerConcept(
    "What is the difference between Booking Conflict, Preparation Required, and Tight Transition?",
    "operational_concepts"
  );
  assert.equal(plannerCalls, 1);
  assert.equal(toolCalls, 0);
  assert.match(result.response.answer, /Booking Conflict \(CONFLICT\)/);
  assert.match(result.response.answer, /Preparation Required \(PREPARATION_REQUIRED\)/);
  assert.match(result.response.answer, /Tight Transition \(TIGHT_TRANSITION\)/);
  assert.doesNotMatch(result.response.answer, /couldn't safely interpret/i);
});

test("F-H. Focused Tight Transition, CLEAR advisory, and travel concepts need no Booking ID", async () => {
  const tight = await answerConcept("What does Tight Transition mean?", "tight_transition_concept");
  assert.equal(tight.toolCalls, 0);
  assert.match(tight.result.response.answer, /120–180 minutes inclusive/);
  assert.match(tight.result.response.answer, /does not itself mean Booking Conflict/);

  const clear = await answerConcept("Can a CLEAR booking have a Tight Transition?", "clear_operational_advisory_concept");
  assert.equal(clear.result.response.answer.split("\n")[0], "- Yes.");
  assert.match(clear.result.response.answer, /Authoritative Result: CLEAR/);

  const travel = await answerConcept("Does travel time decide Booking Conflict?", "travel_advisory_concept");
  assert.equal(travel.result.response.answer.split("\n")[0], "- No.");
  assert.match(travel.result.response.answer, /does not decide or override CLEAR, PREPARATION_REQUIRED, or CONFLICT/);
});

test("I-J. Record-specific timing still uses trusted evidence while concepts never invent a Booking", async () => {
  let toolCalls = 0;
  let explanationInput = "";
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async (input, options) => {
      if (options.instructions === WORKSPACE_PLANNER_POLICY) {
        return JSON.stringify({
          intent: "booking_operational_timing",
          toolRequests: [{ name: "get_conflict_details", arguments: { bookingCode: "BK-2026-989" } }],
          presentation: "summary"
        });
      }
      explanationInput = input;
      return JSON.stringify({
        answer: "Booking: BK-2026-989. Event Time: 17:30–21:30. Authoritative Result: CLEAR."
      });
    },
    executeTool: async (name, args) => {
      toolCalls += 1;
      assert.equal(name, "get_conflict_details");
      assert.deepEqual(args, { bookingCode: "BK-2026-989" });
      return {
        tool: name,
        rows: [{
          booking_code: "BK-2026-989",
          event_date: "2026-09-18",
          event_start_time: "17:30",
          event_end_time: "21:30",
          authoritative_result: "CLEAR"
        }],
        columns: ["booking_code", "event_date", "event_start_time", "event_end_time", "authoritative_result"],
        details: {
          team_ready_at: "2026-09-18T16:30:00+08:00",
          required_arrival_at: "2026-09-18T17:00:00+08:00"
        },
        sources: ["Bookings", "Services"],
        freshness: "live",
        data_as_of: "2026-09-18T09:00:00Z",
        navigation: "bookings"
      };
    }
  });

  const result = await workspace.answerWorkspaceQuestion({
    message: "Explain the timing for BK-2026-989.",
    session: {},
    actor: { type: "user", id: 1 }
  });
  assert.equal(toolCalls, 1);
  assert.match(explanationInput, /September 18, 2026/);
  assert.match(explanationInput, /5:30 PM/);
  assert.match(explanationInput, /9:30 PM/);
  assert.match(explanationInput, /4:30 PM/);
  assert.doesNotMatch(explanationInput, /"event_start_time":"17:30"/);
  assert.match(result.response.answer, /Event Time: 5:30 PM–9:30 PM/);
  assert.doesNotMatch(result.response.answer, /17:30|21:30/);
});

test("trusted operational concepts are explicitly allowlisted and remain read-only", () => {
  for (const intent of [
    "operational_concepts",
    "booking_conflict_concept",
    "preparation_required_concept",
    "tight_transition_concept",
    "clear_operational_advisory_concept",
    "travel_advisory_concept",
    "service_team_status_concepts"
  ]) {
    assert.equal(WORKSPACE_ZERO_TOOL_INTENTS.has(intent), true);
    assert.deepEqual(
      validateWorkspacePlan({ intent, toolRequests: [], presentation: "summary" }).toolRequests,
      []
    );
  }
});
