const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

const transaction = read("src/database/transaction.js");
const catalogLocks = read("src/services/services/service-catalog-locks.js");
const serviceWrite = read("src/routes/services/service-write-routes.js");
const serviceDelete = read("src/routes/services/service-delete-routes.js");
const cateringSync = read("src/services/services/service-catering-sync.js");
const photographySync = read("src/services/services/service-photography-input.js");
const structuredSync = read("src/services/services/service-structured-options.js");
const structuredValidation = read("src/services/services/structured-service-selection-validation.js");
const schedulingConfiguration = read("src/services/services/service-scheduling-configuration.js");
const packageWrite = read("src/routes/packages/package-write-routes.js");
const consistency = read("src/services/booking/trusted-booking-manifest-consistency.js");
const manifest = read("src/services/booking/trusted-booking-manifest.js");
const sales = read("src/services/sales/trusted-sales-items.js");
const preview = read("src/services/booking/customer-flexible-availability.js");
const previewRoute = read("src/routes/booking/customer-availability-routes.js");
const bookingCreate = read("src/routes/booking/booking-create-routes.js");
const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
const bookingCreation = read("src/services/booking/booking-creation.js");
const prepared = read("src/services/checkout/prepared-booking-checkout.js");

const {
  createTrustedManifestConsistencyEnvelope
} = require("../src/services/booking/trusted-booking-manifest-consistency");

const {
  validateTrustedSalesItems
} = require("../src/services/sales/trusted-sales-items");

function serviceFingerprint(price) {
  return createTrustedManifestConsistencyEnvelope({
    services: [{
      service_id: 7,
      service_status: "active",
      service_base_price: price,
      preparation_minutes: 60,
      setup_minutes: 30,
      service_team_assignment_id: 2,
      service_team_id: 1,
      service_team_code: "PHOTO_VIDEO",
      service_team_is_active: 1,
      consistency_configuration: {
        service_facts: { service_name: "Photography", category: "Photography" },
        event_compatibility: { applies_to_all_events: 1, event_types: [] }
      }
    }]
  }).fingerprint;
}

function fakeSalesConnection({ quantity = 20, sqlSeen = [] } = {}) {
  return {
    query(sql, _params, callback) {
      sqlSeen.push(sql);
      if (sql.includes("COUNT(*) AS total") && sql.includes("inventory_variants")) {
        callback(null, []);
        return;
      }
      if (sql.includes("FROM inventory_variants")) {
        callback(null, []);
        return;
      }
      if (sql.includes("FROM inventory")) {
        callback(null, [{
          id: 50,
          item_name: "Party Favor",
          item_type: "for_sale",
          status: "available",
          quantity,
          price: 25,
          image: ""
        }]);
        return;
      }
      callback(new Error(`Unexpected SQL in sales harness: ${sql}`));
    }
  };
}

test("1 final checkout locks package relations before Services", () => {
  assert.ok(consistency.indexOf("FROM package_services") < consistency.indexOf("FROM services s"));
  assert.ok(consistency.indexOf("FROM package_items") < consistency.indexOf("FROM services s"));
});

test("2 Service edit affecting Packages uses the compatible package-first order", () => {
  const affected = serviceWrite.indexOf("await lockAffectedPackageCatalogForServiceMutation");
  const service = serviceWrite.indexOf("SELECT image, included_staff_materials FROM services");
  assert.ok(affected >= 0 && affected < service);
  assert.match(serviceWrite, /advisoryLocks:\s*\[catalogServiceMutationLockName\(id\)\]/);
  assert.match(catalogLocks, /const currentRows[\s\S]*sameIds\(discoveredPackageIds, currentPackageIds\)/);
  assert.match(catalogLocks, /SERVICE_PACKAGE_RELATIONS_CHANGED/);
});

test("3 Catering Service edit cannot invert package and Service locks", () => {
  const update = serviceWrite.slice(serviceWrite.indexOf('router.put("/services/:id"'));
  assert.ok(update.indexOf("await lockAffectedPackageCatalogForServiceMutation") < update.indexOf("await syncServiceCateringChildren"));
  assert.match(cateringSync, /service_serving_styles[\s\S]*ORDER BY id ASC FOR UPDATE/);
  assert.match(cateringSync, /service_dish_category_rules[\s\S]*ORDER BY id ASC FOR UPDATE/);
  assert.match(cateringSync, /service_dishes[\s\S]*ORDER BY id ASC FOR UPDATE/);
});

test("4 Photography Service edit cannot invert package and Service locks", () => {
  const update = serviceWrite.slice(serviceWrite.indexOf('router.put("/services/:id"'));
  assert.ok(update.indexOf("await lockAffectedPackageCatalogForServiceMutation") < update.indexOf("await syncServicePhotographyChildren"));
  assert.match(photographySync, /service_coverage_types[\s\S]*ORDER BY id ASC FOR UPDATE/);
  assert.match(photographySync, /service_deliverables[\s\S]*ORDER BY id ASC FOR UPDATE/);
});

test("5 category-change cleanup runs only after compatible catalog locking", () => {
  const updateTransaction = serviceWrite.slice(serviceWrite.indexOf("await lockAffectedPackageCatalogForServiceMutation"));
  assert.ok(updateTransaction.indexOf("await lockAffectedPackageCatalogForServiceMutation") < updateTransaction.indexOf("UPDATE package_services SET dish_rule_mode"));
});

test("6 multiple affected Package IDs are locked ascending", () => {
  assert.match(catalogLocks, /FROM packages[\s\S]*ORDER BY id ASC[\s\S]*FOR UPDATE/);
  assert.match(catalogLocks, /FROM package_services[\s\S]*ORDER BY package_id ASC, id ASC[\s\S]*FOR UPDATE/);
});

test("7 multiple Service and configuration IDs are deterministic", () => {
  assert.match(packageWrite, /catalogServiceMutationLockNames\(services\)/);
  assert.match(structuredSync, /service_option_groups[\s\S]*ORDER BY id ASC FOR UPDATE/);
  assert.match(structuredSync, /service_options[\s\S]*ORDER BY id ASC FOR UPDATE/);
  assert.match(schedulingConfiguration, /service_team_assignments[\s\S]*ORDER BY id ASC[\s\S]*FOR UPDATE[\s\S]*FROM service_teams[\s\S]*FOR UPDATE/);
  assert.ok(consistency.indexOf("FROM service_team_assignments") < consistency.indexOf("FROM service_teams"));
  assert.ok(consistency.indexOf("FROM service_teams") < consistency.indexOf("FROM inventory"));
});

test("8 Service delete rejects Package use and performs no package mutation after its Service lock", () => {
  assert.match(serviceDelete, /This service is included in a package\. Remove it from the package first\./);
  const afterUsageGuard = serviceDelete.slice(serviceDelete.indexOf("const dishRows"));
  assert.doesNotMatch(afterUsageGuard, /DELETE[^\n]*package_service|UPDATE[^\n]*package_service/i);
});

test("9 no broad retry of arbitrary DB errors exists", () => {
  assert.doesNotMatch(transaction + serviceWrite + packageWrite, /ER_LOCK_DEADLOCK|ER_LOCK_WAIT_TIMEOUT|retryable|retryAttempt/i);
});

test("10 no retry policy exists that could retry unrecognized errors", () => {
  assert.doesNotMatch(transaction, /retry|1213|1205|40001/i);
});

test("11 transaction attempt count is one because no retry was introduced", () => {
  assert.equal((transaction.match(/beginTransaction/g) || []).length, 1);
  assert.doesNotMatch(transaction, /for\s*\([^)]*attempt|while\s*\([^)]*attempt/i);
});

test("12 no PayMongo call occurs inside catalog mutation transactions", () => {
  assert.doesNotMatch(catalogLocks + cateringSync + photographySync + structuredSync, /PayMongo|createPayMongoCheckoutSession/);
});

test("13 no ORS call occurs inside catalog mutation transactions", () => {
  assert.doesNotMatch(catalogLocks + cateringSync + photographySync + structuredSync, /OpenRouteService|ORS|calculateRoute|getRoute/);
});

test("14 notification and activity logging remain outside the Service DB transaction", () => {
  const updateStart = serviceWrite.indexOf("const transactionResult = await withDbTransaction", serviceWrite.indexOf('router.put("/services/:id"'));
  const updateActivity = serviceWrite.indexOf("logAdminActivity", updateStart);
  const transactionEnd = serviceWrite.indexOf("advisoryLocks: [catalogServiceMutationLockName(id)]", updateStart);
  assert.ok(updateStart >= 0 && transactionEnd > updateStart && updateActivity > transactionEnd);
});

test("15 uploaded-file cleanup remains outside retry and old files are removed post-commit", () => {
  assert.doesNotMatch(transaction, /safeDeleteUploadFile|uploads/);
  assert.ok(serviceWrite.indexOf("safeDeleteUploadFile(transactionResult.oldCoverImageToDelete)") > serviceWrite.indexOf("advisoryLocks: [catalogServiceMutationLockName(id)]"));
  assert.ok(packageWrite.indexOf("result.oldImagePaths") > packageWrite.indexOf("withDbTransaction"));
});

test("16 selected price and configuration changes still alter the manifest fingerprint", () => {
  assert.notEqual(serviceFingerprint(5000), serviceFingerprint(5500));
  assert.match(consistency, /addon_price/);
});

test("17 relevant Package or Service changes still return a 409 review response", () => {
  assert.match(consistency, /code:\s*"BOOKING_MANIFEST_CHANGED"/);
  assert.match(consistency, /statusCode:\s*409/);
  assert.match(consistency, /factsFingerprint\(actualFacts\) !== expected\.fingerprint/);
});

test("18 an unrelated optional option addition is excluded while mandatory groups remain protected", () => {
  assert.match(structuredValidation, /normalizeDatabaseFlag\(group\.is_required\) === 1[\s\S]*consistencyGroupIds\.has/);
  assert.match(consistency, /is_required = 1[\s\S]*OR id IN/);
  assert.match(consistency, /hosting styles'[\s\S]*'languages/);
  assert.doesNotMatch(consistency, /SELECT \* FROM service_option_groups/);
});

test("19 historical and prepared bookings continue from stored Service snapshots", () => {
  assert.match(prepared, /booking_service_selections/);
  assert.match(prepared, /authoritative stored manifest/);
  assert.doesNotMatch(prepared, /resolveTrustedBookingManifest/);
});

test("20 optional Package for-sale add-ons remain sale_items", () => {
  assert.match(manifest, /sale_items:\s*saleItems/);
  assert.match(manifest, /source_type:\s*"package_optional"/);
});

test("21 optional sale items never reach the rental engine", () => {
  const rentalSection = manifest.slice(manifest.indexOf("const rentalItems"), manifest.indexOf("const saleItems"));
  assert.match(rentalSection, /for_rent/);
  assert.match(rentalSection, /event_addon/);
  assert.doesNotMatch(rentalSection, /for_sale/);
});

test("22 duplicate inventory and variant inputs are normalized before stock validation", async () => {
  const result = await validateTrustedSalesItems([
    { inventory_id: 50, qty: 2 },
    { inventory_id: 50, qty: 3 }
  ], fakeSalesConnection(), true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].qty, 5);
});

test("23 Package add-on and explicit extra purchase quantities are totaled", async () => {
  const result = await validateTrustedSalesItems([
    { inventory_id: 50, variant_id: null, qty: 4 },
    { inventory_id: 50, variant_id: null, qty: 6 }
  ], fakeSalesConnection({ quantity: 10 }), true);
  assert.equal(result.items[0].qty, 10);
  assert.equal(result.subtotal, 250);
});

test("24 trusted stock validation sees the combined total quantity", async () => {
  const sqlSeen = [];
  await assert.rejects(
    validateTrustedSalesItems([
      { inventory_id: 50, qty: 4 },
      { inventory_id: 50, qty: 3 }
    ], fakeSalesConnection({ quantity: 6, sqlSeen }), true),
    error => error.statusCode === 409
  );
  assert.ok(sqlSeen.some(sql => /FROM inventory[\s\S]*FOR UPDATE/.test(sql)));
  assert.match(combined, /validateTrustedSalesItems\(trustedSalesInput, connection, true\)/);
});

test("25 customer preview does not invoke OpenAI", () => {
  assert.doesNotMatch(preview + previewRoute, /OpenAI|chat\.completions|responses\.create/i);
});

test("26 customer preview does not create reservations", () => {
  assert.doesNotMatch(preview, /INSERT INTO service_team_reservations|reservePreparedInTransaction|reserveBookingEventDatesInTransaction/);
  assert.match(preview, /checkRequiredTeamsReadOnly/);
});

test("27 customer preview does not hold a DB transaction over ORS", () => {
  assert.doesNotMatch(preview, /withDbTransaction|beginTransaction|commit\(/);
  assert.match(preview, /lockRows:\s*false/);
});

test("28 PREPARATION_REQUIRED remains bookable in preview", () => {
  assert.match(preview, /PROCEED_SERVICE_STATUSES[\s\S]*PREPARATION_REQUIRED/);
});

test("29 final checkout still rechecks after a CLEAR preview", () => {
  assert.match(bookingCreate + combined, /verifyTrustedBookingManifestInTransaction/);
  assert.match(bookingCreate + combined, /checkRequiredTeamsInTransaction/);
  assert.match(preview, /final_checkout_rechecks:\s*true/);
});

test("30 regular booking uses the Trusted Booking Manifest pipeline", () => {
  const resolve = bookingCreate.indexOf("trustedManifest = await resolveTrustedBookingManifest");
  const verify = bookingCreate.indexOf("await verifyTrustedBookingManifestInTransaction", resolve);
  assert.ok(resolve >= 0 && resolve < verify);
  assert.ok(verify < bookingCreate.indexOf("INSERT INTO bookings", verify));
});

test("31 combined checkout uses the Trusted Booking Manifest pipeline", () => {
  const resolve = combined.indexOf("trustedManifest = await resolveTrustedBookingManifest");
  const verify = combined.indexOf("await verifyTrustedBookingManifestInTransaction", resolve);
  const create = combined.indexOf("bookingRecord = await createBookingInTransaction", verify);
  assert.ok(resolve >= 0 && resolve < verify);
  assert.ok(verify < create);
});

test("32 AI Builder real checkout is normalized through the Trusted Manifest", () => {
  assert.match(bookingCreate, /deriveTrustedAiCheckoutPayload/);
  assert.match(combined, /deriveTrustedAiCheckoutPayload/);
  assert.match(bookingCreate + combined, /source:\s*aiCheckout \? "ai" : "customer"/);
});

test("33 mixed booking uses both rental and Service Team gates", () => {
  assert.match(bookingCreate + combined, /validateBookingAvailabilityInTransaction/);
  assert.match(bookingCreate + bookingCreation, /checkRequiredTeamsInTransaction/);
  assert.match(bookingCreate + bookingCreation, /reservePreparedInTransaction/);
});

test("34 prepared existing booking uses stored snapshots and current capacity gates", () => {
  assert.match(prepared, /booking_service_selections/);
  assert.match(prepared, /prepareStoredServiceSelections/);
  assert.match(prepared, /checkExistingBookingInTransaction/);
  assert.match(prepared, /validateBookingAvailabilityInTransaction/);
});
