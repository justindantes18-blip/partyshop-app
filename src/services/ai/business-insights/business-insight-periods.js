const {
  BUSINESS_TIME_ZONE,
  normalizeBusinessTimezone
} = require("./business-insight-settings");

const BUSINESS_SQL_UTC_OFFSET =
  "+00:00";

const BUSINESS_SQL_LOCAL_OFFSET =
  "+08:00";

const BUSINESS_LOCAL_OFFSET_MS =
  8 * 60 * 60 * 1000;

  function getBusinessDateParts(
  value = new Date(),
  timeZone = BUSINESS_TIME_ZONE
) {
  const date =
    value instanceof Date
      ? value
      : new Date(value);

  const validDate =
    Number.isNaN(date.getTime())
      ? new Date()
      : date;

  const parts =
    new Intl.DateTimeFormat(
      "en-US",
      {
        timeZone:
          normalizeBusinessTimezone(
            timeZone
          ),

        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }
    ).formatToParts(validDate);

  const values =
    Object.fromEntries(
      parts.map(part => [
        part.type,
        part.value
      ])
    );

  return {
    year:
      Number(values.year),

    month:
      Number(values.month),

    day:
      Number(values.day)
  };
}

function getBusinessDateKey(
  value = new Date(),
  timeZone = BUSINESS_TIME_ZONE
) {
  const {
    year,
    month,
    day
  } = getBusinessDateParts(
    value,
    timeZone
  );

  return [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0")
  ].join("-");
}

function getBusinessMonthUtcRange(
  value = new Date(),
  timeZone = BUSINESS_TIME_ZONE
) {
  const {
    year,
    month
  } = getBusinessDateParts(
    value,
    timeZone
  );

  /*
   * Midnight Asia/Manila is 16:00 UTC
   * on the preceding calendar date.
   */
  const startUtc = new Date(
    Date.UTC(
      year,
      month - 1,
      1
    ) - BUSINESS_LOCAL_OFFSET_MS
  );

  const nextMonthUtc = new Date(
    Date.UTC(
      year,
      month,
      1
    ) - BUSINESS_LOCAL_OFFSET_MS
  );

  return {
    start:
      toMysqlDateTime(startUtc),

    end:
      toMysqlDateTime(nextMonthUtc)
  };
}

function monthKeyToDate(monthKey = "") {
  const [year, month] = String(monthKey || "").split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) return null;
  return new Date(year, month - 1, 1);
}

function dateToMonthKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function dateToMonthLabel(date) {
  return date.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric"
  });
}

function addMonths(date, count) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + count);
  return next;
}

function getMonthStart(date = new Date()) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    1
  );
}

function getMonthDistance(fromDate, toDate) {
  return (
    (toDate.getFullYear() - fromDate.getFullYear()) * 12 +
    (toDate.getMonth() - fromDate.getMonth())
  );
}

function toMysqlDateTime(
  value = new Date()
) {
  const date =
    value instanceof Date
      ? value
      : new Date(value);

  const validDate =
    Number.isNaN(date.getTime())
      ? new Date()
      : date;

  return validDate
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

module.exports = {
  BUSINESS_SQL_UTC_OFFSET,
  BUSINESS_SQL_LOCAL_OFFSET,
  getBusinessDateParts,
  getBusinessDateKey,
  getBusinessMonthUtcRange,
  monthKeyToDate,
  dateToMonthKey,
  dateToMonthLabel,
  addMonths,
  getMonthStart,
  getMonthDistance,
  toMysqlDateTime
};