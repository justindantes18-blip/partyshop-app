const RENTAL_INVENTORY_TYPES = new Set([
  "for_rent",
  "event_addon"
]);

function isTrustedRentalOnlyBooking({
  packageId = null,
  inventoryItems = [],
  structuredServices = [],
  serviceAddons = []
} = {}) {
  if (Number(packageId || 0) > 0) {
    return false;
  }

  if (
    (Array.isArray(structuredServices) && structuredServices.length > 0) ||
    (Array.isArray(serviceAddons) && serviceAddons.length > 0)
  ) {
    return false;
  }

  const trustedInventory = Array.isArray(inventoryItems)
    ? inventoryItems.filter(item => Number(item?.inventory_id || 0) > 0)
    : [];

  return trustedInventory.length > 0 && trustedInventory.every(item =>
    RENTAL_INVENTORY_TYPES.has(
      String(item?.item_type || "").trim().toLowerCase()
    )
  );
}

module.exports = {
  RENTAL_INVENTORY_TYPES,
  isTrustedRentalOnlyBooking
};
