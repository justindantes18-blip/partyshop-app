const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const customerCss = read("public/css/style.css");
const adminCss = read("public/css/admin.css");
const adminHtml = read("public/admin.html");
const dashboardSource = read("public/js/customer/features/dashboard.js");
const packageManagerSource = read("public/js/admin/features/ops-package-manager.js");

test("Available calendar days use a subtle mint surface and a distinct compact badge", () => {
  assert.match(
    customerCss,
    /#view-customer \.customer-calendar-grid \.available,[\s\S]*?border-color:\s*color-mix\(in srgb, var\(--success\)[\s\S]*?background:\s*color-mix\(in srgb, var\(--success\)/
  );
  const badgeRule = [...customerCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find(([, selector]) => selector.trim().replace(/\s+/g, " ") === "#view-customer .customer-cal-booking-label--event-open");
  assert.ok(badgeRule, "Scheduling Open has a dedicated badge style");
  assert.match(badgeRule[2], /width:\s*max-content/);
  assert.match(badgeRule[2], /border-radius:\s*999px/);
  assert.match(customerCss, /html\[data-theme="dark"\] \.customer-calendar-grid \.available/);
  const context = vm.createContext({ window: {} });
  vm.runInContext(dashboardSource, context);
  const labels = context.getCustomerCalendarDateLabels({ hasScheduledEvents: false, hasOwnEvent: false });
  assert.deepEqual(JSON.parse(JSON.stringify(labels)), [{ text: "Scheduling Open", type: "event-open" }]);
  assert.equal(context.customerCalendarSemanticClass({ hasScheduledEvents: false }), "available");
});

test("Add and Edit Package share compact responsive event-type tiles", () => {
  assert.equal((adminHtml.match(/id="pkgEventTypeOptions"/g) || []).length, 1);
  assert.match(adminHtml, /package-all-events-toggle[\s\S]*Suitable for all event types[\s\S]*package-event-type-grid/);
  assert.match(
    adminCss,
    /\.package-form-grid \.package-event-type-option input\s*\{[\s\S]*?width:\s*20px[\s\S]*?min-height:\s*20px[\s\S]*?height:\s*20px/
  );
  assert.match(adminCss, /\.package-event-type-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3/);
  assert.match(adminCss, /@media\s*\(max-width:\s*900px\)[\s\S]*?\.package-event-type-grid\s*\{[^}]*repeat\(2/);
  assert.match(adminCss, /@media\s*\(max-width:\s*560px\)[\s\S]*?\.package-event-type-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(adminCss, /\.package-event-type-option:has\(input:checked\)/);
  assert.match(adminCss, /\.package-event-type-grid\[aria-disabled="true"\]/);
  assert.match(packageManagerSource, /input\.disabled = allEvents/);
  assert.match(packageManagerSource, /input\.checked = !allEvents && selectedEventTypes\.has\(input\.value\)/);
});

test("the shared operations security form is compact, balanced, and mobile-safe", () => {
  assert.equal((adminHtml.match(/id="adminAccountPasswordForm"/g) || []).length, 1);
  assert.match(adminCss, /\.admin-security-card\s*\{[^}]*width:\s*min\(100%,\s*8\d{2}px\)/);
  assert.match(adminCss, /\.admin-account-password-form\s*\{[^}]*width:\s*min\(100%,\s*7\d{2}px\)/);
  assert.match(adminCss, /\.admin-account-password-form \.management-form-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/);
  assert.match(adminCss, /\.admin-account-password-field button\s*\{[\s\S]*?position:\s*absolute[\s\S]*?right:\s*6px/);
  assert.match(adminCss, /@media\s*\(max-width:\s*720px\)[\s\S]*?\.admin-account-password-form \.management-form-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
});

test("visual polish introduces no inline style or event handlers", () => {
  for (const source of [adminHtml, dashboardSource, packageManagerSource]) {
    assert.doesNotMatch(source, /\sstyle=/i);
    assert.doesNotMatch(source, /\son(?:click|change|submit)=/i);
  }
});
