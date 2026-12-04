const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

class FakeResponse extends EventEmitter {
  constructor({ writeResults = [] } = {}) {
    super();
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.body = null;
    this.writableEnded = false;
    this.destroyed = false;
    this.writeResults = [...writeResults];
  }

  status(code) {
    this.statusCode = code;
    return this;
  }

  setHeader(name, value) {
    this.headers[String(name).toLowerCase()] = String(value);
  }

  flushHeaders() {}

  write(chunk) {
    if (this.writableEnded) throw Object.assign(new Error("ended"), { code: "EPIPE" });
    this.chunks.push(String(chunk));
    return this.writeResults.length ? this.writeResults.shift() : true;
  }

  json(body) {
    this.body = body;
    this.writableEnded = true;
    return this;
  }

  end() {
    if (this.writableEnded) return;
    this.writableEnded = true;
    this.emit("close");
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.writableEnded = true;
    this.emit("close");
  }

  output() {
    return this.chunks.join("");
  }
}

function fakeRequest(headers = {}, ipAddress = "127.0.0.1") {
  const request = new EventEmitter();
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );
  request.protocol = "https";
  request.ip = ipAddress;
  request.socket = { remoteAddress: ipAddress };
  request.get = name => normalizedHeaders[String(name).toLowerCase()] || undefined;
  return request;
}

const {
  REALTIME_EVENTS,
  ALLOWED_REALTIME_EVENTS,
  sanitizeRealtimePayload
} = require("../src/services/realtime/realtime-events");

const {
  createRealtimeService,
  RealtimeConnectionLimitError
} = require("../src/services/realtime/realtime-service");

const {
  createBookingRealtimePublisher
} = require("../src/services/realtime/booking-realtime");

const {
  createPaymentRealtimePublisher,
  createPaymentRealtimeScheduler
} = require("../src/services/realtime/payment-realtime");

const {
  createCustomRequestRealtimePublisher,
  createCustomRequestRealtimeScheduler
} = require("../src/services/realtime/custom-request-realtime");

const {
  createSalesOrderRealtimePublisher,
  createSalesOrderRealtimeScheduler
} = require("../src/services/realtime/sales-order-realtime");

test("customer channels are isolated and back-office delivery is separately scoped", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const customerA = new FakeResponse();
  const customerB = new FakeResponse();
  const admin = new FakeResponse();
  const staff = new FakeResponse();

  service.registerConnection({
    user: { id: 25, role: "customer" },
    request: fakeRequest(),
    response: customerA
  });
  service.registerConnection({
    user: { id: 30, role: "customer" },
    request: fakeRequest(),
    response: customerB
  });
  service.registerConnection({
    user: { id: 1, role: "admin" },
    request: fakeRequest(),
    response: admin
  });
  service.registerConnection({
    user: { id: 2, role: "staff" },
    request: fakeRequest(),
    response: staff
  });

  service.publishToCustomer(
    25,
    REALTIME_EVENTS.BOOKING_UPDATED,
    { bookingId: 123 }
  );

  assert.match(customerA.output(), /event: booking\.updated[\s\S]*"bookingId":123/);
  assert.doesNotMatch(customerB.output(), /event: booking\.updated/);
  assert.doesNotMatch(admin.output(), /event: booking\.updated/);

  service.publishToBackoffice(
    REALTIME_EVENTS.BOOKING_CREATED,
    { bookingId: 124 }
  );

  assert.match(admin.output(), /event: booking\.created/);
  assert.match(staff.output(), /event: booking\.created/);
  assert.doesNotMatch(customerA.output(), /event: booking\.created/);
  service.shutdown();
});

test("admin-only realtime delivery excludes owner and staff connections", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const admin = new FakeResponse();
  const owner = new FakeResponse();
  const staff = new FakeResponse();

  service.registerConnection({
    user: { id: 1, role: "admin" },
    request: fakeRequest(),
    response: admin
  });
  service.registerConnection({
    user: { id: 2, role: "owner" },
    request: fakeRequest(),
    response: owner
  });
  service.registerConnection({
    user: { id: 3, role: "staff" },
    request: fakeRequest(),
    response: staff
  });

  service.publishToAdmin(
    REALTIME_EVENTS.NOTIFICATION_CREATED,
    { notificationId: 77 }
  );

  assert.match(admin.output(), /"notificationId":77/);
  assert.doesNotMatch(owner.output(), /"notificationId":77/);
  assert.doesNotMatch(staff.output(), /"notificationId":77/);
  service.shutdown();
});

test("connection limits reject the fourth tab and disconnect cleanup releases capacity", () => {
  const service = createRealtimeService({
    maxConnectionsPerUser: 3,
    heartbeatMs: 60_000
  });
  const requests = [];

  for (let index = 0; index < 3; index += 1) {
    const request = fakeRequest();
    requests.push(request);
    service.registerConnection({
      user: { id: 25, role: "customer" },
      request,
      response: new FakeResponse()
    });
  }

  assert.equal(service.activeConnectionCount(25), 3);
  assert.throws(
    () => service.registerConnection({
      user: { id: 25, role: "customer" },
      request: fakeRequest(),
      response: new FakeResponse()
    }),
    RealtimeConnectionLimitError
  );

  requests[0].emit("close");
  assert.equal(service.activeConnectionCount(25), 2);
  assert.doesNotThrow(() => service.registerConnection({
    user: { id: 25, role: "customer" },
    request: fakeRequest(),
    response: new FakeResponse()
  }));
  service.shutdown();
});

test("active per-IP limits span users and release capacity on disconnect", () => {
  const service = createRealtimeService({
    maxConnectionsPerUser: 3,
    maxConnectionsPerIp: 2,
    heartbeatMs: 60_000
  });
  const firstRequest = fakeRequest({}, "::ffff:10.0.0.8");

  service.registerConnection({
    user: { id: 25, role: "customer" },
    request: firstRequest,
    response: new FakeResponse()
  });
  service.registerConnection({
    user: { id: 30, role: "customer" },
    request: fakeRequest({}, "10.0.0.8"),
    response: new FakeResponse()
  });

  assert.equal(service.activeConnectionCountForIp("10.0.0.8"), 2);
  assert.throws(
    () => service.registerConnection({
      user: { id: 1, role: "admin" },
      request: fakeRequest({}, "10.0.0.8"),
      response: new FakeResponse()
    }),
    error => error instanceof RealtimeConnectionLimitError &&
      error.code === "REALTIME_IP_CONNECTION_LIMIT"
  );

  firstRequest.emit("close");
  assert.equal(service.activeConnectionCountForIp("10.0.0.8"), 1);
  assert.doesNotThrow(() => service.registerConnection({
    user: { id: 1, role: "admin" },
    request: fakeRequest({}, "10.0.0.8"),
    response: new FakeResponse()
  }));
  service.shutdown();
});

test("a backpressured SSE client is destroyed and unregistered immediately", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const slowResponse = new FakeResponse({ writeResults: [true, false] });
  service.registerConnection({
    user: { id: 25, role: "customer" },
    request: fakeRequest(),
    response: slowResponse
  });

  const delivered = service.publishToCustomer(
    25,
    REALTIME_EVENTS.BOOKING_UPDATED,
    { bookingId: 123 }
  );

  assert.equal(delivered, 0);
  assert.equal(slowResponse.destroyed, true);
  assert.equal(service.activeConnectionCount(25), 0);
  service.shutdown();
});

test("heartbeat revalidation closes a stream whose session is no longer valid", async () => {
  const service = createRealtimeService({
    heartbeatMs: 10,
    logError() {}
  });
  const response = new FakeResponse();
  service.registerConnection({
    user: { id: 25, role: "customer" },
    request: fakeRequest(),
    response,
    validateSession: async () => null
  });

  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(service.activeConnectionCount(25), 0);
  assert.equal(response.writableEnded, true);
  service.shutdown();
});

test("untrusted event names and malformed payloads are rejected without crashing", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const response = new FakeResponse();
  service.registerConnection({
    user: { id: 25, role: "customer" },
    request: fakeRequest(),
    response
  });

  assert.equal(service.publishToCustomer(25, "server.execute", { command: "x" }), 0);
  assert.equal(service.publishToCustomer(25, REALTIME_EVENTS.BOOKING_UPDATED, null), 0);
  assert.equal(service.publishToCustomer(25, REALTIME_EVENTS.BOOKING_UPDATED, { bookingId: "bad" }), 0);
  assert.doesNotMatch(response.output(), /server\.execute|booking\.updated/);
  service.shutdown();
});

test("booking publisher sends only a booking ID to its customer and back-office", () => {
  const calls = [];
  const publish = createBookingRealtimePublisher({
    publishToCustomer(userId, eventName, payload) {
      calls.push(["customer", userId, eventName, payload]);
      return 1;
    },
    publishToBackoffice(eventName, payload) {
      calls.push(["backoffice", eventName, payload]);
      return 2;
    }
  });

  const delivered = publish({
    eventName: REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
    bookingId: 77,
    customerId: 25,
    sensitive: "must not pass"
  });

  assert.deepEqual(delivered, { customer: 1, backoffice: 2 });
  assert.deepEqual(calls, [
    ["customer", 25, "booking.status_changed", { bookingId: 77 }],
    ["backoffice", "booking.status_changed", { bookingId: 77 }]
  ]);
});

test("payment.updated is allowlisted and strips everything except bookingId", () => {
  assert.equal(ALLOWED_REALTIME_EVENTS.has("payment.updated"), true);
  assert.deepEqual(
    sanitizeRealtimePayload("payment.updated", {
      bookingId: 77,
      customerId: 25,
      amount: 500,
      providerPayload: { secret: "must not pass" }
    }),
    { bookingId: 77 }
  );
  assert.equal(
    sanitizeRealtimePayload("payment.updated", { bookingId: "invalid" }),
    null
  );
});

test("payment publisher isolates Customer A from Customer B and reaches back-office", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const customerA = new FakeResponse();
  const customerB = new FakeResponse();
  const admin = new FakeResponse();
  const staff = new FakeResponse();

  for (const [user, response] of [
    [{ id: 25, role: "customer" }, customerA],
    [{ id: 30, role: "customer" }, customerB],
    [{ id: 1, role: "admin" }, admin],
    [{ id: 2, role: "staff" }, staff]
  ]) {
    service.registerConnection({ user, request: fakeRequest(), response });
  }

  const publish = createPaymentRealtimePublisher(service);
  assert.deepEqual(publish({
    bookingId: 77,
    customerId: 25,
    amount: 500,
    secret: "must not pass"
  }), { customer: 1, backoffice: 2 });

  assert.match(customerA.output(), /event: payment\.updated[\s\S]*"bookingId":77/);
  assert.doesNotMatch(customerA.output(), /amount|secret|customerId/);
  assert.doesNotMatch(customerB.output(), /event: payment\.updated/);
  assert.match(admin.output(), /event: payment\.updated/);
  assert.match(staff.output(), /event: payment\.updated/);
  service.shutdown();
});

test("Custom Request events are allowlisted and payloads retain only requestId", () => {
  for (const eventName of [
    "custom_request.created",
    "custom_request.updated",
    "custom_request.message_created"
  ]) {
    assert.equal(ALLOWED_REALTIME_EVENTS.has(eventName), true);
    assert.deepEqual(
      sanitizeRealtimePayload(eventName, {
        requestId: 50,
        customerId: 25,
        message: "must not pass",
        image: "/uploads/private.jpg"
      }),
      { requestId: 50 }
    );
  }
});

test("Custom Request publisher rejects invalid events and invalid ownership payloads", () => {
  const calls = [];
  const publish = createCustomRequestRealtimePublisher({
    publishToCustomer(...args) { calls.push(args); return 1; },
    publishToBackoffice(...args) { calls.push(args); return 1; }
  });

  assert.deepEqual(publish({
    eventName: "custom_request.deleted",
    requestId: 50,
    customerId: 25
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
    requestId: 0,
    customerId: 25
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
    requestId: 50,
    customerId: "forged"
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(calls, []);
});

test("Custom Request publisher isolates the owner and reaches back-office", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const customerA = new FakeResponse();
  const customerB = new FakeResponse();
  const admin = new FakeResponse();
  const staff = new FakeResponse();

  for (const [user, response] of [
    [{ id: 25, role: "customer" }, customerA],
    [{ id: 30, role: "customer" }, customerB],
    [{ id: 1, role: "admin" }, admin],
    [{ id: 2, role: "staff" }, staff]
  ]) {
    service.registerConnection({ user, request: fakeRequest(), response });
  }

  const publish = createCustomRequestRealtimePublisher(service);
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.CUSTOM_REQUEST_MESSAGE_CREATED,
    requestId: 50,
    customerId: 25,
    message: "must not pass"
  }), { customer: 1, backoffice: 2 });

  assert.match(customerA.output(), /event: custom_request\.message_created[\s\S]*"requestId":50/);
  assert.doesNotMatch(customerA.output(), /"message":|"customerId":/);
  assert.doesNotMatch(customerB.output(), /event: custom_request\./);
  assert.match(admin.output(), /event: custom_request\.message_created/);
  assert.match(staff.output(), /event: custom_request\.message_created/);
  service.shutdown();
});

test("Custom Request publisher failure is non-fatal", () => {
  const errors = [];
  const publish = createCustomRequestRealtimePublisher(
    {
      publishToCustomer() { throw new Error("SSE unavailable"); },
      publishToBackoffice() { throw new Error("must not reach"); }
    },
    { logError(...args) { errors.push(args); } }
  );

  assert.doesNotThrow(() => {
    assert.deepEqual(publish({
      eventName: REALTIME_EVENTS.CUSTOM_REQUEST_CREATED,
      requestId: 50,
      customerId: 25
    }), { customer: 0, backoffice: 0 });
  });
  assert.equal(errors.length, 1);
});

test("Custom Request scheduler publishes only when its transaction callback runs", () => {
  const callbacks = [];
  const events = [];
  const schedule = createCustomRequestRealtimeScheduler({
    queueAfterCommit(_connection, callback) {
      callbacks.push(callback);
      return true;
    },
    publish(event) { events.push(event); }
  });

  schedule({}, {
    eventName: REALTIME_EVENTS.CUSTOM_REQUEST_CREATED,
    requestId: 50,
    customerId: 25
  });
  assert.deepEqual(events, []);
  callbacks[0]();
  assert.deepEqual(events, [{
    eventName: "custom_request.created",
    requestId: 50,
    customerId: 25
  }]);

  schedule({}, {
    eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
    requestId: 50,
    customerId: 25
  });
  // Simulated rollback: the transaction discards callbacks[1].
  assert.equal(events.length, 1);
});

test("Sales Order events are allowlisted and payloads retain only salesOrderId", () => {
  for (const eventName of [
    "sales_order.created",
    "sales_order.updated",
    "sales_order.payment_updated"
  ]) {
    assert.equal(ALLOWED_REALTIME_EVENTS.has(eventName), true);
    assert.deepEqual(
      sanitizeRealtimePayload(eventName, {
        salesOrderId: 88,
        customerId: 25,
        amount: 900,
        receipt_qr_token: "must-not-pass"
      }),
      { salesOrderId: 88 }
    );
  }
});

test("Sales Order publisher rejects invalid events and malformed owner data", () => {
  const calls = [];
  const publish = createSalesOrderRealtimePublisher({
    publishToCustomer(...args) { calls.push(args); return 1; },
    publishToBackoffice(...args) { calls.push(args); return 1; }
  });

  assert.deepEqual(publish({
    eventName: "sales_order.deleted",
    salesOrderId: 88,
    customerId: 25
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED,
    salesOrderId: 0,
    customerId: 25
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED,
    salesOrderId: 88,
    customerId: "forged"
  }), { customer: 0, backoffice: 0 });
  assert.deepEqual(calls, []);
});

test("Sales Order publisher isolates Customer A and reaches back-office", () => {
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const customerA = new FakeResponse();
  const customerB = new FakeResponse();
  const admin = new FakeResponse();
  const staff = new FakeResponse();

  for (const [user, response] of [
    [{ id: 25, role: "customer" }, customerA],
    [{ id: 30, role: "customer" }, customerB],
    [{ id: 1, role: "admin" }, admin],
    [{ id: 2, role: "staff" }, staff]
  ]) {
    service.registerConnection({ user, request: fakeRequest(), response });
  }

  const publish = createSalesOrderRealtimePublisher(service);
  assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.SALES_ORDER_PAYMENT_UPDATED,
    salesOrderId: 88,
    customerId: 25,
    amount: 900
  }), { customer: 1, backoffice: 2 });

  assert.match(customerA.output(), /event: sales_order\.payment_updated[\s\S]*"salesOrderId":88/);
  assert.doesNotMatch(customerA.output(), /"customerId":|"amount":/);
  assert.doesNotMatch(customerB.output(), /event: sales_order\./);
  assert.match(admin.output(), /event: sales_order\.payment_updated/);
  assert.match(staff.output(), /event: sales_order\.payment_updated/);
  service.shutdown();
});

test("Sales Order publisher failure is non-fatal", () => {
  const errors = [];
  const publish = createSalesOrderRealtimePublisher(
    {
      publishToCustomer() { throw new Error("SSE unavailable"); },
      publishToBackoffice() { throw new Error("must not reach"); }
    },
    { logError(...args) { errors.push(args); } }
  );

  assert.doesNotThrow(() => assert.deepEqual(publish({
    eventName: REALTIME_EVENTS.SALES_ORDER_CREATED,
    salesOrderId: 88,
    customerId: 25
  }), { customer: 0, backoffice: 0 }));
  assert.equal(errors.length, 1);
});

test("Sales Order scheduler publishes only after its commit callback runs", () => {
  const callbacks = [];
  const events = [];
  const schedule = createSalesOrderRealtimeScheduler({
    queueAfterCommit(_connection, callback) {
      callbacks.push(callback);
      return true;
    },
    publish(event) { events.push(event); }
  });

  schedule({}, {
    eventName: REALTIME_EVENTS.SALES_ORDER_CREATED,
    salesOrderId: 88,
    customerId: 25
  });
  assert.deepEqual(events, []);
  callbacks[0]();
  assert.equal(events.length, 1);

  schedule({}, {
    eventName: REALTIME_EVENTS.SALES_ORDER_PAYMENT_UPDATED,
    salesOrderId: 88,
    customerId: 25
  });
  // Simulated rollback discards callbacks[1].
  assert.equal(events.length, 1);
});

test("transaction post-commit actions run after commit and never after rollback", async () => {
  const dbPath = require.resolve("../db");
  const transactionPath = require.resolve("../src/database/transaction");
  delete require.cache[transactionPath];

  const connections = [];
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      getConnection(callback) {
        const connection = {
          committed: false,
          rolledBack: false,
          beginTransaction(done) { done(); },
          commit(done) { this.committed = true; done(); },
          rollback(done) { this.rolledBack = true; done(); },
          release() {},
          query(_sql, _params, done) { done(null, []); }
        };
        connections.push(connection);
        callback(null, connection);
      }
    }
  };

  const {
    withDbTransaction,
    runAfterTransactionCommit
  } = require("../src/database/transaction");

  const paymentEvents = [];
  const queuePayment = createPaymentRealtimeScheduler({
    queueAfterCommit: runAfterTransactionCommit,
    publish(event) {
      paymentEvents.push(event);
    }
  });

  const events = [];
  await withDbTransaction(async connection => {
    runAfterTransactionCommit(connection, () => events.push("committed"));
    queuePayment(connection, { bookingId: 77, customerId: 25 });
    assert.deepEqual(events, []);
    assert.deepEqual(paymentEvents, []);
  });
  assert.deepEqual(events, ["committed"]);
  assert.deepEqual(paymentEvents, [{
    eventName: "payment.updated",
    bookingId: 77,
    customerId: 25
  }]);

  await assert.rejects(
    withDbTransaction(async connection => {
      runAfterTransactionCommit(connection, () => events.push("rolled-back"));
      queuePayment(connection, { bookingId: 78, customerId: 25 });
      throw new Error("forced transaction failure");
    }),
    /forced transaction failure/
  );
  assert.deepEqual(events, ["committed"]);
  assert.equal(paymentEvents.length, 1);
  assert.equal(connections[1].rolledBack, true);
});

test("trusted manual payment paths queue payment events only after their writes", () => {
  for (const file of [
    "src/routes/booking/booking-payment-routes.js",
    "src/routes/booking/booking-manual-payment-routes.js"
  ]) {
    const source = read(file);
    const duplicateReturn = source.indexOf("alreadyProcessed: true");
    const transactionWrite = source.indexOf("insertBookingCollectionTransactionInTransaction(");
    const publication = source.indexOf("queuePaymentRealtimeEventAfterCommit(connection");

    assert.ok(duplicateReturn >= 0, `${file} keeps its idempotent duplicate return`);
    assert.ok(transactionWrite > duplicateReturn, `${file} writes only after duplicate detection`);
    assert.ok(publication > transactionWrite, `${file} queues realtime only after the payment write`);
    assert.match(source, /customerId:\s*booking\.customer_id/);
  }
});

test("PayMongo booking finalization queues payment refreshes for normal and late-cancelled processing", () => {
  const payments = read("src/services/booking/booking-payments.js");
  const webhook = read("src/routes/checkout/paymongo-webhook-routes.js");
  const duplicateBranch = payments.indexOf("if (duplicateRows.length)");
  const duplicateReturn = payments.indexOf("alreadyFinalized: true", duplicateBranch);
  const collectionWrite = payments.indexOf("insertBookingCollectionTransactionInTransaction(");
  const publication = payments.indexOf("queuePaymentRealtimeEventAfterCommit(connection");

  assert.ok(duplicateBranch >= 0 && duplicateReturn > duplicateBranch);
  assert.ok(collectionWrite > duplicateReturn);
  assert.ok(publication > collectionWrite);
  assert.equal((payments.match(/queuePaymentRealtimeEventAfterCommit\(connection/g) || []).length, 2);
  assert.ok(webhook.indexOf('claim.state === "processed"') < webhook.indexOf("await finalizeBookingPayment({"));
  assert.doesNotMatch(webhook, /queuePaymentRealtimeEventAfterCommit|publishPaymentRealtimeEvent/);
});

test("combined checkout reuses central payment finalization without duplicate publication", () => {
  const combined = read("src/services/checkout/combined-checkout-payments.js");
  assert.match(combined, /await finalizeBookingPaymentInTransaction\(/);
  assert.equal((combined.match(/queuePaymentRealtimeEventAfterCommit\(connection/g) || []).length, 1);
  assert.match(
    combined,
    /if \(!alreadyFinalized\) \{[\s\S]*?queuePaymentRealtimeEventAfterCommit\(connection/
  );
  assert.ok(
    combined.indexOf("alreadyFinalized: true") <
      combined.indexOf("await finalizeBookingPaymentInTransaction(")
  );
});

test("partial and remaining-balance PayMongo payments share the successful event path", () => {
  const payments = read("src/services/booking/booking-payments.js");
  const statusDerivation = payments.indexOf("const newPaymentStatus");
  const paymentTypeDerivation = payments.indexOf("const normalizedPaymentType");
  const publication = payments.indexOf("queuePaymentRealtimeEventAfterCommit(connection");

  assert.ok(statusDerivation >= 0);
  assert.ok(paymentTypeDerivation > statusDerivation);
  assert.ok(publication > paymentTypeDerivation);
  assert.match(payments, /newBalance <= 0[\s\S]*?"paid"[\s\S]*?"partial"/);
  assert.match(payments, /"remaining_balance"[\s\S]*?"final_payment"/);
});

test("combined booking creation and remaining delivery-return mutations are post-commit", () => {
  const creation = read("src/services/booking/booking-creation.js");
  const delivery = read("src/routes/booking/booking-delivery-routes.js");
  const returns = read("src/routes/booking/booking-return-routes.js");

  assert.match(creation, /queueBookingRealtimeEventAfterCommit\(connection,[\s\S]*?BOOKING_CREATED/);
  assert.ok(
    creation.indexOf("queueBookingRealtimeEventAfterCommit(connection") >
      creation.indexOf("INSERT INTO bookings")
  );

  for (const source of [delivery, returns]) {
    assert.match(source, /queueBookingRealtimeEventAfterCommit\(connection,[\s\S]*?BOOKING_UPDATED/);
    assert.match(source, /customerId:\s*booking\.customer_id/);
    assert.ok(source.indexOf("alreadyCompleted: true") < source.indexOf("queueBookingRealtimeEventAfterCommit(connection"));
  }
});

test("notification creation publishes to the intended scope and defers transaction events", async () => {
  const notificationPath = require.resolve("../src/services/notifications/notifications");
  delete require.cache[notificationPath];
  const { createNotificationService } = require(notificationPath);
  const calls = [];
  const queued = [];
  const database = {
    query(_sql, _params, callback) {
      callback(null, { insertId: 901, affectedRows: 1 });
    }
  };
  const publisher = {
    publishToCustomer(...args) { calls.push(["customer", ...args]); return 1; },
    publishToBackoffice(...args) { calls.push(["backoffice", ...args]); return 1; }
  };
  const createNotification = createNotificationService({
    database,
    publisher,
    queueAfterCommit(_connection, callback) {
      queued.push(callback);
      return true;
    }
  });

  await createNotification({
    user_role: "customer",
    user_id: 25,
    title: "Created"
  });
  assert.deepEqual(calls, [[
    "customer",
    25,
    "notification.created",
    { notificationId: 901 }
  ]]);

  calls.length = 0;
  await createNotification({
    user_role: "admin",
    title: "Transactional"
  }, { query: database.query });
  assert.deepEqual(calls, []);
  assert.equal(queued.length, 1);

  // A rollback discards this callback; publication cannot happen unless the
  // transaction helper invokes it after a successful commit.
  assert.deepEqual(calls, []);
  queued[0]();
  assert.deepEqual(calls, [[
    "backoffice",
    "notification.created",
    { notificationId: 901 }
  ]]);
});

test("realtime route rejects anonymous users and accepts authenticated customer/back-office scopes", () => {
  const {
    createRealtimeRoutes
  } = require("../src/routes/realtime/realtime-routes");
  const service = createRealtimeService({ heartbeatMs: 60_000 });
  const pass = (_req, _res, next) => next();
  const auth = (req, res, next) => {
    if (!req.testUser) return res.status(401).json({ message: "Authentication required." });
    req.authUser = req.testUser;
    return next();
  };
  const router = createRealtimeRoutes({
    requireAuthMiddleware: auth,
    revalidateSession: async req => req.authUser,
    service,
    connectionLimiters: { ipLimiter: pass, userLimiter: pass }
  });
  const route = router.stack.find(layer => layer.route)?.route;

  function invoke(testUser, headers = { host: "partyshop.test" }) {
    const req = fakeRequest(headers);
    req.testUser = testUser;
    const res = new FakeResponse();
    for (const layer of route.stack) {
      let continued = false;
      layer.handle(req, res, () => { continued = true; });
      if (!continued) break;
    }
    return { req, res };
  }

  const anonymous = invoke(null);
  assert.equal(anonymous.res.statusCode, 401);
  assert.equal(service.activeConnectionCount(), 0);

  const customer = invoke({ id: 25, role: "customer" });
  assert.equal(customer.res.statusCode, 200);
  assert.match(customer.res.headers["content-type"], /text\/event-stream/);
  assert.equal(service.activeConnectionCount(25), 1);

  const backoffice = invoke({ id: 1, role: "owner" });
  assert.equal(backoffice.res.statusCode, 200);
  assert.equal(service.activeConnectionCount(1), 1);

  const crossOrigin = invoke(
    { id: 30, role: "customer" },
    {
      host: "partyshop.test",
      origin: "https://attacker.test",
      "sec-fetch-site": "cross-site"
    }
  );
  assert.equal(crossOrigin.res.statusCode, 403);
  assert.equal(service.activeConnectionCount(30), 0);
  service.shutdown();
});

test("dedicated user reconnect limiter rejects abusive attempts without limiting delivery", () => {
  const {
    createRealtimeConnectionLimiters
  } = require("../src/middleware/rate-limit");
  const { userLimiter } = createRealtimeConnectionLimiters();
  const req = fakeRequest();
  req.authUser = { id: 25 };
  let accepted = 0;
  let rejected = 0;

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const res = new FakeResponse();
    userLimiter(req, res, () => { accepted += 1; });
    if (res.statusCode === 429) rejected += 1;
  }

  assert.equal(accepted, 20);
  assert.equal(rejected, 5);
});

test("frontend uses one shared EventSource and targeted debounced REST refreshes", () => {
  const shared = read("public/js/shared/realtime-client.js");
  const customerAuth = read("public/js/customer/features/auth.js");
  const customerNotices = read("public/js/customer/features/notifications.js");
  const customerBookings = read("public/js/customer/features/bookings.js");
  const adminNotices = read("public/js/admin/features/ops-notices.js");
  const adminBookings = read("public/js/admin/features/ops-booking-desk.js");
  const customerReceipts = read("public/js/customer/features/receipts.js");
  const adminLedger = read("public/js/admin/features/ops-ledger.js");
  const customerCustomRequests = read("public/js/customer/app.js");
  const adminCustomRequests = read("public/js/admin/features/ops-request-desk.js");
  const customerSalesOrders = read("public/js/customer/features/sales-orders.js");
  const serverCreate = read("src/routes/booking/booking-create-routes.js");

  assert.equal((shared.match(/new global\.EventSource/g) || []).length, 1);
  assert.match(shared, /partyshop:realtime-resync/);
  assert.match(customerAuth, /startCustomerRealtime/);
  assert.match(customerAuth, /stopCustomerRealtime/);
  assert.match(customerNotices, /refreshCustomerNotificationUI\(\{ forceRefresh: true \}\)/);
  assert.match(customerBookings, /loadCustomerBookingsPage\(\)/);
  assert.match(adminNotices, /await loadNotifications\(\)/);
  assert.match(adminBookings, /await loadBookings\(\)/);
  assert.match(shared, /"payment\.updated"/);
  assert.match(customerBookings, /type === "payment\.updated"/);
  assert.match(
    customerReceipts,
    /openCustomerBookingReceipt\(\s*state\.bookingId,\s*true,\s*state\.salesOrderId\s*\)/
  );
  assert.match(adminBookings, /type === "payment\.updated"/);
  assert.match(adminLedger, /await loadTransactions\(\)/);
  assert.match(shared, /"custom_request\.created"/);
  assert.match(customerCustomRequests, /type\.startsWith\("custom_request\."\)/);
  assert.match(adminCustomRequests, /type\.startsWith\("custom_request\."\)/);
  assert.match(customerCustomRequests, /createDebouncedTask\([\s\S]*?220/);
  assert.match(adminCustomRequests, /createDebouncedTask\([\s\S]*?220/);
  assert.match(customerCustomRequests, /partyshop:realtime-resync[\s\S]*customRequestResyncRequested = true/);
  assert.match(adminCustomRequests, /partyshop:realtime-resync[\s\S]*adminCustomRequestResyncRequested = true/);
  assert.match(shared, /"sales_order\.created"/);
  assert.match(customerSalesOrders, /type[\s\S]*startsWith\("sales_order\."\)/);
  assert.match(customerSalesOrders, /await loadCustomerOrdersPage\(\)/);
  assert.match(customerReceipts, /customerRealtimeSalesReceiptOrderId/);
  assert.match(customerReceipts, /customer-combined-receipt-modal/);
  assert.match(adminLedger, /pendingRealtimeSalesOrderId/);
  assert.equal((shared.match(/new global\.EventSource/g) || []).length, 1);
  assert.ok(
    serverCreate.lastIndexOf("publishBookingRealtimeEvent({") >
      serverCreate.indexOf("const bookingResult = await withDbTransaction")
  );
});

test("Custom Request mutations publish the correct event only after successful writes", () => {
  const creation = read("src/services/custom-requests/customization-request-activation.js");
  const messages = read("src/routes/custom-requests/custom-item-request-message-routes.js");
  const status = read("src/routes/custom-requests/custom-item-request-admin-management-routes.js");
  const legacyReply = read("src/routes/custom-requests/custom-item-request-reply-routes.js");

  const createMessageInsert = creation.indexOf("INSERT INTO custom_request_messages");
  const createdEvent = creation.indexOf(
    "queueCustomRequestRealtimeEventAfterCommit(connection",
    createMessageInsert
  );
  assert.ok(createdEvent > createMessageInsert);
  assert.match(creation, /CUSTOM_REQUEST_CREATED[\s\S]*customerId: transaction\.customer_id/);

  const insertFailure = messages.indexOf("if (insertError)");
  const messageEvent = messages.indexOf("publishCustomRequestRealtimeEvent({");
  const duplicateReturn = messages.indexOf("Message already sent.");
  const insertCall = messages.lastIndexOf("insertMessage();");
  assert.ok(messageEvent > insertFailure);
  assert.ok(duplicateReturn < insertCall);
  assert.match(messages, /CUSTOM_REQUEST_MESSAGE_CREATED[\s\S]*req\.customRequest\.customer_id/);

  const unchangedReturn = status.indexOf("unchanged: true");
  const statusEvent = status.indexOf(
    "queueCustomRequestRealtimeEventAfterCommit(connection",
    unchangedReturn
  );
  const statusWrite = status.indexOf("UPDATE custom_item_requests", unchangedReturn);
  assert.ok(statusWrite > unchangedReturn && statusEvent > statusWrite);
  assert.match(status, /CUSTOM_REQUEST_UPDATED[\s\S]*currentRows\[0\]\.customer_id/);

  assert.match(legacyReply, /const unchanged =[\s\S]*if \(unchanged\)[\s\S]*unchanged: true/);
  assert.ok(
    legacyReply.indexOf("publishCustomRequestRealtimeEvent({") >
      legacyReply.indexOf("if (updateError)")
  );
});

test("Custom Request realtime refresh preserves both draft composers and selected files", () => {
  const customer = read("public/js/customer/app.js");
  const admin = read("public/js/admin/features/ops-request-desk.js");

  assert.match(customer, /loadCustomChatMessages\(\{ preserveScroll: true \}\)/);
  assert.match(customer, /messagesElement|custom-message-body/);
  assert.doesNotMatch(
    customer.match(/scheduleCustomerCustomRequestRealtimeRefresh[\s\S]*?document\.addEventListener\("partyshop:realtime"/)?.[0] || "",
    /renderCustomerCustomRequestWorkspace|cleanupCustomerCustomRequestAttachment/
  );

  assert.match(admin, /refreshActiveAdminCustomRequest/);
  assert.match(admin, /messagesElement\.innerHTML = renderCustomRequestConversation/);
  assert.doesNotMatch(
    admin.match(/async function refreshActiveAdminCustomRequest[\s\S]*?async function viewRequestDetails/)?.[0] || "",
    /pane\.innerHTML|clearAdminCustomRequestAttachment/
  );
  assert.match(customer, /nearBottom:[\s\S]*scrollTop/);
  assert.match(admin, /nearBottom:[\s\S]*scrollTop/);
});

test("Sales Order creation, payment, admin status, and QR completion use post-commit events", () => {
  const creation = read("src/services/sales/sales-order-creation.js");
  const payment = read("src/services/sales/sales-order-payments.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const adminStatus = read("src/routes/admin/admin-sales-order-routes.js");
  const qr = read("src/routes/sales/sales-order-completion-routes.js");

  assert.ok(
    creation.indexOf("queueSalesOrderRealtimeEventAfterCommit(connection") >
      creation.indexOf("INSERT INTO sales_order_items")
  );
  assert.match(creation, /SALES_ORDER_CREATED[\s\S]*customerId: customer\.id/);
  assert.match(combined, /createSalesOrderInTransaction\(connection/);

  assert.ok(
    payment.lastIndexOf("queueSalesOrderRealtimeEventAfterCommit(connection") >
      payment.indexOf("UPDATE checkout_attempts")
  );
  assert.match(payment, /SALES_ORDER_PAYMENT_UPDATED/);

  assert.match(adminStatus, /SELECT id, customer_id, status, payment_status[\s\S]*FOR UPDATE/);
  assert.match(adminStatus, /if \(currentStatus === nextStatus\)[\s\S]*unchanged: true/);
  assert.match(adminStatus, /SALES_ORDER_UPDATED[\s\S]*customerId: order\.customer_id/);
  assert.doesNotMatch(adminStatus, /SET payment_status = \?, status = \?/);

  assert.match(qr, /if \([\s\S]*order\.status[\s\S]*"completed"[\s\S]*alreadyCompleted: true/);
  assert.ok(
    qr.indexOf("queueSalesOrderRealtimeEventAfterCommit(connection") >
      qr.indexOf("UPDATE sales_orders")
  );
});

test("Sales Order realtime frontend preserves filters and refreshes only the affected open receipt", () => {
  const orders = read("public/js/customer/features/sales-orders.js");
  const receipts = read("public/js/customer/features/receipts.js");
  const ledger = read("public/js/admin/features/ops-ledger.js");

  assert.match(orders, /customerOrdersState\.search/);
  assert.match(orders, /customerOrdersState\.status/);
  assert.doesNotMatch(
    orders.match(/scheduleCustomerSalesOrderRealtimeRefresh[\s\S]*?document\.addEventListener\("partyshop:realtime"/)?.[0] || "",
    /customerOrdersState\.(?:search|status)\s*=/
  );
  assert.match(receipts, /pendingCustomerRealtimeSalesReceiptOrderId[\s\S]*customerRealtimeSalesReceiptOrderId/);
  assert.match(receipts, /customer-sales-receipt-modal/);
  assert.match(ledger, /Number\(openReceipt\.salesOrderId[\s\S]*pendingRealtimeSalesOrderId/);
  assert.match(ledger, /await loadTransactions\(\)/);
});

test("Custom Request message signal follows unread-state work and failed creation deletes only its new upload", () => {
  const messages = read("src/routes/custom-requests/custom-item-request-message-routes.js");
  const creation = read("src/routes/custom-requests/custom-item-request-create-routes.js");
  const unreadWork = messages.indexOf("const updateUnreadState");
  const settled = messages.indexOf(".finally(() =>", unreadWork);
  const realtime = messages.indexOf("publishCustomRequestRealtimeEvent({", settled);

  assert.ok(unreadWork >= 0 && settled > unreadWork && realtime > settled);
  assert.match(creation, /if \(req\.file\) deleteUpload\(`\/uploads\/\$\{req\.file\.filename\}`\)/);
  assert.match(creation, /CUSTOMIZATION_CHECKOUT_REQUIRED/);
});
