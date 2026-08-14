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

const {
  buildTrustedCollectionLedgerQuery,
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets
} = require("../../services/finance/trusted-collection-ledger");

const adminTransactionCollectionRoutes = express.Router();

adminTransactionCollectionRoutes.get("/admin-transaction-collections", requireBackOffice, async (req, res) => {
    try {
    const now = new Date();
    const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthLongLabels = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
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

    const trustedOptions = {
      startBound,
      endBound,
      paymentType,
      source,
      status,
      search
    };
    const {
      sql: trustedLedgerSql,
      params
    } = buildTrustedCollectionLedgerQuery(trustedOptions);

    const [transactionRows, categoryRows, trustedSummary] = await Promise.all([
      loadTrustedCollectionBuckets({
        bucket: "month",
        ...trustedOptions
      }),
      dbQuery(
        `
        SELECT
          COALESCE(NULLIF(TRIM(category_label), ''), 'Others') AS label,
          COALESCE(SUM(collected_amount), 0) AS total
        FROM (${trustedLedgerSql}) filtered_rows
        GROUP BY COALESCE(NULLIF(TRIM(category_label), ''), 'Others')
        ORDER BY total DESC, label ASC
        `,
        params
      ),
      loadTrustedCollectionSummary(trustedOptions)
    ]);

    const totals = new Map();
    (transactionRows || []).forEach(row => {
      const [rowYear, month] = String(row.bucket_key || "").split("-").map(Number);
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

    const kpis = {
      total_transactions: trustedSummary.total_transactions,
      selected_period_collections: trustedSummary.total,
      partial_payments: trustedSummary.partial_payments,
      full_payments: trustedSummary.full_payments
    };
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
