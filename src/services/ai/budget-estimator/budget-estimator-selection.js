const {
  normalizeServiceCategory
} = require("../../../utils/shared/service-category");
const {
  resolveTrustedInventoryRequirement,
  trustedInventoryRequirementUsesCapacity
} = require("../../inventory/trusted-inventory-unit");

function packageCoversServiceRequirement(pkg, requirement, serviceById, aiBuilderTextMatches) {
  const category = normalizeServiceCategory(requirement.label);
  const includedComponents = Array.isArray(pkg?.included_components) ? pkg.included_components : [];
  if (includedComponents.some(component => {
    if (component?.kind !== "service") return false;
    const service = serviceById.get(Number(component.service_id || 0));
    return normalizeServiceCategory(component.category || service?.category) === category
      || aiBuilderTextMatches(String(component.text || `${component.name || ""} ${component.category || ""}`), requirement);
  })) return true;
  return (pkg?.included_service_ids || []).some(id => normalizeServiceCategory(serviceById.get(Number(id))?.category) === category);
}

function buildTrustedBudgetEstimatorServiceRequirementMap({ requirements = [], candidates = {}, aiBuilderTextMatches = () => false } = {}) {
  const services = Array.isArray(candidates.services) ? candidates.services : [];
  const packages = Array.isArray(candidates.basePackages) ? candidates.basePackages : [];
  const serviceById = new Map(services.map(service => [Number(service.id), service]));
  const result = new Map();
  for (const requirement of requirements.filter(row => row.kind === "service")) {
    const category = normalizeServiceCategory(requirement.label);
    const eligibleServiceIds = services
      .filter(service => normalizeServiceCategory(service.category) === category)
      .map(service => Number(service.id));
    const packageCoverageIds = packages
      .filter(pkg => packageCoversServiceRequirement(pkg, requirement, serviceById, aiBuilderTextMatches))
      .map(pkg => Number(pkg.id));
    result.set(requirement.key, { requirement, category, eligibleServiceIds, packageCoverageIds });
  }
  return result;
}

function validateTrustedBudgetEstimatorServiceCoverage({ selectedPackage = null, selectedServices = [], missingNeeds = [], serviceRequirementMap = new Map() } = {}) {
  const packageId = Number(selectedPackage?.id || 0);
  const selectedIds = new Set(selectedServices.map(service => Number(service.id)));
  const missingCategories = new Set((missingNeeds || []).map(value => normalizeServiceCategory(value)));
  const coveredServiceIds = new Set();

  for (const { requirement, category, eligibleServiceIds, packageCoverageIds } of serviceRequirementMap.values()) {
    const packageCovered = packageId > 0 && packageCoverageIds.includes(packageId);
    const standalone = eligibleServiceIds.filter(id => selectedIds.has(id));
    const explicitlyMissing = missingCategories.has(category);
    if (standalone.length > 1) throw new Error(`Duplicate Service coverage: ${requirement.label}.`);
    if (packageCovered && standalone.length) throw new Error(`Duplicate Service coverage: ${requirement.label}.`);
    if (packageCovered || standalone.length) {
      if (explicitlyMissing) throw new Error(`Covered Service was also listed as missing: ${requirement.label}.`);
      standalone.forEach(id => coveredServiceIds.add(id));
      continue;
    }
    if (eligibleServiceIds.length || packageCoverageIds.length) throw new Error(`Missing required Service coverage: ${requirement.label}.`);
    if (!explicitlyMissing) throw new Error(`Unavailable Service must be listed as missing: ${requirement.label}.`);
  }
  if ([...selectedIds].some(id => !coveredServiceIds.has(id))) throw new Error("Selected Service does not cover a requested requirement.");
  return true;
}

function buildTrustedBudgetEstimatorFallbackSelection({ requirements = [], candidates = {}, serviceRequirementMap = new Map(), aiBuilderTextMatches = () => false } = {}) {
  const serviceById = new Map((candidates.services || []).map(service => [Number(service.id), service]));
  const selectedServices = [];
  const missingNeeds = [];
  for (const { requirement, eligibleServiceIds } of serviceRequirementMap.values()) {
    const service = eligibleServiceIds
      .map(id => serviceById.get(id))
      .filter(Boolean)
      .sort((a, b) => Number(a.price || 0) - Number(b.price || 0) || Number(a.id) - Number(b.id))[0];
    if (service) selectedServices.push(service);
    else missingNeeds.push(requirement.label);
  }

  const physicalRequirements = requirements.filter(row => row.kind === "rental" || row.kind === "shop_item");
  const inventory = [];
  const inventoryByCandidate = new Map();
  const packageCoverage = new Map();
  for (const requirement of physicalRequirements) {
    packageCoverage.set(requirement.key, 0);
    const list = requirement.kind === "rental" ? candidates.rentals || [] : candidates.shopItems || [];
    const candidate = list
      .filter(row => {
        if (!aiBuilderTextMatches(`${row.name || ""} ${row.category || ""} ${row.description || ""} ${row.price_unit || ""} ${row.set_contents || ""}`, requirement)) return false;
        const resolution = resolveTrustedInventoryRequirement({ inventoryItem: row, requestedQuantity: requirement.quantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, row) });
        return resolution.price_available && Number(row.available_quantity || 0) >= resolution.billing_quantity;
      })
      .sort((a, b) => {
        const first = resolveTrustedInventoryRequirement({ inventoryItem: a, requestedQuantity: requirement.quantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, a) });
        const second = resolveTrustedInventoryRequirement({ inventoryItem: b, requestedQuantity: requirement.quantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, b) });
        return Number(first.subtotal || 0) - Number(second.subtotal || 0) || Number(a.id) - Number(b.id);
      })[0];
    if (!candidate) { missingNeeds.push(requirement.label); continue; }
    const resolution = resolveTrustedInventoryRequirement({ inventoryItem: candidate, requestedQuantity: requirement.quantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, candidate) });
    const identity = `${requirement.kind}:${Number(candidate.id)}`;
    const existing = inventoryByCandidate.get(identity);
    if (existing) {
      existing.requirements.push(requirement);
      existing.requestedQuantity = Math.max(existing.requestedQuantity, requirement.quantity);
      existing.resolution = resolveTrustedInventoryRequirement({ inventoryItem: candidate, requestedQuantity: existing.requestedQuantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, candidate) });
      existing.quantity = existing.resolution.billing_quantity;
      existing.coverageQuantity = existing.resolution.additional_coverage_quantity;
    } else {
      const row = { candidate, requirement, requirements: [requirement], quantity: resolution.billing_quantity, requestedQuantity: requirement.quantity, coverageQuantity: resolution.additional_coverage_quantity, packageCoveredQuantity: 0, resolution };
      inventoryByCandidate.set(identity, row);
      inventory.push(row);
    }
  }

  return {
    package: null,
    services: selectedServices,
    inventory,
    packageCoverage,
    alternatives: [],
    reasoning: ["A trusted catalog fallback selected the lowest-cost eligible option for each available need."],
    reductionTips: [],
    missingNeeds
  };
}

function serializeTrustedServiceRequirementMap(serviceRequirementMap = new Map()) {
  return Object.fromEntries([...serviceRequirementMap].map(([key, value]) => [key, {
    label: value.requirement.label,
    eligible_service_ids: value.eligibleServiceIds,
    package_coverage_ids: value.packageCoverageIds
  }]));
}

module.exports = {
  buildTrustedBudgetEstimatorServiceRequirementMap,
  validateTrustedBudgetEstimatorServiceCoverage,
  buildTrustedBudgetEstimatorFallbackSelection,
  serializeTrustedServiceRequirementMap
};
