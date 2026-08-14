const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const dbModulePath = require.resolve("../db");
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { query() { throw new Error("Unexpected database query in isolated estimator route test."); } } };
const { createCustomerBudgetEstimatorRoutes } = require("../src/routes/ai/budget-estimator/customer-budget-estimator-routes");

const serviceCandidates = Object.freeze({
  basePackages: [],
  services: [
    { id: 10, name: "Merienda", category: "Catering", price: 8000, price_unit: "per event", min_pax: 1, max_pax: 75 },
    { id: 11, name: "Premium Filipino Buffet", category: "Catering", price: 14500, price_unit: "per event", min_pax: 1, max_pax: 75 },
    { id: 20, name: "Essential Event Photography", category: "Photography & Video", price: 6500, price_unit: "per event" }
  ],
  rentals: [],
  shopItems: []
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createRouteApp(callOpenAI, candidates = serviceCandidates) {
  const app = express();
  app.use(express.json());
  app.use("/api", createCustomerBudgetEstimatorRoutes({
    aiEnabled: true,
    debug: false,
    aiBudgetEstimateLimiter: (req, res, next) => next(),
    callOpenAI,
    extractJsonObjectFromText: value => value,
    isPlainObject: value => Boolean(value && typeof value === "object" && !Array.isArray(value)),
    cleanAiBuilderText: (value, max = 1000) => String(value || "").trim().slice(0, max),
    validateAiBuilderEventDate: value => String(value),
    loadAiBuilderCandidates: async () => clone(candidates),
    aiBuilderCandidatePayload: value => value,
    aiBuilderTextMatches: (text, requirement) => {
      const normalized = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
      return String(requirement?.label || "").toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3).some(word => normalized.includes(word));
    },
    safeParseAiJson: value => JSON.parse(value)
  }));
  return app;
}

async function withServer(app, callback) {
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const address = server.address();
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function aiSelection({ packageId = null, serviceIds = [], inventory = [], missingNeeds = [] } = {}) {
  return JSON.stringify({
    recommended_package_id: packageId,
    selected_service_ids: serviceIds,
    selected_inventory: inventory,
    alternative_package_ids: [],
    reasoning: ["Selected from current eligible catalog options."],
    reduction_tips: [],
    missing_needs: missingNeeds
  });
}

function estimatorPayload(neededServices) {
  return {
    event_type: "Birthday",
    event_date: "2026-09-01",
    guest_count: 50,
    catering_pax: neededServices.includes("Catering") ? 50 : null,
    target_budget: 50000,
    style_preference: "Simple",
    needed_services: neededServices,
    needed_rentals: [],
    needed_shop_items: [],
    optional_notes: ""
  };
}

async function postEstimate(baseUrl, payload, headers = {}) {
  const response = await fetch(`${baseUrl}/api/budget-estimate`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload)
  });
  return { response, body: await response.json() };
}

test("Catering-only Service selection returns 200", async () => {
  await withServer(createRouteApp(async () => aiSelection({ serviceIds: [10] })), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering"]));
    assert.equal(response.status, 200);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda"]);
    assert.deepEqual(body.additions.services[0], { name: "Merienda", requested_quantity: 1, billing_quantity: 1, coverage_quantity: 1, quantity: 1, billing_unit_label: "service", price_unit: "per service", unit_price: 8000, subtotal: 8000 });
    assert.deepEqual(body.requirement_results, [{ key: "catering", kind: "service", label: "Catering", requested_quantity: 1, status: "estimated", billing_quantity: 1, coverage_quantity: 1 }]);
    assert.deepEqual(body.additions.rentals, []);
    assert.deepEqual(body.additions.shop_items, []);
  });
});

test("valid AI Service choices remain primary for a combined Services-only estimate", async () => {
  await withServer(createRouteApp(async () => aiSelection({ serviceIds: [11, 20] })), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
    assert.equal(response.status, 200);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Premium Filipino Buffet", "Essential Event Photography"]);
    assert.equal(body.estimated_total, 21000);
    assert.ok(body.reasoning.length >= 2 && body.reasoning.length <= 5);
    assert.doesNotMatch(body.reasoning.join(" "), /contributes to the selected/i);
  });
});

test("malformed first AI response is repaired with valid Service coverage", async () => {
  let calls = 0;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    await withServer(createRouteApp(async () => (++calls === 1 ? "not-json" : aiSelection({ serviceIds: [10, 20] }))), async baseUrl => {
      const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
      assert.equal(response.status, 200);
      assert.equal(calls, 2);
      assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda", "Essential Event Photography"]);
      assert.equal(body.estimated_total, 14500);
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings[0], ["[Budget Estimator validation]", { attempt: 1, reason: "Response was not valid JSON." }]);
});

test("invalid AI twice logs safe reasons and falls back to trusted eligible Services", async () => {
  let calls = 0;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    await withServer(createRouteApp(async () => {
      calls += 1;
      return calls === 1
        ? aiSelection({ serviceIds: [999] })
        : JSON.stringify({ ...JSON.parse(aiSelection()), unsupported: true });
    }), async baseUrl => {
      const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
      assert.equal(response.status, 200);
      assert.equal(calls, 2);
      assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda", "Essential Event Photography"]);
      assert.equal(body.estimated_total, 14500);
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings[0][1].reason, "Unknown or duplicate Service ID.");
  assert.equal(warnings[1][1].reason, "Response contains unsupported fields.");
});

test("two unknown Service-ID responses fall back without accepting either response", async () => {
  await withServer(createRouteApp(async () => aiSelection({ serviceIds: [999] })), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
    assert.equal(response.status, 200);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda", "Essential Event Photography"]);
  });
});

test("unavailable Photography returns a partial estimate and explicit missing need", async () => {
  const candidates = { ...clone(serviceCandidates), services: clone(serviceCandidates.services).filter(row => row.category === "Catering") };
  await withServer(createRouteApp(async () => aiSelection({ serviceIds: [999] }), candidates), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
    assert.equal(response.status, 200);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda"]);
    assert.ok(body.missing_needs.includes("Photography & Video"));
  });
});

test("Package-covered Catering does not add duplicate standalone Catering", async () => {
  const candidates = clone(serviceCandidates);
  candidates.basePackages = [{
    id: 1,
    name: "Catering Starter",
    description: "",
    price: 12000,
    included_service_ids: [10],
    included_inventory_ids: [],
    included_components: [{ kind: "service", service_id: 10, category: "Catering", text: "Merienda Catering" }]
  }];
  await withServer(createRouteApp(async () => aiSelection({ packageId: 1 }), candidates), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering"]));
    assert.equal(response.status, 200);
    assert.equal(body.recommended_package.name, "Catering Starter");
    assert.deepEqual(body.additions.services, []);
  });
});

test("Package with no requested coverage is rejected and fallback uses standalone Services", async () => {
  const candidates = clone(serviceCandidates);
  candidates.basePackages = [{ id: 2, name: "Unrelated Package", description: "", price: 5000, included_service_ids: [], included_inventory_ids: [], included_components: [] }];
  await withServer(createRouteApp(async () => aiSelection({ packageId: 2, serviceIds: [10, 20] }), candidates), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
    assert.equal(response.status, 200);
    assert.equal(body.recommended_package, null);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda", "Essential Event Photography"]);
  });
});

test("Rental, Shop Item, and useful Package recommendations remain supported", async () => {
  const candidates = clone(serviceCandidates);
  candidates.basePackages = [{
    id: 3,
    name: "Seating Starter",
    description: "",
    price: 5000,
    included_service_ids: [],
    included_inventory_ids: [30],
    included_components: [{ kind: "rental", inventory_id: 30, text: "Plastic Chairs", included_quantity: 20 }]
  }];
  candidates.rentals = [{ id: 30, name: "Plastic Chairs", category: "Chairs", type: "for_rent", price: 50, available_quantity: 100 }];
  candidates.shopItems = [{ id: 40, name: "Party Balloons", category: "Balloons", type: "for_sale", price: 10, available_quantity: 100 }];
  const selection = aiSelection({
    packageId: 3,
    inventory: [
      { inventory_id: 30, requirement_key: "chairs", quantity: 30 },
      { inventory_id: 40, requirement_key: "balloons", quantity: 10 }
    ]
  });
  await withServer(createRouteApp(async () => selection, candidates), async baseUrl => {
    const payload = {
      ...estimatorPayload([]),
      needed_rentals: [{ key: "chairs", label: "Chairs", quantity: 50 }],
      needed_shop_items: [{ key: "balloons", label: "Balloons", quantity: 10 }]
    };
    const { response, body } = await postEstimate(baseUrl, payload);
    assert.equal(response.status, 200);
    assert.equal(body.recommended_package.name, "Seating Starter");
    assert.equal(body.additions.rentals[0].additional_quantity, 30);
    assert.equal(body.additions.shop_items[0].additional_quantity, 10);
    assert.equal(body.estimated_total, 6600);
  });
});

test("Budget Estimator prices a 50-piece Souvenir need as 3 trusted packs", async () => {
  const candidates = clone(serviceCandidates);
  candidates.shopItems = [{ id: 50, name: "Souvenirs", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 }];
  await withServer(createRouteApp(async () => aiSelection({ inventory: [{ inventory_id: 50, requirement_key: "souvenirs", quantity: 50 }] }), candidates), async baseUrl => {
    const payload = { ...estimatorPayload([]), needed_shop_items: [{ key: "souvenirs", label: "Souvenirs", quantity: 50 }] };
    const { response, body } = await postEstimate(baseUrl, payload);
    assert.equal(response.status, 200);
    assert.deepEqual([body.additions.shop_items[0].billing_quantity, body.additions.shop_items[0].coverage_quantity, body.additions.shop_items[0].subtotal], [3, 60, 1200]);
    assert.equal(body.estimated_total, 1200);
    assert.equal(body.unresolved_needs.length, 0);
    assert.deepEqual(body.requirement_results, [{ key: "souvenirs", kind: "shop_item", label: "Souvenirs", requested_quantity: 50, status: "estimated", billing_quantity: 3, coverage_quantity: 60, billing_unit_label: "packs", price_unit: "per pack", pieces_per_pack: 20, capacity_per_set: null, capacity_based: false }]);
    assert.doesNotMatch(JSON.stringify(body), /service ID|inventory ID|package ID|selected_inventory|requirement_key|\"id\"/i);
  });
});

test("Budget Estimator bills only the pack remaining after Package coverage", async () => {
  const candidates = clone(serviceCandidates);
  candidates.basePackages = [{ id: 4, name: "Souvenir Package", description: "", price: 5000, included_service_ids: [], included_inventory_ids: [50], included_components: [{ kind: "shop_item", inventory_id: 50, name: "Souvenirs", category: "Party Favors & Souvenirs", text: "Souvenirs", price_unit: "per pack", pieces_per_pack: 20, included_quantity: 2 }] }];
  candidates.shopItems = [{ id: 50, name: "Souvenirs", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 }];
  await withServer(createRouteApp(async () => aiSelection({ packageId: 4, inventory: [{ inventory_id: 50, requirement_key: "souvenirs", quantity: 10 }] }), candidates), async baseUrl => {
    const payload = { ...estimatorPayload([]), needed_shop_items: [{ key: "souvenirs", label: "Souvenirs", quantity: 50 }] };
    const { response, body } = await postEstimate(baseUrl, payload);
    assert.equal(response.status, 200);
    assert.equal(body.recommended_package.name, "Souvenir Package");
    assert.deepEqual([body.additions.shop_items[0].package_covered_quantity, body.additions.shop_items[0].billing_quantity, body.additions.shop_items[0].subtotal, body.estimated_total], [40, 1, 400, 5400]);
  });
});

test("Budget Estimator does not duplicate-bill one compatible pack for Souvenirs and Party Favors", async () => {
  const candidates = clone(serviceCandidates);
  candidates.shopItems = [{ id: 50, name: "Souvenirs and Party Favors", category: "Party Favors & Souvenirs", type: "for_sale", price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 10 }];
  await withServer(createRouteApp(async () => aiSelection(), candidates), async baseUrl => {
    const payload = { ...estimatorPayload([]), needed_shop_items: [{ key: "souvenirs", label: "Souvenirs", quantity: 50 }, { key: "party_favors", label: "Party Favors", quantity: 50 }] };
    const { response, body } = await postEstimate(baseUrl, payload);
    assert.equal(response.status, 200);
    assert.equal(body.additions.shop_items.length, 1);
    assert.deepEqual(body.additions.shop_items[0].covered_needs, ["Souvenirs", "Party Favors"]);
    assert.equal(body.additions.shop_items[0].subtotal, 1200);
    assert.equal(body.estimated_total, 1200);
  });
});

test("Budget Estimator distinguishes missing prices and unavailable Rentals", async () => {
  const candidates = clone(serviceCandidates);
  candidates.inventoryDiagnostics = [
    { id: 60, name: "Disposable Tableware", category: "Tableware", description: "", type: "for_sale", price: null, price_available: false, status_available: true, available_quantity: 50 },
    { id: 61, name: "Canopy Tent", category: "Tents", description: "", type: "for_rent", price: 1000, price_available: true, status_available: false, available_quantity: 0 }
  ];
  await withServer(createRouteApp(async () => aiSelection(), candidates), async baseUrl => {
    const payload = { ...estimatorPayload([]), needed_rentals: [{ key: "tents", label: "Tents", quantity: 1 }], needed_shop_items: [{ key: "tableware", label: "Tableware", quantity: 50 }] };
    const { response, body } = await postEstimate(baseUrl, payload);
    assert.equal(response.status, 200);
    assert.deepEqual(body.unresolved_needs, [
      { label: "Tents", message: "No currently available matching rental." },
      { label: "Tableware", message: "Price not available from the current catalog." }
    ]);
    assert.deepEqual(body.requirement_results, [
      { key: "tents", kind: "rental", label: "Tents", requested_quantity: 1, status: "unavailable", reason: "No currently available matching rental." },
      { key: "tableware", kind: "shop_item", label: "Tableware", requested_quantity: 50, status: "unpriced", reason: "Price not available from the current catalog." }
    ]);
  });
});

test("guest and logged-in-shaped Service requests return the same calculation", async () => {
  await withServer(createRouteApp(async () => aiSelection({ serviceIds: [10, 20] })), async baseUrl => {
    const payload = estimatorPayload(["Catering", "Photography & Video"]);
    const guest = await postEstimate(baseUrl, payload);
    const customer = await postEstimate(baseUrl, payload, { cookie: "connect.sid=test-customer-session" });
    assert.equal(guest.response.status, 200);
    assert.equal(customer.response.status, 200);
    assert.deepEqual(customer.body, guest.body);
  });
});

test("provider timeout skips repair and uses trusted candidates", async () => {
  let calls = 0;
  await withServer(createRouteApp(async () => { calls += 1; throw new Error("provider timeout"); }), async baseUrl => {
    const { response, body } = await postEstimate(baseUrl, estimatorPayload(["Catering", "Photography & Video"]));
    assert.equal(response.status, 200);
    assert.equal(calls, 1);
    assert.deepEqual(body.additions.services.map(row => row.name), ["Merienda", "Essential Event Photography"]);
  });
});
