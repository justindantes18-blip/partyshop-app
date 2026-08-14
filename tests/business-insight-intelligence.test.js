const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createBusinessInsightForecasting
} = require("../src/services/ai/business-insights/business-insight-forecasting");
const {
  createBusinessInsightAi
} = require("../src/services/ai/business-insights/business-insight-ai");

const toNumber = value => {
  const number = Number(value || 0);
  return Number.isFinite(number) ? number : 0;
};

const forecasting = createBusinessInsightForecasting({ toNumber });

function monthlyRows(count, valueKey, valueFactory) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(2024, index, 1);
    return {
      month_key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      [valueKey]: valueFactory(index)
    };
  });
}

test("forecast starts next month and returns the canonical estimate-range contract", () => {
  const rows = monthlyRows(
    24,
    "total_bookings",
    index => 8 + (index % 5) + Math.floor(index / 8)
  );
  const result = forecasting.buildMonthlyForecast(
    rows,
    "total_bookings",
    "forecast_bookings",
    4,
    new Date(2026, 8, 1),
    6
  );

  assert.equal(result.status, "available");
  assert.equal(result.points[0].monthKey, "2026-09");
  assert.equal(result.points[0].monthLabel, "Sep 2026");
  assert.equal(result.points[0].horizonMonthsAhead, 1);
  assert.equal(result.historyMonthsUsed, 24);
  assert.equal(result.forecastHorizonMonths, 4);
  assert.ok(result.validation.sampleCount > 0);
  assert.equal(result.validation.method, "rolling_origin_backtest");
  assert.equal(
    result.validation.range.method,
    "rolling_origin_12m_min_horizon_absolute_error_p68"
  );
  assert.equal(result.validation.range.percentile, 0.68);
  assert.equal(result.validation.range.minimumHorizonSampleCount, 6);
  assert.equal(result.validation.range.minimumBacktestTrainingMonths, 12);
  assert.deepEqual(
    result.validation.range.horizonSampleCounts,
    [12, 11, 10, 9]
  );
  assert.match(result.reliability.explanation, /measured validation error/);
  assert.doesNotMatch(result.reliability.explanation, /displayed range width/);

  result.points.forEach(point => {
    assert.ok(Number.isInteger(point.expected));
    assert.ok(Number.isInteger(point.lowerEstimate));
    assert.ok(Number.isInteger(point.upperEstimate));
    assert.ok(point.upperEstimate >= point.expected);
    assert.ok(point.expected >= point.lowerEstimate);
    assert.ok(point.lowerEstimate >= 0);
  });
});

test("forecast uncertainty uses horizon P68 residuals with mild smoothing", () => {
  const rows = monthlyRows(
    30,
    "revenue",
    index => 30000 + index * 650 + [0, 4200, -2800, 1700][index % 4]
  );
  const result = forecasting.buildMonthlyForecast(
    rows,
    "revenue",
    "forecast_revenue",
    6,
    new Date(2026, 8, 1),
    6
  );
  const range = result.validation.range;

  assert.deepEqual(range.horizonSampleCounts, [18, 17, 16, 15, 14, 13]);
  assert.equal(range.pooledSampleCount, 93);
  range.planningErrorRadii.slice(1).forEach((radius, index) => {
    assert.ok(radius + 0.01 >= range.planningErrorRadii[index] * 0.9);
  });
  result.points.forEach(point => {
    assert.ok(Number.isFinite(point.expected));
    assert.ok(Number.isFinite(point.lowerEstimate));
    assert.ok(Number.isFinite(point.upperEstimate));
  });
});

test("history shorter than one seasonal cycle uses fitted residual fallback", () => {
  const rows = monthlyRows(
    10,
    "revenue",
    index => 12000 + index * 500
  );
  const result = forecasting.buildMonthlyForecast(
    rows,
    "revenue",
    "forecast_revenue",
    3,
    new Date(2024, 10, 1),
    6
  );

  assert.equal(result.status, "available");
  assert.equal(result.validation.method, "fitted_residual_fallback");
  assert.equal(
    result.validation.range.method,
    "fitted_residual_absolute_error_p68_fallback"
  );
  assert.deepEqual(result.validation.range.horizonSampleCounts, [0, 0, 0]);
  assert.equal(result.validation.range.pooledSampleCount, 10);
});

test("insufficient history returns an explicit unavailable state without invented points", () => {
  const result = forecasting.buildMonthlyForecast(
    [{ month_key: "2026-07", revenue: 1000 }],
    "revenue",
    "forecast_revenue",
    3,
    new Date(2026, 8, 1),
    6
  );

  assert.equal(result.status, "unavailable");
  assert.deepEqual(result.points, []);
  assert.equal(result.reliability.label, "Lower reliability");
  assert.equal(result.validation.sampleCount, 0);
});

function makeAi(overrides = {}) {
  return createBusinessInsightAi({
    aiEnabled: true,
    businessInsightsModel: "test-model",
    defaultSettings: { analysisHistoryMonths: 24 },
    normalizeInsightInteger: (value, fallback, minimum, maximum) =>
      Math.max(minimum, Math.min(maximum, Number(value || fallback))),
    callOpenAI: async () => null,
    extractJsonObjectFromText: value => value,
    ...overrides
  });
}

function validAiOutput(evidenceKey = "summary.totalBookings") {
  return {
    executive_summary:
      "Recorded activity is stable. The next-month outlook remains an estimate. Forecast error is the main uncertainty. Review booking operations manually.",
    findings: [
      {
        type: "booking_pattern",
        title: "Recorded booking activity",
        message: "Historical records provide the current operating baseline.",
        evidence_keys: [evidenceKey],
        confidence: "moderate"
      }
    ],
    risks: [
      {
        type: "forecast_uncertainty",
        title: "Forecast uncertainty needs review",
        severity: "medium",
        confidence: "moderate",
        message: "The estimate range should be considered during planning.",
        business_impact: "Actual staffing needs may differ from the center estimate.",
        evidence_keys: [evidenceKey],
        review_page: "bookings"
      }
    ],
    recommendations: [
      {
        priority: "medium",
        title: "Review booking capacity",
        action: "Compare upcoming commitments with available staff manually.",
        reason: "The operating baseline supports a capacity review.",
        expected_benefit: "Earlier review may reduce scheduling pressure.",
        evidence_keys: [evidenceKey],
        review_page: "bookings"
      }
    ]
  };
}

test("AI output with an unsupported evidence key is rejected", () => {
  const ai = makeAi();
  const result = ai.validateAiBusinessInsightOutput(
    validAiOutput("unsupported.database.claim"),
    ["summary.totalBookings"]
  );
  assert.equal(result, null);
});

test("strict AI output cannot replace verified metrics or forecast numbers", () => {
  const ai = makeAi();
  const result = ai.validateAiBusinessInsightOutput(
    validAiOutput(),
    ["summary.totalBookings"]
  );

  assert.ok(result);
  assert.deepEqual(Object.keys(result).sort(), [
    "executive_summary",
    "findings",
    "recommendations",
    "risks"
  ]);
  assert.equal("summary" in result, false);
  assert.equal("forecast" in result, false);
  assert.equal("metrics" in result, false);
});

test("near-identical AI messages are filtered across output sections", () => {
  const ai = makeAi();
  const output = validAiOutput();
  output.risks[0].title = "Recorded booking activity";
  output.risks[0].message =
    "Historical records provide the current operating baseline.";

  const result = ai.validateAiBusinessInsightOutput(
    output,
    ["summary.totalBookings"]
  );

  assert.ok(result);
  assert.equal(result.findings.length, 1);
  assert.equal(result.risks.length, 0);
});

test("trusted AI dataset includes distinct service and service-category history", () => {
  const ai = makeAi();
  const trusted = ai.buildTrustedBusinessDataset({
    settingsUsed: { analysisHistoryMonths: 24 },
    summary: { totalBookings: 12 },
    serviceDemand: [{ service_name: "Photo Booth", booking_count: 5 }],
    serviceCategoryDemand: [{ category: "Photography & Video", booking_occurrences: 5 }],
    eventTypeTrends: [{ event_type: "Birthday", total_bookings: 7 }],
    preferredEventDays: [{ weekday_name: "Saturday", total_bookings: 8 }],
    customerSignals: [{ key: "repeatCustomers", value: 3 }],
    paymentSignals: [{ key: "delayedPayments", value: 2 }],
    seasonalContext: [{ occasion_name: "Christmas", forecast_month_key: "2026-12" }]
  });

  assert.ok(trusted.evidenceKeys.some(key => key.startsWith("service-historical.")));
  assert.ok(
    trusted.evidenceKeys.some(key => key.startsWith("service-category-historical."))
  );
  assert.ok(trusted.evidenceKeys.some(key => key.startsWith("event-type-historical.")));
  assert.ok(trusted.evidenceKeys.some(key => key.startsWith("payment-signal.")));
  assert.ok(trusted.evidenceKeys.some(key => key.startsWith("seasonal-context.")));
});

test("AI-disabled mode returns no canned analysis and makes no model request", async () => {
  let calls = 0;
  const ai = makeAi({
    aiEnabled: false,
    callOpenAI: async () => {
      calls += 1;
      return "{}";
    }
  });

  const result = await ai.generateAiBusinessInsights({});
  assert.equal(result, null);
  assert.equal(calls, 0);
});
