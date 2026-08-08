const {
  safeJsonParse
} = require("../../../utils/shared/json");

function createBusinessInsightAi({
  aiEnabled,
  businessInsightsModel,
  defaultSettings,
  normalizeInsightInteger,
  callOpenAI,
  extractJsonObjectFromText,
  debug
}) {

    function sanitizeBusinessInsightRisksForAi(
  risks = []
) {
  const allowedEvidenceKeys = [
    "bookingCode",
    "eventDate",
    "bookingStatus",
    "paymentStatus",
    "outstandingBalance",
    "daysRemaining",

    "itemName",
    "itemType",
    "quantity",
    "stockLevel",
    "lowStockThreshold",
    "criticalStockThreshold",

    "pendingBookings",
    "warningThreshold",

    "totalBookings",
    "cancelledBookings",
    "cancellationRatePercent",

    "previousPeriodMonths",
    "recentPeriodMonths",
    "previousAverage",
    "recentAverage",
    "declinePercent",
    "recentZeroRevenueMonths",
    "warningThresholdPercent"
  ];

  return (
    Array.isArray(risks)
      ? risks
      : []
  )
    .slice(0, 25)
    .map(risk => {
      if (
        !risk ||
        typeof risk !== "object"
      ) {
        return null;
      }

      const sourceEvidence =
        risk.evidence &&
        typeof risk.evidence === "object" &&
        !Array.isArray(risk.evidence)
          ? risk.evidence
          : {};

      const safeEvidence = {};

      for (
        const key of
        allowedEvidenceKeys
      ) {
        const value =
          sourceEvidence[key];

        if (
          value !== undefined &&
          value !== null &&
          value !== ""
        ) {
          safeEvidence[key] =
            value;
        }
      }

      return {
        category: String(
          risk.category ||
          "operations"
        )
          .trim()
          .slice(0, 50),

        severity: String(
          risk.severity ||
          "medium"
        )
          .trim()
          .slice(0, 20),

        title: String(
          risk.title ||
          "Business risk"
        )
          .trim()
          .slice(0, 180),

        message: String(
          risk.message || ""
        )
          .trim()
          .slice(0, 1000),

        affectedCount: Math.max(
          0,
          Number(
            risk.affectedCount || 0
          )
        ),

        evidence:
          safeEvidence
      };
    })
    .filter(Boolean);
}

async function generateAiBusinessInsights(
  insightData = {},
  options = {}
) {
  if (!aiEnabled) {
    return {
      mock: true,
      summary:
        "AI is disabled for development. Metrics-only business insights are still available.",
      insights: [],
      recommendations: []
    };
  }
    const configuredHistoryMonths =
    normalizeInsightInteger(
      insightData?.settingsUsed
        ?.analysisHistoryMonths,

      defaultSettings
        .analysisHistoryMonths,

      3,
      120
    );
   const compactData = {
    summary:
      insightData.summary &&
      typeof insightData.summary === "object"
        ? insightData.summary
        : {},

      settingsUsed:
        insightData.settingsUsed &&
        typeof insightData.settingsUsed === "object"
          ? insightData.settingsUsed
          : {},

      businessHealth:
        insightData.businessHealth &&
        typeof insightData.businessHealth === "object"
          ? insightData.businessHealth
          : null,

      salesForecast:
      insightData.salesForecast || null,

    bookingDemandForecast:
      insightData.bookingDemandForecast ||
      insightData.packageDemandForecast ||
      null,

    currentMonthToDate:
      insightData.currentMonthToDate ||
      null,

    peakBookingMonths:
      Array.isArray(insightData.peakBookingMonths)
        ? insightData.peakBookingMonths.slice(0, 12)
        : [],

    topPackages:
      Array.isArray(insightData.topPackages)
        ? insightData.topPackages.slice(0, 10)
        : [],
        topShopProducts:
      Array.isArray(
        insightData.topShopProducts
      )
        ? insightData.topShopProducts
            .slice(0, 10)
        : [],
    serviceDemand:
      Array.isArray(insightData.serviceDemand)
        ? insightData.serviceDemand.slice(0, 10)
        : [],

    lowStockItems:
      Array.isArray(insightData.lowStockItems)
        ? insightData.lowStockItems.slice(0, 15)
        : [],

      monthlyRevenue:
        Array.isArray(insightData.monthlyRevenue)
          ? insightData.monthlyRevenue.slice(
              -configuredHistoryMonths
            )
          : [],

      bookingTrends:
        Array.isArray(insightData.bookingTrends)
          ? insightData.bookingTrends.slice(
              -configuredHistoryMonths
            )
          : [],

      risks:
        sanitizeBusinessInsightRisksForAi(
          insightData.risks
        ).slice(0, 15),

    seasonalContext:
      Array.isArray(insightData.seasonalContext)
        ? insightData.seasonalContext.slice(0, 12)
        : [],

    datasetHints:
      insightData.datasetHints &&
      typeof insightData.datasetHints === "object"
        ? insightData.datasetHints
        : {},

    metricRecommendations:
      Array.isArray(
        insightData.metricRecommendations
      )
        ? insightData.metricRecommendations.slice(0, 15)
        : []
  };

  const prompt = `
You are an AI business analyst for Yus Party Shop.

Analyze the provided verified business data and generate useful business insights for staff, owner, and admin users.

Important rules:
- Use only the provided business data.
- Never invent bookings, revenue, products, packages, services, dates, months, quantities, or percentages.
- Always use the Philippine peso symbol ₱ for money values.
- Never use the dollar symbol for PartyShop business amounts.
- Use cleaned package_name values exactly as provided.
- Treat all forecasts as estimates or projections, not guaranteed results.
- Do not claim certainty about future sales, bookings, or demand.
- Use terms such as "projected", "estimated", "expected", or "may".
- State clearly when the available historical data is limited.
- If monthlyRevenue has fewer than 2 records, do not compare revenue with previous months.
- If bookingTrends has fewer than 2 records, do not claim that booking demand increased or decreased.
- Use salesForecast only when discussing projected sales or revenue.
- Use bookingDemandForecast only when discussing projected total booking demand.
- Do not describe bookingDemandForecast as a forecast for any individual package.
- Treat currentMonthToDate as partial data and never compare it directly with a completed month.
- Use topPackages only when discussing package performance.
- Measure package demand with booking_count and package revenue with attributed_revenue.
- Use topShopProducts only when discussing shop-product performance.
- Measure shop-product demand with units_sold and order_count, and product revenue with sales_revenue.
- Never rank or directly compare package booking_count with product units_sold or product order_count.
- Use peakBookingMonths only when discussing historically busy months.
- Use serviceDemand only when discussing service demand.
- Use lowStockItems and risks only when discussing operational or inventory risks.
- Treat businessHealth as a deterministic, verified score and component breakdown.
- Do not recalculate, replace, or override the businessHealth score.
- Use businessHealth deductions only to explain which verified areas need review.
- Use forecast confidenceLabel, historicalMonthsUsed, and modelQuality when explaining forecast reliability.
- Treat modelQuality as historical model-fit information, not a guarantee of future accuracy.
- Business Health should explain how verified conditions affected the score.
- Risks should describe operational conditions that need review.
- When the same revenue condition appears in businessHealth and risks, do not repeat identical wording across the summary, findings, and recommendations.
- Make recommendations action-focused and require manual review.
- Do not state that correlation proves the cause of a business change.
- Keep recommendations practical and directly related to PartyShop operations.
- Do not recommend automatically changing, deleting, confirming, cancelling, publishing, hiding, or updating any record.
- Recommendations may propose what the user should review in the appropriate management page.
- Clearly state when a recommendation requires manual review.
- Return only valid JSON.
- Do not use markdown.
- Do not add explanations outside the JSON response.

Required JSON format:
{
  "summary": "A clear 3 to 5 sentence business summary based only on the provided data.",
  "insights": [
    {
      "type": "sales_forecast",
      "title": "Sales Forecast",
      "message": "A grounded explanation based on monthlyRevenue and salesForecast."
    },
    {
      "type": "booking_demand_forecast",
      "title": "Booking Demand Forecast",
      "message": "A grounded explanation based on bookingDemandForecast and bookingTrends."
    },
    {
      "type": "package_performance",
      "title": "Package Performance",
      "message": "A grounded explanation based on topPackages."
    },
    {
      "type": "shop_product_performance",
      "title": "Shop Product Performance",
      "message": "A grounded explanation based on topShopProducts."
    },
    {
      "type": "peak_booking_months",
      "title": "Peak Booking Months",
      "message": "A grounded explanation based on peakBookingMonths and bookingTrends."
    }
  ],
  "recommendations": [
    {
      "priority": "high",
      "message": "A short, practical recommendation requiring manual review."
    }
  ]
}

Additional response requirements:
- Include only insights supported by the provided data.
- Omit an insight when its required dataset is empty or insufficient.
- Allowed recommendation priorities are "high", "medium", and "low".
- Keep recommendations concise and actionable.
- Never say that a record has already been changed.
- Never imply that the AI directly performed an operational action.

Business data:
${JSON.stringify(compactData)}
`;

  let usageLogId = null;

  const raw = await callOpenAI(
    prompt,
    {
      model:
        options.model ||
        businessInsightsModel,

      feature:
        "ai_business_insights",

      actorUserId:
        options.actorUserId || null,

      onUsageRecorded:
        usageRecord => {
          usageLogId =
            Number(
              usageRecord?.usageLogId ||
              0
            ) || null;
        },

      temperature: 0.25,

      timeoutMs: 30000,

      promptCacheKey:
        "partyshop-business-insights-v4"
    }
  );

  if (!raw) {
    return null;
  }

  const jsonText =
    extractJsonObjectFromText(raw);

  const parsed =
    safeJsonParse(jsonText, null);

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    if (debug) {
      console.error(
        "AI Business Insights JSON parse failed:",
        raw
      );
    }

    return null;
  }

  if (
    typeof parsed.summary !== "string" ||
    !Array.isArray(parsed.insights)
  ) {
    if (debug) {
      console.error(
        "AI Business Insights invalid structure:",
        parsed
      );
    }

    return null;
  }

const allowedInsightTypes = new Set([
  "sales_forecast",
  "booking_demand_forecast",
  "business_health",
  // Temporary compatibility with older cached responses.
  "package_demand_forecast",
    "best_selling_items",
    "package_performance",
    "shop_product_performance",
    "peak_booking_months",
    "service_demand",
    "inventory_risk",
    "booking_trend",
    "revenue_trend",
    "operational_risk",
    "seasonal_context",
    "business_performance"
  ]);

  const allowedPriorities = new Set([
    "high",
    "medium",
    "low"
  ]);

  const insights = parsed.insights
    .filter(
      insight =>
        insight &&
        typeof insight === "object" &&
        !Array.isArray(insight)
    )
    .map(insight => {
      const type =
        String(insight.type || "")
          .trim()
          .toLowerCase()
          .slice(0, 80);

      const title =
        String(insight.title || "")
          .trim()
          .slice(0, 160);

      const message =
        String(insight.message || "")
          .trim()
          .slice(0, 2000);

      return {
        type:
          allowedInsightTypes.has(type)
            ? type
            : "business_performance",

        title,
        message
      };
    })
    .filter(
      insight =>
        insight.title &&
        insight.message
    )
    .slice(0, 12);

  const recommendations = Array.isArray(
    parsed.recommendations
  )
    ? parsed.recommendations
        .filter(
          recommendation =>
            recommendation &&
            typeof recommendation === "object" &&
            !Array.isArray(recommendation)
        )
        .map(recommendation => {
          const priority =
            String(
              recommendation.priority ||
              "medium"
            )
              .trim()
              .toLowerCase();

          const message =
            String(
              recommendation.message || ""
            )
              .trim()
              .slice(0, 1500);

          return {
            priority:
              allowedPriorities.has(priority)
                ? priority
                : "medium",

            message
          };
        })
        .filter(
          recommendation =>
            recommendation.message
        )
        .slice(0, 12)
    : [];

      return {
        summary:
          String(parsed.summary)
            .trim()
            .slice(0, 4000),

        insights,
        recommendations,
        usageLogId
      };
}

  return {
    sanitizeBusinessInsightRisksForAi,
    generateAiBusinessInsights
  };
}

module.exports = {
  createBusinessInsightAi
};