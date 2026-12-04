const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

const queryPath = require.resolve("../src/database/query");
const transactionPath = require.resolve("../src/database/transaction");
const movementsPath = require.resolve("../src/services/inventory/inventory-movements");
const notificationsPath = require.resolve("../src/services/notifications/notifications");
const salesRealtimePath = require.resolve("../src/services/realtime/sales-order-realtime");
const authPath = require.resolve("../src/middleware/auth");
const uploadsPath = require.resolve("../src/middleware/uploads");

const state = {
  order: {},
  financialRecords: [],
  sql: [],
  movements: [],
  realtimeEvents: [],
  deletedUploads: [],
  transactionFailure: false,
  customRequestId: 501
};

function resetOrder(status = "cancelled") {
  state.order = {
    id: 88,
    order_code: "SO-LATE-88",
    customer_id: 25,
    customer_name: "Customer A",
    total_amount: 900,
    amount_paid: 0,
    payment_status: "unpaid",
    status,
    stock_deducted: 0,
    checkout_group_id: null,
    paymongo_checkout_id: "cs_88",
    paymongo_payment_id: null
  };
  state.financialRecords = [];
  state.sql = [];
  state.movements = [];
  state.realtimeEvents = [];
  state.transactionFailure = false;
}

async function transactionQuery(_connection, sql, params = []) {
  state.sql.push({ sql, params });

  if (/FROM users[\s\S]*role = 'customer'/i.test(sql)) {
    return [{ id: 25, full_name: "Customer A" }];
  }
  if (/FROM inventory[\s\S]*WHERE id = \?/i.test(sql) && !/sales_order_items/i.test(sql)) {
    return [{ id: 9, item_name: "Balloons", quantity: 20 }];
  }
  if (/INSERT INTO custom_item_requests/i.test(sql)) {
    return { insertId: state.customRequestId, affectedRows: 1 };
  }
  if (/INSERT INTO custom_request_messages/i.test(sql)) {
    return { insertId: 701, affectedRows: 1 };
  }
  if (/SELECT COUNT\(\*\) AS total[\s\S]*FROM transactions/i.test(sql)) {
    return [{ total: state.financialRecords.length }];
  }
  if (/SELECT id[\s\S]*FROM transactions[\s\S]*sales_order_id/i.test(sql)) {
    return state.financialRecords.length ? [{ id: 901 }] : [];
  }
  if (/INSERT INTO transactions/i.test(sql)) {
    state.financialRecords.push({ sql, params });
    return { insertId: 901, affectedRows: 1 };
  }
  if (/FROM sales_orders/i.test(sql)) {
    return [{ ...state.order }];
  }
  if (/UPDATE sales_orders[\s\S]*SET status = \?/i.test(sql)) {
    state.order.status = String(params[0]);
    return { affectedRows: 1 };
  }
  return { affectedRows: 1 };
}

require.cache[queryPath] = {
  id: queryPath,
  filename: queryPath,
  loaded: true,
  exports: { transactionQuery, dbQuery: async (sql, params) => transactionQuery(null, sql, params) }
};
require.cache[transactionPath] = {
  id: transactionPath,
  filename: transactionPath,
  loaded: true,
  exports: {
    async withDbTransaction(work) {
      if (state.transactionFailure) throw new Error("forced database failure");
      return work({});
    },
    runAfterTransactionCommit() { return true; }
  }
};
require.cache[movementsPath] = {
  id: movementsPath,
  filename: movementsPath,
  loaded: true,
  exports: {
    async logInventoryMovement(...args) { state.movements.push(args); }
  }
};
require.cache[notificationsPath] = {
  id: notificationsPath,
  filename: notificationsPath,
  loaded: true,
  exports: { createNotification: async () => ({}) }
};
require.cache[salesRealtimePath] = {
  id: salesRealtimePath,
  filename: salesRealtimePath,
  loaded: true,
  exports: {
    queueSalesOrderRealtimeEventAfterCommit(_connection, event) {
      state.realtimeEvents.push(event);
      return true;
    }
  }
};
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    requireCustomer(_req, _res, next) { next(); },
    requireBackOffice(_req, _res, next) { next(); }
  }
};
require.cache[uploadsPath] = {
  id: uploadsPath,
  filename: uploadsPath,
  loaded: true,
  exports: {
    secureSingleImageUpload() { return (_req, _res, next) => next(); },
    safeDeleteUploadFile(filePath) { state.deletedUploads.push(filePath); }
  }
};

const {
  finalizeSalesOrderPaymentInTransaction
} = require("../src/services/sales/sales-order-payments");
const {
  assertSalesOrderAcceptsPayment
} = require("../src/services/sales/sales-order-payment-eligibility");
const {
  adminSalesOrderRoutes
} = require("../src/routes/admin/admin-sales-order-routes");
const {
  customItemRequestCreateRoutes
} = require("../src/routes/custom-requests/custom-item-request-create-routes");

function routeFor(router, routePath, method) {
  return router.stack.find(layer =>
    layer.route?.path === routePath && layer.route?.methods?.[method]
  )?.route;
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("cancelled Sales Orders are rejected by every checkout eligibility spelling", () => {
  for (const status of ["cancelled", "canceled", " CANCELLED "]) {
    assert.throws(
      () => assertSalesOrderAcceptsPayment(status),
      error => error?.statusCode === 409 && error?.code === "SALES_ORDER_CANCELLED"
    );
  }
  assert.doesNotThrow(() => assertSalesOrderAcceptsPayment("pending"));

  const checkout = read("src/routes/checkout/sales-order-checkout-routes.js");
  assert.match(checkout, /SELECT[\s\S]*payment_status,[\s\S]*status[\s\S]*FROM sales_orders/);
  assert.match(checkout, /assertSalesOrderAcceptsPayment\(order\.status\)/);
  assert.ok((checkout.match(/SELECT status[\s\S]{0,180}FOR UPDATE/g) || []).length >= 2);
  assert.match(checkout, /expirePayMongoCheckoutSession\(paymongoCreated\.checkoutId\)/);
});

test("late captured Sales Order payment is auditable without inventory or reactivation", async () => {
  resetOrder("cancelled");
  const result = await finalizeSalesOrderPaymentInTransaction({}, {
    salesOrderId: 88,
    checkoutSessionId: "cs_late_88",
    paymongoPaymentId: "pay_late_88",
    paidAmount: 900
  });

  assert.equal(result.lateCancelledPayment, true);
  assert.equal(result.order.status, "cancelled");
  assert.equal(state.financialRecords.length, 1);
  assert.ok(state.financialRecords[0].params.includes("cancelled_sales_order_capture"));
  assert.ok(state.financialRecords[0].params.includes("paymongo_cancelled_sales_order_capture"));
  assert.match(state.financialRecords[0].params.join(" "), /manual reconciliation or refund review required/i);
  assert.equal(state.movements.length, 0);
  assert.equal(state.sql.some(call => /UPDATE inventory_variants/i.test(call.sql)), false);
  assert.equal(state.sql.some(call => /UPDATE inventory\s/i.test(call.sql)), false);
  const orderUpdate = state.sql.find(call => /UPDATE sales_orders/i.test(call.sql));
  assert.ok(orderUpdate);
  assert.doesNotMatch(orderUpdate.sql, /(?:^|\n)\s*status\s*=/i);
  assert.equal(state.realtimeEvents.length, 1);
  assert.equal(state.realtimeEvents[0].eventName, "sales_order.payment_updated");
});

test("duplicate late Sales Order payment does not duplicate reconciliation", async () => {
  resetOrder("canceled");
  const options = {
    salesOrderId: 88,
    checkoutSessionId: "cs_duplicate_88",
    paymongoPaymentId: "pay_duplicate_88",
    paidAmount: 900
  };
  const first = await finalizeSalesOrderPaymentInTransaction({}, options);
  const second = await finalizeSalesOrderPaymentInTransaction({}, options);
  assert.equal(first.lateCancelledPayment, true);
  assert.equal(second.alreadyFinalized, true);
  assert.equal(state.financialRecords.length, 1);
  assert.equal(state.realtimeEvents.length, 1);
});

test("admin status endpoint cannot invent paid/refunded state and emits only changed operational status", async () => {
  resetOrder("pending");
  const route = routeFor(adminSalesOrderRoutes, "/admin-sales-orders/:id/status", "put");
  const handler = route.stack.at(-1).handle;

  const forgedPayment = responseRecorder();
  await handler(
    { params: { id: "88" }, body: { status: "pending", payment_status: "paid" } },
    forgedPayment
  );
  assert.equal(forgedPayment.statusCode, 409);
  assert.equal(state.order.payment_status, "unpaid");
  assert.equal(state.realtimeEvents.length, 0);

  const changed = responseRecorder();
  await handler(
    { params: { id: "88" }, body: { status: "preparing" } },
    changed
  );
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.body.unchanged, false);
  assert.equal(state.order.status, "preparing");
  assert.equal(state.realtimeEvents.length, 1);

  const repeated = responseRecorder();
  await handler(
    { params: { id: "88" }, body: { status: "preparing" } },
    repeated
  );
  assert.equal(repeated.body.unchanged, true);
  assert.equal(state.realtimeEvents.length, 1);
});

test("legacy Custom Request creation is checkout-gated and deletes its uploaded reference image", async () => {
  state.deletedUploads = [];
  state.transactionFailure = true;
  const route = routeFor(customItemRequestCreateRoutes, "/custom-item-requests", "post");
  const handler = route.stack.at(-1).handle;
  const response = responseRecorder();

  await handler(
    {
      authUser: { id: 25 },
      body: { inventory_id: "9", message: "Blue balloons" },
      file: { filename: "new-reference.webp" }
    },
    response
  );

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.code, "CUSTOMIZATION_CHECKOUT_REQUIRED");
  assert.deepEqual(state.deletedUploads, ["/uploads/new-reference.webp"]);
});

test("legacy Custom Request creation never retains a pre-checkout upload", async () => {
  state.deletedUploads = [];
  state.transactionFailure = false;
  const route = routeFor(customItemRequestCreateRoutes, "/custom-item-requests", "post");
  const handler = route.stack.at(-1).handle;
  const response = responseRecorder();

  await handler(
    {
      authUser: { id: 25 },
      body: { inventory_id: "9", message: "Blue balloons" },
      file: { filename: "kept-reference.webp" }
    },
    response
  );

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.code, "CUSTOMIZATION_CHECKOUT_REQUIRED");
  assert.deepEqual(state.deletedUploads, ["/uploads/kept-reference.webp"]);
});

test("empty legacy Custom Request input is checkout-gated and removes its upload", async () => {
  state.deletedUploads = [];
  const route = routeFor(customItemRequestCreateRoutes, "/custom-item-requests", "post");
  const handler = route.stack.at(-1).handle;
  const response = responseRecorder();

  await handler(
    {
      authUser: { id: 25 },
      body: { inventory_id: "9", message: "" },
      file: { filename: "invalid-reference.webp" }
    },
    response
  );

  assert.equal(response.statusCode, 409);
  assert.deepEqual(state.deletedUploads, ["/uploads/invalid-reference.webp"]);
});

test("QR completion and creation integrations avoid duplicate realtime side effects", () => {
  const qr = read("src/routes/sales/sales-order-completion-routes.js");
  const creation = read("src/services/sales/sales-order-creation.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");

  assert.ok(
    qr.indexOf("alreadyCompleted: true") <
      qr.indexOf("queueSalesOrderRealtimeEventAfterCommit(connection")
  );
  assert.ok(
    creation.indexOf("queueSalesOrderRealtimeEventAfterCommit(connection") >
      creation.indexOf("INSERT INTO sales_order_items")
  );
  assert.match(combined, /if \(hasSubmittedSalesItems\)[\s\S]*createSalesOrderInTransaction/);
  assert.match(combined, /if \(!claim\.isNew[\s\S]*already_prepared: true/);
});
