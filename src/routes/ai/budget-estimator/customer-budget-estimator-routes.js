const express = require("express");
const {
  logServerError
} = require("../../../utils/shared/logger");
const {
  loadOptionalSessionUser
} = require("../../../middleware/auth");
const {
  AI_FEATURE_KEYS,
  resolveAiRequestActor
} = require("../../../services/ai/runtime/ai-request-attribution");

const {
  normalizeServiceCategory
} = require("../../../utils/shared/service-category");

const {
  BUDGET_ESTIMATOR_AI_SCHEMA,
  isBudgetEstimatorProviderError,
  safeBudgetEstimatorValidationReason,
  createBudgetEstimatorRepairPrompt,
  buildTrustedBudgetEstimateSummary
} = require("../../../services/ai/budget-estimator/budget-estimator-output");

const {
  buildTrustedBudgetEstimatorServiceRequirementMap,
  validateTrustedBudgetEstimatorServiceCoverage,
  buildTrustedBudgetEstimatorFallbackSelection,
  serializeTrustedServiceRequirementMap
} = require("../../../services/ai/budget-estimator/budget-estimator-selection");
const {
  resolveTrustedInventoryRequirement,
  trustedInventoryUnitCoverage,
  trustedInventoryRequirementUsesCapacity
} = require("../../../services/inventory/trusted-inventory-unit");

function createCustomerBudgetEstimatorRoutes({
  aiEnabled,
  aiBudgetEstimateLimiter,
  callOpenAI,
  isPlainObject,
  cleanAiBuilderText,
  validateAiBuilderEventDate,
  loadAiBuilderCandidates,
  aiBuilderCandidatePayload,
  aiBuilderTextMatches,
  safeParseAiJson
}) {
  const router = express.Router();

function aiBuilderRequirementKey(category) {
  return ({ "Catering": "catering", "Photography & Video": "photography", "Host / Emcee": "host_emcee", "Clown / Magician": "clown_magician", "Sound Operator": "sound_operator", "Light Operator": "light_operator" })[normalizeServiceCategory(category)] || "service";
}

async function handleTrustedBudgetEstimate(req, res) {
  try {
    if (!aiEnabled) return res.status(503).json({ message: "The AI Budget Estimator is temporarily unavailable." });
    const actor = resolveAiRequestActor(req);
    const body = isPlainObject(req.body) ? req.body : {};
    const eventType = cleanAiBuilderText(body.event_type, 100);
    const eventDate = validateAiBuilderEventDate(body.event_date);
    const guestCount = Number(body.guest_count);
    const cateringPax = body.catering_pax == null || body.catering_pax === "" ? null : Number(body.catering_pax);
    const budgetText = typeof body.target_budget === "number" ? String(body.target_budget) : String(body.target_budget || "").trim();
    const targetBudget = budgetText === "" ? null : Number(budgetText);
    const stylePreference = cleanAiBuilderText(body.style_preference || "", 100);
    const optionalNotes = cleanAiBuilderText(body.optional_notes || "", 1000);
    const allowedCategories = new Set(["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator"]);
    const rentalDefinitions = new Map(Object.entries({ chairs: "Chairs", tables: "Tables", tents: "Tents", backdrops: "Backdrops", sound_equipment: "Sound Equipment", lighting_equipment: "Lighting Equipment", photo_booth_props: "Photo Booth Props" }));
    const shopDefinitions = new Map(Object.entries({ balloons: "Balloons", decorations: "Decorations", souvenirs: "Souvenirs", party_favors: "Party Favors", invitations: "Invitations", tableware: "Tableware", personalized_items: "Personalized Items" }));
    const neededServices = Array.isArray(body.needed_services) ? body.needed_services.map(value => normalizeServiceCategory(cleanAiBuilderText(value, 100))) : [];
    const normalizePhysicalNeeds = (value, definitions, kind) => {
      const kindLabel = kind.replace(/_/g, " ");
      if (!Array.isArray(value) || value.length > 20) throw Object.assign(new Error(`Invalid ${kindLabel} requirements.`), { statusCode: 400 });
      const seen = new Set();
      return value.map(entry => {
        if (!isPlainObject(entry) || Object.keys(entry).some(key => !["key", "label", "quantity"].includes(key))) throw Object.assign(new Error(`Invalid ${kindLabel} requirement.`), { statusCode: 400 });
        const key = cleanAiBuilderText(entry.key, 80).toLowerCase(); const label = cleanAiBuilderText(entry.label, 120); const quantity = Number(entry.quantity);
        if (!definitions.has(key) || definitions.get(key) !== label || seen.has(key) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || key === "decorations" && quantity !== 1) throw Object.assign(new Error(`Invalid or duplicate ${kindLabel} requirement.`), { statusCode: 400 });
        seen.add(key); return { key, kind, label, priority: "preferred", quantity };
      });
    };
    const rentalRequirements = normalizePhysicalNeeds(body.needed_rentals || [], rentalDefinitions, "rental");
    const shopRequirements = normalizePhysicalNeeds(body.needed_shop_items || [], shopDefinitions, "shop_item");
    if (!eventType) throw Object.assign(new Error("Event type is required."), { statusCode: 400 });
    if (String(body.event_type || "").trim().length > 100) throw Object.assign(new Error("Event type must be 100 characters or fewer."), { statusCode: 400 });
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 100) throw Object.assign(new Error("Guest count must be a whole number from 1 to 100."), { statusCode: 400 });
    if (budgetText && (!/^\d+(?:\.\d{1,2})?$/.test(budgetText) || !Number.isFinite(targetBudget) || targetBudget < 1 || targetBudget > 10000000)) throw Object.assign(new Error("Target Budget must be from \u20B11 to \u20B110,000,000 with no more than two decimal places."), { statusCode: 400 });
    if (String(body.style_preference || "").trim().length > 100) throw Object.assign(new Error("Style Preference must be 100 characters or fewer."), { statusCode: 400 });
    if (String(body.optional_notes || "").trim().length > 1000) throw Object.assign(new Error("Optional Notes must be 1,000 characters or fewer."), { statusCode: 400 });
    if (neededServices.length > 6 || new Set(neededServices).size !== neededServices.length || neededServices.some(value => !allowedCategories.has(value))) throw Object.assign(new Error("One or more selected Services are invalid."), { statusCode: 400 });
    const cateringSelected = neededServices.includes("Catering");
    if (cateringSelected && (!Number.isInteger(cateringPax) || cateringPax < 1 || cateringPax > 100)) throw Object.assign(new Error("Catering Pax must be a whole number from 1 to 100."), { statusCode: 400 });
    if (!cateringSelected && cateringPax !== null) throw Object.assign(new Error("Catering Pax is only accepted when Catering is selected."), { statusCode: 400 });

    const requirements = [...neededServices.map(category => ({ key: aiBuilderRequirementKey(category), kind: "service", label: category, priority: "preferred", quantity: 1 })), ...rentalRequirements, ...shopRequirements];
    let candidates;
    try {
      candidates = await loadAiBuilderCandidates({ eventType, eventDate, guestCount, cateringPax, requirements, useBasePackage: true, includeOperatorServices: true });
    } catch (error) {
      throw Object.assign(new Error("The current catalog could not be loaded for this estimate."), { statusCode: 503, cause: error });
    }
    candidates.services = candidates.services.filter(service => neededServices.includes(normalizeServiceCategory(service.category)));
    const serviceRequirementMap = buildTrustedBudgetEstimatorServiceRequirementMap({ requirements, candidates, aiBuilderTextMatches });
    const payload = aiBuilderCandidatePayload(candidates);
    const promptInput = { event_type: eventType, event_date: eventDate, guest_count: guestCount, catering_pax: cateringSelected ? cateringPax : null, target_budget: targetBudget, style_preference: stylePreference, needed_services: neededServices, optional_notes: optionalNotes };
    const trustedServiceRequirements = serializeTrustedServiceRequirementMap(serviceRequirementMap);
    const prompt = `Select a useful planning estimate from only these trusted candidates. Every Inventory selection must trace to one submitted physical requirement_key and match its kind and label. TRUSTED_SERVICE_REQUIREMENTS: ${JSON.stringify(trustedServiceRequirements)}. Select at most one standalone Service per requested Service requirement. Use only its eligible_service_ids. A Package may cover a Service only when its ID appears in package_coverage_ids. Do not duplicate Package-covered Services. If no eligible Service or covering Package exists, put the exact requirement label in missing_needs. Keep selected_inventory empty when there are no Rental or Shop Item requirements. Return JSON only. Do not return prices or totals. Input: ${JSON.stringify({ ...promptInput, needed_rentals: rentalRequirements, needed_shop_items: shopRequirements })} Candidates: ${JSON.stringify(payload)} Schema: ${JSON.stringify(BUDGET_ESTIMATOR_AI_SCHEMA)}`;
    const validate = value => {
      if (!isPlainObject(value)) throw new Error("Response must be a JSON object.");
      const allowedKeys = new Set(Object.keys(BUDGET_ESTIMATOR_AI_SCHEMA));
      if (Object.keys(value).some(key => !allowedKeys.has(key))) throw new Error("Response contains unsupported fields.");
      if ([...allowedKeys].some(key => !Object.prototype.hasOwnProperty.call(value, key))) throw new Error("Response is missing required fields.");
      if (!["selected_service_ids", "selected_inventory", "alternative_package_ids", "reasoning", "reduction_tips", "missing_needs"].every(key => Array.isArray(value[key]))) throw new Error("Response contains an invalid list field.");
      const packageMap = new Map(candidates.basePackages.map(row => [row.id, row]));
      const serviceMap = new Map(candidates.services.map(row => [row.id, row]));
      const inventoryMap = new Map([...candidates.rentals, ...candidates.shopItems].map(row => [row.id, row]));
      const physicalRequirementMap = new Map([...rentalRequirements, ...shopRequirements].map(row => [row.key, row]));
      const packageId = value.recommended_package_id == null ? null : Number(value.recommended_package_id);
      const serviceIds = Array.isArray(value.selected_service_ids) ? value.selected_service_ids.map(Number) : [];
      const inventory = Array.isArray(value.selected_inventory) ? value.selected_inventory : [];
      const alternativeIds = Array.isArray(value.alternative_package_ids) ? value.alternative_package_ids.map(Number).slice(0, 3) : [];
      if (packageId !== null && !packageMap.has(packageId)) throw new Error("Unknown Package ID.");
      if (new Set(serviceIds).size !== serviceIds.length || serviceIds.some(id => !serviceMap.has(id))) throw new Error("Unknown or duplicate Service ID.");
      if (new Set(alternativeIds).size !== alternativeIds.length || alternativeIds.some(id => !packageMap.has(id) || id === packageId)) throw new Error("Unknown or duplicate alternative Package ID.");
      const packageCoverage = new Map();
      for (const requirement of physicalRequirementMap.values()) { const component = (packageId ? packageMap.get(packageId)?.included_components || [] : []).find(item => item.kind === requirement.kind && aiBuilderTextMatches(`${item.text || ""} ${item.name || ""} ${item.category || ""} ${item.description || ""}`, requirement)); const includedBilling = Math.max(0, Number(component?.included_quantity || 0)); const includedCoverage = includedBilling * trustedInventoryUnitCoverage(component || {}, { capacityBased: trustedInventoryRequirementUsesCapacity(requirement, component || {}) }); packageCoverage.set(requirement.key, Math.min(requirement.quantity, includedCoverage)); }
      const seenInventory = new Set(); const seenRequirements = new Set();
      const selectedInventory = inventory.map(entry => { if (!isPlainObject(entry) || Object.keys(entry).some(key => !["inventory_id", "requirement_key", "quantity"].includes(key))) throw new Error("Inventory selection contains unsupported fields."); const id = Number(entry.inventory_id); const key = cleanAiBuilderText(entry.requirement_key, 80).toLowerCase(); const requestedQuantity = Number(entry.quantity); const candidate = inventoryMap.get(id); const requirement = physicalRequirementMap.get(key); const candidateKind = candidate?.type === "for_sale" ? "shop_item" : "rental"; const remaining = requirement ? Math.max(0, requirement.quantity - Number(packageCoverage.get(key) || 0)) : 0; const packageAllocated = (packageId ? packageMap.get(packageId)?.included_components || [] : []).filter(component => Number(component.inventory_id) === id).reduce((sum, component) => sum + Math.max(0, Number(component.included_quantity || 0)), 0); if (!candidate || !requirement || candidateKind !== requirement.kind || !aiBuilderTextMatches(`${candidate.name} ${candidate.category} ${candidate.description || ""} ${candidate.price_unit || ""} ${candidate.set_contents || ""}`, requirement) || seenInventory.has(id) || seenRequirements.has(key) || !Number.isInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > remaining) throw new Error("Unknown, unrelated, duplicate, or unavailable Inventory selection."); const resolution = resolveTrustedInventoryRequirement({ inventoryItem: candidate, requestedQuantity, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, candidate) }); if (!resolution.price_available || resolution.billing_quantity + packageAllocated > Number(candidate.available_quantity || 0)) throw new Error("Unknown, unrelated, duplicate, or unavailable Inventory selection."); seenInventory.add(id); seenRequirements.add(key); return { candidate, requirement, requirements: [requirement], quantity: resolution.billing_quantity, requestedQuantity, coverageQuantity: resolution.additional_coverage_quantity, packageCoveredQuantity: Number(packageCoverage.get(key) || 0), resolution }; });
      const selectedPackage = packageId ? packageMap.get(packageId) : null;
      const selectedServices = serviceIds.map(id => serviceMap.get(id));
      const missingNeeds = value.missing_needs.map(text => cleanAiBuilderText(text, 200)).filter(Boolean).slice(0, 10);
      validateTrustedBudgetEstimatorServiceCoverage({ selectedPackage, selectedServices, missingNeeds, serviceRequirementMap });
      for (const requirement of physicalRequirementMap.values()) {
        const supplied = Number(packageCoverage.get(requirement.key) || 0) + Number(selectedInventory.find(row => row.requirement.key === requirement.key)?.coverageQuantity || 0);
        const remaining = Math.max(0, requirement.quantity - supplied);
        if (!remaining) continue;
        const list = requirement.kind === "rental" ? candidates.rentals : candidates.shopItems;
        const hasEligibleCoverage = list.some(candidate => {
          if (!aiBuilderTextMatches(`${candidate.name} ${candidate.category} ${candidate.description || ""} ${candidate.price_unit || ""} ${candidate.set_contents || ""}`, requirement)) return false;
          const resolution = resolveTrustedInventoryRequirement({ inventoryItem: candidate, requestedQuantity: remaining, capacityBased: trustedInventoryRequirementUsesCapacity(requirement, candidate) });
          const packageAllocated = (selectedPackage?.included_components || []).filter(component => Number(component.inventory_id) === Number(candidate.id)).reduce((sum, component) => sum + Math.max(0, Number(component.included_quantity || 0)), 0);
          return resolution.price_available && resolution.billing_quantity + packageAllocated <= Number(candidate.available_quantity || 0);
        });
        if (hasEligibleCoverage) throw new Error(`Missing required Inventory coverage: ${requirement.label}.`);
      }
      const usefulPackageCoverage = [...serviceRequirementMap.values()].some(entry => entry.packageCoverageIds.includes(packageId)) || [...packageCoverage.values()].some(quantity => quantity > 0);
      if (selectedPackage && requirements.length && !usefulPackageCoverage) throw new Error("Selected Package does not cover a requested need.");
      return { package: selectedPackage, services: selectedServices, inventory: selectedInventory, packageCoverage, alternatives: alternativeIds.map(id => packageMap.get(id)), reasoning: value.reasoning.map(text => cleanAiBuilderText(text, 300)).filter(Boolean).slice(0, 6), reductionTips: value.reduction_tips.map(text => cleanAiBuilderText(text, 300)).filter(Boolean).slice(0, 6), missingNeeds };
    };
    let selection;
    let firstProblem = "";
    let firstProviderFailure = false;
    try {
      selection = validate(safeParseAiJson(await callOpenAI(prompt, { feature: AI_FEATURE_KEYS.AI_BUDGET_ESTIMATOR, actor, temperature: 0, num_predict: 1400, timeout: 60000 })));
    } catch (error) {
      firstProviderFailure = isBudgetEstimatorProviderError(error);
      firstProblem = safeBudgetEstimatorValidationReason(error);
      if (!firstProviderFailure) console.warn("[Budget Estimator validation]", { attempt: 1, reason: firstProblem });
    }
    if (!selection && !firstProviderFailure) {
      try {
        selection = validate(safeParseAiJson(await callOpenAI(createBudgetEstimatorRepairPrompt(prompt, firstProblem), { feature: AI_FEATURE_KEYS.AI_BUDGET_ESTIMATOR_REPAIR, actor, temperature: 0, num_predict: 1400, timeout: 30000 })));
      } catch (error) {
        const repairProblem = safeBudgetEstimatorValidationReason(error);
        if (!isBudgetEstimatorProviderError(error)) console.warn("[Budget Estimator validation]", { attempt: 2, reason: repairProblem });
      }
    }
    if (!selection) {
      selection = buildTrustedBudgetEstimatorFallbackSelection({ requirements, candidates, targetBudget, serviceRequirementMap, aiBuilderTextMatches });
      validateTrustedBudgetEstimatorServiceCoverage({ selectedPackage: selection.package, selectedServices: selection.services, missingNeeds: selection.missingNeeds, serviceRequirementMap });
    }
    const includedServiceIds = new Set(selection.package?.included_service_ids || []);
    const services = selection.services.filter(row => !includedServiceIds.has(row.id)).map(row => ({ id: row.id, name: row.name, requested_quantity: 1, billing_quantity: 1, coverage_quantity: 1, quantity: 1, billing_unit_label: "service", price_unit: "per service", unit_price: Number(row.price), subtotal: Number(row.price) }));
    const inventory = selection.inventory.map(row => ({ id: row.candidate.id, name: row.candidate.name, type: row.candidate.type, covered_needs: (row.requirements || [row.requirement]).map(requirement => requirement.label), requested_needs: (row.requirements || [row.requirement]).map(requirement => ({ label: requirement.label, quantity: requirement.quantity })), requested_quantity: Number(row.requestedQuantity || row.requirement.quantity), package_covered_quantity: row.packageCoveredQuantity, additional_quantity: row.quantity, billing_quantity: row.quantity, coverage_quantity: Number(row.coverageQuantity || row.resolution?.additional_coverage_quantity || row.requestedQuantity || row.quantity), quantity: row.quantity, price_unit: row.candidate.price_unit || "per item", billing_unit_label: row.resolution?.billing_unit_label || "items", pieces_per_pack: row.candidate.pieces_per_pack || null, capacity_per_set: row.candidate.capacity_per_set || null, capacity_based: Boolean(row.resolution?.capacity_based), unit_price: Number(row.candidate.price), subtotal: Number(row.resolution?.subtotal ?? Number(row.candidate.price) * row.quantity) }));
    const physicalMissing = [...rentalRequirements, ...shopRequirements].filter(requirement => { const covered = Number(selection.packageCoverage.get(requirement.key) || 0); const selected = inventory.find(item => item.covered_needs.includes(requirement.label)); return covered + Number(selected?.coverage_quantity || 0) < requirement.quantity; });
    const unresolvedNeeds = [];
    for (const requirement of requirements) {
      if (requirement.kind === "service") {
        if (selection.missingNeeds.some(label => normalizeServiceCategory(label) === normalizeServiceCategory(requirement.label))) unresolvedNeeds.push({ key: requirement.key, kind: requirement.kind, label: requirement.label, status: "unavailable", message: `No ${requirement.label} service is currently available for this event type.` });
        continue;
      }
      if (!physicalMissing.some(row => row.key === requirement.key)) continue;
      const diagnostics = (candidates.inventoryDiagnostics || []).filter(candidate => {
        const candidateKind = candidate.type === "for_sale" ? "shop_item" : "rental";
        return candidateKind === requirement.kind && aiBuilderTextMatches(`${candidate.name || ""} ${candidate.category || ""} ${candidate.description || ""} ${candidate.price_unit || ""} ${candidate.set_contents || ""}`, requirement);
      });
      const label = requirement.label;
      if (diagnostics.some(candidate => !candidate.price_available)) unresolvedNeeds.push({ key: requirement.key, kind: requirement.kind, label, status: "unpriced", message: "Price not available from the current catalog." });
      else if (diagnostics.length) unresolvedNeeds.push({ key: requirement.key, kind: requirement.kind, label, status: "unavailable", message: requirement.kind === "rental" ? "No currently available matching rental." : "No currently available matching Shop Item." });
      else unresolvedNeeds.push({ key: requirement.key, kind: requirement.kind, label, status: "unmatched", message: requirement.kind === "rental" ? "No current matching Rental was found." : "No current matching Shop Item was found." });
    }
    const missingNeeds = unresolvedNeeds.map(item => item.label);
    const unresolvedByKey = new Map(unresolvedNeeds.map(item => [item.key, item]));
    const requirementResults = requirements.map(requirement => {
      const base = { key: requirement.key, kind: requirement.kind, label: requirement.label, requested_quantity: Number(requirement.quantity || 1) };
      const unresolved = unresolvedByKey.get(requirement.key);
      if (unresolved) return { ...base, status: unresolved.status, reason: unresolved.message };
      if (requirement.kind === "service") return { ...base, status: "estimated", billing_quantity: 1, coverage_quantity: 1 };
      const selected = inventory.find(item => (item.requested_needs || []).some(need => need.label === requirement.label));
      if (!selected) return { ...base, status: "estimated" };
      return { ...base, status: "estimated", billing_quantity: Number(selected.billing_quantity), coverage_quantity: Number(selected.coverage_quantity), billing_unit_label: selected.billing_unit_label, price_unit: selected.price_unit, pieces_per_pack: selected.pieces_per_pack, capacity_per_set: selected.capacity_per_set, capacity_based: Boolean(selected.capacity_based) };
    });
    const packageTotal = Number(selection.package?.price || 0);
    const rentalAdditions = inventory.filter(row => row.type !== "for_sale");
    const shopAdditions = inventory.filter(row => row.type === "for_sale");
    const summary = buildTrustedBudgetEstimateSummary({ packageTotal, services, rentals: rentalAdditions, shopItems: shopAdditions, targetBudget });
    const { estimatedTotal, difference } = summary;
    const percent = targetBudget ? Number((Math.abs(difference) / targetBudget * 100).toFixed(1)) : 0;
    const budgetStatus = targetBudget == null
      ? { level: "no_target", label: "Estimate ready", message: "Use this range as a realistic starting point for planning." }
      : difference > 0 ? { level: "above", label: `${formatPesoServer(difference)} above target`, message: `The estimate is ${percent}% above your target, but remains useful as a planning reference.` } : { level: "within", label: "Within your target", message: `The estimate leaves about ${formatPesoServer(Math.abs(difference))} in your target.` };
    const alternativeResults = selection.alternatives.map(row => {
      const alternativeServices = new Set(row.included_service_ids || []); const alternativeInventory = new Set(row.included_inventory_ids || []);
      const alternativeAdditions = services.filter(item => !alternativeServices.has(item.id)).reduce((sum, item) => sum + item.subtotal, 0) + inventory.filter(item => !alternativeInventory.has(item.id)).reduce((sum, item) => sum + item.subtotal, 0);
      const total = Number((Number(row.price || 0) + alternativeAdditions).toFixed(2));
      return { name: row.name, price: Number(row.price), estimated_total: total, difference: targetBudget == null ? null : Number((total - targetBudget).toFixed(2)) };
    });
    const coveredNeeds = requirements.filter(requirement => requirement.kind === "service" ? (selection.package?.included_components || []).some(component => component.kind === "service" && aiBuilderTextMatches(component.text, requirement)) : Number(selection.packageCoverage.get(requirement.key) || 0) >= requirement.quantity).map(requirement => requirement.label);
    const costDrivers = new Map();
    const addCostDriver = (key, text) => { if (text && !costDrivers.has(key)) costDrivers.set(key, text); };
    if (!selection.package) addCostDriver("base_package", "No Base Package was needed because standalone options better matched the selected needs.");
    else addCostDriver("base_package", "The suggested Base Package contributes a single trusted starting cost before standalone additions.");
    for (const service of selection.services) {
      addCostDriver(
        `service:${service.id}`,
        `${service.name} was used because it is currently available for ${eventType} events${normalizeServiceCategory(service.category) === "Catering" ? " and supports the selected Catering pax" : ""}.`
      );
    }
    const selectedServiceCategories = new Set(services.map(service => normalizeServiceCategory(candidates.services.find(row => Number(row.id) === Number(service.id))?.category)));
    if (selectedServiceCategories.has("Catering")) addCostDriver("catering", `Catering for ${cateringPax || guestCount} guests is one of the largest parts of this estimate.`);
    if (selectedServiceCategories.has("Photography & Video")) addCostDriver("photography", "Photography adds professional event coverage to the estimated service cost.");
    if (requirements.some(requirement => requirement.kind === "rental" && ["chairs", "tables"].includes(requirement.key)) && rentalAdditions.length) addCostDriver("seating", `Seating and table quantities scale with the ${guestCount}-person guest count.`);
    const packedItems = inventory.filter(item => item.price_unit === "per pack" && item.pieces_per_pack);
    if (packedItems.length === 1) addCostDriver("packs", `${packedItems[0].name} is sold in packs of ${packedItems[0].pieces_per_pack}, so enough packs were included to cover the requested quantity.`);
    else if (packedItems.length > 1) addCostDriver("packs", "Packaged Shop Items were rounded up to enough full packs to cover the requested quantities.");
    if (!costDrivers.has("seating") && inventory.some(item => item.capacity_based && item.capacity_per_set)) addCostDriver("capacity_sets", "Capacity-based rental sets were rounded up to cover the guest requirement.");
    const reasoning = [...costDrivers.values()].slice(0, 5);
    const publicRows = rows => rows.map(({ id, ...row }) => row);
    const publicUnresolvedNeeds = unresolvedNeeds.map(({ label, message }) => ({ label, message }));
    return res.json({ estimated_total: estimatedTotal, estimated_range: summary.range, recommended_planning_amount: summary.planningAmount, target_budget: targetBudget, difference, difference_percent: percent, budget_status: budgetStatus, cost_breakdown: summary.breakdown, recommended_package: selection.package ? { name: selection.package.name, description: selection.package.description, price: Number(selection.package.price), reason: "This Package covers selected needs using current trusted catalog inclusions.", covered_needs: coveredNeeds } : null, additions: { services: publicRows(services), rentals: publicRows(rentalAdditions), shop_items: publicRows(shopAdditions) }, requirement_results: requirementResults, missing_needs: missingNeeds, unresolved_needs: publicUnresolvedNeeds, unpriced_factors: ["Delivery location", "Final event-time availability", ...(optionalNotes ? ["Custom requests mentioned in Optional Notes"] : [])], alternatives: alternativeResults, reasoning, reduction_tips: difference > 0 ? ["Review optional selections or use the Custom Package Builder to compare lower-cost eligible options."] : [], disclaimer: "This is a planning estimate based on current catalog information. Final price and availability are confirmed when you build or book your package." });
  } catch (error) {
    const status = [400, 422, 429, 503].includes(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    if (status === 500) logServerError("generate trusted budget estimate", error);
    return res.status(status).json({ message: status === 500 ? "Unable to prepare the budget estimate right now." : error.message });
  }
}

function formatPesoServer(value) { return `\u20B1${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`; }

router.post("/budget-estimate", aiBudgetEstimateLimiter, loadOptionalSessionUser, handleTrustedBudgetEstimate);

  return router;
}

module.exports = {
  createCustomerBudgetEstimatorRoutes
};
