const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  DEBUG
} = require("../../utils/shared/logger");

const {
  BUSINESS_SQL_CURRENT_DATE,
  businessCalendarDate,
  businessDateRangeToUtcMysqlBounds
} = require(
  "../../utils/shared/date-time"
);

const {
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets
} = require("../../services/finance/trusted-collection-ledger");



const adminDashboardRoutes =
  express.Router();

const DASHBOARD_MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

const DASHBOARD_MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const DASHBOARD_DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DASHBOARD_SALES_PERIODS = new Set(["week", "month", "year"]);

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDashboardSalesAnchor(value, fallback = new Date()) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) {
    return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  }
  return parsed;
}

function dashboardWeekLabel(start, end) {
  if (start.getFullYear() !== end.getFullYear()) {
    return `${DASHBOARD_MONTH_SHORT[start.getMonth()]} ${start.getDate()}, ${start.getFullYear()} – ${DASHBOARD_MONTH_SHORT[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
  }
  if (start.getMonth() !== end.getMonth()) {
    return `${DASHBOARD_MONTH_SHORT[start.getMonth()]} ${start.getDate()} – ${DASHBOARD_MONTH_SHORT[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
  }
  return `${DASHBOARD_MONTH_SHORT[start.getMonth()]} ${start.getDate()}–${end.getDate()}, ${end.getFullYear()}`;
}

function buildDashboardSalesRange(periodValue, anchorValue, fallback = new Date()) {
  const period = DASHBOARD_SALES_PERIODS.has(String(periodValue || "").toLowerCase())
    ? String(periodValue).toLowerCase()
    : "month";
  const anchor = parseDashboardSalesAnchor(anchorValue, fallback);
  let start;
  let end;

  if (period === "week") {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
    const mondayOffset = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - mondayOffset);
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  } else if (period === "year") {
    start = new Date(anchor.getFullYear(), 0, 1);
    end = new Date(anchor.getFullYear(), 11, 31);
  } else {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  }

  const label = period === "week"
    ? dashboardWeekLabel(start, end)
    : period === "year"
      ? String(start.getFullYear())
      : `${DASHBOARD_MONTH_LONG[start.getMonth()]} ${start.getFullYear()}`;

      const utcBounds =
    businessDateRangeToUtcMysqlBounds(
      localDateKey(start),
      localDateKey(end)
    );
    return {
      period,
      anchor,
      start,
      end,
      startKey:
        localDateKey(start),

      endKey:
        localDateKey(end),

      startBound:
        utcBounds.startBound,

      endBoundExclusive:
        utcBounds.endBoundExclusive,

      label
    };
}

function buildDashboardSalesSeries(periodValue, anchorValue, rows = []) {
  const range = buildDashboardSalesRange(periodValue, anchorValue);
  const totals = new Map((rows || []).map(row => [String(row.bucket_key), row]));
  const makePoint = (key, day, label) => {
    const row = totals.get(String(key)) || {};
    return {
      day,
      label,
      partial_total: Number(row.partial_total || 0),
      full_total: Number(row.full_total || 0),
      total: Number(row.total || 0)
    };
  };

  if (range.period === "year") {
    return DASHBOARD_MONTH_SHORT.map((label, index) => makePoint(index + 1, index + 1, label));
  }

  const points = [];
  const cursor = new Date(range.start.getFullYear(), range.start.getMonth(), range.start.getDate());
  while (cursor <= range.end) {
    const label = range.period === "week"
      ? `${DASHBOARD_DAY_SHORT[cursor.getDay()]} ${cursor.getDate()}`
      : `${DASHBOARD_MONTH_SHORT[cursor.getMonth()]} ${cursor.getDate()}`;
    points.push(makePoint(localDateKey(cursor), cursor.getDate(), label));
    cursor.setDate(cursor.getDate() + 1);
  }
  return points;
}

function buildDashboardFinancialResponse({
  salesRange,
  monthlyRange,
  trustedSummary,
  trustedBuckets
}) {
  return {
    monthlyRevenue: Number(trustedSummary?.total || 0),
    monthlyRevenueRangeLabel: `Payments collected in ${monthlyRange.label}`,
    dailySales: buildDashboardSalesSeries(
      salesRange.period,
      localDateKey(salesRange.anchor),
      trustedBuckets
    ),
    salesRangeLabel: salesRange.label,
    salesPeriod: salesRange.period,
    salesRangeAnchor: localDateKey(salesRange.anchor)
  };
}

adminDashboardRoutes.get(
  "/admin-dashboard",
  requireBackOffice,
  async (req, res) => {
    try {
     const now =
      businessCalendarDate();
      const salesRange = buildDashboardSalesRange(
        req.query.period,
        req.query.anchor,
        now
      );
      const monthlyRange = buildDashboardSalesRange(
        "month",
        localDateKey(salesRange.anchor),
        now
      );

      const [
        bookingSummaryRows,
        monthlyRevenueSummary,
        dailySalesRows,
        pendingRequestRows,
        customerRows,
        inventoryRows,
        bookingDistributionRows,
        recentBookingRows,
        operationalRows
      ] = await Promise.all([
        dbQuery(`
          SELECT
            COUNT(*) AS total_bookings,
            SUM(
              CASE
                WHEN
                  COALESCE(
                    event_end_date,
                    event_date
                  ) >= ${BUSINESS_SQL_CURRENT_DATE}
                  AND LOWER(
                    COALESCE(status, '')
                  ) NOT IN
                  (
                    'cancelled',
                    'canceled',
                    'awaiting_payment',
                    'completed'
                  )
                THEN 1
                ELSE 0
              END
            ) AS upcoming_events
          FROM bookings
          WHERE LOWER(
            COALESCE(status, '')
          ) <> 'awaiting_payment'
            AND DATE(event_date) BETWEEN ? AND ?
        `, [monthlyRange.startKey, monthlyRange.endKey]),

      loadTrustedCollectionSummary({
        startBound:
          monthlyRange.startBound,

        endBoundExclusive:
          monthlyRange.endBoundExclusive
      }),

      loadTrustedCollectionBuckets({
        bucket:
          salesRange.period === "year"
            ? "month_number"
            : "day",

        startBound:
          salesRange.startBound,

        endBoundExclusive:
          salesRange.endBoundExclusive
      }),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM custom_item_requests
          WHERE LOWER(
            COALESCE(
              status,
              'pending'
            )
          ) IN
          (
            'pending',
            'new',
            'reviewed'
          )
        `),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM users
          WHERE role = 'customer'
        `),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM inventory
        `),

        dbQuery(`
          SELECT
            COALESCE(
              NULLIF(
                TRIM(event_type),
                ''
              ),
              'Others'
            ) AS label,

            COUNT(*) AS count

          FROM bookings

          WHERE LOWER(
            COALESCE(status, '')
          ) NOT IN
          (
            'awaiting_payment',
            'cancelled',
            'canceled'
          )

          AND DATE(event_date) BETWEEN ? AND ?

          GROUP BY COALESCE(
            NULLIF(
              TRIM(event_type),
              ''
            ),
            'Others'
          )

          ORDER BY
            count DESC,
            label ASC
        `, [monthlyRange.startKey, monthlyRange.endKey]),

        dbQuery(`
          SELECT
            id,
            booking_code,
            customer_name,
            event_type,
            package_name,
            payment_status,
            status,
            DATE_FORMAT(
              event_date,
              '%Y-%m-%d'
            ) AS event_date
          FROM bookings
          WHERE LOWER(
            COALESCE(status, '')
          ) <> 'awaiting_payment'
            AND DATE(event_date) BETWEEN ? AND ?
          ORDER BY
            event_date DESC,
            id DESC
          LIMIT 6
        `, [monthlyRange.startKey, monthlyRange.endKey]),

        dbQuery(`
          SELECT
            id,
            customer_name,
            item_name,
            message,
            status,
            DATE_FORMAT(
              created_at,
              '%Y-%m-%d %H:%i:%s'
            ) AS created_at
          FROM custom_item_requests
          ORDER BY
            created_at DESC,
            id DESC
          LIMIT 6
        `)
      ]);

      const dashboardFinancials = buildDashboardFinancialResponse({
        salesRange,
        monthlyRange,
        trustedSummary: monthlyRevenueSummary,
        trustedBuckets: dailySalesRows
      });

      const dashboard = {
        eventMonthLabel:
          monthlyRange.label,

        totalBookings:
          Number(
            bookingSummaryRows[0]
              ?.total_bookings || 0
          ),

        upcomingEvents:
          Number(
            bookingSummaryRows[0]
              ?.upcoming_events || 0
          ),

        ...dashboardFinancials,

        pendingRequests:
          Number(
            pendingRequestRows[0]
              ?.total || 0
          ),

        totalCustomers:
          Number(
            customerRows[0]
              ?.total || 0
          ),

        totalInventory:
          Number(
            inventoryRows[0]
              ?.total || 0
          ),

        bookingDistribution:
          (
            bookingDistributionRows ||
            []
          ).map((row) => ({
            label:
              row.label ||
              "Others",

            count:
              Number(
                row.count || 0
              )
          })),

        recentBookings:
          recentBookingRows || [],

        operationalTracking:
          operationalRows || []
      };

      return res.json(dashboard);
    } catch (error) {
      if (DEBUG) {
        console.error(
          "Admin dashboard query failed:",
          {
            code: error?.code,
            message:
              error?.message
          }
        );
      }

      return res
        .status(500)
        .json({
          message:
            "Unable to load the dashboard right now."
        });
    }
  }
);

module.exports = {
  adminDashboardRoutes,
  buildDashboardSalesRange,
  buildDashboardSalesSeries,
  buildDashboardFinancialResponse
};
