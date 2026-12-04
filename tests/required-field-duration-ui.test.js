const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = relativePath => fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");

test("Budget Estimator and Custom Package Builder preserve their existing requiredness", () => {
  const index = read("public/index.html");
  const customerApp = read("public/js/customer/app.js");

  assert.match(index, /is-required" for="be-event-type"/);
  assert.match(index, /is-required" for="be-event-date"/);
  assert.match(index, /is-required" for="be-guest-count"/);
  assert.match(index, /for="be-budget-goal">Budget \(PHP\)<\/label>/);
  assert.doesNotMatch(index, /is-required" for="be-budget-goal"/);
  assert.match(customerApp, /for="cpb-guest-count">Guest Count \(Optional\)<\/label>/);
  assert.match(customerApp, /for="cpb-budget">Target Budget \(PHP\)<span class="required-marker"/);
  assert.match(customerApp, /label\?\.classList\.toggle\("is-required", show\)/);
});

test("service duration is canonical and customer duration controls are read-only", () => {
  const catalog = read("public/js/customer/features/catalog.js");
  const checkout = read("public/js/customer/features/checkout.js");
  const builder = read("public/js/customer/features/package-builder.js");

  assert.match(catalog, /minimum: service\.min_coverage_hours/);
  assert.match(catalog, /maximum: service\.max_coverage_hours/);
  assert.match(catalog, /getCanonicalDuration/);
  assert.match(catalog, /data-host-duration/);
  assert.doesNotMatch(catalog, /Requested Hosting Duration/);
  assert.match(checkout, /minimum: service\.min_allowed_hours \?\? service\.min_coverage_hours/);
  assert.match(checkout, /maximum: service\.max_allowed_hours \?\? service\.max_coverage_hours/);
  assert.match(builder, /minimum: config\.min_duration, maximum: config\.max_duration/);
  assert.match(builder, /type="hidden" data-config-duration/);
  assert.doesNotMatch(builder, /type="number"[^>]*data-config-duration/);
  assert.doesNotMatch(builder, /max="\$\{Number\(config\.max_duration \|\| 24\)\}"/);
});

test("configuration and admin conditional group markers follow existing flags", () => {
  const builder = read("public/js/customer/features/package-builder.js");
  const customerCss = read("public/css/style.css");
  const serviceAdmin = read("public/js/admin/features/ops-service-manager.js");
  const packageAdmin = read("public/js/admin/features/ops-package-manager.js");

  assert.match(builder, /requiredMarker\(config\.requires_serving_style_selection\)/);
  assert.match(builder, /requiredMarker\(config\.requires_coverage_type_selection\)/);
  assert.match(builder, /requiredMarker\(config\.requires_deliverable_selection\)/);
  assert.match(builder, /requiredMarker\(minimum > 0\)/);
  assert.match(customerCss, /is-optional-component:not\(\.is-config-active\)/);
  assert.match(serviceAdmin, /data-service-event-required-marker/);
  assert.match(serviceAdmin, /toggleAttribute\("hidden", disabled\)/);
  assert.match(packageAdmin, /pkgEventTypesRequiredMarker/);
  assert.match(packageAdmin, /toggleAttribute\("hidden", allEvents\)/);
});

test("checkout required choice groups and conditional delivery address are marked", () => {
  const checkout = read("public/js/customer/features/checkout.js");

  assert.match(checkout, /Payment Plan <span class="required-marker"/);
  assert.match(checkout, /Fulfillment Method<\/legend>/);
  assert.match(checkout, /addressLabel\?\.classList\.add\("is-required"\)/);
  assert.match(checkout, /addressLabel\?\.classList\.remove\("is-required"\)/);
  assert.match(checkout, /Deliverables <span class="required-marker"/);
  assert.match(checkout, /cco-agree-terms-copy[\s\S]*required-marker/);
});
