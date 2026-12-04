const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const attributionSource = read("src/services/ai/runtime/ai-request-attribution.js");
const runtimeSource = read("src/services/ai/runtime/openai-runtime.js");
const chatbotSource = [
  read("src/routes/ai/chatbot/customer-chatbot-routes.js"),
  read("src/services/ai/chatbot/customer-chatbot-planner.js"),
  read("src/services/ai/chatbot/customer-chatbot-responder.js")
].join("\n");
const estimatorSource = read("src/routes/ai/budget-estimator/customer-budget-estimator-routes.js");
const builderCoreSource = read("src/services/ai/package-builder/ai-package-builder-core.js");
const builderRouteSource = read("src/routes/ai/package-builder/ai-package-builder-plan-routes.js");
const insightAiSource = read("src/services/ai/business-insights/business-insight-ai.js");
const insightRouteSource = read("src/routes/ai/business-insights/admin-business-insight-main-routes.js");
const usageRouteSource = read("src/routes/ai/business-insights/admin-business-insight-usage-routes.js");
const snapshotRouteSource = read("src/routes/ai/business-insights/admin-business-insight-snapshot-routes.js");
const adminSource = read("public/js/admin/features/ops-intelligence.js");
const adminHtml = read("public/admin.html");

const {
  AI_FEATURE_LABELS,
  resolveAiFeatureKey,
  getAiFeatureLabel,
  resolveAiRequestActor,
  resolveStoredAiActor
} = require("../src/services/ai/runtime/ai-request-attribution");

test("trusted AI feature allowlist has every exact production workflow", () => {
  assert.deepEqual(AI_FEATURE_LABELS, {
    customer_chatbot_intent_classification: "Customer Chatbot — Intent Classification",
    customer_chatbot_intent_repair: "Customer Chatbot — Classification Repair",
    customer_chatbot_response: "Customer Chatbot — Response Generation",
    customer_chatbot_transcription: "Customer Chatbot — Speech Transcription",
    ai_budget_estimator: "AI Budget Estimator — Recommendation",
    ai_budget_estimator_repair: "AI Budget Estimator — Response Repair",
    ai_package_builder_requested_plan: "AI Package Builder — Requested Plan",
    ai_package_builder_best_fit_plan: "AI Package Builder — Best-Fit Plan",
    ai_package_builder_modification: "AI Package Builder — Plan Modification",
    ai_business_insights: "AI Business Insights",
    ai_booking_conflict_analysis: "AI Booking Conflict Analysis",
    ai_booking_service_timing_estimate: "AI Booking Service Timing Estimate",
    ai_workspace: "AI Agent",
    ai_workspace_transcription: "AI Agent — Speech Transcription",
    ai_media_caption_image: "AI Media Caption Generator — Image",
    unclassified_openai_request: "Unclassified AI Request"
  });
  assert.equal(resolveAiFeatureKey("customer-controlled-value"), "unclassified_openai_request");
  assert.equal(getAiFeatureLabel("openai_request"), "Unclassified AI Request (legacy)");
});

test("actor resolution trusts authenticated server state and distinguishes guest, system, and legacy", () => {
  const customer = resolveAiRequestActor({
    authUser: { id: 42, full_name: "Juan Dela Cruz", role: "customer" },
    body: { actor_type: "owner", user_id: 1, name: "Spoofed" }
  });
  assert.deepEqual(customer, {
    actorUserId: 42,
    actorType: "customer",
    actorName: "Juan Dela Cruz",
    actorRole: "customer"
  });
  assert.deepEqual(resolveAiRequestActor({ body: { actor_type: "system" } }), {
    actorUserId: null,
    actorType: "guest",
    actorName: "Guest",
    actorRole: ""
  });
  assert.equal(resolveAiRequestActor({}, { systemInitiated: true }).actorType, "system");
  assert.deepEqual(resolveStoredAiActor({}), {
    id: null,
    type: "legacy",
    name: "Unknown (legacy)",
    role: ""
  });
});

test("usage logger writes existing attribution columns with parameters and bounded safe metadata", () => {
  assert.match(runtimeSource, /actor_user_id,[\s\S]*actor_type,[\s\S]*actor_name_snapshot,[\s\S]*feature/);
  assert.match(runtimeSource, /VALUES \(\?, \?, \?, \?, \?, \?, \?, \?, \?, \?, \?, \?, \?, \?, UTC_TIMESTAMP\(\)\)/);
  assert.match(runtimeSource, /\.slice\(0, 150\)/);
  assert.match(runtimeSource, /\.replace\(\/\[\^A-Z0-9_-\]\/g, "_"\)/);
  assert.match(runtimeSource, /Logging failure must not destroy/);
  assert.doesNotMatch(runtimeSource, /feature\s*=\s*"openai_request"/);
});

test("every inspected callOpenAI workflow has an exact feature and actor", () => {
  assert.match(chatbotSource, /CUSTOMER_CHATBOT_INTENT_CLASSIFICATION/);
  assert.match(chatbotSource, /CUSTOMER_CHATBOT_INTENT_REPAIR/);
  assert.match(chatbotSource, /CUSTOMER_CHATBOT_RESPONSE/);
  assert.match(estimatorSource, /AI_BUDGET_ESTIMATOR/);
  assert.match(estimatorSource, /AI_BUDGET_ESTIMATOR_REPAIR/);
  assert.match(builderCoreSource, /AI_PACKAGE_BUILDER_REQUESTED_PLAN/);
  assert.match(builderCoreSource, /AI_PACKAGE_BUILDER_BEST_FIT_PLAN/);
  assert.match(builderCoreSource, /AI_PACKAGE_BUILDER_MODIFICATION/);
  assert.match(insightAiSource, /AI_BUSINESS_INSIGHTS/);
  for (const source of [chatbotSource, estimatorSource, builderCoreSource, insightAiSource]) {
    const calls = [...source.matchAll(/callOpenAI\s*\(/g)];
    assert.ok(calls.length > 0);
    assert.match(source, /\bactor\b/);
  }
  assert.match(builderRouteSource, /resolveAiRequestActor\(req\)/);
  assert.match(insightRouteSource, /actor: resolveAiRequestActor\(req\)/);
  assert.match(estimatorSource, /loadOptionalSessionUser/);
});

test("protected usage API returns exact feature labels and snapshot-first actor identity", () => {
  assert.match(usageRouteSource, /requireBackOffice/);
  assert.match(usageRouteSource, /l\.actor_type/);
  assert.match(usageRouteSource, /l\.actor_name_snapshot/);
  assert.match(usageRouteSource, /featureKey/);
  assert.match(usageRouteSource, /featureLabel: getAiFeatureLabel/);
  assert.match(usageRouteSource, /actor: resolveStoredAiActor/);
  assert.match(snapshotRouteSource, /usage_log\.actor_type/);
  assert.match(snapshotRouteSource, /usage_log\.actor_name_snapshot/);
});

test("admin monitoring uses requested labels, compact sparse states, and no vague identities", () => {
  assert.match(adminHtml, /Actual OpenAI Requests/);
  assert.match(adminHtml, /Failed Requests/);
  assert.equal(adminHtml.includes('id="aiUsageSuccessCount"'), false);
  assert.match(adminSource, /data\.length === 1/);
  assert.match(adminSource, /Activity recorded on/);
  assert.match(adminSource, /is-single-model/);
  assert.match(adminSource, /request\.featureLabel/);
  assert.match(adminSource, /actor\.type/);
  assert.equal(adminSource.includes("General OpenAI Request"), false);
  assert.equal(adminSource.includes("System or unknown user"), false);
});

test("Part 3 implementation contains no schema-changing or legacy rewrite SQL", () => {
  const audited = [
    attributionSource,
    runtimeSource,
    chatbotSource,
    estimatorSource,
    builderCoreSource,
    builderRouteSource,
    insightAiSource,
    insightRouteSource,
    usageRouteSource,
    snapshotRouteSource
  ].join("\n");
  assert.doesNotMatch(audited, /\b(?:CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\b/i);
  assert.doesNotMatch(audited, /UPDATE\s+ai_usage_logs\b/i);
});
