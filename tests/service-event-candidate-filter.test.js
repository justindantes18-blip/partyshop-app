const test = require("node:test");
const assert = require("node:assert/strict");

const queryModulePath = require.resolve("../src/database/query");
const coreModulePath = require.resolve("../src/services/ai/package-builder/ai-package-builder-core");

test("Estimator and Builder candidates, payload, fallback, and availability share Service event filtering", async () => {
  const queryModule = require(queryModulePath);
  const originalDbQuery = queryModule.dbQuery;
  let mappings = [
    { service_id: 1, event_type: "Birthday" },
    { service_id: 2, event_type: "Debut" }
  ];
  queryModule.dbQuery = async sql => {
    if (sql.includes("FROM service_event_types")) return mappings;
    if (sql.includes("FROM services WHERE status")) {
      return [
        { id: 1, service_name: "Merienda", category: "Catering", price: 5000, price_unit: "per service", min_pax: 1, max_pax: 100, applies_to_all_events: 0 },
        { id: 2, service_name: "Premium Filipino Buffet", category: "Catering", price: 8000, price_unit: "per service", min_pax: 1, max_pax: 100, applies_to_all_events: 0 }
      ];
    }
    return [];
  };
  delete require.cache[coreModulePath];

  try {
    const { createAiPackageBuilderCore } = require(coreModulePath);
    const core = createAiPackageBuilderCore({
      aiEnabled: true,
      callOpenAI: async () => "{}",
      extractJsonObjectFromText: value => value,
      normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
      saveCurrentSession: async () => {}
    });
    const requirements = [{ key: "catering", kind: "service", label: "Catering", priority: "preferred", quantity: 1 }];
    const load = () => core.loadAiBuilderCandidates({
      eventType: "Debut",
      eventDate: "2026-12-01",
      guestCount: 50,
      cateringPax: 50,
      requirements,
      useBasePackage: false,
      packageBuilderMode: true
    });

    const candidates = await load();
    assert.deepEqual(candidates.services.map(service => service.id), [2]);
    assert.deepEqual(core.aiBuilderCandidatePayload(candidates).services.map(service => service.id), [2]);

    const request = {
      physicalRequirements: requirements,
      requirements,
      useBasePackage: false,
      budget: 10000,
      guestCount: 50,
      cateringPax: 50,
      candidateConstraints: {}
    };
    const fallback = core.buildTrustedRequestedFallbackSelection(request, candidates);
    assert.deepEqual(fallback.services.map(service => service.id), [2]);
    assert.deepEqual(core.buildAiBuilderRequirementAvailability(request, candidates), { catering: { available: true } });

    mappings = [
      { service_id: 1, event_type: "Birthday" },
      { service_id: 2, event_type: "Birthday" }
    ];
    const unavailableCandidates = await load();
    assert.deepEqual(unavailableCandidates.services, []);
    assert.deepEqual(core.buildAiBuilderRequirementAvailability(request, unavailableCandidates), {
      catering: { available: false, reason: "No Catering service is currently available for this event type." }
    });
  } finally {
    queryModule.dbQuery = originalDbQuery;
    delete require.cache[coreModulePath];
  }
});
