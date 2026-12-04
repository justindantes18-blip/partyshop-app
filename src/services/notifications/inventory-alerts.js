const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  createNotification
} = require("./notifications");

async function syncInventoryLowStockNotification(
  {
    inventoryId,
    itemName,
    quantity,
    status
  },
  connection = null,
  {
    query = dbQuery,
    txQuery = transactionQuery,
    notificationWriter = createNotification
  } = {}
) {
  const id = Number(inventoryId || 0);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return { changed: false };
  }

  const run = connection
    ? (sql, params) =>
        txQuery(connection, sql, params)
    : query;

  const normalizedStatus = String(status || "")
    .trim()
    .toLowerCase();

  const needsAttention =
    normalizedStatus === "low" ||
    normalizedStatus === "out";

  if (!needsAttention) {
    const result = await run(
      `DELETE FROM notifications
       WHERE user_role IN ('admin', 'backoffice')
         AND type = 'low_stock'
         AND ref_id = ?`,
      [id]
    );

    return {
      changed:
        Number(result?.affectedRows || 0) > 0,
      resolved: true
    };
  }

  const existing = await run(
    `SELECT id
     FROM notifications
     WHERE user_role IN ('admin', 'backoffice')
       AND type = 'low_stock'
       AND ref_id = ?
     ORDER BY id DESC
     LIMIT 1
     FOR UPDATE`,
    [id]
  );

  if (Array.isArray(existing) && existing.length) {
    return {
      changed: false,
      duplicate: true
    };
  }

  const quantityLabel = Number.isFinite(Number(quantity))
    ? `${Number(quantity)} remaining`
    : "stock requires review";

  await notificationWriter({
    user_role: "backoffice",
    title:
      normalizedStatus === "out"
        ? "Inventory out of stock"
        : "Inventory low stock",
    message:
      `${String(itemName || `Inventory #${id}`).trim()} has ${quantityLabel}. Review inventory availability.`,
    type: "low_stock",
    ref_id: id
  }, connection);

  return {
    changed: true,
    created: true
  };
}

async function syncInventoryLowStockNotificationForItem(
  inventoryId,
  connection = null,
  dependencies = {}
) {
  const id = Number(inventoryId || 0);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return { changed: false };
  }

  const query = dependencies.query || dbQuery;
  const txQuery = dependencies.txQuery || transactionQuery;
  const run = connection
    ? (sql, params) => txQuery(connection, sql, params)
    : query;

  const rows = await run(
    `SELECT
       i.item_name,
       i.quantity,
       i.status,
       COUNT(iv.id) AS variant_count,
       MIN(iv.quantity) AS lowest_variant_quantity
     FROM inventory i
     LEFT JOIN inventory_variants iv
       ON iv.inventory_id = i.id
     WHERE i.id = ?
     GROUP BY
       i.id,
       i.item_name,
       i.quantity,
       i.status`,
    [id]
  );

  if (!Array.isArray(rows) || !rows.length) {
    return { changed: false };
  }

  const hasVariants =
    Number(rows[0].variant_count || 0) > 0;
  const quantity = hasVariants
    ? Number(rows[0].lowest_variant_quantity || 0)
    : Number(rows[0].quantity || 0);
  const status = hasVariants
    ? quantity <= 0
      ? "out"
      : quantity < 10
        ? "low"
        : "available"
    : rows[0].status;

  return syncInventoryLowStockNotification({
    inventoryId: id,
    itemName: rows[0].item_name,
    quantity,
    status
  }, connection, dependencies);
}

module.exports = {
  syncInventoryLowStockNotification,
  syncInventoryLowStockNotificationForItem
};
