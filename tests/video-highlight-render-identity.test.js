const assert = require("node:assert/strict");
const test = require("node:test");
const { HIGHLIGHT_POLICY_VERSION } = require("../src/services/video-studio/video-highlight-policy");
const { createHighlightRenderIdentity, highlightRenderName } = require("../src/services/video-studio/video-highlight-render-identity");

const context = { project_id: 15, original_asset_id: 21, proxy_asset_id: 31,
  model: "gemini-test", duration: 71, target_duration_seconds: 26 };
const saved = { ...context, schema_version: 1, highlight_policy_version: HIGHLIGHT_POLICY_VERSION,
  created_at: "2026-09-16T00:00:00.000Z", analysis: {} };
const plan = { moments: [
  { start_seconds: 0, end_seconds: 6, duration_seconds: 6 },
  { start_seconds: 44, end_seconds: 51, duration_seconds: 7 },
  { start_seconds: 58, end_seconds: 71, duration_seconds: 13 }
], target_duration_seconds: 26 };

test("render identity is deterministic for the trusted selection and produces a safe internal filename", () => {
  const first = createHighlightRenderIdentity(context, saved, plan);
  const second = createHighlightRenderIdentity({ ...context }, { ...saved, created_at: "2027-01-01T00:00:00.000Z" }, structuredClone(plan));
  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(highlightRenderName(first), `highlight-${first}.mp4`);
});

test("render identity changes with trusted proxy, model, target or normalized timestamps", () => {
  const baseline = createHighlightRenderIdentity(context, saved, plan);
  for (const [contextChange, savedChange, planChange] of [
    [{ proxy_asset_id: 32 }, { proxy_asset_id: 32 }, {}],
    [{ model: "gemini-new" }, { model: "gemini-new" }, {}],
    [{ target_duration_seconds: 25 }, { target_duration_seconds: 25 }, {}],
    [{}, {}, { moments: [
      { start_seconds: 0, end_seconds: 5, duration_seconds: 5 },
      { start_seconds: 44, end_seconds: 51, duration_seconds: 7 },
      { start_seconds: 57, end_seconds: 71, duration_seconds: 14 }
    ] }]
  ]) {
    const changedPlan = { ...structuredClone(plan), ...planChange };
    assert.notEqual(createHighlightRenderIdentity({ ...context, ...contextChange }, { ...saved, ...savedChange }, changedPlan), baseline);
  }
});

test("stale analysis identity and malformed internal hashes fail closed", () => {
  for (const changed of [
    { project_id: 99 }, { original_asset_id: 99 }, { proxy_asset_id: 99 },
    { model: "legacy" }, { target_duration_seconds: 25 }, { highlight_policy_version: HIGHLIGHT_POLICY_VERSION - 1 }
  ]) {
    assert.throws(() => createHighlightRenderIdentity(context, { ...saved, ...changed }, plan),
      { code: "HIGHLIGHT_ANALYSIS_REQUIRED" });
  }
  for (const identity of ["", "../secret", "A".repeat(64), "a".repeat(63)]) {
    assert.throws(() => highlightRenderName(identity));
  }
});
