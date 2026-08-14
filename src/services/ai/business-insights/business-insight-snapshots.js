const crypto = require("crypto");
const { transactionQuery } = require("../../../database/query");
const { withDbTransaction } = require("../../../database/transaction");
const { safeJsonParse } = require("../../../utils/shared/json");
const { toMysqlDateTime } = require("./business-insight-periods");
const { BUSINESS_TIME_ZONE } = require("./business-insight-settings");

function createBusinessInsightSnapshots({
  sanitizeBusinessInsightRisksForAi,
  buildTrustedBusinessDataset = null,
  businessInsightsModel
}) {

    function getBusinessInsightSnapshotPeriod(
  monthlyRevenue = []
) {
  const monthKeys = (
    Array.isArray(monthlyRevenue)
      ? monthlyRevenue
      : []
  )
    .map(item =>
      String(item?.month_key || "").trim()
    )
    .filter(monthKey =>
      /^\d{4}-\d{2}$/.test(monthKey)
    )
    .sort();

  if (!monthKeys.length) {
    return {
      periodStart: null,
      periodEnd: null
    };
  }

  const firstMonth = monthKeys[0];
  const lastMonth =
    monthKeys[monthKeys.length - 1];

  const [year, month] =
    lastMonth.split("-").map(Number);

  const periodEnd = new Date(
    Date.UTC(year, month, 0)
  )
    .toISOString()
    .slice(0, 10);

  return {
    periodStart:
      `${firstMonth}-01`,

    periodEnd
  };
}
function buildBusinessInsightSnapshotMetrics(
  insights = {}
) {
  return {
    analysisContractVersion:
      insights.analysisContractVersion || "1.0",

    summary:
      insights.summary || {},

    settingsUsed:
      insights.settingsUsed || null,

    businessHealth:
      insights.businessHealth || null,

    revenueForecast:
      insights.revenueForecast ||
      insights.salesForecast ||
      null,

    // Compatibility for older snapshot readers.
    salesForecast:
      insights.salesForecast ||
      insights.revenueForecast ||
      null,

    bookingDemandForecast:
      insights.bookingDemandForecast ||
      insights.packageDemandForecast ||
      null,

    nextMonthOutlook:
      insights.nextMonthOutlook || null,

    currentMonthToDate:
      insights.currentMonthToDate ||
      null,

    monthlyRevenue:
      Array.isArray(
        insights.monthlyRevenue
      )
        ? insights.monthlyRevenue
        : [],

    bookingTrends:
      Array.isArray(
        insights.bookingTrends
      )
        ? insights.bookingTrends
        : [],

    topPackages:
      Array.isArray(
        insights.topPackages
      )
        ? insights.topPackages
        : [],

    topShopProducts:
      Array.isArray(
        insights.topShopProducts
      )
        ? insights.topShopProducts
        : [],

    serviceDemand:
      Array.isArray(
        insights.serviceDemand
      )
        ? insights.serviceDemand
        : [],

    serviceCategoryDemand:
      Array.isArray(insights.serviceCategoryDemand)
        ? insights.serviceCategoryDemand
        : [],

    eventTypeTrends:
      Array.isArray(
        insights.eventTypeTrends
      )
        ? insights.eventTypeTrends
        : [],

    preferredEventDays:
      Array.isArray(
        insights.preferredEventDays
      )
        ? insights.preferredEventDays
        : [],

    peakBookingMonths:
      Array.isArray(
        insights.peakBookingMonths
      )
        ? insights.peakBookingMonths
        : [],

    recommendations:
      Array.isArray(
        insights.recommendations
      )
        ? insights.recommendations
        : [],

    aiRisks:
      Array.isArray(insights.aiRisks)
        ? insights.aiRisks
        : [],

    verifiedReviewRecommendations:
      Array.isArray(insights.verifiedReviewRecommendations)
        ? insights.verifiedReviewRecommendations
        : Array.isArray(insights.recommendations)
          ? insights.recommendations
          : []
  };
}


function buildBusinessInsightEvidenceRows(
  insights = {}
) {
  const rows = [];

  const addEvidence = ({
    key,
    group,
    label,
    numericValue = null,
    textValue = null,
    unit = null,
    sourceTable = null,
    sourceRecordId = null,
    details = null
  }) => {
    const number =
      numericValue === null ||
      numericValue === undefined ||
      numericValue === ""
        ? null
        : Number(numericValue);

    rows.push({
      evidenceKey:
        String(key || "")
          .trim()
          .slice(0, 160),

      evidenceGroup:
        String(group || "general")
          .trim()
          .slice(0, 80),

      label:
        String(label || "Evidence")
          .trim()
          .slice(0, 255),

      numericValue:
        Number.isFinite(number)
          ? number
          : null,

      textValue:
        textValue === null ||
        textValue === undefined
          ? null
          : String(textValue)
              .trim()
              .slice(0, 1000),

      unit:
        unit
          ? String(unit)
              .trim()
              .slice(0, 50)
          : null,

      sourceTable:
        sourceTable
          ? String(sourceTable)
              .trim()
              .slice(0, 80)
          : null,

      sourceRecordId:
        Number(sourceRecordId) > 0
          ? Number(sourceRecordId)
          : null,

      details:
        details &&
        typeof details === "object"
          ? details
          : null
    });
  };

  const summary =
    insights.summary || {};

  const businessHealth =
    insights.businessHealth || {};

  const healthMetrics =
    businessHealth.metrics || {};

  const revenueForecast =
    insights.revenueForecast ||
    insights.salesForecast || {};

  const bookingForecast =
    insights.bookingDemandForecast ||
    insights.packageDemandForecast ||
    {};

  addEvidence({
    key: "business-health-score",
    group: "business_health",
    label: "Business Health Score",
    numericValue:
      businessHealth.score,
    unit: "points",
    details:
      businessHealth
  });

  addEvidence({
    key: "business-health-status",
    group: "business_health",
    label: "Business Health Status",
    textValue:
      businessHealth.status
  });

  addEvidence({
    key: "completed-bookings",
    group: "bookings",
    label: "Completed Bookings",
    numericValue:
      summary.completedBookings,
    unit: "bookings",
    sourceTable: "bookings"
  });

  addEvidence({
    key: "collected-revenue",
    group: "revenue",
    label: "Collected Revenue",
    numericValue:
      summary.paidRevenue,
    unit: "PHP",
    sourceTable: "transactions"
  });

  addEvidence({
    key: "cancellation-rate",
    group: "bookings",
    label: "Cancellation Rate",
    numericValue:
      summary.cancellationRate,
    unit: "percent",
    sourceTable: "bookings"
  });

  addEvidence({
    key: "previous-revenue-average",
    group: "revenue_momentum",
    label:
      "Previous Three-Month Revenue Average",
    numericValue:
      healthMetrics
        .previousRevenueAverage,
    unit: "PHP",
    sourceTable: "transactions"
  });

  addEvidence({
    key: "recent-revenue-average",
    group: "revenue_momentum",
    label:
      "Recent Three-Month Revenue Average",
    numericValue:
      healthMetrics
        .recentRevenueAverage,
    unit: "PHP",
    sourceTable: "transactions"
  });

  addEvidence({
    key: "rolling-revenue-decline",
    group: "revenue_momentum",
    label:
      "Rolling Revenue Decline",
    numericValue:
      healthMetrics
        .rollingRevenueDropPercent,
    unit: "percent",
    sourceTable: "transactions"
  });

  addEvidence({
    key: "recent-zero-revenue-months",
    group: "revenue_momentum",
    label:
      "Recent Zero-Revenue Months",
    numericValue:
      healthMetrics
        .recentZeroRevenueMonths,
    unit: "months",
    sourceTable: "transactions"
  });

  addEvidence({
    key: "revenue-forecast-history",
    group: "forecast_quality",
    label:
      "Revenue Forecast History Used",
    numericValue:
      revenueForecast.historyMonthsUsed ??
      revenueForecast.historicalMonthsUsed,
    unit: "months",
    details:
      revenueForecast
  });

  addEvidence({
    key: "revenue-forecast-fit",
    group: "forecast_quality",
    label:
      "Revenue Forecast Fit Score",
    numericValue:
      revenueForecast.validation?.fitScore ??
      revenueForecast.modelQuality?.fitScore,
    unit: "points"
  });

  addEvidence({
    key: "revenue-forecast-mae",
    group: "forecast_quality",
    label:
      "Revenue Forecast Mean Absolute Error",
    numericValue:
      revenueForecast.validation?.mae ??
      revenueForecast.modelQuality?.meanAbsoluteError,
    unit: "PHP"
  });

  addEvidence({
    key: "booking-forecast-history",
    group: "forecast_quality",
    label:
      "Booking Forecast History Used",
    numericValue:
      bookingForecast.historyMonthsUsed ??
      bookingForecast.historicalMonthsUsed,
    unit: "months",
    details:
      bookingForecast
  });

  addEvidence({
    key: "booking-forecast-fit",
    group: "forecast_quality",
    label:
      "Booking Forecast Fit Score",
    numericValue:
      bookingForecast.validation?.fitScore ??
      bookingForecast.modelQuality?.fitScore,
    unit: "points"
  });

  addEvidence({
    key: "booking-forecast-mae",
    group: "forecast_quality",
    label:
      "Booking Forecast Mean Absolute Error",
    numericValue:
      bookingForecast.validation?.mae ??
      bookingForecast.modelQuality?.meanAbsoluteError,
    unit: "bookings"
  });

  const safeRisks =
    sanitizeBusinessInsightRisksForAi(
      insights.risks
    );

  safeRisks.forEach(
    (risk, index) => {
      const riskId =
        String(
          risk.id ||
          `${risk.category}-${index + 1}`
        )
          .replace(
            /[^a-zA-Z0-9:_-]/g,
            "-"
          )
          .slice(0, 120);

      addEvidence({
        key:
          `risk:${riskId}`,

        group: "risk",

        label:
          risk.title ||
          `Risk ${index + 1}`,

        numericValue:
          risk.affectedCount,

        unit: "records",

        sourceTable:
          risk.category === "payment"
            ? "bookings"
            : risk.category ===
                "inventory"
              ? "inventory"
              : null,

        sourceRecordId:
          risk.evidence?.bookingId ||
          risk.evidence?.inventoryId ||
          null,

        details: risk
      });
    }
  );

  (
    Array.isArray(insights.topPackages)
      ? insights.topPackages
      : []
  )
    .slice(0, 5)
    .forEach((item, index) => {
      addEvidence({
        key:
          `package:${item.package_id || index + 1}`,

        group:
          "package_performance",

        label:
          item.package_name ||
          `Package ${index + 1}`,

        numericValue:
          item.booking_count,

        unit: "bookings",

        sourceTable: "packages",

        sourceRecordId:
          item.package_id,

        details: item
      });
    });

  (
    Array.isArray(
      insights.topShopProducts
    )
      ? insights.topShopProducts
      : []
  )
    .slice(0, 5)
    .forEach((item, index) => {
      addEvidence({
        key:
          `product:${item.inventory_id || index + 1}`,

        group:
          "shop_product_performance",

        label:
          item.item_name ||
          `Product ${index + 1}`,

        numericValue:
          item.units_sold,

        unit: "units",

        sourceTable: "inventory",

        sourceRecordId:
          item.inventory_id,

        details: item
      });
    });

  (
    Array.isArray(
      insights.serviceDemand
    )
      ? insights.serviceDemand
      : []
  )
    .slice(0, 10)
    .forEach((item, index) => {
      addEvidence({
        key:
          `service-demand:${index + 1}`,

        group: "service_demand",

        label:
          item.service_name ||
          `Service ${index + 1}`,

        numericValue:
          item.booking_count,

        unit: "bookings",

        details: item
      });
    });

  return rows.filter(
    row =>
      row.evidenceKey &&
      row.label
  );
}


async function saveBusinessInsightSnapshot({
  insights,
  aiPayload,
  aiCacheKey,
  actorUserId = null,
  usageLogId = null
}) {
  const generatedAt =
    insights?.ai?.generated_at ||
    new Date().toISOString();

  const sourceDataHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        aiPayload || {}
      )
    )
    .digest("hex");

  const snapshotKey = crypto
    .createHash("sha256")
    .update(
      [
        sourceDataHash,
        aiCacheKey || "",
        actorUserId || 0,
        generatedAt,
        crypto
          .randomBytes(16)
          .toString("hex")
      ].join("|")
    )
    .digest("hex");

  const {
    periodStart,
    periodEnd
  } =
    getBusinessInsightSnapshotPeriod(
      insights?.monthlyRevenue
    );

  const generationMode =
    insights?.ai?.cached
      ? "cached"
      : insights?.ai?.mode ===
          "llm_generated"
        ? "llm_generated"
        : insights?.ai?.mode ===
            "metrics_fallback"
          ? "metrics_fallback"
          : insights?.ai?.mode ===
              "disabled"
            ? "disabled"
            : "metrics_only";

  const metrics =
    buildBusinessInsightSnapshotMetrics(
      insights
    );

  const safeRisks =
    sanitizeBusinessInsightRisksForAi(
      insights?.risks
    );

  const seasonalContext =
    Array.isArray(
      insights?.seasonalContext
    )
      ? insights.seasonalContext
      : [];

  const evidenceRows =
    buildBusinessInsightEvidenceRows(
      insights
    );

  /*
   * Persist the exact evidence keys exposed to the AI contract so every
   * generated statement can be audited against the snapshot that produced it.
   */
  if (typeof buildTrustedBusinessDataset === "function") {
    const trustedData = buildTrustedBusinessDataset(aiPayload || {});
    const existingKeys = new Set(
      evidenceRows.map(row => row.evidenceKey)
    );

    for (const item of trustedData.evidence || []) {
      if (!item?.key || existingKeys.has(item.key)) continue;

      const numericValue =
        typeof item.value === "number" && Number.isFinite(item.value)
          ? item.value
          : null;
      const textValue =
        typeof item.value === "string" || typeof item.value === "boolean"
          ? String(item.value).slice(0, 1000)
          : null;
      const details =
        item.value && typeof item.value === "object"
          ? item.value
          : null;

      evidenceRows.push({
        evidenceKey: String(item.key).slice(0, 160),
        evidenceGroup: String(item.key).split(".")[0].slice(0, 80),
        label: String(item.label || item.key).slice(0, 255),
        numericValue,
        textValue,
        unit: null,
        sourceTable: null,
        sourceRecordId: null,
        details
      });
      existingKeys.add(item.key);
    }
  }

  return withDbTransaction(
    async connection => {
      const result =
        await transactionQuery(
          connection,
          `INSERT INTO business_insight_snapshots
           (
             snapshot_key,
             source_data_hash,
             cache_key,
             period_start,
             period_end,
             methodology_version,
             generation_mode,
             status,
             model,
             metrics_json,
             risks_json,
             seasonal_context_json,
             ai_summary,
             ai_findings_json,
             ai_recommendations_json,
             generated_by,
             usage_log_id,
             generated_at
           )
           VALUES
           (
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?
           )`,
          [
            snapshotKey,
            sourceDataHash,
            aiCacheKey || null,
            periodStart,
            periodEnd,

            String(
              aiPayload?.analysisContractVersion ||
              insights?.settingsUsed?.methodologyVersion ||
              "1.0"
            ).slice(0, 30),

            generationMode,
            "success",

            String(
            insights?.ai?.model ||
            businessInsightsModel
            ).slice(0, 100),

            JSON.stringify(metrics),
            JSON.stringify(safeRisks),
            JSON.stringify(
              seasonalContext
            ),

            String(
              insights?.aiSummary || ""
            ),

            JSON.stringify(
              Array.isArray(
                insights?.aiInsights
              )
                ? insights.aiInsights
                : []
            ),

            JSON.stringify(
              Array.isArray(
                insights
                  ?.aiRecommendations
              )
                ? insights
                    .aiRecommendations
                : []
            ),

    Number(actorUserId) || null,

    Number(usageLogId) || null,

    toMysqlDateTime(
      generatedAt
    )
              ]
            );

          const snapshotId =
            Number(result.insertId);

          for (
            const evidence of evidenceRows
          ) {
            await transactionQuery(
              connection,
              `INSERT INTO business_insight_evidence
              (
                snapshot_id,
                evidence_key,
                evidence_group,
                label,
                numeric_value,
                text_value,
                unit,
                source_table,
                source_record_id,
                details_json
              )
              VALUES
              (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
              )`,
              [
                snapshotId,
                evidence.evidenceKey,
                evidence.evidenceGroup,
                evidence.label,
                evidence.numericValue,
                evidence.textValue,
                evidence.unit,
                evidence.sourceTable,
                evidence.sourceRecordId,

                evidence.details
                  ? JSON.stringify(
                      evidence.details
                    )
                  : null
              ]
            );
          }

          return {
            id: snapshotId,
            snapshotKey,
            sourceDataHash,
            generationMode,
            evidenceCount:
              evidenceRows.length,

            usageLogId:
              Number(usageLogId) || null,

            generatedAt
          };
        }
  );
}

function formatBusinessSnapshotDateOnly(
  value
) {
  if (!value) {
    return null;
  }

  const date =
    value instanceof Date
      ? value
      : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const parts =
    new Intl.DateTimeFormat(
      "en-US",
      {
        timeZone: BUSINESS_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }
    ).formatToParts(date);

  const values =
    Object.fromEntries(
      parts.map(part => [
        part.type,
        part.value
      ])
    );

  return [
    values.year,
    values.month,
    values.day
  ].join("-");
}

function parseBusinessSnapshotJson(
  value,
  fallback
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return fallback;
  }

  if (
    typeof value === "object"
  ) {
    return value;
  }

  return safeJsonParse(
    value,
    fallback
  );
}

  return {
    saveBusinessInsightSnapshot,
    formatBusinessSnapshotDateOnly,
    parseBusinessSnapshotJson
  };
}

module.exports = {
  createBusinessInsightSnapshots
};
