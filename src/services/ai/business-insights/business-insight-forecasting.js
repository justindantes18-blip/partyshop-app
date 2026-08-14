const {
  monthKeyToDate,
  dateToMonthKey,
  dateToMonthLabel,
  addMonths,
  getMonthStart,
  getMonthDistance
} = require("./business-insight-periods");

const FORECAST_MODEL =
  "Seasonal Linear Regression with Ridge Stabilization";
const FORECAST_RANGE_PERCENTILE = 0.68;
const MIN_HORIZON_ERROR_SAMPLES = 6;
const MIN_FORECAST_BACKTEST_TRAINING_MONTHS = 12;

function createBusinessInsightForecasting({ toNumber }) {
  function buildCompletedMonthlySeries(
    rows = [],
    valueKey = "value",
    now = new Date()
  ) {
    const currentMonthStart = getMonthStart(now);
    const lastCompletedMonth = addMonths(currentMonthStart, -1);
    const valuesByMonth = new Map();

    for (const row of Array.isArray(rows) ? rows : []) {
      const date = monthKeyToDate(row?.month_key);

      if (!date || date >= currentMonthStart) continue;

      valuesByMonth.set(
        dateToMonthKey(date),
        Math.max(0, toNumber(row?.[valueKey]))
      );
    }

    if (!valuesByMonth.size) return [];

    const firstMonth = Array.from(valuesByMonth.keys())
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
        [valueKey]: valuesByMonth.get(monthKey) || 0,
        is_complete: true
      });
    }

    return completedSeries;
  }

  function average(values = []) {
    return values.length
      ? values.reduce((sum, value) => sum + Number(value || 0), 0) /
          values.length
      : 0;
  }

  function roundMetric(value) {
    return Number(Math.max(0, Number(value || 0)).toFixed(2));
  }

  function clampScore(value) {
    const number = Number(value);
    return Number.isFinite(number)
      ? Math.max(0, Math.min(100, Math.round(number)))
      : null;
  }

  function quantile(values = [], percentile = 0.8) {
    const sorted = values
      .map(Number)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);

    if (!sorted.length) return 0;

    const position = (sorted.length - 1) * percentile;
    const lowerIndex = Math.floor(position);
    const upperIndex = Math.ceil(position);

    if (lowerIndex === upperIndex) return sorted[lowerIndex];

    const weight = position - lowerIndex;
    return (
      sorted[lowerIndex] * (1 - weight) + sorted[upperIndex] * weight
    );
  }

  function buildSeasonalRegressionFeatures(date, index, trainingLength) {
    const seasonalAngle = (2 * Math.PI * date.getMonth()) / 12;
    const normalizedTime = index / Math.max(1, trainingLength - 1);

    return [
      1,
      normalizedTime,
      Math.sin(seasonalAngle),
      Math.cos(seasonalAngle)
    ];
  }

  function solveLinearSystem(matrix = [], vector = []) {
    const size = matrix.length;
    if (!size || vector.length !== size) return null;

    const augmented = matrix.map((row, index) => [
      ...row.map(value => Number(value || 0)),
      Number(vector[index] || 0)
    ]);

    for (let column = 0; column < size; column += 1) {
      let pivotRow = column;

      for (let row = column + 1; row < size; row += 1) {
        if (
          Math.abs(augmented[row][column]) >
          Math.abs(augmented[pivotRow][column])
        ) {
          pivotRow = row;
        }
      }

      if (Math.abs(augmented[pivotRow][column]) < 1e-12) return null;

      if (pivotRow !== column) {
        [augmented[column], augmented[pivotRow]] = [
          augmented[pivotRow],
          augmented[column]
        ];
      }

      const pivotValue = augmented[column][column];
      for (let item = column; item <= size; item += 1) {
        augmented[column][item] /= pivotValue;
      }

      for (let row = 0; row < size; row += 1) {
        if (row === column) continue;
        const factor = augmented[row][column];

        for (let item = column; item <= size; item += 1) {
          augmented[row][item] -= factor * augmented[column][item];
        }
      }
    }

    return augmented.map(row => row[size]);
  }

  function fitRidgeRegression(
    featureRows = [],
    targetValues = [],
    lambda = 0.25
  ) {
    if (!featureRows.length || featureRows.length !== targetValues.length) {
      return null;
    }

    const featureCount = featureRows[0].length;
    const xtx = Array.from({ length: featureCount }, () =>
      Array(featureCount).fill(0)
    );
    const xty = Array(featureCount).fill(0);

    featureRows.forEach((features, rowIndex) => {
      const target = Number(targetValues[rowIndex] || 0);

      for (let i = 0; i < featureCount; i += 1) {
        xty[i] += features[i] * target;
        for (let j = 0; j < featureCount; j += 1) {
          xtx[i][j] += features[i] * features[j];
        }
      }
    });

    for (let index = 0; index < featureCount; index += 1) {
      xtx[index][index] += index === 0 ? lambda * 0.01 : lambda;
    }

    return solveLinearSystem(xtx, xty);
  }

  function predictRegression(coefficients = [], features = []) {
    return features.reduce(
      (sum, value, index) =>
        sum + value * Number(coefficients[index] || 0),
      0
    );
  }

  function fitSeries(rows) {
    const targetValues = rows.map(row => row.value);
    const features = rows.map((row, index) =>
      buildSeasonalRegressionFeatures(row.date, index, rows.length)
    );
    const coefficients = fitRidgeRegression(features, targetValues);
    return { targetValues, features, coefficients };
  }

  function buildValidationResiduals(cleanRows, horizonMonths) {
    const residualsByHorizon = Array.from(
      { length: horizonMonths },
      () => []
    );

    // Seasonal validation starts only after one complete annual cycle. Shorter
    // histories cannot support a genuine rolling holdout and use the fitted
    // residual fallback below instead.
    const minimumTrainingLength = Math.min(
      cleanRows.length,
      MIN_FORECAST_BACKTEST_TRAINING_MONTHS
    );

    for (
      let validationIndex = minimumTrainingLength;
      validationIndex < cleanRows.length;
      validationIndex += 1
    ) {
      const trainingRows = cleanRows.slice(0, validationIndex);
      const fitted = fitSeries(trainingRows);
      if (!fitted.coefficients) continue;

      for (let horizonIndex = 0; horizonIndex < horizonMonths; horizonIndex += 1) {
        const targetIndex = validationIndex + horizonIndex;
        const validationRow = cleanRows[targetIndex];
        if (!validationRow) break;

        const features = buildSeasonalRegressionFeatures(
          validationRow.date,
          targetIndex,
          trainingRows.length
        );
        const predicted = Math.max(
          0,
          predictRegression(fitted.coefficients, features)
        );
        residualsByHorizon[horizonIndex].push(
          validationRow.value - predicted
        );
      }
    }

    if (residualsByHorizon[0].length) {
      return {
        residuals: residualsByHorizon[0],
        residualsByHorizon,
        pooledResiduals: residualsByHorizon.flat(),
        method: "rolling_origin_backtest"
      };
    }

    // Very short valid series cannot support a rolling holdout. In that case,
    // fitted residuals are used and the reliability explanation says so.
    const fitted = fitSeries(cleanRows);
    if (!fitted.coefficients) {
      return {
        residuals: [],
        residualsByHorizon,
        pooledResiduals: [],
        method: "unavailable"
      };
    }

    const fittedResiduals = fitted.features.map(
      (features, index) =>
        cleanRows[index].value -
        Math.max(0, predictRegression(fitted.coefficients, features))
    );

    return {
      residuals: fittedResiduals,
      residualsByHorizon,
      pooledResiduals: fittedResiduals,
      method: "fitted_residual_fallback"
    };
  }

  function getReliability({
    historyMonths,
    sampleCount,
    normalizedRmse,
    forecastHorizonMonths = 0,
    validationMethod,
    available
  }) {
    if (!available) {
      return {
        label: "Lower reliability",
        explanation:
          "A forecast is unavailable because there is not enough completed monthly history.",
        uncertaintyBehavior:
          "No estimate range is shown until the minimum history requirement is met."
      };
    }

    let label = "Lower reliability";
    if (
      historyMonths >= 24 &&
      sampleCount >= 8 &&
      normalizedRmse <= 0.35 &&
      forecastHorizonMonths <= 6
    ) {
      label = "Higher reliability";
    } else if (
      historyMonths >= 12 &&
      sampleCount >= 5 &&
      normalizedRmse <= 0.75
    ) {
      label = "Moderate reliability";
    }

    const validationText =
      validationMethod === "rolling_origin_backtest"
        ? "rolling historical holdouts"
        : "fitted residuals because the history is too short for holdout checks";
    const uncertaintyBehavior =
      validationMethod === "rolling_origin_backtest"
        ? "Estimate ranges use the 68th percentile of rolling-origin forecast errors for each horizon, using validation folds with at least one full year of historical training data. Horizons with fewer than six samples use the pooled error percentile."
        : "Estimate ranges use the pooled 68th percentile of fitted residuals because the history is too short for rolling-origin validation with one full year of training data.";

    return {
      label,
      explanation:
        `${label} reflects ${historyMonths} completed months and ` +
        `${sampleCount} error sample(s) from ${validationText}, together with ` +
        `the measured validation error and ${forecastHorizonMonths}-month horizon. ` +
        "It is not a probability.",
      uncertaintyBehavior
    };
  }

  function unavailableForecast(method, note, historyMonths, horizonMonths) {
    const reliability = getReliability({
      historyMonths,
      sampleCount: 0,
      normalizedRmse: Infinity,
      forecastHorizonMonths: horizonMonths,
      validationMethod: "unavailable",
      available: false
    });

    return {
      status: "unavailable",
      method,
      model: FORECAST_MODEL,
      historyMonthsUsed: historyMonths,
      forecastHorizonMonths: horizonMonths,
      validation: { mae: null, rmse: null, fitScore: null, sampleCount: 0 },
      reliability,
      note,
      points: [],

      // Compatibility fields for saved snapshots and older clients.
      historicalMonthsUsed: historyMonths,
      confidence: "insufficient",
      confidenceLabel: reliability.label,
      modelQuality: { meanAbsoluteError: null, rmse: null, fitScore: null }
    };
  }

  function buildMonthlyForecast(
    rows = [],
    valueKey = "value",
    outputKey = "forecast_value",
    monthsAhead = 3,
    forecastStartDate = null,
    minimumHistoryMonths = 2
  ) {
    const horizonMonths = Math.max(1, Math.floor(Number(monthsAhead) || 1));
    const cleanRows = (Array.isArray(rows) ? rows : [])
      .map(row => ({
        value: Math.max(0, toNumber(row?.[valueKey])),
        date: monthKeyToDate(row?.month_key)
      }))
      .filter(row => row.date)
      .sort((a, b) => a.date - b.date);
    const minimumRequired = Math.max(
      2,
      Math.floor(Number(minimumHistoryMonths) || 2)
    );

    if (!cleanRows.length) {
      return unavailableForecast(
        "no_historical_data",
        "No completed historical monthly data is available yet.",
        0,
        horizonMonths
      );
    }

    if (cleanRows.length < minimumRequired) {
      return unavailableForecast(
        "not_enough_training_data",
        `At least ${minimumRequired} completed monthly records are required before a forecast can be generated.`,
        cleanRows.length,
        horizonMonths
      );
    }

    const fitted = fitSeries(cleanRows);
    if (!fitted.coefficients) {
      return unavailableForecast(
        "model_training_failed",
        "The forecasting model could not be trained from the available data.",
        cleanRows.length,
        horizonMonths
      );
    }

    const validationResult = buildValidationResiduals(
      cleanRows,
      horizonMonths
    );
    const residuals = validationResult.residuals;
    const absoluteErrors = residuals.map(Math.abs);
    const mae = average(absoluteErrors);
    const rmse = Math.sqrt(average(residuals.map(value => value ** 2)));
    const meanActual = average(cleanRows.map(row => Math.abs(row.value)));
    const normalizedRmse = meanActual > 0 ? rmse / meanActual : rmse > 0 ? 1 : 0;
    const fitScore = clampScore(100 - normalizedRmse * 100);
    const pooledAbsoluteErrors = validationResult.pooledResiduals.map(Math.abs);
    const pooledPlanningRadius = quantile(
      pooledAbsoluteErrors.length ? pooledAbsoluteErrors : absoluteErrors,
      FORECAST_RANGE_PERCENTILE
    );
    const horizonSampleCounts = validationResult.residualsByHorizon.map(
      horizonResiduals => horizonResiduals.length
    );
    const rawPlanningErrorRadii = validationResult.residualsByHorizon.map(
      horizonResiduals => {
        const horizonAbsoluteErrors = horizonResiduals.map(Math.abs);
        return (
          horizonAbsoluteErrors.length >= MIN_HORIZON_ERROR_SAMPLES
            ? quantile(horizonAbsoluteErrors, FORECAST_RANGE_PERCENTILE)
            : pooledPlanningRadius
        );
      }
    );
    const planningErrorRadii = rawPlanningErrorRadii.reduce(
      (smoothedRadii, rawRadius, index) => {
        const previousRadius = smoothedRadii[index - 1];
        smoothedRadii.push(
          index === 0
            ? rawRadius
            : Math.max(rawRadius, previousRadius * 0.9)
        );
        return smoothedRadii;
      },
      []
    );
    const isBookingForecast = /booking/i.test(`${valueKey} ${outputKey}`);
    const roundValue = value =>
      isBookingForecast
        ? Math.max(0, Math.round(Number(value || 0)))
        : roundMetric(value);
    const lastRow = cleanRows[cleanRows.length - 1];
    const requestedStart =
      forecastStartDate instanceof Date &&
      Number.isFinite(forecastStartDate.getTime())
        ? getMonthStart(forecastStartDate)
        : addMonths(lastRow.date, 1);
    const firstForecastDate =
      requestedStart > lastRow.date ? requestedStart : addMonths(lastRow.date, 1);
    const points = [];

    for (let index = 0; index < horizonMonths; index += 1) {
      const futureDate = addMonths(firstForecastDate, index);
      const futureIndex =
        cleanRows.length - 1 + getMonthDistance(lastRow.date, futureDate);
      const features = buildSeasonalRegressionFeatures(
        futureDate,
        futureIndex,
        cleanRows.length
      );
      const rawExpected = Math.max(
        0,
        predictRegression(fitted.coefficients, features)
      );
      const width = planningErrorRadii[index] || 0;
      const expected = roundValue(rawExpected);
      const lowerEstimate = roundValue(Math.max(0, rawExpected - width));
      const upperEstimate = Math.max(
        lowerEstimate,
        roundValue(rawExpected + width)
      );

      points.push({
        monthKey: dateToMonthKey(futureDate),
        monthLabel: dateToMonthLabel(futureDate),
        expected,
        lowerEstimate,
        upperEstimate,
        horizonMonthsAhead: index + 1,

        // Compatibility fields. New code must use the canonical fields above.
        month_key: dateToMonthKey(futureDate),
        month_label: dateToMonthLabel(futureDate),
        [outputKey]: expected,
        is_forecast: true
      });
    }

    const reliability = getReliability({
      historyMonths: cleanRows.length,
      sampleCount: residuals.length,
      normalizedRmse,
      forecastHorizonMonths: horizonMonths,
      validationMethod: validationResult.method,
      available: true
    });
    const validation = {
      mae: roundMetric(mae),
      rmse: roundMetric(rmse),
      fitScore,
      sampleCount: residuals.length,
      method: validationResult.method,
      range: {
        method: validationResult.method === "rolling_origin_backtest"
          ? "rolling_origin_12m_min_horizon_absolute_error_p68"
          : "fitted_residual_absolute_error_p68_fallback",
        percentile: FORECAST_RANGE_PERCENTILE,
        minimumHorizonSampleCount: MIN_HORIZON_ERROR_SAMPLES,
        minimumBacktestTrainingMonths:
          MIN_FORECAST_BACKTEST_TRAINING_MONTHS,
        pooledSampleCount: pooledAbsoluteErrors.length,
        horizonSampleCounts,
        planningErrorRadii: planningErrorRadii.map(roundMetric)
      }
    };

    return {
      status: "available",
      method: "seasonal_regression_forecast",
      model: FORECAST_MODEL,
      historyMonthsUsed: cleanRows.length,
      forecastHorizonMonths: horizonMonths,
      validation,
      reliability,
      note: reliability.explanation,
      points,

      // Compatibility fields for saved snapshots and older clients.
      historicalMonthsUsed: cleanRows.length,
      confidence: reliability.label.toLowerCase().split(" ")[0],
      confidenceLabel: reliability.label,
      modelQuality: {
        meanAbsoluteError: validation.mae,
        rmse: validation.rmse,
        fitScore: validation.fitScore
      }
    };
  }

  return { buildCompletedMonthlySeries, buildMonthlyForecast };
}

module.exports = { createBusinessInsightForecasting };
