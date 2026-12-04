const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  createTrustedBookingManifestResolver
} = require("../src/services/booking/trusted-booking-manifest");

const TEAM_BY_SERVICE = new Map([
  [1, [1, "PHOTO_VIDEO", "Photo & Video Team"]],
  [2, [1, "PHOTO_VIDEO", "Photo & Video Team"]],
  [3, [2, "CATERING", "Catering Team"]],
  [4, [3, "HOST_EMCEE", "Host / Emcee Team"]],
  [5, [4, "ENTERTAINMENT", "Entertainment Team"]],
  [6, [4, "ENTERTAINMENT", "Entertainment Team"]]
]);

function harness({ packageServices = [], packageItems = [], requireConfigurationFor = [] } = {}) {
  const packageComponents = {
    package: { id: 10, name: "Trusted Package", price: 1000 },
    services: packageServices,
    inventoryItems: packageItems
  };
  const validateStructuredServiceSelections = async selections => {
    for (const serviceId of requireConfigurationFor) {
      const selected = selections.find(row => Number(row.service_id) === serviceId);
      if (selected && !selected.configuration_complete) {
        throw Object.assign(new Error("Complete the required included service configuration."), { statusCode: 400 });
      }
    }
    return {
      services: selections.map(row => ({
        ...row,
        service_id: Number(row.service_id),
        service_name: `Service ${row.service_id}`,
        category: Number(row.service_id) === 3 ? "Catering" : "Others",
        additional_charge: 0
      })),
      total: 0
    };
  };
  const validateTrustedServiceAddons = async (items, { configurations }) => ({
    items: items.map(item => {
      const serviceId = Number(item.service_id || item.inventory_id);
      const config = configurations.find(row => Number(row.service_id) === serviceId);
      if (!config) throw new Error("missing add-on config");
      return { ...config, service_id: serviceId, service_name: `Service ${serviceId}`, category: "Others", additional_charge: 0 };
    }),
    total: items.length * 100
  });
  const query = async (_sql, [ids]) => ids.map(serviceId => {
    const team = TEAM_BY_SERVICE.get(Number(serviceId));
    return {
      service_id: Number(serviceId),
      preparation_minutes: 60,
      setup_minutes: 30,
      service_team_id: team[0],
      team_code: team[1],
      team_name: team[2],
      available_team_count: 1,
      service_team_is_active: 1
    };
  });
  const inventoryResolver = async () => ({
    bookingItems: packageItems
      .filter(row => Number(row.is_included) === 1 && Number(row.is_priced_addon) !== 1)
      .map(row => ({
        inventory_id: Number(row.inventory_id),
        qty: Number(row.qty_needed),
        item_name: row.item_name,
        item_type: row.item_type,
        package_id: 10,
        price: 0
      })),
    eventAddons: []
  });
  return createTrustedBookingManifestResolver({
    query,
    packageLoader: async () => packageComponents,
    inventoryResolver,
    validateStructuredServiceSelections,
    validateTrustedServiceAddons
  });
}

test("every included Package Service survives browser omission across business categories", async () => {
  const packageServices = [1, 2, 3, 4, 5, 6].map((serviceId, index) => ({
    package_service_id: 100 + index,
    service_id: serviceId,
    qty: 1,
    is_included: 1,
    status: "active"
  }));
  const manifest = await harness({ packageServices })({
    packageId: 10,
    eventType: "Birthday",
    structuredServices: []
  });
  assert.deepEqual(manifest.services.map(row => row.service_id), [1, 2, 3, 4, 5, 6]);
  assert.ok(manifest.services.every(row => row.source_type === "package_included"));
  assert.deepEqual(
    new Set(manifest.service_teams.map(team => team.team_code)),
    new Set(["PHOTO_VIDEO", "CATERING", "HOST_EMCEE", "ENTERTAINMENT"])
  );
});

test("standalone service add-on reloads timing and team facts instead of trusting the client", async () => {
  const resolve = harness();
  const manifest = await resolve({
    source: "ai",
    serviceAddons: [{ service_id: 4, item_type: "event_service", qty: 1 }],
    serviceAddonConfigurations: [{
      service_id: 4,
      preparation_minutes: 9999,
      setup_minutes: 9999,
      service_team_id: 9999,
      price: 0
    }]
  });
  assert.equal(manifest.services[0].preparation_minutes, 60);
  assert.equal(manifest.services[0].setup_minutes, 30);
  assert.equal(manifest.services[0].service_team_code, "HOST_EMCEE");
  assert.equal(manifest.services[0].source_type, "ai_selected");
});

test("included service missing mandatory customer configuration is rejected, not omitted", async () => {
  const resolve = harness({
    packageServices: [{ package_service_id: 101, service_id: 3, qty: 1, is_included: 1, status: "active" }],
    requireConfigurationFor: [3]
  });
  await assert.rejects(
    resolve({ packageId: 10, structuredServices: [] }),
    /required included service configuration/
  );
});

test("optional Package Service is absent until selected and validated", async () => {
  const resolve = harness({
    packageServices: [{ package_service_id: 105, service_id: 5, qty: 1, is_included: 0, status: "active" }]
  });
  const absent = await resolve({ packageId: 10, structuredServices: [] });
  assert.equal(absent.services.length, 0);
  const selected = await resolve({
    packageId: 10,
    structuredServices: [{ service_id: 5, configuration_complete: true }]
  });
  assert.equal(selected.services.length, 1);
  assert.equal(selected.services[0].source_type, "package_optional");
});

test("Package service plus the same standalone add-on is rejected before pricing", async () => {
  const resolve = harness({
    packageServices: [{ package_service_id: 101, service_id: 1, qty: 1, is_included: 1, status: "active" }]
  });
  await assert.rejects(
    resolve({
      packageId: 10,
      serviceAddons: [{ service_id: 1, item_type: "event_service", qty: 1 }],
      serviceAddonConfigurations: [{ service_id: 1 }]
    }),
    error => error.code === "DUPLICATE_BOOKING_SERVICE"
  );
});

test("Photography and Videography deduplicate to one Photo & Video Team commitment", async () => {
  const resolve = harness({
    packageServices: [1, 2].map((serviceId, index) => ({
      package_service_id: 101 + index,
      service_id: serviceId,
      qty: 1,
      is_included: 1,
      status: "active"
    }))
  });
  const manifest = await resolve({ packageId: 10 });
  assert.equal(manifest.services.length, 2);
  assert.equal(manifest.service_teams.length, 1);
  assert.equal(manifest.service_teams[0].team_code, "PHOTO_VIDEO");
  assert.deepEqual(manifest.service_teams[0].service_ids, [1, 2]);
});

test("trusted package item quantity overrides an injected browser quantity", async () => {
  const resolve = harness({
    packageItems: [{
      package_item_id: 201,
      inventory_id: 50,
      qty_needed: 4,
      is_included: 0,
      is_priced_addon: 1,
      item_name: "Trusted Chairs",
      item_type: "for_rent",
      status: "active",
      price: 25
    }]
  });
  const manifest = await resolve({
    packageId: 10,
    bookingItems: [{
      package_id: 10,
      package_item_id: 201,
      inventory_id: 50,
      qty: 999,
      item_type: "for_rent"
    }]
  });
  assert.equal(manifest.rental_items[0].qty, 4);
  assert.equal(manifest.rental_items[0].source_type, "package_optional");
});

test("regular and combined routes consume the same central manifest resolver", () => {
  const regular = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-create-routes.js"),
    "utf8"
  );
  const combined = fs.readFileSync(
    path.join(__dirname, "../src/routes/checkout/combined-checkout-prepare-routes.js"),
    "utf8"
  );
  assert.match(regular, /await resolveTrustedBookingManifest\(/);
  assert.match(combined, /await resolveTrustedBookingManifest\(/);
  assert.match(combined, /source: aiCheckout \? "ai" : "customer"/);
});

test("prepared bookings use stored manifests and never reload current Package contents", () => {
  const prepared = fs.readFileSync(
    path.join(__dirname, "../src/services/checkout/prepared-booking-checkout.js"),
    "utf8"
  );
  assert.match(prepared, /authoritative stored manifest/);
  assert.doesNotMatch(prepared, /FROM packages/);
  assert.doesNotMatch(prepared, /FROM package_services/);
});
