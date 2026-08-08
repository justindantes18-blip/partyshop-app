const {
  transactionQuery
} = require(
  "../../database/query"
);

async function validateInventorySetComponents(
  connection,
  components,
  parentId = null
) {
  const ids =
    components.map(
      (component) =>
        component.component_inventory_id
    );

  if (
    parentId &&
    ids.includes(
      Number(parentId)
    )
  ) {
    throw Object.assign(
      new Error(
        "A rental set cannot include itself as a component."
      ),
      {
        statusCode: 400
      }
    );
  }

  const rows =
    await transactionQuery(
      connection,
      `
        SELECT
          i.id,
          i.item_name,
          i.item_type,
          i.price_unit,
          i.status,
          i.quantity,
          COALESCE(i.damaged_quantity, 0) AS damaged_quantity,
          COALESCE(i.lost_quantity, 0) AS lost_quantity,
          COALESCE((
            SELECT SUM(
              GREATEST(
                0,
                COALESCE(bi.qty, 0)
                - COALESCE(bi.qty_returned, 0)
                - COALESCE(bi.qty_damaged, 0)
                - COALESCE(bi.qty_lost, 0)
              )
            )
            FROM booking_items bi
            JOIN bookings b
              ON b.id = bi.booking_id
            WHERE bi.inventory_id = i.id
              AND LOWER(
                COALESCE(b.status, '')
              ) NOT IN (
                'awaiting_payment',
                'cancelled',
                'canceled',
                'completed'
              )
          ), 0) AS reserved_quantity,
          COALESCE((
            SELECT SUM(
              COALESCE(
                bi.qty_damaged,
                0
              ) +
              COALESCE(
                bi.qty_lost,
                0
              )
            )
            FROM booking_items bi
            WHERE bi.inventory_id = i.id
          ), 0) AS damaged_lost_qty
        FROM inventory i
        WHERE i.id IN (?)
        FOR UPDATE
      `,
      [ids]
    );

  if (
    rows.length !== ids.length
  ) {
    throw Object.assign(
      new Error(
        "One or more selected rental components could not be found."
      ),
      {
        statusCode: 400
      }
    );
  }

  const nestedRows =
    await transactionQuery(
      connection,
      "SELECT DISTINCT set_inventory_id FROM inventory_set_components WHERE set_inventory_id IN (?)",
      [ids]
    );

  const nestedIds =
    new Set(
      nestedRows.map(
        (row) =>
          Number(
            row.set_inventory_id
          )
      )
    );

  const trustedById =
    new Map(
      rows.map(
        (row) => [
          Number(row.id),
          row
        ]
      )
    );

  const validated =
    components.map(
      (component) => {
        const item =
          trustedById.get(
            component.component_inventory_id
          );

        const status =
          String(
            item?.status || ""
          )
            .trim()
            .toLowerCase();

        if (
          !item ||
          item.item_type !==
            "for_rent" ||
          [
            "inactive",
            "deleted",
            "archived"
          ].includes(status)
        ) {
          throw Object.assign(
            new Error(
              "Every set component must be an available Rental Asset."
            ),
            {
              statusCode: 400
            }
          );
        }

        if (
          String(
            item.price_unit || ""
          )
            .trim()
            .toLowerCase() ===
            "per set" ||
          nestedIds.has(
            Number(item.id)
          )
        ) {
          throw Object.assign(
            new Error(
              "Rental sets cannot contain another composite set."
            ),
            {
              statusCode: 400
            }
          );
        }

        const damagedLost =
          Math.max(
            Number(
              item.damaged_lost_qty ||
              0
            ),

            Number(
              item.damaged_quantity ||
              0
            ) +
              Number(
                item.lost_quantity ||
                0
              )
          );

        const availableQuantity =
          Math.max(
            0,

            Number(
              item.quantity || 0
            ) -
              Number(
                item.reserved_quantity ||
                0
              ) -
              damagedLost
          );

        return {
          ...component,

          component_item_name:
            item.item_name,

          component_quantity:
            Number(
              item.quantity || 0
            ),

          component_available_quantity:
            availableQuantity,

          supported_set_quantity:
            Math.floor(
              availableQuantity /
                component.quantity_per_set
            )
        };
      }
    );

  return {
    components:
      validated,

    calculatedSetQuantity:
      Math.min(
        ...validated.map(
          (component) =>
            component.supported_set_quantity
        )
      )
  };
}

module.exports = {
  validateInventorySetComponents
};