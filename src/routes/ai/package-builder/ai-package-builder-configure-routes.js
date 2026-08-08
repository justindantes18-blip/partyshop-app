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
    if (!/^[0-9a-f-]{36}$/i.test(planId) || !["requested", "best_fit"].includes(planType)) return res.status(400).json({ success: false, message: "Invalid plan selection." });
    const rawPlans = isPlainObject(req.session.aiBuilderPlans) ? req.session.aiBuilderPlans : {};
    const existing = rawPlans[planId];
    if (existing && Number(existing.expiresAt || 0) <= Date.now()) { delete rawPlans[planId]; await saveCurrentSession(req); return res.status(410).json({ success: false, message: "This AI plan has expired. Generate new plans before continuing." }); }
    const snapshot = purgeAiBuilderSessionPlans(req)[planId];
    if (!snapshot || Number(snapshot.customerId) !== Number(req.authUser.id)) return res.status(404).json({ success: false, message: "AI plan not found." });
    if (Number(req.body.plan_version) !== Number(snapshot.version)) return res.status(409).json({ success: false, message: "This plan version is stale. Use the latest generated plans." });
    const manifest = await loadAiBuilderConfigurationManifest(snapshot, planType);
    const now = Date.now();
    const configurationId = crypto.randomUUID();
    const configurations = isPlainObject(req.session.aiBuilderConfigurations) ? req.session.aiBuilderConfigurations : {};
    for (const [id, value] of Object.entries(configurations)) if (!value || Number(value.expiresAt || 0) <= now || Number(value.customerId) !== Number(req.authUser.id)) delete configurations[id];
    configurations[configurationId] = { customerId: Number(req.authUser.id), planId, planVersion: snapshot.version, planType, configurationVersion: 1, components: {}, completionStatus: { required_total: manifest.components.filter(item => item.configuration_required).length, completed_total: 0, is_complete: !manifest.components.some(item => item.configuration_required), missing_components: manifest.components.filter(item => item.configuration_required).map(item => item.key) }, createdAt: now, updatedAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS };
    const ordered = Object.entries(configurations).sort((a, b) => Number(a[1].createdAt) - Number(b[1].createdAt));
    while (ordered.length > 2) { const [oldest] = ordered.shift(); delete configurations[oldest]; }
    req.session.aiBuilderConfigurations = configurations;
    await saveCurrentSession(req);
    return res.json({ success: true, data: { configuration_id: configurationId, configuration_version: 1, expires_at: new Date(now + AI_BUILDER_PLAN_TTL_MS).toISOString(), plan_type: planType, package_id: manifest.packageId, package_name: manifest.packageName, event_details: { event_type: snapshot.request.eventType, event_date: snapshot.request.eventDate, guest_count: snapshot.request.guestCount, catering_pax: snapshot.request.cateringPax }, trusted_total: manifest.plan.total, components: manifest.components } });
  } catch (error) {
    return safeAiConfigurationError(res, error, "start AI package configuration");
  }
});

  return router;
}

module.exports = {
  createAiPackageBuilderConfigureRoutes
};