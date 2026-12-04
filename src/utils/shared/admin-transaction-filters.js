const {
  strictDateOnly,
  businessDateString,
  businessDateRangeToUtcMysqlBounds,
  addDaysToDateOnly
} = require("./date-time");

const ADMIN_DATE_PRESETS = Object.freeze([
  "all",
  "today",
  "this_week",
  "this_month",
  "last_month",
  "this_year",
  "last_year",
  "custom"
]);

function cleanAdminFilter(value) {
  return String(value || "").trim();
}

function padTwo(value) {
  return String(value).padStart(2, "0");
}

function daysInCalendarMonth(year, monthNumber) {
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

function normalizeAdminDatePreset(value) {
  const normalized = cleanAdminFilter(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!normalized) return "";
  if (normalized === "all_dates") return "all";
  return ADMIN_DATE_PRESETS.includes(normalized) ? normalized : "";
}

function normalizeAdminDateRangeInput(value) {
  const raw = cleanAdminFilter(value);

  if (!raw) return "";

  return raw
    .replace(/^(\d{4}-\d{2}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4})\s*(?:to|[-–])\s*(\d{4})$/i, "$1 - $2")
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ");
}

function resolveAdminPresetDateRange(preset, now = new Date()) {
  const normalizedPreset = normalizeAdminDatePreset(preset);
  if (!normalizedPreset || normalizedPreset === "custom") return null;

  if (normalizedPreset === "all") {
    return {
      valid: true,
      mode: "all",
      preset: "all",
      startDate: "",
      endDate: "",
      start: "",
      end: "",
      startBound: null,
      endBoundExclusive: null
    };
  }

  const todayKey =
    typeof now === "string" ? strictDateOnly(now) : businessDateString(now);
  if (!todayKey) return null;

  const [year, month, day] = todayKey.split("-").map(Number);
  let mode = "range";
  let startDate = todayKey;
  let endDate = todayKey;

  if (normalizedPreset === "today") {
    mode = "date";
  } else if (normalizedPreset === "this_week") {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    startDate = addDaysToDateOnly(todayKey, mondayOffset);
    endDate = addDaysToDateOnly(startDate, 6);
    mode = "range";
  } else if (normalizedPreset === "this_month") {
    mode = "month";
    startDate = `${year}-${padTwo(month)}-01`;
    endDate = `${year}-${padTwo(month)}-${padTwo(daysInCalendarMonth(year, month))}`;
  } else if (normalizedPreset === "last_month") {
    mode = "month";
    const targetMonth = month === 1 ? 12 : month - 1;
    const targetYear = month === 1 ? year - 1 : year;
    startDate = `${targetYear}-${padTwo(targetMonth)}-01`;
    endDate = `${targetYear}-${padTwo(targetMonth)}-${padTwo(daysInCalendarMonth(targetYear, targetMonth))}`;
  } else if (normalizedPreset === "this_year") {
    mode = "year";
    startDate = `${year}-01-01`;
    endDate = `${year}-12-31`;
  } else if (normalizedPreset === "last_year") {
    mode = "year";
    startDate = `${year - 1}-01-01`;
    endDate = `${year - 1}-12-31`;
  }

  const utcBounds = businessDateRangeToUtcMysqlBounds(startDate, endDate);
  if (!utcBounds) return null;

  return {
    valid: true,
    mode,
    preset: normalizedPreset,
    startDate,
    endDate,
    start: `${startDate} 00:00:00`,
    end: `${endDate} 23:59:59`,
    startBound: utcBounds.startBound,
    endBoundExclusive: utcBounds.endBoundExclusive
  };
}

function parseStrictBoundaryDate(value, useEnd) {
  const clean = cleanAdminFilter(value);
  if (!clean) return "";

  if (/^\d{4}$/.test(clean)) {
    const year = Number(clean);
    if (year < 1900 || year > 9999) return "";
    return useEnd ? `${year}-12-31` : `${year}-01-01`;
  }

  const monthMatch = /^(\d{4})-(\d{2})$/.exec(clean);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    if (month < 1 || month > 12) return "";
    return useEnd
      ? `${year}-${padTwo(month)}-${padTwo(daysInCalendarMonth(year, month))}`
      : `${year}-${padTwo(month)}-01`;
  }

  return strictDateOnly(clean);
}

function resolveBoundedRange(mode, preset, startDate, endDate) {
  if (!startDate || !endDate) {
    return { valid: false, error: "Choose a valid date range." };
  }
  if (startDate > endDate) {
    return { valid: false, error: "From Date cannot be later than To Date." };
  }
  const utcBounds = businessDateRangeToUtcMysqlBounds(startDate, endDate);
  if (!utcBounds) {
    return { valid: false, error: "Choose a valid date range." };
  }
  return {
    valid: true,
    mode,
    preset,
    startDate,
    endDate,
    start: `${startDate} 00:00:00`,
    end: `${endDate} 23:59:59`,
    startBound: utcBounds.startBound,
    endBoundExclusive: utcBounds.endBoundExclusive
  };
}

function resolveAdminDateRangeFilter(input, options = {}) {
  const now = options.anchor || options.now || new Date();
  const isQueryObj = Boolean(input && typeof input === "object" && !Array.isArray(input));
  const rawRange = isQueryObj ? cleanAdminFilter(input.date_range) : cleanAdminFilter(input);
  const selectedYear = isQueryObj ? cleanAdminFilter(input.selected_year) : "";
  const selectedMonth = isQueryObj ? cleanAdminFilter(input.selected_month) : "";
  const explicitStart = isQueryObj ? cleanAdminFilter(input.start_date || input.date_from) : "";
  const explicitEnd = isQueryObj ? cleanAdminFilter(input.end_date || input.date_to) : "";

  if (explicitStart || explicitEnd) {
    if (!explicitStart || !explicitEnd) {
      return {
        valid: false,
        error: "Please select both From Date and To Date for a custom range."
      };
    }
    const startDate = strictDateOnly(explicitStart);
    const endDate = strictDateOnly(explicitEnd);
    return resolveBoundedRange(startDate === endDate ? "date" : "range", "custom", startDate, endDate);
  }

  if (selectedMonth) {
    const startDate = parseStrictBoundaryDate(selectedMonth, false);
    const endDate = parseStrictBoundaryDate(selectedMonth, true);
    return resolveBoundedRange("month", "", startDate, endDate);
  }

  if (selectedYear) {
    if (!/^\d{4}$/.test(selectedYear)) {
      return { valid: false, error: "Choose a valid year." };
    }
    const startDate = parseStrictBoundaryDate(selectedYear, false);
    const endDate = parseStrictBoundaryDate(selectedYear, true);
    return resolveBoundedRange("year", "", startDate, endDate);
  }

  if (!rawRange) {
    return {
      valid: true,
      mode: "empty",
      preset: "",
      startDate: "",
      endDate: "",
      start: "",
      end: "",
      startBound: null,
      endBoundExclusive: null
    };
  }

  const presetResolved = resolveAdminPresetDateRange(rawRange, now);
  if (presetResolved) return presetResolved;

  if (normalizeAdminDatePreset(rawRange) === "custom") {
    return {
      valid: false,
      error: "Please select both From Date and To Date for a custom range."
    };
  }

  const normalized = normalizeAdminDateRangeInput(rawRange);
  const parts = normalized
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  if (!parts.length || parts.length > 2) {
    return { valid: false, error: "Choose a valid date range." };
  }

  const first = parts[0];
  const second = parts[1] || first;

  if (parts.length === 1 && /^\d{4}$/.test(first)) {
    const startDate = parseStrictBoundaryDate(first, false);
    const endDate = parseStrictBoundaryDate(first, true);
    return resolveBoundedRange("year", "", startDate, endDate);
  }

  if (parts.length === 1 && /^\d{4}-\d{2}$/.test(first)) {
    const startDate = parseStrictBoundaryDate(first, false);
    const endDate = parseStrictBoundaryDate(first, true);
    return resolveBoundedRange("month", "", startDate, endDate);
  }

  if (parts.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
    const exactDate = strictDateOnly(first);
    return resolveBoundedRange("date", "", exactDate, exactDate);
  }

  const startDate = parseStrictBoundaryDate(first, false);
  const endDate = parseStrictBoundaryDate(second, true);
  return resolveBoundedRange(
    parts.length > 1 && startDate !== endDate ? "range" : (startDate === endDate ? "date" : "range"),
    parts.length > 1 ? "custom" : "",
    startDate,
    endDate
  );
}

function parseAdminDateRangeFilter(rawValue, options = {}) {
  const resolved = resolveAdminDateRangeFilter(rawValue, options);
  if (!resolved.valid || !resolved.startBound || !resolved.endBoundExclusive) {
    return null;
  }
  return resolved;
}

function addAdminDateFilter(whereParts, params, dateExpression, rawDateRange, options = {}) {
  const range = parseAdminDateRangeFilter(rawDateRange, options);
  if (!range) return;

  whereParts.push(`(${dateExpression} >= ? AND ${dateExpression} < ?)`);
  params.push(range.startBound, range.endBoundExclusive);
}

module.exports = {
  ADMIN_DATE_PRESETS,
  cleanAdminFilter,
  normalizeAdminDatePreset,
  normalizeAdminDateRangeInput,
  resolveAdminPresetDateRange,
  resolveAdminDateRangeFilter,
  parseAdminDateRangeFilter,
  addAdminDateFilter
};
