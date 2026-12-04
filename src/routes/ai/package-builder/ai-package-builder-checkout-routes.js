const express = require("express");
const crypto = require("crypto");

const {
  requireCustomer,
  saveCurrentSession
} = require("../../../middleware/auth");
const { normalizeServiceCategory } = require("../../../utils/shared/service-category");
const {
  trustedAiAvailabilityInput,
  packageAvailabilityError
} = require("../../../services/ai/package-builder/ai-package-builder-availability");

function createAiPackageBuilderCheckoutRoutes({
  aiPackageConfigurationLimiter,
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  purgeAiBuilderSessionPlans,
  getAiBuilderSessionConfiguration,
  loadAiBuilderConfigurationManifest,
  validateTrustedAiConfiguration,
  deriveTrustedAiCheckoutPayload,
  previewCustomerFlexibleAvailability,
  safeAiConfigurationError
}) {
  const router = express.Router();

  router.post(
  "/ai/package-builder/prepare-checkout",requireCustomer, aiPackageConfigurationLimiter, async (req, res) => {
  try {
    if (!isPlainObject(req.body) || Object.keys(req.body).some(key => !["configuration_id", "configuration_version"].includes(key))) throw Object.assign(new Error("Invalid checkout preparation request."), { statusCode: 400 });
    const configurationId = String(req.body.configuration_id || "").trim();
    const state = getAiBuilderSessionConfiguration(req, configurationId);
    if (Number(req.body.configuration_version) !== Number(state.configurationVersion)) throw Object.assign(new Error("This configuration version is stale."), { statusCode: 409 });
    if (!state.completionStatus?.is_complete) throw Object.assign(new Error("Complete all required plan configuration before checkout."), { statusCode: 422 });
    const plan = purgeAiBuilderSessionPlans(req)[state.planId];
    if (!plan || Number(plan.version) !== Number(state.planVersion)) throw Object.assign(new Error("The source Custom Package is no longer current."), { statusCode: 409 });
    const requestHasCatering = (plan.request.physicalRequirements || []).some(requirement => requirement.kind === "service" && requirement.key === "catering");
    if (requestHasCatering && (!Number.isInteger(plan.request.cateringPax) || plan.request.cateringPax < 1)) throw Object.assign(new Error("Catering guest count is missing from this Custom Package. Review the Catering details in the Custom Package Builder before checkout."), { statusCode: 422 });
    const manifest = await loadAiBuilderConfigurationManifest(plan, state.planType);
    const freshValidation = validateTrustedAiConfiguration({ manifest, storedComponents: state.components, mode: "prepare" });
    if (!freshValidation.completionStatus.is_complete) throw Object.assign(new Error("The saved configuration changed. Review the affected components again."), { statusCode: 409 });
    if (Math.abs(Number(freshValidation.configuredTotal) - Number(state.completionStatus.configured_total || 0)) > 0.001) throw Object.assign(new Error("The configuration price changed. Review the updated total before continuing."), { statusCode: 409 });
    const selectedManifestComponents = manifest.components.filter(component => !component.optional || freshValidation.components?.[component.key]?.selected === true);
    const selectedCatering = selectedManifestComponents.filter(component => ["service", "package_service", "package_service_addon"].includes(component.kind) && normalizeServiceCategory(component.configuration?.category) === "Catering");
    if (selectedCatering.length) {
      const pax = Number(plan.request.cateringPax);
      if (!Number.isInteger(pax) || pax < 1) throw Object.assign(new Error("Catering guest count is missing from this Custom Package. Review the Catering details in the Custom Package Builder before checkout."), { statusCode: 422 });
      for (const component of selectedCatering) {
        const min = Number(component.configuration?.min_pax || 0);
        const max = Number(component.configuration?.max_pax || 0);
        if ((min > 0 && pax < min) || (max > 0 && pax > max)) throw Object.assign(new Error(`${component.name} no longer supports the planned Catering guest count. Review Catering in the Custom Package Builder.`), { statusCode: 409 });
      }
    }
    const components = selectedManifestComponents.map(component => ({ key: component.key, kind: component.kind, id: component.id, package_id: component.package_id || null, name: component.name, category: component.configuration?.category || "", quantity: Number(freshValidation.components?.[component.key]?.quantity || component.quantity || 1), included: Boolean(component.included), unit_price: Number(component.unit_price || 0), item_type: component.configuration?.item_type || "", configuration: { ...(component.configuration || {}), ...(freshValidation.components?.[component.key] || {}) } }));
    if (components.some(component => component.kind === "shop_item" && /decorations/i.test(component.name) && component.quantity !== 1)) throw Object.assign(new Error("Decorations must use the fixed quantity 1."), { statusCode: 409 });
    const booking = components.filter(component => ["package", "package_service", "package_service_addon", "package_item", "service", "rental"].includes(component.kind) || component.kind === "package_item_addon" && component.item_type !== "for_sale");
    const sales = components.filter(component => component.kind === "shop_item" || component.kind === "package_item_addon" && component.item_type === "for_sale");
    const now = Date.now(); const draftId = crypto.randomUUID();
    const drafts = isPlainObject(req.session.aiBuilderCheckoutDrafts) ? req.session.aiBuilderCheckoutDrafts : {};
    for (const [id, draft] of Object.entries(drafts)) if (!draft || Number(draft.expiresAt || 0) <= now || Number(draft.customerId) !== Number(req.authUser.id)) delete drafts[id];
    drafts[draftId] = { customerId: Number(req.authUser.id), configurationId, configurationVersion: state.configurationVersion, version: 1, planId: state.planId, packageId: manifest.packageId, packageName: manifest.packageName, eventDate: plan.request.eventDate, eventEndDate: plan.request.eventEndDate, eventStartTime: plan.request.eventStartTime, eventEndTime: plan.request.eventEndTime, guestCount: plan.request.guestCount, cateringPax: plan.request.cateringPax, booking: booking.map(component => ({ key: component.key, id: component.id, packageId: component.package_id, quantity: component.quantity, configuration: component.configuration })), sales: sales.map(component => ({ key: component.key, id: component.id, quantity: component.quantity, configuration: component.configuration })), createdAt: now, expiresAt: now + AI_BUILDER_PLAN_TTL_MS };
    req.session.aiBuilderCheckoutDrafts = drafts;
    let freshlyDerived;
    try { freshlyDerived = await deriveTrustedAiCheckoutPayload(req, { checkout_source: "ai_checkout_draft", ai_checkout_draft_id: draftId, ai_checkout_draft_version: 1 }); }
    catch (error) { delete drafts[draftId]; throw error; }
    let availability;
    try {
      availability = await previewCustomerFlexibleAvailability(
        trustedAiAvailabilityInput(freshlyDerived)
      );
      const availabilityError = packageAvailabilityError(availability);
      if (availabilityError) throw availabilityError;
    } catch (error) {
      delete drafts[draftId];
      throw error;
    }
    const trustedTotal = Number(freshlyDerived.configuredTotal || 0);
    await saveCurrentSession(req);
    return res.json({ success: true, data: { checkout_draft_id: draftId, checkout_draft_version: 1, expires_at: new Date(now + AI_BUILDER_PLAN_TTL_MS).toISOString(), source: "ai_checkout_draft", availability, review: { package_id: freshlyDerived.packageId, package_name: freshlyDerived.packageName, event_type: plan.request.eventType, event_date: plan.request.eventDate, event_end_date: plan.request.eventEndDate, event_start_time: plan.request.eventStartTime, event_end_time: plan.request.eventEndTime, guest_count: plan.request.guestCount, catering_pax: plan.request.cateringPax, booking, sales, trusted_total: trustedTotal } } });
  } catch (error) { return safeAiConfigurationError(res, error, "prepare AI checkout draft"); }
});

  return router;
}

module.exports = {
  createAiPackageBuilderCheckoutRoutes
};
