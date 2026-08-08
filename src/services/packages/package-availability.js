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

const PACKAGE_DIAGNOSTICS =
  process.env.PACKAGE_DIAGNOSTICS === "true";

function resolveTrustedPackageAvailability(
  packageRow = {},
  inventoryItems = [],
  services = []
) {
  const physicalItems = (
    Array.isArray(inventoryItems)
      ? inventoryItems
      : []
  ).filter(item => (
    item?.is_included === undefined
    || (
      normalizeDatabaseFlag(item.is_included) === 1
      && normalizeDatabaseFlag(item.is_priced_addon) !== 1
    )
  ));

  const includedServices = (
    Array.isArray(services)
      ? services
      : []
  ).filter(service => (
    service?.is_included === undefined
    || normalizeDatabaseFlag(service.is_included) === 1
  ));

  const hasPhysicalItems =
    physicalItems.length > 0;

  const hasServices =
    includedServices.length > 0;

  const supportedItemTypes =
    new Set([
      "for_rent",
      "for_sale",
      "event_addon"
    ]);

  const servicesAvailable =
    includedServices.every(service => (
      Number(service.service_id || 0) > 0
      && Boolean(
        String(
          service.service_name || ""
        ).trim()
      )
      && String(
        service.service_status
        || service.status
        || ""
      ).toLowerCase() === "active"
    ));

  const physicalItemsAvailable =
    physicalItems.every(item => {
      const requiredQuantity =
        Number(item.qty_needed || 0);

      const availableQuantity =
        Number(
          item.available_quantity
          ?? item.quantity
          ?? 0
        );

      return Number(item.inventory_id || 0) > 0
        && Boolean(
          String(
            item.item_name || ""
          ).trim()
        )
        && supportedItemTypes.has(
          String(
            item.item_type || ""
          ).toLowerCase()
        )
        && isAvailableInventoryStatus(
          item.inventory_status
          || item.status
        )
        && Number.isFinite(requiredQuantity)
        && requiredQuantity > 0
        && Number.isFinite(availableQuantity)
        && availableQuantity >= requiredQuantity;
    });

  const availableCount =
    hasPhysicalItems && physicalItemsAvailable
      ? Math.max(
          0,
          Math.min(
            ...physicalItems.map(item =>
              Math.floor(
                Number(
                  item.available_quantity
                  ?? item.quantity
                  ?? 0
                )
                / Number(
                  item.qty_needed || 1
                )
              )
            )
          )
        )
      : (
          hasPhysicalItems
            ? 0
            : null
        );

  const packageActive =
    String(
      packageRow.status || ""
    ).toLowerCase() === "active";

  const hasComponents =
    hasPhysicalItems || hasServices;

  const isBookable =
    packageActive
    && hasComponents
    && servicesAvailable
    && physicalItemsAvailable
    && (
      !hasPhysicalItems
      || availableCount > 0
    );

  let availabilityMessage =
    "Available for booking";

  if (!hasComponents) {
    availabilityMessage =
      "This package is not configured for booking";
  } else if (!servicesAvailable) {
    availabilityMessage =
      "An included service is currently unavailable";
  } else if (
    !physicalItemsAvailable
    || (
      hasPhysicalItems
      && availableCount <= 0
    )
  ) {
    availabilityMessage =
      "A package item is no longer available";
  } else if (!packageActive) {
    availabilityMessage =
      "This package is not configured for booking";
  }

  if (
    PACKAGE_DIAGNOSTICS
    && (
      !isBookable
      || physicalItems.some(item =>
        /balloons?/i.test(
          String(
            item.item_name || ""
          )
        )
      )
    )
  ) {
    console.info(
      "Package availability diagnostic:",
      {
        packageId:
          Number(packageRow.id || 0)
          || null,

        packageStatus:
          packageRow.status || null,

        packageItems:
          physicalItems.map(item => ({
            packageItemId:
              Number(
                item.package_item_id
                || item.id
                || 0
              ) || null,

            inventoryId:
              Number(
                item.inventory_id || 0
              ) || null,

            trustedType:
              item.item_type || null,

            trustedStatus:
              item.inventory_status
              || item.status
              || null,

            requiredQuantity:
              Number(
                item.qty_needed || 0
              ),

            availableQuantity:
              Number(
                item.available_quantity
                ?? item.quantity
                ?? 0
              )
          })),

        packageServices:
          includedServices.map(service => ({
            packageServiceId:
              Number(
                service.package_service_id
                || service.id
                || 0
              ) || null,

            serviceId:
              Number(
                service.service_id || 0
              ) || null,

            trustedStatus:
              service.service_status
              || service.status
              || null
          })),

        isBookable,
        availabilityMessage
      }
    );
  }

  return {
    has_physical_items:
      hasPhysicalItems,

    has_services:
      hasServices,

    services_available:
      servicesAvailable,

    physical_items_available:
      physicalItemsAvailable,

    is_bookable:
      isBookable,

    available_count:
      availableCount,

    availability_message:
      availabilityMessage
  };
}

module.exports = {
  resolveTrustedPackageAvailability
};