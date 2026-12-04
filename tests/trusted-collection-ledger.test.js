const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  OPERATIONAL_SOURCE_CATEGORIES,
  buildTrustedCollectionLedgerRows,
  buildTrustedCollectionLedgerQuery,
  loadTrustedCollectionSourceBreakdown,
  summarizeTrustedCollectionRows,
  buildTrustedCollectionComparisonRanges
} = require("../src/services/finance/trusted-collection-ledger");
const {
  adminDashboardRoutes
} = require("../src/routes/admin/admin-dashboard-routes");
const {
  adminTransactionCollectionRoutes
} = require("../src/routes/admin/admin-transaction-collection-routes");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function fixtureLedgerRows() {
  return buildTrustedCollectionLedgerRows({
    transactions: [
      {
        id: 1,
        booking_id: 7,
        amount: 100,
        amount_paid: 90,
        status: "paid",
        payment_status: "paid",
        paid_at: "2026-08-03 09:00:00",
        transaction_date: "2026-08-02 09:00:00",
        created_at: "2026-08-01 09:00:00"
      },
      {
        id: 2,
        sales_order_id: 11,
        amount: 250,
        status: "partial",
        payment_status: "partial",
        payment_type: "partial_payment",
        balance_after: 100,
        paid_at: "2026-08-04 09:00:00"
      },
      {
        id: 3,
        amount: 900,
        status: "pending",
        payment_status: "pending",
        created_at: "2026-08-05 09:00:00"
      },
      {
        id: 4,
        amount: 800,
        status: "paid",
        payment_status: "refunded",
        paid_at: "2026-08-06 09:00:00"
      },
      {
        id: 5,
        amount: 0,
        amount_paid: 70,
        status: "success",
        created_at: "2026-08-07 09:00:00"
      }
    ],
    salesOrders: [
      {
        id: 11,
        total_amount: 250,
        amount_paid: 250,
        status: "paid",
        payment_status: "paid",
        paid_at: "2026-08-04 09:00:00"
      },
      {
        id: 12,
        total_amount: 300,
        amount_paid: 300,
        status: "completed",
        payment_status: "paid",
        paid_at: "2026-08-08 09:00:00"
      },
      {
        id: 13,
        total_amount: 500,
        amount_paid: 100,
        status: "partial",
        payment_status: "partial",
        paid_at: "2026-08-09 09:00:00"
      },
      {
        id: 14,
        total_amount: 500,
        amount_paid: 500,
        status: "cancelled",
        payment_status: "paid",
        paid_at: "2026-08-10 09:00:00"
      }
    ]
  });
}

test("trusted ledger includes valid collections and excludes non-collected states", () => {
  const rows = fixtureLedgerRows();
  const summary = summarizeTrustedCollectionRows(rows);

  assert.equal(rows.length, 5);
  assert.equal(summary.total, 820);
  assert.equal(summary.total_transactions, 5);
  assert.equal(summary.partial_payments, 2);
  assert.equal(summary.full_payments, 3);
  assert.equal(summary.partial_total, 350);
  assert.equal(summary.full_total, 470);
  assert.equal(summary.partial_total + summary.full_total, summary.total);
});

test("linked sales orders contribute once and unlinked paid orders use the fallback", () => {
  const rows = fixtureLedgerRows();
  const linkedOrderRows = rows.filter(row => Number(row.sales_order_id) === 11);
  const fallbackOrder = rows.find(row => Number(row.sales_order_id) === 12);

  assert.equal(linkedOrderRows.length, 1);
  assert.equal(linkedOrderRows[0].collected_amount, 250);
  assert.equal(fallbackOrder.collected_amount, 300);
  assert.equal(fallbackOrder.source, "sales_order");
});

test("paid Sales Orders remain collectible while their fulfillment status is pending", () => {
  const rows = buildTrustedCollectionLedgerRows({
    salesOrders: [{
      id: 20,
      total_amount: 400,
      amount_paid: 400,
      status: "pending",
      payment_status: "paid",
      paid_at: "2026-08-12 09:00:00"
    }]
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].collected_amount, 400);
});

test("collection dates and amounts follow the established priority order", () => {
  const rows = fixtureLedgerRows();
  const bookingPayment = rows.find(row => row.id === 1);
  const amountFallback = rows.find(row => row.id === 5);

  assert.equal(bookingPayment.collected_at, "2026-08-03 09:00:00");
  assert.equal(bookingPayment.collected_amount, 100);
  assert.equal(amountFallback.collected_amount, 70);
});

test("a contradictory paid transaction with pending payment status is not trusted revenue", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [{
      id: 80,
      booking_id: 980,
      amount: 25000,
      amount_paid: 0,
      status: "paid",
      payment_status: "pending",
      paid_at: "2026-08-28 09:00:00",
      booking_payment_status: "paid"
    }]
  });

  assert.deepEqual(rows, []);
});

test("late cancelled Booking and Sales Order captures stay outside trusted revenue", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [
      {
        id: 801,
        booking_id: 9801,
        amount: 5000,
        status: "paid",
        payment_status: "paid",
        payment_type: "cancelled_booking_capture",
        source_type: "paymongo_cancelled_booking_capture",
        paid_at: "2026-08-28 09:00:00"
      },
      {
        id: 802,
        sales_order_id: 9802,
        amount: 2500,
        status: "paid",
        payment_status: "paid",
        payment_type: "cancelled_sales_order_capture",
        source_type: "paymongo_cancelled_sales_order_capture",
        paid_at: "2026-08-28 09:01:00"
      }
    ],
    salesOrders: [{
      id: 9802,
      total_amount: 2500,
      amount_paid: 2500,
      status: "cancelled",
      payment_status: "paid",
      paid_at: "2026-08-28 09:01:00"
    }]
  });

  assert.deepEqual(rows, []);
  assert.equal(summarizeTrustedCollectionRows(rows).total, 0);
});

test("a trusted paid linked Booking repairs a legacy non-payment transaction status without counting a pending payment", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [
      {
        id: 81,
        booking_id: 981,
        amount: 25000,
        status: "confirmed",
        payment_status: null,
        booking_payment_status: "paid",
        transaction_date: "2026-08-28 08:30:00",
        booking_service_count: 1
      },
      {
        id: 82,
        booking_id: 982,
        amount: 25000,
        status: "pending",
        payment_status: null,
        booking_payment_status: "paid",
        transaction_date: "2026-08-28 08:31:00",
        booking_service_count: 1
      }
    ]
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 81);
  assert.equal(rows[0].collected_amount, 25000);
  assert.equal(rows[0].category_label, "Services");
});

test("collection month follows the payment timestamp rather than the later event date", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [{
      id: 83,
      booking_id: 983,
      amount: 25000,
      status: "paid",
      payment_status: "paid",
      paid_at: "2026-08-28 09:00:00",
      event_date: "2026-09-15",
      booking_service_count: 1
    }]
  });
  assert.equal(String(rows[0].collected_at).slice(0, 7), "2026-08");
  assert.equal(rows[0].event_date, "2026-09-15");
});

test("partial plus remaining payments total the Booking value exactly once", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [
      { id: 84, booking_id: 984, amount: 10000, status: "partial", payment_type: "partial_payment", balance_after: 15000, paid_at: "2026-08-20 09:00:00", booking_service_count: 1 },
      { id: 85, booking_id: 984, amount: 15000, status: "paid", payment_type: "final_payment", balance_after: 0, paid_at: "2026-08-28 09:00:00", booking_service_count: 1 }
    ]
  });
  assert.equal(summarizeTrustedCollectionRows(rows).total, 25000);
});

test("Combined Checkout allocation rows sum once without adding a Sales Order fallback", () => {
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [
      { id: 86, booking_id: 985, checkout_group_id: 500, linked_booking_id: 985, linked_sales_order_id: 200, amount: 15000, status: "paid", paid_at: "2026-08-28 09:00:00", booking_service_count: 1 },
      { id: 87, sales_order_id: 200, checkout_group_id: 500, linked_booking_id: 985, linked_sales_order_id: 200, amount: 10000, status: "paid", paid_at: "2026-08-28 09:00:00", booking_service_count: 1 }
    ],
    salesOrders: [{ id: 200, total_amount: 10000, amount_paid: 10000, status: "completed", payment_status: "paid", paid_at: "2026-08-28 09:00:00" }]
  });
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.category_label === "Combined Checkouts"));
  assert.equal(summarizeTrustedCollectionRows(rows).total, 25000);
});

test("SQL ledger keeps the anti-double-counting, status, amount, and date rules together", () => {
  const { sql, params } = buildTrustedCollectionLedgerQuery({
    startBound: "2026-07-31 16:00:00",
    endBoundExclusive: "2026-08-31 16:00:00"
  });

  assert.match(sql, /COALESCE\(t\.paid_at, t\.transaction_date, t\.created_at\) AS collected_at/);
  assert.match(sql, /COALESCE\(NULLIF\(t\.amount, 0\), NULLIF\(t\.amount_paid, 0\), 0\) AS collected_amount/);
  assert.match(sql, /FROM sales_orders so[\s\S]*WHERE NOT EXISTS[\s\S]*linked_transaction\.sales_order_id = so\.id/);
  assert.match(sql, /ledger_rows\.collected_at >= \?[\s\S]*ledger_rows\.collected_at < \?/);
  assert.match(sql, /booking_service_selections source_bss/);
  assert.match(sql, /LOWER\(COALESCE\(source_i\.item_type, ''\)\) = 'for_rent'/);
  assert.match(sql, /CASE[\s\S]*linked_b\.payment_status[\s\S]*AS payment_status/);
  assert.match(sql, /ledger_rows\.source_type[\s\S]*NOT IN/);
  assert.ok(params.some(value =>
    Array.isArray(value) && value.includes("paymongo_cancelled_sales_order_capture")
  ));
  assert.equal(params[0], "2026-07-31 16:00:00");
  assert.equal(params[1], "2026-08-31 16:00:00");
});

test("source breakdown keeps fixed donut categories and reconciles trusted collection rows", async () => {
  const customPackageSelections = JSON.stringify({
    _trusted_transaction_identity: {
      booking_origin: "custom_package_builder",
      display_title: "Custom Package"
    }
  });
  const rows = buildTrustedCollectionLedgerRows({
    transactions: [
      { id: 101, booking_id: 1, package_id: 11, amount: 100, status: "paid", payment_status: "paid", paid_at: "2026-08-01 10:00:00" },
      { id: 102, booking_id: 2, booking_service_count: 1, amount: 150, status: "paid", payment_status: "paid", paid_at: "2026-08-02 10:00:00" },
      {
        id: 103, booking_id: 3, sales_order_id: 203, checkout_group_id: 503,
        linked_booking_id: 3, linked_sales_order_id: 203,
        customer_selections: customPackageSelections,
        amount: 200, status: "paid", payment_status: "paid", paid_at: "2026-08-03 10:00:00"
      },
      {
        id: 104, booking_id: 4, sales_order_id: 204, checkout_group_id: 504,
        linked_booking_id: 4, linked_sales_order_id: 204,
        amount: 250, status: "paid", payment_status: "paid", paid_at: "2026-08-04 10:00:00"
      }
    ],
    salesOrders: [
      { id: 205, total_amount: 300, amount_paid: 300, status: "completed", payment_status: "paid", paid_at: "2026-08-05 10:00:00" }
    ]
  });
  const totals = new Map(OPERATIONAL_SOURCE_CATEGORIES.map(label => [label, 0]));
  rows.forEach(row => totals.set(row.category_label, totals.get(row.category_label) + row.collected_amount));

  assert.deepEqual(rows.map(row => row.category_label), [
    "Packages",
    "Services",
    "Combined Checkouts",
    "Combined Checkouts",
    "Shop Items"
  ]);
  assert.equal(totals.get("Custom Packages"), 0);
  assert.equal(totals.get("Combined Checkouts"), 450);
  assert.equal(rows.filter(row => row.category_label === "Combined Checkouts").length, 2);
  assert.equal(
    [...totals.values()].reduce((total, value) => total + value, 0),
    summarizeTrustedCollectionRows(rows).total
  );

  const filtered = buildTrustedCollectionLedgerQuery({
    startBound: "2026-07-31 16:00:00",
    endBoundExclusive: "2026-08-31 16:00:00",
    source: "Custom Packages"
  });
  assert.match(filtered.sql, /ledger_rows\.category_label = \?/);
  assert.ok(filtered.params.includes("Custom Packages"));

  const breakdown = await loadTrustedCollectionSourceBreakdown({
    startBound: "2026-07-31 16:00:00",
    endBoundExclusive: "2026-08-31 16:00:00"
  }, async (sql, params) => {
    assert.match(sql, /category_label AS label/);
    assert.deepEqual(params.slice(0, 2), ["2026-07-31 16:00:00", "2026-08-31 16:00:00"]);
    return OPERATIONAL_SOURCE_CATEGORIES.map(label => ({ label, total: totals.get(label) }));
  });

  assert.deepEqual(breakdown, OPERATIONAL_SOURCE_CATEGORIES.map(label => ({ label, total: totals.get(label) })));
  assert.equal(breakdown.reduce((total, row) => total + row.total, 0), 1000);
});

test("dashboard, transactions, insights, and workspace consume the shared ledger", () => {
  const transactionRoute = read("src/routes/admin/admin-transaction-collection-routes.js");
  const dashboardRoute = read("src/routes/admin/admin-dashboard-routes.js");
  const insightsRoute = read("src/routes/ai/business-insights/admin-business-insight-main-routes.js");
  const workspaceTools = read("src/services/ai/workspace/workspace-tools.js");
  const transactionFrontend = read("public/js/admin/features/ops-ledger.js");

  assert.match(transactionRoute, /loadTrustedCollectionSourceBreakdown/);
  assert.match(dashboardRoute, /loadTrustedCollectionSummary/);
  assert.match(dashboardRoute, /loadTrustedCollectionBuckets/);
  assert.match(insightsRoute, /loadTrustedCollectionSummary/);
  assert.match(insightsRoute, /loadTrustedMonthlyCollectionSeries/);
  assert.match(workspaceTools, /loadTrustedCollectionComparison/);
  assert.doesNotMatch(workspaceTools, /async function getRevenueComparison[\s\S]*?FROM transactions/);
  assert.match(transactionFrontend, /setText\([\s\S]*?"txnTotal"[\s\S]*?formatPeso\(monthlySummary\.kpiTotal\)/);
  assert.match(transactionFrontend, /renderTransactionCharts\(monthlySummary\)/);
  assert.doesNotMatch(transactionFrontend, /buildFilteredTransactionSummary/);
});

test("workspace month comparison uses Manila-local UTC half-open month boundaries", () => {
  const ranges = buildTrustedCollectionComparisonRanges(
    "month",
    new Date(2026, 7, 14, 12, 0, 0)
  );

  assert.deepEqual(ranges.current, {
    startBound: "2026-07-31 16:00:00",
    endBoundExclusive: "2026-08-31 16:00:00"
  });
  assert.deepEqual(ranges.previous, {
    startBound: "2026-06-30 16:00:00",
    endBoundExclusive: "2026-07-31 16:00:00"
  });
});

function routeHandler(router, routePath) {
  const layer = router.stack.find(item => item.route?.path === routePath);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

async function invokeRoute(handler, query) {
  let statusCode = 200;
  let payload;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      payload = value;
      return value;
    }
  };
  await handler({ query }, response);
  return { statusCode, payload };
}

test("Dashboard and Transactions reconcile the same August range without linked-order duplication", async () => {
  const ledgerRows = buildTrustedCollectionLedgerRows({
    transactions: [
      {
        id: 31,
        booking_id: 91,
        amount: 1000,
        status: "paid",
        payment_status: "paid",
        paid_at: "2026-08-05 10:00:00"
      },
      {
        id: 32,
        sales_order_id: 101,
        amount: 2000,
        status: "paid",
        payment_status: "paid",
        paid_at: "2026-08-06 10:00:00"
      }
    ],
    salesOrders: [
      {
        id: 100,
        total_amount: 3000,
        amount_paid: 3000,
        status: "pending",
        payment_status: "paid",
        paid_at: "2026-08-07 10:00:00"
      },
      {
        id: 101,
        total_amount: 2000,
        amount_paid: 2000,
        status: "completed",
        payment_status: "paid",
        paid_at: "2026-08-06 10:00:00"
      }
    ]
  });
  const summary = summarizeTrustedCollectionRows(ledgerRows);
  const dayTotals = new Map();
  ledgerRows.forEach(row => {
    const key = String(row.collected_at).slice(0, 10);
    const current = dayTotals.get(key) || { partial_total: 0, full_total: 0, total: 0 };
    const amount = Number(row.collected_amount || 0);
    if (row.is_partial) current.partial_total += amount;
    else current.full_total += amount;
    current.total += amount;
    dayTotals.set(key, current);
  });

  const db = require("../db");
  const originalQuery = db.query;
  const financeRanges = [];
  db.query = (sql, params, callback) => {
    if (/ledger_rows|trusted_collections|filtered_rows/.test(sql)) {
      financeRanges.push(params.slice(0, 2));
    }

    let rows = [];
    if (sql.includes("COUNT(*) AS total_transactions")) {
      rows = [{
        total_transactions: summary.total_transactions,
        total: summary.total,
        partial_payments: summary.partial_payments,
        full_payments: summary.full_payments
      }];
    } else if (sql.includes("AS bucket_key")) {
      if (sql.includes("CONCAT(YEAR(collected_at)")) {
        rows = [{
          bucket_key: "2026-08",
          partial_total: summary.partial_total,
          full_total: summary.full_total,
          total: summary.total
        }];
      } else {
        rows = Array.from(dayTotals, ([bucket_key, totals]) => ({ bucket_key, ...totals }));
      }
    } else if (sql.includes("category_label AS label")) {
      rows = [
        { label: "Shop Items", total: 5000 },
        { label: "Packages", total: 1000 }
      ];
    } else if (sql.includes("AS total_bookings")) {
      rows = [{ total_bookings: 0, upcoming_events: 0 }];
    } else if (sql.includes("COUNT(*) AS total")) {
      rows = [{ total: 0 }];
    }

    queueMicrotask(() => callback(null, rows));
  };

  try {
    const dashboard = await invokeRoute(
      routeHandler(adminDashboardRoutes, "/admin-dashboard"),
      { period: "month", anchor: "2026-08-14" }
    );
    const transactions = await invokeRoute(
      routeHandler(adminTransactionCollectionRoutes, "/admin-transaction-collections"),
      { date_range: "2026-08" }
    );

    assert.equal(dashboard.statusCode, 200);
    assert.equal(transactions.statusCode, 200);
    assert.equal(dashboard.payload.monthlyRevenue, 6000);
    assert.equal(
      transactions.payload.kpis.selected_period_collections,
      dashboard.payload.monthlyRevenue
    );
    assert.deepEqual(transactions.payload.category_distribution, [
      { label: "Packages", total: 1000 },
      { label: "Custom Packages", total: 0 },
      { label: "Services", total: 0 },
      { label: "Rentals", total: 0 },
      { label: "Services + Rentals", total: 0 },
      { label: "Combined Checkouts", total: 0 },
      { label: "Shop Items", total: 5000 }
    ]);
    assert.ok(transactions.payload.category_distribution.every(row => Number.isFinite(row.total)));
    assert.equal(
      transactions.payload.category_distribution.reduce((total, row) => total + row.total, 0),
      transactions.payload.kpis.selected_period_collections
    );
    assert.equal(
      dashboard.payload.dailySales.reduce(
        (total, row) => total + row.partial_total + row.full_total,
        0
      ),
      dashboard.payload.monthlyRevenue
    );
    financeRanges.forEach(([startBound, endBoundExclusive]) => {
      assert.equal(startBound, "2026-07-31 16:00:00");
      assert.equal(endBoundExclusive, "2026-08-31 16:00:00");
    });
  } finally {
    db.query = originalQuery;
  }
});
