const express = require("express");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

const adminTransactionCollectionRoutes = express.Router();

adminTransactionCollectionRoutes.get("/admin-transaction-collections", requireBackOffice, async (req, res) => {
    try {
    const now = new Date();
    const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthLongLabels = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const collectedStatuses = ["paid", "partial", "success", "completed"];
    const excludedStatuses = ["pending", "unpaid", "failed", "cancelled", "canceled", "awaiting_payment", "refunded"];
    const clean = value => String(value || "").trim();
    const pad = value => String(value).padStart(2, "0");
    const parseDateRange = () => {
      const rawRange = clean(req.query.date_range);
      const selectedYear = clean(req.query.selected_year);
      const selectedMonth = clean(req.query.selected_month);
      let type = "default";
      let startDate = `${now.getFullYear()}-01-01`;
      let endDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;

      const applyRaw = (raw) => {
        if (!raw) return false;
        const parts = raw
          .replace(/\s+to\s+/i, " - ")
          .replace(/\s+–\s+/g, " - ")
          .split(/\s+-\s+/)
          .map(part => part.trim())
          .filter(Boolean);
        const first = parts[0];
        const last = parts[1] || parts[0];
        if (!first) return false;

        if (parts.length === 1 && /^\d{4}$/.test(first)) {
          const year = Number(first);
          const lastMonth = year === now.getFullYear() ? now.getMonth() : 11;
          type = "year";
          startDate = `${year}-01-01`;
          endDate = `${year}-${pad(lastMonth + 1)}-${pad(new Date(year, lastMonth + 1, 0).getDate())}`;
          return true;
        }

        if (parts.length === 1 && /^\d{4}-\d{2}$/.test(first)) {
          const [year, month] = first.split("-").map(Number);
          type = "month";
          startDate = `${year}-${pad(month)}-01`;
          endDate = `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`;
          return true;
        }

        if (parts.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
          type = "date";
          startDate = first;
          endDate = first;
          return true;
        }

        const parseBoundary = (value, useEnd) => {
          if (/^\d{4}-\d{2}$/.test(value)) {
            const [year, month] = value.split("-").map(Number);
            return useEnd
              ? `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`
              : `${year}-${pad(month)}-01`;
          }
          return value.slice(0, 10);
        };
        type = "range";
        startDate = parseBoundary(first, false);
        endDate = parseBoundary(last, true);
        return true;
      };

      if (rawRange) applyRaw(rawRange);
      if (selectedYear && /^\d{4}$/.test(selectedYear)) applyRaw(selectedYear);
      if (selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) applyRaw(selectedMonth);
      if (clean(req.query.start_date || req.query.date_from)) {
        type = clean(req.query.end_date || req.query.date_to) ? "range" : "date";
        startDate = clean(req.query.start_date || req.query.date_from).slice(0, 10);
        endDate = clean(req.query.end_date || req.query.date_to).slice(0, 10) || startDate;
      }

      return { type, startDate, endDate };
    };

    const parsedRange = parseDateRange();
    let { type, startDate, endDate } = parsedRange;

    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return res.status(400).json({ message: "Invalid collection date filter." });
    }

    const startBound = `${startDate} 00:00:00`;
    const endBound = `${endDate} 23:59:59`;
    const paymentType = clean(req.query.payment_type);
    const source = clean(req.query.source);
    const status = clean(req.query.status);
    const search = clean(req.query.search).toLowerCase();
    const sameYear = start.getFullYear() === end.getFullYear();
    const collectionLabel =
      type === "default" ? "This Month's Collections" :
      type === "year" ? "Selected Year Collections" :
      type === "month" ? "Selected Month Collections" :
      "Selected Period Collections";
    const collectionSubtitle =
      type === "default" ? `Collected in ${monthLongLabels[now.getMonth()]} ${now.getFullYear()}` :
      type === "year" ? `Collected in ${start.getFullYear()}` :
      type === "month" ? `Collected in ${monthLongLabels[start.getMonth()]} ${start.getFullYear()}` :
      type === "date" ? `Collected on ${start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` :
      `Collected from ${monthLabels[start.getMonth()]}${type === "range" && start.getDate() !== 1 ? ` ${start.getDate()},` : ""} ${start.getFullYear()} to ${monthLabels[end.getMonth()]}${end.getDate() !== new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate() ? ` ${end.getDate()},` : ""} ${end.getFullYear()}`;
    const chartRangeLabel =
      type === "date" ? start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) :
      sameYear
        ? `${monthLabels[start.getMonth()]}${start.getMonth() === end.getMonth() ? "" : `-${monthLabels[end.getMonth()]}`} ${start.getFullYear()}`
        : `${monthLabels[start.getMonth()]} ${start.getFullYear()}-${monthLabels[end.getMonth()]} ${end.getFullYear()}`;

    const baseRowsSql = `
      SELECT *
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
          b.package_id,
          b.package_name,
          b.event_type,
          COALESCE(t.paid_at, t.transaction_date, t.created_at) AS paid_date,
          COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
          CASE
            WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
            WHEN t.booking_id IS NOT NULL THEN 'booking'
            ELSE 'manual'
          END AS source,
          CASE
            WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders'
            WHEN t.booking_id IS NOT NULL AND (
              b.package_id IS NOT NULL
              OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
            ) THEN 'Packages'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('service', 'services') THEN 'Services'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('catering') THEN 'Catering'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('photography', 'photography & video', 'photography/video') THEN 'Photography & Video'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('host/emcee', 'host / emcee', 'host', 'emcee') THEN 'Host / Emcee'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('clown', 'magician', 'mascot', 'magic') THEN 'Clown / Magician'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('sound', 'sound operator', 'sounds operator', 'audio operator') THEN 'Sound Operator'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('light', 'light operator', 'lights operator', 'lighting operator') THEN 'Light Operator'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('styling & decoration', 'styling/decoration', 'styling and decoration') THEN 'Others'
            WHEN t.booking_id IS NOT NULL THEN 'Bookings'
            ELSE 'Others'
          END AS category_label
        FROM transactions t
        LEFT JOIN bookings b ON t.booking_id = b.id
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
          0 AS balance_after,
          so.order_code AS booking_code,
          so.customer_name,
          NULL AS package_id,
          NULL AS package_name,
          NULL AS event_type,
          COALESCE(so.paid_at, so.created_at) AS paid_date,
          COALESCE(NULLIF(so.amount_paid, 0), 0) AS collected_amount,
          'sales_order' AS source,
          'Sales Orders' AS category_label
        FROM sales_orders so
        WHERE NOT EXISTS (
          SELECT 1
          FROM transactions t2
          WHERE t2.sales_order_id = so.id
        )
      ) x
      WHERE x.paid_date IS NOT NULL
        AND x.paid_date BETWEEN ? AND ?
        AND (
          LOWER(COALESCE(x.status, '')) IN (?)
          OR LOWER(COALESCE(x.payment_status, '')) IN (?)
        )
        AND LOWER(COALESCE(x.status, '')) NOT IN (?)
        AND LOWER(COALESCE(x.payment_status, '')) NOT IN (?)
    `;
    const baseParams = [startBound, endBound, collectedStatuses, collectedStatuses, excludedStatuses, excludedStatuses];
    const filtersSql = [];
    const filterParams = [];
    if (paymentType) {
      filtersSql.push("x.payment_type = ?");
      filterParams.push(paymentType);
    }
    if (source) {
      filtersSql.push("x.category_label = ?");
      filterParams.push(source);
    }
    if (status) {
      filtersSql.push("(x.status = ? OR x.payment_status = ?)");
      filterParams.push(status, status);
    }
    if (search) {
      filtersSql.push(`LOWER(CONCAT_WS(' ', x.receipt_no, x.booking_code, x.customer_name, x.payment_type, x.method, x.payment_method, x.source, x.category_label, x.status, x.payment_status)) LIKE ?`);
      filterParams.push(`%${search}%`);
    }
    const whereSuffix = filtersSql.length ? ` AND ${filtersSql.join(" AND ")}` : "";
    const params = [...baseParams, ...filterParams];

    const transactionRows = await dbQuery(
      `
      SELECT
        YEAR(paid_date) AS year_num,
        MONTH(paid_date) AS month_num,
        COALESCE(SUM(collected_amount), 0) AS total
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      GROUP BY YEAR(paid_date), MONTH(paid_date)
      ORDER BY month_num ASC
      `,
      params
    );

    const categoryRows = await dbQuery(
      `
      SELECT
        COALESCE(NULLIF(TRIM(category_label), ''), 'Others') AS label,
        COALESCE(SUM(collected_amount), 0) AS total
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      GROUP BY COALESCE(NULLIF(TRIM(category_label), ''), 'Others')
      ORDER BY total DESC, label ASC
      `,
      params
    );

    const kpiRows = await dbQuery(
      `
      SELECT
        COUNT(*) AS total_transactions,
        COALESCE(SUM(collected_amount), 0) AS selected_period_collections,
        SUM(CASE
          WHEN (
            LOWER(COALESCE(payment_type, '')) = 'partial_payment'
            OR LOWER(COALESCE(payment_status, '')) = 'partial'
            OR LOWER(COALESCE(status, '')) = 'partial'
          )
          AND COALESCE(balance_after, 1) > 0
          THEN 1 ELSE 0
        END) AS partial_payments,
        SUM(CASE WHEN LOWER(COALESCE(status, payment_status, payment_type, '')) IN ('paid', 'success', 'completed', 'full', 'full payment', 'full_payment') THEN 1 ELSE 0 END) AS full_payments
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      `,
      params
    );

    const totals = new Map();
    (transactionRows || []).forEach(row => {
      const rowYear = Number(row.year_num || 0);
      const month = Number(row.month_num || 0);
      if (month < 1 || month > 12) return;
      const key = `${rowYear}-${month}`;
      totals.set(key, (totals.get(key) || 0) + Number(row.total || 0));
    });

    const monthBuckets = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const endCursor = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cursor <= endCursor) {
      const bucketYear = cursor.getFullYear();
      const bucketMonth = cursor.getMonth() + 1;
      monthBuckets.push({
        year: bucketYear,
        month: bucketMonth,
        label: type === "date"
          ? start.toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : monthLabels[bucketMonth - 1],
        total: Number(totals.get(`${bucketYear}-${bucketMonth}`) || 0)
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    const kpis = kpiRows[0] || {};
    const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;
    const currentMonthCollections = Number(totals.get(currentMonthKey) || 0);
    const selectedPeriodCollections = Number(kpis.selected_period_collections || 0);

    res.json({
      filter_context: {
        type,
        start_date: startDate,
        end_date: endDate,
        label: chartRangeLabel,
        chart_title: sameYear
          ? `Collections by Month (${start.getFullYear()})`
          : `Collections by Month (${start.getFullYear()}-${end.getFullYear()})`,
        chart_range_label: chartRangeLabel,
        collection_label: collectionLabel,
        collection_subtitle: collectionSubtitle
      },
      kpis: {
        total_transactions: Number(kpis.total_transactions || 0),
        selected_period_collections: selectedPeriodCollections,
        current_month_collections: type === "default" ? currentMonthCollections : selectedPeriodCollections,
        partial_payments: Number(kpis.partial_payments || 0),
        full_payments: Number(kpis.full_payments || 0)
      },
      monthly_collections: monthBuckets,
      category_distribution: (categoryRows || []).map(row => ({
        label: row.label || "Others",
        total: Number(row.total || 0)
      })),
      category_options: ["Package / Booking Payments", "Sales Orders", "Shop Products", "Packages", "Services", "Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Bookings", "Others"],
      year: start.getFullYear(),
      currentMonth: end.getMonth() + 1,
      startMonth: start.getMonth() + 1,
      rangeLabel: chartRangeLabel,
      currentMonthTotal: type === "default" ? currentMonthCollections : selectedPeriodCollections,
      monthly: monthBuckets.map(row => ({
        year_num: row.year,
        month_num: row.month,
        label: row.label,
        total: row.total
      }))
    });
  } catch (error) {
    logServerError("load transaction collections", error);
    res.status(500).json({
      message: "Failed to load monthly collections."
    });
  }
});

module.exports = {
  adminTransactionCollectionRoutes
};