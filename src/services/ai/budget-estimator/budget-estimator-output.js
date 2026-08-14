const BUDGET_ESTIMATOR_AI_SCHEMA = Object.freeze({
  recommended_package_id: "number|null",
  selected_service_ids: ["number"],
  selected_inventory: [{ inventory_id: "number", requirement_key: "string", quantity: "number" }],
  alternative_package_ids: ["number"],
  reasoning: ["string"],
  reduction_tips: ["string"],
  missing_needs: ["string"]
});

function isBudgetEstimatorProviderError(error) {
  const text = `${error?.name || ""} ${error?.code || ""} ${error?.message || error || ""}`.toLowerCase();
  return /abort|timeout|timed out|network|provider|fetch|socket|connection|api key|rate limit|429|502|503|504/.test(text);
}

function safeBudgetEstimatorValidationReason(error) {
  if (error instanceof SyntaxError) return "Response was not valid JSON.";
  const reason = String(error?.message || "").slice(0, 300);
  const safePrefixes = [
    "Response ",
    "Unknown Package ID.",
    "Unknown or duplicate Service ID.",
    "Unknown or duplicate alternative Package ID.",
    "Inventory selection contains unsupported fields.",
    "Unknown, unrelated, duplicate, or unavailable Inventory selection.",
    "Duplicate Service coverage:",
    "Covered Service was also listed as missing:",
    "Missing required Service coverage:",
    "Unavailable Service must be listed as missing:",
    "Selected Service does not cover a requested requirement.",
    "Selected Package does not cover a requested need."
  ];
  return safePrefixes.some(prefix => reason.startsWith(prefix))
    ? reason
    : "Response failed trusted selection validation.";
}

function createBudgetEstimatorRepairPrompt(prompt, problem = "Invalid structured response.") {
  return `${prompt}\nThe previous response failed validation: ${String(problem || "Invalid structured response.").slice(0, 300)}\nReturn exactly one corrected JSON object matching this schema and no other fields: ${JSON.stringify(BUDGET_ESTIMATOR_AI_SCHEMA)}`;
}

function roundPlanningAmount(value) {
  const amount = Math.max(0, Number(value || 0));
  return amount < 100 ? Math.round(amount) : Math.round(amount / 100) * 100;
}

function buildTrustedBudgetEstimateSummary({ packageTotal = 0, services = [], rentals = [], shopItems = [], targetBudget = null } = {}) {
  const sum = rows => (Array.isArray(rows) ? rows : []).reduce((total, row) => total + Math.max(0, Number(row?.subtotal || 0)), 0);
  const categoryAmounts = {
    package: Math.max(0, Number(packageTotal || 0)),
    services: sum(services),
    rentals: sum(rentals),
    shop_items: sum(shopItems)
  };
  const estimatedTotal = Number(Object.values(categoryAmounts).reduce((total, amount) => total + amount, 0).toFixed(2));
  const planningAmount = roundPlanningAmount(estimatedTotal);
  const range = {
    low: Math.min(planningAmount, roundPlanningAmount(estimatedTotal * 0.95)),
    high: Math.max(planningAmount, roundPlanningAmount(estimatedTotal * 1.1))
  };
  const normalizedTarget = targetBudget == null ? null : Number(targetBudget);
  const difference = normalizedTarget == null ? null : Number((estimatedTotal - normalizedTarget).toFixed(2));
  const breakdown = [
    ["package", "Package / Base"],
    ["services", "Services"],
    ["rentals", "Rentals"],
    ["shop_items", "Shop Items"]
  ].filter(([key]) => categoryAmounts[key] > 0).map(([key, label]) => ({ key, label, amount: Number(categoryAmounts[key].toFixed(2)) }));
  return { estimatedTotal, planningAmount, range, normalizedTarget, difference, breakdown };
}

module.exports = {
  BUDGET_ESTIMATOR_AI_SCHEMA,
  isBudgetEstimatorProviderError,
  safeBudgetEstimatorValidationReason,
  createBudgetEstimatorRepairPrompt,
  buildTrustedBudgetEstimateSummary
};
