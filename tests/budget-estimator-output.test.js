const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BUDGET_ESTIMATOR_AI_SCHEMA,
  isBudgetEstimatorProviderError,
  createBudgetEstimatorRepairPrompt,
  buildTrustedBudgetEstimateSummary
} = require("../src/services/ai/budget-estimator/budget-estimator-output");

test("trusted budget summary supplies server-side range and supported breakdown only", () => {
  const result = buildTrustedBudgetEstimateSummary({
    packageTotal: 8000,
    services: [{ subtotal: 12500 }],
    rentals: [{ subtotal: 4000 }],
    shopItems: [{ subtotal: 3500 }],
    targetBudget: 30000
  });
  assert.equal(result.estimatedTotal, 28000);
  assert.deepEqual(result.range, { low: 26600, high: 30800 });
  assert.equal(result.planningAmount, 28000);
  assert.equal(result.difference, -2000);
  assert.deepEqual(result.breakdown.map(row => row.key), ["package", "services", "rentals", "shop_items"]);
});

test("target budget remains optional", () => {
  const result = buildTrustedBudgetEstimateSummary({ services: [{ subtotal: 5000 }] });
  assert.equal(result.normalizedTarget, null);
  assert.equal(result.difference, null);
});

test("repair prompt is bounded to the exact estimator schema", () => {
  const prompt = createBudgetEstimatorRepairPrompt("base prompt", "unknown field");
  assert.match(prompt, /failed validation: unknown field/);
  assert.match(prompt, /no other fields/);
  for (const key of Object.keys(BUDGET_ESTIMATOR_AI_SCHEMA)) assert.match(prompt, new RegExp(key));
});

test("provider timeouts are distinguished from malformed JSON", () => {
  assert.equal(isBudgetEstimatorProviderError(new Error("provider timeout")), true);
  assert.equal(isBudgetEstimatorProviderError(new SyntaxError("Unexpected token")), false);
});
