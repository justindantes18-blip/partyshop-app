const {
  DEFAULT_BUSINESS_INSIGHT_SETTINGS,
  normalizeHealthScoreWeights
} = require("./business-insight-settings");

function buildRevenueMomentumMetrics(
  monthlyRevenue = []
) {
  const completedRevenue =
    (
      Array.isArray(monthlyRevenue)
        ? monthlyRevenue
        : []
    )
      .filter(
        item =>
          item &&
          typeof item === "object"
      )
      .map(item => ({
        monthKey:
          String(
            item.month_key || ""
          ).trim(),

        monthLabel:
          String(
            item.month_label ||
            item.month_key ||
            "Completed month"
          ).trim(),

        revenue:
          Math.max(
            0,
            Number(item.revenue || 0)
          )
      }));

  const recentRevenueWindow =
    completedRevenue.slice(-3);

  const previousRevenueWindow =
    completedRevenue.slice(-6, -3);

  const averageRevenue = values =>
    values.length > 0
      ? values.reduce(
          (sum, item) =>
            sum + item.revenue,
          0
        ) / values.length
      : 0;

  const recentRevenueAverage =
    averageRevenue(
      recentRevenueWindow
    );

  const previousRevenueAverage =
    averageRevenue(
      previousRevenueWindow
    );

  const recentZeroRevenueMonths =
    recentRevenueWindow.filter(
      item =>
        item.revenue <= 0
    ).length;

  const latestRevenueMonth =
    recentRevenueWindow.length > 0
      ? recentRevenueWindow[
          recentRevenueWindow.length - 1
        ]
      : null;

  const hasComparableWindows =
    recentRevenueWindow.length === 3 &&
    previousRevenueWindow.length === 3 &&
    previousRevenueAverage > 0;

  const rollingRevenueDropPercent =
    hasComparableWindows &&
    recentRevenueAverage <
      previousRevenueAverage
      ? Number(
          (
            (
              (
                previousRevenueAverage -
                recentRevenueAverage
              ) /
              previousRevenueAverage
            ) *
            100
          ).toFixed(1)
        )
      : 0;

  return {
    completedRevenue,
    recentRevenueWindow,
    previousRevenueWindow,

    recentRevenueAverage:
      Number(
        recentRevenueAverage.toFixed(2)
      ),

    previousRevenueAverage:
      Number(
        previousRevenueAverage.toFixed(2)
      ),

    recentZeroRevenueMonths,
    latestRevenueMonth,
    rollingRevenueDropPercent,
    hasComparableWindows
  };
}

function getBusinessHealthStatus(score) {
  const safeScore = Math.max(
    0,
    Math.min(
      100,
      Number(score || 0)
    )
  );

  if (safeScore >= 90) {
    return {
      key: "excellent",
      label: "Excellent"
    };
  }

  if (safeScore >= 75) {
    return {
      key: "good",
      label: "Good"
    };
  }

  if (safeScore >= 60) {
    return {
      key: "needs_attention",
      label: "Needs attention"
    };
  }

  if (safeScore >= 40) {
    return {
      key: "at_risk",
      label: "At risk"
    };
  }

  return {
    key: "critical",
    label: "Critical"
  };
}

function buildBusinessHealthScore({
  totalBookings = 0,
  pendingBookings = 0,
  completedBookings = 0,
  cancelledBookings = 0,
  monthlyRevenue = [],
  lowStockItems = [],
  structuredRisks = [],
  insightSettings = {}
} = {}) {
  const weights =
    normalizeHealthScoreWeights(
      insightSettings
        .healthScoreWeights
    );

  const components = [];

  function addComponent(
    key,
    label,
    maximum,
    buildDeductions
  ) {
    const deductions = [];

    const deduct = (
      code,
      message,
      points
    ) => {
     const alreadyDeducted =
      deductions.reduce(
        (sum, deduction) =>
          sum +
          Number(
            deduction.points || 0
          ),
        0
      );
    
    const remainingPoints =
      Math.max(
        0,
        maximum -
        alreadyDeducted
      );

    const safePoints =
      Math.max(
        0,
        Math.min(
          remainingPoints,
          Number(points || 0)
        )
      );

      if (safePoints <= 0) {
        return;
      }

      deductions.push({
        code,

        message:
          String(message || "")
            .trim(),

        points:
          Number(
            safePoints.toFixed(2)
          )
      });
    };

    buildDeductions(deduct);

    const deductedPoints =
      Math.min(
        maximum,

        deductions.reduce(
          (sum, deduction) =>
            sum +
            deduction.points,
          0
        )
      );

    const score = Number(
      Math.max(
        0,
        maximum -
        deductedPoints
      ).toFixed(2)
    );

    const ratio =
      maximum > 0
        ? score / maximum
        : 0;

    const status =
      ratio >= 0.85
        ? "strong"
        : ratio >= 0.65
          ? "stable"
          : ratio >= 0.4
            ? "watch"
            : "risk";

    components.push({
      key,
      label,
      score,

      maximum:
        Number(
          Number(maximum)
            .toFixed(2)
        ),

      status,
      deductions
    });
  }

  const pendingWarningCount =
    Math.max(
      1,

      Number(
        insightSettings
          .pendingBookingWarningCount ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .pendingBookingWarningCount
      )
    );

  addComponent(
    "booking_operations",
    "Booking Operations",
    weights.bookingOperations,
    deduct => {
      if (totalBookings <= 0) {
        deduct(
          "no_bookings",
          "No eligible booking history is available.",
          weights.bookingOperations
        );

        return;
      }

      if (
        pendingBookings >=
        pendingWarningCount * 2
      ) {
        deduct(
          "critical_pending_workload",

          `${pendingBookings} pending bookings are at least twice the configured warning threshold.`,

          weights.bookingOperations *
          0.75
        );
      } else if (
        pendingBookings >=
        pendingWarningCount
      ) {
        deduct(
          "high_pending_workload",

          `${pendingBookings} pending bookings meet the configured warning threshold.`,

          weights.bookingOperations *
          0.5
        );
      } else if (
        pendingBookings >=
        Math.max(
          1,
          Math.ceil(
            pendingWarningCount / 2
          )
        )
      ) {
        deduct(
          "moderate_pending_workload",

          "Pending bookings have reached at least half of the warning threshold.",

          weights.bookingOperations *
          0.25
        );
      } else if (
        pendingBookings > 0
      ) {
        deduct(
          "pending_bookings_present",

          `${pendingBookings} booking(s) still require review.`,

          weights.bookingOperations *
          0.1
        );
      }
    }
  );

  const paymentRisks =
    (
      Array.isArray(
        structuredRisks
      )
        ? structuredRisks
        : []
    ).filter(
      risk =>
        String(
          risk?.category || ""
        )
          .trim()
          .toLowerCase() ===
        "payment"
    );

  const paymentRiskCounts = {
    critical:
      paymentRisks.filter(
        risk =>
          risk.severity ===
          "critical"
      ).length,

    high:
      paymentRisks.filter(
        risk =>
          risk.severity ===
          "high"
      ).length,

    medium:
      paymentRisks.filter(
        risk =>
          risk.severity ===
          "medium"
      ).length
  };

  addComponent(
    "payment_health",
    "Payment Health",
    weights.paymentHealth,
    deduct => {
      if (
        paymentRiskCounts.critical >
        0
      ) {
        deduct(
          "critical_payment_risks",

          `${paymentRiskCounts.critical} booking payment(s) are within the critical payment window.`,

          weights.paymentHealth *
          0.4 *
          paymentRiskCounts.critical
        );
      }

      if (
        paymentRiskCounts.high >
        0
      ) {
        deduct(
          "high_payment_risks",

          `${paymentRiskCounts.high} booking payment(s) need near-term review.`,

          weights.paymentHealth *
          0.2 *
          paymentRiskCounts.high
        );
      }

      if (
        paymentRiskCounts.medium >
        0
      ) {
        deduct(
          "medium_payment_risks",

          `${paymentRiskCounts.medium} booking payment(s) remain outstanding within the configured risk window.`,

          weights.paymentHealth *
          0.08 *
          paymentRiskCounts.medium
        );
      }
    }
  );

  const revenueMomentum =
    buildRevenueMomentumMetrics(
      monthlyRevenue
    );

  const {
    completedRevenue,
    recentRevenueWindow,
    previousRevenueWindow,
    recentRevenueAverage,
    previousRevenueAverage,
    recentZeroRevenueMonths,
    latestRevenueMonth,
    rollingRevenueDropPercent
  } = revenueMomentum;

  const revenueWarningPercent =
    Math.max(
      0,

      Number(
        insightSettings
          .revenueDropWarningPercent ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .revenueDropWarningPercent
      )
    );

  addComponent(
    "revenue_momentum",
    "Revenue Momentum",
    weights.revenueMomentum,
    deduct => {
      if (
        completedRevenue.length === 0
      ) {
        deduct(
          "insufficient_revenue_history",
          "No completed-month revenue history is available.",
          weights.revenueMomentum *
          0.5
        );

        return;
      }

      if (
        latestRevenueMonth &&
        latestRevenueMonth.revenue <=
          0
      ) {
        deduct(
          "latest_month_zero_revenue",

          `${latestRevenueMonth.monthLabel} recorded no collected revenue.`,

          weights.revenueMomentum *
          0.35
        );
      }

      if (
        recentZeroRevenueMonths >= 2
      ) {
        deduct(
          "repeated_zero_revenue_months",

          `${recentZeroRevenueMonths} of the latest three completed months recorded no collected revenue.`,

          weights.revenueMomentum *
          0.35
        );
      } else if (
        recentZeroRevenueMonths === 1
      ) {
        deduct(
          "one_zero_revenue_month",

          "One of the latest three completed months recorded no collected revenue.",

          weights.revenueMomentum *
          0.15
        );
      }

      if (
        revenueWarningPercent > 0 &&
        rollingRevenueDropPercent >=
          revenueWarningPercent * 2
      ) {
        deduct(
          "severe_rolling_revenue_decline",

          `The latest three-month average revenue is ${rollingRevenueDropPercent.toFixed(1)}% below the preceding three-month average.`,

          weights.revenueMomentum *
          0.4
        );
      } else if (
        revenueWarningPercent > 0 &&
        rollingRevenueDropPercent >=
          revenueWarningPercent
      ) {
        deduct(
          "rolling_revenue_decline",

          `The latest three-month average revenue is ${rollingRevenueDropPercent.toFixed(1)}% below the preceding three-month average.`,

          weights.revenueMomentum *
          0.2
        );
      }
    }
  );

  const completionRatePercent =
    totalBookings > 0
      ? Number(
          (
            completedBookings /
            totalBookings *
            100
          ).toFixed(1)
        )
      : 0;

  const cancellationRatePercent =
    totalBookings > 0
      ? Number(
          (
            cancelledBookings /
            totalBookings *
            100
          ).toFixed(1)
        )
      : 0;

  const cancellationWarningPercent =
    Math.max(
      0,

      Number(
        insightSettings
          .cancellationWarningPercent ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .cancellationWarningPercent
      )
    );

  addComponent(
    "booking_outcomes",
    "Booking Outcomes",
    weights.bookingOutcomes,
    deduct => {
      if (totalBookings <= 0) {
        deduct(
          "no_outcome_history",
          "No eligible booking outcomes are available.",
          weights.bookingOutcomes
        );

        return;
      }

      if (
        completionRatePercent < 30
      ) {
        deduct(
          "low_completion_rate",

          `The completion rate is ${completionRatePercent.toFixed(1)}%.`,

          weights.bookingOutcomes *
          0.4
        );
      } else if (
        completionRatePercent < 60
      ) {
        deduct(
          "moderate_completion_rate",

          `The completion rate is ${completionRatePercent.toFixed(1)}%.`,

          weights.bookingOutcomes *
          0.2
        );
      }

      if (
        cancellationRatePercent >=
        Math.min(
          100,
          cancellationWarningPercent *
          1.5
        )
      ) {
        deduct(
          "severe_cancellation_rate",

          `The cancellation rate is ${cancellationRatePercent.toFixed(1)}%.`,

          weights.bookingOutcomes *
          0.7
        );
      } else if (
        cancellationRatePercent >=
        cancellationWarningPercent
      ) {
        deduct(
          "high_cancellation_rate",

          `The cancellation rate is ${cancellationRatePercent.toFixed(1)}%.`,

          weights.bookingOutcomes *
          0.4
        );
      }
    }
  );

  const inventoryItems =
    Array.isArray(lowStockItems)
      ? lowStockItems
      : [];

  const outOfStockCount =
    inventoryItems.filter(
      item =>
        item.stock_level ===
        "out_of_stock"
    ).length;

  const criticalStockCount =
    inventoryItems.filter(
      item =>
        item.stock_level ===
        "critical"
    ).length;

  const lowStockCount =
    inventoryItems.filter(
      item =>
        item.stock_level ===
        "low"
    ).length;

  addComponent(
    "inventory_readiness",
    "Inventory Readiness",
    weights.inventoryReadiness,
    deduct => {
      if (outOfStockCount > 0) {
        deduct(
          "out_of_stock_items",

          `${outOfStockCount} item(s) are out of stock.`,

          weights.inventoryReadiness *
          0.35 *
          outOfStockCount
        );
      }

      if (
        criticalStockCount > 0
      ) {
        deduct(
          "critical_stock_items",

          `${criticalStockCount} item(s) have critical stock levels.`,

          weights.inventoryReadiness *
          0.2 *
          criticalStockCount
        );
      }

      if (lowStockCount > 0) {
        deduct(
          "low_stock_items",

          `${lowStockCount} item(s) have low stock levels.`,

          weights.inventoryReadiness *
          0.08 *
          lowStockCount
        );
      }
    }
  );

  const score = Math.max(
    0,
    Math.min(
      100,

      Math.round(
        components.reduce(
          (sum, component) =>
            sum +
            component.score,
          0
        )
      )
    )
  );

  const status =
    getBusinessHealthStatus(
      score
    );

  const attentionComponents =
    [...components]
      .filter(
        component =>
          component.maximum > 0 &&
          component.score /
            component.maximum <
            0.75
      )
      .sort(
        (a, b) =>
          a.score / a.maximum -
          b.score / b.maximum
      );

  const summary =
    attentionComponents.length > 0
      ? `${status.label}. ${attentionComponents[0].label} is the main area requiring review based on the verified metrics.`
      : `${status.label}. No major deduction was identified across the configured health components.`;

  return {
    score,
    status: status.label,
    statusKey: status.key,

    methodologyVersion:
      String(
        insightSettings
          .methodologyVersion ||
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .methodologyVersion
      ),

    summary,
    weights,
    components,

    metrics: {
      completionRatePercent,
      cancellationRatePercent,

      recentRevenueAverage:
        Number(
          recentRevenueAverage
            .toFixed(2)
        ),

      previousRevenueAverage:
        Number(
          previousRevenueAverage
            .toFixed(2)
        ),

      rollingRevenueDropPercent,
      recentZeroRevenueMonths,
      paymentRiskCounts,
      outOfStockCount,
      criticalStockCount,
      lowStockCount
    }
  };
}

module.exports = {
  buildRevenueMomentumMetrics,
  buildBusinessHealthScore
};