const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const express = require("express");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

const {
  createCustomItemRequestCreateRoutes,
  customItemRequestCreateRoutes
} = require("../src/routes/custom-requests/custom-item-request-create-routes");

async function withServer(router, action) {
  const app = express();
  app.use("/api", router);
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "API endpoint not found." });
  });

  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });

  try {
    await action(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function createAuthenticatedRoute() {
  const state = { queries: [] };
  const router = createCustomItemRequestCreateRoutes({
    authorizeCustomer(req, _res, next) {
      req.authUser = { id: 25, role: "customer", full_name: "Customer A" };
      next();
    },
    queryDatabase: async (sql, params) => {
      state.queries.push({ sql, params });
      return [];
    }
  });
  return { router, state };
}

test("POST /api/custom-item-requests is registered behind customer authentication", () => {
  const layer = customItemRequestCreateRoutes.stack.find(entry =>
    entry.route?.path === "/custom-item-requests" &&
    entry.route?.methods?.post
  );

  assert.ok(layer);
  assert.equal(layer.route.stack[0].handle.name, "requireCustomer");
});

test("unauthenticated multipart Custom Request POST is rejected, not route-level 404", async () => {
  await withServer(customItemRequestCreateRoutes, async baseUrl => {
    const body = new FormData();
    body.append("inventory_id", "9");
    body.append("message", "Pink balloon lettering");
    const response = await fetch(`${baseUrl}/custom-item-requests`, {
      method: "POST",
      body
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Authentication required." });
  });
});

test("authenticated inventory multipart POST cannot create a pre-checkout conversation", async () => {
  const runtime = createAuthenticatedRoute();
  await withServer(runtime.router, async baseUrl => {
    const body = new FormData();
    body.append("inventory_id", "9");
    body.append("message", "Pink balloon lettering");
    const response = await fetch(`${baseUrl}/custom-item-requests`, {
      method: "POST",
      body
    });
    const payload = await response.json();

    assert.equal(response.status, 409);
    assert.equal(payload.code, "CUSTOMIZATION_CHECKOUT_REQUIRED");
    assert.equal(runtime.state.queries.length, 0);
  });
});

test("authenticated Service customization is also checkout-gated", async () => {
  const runtime = createAuthenticatedRoute();
  await withServer(runtime.router, async baseUrl => {
    const body = new FormData();
    body.append("service_id", "14");
    body.append("message", "Use the celebrant's preferred program style");
    const response = await fetch(`${baseUrl}/custom-item-requests`, {
      method: "POST",
      body
    });

    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "CUSTOMIZATION_CHECKOUT_REQUIRED");
    assert.equal(runtime.state.queries.length, 0);
  });
});

test("customer request history remains available after direct creation is disabled", async () => {
  const runtime = createAuthenticatedRoute();
  await withServer(runtime.router, async baseUrl => {
    const response = await fetch(`${baseUrl}/custom-item-requests/mine`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
    assert.match(runtime.state.queries[0].sql, /LEFT JOIN bookings/);
    assert.match(runtime.state.queries[0].sql, /LEFT JOIN sales_orders/);
  });
});

test("catalog stores customization on the cart line and has no direct send action", () => {
  const catalog = read("public/js/customer/features/catalog.js");
  const cart = read("public/js/customer/features/cart.js");
  assert.match(catalog, /Customization Request/);
  assert.match(catalog, /sent to staff after your booking or order is confirmed/i);
  assert.match(cart, /line\.customization_request\s*=/);
  assert.match(cart, /applyCustomizationDraftToCartLine/);
  assert.doesNotMatch(catalog, /fetch\("\/api\/custom-item-requests"/);
  assert.doesNotMatch(catalog, /sendCustomItemRequest/);
});

test("admin Custom Request events refresh the global indicator while hidden and keep the page dirty", () => {
  const source = read("public/js/admin/features/ops-request-desk.js");
  assert.match(source, /async function refreshRequestGlobalIndicator\(\)/);
  assert.match(
    source,
    /appState\.currentPage === "requests"[\s\S]*await loadRequests\(\)[\s\S]*await refreshRequestGlobalIndicator\(\)/
  );
  assert.match(
    source,
    /BackofficeRealtimeInvalidation\?\.mark\("requests"\);[\s\S]*scheduleAdminCustomRequestRealtimeRefresh\(\)/
  );
  assert.doesNotMatch(source, /new EventSource|setInterval/);
});

test("duplicate hidden-page admin events coalesce into one authoritative badge fetch", async () => {
  const listeners = new Map();
  const dirty = new Set();
  let scheduledTask = null;
  let fetchCount = 0;
  let renderedPageCount = 0;
  let badgeValue = "";
  const context = vm.createContext({
    console,
    Date,
    Set,
    URL: { revokeObjectURL() {} },
    CSS: { escape: String },
    globalThis: null,
    window: { location: { origin: "http://localhost" } },
    document: {
      addEventListener(type, handler) { listeners.set(type, handler); },
      querySelector() { return null; }
    },
    appState: {
      currentPage: "dashboard",
      activeRequestGroup: "",
      data: { requests: [], customers: [] },
      loadErrors: {}
    },
    API: { requests: "/api/admin/custom-item-requests", customers: "/api/admin/customers" },
    PartyShopRealtime: {
      createDebouncedTask(task) {
        return () => { scheduledTask = task; };
      }
    },
    BackofficeRealtimeInvalidation: {
      mark(feature) { dirty.add(feature); },
      clear(feature) { dirty.delete(feature); }
    },
    fetchFirstAvailable: async urls => {
      if (urls[0] === "/api/admin/custom-item-requests") {
        fetchCount += 1;
        return [{ id: 41, customer_name: "Customer A", admin_viewed_at: null }];
      }
      return [];
    },
    asArray: value => Array.isArray(value) ? value : [],
    firstValue: (row, keys, fallback = "") => {
      const key = keys.find(name => row?.[name] !== undefined);
      return key ? row[key] : fallback;
    },
    normalize: value => String(value || "").toLowerCase(),
    formatCount: String,
    setText(id, value) { if (id === "requestBadge") badgeValue = value; },
    $: () => null,
    $all: () => [],
    esc: String,
    badge: String,
    PartyShopBusinessTime: {
      formatDateTime: String,
      parseInstant: value => value,
      dateKey: String,
      formatDateSeparator: String,
      formatShortTime: String,
      formatDate: String
    }
  });
  context.globalThis = context;
  vm.runInContext(read("public/js/admin/features/ops-request-desk.js"), context);
  context.renderRequests = () => { renderedPageCount += 1; };

  const handler = listeners.get("partyshop:realtime");
  handler({ detail: { type: "custom_request.created", payload: { requestId: 41 } } });
  handler({ detail: { type: "custom_request.message_created", payload: { requestId: 41 } } });
  await scheduledTask();

  assert.equal(fetchCount, 1);
  assert.equal(badgeValue, "1");
  assert.equal(renderedPageCount, 0);
  assert.equal(dirty.has("requests"), true);
});

test("customer Request events update the owned badge off-page and preserve dirty state until page load", () => {
  const source = read("public/js/customer/app.js");
  const auth = read("public/js/customer/features/auth.js");
  assert.match(source, /CustomerRealtimeInvalidation\?\.mark\("requests"\)/);
  assert.match(source, /updateCustomerMessageBadge\(requests\)/);
  assert.match(source, /if \(requestsPageActive\) \{[\s\S]*renderCustomerCustomRequestList\(\)/);
  assert.match(source, /CustomerRealtimeInvalidation\?\.clear\("requests"\)/);
  assert.match(source, /loadCustomChatMessages\(\{ preserveScroll: true \}\)/);
  assert.match(source, /function resetCustomerCustomRequestState\(\)[\s\S]*customer:\s*\[\]/);
  assert.match(auth, /resetCustomerCustomRequestState\(\)/);
  assert.doesNotMatch(source, /new EventSource|setInterval/);
});

test("mobile Service actions cancel inherited flex growth and reserve chatbot-safe scroll space", () => {
  const css = read("public/css/style.css");
  const mobile = css.slice(css.indexOf("@media (max-width: 560px)"), css.indexOf("@media (max-width: 400px)", css.indexOf("@media (max-width: 560px)")));

  assert.match(mobile, /#view-customer \.customer-service-footer \.btn,[\s\S]*flex:\s*0 0 auto/);
  assert.match(mobile, /min-height:\s*48px/);
  assert.match(mobile, /height:\s*auto/);
  assert.match(mobile, /padding:\s*12px 16px/);
  assert.match(mobile, /customer-services-page[\s\S]*padding-bottom:\s*max\(96px/);
  assert.doesNotMatch(mobile, /customer-service-footer \.btn[^{]*\{[^}]*height:\s*1(?:[0-9]{2,}|00)%/);
});

test("desktop Service cards retain their existing row actions and the shared client remains singular", () => {
  const css = read("public/css/style.css");
  const realtime = read("public/js/shared/realtime-client.js");
  assert.match(css, /\.customer-service-footer\s*\{[\s\S]*display:\s*flex/);
  assert.match(css, /\.customer-service-footer \.btn\s*\{[\s\S]*flex:\s*1/);
  assert.equal((realtime.match(/new global\.EventSource/g) || []).length, 1);
  assert.doesNotMatch(realtime, /setInterval/);
});

test("ngrok-compatible session security remains proxy-aware without weakening cookie policy", () => {
  const server = read("server.js");
  const session = read("src/middleware/session.js");
  assert.match(server, /NODE_ENV === "production"[\s\S]*app\.set\("trust proxy", 1\)/);
  assert.match(session, /sameSite:\s*"lax"/);
  assert.match(session, /secure:[\s\S]*NODE_ENV ===[\s\S]*"production"/);
  assert.doesNotMatch(session, /sameSite:\s*"none"|secure:\s*false/);
});
