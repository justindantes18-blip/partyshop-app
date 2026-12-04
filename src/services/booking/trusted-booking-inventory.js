const {
  dbQuery
} = require(
  "../../database/query"
);

const {
  normalizeDatabaseFlag
} = require(
  "../../utils/shared/database-flags"
);

const {
  isAvailableInventoryStatus
} = require(
  "../../utils/inventory/inventory-status"
);

const {
  loadTrustedPackageComponents
} = require(
  "../packages/package-component-loader"
);

async function buildTrustedBookingInventoryItems({
  packageId,
  bookingItems = [],
  eventAddons = [],
  packageComponents = null
} = {}) {
  const trustedPackageItems = [];

  if (Number(packageId) > 0) {
    const rows = (
      packageComponents ||
      await loadTrustedPackageComponents(
        packageId
      )
    ).inventoryItems.filter(
      row =>
        normalizeDatabaseFlag(
          row.is_included
        ) === 1 &&
        normalizeDatabaseFlag(
          row.is_priced_addon
        ) !== 1
    );

    for (const row of rows) {
      const itemType =
        String(
          row.item_type || ""
        ).toLowerCase();

      trustedPackageItems.push({
        inventory_id:
          Number(row.inventory_id),

        qty:
          Math.max(
            1,
            Number(
              row.qty_needed || 1
            )
          ),

        item_name:
          row.item_name ||
          "Package item",

        item_type:
          itemType,

        inventory_status:
          row.status,

        package_id:
          Number(packageId),

        source_type:
          "package_included",

        price: 0,
        inventory_price: Number(row.price || 0)
      });
    }
  }

  const submittedStandalone = (
    Array.isArray(bookingItems)
      ? bookingItems
      : []
  ).filter(
    item =>
      !Number(
        item.package_id || 0
      )
  );

  const submittedAddons =
    Array.isArray(eventAddons)
      ? eventAddons
      : [];

  const supportedInventoryTypes =
    new Set([
      "for_rent",
      "for_sale",
      "event_addon"
    ]);

  for (
    const item
    of submittedStandalone
  ) {
    const submittedType =
      String(
        item?.item_type || ""
      ).toLowerCase();

    if (
      submittedType !==
        "for_rent" ||
      !Number.isInteger(
        Number(
          item?.inventory_id || 0
        )
      ) ||
      Number(
        item.inventory_id
      ) <= 0 ||
      !Number.isInteger(
        Number(
          item?.qty || 0
        )
      ) ||
      Number(item.qty) <= 0
    ) {
      throw Object.assign(
        new Error(
          "One or more booking items have an unsupported type or invalid quantity."
        ),
        {
          statusCode: 400
        }
      );
    }
  }

  for (
    const item
    of submittedAddons
  ) {
    const submittedType =
      String(
        item?.item_type || ""
      ).toLowerCase();

    if (
      submittedType !==
        "event_addon" ||
      !Number.isInteger(
        Number(
          item?.inventory_id || 0
        )
      ) ||
      Number(
        item.inventory_id
      ) <= 0 ||
      !Number.isInteger(
        Number(
          item?.qty || 0
        )
      ) ||
      Number(item.qty) <= 0
    ) {
      throw Object.assign(
        new Error(
          "One or more event add-ons have an unsupported type or invalid quantity."
        ),
        {
          statusCode: 400
        }
      );
    }
  }

  const submitted = [
    ...submittedStandalone,
    ...submittedAddons
  ];

  const ids = [
    ...new Set(
      submitted
        .map(
          item =>
            Number(
              item.inventory_id
            )
        )
        .filter(Boolean)
    )
  ];

  const rows =
    ids.length
      ? await dbQuery(
          "SELECT id, item_name, item_type, status, price FROM inventory WHERE id IN (?)",
          [ids]
        )
      : [];

  const byId =
    new Map(
      rows.map(
        row => [
          Number(row.id),
          row
        ]
      )
    );

  const trustSubmitted = item => {
    const row =
      byId.get(
        Number(
          item.inventory_id
        )
      );

    const itemType =
      String(
        row?.item_type || ""
      ).toLowerCase();

    const submittedType =
      String(
        item.item_type || ""
      ).toLowerCase();

    if (
      !row ||
      !supportedInventoryTypes.has(
        itemType
      ) ||
      submittedType !==
        itemType ||
      !isAvailableInventoryStatus(
        row.status
      )
    ) {
      throw Object.assign(
        new Error(
          "One or more selected items are unavailable or use an unsupported item type."
        ),
        {
          statusCode: 400
        }
      );
    }

    return {
      inventory_id:
        Number(row.id),

      qty:
        Math.max(
          1,
          Number(item.qty || 1)
        ),

      item_name:
        row.item_name ||
        "Item",

      item_type:
        itemType,

      inventory_status:
        row.status,

      price:
        Number(
          row.price || 0
        ),

      inventory_price:
        Number(row.price || 0),

      source_type:
        "standalone"
    };
  };

  return {
    bookingItems: [
      ...trustedPackageItems,
      ...submittedStandalone.map(
        trustSubmitted
      )
    ],

    eventAddons:
      submittedAddons.map(
        trustSubmitted
      )
  };
}

module.exports = {
  buildTrustedBookingInventoryItems
};
