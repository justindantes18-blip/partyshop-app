const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const axios = require("axios");

const {
  classifyPayMongoCreationFailure,
  createPayMongoCheckoutSession
} = require("../src/services/checkout/paymongo-checkout");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  buildPayMongoIdempotencyKey,
  creationContextFromAttempt,
  contextIsRecoverable,
  preparePayMongoCreationAttempt
} = require("../src/services/checkout/paymongo-creation-recovery");

const {
  createRentalCheckoutHoldService
} = require("../src/services/booking/rental-checkout-holds");

test("same logical PayMongo creation reuses its persisted key and exact request", async () => {
  const attempt = {
    id: 41,
    request_hash: "trusted-request-hash",
    response_json: "{}"
  };
  const updates = [];
  const updateAttempt = async (_id, fields) => {
    updates.push(fields);
    attempt.response_json = fields.response_json || attempt.response_json;
  };
  const request = {
    lineItems: [{ currency: "PHP", amount: 5000, name: "Booking", quantity: 1 }],
    description: "Booking payment",
    successUrl: "https://example.test/success",
    cancelUrl: "https://example.test/cancel",
    metadata: { booking_id: "7" }
  };
  const first = await preparePayMongoCreationAttempt({
    attempt,
    purpose: "booking:downpayment:7:5000",
    request,
    target: { kind: "booking", booking_id: 7 },
    updateAttempt
  });
  const second = await preparePayMongoCreationAttempt({
    attempt,
    purpose: "booking:downpayment:7:5000",
    request: { ...request, description: "browser/current values are ignored on replay" },
    target: { kind: "booking", booking_id: 7 },
    updateAttempt
  });

  assert.equal(first.idempotencyKey, second.idempotencyKey);
  assert.deepEqual(second.request, request);
  assert.equal(updates[0].status, PROVIDER_AMBIGUOUS_STATUS);
  assert.equal(creationContextFromAttempt(attempt).idempotency_key, first.idempotencyKey);
  assert.equal(updates.length, 1);
});

test("PayMongo client sends the stable Idempotency-Key header", async () => {
  const originalPost = axios.post;
  let capturedConfig = null;
  axios.post = async (_url, _body, config) => {
    capturedConfig = config;
    return {
      data: {
        data: {
          id: "cs_test",
          attributes: { checkout_url: "https://pay.example/checkout" }
        }
      }
    };
  };
  try {
    await createPayMongoCheckoutSession({
      lineItems: [{ amount: 100, currency: "PHP", name: "Test", quantity: 1 }],
      description: "Test",
      successUrl: "https://example.test/success",
      cancelUrl: "https://example.test/cancel",
      metadata: {},
      idempotencyKey: "stable-key"
    });
  } finally {
    axios.post = originalPost;
  }
  assert.equal(capturedConfig.headers["Idempotency-Key"], "stable-key");
});

test("409 and uncertain transport failures remain ambiguous", () => {
  assert.equal(
    classifyPayMongoCreationFailure({ response: { status: 409 } }, { requestStarted: true }),
    "ambiguous"
  );
  assert.equal(
    classifyPayMongoCreationFailure({ code: "ECONNRESET" }, { requestStarted: true }),
    "ambiguous"
  );
  assert.equal(
    classifyPayMongoCreationFailure({ response: { status: 422 } }, { requestStarted: true }),
    "definitive"
  );
});

test("recovery window is based on first provider attempt, not later retries", () => {
  assert.equal(contextIsRecoverable({ first_attempted_at: new Date().toISOString() }), true);
  assert.equal(contextIsRecoverable({ first_attempted_at: "2000-01-01T00:00:00.000Z" }), false);
  assert.match(
    buildPayMongoIdempotencyKey({ attemptId: 5, requestHash: "hash", purpose: "purpose" }),
    /^yus-checkout-5-/
  );
});

test("stale cleanup delegates provider ambiguity to same-key recovery and never generic release", async () => {
  let released = 0;
  let recoveredAttemptId = null;
  const service = createRentalCheckoutHoldService({
    query: async sql => sql.includes("SELECT DISTINCT")
      ? [{ attempt_id: 9, booking_id: 12, attempt_status: PROVIDER_AMBIGUOUS_STATUS }]
      : [],
    withTransaction: async callback => callback({}),
    queryInTransaction: async () => ({ affectedRows: 0 }),
    releaseEventDates: async () => { released += 1; },
    releaseServiceTeams: async () => { released += 1; },
    recoverAmbiguous: async attemptId => {
      recoveredAttemptId = attemptId;
      return { outcome: "ambiguous" };
    },
    logError: () => {}
  });
  const result = await service.expireStaleRentalCheckoutHolds();
  assert.equal(recoveredAttemptId, 9);
  assert.equal(result.held, 1);
  assert.equal(released, 0);
});

test("manual-review attempts remain held and have no cleanup release path", async () => {
  let recoveryCalls = 0;
  const service = createRentalCheckoutHoldService({
    query: async sql => sql.includes("SELECT DISTINCT")
      ? [{ attempt_id: 10, booking_id: 13, attempt_status: PROVIDER_MANUAL_REVIEW_STATUS }]
      : [],
    recoverAmbiguous: async () => { recoveryCalls += 1; },
    logError: () => {}
  });
  const result = await service.expireStaleRentalCheckoutHolds();
  assert.equal(result.manualReview, 1);
  assert.equal(result.held, 1);
  assert.equal(recoveryCalls, 0);
});

test("generic Service Team expiration explicitly excludes provider-protected attempts", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/services/booking/service-team-reservations.js"),
    "utf8"
  );
  assert.match(source, /UNRESOLVED_PROVIDER_STATUS_SQL/);
  assert.match(source, /LEFT JOIN checkout_attempts/);
});
