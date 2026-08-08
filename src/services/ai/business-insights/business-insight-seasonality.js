function parseSeasonalEventTypes(
  value
) {
  let parsedValue = value;

  if (
    typeof parsedValue === "string"
  ) {
    const raw =
      parsedValue.trim();

    if (!raw) {
      return [];
    }

    try {
      parsedValue =
        JSON.parse(raw);
    } catch {
      return [];
    }
  }

  if (
    !Array.isArray(parsedValue)
  ) {
    return [];
  }

  return [
    ...new Set(
      parsedValue
        .map(item =>
          String(item || "")
            .trim()
            .slice(0, 120)
        )
        .filter(Boolean)
    )
  ].slice(0, 12);
}

function normalizeSeasonalMonth(
  value
) {
  const month =
    Math.trunc(Number(value));

  return (
    Number.isInteger(month) &&
    month >= 1 &&
    month <= 12
  )
    ? month
    : null;
}

function getSeasonalMonthLastDay(
  year,
  month
) {
  return new Date(
    Date.UTC(
      year,
      month,
      0
    )
  ).getUTCDate();
}

function normalizeSeasonalDay(
  year,
  month,
  value,
  fallbackToMonthEnd = false
) {
  const maximumDay =
    getSeasonalMonthLastDay(
      year,
      month
    );

  const submittedDay =
    Math.trunc(Number(value));

  if (
    !Number.isInteger(
      submittedDay
    ) ||
    submittedDay < 1
  ) {
    return fallbackToMonthEnd
      ? maximumDay
      : 1;
  }

  return Math.min(
    submittedDay,
    maximumDay
  );
}

function buildSeasonalOccasionWindow(
  occasion,
  startYear
) {
  const startMonth =
    normalizeSeasonalMonth(
      occasion?.start_month
    );

  const endMonth =
    normalizeSeasonalMonth(
      occasion?.end_month
    );

  if (
    !startMonth ||
    !endMonth
  ) {
    return null;
  }

  const startDay =
    normalizeSeasonalDay(
      startYear,
      startMonth,
      occasion?.start_day,
      false
    );

  const initialEndDay =
    normalizeSeasonalDay(
      startYear,
      endMonth,
      occasion?.end_day,
      true
    );

  const crossesYear =
    endMonth < startMonth ||
    (
      endMonth === startMonth &&
      initialEndDay < startDay
    );

  const endYear =
    crossesYear
      ? startYear + 1
      : startYear;

  const endDay =
    normalizeSeasonalDay(
      endYear,
      endMonth,
      occasion?.end_day,
      true
    );

  const activeStart =
    new Date(
      Date.UTC(
        startYear,
        startMonth - 1,
        startDay,
        0,
        0,
        0,
        0
      )
    );

  const activeEnd =
    new Date(
      Date.UTC(
        endYear,
        endMonth - 1,
        endDay,
        23,
        59,
        59,
        999
      )
    );

  const preparationLeadDays =
    Math.max(
      0,
      Math.min(
        365,
        Math.trunc(
          Number(
            occasion
              ?.preparation_lead_days ||
            0
          )
        )
      )
    );

  const preparationStart =
    new Date(
      activeStart.getTime() -
      (
        preparationLeadDays *
        24 *
        60 *
        60 *
        1000
      )
    );

  return {
    activeStart,
    activeEnd,
    preparationStart,
    preparationLeadDays
  };
}

function parseSeasonalForecastMonth(
  point
) {
  const monthKey =
    String(
      point?.month_key || ""
    ).trim();

  const match =
    monthKey.match(
      /^(\d{4})-(\d{2})$/
    );

  if (!match) {
    return null;
  }

  const year =
    Number(match[1]);

  const month =
    Number(match[2]);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return null;
  }

  return {
    year,
    month,

    monthKey,

    monthLabel:
      String(
        point?.month_label ||
        monthKey
      ).trim(),

    start:
      new Date(
        Date.UTC(
          year,
          month - 1,
          1,
          0,
          0,
          0,
          0
        )
      ),

    end:
      new Date(
        Date.UTC(
          year,
          month,
          0,
          23,
          59,
          59,
          999
        )
      )
  };
}

function seasonalRangesOverlap(
  startA,
  endA,
  startB,
  endB
) {
  return (
    startA <= endB &&
    endA >= startB
  );
}

function seasonalDateKey(
  date
) {
  if (
    !(date instanceof Date) ||
    Number.isNaN(date.getTime())
  ) {
    return null;
  }

  const year =
    date.getUTCFullYear();

  const month =
    String(
      date.getUTCMonth() + 1
    ).padStart(2, "0");

  const day =
    String(
      date.getUTCDate()
    ).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function buildSeasonalContext(
  occasionRows = [],
  forecastMonths = []
) {
  const occasions =
    (
      Array.isArray(occasionRows)
        ? occasionRows
        : []
    )
      .filter(row =>
        Number(
          row?.is_active ?? 1
        ) === 1
      );

  const months =
    (
      Array.isArray(forecastMonths)
        ? forecastMonths
        : []
    )
      .map(
        parseSeasonalForecastMonth
      )
      .filter(Boolean);

  const context = [];
  const processed = new Set();

  for (const month of months) {
    for (
      const occasion of
      occasions
    ) {
      const possibleStartYears = [
        month.year - 1,
        month.year,
        month.year + 1
      ];

      let matchedWindow = null;
      let phase = "";

      /*
       * Prefer an active occasion period
       * when the forecast month overlaps
       * both an active and preparation
       * window.
       */
      for (
        const startYear of
        possibleStartYears
      ) {
        const window =
          buildSeasonalOccasionWindow(
            occasion,
            startYear
          );

        if (!window) {
          continue;
        }

        if (
          seasonalRangesOverlap(
            month.start,
            month.end,
            window.activeStart,
            window.activeEnd
          )
        ) {
          matchedWindow = window;
          phase = "active";
          break;
        }
      }

      if (!matchedWindow) {
        for (
          const startYear of
          possibleStartYears
        ) {
          const window =
            buildSeasonalOccasionWindow(
              occasion,
              startYear
            );

          if (
            !window ||
            window
              .preparationLeadDays <= 0
          ) {
            continue;
          }

          const preparationEnd =
            new Date(
              window
                .activeStart
                .getTime() -
              1
            );

          if (
            seasonalRangesOverlap(
              month.start,
              month.end,
              window.preparationStart,
              preparationEnd
            )
          ) {
            matchedWindow = window;
            phase = "preparation";
            break;
          }
        }
      }

      if (!matchedWindow) {
        continue;
      }

      const occasionCode =
        String(
          occasion.occasion_code ||
          `occasion-${occasion.id || ""}`
        )
          .trim()
          .slice(0, 80);

      const contextKey = [
        month.monthKey,
        occasionCode,
        phase
      ].join(":");

      if (
        processed.has(contextKey)
      ) {
        continue;
      }

      processed.add(contextKey);

      context.push({
        occasionCode,

        occasionName:
          String(
            occasion.occasion_name ||
            "Seasonal Occasion"
          )
            .trim()
            .slice(0, 160),

        occasionType:
          String(
            occasion.occasion_type ||
            "custom"
          )
            .trim()
            .slice(0, 50),

        forecastMonthKey:
          month.monthKey,

        forecastMonthLabel:
          month.monthLabel,

        phase,

        phaseLabel:
          phase === "active"
            ? "Active occasion period"
            : "Preparation window",

        occasionPeriodStart:
          seasonalDateKey(
            matchedWindow
              .activeStart
          ),

        occasionPeriodEnd:
          seasonalDateKey(
            matchedWindow
              .activeEnd
          ),

        preparationStart:
          seasonalDateKey(
            matchedWindow
              .preparationStart
          ),

        preparationLeadDays:
          matchedWindow
            .preparationLeadDays,

        applicableEventTypes:
          parseSeasonalEventTypes(
            occasion
              .applicable_event_types_json
          ),

        notes:
          String(
            occasion.notes || ""
          )
            .trim()
            .slice(0, 1000),

        priority:
          Math.max(
            0,
            Math.trunc(
              Number(
                occasion.priority || 0
              )
            )
          )
      });
    }
  }

  const phaseOrder = {
    active: 0,
    preparation: 1
  };

  return context
    .sort((a, b) => {
      const monthDifference =
        a.forecastMonthKey
          .localeCompare(
            b.forecastMonthKey
          );

      if (
        monthDifference !== 0
      ) {
        return monthDifference;
      }

      const phaseDifference =
        (
          phaseOrder[a.phase] ??
          99
        ) -
        (
          phaseOrder[b.phase] ??
          99
        );

      if (
        phaseDifference !== 0
      ) {
        return phaseDifference;
      }

      if (
        b.priority !==
        a.priority
      ) {
        return (
          b.priority -
          a.priority
        );
      }

      return a.occasionName
        .localeCompare(
          b.occasionName
        );
    })
    .slice(0, 48);
}

module.exports = {
  buildSeasonalContext
};