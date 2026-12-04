const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectPath = relativePath => path.resolve(__dirname, "..", relativePath);
const mockModule = (relativePath, exports) => {
  const filename = projectPath(relativePath);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};

const stagedCustomizationCalls = [];
let runtimeClosures = [];

mockModule("src/services/booking/trusted-booking-manifest-consistency.js", {
  verifyTrustedBookingManifestInTransaction: async () => {}
});
mockModule("src/database/query.js", {
  dbQuery: async () => [],
  transactionQuery: async (_connection, sql) => {
    if (sql.includes("FROM business_closures")) return runtimeClosures;
    if (sql.includes("FROM users")) return [{ id: 12, full_name: "Runtime Test Customer", role: "customer" }];
    if (sql.includes("INSERT INTO bookings")) return { insertId: 44 };
    return { affectedRows: 1 };
  }
});
mockModule("src/database/transaction.js", {
  withDbTransaction: async work => work({ testConnection: true })
});
mockModule("src/middleware/auth.js", {
  requireCustomer: (_req, _res, next) => next()
});
mockModule("src/middleware/uploads.js", {
  handleBookingUpload: (_req, _res, next) => next(),
  bookingRequestUploadPaths: req => (req.files?.host_reference_images || [])
    .map(file => `/uploads/${file.filename}`),
  safeDeleteUploadFile: () => {}
});
mockModule("src/services/custom-requests/customization-request-activation.js", {
  parseCustomizationRequests: value => Array.isArray(value) ? value : [],
  stageCustomizationRequestDraftsInTransaction: async (_connection, input) => {
    stagedCustomizationCalls.push(input);
    return input.requests.map((request, index) => ({
      referenceImage: input.uploadedReferences[index]?.path || request.trusted_reference_image || ""
    }));
  }
});
mockModule("src/services/booking/booking-return-policy.js", {
  deriveTrustedRentalReturnSchedule: ({ eventEndDate, rentalReturnMethod }) => ({
    rentalReturnMethod: rentalReturnMethod || "customer_dropoff",
    rentalReturnDate: eventEndDate,
    rentalReturnTime: "17:00:00",
    rentalPickupDate: null,
    rentalPickupWindowStart: null,
    rentalPickupWindowEnd: null
  })
});
mockModule("src/services/booking/booking-event-schedule.js", {
  resolveTrustedBookingEventSchedule: ({ eventDate, eventStartTime, submittedEventEndDate, submittedEventEndTime }) => ({
    eventEndDate: submittedEventEndDate || eventDate,
    eventEndTime: submittedEventEndTime || eventStartTime
  })
});
mockModule("src/utils/shared/logger.js", { logServerError: () => {} });
mockModule("src/utils/shared/business-code-sequence.js", {
  reserveBusinessCode: async () => "BK-044"
});
mockModule("src/services/realtime/booking-realtime.js", {
  publishBookingRealtimeEvent: () => {}
});
mockModule("src/services/booking/booking-availability.js", {
  createBookingAvailabilitySnapshotLoader: () => async (_connection, inventoryIds) => new Map(
    inventoryIds.map(id => [id, {
      item_name: "Rental Chair",
      item_type: "for_rent",
      physical_quantity: 10,
      available_quantity: 10
    }])
  ),
  validateBookingAvailabilityInTransaction: async () => {}
});
mockModule("src/services/booking/rental-checkout-holds.js", {
  EXPIRED_RENTAL_CHECKOUT_MESSAGE: "The rental reservation expired.",
  expireStaleRentalCheckoutHolds: async () => {},
  consumeExpiredRentalCheckoutNotice: async () => false
});
mockModule("src/services/booking/booking-fulfillment.js", {
  initializeBookingServiceFulfillmentsInTransaction: async () => {}
});
mockModule("src/services/location/structured-venue.js", {
  validateStructuredVenue: () => ({
    venue_name: "Runtime Test Hall",
    venue_house_unit: "1",
    venue_street: "Test Street",
    venue_barangay: "Test Barangay",
    venue_barangay_code: "001",
    venue_city: "Test City",
    venue_city_code: "002",
    venue_province: "Test Province",
    venue_province_code: "003",
    venue: "1 Test Street, Test Barangay, Test City, Test Province"
  })
});

const { createBookingCreateRoutes } = require(projectPath("src/routes/booking/booking-create-routes.js"));

const rentalItem = {
  inventory_id: 7,
  item_name: "Rental Chair",
  item_type: "for_rent",
  qty: 2,
  reference_images: []
};

function createRoute(overrides = {}) {
  return createBookingCreateRoutes({
    bookingSelectionSetup: { ready: Promise.resolve(), error: null },
    cateringSetup: { ready: Promise.resolve(), error: null },
    parseBookingJsonValue: (value, fallback) => value == null ? fallback : value,
    isAiCheckoutDraftRequest: () => false,
    deriveTrustedAiCheckoutPayload: async () => { throw new Error("AI checkout is outside this regression test."); },
    normalizeCheckoutAttemptKey: value => String(value || "runtime-attempt"),
    buildCheckoutRequestHash: () => "runtime-hash",
    claimCheckoutAttempt: async ({ attemptKey }) => ({
      isNew: true,
      attempt: { id: 91, attempt_key: attemptKey, status: "started", booking_id: null }
    }),
    checkoutAttemptResponse: attempt => ({ booking_id: attempt.booking_id }),
    updateCheckoutAttempt: async () => {},
    checkoutAttemptHttpError: (res, error) => res.status(Number(error.statusCode) || 500).json({ message: error.message }),
    markCheckoutAttemptFailed: async () => {},
    resolveTrustedBookingGuestCount: async ({ submittedGuestCount }) => Number(submittedGuestCount) || null,
    normalizeBookingPaymentPlan: value => value === "full" ? "full" : "50_percent",
    validateSubmittedBookingSelectionIdentity: () => ({ primaryServices: [], addonConfigurations: [] }),
    loadTrustedPackageComponents: async () => null,
    buildTrustedBookingInventoryItems: async () => ({ bookingItems: [rentalItem], eventAddons: [] }),
    validateStructuredServiceSelections: async () => ({ services: [], total: 0 }),
    validateTrustedServiceAddons: async () => ({ items: [], total: 0 }),
    resolveTrustedBookingManifest: async ({ uploadedReferences }) => ({
      packageComponents: null,
      trustedStructuredSelections: { services: [], total: 0 },
      trustedServiceAddons: { items: [], total: 0 },
      trustedInventory: { bookingItems: [rentalItem], eventAddons: [] },
      physical_items: [rentalItem],
      sale_items: [],
      services: [],
      uploadedReferences
    }),
    calculateTrustedNonHostBookingAmount: async () => 1000,
    computeRequiredPayment: subtotal => subtotal / 2,
    normalizeServiceCategory: value => String(value || ""),
    validateBookingCateringSelections: async () => ({
      selected_catering_dishes: [],
      service_options: {}
    }),
    readCheckoutAttemptForUpdate: async () => ({
      id: 91,
      attempt_key: "runtime-attempt",
      status: "started",
      booking_id: null
    }),
    createBookingQrToken: () => "runtime-qr-token",
    saveBookingServiceSelections: async () => {},
    serviceTeamReservations: {
      checkRequiredTeamsInTransaction: async () => ({ scheduler_covered: true, required_teams: [] }),
      reservePreparedInTransaction: async () => {}
    },
    createStructuredServiceBookingRequests: async () => {},
    logInventoryMovement: () => {},
    ...overrides
  });
}

async function submitBooking({ customizationRequests = [], files = [], body = {}, dependencies = {} } = {}) {
  const router = createRoute(dependencies);
  const postLayer = router.stack.find(layer => layer.route?.path === "/bookings");
  const handler = postLayer.route.stack.at(-1).handle;
  const req = {
    authUser: { id: 12 },
    files: { host_reference_images: files },
    body: {
      event_type: "Birthday",
      event_date: "2099-01-02",
      event_end_date: "2099-01-02",
      event_start_time: "10:00",
      event_end_time: "12:00",
      rental_return_method: "customer_dropoff",
      guest_count: "25",
      package_id: null,
      package_name: "Rental Booking",
      agreed_partial_payment: true,
      agreed_terms: true,
      payment_option: "50_percent",
      checkout_attempt_key: "runtime-attempt",
      booking_items: [rentalItem],
      event_addons: [],
      customer_selections: { structured_services: [] },
      selected_variants: {},
      selected_catering_dishes: [],
      reference_images: [],
      service_options: {},
      customization_requests: customizationRequests,
      ...body
    }
  };
  const response = { statusCode: 200, payload: null };
  const res = {
    status(code) { response.statusCode = code; return this; },
    json(payload) { response.payload = payload; return this; }
  };
  await handler(req, res);
  return response;
}

test("booking create reaches customization staging for a normal rental without customization", async () => {
  stagedCustomizationCalls.length = 0;
  const response = await submitBooking();

  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.success, true);
  assert.equal(response.payload.booking_id, 44);
  assert.equal(stagedCustomizationCalls.length, 1);
  assert.deepEqual(stagedCustomizationCalls[0].requests, []);
  assert.deepEqual(stagedCustomizationCalls[0].uploadedReferences, []);
});

test("booking agreement is required before claiming or replaying a checkout attempt", async () => {
  let claims = 0;
  const response = await submitBooking({ body: { agreed_terms: false }, dependencies: {
    claimCheckoutAttempt: async () => { claims++; throw new Error("Must not claim an unchecked checkout"); }
  } });
  assert.equal(response.statusCode, 400);
  assert.equal(claims, 0);
});

test("booking create keeps uploaded customization references in scope through transaction staging", async () => {
  stagedCustomizationCalls.length = 0;
  const response = await submitBooking({
    customizationRequests: [{ target_type: "inventory", target_id: 7, message: "Use gold fabric" }],
    files: [{ filename: "runtime-reference.jpg", originalname: "reference.jpg" }]
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.success, true);
  assert.deepEqual(stagedCustomizationCalls[0].uploadedReferences, [{
    path: "/uploads/runtime-reference.jpg",
    name: "reference.jpg"
  }]);
});

test("checkout API failures reserve provider-outage copy for PayMongo endpoints", () => {
  const paymentsPath = projectPath("public/js/customer/features/payments.js");
  const source = fs.readFileSync(paymentsPath, "utf8");
  const start = source.indexOf("function handleCheckoutApiFailure");
  const end = source.indexOf("\nfunction hasRequiredCheckoutRecords", start);
  const alerts = [];
  const context = {
    handleCustomerUnauthorizedResponse: () => false,
    checkoutWizardState: { retryDisabledUntil: 0, attemptNeedsReset: false, highestCompletedStep: 0, currentStep: 0 },
    showCustomAlert: (message, title) => alerts.push({ message, title }),
    goToCheckoutWizardStep: () => {},
    renderCustomerCheckout: async () => {},
    renderCheckoutFinalReview: () => {},
    updateCheckoutProgressState: () => {},
    console
  };
  vm.runInNewContext(`${source.slice(start, end)}\nthis.handleFailure = handleCheckoutApiFailure;`, context);

  context.handleFailure(
    { status: 500 },
    { message: "Unable to create booking. Please try again." },
    "booking"
  );
  assert.equal(alerts.at(-1).message, "Unable to create booking. Please try again.");

  context.handleFailure(
    { status: 500 },
    { message: "Internal payment error" },
    "payment_provider"
  );
  assert.equal(alerts.at(-1).message, "The payment provider is unavailable right now. Please try again.");
});

test("generic checkout copy is payment-method neutral", () => {
  const checkoutSource = fs.readFileSync(projectPath("public/js/customer/features/checkout.js"), "utf8");
  assert.doesNotMatch(checkoutSource, /Payment is completed through PayMongo using GCash\./);
  assert.doesNotMatch(checkoutSource, /securely through PayMongo using GCash/);
  assert.doesNotMatch(checkoutSource, /GCash payment secured through PayMongo/);
  assert.doesNotMatch(checkoutSource, /secure GCash payment/);
  const securityIndicators = checkoutSource.match(
    /checkout-payment-security[^\n]*<span>Payment secured<\/span>/g
  ) || [];
  assert.equal(securityIndicators.length, 2);
});


test("direct booking API rejects a one-hour start even with manipulated client notice fields", async () => {
  const { businessDateString, businessTimeString } = require("../src/utils/shared/date-time");
  const near = new Date(Date.now() + 3600000);
  const response = await submitBooking({ body: { event_date: businessDateString(near), event_end_date: businessDateString(near), event_start_time: businessTimeString(near), minimum_notice_minutes: 0, server_now: "2000-01-01" } });
  assert.equal(response.statusCode, 400);
  assert.match(response.payload.message, /at least 4 hours/);
});

test("direct booking API rejects a closure under the shared schedule transaction", async () => {
  runtimeClosures = [{ start_date: "2099-01-02", end_date: "2099-01-02" }];
  try {
    const response = await submitBooking();
    assert.equal(response.statusCode, 409);
    assert.match(response.payload.message, /PartyShop is closed/);
  } finally { runtimeClosures = []; }
});

for (const status of ["awaiting_payment", "paid", "provider_ambiguous"]) test(`existing ${status} booking replay preserves payment recovery near event start`, async () => {
  const { businessDateString, businessTimeString } = require("../src/utils/shared/date-time");
  const near = new Date(Date.now() + 3600000);
  const response = await submitBooking({ body: { event_date: businessDateString(near), event_start_time: businessTimeString(near) }, dependencies: {
    claimCheckoutAttempt: async () => ({ isNew: false, attempt: { id: 91, booking_id: 44, status, checkout_url: status === "awaiting_payment" ? "https://checkout.example.test/active" : null } })
  } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.already_prepared, true);
  assert.equal(response.payload.booking_id, 44);
});


async function submitCombinedSchedule({ ai = false, status = "started", groupId = null } = {}) {
  const { createCombinedCheckoutPrepareRoutes } = require(projectPath("src/routes/checkout/combined-checkout-prepare-routes.js"));
  const time = require("../src/utils/shared/date-time");
  const near = new Date(Date.now() + 3600000);
  const booking = { package_id: 7, event_type: "Birthday", venue: "Existing venue", event_date: time.businessDateString(near), event_end_date: time.businessDateString(near), event_start_time: time.businessTimeString(near), event_end_time: "23:59" };
  const derived = { packageId: 7, packageName: "Custom Package", eventType: booking.event_type, eventDate: booking.event_date, eventEndDate: booking.event_end_date, eventStartTime: booking.event_start_time, eventEndTime: booking.event_end_time, structuredServices: [], salesItems: [], bookingItems: [], customizationRequests: [] };
  const router = createCombinedCheckoutPrepareRoutes({
    requireCustomer: (_req, _res, next) => next(), handleBookingUpload: (_req, _res, next) => next(),
    bookingRequestUploadPaths: () => [], safeDeleteUploadFile: () => {},
    checkoutGroupStorageReady: Promise.resolve(), bookingSelectionColumnsReady: Promise.resolve(), checkoutAttemptStorageReady: Promise.resolve(),
    getCheckoutGroupStorageError: () => null, getBookingSelectionColumnsError: () => null,
    parseBookingJsonValue: (value, fallback) => value || fallback,
    isAiCheckoutDraftRequest: () => ai, deriveTrustedAiCheckoutPayload: async () => derived,
    normalizeCheckoutAttemptKey: value => value, buildCheckoutRequestHash: () => "test-hash",
    claimCheckoutAttempt: async () => ({ isNew: status === "started", attempt: { id: 1, status, checkout_group_id: groupId, booking_id: groupId ? 2 : null } }),
    checkoutAttemptResponse: () => ({ checkout_url: "https://checkout.example.test/existing" }),
    validateSubmittedBookingSelectionIdentity: () => ({ primaryServices: [], addonConfigurations: [] }),
    ...time,
    resolveTrustedBookingGuestCount: async () => null,
    resolveTrustedBookingManifest: async () => { throw Object.assign(new Error("Persisted checkout reaches trusted revalidation"), { statusCode: 409, code: "TRUSTED_REVALIDATION_REACHED" }); },
    checkoutReviewRequired: () => new Error("Review required"), markCheckoutAttemptFailed: async () => {},
    checkoutAttemptHttpError: (res, error) => res.status(error.statusCode || 500).json({ message: error.message, code: error.code }),
    logServerError: () => {}
  });
  const handler = router.stack.find(layer => layer.route?.path === "/api/combined-checkout/prepare").route.stack.at(-1).handle;
  const result = { status: 200 };
  const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
  await handler({ authUser: { id: 12 }, body: { booking, checkout_attempt_key: "combined-test", payment: { agreed_payment: true, agreed_terms: true }, sale_order: { order_items: [{ inventory_id: 8, qty: 1 }] } } }, res);
  return result;
}
for (const ai of [false, true]) test(`actual ${ai ? "AI custom" : "regular combined"} checkout route rejects a one-hour event start`, async () => {
  const response = await submitCombinedSchedule({ ai });
  assert.equal(response.status, 400);
  assert.match(response.body.message, /at least 4 hours/);
});
for (const status of ["awaiting_payment", "paid"]) test(`combined ${status} checkout replay keeps its existing payment session`, async () => {
  const response = await submitCombinedSchedule({ status, groupId: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.body.already_prepared, true);
  assert.equal(response.body.checkout_url, "https://checkout.example.test/existing");
});
test("persisted combined checkout reaches trusted record validation before applying new-booking notice", async () => {
  const response = await submitCombinedSchedule({ status: "prepared", groupId: 1 });
  assert.equal(response.body.code, "TRUSTED_REVALIDATION_REACHED");
});
