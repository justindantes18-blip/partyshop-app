const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const CustomerUiUtils = require("../public/js/customer/features/customer-ui-utils");

function localDateValue(date) {
  return CustomerUiUtils.toLocalDateValue(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
}

function createElement() {
  const classes = new Set();
  return {
    innerHTML: "",
    textContent: "",
    value: "",
    hidden: false,
    dataset: {},
    classList: {
      add(...names) { names.forEach(name => classes.add(name)); },
      remove(...names) { names.forEach(name => classes.delete(name)); },
      toggle(name, force) {
        if (force === true) classes.add(name);
        else if (force === false) classes.delete(name);
        else if (classes.has(name)) classes.delete(name);
        else classes.add(name);
      },
      contains(name) { return classes.has(name); }
    }
  };
}

function createCustomerRuntime({ bookings = [], serviceSchedule = [] } = {}) {
  const elements = new Map();
  const fetches = [];
  let cachedBookings = [];
  const customer = { id: 101, role: "customer", full_name: "Owned Customer" };

  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, createElement());
      return elements.get(id);
    },
    querySelectorAll() { return []; }
  };

  const context = vm.createContext({
    console: { error() {}, warn() {} },
    document,
    CustomerUiUtils,
    customerDashboardLoadVersion: 0,
    customerProtectedRequestsEnabled: true,
    customerUnauthorizedHandled: false,
    getLoggedInCustomer: () => customer,
    getLoggedInUser: () => customer,
    getUserDisplayName: () => customer.full_name,
    handleCustomerUnauthorized: () => false,
    handleCustomerUnauthorizedResponse: () => false,
    getTodayLocalDateString: () => localDateValue(new Date()),
    escHtml: value => String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;"),
    formatPesoHtml: value => `PHP ${Number(value || 0).toFixed(2)}`,
    formatPesoText: value => `PHP ${Number(value || 0).toFixed(2)}`,
    normalizeTimeValue: value => String(value || ""),
    makeLocalDateTime: () => null,
    DB: {
      bookings: () => cachedBookings,
      set(key, value) {
        if (key === "bookings") cachedBookings = value;
      }
    },
    fetch: async url => {
      fetches.push(String(url));
      if (url === "/api/bookings") {
        return {
          ok: true,
          status: 200,
          async json() { return bookings; }
        };
      }
      if (String(url).startsWith("/api/customer-service-schedule?")) {
        return {
          ok: true,
          status: 200,
          async json() { return { scheduled_events: serviceSchedule }; }
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }
  });

  vm.runInContext(read("public/js/customer/features/bookings.js"), context, {
    filename: "public/js/customer/features/bookings.js"
  });
  vm.runInContext(read("public/js/customer/features/dashboard.js"), context, {
    filename: "public/js/customer/features/dashboard.js"
  });

  return { context, elements, fetches };
}

function htmlForCalendarDate(html, date) {
  const escaped = date.replaceAll("-", "\\-");
  return html.match(new RegExp(`<button[^>]*data-date=["']${escaped}["'][\\s\\S]*?<\\/button>`))?.[0] || "";
}

test("shared parseLocalDate accepts canonical dates, rejects invalid input, and preserves local components", () => {
  const parsed = CustomerUiUtils.parseLocalDate("2099-06-10");
  assert.equal(Number.isNaN(parsed.getTime()), false);
  assert.deepEqual(
    [parsed.getFullYear(), parsed.getMonth(), parsed.getDate()],
    [2099, 5, 10]
  );

  const invalid = CustomerUiUtils.parseLocalDate("2099-02-30");
  assert.equal(invalid instanceof Date, true);
  assert.equal(Number.isNaN(invalid.getTime()), true);
});

test("My Bookings stores and renders a returned owned booking with its payment reminder", async () => {
  const runtime = createCustomerRuntime({
    bookings: [{
      id: 7101,
      booking_code: "BK-OWNED-7101",
      customer_id: 101,
      package_name: "Owned Celebration Package",
      event_type: "Birthday",
      event_date: "2099-06-10",
      event_end_date: "2099-06-10",
      subtotal: 10000,
      amount_paid: 5000,
      balance: 5000,
      status: "confirmed",
      payment_status: "partial"
    }]
  });

  await vm.runInContext("loadCustomerBookingsPage()", runtime.context);

  assert.equal(vm.runInContext("customerBookingState.bookings.length", runtime.context), 1);
  assert.match(runtime.elements.get("cust-bk-list").innerHTML, /BK-OWNED-7101/);
  assert.match(runtime.elements.get("cust-bk-list").innerHTML, /Owned Celebration Package/);
  assert.match(runtime.elements.get("customer-bookings-payment-reminder").innerHTML, /pending payment/i);
});

test("My Bookings keeps Custom Package cards concise while preserving their actions", async () => {
  const runtime = createCustomerRuntime({
    bookings: [{
      id: 7150,
      booking_code: "BK-CUSTOM-7150",
      customer_id: 101,
      display_title: "Custom Package",
      package_name: "Package B",
      base_package_name: "Package B",
      booking_origin: "custom_package_builder",
      is_custom_package: true,
      component_summary: [
        "Premium Filipino Buffet",
        "Standard Event Photo and Video",
        "Adult Chairs",
        "Backdrop Set"
      ],
      selection_count: 4,
      event_type: "Debut",
      event_date: "2099-06-18",
      event_end_date: "2099-06-19",
      subtotal: 24000,
      amount_paid: 12000,
      balance: 12000,
      status: "confirmed",
      payment_status: "partial"
    }]
  });

  await vm.runInContext("loadCustomerBookingsPage()", runtime.context);
  const html = runtime.elements.get("cust-bk-list").innerHTML;
  assert.match(html, /Custom Package/);
  assert.match(html, /Based on: Package B/);
  assert.match(html, /Includes 4 selections/);
  assert.match(html, /Premium Filipino Buffet/);
  assert.match(html, /Standard Event Photo and Video/);
  assert.match(html, /\+2 more/);
  assert.doesNotMatch(html, /Adult Chairs|Backdrop Set/);
  assert.match(html, /View Details[\s\S]*Receipt[\s\S]*Cancel Booking/);
});

test("Dashboard renders the current month during its initial successful load", async () => {
  const runtime = createCustomerRuntime();
  const expectedTitle = new Date().toLocaleDateString("en-PH", {
    month: "long",
    year: "numeric"
  });

  await vm.runInContext("loadCustomerDashboard()", runtime.context);

  const dashboardMarkup = vm.runInContext("custDashboard()", runtime.context);
  assert.equal(runtime.elements.get("customer-calendar-title").textContent, expectedTitle);
  assert.match(runtime.elements.get("customer-calendar-grid").innerHTML, /js-customer-calendar-day/);
  assert.doesNotMatch(dashboardMarkup, /customer-stats-grid|customer-dashboard-stats/);
  assert.match(dashboardMarkup, /customer-calendar-card[\s\S]*cust-dash-side[\s\S]*Upcoming Booking[\s\S]*Pending Balance[\s\S]*AI Helper/);
  assert.match(runtime.elements.get("customer-dashboard-next-event").innerHTML, /calendar is open/i);
  assert.match(runtime.elements.get("customer-dashboard-side-insights").innerHTML, /No pending balance/i);
  assert.equal(runtime.fetches[0], "/api/bookings");
  assert.match(runtime.fetches[1], /^\/api\/customer-service-schedule\?/);
});

test("Dashboard authoritative reload preserves the viewed calendar month and selected date", async () => {
  const runtime = createCustomerRuntime();
  vm.runInContext(`
    customerBookingState.calendarDate = CustomerUiUtils.parseLocalDate("2099-11-01");
    customerBookingState.selectedDate = "2099-06-10";
  `, runtime.context);

  await vm.runInContext("loadCustomerDashboard()", runtime.context);

  assert.equal(
    vm.runInContext("customerBookingState.calendarDate.getMonth()", runtime.context),
    10
  );
  assert.equal(
    vm.runInContext("customerBookingState.selectedDate", runtime.context),
    "2099-06-10"
  );
  assert.match(runtime.elements.get("customer-calendar-title").textContent, /November 2099/);
});

test("Dashboard authoritative reload replaces stale balance and next-event data", async () => {
  const bookings = [
    {
      id: 7301,
      booking_code: "BK-FIRST-7301",
      event_type: "Birthday",
      event_date: "2099-06-10",
      subtotal: 10000,
      amount_paid: 5000,
      balance: 5000,
      status: "confirmed",
      payment_status: "partial"
    },
    {
      id: 7302,
      booking_code: "BK-NEXT-7302",
      event_type: "Wedding",
      event_date: "2099-07-10",
      subtotal: 12000,
      amount_paid: 12000,
      balance: 0,
      status: "confirmed",
      payment_status: "paid"
    }
  ];
  const runtime = createCustomerRuntime({ bookings });

  await vm.runInContext("loadCustomerDashboard()", runtime.context);
  assert.match(runtime.elements.get("customer-dashboard-next-event").innerHTML, /Birthday/);
  assert.match(runtime.elements.get("customer-dashboard-side-insights").innerHTML, /5000\.00/);

  Object.assign(bookings[0], {
    amount_paid: 10000,
    balance: 0,
    status: "cancelled",
    payment_status: "paid"
  });
  await vm.runInContext("loadCustomerDashboard()", runtime.context);

  assert.match(runtime.elements.get("customer-dashboard-next-event").innerHTML, /Wedding/);
  assert.match(runtime.elements.get("customer-dashboard-side-insights").innerHTML, /No pending balance/i);
  assert.match(runtime.elements.get("customer-dashboard-recent").innerHTML, /data-booking-id="7301"[\s\S]*cancelled/i);
});

test("calendar shows privacy-safe Service schedules while keeping dates open for resource checks", async () => {
  const runtime = createCustomerRuntime({
    bookings: [{
      id: 7201,
      booking_code: "BK-OWN-7201",
      customer_id: 101,
      customer_name: "Owned Customer",
      package_name: "Owned Package",
      event_type: "Owned Event",
      event_date: "2099-06-10",
      event_end_date: "2099-06-10",
      status: "confirmed",
      payment_status: "partial",
      balance: 1000
    }],
    serviceSchedule: [
      {
        event_date: "2099-06-10",
        event_end_date: "2099-06-10",
        event_start_time: "14:30",
        event_end_time: "18:30",
        label: "Your Booking",
        is_own: true,
        booking_id: 7201,
        booking_code: "BK-OWN-7201"
      },
      {
        event_date: "2099-06-12",
        event_end_date: "2099-06-12",
        event_start_time: "19:00",
        event_end_time: "22:00",
        label: "Service Booking",
        is_own: false
      }
    ]
  });

  await vm.runInContext("loadCustomerDashboard()", runtime.context);
  vm.runInContext("customerBookingState.calendarDate = CustomerUiUtils.parseLocalDate('2099-06-01'); customerBookingState.serviceSchedule = " + JSON.stringify([
    { event_date: "2099-06-10", event_end_date: "2099-06-10", event_start_time: "14:30", event_end_time: "18:30", is_own: true },
    { event_date: "2099-06-12", event_end_date: "2099-06-12", event_start_time: "19:00", event_end_time: "22:00", is_own: false }
  ]) + "; renderCustomerCalendar();", runtime.context);

  const calendarHtml = runtime.elements.get("customer-calendar-grid").innerHTML;
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-10"), /Bookings scheduled[\s\S]*Your Booking/);
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-11"), /Scheduling Open/);
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-12"), /Bookings scheduled/);

  vm.runInContext("selectCustomerCalendarDate('2099-06-10')", runtime.context);
  const ownDateHtml = runtime.elements.get("customer-calendar-details-content").innerHTML;
  assert.match(ownDateHtml, /customer-calendar-own-booking-card/);
  assert.match(ownDateHtml, /2:30 PM - 6:30 PM/);
  assert.match(ownDateHtml, /Your Booking/);
  assert.match(ownDateHtml, /View Booking/);
  assert.doesNotMatch(ownDateHtml, /Owned Customer|payment_status|venue/i);

  vm.runInContext("selectCustomerCalendarDate('2099-06-11')", runtime.context);
  const openDateHtml = runtime.elements.get("customer-calendar-details-content").innerHTML;
  assert.match(openDateHtml, /Scheduling Open|open for schedule checking/i);
  assert.doesNotMatch(openDateHtml, /Owned Package/);

  vm.runInContext("selectCustomerCalendarDate('2099-06-12')", runtime.context);
  const otherDateHtml = runtime.elements.get("customer-calendar-details-content").innerHTML;
  assert.match(otherDateHtml, /7:00 PM - 10:00 PM[\s\S]*Service Booking/);
  assert.match(otherDateHtml, /do not necessarily make this time unavailable/i);
  assert.doesNotMatch(otherDateHtml, /BK-OWN|Owned Customer|Owned Package|Laguna|PHP/i);
});

test("calendar displays a start time when the end time is missing", () => {
  const { context } = createCustomerRuntime();
  assert.equal(
    vm.runInContext("customerCalendarScheduleTimeLabel({ event_start_time: '13:30:00', event_end_time: null })", context),
    "1:30 PM"
  );
});

test("calendar displays a complete start/end time range", () => {
  const { context } = createCustomerRuntime();
  assert.equal(
    vm.runInContext("customerCalendarScheduleTimeLabel({ event_start_time: '13:30:00', event_end_time: '18:30:00' })", context),
    "1:30 PM - 6:30 PM"
  );
});

test("calendar reports time not recorded only when both times are absent", () => {
  const { context } = createCustomerRuntime();
  assert.equal(
    vm.runInContext("customerCalendarScheduleTimeLabel({ event_start_time: null, event_end_time: null })", context),
    "Time not recorded"
  );
});

test("selected Service Booking detail card uses the purple booking palette", () => {
  const css = read("public/css/style.css");
  const start = css.indexOf(".customer-calendar-own-booking-card--event {");
  const end = css.indexOf(".customer-calendar-own-booking-card--rental", start);
  const eventCardCss = css.slice(start, end);
  assert.match(eventCardCss, /var\(--purple-600\)/);
  assert.doesNotMatch(eventCardCss, /var\(--success\)/);
});

test("partial payment computes outstanding amount when stored balance is stale", () => {
  const { context } = createCustomerRuntime();
  assert.equal(vm.runInContext(`getCustomerBookingOutstandingBalance({
    amount: 25000,
    amount_paid: 12500,
    balance: 0,
    payment_status: "partial"
  })`, context), 12500);
});

test("paid booking remains at zero outstanding", () => {
  const { context } = createCustomerRuntime();
  assert.equal(vm.runInContext(`getCustomerBookingOutstandingBalance({
    amount: 25000,
    amount_paid: 0,
    balance: 25000,
    payment_status: "paid"
  })`, context), 0);
});

test("unpaid booking uses the trusted amount less amount paid", () => {
  const { context } = createCustomerRuntime();
  assert.equal(vm.runInContext(`getCustomerBookingOutstandingBalance({
    amount: 9000,
    amount_paid: 0,
    balance: 0,
    payment_status: "unpaid"
  })`, context), 9000);
});

test("cancelled booking is not selected for the pending balance card", () => {
  const { context } = createCustomerRuntime();
  const selected = vm.runInContext(`getCustomerPendingBalanceBooking([{
    id: 1,
    date: "2099-08-29",
    amount: 9000,
    amount_paid: 0,
    balance: 9000,
    status: "cancelled",
    payment_status: "unpaid"
  }])`, context);
  assert.equal(selected, null);
});

test("pending balance card selects the nearest upcoming event date and time", () => {
  const { context } = createCustomerRuntime();
  const selected = vm.runInContext(`getCustomerPendingBalanceBooking([
    { id: 1, date: "2099-08-30", event_start_time: "09:00", amount: 5000, amount_paid: 0, balance: 5000, status: "confirmed", payment_status: "unpaid" },
    { id: 2, date: "2099-08-29", event_start_time: "18:00", amount: 8000, amount_paid: 2000, balance: 0, status: "confirmed", payment_status: "partial" },
    { id: 3, date: "2099-08-29", event_start_time: "12:00", amount: 7000, amount_paid: 1000, balance: 0, status: "confirmed", payment_status: "partial" }
  ])`, context);
  assert.equal(selected.id, 3);
  assert.equal(selected.balance, 6000);
});

test("notification rendering handles valid, missing, and invalid timestamps without throwing", () => {
  const element = createElement();
  const context = vm.createContext({
    console: { error() {}, warn() {} },
    CustomerUiUtils,
    document: {
      getElementById(id) { return id === "notif-c" ? element : null; }
    },
    escHtml: value => String(value ?? "")
  });
  vm.runInContext(read("public/js/customer/features/notifications.js"), context, {
    filename: "public/js/customer/features/notifications.js"
  });

  assert.doesNotThrow(() => vm.runInContext(`renderNotificationDropdown([
    { id: 1, title: "Valid", created_at: "2099-06-10 09:30:00" },
    { id: 2, title: "Missing" },
    { id: 3, title: "Invalid", created_at: "not-a-timestamp" }
  ])`, context));
  assert.match(element.innerHTML, /Valid/);
  assert.match(element.innerHTML, /Missing/);
  assert.match(element.innerHTML, /Invalid/);
});

function responseRecorder(resolve) {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; resolve?.(this); return this; },
    set() { return this; }
  };
}

test("booking list stays customer-session scoped and date-detail route stays back-office protected", async () => {
  const dbPath = require.resolve("../db");
  const originalDb = require.cache[dbPath];
  let bookingQuery = null;
  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query(sql, params, callback) {
        bookingQuery = { sql, params };
        callback(null, []);
      }
    }
  };

  const bookingRoutesPath = require.resolve("../src/routes/booking/booking-routes");
  const bookingDateRoutesPath = require.resolve("../src/routes/booking/booking-date-routes");
  delete require.cache[bookingRoutesPath];
  delete require.cache[bookingDateRoutesPath];

  try {
    const { createBookingRoutes } = require(bookingRoutesPath);
    const { bookingDateRoutes } = require(bookingDateRoutesPath);
    const bookingsRoute = createBookingRoutes().stack
      .find(layer => layer.route?.path === "/bookings")?.route;
    const dateRoute = bookingDateRoutes.stack
      .find(layer => layer.route?.path === "/bookings-by-date/:date")?.route;

    assert.ok(bookingsRoute);
    assert.equal(bookingsRoute.stack[0].handle.name, "requireAuth");
    await new Promise(resolve => bookingsRoute.stack.at(-1).handle(
      {
        authUser: { id: 101, role: "customer" },
        query: { customer_id: "999" }
      },
      responseRecorder(() => resolve())
    ));
    assert.match(bookingQuery.sql, /AND customer_id = \?/);
    assert.deepEqual(bookingQuery.params, [101]);

    assert.ok(dateRoute);
    assert.equal(dateRoute.stack[0].handle.name, "requireBackOffice");
  } finally {
    delete require.cache[bookingRoutesPath];
    delete require.cache[bookingDateRoutesPath];
    if (originalDb) require.cache[dbPath] = originalDb;
    else delete require.cache[dbPath];
  }
});
