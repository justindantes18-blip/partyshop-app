const express = require("express");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  businessCalendarDate,
  businessDateRangeToUtcMysqlBounds
} = require(
  "../../utils/shared/date-time"
);

const {
  resolveAdminDateRangeFilter
} = require("../../utils/shared/admin-transaction-filters");

const {
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets,
  loadTrustedCollectionSourceBreakdown
} = require("../../services/finance/trusted-collection-ledger");

const {
  OPERATIONAL_SOURCE_CATEGORIES
} = require("../../services/finance/operational-source-classification");

const adminTransactionCollectionRoutes = express.Router();

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG_LABELS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function cleanQueryValue(value) {
  return String(value || "").trim();
}

function padTwo(value) {
  return String(value).padStart(2, "0");
}

function parseIsoParts(isoDate) {
  const [year, month, day] = String(isoDate || "").split("-").map(Number);
  return { year, month, day };
}

function formatUtcDisplayDate(isoDate, options) {
  const { year, month, day } = parseIsoParts(isoDate);
  if (!year || !month || !day) return "";
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC"
  });
}

function buildRangeDescription({ type, preset, startDate, endDate, now }) {
  if (type === "all") {
    return {
      collectionLabel: "All-Time Collections",
      collectionSubtitle: "Collected across all recorded dates",
      chartTitle: "Collections by Month (All Dates)",
      chartRangeLabel: "All Dates"
    };
  }

  if (type === "default") {
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    return {
      collectionLabel: "Year-to-Date Collections",
      collectionSubtitle: `Collected from January through ${MONTH_LONG_LABELS[monthIndex]} ${year}`,
      chartTitle: `Collections by Month (${year})`,
      chartRangeLabel: `Jan-${MONTH_LABELS[monthIndex]} ${year}`
    };
  }

  const start = parseIsoParts(startDate);
  const end = parseIsoParts(endDate);
  const sameYear = start.year === end.year;

  if (type === "year") {
    const labelMap = {
      this_year: "This Year's Collections",
      last_year: "Last Year's Collections"
    };
    return {
      collectionLabel: labelMap[preset] || "Selected Year Collections",
      collectionSubtitle: `Collected in ${start.year}`,
      chartTitle: `Collections by Month (${start.year})`,
      chartRangeLabel: `Jan-${MONTH_LABELS[end.month - 1]} ${start.year}`
    };
  }

  if (type === "month") {
    const labelMap = {
      this_month: "This Month's Collections",
      last_month: "Last Month's Collections"
    };
    const monthTitle = `${MONTH_LONG_LABELS[start.month - 1]} ${start.year}`;
    return {
      collectionLabel: labelMap[preset] || "Selected Month Collections",
      collectionSubtitle: `Collected in ${monthTitle}`,
      chartTitle: `Collections by Month (${start.year})`,
      chartRangeLabel: `${MONTH_LABELS[start.month - 1]} ${start.year}`
    };
  }

  if (type === "date") {
    const fullDate = formatUtcDisplayDate(startDate, { month: "long", day: "numeric", year: "numeric" });
    return {
      collectionLabel: preset === "today" ? "Today's Collections" : "Selected Date Collections",
      collectionSubtitle: `Collected on ${fullDate}`,
      chartTitle: `Collections by Month (${start.year})`,
      chartRangeLabel: fullDate
    };
  }

  const lastDayOfEndMonth = new Date(Date.UTC(end.year, end.month, 0)).getUTCDate();
  const isFullMonths = start.day === 1 && end.day === lastDayOfEndMonth;
  const subtitleStart = isFullMonths
    ? `${MONTH_LABELS[start.month - 1]} ${start.year}`
    : formatUtcDisplayDate(startDate, { month: "short", day: "numeric", year: "numeric" });
  const subtitleEnd = isFullMonths
    ? `${MONTH_LABELS[end.month - 1]} ${end.year}`
    : formatUtcDisplayDate(endDate, { month: "short", day: "numeric", year: "numeric" });

  let chartRangeLabel;
  if (!isFullMonths && sameYear && start.month === end.month) {
    chartRangeLabel = `${MONTH_LABELS[start.month - 1]} ${start.day}-${end.day}, ${start.year}`;
  } else if (!isFullMonths) {
    chartRangeLabel = `${formatUtcDisplayDate(startDate, { month: "short", day: "numeric" })} - ${formatUtcDisplayDate(endDate, { month: "short", day: "numeric", year: "numeric" })}`;
  } else if (sameYear) {
    chartRangeLabel = `${MONTH_LABELS[start.month - 1]}-${MONTH_LABELS[end.month - 1]} ${start.year}`;
  } else {
    chartRangeLabel = `${MONTH_LABELS[start.month - 1]} ${start.year}-${MONTH_LABELS[end.month - 1]} ${end.year}`;
  }

  return {
    collectionLabel: preset === "this_week" ? "This Week's Collections" : "Selected Period Collections",
    collectionSubtitle: `Collected from ${subtitleStart} to ${subtitleEnd}`,
    chartTitle: sameYear
      ? `Collections by Month (${start.year})`
      : `Collections by Month (${start.year}-${end.year})`,
    chartRangeLabel
  };
}

function buildMonthlyBuckets({ type, startDate, endDate, now, totals }) {
  if (type === "date") {
    const start = parseIsoParts(startDate);
    return [{
      year: start.year,
      month: start.month,
      label: formatUtcDisplayDate(startDate, { month: "short", day: "numeric" }),
      total: Number(totals.get(`${start.year}-${start.month}`) || 0)
    }];
  }

  let startYear;
  let startMonth;
  let endYear;
  let endMonth;

  if (type === "all") {
    const keys = Array.from(totals.keys()).filter(key => /^\d{4}-\d{1,2}$/.test(key));
    if (keys.length) {
      const sorted = keys
        .map(key => {
          const [year, month] = key.split("-").map(Number);
          return { year, month };
        })
        .sort((a, b) => (a.year - b.year) || (a.month - b.month));
      startYear = sorted[0].year;
      startMonth = sorted[0].month;
      endYear = sorted[sorted.length - 1].year;
      endMonth = sorted[sorted.length - 1].month;
    } else {
      startYear = now.getFullYear();
      startMonth = 1;
      endYear = now.getFullYear();
      endMonth = 12;
    }
  } else {
    const start = parseIsoParts(startDate);
    const end = parseIsoParts(endDate);
    startYear = start.year;
    startMonth = start.month;
    endYear = end.year;
    endMonth = end.month;
  }

  const multiYear = startYear !== endYear;
  const buckets = [];
  let cursorYear = startYear;
  let cursorMonth = startMonth;

  while (cursorYear < endYear || (cursorYear === endYear && cursorMonth <= endMonth)) {
    const monthLabel = MONTH_LABELS[cursorMonth - 1];
    buckets.push({
      year: cursorYear,
      month: cursorMonth,
      label: multiYear ? `${monthLabel} ${cursorYear}` : monthLabel,
      total: Number(totals.get(`${cursorYear}-${cursorMonth}`) || 0)
    });
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
  }

  return buckets;
}

adminTransactionCollectionRoutes.get("/admin-transaction-collections", requireBackOffice, async (req, res) => {
  try {
    const now = businessCalendarDate();
    const resolved = resolveAdminDateRangeFilter(req.query);

    if (!resolved.valid) {
      return res.status(400).json({
        message: resolved.error || "Invalid collection date filter."
      });
    }

    let type = resolved.mode === "empty" ? "default" : resolved.mode;
    let preset = resolved.preset || "";
    let startDate = resolved.startDate || "";
    let endDate = resolved.endDate || "";
    let startBound = resolved.startBound || null;
    let endBoundExclusive = resolved.endBoundExclusive || null;

    if (type === "default") {
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      startDate = `${year}-01-01`;
      endDate = `${year}-${padTwo(month)}-${padTwo(lastDay)}`;
      const utcBounds = businessDateRangeToUtcMysqlBounds(startDate, endDate);
      if (!utcBounds) {
        return res.status(400).json({ message: "Invalid collection date filter." });
      }
      startBound = utcBounds.startBound;
      endBoundExclusive = utcBounds.endBoundExclusive;
    }

    const paymentType = cleanQueryValue(req.query.payment_type);
    const source = cleanQueryValue(req.query.source);
    const status = cleanQueryValue(req.query.status);
    const search = cleanQueryValue(req.query.search).toLowerCase();

    const trustedOptions = {
      startBound,
      endBoundExclusive,
      paymentType,
      source,
      status,
      search
    };

    const [transactionRows, categoryRows, trustedSummary] = await Promise.all([
      loadTrustedCollectionBuckets({
        bucket: "month",
        ...trustedOptions
      }),
      loadTrustedCollectionSourceBreakdown(trustedOptions),
      loadTrustedCollectionSummary(trustedOptions)
    ]);

    const totals = new Map();
    (transactionRows || []).forEach(row => {
      const [rowYear, month] = String(row.bucket_key || "").split("-").map(Number);
      if (!rowYear || month < 1 || month > 12) return;
      const key = `${rowYear}-${month}`;
      totals.set(key, (totals.get(key) || 0) + Number(row.total || 0));
    });

    const monthBuckets = buildMonthlyBuckets({
      type,
      startDate,
      endDate,
      now,
      totals
    });

    const {
      collectionLabel,
      collectionSubtitle,
      chartTitle,
      chartRangeLabel
    } = buildRangeDescription({
      type,
      preset,
      startDate,
      endDate,
      now
    });

    const kpis = {
      total_transactions: trustedSummary.total_transactions,
      selected_period_collections: trustedSummary.total,
      partial_payments: trustedSummary.partial_payments,
      full_payments: trustedSummary.full_payments
    };
    const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;
    const currentMonthCollections = Number(totals.get(currentMonthKey) || 0);
    const selectedPeriodCollections = Number(kpis.selected_period_collections || 0);
    const startParts = parseIsoParts(startDate);
    const endParts = parseIsoParts(endDate);

    res.json({
      filter_context: {
        type,
        preset,
        start_date: startDate,
        end_date: endDate,
        label: chartRangeLabel,
        chart_title: chartTitle,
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
      category_distribution: (categoryRows || [])
        .map(row => ({ label: row.label, total: Number(row.total || 0) })),
      category_options: OPERATIONAL_SOURCE_CATEGORIES,
      year: startParts.year || now.getFullYear(),
      currentMonth: endParts.month || (now.getMonth() + 1),
      startMonth: startParts.month || 1,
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
