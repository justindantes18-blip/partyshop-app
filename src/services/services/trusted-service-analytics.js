const {
  dbQuery
} = require("../../database/query");

const TRUSTED_SERVICE_BOOKING_STATUS_PREDICATE = `
  LOWER(COALESCE(b.status, '')) NOT IN (
    'awaiting_payment',
    'cancelled',
    'canceled'
  )
`;

const TRUSTED_SERVICE_VALUE_QUALITIES =
  Object.freeze([
    "verified_snapshot",
    "manual_correction"
  ]);

function number(value) {
  const parsed =
    Number(value || 0);

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

function resultLimit(
  value,
  fallback = 10
) {
  const parsed =
    Number(value || fallback);

  if (
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > 25
  ) {
    throw new TypeError(
      "Service analytics limit must be between 1 and 25."
    );
  }

  return parsed;
}

async function loadTrustedServicePerformance(
  {
    startDate = "",
    endDate = "",
    limit = 10
  } = {},
  query = dbQuery
) {
  if (
    Boolean(startDate) !==
    Boolean(endDate)
  ) {
    throw new TypeError(
      "Service performance range requires both start and end dates."
    );
  }

  const rangeSql =
    startDate && endDate
      ? "AND DATE(b.event_date) BETWEEN ? AND ?"
      : "";

  const params =
    startDate && endDate
      ? [
          startDate,
          endDate
        ]
      : [];

  params.push(
    resultLimit(limit)
  );

  const rows =
    await query(
      `SELECT
         bss.service_id,

         COALESCE(
           MAX(
             NULLIF(
               TRIM(s.service_name),
               ''
             )
           ),
           MAX(
             NULLIF(
               TRIM(
                 bss.service_name_snapshot
               ),
               ''
             )
           ),
           'Unlisted Service'
         ) AS service_name,

         COALESCE(
           MAX(
             NULLIF(
               TRIM(s.category),
               ''
             )
           ),
           MAX(
             NULLIF(
               TRIM(
                 bss.category_snapshot
               ),
               ''
             )
           ),
           ''
         ) AS category,

         COUNT(
           DISTINCT bss.booking_id
         ) AS booking_count,

         COALESCE(
           SUM(bss.quantity),
           0
         ) AS total_quantity,

         COALESCE(
           SUM(
             CASE
               WHEN bss.data_quality IN (?, ?)
               THEN COALESCE(
                 bss.total_value,
                 0
               )
               ELSE 0
             END
           ),
           0
         ) AS attributed_booked_value

       FROM booking_service_selections bss

       INNER JOIN bookings b
         ON b.id = bss.booking_id

       LEFT JOIN services s
         ON s.id = bss.service_id

       WHERE
         ${TRUSTED_SERVICE_BOOKING_STATUS_PREDICATE}

         ${rangeSql}

       GROUP BY
         bss.service_id

       ORDER BY
         booking_count DESC,
         total_quantity DESC,
         attributed_booked_value DESC,
         service_name ASC

       LIMIT ?`,
      [
        TRUSTED_SERVICE_VALUE_QUALITIES[0],
        TRUSTED_SERVICE_VALUE_QUALITIES[1],
        ...params
      ]
    );

  return (rows || []).map(
    row => ({
      service_id:
        number(row.service_id),

      service_name:
        String(
          row.service_name ||
          "Unlisted Service"
        ).trim(),

      category:
        String(
          row.category || ""
        ).trim(),

      booking_count:
        number(
          row.booking_count
        ),

      total_quantity:
        number(
          row.total_quantity
        ),

      /*
       * Internal compatibility metric.
       *
       * This is booked Service value from
       * trusted snapshots. It is NOT
       * collected payment revenue.
       */
      attributed_booked_value:
        number(
          row.attributed_booked_value
        )
    })
  );
}

module.exports = {
  TRUSTED_SERVICE_BOOKING_STATUS_PREDICATE,
  TRUSTED_SERVICE_VALUE_QUALITIES,
  loadTrustedServicePerformance
};