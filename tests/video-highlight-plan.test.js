const test = require("node:test");
const assert = require("node:assert/strict");
const { buildVideoHighlightPlan, validateVideoHighlightPlan } = require("../src/services/video-studio/video-highlight-plan");
const moment = (start, end) => ({ start_seconds: start, end_seconds: end, score: 0.9, reason: "Test only" });
const analysis = moments => ({ summary: "Test only", moments });

test("highlight plans sort by source time, retain fractions and remove model prose/scores", () => {
  const input = analysis([moment(5, 7.5), { ...moment(1, 3), score: 0.1, reason: "; dangerous shell text" }]);
  const before = structuredClone(input);
  const plan = buildVideoHighlightPlan(input, 10);
  assert.deepEqual(plan, { moments: [{ start_seconds: 1, end_seconds: 3, duration_seconds: 2 },
    { start_seconds: 5, end_seconds: 7.5, duration_seconds: 2.5 }], target_duration_seconds: 4.5 });
  assert.deepEqual(input, before);
  assert.deepEqual(validateVideoHighlightPlan(plan, 10), plan);
  assert.equal(buildVideoHighlightPlan(analysis([moment(0, 10)]), 10).target_duration_seconds, 10);
  assert.equal(buildVideoHighlightPlan(analysis([moment(0.1, 0.25)]), 10).target_duration_seconds, 0.15);
});
test("empty, malformed, overlapping, excessive and out-of-range plans are not renderable", () => {
  assert.throws(() => buildVideoHighlightPlan(analysis([]), 10), { code: "HIGHLIGHT_PLAN_EMPTY" });
  for (const moments of [[moment(-1, 2)], [moment(2, 2)], [moment(3, 2)], [moment(0, 31)],
    [moment(NaN, 2)], [moment(0, Infinity)], [moment(0, 3), moment(2, 4)],
    Array.from({ length: 31 }, (_, i) => moment(i, i + 1)), [{ ...moment(1, 2), filter: "movie=secret" }]]) {
    assert.throws(() => buildVideoHighlightPlan(analysis(moments), 30), { code: "INVALID_HIGHLIGHT_PLAN" });
  }
  for (const duration of [0, NaN, Infinity, -1]) assert.throws(() => buildVideoHighlightPlan(analysis([moment(1, 2)]), duration));
  assert.throws(() => buildVideoHighlightPlan(analysis([moment(0, 11)]), 10), { code: "INVALID_HIGHLIGHT_PLAN" });
  const maximum = buildVideoHighlightPlan(analysis(Array.from({ length: 30 }, (_, i) => moment(i, i + 1))), 30);
  assert.equal(maximum.moments.length, 30); assert.equal(maximum.target_duration_seconds, 30);
});
test("process boundary rejects changed target, injected fields and unnormalized plans", () => {
  const plan = buildVideoHighlightPlan(analysis([moment(1, 3), moment(5, 7.5)]), 10);
  for (const bad of [{ ...plan, target_duration_seconds: 100 }, { ...plan, target_duration_seconds: Infinity },
    { ...plan, filter: "evil" }, { ...plan, moments: [...plan.moments].reverse() },
    { ...plan, moments: [{ ...plan.moments[0], duration_seconds: 100 }] },
    { ...plan, moments: [{ ...plan.moments[0], command: "evil" }] }]) assert.throws(() => validateVideoHighlightPlan(bad, 10), { code: "INVALID_HIGHLIGHT_PLAN" });
});
