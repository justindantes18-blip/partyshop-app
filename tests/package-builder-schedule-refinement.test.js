const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  createAiPackageBuilderCore
} = require("../src/services/ai/package-builder/ai-package-builder-core");
const {
  trustedAiAvailabilityInput,
  packageAvailabilityError
} = require("../src/services/ai/package-builder/ai-package-builder-availability");
const {
  createAiPackageBuilderPlanRoutes
} = require("../src/routes/ai/package-builder/ai-package-builder-plan-routes");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function builderCore() {
  return createAiPackageBuilderCore({
    aiEnabled: false,
    callOpenAI: async () => "{}",
    extractJsonObjectFromText: value => value,
    normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
    saveCurrentSession: async () => {}
  });
}

test("Package Builder backend requires a complete valid schedule", () => {
  const core = builderCore();
  assert.throws(
    () => core.validateAiBuilderSchedule({ event_end_date: "2099-08-29", event_start_time: "13:00", event_end_time: "19:00" }),
    /Event date must use YYYY-MM-DD/
  );
  assert.throws(
    () => core.validateAiBuilderSchedule({ event_date: "2099-08-29", event_end_date: "2099-08-29", event_end_time: "19:00" }),
    /Event Start Time is required/
  );
  assert.throws(
    () => core.validateAiBuilderSchedule({ event_date: "2099-08-29", event_end_date: "2099-08-29", event_start_time: "19:00", event_end_time: "14:00" }),
    /later than the event start/i
  );
});

test("Package Builder accepts same-day and next-day overnight schedules", () => {
  const core = builderCore();
  assert.deepEqual(core.validateAiBuilderSchedule({
    event_date: "2099-08-29",
    event_end_date: "2099-08-29",
    event_start_time: "13:00",
    event_end_time: "19:00"
  }), {
    eventDate: "2099-08-29",
    eventEndDate: "2099-08-29",
    eventStartTime: "13:00",
    eventEndTime: "19:00"
  });
  assert.equal(core.validateAiBuilderSchedule({
    event_date: "2099-08-29",
    event_end_date: "2099-08-30",
    event_start_time: "22:00",
    event_end_time: "02:00"
  }).eventEndTime, "02:00");
});

test("Event Type is useful Builder context but is not an availability prerequisite", () => {
  const core = builderCore();
  const request = core.normalizeAiBuilderAvailabilityRequest({
    event_type: "",
    event_date: "2099-08-29",
    event_end_date: "2099-08-29",
    event_start_time: "13:00",
    event_end_time: "19:00",
    guest_count: 50,
    use_base_package: true
  });
  assert.equal(request.eventType, "");

  const builder = read("public/js/customer/features/package-builder.js");
  const checkoutClient = read("public/js/customer/app.js");
  const trustedServiceValidation = read("src/services/services/structured-service-selection-validation.js");
  assert.doesNotMatch(builder, /!eventType \|\|[\s\S]{0,100}!schedule\.ok/);
  assert.doesNotMatch(checkoutClient, /if \(!eventType\)[\s\S]{0,160}return null/);
  assert.match(trustedServiceValidation, /\(!previewMode \|\| String\(eventType \|\| ""\)\.trim\(\)\)[\s\S]*!eventCompatibility\.supported/);
});

test("Package Builder exposes and submits Start/End dates and times", () => {
  const app = read("public/js/customer/app.js");
  const builder = read("public/js/customer/features/package-builder.js");
  assert.match(app, /Start Date[\s\S]*cpb-event-date/);
  assert.match(app, /End Date[\s\S]*cpb-event-end-date/);
  assert.match(app, /Event Start Time[\s\S]*cpb-event-start-time/);
  assert.match(app, /Event End Time[\s\S]*cpb-event-end-time/);
  assert.match(builder, /event_end_date: schedule\.eventEndDate/);
  assert.match(builder, /event_start_time: schedule\.eventStartTime/);
  assert.match(builder, /event_end_time: schedule\.eventEndTime/);
  assert.match(builder, /CustomerUiUtils\.validateEventDateTimeRange/);
  assert.match(builder, /if \(!rangeCheck\.ok\)[\s\S]*message = rangeCheck\.message/);
  assert.match(app, /if \(!scheduleCheck\.ok\)[\s\S]*customerAvailabilityPreviewIdleMessage =[\s\S]*scheduleCheck\.message/);
});

test("trusted Custom Package composition maps into the shared booking availability input", () => {
  const input = trustedAiAvailabilityInput({
    packageId: 7,
    eventType: "Wedding",
    eventDate: "2099-09-15",
    eventEndDate: "2099-09-15",
    eventStartTime: "14:00",
    eventEndTime: "19:00",
    guestCount: 50,
    structuredServices: [
      { service_id: 10, _package_service: true },
      { service_id: 20, _package_service: false }
    ],
    bookingItems: [
      { inventory_id: 30, qty: 50, source_component_kind: "rental" },
      { inventory_id: 31, qty: 1, source_component_kind: "package_item" }
    ]
  });
  assert.equal(input.packageId, 7);
  assert.deepEqual(input.structuredServices.map(row => row.service_id), [10]);
  assert.deepEqual(input.serviceAddons, [{ service_id: 20 }]);
  assert.deepEqual(input.bookingItems.map(row => row.inventory_id), [30]);
  assert.equal(input.eventStartTime, "14:00");
  assert.equal(input.eventEndTime, "19:00");
});

test("one failed shared availability dimension rejects the entire Custom Package", () => {
  const error = packageAvailabilityError({
    can_proceed: false,
    status: "CONFLICT",
    service_schedule: { can_proceed: false, message: "Photography is unavailable." },
    rental_items: { available: true }
  });
  assert.equal(error.statusCode, 409);
  assert.equal(error.code, "CUSTOM_PACKAGE_SCHEDULE_UNAVAILABLE");
  assert.match(error.message, /Photography is unavailable/);
});

test("Custom Package schedule is carried into preview, checkout, and final trusted booking paths", () => {
  const checkoutRoute = read("src/routes/ai/package-builder/ai-package-builder-checkout-routes.js");
  const availabilityRoute = read("src/routes/booking/customer-availability-routes.js");
  const checkout = read("public/js/customer/features/checkout.js");
  const bookingCreate = read("src/routes/booking/booking-create-routes.js");
  const combinedPrepare = read("src/routes/checkout/combined-checkout-prepare-routes.js");

  assert.match(checkoutRoute, /previewCustomerFlexibleAvailability[\s\S]*trustedAiAvailabilityInput/);
  assert.match(checkoutRoute, /event_end_date: plan\.request\.eventEndDate[\s\S]*event_start_time: plan\.request\.eventStartTime[\s\S]*event_end_time: plan\.request\.eventEndTime/);
  assert.match(availabilityRoute, /isAiCheckoutDraftRequest\(req\.body\)[\s\S]*deriveTrustedAiCheckoutPayload[\s\S]*trustedAiAvailabilityInput/);
  assert.match(checkout, /date\.value = String\(review\.event_date\)/);
  assert.match(checkout, /endDate\.value = String\(review\.event_end_date\)/);
  assert.match(checkout, /setCheckoutEventTimeControlValue\("cco-start-time", review\.event_start_time/);
  assert.match(checkout, /setCheckoutEventTimeControlValue\("cco-end-time", review\.event_end_time/);
  assert.match(bookingCreate, /event_end_date = aiCheckout\.eventEndDate[\s\S]*event_start_time = aiCheckout\.eventStartTime[\s\S]*event_end_time = aiCheckout\.eventEndTime/);
  assert.match(combinedPrepare, /event_end_date: aiCheckout\.eventEndDate[\s\S]*event_start_time: aiCheckout\.eventStartTime[\s\S]*event_end_time: aiCheckout\.eventEndTime/);
});

test("Checkout summary has no broken Custom Package edit action and availability follows both time fields", () => {
  const checkout = read("public/js/customer/features/checkout.js");
  assert.match(checkout, /Custom Package Summary/);
  assert.doesNotMatch(checkout, /Edit Custom Package|js-edit-custom-package/);

  const section = checkout.slice(checkout.indexOf('data-checkout-section="2"'));
  const startTime = section.indexOf("cco-start-time-trigger");
  const endTime = section.indexOf("cco-end-time-trigger");
  const availability = section.indexOf("cco-schedule-preview");
  const eventType = section.indexOf('id="cco-event-type"');
  assert.ok(startTime >= 0 && endTime > startTime);
  assert.ok(availability > endTime);
  assert.ok(eventType > availability);
});

test("Builder invalidates stale option state for every schedule input", () => {
  const builder = read("public/js/customer/features/package-builder.js");
  const invalidationStart = builder.indexOf("window.invalidateCustomPackageRequirementAvailability");
  const invalidation = builder.slice(
    invalidationStart,
    builder.indexOf("window.refreshCustomPackageRequirementAvailability", invalidationStart)
  );
  assert.match(invalidation, /controller\?\.abort\(\)/);
  assert.match(invalidation, /state\.requestKey = ""/);
  assert.match(invalidation, /state\.lastCheckedAt = 0/);
  assert.match(invalidation, /state\.cache\.clear\(\)/);
  assert.match(invalidation, /setCustomPackageRequirementAvailability\(checkbox, null\)/);

  const scheduleSelectors = [
    "#cpb-event-date",
    "#cpb-event-end-date",
    "#cpb-event-start-time-slot",
    "#cpb-event-start-time-custom",
    "#cpb-event-end-time-slot",
    "#cpb-event-end-time-custom"
  ];
  scheduleSelectors.forEach(selector => assert.match(builder, new RegExp(selector.replace("#", "#"))));
});

test("Builder waits for a forced current availability response before generation", () => {
  const builder = read("public/js/customer/features/package-builder.js");
  const route = read("src/routes/ai/package-builder/ai-package-builder-plan-routes.js");
  const build = builder.slice(
    builder.indexOf("window.buildCustomPackageFromAI"),
    builder.indexOf("window.modifyCustomPackageFromAI")
  );
  const availability = build.indexOf("await window.refreshCustomPackageRequirementAvailability");
  const generation = build.indexOf('fetch("/api/ai/package-builder"');
  assert.ok(availability >= 0 && generation > availability);
  assert.match(build, /force:\s*true/);
  assert.match(build, /!availability\?\.success \|\| !availability\?\.confirmed/);
  assert.match(build, /Availability could not be checked\. Please try again\./);
  assert.match(build, /status\?\.verified !== true \|\| status\.available === true/);
  assert.match(route, /loadCurrentRequirementAvailability\(\s*request,\s*candidates,\s*availabilityMetadata/);
  assert.match(route, /filterCurrentlyAvailableCandidates\(candidates, availabilityMetadata\)/);
  assert.match(route, /planningIds\(metadata\.availableServiceIds, metadata\.unverifiedServiceIds\)/);
  assert.match(route, /verified === true &&[\s\S]{0,100}available === false/);
  assert.match(route, /CUSTOM_PACKAGE_CURRENT_AVAILABILITY_REQUIRED/);
});

test("Builder UI keeps only an individually unverified requirement selectable", () => {
  const builder = read("public/js/customer/features/package-builder.js");
  const setter = builder.slice(
    builder.indexOf("function setCustomPackageRequirementAvailability"),
    builder.indexOf("window.initializeCustomPackageBuilderUX")
  );

  assert.match(setter, /status\?\.verified === false/);
  assert.match(setter, /checkbox\.disabled = false/);
  assert.match(setter, /Availability not confirmed/);
  assert.match(setter, /Availability will be checked again when you build/);
  assert.match(setter, /status\.available === false[\s\S]*checkbox\.disabled = true/);
});

test("Builder UI uses matching static-label field structure for Event Type and Guest Count", () => {
  const app = read("public/js/customer/app.js");
  const basics = app.slice(app.indexOf('<div class="custom-builder-grid">'), app.indexOf('id="cpb-event-type-other-wrap"'));
  assert.match(basics, /form-label is-required[^>]*for="cpb-event-type"/);
  assert.match(basics, /form-label[^>]*for="cpb-guest-count"/);
  assert.doesNotMatch(basics, /customer-floating-field[^\n]*cpb-guest-count/);
});

test("Dashboard calendar remains informational and is not a Builder date blocker", () => {
  const dashboard = read("public/js/customer/features/dashboard.js");
  const builder = read("public/js/customer/features/package-builder.js");
  assert.match(dashboard, /Other bookings do not necessarily make this time unavailable/);
  assert.match(builder, /requirement-availability/);
  assert.doesNotMatch(builder, /Bookings scheduled[\s\S]{0,120}(?:reject|block|unavailable)/i);
});

test("duplicate Package coverage is rejected and the bounded repair receives specific guidance", async () => {
  const originalApiKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "package-builder-test-key";
  const prompts = [];
  const request = {
    eventType: "Birthday",
    eventDate: "2099-09-10",
    eventEndDate: "2099-09-10",
    eventStartTime: "14:00",
    eventEndTime: "18:00",
    guestCount: 50,
    cateringPax: null,
    budget: 50000,
    stylePreference: "",
    customerRequest: "",
    notesOnly: false,
    useBasePackage: true,
    candidateConstraints: {},
    requirements: [{ key: "chairs", kind: "rental", label: "Chairs", quantity: 50, priority: "must_have" }],
    physicalRequirements: [{ key: "chairs", kind: "rental", label: "Chairs", quantity: 50, priority: "must_have" }]
  };
  const candidates = {
    basePackages: [{
      id: 1,
      name: "Party Package",
      price: 10000,
      included_service_ids: [],
      included_inventory_ids: [70],
      included_components: [{
        kind: "rental",
        inventory_id: 70,
        name: "Chairs",
        category: "Furniture",
        text: "chairs furniture",
        included_quantity: 50
      }]
    }],
    services: [],
    rentals: [{
      id: 71,
      name: "Standalone Chairs",
      category: "Furniture",
      description: "chairs",
      price: 25,
      price_unit: "per item",
      available_quantity: 100
    }],
    shopItems: []
  };
  const invalidSelection = JSON.stringify({
    base_package_id: 1,
    base_package_requirement_keys: ["chairs"],
    base_package_reason: "Package coverage",
    services: [],
    rentals: [{ inventory_id: 71, requirement_keys: ["chairs"], reason: "Duplicate" }],
    shop_items: [],
    unmet_requirements: [],
    summary: "",
    budget_note: ""
  });
  const core = createAiPackageBuilderCore({
    aiEnabled: true,
    callOpenAI: async prompt => {
      prompts.push(prompt);
      return invalidSelection;
    },
    extractJsonObjectFromText: value => value,
    normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
    saveCurrentSession: async () => {}
  });

  try {
    assert.throws(
      () => core.validateAiBuilderPlanSelection(JSON.parse(invalidSelection), candidates, request, "requested"),
      /unnecessary standalone duplicate/
    );
    await assert.rejects(
      core.generateAiBuilderStage(request, candidates, "requested"),
      error => error.statusCode === 422
    );
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /Base Package already fully covers that requirement/);
    assert.match(prompts[1], /Do not add a standalone Rental, Shop Item, or Service/);
  } finally {
    if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalApiKey;
  }
});

test("free-text and quick-action modification paths share current availability refinement before trusted generation", () => {
  const route = read("src/routes/ai/package-builder/ai-package-builder-plan-routes.js");
  const modifyStart = route.indexOf('"/ai/package-builder/modify"');
  const modify = route.slice(modifyStart);

  for (const action of ["make_cheaper", "prioritize_food", "reduce_extras"]) {
    assert.match(modify, new RegExp(action));
  }
  assert.match(modify, /currentCandidates = await refineCurrentlyAvailableCandidates\(snapshot\.request, currentCandidates\)/);
  assert.match(modify, /candidates = await refineCurrentlyAvailableCandidates\(request, candidates\)/);
  assert.ok(
    modify.indexOf("candidates = await refineCurrentlyAvailableCandidates(request, candidates)") <
      modify.indexOf("createRecommendedPlan(")
  );
  assert.match(modify, /validateAiBuilderPlanSelection[\s\S]*buildTrustedRequestedFallbackSelection/);
});

test("customer-facing generation returns the bounded AI failure without a silent deterministic fallback", async () => {
  let fallbackCalls = 0;
  let storedPlans = 0;
  const request = {
    physicalRequirements: [],
    requirements: [],
    useBasePackage: false,
    budget: 10000,
    candidateConstraints: {}
  };
  const candidates = {
    basePackages: [],
    services: [],
    rentals: [],
    shopItems: []
  };
  const router = createAiPackageBuilderPlanRoutes({
    aiPackageBuilderLimiter: (_req, _res, next) => next(),
    aiPackageAvailabilityLimiter: (_req, _res, next) => next(),
    aiPackageModificationLimiter: (_req, _res, next) => next(),
    AI_BUILDER_PLAN_TTL_MS: 60000,
    isPlainObject: value => Boolean(value) && typeof value === "object" && !Array.isArray(value),
    cleanAiBuilderText: value => String(value || "").trim(),
    hasMeaningfulAiBuilderText: value => Boolean(String(value || "").trim()),
    normalizeAiBuilderRequest: () => request,
    normalizeAiBuilderAvailabilityRequest: () => request,
    loadAiBuilderCandidates: async () => candidates,
    buildAiBuilderRequirementCompatibility: () => new Map(),
    buildAiBuilderRequirementAvailability: () => ({}),
    serviceTeamReservations: {
      checkRequiredTeamsReadOnly: async () => ({ overall_status: "CLEAR" })
    },
    previewCustomerFlexibleAvailability: async () => ({
      status: "CLEAR",
      rental_items: { available: true }
    }),
    buildTrustedRequestedFallbackSelection: () => {
      fallbackCalls += 1;
      return { baseId: null, services: [], rentals: [], shopItems: [] };
    },
    resolveTrustedAiBuilderCandidateChanges: () => ({ resolved: [], preserved: [], candidateConstraints: {} }),
    generateAiBuilderStage: async () => {
      throw Object.assign(new Error("The Custom Package Builder could not complete that package safely. Please try again."), { statusCode: 422 });
    },
    validateAiBuilderPlanSelection: value => value,
    buildTrustedAiBuilderPlan: () => ({ total: 0, shortage: 0, services: [], rentals: [], shop_items: [] }),
    compactAiBuilderSelection: value => value,
    calculateAiBuilderAdjustments: () => [],
    purgeAiBuilderSessionPlans: () => ({}),
    storeAiBuilderSessionPlan: async () => {
      storedPlans += 1;
      return "unused";
    },
    buildAiBuilderRecommendedResponseData: () => ({}),
    interpretAiBuilderModification: async () => ({ request, candidateChanges: [], summary: "" })
  });
  const route = router.stack.find(layer => layer.route?.path === "/ai/package-builder");
  const handler = route.route.stack.at(-1).handle;
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await handler({ body: {}, authUser: { id: 1 }, session: {} }, response);

  assert.equal(response.statusCode, 422);
  assert.equal(response.body.success, false);
  assert.equal(fallbackCalls, 0);
  assert.equal(storedPlans, 0);
});

test("free-text modification removes newly unavailable candidates before recovery and AI generation", async () => {
  const planId = "12345678-1234-4123-8123-123456789abc";
  const request = {
    eventType: "Birthday",
    eventDate: "2099-09-10",
    eventEndDate: "2099-09-10",
    eventStartTime: "14:00",
    eventEndTime: "18:00",
    guestCount: 50,
    cateringPax: null,
    physicalRequirements: [{ key: "chairs", kind: "rental", label: "Chairs", quantity: 50, priority: "must_have" }],
    requirements: [{ key: "chairs", kind: "rental", label: "Chairs", quantity: 50, priority: "must_have" }],
    useBasePackage: false,
    budget: 10000,
    candidateConstraints: {}
  };
  const candidates = {
    basePackages: [],
    services: [],
    rentals: [
      { id: 70, name: "Unavailable Chairs", available_quantity: 100 },
      { id: 71, name: "Available Chairs", available_quantity: 100 }
    ],
    shopItems: []
  };
  const recoveredSelection = {
    baseId: null,
    baseRequirementKeys: [],
    services: [],
    rentals: [{ id: 71, quantity: 50, requestedQuantity: 50, coverageQuantity: 50, requirementKeys: ["chairs"], priority: "must_have", reason: "Available" }],
    shopItems: [],
    unmetRequirements: [],
    coverage: { covered: [{ requirement_key: "chairs" }], partial: [], unmet: [] }
  };
  const snapshot = {
    customerId: 9,
    version: 1,
    expiresAt: Date.now() + 60000,
    request,
    recommendedSelection: {
      ...recoveredSelection,
      rentals: [{ ...recoveredSelection.rentals[0], id: 70 }]
    },
    requestedSelection: null,
    recommendedMode: "requested",
    recommendationStatus: "within_budget"
  };
  const generatedCandidateIds = [];
  const recoveryCandidateIds = [];
  let trustedValidationCalls = 0;
  const trustedPlan = selection => ({
    total: 5000,
    shortage: 0,
    base_package: null,
    services: [],
    rentals: [{ id: selection.rentals[0].id, name: "Available Chairs", requirement_keys: ["chairs"], item_type: "for_rent", priority: "must_have" }],
    shop_items: [],
    requirement_coverage: { covered: [{ requirement_key: "chairs", priority: "must_have" }], partial: [], unmet: [] }
  });
  const router = createAiPackageBuilderPlanRoutes({
    aiPackageBuilderLimiter: (_req, _res, next) => next(),
    aiPackageAvailabilityLimiter: (_req, _res, next) => next(),
    aiPackageModificationLimiter: (_req, _res, next) => next(),
    AI_BUILDER_PLAN_TTL_MS: 60000,
    isPlainObject: value => Boolean(value) && typeof value === "object" && !Array.isArray(value),
    cleanAiBuilderText: value => String(value || "").trim(),
    hasMeaningfulAiBuilderText: value => Boolean(String(value || "").trim()),
    normalizeAiBuilderRequest: () => request,
    normalizeAiBuilderAvailabilityRequest: () => request,
    loadAiBuilderCandidates: async () => candidates,
    buildAiBuilderRequirementCompatibility: () => new Map([[
      "chairs",
      { eligibleIds: new Set([70, 71]), packageCoverage: new Map() }
    ]]),
    buildAiBuilderRequirementAvailability: () => ({ chairs: { available: true } }),
    serviceTeamReservations: {
      checkRequiredTeamsReadOnly: async () => ({ overall_status: "CLEAR" })
    },
    previewCustomerFlexibleAvailability: async input => {
      const available = Number(input.bookingItems[0].inventory_id) === 71;
      return { status: available ? "CLEAR" : "CONFLICT", rental_items: { available } };
    },
    buildTrustedRequestedFallbackSelection: (_request, currentCandidates) => {
      recoveryCandidateIds.push(...currentCandidates.rentals.map(item => item.id));
      return recoveredSelection;
    },
    resolveTrustedAiBuilderCandidateChanges: () => ({ resolved: [], preserved: [], candidateConstraints: {} }),
    generateAiBuilderStage: async (_request, currentCandidates) => {
      generatedCandidateIds.push(...currentCandidates.rentals.map(item => item.id));
      return { selection: recoveredSelection };
    },
    validateAiBuilderPlanSelection: () => {
      trustedValidationCalls += 1;
      throw new Error("Stored selection became unavailable.");
    },
    buildTrustedAiBuilderPlan: (_request, _candidates, selection) => trustedPlan(selection),
    compactAiBuilderSelection: value => value,
    calculateAiBuilderAdjustments: () => [],
    purgeAiBuilderSessionPlans: req => req.session.aiBuilderPlans,
    storeAiBuilderSessionPlan: async () => planId,
    buildAiBuilderRecommendedResponseData: () => ({ updated: true }),
    interpretAiBuilderModification: async () => ({ request, candidateChanges: [], summary: "Updated safely." })
  });
  const route = router.stack.find(layer => layer.route?.path === "/ai/package-builder/modify");
  const handler = route.route.stack.at(-1).handle;
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  await handler({
    body: { plan_id: planId, plan_version: 1, modification_request: "Use a different chair option." },
    authUser: { id: 9 },
    session: { aiBuilderPlans: { [planId]: snapshot } }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(trustedValidationCalls, 1);
  assert.deepEqual(recoveryCandidateIds, [71]);
  assert.deepEqual(generatedCandidateIds, [71]);
});
