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

const inventoryAlerts = require(
  "../notifications/inventory-alerts"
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

        const holds = require('../inventory/product-stock-holds');
        const { lines: items } = await holds.productLinesForScope(connection, { booking_id: bookingId, includeConsumed: true });
        const stocks = await holds.lockProductRows(connection, items);

        const results = [];

        for (const item of items) {
          const quantity =
            Number(
              item.qty || 0
            );

          const stock = item.variant_id
            ? stocks.variants.find(row => Number(row.id) === item.variant_id)
            : stocks.inventory.find(row => Number(row.id) === item.inventory_id);
          if (!stock) throw new Error('The original product stock pool is unavailable for restocking.');
          const before = Number(stock.quantity || 0);

          await transactionQuery(
            connection,
            `UPDATE ${item.variant_id ? 'inventory_variants' : 'inventory'} SET status = CASE WHEN quantity + ? < 10 THEN 'low' ELSE 'available' END, quantity = quantity + ? WHERE id = ?`,
            [
              quantity,
              quantity,
              item.variant_id || item.inventory_id
            ]
          );

          results.push({
            inventory_id:
              item.inventory_id,

            variant_id: item.variant_id,
            quantity,
            before,

            after:
              before + quantity
          });
        }

        for (const inventoryId of new Set(
          items.map(item => Number(item.inventory_id || 0))
        )) {
          if (
            typeof inventoryAlerts
              .syncInventoryLowStockNotificationForItem ===
              "function"
          ) {
            await inventoryAlerts
              .syncInventoryLowStockNotificationForItem(
                inventoryId,
                connection
              );
          }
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
        `Included product restored after booking cancellation ${bookingCode || bookingId}${movement.variant_id ? ` (variant ${movement.variant_id})` : ''}`
    });
  }
}

module.exports = {
  restoreBookingSaleProducts
};
