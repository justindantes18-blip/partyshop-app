const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function browserContext() {
  const context = {
    window: {},
    document: {
      addEventListener() {},
      querySelectorAll() { return []; },
      querySelector() { return null; },
      getElementById() { return null; }
    },
    escHtml(value) { return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); },
    formatPesoHtml(value) { return `₱${Number(value || 0).toLocaleString("en-PH")}`; },
    setTimeout,
    clearTimeout,
    AbortController
  };
  context.window.window = context.window;
  return vm.createContext(context);
}

function loadCustomerScript(file) {
  const context = browserContext();
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  return context;
}

test("Estimator selection rows use structured markup without a literal HTML entity or concatenated subtotal", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const html = context.renderBudgetEstimatorSelectionItem({ name: "Souvenirs", requested_quantity: 50, billing_quantity: 3, billing_unit_label: "packs", price_unit: "per pack", pieces_per_pack: 20, coverage_quantity: 60, unit_price: 400, subtotal: 1200 });
  assert.match(html, /budget-estimator-selection-heading/);
  assert.match(html, /<strong>Souvenirs<\/strong><b>₱1,200<\/b>/);
  assert.match(html, /<span>3 packs<\/span><span>₱400 per pack<\/span>/);
  assert.match(html, /Covers 60 for the requested 50/);
  assert.doesNotMatch(html, /&middot;|Souvenirs3 packs|₱1,200₱1,200/);
});

test("Estimator service row separates its quantity, unit price, and subtotal", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const html = context.renderBudgetEstimatorSelectionItem({ name: "Merienda", billing_quantity: 1, billing_unit_label: "service", price_unit: "per service", unit_price: 8000, subtotal: 8000 });
  assert.match(html, /<strong>Merienda<\/strong><b>₱8,000<\/b>/);
  assert.match(html, /<span>1 service<\/span><span>₱8,000 per service<\/span>/);
  assert.doesNotMatch(html, /Merienda1 service|&middot;/);
});

test("Estimator transfer helper uses trusted requirement results and preserves requested quantities", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const rows = context.getTrustedBudgetEstimatorTransferRequirements({ requirement_results: [
    { key: "catering", kind: "service", label: "Catering", requested_quantity: 1, status: "estimated" },
    { key: "souvenirs", kind: "shop_item", label: "Souvenirs", requested_quantity: 50, billing_quantity: 3, status: "estimated" },
    { key: "tents", kind: "rental", label: "Tents", requested_quantity: 1, status: "unavailable", reason: "No currently available matching rental." }
  ] });
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    { key: "catering", kind: "service", label: "Catering", requestedQuantity: 1, status: "estimated", reason: "" },
    { key: "souvenirs", kind: "shop_item", label: "Souvenirs", requestedQuantity: 50, status: "estimated", reason: "" },
    { key: "tents", kind: "rental", label: "Tents", requestedQuantity: 1, status: "unavailable", reason: "No currently available matching rental." }
  ]);
});

test("Builder transfer plan copies only estimated and currently available requirements", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const builderInput = (kind, key, state, reason = "") => ({
    dataset: { kind, key, cpbAvailabilityState: state },
    disabled: state !== "available",
    closest() { return { querySelector() { return { textContent: reason }; } }; }
  });
  const catering = builderInput("service", "catering", "available");
  const souvenirs = builderInput("shop_item", "souvenirs", "available");
  const tents = builderInput("rental", "tents", "unavailable", "No currently available matching rental.");
  const requirements = [
    { key: "catering", kind: "service", label: "Catering", requestedQuantity: 1, status: "estimated", reason: "" },
    { key: "souvenirs", kind: "shop_item", label: "Souvenirs", requestedQuantity: 50, status: "estimated", reason: "" },
    { key: "tents", kind: "rental", label: "Tents", requestedQuantity: 1, status: "unavailable", reason: "No currently available matching rental." },
    { key: "tableware", kind: "shop_item", label: "Tableware", requestedQuantity: 50, status: "unpriced", reason: "Price not available from the current catalog." }
  ];
  const plan = context.planBudgetEstimatorBuilderTransfer(requirements, [catering, souvenirs, tents], true);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.transfers.map(row => [row.requirement.key, row.requirement.requestedQuantity]))), [["catering", 1], ["souvenirs", 50]]);
  assert.match(plan.skipped.join("\n"), /Tents — No currently available matching rental/);
  assert.match(plan.skipped.join("\n"), /Tableware — Price not available from the current catalog/);
});

test("Builder transfer plan copies nothing when current availability cannot be confirmed", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const input = { dataset: { kind: "service", key: "catering", cpbAvailabilityState: "unknown" }, disabled: true, closest() { return { querySelector() { return { textContent: "Availability could not be confirmed." }; } }; } };
  const plan = context.planBudgetEstimatorBuilderTransfer([{ key: "catering", kind: "service", label: "Catering", requestedQuantity: 1, status: "estimated", reason: "" }], [input], false);
  assert.equal(plan.transfers.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.skipped)), ["Catering — Availability could not be confirmed."]);
});

function fakeAvailabilityCheckbox() {
  const classes = new Set();
  const badge = { hidden: true, textContent: "" };
  const help = { textContent: "" };
  const card = {
    classList: { add(...items) { items.forEach(item => classes.add(item)); }, remove(...items) { items.forEach(item => classes.delete(item)); }, toggle(item, force) { if (force) classes.add(item); else classes.delete(item); } },
    querySelector(selector) { return selector.includes("badge") ? badge : selector.includes("help") ? help : null; },
    querySelectorAll() { return []; }
  };
  const checkbox = {
    dataset: { kind: "rental", key: "tents" },
    checked: false,
    disabled: false,
    matches() { return true; },
    closest() { return card; },
    setAttribute() {},
    removeAttribute() {}
  };
  return { checkbox, badge, help, classes };
}

test("Builder availability failure preserves known unavailable state and treats unconfirmed state as unknown", () => {
  const context = loadCustomerScript("public/js/customer/features/package-builder.js");
  const known = fakeAvailabilityCheckbox();
  context.setCustomPackageRequirementAvailability(known.checkbox, { available: false, reason: "No matching rental." });
  context.setCustomPackageRequirementAvailability(known.checkbox, "checking");
  context.setCustomPackageRequirementAvailability(known.checkbox, "unknown");
  assert.equal(known.checkbox.dataset.cpbAvailabilityState, "unavailable");
  assert.equal(known.badge.textContent, "Unavailable");
  assert.equal(known.help.textContent, "No matching rental.");

  const unknown = fakeAvailabilityCheckbox();
  context.setCustomPackageRequirementAvailability(unknown.checkbox, "checking");
  context.setCustomPackageRequirementAvailability(unknown.checkbox, "unknown");
  assert.equal(unknown.checkbox.dataset.cpbAvailabilityState, "unknown");
  assert.equal(unknown.checkbox.disabled,false);
  assert.equal(unknown.badge.textContent,"Availability not confirmed");
  assert.match(unknown.help.textContent, /Availability could not be confirmed/);
  assert.match(unknown.help.textContent, /Availability will be checked again when you build\./);
});

test("Configuration composition actions do not invoke final configuration validation", () => {
  const context = loadCustomerScript("public/js/customer/features/package-builder.js");
  assert.doesNotMatch(String(context.window.openCustomPackageComponentAlternatives), /saveCustomPackageConfiguration|collectCustomPackageConfigurationIssues|Complete Your Package/);
  assert.doesNotMatch(String(context.window.removeCustomPackageComponent), /saveCustomPackageConfiguration|collectCustomPackageConfigurationIssues|Complete Your Package/);
  assert.match(String(context.window.saveCustomPackageConfiguration), /collectCustomPackageConfigurationIssues/);
  assert.match(String(context.window.saveCustomPackageConfiguration), /showCustomPackageConfigurationIssues/);
});

test("Estimator handoff initializes Builder UX before awaiting the shared availability refresh", () => {
  const context = loadCustomerScript("public/js/customer/features/budget-estimator.js");
  const source = String(context.window.openBuilderFromBudgetEstimator);
  const copiedDateAt = source.indexOf('copy("event-date"');
  assert.ok(source.indexOf("initializeCustomPackageBuilderUX") > copiedDateAt);
  assert.ok(source.indexOf("initializeCustomPackageBuilderUX") < source.indexOf("refreshCustomPackageRequirementAvailability"));
  assert.ok(source.indexOf("await window.refreshCustomPackageRequirementAvailability") < source.indexOf("planBudgetEstimatorBuilderTransfer"));
});

test("Guest and customer Estimator basics use persistent labels and numeric currency inputs", () => {
  const guestHtml = fs.readFileSync(path.join(__dirname, "..", "public/index.html"), "utf8");
  const customerTemplate = fs.readFileSync(path.join(__dirname, "..", "public/js/customer/app.js"), "utf8");
  for (const [source, prefix] of [[guestHtml, "be"], [customerTemplate, "cbe"]]) {
    assert.match(source, new RegExp(`<label[^>]+for=["']${prefix}-guest-count["'][^>]*>Guest Count`));
    assert.ok(source.indexOf(`for="${prefix}-guest-count"`) < source.indexOf(`id="${prefix}-guest-count"`));
    assert.match(source, new RegExp(`<label[^>]+for=["']${prefix}-budget-goal["'][^>]*>Budget \\(PHP\\)`));
    assert.ok(source.indexOf(`for="${prefix}-budget-goal"`) < source.indexOf(`id="${prefix}-budget-goal"`));
  }
  assert.doesNotMatch(guestHtml, /public-budget-floating-field/);
  assert.match(guestHtml, /budget-estimator-currency-input/);
  assert.match(customerTemplate, /budget-estimator-currency-input/);
});

test("Guest Estimator uses a wide split layout and stacks before narrow viewports", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "public/css/style.css"), "utf8");
  assert.match(css, /#guest-budget \.public-ai-helper-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.5fr\)\s*minmax\(320px,\s*1fr\)/s);
  assert.match(css, /@media \(max-width:\s*1024px\)\s*\{[\s\S]*?#guest-budget \.public-ai-helper-grid\s*\{\s*grid-template-columns:\s*1fr/s);
  assert.match(css, /@media \(max-width:\s*620px\)\s*\{[\s\S]*?\.budget-estimator-style-grid,[\s\S]*?grid-template-columns:\s*1fr/s);
});

test("Builder copy distinguishes overall package revision from targeted Configuration changes", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "public/js/customer/features/package-builder.js"), "utf8");
  assert.match(source, /Ask the Custom Package Builder to revise the overall recommendation/);
  assert.match(source, /Customize the exact options for the overall recommendation you accepted/);
  assert.match(source, /"Change Option"/);
});
