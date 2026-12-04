const express = require("express");
const crypto = require("crypto");

const {
  requireCustomer,
  saveCurrentSession
} = require("../../../middleware/auth");

function createAiPackageBuilderConfigureRoutes({
  aiPackageConfigurationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  purgeAiBuilderSessionPlans,
  loadAiBuilderConfigurationManifest,
  safeAiConfigurationError
}) {
  const router = express.Router();

  
router.post(
  "/ai/package-builder/configure", requireCustomer, aiPackageConfigurationLimiter, async (req, res) => {
  try {
    if (!isPlainObject(req.body) || Object.keys(req.body).some(key => !["plan_id", "plan_version", "plan_type"].includes(key))) return res.status(400).json({ success: false, message: "Invalid configuration request." });
    const planId = String(req.body.plan_id || "").trim();
    const planType = String(req.body.plan_type || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId) || planType !== "recommended") return res.status(400).json({ success: false, message: "Invalid package selection." });
    const planVersion = Number(req.body.plan_version);
    if (!Number.isInteger(planVersion) || planVersion < 1) return res.status(400).json({ success: false, message: "Invalid package version." });
    const rawPlans = isPlainObject(req.session.aiBuilderPlans) ? req.session.aiBuilderPlans : {};
    const existing = rawPlans[planId];
    if (existing && Number(existing.expiresAt || 0) <= Date.now()) { delete rawPlans[planId]; await saveCurrentSession(req); return res.status(410).json({ success: false, message: "This package recommendation has expired. Build a new package before continuing." }); }
    const snapshot = purgeAiBuilderSessionPlans(req)[planId];
    if (!snapshot || Number(snapshot.customerId) !== Number(req.authUser.id)) return res.status(404).json({ success: false, message: "Package recommendation not found." });
    if (planVersion !== Number(snapshot.version)) return res.status(409).json({ success: false, message: "This package version is stale. Use the latest recommendation." });
    const configurableStatuses = new Set([
      "within_budget",
      "adjusted_within_budget",
      "essentials_over_budget",
      "over_budget"
    ]);

    if (
      !configurableStatuses.has(
        String(snapshot.recommendationStatus || "")
      )
    ) {
      return res.status(409).json({
        success: false,
        message:
          "This package recommendation needs review before it can be configured."
      });
    }
    if (!snapshot.recommendedSelection) return res.status(409).json({ success: false, message: "This package recommendation is unavailable." });
    const manifest = await loadAiBuilderConfigurationManifest(snapshot, planType);
    const requiredComponents = manifest.components.filter(item => item.configuration_required && !item.optional);
    const now = Date.now();
    const configurationId = crypto.randomUUID();
    const configurations = isPlainObject(req.session.aiBuilderConfigurations) ? req.session.aiBuilderConfigurations : {};
    for (const [id, value] of Object.entries(configurations)) if (!value || Number(value.expiresAt || 0) <= now || Number(value.customerId) !== Number(req.authUser.id)) delete configurations[id];
    configurations[configurationId] = { customerId: Number(req.authUser.id), planId, planVersion: snapshot.version, planType, configurationVersion: 1, components: {}, completionStatus: { required_total: requiredComponents.length, completed_total: 0, is_complete: requiredComponents.length === 0, missing_components: requiredComponents.map(item => item.key) }, createdAt: now, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS };
    const ordered = Object.entries(configurations).sort((a, b) => Number(a[1].createdAt) - Number(b[1].createdAt));
    while (ordered.length > 2) { const [oldest] = ordered.shift(); delete configurations[oldest]; }
    req.session.aiBuilderConfigurations = configurations;
    await saveCurrentSession(req);
    return res.json({ success: true, data: { configuration_id: configurationId, configuration_version: 1, plan_id: planId, plan_version: snapshot.version, expires_at: new Date(now + AI_BUILDER_PLAN_TTL_MS).toISOString(), plan_type: planType, package_id: manifest.packageId, package_name: manifest.packageName, event_details: { event_type: snapshot.request.eventType, event_date: snapshot.request.eventDate, event_end_date: snapshot.request.eventEndDate, event_start_time: snapshot.request.eventStartTime, event_end_time: snapshot.request.eventEndTime, guest_count: snapshot.request.guestCount, catering_pax: snapshot.request.cateringPax }, trusted_total: manifest.plan.total, components: manifest.components } });
  } catch (error) {
    return safeAiConfigurationError(res, error, "start AI package configuration");
  }
});

  return router;
}

module.exports = {
  createAiPackageBuilderConfigureRoutes
};
