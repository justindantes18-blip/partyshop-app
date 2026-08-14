const test = require("node:test");
const assert = require("node:assert/strict");

const dbModulePath = require.resolve("../db");
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { query() { throw new Error("Unexpected database query in selection expansion test."); } } };

const {
  expandStoredUnmetRequirements,
  expandStoredAiBuilderSelection
} = require("../src/services/ai/package-builder/ai-package-builder-selection-expansion");
const { createAiPackageBuilderCore } = require("../src/services/ai/package-builder/ai-package-builder-core");
const { validateAiBuilderPlanSelection } = createAiPackageBuilderCore({
  aiEnabled: true,
  callOpenAI: async () => "{}",
  extractJsonObjectFromText: value => value,
  normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
  saveCurrentSession: async () => {}
});

test("stored unmet requirements are reduced to the strict AI validation contract", () => {
  const expanded = expandStoredUnmetRequirements([{
    requirement_key: "tents",
    label: "Tents",
    reason: "No currently available matching rental.",
    display_status: "Unavailable"
  }]);
  assert.deepEqual(expanded, [{ requirement_key: "tents", reason: "No currently available matching rental." }]);
});

test("stored selection expansion preserves display metadata internally but does not send it to strict validation", () => {
  const stored = {
    baseId: null,
    services: [],
    rentals: [],
    shopItems: [],
    unmetRequirements: [{ requirement_key: "tents", label: "Tents", reason: "No currently available matching rental." }],
    summary: "A customer-safe summary."
  };
  const expanded = expandStoredAiBuilderSelection(stored);
  assert.deepEqual(expanded.unmet_requirements, [{ requirement_key: "tents", reason: "No currently available matching rental." }]);
  assert.equal(stored.unmetRequirements[0].label, "Tents");
});

test("stored selection expansion handles a complete plan with no unmet requirements", () => {
  const expanded = expandStoredAiBuilderSelection({ services: [{ id: 4, quantity: 1, requirementKeys: ["catering"], reason: "Trusted selection." }] });
  assert.deepEqual(expanded.unmet_requirements, []);
  assert.deepEqual(expanded.services, [{ service_id: 4, quantity: 1, requirement_keys: ["catering"], reason: "Trusted selection." }]);
});

test("normalized legitimate unmet requirement passes the unchanged strict validator", () => {
  const requirement = { key: "tents", kind: "rental", label: "Tents", priority: "preferred", quantity: 1 };
  const request = { requirements: [requirement], physicalRequirements: [requirement], notesOnly: false, candidateConstraints: {}, useBasePackage: true };
  const candidates = { basePackages: [], services: [], rentals: [], shopItems: [] };
  const expanded = expandStoredAiBuilderSelection({ services: [], rentals: [], shopItems: [], unmetRequirements: [{ requirement_key: "tents", label: "Tents", reason: "No currently available matching rental." }] });
  const selection = validateAiBuilderPlanSelection(expanded, candidates, request, "requested");
  assert.deepEqual(selection.unmetRequirements, [{ requirement_key: "tents", label: "Tents", reason: "No currently available matching rental." }]);
  assert.throws(() => validateAiBuilderPlanSelection({ ...expanded, unmet_requirements: [{ requirement_key: "tents", label: "Tents", reason: "No currently available matching rental." }] }, candidates, request, "requested"), /Invalid unmet requirement/);
});
