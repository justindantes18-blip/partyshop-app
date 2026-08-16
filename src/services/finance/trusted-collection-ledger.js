const {
  dbQuery
} = require("../../database/query");

const {
  OPERATIONAL_SOURCE_CATEGORIES,
  buildOperationalSourceSqlCase,
  withOperationalSourceCategory
} = require("./operational-source-classification");

const TRUSTED_COLLECTED_STATUSES = Object.freeze([
  "paid",
  "partial",
  "success",
  "completed"
]);

const TRUSTED_EXCLUDED_STATUSES = Object.freeze([
  "pending",
  "unpaid",
  "failed",
  "cancelled",
  "canceled",
  "awaiting_payment",
  "refunded"
]);

// A Sales Order's `status` describes fulfillment. A paid order can therefore
// still be operationally pending; only terminal invalid states disqualify it.
const TRUSTED_SALES_ORDER_HARD_EXCLUDED_STATUSES = Object.freeze([
  "failed",
  "cancelled",
  "canceled",
  "awaiting_payment",
  "refunded"
]);

const TRUSTED_PARTIAL_COLLECTION_CONDITION = `(
  LOWER(COALESCE(payment_type, '')) = 'partial_payment'
  OR LOWER(COALESCE(payment_status, '')) = 'partial'
  OR LOWER(COALESCE(status, '')) = 'partial'
) AND COALESCE(balance_after, 1) > 0`;

function clean(value) {
  return String(value || "").trim();
}

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizedStatus(value) {
  return clean(value).toLowerCase();
}

function isTrustedCollectedRecord(record = {}, source = "transaction") {
  const status = normalizedStatus(record.status);
  const paymentStatus = normalizedStatus(record.payment_status);

  if (source === "sales_order") {
    const collectedPaymentState =
      TRUSTED_COLLECTED_STATUSES.includes(paymentStatus) ||
      (!paymentStatus && TRUSTED_COLLECTED_STATUSES.includes(status));
    return (
      collectedPaymentState &&
      !TRUSTED_SALES_ORDER_HARD_EXCLUDED_STATUSES.includes(status) &&
      !TRUSTED_EXCLUDED_STATUSES.includes(paymentStatus)
    );
  }

  return (
    (TRUSTED_COLLECTED_STATUSES.includes(status) ||
      TRUSTED_COLLECTED_STATUSES.includes(paymentStatus)) &&
    !TRUSTED_EXCLUDED_STATUSES.includes(status) &&
    !TRUSTED_EXCLUDED_STATUSES.includes(paymentStatus)
  );
}

function trustedCollectedAmount(record = {}, source = "transaction") {
  if (source === "sales_order") {
    return number(record.amount_paid);
  }
  return number(record.amount) || number(record.amount_paid);
}

function trustedCollectionDate(record = {}, source = "transaction") {
  if (source === "sales_order") {
    return record.paid_at || record.created_at || null;
  }
  return record.paid_at || record.transaction_date || record.created_at || null;
}

function isPartialTrustedCollection(record = {}) {
  const balanceAfter = record.balance_after === null || record.balance_after === undefined
    ? 1
    : number(record.balance_after);
  return (
    normalizedStatus(record.payment_type) === "partial_payment" ||
    normalizedStatus(record.payment_status) === "partial" ||
    normalizedStatus(record.status) === "partial"
  ) && balanceAfter > 0;
}

function buildTrustedCollectionLedgerRows({ transactions = [], salesOrders = [] } = {}) {
  const linkedSalesOrderIds = new Set(
    transactions
      .filter(row => row.sales_order_id !== null && row.sales_order_id !== undefined)
      .map(row => String(row.sales_order_id))
  );

  const transactionRows = transactions
    .filter(row => trustedCollectionDate(row) && isTrustedCollectedRecord(row))
    .map(row => withOperationalSourceCategory({
      ...row,
      collected_at: trustedCollectionDate(row),
      collected_amount: trustedCollectedAmount(row),
      source: row.sales_order_id !== null && row.sales_order_id !== undefined
        ? "sales_order"
        : row.booking_id !== null && row.booking_id !== undefined
          ? "booking"
          : "manual",
      is_partial: isPartialTrustedCollection(row)
    }));

  const salesOrderFallbackRows = salesOrders
    .filter(row => !linkedSalesOrderIds.has(String(row.id)))
    .map(row => ({
      ...row,
      payment_type: row.payment_type || "sales_order",
      balance_after: Math.max(number(row.total_amount) - number(row.amount_paid), 0)
    }))
    .filter(row => trustedCollectionDate(row, "sales_order") && isTrustedCollectedRecord(row, "sales_order"))
    .map(row => withOperationalSourceCategory({
      ...row,
      sales_order_id: row.id,
      collected_at: trustedCollectionDate(row, "sales_order"),
      collected_amount: trustedCollectedAmount(row, "sales_order"),
      source: "sales_order",
      is_partial: isPartialTrustedCollection(row)
    }));

  return [...transactionRows, ...salesOrderFallbackRows];
}

function summarizeTrustedCollectionRows(rows = []) {
  return rows.reduce((summary, row) => {
    const amount = number(row.collected_amount);
    const partial = row.is_partial === undefined
      ? isPartialTrustedCollection(row)
      : Boolean(row.is_partial);
    summary.total_transactions += 1;
    summary.total += amount;
    if (partial) {
      summary.partial_payments += 1;
      summary.partial_total += amount;
    } else {
      summary.full_payments += 1;
      summary.full_total += amount;
    }
    return summary;
  }, {
    total_transactions: 0,
    total: 0,
    partial_payments: 0,
    full_payments: 0,
    partial_total: 0,
    full_total: 0
  });
}

function buildTrustedCollectionLedgerQuery({
  startBound = "",
  endBound = "",
  paymentType = "",
  source = "",
  status = "",
  search = ""
} = {}) {
  if (Boolean(startBound) !== Boolean(endBound)) {
    throw new TypeError("Collection range requires both start and end boundaries.");
  }

  const conditions = ["ledger_rows.collected_at IS NOT NULL"];
  const params = [];

  if (startBound && endBound) {
    conditions.push("ledger_rows.collected_at BETWEEN ? AND ?");
    params.push(startBound, endBound);
  }

  conditions.push(`(
    (
      ledger_rows.ledger_origin = 'sales_order_fallback'
      AND (
        LOWER(COALESCE(ledger_rows.payment_status, '')) IN (?)
        OR (
          COALESCE(ledger_rows.payment_status, '') = ''
          AND LOWER(COALESCE(ledger_rows.status, '')) IN (?)
        )
      )
      AND LOWER(COALESCE(ledger_rows.status, '')) NOT IN (?)
      AND LOWER(COALESCE(ledger_rows.payment_status, '')) NOT IN (?)
    )
    OR (
      ledger_rows.ledger_origin = 'transaction'
      AND (
        LOWER(COALESCE(ledger_rows.status, '')) IN (?)
        OR LOWER(COALESCE(ledger_rows.payment_status, '')) IN (?)
      )
      AND LOWER(COALESCE(ledger_rows.status, '')) NOT IN (?)
      AND LOWER(COALESCE(ledger_rows.payment_status, '')) NOT IN (?)
    )
  )`);
  params.push(
    TRUSTED_COLLECTED_STATUSES,
    TRUSTED_COLLECTED_STATUSES,
    TRUSTED_SALES_ORDER_HARD_EXCLUDED_STATUSES,
    TRUSTED_EXCLUDED_STATUSES,
    TRUSTED_COLLECTED_STATUSES,
    TRUSTED_COLLECTED_STATUSES,
    TRUSTED_EXCLUDED_STATUSES,
    TRUSTED_EXCLUDED_STATUSES
  );

  if (clean(paymentType)) {
    conditions.push("ledger_rows.payment_type = ?");
    params.push(clean(paymentType));
  }
  if (clean(source)) {
    conditions.push("ledger_rows.category_label = ?");
    params.push(clean(source));
  }
  if (clean(status)) {
    conditions.push("(ledger_rows.status = ? OR ledger_rows.payment_status = ?)");
    params.push(clean(status), clean(status));
  }
  if (clean(search)) {
    conditions.push(`LOWER(CONCAT_WS(' ',
      ledger_rows.receipt_no,
      ledger_rows.booking_code,
      ledger_rows.customer_name,
      ledger_rows.payment_type,
      ledger_rows.method,
      ledger_rows.payment_method,
      ledger_rows.source,
      ledger_rows.category_label,
      ledger_rows.status,
      ledger_rows.payment_status
    )) LIKE ?`);
    params.push(`%${clean(search).toLowerCase()}%`);
  }

  const transactionCategorySql = buildOperationalSourceSqlCase({
    bookingId: "t.booking_id",
    salesOrderId: "t.sales_order_id",
    checkoutGroupId: "cg.id",
    linkedBookingId: "cg.booking_id",
    linkedSalesOrderId: "cg.sales_order_id",
    bookingPackageId: "COALESCE(linked_b.package_id, b.package_id)",
    bookingSelections: "COALESCE(linked_b.customer_selections, b.customer_selections)"
  });
  const salesOrderCategorySql = buildOperationalSourceSqlCase({
    bookingId: "cg.booking_id",
    salesOrderId: "so.id",
    checkoutGroupId: "cg.id",
    linkedBookingId: "cg.booking_id",
    linkedSalesOrderId: "cg.sales_order_id",
    bookingPackageId: "b.package_id",
    bookingSelections: "b.customer_selections"
  });

  const sql = `
    SELECT ledger_rows.*
    FROM (
      SELECT
        t.id,
        t.receipt_no,
        t.booking_id,
        t.sales_order_id,
        t.payment_type,
        t.method,
        t.payment_method,
        t.status,
        t.payment_status,
        t.balance_after,
        b.booking_code,
        b.customer_name,
        COALESCE(linked_b.package_id, b.package_id) AS package_id,
        COALESCE(linked_b.package_name, b.package_name) AS package_name,
        b.event_type,
        'transaction' AS ledger_origin,
        COALESCE(t.paid_at, t.transaction_date, t.created_at) AS collected_at,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
        CASE
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          ELSE 'manual'
        END AS source,
        ${transactionCategorySql} AS category_label
      FROM transactions t
      LEFT JOIN bookings b ON t.booking_id = b.id
      LEFT JOIN sales_orders so ON so.id = t.sales_order_id
      LEFT JOIN checkout_groups cg
        ON cg.id = COALESCE(b.checkout_group_id, so.checkout_group_id)
       AND (t.booking_id IS NULL OR cg.booking_id = t.booking_id)
       AND (t.sales_order_id IS NULL OR cg.sales_order_id = t.sales_order_id)
      LEFT JOIN bookings linked_b ON linked_b.id = cg.booking_id

      UNION ALL

      SELECT
        so.id,
        so.receipt_code AS receipt_no,
        NULL AS booking_id,
        so.id AS sales_order_id,
        'sales_order' AS payment_type,
        '' AS method,
        '' AS payment_method,
        so.status,
        so.payment_status,
        GREATEST(COALESCE(so.total_amount, 0) - COALESCE(so.amount_paid, 0), 0) AS balance_after,
        so.order_code AS booking_code,
        so.customer_name,
        b.package_id,
        b.package_name,
        NULL AS event_type,
        'sales_order_fallback' AS ledger_origin,
        COALESCE(so.paid_at, so.created_at) AS collected_at,
        COALESCE(NULLIF(so.amount_paid, 0), 0) AS collected_amount,
        'sales_order' AS source,
        ${salesOrderCategorySql} AS category_label
      FROM sales_orders so
      LEFT JOIN checkout_groups cg
        ON cg.id = so.checkout_group_id
       AND cg.sales_order_id = so.id
      LEFT JOIN bookings b ON b.id = cg.booking_id
      WHERE NOT EXISTS (
        SELECT 1
        FROM transactions linked_transaction
        WHERE linked_transaction.sales_order_id = so.id
      )
    ) ledger_rows
    WHERE ${conditions.join("\n      AND ")}
  `;

  return { sql, params };
}

async function loadTrustedCollectionSummary(options = {}, query = dbQuery) {
  const { sql, params } = buildTrustedCollectionLedgerQuery(options);
  const rows = await query(
    `SELECT
       COUNT(*) AS total_transactions,
       COALESCE(SUM(collected_amount), 0) AS total,
       COALESCE(SUM(CASE WHEN ${TRUSTED_PARTIAL_COLLECTION_CONDITION} THEN 1 ELSE 0 END), 0) AS partial_payments,
       COALESCE(SUM(CASE WHEN ${TRUSTED_PARTIAL_COLLECTION_CONDITION} THEN 0 ELSE 1 END), 0) AS full_payments
     FROM (${sql}) trusted_collections`,
    params
  );
  const summary = rows?.[0] || {};
  return {
    total_transactions: number(summary.total_transactions),
    total: number(summary.total),
    partial_payments: number(summary.partial_payments),
    full_payments: number(summary.full_payments)
  };
}

async function loadTrustedCollectionBuckets({ bucket = "day", ...options } = {}, query = dbQuery) {
  const bucketExpressions = {
    day: "DATE_FORMAT(collected_at, '%Y-%m-%d')",
    month_number: "MONTH(collected_at)",
    month: "CONCAT(YEAR(collected_at), '-', LPAD(MONTH(collected_at), 2, '0'))"
  };
  const bucketExpression = bucketExpressions[bucket];
  if (!bucketExpression) throw new TypeError("Unsupported collection bucket.");

  const { sql, params } = buildTrustedCollectionLedgerQuery(options);
  const rows = await query(
    `SELECT
       ${bucketExpression} AS bucket_key,
       COALESCE(SUM(CASE WHEN ${TRUSTED_PARTIAL_COLLECTION_CONDITION} THEN collected_amount ELSE 0 END), 0) AS partial_total,
       COALESCE(SUM(CASE WHEN ${TRUSTED_PARTIAL_COLLECTION_CONDITION} THEN 0 ELSE collected_amount END), 0) AS full_total,
       COALESCE(SUM(collected_amount), 0) AS total
     FROM (${sql}) trusted_collections
     GROUP BY ${bucketExpression}
     ORDER BY bucket_key ASC`,
    params
  );
  return (rows || []).map(row => ({
    ...row,
    partial_total: number(row.partial_total),
    full_total: number(row.full_total),
    total: number(row.total)
  }));
}

async function loadTrustedMonthlyCollectionSeries(options = {}, query = dbQuery) {
  const { sql, params } = buildTrustedCollectionLedgerQuery(options);
  const rows = await query(
    `SELECT
       DATE_FORMAT(collected_at, '%Y-%m') AS month_key,
       DATE_FORMAT(collected_at, '%b %Y') AS month_label,
       COALESCE(SUM(collected_amount), 0) AS revenue
     FROM (${sql}) trusted_collections
     GROUP BY YEAR(collected_at), MONTH(collected_at)
     ORDER BY YEAR(collected_at), MONTH(collected_at)`,
    params
  );
  return (rows || []).map(row => ({ ...row, revenue: number(row.revenue) }));
}

async function loadTrustedCollectionSourceBreakdown(options = {}, query = dbQuery) {
  const { sql, params } = buildTrustedCollectionLedgerQuery(options);
  const rows = await query(
    `SELECT
       category_label AS label,
       COALESCE(SUM(collected_amount), 0) AS total
     FROM (${sql}) trusted_collections
     GROUP BY category_label`,
    params
  );
  const totalsByCategory = new Map(
    (rows || []).map(row => [String(row.label || "").trim(), number(row.total)])
  );
  return OPERATIONAL_SOURCE_CATEGORIES.map(label => ({
    label,
    total: totalsByCategory.get(label) || 0
  }));
}

function localDateTime(date, endOfDay = false) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day} ${endOfDay ? "23:59:59" : "00:00:00"}`;
}

function buildTrustedCollectionComparisonRanges(periodValue, nowValue = new Date()) {
  const period = ["day", "week", "month"].includes(clean(periodValue).toLowerCase())
    ? clean(periodValue).toLowerCase()
    : "month";
  const now = new Date(nowValue);
  let currentStart;
  let currentEnd;
  let previousStart;
  let previousEnd;

  if (period === "day") {
    currentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    currentEnd = new Date(currentStart);
    previousStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    previousEnd = new Date(previousStart);
  } else if (period === "week") {
    currentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    currentStart.setDate(currentStart.getDate() - ((currentStart.getDay() + 6) % 7));
    currentEnd = new Date(currentStart.getFullYear(), currentStart.getMonth(), currentStart.getDate() + 6);
    previousStart = new Date(currentStart.getFullYear(), currentStart.getMonth(), currentStart.getDate() - 7);
    previousEnd = new Date(currentStart.getFullYear(), currentStart.getMonth(), currentStart.getDate() - 1);
  } else {
    currentStart = new Date(now.getFullYear(), now.getMonth(), 1);
    currentEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    previousStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    previousEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  }

  return {
    period,
    current: {
      startBound: localDateTime(currentStart),
      endBound: localDateTime(currentEnd, true)
    },
    previous: {
      startBound: localDateTime(previousStart),
      endBound: localDateTime(previousEnd, true)
    }
  };
}

async function loadTrustedCollectionComparison(period, now = new Date(), query = dbQuery) {
  const ranges = buildTrustedCollectionComparisonRanges(period, now);
  const [previous, current] = await Promise.all([
    loadTrustedCollectionSummary(ranges.previous, query),
    loadTrustedCollectionSummary(ranges.current, query)
  ]);
  return [
    { period_label: `Previous ${ranges.period}`, collected_revenue: previous.total },
    { period_label: `Current ${ranges.period}`, collected_revenue: current.total }
  ];
}

module.exports = {
  OPERATIONAL_SOURCE_CATEGORIES,
  TRUSTED_COLLECTED_STATUSES,
  TRUSTED_EXCLUDED_STATUSES,
  TRUSTED_SALES_ORDER_HARD_EXCLUDED_STATUSES,
  TRUSTED_PARTIAL_COLLECTION_CONDITION,
  isTrustedCollectedRecord,
  trustedCollectedAmount,
  trustedCollectionDate,
  isPartialTrustedCollection,
  buildTrustedCollectionLedgerRows,
  summarizeTrustedCollectionRows,
  buildTrustedCollectionLedgerQuery,
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets,
  loadTrustedMonthlyCollectionSeries,
  loadTrustedCollectionSourceBreakdown,
  buildTrustedCollectionComparisonRanges,
  loadTrustedCollectionComparison
};
