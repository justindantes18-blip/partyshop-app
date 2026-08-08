const {
  dbQuery
} = require("../../../database/query");

const {
  logServerError
} = require("../../../utils/shared/logger");

const BUSINESS_TIME_ZONE =
  "Asia/Manila";

const DEFAULT_BUSINESS_INSIGHT_SETTINGS =
  Object.freeze({
    methodologyVersion: "1.0",
    localTimezone: BUSINESS_TIME_ZONE,

    analysisHistoryMonths: 24,
    forecastHorizonMonths: 3,
    minimumForecastHistoryMonths: 3,

    paymentRiskWindowDays: 14,
    paymentCriticalDays: 2,

    pendingBookingWarningCount: 10,
    cancellationWarningPercent: 20,
    revenueDropWarningPercent: 20,

    defaultLowStockThreshold: 5,

    cacheRetentionDays: 30,
    usageLogRetentionDays: 365,

    healthScoreWeights: Object.freeze({
      bookingOperations: 20,
      paymentHealth: 25,
      revenueMomentum: 25,
      bookingOutcomes: 15,
      inventoryReadiness: 15
    })
  });

  function normalizeBusinessTimezone(
  value
) {
  const timezone =
    String(value || "").trim();

  /*
   * PartyShop currently supports one
   * official operational timezone.
   */
  return timezone === BUSINESS_TIME_ZONE
    ? timezone
    : BUSINESS_TIME_ZONE;
}

function normalizeInsightInteger(
  value,
  fallback,
  minimum,
  maximum
) {
  const parsed = Number(value);

  if (
    !Number.isInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    return fallback;
  }

  return parsed;
}

function normalizeInsightDecimal(
  value,
  fallback,
  minimum,
  maximum
) {
  const parsed = Number(value);

  if (
    !Number.isFinite(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    return fallback;
  }

  return Number(parsed.toFixed(2));
}

function normalizeHealthScoreWeights(value) {
  const defaults =
    DEFAULT_BUSINESS_INSIGHT_SETTINGS
      .healthScoreWeights;

  let parsed = value;

  if (typeof parsed === "string") {
    const raw = parsed.trim();

    if (!raw) {
      parsed = {};
    } else {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = {};
      }
    }
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    parsed = {};
  }

  const definitions = [
    ["bookingOperations", "booking_operations"],
    ["paymentHealth", "payment_health"],
    ["revenueMomentum", "revenue_momentum"],
    ["bookingOutcomes", "booking_outcomes"],
    ["inventoryReadiness", "inventory_readiness"]
  ];

  const rawWeights = {};

  for (const [camelKey, snakeKey] of definitions) {
    const submitted =
      parsed[camelKey] ??
      parsed[snakeKey];

    const numeric =
      Number(submitted);

    rawWeights[camelKey] =
      Number.isFinite(numeric) &&
      numeric > 0
        ? numeric
        : defaults[camelKey];
  }

  const total =
    Object.values(rawWeights)
      .reduce(
        (sum, weight) =>
          sum + weight,
        0
      );

  if (
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return { ...defaults };
  }

  const normalized = {};
  let assigned = 0;

  definitions.forEach(
    ([camelKey], index) => {
      if (
        index ===
        definitions.length - 1
      ) {
        normalized[camelKey] =
          Number(
            (
              100 -
              assigned
            ).toFixed(2)
          );

        return;
      }

      const weight = Number(
        (
          rawWeights[camelKey] /
          total *
          100
        ).toFixed(2)
      );

      normalized[camelKey] =
        weight;

      assigned += weight;
    }
  );

  return normalized;
}

async function loadBusinessInsightSettings() {
  let rows;

  try {
    rows = await dbQuery(`
      SELECT
        methodology_version,
        local_timezone,
        analysis_history_months,
        forecast_horizon_months,
        minimum_forecast_history_months,
        payment_risk_window_days,
        payment_critical_days,
        pending_booking_warning_count,
        cancellation_warning_percent,
        revenue_drop_warning_percent,
        default_low_stock_threshold,
        cache_retention_days,
        usage_log_retention_days,
        health_score_weights_json
      FROM business_insight_settings
      WHERE id = 1
      LIMIT 1
    `);
  } catch (error) {
    logServerError(
      "load business insight settings",
      error
    );

    return {
      ...DEFAULT_BUSINESS_INSIGHT_SETTINGS,
      source: "fallback"
    };
  }

  const row = rows[0] || {};

  const analysisHistoryMonths =
  normalizeInsightInteger(
    row.analysis_history_months,
    DEFAULT_BUSINESS_INSIGHT_SETTINGS
      .analysisHistoryMonths,
    3,
    120
  );

const minimumForecastHistoryMonths =
  Math.min(
    analysisHistoryMonths,

    normalizeInsightInteger(
      row.minimum_forecast_history_months,
      DEFAULT_BUSINESS_INSIGHT_SETTINGS
        .minimumForecastHistoryMonths,
      2,
      60
    )
  );
  const paymentRiskWindowDays =
    normalizeInsightInteger(
      row.payment_risk_window_days,
      DEFAULT_BUSINESS_INSIGHT_SETTINGS
        .paymentRiskWindowDays,
      1,
      365
    );

  const paymentCriticalDays = Math.min(
    paymentRiskWindowDays,
    normalizeInsightInteger(
      row.payment_critical_days,
      DEFAULT_BUSINESS_INSIGHT_SETTINGS
        .paymentCriticalDays,
      0,
      365
    )
  );

  return {
    methodologyVersion:
      String(
        row.methodology_version ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .methodologyVersion
      )
        .trim()
        .slice(0, 30),

    localTimezone:
      normalizeBusinessTimezone(
        row.local_timezone ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .localTimezone
      ),
    analysisHistoryMonths,    

    forecastHorizonMonths:
      normalizeInsightInteger(
        row.forecast_horizon_months,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .forecastHorizonMonths,
        1,
        12
      ),

    minimumForecastHistoryMonths,

    paymentRiskWindowDays,
    paymentCriticalDays,

    pendingBookingWarningCount:
      normalizeInsightInteger(
        row.pending_booking_warning_count,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .pendingBookingWarningCount,
        1,
        10000
      ),

    cancellationWarningPercent:
      normalizeInsightDecimal(
        row.cancellation_warning_percent,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .cancellationWarningPercent,
        0,
        100
      ),

    revenueDropWarningPercent:
      normalizeInsightDecimal(
        row.revenue_drop_warning_percent,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .revenueDropWarningPercent,
        0,
        100
      ),
    defaultLowStockThreshold:
      normalizeInsightInteger(
        row.default_low_stock_threshold,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .defaultLowStockThreshold,
        1,
        1000000
      ),

          cacheRetentionDays:
      normalizeInsightInteger(
        row.cache_retention_days,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .cacheRetentionDays,
        1,
        3650
      ),

    usageLogRetentionDays:
      normalizeInsightInteger(
        row.usage_log_retention_days,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .usageLogRetentionDays,
        1,
        3650
      ),

    healthScoreWeights:
      normalizeHealthScoreWeights(
        row.health_score_weights_json
      ),

    source: rows.length
      ? "database"
      : "fallback"
  };
}

module.exports = {
  BUSINESS_TIME_ZONE,
  DEFAULT_BUSINESS_INSIGHT_SETTINGS,
  normalizeBusinessTimezone,
  normalizeInsightInteger,
  normalizeHealthScoreWeights,
  loadBusinessInsightSettings
};