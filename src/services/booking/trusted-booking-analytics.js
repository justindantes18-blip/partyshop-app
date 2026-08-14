const {
  dbQuery
} = require("../../database/query");

const TRUSTED_BOOKING_ANALYTICS_PREDICATE = `
  LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
`;

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function loadTrustedBookingSeries({
  startDate = "",
  endDate = "",
  bucket = "month"
} = {}, query = dbQuery) {
  const expressions = {
    day: "DATE_FORMAT(event_date, '%Y-%m-%d')",
    month: "DATE_FORMAT(event_date, '%Y-%m')"
  };
  const bucketExpression = expressions[bucket];
  if (!bucketExpression) throw new TypeError("Unsupported booking analytics bucket.");

  if (Boolean(startDate) !== Boolean(endDate)) {
    throw new TypeError("Booking analytics range requires both start and end dates.");
  }
  const rangeSql = startDate && endDate ? "AND DATE(event_date) BETWEEN ? AND ?" : "";
  const rows = await query(
    `SELECT
       ${bucketExpression} AS period,
       COUNT(*) AS booking_count
     FROM bookings
     WHERE ${TRUSTED_BOOKING_ANALYTICS_PREDICATE}
       AND event_date IS NOT NULL
       ${rangeSql}
     GROUP BY ${bucketExpression}
     ORDER BY period ASC`,
    startDate && endDate ? [startDate, endDate] : []
  );

  return (rows || []).map(row => ({
    period: String(row.period || ""),
    booking_count: number(row.booking_count)
  }));
}

const MONTH_LABELS = Object.freeze([
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]);

async function loadTrustedMonthlyBookingSeries(query = dbQuery) {
  const rows = await loadTrustedBookingSeries({ bucket: "month" }, query);
  return rows.map(row => {
    const [year, month] = row.period.split("-");
    const monthLabel = MONTH_LABELS[Number(month) - 1] || month;
    return {
      month_key: row.period,
      month_label: `${monthLabel} ${year}`.trim(),
      total_bookings: row.booking_count
    };
  });
}

module.exports = {
  TRUSTED_BOOKING_ANALYTICS_PREDICATE,
  loadTrustedBookingSeries,
  loadTrustedMonthlyBookingSeries
};
