function normalizeDateOnly(value) {
  if (value instanceof Date) {
    return Number.isNaN(
      value.getTime()
    )
      ? ""
      : localDateString(value);
  }

  const date = String(
    value || ""
  ).slice(0, 10);

  return /^\d{4}-\d{2}-\d{2}$/.test(
    date
  )
    ? date
    : "";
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
    `${start}T00:00:00`
  );

  const to = new Date(
    `${end}T00:00:00`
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
      localDateString(current)
    );

    current.setDate(
      current.getDate() + 1
    );
  }

  return dates;
}

function normalizeTimeOnly(value) {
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
  timeValue
) {
  const date =
    normalizeDateOnly(dateValue);

  const time =
    normalizeTimeOnly(timeValue);

  const today =
    localDateString(new Date());

  if (!date || !time) {
    return (
      "Event start time is required."
    );
  }

  if (date < today) {
    return (
      "Past event dates are not allowed."
    );
  }

  if (
    date === today &&
    new Date(
      `${date}T${time}:00`
    ) < new Date()
  ) {
    return (
      "Event start time cannot be in the past."
    );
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
    `${cleanDate}T00:00:00`
  );

  if (
    Number.isNaN(date.getTime())
  ) {
    return "";
  }

  date.setDate(
    date.getDate() +
      Number(daysToAdd || 0)
  );

  return localDateString(date);
}

module.exports = {
  normalizeDateOnly,
  localDateString,
  eachDateInclusive,
  normalizeTimeOnly,
  validateEventStartDateTime,
  addDaysToDateOnly
};
