const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

function createStorage(initial = {}) {
  const values = new Map(
    Object.entries(initial).map(([key, value]) => [key, String(value)])
  );

  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    has(key) {
      return values.has(key);
    },
    value(key) {
      return values.get(key);
    }
  };
}

function createAuthRuntime({ authResponse } = {}) {
  const localStorage = createStorage();
  const sessionStorage = createStorage({ customerTheme: "dark" });
  const dbWrites = [];
  const views = [];
  let checkoutAttemptCleared = false;

  const context = vm.createContext({
    console: {
      error() {},
      warn() {}
    },
    localStorage,
    sessionStorage,
    fetch: async () => authResponse || {
      ok: false,
      status: 401,
      async json() {
        return { authenticated: false };
      }
    },
    DB: {
      set(key, value) {
        dbWrites.push([key, value]);
      }
    },
    document: {
      getElementById() {
        return null;
      },
      querySelectorAll() {
        return [];
      }
    },
    invalidateCustomerNotificationState() {},
    closeAllDrops() {},
    closeCartPanel() {},
    closeCustomRequestPanel() {},
    closeReferenceImageViewer() {},
    hideChatbot() {},
    clearChatbotMessages() {},
    deactivateCustomerDialog() {},
    clearDirectPackageBooking() {},
    clearCheckoutSelectionSource() {},
    clearPendingCustomerCheckout() {
      localStorage.removeItem("yps_pending_customer_checkout");
    },
    clearCheckoutAttemptMetadata() {
      checkoutAttemptCleared = true;
      [
        "yps_active_checkout_attempt",
        "yps_active_checkout_attempt_mode",
        "yps_active_checkout_attempt_signature",
        "yps_active_checkout_attempt_customer"
      ].forEach(key => sessionStorage.removeItem(key));
    },
    setSelectedCheckoutAddons() {},
    updateCartUI: async () => {},
    switchView(view) {
      views.push(view);
    },
    showSection() {},
    showCustomAlert() {},
    showToast() {},
    resetAuthForms() {},
    showAuthSection() {}
  });

  vm.runInContext(
    read("public/js/customer/features/auth.js"),
    context,
    { filename: "public/js/customer/features/auth.js" }
  );

  return {
    context,
    localStorage,
    sessionStorage,
    dbWrites,
    views,
    checkoutAttemptWasCleared: () => checkoutAttemptCleared
  };
}

function responseRecorder(resolve) {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      resolve?.(this);
      return this;
    }
  };
}

const dbPath = require.resolve("../db");
const queryPath = require.resolve("../src/database/query");
let lastDbCall = null;
let lastDbQueryCall = null;
let dbCalls = [];

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query(sql, params, callback) {
      if (typeof params === "function") {
        callback = params;
        params = [];
      }
      lastDbCall = { sql, params };
      dbCalls.push(lastDbCall);
      if (/FROM bookings/i.test(sql)) {
        callback(null, [{ id: Number(params[0]), customer_id: 101 }]);
        return;
      }
      if (/FROM custom_item_requests/i.test(sql)) {
        callback(null, [{ id: Number(params[0]), customer_id: 101 }]);
        return;
      }
      if (/INSERT INTO custom_request_messages/i.test(sql)) {
        callback(null, { insertId: 77 });
        return;
      }
      if (/UPDATE notifications/i.test(sql)) {
        callback(null, { affectedRows: 1 });
        return;
      }
      callback(null, []);
    }
  }
};

require.cache[queryPath] = {
  id: queryPath,
  filename: queryPath,
  loaded: true,
  exports: {
    async dbQuery(sql, params = []) {
      lastDbQueryCall = { sql, params };
      return [{ id: 44, customer_name: "Customer A", item_name: "Custom Decor" }];
    },
    async transactionQuery() {
      throw new Error("Unexpected transaction query in identity security test.");
    }
  }
};

const {
  requireBookingAccess,
  requireCustomRequestAccess,
  requireSelf
} = require("../src/middleware/auth");
const {
  customItemRequestCreateRoutes
} = require("../src/routes/custom-requests/custom-item-request-create-routes");
const {
  customItemRequestMessageRoutes
} = require("../src/routes/custom-requests/custom-item-request-message-routes");
const {
  notificationReadRoutes
} = require("../src/routes/notifications/notification-routes");
const {
  profileRoutes
} = require("../src/routes/auth/profile-routes");

function routeFor(router, pathValue, method) {
  return router.stack.find(layer => {
    const routePath = layer.route?.path;
    const matchesPath = Array.isArray(routePath)
      ? routePath.includes(pathValue)
      : routePath === pathValue;
    return matchesPath && layer.route?.methods?.[method];
  })?.route;
}

test("1. forged local customer objects cannot bootstrap a session", async () => {
  const runtime = createAuthRuntime();
  runtime.localStorage.setItem("user", JSON.stringify({ id: 999, role: "customer" }));
  runtime.localStorage.setItem("loggedInUser", JSON.stringify({ id: 999, role: "owner" }));

  const restored = await vm.runInContext("restoreSessionOnLoad()", runtime.context);

  assert.equal(restored, false);
  assert.equal(vm.runInContext("getLoggedInCustomer()", runtime.context), null);
  assert.equal(runtime.localStorage.has("user"), false);
  assert.equal(runtime.localStorage.has("loggedInUser"), false);
});

test("2. the authenticated server customer wins over forged storage", async () => {
  const runtime = createAuthRuntime({
    authResponse: {
      ok: true,
      status: 200,
      async json() {
        return {
          authenticated: true,
          user: { id: 202, full_name: "Customer B", role: "customer" }
        };
      }
    }
  });
  runtime.localStorage.setItem("user", JSON.stringify({ id: 101, full_name: "Customer A", role: "customer" }));

  assert.equal(await vm.runInContext("restoreSessionOnLoad()", runtime.context), true);
  const customer = vm.runInContext("getLoggedInCustomer()", runtime.context);

  assert.equal(customer.id, 202);
  assert.equal(customer.full_name, "Customer B");
  assert.equal(runtime.localStorage.has("user"), false);
  assert.equal(runtime.localStorage.has("loggedInUser"), false);
  assert.deepEqual(runtime.views, ["customer"]);
});

test("3. logout and cross-account switch clear customer-specific recovery state", async () => {
  const runtime = createAuthRuntime({
    authResponse: {
      ok: true,
      status: 200,
      async json() {
        return { success: true };
      }
    }
  });

  vm.runInContext("setAuthenticatedCustomer({ id: 101, full_name: 'Customer A', role: 'customer' })", runtime.context);
  runtime.localStorage.setItem("yps_pending_customer_checkout", "A");
  runtime.sessionStorage.setItem("yps_active_checkout_attempt_customer", "101");
  runtime.sessionStorage.setItem("customerTheme", "dark");

  await vm.runInContext("doLogout()", runtime.context);
  vm.runInContext("setAuthenticatedCustomer({ id: 202, full_name: 'Customer B', role: 'customer' })", runtime.context);

  assert.equal(vm.runInContext("getLoggedInCustomer().id", runtime.context), 202);
  assert.equal(runtime.localStorage.has("yps_pending_customer_checkout"), false);
  assert.equal(runtime.sessionStorage.has("yps_active_checkout_attempt_customer"), false);
  assert.equal(runtime.checkoutAttemptWasCleared(), true);
  assert.equal(runtime.sessionStorage.value("customerTheme"), "dark");
  assert.ok(runtime.dbWrites.some(([key, value]) => key === "bookings" && value.length === 0));
  assert.ok(runtime.dbWrites.some(([key, value]) => key === "cart" && value.length === 0));
});

test("4. customer identity has no persistent read/write or mutable alias", () => {
  const auth = read("public/js/customer/features/auth.js");
  const customerSource = [
    "public/js/customer/app.js",
    "public/js/customer/features/auth.js",
    "public/js/customer/features/cart.js",
    "public/js/customer/features/chatbot.js",
    "public/js/customer/features/checkout.js",
    "public/js/customer/features/notifications.js",
    "public/js/customer/features/payments.js"
  ].map(read).join("\n");

  assert.doesNotMatch(auth, /localStorage\.(?:getItem|setItem)\(["'](?:user|loggedInUser)["']/);
  assert.match(auth, /function getLoggedInUser\(\)\s*{\s*return getLoggedInCustomer\(\);\s*}/);
  assert.doesNotMatch(customerSource, /\bcurrentUser\b|\bcheckoutAuthenticatedCustomer\b/);
});

test("5. checkout clients no longer send authenticated customer identity", () => {
  const source = read("public/js/customer/app.js");
  assert.doesNotMatch(source, /customer_id\s*:\s*loggedInUser/);
  assert.doesNotMatch(source, /customer_name\s*:\s*loggedInUser/);
});

test("6. trusted checkout routes still derive ownership and totals server-side", () => {
  const booking = read("src/routes/booking/booking-create-routes.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const sales = read("src/routes/checkout/sales-order-checkout-routes.js");

  [booking, combined, sales].forEach(source => {
    assert.match(source, /requireCustomer/);
    assert.match(source, /Number\(req\.authUser\.id\)/);
  });
  assert.match(booking, /buildTrustedBookingInventoryItems/);
  assert.match(combined, /validateTrustedSalesItems/);
  assert.match(combined, /validateStructuredServiceSelections/);
  assert.match(sales, /validateTrustedSalesItems/);
});

test("7. pending checkout storage strips payment-provider URLs", () => {
  const source = read("public/js/customer/features/checkout.js");
  assert.match(source, /localStorage\.removeItem\(PENDING_CUSTOMER_CHECKOUT_KEY\)/);
  assert.match(source, /checkout_url: discardedCheckoutUrl/);
  assert.doesNotMatch(source, /window\.location\.href\s*=\s*pending\.checkout_url/);
  assert.doesNotMatch(source, /any https URL is trusted/i);
});

test("8. obsolete handoff keys, cache buckets, and local cancellation are removed", () => {
  const publicSource = [
    "public/js/customer/app.js",
    "public/js/customer/core/storage.js",
    "public/js/customer/features/bookings.js",
    "public/js/customer/features/payments.js"
  ].map(read).join("\n");

  assert.doesNotMatch(publicSource, /lastBookingId|lastBookingCode|lastSalesOrderId|lastSalesOrderCode/);
  assert.doesNotMatch(publicSource, /confirmCancelBooking|addActivity|revenueHistory|DB\.activity/);
  assert.match(publicSource, /openCustomerCancelBookingPrompt/);
});

test("9. owned Custom Request list uses requireCustomer and ignores query identity", async () => {
  const route = routeFor(customItemRequestCreateRoutes, "/custom-item-requests/mine", "get");
  assert.ok(route);
  assert.equal(route.stack[0].handle.name, "requireCustomer");

  lastDbQueryCall = null;
  const response = responseRecorder();
  await route.stack.at(-1).handle(
    {
      authUser: { id: 101, role: "customer" },
      query: { customer_id: "999" }
    },
    response
  );

  assert.deepEqual(lastDbQueryCall.params, [101]);
  assert.match(lastDbQueryCall.sql, /WHERE r\.customer_id = \?/);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body[0].id, 44);
});

test("10. Custom Request frontend uses the owned route and sends no customer actor fields", () => {
  const app = read("public/js/customer/app.js");
  const catalog = read("public/js/customer/features/catalog.js");

  assert.match(app, /fetch\("\/api\/custom-item-requests\/mine"/);
  assert.doesNotMatch(app, /custom-item-requests\?customer_id|formData\.append\("sender_(?:id|role|name)"/);
  assert.doesNotMatch(catalog, /formData\.append\("customer_id"/);
});

test("11. forged Custom Request message actors are replaced by the session actor", async () => {
  const route = routeFor(customItemRequestMessageRoutes, "/custom-item-requests/:id/messages", "post");
  assert.deepEqual(
    route.stack.slice(0, 2).map(layer => layer.handle.name),
    ["requireAuth", "requireCustomRequestAccess"]
  );

  lastDbCall = null;
  dbCalls = [];
  await new Promise(resolve => {
    route.stack.at(-1).handle(
      {
        params: { id: "55" },
        customRequest: { id: 55, customer_id: 101 },
        authUser: { id: 101, role: "customer", full_name: "Session Customer" },
        body: {
          message: "Hello",
          sender_id: 999,
          sender_role: "staff",
          sender_name: "Forged Staff"
        }
      },
      responseRecorder(() => resolve())
    );
  });

  const messageInsert = dbCalls.find(call => /INSERT INTO custom_request_messages/i.test(call.sql));
  assert.ok(messageInsert);
  assert.deepEqual(
    messageInsert.params.slice(0, 4),
    [55, "customer", 101, "Session Customer"]
  );
});

test("12. notification scope ignores a forged browser role", async () => {
  const route = routeFor(notificationReadRoutes, "/notifications/read-all", "post");
  assert.equal(route.stack[0].handle.name, "requireAuth");

  lastDbCall = null;
  await new Promise(resolve => {
    route.stack.at(-1).handle(
      {
        authUser: { id: 101, role: "customer" },
        body: { role: "admin" }
      },
      responseRecorder(() => resolve())
    );
  });

  assert.deepEqual(lastDbCall.params, ["customer", 101]);
});

test("13. profile me route preserves requireAuth and requireSelf", () => {
  const route = routeFor(profileRoutes, "/profile/me", "put");
  assert.ok(route);
  assert.equal(route.stack[0].handle.name, "requireAuth");
  assert.equal(route.stack[2].handle.name, "requireSelf");

  const request = { params: {}, authUser: { id: 101, role: "customer" } };
  route.stack[1].handle(request, responseRecorder(), () => {});
  let nextCalled = false;
  requireSelf(request, responseRecorder(), () => {
    nextCalled = true;
  });
  assert.equal(request.params.id, "101");
  assert.equal(nextCalled, true);
});

test("14. legacy profile authorization still rejects another user ID", () => {
  let nextCalled = false;
  const response = responseRecorder();
  requireSelf(
    { params: { id: "202" }, authUser: { id: 101, role: "customer" } },
    response,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
});

test("15. customer frontend uses ID-free profile and password routes", () => {
  const profile = read("public/js/customer/features/profile.js");
  const auth = read("public/js/customer/features/auth.js");
  const passwordRoutes = read("src/routes/auth/auth-routes.js");

  assert.match(profile, /fetch\("\/api\/profile\/me"/);
  assert.match(auth, /fetch\("\/api\/change-password"/);
  assert.match(passwordRoutes, /"\/change-password"[\s\S]*"\/change-password\/:id"[\s\S]*requireAuth[\s\S]*requireSelf/);
});

test("16. cached Booking tampering remains blocked by session ownership", async () => {
  const response = await new Promise(resolve => {
    requireBookingAccess(
      { params: { id: "7001" }, authUser: { id: 202, role: "customer" } },
      responseRecorder(value => resolve(value)),
      () => resolve({ statusCode: 200, nextCalled: true })
    );
  });
  assert.equal(response.statusCode, 403);

  const receipt = read("src/routes/booking/booking-receipt-routes.js");
  const cancellation = read("src/routes/booking/booking-cancellation-routes.js");
  assert.match(receipt, /requireCustomer[\s\S]*AND b\.customer_id = \?/);
  assert.match(cancellation, /"\/bookings\/:id"[\s\S]*requireCustomer,[\s\S]*requireBookingAccess/);
});

test("17. AI and chatbot identity remain bound to the server session", () => {
  const planRoutes = read("src/routes/ai/package-builder/ai-package-builder-plan-routes.js");
  const configuration = read("src/services/ai/package-builder/ai-package-builder-configuration.js");
  const chatbot = read("src/routes/ai/chatbot/customer-chatbot-routes.js");

  assert.match(planRoutes, /requireCustomer/);
  assert.match(planRoutes, /Number\(snapshot\.customerId\) !== Number\(req\.authUser\.id\)/);
  assert.match(configuration, /Number\(configuration\.customerId\) !== Number\(req\.authUser\.id\)/);
  assert.match(configuration, /Number\(draft\.customerId\) !== customerId/);
  assert.match(chatbot, /intentionally ignored[\s\S]*req\.body\.userId/);
  assert.match(chatbot, /Customer identity comes only from[\s\S]*validated server session/);
});

test("18. fulfillment reads and mutations retain existing authorization", () => {
  const routes = read("src/routes/booking/booking-fulfillment-routes.js");
  assert.match(routes, /"\/bookings\/:id\/fulfillment",[\s\S]*requireAuth,[\s\S]*requireBookingAccess/);
  assert.match(routes, /reconcile: !isCustomer/);
  assert.match(routes, /"\/bookings\/:id\/complete",[\s\S]*requireBackOffice/);
  assert.match(routes, /requireValidQrToken,[\s\S]*requireBackOffice/);
  assert.match(routes, /const actor = getBackOfficeActor\(req\)/);
});

test("19. Customer cannot read or message another Customer's Custom Request", () => {
  let nextCalled = false;
  const response = responseRecorder();
  requireCustomRequestAccess(
    {
      params: { id: "55" },
      authUser: { id: 202, role: "customer" }
    },
    response,
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
});

test("20. Staff message identity and Customer notification target come only from the session/request", async () => {
  const route = routeFor(customItemRequestMessageRoutes, "/custom-item-requests/:id/messages", "post");
  dbCalls = [];
  await new Promise(resolve => {
    route.stack.at(-1).handle(
      {
        params: { id: "55" },
        customRequest: { id: 55, customer_id: 101 },
        authUser: { id: 7, role: "staff", full_name: "Session Staff" },
        body: {
          message: "Your request is ready for review.",
          sender_id: 999,
          sender_role: "customer",
          sender_name: "Forged Customer"
        }
      },
      responseRecorder(() => resolve())
    );
  });

  const messageInsert = dbCalls.find(call => /INSERT INTO custom_request_messages/i.test(call.sql));
  const notificationInsert = dbCalls.find(call => /INSERT INTO notifications/i.test(call.sql));
  assert.deepEqual(messageInsert.params.slice(0, 4), [55, "staff", 7, "Session Staff"]);
  assert.deepEqual(notificationInsert.params.slice(0, 2), ["customer", 101]);
});
