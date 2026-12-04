const test = require("node:test");
const assert = require("node:assert/strict");
const {
  HIGHLIGHT_POLICY_VERSION, defaultHighlightTarget, resolveHighlightTarget, highlightSelectionLimits
} = require("../src/services/video-studio/video-highlight-policy");
const { validateVideoAnalysis } = require("../src/services/video-studio/video-gemini-validation");

const moment = (start, end, score = 0.9, reason = "A strong editorial payoff.") => ({
  start_seconds: start, end_seconds: end, score, reason
});
const analysis = moments => ({ summary: "A concise summary of the complete source.", moments });

test("target duration policy is source-aware, deterministic and validates only trusted numeric overrides", () => {
  assert.equal(HIGHLIGHT_POLICY_VERSION, 1);
  assert.equal(defaultHighlightTarget(12), 8);
  assert.equal(defaultHighlightTarget(30), 21);
  assert.equal(defaultHighlightTarget(31), 20);
  assert.equal(defaultHighlightTarget(71), 25);
  assert.equal(defaultHighlightTarget(120), 30);
  assert.equal(defaultHighlightTarget(200), 40);
  assert.equal(defaultHighlightTarget(400), 60);
  assert.equal(resolveHighlightTarget(71, 24.5), 24.5);
  assert.equal(defaultHighlightTarget(71), defaultHighlightTarget(71));
  for (const target of [0, -1, NaN, Infinity, "25", 72, {}, true]) {
    assert.throws(() => resolveHighlightTarget(71, target), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });
  }
  assert.throws(() => defaultHighlightTarget(Infinity), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });
});

test("valid concise selections accept one or several clips, preserve fractions and normalize chronology", () => {
  assert.deepEqual(validateVideoAnalysis(analysis([moment(1, 8)]), 10, 7), analysis([moment(1, 8)]));
  const input = analysis([
    moment(65, 71), moment(38.25, 45), moment(6.25, 11.5), moment(55, 61), moment(23, 29)
  ]);
  const validated = validateVideoAnalysis(input, 71, 25);
  assert.deepEqual(validated.moments.map(item => item.start_seconds), [6.25, 23, 38.25, 55, 65]);
  assert.equal(validated.moments[0].end_seconds, 11.5);
  const limits = highlightSelectionLimits(71, 25);
  const total = validated.moments.reduce((sum, item) => sum + item.end_seconds - item.start_seconds, 0);
  assert.ok(total >= limits.minimumSelectedSeconds && total <= limits.maximumSelectedSeconds);
});

test("selection validation rejects malformed, empty, tiny, oversized, overlapping and over-budget moments", () => {
  for (const value of [
    analysis([]),
    analysis([moment(1, 2.5), moment(5, 23.5)]),
    analysis([moment(1, 20), moment(25, 39)]),
    analysis([moment(0, 15), moment(20, 38)]),
    { summary: " ", moments: [moment(1, 8)] },
    analysis([{ ...moment(1, 8), reason: " " }])
  ]) assert.throws(() => validateVideoAnalysis(value, 71, 25), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });

  for (const value of [
    analysis([moment(-1, 7)]), analysis([moment(1, 72)]), analysis([moment(1, 8, Infinity)]),
    analysis([moment(1, 8), moment(7, 14)]),
    analysis([{ ...moment(1, 8), extra: true }]),
    analysis([{ ...moment(1, 8), reason: "x".repeat(501) }])
  ]) assert.throws(() => validateVideoAnalysis(value, 71, 25), { code: "GEMINI_INVALID_RESULT" });
});

test("real 71-second full-source segmentation and near-adjacent reconstruction are rejected", () => {
  const fullCoverage = analysis([[0, 6], [6, 15], [15, 26], [26, 36], [36, 50], [50, 62], [62, 71]]
    .map(([start, end]) => moment(start, end)));
  assert.throws(() => validateVideoAnalysis(fullCoverage, 71, 25), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });

  const adjacentBudget = analysis([moment(0, 8), moment(8.5, 16.5), moment(17, 26)]);
  assert.throws(() => validateVideoAnalysis(adjacentBudget, 71, 25), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });

  const concise = analysis([[6, 11], [23, 29], [38, 45], [55, 61], [65, 71]]
    .map(([start, end]) => moment(start, end)));
  assert.equal(validateVideoAnalysis(concise, 71, 25).moments.length, 5);
});

test("short sources may retain high coverage without weakening medium and long coverage guards", () => {
  const short = analysis([moment(1, 11.5)]);
  assert.deepEqual(validateVideoAnalysis(short, 12, 8), short);
  assert.throws(() => validateVideoAnalysis(analysis([moment(0, 64)]), 71, 60), {
    code: "AI_HIGHLIGHT_SELECTION_INVALID"
  });
});
