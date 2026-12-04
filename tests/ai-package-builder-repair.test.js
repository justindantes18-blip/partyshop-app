const test = require("node:test");
const assert = require("node:assert/strict");

const { buildAiBuilderRepairFeedback } = require("../src/services/ai/package-builder/ai-package-builder-repair");

test("unsupported AI fields produce safe exact-schema repair feedback", () => {
  const feedback = buildAiBuilderRepairFeedback(new Error("AI selection contains unsupported fields."));
  assert.match(feedback, /Unsupported fields were returned/);
  assert.match(feedback, /- base_package_id/);
  assert.match(feedback, /- shop_items/);
  assert.match(feedback, /use only: service_id, quantity, requirement_keys, reason/);
  assert.doesNotMatch(feedback, /stack|at validate/i);
});

test("duplicate Package coverage receives specific safe repair guidance", () => {
  const feedback = buildAiBuilderRepairFeedback(
    new Error("AI selected an unnecessary standalone duplicate.")
  );

  assert.match(feedback, /Base Package already fully covers that requirement/);
  assert.match(feedback, /Do not add a standalone Rental, Shop Item, or Service/);
  assert.match(feedback, /coverage is insufficient or the requirement is not included/);
  assert.doesNotMatch(feedback, /stack|\b(?:SELECT|INSERT|UPDATE|DELETE)\b/i);
});
