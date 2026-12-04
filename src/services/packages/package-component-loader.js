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
  resolveTrustedPackageAvailability
} = require(
  "./package-availability"
);

const {
  packageSupportsEvent
} = require(
  "./package-event-compatibility"
);

const PACKAGE_DIAGNOSTICS =
  process.env.PACKAGE_DIAGNOSTICS === "true";

async function loadTrustedPackageComponents(
  packageId,
  eventType = ""
) {
  const normalizedPackageId =
    Number(packageId || 0);

  if (
    !Number.isInteger(
      normalizedPackageId
    ) ||
    normalizedPackageId <= 0
  ) {
    throw Object.assign(
      new Error(
        "The selected package is unavailable."
      ),
      {
        statusCode: 400
      }
    );
  }

  const [
    packageRows,
    eventTypeRows,
    services,
    inventoryItems
  ] = await Promise.all([
    dbQuery(
      "SELECT id, name, price, status, event_type, applies_to_all_events FROM packages WHERE id = ? LIMIT 1",
      [normalizedPackageId]
    ),

    dbQuery(
      "SELECT event_type FROM package_event_types WHERE package_id = ? ORDER BY event_type",
      [normalizedPackageId]
    ),

    dbQuery(
      `SELECT
         ps.id AS package_service_id,
         ps.package_id,
         ps.service_id,
         ps.qty,
         ps.is_included,
         ps.service_name AS configured_service_name,
         ps.requires_reference_image,
         ps.requires_catering_dish_selection,
         ps.requires_serving_style_selection,
         ps.requires_coverage_type_selection,
         ps.requires_duration_selection,
         ps.requires_deliverable_selection,
         ps.deliverables_required,
         ps.dishes_required,
         ps.dish_rule_mode,
         ps.min_allowed_hours,
         ps.max_allowed_hours,
         ps.default_included_hours,
         s.service_name,
         s.category,
         s.status
       FROM package_services ps
       LEFT JOIN services s
         ON s.id = ps.service_id
       WHERE ps.package_id = ?
       ORDER BY ps.id`,
      [normalizedPackageId]
    ),

    dbQuery(
      `SELECT
         pi.id AS package_item_id,
         pi.package_id,
         pi.inventory_id,
         pi.qty_needed,
         pi.is_included,
         pi.is_priced_addon,
         pi.requires_variant_selection,
         pi.requires_reference_image,
         i.item_name,
         i.item_type,
         i.price_unit,
         i.pieces_per_pack,
         i.capacity_per_set,
         i.is_customizable,
         i.status,
         i.quantity AS available_quantity,
         i.price
       FROM package_items pi
       LEFT JOIN inventory i
         ON i.id = pi.inventory_id
       WHERE pi.package_id = ?
       ORDER BY pi.id`,
      [normalizedPackageId]
    )
  ]);

  const packageRow =
    packageRows[0];

  if (!packageRow) {
    throw Object.assign(
      new Error(
        "The selected package is currently unavailable."
      ),
      {
        statusCode: 400
      }
    );
  }

  packageRow.event_types = (eventTypeRows || []).map(row => String(row.event_type || "").trim()).filter(Boolean);

  if (String(eventType || "").trim() && !packageSupportsEvent(packageRow, eventType)) {
    throw Object.assign(
      new Error("The selected package is not suitable for this event type."),
      { statusCode: 400 }
    );
  }

  if (PACKAGE_DIAGNOSTICS) {
    console.info(
      "Package component diagnostic:",
      {
        packageId:
          normalizedPackageId,

        services:
          services.map(
            (row) => ({
              id:
                Number(
                  row.service_id || 0
                ) || null,

              name:
                row.service_name || null
            })
          ),

        inventoryItems:
          inventoryItems.map(
            (row) => ({
              id:
                Number(
                  row.inventory_id || 0
                ) || null,

              name:
                row.item_name || null,

              type:
                row.item_type || null,

              status:
                row.status || null
            })
          )
      }
    );
  }

  const baseIncludedInventory =
    inventoryItems.filter(
      (row) =>
        normalizeDatabaseFlag(
          row.is_included
        ) === 1 &&
        normalizeDatabaseFlag(
          row.is_priced_addon
        ) !== 1
    );

  const baseIncludedServices =
    services.filter(
      (row) =>
        normalizeDatabaseFlag(
          row.is_included
        ) === 1
    );

  const availability =
    resolveTrustedPackageAvailability(
      packageRow,
      baseIncludedInventory,
      baseIncludedServices
    );

  if (!availability.is_bookable) {
    throw Object.assign(
      new Error(
        `${availability.availability_message}.`
      ),
      {
        statusCode: 400
      }
    );
  }

  return {
    package: packageRow,
    services,
    inventoryItems,
    availability
  };
}

module.exports = {
  loadTrustedPackageComponents
};
