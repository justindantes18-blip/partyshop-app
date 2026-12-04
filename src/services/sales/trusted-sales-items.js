const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  isAvailableInventoryStatus
} = require(
  "../../utils/inventory/inventory-status"
);

async function validateTrustedSalesItems(
  items = [],
  connection = null,
  lockRows = false
) {
  const submitted =
    Array.isArray(items)
      ? items
      : [];

  if (!submitted.length) {
    throw Object.assign(
      new Error(
        "Add at least one Shop Item."
      ),
      {
        statusCode: 400
      }
    );
  }

  const submittedLines =
    submitted.map((item) => ({
      inventory_id: Number(
        item.inventory_id || 0
      ),

      variant_id:
        Number(
          item.variant_id || 0
        ) || null,

      qty: Number(
        item.qty || 0
      )
    }));

  if (
    submittedLines.some(
      (item) =>
        !Number.isInteger(
          item.inventory_id
        ) ||
        item.inventory_id <= 0 ||
        !Number.isInteger(
          item.qty
        ) ||
        item.qty <= 0
    )
  ) {
    throw Object.assign(
      new Error(
        "One or more Shop Item selections are invalid."
      ),
      {
        statusCode: 400
      }
    );
  }

  const normalized =
    Array.from(
      submittedLines.reduce(
        (lines, item) => {
          const key =
            `${item.inventory_id}:` +
            `${item.variant_id || 0}`;

          const existing =
            lines.get(key);

          if (existing) {
            existing.qty +=
              item.qty;
          } else {
            lines.set(
              key,
              { ...item }
            );
          }

          return lines;
        },
        new Map()
      ).values()
    );

  const query = connection
    ? transactionQuery
    : dbQuery;

  const args = connection
    ? [connection]
    : [];

  const ids = [
    ...new Set(
      normalized.map(
        (item) =>
          item.inventory_id
      )
    )
  ].sort((left, right) => left - right);

  const inventoryRows =
    await query(
      ...args,
      `SELECT
         id,
         item_name,
         item_type,
         status,
         quantity,
         price,
         image
       FROM inventory
       WHERE id IN (?)
       ORDER BY id ASC${
         lockRows
           ? " FOR UPDATE"
           : ""
       }`,
      [ids]
    );

  const inventoryById =
    new Map(
      inventoryRows.map(
        (row) => [
          Number(row.id),
          row
        ]
      )
    );

  const variantIds = [
    ...new Set(
      normalized
        .map(
          (item) =>
            item.variant_id
        )
        .filter(Boolean)
    )
  ].sort((left, right) => left - right);

  const variantRows =
    variantIds.length
      ? await query(
          ...args,
          `SELECT
             id,
             inventory_id,
             color,
             size,
             quantity,
             price_adjustment,
             image,
             status
           FROM inventory_variants
           WHERE id IN (?)
           ORDER BY id ASC${
             lockRows
               ? " FOR UPDATE"
               : ""
           }`,
          [variantIds]
        )
      : [];

  const variantsById =
    new Map(
      variantRows.map(
        (row) => [
          Number(row.id),
          row
        ]
      )
    );

  const variantCountRows =
    await query(
      ...args,
      `SELECT
         inventory_id,
         COUNT(*) AS total
       FROM inventory_variants
       WHERE inventory_id IN (?)
       GROUP BY inventory_id`,
      [ids]
    );

  const variantCounts =
    new Map(
      variantCountRows.map(
        (row) => [
          Number(
            row.inventory_id
          ),

          Number(
            row.total || 0
          )
        ]
      )
    );

  const trusted = [];

  for (
    const item of normalized
  ) {
    const inventory =
      inventoryById.get(
        item.inventory_id
      );

    if (
      !inventory ||
      String(
        inventory.item_type || ""
      ).toLowerCase() !==
        "for_sale"
    ) {
      throw Object.assign(
        new Error(
          "One or more Shop Items are currently unavailable."
        ),
        {
          statusCode: 400
        }
      );
    }

    if (
      !isAvailableInventoryStatus(
        inventory.status
      )
    ) {
      const itemName = String(
        inventory.item_name || ""
      ).trim();

      const message = itemName
        ? (
            `The Shop Item ` +
            `\u2018${itemName}\u2019 ` +
            `is currently unavailable.`
          )
        : (
            "One or more Shop Items " +
            "are currently unavailable."
          );

      throw Object.assign(
        new Error(message),
        {
          statusCode: 400
        }
      );
    }

    let variant = null;

    if (item.variant_id) {
      variant =
        variantsById.get(
          item.variant_id
        );

      if (
        !variant ||
        Number(
          variant.inventory_id
        ) !==
          item.inventory_id ||
        !isAvailableInventoryStatus(variant.status)
      ) {
        throw Object.assign(
          new Error(
            `The selected variant for ` +
            `${inventory.item_name} ` +
            `is unavailable.`
          ),
          {
            statusCode: 400
          }
        );
      }
    } else if (
      Number(
        variantCounts.get(
          item.inventory_id
        ) || 0
      ) > 0
    ) {
      throw Object.assign(
        new Error(
          `Select a variant for ` +
          `${inventory.item_name}.`
        ),
        {
          statusCode: 400
        }
      );
    }

    const available = Number(
      variant
        ? variant.quantity
        : inventory.quantity || 0
    );

    if (
      available < item.qty
    ) {
      throw Object.assign(
        new Error(
          `Only ${Math.max(
            0,
            available
          )} ` +
          `${inventory.item_name} ` +
          `are available.`
        ),
        {
          statusCode: 409
        }
      );
    }

    const unitPrice =
      Number(
        inventory.price || 0
      ) +
      Number(
        variant
          ?.price_adjustment || 0
      );

    if (
      !Number.isFinite(
        unitPrice
      ) ||
      unitPrice < 0
    ) {
      throw Object.assign(
        new Error(
          `The price for ` +
          `${inventory.item_name} ` +
          `is invalid.`
        ),
        {
          statusCode: 409
        }
      );
    }

    trusted.push({
      inventory_id:
        item.inventory_id,

      variant_id:
        item.variant_id,

      item_name:
        inventory.item_name,

      selected_color:
        variant?.color || "",

      selected_size:
        variant?.size || "",

      qty: item.qty,

      unit_price:
        unitPrice,

      image:
        variant?.image ||
        inventory.image ||
        ""
    });
  }

  return {
    items: trusted,

    subtotal:
      trusted.reduce(
        (sum, item) =>
          sum +
          item.unit_price *
            item.qty,
        0
      )
  };
}

module.exports = {
  validateTrustedSalesItems
};
