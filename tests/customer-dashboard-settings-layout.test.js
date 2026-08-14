const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const dashboardSource = read("public/js/customer/features/dashboard.js");
const profileSource = read("public/js/customer/features/profile.js");
const actionSource = read("public/js/customer/core/actions.js");
const cssSource = read("public/css/style.css");
const bookingsSource = read("public/js/customer/features/bookings.js");

test("Dashboard uses calendar-left and ordered stacked summary cards on the right", () => {
  const template = dashboardSource.slice(
    dashboardSource.indexOf("function custDashboard"),
    dashboardSource.indexOf("async function requestCustomerBookingsForCurrentSession")
  );
  assert.doesNotMatch(template, /customer-stats-grid|customer-dashboard-stats/);
  assert.match(template, /customer-calendar-card[\s\S]*cust-dash-side[\s\S]*Upcoming Booking[\s\S]*Pending Balance[\s\S]*AI Helper/);
  assert.match(template, /customer-recent-card/);
  assert.doesNotMatch(template, /customer-payment-alert|Pending payment reminder/);
  assert.doesNotMatch(dashboardSource, /function renderCustomerPaymentAlert|renderCustomerPaymentAlert\(\)/);
  assert.match(bookingsSource, /customer-bookings-payment-reminder/);
  assert.doesNotMatch(dashboardSource, /function renderCustomerDashboardStats/);
  assert.doesNotMatch(dashboardSource, /renderCustomerDashboardStats\(\)/);
});

test("Dashboard CSS defines balanced desktop areas and the required responsive reading order", () => {
  assert.match(cssSource, /grid-template-areas:\s*"calendar side"\s*"recent side"/);
  assert.match(cssSource, /customer-calendar-card\s*\{[^}]*grid-area:\s*calendar/);
  assert.match(cssSource, /cust-dash-side\s*\{[^}]*grid-area:\s*side/);
  assert.match(cssSource, /customer-recent-card\s*\{[^}]*grid-area:\s*recent/);
  assert.match(cssSource, /@media\s*\(max-width:\s*1100px\)[\s\S]*grid-template-areas:\s*"calendar"\s*"side"\s*"recent"/);
  assert.match(cssSource, /cust-dash-side[^{]*\{[^}]*grid-template-columns:\s*1fr/);
});

test("Selected own-date card has the premium hierarchy and keeps trusted actions", () => {
  assert.match(dashboardSource, /customer-calendar-own-booking-card/);
  assert.match(dashboardSource, /customer-calendar-own-kicker[\s\S]*Your Booking/);
  assert.match(dashboardSource, /customer-calendar-booking-code/);
  assert.match(dashboardSource, /customer-calendar-booking-event/);
  assert.match(dashboardSource, /Package \/ Service[\s\S]*Venue[\s\S]*Payment[\s\S]*Booking Status/);
  assert.match(dashboardSource, /View Booking/);
  assert.match(dashboardSource, /View Receipt/);
  assert.match(cssSource, /customer-calendar-own-booking-card/);
  assert.match(cssSource, /customer-calendar-own-kicker/);
  assert.match(cssSource, /customer-calendar-booking-meta-grid/);
});

test("Account Settings renders one Dark Mode switch without the two-card picker", () => {
  const stored = new Map([["customerTheme", "light"]]);
  const themeToggle = { checked: false };
  const documentElement = {
    theme: "light",
    getAttribute(name) { return name === "data-theme" ? this.theme : null; },
    setAttribute(name, value) { if (name === "data-theme") this.theme = value; }
  };
  const context = vm.createContext({
    console,
    window: {},
    document: {
      documentElement,
      getElementById(id) { return id === "customer-dark-mode-toggle" ? themeToggle : null; },
      querySelectorAll(selector) { return selector === "[data-customer-theme-toggle]" ? [themeToggle] : []; }
    },
    localStorage: {
      getItem(key) { return stored.get(key) || null; },
      setItem(key, value) { stored.set(key, String(value)); }
    },
    showToast() {},
    closeAllDrops() {}
  });
  vm.runInContext(profileSource, context, { filename: "public/js/customer/features/profile.js" });

  const markup = vm.runInContext("custAccountSettings()", context);
  assert.match(markup, /Dark Mode/);
  assert.match(markup, /id="customer-dark-mode-toggle"/);
  assert.match(markup, /role="switch"/);
  assert.match(markup, /customer-theme-switch-state--off[\s\S]*OFF/);
  assert.match(markup, /customer-theme-switch-state--on[\s\S]*ON/);
  assert.doesNotMatch(markup, /data-theme-option|customer-theme-grid|theme-option/);
  assert.match(actionSource, /setCustomerDarkModeFromToggle:/);
  assert.match(cssSource, /customer-theme-switch-state--off/);
  assert.match(cssSource, /customer-theme-switch-state--on/);

  vm.runInContext("setTheme('dark')", context);
  assert.equal(documentElement.theme, "dark");
  assert.equal(stored.get("customerTheme"), "dark");
  assert.equal(themeToggle.checked, true);

  themeToggle.checked = false;
  vm.runInContext("setCustomerDarkModeFromToggle(document.getElementById('customer-dark-mode-toggle'))", context);
  assert.equal(documentElement.theme, "light");
  assert.equal(stored.get("customerTheme"), "light");
});

test("Theme switch and dashboard refinements remain CSP-safe", () => {
  for (const source of [dashboardSource, profileSource]) {
    assert.doesNotMatch(source, /\son(?:click|change|submit)=/i);
    assert.doesNotMatch(source, /\sstyle=/i);
  }
  assert.doesNotMatch(profileSource, /<style|<script/i);
});
