const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const {
  evaluateServiceEventCompatibility,
  serviceSupportsEvent
} = require("../src/services/services/service-event-compatibility");
const {
  normalizePackageEventSelection,
  packageSupportsEvent
} = require("../src/services/packages/package-event-compatibility");

const checkoutSource = read("public/js/customer/features/checkout.js");
const cartSource = read("public/js/customer/features/cart.js");
const serviceManagerSource = read("public/js/admin/features/ops-service-manager.js");
const packageManagerSource = read("public/js/admin/features/ops-package-manager.js");
const serviceCompatibilitySource = read("src/services/services/service-event-compatibility.js");
const serviceOptionSyncSource = read("src/services/services/service-structured-options.js");
const packageWriteSource = read("src/routes/packages/package-write-routes.js");
const aiBuilderSource = read("src/services/ai/package-builder/ai-package-builder-core.js");

test("1. all-events Host allows Debut", () => {
  const host = { service_name: "Birthday and Family Event Host", category: "Host / Emcee", applies_to_all_events: true, event_types: [] };
  assert.equal(serviceSupportsEvent(host, "Debut"), true);
  assert.equal(evaluateServiceEventCompatibility(host, "Debut", ["Birthday"]).supported, true);
});

test("2. restricted Host allows each authoritative mapped event", () => {
  const host = { category: "Host / Emcee", applies_to_all_events: false, event_types: ["Birthday", "Debut"] };
  assert.equal(serviceSupportsEvent(host, "Birthday"), true);
  assert.equal(serviceSupportsEvent(host, "Debut"), true);
});

test("3. Birthday-only Host rejects Debut", () => {
  const host = { service_name: "Birthday Host", category: "Host / Emcee", applies_to_all_events: false, event_types: ["Birthday"] };
  const result = evaluateServiceEventCompatibility(host, "Debut");
  assert.equal(result.supported, false);
  assert.match(result.message, /Birthday Host/);
});

test("4. legacy Host Supported Event Types cannot override Service availability and is absent from the editor", () => {
  const restricted = { category: "Host / Emcee", applies_to_all_events: false, event_types: ["Birthday"] };
  assert.equal(evaluateServiceEventCompatibility(restricted, "Debut", ["Debut"]).supported, false);
  assert.doesNotMatch(serviceCompatibilitySource, /legacySupportedEventTypes|Transitional compatibility/);

  const managerMarkup = serviceManagerSource.slice(
    serviceManagerSource.indexOf("function renderHostOptionManager"),
    serviceManagerSource.indexOf("const hostOptionPresets")
  );
  assert.doesNotMatch(managerMarkup, /"Supported Event Types"|>Supported Event Types</);
  assert.match(serviceOptionSyncSource, /supported event types/);
});

test("5. all-events Package normalizes to ON with cleared restricted mappings and persists through editor save/reload wiring", () => {
  assert.deepEqual(
    normalizePackageEventSelection({ appliesToAllEvents: true, eventTypes: ["Others"] }),
    { appliesToAllEvents: true, eventTypes: [], legacyEventType: null }
  );
  assert.match(packageManagerSource, /const allEvents = packageAppliesToAllEvents\(pkg\);[\s\S]*pkgAllEventTypes"\)\.checked = allEvents/);
  assert.match(packageManagerSource, /formData\.append\("applies_to_all_events", appliesToAllEvents \? "1" : "0"\)/);
  assert.match(packageManagerSource, /syncPackageEventTypeControls\(\{ clearRestricted: true \}\)/);
});

test("6. restricted Package normalizes to OFF with its selected event types", () => {
  assert.deepEqual(
    normalizePackageEventSelection({ appliesToAllEvents: false, eventTypes: ["Others"] }),
    { appliesToAllEvents: false, eventTypes: ["Others"], legacyEventType: "Others" }
  );
  assert.match(packageManagerSource, /input\.checked = !allEvents && selectedEventTypes\.has\(input\.value\)/);
});

test("7. Package save retains included-Service event coverage validation", () => {
  const birthdayHost = { applies_to_all_events: false, event_types: ["Birthday"] };
  assert.equal(serviceSupportsEvent(birthdayHost, "Birthday"), true);
  assert.equal(serviceSupportsEvent(birthdayHost, "Debut"), false);
  assert.match(packageWriteSource, /validateIncludedServiceEventCoverage/);
  assert.match(packageWriteSource, /supportedPackageEvents\.find\(eventType => !serviceSupportsEvent\(service, eventType\)\)/);
  assert.match(packageWriteSource, /await validateIncludedServiceEventCoverage\(connection, validatedServices, appliesToAllEvents, eventTypes\)/);
});

test("8. AI Builder filters Services through authoritative Service compatibility", () => {
  assert.match(aiBuilderSource, /const serviceSupportsBuilderEvent = service => !hasEventType \|\| serviceSupportsEvent\(\{/);
  assert.match(aiBuilderSource, /event_types: supportedEventTypesByService\.get/);
  assert.match(aiBuilderSource, /if \(!serviceSupportsBuilderEvent\(row\)\) return false/);
});

test("9. AI Builder cannot recommend an incompatible Package", async () => {
  const restricted = { applies_to_all_events: false, event_types: ["Birthday"] };
  assert.equal(packageSupportsEvent(restricted, "Debut"), false);
  assert.equal(packageSupportsEvent({ applies_to_all_events: true, event_types: [] }, "Debut"), true);
  assert.match(aiBuilderSource, /if \(hasEventType && !packageSupportsEvent\(\{ \.\.\.row, event_types: eventTypesByPackage\.get\(id\) \|\| \[\] \}, eventType\)\) return false/);

  const queryModulePath = require.resolve("../src/database/query");
  const coreModulePath = require.resolve("../src/services/ai/package-builder/ai-package-builder-core");
  const queryModule = require(queryModulePath);
  const originalDbQuery = queryModule.dbQuery;
  queryModule.dbQuery = async sql => {
    if (sql.includes("FROM packages WHERE")) {
      return [
        { id: 11, name: "Birthday Package", price: 10000, status: "active", applies_to_all_events: 0, min_pax: 1, max_pax: 100, is_customizable: 1 },
        { id: 12, name: "All Events Package", price: 12000, status: "active", applies_to_all_events: 1, min_pax: 1, max_pax: 100, is_customizable: 1 }
      ];
    }
    if (sql.includes("FROM package_event_types")) return [{ package_id: 11, event_type: "Birthday" }];
    if (sql.includes("FROM package_services")) {
      return [11, 12].map(packageId => ({
        package_id: packageId,
        service_id: 101,
        is_included: 1,
        service_name: "All Events Photography",
        category: "Photography & Video",
        service_status: "active",
        applies_to_all_events: 1
      }));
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
    const candidates = await core.loadAiBuilderCandidates({
      eventType: "Debut",
      eventDate: "2099-07-01",
      guestCount: 50,
      cateringPax: 50,
      requirements: [],
      useBasePackage: true,
      packageBuilderMode: true
    });
    assert.deepEqual(candidates.basePackages.map(pkg => pkg.id), [12]);
  } finally {
    queryModule.dbQuery = originalDbQuery;
    delete require.cache[coreModulePath];
  }
});

test("10. normal and AI checkout use current authoritative availability without legacy submitted compatibility", () => {
  assert.match(checkoutSource, /applies_to_all_events/);
  assert.match(checkoutSource, /event_types/);
  assert.doesNotMatch(checkoutSource, /parseServiceCustomerOptionsSchema\(service\)\.supported_event_types/);
  assert.doesNotMatch(checkoutSource, /group_name\) === "supported event types"/);
  assert.doesNotMatch(cartSource, /const supportedEventGroup|supported_event_types: supportedEventTypes/);
  assert.match(checkoutSource, /getActiveAiCheckoutDraftReview/);
  assert.match(packageWriteSource, /attachServiceEventTypes/);

  const compatibilitySegment = checkoutSource.slice(
    checkoutSource.indexOf("const GENERAL_CHECKOUT_EVENT_TYPES"),
    checkoutSource.indexOf("function reviewStoredServiceConfiguration")
  );
  const context = vm.createContext({
    console,
    positiveCartInteger: value => Number(value) || null,
    normalize: value => String(value || "").trim().toLowerCase(),
    getActiveDirectPackageBooking: () => null,
    getSelectedCheckoutAddons: () => [],
    getActiveCheckoutCart: () => [],
    getCheckoutComposition: () => ({ serviceItems: [] })
  });
  vm.runInContext(compatibilitySegment, context, { filename: "checkout-event-availability.js" });
  vm.runInContext(`
    checkoutServiceDataLoaded = true;
    getCheckoutEventAvailabilityCandidates = () => [{
      kind: "Service",
      id: 1,
      source: { service_name: "All Events Host", option_groups: [{ group_name: "Supported Event Types", options: [{ option_name: "Birthday" }] }] },
      current: { service_name: "All Events Host", applies_to_all_events: true, event_types: [] }
    }];
  `, context);
  const allEvents = vm.runInContext("resolveCheckoutSupportedEventTypes()", context);
  assert.equal(allEvents.restricted, false);
  assert.equal(allEvents.options.includes("Debut"), true);

  vm.runInContext(`
    getCheckoutEventAvailabilityCandidates = () => [
      { kind: "Service", id: 1, source: {}, current: { service_name: "Host", applies_to_all_events: false, event_types: ["Birthday", "Debut"] } },
      { kind: "Service", id: 2, source: { ai_checkout_draft: true }, current: { service_name: "Photographer", applies_to_all_events: false, event_types: ["Debut", "Wedding"] } }
    ];
  `, context);
  const intersection = vm.runInContext("resolveCheckoutSupportedEventTypes()", context);
  assert.deepEqual(Array.from(intersection.options), ["Debut"]);
});
