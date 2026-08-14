function normalizeTrustedInventoryPriceUnit(value) {
  const unit = String(value || "per item").trim().toLowerCase().replace(/\s+/g, " ");
  const aliases = new Map([
    ["piece", "per piece"],
    ["per piece", "per piece"],
    ["item", "per item"],
    ["per item", "per item"],
    ["pack", "per pack"],
    ["per pack", "per pack"],
    ["set", "per set"],
    ["per set", "per set"],
    ["rental", "per rental"],
    ["per rental", "per rental"]
  ]);
  return aliases.get(unit) || unit || "per item";
}

function positiveWhole(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function trustedInventoryUnitCoverage(inventoryItem = {}, { capacityBased = false } = {}) {
  const priceUnit = normalizeTrustedInventoryPriceUnit(inventoryItem.price_unit);
  if (priceUnit === "per pack") return positiveWhole(inventoryItem.pieces_per_pack) || 1;
  if (priceUnit === "per set" && capacityBased) return positiveWhole(inventoryItem.capacity_per_set) || 1;
  return 1;
}

function trustedInventoryBillingUnitLabel(priceUnit, quantity = 1) {
  const plural = Number(quantity) === 1 ? "" : "s";
  if (priceUnit === "per pack") return `pack${plural}`;
  if (priceUnit === "per set") return `set${plural}`;
  if (priceUnit === "per rental") return `rental${plural}`;
  if (priceUnit === "per piece") return `piece${plural}`;
  return `item${plural}`;
}

function trustedInventoryRequirementUsesCapacity(requirement = {}, inventoryItem = {}) {
  if (normalizeTrustedInventoryPriceUnit(inventoryItem.price_unit) !== "per set") return false;
  if (!positiveWhole(inventoryItem.capacity_per_set)) return false;
  const key = String(requirement.key || "").trim().toLowerCase();
  return requirement.kind === "rental" && ["chairs", "tables"].includes(key);
}

function resolveTrustedInventoryRequirement({
  inventoryItem = {},
  requestedQuantity,
  packageIncludedBillingQuantity = 0,
  capacityBased = false
} = {}) {
  const requested = positiveWhole(requestedQuantity);
  if (!requested) throw new TypeError("Requested inventory coverage must be a positive whole number.");
  const priceUnit = normalizeTrustedInventoryPriceUnit(inventoryItem.price_unit);
  const piecesPerPack = positiveWhole(inventoryItem.pieces_per_pack);
  const capacityPerSet = positiveWhole(inventoryItem.capacity_per_set);
  const coveragePerBillingUnit = trustedInventoryUnitCoverage(inventoryItem, { capacityBased });
  const includedBillingQuantity = Math.max(0, Math.floor(Number(packageIncludedBillingQuantity || 0)));
  const packageCoverageQuantity = includedBillingQuantity * coveragePerBillingUnit;
  const remainingRequestedQuantity = Math.max(0, requested - packageCoverageQuantity);
  const billingQuantity = remainingRequestedQuantity > 0
    ? Math.ceil(remainingRequestedQuantity / coveragePerBillingUnit)
    : 0;
  const additionalCoverageQuantity = billingQuantity * coveragePerBillingUnit;
  const coverageQuantity = packageCoverageQuantity + additionalCoverageQuantity;
  const rawPrice = inventoryItem.price;
  const unitPrice = rawPrice === null || rawPrice === undefined || rawPrice === "" ? null : Number(rawPrice);
  const priceAvailable = Number.isFinite(unitPrice) && unitPrice >= 0;
  const availableQuantity = inventoryItem.available_quantity == null ? null : Math.max(0, Math.floor(Number(inventoryItem.available_quantity || 0)));
  const stockQuantityRequired = includedBillingQuantity + billingQuantity;

  return {
    requested_quantity: requested,
    price_unit: priceUnit,
    billing_quantity: billingQuantity,
    billing_unit_label: trustedInventoryBillingUnitLabel(priceUnit, billingQuantity),
    coverage_quantity: coverageQuantity,
    additional_coverage_quantity: additionalCoverageQuantity,
    coverage_per_billing_unit: coveragePerBillingUnit,
    package_included_billing_quantity: includedBillingQuantity,
    package_coverage_quantity: packageCoverageQuantity,
    remaining_requested_quantity: remainingRequestedQuantity,
    unit_price: priceAvailable ? unitPrice : null,
    subtotal: priceAvailable ? Number((billingQuantity * unitPrice).toFixed(2)) : null,
    pieces_per_pack: piecesPerPack,
    capacity_per_set: capacityPerSet,
    stock_quantity_required: stockQuantityRequired,
    available_stock_quantity: availableQuantity,
    stock_sufficient: availableQuantity == null || availableQuantity >= stockQuantityRequired,
    price_available: priceAvailable,
    capacity_based: priceUnit === "per set" && capacityBased && Boolean(capacityPerSet)
  };
}

module.exports = {
  normalizeTrustedInventoryPriceUnit,
  trustedInventoryUnitCoverage,
  trustedInventoryBillingUnitLabel,
  trustedInventoryRequirementUsesCapacity,
  resolveTrustedInventoryRequirement
};
