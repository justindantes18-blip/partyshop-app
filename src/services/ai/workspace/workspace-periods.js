const {
  BUSINESS_TIME_ZONE
} = require("../business-insights/business-insight-settings");
const {
  getBusinessDateParts
} = require("../business-insights/business-insight-periods");

const MONTH_NAMES = Object.freeze([
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december"
]);

const MONTH_ALIASES = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
});

function pad(value) {
  return String(value).padStart(2, "0");
}

function dateKey(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function safeComparableDay(year, month, day) {
  return Math.min(day, daysInMonth(year, month));
}

function descriptor(key, label, startDate, endDate) {
  return { key, label, startDate, endDate };
}

function monthDescriptor(year, month) {
  const monthName = MONTH_NAMES[month - 1];
  return descriptor(
    `${monthName}_${year}`,
    `${monthName[0].toUpperCase()}${monthName.slice(1)} ${year}`,
    dateKey(year, month, 1),
    dateKey(year, month, daysInMonth(year, month))
  );
}

function yearDescriptor(year, { throughMonth = null, throughDay = null, key = "" } = {}) {
  const partial = Number(throughMonth) >= 1 && Number(throughDay) >= 1;
  const endDate = partial
    ? dateKey(year, throughMonth, safeComparableDay(year, throughMonth, throughDay))
    : dateKey(year, 12, 31);
  return descriptor(
    key || (partial ? `${year}_ytd` : String(year)),
    partial ? `${year} year to date` : String(year),
    dateKey(year, 1, 1),
    endDate
  );
}

function shiftDate(year, month, day, deltaDays) {
  const value = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: value.getUTCFullYear(),
    month: value.getUTCMonth() + 1,
    day: value.getUTCDate()
  };
}

function uniquePeriods(periods) {
  const seen = new Set();
  return periods.filter(period => {
    const key = `${period.startDate}:${period.endDate}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resolveWorkspacePeriods(message, {
  now = new Date(),
  timeZone = BUSINESS_TIME_ZONE
} = {}) {
  const lower = String(message || "").toLowerCase();
  const current = getBusinessDateParts(now, timeZone);
  const today = dateKey(current.year, current.month, current.day);
  const periods = [];
  const comparison = /\b(?:vs\.?|versus|compared?\s+(?:with|to)|and)\b/i.test(lower);
  const explicitFullPreviousYear = /\b(?:full|entire|whole)\s+(?:previous|last)\s+year\b/i.test(lower);

  if (/\b(?:last|previous)\s+year\b/.test(lower) && /\bthis\s+year\b/.test(lower)) {
    periods.push(yearDescriptor(current.year - 1, explicitFullPreviousYear ? {
      key: "last_year"
    } : {
      throughMonth: current.month,
      throughDay: current.day,
      key: "last_year_ytd"
    }));
    periods.push(yearDescriptor(current.year, {
      throughMonth: current.month,
      throughDay: current.day,
      key: "this_year_ytd"
    }));
    periods.push(descriptor(
      "comparison_span",
      `${current.year - 1} and ${current.year} comparable span`,
      dateKey(current.year - 1, 1, 1),
      today
    ));
    return periods;
  }

  const monthAliasesPattern =
  Object.keys(
    MONTH_ALIASES
  ).join("|");

const explicitDayRangeMatch =
  lower.match(
    new RegExp(
      `\\b(${monthAliasesPattern})\\s+(\\d{1,2})` +
      `\\s*(?:to|through|-)\\s*` +
      `(?:(${monthAliasesPattern})\\s+)?` +
      `(\\d{1,2})` +
      `(?:,?\\s*(20\\d{2}))\\b`,
      "i"
    )
  );

if (explicitDayRangeMatch) {
  const startMonth =
    MONTH_ALIASES[
      explicitDayRangeMatch[1]
        .toLowerCase()
    ];

  const endMonth =
    explicitDayRangeMatch[3]
      ? MONTH_ALIASES[
          explicitDayRangeMatch[3]
            .toLowerCase()
        ]
      : startMonth;

  const startDay =
    Number(
      explicitDayRangeMatch[2]
    );

  const endDay =
    Number(
      explicitDayRangeMatch[4]
    );

  const year =
    Number(
      explicitDayRangeMatch[5]
    );

  const validStartDay =
    startDay >= 1 &&
    startDay <=
      daysInMonth(
        year,
        startMonth
      );

  const validEndDay =
    endDay >= 1 &&
    endDay <=
      daysInMonth(
        year,
        endMonth
      );

  if (
    validStartDay &&
    validEndDay
  ) {
    const startDate =
      dateKey(
        year,
        startMonth,
        startDay
      );

    const endDate =
      dateKey(
        year,
        endMonth,
        endDay
      );

    if (startDate <= endDate) {
      periods.push(
        descriptor(
          `custom_range_${startDate}_${endDate}`,

          `${MONTH_NAMES[startMonth - 1]} ${startDay} to ` +
            `${MONTH_NAMES[endMonth - 1]} ${endDay}, ${year}`,

          startDate,
          endDate
        )
      );

      return uniquePeriods(
        periods
      ).slice(0, 3);
    }
  }
}

  const rangeMatch = lower.match(new RegExp(`\\b(${Object.keys(MONTH_ALIASES).join("|")})\\s+(?:to|through|-)\\s+(${Object.keys(MONTH_ALIASES).join("|")})\\s+(20\\d{2})\\b`, "i"));
  if (rangeMatch) {
    const startMonth = MONTH_ALIASES[rangeMatch[1].toLowerCase()];
    const endMonth = MONTH_ALIASES[rangeMatch[2].toLowerCase()];
    const year = Number(rangeMatch[3]);
    if (startMonth <= endMonth) {
      periods.push(descriptor(
        `${rangeMatch[1].toLowerCase()}_to_${rangeMatch[2].toLowerCase()}_${year}`,
        `${MONTH_NAMES[startMonth - 1]} to ${MONTH_NAMES[endMonth - 1]} ${year}`,
        dateKey(year, startMonth, 1),
        dateKey(year, endMonth, daysInMonth(year, endMonth))
      ));
    }
  }

  for (const match of lower.matchAll(/\bq([1-4])\s+(20\d{2})\b/gi)) {
    const quarter = Number(match[1]);
    const year = Number(match[2]);
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    periods.push(descriptor(
      `q${quarter}_${year}`,
      `Q${quarter} ${year}`,
      dateKey(year, startMonth, 1),
      dateKey(year, endMonth, daysInMonth(year, endMonth))
    ));
  }

  if (!rangeMatch) {
    const monthPattern = new RegExp(`\\b(${Object.keys(MONTH_ALIASES).join("|")})\\s+(20\\d{2})\\b`, "gi");
    for (const match of lower.matchAll(monthPattern)) {
      periods.push(monthDescriptor(Number(match[2]), MONTH_ALIASES[match[1].toLowerCase()]));
    }
  }

  const explicitYtdYears = [...lower.matchAll(/\b(20\d{2})\s+(?:year\s+to\s+date|ytd)\b/gi)]
    .map(match => Number(match[1]));
  [...new Set(explicitYtdYears)].slice(0, 3).forEach(year => {
    periods.push(yearDescriptor(year, {
      throughMonth: current.month,
      throughDay: current.day,
      key: `${year}_ytd`
    }));
  });

  const mentionedYears = [...lower.matchAll(/\b(20\d{2})\b/g)].map(match => Number(match[1]));
  if (mentionedYears.length && !periods.length) {
    const distinctYears = [...new Set(mentionedYears)].slice(0, 3);
    distinctYears.forEach(year => {
      const compareToIncompleteCurrent = comparison && distinctYears.includes(current.year) && year !== current.year;
      periods.push(yearDescriptor(year, compareToIncompleteCurrent || (comparison && year === current.year) ? {
        throughMonth: current.month,
        throughDay: current.day,
        key: `${year}_ytd`
      } : {}));
    });
    if (comparison && periods.length === 2) {
      periods.push(descriptor(
        "comparison_span",
        `${distinctYears[0]} and ${distinctYears[1]} comparison span`,
        periods[0].startDate < periods[1].startDate ? periods[0].startDate : periods[1].startDate,
        periods[0].endDate > periods[1].endDate ? periods[0].endDate : periods[1].endDate
      ));
    }
  }

  if (!explicitYtdYears.length && /\b(?:year\s+to\s+date|ytd)\b/.test(lower)) {
    periods.push(yearDescriptor(current.year, {
      throughMonth: current.month,
      throughDay: current.day,
      key: "this_year_ytd"
    }));
  } else if (/\bthis\s+year\b/.test(lower)) {
    periods.push(yearDescriptor(current.year, {
      throughMonth: current.month,
      throughDay: current.day,
      key: "this_year_ytd"
    }));
  } else if (/\b(?:last|previous)\s+year\b/.test(lower)) {
    periods.push(yearDescriptor(current.year - 1, explicitFullPreviousYear ? {
      key: "last_year"
    } : {}));
  }

  if (/\bthis\s+month\b/.test(lower)) {
    periods.push(descriptor("this_month", "This month", dateKey(current.year, current.month, 1), today));
  }
  if (/\blast\s+month\b/.test(lower)) {
    const previous = current.month === 1
      ? { year: current.year - 1, month: 12 }
      : { year: current.year, month: current.month - 1 };
    periods.push(monthDescriptor(previous.year, previous.month));
  }

  const todayDate = new Date(Date.UTC(current.year, current.month - 1, current.day));
  const mondayOffset = (todayDate.getUTCDay() + 6) % 7;
  if (/\bthis\s+week\b/.test(lower)) {
    const start = shiftDate(current.year, current.month, current.day, -mondayOffset);
    periods.push(descriptor("this_week", "This week", dateKey(start.year, start.month, start.day), today));
  }
  if (/\blast\s+week\b/.test(lower)) {
    const start = shiftDate(current.year, current.month, current.day, -mondayOffset - 7);
    const end = shiftDate(current.year, current.month, current.day, -mondayOffset - 1);
    periods.push(descriptor("last_week", "Last week", dateKey(start.year, start.month, start.day), dateKey(end.year, end.month, end.day)));
  }
  if (/\byesterday\b/.test(lower)) {
    const yesterday = shiftDate(current.year, current.month, current.day, -1);
    const value = dateKey(yesterday.year, yesterday.month, yesterday.day);
    periods.push(descriptor("yesterday", "Yesterday", value, value));
  }
  if (/\btoday\b/.test(lower)) {
    periods.push(descriptor("today", "Today", today, today));
  }

  return uniquePeriods(periods).slice(0, 3);
}

function resolveWorkspacePeriodKeys(keys, options = {}) {
  const current = getBusinessDateParts(options.now || new Date(), options.timeZone || BUSINESS_TIME_ZONE);
  const periods = [];
  for (const rawKey of Array.isArray(keys) ? keys.slice(0, 3) : []) {
    const key = String(rawKey || "").toLowerCase();
    if (key === "this_year_ytd") {
      periods.push(yearDescriptor(current.year, {
        throughMonth: current.month,
        throughDay: current.day,
        key
      }));
      continue;
    }
    if (key === "last_year_ytd") {
      periods.push(yearDescriptor(current.year - 1, {
        throughMonth: current.month,
        throughDay: current.day,
        key
      }));
      continue;
    }
    const yearYtd = key.match(/^(20\d{2})_ytd$/);
    if (yearYtd) {
      periods.push(yearDescriptor(Number(yearYtd[1]), {
        throughMonth: current.month,
        throughDay: current.day,
        key
      }));
      continue;
    }
    const year = key.match(/^(20\d{2})$/);
    if (year) {
      periods.push(yearDescriptor(Number(year[1])));
      continue;
    }
    periods.push(...resolveWorkspacePeriods(key.replaceAll("_", " "), options));
  }
  return uniquePeriods(periods).slice(0, 3);
}

module.exports = {
  MONTH_ALIASES,
  resolveWorkspacePeriods,
  resolveWorkspacePeriodKeys,
  yearDescriptor,
  monthDescriptor
};
