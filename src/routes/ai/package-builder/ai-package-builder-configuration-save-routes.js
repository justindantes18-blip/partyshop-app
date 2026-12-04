const express = require("express");

const {
  requireCustomer,
  saveCurrentSession
} = require("../../../middleware/auth");

const {
  secureAiConfigurationUpload,
  safeDeleteUploadFile
} = require("../../../middleware/uploads");

const {
  parseBookingJsonValue
} = require("../../../utils/booking/booking-json");

const {
  normalizeDatabaseFlag
} = require("../../../utils/shared/database-flags");

function createAiPackageBuilderConfigurationSaveRoutes({
  aiPackageConfigurationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  cleanAiBuilderText,
  purgeAiBuilderSessionPlans,
  getAiBuilderSessionConfiguration,
  loadAiBuilderConfigurationManifest,
  validateTrustedAiConfiguration,
  safeAiConfigurationError
}) {
  const router = express.Router();

router.post(
  "/ai/package-builder/configuration", requireCustomer, aiPackageConfigurationLimiter, secureAiConfigurationUpload, async (req, res) => {
  const uploadedConfigurationPaths = (req.files?.configuration_references || []).map(file => `/uploads/${file.filename}`);
  try {
    const submittedBody = req.body?.payload ? parseBookingJsonValue(req.body.payload, {}) : req.body;
    const allowedTop = new Set(["configuration_id", "configuration_version", "components"]);
    if (!isPlainObject(submittedBody) || Object.keys(submittedBody).some(key => !allowedTop.has(key)) || !isPlainObject(submittedBody.components)) throw Object.assign(new Error("Invalid configuration payload."), { statusCode: 400 });
    const id = String(submittedBody.configuration_id || "").trim();
    const state = getAiBuilderSessionConfiguration(req, id);
    if (Number(submittedBody.configuration_version) !== Number(state.configurationVersion)) throw Object.assign(new Error("This configuration version is stale."), { statusCode: 409 });
    const plan = purgeAiBuilderSessionPlans(req)[state.planId];
    if (!plan || Number(plan.version) !== Number(state.planVersion)) throw Object.assign(new Error("The source Custom Package is no longer current."), { statusCode: 409 });
    const manifest = await loadAiBuilderConfigurationManifest(plan, state.planType);
    const manifestMap = new Map(manifest.components.map(component => [component.key, component]));
    if (Object.keys(submittedBody.components).some(key => !manifestMap.has(key))) throw Object.assign(new Error("A submitted component does not belong to this trusted plan."), { statusCode: 400 });
    const referenceKeys = parseBookingJsonValue(req.body?.reference_components, []);
    const referenceFiles = req.files?.configuration_references || [];
    if (!Array.isArray(referenceKeys) || referenceKeys.length !== referenceFiles.length || new Set(referenceKeys).size !== referenceKeys.length || referenceKeys.some(key => !manifestMap.has(String(key)))) throw Object.assign(new Error("Invalid configuration reference upload mapping."), { statusCode: 400 });
    const uploadedReferenceByKey = new Map(referenceKeys.map((key, index) => [String(key), `/uploads/${referenceFiles[index].filename}`]));
    const stored = {};
    const missing = [];
    let configuredTotal = 0;
    const allowedFields = new Set(["selected", "quantity", "variant_id", "serving_style_id", "dish_ids", "option_ids", "coverage_type_id", "deliverable_ids", "duration_hours", "customization_message"]);
    for (const component of manifest.components) {
      const submitted = submittedBody.components[component.key] || {};
      if (!isPlainObject(submitted) || Object.keys(submitted).some(key => !allowedFields.has(key))) throw Object.assign(new Error(`Unsupported configuration fields for ${component.name}.`), { statusCode: 400 });
      const quantity = submitted.quantity === undefined ? Number(component.quantity || 1) : Number(submitted.quantity);
      const selected = component.optional ? submitted.selected === true : true;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || component.key.startsWith("shop_item:") && /decorations/i.test(component.name) && quantity !== 1 || component.included && quantity !== Number(component.quantity)) throw Object.assign(new Error(`Invalid quantity for ${component.name}.`), { statusCode: 400 });
      const config = component.configuration || {};
      if (config.quantity_fixed && quantity !== Number(component.quantity || 1)) throw Object.assign(new Error(`The trusted billing quantity for ${component.name} cannot be edited directly.`), { statusCode: 400 });
      if (selected && !component.included) configuredTotal += Number(component.unit_price || 0) * quantity;
      const variants = config.variants || [];
      const variantId = submitted.variant_id == null || submitted.variant_id === "" ? null : Number(submitted.variant_id);
      const variant = variantId ? variants.find(row => Number(row.id) === variantId) : null;
      if (variantId && !variant) throw Object.assign(new Error(`The selected variant for ${component.name} is unavailable.`), { statusCode: 400 });
      if (variant && Number(variant.quantity || 0) < quantity) throw Object.assign(new Error(`The selected variant for ${component.name} has insufficient stock.`), { statusCode: 409 });
      const styleId = submitted.serving_style_id == null || submitted.serving_style_id === "" ? null : Number(submitted.serving_style_id);
      if (styleId && !(config.serving_styles || []).some(row => Number(row.id) === styleId)) throw Object.assign(new Error(`The serving style for ${component.name} is unavailable.`), { statusCode: 400 });
      const uniqueIds = (value, label) => { const ids = Array.isArray(value) ? value.map(Number) : []; if (ids.some(value => !Number.isInteger(value) || value <= 0) || new Set(ids).size !== ids.length) throw Object.assign(new Error(`Invalid or duplicate ${label} selection.`), { statusCode: 400 }); return ids; };
      const dishIds = uniqueIds(submitted.dish_ids, "dish");
      if (dishIds.some(value => !(config.dishes || []).some(row => Number(row.id) === value))) throw Object.assign(new Error(`A dish for ${component.name} is unavailable.`), { statusCode: 400 });
      const optionIds = uniqueIds(submitted.option_ids, "option");
      const optionRows = (config.option_groups || []).flatMap(group => group.options || []);
      if (optionIds.some(value => !optionRows.some(row => Number(row.id) === value))) throw Object.assign(new Error(`An option for ${component.name} is unavailable.`), { statusCode: 400 });
      const coverageId = submitted.coverage_type_id == null || submitted.coverage_type_id === "" ? null : Number(submitted.coverage_type_id);
      if (coverageId && !(config.coverage_types || []).some(row => Number(row.id ?? row.coverage_type_id) === coverageId)) throw Object.assign(new Error(`The coverage type for ${component.name} is unavailable.`), { statusCode: 400 });
      const deliverableIds = uniqueIds(submitted.deliverable_ids, "deliverable");
      if (deliverableIds.some(value => !(config.deliverables || []).some(row => Number(row.id) === value))) throw Object.assign(new Error(`A deliverable for ${component.name} is unavailable.`), { statusCode: 400 });
      const durationHours = config.requires_duration_selection
        ? Number(config.max_duration ?? config.min_duration)
        : null;
      if (config.requires_duration_selection && (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24)) throw Object.assign(new Error(`The trusted duration for ${component.name} is invalid.`), { statusCode: 409 });
      let complete = !component.configuration_required || !selected;
      if (component.configuration_required && selected) {
        complete = true;
        if (config.requires_variant_selection && !variant) complete = false;
        if (config.requires_reference_image && !uploadedReferenceByKey.has(component.key) && !state.components?.[component.key]?.referencePath) complete = false;
        if ((config.serving_styles || []).length && !styleId) complete = false;
        if (config.requires_serving_style_selection && !styleId) complete = false;
        if (config.requires_catering_dish_selection && !(config.dish_category_rules || []).length) complete = false;
        if (config.requires_coverage_type_selection && !coverageId) complete = false;
        if (config.requires_deliverable_selection && deliverableIds.filter(id => normalizeDatabaseFlag((config.deliverables || []).find(row => Number(row.id) === id)?.is_included) === 1).length !== Number(config.deliverables_required || 0)) complete = false;
        if (config.requires_duration_selection && durationHours == null) complete = false;
        for (const rule of config.dish_category_rules || []) { const selected = dishIds.filter(dishId => (config.dishes || []).some(dish => Number(dish.id) === dishId && String(dish.dish_category || "Other").toLowerCase() === String(rule.category_name || "Other").toLowerCase())); const min = normalizeDatabaseFlag(rule.is_required) ? Math.max(1, Number(rule.min_choices || 0)) : 0; const max = Math.max(min, Number(rule.max_choices || min)); if (selected.length < min || max > 0 && selected.length > max) complete = false; }
        for (const group of config.option_groups || []) { if (["supported event types", "special program requests"].includes(String(group.group_name || "").trim().toLowerCase())) continue; const selected = optionIds.filter(optionId => (group.options || []).some(option => Number(option.id) === optionId)); const min = normalizeDatabaseFlag(group.is_required) ? Math.max(1, Number(group.min_selections || 1)) : 0; const max = group.selection_mode === "single" ? 1 : Number(group.max_selections || 0); if (selected.length < min || max > 0 && selected.length > max) complete = false; }
      }
      if (!complete) missing.push(component.key);
      const message = cleanAiBuilderText(submitted.customization_message || "", 500);
      if (message && config.customization_available !== true) throw Object.assign(new Error(`${component.name} does not accept customization requests.`), { statusCode: 400 });
      stored[component.key] = { selected, quantity, variantId, servingStyleId: styleId, dishIds, optionIds, coverageTypeId: coverageId, deliverableIds, durationHours, customizationMessage: message, referencePath: uploadedReferenceByKey.get(component.key) || state.components?.[component.key]?.referencePath || "" };
      if (selected) {
        configuredTotal += variant ? Number(variant.price_adjustment || 0) * quantity : 0;
        configuredTotal += optionIds.reduce((sum, optionId) => { const option = optionRows.find(row => Number(row.id) === optionId); return sum + (normalizeDatabaseFlag(option?.is_optional_addon) && !normalizeDatabaseFlag(option?.is_included) ? Number(option?.addon_price || 0) : 0); }, 0);
        configuredTotal += dishIds.reduce((sum, dishId) => { const dish = (config.dishes || []).find(row => Number(row.id) === dishId); return sum + Number(dish?.addon_price || dish?.additional_price || 0); }, 0);
        configuredTotal += deliverableIds.reduce((sum, deliverableId) => { const deliverable = (config.deliverables || []).find(row => Number(row.id) === deliverableId); return sum + (normalizeDatabaseFlag(deliverable?.is_optional_addon) && !normalizeDatabaseFlag(deliverable?.is_included) ? Number(deliverable?.addon_price_override ?? deliverable?.addon_price ?? 0) : 0); }, 0);
      }
    }
    const sharedValidation = validateTrustedAiConfiguration({ manifest, storedComponents: stored, previousComponents: state.components, mode: "save" });
    configuredTotal = sharedValidation.configuredTotal;
    state.components = sharedValidation.components; state.configurationVersion += 1; state.updatedAt = Date.now(); state.expiresAt = Date.now() + AI_BUILDER_PLAN_TTL_MS;
    state.completionStatus = sharedValidation.completionStatus;
    const drafts = isPlainObject(req.session.aiBuilderCheckoutDrafts) ? req.session.aiBuilderCheckoutDrafts : {};
    for (const [draftId, draft] of Object.entries(drafts)) if (draft?.configurationId === id) delete drafts[draftId];
    req.session.aiBuilderCheckoutDrafts = drafts;
    await saveCurrentSession(req);
    return res.json({ success: true, data: { configuration_id: id, configuration_version: state.configurationVersion, completion_status: state.completionStatus, configured_total: configuredTotal, difference_from_ai_plan: configuredTotal - Number(manifest.plan.total || 0), saved_components: state.components, validation_notes: state.completionStatus.missing_components.length ? ["Complete every required selection before preparing checkout."] : ["All trusted configuration requirements are complete."] } });
  } catch (error) {
    uploadedConfigurationPaths.forEach(safeDeleteUploadFile);
    return safeAiConfigurationError(res, error, "save AI package configuration");
  }
});

  return router;
}

module.exports = {
  createAiPackageBuilderConfigurationSaveRoutes
};
