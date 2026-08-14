const express = require("express");

const { dbQuery } = require("../../../database/query");
const { requireBackOffice } = require("../../../middleware/auth");
const { logServerError } = require("../../../utils/shared/logger");
const { resolveAiRequestActor } = require("../../../services/ai/runtime/ai-request-attribution");

const {
  loadTrustedCollectionSummary,
  loadTrustedMonthlyCollectionSeries
} = require("../../../services/finance/trusted-collection-ledger");
const {
  loadTrustedMonthlyBookingSeries
} = require("../../../services/booking/trusted-booking-analytics");

const {
  loadBusinessInsightSettings
} = require("../../../services/ai/business-insights/business-insight-settings");

const {
  BUSINESS_SQL_UTC_OFFSET,
  BUSINESS_SQL_LOCAL_OFFSET,
  getBusinessDateKey,
  dateToMonthKey,
  dateToMonthLabel,
  addMonths,
  getMonthStart
} = require("../../../services/ai/business-insights/business-insight-periods");

const {
  createBusinessInsightForecasting
} = require("../../../services/ai/business-insights/business-insight-forecasting");

const {
  buildSeasonalContext
} = require("../../../services/ai/business-insights/business-insight-seasonality");

const {
  buildRevenueMomentumMetrics,
  buildBusinessHealthScore
} = require("../../../services/ai/business-insights/business-insight-health");

function createAdminBusinessInsightMainRoutes({
  aiEnabled,
  businessInsightsModel,
  aiBusinessInsightsLimiter,
  createAiCacheKey,
  readAiResponseCache,
  writeAiResponseCache,
  runAiSingleFlight,
  generateAiBusinessInsights,
  sanitizeBusinessInsightRisksForAi,
  saveBusinessInsightSnapshot
}) {
  const router = express.Router();

  
function toNumber(value) {
  const n = Number(value || 0);
  return Number.isNaN(n) ? 0 : n;
}

function formatInsightPeso(value) {
  return `₱${toNumber(value).toLocaleString(
    "en-PH",
    {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }
  )}`;
}

const {
  buildCompletedMonthlySeries,
  buildMonthlyForecast
} = createBusinessInsightForecasting({
  toNumber
});

async function handleAdminBusinessInsights(
  req,
  res,
  { generateAi = false } = {}
) {
  const insights = {
    analysisContractVersion: "2.0",
    summary: {},
    settingsUsed: null,
    businessHealth: null,
    revenueForecast: null,
    salesForecast: null,
    bookingDemandForecast: null,
    packageDemandForecast: null,
    nextMonthOutlook: null,
    currentMonthToDate: null,
    bestSellingItems: [],
    peakBookingMonths: [],
    topPackages: [],
    topShopProducts: [],
    serviceDemand: [],
    serviceCategoryDemand: [],
    eventTypeTrends: [],
    preferredEventDays: [],
    lowStockItems: [],
    risks: [],
    aiRisks: [],
    seasonalContext: [],
    monthlyRevenue: [],
    bookingTrends: [],
    recommendations: [],
    verifiedReviewRecommendations: [],
    aiSummary: "",
    aiInsights: [],
    aiRecommendations: [],

    ai: {
      mode: "not_generated",

      model:
        businessInsightsModel,

      generated_at: null,
      cached: false,
      usageLogId: null,
      analysis_available: false
    }
  };


try {
    const insightSettings =
      await loadBusinessInsightSettings();

    const businessToday =
      getBusinessDateKey(
        new Date(),
        insightSettings.localTimezone
      );

    const [collectionYear, collectionMonth] =
      businessToday.split("-").map(Number);
    const collectionMonthLastDay =
      new Date(collectionYear, collectionMonth, 0).getDate();
    const currentCollectionMonthRange = {
      startBound: `${businessToday.slice(0, 7)}-01 00:00:00`,
      endBound: `${businessToday.slice(0, 7)}-${String(collectionMonthLastDay).padStart(2, "0")} 23:59:59`
    };

    const seasonalOccasionRows =
    await dbQuery(`
      SELECT
        id,
        occasion_code,
        occasion_name,
        occasion_type,
        start_month,
        start_day,
        end_month,
        end_day,
        preparation_lead_days,
        applicable_event_types_json,
        notes,
        priority,
        is_active
      FROM business_seasonal_occasions
      WHERE is_active = 1
      ORDER BY
        priority DESC,
        occasion_name ASC
    `);

  const bookingSummaryRows = await dbQuery(`
      SELECT
        COUNT(*) AS total_bookings,
        SUM(CASE WHEN LOWER(status) = 'pending' THEN 1 ELSE 0 END) AS pending_bookings,
        SUM(CASE WHEN LOWER(status) = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_bookings,
        SUM(CASE WHEN LOWER(status) = 'completed' THEN 1 ELSE 0 END) AS completed_bookings,
        SUM(CASE WHEN LOWER(status) = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_bookings
      FROM bookings
      WHERE status <> 'awaiting_payment'
    `);

    const revenueSummary =
      await loadTrustedCollectionSummary();

    const topPackageRows = await dbQuery(`
      SELECT
        p.id AS package_id,
        p.name AS package_name,
        COUNT(DISTINCT b.id) AS booking_count,

        COALESCE(
          SUM(
            COALESCE(
              booking_collections.collected_revenue,
              0
            )
          ),
          0
        ) AS attributed_revenue

      FROM packages p

      LEFT JOIN bookings b
        ON (
          b.package_id = p.id

          OR LOWER(TRIM(b.package_name)) =
            LOWER(TRIM(p.name))

          OR LOWER(
            TRIM(
              SUBSTRING_INDEX(
                b.package_name,
                ' x',
                1
              )
            )
          ) = LOWER(TRIM(p.name))
        )

        AND LOWER(
          COALESCE(b.status, '')
        ) NOT IN (
          'awaiting_payment',
          'cancelled',
          'canceled'
        )

      LEFT JOIN (
        SELECT
          booking_id,

          COALESCE(
            SUM(amount),
            0
          ) AS collected_revenue

        FROM transactions

        WHERE booking_id IS NOT NULL

          AND LOWER(
            COALESCE(status, '')
          ) IN (
            'paid',
            'partial'
          )

        GROUP BY booking_id
      ) booking_collections
        ON booking_collections.booking_id =
          b.id

      WHERE TRIM(p.name) <> ''

      GROUP BY
        p.id,
        p.name

      HAVING booking_count > 0

      ORDER BY
        booking_count DESC,
        attributed_revenue DESC,
        package_name ASC

      LIMIT 5
    `);

      const inventoryRows = await dbQuery(`
        SELECT
          id,
          item_name,
          quantity,
          price,
          item_type,
          status
        FROM inventory
        WHERE LOWER(
          COALESCE(status, 'active')
        ) NOT IN (
          'inactive',
          'deleted',
          'archived'
        )
        ORDER BY quantity ASC, item_name ASC
      `);

    const monthlyRevenueRows =
      await loadTrustedMonthlyCollectionSeries();

    const bookingTrendRows = await loadTrustedMonthlyBookingSeries();

    const salesItemRows = await dbQuery(`
      SELECT
        soi.inventory_id,

        COALESCE(
          MAX(
            NULLIF(
              TRIM(i.item_name),
              ''
            )
          ),

          MAX(
            NULLIF(
              TRIM(soi.item_name),
              ''
            )
          ),

          'Unnamed Product'
        ) AS item_name,

        COUNT(
          DISTINCT soi.order_id
        ) AS order_count,

        COALESCE(
          SUM(soi.qty),
          0
        ) AS units_sold,

        COALESCE(
          SUM(
            soi.qty *
            soi.unit_price
          ),
          0
        ) AS sales_revenue

      FROM sales_order_items soi

      INNER JOIN sales_orders so
        ON soi.order_id = so.id

      LEFT JOIN inventory i
        ON i.id = soi.inventory_id

      WHERE LOWER(
        COALESCE(
          so.payment_status,
          ''
        )
      ) = 'paid'

        AND LOWER(
          COALESCE(
            so.status,
            ''
          )
        ) NOT IN (
          'awaiting_payment',
          'cancelled',
          'canceled'
        )

      GROUP BY soi.inventory_id

      HAVING units_sold > 0

      ORDER BY
        units_sold DESC,
        sales_revenue DESC,
        item_name ASC

      LIMIT 5
    `);

    const currentMonthRevenueSummary =
      await loadTrustedCollectionSummary(
        currentCollectionMonthRange
      );

      const upcomingEventRows =
        await dbQuery(
          `SELECT
            COUNT(*) AS upcoming_events

          FROM bookings

          WHERE LOWER(status) NOT IN (
            'awaiting_payment',
            'cancelled',
            'completed'
          )

            AND event_date >= ?`,
          [businessToday]
        );

    const pendingInquiryRows = await dbQuery(`
      SELECT COUNT(*) AS pending_inquiries
      FROM custom_item_requests
      WHERE LOWER(status) = 'pending'
    `);

      const serviceDemandRows = await dbQuery(`
        SELECT
          bss.service_id,

          COALESCE(
            MAX(NULLIF(TRIM(s.service_name), '')),
            MAX(NULLIF(TRIM(bss.service_name_snapshot), '')),
            'Unlisted Service'
          ) AS service_name,

          COALESCE(
            MAX(NULLIF(TRIM(s.category), '')),
            MAX(NULLIF(TRIM(bss.category_snapshot), '')),
            ''
          ) AS category,

          'service' AS item_type,

          COUNT(
            DISTINCT bss.booking_id
          ) AS booking_count,

          COALESCE(
            SUM(bss.quantity),
            0
          ) AS total_quantity,

          COALESCE(
            SUM(
              CASE
                WHEN bss.data_quality IN (
                  'verified_snapshot',
                  'manual_correction'
                )
                THEN COALESCE(
                  bss.total_value,
                  0
                )
                ELSE 0
              END
            ),
            0
          ) AS attributed_revenue

        FROM booking_service_selections bss

        INNER JOIN bookings b
          ON b.id = bss.booking_id

        LEFT JOIN services s
          ON s.id = bss.service_id

        WHERE LOWER(
          COALESCE(b.status, '')
        ) NOT IN (
          'awaiting_payment',
          'cancelled',
          'canceled'
        )

        GROUP BY bss.service_id

        ORDER BY
          booking_count DESC,
          total_quantity DESC,
          attributed_revenue DESC,
          service_name ASC

        LIMIT 12
      `);

    const eventTypeRows = await dbQuery(`
      SELECT
        COALESCE(NULLIF(TRIM(event_type), ''), 'Unspecified') AS event_type,
        COUNT(*) AS total_bookings
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
      GROUP BY COALESCE(NULLIF(TRIM(event_type), ''), 'Unspecified')
      ORDER BY total_bookings DESC
      LIMIT 8
    `);

    const weekdayRows = await dbQuery(`
      SELECT
        DAYNAME(event_date) AS weekday_name,
        DAYOFWEEK(event_date) AS weekday_number,
        COUNT(*) AS total_bookings
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
        AND event_date IS NOT NULL
      GROUP BY DAYNAME(event_date), DAYOFWEEK(event_date)
      ORDER BY weekday_number
    `);

    const repeatBookingRows = await dbQuery(`
      SELECT COUNT(*) AS repeat_customers
      FROM (
        SELECT customer_id
        FROM bookings
        WHERE customer_id IS NOT NULL
          AND LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
        GROUP BY customer_id
        HAVING COUNT(*) > 1
      ) repeaters
    `);

  const leadTimeRows = await dbQuery(`
    SELECT
      AVG(
        DATEDIFF(
          event_date,

          DATE(
            CONVERT_TZ(
              created_at,
              '${BUSINESS_SQL_UTC_OFFSET}',
              '${BUSINESS_SQL_LOCAL_OFFSET}'
            )
          )
        )
      ) AS avg_lead_days

    FROM bookings

    WHERE event_date IS NOT NULL
      AND created_at IS NOT NULL

      AND DATEDIFF(
        event_date,

        DATE(
          CONVERT_TZ(
            created_at,
            '${BUSINESS_SQL_UTC_OFFSET}',
            '${BUSINESS_SQL_LOCAL_OFFSET}'
          )
        )
      ) >= 0

      AND LOWER(
        COALESCE(status, '')
      ) NOT IN (
        'awaiting_payment',
        'cancelled',
        'canceled'
      )
    `);

    const paymentRiskDetailRows = await dbQuery(
      `SELECT
        id AS booking_id,
        booking_code,
        customer_name,
        event_date,
        status AS booking_status,
        payment_status,
        subtotal,
        amount_paid,

        GREATEST(
          COALESCE(
            balance,
            subtotal - COALESCE(amount_paid, 0),
            0
          ),
          subtotal - COALESCE(amount_paid, 0),
          0
        ) AS outstanding_balance,

      DATEDIFF(
        event_date,
        ?
      ) AS days_remaining

      FROM bookings

      WHERE LOWER(status) IN (
        'pending',
        'confirmed'
      )

        AND LOWER(
          COALESCE(payment_status, '')
        ) NOT IN (
          'paid',
          'fully_paid'
        )

      AND event_date BETWEEN
        ?
        AND DATE_ADD(
          ?,
          INTERVAL ? DAY
        )

        AND GREATEST(
          COALESCE(
            balance,
            subtotal - COALESCE(amount_paid, 0),
            0
          ),
          subtotal - COALESCE(amount_paid, 0),
          0
        ) > 0

      ORDER BY
        days_remaining ASC,
        outstanding_balance DESC,
        booking_id ASC

      LIMIT 50`,
      [

      businessToday,
      businessToday,
      businessToday,

      insightSettings
        .paymentRiskWindowDays

      ]
    );

    const bookingSummary = bookingSummaryRows[0] || {};
    const paidRevenue = toNumber(revenueSummary.total);
    const monthlyRevenueTotal = toNumber(currentMonthRevenueSummary.total);
    const upcomingEvents = toNumber(upcomingEventRows[0]?.upcoming_events);
    const pendingInquiries = toNumber(pendingInquiryRows[0]?.pending_inquiries);

    const totalBookings = toNumber(bookingSummary.total_bookings);
    const pendingBookings = toNumber(bookingSummary.pending_bookings);
    const confirmedBookings = toNumber(bookingSummary.confirmed_bookings);
    const completedBookings = toNumber(bookingSummary.completed_bookings);
    const cancelledBookings = toNumber(bookingSummary.cancelled_bookings);

    const topPackages =
      (topPackageRows || []).map(row => {
        const bookingCount =
          toNumber(row.booking_count);

        const attributedRevenue =
          toNumber(
            row.attributed_revenue
          );

        return {
          package_id:
            toNumber(row.package_id),

          package_name:
            String(
              row.package_name ||
              "Unnamed Package"
            ).trim(),

          booking_count:
            bookingCount,

          attributed_revenue:
            attributedRevenue,

          average_revenue_per_booking:
            bookingCount > 0
              ? Number(
                  (
                    attributedRevenue /
                    bookingCount
                  ).toFixed(2)
                )
              : 0,

          // Temporary compatibility aliases.
          total_orders:
            bookingCount,

          total_sales:
            attributedRevenue
        };
      });

    const lowStockThreshold =
      insightSettings
        .defaultLowStockThreshold;

    const criticalStockThreshold =
      Math.max(
        1,
        Math.floor(
          lowStockThreshold / 2
        )
      );

    const lowStockItems = (
      inventoryRows || []
    )
      .filter(
        item =>
          toNumber(item.quantity) <=
          lowStockThreshold
      )
      .map(item => {
        const quantity =
          toNumber(item.quantity);

       return {
        id: item.id,
        item_name: item.item_name,
        quantity,
        price: toNumber(item.price),

        item_type: String(
          item.item_type || ""
        ).trim().toLowerCase(),

        status: String(
          item.status || "active"
        ).trim().toLowerCase(),

        stock_level:
            quantity === 0
              ? "out_of_stock"
              : quantity <=
                criticalStockThreshold
              ? "critical"
              : "low"
        };
      });

    const [businessYear, businessMonth, businessDay] =
      businessToday.split("-").map(Number);

    // Use the configured Asia/Manila business date even if the Node process
    // itself is hosted in another system timezone.
    const now = new Date(
      businessYear,
      businessMonth - 1,
      businessDay
    );

    const currentMonthStart =
      getMonthStart(now);

    // Because the current month is incomplete,
    // forecasts begin next month.
    const forecastStartMonth = addMonths(
      currentMonthStart,
      1
    );

    const rawMonthlyRevenue = (
      monthlyRevenueRows || []
    ).map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,
      revenue: toNumber(row.revenue)
    }));

    const rawBookingTrends = (
      bookingTrendRows || []
    ).map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,

      total_bookings: toNumber(
        row.total_bookings
      )
    }));

    // Completed months only.
    // Missing months are filled with zero.
    const monthlyRevenue =
      buildCompletedMonthlySeries(
        rawMonthlyRevenue,
        "revenue",
        now
      ).slice(
        -insightSettings
          .analysisHistoryMonths
      );

    const bookingTrends =
      buildCompletedMonthlySeries(
        rawBookingTrends,
        "total_bookings",
        now
      ).slice(
        -insightSettings
          .analysisHistoryMonths
      );

    // Current month remains visible separately,
    // but it is not used as a completed month.
    const currentMonthToDate = {
      month_key:
        dateToMonthKey(currentMonthStart),

      month_label:
        dateToMonthLabel(currentMonthStart),

      revenue:
        monthlyRevenueTotal,

      is_partial: true
    };

    const revenueForecast =
      buildMonthlyForecast(
        monthlyRevenue,
        "revenue",
        "forecast_revenue",

        insightSettings
          .forecastHorizonMonths,

        forecastStartMonth,

        insightSettings
          .minimumForecastHistoryMonths
      );

    const bookingDemandForecast =
      buildMonthlyForecast(
        bookingTrends,
        "total_bookings",
        "forecast_bookings",

        insightSettings
          .forecastHorizonMonths,

        forecastStartMonth,

        insightSettings
          .minimumForecastHistoryMonths
      );

    const revenueNextMonth =
      revenueForecast.points?.[0] || null;

    const bookingNextMonth =
      bookingDemandForecast.points?.[0] || null;

    const nextMonthSource =
      bookingNextMonth || revenueNextMonth;

    const nextMonthOutlook = nextMonthSource
      ? {
          monthKey:
            nextMonthSource.monthKey ||
            nextMonthSource.month_key,

          monthLabel:
            nextMonthSource.monthLabel ||
            nextMonthSource.month_label,

          bookings: bookingNextMonth
            ? {
                expected: bookingNextMonth.expected,
                lowerEstimate:
                  bookingNextMonth.lowerEstimate,
                upperEstimate:
                  bookingNextMonth.upperEstimate
              }
            : null,

          revenue: revenueNextMonth
            ? {
                expected: revenueNextMonth.expected,
                lowerEstimate:
                  revenueNextMonth.lowerEstimate,
                upperEstimate:
                  revenueNextMonth.upperEstimate
              }
            : null
        }
      : null;

              /*
        * Build the forecast-month list
        * independently of model success so
        * seasonal context remains available
        * even when forecasting has limited
        * training data.
        */
        const seasonalForecastMonths =
          Array.from(
            {
              length:
                insightSettings
                  .forecastHorizonMonths
            },

            (_, index) => {
              const forecastDate =
                addMonths(
                  forecastStartMonth,
                  index
                );

              return {
                month_key:
                  dateToMonthKey(
                    forecastDate
                  ),

                month_label:
                  dateToMonthLabel(
                    forecastDate
                  )
              };
            }
          );

        const seasonalContext =
          buildSeasonalContext(
            seasonalOccasionRows,
            seasonalForecastMonths
          );

    const topShopProducts =
      (salesItemRows || []).map(row => {
        const unitsSold =
          toNumber(row.units_sold);

        const orderCount =
          toNumber(row.order_count);

        const salesRevenue =
          toNumber(row.sales_revenue);

        return {
          inventory_id:
            toNumber(row.inventory_id),

          item_name:
            String(
              row.item_name ||
              "Unnamed Product"
            ).trim(),

          units_sold:
            unitsSold,

          order_count:
            orderCount,

          sales_revenue:
            salesRevenue,

          average_revenue_per_order:
            orderCount > 0
              ? Number(
                  (
                    salesRevenue /
                    orderCount
                  ).toFixed(2)
                )
              : 0
        };
      });

    /*
    * Temporary compatibility alias for
    * older clients. This now contains
    * shop products only and must not be
    * compared with package bookings.
    */
    const bestSellingItems =
      topShopProducts.map(product => ({
        name:
          product.item_name,

        type:
          "sales_item",

        total_orders:
          product.units_sold,

        total_sales:
          product.sales_revenue
      }));

    const serviceDemand = (serviceDemandRows || []).map(row => ({
      service_name: String(row.service_name || "Unlisted Service").trim(),
      category: String(row.category || "").trim(),
      item_type: String(row.item_type || "").trim(),
      booking_count: toNumber(row.booking_count),
      total_quantity: toNumber(row.total_quantity),
      attributed_revenue: toNumber(row.attributed_revenue)
    }));

    const serviceCategoryDemand = Array.from(
      serviceDemand.reduce((categories, service) => {
        const category = service.category || "Uncategorized";
        const current = categories.get(category) || {
          category,
          service_count: 0,
          booking_occurrences: 0,
          total_quantity: 0,
          attributed_revenue: 0
        };

        current.service_count += 1;
        current.booking_occurrences += service.booking_count;
        current.total_quantity += service.total_quantity;
        current.attributed_revenue += service.attributed_revenue;
        categories.set(category, current);
        return categories;
      }, new Map()).values()
    ).sort(
      (left, right) =>
        right.booking_occurrences - left.booking_occurrences ||
        right.total_quantity - left.total_quantity
    );

    const eventTypeTrends = (eventTypeRows || []).map(row => ({
      event_type: String(row.event_type || "Unspecified").trim(),
      total_bookings: toNumber(row.total_bookings)
    }));

    const preferredEventDays = (weekdayRows || []).map(row => ({
      weekday_name: row.weekday_name || "Unspecified",
      weekday_number: toNumber(row.weekday_number),
      total_bookings: toNumber(row.total_bookings)
    }));

    const repeatCustomers = toNumber(repeatBookingRows[0]?.repeat_customers);
    const averageLeadTimeDays = Math.round(toNumber(leadTimeRows[0]?.avg_lead_days));
    const delayedPayments =
    Array.isArray(paymentRiskDetailRows)
      ? paymentRiskDetailRows.length
      : 0;

 

    const cancellationRatePercent =
      totalBookings > 0
        ? Number(
            (
              (
                cancelledBookings /
                totalBookings
              ) *
              100
            ).toFixed(1)
          )
        : 0;

    const revenueMomentum =
      buildRevenueMomentumMetrics(
        monthlyRevenue
      );

    const highPaymentRiskDays = Math.min(
      insightSettings.paymentRiskWindowDays,

      Math.max(
        insightSettings.paymentCriticalDays + 1,
        7
      )
    );

    const structuredRisks = [];
    // ------------------------------------------------
    // PAYMENT RISKS
    // -------------------------------------------------
    for (
      const row of
      paymentRiskDetailRows || []
    ) {
      const bookingId =
        toNumber(row.booking_id);

      const bookingCode = String(
        row.booking_code ||
        `Booking #${bookingId}`
      ).trim();

      const daysRemaining = Math.max(
        0,
        toNumber(row.days_remaining)
      );

      const outstandingBalance = Number(
        toNumber(
          row.outstanding_balance
        ).toFixed(2)
      );

      const severity =
        daysRemaining <=
        insightSettings.paymentCriticalDays
          ? "critical"
          : daysRemaining <=
            highPaymentRiskDays
          ? "high"
          : "medium";

      const dueLabel =
        daysRemaining === 0
          ? "today"
          : daysRemaining === 1
          ? "in 1 day"
          : `in ${daysRemaining} days`;

      structuredRisks.push({
        id:
          `payment-booking-${bookingId}`,

        category:
          "payment",

        severity,

        title:
          severity === "critical"
            ? "Payment deadline is critical"
            : "Outstanding booking payment",

        message:
          `${bookingCode} has an outstanding ` +
          `balance of ₱${outstandingBalance.toFixed(2)} ` +
          `and its event is ${dueLabel}.`,

        affectedCount: 1,

        evidence: {
          bookingId,
          bookingCode,

          customerName: String(
            row.customer_name || ""
          ).trim(),

          eventDate:
            row.event_date,

          bookingStatus: String(
            row.booking_status || ""
          )
            .trim()
            .toLowerCase(),

          paymentStatus: String(
            row.payment_status || ""
          )
            .trim()
            .toLowerCase(),

          outstandingBalance,
          daysRemaining
        },

        targetPage:
          "bookings",

        targetFilter:
          "pending-payment"
      });
    }


    // -------------------------------------------------
    // INVENTORY RISKS
    // -------------------------------------------------
    for (const item of lowStockItems) {
      const severity =
        item.stock_level ===
        "out_of_stock"
          ? "critical"
          : item.stock_level ===
            "critical"
          ? "high"
          : "medium";

      const isShopProduct = [
        "sale",
        "for_sale",
        "shop",
        "product"
      ].includes(item.item_type);

      structuredRisks.push({
        id:
          `inventory-${item.id}`,

        category:
          "inventory",

        severity,

        title:
          item.stock_level ===
          "out_of_stock"
            ? "Item is out of stock"
            : item.stock_level ===
              "critical"
            ? "Item stock is critical"
            : "Item stock is low",

        message:
          `${item.item_name} has ` +
          `${item.quantity} unit(s) remaining.`,

        affectedCount: 1,

        evidence: {
          inventoryId:
            toNumber(item.id),

          itemName:
            item.item_name,

          itemType:
            item.item_type,

          quantity:
            item.quantity,

          stockLevel:
            item.stock_level,

          lowStockThreshold,
          criticalStockThreshold
        },

        targetPage:
          isShopProduct
            ? "shop-items"
            : "inventory",

        targetFilter:
          item.stock_level
      });
    }


    // -------------------------------------------------
    // PENDING-BOOKING OPERATIONAL RISK
    // -------------------------------------------------
    if (
      pendingBookings >=
      insightSettings
        .pendingBookingWarningCount
    ) {
      structuredRisks.push({
        id:
          "operations-pending-bookings",

        category:
          "operations",

        severity:
          pendingBookings >=
          (
            insightSettings
              .pendingBookingWarningCount *
            2
          )
            ? "critical"
            : "high",

        title:
          "Pending booking workload is high",

        message:
          `${pendingBookings} booking(s) are ` +
          `pending, meeting the configured ` +
          `warning threshold of ` +
          `${insightSettings.pendingBookingWarningCount}.`,

        affectedCount:
          pendingBookings,

        evidence: {
          pendingBookings,

          warningThreshold:
            insightSettings
              .pendingBookingWarningCount
        },

        targetPage:
          "bookings",

        targetFilter:
          "pending"
      });
    }


    // -------------------------------------------------
    // CANCELLATION-RATE RISK
    // -------------------------------------------------
    if (
      cancellationRatePercent >=
      insightSettings
        .cancellationWarningPercent
    ) {
      structuredRisks.push({
        id:
          "operations-cancellation-rate",

        category:
          "operations",

        severity:
          cancellationRatePercent >=
          Math.min(
            100,

            insightSettings
              .cancellationWarningPercent *
            1.5
          )
            ? "critical"
            : "high",

        title:
          "Cancellation rate needs review",

        message:
          `The cancellation rate is ` +
          `${cancellationRatePercent.toFixed(1)}%, ` +
          `meeting the configured warning ` +
          `threshold of ` +
          `${insightSettings.cancellationWarningPercent.toFixed(1)}%.`,

        affectedCount:
          cancelledBookings,

        evidence: {
          totalBookings,
          cancelledBookings,
          cancellationRatePercent,

          warningThresholdPercent:
            insightSettings
              .cancellationWarningPercent
        },

        targetPage:
          "bookings",

        targetFilter:
          "cancelled"
      });
    }


       // -------------------------------------------------
    // SUSTAINED REVENUE-MOMENTUM RISK
    // -------------------------------------------------
    if (
      revenueMomentum.hasComparableWindows &&
      revenueMomentum
        .rollingRevenueDropPercent >=
        insightSettings
          .revenueDropWarningPercent
    ) {
      const declinePercent =
        revenueMomentum
          .rollingRevenueDropPercent;

      const recentZeroRevenueMonths =
        revenueMomentum
          .recentZeroRevenueMonths;

      structuredRisks.push({
        id:
          "operations-sustained-revenue-decline",

        category:
          "revenue",

        severity:
          declinePercent >=
            (
              insightSettings
                .revenueDropWarningPercent *
              2
            ) ||
          recentZeroRevenueMonths >= 2
            ? "critical"
            : "high",

        title:
          "Sustained revenue decline",

        message:
          `The latest three-month average ` +
          `collected revenue is ` +
          `${declinePercent.toFixed(1)}% ` +
          `below the preceding three-month ` +
          `average.`,

        affectedCount: 1,

        evidence: {
          previousPeriodMonths:
            revenueMomentum
              .previousRevenueWindow
              .map(
                item =>
                  item.monthLabel
              ),

          recentPeriodMonths:
            revenueMomentum
              .recentRevenueWindow
              .map(
                item =>
                  item.monthLabel
              ),

          previousAverage:
            revenueMomentum
              .previousRevenueAverage,

          recentAverage:
            revenueMomentum
              .recentRevenueAverage,

          declinePercent,

          recentZeroRevenueMonths,

          warningThresholdPercent:
            insightSettings
              .revenueDropWarningPercent
        },

        targetPage:
          "transactions",

        targetFilter:
          "monthly-revenue"
      });
    }

    // -------------------------------------------------
    // SORT RISKS BY SEVERITY
    // -------------------------------------------------
    const riskSeverityOrder = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3
    };

    structuredRisks.sort((a, b) => {
      const severityDifference =
        (
          riskSeverityOrder[
            a.severity
          ] ?? 99
        ) -
        (
          riskSeverityOrder[
            b.severity
          ] ?? 99
        );

      if (severityDifference !== 0) {
        return severityDifference;
      }

      return String(a.id).localeCompare(
        String(b.id)
      );
    });


    // -------------------------------------------------
    // PEAK BOOKING MONTHS
    // -------------------------------------------------
    const peakBookingMonths = [
      ...bookingTrends
    ]
      .sort(
        (a, b) =>
          b.total_bookings -
          a.total_bookings
      )
      .slice(0, 5);


    // -------------------------------------------------
    // DETERMINISTIC RECOMMENDATIONS
    // -------------------------------------------------
    const metricRecommendations = [];

    if (
      pendingBookings >=
      insightSettings
        .pendingBookingWarningCount
    ) {
      metricRecommendations.push({
        type:
          "operations",

        title:
          "High pending bookings",

        message:
          `You currently have ` +
          `${pendingBookings} pending bookings. ` +
          `Consider reviewing them immediately ` +
          `to avoid delays.`
      });
    }

    if (topPackages.length > 0) {
      const topPackage =
        topPackages[0];

      metricRecommendations.push({
        type:
          "package_performance",

        title:
          "Top package performance",

        message:
          `${topPackage.package_name} is ` +
          `currently the most-booked package ` +
          `with ${topPackage.booking_count} ` +
          `booking(s) and ${formatInsightPeso(
            topPackage.attributed_revenue
          )} in collected revenue attributed ` +
          `to those bookings.`
      });
    }

    if (topShopProducts.length > 0) {
      const topProduct =
        topShopProducts[0];

      metricRecommendations.push({
        type:
          "shop_product_performance",

        title:
          "Top shop-product performance",

        message:
          `${topProduct.item_name} is the ` +
          `highest-volume shop product with ` +
          `${topProduct.units_sold} unit(s) sold ` +
          `across ${topProduct.order_count} ` +
          `paid order(s), generating ` +
          `${formatInsightPeso(
            topProduct.sales_revenue
          )}.`
      });
    }

    if (peakBookingMonths.length > 0) {
      metricRecommendations.push({
        type:
          "peak_booking_months",

        title:
          "Peak booking month detected",

        message:
          `${peakBookingMonths[0].month_label} ` +
          `has the highest booking volume with ` +
          `${peakBookingMonths[0].total_bookings} ` +
          `booking(s).`
      });
    }

    if (
      lowStockItems.some(
        item =>
          item.stock_level ===
          "out_of_stock"
      )
    ) {
      metricRecommendations.push({
        type:
          "inventory",

        title:
          "Out-of-stock items detected",

        message:
          "Some inventory items are already " +
          "out of stock. Restock soon to avoid " +
          "affecting bookings or sales."
      });
    }

     if (
      revenueMomentum.hasComparableWindows &&
      revenueMomentum
        .rollingRevenueDropPercent >=
        insightSettings
          .revenueDropWarningPercent
    ) {
      metricRecommendations.push({
        type:
          "revenue_review",

        title:
          "Review recent revenue collections",

        message:
          "Review the Transactions page for " +
          "the latest six completed months, " +
          "focusing on collection timing, " +
          "remaining balances, and missing or " +
          "delayed payment records. Manual " +
          "review is required."
      });
    }

    const businessHealth =
      buildBusinessHealthScore({
        totalBookings,
        pendingBookings,
        completedBookings,
        cancelledBookings,
        monthlyRevenue,
        lowStockItems,
        structuredRisks,
        insightSettings
      });

    if (businessHealth.score < 75) {
      const weakestComponent =
        [...businessHealth.components]
          .sort(
            (a, b) =>
              a.score / a.maximum -
              b.score / b.maximum
          )[0];

      metricRecommendations.unshift({
        type:
          "business_health",

        title:
          "Business health needs review",

        message:
          `The deterministic business health score is ` +
          `${businessHealth.score}/100 ` +
          `(${businessHealth.status}). ` +
          `${weakestComponent?.label || "The weakest component"} ` +
          `should be reviewed first. ` +
          `No operational record was changed.`
      });
    }
    insights.settingsUsed = {
  methodologyVersion:
    insightSettings
      .methodologyVersion,

  localTimezone:
    insightSettings
      .localTimezone,

  analysisHistoryMonths:
    insightSettings
      .analysisHistoryMonths,

  forecastHorizonMonths:
    insightSettings
      .forecastHorizonMonths,

  minimumForecastHistoryMonths:
    insightSettings
      .minimumForecastHistoryMonths,

  paymentRiskWindowDays:
    insightSettings
      .paymentRiskWindowDays,

  paymentCriticalDays:
    insightSettings
      .paymentCriticalDays,

  pendingBookingWarningCount:
    insightSettings
      .pendingBookingWarningCount,

  cancellationWarningPercent:
    insightSettings
      .cancellationWarningPercent,

  revenueDropWarningPercent:
    insightSettings
      .revenueDropWarningPercent,

    defaultLowStockThreshold:
      insightSettings
        .defaultLowStockThreshold,
    cacheRetentionDays:
      insightSettings
        .cacheRetentionDays,

    usageLogRetentionDays:
      insightSettings
        .usageLogRetentionDays,

    healthScoreWeights:
      insightSettings
        .healthScoreWeights,

    source:
    insightSettings.source
};
    insights.summary = {
      totalBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      cancelledBookings,
      paidRevenue,

      monthlyRevenue:
        monthlyRevenueTotal,

      monthlyRevenuePeriod:
        currentMonthToDate.month_label,

      monthlyRevenueIsMonthToDate:
        true,

      upcomingEvents,
      pendingInquiries,
      averageRevenuePerBooking:
        totalBookings > 0
          ? Number((paidRevenue / totalBookings).toFixed(2))
          : 0,
      cancellationRate:
        totalBookings > 0
          ? Number(((cancelledBookings / totalBookings) * 100).toFixed(1))
          : 0,
      repeatCustomers,
      averageLeadTimeDays,
      delayedPayments,
      mostBookedService: serviceDemand[0]?.service_name || "",
      mostBookedPackage:
        topPackages[0]?.package_name || "",

      businessHealthScore:
        businessHealth.score,

      businessHealthStatus:
        businessHealth.status
    };

    insights.revenueForecast =
      revenueForecast;

    // Compatibility alias for older clients and saved snapshots.
    insights.salesForecast =
      revenueForecast;

    insights.bookingDemandForecast =
      bookingDemandForecast;

    // Temporary compatibility alias.
    // Remove this only after every frontend
    // reference has been updated.
    insights.packageDemandForecast =
      bookingDemandForecast;

    insights.nextMonthOutlook =
      nextMonthOutlook;

    insights.currentMonthToDate =
      currentMonthToDate;

    insights.businessHealth =
      businessHealth;

    insights.bestSellingItems =
      bestSellingItems;
    insights.peakBookingMonths = peakBookingMonths;
    insights.topPackages =
      topPackages;

    insights.topShopProducts =
      topShopProducts;

    insights.lowStockItems =
      lowStockItems;

    insights.risks =
      structuredRisks.slice(0, 50);

    insights.seasonalContext =
      seasonalContext;

    insights.monthlyRevenue =
      monthlyRevenue;
    insights.bookingTrends = bookingTrends;
    insights.serviceDemand = serviceDemand;
    insights.serviceCategoryDemand =
      serviceCategoryDemand;
    insights.eventTypeTrends = eventTypeTrends;
    insights.preferredEventDays = preferredEventDays;
    // These deterministic items are retained as verified review inputs, not
    // presented as AI recommendations or used as the primary intelligence.
    insights.recommendations = [];
    insights.verifiedReviewRecommendations =
      metricRecommendations;

    const aiPayload = {
      analysisContractVersion: "2.0",

      settingsUsed:
        insights.settingsUsed,

      summary:
        insights.summary,

      businessHealth:
        insights.businessHealth,

      revenueForecast:
        insights.revenueForecast,

      bookingDemandForecast:
        insights.bookingDemandForecast,

      nextMonthOutlook:
        insights.nextMonthOutlook,

      currentMonthToDate:
        insights.currentMonthToDate,

      peakBookingMonths:
        insights.peakBookingMonths,

      topPackages:
        insights.topPackages,

      topShopProducts:
        insights.topShopProducts,

      serviceDemand:
        insights.serviceDemand.slice(0, 12),

      serviceCategoryDemand:
        insights.serviceCategoryDemand.slice(0, 12),

      eventTypeTrends:
        insights.eventTypeTrends.slice(0, 12),

      preferredEventDays:
        insights.preferredEventDays.slice(0, 7),

      customerSignals: [
        {
          key: "repeatCustomers",
          value: repeatCustomers
        },
        {
          key: "averageLeadTimeDays",
          value: averageLeadTimeDays
        }
      ],

      paymentSignals: [
        {
          key: "delayedPayments",
          value: delayedPayments
        }
      ],

      lowStockItems:
        insights.lowStockItems,

      risks:
        sanitizeBusinessInsightRisksForAi(
          insights.risks
        ),

      seasonalContext:
        seasonalContext.slice(
          0,
          24
        ),

      monthlyRevenue:
        insights.monthlyRevenue.slice(
          -insightSettings
            .analysisHistoryMonths
        ),

      bookingTrends:
        insights.bookingTrends.slice(
          -insightSettings
            .analysisHistoryMonths
        ),

      datasetHints: {
        monthlyRevenueRecords:
          insights.monthlyRevenue.length,

        bookingTrendRecords:
          insights.bookingTrends.length,

        revenueForecastReliability:
          insights.revenueForecast
            ?.reliability?.label ||
          "Lower reliability",

        bookingDemandForecastReliability:
          insights.bookingDemandForecast
            ?.reliability?.label ||
          "Lower reliability",

        currentMonthRevenueIsPartial:
          true,

        topPackagesCount:
          insights.topPackages.length,

        topShopProductsCount:
          insights.topShopProducts.length,

        serviceDemandCount:
          insights.serviceDemand.length,

        serviceCategoryDemandCount:
          insights.serviceCategoryDemand.length,

        riskCount:
          insights.risks.length,

        criticalRiskCount:
          insights.risks.filter(
            risk =>
              risk.severity === "critical"
          ).length,
        seasonalContextCount:
          seasonalContext.length,

        businessHealthScore:
          insights.businessHealth?.score ??
          null,

        businessHealthStatus:
          insights.businessHealth?.status ||
          "",

        peakBookingMonthsCount:
          insights.peakBookingMonths.length
      },

      verifiedReviewRecommendations:
        metricRecommendations.slice(0, 15)
    };

    const aiModel =
      businessInsightsModel;

    const aiCacheKey =
      createAiCacheKey(
        "ai_business_insights",
        aiModel,
        aiPayload
      );

    function applyAiBusinessResult(
      aiResult,
      {
        cached = false,
        generatedAt = null,
        usageLogId = null
      } = {}
    ) {
      insights.aiSummary =
        String(
          aiResult?.executive_summary ||
          aiResult?.summary ||
          ""
        ).trim();

      insights.aiInsights =
        Array.isArray(
          aiResult?.findings
        )
          ? aiResult.findings
          : Array.isArray(aiResult?.insights)
            ? aiResult.insights
            : [];

      insights.aiRisks =
        Array.isArray(aiResult?.risks)
          ? aiResult.risks
          : [];

      insights.aiRecommendations =
        Array.isArray(
          aiResult?.recommendations
        )
          ? aiResult.recommendations
          : [];

      insights.ai = {
        mode: "llm_generated",

        model: aiModel,

        generated_at:
          generatedAt ||
          new Date().toISOString(),

      cached:
        Boolean(cached),

      usageLogId:
        cached
          ? null
          : Number(usageLogId) || null,

      analysis_available: true,
      availabilityMessage: "AI analysis is available."
            };
    }

    try {
      const cachedEntry =
        await readAiResponseCache(
          aiCacheKey
        );

      if (cachedEntry) {
        applyAiBusinessResult(
          cachedEntry.data,
          {
            cached: true,
            generatedAt:
              cachedEntry.generatedAt
          }
        );
      } else if (generateAi) {
        const generationResult =
          await runAiSingleFlight(
            aiCacheKey,
            async () => {
              // Check again after waiting for any
              // identical in-progress request.
              const existingCache =
                await readAiResponseCache(
                  aiCacheKey
                );

              if (existingCache) {
              return {
                aiResult:
                  existingCache.data,

                generatedAt:
                  existingCache
                    .generatedAt,

                cached: true,
                usageLogId: null
              };
              }

              const aiResult =
                await generateAiBusinessInsights(
                  aiPayload,
                  {
                    model: aiModel,
                    actor: resolveAiRequestActor(req)
                  }
                );

              if (!aiResult) {
                return null;
              }
              const generatedAt =
                new Date().toISOString();

              const usageLogId =
                Number(
                  aiResult.usageLogId || 0
                ) || null;

              /*
              * Do not store usageLogId in the response
              * cache. Otherwise future cached analyses
              * could incorrectly inherit the old request.
              */
              const cacheableAiResult = {
                executive_summary:
                  aiResult.executive_summary ||
                  aiResult.summary || "",

                findings:
                  Array.isArray(
                    aiResult.findings
                  )
                    ? aiResult.findings
                    : Array.isArray(aiResult.insights)
                      ? aiResult.insights
                    : [],

                risks:
                  Array.isArray(aiResult.risks)
                    ? aiResult.risks
                    : [],

                recommendations:
                  Array.isArray(
                    aiResult.recommendations
                  )
                    ? aiResult.recommendations
                    : []
              };

              await writeAiResponseCache({
                  cacheKey: aiCacheKey,

                  feature:
                    "ai_business_insights",

                  model: aiModel,

                  data: cacheableAiResult
                });

              return {
                aiResult:
                  cacheableAiResult,

                generatedAt,
                cached: false,
                usageLogId
              };
            }
          );

        if (generationResult?.aiResult) {
          applyAiBusinessResult(
            generationResult.aiResult,
            {
              cached:
                generationResult.cached,

              generatedAt:
                generationResult.generatedAt,

              usageLogId:
                generationResult.cached
                  ? null
                  : generationResult
                      .usageLogId
            }
          );
        } else {
          insights.ai = {
            mode: "metrics_fallback",
            model: aiModel,
            generated_at:
              new Date().toISOString(),
            cached: false,
            usageLogId: null,
            analysis_available: false,
            availabilityMessage:
              "AI analysis is unavailable. Verified database metrics remain available."
          };
        }
      } else {
        insights.ai = {
          mode:
            aiEnabled
              ? "not_generated"
              : "disabled",

          model: aiModel,
          generated_at: null,
          cached: false,
          usageLogId: null,
          analysis_available: false,
          availabilityMessage:
            aiEnabled
              ? "AI analysis has not been generated. Verified database metrics are available."
              : "AI analysis is disabled. Verified database metrics remain available."
        };
      }
    } catch (aiError) {
      logServerError(
        "load or generate cached AI business insights",
        aiError
      );

      insights.aiSummary = "";
      insights.aiInsights = [];
      insights.aiRisks = [];
      insights.aiRecommendations = [];

      insights.ai = {
        mode: "metrics_fallback",
        model: aiModel,
        generated_at:
          new Date().toISOString(),
        cached: false,
        usageLogId: null,
        analysis_available: false,
        availabilityMessage:
          "AI analysis is unavailable. Verified database metrics remain available."
      };
    }

        if (
      generateAi &&
      insights.ai?.mode ===
        "llm_generated"
    ) {
      try {
        const actorUserId =
          req.authUser?.id ||
          req.session?.user?.id ||
          null;

        const savedSnapshot =
          await saveBusinessInsightSnapshot({
            insights,
            aiPayload,
            aiCacheKey,
            actorUserId,

            usageLogId:
              insights.ai?.cached
                ? null
                : insights.ai?.usageLogId
          });

        insights.snapshot = {
          saved: true,
          ...savedSnapshot
        };
      } catch (
        snapshotError
      ) {
        logServerError(
          "save business insight snapshot",
          snapshotError
        );

        /*
         * Snapshot failure must not hide
         * the successfully generated
         * business analysis.
         */
        insights.snapshot = {
          saved: false
        };
      }
    }

    // Seasonal rows remain available to the AI and snapshot evidence layers,
    // but are intentionally not a standalone customer-facing response section.
    const responseInsights = { ...insights };
    delete responseInsights.seasonalContext;

    return res.json(responseInsights);
  } catch (error) {
    logServerError(
      "load admin business insights",
      error
    );

    return res.status(500).json({
      message:
        "Failed to load business insights."
    });
  }
}

router.get(
  "/admin-business-insights",

  requireBackOffice,

  (req, res) =>
    handleAdminBusinessInsights(
      req,
      res,
      {
        generateAi: false
      }
    )
);

router.post(
  "/admin-business-insights/generate",

  requireBackOffice,

  aiBusinessInsightsLimiter,

  (req, res) =>
    handleAdminBusinessInsights(
      req,
      res,
      {
        generateAi: true
      }
    )
);

  return router;
}

module.exports = {
  createAdminBusinessInsightMainRoutes
};
