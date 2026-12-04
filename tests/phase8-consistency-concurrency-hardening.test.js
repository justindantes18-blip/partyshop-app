const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
const cleanup = read("src/services/booking/rental-checkout-holds.js");
const recovery = read("src/services/checkout/paymongo-creation-recovery.js");
const consistency = read("src/services/booking/trusted-booking-manifest-consistency.js");
const structured = read("src/services/services/structured-service-selection-validation.js");
const packageWrite = read("src/routes/packages/package-write-routes.js");
const packageRelations = read("src/services/packages/package-relations.js");
const preview = read("src/services/booking/customer-flexible-availability.js");
const reservations = read("src/services/booking/service-team-reservations.js");
const customerRoute = read("src/routes/booking/customer-availability-routes.js");
const customerClient = read("public/js/customer/app.js");
const manifest = read("src/services/booking/trusted-booking-manifest.js");
const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
const bookingCreate = read("src/routes/booking/booking-create-routes.js");

const {
  createTrustedManifestConsistencyEnvelope,
  verifyTrustedBookingManifestInTransaction
} = require("../src/services/booking/trusted-booking-manifest-consistency");

function fingerprintForConfiguration(configuration, packageOverrides = {}) {
  return createTrustedManifestConsistencyEnvelope({
    packageComponents: {
      package: {
        id: 10,
        price: 1000,
        status: "active",
        event_type: "Wedding",
        applies_to_all_events: 0,
        event_types: ["Wedding"],
        ...packageOverrides
      },
      services: [],
      inventoryItems: []
    },
    services: [{
      service_id: 5,
      service_status: "active",
      service_base_price: 500,
      preparation_minutes: 60,
      setup_minutes: 30,
      service_team_assignment_id: 1,
      service_team_id: 1,
      service_team_code: "PHOTO_VIDEO",
      service_team_is_active: 1,
      consistency_configuration: configuration
    }]
  }).fingerprint;
}

test("1 provider_manual_review remains a capacity-protecting state", () => {
  assert.match(cleanup, /PROVIDER_MANUAL_REVIEW/);
});

test("2 provider_manual_review is never sent through the release transition", () => {
  assert.match(cleanup, /STALE_CANDIDATE_STATUSES[\s\S]*PROVIDER_MANUAL_REVIEW/);
  assert.doesNotMatch(cleanup, /status\s*=\s*'failed'[\s\S]{0,120}PROVIDER_MANUAL_REVIEW/);
});

test("3 manual-review rows do not occupy the automatic cleanup LIMIT", () => {
  assert.match(cleanup, /filter\(status => !\[[\s\S]*PROVIDER_MANUAL_REVIEW/);
});

test("4 automatic cleanup stays bounded and deterministic", () => {
  assert.match(cleanup, /STALE_CLEANUP_BATCH_SIZE = 50/);
  assert.match(cleanup, /ORDER BY ca\.updated_at ASC, ca\.id ASC/);
});

test("5 provider_ambiguous remains in automatic same-key recovery", () => {
  assert.match(cleanup, /attemptStatus === PROVIDER_AMBIGUOUS_STATUS/);
  assert.match(recovery, /idempotency/i);
});

test("6 ambiguity outside the recoverable window becomes manual review", () => {
  assert.match(recovery, /contextIsRecoverable/);
  assert.match(recovery, /PROVIDER_MANUAL_REVIEW_STATUS/);
});

test("7 package event compatibility participates in final verification", async () => {
  const packageRow = { id: 10, price: 1000, status: "active", event_type: "Wedding", applies_to_all_events: 0 };
  const manifest = { consistency: createTrustedManifestConsistencyEnvelope({ packageComponents: { package: { ...packageRow, event_types: ["Wedding"] }, services: [], inventoryItems: [] } }) };
  let eventType = "Wedding";
  const query = async (_connection, sql) => {
    if (sql.includes("FROM packages WHERE")) return [packageRow];
    if (sql.includes("FROM package_event_types")) return [{ event_type: eventType }];
    if (/FROM package_(services|items)/.test(sql)) return [];
    assert.fail(`Unexpected query: ${sql}`);
  };
  assert.equal(await verifyTrustedBookingManifestInTransaction({}, manifest, query), true);
  eventType = "Birthday";
  await assert.rejects(verifyTrustedBookingManifestInTransaction({}, manifest, query), { code: "BOOKING_MANIFEST_CHANGED", statusCode: 409 });
});

test("8 service event compatibility participates in final verification", () => {
  assert.match(consistency, /s\.applies_to_all_events/);
  assert.match(consistency, /FROM service_event_types/);
});

test("9 selected generic options retain status and relation identity", () => {
  assert.match(structured, /consistencyConfiguration\.options/);
  assert.match(consistency, /FROM service_options WHERE id IN/);
});

test("10 generic option addon price is a consistency fact", () => {
  assert.match(consistency, /is_optional_addon, addon_price, status/);
});

test("11 selected Catering serving style is protected", () => {
  assert.match(consistency, /FROM service_serving_styles WHERE id IN/);
  assert.match(consistency, /package_service_serving_styles/);
});

test("12 selected Catering dishes are protected", () => {
  assert.match(consistency, /FROM service_dishes WHERE id IN/);
});

test("13 package Catering dish addon prices are protected", async () => {
  const service = { service_id: 5, service_status: "active", service_base_price: 500, applies_to_all_events: 1 };
  const dish = { id: 9, service_id: 5, dish_name: "Pasta", dish_category: "Main", status: "available" };
  const packageDish = { package_service_id: 2, dish_id: 9, is_available: 1, additional_price: 50 };
  const manifest = { consistency: createTrustedManifestConsistencyEnvelope({ services: [{ ...service, consistency_configuration: {
    event_compatibility: { applies_to_all_events: 1 }, catering: { dishes: [dish], package_dishes: [{ ...packageDish }] }
  } }] }) };
  const query = async (_connection, sql) => {
    if (sql.includes("FROM services s")) return [service];
    if (sql.includes("FROM service_dishes")) return [dish];
    if (sql.includes("FROM package_service_dishes")) return [packageDish];
    if (/FROM service_(event_types|dish_category_rules|team_assignments)/.test(sql)) return [];
    assert.fail(`Unexpected query: ${sql}`);
  };
  assert.equal(await verifyTrustedBookingManifestInTransaction({}, manifest, query), true);
  packageDish.additional_price = 75;
  await assert.rejects(verifyTrustedBookingManifestInTransaction({}, manifest, query), { code: "BOOKING_MANIFEST_CHANGED", statusCode: 409 });
});

test("14 selected Photography coverage is protected", () => {
  assert.match(consistency, /package_service_coverage_types/);
  assert.match(consistency, /service_coverage_types/);
});

test("15 selected and included deliverables are protected", () => {
  assert.match(consistency, /package_service_deliverables/);
  assert.match(consistency, /service_deliverables/);
});

test("16 deliverable addon overrides are price-sensitive facts", () => {
  assert.match(consistency, /addon_price_override/);
  assert.match(structured, /addon_price_override/);
});

test("17 consistency queries target selected services and selected row IDs", () => {
  assert.match(consistency, /WHERE id IN \(\?\)/);
  assert.doesNotMatch(consistency, /SELECT \* FROM service_options/);
});

test("18 final manifest locking starts with the package parent", () => {
  assert.ok(consistency.indexOf("FROM packages WHERE id") < consistency.indexOf("FROM package_services"));
});

test("19 package update locks the package parent before mappings", () => {
  assert.ok(packageWrite.indexOf("SELECT image FROM packages") < packageWrite.indexOf("SELECT id FROM package_services"));
});

test("20 package service locks use sorted IDs in one acquisition", () => {
  assert.match(packageRelations, /sortedIds[\s\S]*ORDER BY id ASC FOR UPDATE/);
});

test("21 package inventory locks use sorted IDs", () => {
  assert.match(packageRelations, /inventory[\s\S]*ORDER BY id ASC FOR UPDATE/);
});

test("22 sales variant locks use sorted IDs", () => {
  const sales = read("src/services/sales/trusted-sales-items.js");
  assert.match(sales, /variantIds[\s\S]*sort\(\(left, right\)/);
  assert.match(sales, /inventory_variants[\s\S]*ORDER BY id ASC/);
});

test("23 package transaction contains no PayMongo or ORS call", () => {
  const body = packageWrite.slice(packageWrite.indexOf("async function savePackageTransaction"), packageWrite.indexOf("function parsePackagePayloadArray"));
  assert.doesNotMatch(body, /PayMongo|OpenRoute|routingService|getRoute/);
});

test("24 no broad deadlock retry was introduced", () => {
  assert.doesNotMatch(packageWrite + consistency, /retry.*transaction|ER_LOCK_DEADLOCK|1213/i);
});

test("25 customer preview holds no transaction while ORS is pending", () => {
  assert.doesNotMatch(preview, /withDbTransaction|runTransaction|BEGIN|COMMIT/);
  assert.match(preview, /checkRequiredTeamsReadOnly/);
});

test("26 preview remains explicitly informational and read-only", () => {
  assert.match(preview, /informational_only: true/);
  assert.match(reservations, /checkRequiredTeamsReadOnly/);
});

test("27 preview never creates a Service Team reservation", () => {
  assert.doesNotMatch(preview, /reservePrepared|INSERT INTO service_team_reservations/);
});

test("28 final checkout retains locked authoritative recheck", () => {
  assert.match(bookingCreate + combined, /verifyTrustedBookingManifestInTransaction/);
  assert.match(bookingCreate + combined, /validateBookingAvailabilityInTransaction/);
});

test("29 preview rate limiting remains before the handler", () => {
  assert.match(customerRoute, /requireCustomer/);
  assert.match(customerRoute, /availabilityLimiter/);
});

test("30 stale frontend preview requests are cancelled or ignored", () => {
  assert.match(customerClient, /AbortController/);
  assert.match(customerClient, /abort\(\)/);
});

test("31 optional package for-sale relations resolve into sale_items", () => {
  assert.match(manifest, /\["for_rent", "event_addon", "for_sale"\]/);
  assert.match(manifest, /sale_items: saleItems/);
});

test("32 optional for-sale relations never enter rental_items", () => {
  assert.match(manifest, /const rentalItems = physicalItems\.filter[\s\S]*for_rent[\s\S]*event_addon/);
  assert.doesNotMatch(manifest.match(/const rentalItems[\s\S]*?const saleItems/)[0], /for_sale/);
});

test("33 optional sale quantity and variant are rebuilt from trusted relation facts", () => {
  assert.match(manifest, /const trustedQuantity = Number\(row\.qty_needed\)/);
  assert.match(manifest, /variantsById\.get\(variantId\)/);
});

test("34 optional package sale uses the existing sales validation engine", () => {
  assert.match(combined, /optionalPackageSaleItems/);
  assert.match(combined, /validateTrustedSalesItems\(trustedSalesInput/);
});

test("35 preview cannot accept a browser Service Team assignment", () => {
  assert.doesNotMatch(preview, /service_team_id\s*[:=].*request|team_assignment.*request/i);
  assert.match(reservations, /resolveRequiredServiceTeamsInTransaction/);
});

test("36 preview cannot accept browser preparation or setup authority", () => {
  assert.doesNotMatch(preview, /preparation_minutes|setup_minutes/);
  assert.match(reservations, /s\.preparation_minutes/);
});

test("37 preview cannot inject rental availability", () => {
  assert.match(preview, /createBookingAvailabilitySnapshotLoader/);
  assert.doesNotMatch(preview, /available_quantity\s*=\s*.*request/i);
});

test("38 preview exposes no other-customer identifiers", () => {
  assert.doesNotMatch(preview, /booking_code|customer_name|customer_id|payment_id|checkout_group_id/);
});

test("39 preview performs no OpenAI call", () => {
  assert.doesNotMatch(preview + customerRoute, /OpenAI|chat\.completions|responses\.create/i);
});

test("40 PREPARATION_REQUIRED remains bookable", () => {
  assert.match(preview, /PROCEED_SERVICE_STATUSES[\s\S]*PREPARATION_REQUIRED/);
});

test("package event compatibility changes alter the manifest fingerprint", () => {
  const configuration = { event_compatibility: { applies_to_all_events: 0, event_types: ["Wedding"] } };
  assert.notEqual(
    fingerprintForConfiguration(configuration),
    fingerprintForConfiguration(configuration, { event_types: ["Birthday"] })
  );
});

test("selected generic option price changes alter the manifest fingerprint", () => {
  const config = price => ({
    event_compatibility: { applies_to_all_events: 1, event_types: [] },
    option_groups_applicable: true,
    option_groups: [{ id: 3, service_id: 5, group_name: "Extras", selection_mode: "multiple", status: "active" }],
    options: [{ id: 7, service_id: 5, group_id: 3, option_name: "Rush", is_optional_addon: 1, addon_price: price, status: "active" }]
  });
  assert.notEqual(fingerprintForConfiguration(config(100)), fingerprintForConfiguration(config(150)));
});

test("Catering dish addon price changes alter the manifest fingerprint", () => {
  const config = price => ({
    event_compatibility: { applies_to_all_events: 1, event_types: [] },
    catering: {
      dishes: [{ id: 9, service_id: 5, dish_name: "Pasta", dish_category: "Main", status: "available" }],
      package_dishes: [{ package_service_id: 2, dish_id: 9, is_available: 1, additional_price: price }]
    }
  });
  assert.notEqual(fingerprintForConfiguration(config(0)), fingerprintForConfiguration(config(50)));
});

test("deliverable addon override changes alter the manifest fingerprint", () => {
  const config = price => ({
    event_compatibility: { applies_to_all_events: 1, event_types: [] },
    photography: {
      package_id: 10,
      service_id: 5,
      deliverables: [{ deliverable_id: 12, deliverable_name: "Album", is_optional_addon: 1, addon_price_override: price, status: "active" }]
    }
  });
  assert.notEqual(fingerprintForConfiguration(config(500)), fingerprintForConfiguration(config(600)));
});
