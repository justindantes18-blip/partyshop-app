const {
  transactionQuery
} = require("../../database/query");

async function validateBookingAvailabilityInTransaction(
  connection,
  items,
  startDate,
  endDate,
  {
    excludeBookingId = null
  } = {}
) {
  const merged = Array.from(
    (items || []).reduce(
      (map, item) => {
        const id = Number(
          item.inventory_id || 0
        );

        const itemType = String(
          item.item_type || ""
        ).toLowerCase();

        if (
          !id ||
          ![
            "for_rent",
            "event_addon"
          ].includes(itemType)
        ) {
          return map;
        }

        const current =
          map.get(id);

        if (current) {
          current.qty += Number(
            item.qty || 0
          );
        } else {
          map.set(id, {
            ...item,
            inventory_id: id,
            qty: Number(
              item.qty || 0
            )
          });
        }

        return map;
      },
      new Map()
    ).values()
  );

  if (!merged.length) {
    return;
  }

  const ids = merged.map(
    (item) =>
      item.inventory_id
  );

  const stockRows =
    await transactionQuery(
      connection,
      `SELECT
         id,
         item_name,
         quantity
       FROM inventory
       WHERE id IN (?)
       FOR UPDATE`,
      [ids]
    );

  const stock = new Map(
    stockRows.map(
      (row) => [
        Number(row.id),
        row
      ]
    )
  );

  const reservedRows =
    await transactionQuery(
      connection,
      `SELECT
         bi.inventory_id,
         SUM(bi.qty) AS reserved_qty
       FROM booking_items bi
       INNER JOIN bookings b
         ON b.id = bi.booking_id
       WHERE b.status NOT IN (
         'awaiting_payment',
         'cancelled'
       )
         AND bi.inventory_id IN (?)
         AND DATE(b.event_date) <= ?
         AND DATE(
           COALESCE(
             b.event_end_date,
             b.event_date
           )
         ) >= ?
         AND (
           ? IS NULL
           OR b.id <> ?
         )
       GROUP BY bi.inventory_id`,
      [
        ids,
        endDate,
        startDate,
        excludeBookingId || null,
        excludeBookingId || null
      ]
    );

  const reserved = new Map(
    reservedRows.map(
      (row) => [
        Number(
          row.inventory_id
        ),
        Number(
          row.reserved_qty || 0
        )
      ]
    )
  );

  for (const item of merged) {
    const row = stock.get(
      item.inventory_id
    );

    const available =
      Number(
        row?.quantity || 0
      ) -
      Number(
        reserved.get(
          item.inventory_id
        ) || 0
      );

    if (
      !row ||
      available < item.qty
    ) {
      throw Object.assign(
        new Error(
          available <= 0
            ? (
                `${
                  row?.item_name ||
                  item.item_name ||
                  "Rental item"
                } is fully booked for the selected dates.`
              )
            : (
                `Only ${available} ` +
                `${row.item_name} are available for the selected dates.`
              )
        ),
        {
          statusCode: 409
        }
      );
    }
  }
}

module.exports = {
  validateBookingAvailabilityInTransaction
};