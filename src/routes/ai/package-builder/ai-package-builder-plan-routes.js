const express = require("express");
const {
  requireCustomer,
  saveCurrentSession
} = require("../../../middleware/auth");
const { logServerError } = require("../../../utils/shared/logger");
const { expandStoredAiBuilderSelection } = require("../../../services/ai/package-builder/ai-package-builder-selection-expansion");
const { resolveAiRequestActor } = require("../../../services/ai/runtime/ai-request-attribution");
const {
  buildCurrentAiBuilderRequirementAvailability
} = require("../../../services/ai/package-builder/ai-package-builder-availability");

function createAiPackageBuilderPlanRoutes({
  aiPackageBuilderLimiter,
  aiPackageAvailabilityLimiter,
  aiPackageModificationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  cleanAiBuilderText,
  hasMeaningfulAiBuilderText,
  normalizeAiBuilderRequest,
  normalizeAiBuilderAvailabilityRequest,
  loadAiBuilderCandidates,
  buildAiBuilderRequirementCompatibility,
  buildAiBuilderRequirementAvailability,
  serviceTeamReservations,
  previewCustomerFlexibleAvailability,
  buildTrustedRequestedFallbackSelection,
  resolveTrustedAiBuilderCandidateChanges,
  generateAiBuilderStage,
  validateAiBuilderPlanSelection,
  buildTrustedAiBuilderPlan,
  compactAiBuilderSelection,
  calculateAiBuilderAdjustments,
  purgeAiBuilderSessionPlans,
  storeAiBuilderSessionPlan,
  buildAiBuilderRecommendedResponseData,
  interpretAiBuilderModification
}) {
  const router = express.Router();

  const signatureRows = rows => (rows || []).map(item => [item.id, item.quantity, [...(item.requirementKeys || [])].sort()]).sort((a, b) => a[0] - b[0]);
  const compactSignature = selection => JSON.stringify({
    baseId: selection?.baseId || null,
    baseRequirementKeys: [...(selection?.baseRequirementKeys || [])].sort(),
    services: signatureRows(selection?.services),
    rentals: signatureRows(selection?.rentals),
    shopItems: signatureRows(selection?.shopItems),
    unmetRequirementKeys: (selection?.unmetRequirements || []).map(item => item.requirement_key).sort()
  });

  const loadCurrentRequirementAvailability = (request, candidates, resultMetadata = null) =>
    buildCurrentAiBuilderRequirementAvailability({
      request,
      candidates,
      initialAvailability: buildAiBuilderRequirementAvailability(request, candidates),
      compatibility: buildAiBuilderRequirementCompatibility(request, candidates),
      serviceTeamReservations,
      previewCustomerFlexibleAvailability,
      resultMetadata
    });

  const filterCurrentlyAvailableCandidates = (candidates, metadata) => {
    const planningIds = (available, unverified) => new Set([
      ...(available || []),
      ...(unverified || [])
    ]);
    const packageIds = planningIds(metadata.availablePackageIds, metadata.unverifiedPackageIds);
    const serviceIds = planningIds(metadata.availableServiceIds, metadata.unverifiedServiceIds);
    const rentalIds = planningIds(metadata.availableRentalIds, metadata.unverifiedRentalIds);
    const filter = source => ({
      basePackages: (source?.basePackages || []).filter(item => packageIds.has(Number(item.id))),
      services: (source?.services || []).filter(item => serviceIds.has(Number(item.id))),
      rentals: (source?.rentals || []).filter(item => rentalIds.has(Number(item.id))),
      shopItems: (source?.shopItems || []).filter(item => metadata.availableShopItemIds.has(Number(item.id)))
    });
    return {
      ...candidates,
      ...filter(candidates),
      ...(candidates.promptCandidates
        ? { promptCandidates: filter(candidates.promptCandidates) }
        : {})
    };
  };

  const refineCurrentlyAvailableCandidates = async (request, candidates) => {
    const availabilityMetadata = {};
    const currentAvailability = await loadCurrentRequirementAvailability(
      request,
      candidates,
      availabilityMetadata
    );
    const unavailable = request.physicalRequirements.filter(
      requirement => currentAvailability[requirement.key]?.verified === true &&
        currentAvailability[requirement.key]?.available === false
    );
    if (unavailable.length) {
      throw Object.assign(
        new Error("One or more selected options are unavailable for the current schedule. Check availability and try again."),
        { statusCode: 409, code: "CUSTOM_PACKAGE_CURRENT_AVAILABILITY_REQUIRED" }
      );
    }
    return request.physicalRequirements.length
      ? filterCurrentlyAvailableCandidates(candidates, availabilityMetadata)
      : candidates;
  };

  async function createRecommendedPlan(request, candidates, referenceSelection = null, modification = "", { trustedCheapest = false, actor = null } = {}) {
    let requestedSelection = null;
    if (trustedCheapest) {
      requestedSelection = buildTrustedRequestedFallbackSelection(request, candidates);
    } else {
      const requestedStage = await generateAiBuilderStage(request, candidates, "requested", referenceSelection ? { selection: referenceSelection, customer_modification_guidance: modification } : null, actor);
      requestedSelection = requestedStage.selection;
    }
    if (!requestedSelection) throw Object.assign(new Error("The Custom Package Builder could not complete that package safely. Please try again."), { statusCode: 422 });
    const requestedPlan = buildTrustedAiBuilderPlan(request, candidates, requestedSelection);
    if (requestedPlan.total <= request.budget) {
      return { requestedSelection, requestedPlan, recommendedSelection: requestedSelection, recommendedPlan: requestedPlan, recommendationStatus: "within_budget", adjustments: [], recommendedMode: "requested" };
    }

    let recommendedSelection = null;
    let recommendedPlan = null;
    try {
      const reference = { selection: compactAiBuilderSelection(requestedSelection), trusted_total: requestedPlan.total, exact_over_budget_amount: requestedPlan.shortage };
      let bestStage = await generateAiBuilderStage(request, candidates, "best_fit", reference, actor);
      recommendedSelection = bestStage.selection;
      recommendedPlan = buildTrustedAiBuilderPlan(request, candidates, recommendedSelection);

      // Run exactly one final repair whenever the first trusted Best-Fit remains
      // over budget, even when it already made a partial improvement.
      if (recommendedPlan.total > request.budget) {
        bestStage = await generateAiBuilderStage(request, candidates, "best_fit", {
          ...reference,
          constrained_revision: true,
          previous_attempt: compactAiBuilderSelection(recommendedSelection),
          previous_attempt_total: recommendedPlan.total,
          remaining_over_budget: Math.max(0, recommendedPlan.total - request.budget),
          previous_attempt_was_unchanged: compactSignature(recommendedSelection) === compactSignature(requestedSelection)
        }, actor);
        recommendedSelection = bestStage.selection;
        recommendedPlan = buildTrustedAiBuilderPlan(request, candidates, recommendedSelection);
      }
    } catch {
      recommendedSelection = null;
      recommendedPlan = null;
    }

    if (!recommendedSelection || !recommendedPlan) {
      const hasExplicitCandidateChange = Object.keys(request.candidateConstraints || {}).length > 0;
      return { requestedSelection, requestedPlan, recommendedSelection: requestedSelection, recommendedPlan: requestedPlan, recommendationStatus: hasExplicitCandidateChange ? "over_budget" : "recommendation_unavailable", adjustments: [], recommendedMode: "requested" };
    }

    const adjustments = calculateAiBuilderAdjustments(request, requestedPlan, recommendedPlan);
    const changed = compactSignature(recommendedSelection) !== compactSignature(requestedSelection);
    if (recommendedPlan.total <= request.budget) {
      return { requestedSelection, requestedPlan, recommendedSelection, recommendedPlan, recommendationStatus: changed ? "adjusted_within_budget" : "within_budget", adjustments, recommendedMode: "best_fit" };
    }

    const essentialKeys = request.physicalRequirements.filter(requirement => requirement.priority === "must_have").map(requirement => requirement.key);
    const coveredEssentialKeys = new Set((recommendedPlan.requirement_coverage?.covered || []).filter(entry => entry.priority === "must_have").map(entry => entry.requirement_key));
    const selectedRows = [recommendedPlan.base_package, ...recommendedPlan.services, ...recommendedPlan.rentals, ...recommendedPlan.shop_items].filter(Boolean);
    const hasSelectedNonessential = selectedRows.some(item => item.priority !== "must_have");
    const essentialsOnlyRemain = essentialKeys.length > 0 && essentialKeys.every(key => coveredEssentialKeys.has(key)) && !hasSelectedNonessential;
    const hasExplicitCandidateChange = Object.keys(request.candidateConstraints || {}).length > 0;
    return { requestedSelection, requestedPlan, recommendedSelection, recommendedPlan, recommendationStatus: essentialsOnlyRemain ? "essentials_over_budget" : hasExplicitCandidateChange ? "over_budget" : "recommendation_unavailable", adjustments, recommendedMode: "best_fit" };
  }

  const updateQuickActionRequest = (request, quickAction) => {
    const active = request.requirements || [];
    const all = request.allRequirements || active;
    const disabled = new Set(request.disabledRequirementKeys || []);
    let summary = "Your package was updated using your selected priorities.";
    if (quickAction === "prioritize_food") {
      if (!active.some(requirement => requirement.kind === "service" && requirement.key === "catering")) {
        return { request, noChange: "Select Catering in the Custom Package Builder first if you want food prioritized." };
      }
      summary = "Catering is now preserved as an Essential priority during package trade-offs.";
      const updatedAll = all.map(requirement => requirement.key === "catering" ? { ...requirement, priority: "must_have" } : { ...requirement });
      const requirements = updatedAll.filter(requirement => !disabled.has(requirement.key));
      return { request: { ...request, allRequirements: updatedAll, requirements, physicalRequirements: requirements.filter(item => ["service", "rental", "shop_item"].includes(item.kind)) }, summary };
    }
    const optionalKeys = active.filter(requirement => requirement.kind !== "preference" && requirement.priority === "optional").map(requirement => requirement.key);
    if (quickAction === "reduce_extras" && !optionalKeys.length) {
      return { request, noChange: "There are no Nice-to-have extras to reduce, so your current package was preserved." };
    }
    optionalKeys.forEach(key => disabled.add(key));
    const requirements = all.filter(requirement => !disabled.has(requirement.key));
    const physicalRequirements = requirements.filter(item => ["service", "rental", "shop_item"].includes(item.kind));
    summary = quickAction === "make_cheaper"
      ? "Nice-to-have selections were reduced first and trusted lower-cost options were reviewed."
      : "Nice-to-have extras were reduced while Essential and Important selections were preserved.";
    const activeKeys = new Set(physicalRequirements.map(requirement => requirement.key));
    const candidateConstraints = quickAction === "make_cheaper" ? {} : Object.fromEntries(Object.entries(request.candidateConstraints || {}).filter(([key]) => activeKeys.has(key)));
    return { request: { ...request, requirements, allRequirements: all, disabledRequirementKeys: [...disabled], physicalRequirements, notesOnly: physicalRequirements.length === 0, candidateConstraints }, summary };
  };

  const optimizeTrustedMakeCheaper = (request, candidates, initialSelection, initialPlan) => {
    let optimizedRequest = request;
    let optimizedSelection = initialSelection;
    let optimizedPlan = initialPlan;
    const removed = [];
    const iterationCap = Math.max(1, request.physicalRequirements.filter(requirement => requirement.priority === "preferred").length);
    for (let iteration = 0; iteration < iterationCap && optimizedPlan.total > optimizedRequest.budget; iteration += 1) {
      const removable = optimizedRequest.physicalRequirements.filter(requirement => requirement.priority === "preferred");
      if (!removable.length) break;
      const essentialCount = optimizedRequest.physicalRequirements.filter(requirement => requirement.priority === "must_have").length;
      const alternatives = removable.map(requirement => {
        if (essentialCount === 0 && optimizedRequest.physicalRequirements.length <= 1) return null;
        const disabled = new Set(optimizedRequest.disabledRequirementKeys || []);
        disabled.add(requirement.key);
        const requirements = (optimizedRequest.allRequirements || optimizedRequest.requirements).filter(item => !disabled.has(item.key));
        const physicalRequirements = requirements.filter(item => ["service", "rental", "shop_item"].includes(item.kind));
        if (!physicalRequirements.length) return null;
        const candidateConstraints = Object.fromEntries(Object.entries(optimizedRequest.candidateConstraints || {}).filter(([key]) => key !== requirement.key));
        const alternativeRequest = { ...optimizedRequest, requirements, disabledRequirementKeys: [...disabled], physicalRequirements, notesOnly: false, candidateConstraints };
        const selection = buildTrustedRequestedFallbackSelection(alternativeRequest, candidates);
        const hasUsefulComponent = Boolean(selection?.baseId || selection?.services?.length || selection?.rentals?.length || selection?.shopItems?.length);
        if (!hasUsefulComponent) return null;
        const plan = buildTrustedAiBuilderPlan(alternativeRequest, candidates, selection);
        return { request: alternativeRequest, selection, plan, removed: requirement.label };
      }).filter(Boolean).filter(option => option.plan.total < optimizedPlan.total).sort((a, b) => a.plan.total - b.plan.total || String(a.removed).localeCompare(String(b.removed)));
      const best = alternatives[0];
      if (!best) break;
      optimizedRequest = best.request;
      optimizedSelection = best.selection;
      optimizedPlan = best.plan;
      removed.push(best.removed);
    }
    return { request: optimizedRequest, selection: optimizedSelection, plan: optimizedPlan, removed };
  };

  router.post(
    "/ai/package-builder/requirement-availability", requireCustomer, aiPackageAvailabilityLimiter, async (req, res) => {
      try {
        const request = normalizeAiBuilderAvailabilityRequest(req.body);
        const candidates = await loadAiBuilderCandidates({ ...request, packageBuilderMode: true });
        const requirements = await loadCurrentRequirementAvailability(request, candidates);
        return res.json({ success: true, requirements });
      } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        if (statusCode >= 500) logServerError("check Custom Package Builder requirement availability", error);
        return res.status(statusCode).json({ success: false, message: statusCode < 500 ? error.message : "Requirement availability could not be checked right now." });
      }
    }
  );

  router.post(
    "/ai/package-builder", requireCustomer, aiPackageBuilderLimiter, async (req, res) => {
      try {
        const request = normalizeAiBuilderRequest(req.body);
        let candidates = await loadAiBuilderCandidates({ ...request, packageBuilderMode: true });
        candidates = await refineCurrentlyAvailableCandidates(request, candidates);
        const actor = resolveAiRequestActor(req);
        const result = await createRecommendedPlan(request, candidates, null, "", { actor });
        const now = Date.now();
        const snapshot = {
          customerId: Number(req.authUser.id), version: 1, createdAt: now, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS, request,
          requestedSelection: compactAiBuilderSelection(result.requestedSelection),
          recommendedSelection: compactAiBuilderSelection(result.recommendedSelection),
          recommendedMode: result.recommendedMode,
          recommendationStatus: result.recommendationStatus
        };
        const planId = await storeAiBuilderSessionPlan(req, snapshot);
        return res.json({ success: true, message: "Your Custom Package was built successfully.", data: buildAiBuilderRecommendedResponseData(planId, snapshot, result.requestedPlan, result.recommendedPlan, result.recommendationStatus, result.adjustments) });
      } catch (error) {
        const statusCode = Number(error.statusCode) || 500;
        if (statusCode >= 500) logServerError("generate secure package preview", error);
        return res.status(statusCode).json({ success: false, message: statusCode < 500 ? error.message : "Unable to generate a safe package preview right now." });
      }
    }
  );

  router.post(
    "/ai/package-builder/modify", requireCustomer, aiPackageModificationLimiter, async (req, res) => {
      try {
        const actor = resolveAiRequestActor(req);
        if (!isPlainObject(req.body) || Object.keys(req.body).some(key => !["plan_id", "plan_version", "modification_request", "quick_action"].includes(key))) return res.status(400).json({ success: false, message: "Invalid package update request." });
        const quickAction = req.body.quick_action === undefined ? "" : String(req.body.quick_action || "").trim();
        const allowedQuickActions = new Set(["make_cheaper", "prioritize_food", "reduce_extras"]);
        if (quickAction && !allowedQuickActions.has(quickAction)) return res.status(400).json({ success: false, message: "Unsupported package quick action." });
        if ((quickAction && req.body.modification_request !== undefined) || (!quickAction && req.body.modification_request === undefined)) return res.status(400).json({ success: false, message: "Choose either a quick action or a written package update." });
        const planId = String(req.body.plan_id || "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) return res.status(404).json({ success: false, message: "Package recommendation not found." });
        const rawPlans = isPlainObject(req.session.aiBuilderPlans) ? req.session.aiBuilderPlans : {};
        const existing = rawPlans[planId];
        if (existing && Number(existing.expiresAt || 0) <= Date.now()) {
          delete rawPlans[planId]; purgeAiBuilderSessionPlans(req); await saveCurrentSession(req);
          return res.status(410).json({ success: false, message: "This package recommendation has expired. Build a new package before making changes." });
        }
        const snapshot = purgeAiBuilderSessionPlans(req)[planId];
        if (!snapshot || Number(snapshot.customerId) !== Number(req.authUser.id)) return res.status(404).json({ success: false, message: "Package recommendation not found." });
        const version = Number(req.body.plan_version);
        if (!Number.isInteger(version) || version < 1) return res.status(400).json({ success: false, message: "Package version is invalid." });
        if (version !== Number(snapshot.version)) return res.status(409).json({ success: false, message: "This package was already updated. Use the latest result before modifying it again." });
        let request = snapshot.request;
        let summary = "";
        let candidateChanges = [];
        let currentCandidates = await loadAiBuilderCandidates({ ...snapshot.request, packageBuilderMode: true });
        currentCandidates = await refineCurrentlyAvailableCandidates(snapshot.request, currentCandidates);
        let currentSelection;
        try {
          currentSelection = validateAiBuilderPlanSelection(
            expandStoredAiBuilderSelection(snapshot.recommendedSelection || snapshot.requestedSelection),
            currentCandidates,
            snapshot.request,
            snapshot.recommendedMode || "requested"
          );
        } catch {
          currentSelection = buildTrustedRequestedFallbackSelection(snapshot.request, currentCandidates);
        }
        if (!currentSelection) throw Object.assign(new Error("The Custom Package Builder could not safely reload the current package."), { statusCode: 409 });
        const currentPlan = buildTrustedAiBuilderPlan(snapshot.request, currentCandidates, currentSelection);
        if (quickAction) {
          const quickUpdate = updateQuickActionRequest(snapshot.request, quickAction);
          if (quickUpdate.noChange) {
            return res.json({ success: true, message: quickUpdate.noChange, data: buildAiBuilderRecommendedResponseData(planId, snapshot, currentPlan, currentPlan, snapshot.recommendationStatus || "within_budget", [], quickUpdate.noChange) });
          }
          request = quickUpdate.request;
          summary = quickUpdate.summary;
        } else {
          const modification = cleanAiBuilderText(req.body.modification_request, 800);
          if (typeof req.body.modification_request !== "string" || String(req.body.modification_request).trim().length > 800 || !hasMeaningfulAiBuilderText(modification)) return res.status(400).json({ success: false, message: "Describe how you want the package updated in 800 characters or fewer." });
          if (/\b(target\s+)?budget\b|\bevent\s+(type|date)\b|\bguest\s+count\b|\bcatering\s+pax\b/i.test(modification)) return res.status(400).json({ success: false, requires_regeneration: true, message: "Update event details or Target Budget in the builder form and build the package again." });
          const currentOptions = [currentPlan.base_package, ...currentPlan.services, ...currentPlan.rentals, ...currentPlan.shop_items].filter(Boolean).map(item => ({ requirement_keys: item.requirement_keys || [], candidate_kind: item.item_type || item.category || "", candidate_name: item.name }));
          const intent = await interpretAiBuilderModification(snapshot.request, modification, currentOptions, actor);
          if (intent.requiresRegeneration) {
            const requestedLabel = /\bhost|emcee|mc\b/i.test(modification) ? "Host / Emcee" : "that requirement";
            return res.status(400).json({ success: false, requires_regeneration: true, message: `Select ${requestedLabel} in the Custom Package Builder, then build your package again.` });
          }
          request = intent.request;
          candidateChanges = intent.candidateChanges || [];
          summary = intent.summary;
        }
        let candidates = await loadAiBuilderCandidates({ ...request, packageBuilderMode: true });
        candidates = await refineCurrentlyAvailableCandidates(request, candidates);
        if (candidateChanges.length) {
          const resolution = resolveTrustedAiBuilderCandidateChanges(request, candidates, currentSelection, candidateChanges);
          if (!resolution.resolved.length) {
            const message = resolution.preserved.join(" ") || "Your current package was preserved because no trusted replacement was available.";
            return res.json({ success: true, message, data: buildAiBuilderRecommendedResponseData(planId, snapshot, currentPlan, currentPlan, snapshot.recommendationStatus || "within_budget", [], message) });
          }
          request = { ...request, candidateConstraints: resolution.candidateConstraints };
          const resolvedSummary = resolution.resolved.map(change => `${change.requirementLabel} now uses ${change.candidateName}.`).join(" ");
          summary = [resolvedSummary, ...resolution.preserved, summary].filter(Boolean).join(" ");
        }
        const constrainedKeys = Object.keys(request.candidateConstraints || {});
        if (constrainedKeys.length) {
          const constrainedCheck = buildTrustedRequestedFallbackSelection(request, candidates);
          const coveredKeys = new Set((constrainedCheck?.coverage?.covered || []).map(entry => entry.requirement_key));
          const unavailableKey = constrainedKeys.find(key => !coveredKeys.has(key));
          if (unavailableKey) {
            const requirement = request.physicalRequirements.find(item => item.key === unavailableKey);
            throw Object.assign(new Error(`The requested ${requirement?.label || "replacement"} option is no longer available for your event details. Your current selection was preserved.`), { statusCode: 409 });
          }
        }
        let result = await createRecommendedPlan(
          request,
          candidates,
          snapshot.recommendedSelection || snapshot.requestedSelection,
          quickAction || req.body.modification_request,
          {
            trustedCheapest: ["make_cheaper", "reduce_extras"].includes(quickAction),
            actor
          }
        );
        if (quickAction === "make_cheaper") {
          const optimized = optimizeTrustedMakeCheaper(request, candidates, result.recommendedSelection, result.recommendedPlan);
          request = optimized.request;
          const onlyEssentialsRemain = request.physicalRequirements.length > 0 && request.physicalRequirements.every(requirement => requirement.priority === "must_have");
          const recommendationStatus = optimized.plan.total <= request.budget ? "adjusted_within_budget" : onlyEssentialsRemain ? "essentials_over_budget" : "over_budget";
          result = {
            requestedSelection: optimized.selection,
            requestedPlan: optimized.plan,
            recommendedSelection: optimized.selection,
            recommendedPlan: optimized.plan,
            recommendationStatus,
            adjustments: [],
            recommendedMode: "requested"
          };
          if (optimized.plan.total >= currentPlan.total) {
            const message = "Your current package is already the lowest safe option I could build without removing your selected priorities.";
            return res.json({ success: true, message, data: buildAiBuilderRecommendedResponseData(planId, snapshot, currentPlan, currentPlan, snapshot.recommendationStatus || "within_budget", [], message) });
          }
          summary = optimized.removed.length
            ? `${optimized.removed.join(", ")} ${optimized.removed.length === 1 ? "was" : "were"} removed while lower-cost trusted options were applied.`
            : "Lower-cost trusted alternatives were applied while preserving Essential requirements.";
        }
        result.adjustments = calculateAiBuilderAdjustments(snapshot.request, currentPlan, result.recommendedPlan);
        const now = Date.now();
        Object.assign(snapshot, {
          version: snapshot.version + 1, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS, request,
          requestedSelection: compactAiBuilderSelection(result.requestedSelection),
          recommendedSelection: compactAiBuilderSelection(result.recommendedSelection),
          recommendedMode: result.recommendedMode,
          recommendationStatus: result.recommendationStatus
        });
        await storeAiBuilderSessionPlan(req, snapshot, planId);
        return res.json({ success: true, message: "Your Custom Package was updated successfully.", data: buildAiBuilderRecommendedResponseData(planId, snapshot, result.requestedPlan, result.recommendedPlan, result.recommendationStatus, result.adjustments, summary) });
      } catch (error) {
        const supportedStatuses = new Set([400, 404, 409, 410, 422, 429, 503]);
        const statusCode = Number.isInteger(error?.statusCode) && supportedStatuses.has(error.statusCode) ? error.statusCode : 500;
        if (statusCode === 500) logServerError("modify secure AI package recommendation", error);
        return res.status(statusCode).json({ success: false, message: statusCode >= 500 ? "Unable to update the package right now." : error.message });
      }
    }
  );

  return router;
}

module.exports = {
  createAiPackageBuilderPlanRoutes
};
