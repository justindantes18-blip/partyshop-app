const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

let inventoryMovementColumnsCache =
  null;

async function getInventoryMovementColumns(
  connection = null
) {
  if (
    inventoryMovementColumnsCache
  ) {
    return (
      inventoryMovementColumnsCache
    );
  }

  try {
    const rows = connection
      ? await transactionQuery(
          connection,
          "SHOW COLUMNS FROM inventory_movements"
        )
      : await dbQuery(
          "SHOW COLUMNS FROM inventory_movements"
        );

    inventoryMovementColumnsCache =
      new Set(
        (rows || []).map(
          (row) => row.Field
        )
      );
  } catch (error) {
    inventoryMovementColumnsCache =
      new Set();

    logServerError(
      "load inventory movement columns",
      error
    );
  }

  return inventoryMovementColumnsCache;
}

async function logInventoryMovement({
  inventory_id,
  movement_type,
  quantity = 0,
  stock_before = null,
  stock_after = null,
  reference_type = null,
  reference_id = null,
  notes = null,
  created_by = null,
  connection = null,
  required = false
} = {}) {
  const inventoryId =
    Number(inventory_id || 0);

  if (
    !inventoryId ||
    !movement_type
  ) {
    return;
  }

  try {
    const columns =
      await getInventoryMovementColumns(
        connection
      );

    if (!columns.size) {
      const error = new Error(
        "Inventory movement storage is unavailable."
      );

      if (required) {
        throw error;
      }

      logServerError(
        "write inventory movement log",
        error
      );

      return;
    }

    const fieldValues = {
      inventory_id:
        inventoryId,

      movement_type:
        String(movement_type),

      quantity:
        Number(quantity || 0),

      qty:
        Number(quantity || 0),

      stock_before:
        stock_before === null ||
        stock_before === undefined
          ? null
          : Number(stock_before),

      stock_after:
        stock_after === null ||
        stock_after === undefined
          ? null
          : Number(stock_after),

      reference_type:
        reference_type || null,

      source_type:
        reference_type || null,

      reference_id:
        reference_id || null,

      source_id:
        reference_id || null,

      notes:
        notes || null,

      created_by:
        created_by || null,

      staff_name:
        created_by || null
    };

    const insertColumns = [
      "inventory_id",
      "movement_type",

      columns.has("quantity")
        ? "quantity"
        : "qty",

      "stock_before",
      "stock_after",

      columns.has(
        "reference_type"
      )
        ? "reference_type"
        : "source_type",

      columns.has(
        "reference_id"
      )
        ? "reference_id"
        : "source_id",

      "notes",

      columns.has("created_by")
        ? "created_by"
        : "staff_name"
    ].filter(
      (column) =>
        columns.has(column)
    );

    if (
      !insertColumns.includes(
        "inventory_id"
      ) ||
      !insertColumns.includes(
        "movement_type"
      )
    ) {
      const error = new Error(
        "Inventory movement storage is missing required fields."
      );

      if (required) {
        throw error;
      }

      logServerError(
        "write inventory movement log",
        error
      );

      return;
    }

    const sql =
      `INSERT INTO inventory_movements ` +
      `(${insertColumns.join(", ")}) ` +
      `VALUES (` +
      `${insertColumns
        .map(() => "?")
        .join(", ")}` +
      `)`;

    const params =
      insertColumns.map(
        (column) =>
          fieldValues[column]
      );

    if (connection) {
      await transactionQuery(
        connection,
        sql,
        params
      );
    } else {
      await dbQuery(
        sql,
        params
      );
    }
  } catch (error) {
    logServerError(
      "write inventory movement log",
      error
    );

    if (required) {
      throw error;
    }
  }
}

module.exports = {
  logInventoryMovement
};