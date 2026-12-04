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
  const duplicateCoverage = /unnecessary standalone duplicate|already covered by the base Package|Package Service again as a standalone/i.test(message);
  const issue = duplicateCoverage
    ? "The selected Base Package already fully covers that requirement, so the standalone selection was an unnecessary duplicate."
    : unsupported
      ? "Unsupported fields were returned."
      : "The response did not match the required package-selection schema.";
  const duplicateGuidance = duplicateCoverage
    ? `
The selected Base Package already fully covers that requirement.
Do not add a standalone Rental, Shop Item, or Service for a requirement already fully covered by the selected Base Package.
Only add a standalone component when Package coverage is insufficient or the requirement is not included.`
    : "";
  return `Your previous response failed validation.
Validation issue:
"${issue}"${duplicateGuidance}
Return ONLY the exact permitted JSON schema.
Allowed top-level fields:
${AI_BUILDER_ALLOWED_TOP_LEVEL_FIELDS.map(field => `- ${field}`).join("\n")}
For each Service use only: service_id, quantity, requirement_keys, reason.
For each Rental or Shop Item use only: inventory_id, quantity, requirement_keys, reason.
For each unmet requirement use only: requirement_key, reason.
Do not add metadata, prices, totals, stock, scores, priorities, or explanatory fields.`;
}

module.exports = { AI_BUILDER_ALLOWED_TOP_LEVEL_FIELDS, buildAiBuilderRepairFeedback };
