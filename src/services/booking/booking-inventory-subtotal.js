const {
  dbQuery
} = require(
  "../../database/query"
);

async function calculateTrustedNonHostBookingAmount({
  packageId,
  bookingItems = [],
  eventAddons = []
} = {}) {
  let total = 0;

  if (Number(packageId) > 0) {
    const packageRows = await dbQuery(
      "SELECT price FROM packages WHERE id = ? AND status = 'active' LIMIT 1",
      [Number(packageId)]
    );

    if (!packageRows.length) {
      throw Object.assign(
        new Error(
          "The selected package is unavailable."
        ),
        {
          statusCode: 400
        }
      );
    }

    total += Number(
      packageRows[0].price || 0
    );
  }

  const standaloneItems =
    (
      Array.isArray(bookingItems)
        ? bookingItems
        : []
    ).filter(
      (item) =>
        Number(item.inventory_id) > 0 &&
        !Number(item.package_id || 0)
    );

  const addonItems =
    Array.isArray(eventAddons)
      ? eventAddons
      : [];

  if (
    [
      ...standaloneItems,
      ...addonItems
    ].some(
      (item) =>
        ![
          "for_rent",
          "for_sale",
          "event_addon"
        ].includes(
          String(
            item.item_type || ""
          ).toLowerCase()
        )
    )
  ) {
    throw Object.assign(
      new Error(
        "One or more booking item types are unsupported."
      ),
      {
        statusCode: 400
      }
    );
  }

  const inventoryIds = [
    ...new Set(
      [
        ...standaloneItems,
        ...addonItems
      ]
        .map(
          (item) =>
            Number(
              item.inventory_id
            )
        )
        .filter(Boolean)
    )
  ];

  if (!inventoryIds.length) {
    return total;
  }

  const rows = await dbQuery(
    "SELECT id, price FROM inventory WHERE id IN (?)",
    [inventoryIds]
  );

  const prices =
    new Map(
      rows.map(
        (row) => [
          Number(row.id),
          Number(row.price || 0)
        ]
      )
    );

  for (
    const item
    of [
      ...standaloneItems,
      ...addonItems
    ]
  ) {
    const inventoryId =
      Number(
        item.inventory_id
      );

    if (
      !prices.has(
        inventoryId
      )
    ) {
      throw Object.assign(
        new Error(
          "One or more selected items are unavailable."
        ),
        {
          statusCode: 400
        }
      );
    }

    total +=
      prices.get(
        inventoryId
      ) *
      Math.max(
        1,
        Number(item.qty || 1)
      );
  }

  return total;
}

module.exports = {
  calculateTrustedNonHostBookingAmount
};