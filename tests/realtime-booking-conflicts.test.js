const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const express = require("express");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

const adminOverview = read("public/js/admin/features/ops-overview.js");
const adminBookings = read("public/js/admin/features/ops-booking-desk.js");
const conflictUi = read("public/js/admin/features/ops-booking-conflicts.js");
const adminRouting = read("public/js/admin/features/ops-routing.js");
const sharedRealtime = read("public/js/shared/realtime-client.js");
const customerRealtime = read("public/js/customer/core/realtime.js");
const customerDashboard = read("public/js/customer/features/dashboard.js");
const customerBookings = read("public/js/customer/features/bookings.js");
const serviceTeams = read("src/routes/services/service-team-routes.js");
const shopSettings = read("src/routes/system/shop-settings-routes.js");
const conflictRoutesSource = read("src/routes/booking/booking-conflict-routes.js");
const timingRoutes = read("src/routes/booking/booking-service-timing-routes.js");
const venueRoutes = read("src/routes/booking/booking-venue-routing-routes.js");
const schedulingEvidence = read("src/services/booking/service-team-scheduling-evidence.js");

const {
  REALTIME_EVENTS,
  ALLOWED_REALTIME_EVENTS,
  sanitizeRealtimePayload
} = require("../src/services/realtime/realtime-events");
const {
  createBookingConflictRealtimePublisher,
  createBookingConflictRealtimeScheduler
} = require("../src/services/realtime/booking-conflict-realtime");
const {
  createServiceTeamRoutes
} = require("../src/routes/services/service-team-routes");
const {
  createBookingConflictRoutes
} = require("../src/routes/booking/booking-conflict-routes");

async function withServer(router, action) {
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    await action(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function conflictRouteOptions(overrides = {}) {
  const conflict = {
    affected_booking: { id: 1200 },
    needs_review: true,
    state: "needs_review",
    review_kind: "schedule_review"
  };
  const schedule = {
    booking: { booking_id: 1200 },
    overall_status: "PREPARATION_REQUIRED",
    teams: [],
    operational_review: {
      review_kind: "schedule_review",
      needs_review: true,
      transitions: []
    }
  };
  return {
    authorize(req, _res, next) {
      req.authUser = { id: 77, role: "staff" };
      next();
    },
    loadEvidence: async () => ({ conflicts: [conflict] }),
    loadServiceTeamSchedulingEvidence: async () => schedule,
    buildReviewEvidence: () => ({ booking_id: 1200, evidence: "current" }),
    hashReviewEvidence: () => "a".repeat(64),
    loadReviewState: async () => ({
      booking_id: 1200,
      evidence_hash: "a".repeat(64),
      review_state: "unreviewed",
      reviewed_by: null
    }),
    ...overrides
  };
}

function dashboardContext() {
  const pending = [];
  const listeners = new Map();
  const scheduled = [];
  const dirty = new Set();
  let renders = 0;
  const context = vm.createContext({
    console,
    Date,
    window: { Chart: null },
    document: {
      addEventListener(name, handler) { listeners.set(name, handler); },
      getElementById() { return null; }
    },
    globalThis: null,
    appState: {
      adminUser: { id: 1 },
      currentPage: "dashboard",
      data: { dashboard: { marker: "trusted" }, bookings: [], requests: [], inventory: [], transactions: [] }
    },
    API: { dashboardRange: () => "/api/admin-dashboard" },
    fetchJson: url => new Promise(resolve => pending.push({ url, resolve })),
    PartyShopRealtime: {
      createDebouncedTask(task) {
        return () => scheduled.push(task);
      }
    },
    BackofficeRealtimeInvalidation: {
      mark(feature) { dirty.add(feature); },
      clear(feature) { dirty.delete(feature); }
    },
    $all: () => [],
    $: () => null,
    setText() {},
    showToast() {},
    formatCount: String,
    formatPeso: String,
    currentMonthYearLabel: () => "Current",
    asArray: value => Array.isArray(value) ? value : [],
    emptyRow: () => "",
    esc: String,
    firstValue: (row, keys, fallback = "") => {
      const key = keys.find(name => row?.[name] !== undefined);
      return key ? row[key] : fallback;
    },
    formatDate: String,
    badge: String,
    createLineChart() {},
    createDoughnutChart() {},
    normalize: value => String(value || "").toLowerCase(),
    loadRealtimeInventoryState: async () => {},
    renderDashboard: () => { renders += 1; }
  });
  context.globalThis = context;
  vm.runInContext(adminOverview, context, { filename: "ops-overview.js" });
  return { context, pending, listeners, scheduled, dirty, renders: () => renders };
}

function conflictUiContext(responses = []) {
  const dirty = new Set();
  let bookingRenders = 0;
  const context = vm.createContext({
    console,
    Map,
    Set,
    Object,
    Number,
    String,
    Math,
    Date,
    DEBUG: false,
    globalThis: null,
    appState: {
      data: { bookingConflicts: [] },
      bookingConflictState: "idle"
    },
    API: { bookingConflicts: "/api/booking-conflicts" },
    fetchJson: async () => responses.shift(),
    asArray: value => Array.isArray(value) ? value : [],
    normalize: value => String(value || "").trim().toLowerCase(),
    esc: value => String(value || ""),
    formatCount: value => String(value),
    formatDate: value => String(value || ""),
    formatTime: value => String(value || ""),
    formatDateTime: value => String(value || ""),
    firstValue: () => "",
    getBookingCustomer: () => "Customer",
    detailList: () => "",
    $: () => null,
    $all: () => [],
    renderBookings() { bookingRenders += 1; },
    BackofficeRealtimeInvalidation: {
      mark(feature) { dirty.add(feature); },
      clear(feature) { dirty.delete(feature); }
    }
  });
  context.globalThis = context;
  vm.runInContext(conflictUi, context, { filename: "ops-booking-conflicts.js" });
  return { context, dirty, bookingRenders: () => bookingRenders };
}

test("Booking Conflict invalidation drops transient analysis and review caches", () => {
  const runtime = conflictUiContext();
  vm.runInContext(
    `bookingConflictAiReviewCache.set("1200", { conflict: { state: "stale" } });
     bookingConflictReviewStateCache.set("1200", { review_state: "reviewed" });
     invalidateBookingConflictEvidence();`,
    runtime.context
  );

  assert.equal(
    vm.runInContext("bookingConflictAiReviewCache.size", runtime.context),
    0
  );
  assert.equal(
    vm.runInContext("bookingConflictReviewStateCache.size", runtime.context),
    0
  );
  assert.equal(runtime.dirty.has("bookingConflicts"), true);
});

test("Dashboard discards an in-flight response invalidated before replacement starts", async () => {
  const runtime = dashboardContext();
  const first = vm.runInContext("loadDashboard()", runtime.context);
  runtime.listeners.get("partyshop:realtime")({
    detail: { type: "booking.updated", payload: { bookingId: 12 } }
  });
  runtime.pending[0].resolve({ marker: "stale" });
  await first;

  assert.equal(runtime.context.appState.data.dashboard.marker, "trusted");
  assert.equal(runtime.renders(), 0);
  assert.equal(runtime.dirty.has("dashboard"), true);
  assert.equal(runtime.scheduled.length, 1);

  const replacement = runtime.scheduled.shift()();
  runtime.pending[1].resolve({ marker: "authoritative" });
  await replacement;
  assert.equal(runtime.context.appState.data.dashboard.marker, "authoritative");
  assert.equal(runtime.dirty.has("dashboard"), false);
  assert.equal(runtime.pending.length, 2);
  assert.equal(runtime.scheduled.length, 0);
});

test("Customer Dashboard has the equivalent invalidation-generation guard", () => {
  assert.match(customerDashboard, /const invalidationVersion = customerDashboardRealtimeInvalidationVersion/);
  assert.match(customerDashboard, /invalidationVersion === customerDashboardRealtimeInvalidationVersion/);
  assert.match(customerDashboard, /customerDashboardRealtimeInvalidationVersion \+= 1/);
});

test("Booking Conflict invalidation is exact, allowlisted, and always sanitized to an empty object", () => {
  assert.equal(
    REALTIME_EVENTS.BOOKING_CONFLICT_INVALIDATED,
    "booking_conflict.invalidated"
  );
  assert.equal(ALLOWED_REALTIME_EVENTS.has("booking_conflict.invalidated"), true);
  assert.deepEqual(
    sanitizeRealtimePayload("booking_conflict.invalidated", {
      bookingId: 9,
      customer: "must not pass",
      coordinates: [14.1, 121.1],
      evidence_hash: "secret"
    }),
    {}
  );
  assert.equal(sanitizeRealtimePayload("booking_conflict.changed", {}), null);
});

test("Booking Conflict publisher targets back-office only", () => {
  const calls = [];
  const publish = createBookingConflictRealtimePublisher({
    publishToBackoffice(eventName, payload) {
      calls.push({ scope: "backoffice", eventName, payload });
      return 2;
    },
    publishToCustomer() {
      calls.push({ scope: "customer" });
      return 1;
    }
  });
  assert.equal(publish(), 2);
  assert.deepEqual(calls, [{
    scope: "backoffice",
    eventName: "booking_conflict.invalidated",
    payload: {}
  }]);
});

test("Booking Conflict scheduler publishes only through the transaction commit callback", () => {
  let callback;
  let publishes = 0;
  const queue = createBookingConflictRealtimeScheduler({
    queueAfterCommit(_connection, next) {
      callback = next;
      return true;
    },
    publish() { publishes += 1; }
  });
  assert.equal(queue({}), true);
  assert.equal(publishes, 0);
  callback();
  assert.equal(publishes, 1);
});

test("Service Team capacity queues invalidation after a successful changed transaction", async () => {
  let committed = false;
  let commitCallback;
  let publishedAfterCommit = false;
  const rows = [
    [{ id: 1, team_code: "CATERING", team_name: "Catering", available_team_count: 1, is_active: 1 }],
    { affectedRows: 1 },
    [{ id: 1, team_code: "CATERING", team_name: "Catering", available_team_count: 2, is_active: 1 }]
  ];
  const scheduler = createBookingConflictRealtimeScheduler({
    queueAfterCommit(_connection, callback) {
      commitCallback = callback;
      return true;
    },
    publish() { publishedAfterCommit = committed; }
  });
  const router = createServiceTeamRoutes({
    schedulingSetup: { ready: Promise.resolve(), error: null },
    authorize(req, _res, next) {
      req.authUser = { id: 1, role: "admin", full_name: "Admin" };
      next();
    },
    queryTransaction: async () => rows.shift(),
    queueConflictInvalidation: scheduler,
    writeAdminActivity() {},
    runTransaction: async work => {
      const result = await work({});
      committed = true;
      await commitCallback();
      return result;
    }
  });
  await withServer(router, async baseUrl => {
    const response = await fetch(`${baseUrl}/service-teams/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ available_team_count: 2 })
    });
    assert.equal(response.status, 200);
  });
  assert.equal(publishedAfterCommit, true);
});

test("failed Service Team capacity transaction queues and publishes nothing", async () => {
  let queued = 0;
  const router = createServiceTeamRoutes({
    schedulingSetup: { ready: Promise.resolve(), error: null },
    authorize(req, _res, next) {
      req.authUser = { id: 1, role: "admin" };
      next();
    },
    queryTransaction: async (_connection, sql) => {
      if (/SELECT id, team_code/.test(sql)) {
        return [{ id: 1, team_code: "CATERING", team_name: "Catering", available_team_count: 1, is_active: 1 }];
      }
      throw new Error("transaction failed");
    },
    queueConflictInvalidation() { queued += 1; },
    writeAdminActivity() {},
    runTransaction: work => work({})
  });
  await withServer(router, async baseUrl => {
    const response = await fetch(`${baseUrl}/service-teams/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ available_team_count: 2 })
    });
    assert.equal(response.status, 500);
  });
  assert.equal(queued, 0);
});

test("review persistence publishes once after success and never after failure", async () => {
  let publishes = 0;
  let saves = 0;
  await withServer(createBookingConflictRoutes(conflictRouteOptions({
    persistReviewDecision: async values => {
      saves += 1;
      return { review_state: values.decision, reviewed_by: { id: 77 } };
    },
    publishConflictInvalidation() { publishes += 1; }
  })), async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 200);
  });
  assert.equal(saves, 1);
  assert.equal(publishes, 1);

  publishes = 0;
  await withServer(createBookingConflictRoutes(conflictRouteOptions({
    persistReviewDecision: async () => { throw new Error("write failed"); },
    publishConflictInvalidation() { publishes += 1; }
  })), async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 503);
  });
  assert.equal(publishes, 0);
});

test("unchanged review state avoids persistence and invalidation", async () => {
  let saves = 0;
  let publishes = 0;
  await withServer(createBookingConflictRoutes(conflictRouteOptions({
    loadReviewState: async () => ({
      review_state: "reviewed",
      reviewed_by: { id: 77 }
    }),
    persistReviewDecision: async () => { saves += 1; },
    publishConflictInvalidation() { publishes += 1; }
  })), async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 200);
  });
  assert.equal(saves, 0);
  assert.equal(publishes, 0);
});

test("GET conflict panel stays read-only while explicit analysis alone may invalidate", async () => {
  let refreshes = 0;
  let analyses = 0;
  let publishes = 0;
  const router = createBookingConflictRoutes(conflictRouteOptions({
    loadEvidence: async () => ({ conflicts: [] }),
    refreshEvidence: async () => {
      refreshes += 1;
      return { conflicts: [] };
    },
    analyzeEvidence: async evidence => {
      analyses += 1;
      return evidence;
    },
    publishConflictInvalidation() { publishes += 1; }
  }));
  await withServer(router, async baseUrl => {
    const panel = await fetch(`${baseUrl}/booking-conflicts`);
    assert.equal(panel.status, 200);
    assert.equal(refreshes, 0);
    assert.equal(analyses, 0);
    assert.equal(publishes, 0);

    const explicit = await fetch(`${baseUrl}/booking-conflicts/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ booking_id: 1200 })
    });
    assert.equal(explicit.status, 200);
  });
  assert.equal(refreshes, 1);
  assert.equal(analyses, 1);
  assert.equal(publishes, 1);
});

test("frontend coalesces Booking and Conflict events through one combined loader", () => {
  assert.equal((adminBookings.match(/async function loadBookings\(/g) || []).length, 1);
  assert.equal(
    (adminBookings.match(/const conflictLoad = loadBookingConflicts\(\)/g) || []).length,
    1
  );
  assert.match(adminBookings, /type === "booking_conflict\.invalidated"/);
  assert.match(adminBookings, /invalidateBookingConflictEvidence\(\)/);
  assert.match(adminBookings, /createDebouncedTask\([\s\S]*loadBookings\(\)[\s\S]*220/);
  assert.match(adminRouting, /isDirty\("bookingConflicts"\)[\s\S]*loadBookings/);
});

test("hidden Bookings remains dirty and active/modal refresh never triggers AI or routing", () => {
  assert.match(adminBookings, /appState\.currentPage === "bookings" \|\|[\s\S]*reviewBookingId/);
  assert.match(adminBookings, /refreshOpenBookingConflictModal[\s\S]*initializeTravel: false/);
  const realtimeBlock = adminBookings.slice(
    adminBookings.indexOf("document.addEventListener(\"partyshop:realtime\""),
    adminBookings.indexOf("function isUpcomingBooking")
  );
  assert.doesNotMatch(realtimeBlock, /bookingConflictAnalyze|venue-routing\/analyze|service-timing-estimates\/analyze|OpenAI/i);
  assert.match(conflictUi, /async function loadBookingConflicts[\s\S]*fetchJson\([\s\S]*API\.bookingConflicts/);
});

test("conflict responses are generation-protected and clear dirtiness only after success", () => {
  assert.match(conflictUi, /const requestSequence = \+\+bookingConflictRequestSequence/);
  assert.match(conflictUi, /const invalidationVersion = bookingConflictInvalidationVersion/);
  assert.match(conflictUi, /invalidationVersion !== bookingConflictInvalidationVersion/);
  assert.match(conflictUi, /clear\("bookingConflicts"\)/);
  assert.doesNotMatch(
    conflictUi.match(/catch \([\s\S]*?renderBookingConflictPanel\(\);/)?.[0] || "",
    /appState\.data\.bookingConflicts\s*=\s*\[\]/
  );
});

test("authoritative conflict reload adds and removes panel and Booking-row state", async () => {
  const conflict = {
    affected_booking: { id: 1200 },
    state: "conflict",
    review_kind: "booking_conflict",
    conflict_detected: true
  };
  const runtime = conflictUiContext([
    { conflicts: [conflict] },
    { conflicts: [] }
  ]);
  vm.runInContext("invalidateBookingConflictEvidence()", runtime.context);
  await vm.runInContext("loadBookingConflicts()", runtime.context);
  assert.equal(runtime.context.appState.data.bookingConflicts.length, 1);
  assert.equal(runtime.dirty.has("bookingConflicts"), false);

  vm.runInContext("invalidateBookingConflictEvidence()", runtime.context);
  await vm.runInContext("loadBookingConflicts()", runtime.context);
  assert.equal(runtime.context.appState.data.bookingConflicts.length, 0);
  assert.equal(runtime.dirty.has("bookingConflicts"), false);
  assert.equal(runtime.bookingRenders() >= 2, true);
});

test("conflict modal refresh preserves identity and scroll and can remove stale banners", () => {
  assert.match(adminBookings, /refreshOpenBookingConflictBanner[\s\S]*currentBanner\.remove\(\)/);
  assert.match(adminBookings, /Number\(appState\.reviewBookingId[\s\S]*Number\(bookingId\)/);
  assert.match(adminBookings, /preserveScroll: true/);
  assert.match(adminBookings, /modalPanel\.scrollTop = preservedScrollTop/);
});

test("only genuine live non-Booking evidence inputs publish invalidation", () => {
  assert.match(serviceTeams, /available_team_count[\s\S]*queueConflictInvalidation\(connection\)/);
  assert.match(shopSettings, /turnaroundChanged[\s\S]*publishConflictInvalidationSafely/);
  assert.match(timingRoutes, /status === "estimated" && result\?\.reused === false/);
  assert.match(venueRoutes, /result\?\.geocoding\?\.reused === false/);
  assert.match(conflictRoutesSource, /persistReviewDecision[\s\S]*publishConflictInvalidationSafely/);
});

test("historical Service assignment and timing remain snapshot-backed", () => {
  assert.match(schedulingEvidence, /FROM booking_service_team_snapshots snapshot/);
  assert.match(schedulingEvidence, /selection\.preparation_minutes AS snapshot_preparation_minutes/);
  assert.match(schedulingEvidence, /selection\.setup_minutes AS snapshot_setup_minutes/);
  assert.doesNotMatch(serviceTeams, /service_team_id|preparation_minutes|setup_minutes/);
});

test("back-office client alone subscribes to Conflict invalidation", () => {
  assert.match(sharedRealtime, /BACKOFFICE_EVENT_NAMES[\s\S]*"booking_conflict\.invalidated"/);
  assert.match(read("public/js/admin/core/ops-realtime.js"), /BACKOFFICE_EVENT_NAMES/);
  assert.doesNotMatch(customerRealtime, /booking_conflict/);
  assert.doesNotMatch(customerDashboard, /booking_conflict/);
  assert.doesNotMatch(customerBookings, /booking_conflict/);
});

test("reconnect refreshes active conflicts and marks hidden conflicts dirty", () => {
  assert.match(adminBookings, /partyshop:realtime-resync[\s\S]*invalidateBookingConflictEvidence\(\)/);
  assert.match(adminBookings, /appState\.currentPage === "bookings"[\s\S]*scheduleBackofficeBookingRealtimeRefresh\(\)/);
});

test("Conflict realtime does not affect Dashboard or create another EventSource/poller", () => {
  const dashboardEvents = adminOverview.match(/ADMIN_DASHBOARD_REALTIME_EVENTS[\s\S]*?\]\);/)?.[0] || "";
  assert.doesNotMatch(dashboardEvents, /booking_conflict/);
  assert.equal((sharedRealtime.match(/new global\.EventSource/g) || []).length, 1);
  assert.doesNotMatch([adminBookings, conflictUi].join("\n"), /setInterval\s*\(/);
});
