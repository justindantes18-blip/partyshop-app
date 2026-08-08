const express = require("express");
const {
  requireCustomer,
  saveCurrentSession
} = require("../../../middleware/auth");
const { logServerError } = require("../../../utils/shared/logger");

function createAiPackageBuilderPlanRoutes({
  aiPackageBuilderLimiter,
  aiPackageModificationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  cleanAiBuilderText,
  hasMeaningfulAiBuilderText,
  normalizeAiBuilderRequest,
  loadAiBuilderCandidates,
  generateAiBuilderStage,
  buildTrustedAiBuilderPlan,
  compactAiBuilderSelection,
  calculateAiBuilderAdjustments,
  purgeAiBuilderSessionPlans,
  storeAiBuilderSessionPlan,
  buildAiBuilderResponseData,
  interpretAiBuilderModification
}) {
  const router = express.Router();

  router.post(
  "/ai/package-builder", requireCustomer, aiPackageBuilderLimiter, async (req, res) => {
    try {
      const request = normalizeAiBuilderRequest(req.body);
      const candidates = await loadAiBuilderCandidates(request);
      const requestedStage = await generateAiBuilderStage(request, candidates, "requested");
      const requestedSelection = requestedStage.selection;
      const requestedPlan = buildTrustedAiBuilderPlan(request, candidates, requestedSelection);
      let bestFitSelection = requestedSelection;
      let bestFitPlan = requestedPlan;
      let bestFitStatus = "requested_plan_already_fits";
      if (requestedPlan.total > request.budget) {
        try {
          const bestStage = await generateAiBuilderStage(request, candidates, "best_fit", { selection: compactAiBuilderSelection(requestedSelection), trusted_total: requestedPlan.total, exact_shortage: requestedPlan.shortage });
          bestFitSelection = bestStage.selection;
          bestFitPlan = buildTrustedAiBuilderPlan(request, candidates, bestFitSelection);
          bestFitStatus = bestFitPlan.total <= request.budget ? "within_budget" : "best_effort_over_budget";
        } catch (bestFitError) {
          bestFitSelection = null;
          bestFitPlan = null;
          bestFitStatus = "unavailable";
        }
      }
      const adjustments = bestFitStatus === "requested_plan_already_fits" ? [] : calculateAiBuilderAdjustments(request, requestedPlan, bestFitPlan);
      const now = Date.now();
      const snapshot = { customerId: Number(req.authUser.id), version: 1, createdAt: now, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS, request, requestedSelection: compactAiBuilderSelection(requestedSelection), bestFitSelection: compactAiBuilderSelection(bestFitSelection) };
      const planId = await storeAiBuilderSessionPlan(req, snapshot);
      return res.json({ success: true, message: "AI Requested and Best-Fit plans generated successfully.", data: buildAiBuilderResponseData(planId, snapshot, requestedPlan, bestFitPlan, bestFitStatus, adjustments) });
    } catch (error) {
      const statusCode = Number(error.statusCode) || 500;
      if (statusCode >= 500) logServerError("generate secure package preview", error);
      return res.status(statusCode).json({ success: false, message: statusCode < 500 ? error.message : "Unable to generate a safe package preview right now." });
    }
  });
  

  router.post(
  "/ai/package-builder/modify", requireCustomer, aiPackageModificationLimiter, async (req, res) => {
  try {
    if (!isPlainObject(req.body) || Object.keys(req.body).some(key => !["plan_id", "plan_version", "modification_request"].includes(key))) return res.status(400).json({ success: false, message: "Invalid plan update request." });
    const planId = String(req.body.plan_id || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) return res.status(404).json({ success: false, message: "AI plan not found." });
    const rawPlans = isPlainObject(req.session.aiBuilderPlans) ? req.session.aiBuilderPlans : {};
    const existing = rawPlans[planId];
    if (existing && Number(existing.expiresAt || 0) <= Date.now()) {
      delete rawPlans[planId]; purgeAiBuilderSessionPlans(req); await saveCurrentSession(req);
      return res.status(410).json({ success: false, message: "This AI plan has expired. Generate a new plan before making changes." });
    }
    const plans = purgeAiBuilderSessionPlans(req);
    const snapshot = plans[planId];
    if (!snapshot || Number(snapshot.customerId) !== Number(req.authUser.id)) return res.status(404).json({ success: false, message: "AI plan not found." });
    const version = Number(req.body.plan_version);
    if (!Number.isInteger(version) || version < 1) return res.status(400).json({ success: false, message: "Plan version is invalid." });
    if (version !== Number(snapshot.version)) return res.status(409).json({ success: false, message: "This plan was already updated. Refresh the latest result before modifying it again." });
    const modification = cleanAiBuilderText(req.body.modification_request, 800);
    if (typeof req.body.modification_request !== "string" || String(req.body.modification_request).trim().length > 800 || !hasMeaningfulAiBuilderText(modification)) return res.status(400).json({ success: false, message: "Describe how you want the plans updated in 800 characters or fewer." });
    if (/\b(target\s+)?budget\b|\bevent\s+(type|date)\b|\bguest\s+count\b|\bcatering\s+pax\b/i.test(modification)) return res.status(400).json({ success: false, requires_regeneration: true, message: "Update event details or Target Budget in the builder form and generate the plan again." });
    let request = snapshot.request;
    const intent = await interpretAiBuilderModification(request, modification);
    if (intent.requiresRegeneration) return res.status(400).json({ success: false, requires_regeneration: true, message: "Select the new requirement in the builder form and generate the plan again." });
    request = intent.request;
    const candidates = await loadAiBuilderCandidates(request);
    const requestedStage = await generateAiBuilderStage(request, candidates, "requested", { selection: snapshot.requestedSelection, customer_modification_guidance: modification });
    const requestedSelection = requestedStage.selection;
    const requestedPlan = buildTrustedAiBuilderPlan(request, candidates, requestedSelection);
    let bestFitSelection = requestedSelection; let bestFitPlan = requestedPlan; let bestFitStatus = "requested_plan_already_fits";
    if (requestedPlan.total > request.budget) {
      try {
        const bestStage = await generateAiBuilderStage(request, candidates, "best_fit", { selection: compactAiBuilderSelection(requestedSelection), trusted_total: requestedPlan.total, exact_shortage: requestedPlan.shortage });
        bestFitSelection = bestStage.selection; bestFitPlan = buildTrustedAiBuilderPlan(request, candidates, bestFitSelection);
        bestFitStatus = bestFitPlan.total <= request.budget ? "within_budget" : "best_effort_over_budget";
      } catch { bestFitSelection = null; bestFitPlan = null; bestFitStatus = "unavailable"; }
    }
    const adjustments = bestFitStatus === "requested_plan_already_fits" ? [] : calculateAiBuilderAdjustments(request, requestedPlan, bestFitPlan);
    const now = Date.now();
    Object.assign(snapshot, { version: snapshot.version + 1, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS, request, requestedSelection: compactAiBuilderSelection(requestedSelection), bestFitSelection: compactAiBuilderSelection(bestFitSelection) });
    await storeAiBuilderSessionPlan(req, snapshot, planId);
    const summary = intent.summary;
    return res.json({ success: true, message: "AI plans updated successfully.", data: buildAiBuilderResponseData(planId, snapshot, requestedPlan, bestFitPlan, bestFitStatus, adjustments, summary) });
  } catch (error) {
    const supportedStatuses = new Set([400, 404, 409, 410, 422, 429, 503]);
    const statusCode = Number.isInteger(error?.statusCode) && supportedStatuses.has(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) logServerError("modify secure AI package plan", error);
    return res.status(statusCode).json({ success: false, message: statusCode >= 500 ? "Unable to update the AI plans right now." : error.message });
  }
});

  return router;
}

module.exports = {
  createAiPackageBuilderPlanRoutes
};