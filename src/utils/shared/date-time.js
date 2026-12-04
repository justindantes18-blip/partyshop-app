const BUSINESS_TIME_ZONE = "Asia/Manila";
const MINIMUM_BOOKING_NOTICE_MINUTES = 240;
const BOOKING_NOTICE_MESSAGE = "Bookings must be made at least 4 hours before the event start time. Please select a later schedule.";

function strictDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    && value >= "1000-01-01" ? value : "";
}

function bookingNoticeMetadata(now = new Date()) {
  // Round up for minute-resolution controls; the backend compares exact instants.
  const earliest = new Date(Math.ceil((now.getTime() + MINIMUM_BOOKING_NOTICE_MINUTES * 60000) / 60000) * 60000);
  return {
    server_now: now.toISOString(),
    business_timezone: BUSINESS_TIME_ZONE,
    minimum_notice_minutes: MINIMUM_BOOKING_NOTICE_MINUTES,
    earliest_start_date: businessDateString(earliest),
    earliest_start_time: businessTimeString(earliest)
  };
}

const BUSINESS_SQL_UTC_OFFSET = "+00:00";
const BUSINESS_SQL_LOCAL_OFFSET = "+08:00";

const BUSINESS_LOCAL_OFFSET_MS =
  8 * 60 * 60 * 1000;

const BUSINESS_SQL_CURRENT_DATE =
  `DATE(CONVERT_TZ(UTC_TIMESTAMP(), '${BUSINESS_SQL_UTC_OFFSET}', '${BUSINESS_SQL_LOCAL_OFFSET}'))`;

const SQL_TIMESTAMP_WITHOUT_ZONE =
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;

function normalizeDateOnly(value) {
  if (value instanceof Date) {
    return Number.isNaN(
      value.getTime()
    )
      ? ""
      : localDateString(value);
  }

  // Retain support for persisted MySQL date/time strings. Request validators
  // use strictDateOnly before normalization.
  return strictDateOnly(typeof value === "string" && SQL_TIMESTAMP_WITHOUT_ZONE.test(value) ? value.slice(0, 10) : value);
}

function localDateString(dateObject) {
  const year =
    dateObject.getFullYear();

  const month = String(
    dateObject.getMonth() + 1
  ).padStart(2, "0");

  const day = String(
    dateObject.getDate()
  ).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getBusinessDateTimeParts(
  value = new Date()
) {
  const date =
    value instanceof Date
      ? value
      : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const parts =
    new Intl.DateTimeFormat(
      "en-CA",
      {
        timeZone: BUSINESS_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
      }
    ).formatToParts(date);

  const values = Object.fromEntries(
    parts
      .filter(part => part.type !== "literal")
      .map(part => [part.type, part.value])
  );

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second)
  };
}

function businessDateString(
  value = new Date()
) {
  const parts =
    getBusinessDateTimeParts(value);

  if (!parts) {
    return "";
  }

  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0")
  ].join("-");
}

function businessDateTimeString(
  value = new Date()
) {
  const parts = getBusinessDateTimeParts(value);

  if (!parts) {
    return "";
  }

  return [
    String(parts.year).padStart(4, "0"),
    "-",
    String(parts.month).padStart(2, "0"),
    "-",
    String(parts.day).padStart(2, "0"),
    "T",
    String(parts.hour).padStart(2, "0"),
    ":",
    String(parts.minute).padStart(2, "0"),
    ":",
    String(parts.second).padStart(2, "0"),
    BUSINESS_SQL_LOCAL_OFFSET
  ].join("");
}

function businessCalendarDate(
  value = new Date()
) {
  const parts =
    getBusinessDateTimeParts(value);

  if (!parts) {
    return new Date(NaN);
  }

  return new Date(
    parts.year,
    parts.month - 1,
    parts.day
  );
}

function toMysqlUtcDateTime(
  value
) {
  const date =
    value instanceof Date
      ? value
      : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function businessDateStartUtc(
  dateValue
) {
  const cleanDate =
    normalizeDateOnly(dateValue);

  if (!cleanDate) {
    return null;
  }

  const [
    year,
    month,
    day
  ] = cleanDate
    .split("-")
    .map(Number);

  const utcMilliseconds =
    Date.UTC(
      year,
      month - 1,
      day,
      0,
      0,
      0
    ) - BUSINESS_LOCAL_OFFSET_MS;

  const date =
    new Date(utcMilliseconds);

  return Number.isNaN(date.getTime())
    ? null
    : date;
}

function businessDateRangeToUtcMysqlBounds(
  startDateValue,
  endDateValue = startDateValue
) {
  const startDate =
    normalizeDateOnly(startDateValue);

  const endDate =
    normalizeDateOnly(endDateValue);

  if (
    !startDate ||
    !endDate ||
    endDate < startDate
  ) {
    return null;
  }

  const endExclusiveDate =
    addDaysToDateOnly(
      endDate,
      1
    );

  const startUtc =
    businessDateStartUtc(
      startDate
    );

  const endUtc =
    businessDateStartUtc(
      endExclusiveDate
    );

  if (!startUtc || !endUtc) {
    return null;
  }

  return {
    startBound:
      toMysqlUtcDateTime(startUtc),

    endBoundExclusive:
      toMysqlUtcDateTime(endUtc)
  };
}

function businessTimeString(
  value = new Date(),
  { includeSeconds = false } = {}
) {
  const parts =
    getBusinessDateTimeParts(value);

  if (!parts) {
    return "";
  }

  const base = [
    String(parts.hour).padStart(2, "0"),
    String(parts.minute).padStart(2, "0")
  ].join(":");

  return includeSeconds
    ? `${base}:${String(parts.second).padStart(2, "0")}`
    : base;
}

function toUtcIsoTimestamp(value) {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString();
  }

  const raw = String(value).trim();

  if (
    !raw ||
    /^\d{4}-\d{2}-\d{2}$/.test(raw)
  ) {
    return null;
  }

  const normalized =
    SQL_TIMESTAMP_WITHOUT_ZONE.test(raw)
      ? `${raw.replace(" ", "T")}Z`
      : raw;

  const date = new Date(normalized);

  return Number.isNaN(date.getTime())
    ? null
    : date.toISOString();
}

function eachDateInclusive(
  startDate,
  endDate
) {
  const start =
    normalizeDateOnly(startDate);

  const end =
    normalizeDateOnly(endDate) ||
    start;

  if (!start || !end) {
    return [];
  }

  const from = new Date(
    `${start}T00:00:00Z`
  );

  const to = new Date(
    `${end}T00:00:00Z`
  );

  if (
    Number.isNaN(from.getTime()) ||
    Number.isNaN(to.getTime()) ||
    from > to
  ) {
    return [];
  }

  const dates = [];
  const current = new Date(from);

  while (current <= to) {
    dates.push(
      current.toISOString().slice(0, 10)
    );

    current.setUTCDate(
      current.getUTCDate() + 1
    );
  }

  return dates;
}

function normalizeTimeOnly(value) {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) return "";
  const time = String(
    value || ""
  ).slice(0, 5);

  return /^([01]\d|2[0-3]):[0-5]\d$/.test(
    time
  )
    ? time
    : "";
}

function validateEventStartDateTime(
  dateValue,
  timeValue,
  now = new Date()
) {
  const date = typeof dateValue === "string" ? strictDateOnly(dateValue) : normalizeDateOnly(dateValue);

  const time =
    normalizeTimeOnly(timeValue);

  if (!date || !time) {
    return (
      "Event start time is required."
    );
  }

  const start = businessLocalDateTime(date, time);
  if (!start || !Number.isFinite(now.getTime())) return "Choose a valid event start date and time.";
  if (start.getTime() - now.getTime() < MINIMUM_BOOKING_NOTICE_MINUTES * 60000) return BOOKING_NOTICE_MESSAGE;

  return "";
}

function businessLocalDateTime(
  dateValue,
  timeValue
) {
  const date =
    normalizeDateOnly(dateValue);

  const time =
    normalizeTimeOnly(timeValue);

  if (!date || !time) {
    return null;
  }

  const [
    year,
    month,
    day
  ] = date.split("-").map(Number);

  const [
    hour,
    minute
  ] = time.split(":").map(Number);

  const value = new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      hour,
      minute,
      0
    ) - BUSINESS_LOCAL_OFFSET_MS
  );

  if (
    Number.isNaN(value.getTime()) ||
    businessDateString(value) !== date ||
    businessTimeString(value) !== time
  ) {
    return null;
  }

  return value;
}

function validateEventDateTimeRange(
  startDateValue,
  startTimeValue,
  endDateValue,
  endTimeValue
) {
  const startDate = normalizeDateOnly(startDateValue);
  const startTime = normalizeTimeOnly(startTimeValue);
  const endDate = normalizeDateOnly(endDateValue);
  const endTime = normalizeTimeOnly(endTimeValue);

  if (!startDate || !startTime) {
    return "Event start date and time are required.";
  }

  if (!endDate) {
    return "Event end date is required.";
  }

  if (!endTime) {
    return "Event end time is required.";
  }

  if (
    endDate < startDate ||
    (
      endDate === startDate &&
      endTime <= startTime
    )
  ) {
    return "Event end date and time must be later than the event start date and time.";
  }

  return "";
}

function addDaysToDateOnly(
  dateValue,
  daysToAdd = 1
) {
  const cleanDate =
    normalizeDateOnly(dateValue);

  if (!cleanDate) {
    return "";
  }

  const date = new Date(
    `${cleanDate}T00:00:00Z`
  );

  if (
    Number.isNaN(date.getTime())
  ) {
    return "";
  }

  date.setUTCDate(
    date.getUTCDate() +
      Number(daysToAdd || 0)
  );

  return date
    .toISOString()
    .slice(0, 10);
}

const SALES_ORDER_PICKUP_CUTOFF_TIME = "19:00";
const SALES_ORDER_PICKUP_CUTOFF_MESSAGE =
  "Store pickup for shop orders is available until 7:00 PM (Philippine time). Please choose a pickup time on or before 7:00 PM.";
const SALES_ORDER_PICKUP_NOTICE_MESSAGE =
  "Shop store pickup must be scheduled at least 4 hours in advance and no later than 7:00 PM.";

function validateSalesOrderPickupSchedule(
  dateValue,
  timeValue,
  fulfillmentMethod = "pickup",
  now = new Date()
) {
  if (String(fulfillmentMethod || "").toLowerCase() !== "pickup") {
    return "";
  }
  const date = typeof dateValue === "string" ? strictDateOnly(dateValue) : normalizeDateOnly(dateValue);
  const time = normalizeTimeOnly(timeValue);
  if (!date || !time) {
    return "Complete the required Shop pickup date and time.";
  }
  if (time > SALES_ORDER_PICKUP_CUTOFF_TIME) {
    return SALES_ORDER_PICKUP_CUTOFF_MESSAGE;
  }
  const start = businessLocalDateTime(date, time);
  if (!start || !Number.isFinite(now.getTime())) {
    return "Choose a valid Shop pickup date and time.";
  }
  if (start.getTime() - now.getTime() < MINIMUM_BOOKING_NOTICE_MINUTES * 60000) {
    return SALES_ORDER_PICKUP_NOTICE_MESSAGE;
  }
  return "";
}

module.exports = {
  MINIMUM_BOOKING_NOTICE_MINUTES,
  BOOKING_NOTICE_MESSAGE,
  SALES_ORDER_PICKUP_CUTOFF_TIME,
  SALES_ORDER_PICKUP_CUTOFF_MESSAGE,
  SALES_ORDER_PICKUP_NOTICE_MESSAGE,
  strictDateOnly,
  bookingNoticeMetadata,
  BUSINESS_TIME_ZONE,
  BUSINESS_SQL_UTC_OFFSET,
  BUSINESS_SQL_LOCAL_OFFSET,
  BUSINESS_SQL_CURRENT_DATE,
  normalizeDateOnly,
  localDateString,
  getBusinessDateTimeParts,
  businessDateString,
  businessDateTimeString,
  businessCalendarDate,
  businessTimeString,
  businessLocalDateTime,
  toUtcIsoTimestamp,
  toMysqlUtcDateTime,
  businessDateStartUtc,
  businessDateRangeToUtcMysqlBounds,
  eachDateInclusive,
  normalizeTimeOnly,
  validateEventStartDateTime,
  validateSalesOrderPickupSchedule,
  validateEventDateTimeRange,
  addDaysToDateOnly
};
