function cleanAdminFilter(value) {
  return String(value || "").trim();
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

function parseAdminDateRangeFilter(rawValue) {
  const raw = normalizeAdminDateRangeInput(rawValue);
  if (!raw) return null;

  const pad = value => String(value).padStart(2, "0");

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  const first = parts[0];
  const last = parts[1] || parts[0];

  if (!first) return null;

  if (parts.length === 1 && /^\d{4}$/.test(first)) {
    const year = Number(first);
    return {
      start: `${year}-01-01 00:00:00`,
      end: `${year}-12-31 23:59:59`
    };
  }

  if (parts.length === 1 && /^\d{4}-\d{2}$/.test(first)) {
    const [year, month] = first.split("-").map(Number);
    return {
      start: `${year}-${pad(month)}-01 00:00:00`,
      end: `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())} 23:59:59`
    };
  }

  if (parts.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
    return {
      start: `${first} 00:00:00`,
      end: `${first} 23:59:59`
    };
  }

  const parseBoundary = (value, useEnd) => {
    if (/^\d{4}$/.test(value)) {
      const year = Number(value);
      return useEnd
        ? `${year}-12-31`
        : `${year}-01-01`;
    }

    if (/^\d{4}-\d{2}$/.test(value)) {
      const [year, month] = value.split("-").map(Number);
      return useEnd
        ? `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`
        : `${year}-${pad(month)}-01`;
    }

    return value.slice(0, 10);
  };

  return {
    start: `${parseBoundary(first, false)} 00:00:00`,
    end: `${parseBoundary(last, true)} 23:59:59`
  };
}

function addAdminDateFilter(whereParts, params, dateExpression, rawDateRange) {
  const range = parseAdminDateRangeFilter(rawDateRange);
  if (!range) return;

  whereParts.push(`${dateExpression} BETWEEN ? AND ?`);
  params.push(range.start, range.end);
}

module.exports = {
  cleanAdminFilter,
  normalizeAdminDateRangeInput,
  parseAdminDateRangeFilter,
  addAdminDateFilter
};