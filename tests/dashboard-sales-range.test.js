const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const databaseQueryPath = require.resolve("../src/database/query");
require.cache[databaseQueryPath] = {
  id: databaseQueryPath,
  filename: databaseQueryPath,
  loaded: true,
  exports: { dbQuery: async () => [] }
};
const collectionLedgerPath = require.resolve("../src/services/finance/trusted-collection-ledger");
require.cache[collectionLedgerPath] = {
  id: collectionLedgerPath,
  filename: collectionLedgerPath,
  loaded: true,
  exports: {
    loadTrustedCollectionSummary: async () => ({ total: 0 }),
    loadTrustedCollectionBuckets: async () => []
  }
};

const {
  buildDashboardSalesRange,
  buildDashboardSalesSeries,
  buildDashboardFinancialResponse
} = require("../src/routes/admin/admin-dashboard-routes");

const html = read("public/admin.html");
const overview = read("public/js/admin/features/ops-overview.js");
const css = read("public/css/admin.css");
const route = read("src/routes/admin/admin-dashboard-routes.js");
const ledger = read("src/services/finance/trusted-collection-ledger.js");

test("dashboard sales ranges use local calendar week, month, and year boundaries", () => {
  const week = buildDashboardSalesRange("week", "2026-08-12");
  assert.equal(week.startKey, "2026-08-10");
  assert.equal(week.endKey, "2026-08-16");
  assert.equal(week.label, "Aug 10–16, 2026");

  const month = buildDashboardSalesRange("month", "2026-08-12");
  assert.equal(month.startKey, "2026-08-01");
  assert.equal(month.endKey, "2026-08-31");
  assert.equal(month.label, "August 2026");

  const year = buildDashboardSalesRange("year", "2026-08-12");
  assert.equal(year.startKey, "2026-01-01");
  assert.equal(year.endKey, "2026-12-31");
  assert.equal(year.label, "2026");
});

test("sales series keep daily week/month buckets and Jan-Dec yearly buckets", () => {
  const week = buildDashboardSalesSeries("week", "2026-08-12", [
    { bucket_key: "2026-08-10", partial_total: 100, full_total: 200, total: 300 }
  ]);
  assert.equal(week.length, 7);
  assert.deepEqual(week[0], { day: 10, label: "Mon 10", partial_total: 100, full_total: 200, total: 300 });

  const month = buildDashboardSalesSeries("month", "2026-02-10", []);
  assert.equal(month.length, 28);
  assert.equal(month[0].label, "Feb 1");

  const year = buildDashboardSalesSeries("year", "2026-08-12", [
    { bucket_key: 8, partial_total: 500, full_total: 900, total: 1400 }
  ]);
  assert.equal(year.length, 12);
  assert.equal(year[7].label, "Aug");
  assert.equal(year[7].total, 1400);
});

test("selected-month KPI maps the trusted total and reconciles its chart series", () => {
  const salesRange = buildDashboardSalesRange("month", "2026-08-14");
  const response = buildDashboardFinancialResponse({
    salesRange,
    monthlyRange: salesRange,
    trustedSummary: { total: 6000 },
    trustedBuckets: [
      { bucket_key: "2026-08-05", partial_total: 1000, full_total: 2000, total: 3000 },
      { bucket_key: "2026-08-06", partial_total: 0, full_total: 3000, total: 3000 }
    ]
  });

  assert.equal(response.monthlyRevenue, 6000);
  assert.equal(response.monthlyRevenueRangeLabel, "Payments collected in August 2026");
  assert.equal(
    response.dailySales.reduce((total, row) => total + row.partial_total + row.full_total, 0),
    response.monthlyRevenue
  );
});

test("shared dashboard exposes one accessible segmented range control and one chart", () => {
  assert.match(html, /id="dashSalesTitle">Monthly Sales Overview/);
  assert.match(html, /Partial and full payments collected during the selected period\./);
  assert.match(html, /dashboard-sales-period-control[^>]*role="group"/);
  for (const period of ["week", "month", "year"]) {
    assert.match(html, new RegExp(`data-dashboard-sales-period="${period}"`));
  }
  assert.equal((html.match(/id="dashboardSalesChart"/g) || []).length, 1);
  assert.match(html, /id="dashSalesPrev"[\s\S]*id="dashSalesRange"[\s\S]*id="dashSalesNext"/);
  assert.match(css, /\.dashboard-sales-period-control/);
  assert.match(css, /\.dashboard-sales-period-button\.is-active/);
});

test("one chart renderer switches titles, fetches selected ranges, and keeps both payment series", () => {
  assert.match(overview, /week:\s*"Weekly Sales Overview"/);
  assert.match(overview, /month:\s*"Monthly Sales Overview"/);
  assert.match(overview, /year:\s*"Yearly Sales Overview"/);
  assert.match(overview, /API\.dashboardRange\(requestedPeriod, requestedAnchor\)/);
  assert.match(overview, /Partial Payments/);
  assert.match(overview, /Full \/ Final Payments/);
  assert.match(overview, /dashMonthlyRevenueSub", dashboard\.monthlyRevenueRangeLabel/);
  assert.equal((overview.match(/createLineChart\("dashboardSalesChart"/g) || []).length, 1);
  assert.equal((overview.match(/createDoughnutChart\("dashboardBookingChart"/g) || []).length, 1);
});

test("dashboard range aggregation remains protected and shared-ledger authoritative", () => {
  assert.match(route, /"\/admin-dashboard",[\s\S]*requireBackOffice/);
  assert.match(route, /loadTrustedCollectionSummary/);
  assert.match(route, /loadTrustedCollectionBuckets/);
  assert.match(route, /monthlyRevenueSummary/);
  assert.match(route, /monthlyRange\.startBound/);
  assert.match(route, /monthlyRange\.endBoundExclusive/);
  assert.match(route, /bookingDistributionRows/);
});

test("selected anchor month filters event widgets by event_date", () => {
  assert.ok((route.match(/DATE\(event_date\) BETWEEN \? AND \?/g) || []).length >= 3);
  assert.match(route, /eventMonthLabel:\s*\n\s*monthlyRange\.label/);
  assert.match(overview, /dashTotalBookingsSub/);
  assert.match(overview, /dashBookingDistributionSub/);
  assert.match(overview, /dashBookingStatusTitle/);
  assert.doesNotMatch(overview, /recentBookings\)\.length\s*\?[^:]+:\s*bookings\.slice/);
});

test("event month navigation reloads the dashboard while revenue remains collection-date based", () => {
  assert.match(overview, /shiftDashboardSalesRange[\s\S]*loadDashboardSalesRange\(\)/);
  assert.match(overview, /fetchJson\(API\.dashboardRange\(requestedPeriod, requestedAnchor\)\)/);
  assert.match(route, /loadTrustedCollectionSummary\(\{[\s\S]*monthlyRange\.startBound[\s\S]*monthlyRange\.endBoundExclusive/);
  assert.match(ledger, /collected_at/);
  assert.doesNotMatch(ledger, /event_date/);
  assert.match(html, /id="dashMonthlyRevenueSub"/);
  assert.match(html, /id="dashBookingStatusTitle"/);
});

test("range UI remains CSP-safe", () => {
  assert.doesNotMatch(html, /\son(?:click|change|submit)=/i);
  assert.doesNotMatch(html, /\sstyle=/i);
  assert.doesNotMatch(overview, /eval\s*\(|new Function/);
});
