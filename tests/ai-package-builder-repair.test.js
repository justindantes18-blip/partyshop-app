const test = require("node:test");
const assert = require("node:assert/strict");

const { buildAiBuilderRepairFeedback, isTrustedAiBuilderFallbackError } = require("../src/services/ai/package-builder/ai-package-builder-repair");

test("unsupported AI fields produce safe exact-schema repair feedback", () => {
  const feedback = buildAiBuilderRepairFeedback(new Error("AI selection contains unsupported fields."));
  assert.match(feedback, /Unsupported fields were returned/);
  assert.match(feedback, /- base_package_id/);
  assert.match(feedback, /- shop_items/);
  assert.match(feedback, /use only: service_id, quantity, requirement_keys, reason/);
  assert.doesNotMatch(feedback, /stack|at validate/i);
});

test("schema failure and transient generation failure both permit trusted fallback", () => {
  assert.equal(isTrustedAiBuilderFallbackError({ statusCode: 422 }), true);
  assert.equal(isTrustedAiBuilderFallbackError({ statusCode: 503 }), true);
  assert.equal(isTrustedAiBuilderFallbackError({ statusCode: 400 }), false);
});
