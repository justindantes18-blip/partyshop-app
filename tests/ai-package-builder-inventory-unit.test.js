const test = require("node:test");
const assert = require("node:assert/strict");

const dbModulePath = require.resolve("../db");
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { query() { throw new Error("Unexpected database query in isolated Builder unit test."); } } };
const { createAiPackageBuilderCore } = require("../src/services/ai/package-builder/ai-package-builder-core");

const core = createAiPackageBuilderCore({
  aiEnabled: true,
  callOpenAI: async () => "{}",
  extractJsonObjectFromText: value => value,
  normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
  saveCurrentSession: async () => {}
});

function requirement(key, label, kind = "shop_item", quantity = 50) {
  return { key, label, kind, quantity, priority: "preferred" };
}

function request(requirements) {
  return {
    eventType: "Birthday",
    eventDate: "2026-09-01",
    guestCount: 50,
    cateringPax: null,
    budget: 50000,
    physicalRequirements: requirements,
    requirements,
    useBasePackage: true,
    notesOnly: false
  };
}

function candidates(overrides = {}) {
  return {
    basePackages: [],
    services: [],
    rentals: [],
    shopItems: [],
    ...overrides
  };
}

function aiSelection({ packageId = null, packageKeys = [], shopItems = [], rentals = [] } = {}) {
  return {
    base_package_id: packageId,
    base_package_requirement_keys: packageKeys,
    base_package_reason: "A practical starting Package.",
    services: [],
    rentals,
    shop_items: shopItems,
    unmet_requirements: [],
    summary: "A practical package for this event.",
    budget_note: ""
  };
}

test("Builder converts a 50-piece Souvenir requirement to 3 trusted packs", () => {
  const req = request([requirement("souvenirs", "Souvenirs")]);
  const source = candidates({ shopItems: [{ id: 7, name: "Souvenirs", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 }] });
  const selected = core.validateAiBuilderPlanSelection(aiSelection({ shopItems: [{ inventory_id: 7, requirement_keys: ["souvenirs"], reason: "Selected inventory ID 7." }] }), source, req, "requested");
  const plan = core.buildTrustedAiBuilderPlan(req, source, selected);
  assert.equal(selected.shopItems[0].quantity, 3);
  assert.deepEqual([plan.shop_items[0].requested_quantity, plan.shop_items[0].billing_quantity, plan.shop_items[0].coverage_quantity, plan.shop_items[0].subtotal], [50, 3, 60, 1200]);
  assert.equal(plan.total, 1200);
  assert.doesNotMatch(plan.shop_items[0].planner_reason, /\bID\b|selected_inventory|requirement_key/i);
});

test("Builder converts Package-included packs to coverage and bills one extra pack", () => {
  const req = request([requirement("souvenirs", "Souvenirs")]);
  const item = { id: 7, name: "Souvenirs", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 };
  const base = { id: 2, name: "Favor Package", price: 5000, included_inventory_ids: [7], included_service_ids: [], included_components: [{ kind: "shop_item", inventory_id: 7, name: "Souvenirs", category: "Party Favors & Souvenirs", price_unit: "per pack", pieces_per_pack: 20, included_quantity: 2 }] };
  const source = candidates({ basePackages: [base], shopItems: [item] });
  const selected = core.validateAiBuilderPlanSelection(aiSelection({ packageId: 2, packageKeys: ["souvenirs"], shopItems: [{ inventory_id: 7, requirement_keys: ["souvenirs"], reason: "Adds remaining coverage." }] }), source, req, "requested");
  const plan = core.buildTrustedAiBuilderPlan(req, source, selected);
  assert.equal(plan.base_package.requirement_contributions[0].quantity, 40);
  assert.deepEqual([plan.shop_items[0].billing_quantity, plan.shop_items[0].coverage_quantity, plan.shop_items[0].subtotal, plan.total], [1, 20, 400, 5400]);
});

test("Builder converts capacity-based Table Set coverage to trusted set quantities", () => {
  const req = request([requirement("tables", "Tables", "rental")]);
  const source = candidates({ rentals: [{ id: 8, name: "Round Table and Chairs", category: "Tables and Chairs", type: "for_rent", price: 250, price_unit: "per set", capacity_per_set: 4, available_quantity: 20 }] });
  const selected = core.validateAiBuilderPlanSelection(aiSelection({ rentals: [{ inventory_id: 8, requirement_keys: ["tables"], reason: "Provides table seating." }] }), source, req, "requested");
  const plan = core.buildTrustedAiBuilderPlan(req, source, selected);
  assert.deepEqual([plan.rentals[0].billing_quantity, plan.rentals[0].coverage_quantity, plan.rentals[0].subtotal], [13, 52, 3250]);
});

test("one compatible Souvenir candidate can cover Souvenirs and Party Favors without duplicate billing", () => {
  const req = request([requirement("souvenirs", "Souvenirs"), requirement("party_favors", "Party Favors")]);
  const source = candidates({ shopItems: [{ id: 7, name: "Souvenirs and Party Favors", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 }] });
  const selected = core.validateAiBuilderPlanSelection(aiSelection({ shopItems: [{ inventory_id: 7, requirement_keys: ["souvenirs", "party_favors"], reason: "One compatible option." }] }), source, req, "requested");
  const plan = core.buildTrustedAiBuilderPlan(req, source, selected);
  assert.equal(plan.shop_items.length, 1);
  assert.equal(plan.shop_items[0].subtotal, 1200);
  assert.equal(plan.total, 1200);
});

test("Builder replaces technical AI reasoning instead of exposing internal IDs or schema terms", () => {
  const req = request([requirement("host_emcee", "Host / Emcee", "service", 1)]);
  const source = candidates({ services: [{ id: 12, name: "Event Host", category: "Host / Emcee", price: 5000, price_unit: "per event" }] });
  const input = aiSelection();
  input.services = [{ service_id: 12, requirement_keys: ["host_emcee"], reason: "Selected service ID 12 from the JSON schema." }];
  input.summary = "Used selected_inventory and requirement_key fields.";
  const selected = core.validateAiBuilderPlanSelection(input, source, req, "requested");
  const plan = core.buildTrustedAiBuilderPlan(req, source, selected);
  assert.doesNotMatch(`${plan.services[0].planner_reason} ${plan.planner_summary}`, /\bID\b|selected_inventory|requirement_key|JSON|schema/i);
});
