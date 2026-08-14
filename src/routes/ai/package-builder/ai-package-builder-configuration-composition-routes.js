const express = require("express");
const { requireCustomer, saveCurrentSession } = require("../../../middleware/auth");
const { resolveTrustedInventoryRequirement, trustedInventoryRequirementUsesCapacity } = require("../../../services/inventory/trusted-inventory-unit");
const { expandStoredAiBuilderSelection } = require("../../../services/ai/package-builder/ai-package-builder-selection-expansion");

function createAiPackageBuilderConfigurationCompositionRoutes({
  aiPackageConfigurationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  purgeAiBuilderSessionPlans,
  getAiBuilderSessionConfiguration,
  loadAiBuilderCandidates,
  getTrustedAiBuilderComponentAlternatives,
  buildTrustedRequestedFallbackSelection,
  validateAiBuilderPlanSelection,
  buildTrustedAiBuilderPlan,
  compactAiBuilderSelection,
  loadAiBuilderConfigurationManifest,
  validateTrustedAiConfiguration,
  safeAiConfigurationError
}) {
  const router = express.Router();
  const requireState = req => {
    if (!isPlainObject(req.body)) throw Object.assign(new Error("Invalid configuration composition request."), { statusCode: 400 });
    const configurationId = String(req.body.configuration_id || "").trim();
    const state = getAiBuilderSessionConfiguration(req, configurationId);
    if (Number(req.body.configuration_version) !== Number(state.configurationVersion)) throw Object.assign(new Error("This configuration version is stale."), { statusCode: 409 });
    const plan = purgeAiBuilderSessionPlans(req)[state.planId];
    if (!plan || Number(plan.version) !== Number(state.planVersion)) throw Object.assign(new Error("The source Custom Package is no longer current."), { statusCode: 409 });
    return { configurationId, state, plan };
  };
  const safeAlternative = (candidate, currentId = null) => ({ id: Number(candidate.id), name: candidate.name, price: Number(candidate.price || 0), price_unit: candidate.price_unit || (candidate.category === "Package" ? "per package" : "per item"), description: String(candidate.description || "").slice(0, 180), current: Number(candidate.id) === Number(currentId) });

  router.post("/ai/package-builder/configuration-alternatives", requireCustomer, aiPackageConfigurationLimiter, async (req, res) => {
    try {
      if (Object.keys(req.body || {}).some(key => !["configuration_id", "configuration_version", "component_key"].includes(key))) throw Object.assign(new Error("Invalid alternatives request."), { statusCode: 400 });
      const { state, plan } = requireState(req);
      const componentKey = String(req.body.component_key || "").trim();
      const manifest = await loadAiBuilderConfigurationManifest(plan, state.planType);
      const component = manifest.components.find(row => row.key === componentKey);
      if (!component || component.composition_editable !== true) throw Object.assign(new Error("This Package-included component cannot be changed separately."), { statusCode: 400 });
      const candidates = await loadAiBuilderCandidates({ ...plan.request, packageBuilderMode: true });
      let alternatives;
      if (component.kind === "package") {
        alternatives = [{ id: 0, name: "Standalone Custom Package", price: 0, price_unit: "trusted standalone selections", description: "Remove the Base Package and rebuild coverage from eligible standalone options.", current: false }, ...candidates.basePackages.map(candidate => safeAlternative(candidate, component.id))];
      } else {
        const requestedQuantity = Number(component.configuration?.requested_quantity || component.quantity);
        const primaryRequirement = (component.requirement_keys || []).map(key => plan.request.physicalRequirements.find(requirement => requirement.key === key)).find(Boolean);
        alternatives = getTrustedAiBuilderComponentAlternatives(plan.request, candidates, { kind: component.kind, requirementKeys: component.requirement_keys, quantity: requestedQuantity }).map(candidate => {
          const safe = safeAlternative(candidate, component.id);
          if (component.kind === "service") return { ...safe, billing_quantity: 1, subtotal: safe.price };
          const resolution = resolveTrustedInventoryRequirement({ inventoryItem: candidate, requestedQuantity, capacityBased: trustedInventoryRequirementUsesCapacity(primaryRequirement, candidate) });
          return { ...safe, billing_quantity: resolution.billing_quantity, subtotal: resolution.subtotal, coverage_quantity: resolution.additional_coverage_quantity, billing_unit_label: resolution.billing_unit_label };
        });
      }
      return res.json({ success: true, data: { component: { key: component.key, kind: component.kind, name: component.name, id: component.id, quantity: component.quantity, priority: component.priority || "preferred", current_total: Number(component.unit_price || 0) * Number(component.quantity || 1) }, alternatives } });
    } catch (error) { return safeAiConfigurationError(res, error, "load Custom Package configuration alternatives"); }
  });

  router.post("/ai/package-builder/configuration-composition", requireCustomer, aiPackageConfigurationLimiter, async (req, res) => {
    try {
      const allowed = new Set(["configuration_id", "configuration_version", "component_key", "action", "candidate_id"]);
      if (!isPlainObject(req.body) || Object.keys(req.body).some(key => !allowed.has(key))) throw Object.assign(new Error("Invalid configuration composition request."), { statusCode: 400 });
      const { configurationId, state, plan } = requireState(req);
      const componentKey = String(req.body.component_key || "").trim();
      const action = String(req.body.action || "").trim();
      if (!["swap", "remove", "change_base"].includes(action)) throw Object.assign(new Error("Unsupported configuration composition action."), { statusCode: 400 });
      const manifest = await loadAiBuilderConfigurationManifest(plan, state.planType);
      const component = manifest.components.find(row => row.key === componentKey);
      if (!component || component.composition_editable !== true) throw Object.assign(new Error("This Package-included component cannot be changed separately."), { statusCode: 400 });
      const candidates = await loadAiBuilderCandidates({ ...plan.request, packageBuilderMode: true });
      let request = { ...plan.request, candidateConstraints: { ...(plan.request.candidateConstraints || {}) } };
      let selection;

      if (action === "change_base") {
        if (component.kind !== "package") throw Object.assign(new Error("The selected component is not a Base Package."), { statusCode: 400 });
        const candidateId = Number(req.body.candidate_id);
        if (!Number.isInteger(candidateId) || candidateId < 0 || candidateId > 0 && !candidates.basePackages.some(candidate => Number(candidate.id) === candidateId)) throw Object.assign(new Error("The selected Base Package alternative is unavailable."), { statusCode: 409 });
        request = { ...request, useBasePackage: candidateId > 0, candidateConstraints: {} };
        selection = buildTrustedRequestedFallbackSelection(request, candidates, candidateId > 0 ? { requiredBaseId: candidateId } : { standaloneOnly: true });
        if (!selection || candidateId > 0 && Number(selection.baseId) !== candidateId) throw Object.assign(new Error("That Base Package can no longer build a valid package for these event details."), { statusCode: 409 });
      } else {
        if (!["service", "rental", "shop_item"].includes(component.kind)) throw Object.assign(new Error("Only standalone Custom Package components can be changed individually."), { statusCode: 400 });
        const stored = JSON.parse(JSON.stringify(plan.recommendedSelection || plan.requestedSelection));
        const listKey = component.kind === "service" ? "services" : component.kind === "rental" ? "rentals" : "shopItems";
        const rowIndex = (stored[listKey] || []).findIndex(row => Number(row.id) === Number(component.id) && (row.requirementKeys || []).some(key => (component.requirement_keys || []).includes(key)));
        if (rowIndex < 0) throw Object.assign(new Error("The selected component is no longer part of this Custom Package."), { statusCode: 409 });
        const row = stored[listKey][rowIndex];
        if (action === "swap") {
          const candidateId = Number(req.body.candidate_id);
          const trusted = getTrustedAiBuilderComponentAlternatives(request, candidates, { kind: component.kind, requirementKeys: row.requirementKeys, quantity: row.requestedQuantity ?? component.configuration?.requested_quantity ?? row.quantity }).find(candidate => Number(candidate.id) === candidateId);
          if (!trusted) throw Object.assign(new Error("The selected replacement is no longer eligible for this requirement."), { statusCode: 409 });
          row.id = candidateId;
          row.reason = "Selected by the customer during trusted package configuration.";
          for (const key of row.requirementKeys || []) request.candidateConstraints[key] = { candidateKind: component.kind, candidateId, source: "customer_configuration_swap", changeType: "specific" };
        } else {
          const removedKeys = new Set(row.requirementKeys || []);
          if (!removedKeys.size) throw Object.assign(new Error("This component has no trusted requirement traceability."), { statusCode: 409 });
          stored[listKey].splice(rowIndex, 1);
          const disabled = new Set(request.disabledRequirementKeys || []);
          removedKeys.forEach(key => { disabled.add(key); delete request.candidateConstraints[key]; });
          const allRequirements = request.allRequirements || request.requirements || [];
          const requirements = allRequirements.filter(requirement => !disabled.has(requirement.key));
          const physicalRequirements = requirements.filter(requirement => ["service", "rental", "shop_item"].includes(requirement.kind));
          if (!physicalRequirements.length && !stored.baseId && !(stored.services || []).length && !(stored.rentals || []).length && !(stored.shopItems || []).length) throw Object.assign(new Error("Keep at least one valid component in the Custom Package."), { statusCode: 409 });
          request = { ...request, requirements, allRequirements, physicalRequirements, disabledRequirementKeys: [...disabled], notesOnly: physicalRequirements.length === 0 };
          stored.unmetRequirements = (stored.unmetRequirements || []).filter(entry => !removedKeys.has(entry.requirement_key));
        }
        selection = validateAiBuilderPlanSelection(expandStoredAiBuilderSelection(stored), candidates, request, plan.recommendedMode || "requested");
      }

      const trustedPlan = buildTrustedAiBuilderPlan(request, candidates, selection);
      plan.request = request;
      plan.version = Number(plan.version) + 1;
      plan.updatedAt = Date.now();
      plan.expiresAt = Date.now() + AI_BUILDER_PLAN_TTL_MS;
      plan.recommendedSelection = compactAiBuilderSelection(selection);
      plan.recommendedMode = "requested";
      plan.recommendationStatus = trustedPlan.total <= request.budget ? "within_budget" : "over_budget";
      state.planVersion = plan.version;
      state.configurationVersion += 1;
      state.updatedAt = Date.now();
      state.expiresAt = Date.now() + AI_BUILDER_PLAN_TTL_MS;
      const refreshed = await loadAiBuilderConfigurationManifest(plan, state.planType);
      const validation = validateTrustedAiConfiguration({ manifest: refreshed, previousComponents: state.components, mode: "revalidate" });
      state.components = validation.components;
      state.completionStatus = validation.completionStatus;
      const drafts = isPlainObject(req.session.aiBuilderCheckoutDrafts) ? req.session.aiBuilderCheckoutDrafts : {};
      for (const [draftId, draft] of Object.entries(drafts)) if (draft?.configurationId === configurationId) delete drafts[draftId];
      req.session.aiBuilderCheckoutDrafts = drafts;
      await saveCurrentSession(req);
      return res.json({ success: true, message: action === "remove" ? `${component.name} was removed from your Custom Package.` : "Your Custom Package composition was updated and revalidated.", data: { configuration_id: configurationId, configuration_version: state.configurationVersion, plan_id: state.planId, plan_version: state.planVersion, completion_status: state.completionStatus, configured_total: validation.configuredTotal, difference_from_ai_plan: validation.configuredTotal - Number(refreshed.plan.total || 0), trusted_total: Number(refreshed.plan.total || 0), package_id: refreshed.packageId, package_name: refreshed.packageName, saved_components: state.components, components: refreshed.components } });
    } catch (error) { return safeAiConfigurationError(res, error, "change Custom Package configuration composition"); }
  });

  return router;
}

module.exports = { createAiPackageBuilderConfigurationCompositionRoutes };
