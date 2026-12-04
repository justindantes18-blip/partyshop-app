const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const adminOverview = read("public/js/admin/features/ops-overview.js");
const adminRouting = read("public/js/admin/features/ops-routing.js");
const adminLedger = read("public/js/admin/features/ops-ledger.js");
const adminBookings = read("public/js/admin/features/ops-booking-desk.js");
const adminRequests = read("public/js/admin/features/ops-request-desk.js");
const adminApp = read("public/js/admin/ops-app.js");
const customerDashboard = read("public/js/customer/features/dashboard.js");
const customerBookings = read("public/js/customer/features/bookings.js");
const customerOrders = read("public/js/customer/features/sales-orders.js");
const customerNavigation = read("public/js/customer/features/navigation.js");
const sharedRealtime = read("public/js/shared/realtime-client.js");

function loadRealtimeCoordinator(relativePath, propertyName) {
  const fakeClient = { start() {}, stop() {} };
  const window = {
    PartyShopRealtime: { createClient: () => fakeClient }
  };
  const context = vm.createContext({ window });
  vm.runInContext(read(relativePath), context, { filename: relativePath });
  return window[propertyName];
}

test("admin realtime invalidation tracks dirty features without storing business records", () => {
  const state = loadRealtimeCoordinator(
    "public/js/admin/core/ops-realtime.js",
    "BackofficeRealtimeInvalidation"
  );
  state.mark("dashboard", "inventory");
  assert.equal(state.isDirty("dashboard"), true);
  assert.equal(state.isDirty("transactions"), false);
  state.clear("dashboard");
  assert.equal(state.isDirty("dashboard"), false);
  state.reset();
  assert.equal(state.isDirty("inventory"), false);
});

test("customer realtime invalidation tracks the active page and hidden-page dirtiness", () => {
  const state = loadRealtimeCoordinator(
    "public/js/customer/core/realtime.js",
    "CustomerRealtimeInvalidation"
  );
  assert.equal(state.isPageActive("dashboard"), true);
  state.setCurrentPage("orders");
  state.mark("dashboard", "orders");
  assert.equal(state.isPageActive("dashboard"), false);
  assert.equal(state.isPageActive("orders"), true);
  assert.equal(state.isDirty("dashboard"), true);
  state.clear("orders");
  assert.equal(state.isDirty("orders"), false);
});

test("admin Dashboard reuses domain events and coalesces active-page invalidation", () => {
  for (const eventName of [
    "booking.created",
    "booking.updated",
    "booking.status_changed",
    "booking.cancellation_requested",
    "booking.cancellation_updated",
    "payment.updated",
    "custom_request.created",
    "custom_request.updated",
    "custom_request.message_created",
    "sales_order.created",
    "sales_order.updated",
    "sales_order.payment_updated"
  ]) {
    assert.match(adminOverview, new RegExp(`"${eventName.replaceAll(".", "\\.")}"`));
  }
  assert.match(adminOverview, /mark\("dashboard"\)/);
  assert.match(adminOverview, /appState\.currentPage === "dashboard"[\s\S]*scheduleAdminDashboardRealtimeRefresh/);
  assert.match(adminOverview, /createDebouncedTask\([\s\S]*loadDashboard\(\{ quiet: true \}\)[\s\S]*280/);
  assert.doesNotMatch(sharedRealtime, /dashboard\.invalidated/);
});

test("hidden admin features stay dirty while lightweight global indicators may refresh", () => {
  assert.match(adminBookings, /mark\("bookings"\)[\s\S]*appState\.currentPage === "bookings"/);
  assert.match(adminRequests, /mark\("requests"\)[\s\S]*scheduleAdminCustomRequestRealtimeRefresh/);
  assert.match(adminRequests, /appState\.currentPage === "requests"[\s\S]*loadRequests\(\)[\s\S]*refreshRequestGlobalIndicator\(\)/);
  assert.match(adminLedger, /mark\("transactions"\)/);
  assert.match(adminRouting, /isDirty\("bookings"\)[\s\S]*loadBookings/);
  assert.match(adminRouting, /isDirty\("transactions"\)[\s\S]*loadTransactions/);
  assert.match(adminRouting, /isDirty\("requests"\)[\s\S]*loadRequests/);
  assert.match(adminRouting, /dashboard: \(\) => loadDashboard\(\)/);
});

test("one dashboard loader protects every manual and realtime request generation", () => {
  assert.equal((adminOverview.match(/async function loadDashboard\(/g) || []).length, 1);
  assert.match(adminOverview, /const requestSequence = \+\+dashboardSalesRequestSequence/);
  assert.match(adminOverview, /const requestedPeriod = dashboardSalesPeriod/);
  assert.match(adminOverview, /const requestedAnchor = formatDashboardSalesAnchor/);
  assert.match(adminOverview, /requestSequence !== dashboardSalesRequestSequence/);
  assert.match(adminOverview, /invalidationVersion !== dashboardRealtimeInvalidationVersion/);
  assert.match(adminOverview, /API\.dashboardRange\(requestedPeriod, requestedAnchor\)/);
  assert.match(adminOverview, /loadDashboard\(\{ quiet: true \}\)/);
  assert.match(adminOverview, /finally[\s\S]*setDashboardSalesLoading\(false\)/);
});

test("a newer Dashboard range response wins over an older in-flight response", async () => {
  const pending = [];
  const context = vm.createContext({
    console,
    Date,
    window: { Chart: null },
    document: { addEventListener() {}, getElementById() { return null; } },
    globalThis: null,
    appState: {
      adminUser: { id: 1 },
      currentPage: "dashboard",
      data: { dashboard: null, bookings: [], requests: [] }
    },
    API: { dashboardRange: (period, anchor) => `${period}:${anchor}` },
    fetchJson: url => new Promise(resolve => pending.push({ url, resolve })),
    PartyShopRealtime: { createDebouncedTask: () => () => {} },
    BackofficeRealtimeInvalidation: { mark() {}, clear() {} },
    $all: () => [],
    $: () => null,
    setText() {},
    showToast() {},
    formatCount: value => String(value),
    formatPeso: value => String(value),
    currentMonthYearLabel: () => "Current",
    asArray: value => Array.isArray(value) ? value : [],
    emptyRow: () => "",
    esc: value => String(value || ""),
    firstValue: (row, keys, fallback = "") => keys.find(key => row?.[key] !== undefined)
      ? row[keys.find(key => row?.[key] !== undefined)]
      : fallback,
    formatDate: value => String(value || ""),
    badge: value => String(value || ""),
    createLineChart() {},
    createDoughnutChart() {},
    normalize: value => String(value || "").toLowerCase()
  });
  context.globalThis = context;
  vm.runInContext(adminOverview, context, { filename: "ops-overview.js" });

  const older = vm.runInContext(`
    dashboardSalesPeriod = "month";
    dashboardSalesAnchor = new Date(2026, 7, 1);
    loadDashboard();
  `, context);
  const newer = vm.runInContext(`
    dashboardSalesPeriod = "year";
    dashboardSalesAnchor = new Date(2025, 0, 1);
    loadDashboard();
  `, context);

  assert.match(pending[0].url, /^month:2026-08-01$/);
  assert.match(pending[1].url, /^year:2025-01-01$/);
  pending[1].resolve({ marker: "newer", salesPeriod: "year" });
  await newer;
  pending[0].resolve({ marker: "older", salesPeriod: "month" });
  await older;

  assert.equal(context.appState.data.dashboard.marker, "newer");
  assert.equal(vm.runInContext("dashboardSalesPeriod", context), "year");
});

test("shared debounce coalesces an event burst into one task run", async () => {
  const window = {
    setTimeout,
    clearTimeout,
    addEventListener() {}
  };
  vm.runInNewContext(sharedRealtime, { window }, { filename: "realtime-client.js" });
  let runs = 0;
  const schedule = window.PartyShopRealtime.createDebouncedTask(
    async () => { runs += 1; },
    15
  );
  schedule();
  schedule();
  schedule();
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(runs, 1);
});

test("dashboard rendering replaces charts and keeps authoritative recent/request data", () => {
  assert.match(adminApp, /function destroyChart\(id\)[\s\S]*\.destroy\(\)/);
  assert.match(adminApp, /function createLineChart[\s\S]*destroyChart\(id\)/);
  assert.match(adminApp, /function createDoughnutChart[\s\S]*destroyChart\(id\)/);
  assert.match(adminOverview, /dashboard\.recentBookings/);
  assert.match(adminOverview, /dashboard\.operationalTracking/);
  assert.match(adminOverview, /dashboard\.pendingRequests/);
});

test("payment events refresh inventory and sidebar state without a full hidden ledger load", () => {
  assert.match(adminOverview, /type === "payment\.updated" \|\| type === "sales_order\.payment_updated"/);
  assert.match(adminOverview, /scheduleRealtimeInventoryRefresh/);
  assert.match(adminApp, /async function loadRealtimeInventoryState\(\)[\s\S]*fetchJson\(API\.inventory\)/);
  assert.match(adminApp, /loadRealtimeInventoryState[\s\S]*renderSidebarAlerts\(\)/);
  assert.match(adminLedger, /appState\.currentPage === "transactions" \|\| receiptIsOpen[\s\S]*await loadTransactions\(\)/);
  assert.match(adminLedger, /else if \(pendingRealtimeCollectionRefresh\)[\s\S]*loadRealtimeCollectionAlertState/);
  assert.match(adminLedger, /fetchJson\(API\.transactionCollections\)/);
});

test("customer Dashboard refresh is page-aware and excludes unrelated Sales Order events", () => {
  assert.match(customerDashboard, /CUSTOMER_DASHBOARD_REALTIME_EVENTS/);
  assert.match(customerDashboard, /"payment\.updated"/);
  assert.match(customerDashboard, /"booking\.cancellation_updated"/);
  assert.doesNotMatch(
    customerDashboard.match(/CUSTOMER_DASHBOARD_REALTIME_EVENTS[\s\S]*?\]\);/)?.[0] || "",
    /sales_order|custom_request/
  );
  assert.match(customerDashboard, /isPageActive\("dashboard"\)[\s\S]*scheduleCustomerDashboardRealtimeRefresh/);
  assert.match(customerDashboard, /createDebouncedTask\([\s\S]*loadCustomerDashboard\(\)[\s\S]*280/);
});

test("customer hidden Bookings and Orders avoid full feature reloads", () => {
  assert.match(customerNavigation, /CustomerRealtimeInvalidation\?\.setCurrentPage\(page\)/);
  assert.match(customerBookings, /mark\("bookings", "dashboard"\)/);
  assert.match(customerBookings, /isPageActive\("bookings"\)[\s\S]*scheduleCustomerBookingRealtimeRefresh/);
  assert.match(customerOrders, /mark\("orders"\)/);
  assert.match(customerOrders, /isPageActive\("orders"\)[\s\S]*scheduleCustomerSalesOrderRealtimeRefresh/);
  assert.doesNotMatch(
    customerBookings.match(/scheduleCustomerBookingRealtimeRefresh[\s\S]*?document\.addEventListener\("partyshop:realtime"/)?.[0] || "",
    /syncCustomerBookingsFromServer\(\)/
  );
});

test("customer dashboard preserves calendar state and relies on server reloads for balances", () => {
  assert.doesNotMatch(
    customerDashboard.match(/async function loadCustomerDashboard[\s\S]*?const \[bookingResponse/)?.[0] || "",
    /calendarDate\s*=.*selectedDate/
  );
  assert.match(customerDashboard, /requestCustomerBookingsForCurrentSession\(\)/);
  assert.match(customerDashboard, /requestCustomerServiceSchedule\(customerBookingState\.calendarDate\)/);
  assert.match(customerDashboard, /getCustomerPendingBalanceBooking\(bookings\)/);
  assert.match(customerDashboard, /getNextCustomerBooking\(myBookings\)/);
});

test("active and hidden reconnect paths preserve REST-based resynchronization", () => {
  assert.match(adminOverview, /partyshop:realtime-resync[\s\S]*invalidateAdminDashboardRealtime/);
  assert.match(customerDashboard, /partyshop:realtime-resync[\s\S]*mark\("dashboard"\)/);
  assert.match(customerDashboard, /isPageActive\("dashboard"\)/);
  assert.match(adminBookings, /partyshop:realtime-resync[\s\S]*mark\("bookings"\)/);
  assert.match(customerOrders, /partyshop:realtime-resync[\s\S]*mark\("orders"\)/);
});

test("Phase 5 keeps one EventSource and introduces no polling", () => {
  const relevantFrontend = [
    adminOverview,
    adminLedger,
    customerDashboard,
    customerBookings,
    customerOrders
  ].join("\n");
  assert.equal((sharedRealtime.match(/new global\.EventSource/g) || []).length, 1);
  assert.doesNotMatch(relevantFrontend, /setInterval\s*\(/);
  assert.doesNotMatch(relevantFrontend, /new EventSource\s*\(/);
});
