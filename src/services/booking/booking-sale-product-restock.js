const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  withDbTransaction
} = require(
  "../../database/transaction"
);

const {
  logInventoryMovement
} = require(
  "../inventory/inventory-movements"
);

async function restoreBookingSaleProducts(
  bookingId,
  bookingCode = ""
) {
  const movements =
    await withDbTransaction(
      async connection => {
        const bookingRows =
          await transactionQuery(
            connection,
            "SELECT id, stock_deducted FROM bookings WHERE id = ? FOR UPDATE",
            [bookingId]
          );

        if (
          !bookingRows.length ||
          Number(
            bookingRows[0]
              .stock_deducted
          ) !== 1
        ) {
          return [];
        }

        const items =
          await transactionQuery(
            connection,
            `SELECT
               bi.inventory_id,
               SUM(bi.qty) AS qty,
               i.item_name,
               i.quantity
             FROM booking_items bi
             INNER JOIN inventory i
               ON i.id = bi.inventory_id
             WHERE bi.booking_id = ?
               AND LOWER(i.item_type) = 'for_sale'
             GROUP BY
               bi.inventory_id,
               i.item_name,
               i.quantity
             FOR UPDATE`,
            [bookingId]
          );

        const results = [];

        for (const item of items) {
          const quantity =
            Number(
              item.qty || 0
            );

          const before =
            Number(
              item.quantity || 0
            );

          await transactionQuery(
            connection,
            "UPDATE inventory SET quantity = quantity + ?, status = CASE WHEN quantity + ? < 10 THEN 'low' ELSE 'active' END WHERE id = ?",
            [
              quantity,
              quantity,
              item.inventory_id
            ]
          );

          results.push({
            inventory_id:
              item.inventory_id,

            quantity,
            before,

            after:
              before + quantity
          });
        }

        await transactionQuery(
          connection,
          "UPDATE bookings SET stock_deducted = 0 WHERE id = ?",
          [bookingId]
        );

        return results;
      }
    );

  for (
    const movement
    of movements
  ) {
    await logInventoryMovement({
      inventory_id:
        movement.inventory_id,

      movement_type:
        "stock_in",

      quantity:
        movement.quantity,

      stock_before:
        movement.before,

      stock_after:
        movement.after,

      reference_type:
        "booking",

      reference_id:
        bookingId,

      notes:
        `Included product restored after booking cancellation ${bookingCode || bookingId}`
    });
  }
}

module.exports = {
  restoreBookingSaleProducts
};
