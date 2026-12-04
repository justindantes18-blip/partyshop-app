const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  OPERATIONAL_SOURCE_CATEGORIES,
  classifyOperationalSource,
  buildOperationalSourceSqlCase
} = require("../src/services/finance/operational-source-classification");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function trustedCustomPackage() {
  return JSON.stringify({
    _trusted_transaction_identity: {
      booking_origin: "custom_package_builder",
      display_title: "Custom Package"
    }
  });
}

test("the centralized classifier uses the seven approved categories and trusted composition priority", () => {
  assert.deepEqual(OPERATIONAL_SOURCE_CATEGORIES, [
    "Packages",
    "Custom Packages",
    "Services",
    "Rentals",
    "Services + Rentals",
    "Combined Checkouts",
    "Shop Items"
  ]);

  assert.equal(classifyOperationalSource({ record_type: "booking", id: 1, package_id: 9 }), "Packages");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 2, booking_service_count: 1 }), "Services");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 20, booking_rental_count: 1 }), "Rentals");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 21, booking_service_count: 1, booking_rental_count: 1 }), "Services + Rentals");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 3, customer_selections: trustedCustomPackage() }), "Custom Packages");
  assert.equal(classifyOperationalSource({
    record_type: "booking", id: 4, checkout_group_id: 101, linked_sales_order_id: 31,
    customer_selections: trustedCustomPackage()
  }), "Combined Checkouts");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 5, checkout_group_id: 102, linked_sales_order_id: 32 }), "Combined Checkouts");
  assert.equal(classifyOperationalSource({ record_type: "booking", id: 6, package_id: 10, checkout_group_id: 103, linked_sales_order_id: 33 }), "Combined Checkouts");
  assert.equal(classifyOperationalSource({ record_type: "sales_order", id: 34 }), "Shop Items");
  assert.equal(classifyOperationalSource({
    record_type: "sales_order", id: 35, checkout_group_id: 104, linked_booking_id: 7, linked_sales_order_id: 35,
    linked_booking_customer_selections: trustedCustomPackage()
  }), "Combined Checkouts");
});

test("the classifier trusts only the persisted Custom Package identity and a complete checkout relationship", () => {
  assert.equal(classifyOperationalSource({
    record_type: "booking", id: 8, package_id: 12, package_name: "Custom Package from AI"
  }), "Packages");
  assert.equal(classifyOperationalSource({
    record_type: "sales_order", id: 36, checkout_group_id: 105
  }), "Shop Items");
});

test("the SQL CASE builder uses the same combined, Custom Package, Package, Service, and Rental priority", () => {
  const sql = buildOperationalSourceSqlCase({
    bookingId: "t.booking_id",
    salesOrderId: "t.sales_order_id",
    checkoutGroupId: "cg.id",
    linkedBookingId: "cg.booking_id",
    linkedSalesOrderId: "cg.sales_order_id",
    bookingPackageId: "b.package_id",
    bookingSelections: "b.customer_selections",
    bookingServiceCount: "service_count",
    bookingRentalCount: "rental_count"
  });

  assert.match(sql, /JSON_EXTRACT[\s\S]*_trusted_transaction_identity\.booking_origin/);
  assert.match(sql, /custom_package_builder[\s\S]*display_title[\s\S]*Custom Package/);
  assert.match(sql, /cg\.id IS NOT NULL[\s\S]*COALESCE\(cg\.booking_id, t\.booking_id\) IS NOT NULL[\s\S]*COALESCE\(cg\.sales_order_id, t\.sales_order_id\) IS NOT NULL/);
  assert.ok(sql.indexOf("'Combined Checkouts'") < sql.indexOf("'Custom Packages'"));
  assert.ok(sql.indexOf("'Custom Packages'") < sql.indexOf("'Packages'"));
  assert.ok(sql.indexOf("'Packages'") < sql.indexOf("'Services + Rentals'"));
  assert.ok(sql.indexOf("'Services + Rentals'") < sql.indexOf("'Rentals'"));
  assert.ok(sql.indexOf("'Rentals'") < sql.indexOf("'Services'"));
});

test("admin booking, transaction, and sales tables render the fixed source categories", () => {
  const adminHtml = read("public/admin.html");
  const ledgerUi = read("public/js/admin/features/ops-ledger.js");
  const bookingUi = read("public/js/admin/features/ops-booking-desk.js");
  const chartUi = read("public/js/admin/ops-app.js");

  assert.match(adminHtml, /Package \/ Services<\/th><th>Source \/ Category<\/th><th>Payment/);
  assert.match(adminHtml, /Payment Method<\/th><th>Source \/ Category<\/th><th>Status/);
  for (const label of ["Packages", "Custom Packages", "Services", "Rentals", "Services + Rentals", "Combined Checkouts", "Shop Items"]) {
    assert.match(ledgerUi, new RegExp(`"${label.replace("+", "\\+")}"`));
  }
  assert.doesNotMatch(ledgerUi, /Rentals \/ Services/);
  assert.match(ledgerUi, /\["source_category", "source_label", "category_label"\]/);
  assert.match(ledgerUi, /createDoughnutChart\("transactionsMethodChart", labels, values, "transactionsMethodLegend", formatPeso\)/);
  assert.match(bookingUi, /\[\s*"source_category",\s*"source_label",\s*"category_label"\s*\]/);
  assert.match(chartUi, /labels\.map\(\(label, index\)[\s\S]*?formatter \? formatter\(value\)/);
});
