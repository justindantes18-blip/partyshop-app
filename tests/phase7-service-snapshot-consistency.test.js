const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  resolveServiceSelectionFinancialSnapshot
} = require("../src/services/booking/booking-service-selection-storage");

const {
  createTrustedManifestConsistencyEnvelope
} = require("../src/services/booking/trusted-booking-manifest-consistency");

const {
  loadTrustedBookingReceipt
} = require("../src/services/booking/trusted-booking-receipt");

test("package-included service does not add a separate base charge", () => {
  const snapshot = resolveServiceSelectionFinancialSnapshot({
    selection: { source_type: "package_included", trusted_price_metadata: { base_price: 6500, pricing_engine_total: 0 } },
    canonicalBasePrice: 6500
  });
  assert.equal(snapshot.basePriceSnapshot, null);
  assert.equal(snapshot.totalValue, 0);
});

test("package-optional service persists trusted base plus additional charge", () => {
  const snapshot = resolveServiceSelectionFinancialSnapshot({
    selection: { source_type: "package_optional", trusted_price_metadata: { base_price: 6500, pricing_engine_total: 8000 } },
    canonicalBasePrice: 6500,
    additionalCharge: 1500
  });
  assert.equal(snapshot.basePriceSnapshot, 6500);
  assert.equal(snapshot.totalValue, 8000);
});

test("standalone service financial snapshot remains unchanged", () => {
  const snapshot = resolveServiceSelectionFinancialSnapshot({
    selection: { source_type: "standalone" },
    canonicalBasePrice: 9500,
    quantity: 1
  });
  assert.equal(snapshot.basePriceSnapshot, 9500);
  assert.equal(snapshot.totalValue, 9500);
});

test("receipt reflects the stored optional service amount actually charged", async () => {
  const query = async sql => {
    if (sql.includes("FROM booking_service_selections")) {
      return [{
        service_id: 5,
        service_name: "Photography",
        category: "Photography",
        price_unit: "per event",
        qty: 1,
        unit_price: 6500,
        additional_charge: 1500,
        subtotal: 8000,
        source_type: "package",
        selection_json: JSON.stringify({ source_type: "package_optional" })
      }];
    }
    return [];
  };
  const receipt = await loadTrustedBookingReceipt({
    bookingRow: { id: 7, booking_code: "BK-HISTORY", amount: 28000 },
    customerId: 3
  }, query);
  assert.equal(receipt.services[0].source_type, "package_optional");
  assert.equal(receipt.services[0].unit_price, 6500);
  assert.equal(receipt.services[0].additional_charge, 1500);
  assert.equal(receipt.services[0].subtotal, 8000);
});

test("prepared and historical service receipts read snapshots without current catalog repricing", async () => {
  const queries = [];
  await loadTrustedBookingReceipt({
    bookingRow: { id: 8, booking_code: "BK-STABLE", amount: 6500 },
    customerId: 3
  }, async sql => {
    queries.push(sql);
    return sql.includes("FROM booking_service_selections")
      ? [{ service_id: 5, service_name: "Stored Service", qty: 1, unit_price: 6500, additional_charge: 0, subtotal: 6500, source_type: "standalone", selection_json: "{}" }]
      : [];
  });
  const serviceQuery = queries.find(sql => sql.includes("FROM booking_service_selections"));
  assert.ok(serviceQuery);
  assert.doesNotMatch(serviceQuery, /JOIN\s+services\b/i);
});

test("manifest fingerprint changes when package price, service price, or relation quantity changes", () => {
  const facts = overrides => createTrustedManifestConsistencyEnvelope({
    packageComponents: {
      package: { id: 10, price: overrides.packagePrice || 20000, status: "active" },
      services: [{ package_service_id: 3, service_id: 5, qty: 1, is_included: 0 }],
      inventoryItems: [{ package_item_id: 4, inventory_id: 8, qty_needed: overrides.qty || 30, is_included: 1, item_type: "for_rent", status: "active", price: 10 }]
    },
    services: [{ service_id: 5, service_status: "active", trusted_price_metadata: { base_price: overrides.servicePrice || 6500 }, service_base_price: overrides.servicePrice || 6500, preparation_minutes: 60, setup_minutes: 30, service_team_assignment_id: 1, service_team_id: 1, service_team_code: "PHOTO_VIDEO", service_team_is_active: 1 }],
    physicalItems: [{ inventory_id: 8, item_type: "for_rent", inventory_status: "active", inventory_price: 10 }]
  }).fingerprint;
  const original = facts({});
  assert.notEqual(facts({ packagePrice: 21000 }), original);
  assert.notEqual(facts({ servicePrice: 7000 }), original);
  assert.notEqual(facts({ qty: 31 }), original);
});

test("manifest fingerprint includes a selected trusted variant", () => {
  const envelope = variant => createTrustedManifestConsistencyEnvelope({
    physicalItems: [{
      inventory_id: 8,
      item_type: "for_rent",
      inventory_status: "active",
      inventory_price: 10,
      variant_id: 14,
      variant_quantity: variant.quantity,
      variant_status: variant.status,
      selected_color: "White",
      selected_size: "Standard"
    }]
  });
  assert.notEqual(
    envelope({ quantity: 30, status: "available" }).fingerprint,
    envelope({ quantity: 29, status: "available" }).fingerprint
  );
  assert.notEqual(
    envelope({ quantity: 30, status: "available" }).fingerprint,
    envelope({ quantity: 30, status: "inactive" }).fingerprint
  );
});

test("final booking transactions invoke manifest consistency verification", () => {
  for (const relative of [
    "../src/routes/booking/booking-create-routes.js",
    "../src/routes/checkout/combined-checkout-prepare-routes.js"
  ]) {
    const source = fs.readFileSync(path.join(__dirname, relative), "utf8");
    assert.match(source, /verifyTrustedBookingManifestInTransaction/);
  }
});
