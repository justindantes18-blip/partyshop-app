const AI_BUILDER_ALLOWED_TOP_LEVEL_FIELDS = Object.freeze([
  "base_package_id",
  "base_package_requirement_keys",
  "base_package_reason",
  "services",
  "rentals",
  "shop_items",
  "unmet_requirements",
  "summary",
  "budget_note"
]);

function buildAiBuilderRepairFeedback(error) {
  const message = String(error?.message || "");
  const unsupported = /unsupported (?:fields|keys)|unsupported.*field/i.test(message);
  const issue = unsupported ? "Unsupported fields were returned." : "The response did not match the required package-selection schema.";
  return `Your previous response failed validation.
Validation issue:
"${issue}"
Return ONLY the exact permitted JSON schema.
Allowed top-level fields:
${AI_BUILDER_ALLOWED_TOP_LEVEL_FIELDS.map(field => `- ${field}`).join("\n")}
For each Service use only: service_id, quantity, requirement_keys, reason.
For each Rental or Shop Item use only: inventory_id, quantity, requirement_keys, reason.
For each unmet requirement use only: requirement_key, reason.
Do not add metadata, prices, totals, stock, scores, priorities, or explanatory fields.`;
}

function isTrustedAiBuilderFallbackError(error) {
  return [422, 503].includes(Number(error?.statusCode));
}

module.exports = { AI_BUILDER_ALLOWED_TOP_LEVEL_FIELDS, buildAiBuilderRepairFeedback, isTrustedAiBuilderFallbackError };
