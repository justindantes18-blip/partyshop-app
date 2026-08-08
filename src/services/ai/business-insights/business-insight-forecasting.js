const {
  monthKeyToDate,
  dateToMonthKey,
  dateToMonthLabel,
  addMonths,
  getMonthStart,
  getMonthDistance
} = require("./business-insight-periods");

function createBusinessInsightForecasting({
  toNumber
}) {
    function buildCompletedMonthlySeries(
      rows = [],
      valueKey = "value",
      now = new Date()
    ) {
      const currentMonthStart = getMonthStart(now);
    
      const lastCompletedMonth = addMonths(
        currentMonthStart,
        -1
      );
    
      const valuesByMonth = new Map();
    
      for (const row of Array.isArray(rows) ? rows : []) {
        const date = monthKeyToDate(row?.month_key);
    
        // Exclude the current incomplete month
        // and any future months.
        if (!date || date >= currentMonthStart) {
          continue;
        }
    
        valuesByMonth.set(
          dateToMonthKey(date),
          toNumber(row?.[valueKey])
        );
      }
    
      if (!valuesByMonth.size) {
        return [];
      }
    
      const firstMonth = Array.from(
        valuesByMonth.keys()
      )
        .map(monthKeyToDate)
        .filter(Boolean)
        .sort((a, b) => a - b)[0];
    
      const completedSeries = [];
    
      for (
        let cursor = new Date(firstMonth);
        cursor <= lastCompletedMonth;
        cursor = addMonths(cursor, 1)
      ) {
        const monthKey = dateToMonthKey(cursor);
    
        completedSeries.push({
          month_key: monthKey,
          month_label: dateToMonthLabel(cursor),
    
          // Missing calendar months become zero.
          [valueKey]:
            valuesByMonth.get(monthKey) || 0,
    
          is_complete: true
        });
      }
    
      return completedSeries;
    }
    
    function getForecastConfidence(
      recordCount = 0,
      minimumHistoryMonths = 2
    ) {
      const minimumRequired = Math.max(
        2,
        Math.floor(
          Number(minimumHistoryMonths) || 2
        )
      );
    
      if (recordCount < minimumRequired) {
        return {
          level: "insufficient",
          label:
            "Insufficient historical coverage",
    
          note:
            `At least ${minimumRequired} completed ` +
            `monthly records are required before ` +
            `a forecast can be generated.`
        };
      }
    
      if (recordCount >= 24) {
        return {
          level: "good",
          label: "Good historical coverage",
    
          note:
            "Forecast is supported by at least " +
            "two years of monthly historical data."
        };
      }
    
      if (recordCount >= 12) {
        return {
          level: "moderate",
          label: "Moderate historical coverage",
    
          note:
            "Forecast is supported by at least " +
            "one year of monthly historical data."
        };
      }
    
      if (recordCount >= 6) {
        return {
          level: "limited",
          label: "Limited historical coverage",
    
          note:
            "Forecast can be generated, but more " +
            "monthly records will improve reliability."
        };
      }
    
      return {
        level: "very_limited",
        label: "Very limited historical coverage",
    
        note:
          "Forecast is a rough estimate because " +
          "only limited monthly history is available."
      };
    }
    
    function forecastAverage(values = []) {
      const cleanValues = values
        .map(value => Number(value || 0))
        .filter(value => !Number.isNaN(value));
    
      if (!cleanValues.length) return 0;
    
      return cleanValues.reduce((sum, value) => sum + value, 0) / cleanValues.length;
    }

    function clampForecastScore(value) {
  const n = Number(value || 0);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function buildSeasonalRegressionFeatures(date, index, trainingLength) {
  const monthIndex = date.getMonth(); // 0 = January, 11 = December
  const seasonalAngle = (2 * Math.PI * monthIndex) / 12;

  const denominator = Math.max(1, trainingLength - 1);
  const normalizedTime = index / denominator;

  return [
    1, // intercept
    normalizedTime, // learned trend over time
    Math.sin(seasonalAngle), // learned seasonal pattern
    Math.cos(seasonalAngle) // learned seasonal pattern
  ];
}

function solveLinearSystem(matrix = [], vector = []) {
  const n = matrix.length;

  if (!n || vector.length !== n) return null;

  const augmented = matrix.map((row, i) => [
    ...row.map(value => Number(value || 0)),
    Number(vector[i] || 0)
  ]);
  
  for (let col = 0; col < n; col++) {
    let pivotRow = col;

    for (let row = col + 1; row < n; row++) {
      if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivotRow][col])) {
        pivotRow = row;
      }
    }

    if (Math.abs(augmented[pivotRow][col]) < 1e-12) {
      return null;
    }

    if (pivotRow !== col) {
      const temp = augmented[col];
      augmented[col] = augmented[pivotRow];
      augmented[pivotRow] = temp;
    }

    const pivotValue = augmented[col][col];

    for (let j = col; j <= n; j++) {
      augmented[col][j] /= pivotValue;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;

      const factor = augmented[row][col];

      for (let j = col; j <= n; j++) {
        augmented[row][j] -= factor * augmented[col][j];
      }
    }
  }

  return augmented.map(row => row[n]);
}

function fitRidgeRegression(featureRows = [], targetValues = [], lambda = 0.25) {
  if (!featureRows.length || featureRows.length !== targetValues.length) {
    return null;
  }

  const featureCount = featureRows[0].length;

  const xtx = Array.from({ length: featureCount }, () =>
    Array(featureCount).fill(0)
  );

  const xty = Array(featureCount).fill(0);

  for (let rowIndex = 0; rowIndex < featureRows.length; rowIndex++) {
    const features = featureRows[rowIndex];
    const target = Number(targetValues[rowIndex] || 0);

    for (let i = 0; i < featureCount; i++) {
      xty[i] += features[i] * target;

      for (let j = 0; j < featureCount; j++) {
        xtx[i][j] += features[i] * features[j];
      }
    }
  }

  for (let i = 0; i < featureCount; i++) {
    xtx[i][i] += i === 0 ? lambda * 0.01 : lambda;
  }

  return solveLinearSystem(xtx, xty);
}

function predictRegression(coefficients = [], features = []) {
  return features.reduce((sum, value, index) => {
    return sum + value * Number(coefficients[index] || 0);
  }, 0);
}

function buildMonthlyForecast(
  rows = [],
  valueKey = "value",
  outputKey = "forecast_value",
  monthsAhead = 3,
  forecastStartDate = null,
  minimumHistoryMonths = 2
) {
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,
      value: toNumber(row[valueKey]),
      date: monthKeyToDate(row.month_key)
    }))
    .filter(row => row.date)
    .sort((a, b) => a.date - b.date);

  const minimumRequired = Math.max(
    2,
    Math.floor(
      Number(minimumHistoryMonths) || 2
    )
  );

  const confidence = getForecastConfidence(
    cleanRows.length,
    minimumRequired
  );

  if (!cleanRows.length) {
    return {
      method: "no_historical_data",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: "No historical monthly data is available yet.",
      historicalMonthsUsed: 0,
      points: []
    };
  }

  if (cleanRows.length < minimumRequired) {
    return {
      method: "not_enough_training_data",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: confidence.note,
      historicalMonthsUsed: cleanRows.length,
      points: []
    };
  }

  const trainingLength = cleanRows.length;
  const targetValues = cleanRows.map(row => row.value);

  const featureRows = cleanRows.map((row, index) =>
    buildSeasonalRegressionFeatures(row.date, index, trainingLength)
  );

  const coefficients = fitRidgeRegression(featureRows, targetValues);

  if (!coefficients) {
    return {
      method: "model_training_failed",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: "The forecasting model could not be trained from the available data.",
      historicalMonthsUsed: cleanRows.length,
      points: []
    };
  }

  const fittedValues = featureRows.map(features =>
    Math.max(0, predictRegression(coefficients, features))
  );

  const absoluteErrors = fittedValues.map((value, index) =>
    Math.abs(value - targetValues[index])
  );

  const mae = forecastAverage(absoluteErrors);
  const meanActual = forecastAverage(targetValues.map(value => Math.abs(value)));

  const modelFitScore =
    meanActual > 0
      ? clampForecastScore(100 - (mae / meanActual) * 100)
      : null;

  const lastRow =
    cleanRows[cleanRows.length - 1];

  const points = [];

  const requestedStartDate =
    forecastStartDate instanceof Date &&
    !Number.isNaN(
      forecastStartDate.getTime()
    )
      ? getMonthStart(forecastStartDate)
      : addMonths(lastRow.date, 1);

  const firstForecastDate =
    requestedStartDate > lastRow.date
      ? requestedStartDate
      : addMonths(lastRow.date, 1);

  for (let i = 0; i < monthsAhead; i++) {
    const futureDate = addMonths(
      firstForecastDate,
      i
    );

    const futureIndex =
      trainingLength -
      1 +
      getMonthDistance(
        lastRow.date,
        futureDate
      );

    const futureFeatures =
      buildSeasonalRegressionFeatures(
        futureDate,
        futureIndex,
        trainingLength
      );

    const predictedValue = Math.max(
      0,
      Math.round(
        predictRegression(
          coefficients,
          futureFeatures
        )
      )
    );

    points.push({
      month_key:
        dateToMonthKey(futureDate),

      month_label:
        dateToMonthLabel(futureDate),

      [outputKey]:
        predictedValue,

      is_forecast: true
    });
  }

  return {
    method: "seasonal_regression_forecast",
    model: "Seasonal Linear Regression with Ridge Stabilization",
    confidence: confidence.level,
    confidenceLabel: confidence.label,
    note: confidence.note,
    historicalMonthsUsed: cleanRows.length,
    modelQuality: {
      meanAbsoluteError: Math.round(mae),
      fitScore: modelFitScore
    },
    points
  };
}  return {
    buildCompletedMonthlySeries,
    buildMonthlyForecast
  };
}

module.exports = {
  createBusinessInsightForecasting
};