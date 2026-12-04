const {
  boundedText,
  safeNavigationBlock,
  validateChartBlock
} = require("./workspace-validation");

const MONTH_LABELS = Object.freeze([
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]);

const METRICS = Object.freeze({
  revenue: { label: "Collected Revenue", unit: "currency", valueKey: "collected_revenue" },
  package_revenue: { label: "Packages", unit: "currency", valueKey: "collected_revenue" },
  sales_order_revenue: { label: "Shop Items", unit: "currency", valueKey: "collected_revenue" },
  bookings: { label: "Bookings", unit: "count", valueKey: "booking_count" }
});

function finiteNumber(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCurrency(value) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(finiteNumber(value));
}

function formatMetricValue(value, unit) {
  return unit === "currency"
    ? formatCurrency(value)
    : new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 }).format(finiteNumber(value));
}

function metricForResult(result) {
  const request = result?.workspaceRequest || {};
  if (request.name === "get_booking_series") return "bookings";
  if (request.name === "get_package_revenue_performance") return "package_revenue";
  if (["get_revenue_series", "get_revenue_summary_range"].includes(request.name)) {
    if (request.arguments?.category === "Packages") return "package_revenue";
    if (request.arguments?.category === "Shop Items") return "sales_order_revenue";
    return "revenue";
  }
  return "";
}

function primaryPeriods(periods) {
  const trusted = (Array.isArray(periods) ? periods : []).filter(period =>
    period && period.key !== "comparison_span" && period.startDate && period.endDate
  );
  return trusted.length ? trusted.slice(0, 3) : [];
}

function monthKeys(startDate, endDate) {
  const keys = [];
  const [startYear, startMonth] = String(startDate).split("-").map(Number);
  const [endYear, endMonth] = String(endDate).split("-").map(Number);
  if (!startYear || !startMonth || !endYear || !endMonth) return keys;
  let year = startYear;
  let month = startMonth;
  while ((year < endYear || (year === endYear && month <= endMonth)) && keys.length < 24) {
    keys.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

function requestCoversPeriod(request, period) {
  const args = request?.arguments || {};
  return Boolean(args.startDate && args.endDate && args.startDate <= period.startDate && args.endDate >= period.endDate);
}

function rowMonthKey(row) {
  const value = String(row?.period || row?.bucket_key || "");
  return /^\d{4}-\d{2}/.test(value) ? value.slice(0, 7) : "";
}

function rowsForPeriod(result, period) {
  if (!requestCoversPeriod(result?.workspaceRequest, period)) return [];
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  if (result.workspaceRequest?.name === "get_package_revenue_performance") {
    const args = result.workspaceRequest.arguments || {};
    return args.startDate === period.startDate && args.endDate === period.endDate ? rows : [];
  }
  const startMonth = period.startDate.slice(0, 7);
  const endMonth = period.endDate.slice(0, 7);
  const datedRows = rows.filter(row => rowMonthKey(row));
  if (!datedRows.length) return rows;
  return datedRows.filter(row => {
    const key = rowMonthKey(row);
    return key >= startMonth && key <= endMonth;
  });
}

function totalForPeriod(results, metric, period) {
  const definition = METRICS[metric];
  const matching = results.filter(result => metricForResult(result) === metric && requestCoversPeriod(result.workspaceRequest, period));
  if (!matching.length) return null;
  return matching.reduce((total, result) => total + rowsForPeriod(result, period)
    .reduce((subtotal, row) => subtotal + finiteNumber(row[definition.valueKey]), 0), 0);
}

function monthlyValues(results, metric, period) {
  const definition = METRICS[metric];
  const keys = monthKeys(period.startDate, period.endDate);
  const values = new Map(keys.map(key => [key, 0]));
  let hasSeries = false;
  results.filter(result => metricForResult(result) === metric).forEach(result => {
    if (!["get_revenue_series", "get_booking_series"].includes(result.workspaceRequest?.name)) return;
    if (!requestCoversPeriod(result.workspaceRequest, period)) return;
    hasSeries = true;
    rowsForPeriod(result, period).forEach(row => {
      const key = rowMonthKey(row);
      if (values.has(key)) values.set(key, values.get(key) + finiteNumber(row[definition.valueKey]));
    });
  });
  return hasSeries ? { keys, values: keys.map(key => values.get(key) || 0) } : null;
}

function percentageChange(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function metricSummary(results, metric, periods) {
  const definition = METRICS[metric];
  if (!definition) return null;
  const values = periods.map(period => totalForPeriod(results, metric, period));
  if (values.every(value => value === null)) return null;
  const normalized = values.map(value => value === null ? 0 : finiteNumber(value));
  const previous = normalized[0] ?? 0;
  const current = normalized[1];
  const difference = current === undefined ? null : current - previous;
  return {
    metric,
    label: definition.label,
    unit: definition.unit,
    periods: periods.map((period, index) => ({
      key: period.key,
      label: period.label,
      startDate: period.startDate,
      endDate: period.endDate,
      value: normalized[index]
    })),
    difference,
    percentageChange: difference === null ? null : percentageChange(previous, current)
  };
}

function comparisonCard(summary) {
  const fields = summary.periods.map(period => ({
    label: period.label,
    value: formatMetricValue(period.value, summary.unit)
  }));
  if (summary.difference !== null) {
    fields.push({ label: "Difference", value: formatMetricValue(summary.difference, summary.unit) });
    fields.push({
      label: "Percentage Change",
      value: summary.percentageChange === null ? "Not available when the previous period is zero" : `${summary.percentageChange.toFixed(1)}%`
    });
  }
  return {
    type: "card",
    title: `${summary.label} ${summary.periods.length > 1 ? "Comparison" : "Summary"}`,
    fields
  };
}

function comparisonChart(results, summary, periods) {
  const series = periods.map(period => monthlyValues(results, summary.metric, period));
  if (series.every(value => !value)) return null;
  const seriesLengths = series.map(value => value?.values.length || 0).filter(Boolean);
  const pointCount = periods.length > 1 ? Math.min(...seriesLengths) : Math.max(...seriesLengths);
  if (!pointCount || pointCount > 24) return null;
  const referenceKeys = (series.find(value => value?.keys.length >= pointCount)?.keys || []).slice(0, pointCount);
  const alignedCalendarMonths = periods.every(period => period.startDate.slice(5, 7) === periods[0].startDate.slice(5, 7));
  const labels = referenceKeys.map((key, index) => {
    if (!alignedCalendarMonths) return `Month ${index + 1}`;
    const [year, month] = key.split("-").map(Number);
    const monthLabel = MONTH_LABELS[month - 1] || key;
    return pointCount > 12 ? `${monthLabel} ${year}` : monthLabel;
  });
  const chart = {
    type: "chart",
    chartType: "line",
    title: `${summary.label} by Month`,
    valueFormat: summary.unit,
    labels,
    datasets: periods.map((period, index) => ({
      label: boundedText(period.label, 60),
      values: Array.from({ length: pointCount }, (_value, pointIndex) => series[index]?.values[pointIndex] || 0)
    }))
  };
  return validateChartBlock(chart);
}

function packageSalesMatrix(summaries) {
  const packages = summaries.find(summary => summary.metric === "package_revenue");
  const salesOrders = summaries.find(summary => summary.metric === "sales_order_revenue");
  if (!packages || !salesOrders || packages.periods.length !== salesOrders.periods.length) return null;
  const periods = packages.periods;
  const columns = [{ key: "source", label: "Revenue Source" }];
  periods.forEach((_period, index) => columns.push({ key: `period_${index + 1}`, label: periods[index].label }));
  if (periods.length > 1) {
    columns.push({ key: "difference", label: "Difference" });
    columns.push({ key: "percentage_change", label: "Percentage Change" });
  }
  const rows = [packages, salesOrders].map(summary => {
    const row = { source: summary.label };
    summary.periods.forEach((period, index) => { row[`period_${index + 1}`] = formatCurrency(period.value); });
    if (periods.length > 1) {
      row.difference = formatCurrency(summary.difference);
      row.percentage_change = summary.percentageChange === null ? "Not available" : `${summary.percentageChange.toFixed(1)}%`;
    }
    return row;
  });
  const chart = validateChartBlock({
    type: "chart",
    chartType: "bar",
    title: "Package and Sales Order Collected Revenue",
    valueFormat: "currency",
    labels: [packages.label, salesOrders.label],
    datasets: periods.map((_period, index) => ({
      label: periods[index].label,
      values: [packages.periods[index].value, salesOrders.periods[index].value]
    }))
  });
  return {
    blocks: [{ type: "table", title: "Collected Revenue Comparison", columns, rows }, chart].filter(Boolean),
    summary: { packages, salesOrders }
  };
}

function combineWorkspaceResults(results, periods) {
  const trustedResults = Array.isArray(results) ? results.slice(0, 3) : [];
  const selectedPeriods = primaryPeriods(periods);
  const metricNames = [...new Set(trustedResults.map(metricForResult).filter(Boolean))];
  const summaries = metricNames.map(metric => metricSummary(trustedResults, metric, selectedPeriods)).filter(Boolean);
  if (!summaries.length) return { blocks: [], summary: null };

  if (metricNames.includes("package_revenue") && metricNames.includes("sales_order_revenue")) {
    const matrix = packageSalesMatrix(summaries);
    if (matrix) return matrix;
  }

  const blocks = [];
  summaries.forEach(summary => {
    if (summary.metric === "package_revenue" && summary.periods.length === 1 &&
        trustedResults.some(result => result.workspaceRequest?.name === "get_package_revenue_performance")) return;
    blocks.push(comparisonCard(summary));
    const chart = comparisonChart(trustedResults, summary, selectedPeriods);
    if (chart) blocks.push(chart);
  });
  return {
    blocks: blocks.slice(0, 6),
    summary: Object.fromEntries(summaries.map(summary => [summary.metric, summary]))
  };
}

function blocksFromWorkspaceResults(composition, results, fallbackBlocks) {
  const composed =
    Array.isArray(composition?.blocks)
      ? composition.blocks
      : [];

  const selectedBlocks =
    composed.length
      ? [...composed]
      : [
          ...(Array.isArray(fallbackBlocks)
            ? fallbackBlocks
            : [])
        ];

  const blocks = [];
  const navigationSeen = new Set();

  selectedBlocks.forEach(block => {
    if (block?.type !== "navigation") {
      blocks.push(block);
      return;
    }

    const navigationReference = block.evidence ? {
      type: "booking",
      id: block.evidence.bookingId,
      code: block.evidence.bookingCode
    } : null;
    const navigation = safeNavigationBlock(block.destination, block.label, navigationReference);
    if (!navigation || navigationSeen.has(navigation.page)) return;

    navigationSeen.add(navigation.page);
    blocks.push(navigation);
  });

  (Array.isArray(results) ? results : [])
    .forEach(result => {
      const navigation =
        safeNavigationBlock(
          result?.navigation,
          "",
          result?.reference
        );

      if (
        !navigation ||
        navigationSeen.has(
          navigation.page
        )
      ) {
        return;
      }

      navigationSeen.add(
        navigation.page
      );

      blocks.push(navigation);
    });

  return blocks.slice(0, 7);
}

module.exports = {
  METRICS,
  formatCurrency,
  metricForResult,
  primaryPeriods,
  combineWorkspaceResults,
  blocksFromWorkspaceResults
};
