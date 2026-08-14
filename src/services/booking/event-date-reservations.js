const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeDateOnly,
  eachDateInclusive
} = require("../../utils/shared/date-time");

const VALID_RESERVATION_STATUSES =
  new Set([
    "prepared",
    "awaiting_payment",
    "booked"
  ]);

function createEventDateUnavailableError() {
  return Object.assign(
    new Error(
      "The selected event date is no longer available. Please choose another date."
    ),
    {
      statusCode: 409,
      code:
        "EVENT_DATE_UNAVAILABLE"
    }
  );
}

function normalizePositiveInteger(
  value,
  {
    required = false,
    label = "ID"
  } = {}
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    if (required) {
      throw new TypeError(
        `${label} is required.`
      );
    }

    return null;
  }

  const number =
    Number(value);

  if (
    !Number.isInteger(number) ||
    number <= 0
  ) {
    throw new TypeError(
      `${label} is invalid.`
    );
  }

  return number;
}

function normalizeReservationStatus(
  value
) {
  const status =
    String(value || "")
      .trim()
      .toLowerCase();

  if (
    !VALID_RESERVATION_STATUSES
      .has(status)
  ) {
    throw new TypeError(
      "Invalid event date reservation status."
    );
  }

  return status;
}

function normalizeHoldExpiry(
  value
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  if (value instanceof Date) {
    if (
      Number.isNaN(
        value.getTime()
      )
    ) {
      throw new TypeError(
        "Invalid event date hold expiry."
      );
    }

    return value;
  }

  const text =
    String(value).trim();

  if (!text) {
    return null;
  }

  return text;
}

async function reserveBookingEventDatesInTransaction(
  connection,
  {
    startDate,
    endDate = null,
    bookingId,
    customerId,
    checkoutAttemptId = null,
    checkoutGroupId = null,
    reservationStatus = "prepared",
    holdExpiresAt = null
  }
) {
  if (!connection) {
    throw new TypeError(
      "A database transaction connection is required."
    );
  }

  const cleanStartDate =
    normalizeDateOnly(
      startDate
    );

  const cleanEndDate =
    normalizeDateOnly(
      endDate
    ) || cleanStartDate;

  const dates =
    eachDateInclusive(
      cleanStartDate,
      cleanEndDate
    );

  if (!dates.length) {
    throw Object.assign(
      new Error(
        "The event date range is invalid."
      ),
      {
        statusCode: 400,
        code:
          "INVALID_EVENT_DATE_RANGE"
      }
    );
  }

  const cleanBookingId =
    normalizePositiveInteger(
      bookingId,
      {
        required: true,
        label: "Booking ID"
      }
    );

  const cleanCustomerId =
    normalizePositiveInteger(
      customerId,
      {
        required: true,
        label: "Customer ID"
      }
    );

  const cleanAttemptId =
    normalizePositiveInteger(
      checkoutAttemptId,
      {
        label:
          "Checkout attempt ID"
      }
    );

  const cleanGroupId =
    normalizePositiveInteger(
      checkoutGroupId,
      {
        label:
          "Checkout group ID"
      }
    );

  const cleanStatus =
    normalizeReservationStatus(
      reservationStatus
    );

  const cleanExpiry =
    normalizeHoldExpiry(
      holdExpiresAt
    );

const existingRows =
  await transactionQuery(
    connection,
    `SELECT
       DATE_FORMAT(
         reserved_date,
         '%Y-%m-%d'
       ) AS reserved_date,

       booking_id,
       reservation_status,

       CASE
         WHEN reservation_status = 'prepared'
          AND hold_expires_at IS NOT NULL
          AND hold_expires_at <= NOW()
         THEN 1
         ELSE 0
       END AS is_expired_prepared

     FROM event_date_reservations
     WHERE reserved_date IN (?)`,
    [
      dates
    ]
  );

const reusableDates =
  new Set();

const expiredDates =
  [];

for (const row of existingRows) {
  const rowDate =
    normalizeDateOnly(
      row.reserved_date
    );

  if (!rowDate) {
    continue;
  }

  const sameBooking =
    Number(
      row.booking_id || 0
    ) === cleanBookingId;

  const isExpiredPrepared =
    Number(
      row.is_expired_prepared || 0
    ) === 1;

  if (isExpiredPrepared) {
    expiredDates.push(
      rowDate
    );

    continue;
  }

  if (!sameBooking) {
    throw createEventDateUnavailableError();
  }

  reusableDates.add(
    rowDate
  );
}

for (const date of expiredDates) {
  await transactionQuery(
    connection,
    `DELETE FROM event_date_reservations
     WHERE reserved_date = ?
       AND reservation_status = 'prepared'
       AND hold_expires_at IS NOT NULL
       AND hold_expires_at <= NOW()`,
    [
      date
    ]
  );
}

const missingDates =
  dates.filter(
    (date) =>
      !reusableDates.has(date)
  );

for (
  const date
  of [...missingDates].sort()
) {
  try {
    await transactionQuery(
      connection,
      `INSERT INTO event_date_reservations
       (
         reserved_date,
         booking_id,
         customer_id,
         checkout_attempt_id,
         checkout_group_id,
         reservation_status,
         hold_expires_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        date,
        cleanBookingId,
        cleanCustomerId,
        cleanAttemptId,
        cleanGroupId,
        cleanStatus,
        cleanExpiry
      ]
    );
  } catch (error) {
    if (
      error?.code ===
        "ER_DUP_ENTRY" ||
      Number(
        error?.errno || 0
      ) === 1062
    ) {
      throw createEventDateUnavailableError();
    }

    throw error;
  }
}

  await transactionQuery(
    connection,
    `UPDATE event_date_reservations
     SET customer_id = ?,
         checkout_attempt_id = ?,
         checkout_group_id = ?,
         reservation_status = ?,
         hold_expires_at = ?
     WHERE booking_id = ?
       AND reserved_date IN (?)`,
    [
      cleanCustomerId,
      cleanAttemptId,
      cleanGroupId,
      cleanStatus,
      cleanExpiry,
      cleanBookingId,
      dates
    ]
  );


if (
  cleanStatus === "prepared" &&
  cleanExpiry === null
) {
  await transactionQuery(
    connection,
    `UPDATE event_date_reservations
     SET hold_expires_at =
       DATE_ADD(
         NOW(),
         INTERVAL 15 MINUTE
       )
     WHERE booking_id = ?
       AND reserved_date IN (?)
       AND reservation_status = 'prepared'`,
    [
      cleanBookingId,
      dates
    ]
  );
}

  return {
    startDate:
      cleanStartDate,

    endDate:
      cleanEndDate,

    dates,

    reservedCount:
      dates.length
  };



}

async function updateBookingEventDateReservationStatusInTransaction(
  connection,
  {
    bookingId,
    reservationStatus,
    holdExpiresAt = null
  }
) {
  if (!connection) {
    throw new TypeError(
      "A database transaction connection is required."
    );
  }

  const cleanBookingId =
    normalizePositiveInteger(
      bookingId,
      {
        required: true,
        label: "Booking ID"
      }
    );

  const cleanStatus =
    normalizeReservationStatus(
      reservationStatus
    );

  const cleanExpiry =
    normalizeHoldExpiry(
      holdExpiresAt
    );

  return transactionQuery(
    connection,
    `UPDATE event_date_reservations
     SET reservation_status = ?,
         hold_expires_at = ?
     WHERE booking_id = ?`,
    [
      cleanStatus,
      cleanExpiry,
      cleanBookingId
    ]
  );
}

async function releaseBookingEventDatesInTransaction(
  connection,
  {
    bookingId
  }
) {
  if (!connection) {
    throw new TypeError(
      "A database transaction connection is required."
    );
  }

  const cleanBookingId =
    normalizePositiveInteger(
      bookingId,
      {
        required: true,
        label: "Booking ID"
      }
    );

  return transactionQuery(
    connection,
    `DELETE FROM event_date_reservations
     WHERE booking_id = ?`,
    [
      cleanBookingId
    ]
  );
}

module.exports = {
  reserveBookingEventDatesInTransaction,
  updateBookingEventDateReservationStatusInTransaction,
  releaseBookingEventDatesInTransaction
};