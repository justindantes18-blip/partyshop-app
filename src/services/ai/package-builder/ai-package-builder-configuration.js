const { dbQuery } = require("../../../database/query");
const {
  normalizeDatabaseFlag
} = require("../../../utils/shared/database-flags");
const {
  normalizeServiceCategory
} = require("../../../utils/shared/service-category");
const {
  isAvailableInventoryStatus
} = require("../../../utils/inventory/inventory-status");

const {
  loadTrustedPackageComponents
} = require("../../packages/package-component-loader");

const {
  attachServiceChildren,
  filterPublicServiceChildren,
  enrichPackageServiceRows
} = require("../../services/service-catalog-enrichment");
const {
  expandStoredAiBuilderSelection
} = require("./ai-package-builder-selection-expansion");

function createAiPackageBuilderConfiguration({
  loadAiBuilderCandidates,
  validateAiBuilderPlanSelection,
  buildTrustedAiBuilderPlan,
  isPlainObject,
  purgeAiBuilderSessionPlans,
  saveCurrentSession
}) {

async function loadAiBuilderConfigurationManifest(snapshot, planType) {
  const stored = planType === "recommended"
    ? (snapshot.recommendedSelection || snapshot.bestFitSelection || snapshot.requestedSelection)
    : planType === "best_fit" ? snapshot.bestFitSelection : snapshot.requestedSelection;
  if (!stored) throw Object.assign(new Error("The recommended package is unavailable."), { statusCode: 404 });
  const candidates = await loadAiBuilderCandidates(snapshot.request);
  const validationMode = planType === "recommended" ? (snapshot.recommendedMode || "best_fit") : planType === "best_fit" ? "best_fit" : "requested";
  const selection = validateAiBuilderPlanSelection(expandStoredAiBuilderSelection(stored), candidates, snapshot.request, validationMode);
  const plan = buildTrustedAiBuilderPlan(snapshot.request, candidates, selection);
  const serviceIds = selection.services.map(item => item.id);
  let services = [];
  if (serviceIds.length) {
    services = await dbQuery("SELECT * FROM services WHERE id IN (?) AND status = 'active' AND ai_builder_enabled = 1", [serviceIds]);
    services = (await attachServiceChildren(services)).map(filterPublicServiceChildren);
  }
  const serviceMap = new Map(services.map(service => [Number(service.id), service]));
  const inventoryIds = [...new Set([...selection.rentals, ...selection.shopItems].map(item => Number(item.id)))];
  const inventoryRows = inventoryIds.length ? await dbQuery("SELECT * FROM inventory WHERE id IN (?)", [inventoryIds]) : [];
  const variantRows = inventoryIds.length ? await dbQuery("SELECT id, inventory_id, TRIM(CONCAT_WS(' / ', NULLIF(color, ''), NULLIF(size, ''))) AS variant_name, quantity, status, price_adjustment FROM inventory_variants WHERE inventory_id IN (?) AND LOWER(status) IN ('available','active','low') ORDER BY inventory_id, id", [inventoryIds]) : [];
  const setComponentRows = inventoryIds.length ? await dbQuery("SELECT isc.set_inventory_id, isc.component_inventory_id, isc.quantity_per_set, i.item_name, i.status FROM inventory_set_components isc JOIN inventory i ON i.id = isc.component_inventory_id WHERE isc.set_inventory_id IN (?) ORDER BY isc.set_inventory_id, isc.component_inventory_id", [inventoryIds]) : [];
  const inventoryMap = new Map(inventoryRows.map(row => [Number(row.id), row]));
  const inventoryConfiguration = id => {
    const inventory = inventoryMap.get(Number(id));
    if (!inventory || !isAvailableInventoryStatus(inventory.status)) throw Object.assign(new Error("A selected Inventory record is no longer available."), { statusCode: 409 });
    const variants = variantRows.filter(row => Number(row.inventory_id) === Number(id));
    return { status: inventory.status, available_quantity: Number(inventory.quantity || 0), variants, requires_variant_selection: Boolean(inventory.requires_variant_selection || variants.length), requires_reference_image: Boolean(inventory.requires_reference_image), reference_image_label: inventory.reference_image_label || "", customization_available: normalizeDatabaseFlag(inventory.is_customizable) === 1, customization_note: inventory.customization_note || "", price_unit: inventory.price_unit || "per item", pieces_per_pack: inventory.pieces_per_pack == null ? null : Number(inventory.pieces_per_pack), capacity_per_set: inventory.capacity_per_set == null ? null : Number(inventory.capacity_per_set), set_components: setComponentRows.filter(row => Number(row.set_inventory_id) === Number(id)).map(row => ({ inventory_id: Number(row.component_inventory_id), item_name: row.item_name, quantity_per_set: Number(row.quantity_per_set || 1), status: row.status })) };
  };
  const components = plan.services.map(item => {
    const service = serviceMap.get(Number(item.id));
    if (!service) throw Object.assign(new Error("A selected Service is no longer available."), { statusCode: 409 });
    return {
      key: `service:${item.id}`,
      kind: "service",
      id: Number(item.id),
      name: item.name,
      quantity: 1,
      included: false,
      optional: false,
      unit_price: Number(item.unit_price || 0),
      requirement_keys: item.requirement_keys || [],
      priority: item.priority || "preferred",
      composition_editable: true,
      configuration_required: Boolean(
        item.configuration_required
        || service.requires_reference_image
        || normalizeServiceCategory(service.category) === "Catering" && ((service.serving_styles || []).length || (service.dish_category_rules || []).length)
        || normalizeServiceCategory(service.category) === "Photography & Video" && ((service.coverage_types || []).length || Number(service.deliverables_required || 0) > 0)
        || ["Photography & Video", "Host / Emcee", "Clown / Magician"].includes(normalizeServiceCategory(service.category))
      ),
      configuration: {
        category: normalizeServiceCategory(service.category),
        customization_available: normalizeDatabaseFlag(service.is_customizable) === 1,
        min_pax: service.min_pax == null ? null : Number(service.min_pax),
        max_pax: service.max_pax == null ? null : Number(service.max_pax),
        serving_styles: service.serving_styles || [],
        dish_category_rules: service.dish_category_rules || [],
        dishes: service.dishes || [],
        coverage_types: service.coverage_types || [],
        deliverables: service.deliverables || [],
        option_groups: service.option_groups || [],
        requires_reference_image: Boolean(service.requires_reference_image),
        requires_serving_style_selection: normalizeServiceCategory(service.category) === "Catering" && (service.serving_styles || []).length > 0,
        requires_catering_dish_selection: normalizeServiceCategory(service.category) === "Catering" && (service.dish_category_rules || []).length > 0,
        requires_coverage_type_selection: normalizeServiceCategory(service.category) === "Photography & Video" && (service.coverage_types || []).length > 0,
        requires_deliverable_selection: normalizeServiceCategory(service.category) === "Photography & Video" && Number(service.deliverables_required || 0) > 0,
        deliverables_required: Number(service.deliverables_required || 0),
        requires_duration_selection: ["Photography & Video", "Host / Emcee", "Clown / Magician"].includes(normalizeServiceCategory(service.category)),
        min_duration: Number(service.min_coverage_hours || 1),
        max_duration: service.max_coverage_hours == null ? null : Number(service.max_coverage_hours),
        catering_pax: normalizeServiceCategory(service.category) === "Catering" ? snapshot.request.cateringPax : null
      }
    };
  });
  let trustedPackageName = null;
  if (selection.baseId) {
    const packageComponents = await loadTrustedPackageComponents(
      selection.baseId,
      snapshot.request.eventType
    );
    trustedPackageName = String(packageComponents.package?.name || "").trim();
    if (!trustedPackageName) throw Object.assign(new Error("The selected Package name is unavailable."), { statusCode: 409 });
    const packageRelations = await dbQuery("SELECT ps.*, COALESCE(s.service_name, ps.service_name) AS service_name, s.category, s.price AS service_price FROM package_services ps LEFT JOIN services s ON s.id = ps.service_id WHERE ps.package_id = ? ORDER BY ps.id", [selection.baseId]);
    const enrichedRelations = await enrichPackageServiceRows(packageRelations);
    const packageServiceIds = enrichedRelations.map(row => Number(row.service_id)).filter(Boolean);
    const packageServiceRows = packageServiceIds.length
      ? (await attachServiceChildren(await dbQuery("SELECT * FROM services WHERE id IN (?) AND status = 'active'", [packageServiceIds]))).map(filterPublicServiceChildren)
      : [];
    const packageServiceMap = new Map(packageServiceRows.map(row => [Number(row.id), row]));
    for (const relation of enrichedRelations) {
      const included = normalizeDatabaseFlag(relation.is_included) === 1;
      const service = packageServiceMap.get(Number(relation.service_id));
      if (!service) { if (included) throw Object.assign(new Error("A Package Service is no longer available."), { statusCode: 409 }); continue; }
      const allowedStyleIds = new Set(relation.allowed_serving_style_ids || []); const allowedDishIds = new Set(relation.allowed_dish_ids || []);
      components.push({ key: `${included ? "package_service" : "package_service_addon"}:${selection.baseId}:${relation.service_id}`, kind: included ? "package_service" : "package_service_addon", id: Number(relation.service_id), package_id: Number(selection.baseId), name: service.service_name || relation.service_name, quantity: Math.max(1, Number(relation.qty || 1)), included, optional: !included, composition_editable: false, unit_price: included ? 0 : Number(relation.service_price || 0), configuration_required: Boolean(relation.requires_reference_image || relation.requires_catering_dish_selection || relation.requires_serving_style_selection || relation.requires_coverage_type_selection || relation.requires_duration_selection || relation.requires_deliverable_selection), configuration: { category: normalizeServiceCategory(service.category), customization_available: normalizeDatabaseFlag(service.is_customizable) === 1, min_pax: service.min_pax == null ? null : Number(service.min_pax), max_pax: service.max_pax == null ? null : Number(service.max_pax), serving_styles: (relation.serving_styles || []).filter(row => !allowedStyleIds.size || allowedStyleIds.has(Number(row.id))), dish_category_rules: relation.effective_dish_category_rules || [], dishes: (relation.dishes || []).filter(row => allowedDishIds.has(Number(row.id))).map(row => ({ ...row, addon_price: Number(row.additional_price || 0) })), coverage_types: relation.allowed_coverage_types || [], deliverables: relation.allowed_deliverables || [], option_groups: relation.option_groups || [], requires_reference_image: Boolean(relation.requires_reference_image), requires_serving_style_selection: Boolean(relation.requires_serving_style_selection), requires_catering_dish_selection: Boolean(relation.requires_catering_dish_selection), requires_coverage_type_selection: Boolean(relation.requires_coverage_type_selection), requires_deliverable_selection: Boolean(relation.requires_deliverable_selection), deliverables_required: Number(relation.deliverables_required || 0), requires_duration_selection: Boolean(relation.requires_duration_selection), min_duration: Number(relation.min_allowed_hours ?? relation.default_included_hours ?? 1), max_duration: relation.max_allowed_hours == null ? (service.max_coverage_hours == null ? null : Number(service.max_coverage_hours)) : Number(relation.max_allowed_hours), catering_pax: normalizeServiceCategory(service.category) === "Catering" ? snapshot.request.cateringPax : null } });
    }
    const packageManifestItems = packageComponents.inventoryItems;
    const packageInventoryIds = packageManifestItems.map(item => Number(item.inventory_id)).filter(Boolean);
    const packageVariants = packageInventoryIds.length ? await dbQuery("SELECT id, inventory_id, TRIM(CONCAT_WS(' / ', NULLIF(color, ''), NULLIF(size, ''))) AS variant_name, quantity, status, price_adjustment FROM inventory_variants WHERE inventory_id IN (?) AND LOWER(status) IN ('available','active','low') ORDER BY inventory_id, id", [packageInventoryIds]) : [];
    for (const item of packageManifestItems) {
      const variants = packageVariants.filter(row =>
        Number(row.inventory_id) === Number(item.inventory_id)
      );
      const included = normalizeDatabaseFlag(item.is_included) === 1 &&
        normalizeDatabaseFlag(item.is_priced_addon) !== 1;
      components.push({
        key: `${included ? "package_item" : "package_item_addon"}:${selection.baseId}:${item.inventory_id}`,
        kind: included ? "package_item" : "package_item_addon",
        id: Number(item.inventory_id),
        package_id: Number(selection.baseId),
        package_item_id: Number(item.package_item_id),
        name: item.item_name,
        quantity: Math.max(1, Number(item.qty_needed || 1)),
        included,
        optional: !included,
        composition_editable: false,
        unit_price: included ? 0 : Number(item.price || 0),
        configuration_required: Boolean(
          item.requires_variant_selection || item.requires_reference_image
        ),
        configuration: {
          item_type: item.item_type,
          status: item.status,
          available_quantity: Number(item.available_quantity || 0),
          variants,
          requires_variant_selection: Boolean(item.requires_variant_selection),
          requires_reference_image: Boolean(item.requires_reference_image),
          customization_available: normalizeDatabaseFlag(item.is_customizable) === 1,
          price_unit: item.price_unit || "per item",
          pieces_per_pack: item.pieces_per_pack == null
            ? null
            : Number(item.pieces_per_pack),
          capacity_per_set: item.capacity_per_set == null
            ? null
            : Number(item.capacity_per_set),
          billing_quantity: Math.max(1, Number(item.qty_needed || 1)),
          quantity_fixed: true
        }
      });
    }
  }
  for (const item of [...plan.rentals.map(row => ({ ...row, kind: "rental" })), ...plan.shop_items.map(row => ({ ...row, kind: "shop_item" }))]) {
    const configuration = { ...inventoryConfiguration(item.id), requested_quantity: Number(item.requested_quantity || item.quantity), billing_quantity: Number(item.billing_quantity || item.quantity), coverage_quantity: Number(item.coverage_quantity || item.quantity), billing_unit_label: item.billing_unit_label || "items", capacity_based: Boolean(item.capacity_based), quantity_fixed: true };
    components.push({ key: `${item.kind}:${item.id}`, kind: item.kind, id: Number(item.id), name: item.name, quantity: Number(item.quantity), included: false, optional: false, unit_price: Number(item.unit_price || 0), requirement_keys: item.requirement_keys || [], priority: item.priority || "preferred", composition_editable: true, configuration_required: Boolean(configuration.requires_variant_selection || configuration.requires_reference_image), configuration });
  }
  if (plan.base_package) components.unshift({ key: `package:${plan.base_package.id}`, kind: "package", id: Number(plan.base_package.id), name: trustedPackageName, quantity: 1, included: false, optional: false, composition_editable: true, unit_price: Number(plan.base_package.unit_price || 0), requirement_keys: plan.base_package.requirement_keys || [], priority: plan.base_package.priority || "preferred", configuration_required: false, configuration: {} });
  return { plan, components, packageId: selection.baseId ? Number(selection.baseId) : null, packageName: trustedPackageName };
}

function getAiBuilderSessionConfiguration(req, id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw Object.assign(new Error("Configuration not found."), { statusCode: 404 });
  const configurations = isPlainObject(req.session.aiBuilderConfigurations) ? req.session.aiBuilderConfigurations : {};
  const configuration = configurations[id];
  if (configuration && Number(configuration.expiresAt || 0) <= Date.now()) { delete configurations[id]; throw Object.assign(new Error("This configuration has expired. Configure the package again."), { statusCode: 410 }); }
  if (!configuration || Number(configuration.customerId) !== Number(req.authUser.id)) throw Object.assign(new Error("Configuration not found."), { statusCode: 404 });
  return configuration;
}

async function getTrustedAiCheckoutDraft(req, { draftId, draftVersion, requireCustomerId = null } = {}) {
  const id = String(draftId || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw Object.assign(new Error("Custom Package Builder checkout draft not found."), { statusCode: 404 });
  const drafts = isPlainObject(req.session.aiBuilderCheckoutDrafts) ? req.session.aiBuilderCheckoutDrafts : {};
  const draft = drafts[id];
  if (draft && Number(draft.expiresAt || 0) <= Date.now()) { delete drafts[id]; await saveCurrentSession(req); throw Object.assign(new Error("This Custom Package Builder checkout draft has expired."), { statusCode: 410 }); }
  const customerId = Number(requireCustomerId || req.authUser?.id || 0);
  if (!draft || Number(draft.customerId) !== customerId) throw Object.assign(new Error("Custom Package Builder checkout draft not found."), { statusCode: 404 });
  const version = Number(draftVersion);
  if (!Number.isInteger(version) || version !== Number(draft.version)) throw Object.assign(new Error("This Custom Package Builder checkout draft version is stale."), { statusCode: 409 });
  const plans = purgeAiBuilderSessionPlans(req);
  const plan = plans[draft.planId];
  if (!plan || Number(plan.customerId) !== customerId) throw Object.assign(new Error("The source Custom Package is no longer available."), { statusCode: 409 });
  const configurations = isPlainObject(req.session.aiBuilderConfigurations) ? req.session.aiBuilderConfigurations : {};
  const configuration = configurations[draft.configurationId];
  if (!configuration || Number(configuration.customerId) !== customerId || Number(configuration.expiresAt || 0) <= Date.now()) throw Object.assign(new Error("The source Custom Package configuration is no longer available."), { statusCode: 409 });
  if (Number(configuration.configurationVersion) !== Number(draft.configurationVersion) || Number(configuration.planVersion) !== Number(plan.version) || Number(draft.configurationVersion) < 1) throw Object.assign(new Error("The source Custom Package configuration is stale."), { statusCode: 409 });
  return { id, draft, plan, configuration };
}

function validateTrustedAiConfiguration({ manifest, storedComponents = {}, previousComponents = {}, mode = "revalidate" } = {}) {
  const normalized = {}; const missing = []; let total = 0;
  const rows = Array.isArray(manifest?.components) ? manifest.components : [];
  for (const component of rows) {
    const saved = storedComponents[component.key] || previousComponents[component.key] || {};
    const selected = component.optional ? saved.selected === true : true;
    if (!selected) { normalized[component.key] = { ...saved, selected: false }; continue; }
    const quantity = Number(saved.quantity ?? component.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || component.included && quantity !== Number(component.quantity || 1) || component.kind === "shop_item" && /decorations/i.test(component.name) && quantity !== 1) throw Object.assign(new Error(`${component.name} needs configuration review.`), { statusCode: mode === "save" ? 400 : 409 });
    const config = component.configuration || {};
    if (config.quantity_fixed && quantity !== Number(component.quantity || 1)) throw Object.assign(new Error(`${component.name} needs configuration review.`), { statusCode: mode === "save" ? 400 : 409 });
    if (config.status && !isAvailableInventoryStatus(config.status)) throw Object.assign(new Error(`${component.name} is no longer available. Deselect or replace it.`), { statusCode: 409 });
    if (!component.included && Number.isFinite(Number(config.available_quantity)) && quantity > Number(config.available_quantity)) throw Object.assign(new Error(`${component.name} no longer has enough availability.`), { statusCode: 409 });
    const variants = config.variants || []; const variantId = Number(saved.variantId || 0) || null; const variant = variantId ? variants.find(row => Number(row.id) === variantId) : null;
    if (variantId && (!variant || Number(variant.quantity || 0) < quantity)) throw Object.assign(new Error(`${component.name} variant changed. Review the configuration again.`), { statusCode: 409 });
    const styleId = Number(saved.servingStyleId || 0) || null;
    if (styleId && !(config.serving_styles || []).some(row => Number(row.id) === styleId)) throw Object.assign(new Error(`${component.name} serving style changed. Review the configuration again.`), { statusCode: 409 });
    const dishIds = Array.isArray(saved.dishIds) ? saved.dishIds.map(Number) : []; if (new Set(dishIds).size !== dishIds.length || dishIds.some(id => !(config.dishes || []).some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} menu changed. Review the configuration again.`), { statusCode: 409 });
    const optionIds = Array.isArray(saved.optionIds) ? saved.optionIds.map(Number) : []; const optionGroups = config.option_groups || []; const options = optionGroups.flatMap(group => group.options || []); if (new Set(optionIds).size !== optionIds.length || optionIds.some(id => !options.some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} options changed. Review the configuration again.`), { statusCode: 409 });
    const deliverableIds = Array.isArray(saved.deliverableIds) ? saved.deliverableIds.map(Number) : []; if (new Set(deliverableIds).size !== deliverableIds.length || deliverableIds.some(id => !(config.deliverables || []).some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} deliverables changed. Review the configuration again.`), { statusCode: 409 });
    const coverageId = Number(saved.coverageTypeId || 0) || null; const duration = config.requires_duration_selection ? Number(config.max_duration ?? config.min_duration) : null;
    if (coverageId && !(config.coverage_types || []).some(row => Number(row.id ?? row.coverage_type_id) === coverageId)) throw Object.assign(new Error(`${component.name} coverage changed. Review the configuration again.`), { statusCode: 409 });
    if (duration != null && (!Number.isFinite(duration) || duration < Number(config.min_duration || 1) || config.max_duration != null && duration > Number(config.max_duration))) throw Object.assign(new Error(`${component.name} duration limits changed. Review the configuration again.`), { statusCode: 409 });
    let complete = !component.configuration_required;
    if (component.configuration_required) {
      complete = true;
      if (config.requires_variant_selection && !variant) complete = false;
      if (config.requires_reference_image && !String(saved.referencePath || "").startsWith("/uploads/")) complete = false;
      if (config.requires_serving_style_selection && !styleId) complete = false;
      if (config.requires_coverage_type_selection && (!coverageId || !(config.coverage_types || []).some(row => Number(row.id ?? row.coverage_type_id) === coverageId))) complete = false;
      if (config.requires_duration_selection && (!Number.isFinite(duration) || duration < Number(config.min_duration || 1) || config.max_duration != null && duration > Number(config.max_duration))) complete = false;
      for (const rule of config.dish_category_rules || []) { const ids = dishIds.filter(id => (config.dishes || []).some(dish => Number(dish.id) === id && String(dish.dish_category || "Other").toLowerCase() === String(rule.category_name || "Other").toLowerCase())); const min = normalizeDatabaseFlag(rule.is_required) ? Math.max(1, Number(rule.min_choices || 0)) : 0; const max = Math.max(min, Number(rule.max_choices || min)); if (ids.length < min || max > 0 && ids.length > max) complete = false; }
      for (const group of optionGroups) { if (["supported event types", "special program requests"].includes(String(group.group_name || "").trim().toLowerCase())) continue; const ids = optionIds.filter(id => (group.options || []).some(option => Number(option.id) === id)); const min = normalizeDatabaseFlag(group.is_required) ? Math.max(1, Number(group.min_selections || 1)) : 0; const max = group.selection_mode === "single" ? 1 : Number(group.max_selections || 0); if (ids.length < min || max > 0 && ids.length > max) complete = false; }
      if (config.requires_deliverable_selection && deliverableIds.filter(id => normalizeDatabaseFlag((config.deliverables || []).find(row => Number(row.id) === id)?.is_included) === 1).length !== Number(config.deliverables_required || 0)) complete = false;
    }
    if (!complete) missing.push(component.key);
    if (!component.included) total += Number(component.unit_price || 0) * quantity;
    total += Number(variant?.price_adjustment || 0) * quantity;
    total += optionIds.reduce((sum, id) => { const option = options.find(row => Number(row.id) === id); return sum + (normalizeDatabaseFlag(option?.is_optional_addon) && !normalizeDatabaseFlag(option?.is_included) ? Number(option.addon_price || 0) : 0); }, 0);
    total += dishIds.reduce((sum, id) => { const dish = (config.dishes || []).find(row => Number(row.id) === id); return sum + Number(dish?.addon_price || dish?.additional_price || 0); }, 0);
    total += deliverableIds.reduce((sum, id) => { const row = (config.deliverables || []).find(item => Number(item.id) === id); return sum + (normalizeDatabaseFlag(row?.is_optional_addon) && !normalizeDatabaseFlag(row?.is_included) ? Number(row?.addon_price_override ?? row?.addon_price ?? 0) : 0); }, 0);
    normalized[component.key] = { ...saved, selected, quantity, variantId, servingStyleId: styleId, dishIds, optionIds, deliverableIds, coverageTypeId: coverageId, durationHours: duration };
  }
  const required = rows.filter(row => row.configuration_required && (!row.optional || normalized[row.key]?.selected)).length;
  return { components: normalized, completionStatus: { required_total: required, completed_total: required - missing.length, is_complete: missing.length === 0, missing_components: missing, configured_total: Number(total.toFixed(2)) }, configuredTotal: Number(total.toFixed(2)), missingComponents: missing };
}

return {
  loadAiBuilderConfigurationManifest,
  getAiBuilderSessionConfiguration,
  getTrustedAiCheckoutDraft,
  validateTrustedAiConfiguration
};
}

module.exports = {
  createAiPackageBuilderConfiguration
};
