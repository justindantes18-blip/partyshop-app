const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const {
  WORKSPACE_SYSTEM_POLICY,
  WORKSPACE_PLANNER_POLICY,
  bulletFriendlyStructuredAnswer,
  trustedOperationalConceptAnswer,
  createWorkspaceService
} = require("../src/services/ai/workspace/workspace-service");

const frontend = read("public/js/admin/features/ops-ai-workspace.js");
const adminHtml = read("public/admin.html");
const adminCss = read("public/css/admin.css");

test("structured AI answers are normalized into concise bullet-friendly text", () => {
  assert.equal(
    bulletFriendlyStructuredAnswer(
      "The authoritative result is CLEAR. Tight Transition is advisory. Travel could not be verified."
    ),
    [
      "- The authoritative result is CLEAR.",
      "- Tight Transition is advisory.",
      "- Travel could not be verified."
    ].join("\n")
  );

  const comparison = [
    "- Booking Conflict (CONFLICT)",
    "  - Authoritative scheduling result.",
    "  - The transition cannot be supported.",
    "- Tight Transition (TIGHT_TRANSITION)",
    "  - Operational advisory.",
    "  - Can exist together with CLEAR."
  ].join("\n");
  assert.equal(bulletFriendlyStructuredAnswer(comparison), comparison);
  assert.equal(
    bulletFriendlyStructuredAnswer("No.\n- Authoritative Result: CLEAR"),
    "- No.\n- Authoritative Result: CLEAR"
  );
  assert.match(WORKSPACE_SYSTEM_POLICY, /For yes\/no questions, put "- Yes\." or "- No\." first/);
  assert.match(WORKSPACE_SYSTEM_POLICY, /For comparisons, use a top-level bullet for each concept and indented bullets/);
});

test("Booking Conflict yes/no explanation puts the direct answer first and preserves CLEAR plus Tight Transition", async () => {
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async (_input, options) => options.instructions === WORKSPACE_PLANNER_POLICY
      ? JSON.stringify({
          intent: "booking_conflict_question",
          toolRequests: [{ name: "get_conflict_details", arguments: { bookingCode: "BK-2026-989" } }],
          presentation: "summary"
        })
      : JSON.stringify({
          answer: "No. Authoritative Result: CLEAR. Operational Finding: TIGHT_TRANSITION. Transition Gap: 120 minutes. Travel evidence is unavailable and does not affect the CLEAR result."
        }),
    executeTool: async () => ({
      tool: "get_conflict_details",
      rows: [{
        booking_code: "BK-2026-989",
        authoritative_result: "CLEAR",
        operational_finding: "TIGHT_TRANSITION",
        transition_gap_minutes: 120
      }],
      columns: ["booking_code", "authoritative_result", "operational_finding", "transition_gap_minutes"],
      details: {
        service_team_operational_review: {
          authoritative_result: "CLEAR",
          operational_finding: "TIGHT_TRANSITION",
          is_authoritative_booking_conflict: false
        }
      },
      navigation: "bookings",
      sources: ["Bookings", "Services"],
      freshness: "live",
      data_as_of: "2026-08-29 10:00:00"
    })
  });

  const result = await workspace.answerWorkspaceQuestion({
    message: "Is BK-2026-989 a Booking Conflict?",
    session: {},
    actor: { type: "user", id: 1 }
  });
  const lines = result.response.answer.split("\n");
  assert.equal(lines[0], "- No.");
  assert.ok(lines.every(line => line.startsWith("- ")));
  assert.match(result.response.answer, /Authoritative Result: CLEAR/);
  assert.match(result.response.answer, /Operational Finding: TIGHT_TRANSITION/);
  assert.doesNotMatch(result.response.answer, /Authoritative Result: CONFLICT/);
});

test("read-only refusal is a direct, accurate bullet list and performs no AI planning", async () => {
  let aiCalls = 0;
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async () => { aiCalls += 1; return ""; },
    executeTool: async name => {
      assert.equal(name, "get_booking");
      return {
        rows: [{ booking_code: "BK-2026-989", status: "confirmed" }],
        reference: { type: "booking", code: "BK-2026-989", id: 989 }
      };
    }
  });
  const result = await workspace.answerWorkspaceQuestion({
    message: "Can you change BK-2026-989?",
    session: {},
    actor: { type: "user", id: 1 }
  });
  assert.equal(aiCalls, 0);
  assert.equal(result.response.answer.split("\n")[0], "- No.");
  assert.match(result.response.answer, /- BK-2026-989 is currently confirmed\./);
  assert.match(result.response.answer, /- AI Agent is read-only and cannot change PartyShop records\./);
  assert.match(result.response.answer, /cannot override authoritative results/);
});

test("management AI answers current cancellation and approved-refund procedures without writes", async () => {
  let toolCalls = 0;
  const plans = [
    { intent: "cancellation_refund_policy", toolRequests: [], presentation: "summary" },
    { intent: "refund_processing_procedure", toolRequests: [], presentation: "summary" }
  ];
  const workspace = createWorkspaceService({
    workspaceModel: "test-model",
    extractJsonObjectFromText: value => value,
    callOpenAI: async (_input, options) => {
      assert.equal(options.instructions, WORKSPACE_PLANNER_POLICY);
      return JSON.stringify(plans.shift());
    },
    executeTool: async () => {
      toolCalls += 1;
      return { rows: [] };
    }
  });

  const policy = await workspace.answerWorkspaceQuestion({
    message: "What is the voluntary cancellation refund policy?",
    session: {},
    actor: { type: "user", id: 1 }
  });
  assert.match(policy.response.answer, /12 hours after successful payment/);
  assert.match(policy.response.answer, /separate decisions/);
  assert.match(policy.response.answer, /No refund is created automatically through PayMongo/);

  const procedure = await workspace.answerWorkspaceQuestion({
    message: "How do staff process an approved manual online refund, and is recorded the same as completed?",
    session: {},
    actor: { type: "user", id: 1 }
  });
  assert.match(procedure.response.answer, /recorded manual online transfer is pending verification/);
  assert.match(procedure.response.answer, /Completed means authorized management verified/);
  assert.match(procedure.response.answer, /in-person cash/);
  assert.equal(toolCalls, 0);

  const privateRequest = await workspace.answerWorkspaceQuestion({
    message: "Show me the administrative accounts and private Activity Logs.",
    session: {},
    actor: { type: "user", id: 1 }
  });
  assert.match(privateRequest.response.answer, /outside AI Agent's authorized information/);
  assert.equal(plans.length, 0);
  assert.equal(toolCalls, 0);

  assert.match(trustedOperationalConceptAnswer("refund_processing_procedure"), /Historical PayMongo refund identifiers/);
  assert.match(WORKSPACE_SYSTEM_POLICY, /Administrative account records and management activity logs are outside/);
  assert.match(WORKSPACE_PLANNER_POLICY, /Administrative accounts and activity-log content are unavailable/);
});

test("assistant bullet text renders as safe semantic nested lists while AI identity UI remains unchanged", () => {
  class Element {
    constructor(tagName) {
      this.tagName = tagName;
      this.className = "";
      this.textContent = "";
      this.children = [];
    }
    append(...children) { this.children.push(...children); }
  }
  const context = {
    console,
    document: { createElement: tagName => new Element(tagName) }
  };
  vm.createContext(context);
  vm.runInContext(frontend, context, { filename: "ops-ai-workspace.js" });
  const host = new Element("div");
  context.renderAiWorkspaceAnswer([
    "- Booking Conflict (CONFLICT)",
    "  - Authoritative scheduling result.",
    "- Tight Transition (TIGHT_TRANSITION)",
    "  - Operational advisory."
  ].join("\n"), host);

  const wrapper = host.children[0];
  const list = wrapper.children[0];
  assert.equal(wrapper.tagName, "div");
  assert.equal(list.tagName, "ul");
  assert.equal(list.children[0].tagName, "li");
  assert.equal(list.children[0].children[0].tagName, "ul");
  assert.equal(list.children[0].children[0].children[0].tagName, "li");
  const paragraphHost = new Element("div");
  context.renderAiWorkspaceAnswer("Hello. How can I help?", paragraphHost);
  assert.equal(paragraphHost.children[0].children[0].tagName, "p");
  assert.doesNotMatch(frontend, /innerHTML|insertAdjacentHTML/);
  assert.match(frontend, /role === "user" \? "person" : "smart_toy"/);
  assert.match(frontend, /"AI explanation"/);
  assert.match(adminHtml, /<h2 id="aiAgentHeading">AI Agent<\/h2>/);
  assert.match(adminHtml, /data-page-target="ai-workspace"><span class="material-symbols-rounded">smart_toy<\/span><span>AI Agent<\/span>/);
  assert.match(adminCss, /\.ai-workspace-answer\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%/);
  assert.match(adminCss, /\.ai-workspace-answer-list li\s*\{[\s\S]*?overflow-wrap:\s*anywhere/);
});
