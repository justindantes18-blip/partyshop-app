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

function createCustomerRuntime({ bookings = [], unavailableDates = [] } = {}) {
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
      if (url === "/api/unavailable-event-dates") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              unavailable_dates: unavailableDates,
              customer_name: "PRIVATE OTHER CUSTOMER",
              booking_code: "PRIVATE-OTHER-BOOKING"
            };
          }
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
  assert.deepEqual(runtime.fetches, ["/api/bookings", "/api/unavailable-event-dates"]);
});

test("calendar distinguishes own, globally booked, and available dates without exposing another customer", async () => {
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
    unavailableDates: ["2099-06-10", "2099-06-11"]
  });

  await vm.runInContext("loadCustomerDashboard()", runtime.context);
  vm.runInContext("customerBookingState.calendarDate = CustomerUiUtils.parseLocalDate('2099-06-01'); renderCustomerCalendar();", runtime.context);

  const calendarHtml = runtime.elements.get("customer-calendar-grid").innerHTML;
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-10"), /Your Booking/);
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-11"), /Booked/);
  assert.match(htmlForCalendarDate(calendarHtml, "2099-06-12"), /Available/);

  vm.runInContext("selectCustomerCalendarDate('2099-06-10')", runtime.context);
  const ownDateHtml = runtime.elements.get("customer-calendar-details-content").innerHTML;
  assert.match(ownDateHtml, /customer-calendar-own-booking-card/);
  assert.match(ownDateHtml, /customer-calendar-own-kicker[\s\S]*Your Booking/);
  assert.match(ownDateHtml, /customer-calendar-booking-date[\s\S]*June 10, 2099/);
  assert.match(ownDateHtml, /customer-calendar-booking-code[\s\S]*BK-OWN-7201/);
  assert.match(ownDateHtml, /customer-calendar-booking-event[\s\S]*Owned Event/);
  assert.match(ownDateHtml, /Package \/ Service[\s\S]*Venue[\s\S]*Payment[\s\S]*Booking Status/);
  assert.match(ownDateHtml, /View Booking/);

  vm.runInContext("selectCustomerCalendarDate('2099-06-11')", runtime.context);
  const privateDateHtml = runtime.elements.get("customer-calendar-details-content").innerHTML;
  assert.match(privateDateHtml, /booked|booking/i);
  assert.doesNotMatch(privateDateHtml, /PRIVATE OTHER CUSTOMER|PRIVATE-OTHER-BOOKING|Owned Package/);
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
