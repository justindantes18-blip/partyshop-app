const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const db = require("../db");

const {
  resolveAdminPresetDateRange,
  resolveAdminDateRangeFilter,
  addAdminDateFilter
} = require("../src/utils/shared/admin-transaction-filters");

const {
  adminTransactionCollectionRoutes
} = require("../src/routes/admin/admin-transaction-collection-routes");

const adminHtml = read("public/admin.html");
const adminCss = read("public/css/admin.css");
const customRequestHelpersJs = read("public/js/shared/custom-request-helpers.js");
const formattersJs = read("public/js/admin/core/ops-formatters.js");
const appJs = read("public/js/admin/ops-app.js");
const bookingDeskJs = read("public/js/admin/features/ops-booking-desk.js");
const ledgerJs = read("public/js/admin/features/ops-ledger.js");

function createBrowserVmContext() {
  const elements = new Map();

  function getOrCreateElement(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: "",
        textContent: "",
        hidden: false,
        dataset: {},
        attributes: {},
        listeners: {},
        options: [{ value: "" }],
        classList: { toggle() {}, add() {}, remove() {} },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        removeAttribute(k) { delete this.attributes[k]; },
        getAttribute(k) { return this.attributes[k]; },
        addEventListener(type, fn) {
          this.listeners[type] = this.listeners[type] || [];
          this.listeners[type].push(fn);
        },
        focus() {}
      });
    }
    return elements.get(id);
  }

  for (const id of [
    "bookingDateFilter", "bookingDateCustomGroup", "bookingDateFrom", "bookingDateTo", "bookingDateSummary", "bookingDateError",
    "txnDateFilter", "txnDateCustomGroup", "txnDateFrom", "txnDateTo", "txnDateSummary", "txnDateError",
    "txnTypeFilter", "txnSourceFilter", "txnStatusFilter", "txnSearch"
  ]) {
    getOrCreateElement(id);
  }
  getOrCreateElement("bookingDateFilter").value = "all";
  getOrCreateElement("txnDateFilter").value = "this_year";

  const documentMock = {
    getElementById(id) {
      return getOrCreateElement(id);
    },
    querySelector(sel) {
      if (sel && sel.startsWith("#")) return getOrCreateElement(sel.slice(1));
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {}
  };

  const sandbox = {
    console,
    Date,
    Intl,
    URLSearchParams,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Boolean,
    history: { scrollRestoration: "auto" },
    location: { href: "http://localhost/admin", pathname: "/admin", search: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: () => 0,
    clearTimeout() {},
    requestAnimationFrame: (fn) => fn(),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    document: documentMock,
    window: {},
    globalThis: {},
    appState: {
      currentPage: "bookings",
      data: {
        bookings: [],
        transactions: [],
        salesOrders: [],
        monthlyCollections: null
      },
      activeBookingStatus: "",
      activeTransactionTab: "all",
      selectedCalendarDate: "",
      calendarDate: new Date(2026, 7, 1),
      bookingDateRangeState: null,
      txnDateRangeState: null,
      loadErrors: {}
    },
    SERVICE_CATEGORIES: [],
    COLLECTION_CATEGORY_OPTIONS: [],
    $all() { return []; },
    $(sel) { return sel && sel.startsWith("#") ? getOrCreateElement(sel.slice(1)) : null; },
    firstValue(obj, keys, fallback = "") {
      for (const k of keys) {
        if (obj?.[k] !== undefined && obj?.[k] !== null && String(obj[k]).trim() !== "") {
          return obj[k];
        }
      }
      return fallback;
    },
    asArray(v) { return Array.isArray(v) ? v : []; },
    normalize(v) { return String(v || "").trim().toLowerCase(); },
    addEventListener() {},
    removeEventListener() {},
    debounce(fn) { return fn; },
    showToast() {}
  };

  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);

  vm.runInContext(customRequestHelpersJs, context);
  vm.runInContext(formattersJs, context);
  return { context, elements };
}

test("Scenario 1: admin HTML contains preset dropdowns, From/To date inputs, summaries, and error elements", () => {
  assert.match(adminHtml, /id="bookingDateFilter"/);
  assert.match(adminHtml, /id="bookingDateCustomGroup"/);
  assert.match(adminHtml, /id="bookingDateFrom"/);
  assert.match(adminHtml, /id="bookingDateTo"/);
  assert.match(adminHtml, /id="bookingDateSummary"/);
  assert.match(adminHtml, /id="bookingDateError"/);

  assert.match(adminHtml, /id="txnDateFilter"/);
  assert.match(adminHtml, /id="txnDateCustomGroup"/);
  assert.match(adminHtml, /id="txnDateFrom"/);
  assert.match(adminHtml, /id="txnDateTo"/);
  assert.match(adminHtml, /id="txnDateSummary"/);
  assert.match(adminHtml, /id="txnDateError"/);

  for (const preset of ["all", "today", "this_week", "this_month", "last_month", "this_year", "last_year", "custom"]) {
    assert.ok(adminHtml.includes(`value="${preset}"`), `Missing option for preset: ${preset}`);
  }
});

test("Scenario 2: Bookings defaults to All Dates and Transactions defaults to This Year in HTML markup", () => {
  assert.match(adminHtml, /<option value="all" selected>All Dates<\/option>/);
  assert.match(adminHtml, /<option value="this_year" selected>This Year<\/option>/);
});

test("Scenario 3: backend admin date presets calculate exact Asia/Manila boundaries including Jan-to-Dec rollover", () => {
  const anchor = "2026-08-12";
  const todayRange = resolveAdminPresetDateRange("today", anchor);
  assert.equal(todayRange.startDate, "2026-08-12");
  assert.equal(todayRange.endDate, "2026-08-12");
  assert.equal(todayRange.startBound, "2026-08-11 16:00:00");
  assert.equal(todayRange.endBoundExclusive, "2026-08-12 16:00:00");

  const weekRange = resolveAdminPresetDateRange("this_week", anchor);
  assert.equal(weekRange.startDate, "2026-08-10");
  assert.equal(weekRange.endDate, "2026-08-16");
  assert.equal(weekRange.startBound, "2026-08-09 16:00:00");
  assert.equal(weekRange.endBoundExclusive, "2026-08-16 16:00:00");

  const monthRange = resolveAdminPresetDateRange("this_month", anchor);
  assert.equal(monthRange.startDate, "2026-08-01");
  assert.equal(monthRange.endDate, "2026-08-31");
  assert.equal(monthRange.startBound, "2026-07-31 16:00:00");
  assert.equal(monthRange.endBoundExclusive, "2026-08-31 16:00:00");

  const janLastMonth = resolveAdminPresetDateRange("last_month", "2026-01-05");
  assert.equal(janLastMonth.startDate, "2025-12-01");
  assert.equal(janLastMonth.endDate, "2025-12-31");

  const yearRange = resolveAdminPresetDateRange("this_year", anchor);
  assert.equal(yearRange.startDate, "2026-01-01");
  assert.equal(yearRange.endDate, "2026-12-31");
  assert.equal(yearRange.startBound, "2025-12-31 16:00:00");
  assert.equal(yearRange.endBoundExclusive, "2026-12-31 16:00:00");

  const lastYearRange = resolveAdminPresetDateRange("last_year", anchor);
  assert.equal(lastYearRange.startDate, "2025-01-01");
  assert.equal(lastYearRange.endDate, "2025-12-31");
});

test("Scenario 4: leap year and month-end dates are accurately resolved", () => {
  const leapMonth = resolveAdminPresetDateRange("this_month", "2024-02-15");
  assert.equal(leapMonth.startDate, "2024-02-01");
  assert.equal(leapMonth.endDate, "2024-02-29");

  const nonLeapMonth = resolveAdminPresetDateRange("this_month", "2026-02-15");
  assert.equal(nonLeapMonth.startDate, "2026-02-01");
  assert.equal(nonLeapMonth.endDate, "2026-02-28");
});

test("Scenario 5: custom range accepts single day (From === To)", () => {
  const range = resolveAdminDateRangeFilter({
    start_date: "2026-05-18",
    end_date: "2026-05-18"
  });
  assert.equal(range.valid, true);
  assert.equal(range.mode, "date");
  assert.equal(range.startDate, "2026-05-18");
  assert.equal(range.endDate, "2026-05-18");
  assert.equal(range.startBound, "2026-05-17 16:00:00");
  assert.equal(range.endBoundExclusive, "2026-05-18 16:00:00");
});

test("Scenario 6: custom range rejects From > To with friendly message and no silent swapping", () => {
  const range = resolveAdminDateRangeFilter({
    start_date: "2026-08-20",
    end_date: "2026-08-10"
  });
  assert.equal(range.valid, false);
  assert.equal(range.error, "From Date cannot be later than To Date.");
});

test("Scenario 7: custom range rejects invalid calendar rollover dates", () => {
  const range = resolveAdminDateRangeFilter({
    start_date: "2026-02-30",
    end_date: "2026-03-05"
  });
  assert.equal(range.valid, false);
});

test("Scenario 8: frontend formatters and UI helper handle presets and custom From/To inputs", () => {
  const { context, elements } = createBrowserVmContext();

  const select = elements.get("bookingDateFilter");
  const from = elements.get("bookingDateFrom");
  const to = elements.get("bookingDateTo");
  const group = elements.get("bookingDateCustomGroup");

  select.value = "this_month";
  const state = vm.runInContext('syncDateRangeControlUi("booking", { defaultPreset: "all" })', context);
  assert.equal(state.valid, true);
  assert.equal(state.mode, "month");
  assert.equal(group.hidden, true);

  select.value = "custom";
  from.value = "2026-10-01";
  to.value = "2026-10-15";
  const customState = vm.runInContext('syncDateRangeControlUi("booking", { defaultPreset: "all" })', context);
  assert.equal(customState.valid, true);
  assert.equal(customState.mode, "range");
  assert.equal(group.hidden, false);
});

test("Scenario 9: frontend rejects From > To without modifying user input values", () => {
  const { context, elements } = createBrowserVmContext();

  const select = elements.get("bookingDateFilter");
  const from = elements.get("bookingDateFrom");
  const to = elements.get("bookingDateTo");
  const errorEl = elements.get("bookingDateError");

  select.value = "custom";
  from.value = "2026-11-20";
  to.value = "2026-11-05";

  const invalidState = vm.runInContext(
    'syncDateRangeControlUi("booking", { defaultPreset: "all", showIncompleteError: true })',
    context
  );
  assert.equal(invalidState.valid, false);
  assert.equal(invalidState.reversed, true);
  assert.equal(errorEl.textContent, "From Date cannot be later than To Date.");
  assert.equal(from.value, "2026-11-20");
  assert.equal(to.value, "2026-11-05");
});

test("Scenario 10: Bookings date parser recognizes object state, presets, and rejects reversed strings", () => {
  const { context } = createBrowserVmContext();
  vm.runInContext(appJs, context);

  const parsedPreset = vm.runInContext('parseBookingDateRange("today")', context);
  assert.ok(parsedPreset);
  assert.equal(parsedPreset.mode, "date");

  const parsedObj = vm.runInContext(
    'parseBookingDateRange({ startKey: "2026-06-01", endKey: "2026-06-10", mode: "range" })',
    context
  );
  assert.equal(parsedObj.mode, "range");
  assert.equal(parsedObj.startKey, "2026-06-01");
  assert.equal(parsedObj.endKey, "2026-06-10");

  const parsedReversed = vm.runInContext(
    'parseBookingDateRange("2026-06-10 - 2026-06-01")',
    context
  );
  assert.equal(parsedReversed, null);
});

test("Scenario 11: multi-day bookings and rental return tab overlap evaluate accurately", () => {
  const { context } = createBrowserVmContext();
  vm.runInContext(appJs, context);
  vm.runInContext(bookingDeskJs, context);

  const multiDayBooking = {
    event_date: "2026-07-10",
    event_end_date: "2026-07-15",
    rental_return_date: "2026-07-16",
    rental_return_method: "customer_return"
  };

  const rangeA = { startKey: "2026-07-12", endKey: "2026-07-13", mode: "range" };
  assert.equal(
    vm.runInContext(`bookingOverlapsDateRange(${JSON.stringify(multiDayBooking)}, ${JSON.stringify(rangeA)})`, context),
    true
  );

  const rangeOutside = { startKey: "2026-07-20", endKey: "2026-07-25", mode: "range" };
  assert.equal(
    vm.runInContext(`bookingOverlapsDateRange(${JSON.stringify(multiDayBooking)}, ${JSON.stringify(rangeOutside)})`, context),
    false
  );

  const rangeRecovery = { startKey: "2026-07-16", endKey: "2026-07-16", mode: "date" };
  assert.equal(
    vm.runInContext(
      `bookingOverlapsDateRange(${JSON.stringify(multiDayBooking)}, ${JSON.stringify(rangeRecovery)}, { activeTab: "due_today" })`,
      context
    ),
    true
  );
});

test("Scenario 12: Transactions ledger parser builds Year-to-Date, This Year, and All Dates metadata plus Manila UTC matching", () => {
  const { context, elements } = createBrowserVmContext();
  vm.runInContext(appJs, context);
  vm.runInContext(ledgerJs, context);

  const defaultMeta = vm.runInContext('parseTransactionDateFilter("")', context);
  assert.equal(defaultMeta.mode, "default");
  assert.equal(defaultMeta.label, "Year-to-Date Collections");
  assert.match(defaultMeta.subtitle, /Collected from January through/);

  const thisYearMeta = vm.runInContext('parseTransactionDateFilter("this_year")', context);
  assert.equal(thisYearMeta.mode, "year");
  assert.equal(thisYearMeta.label, "This Year's Collections");

  const allMeta = vm.runInContext('parseTransactionDateFilter("all")', context);
  assert.equal(allMeta.mode, "all");
  assert.equal(allMeta.label, "All-Time Collections");

  // 2026-08-11 16:30 UTC === 2026-08-12 00:30 Asia/Manila
  const midnightManilaTxn = { paid_at: "2026-08-11T16:30:00Z", status: "paid", source_type: "booking" };
  const filters = {
    date: { mode: "date", startKey: "2026-08-12", endKey: "2026-08-12" },
    tab: "all",
    type: "",
    source: "",
    status: "",
    query: ""
  };
  assert.equal(
    vm.runInContext(`transactionMatchesFilters(${JSON.stringify(midnightManilaTxn)}, ${JSON.stringify(filters)})`, context),
    true
  );

  elements.get("txnDateFilter").value = "all";
  assert.equal(vm.runInContext("transactionQueryString()", context), "date_range=all");
});

test("Scenario 13: Transactions ledger parser rejects reversed custom ranges cleanly", () => {
  const { context } = createBrowserVmContext();
  vm.runInContext(ledgerJs, context);

  const invalidMeta = vm.runInContext('parseTransactionDateFilter("2026-09-20 - 2026-09-01")', context);
  assert.equal(invalidMeta.valid, false);
  assert.equal(invalidMeta.invalid, true);
  assert.equal(invalidMeta.error, "From Date cannot be later than To Date.");
});

test("Scenario 14: backend addAdminDateFilter sets half-open UTC bounds", () => {
  const whereParts = [];
  const params = [];
  addAdminDateFilter(whereParts, params, "t.paid_at", "2026-08");

  assert.equal(whereParts.length, 1);
  assert.match(whereParts[0], /t\.paid_at >= \? AND t\.paid_at < \?/);
  assert.equal(params[0], "2026-07-31 16:00:00");
  assert.equal(params[1], "2026-08-31 16:00:00");
});

test("Scenario 15: backend collection route handles preset this_year, all dates, and rejects invalid range with 400", async () => {
  const originalQuery = db.query;

  db.query = (sql, params, callback) => {
    let rows = [];
    if (sql.includes("COUNT(*) AS total_transactions")) {
      rows = [{ total_transactions: 12, total: 45000, partial_payments: 2, full_payments: 10 }];
    } else if (sql.includes("AS bucket_key")) {
      rows = [{ bucket_key: "2026-08", partial_total: 10000, full_total: 35000, total: 45000 }];
    } else if (sql.includes("category_label AS label")) {
      rows = [{ label: "Packages", total: 45000 }];
    }
    queueMicrotask(() => callback(null, rows));
  };

  function routeHandler(router, routePath) {
    const layer = router.stack.find((item) => item.route?.path === routePath);
    return layer.route.stack[layer.route.stack.length - 1].handle;
  }

  async function runRoute(query) {
    let statusCode = 200;
    let payload = null;
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { payload = data; return data; }
    };
    const handler = routeHandler(adminTransactionCollectionRoutes, "/admin-transaction-collections");
    await handler({ query }, res);
    return { statusCode, payload };
  }

  try {
    const thisYearRes = await runRoute({ date_range: "this_year" });
    assert.equal(thisYearRes.statusCode, 200);
    assert.equal(thisYearRes.payload.filter_context.collection_label, "This Year's Collections");
    assert.match(thisYearRes.payload.filter_context.chart_title, /Collections by Month \(\d{4}\)/);
    assert.equal(thisYearRes.payload.kpis.total_transactions, 12);

    const allRes = await runRoute({ date_range: "all" });
    assert.equal(allRes.statusCode, 200);
    assert.equal(allRes.payload.filter_context.type, "all");
    assert.equal(allRes.payload.filter_context.collection_label, "All-Time Collections");

    const invalidRes = await runRoute({ date_range: "2026-10-20 - 2026-10-05" });
    assert.equal(invalidRes.statusCode, 400);
    assert.equal(invalidRes.payload.message, "From Date cannot be later than To Date.");
  } finally {
    db.query = originalQuery;
  }
});

test("Scenario 16: Booking calendar Day click and Today buttons set single-day custom or Today preset", () => {
  assert.match(bookingDeskJs, /dateFilter\.value = "today"/);
  assert.match(bookingDeskJs, /dateFilter\.value = "custom"/);
  assert.match(bookingDeskJs, /fromInput\.value = pickedDate/);
  assert.match(bookingDeskJs, /toInput\.value = pickedDate/);
  assert.match(bookingDeskJs, /syncDateRangeControlUi\("booking"/);
});

test("Scenario 17: Reset buttons reset Bookings to All Dates and Transactions to This Year", () => {
  assert.match(appJs, /select\.value = "all"/);
  assert.match(appJs, /select\.value = "this_year"/);
  assert.match(appJs, /appState\.selectedCalendarDate = ""/);
});

test("Scenario 18: CSP security forbids inline scripts and style attributes in date filter markup", () => {
  const dateFieldSection = adminHtml.slice(
    adminHtml.indexOf('class="date-range-field"'),
    adminHtml.indexOf('id="page-customers"')
  );
  assert.doesNotMatch(dateFieldSection, /\son\w+\s*=/i);
  assert.doesNotMatch(dateFieldSection, /\sstyle\s*=/i);
});

test("Scenario 19: CSS rules support dark and light color-scheme on date inputs", () => {
  assert.match(adminCss, /html:not\(\[data-theme="light"\]\)\s*\.date-range-custom-inputs\s*input\[type="date"\]\s*\{\s*color-scheme:\s*dark;/);
  assert.match(adminCss, /html\[data-theme="light"\]\s*\.date-range-custom-inputs\s*input\[type="date"\][\s\S]*?color-scheme:\s*light;/);
});

test("Scenario 20: responsive CSS provides adaptive layouts for tablet and mobile screens", () => {
  assert.match(adminCss, /@media \(max-width: 1180px\)[\s\S]*?\.filters-grid\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(adminCss, /@media \(max-width: 720px\)[\s\S]*?\.date-range-custom-inputs\s*\{\s*grid-template-columns:\s*1fr;/);
});
