const express = require("express");
const { requireBackOffice } = require("../../middleware/auth");
const { createBusinessClosureService } = require("../../services/booking/business-closures");
const { runAfterTransactionCommit } = require("../../database/transaction");
const { realtimeService } = require("../../services/realtime/realtime-service");
const { REALTIME_EVENTS } = require("../../services/realtime/realtime-events");
const { publishBookingConflictInvalidation } = require("../../services/realtime/booking-conflict-realtime");
const { logServerError } = require("../../utils/shared/logger");
const { recordAdminActivity } = require("../../services/admin/admin-activity");

function createBusinessClosureRoutes({ authorize = requireBackOffice, service = createBusinessClosureService({
  activityWriter: recordAdminActivity,
  afterSave: connection => runAfterTransactionCommit(connection, () => {
    realtimeService.publishToAll(REALTIME_EVENTS.BUSINESS_CLOSURES_CHANGED, {});
    publishBookingConflictInvalidation();
  })
}) } = {}) {
  const router = express.Router();
  const handle = work => async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { await work(req, res); } catch (error) {
      const status = Number(error.statusCode || 503);
      if (status >= 500) logServerError("business closure availability", error);
      res.status(status).json({ message: status >= 500 ? "Closed dates are temporarily unavailable. Please try again." : error.message,
        ...(status < 500 ? { code: error.code } : {}) });
    }
  };
  router.get("/shop-settings/availability", handle(async (req, res) => {
    res.json(await service.availability(req.query.start_date, req.query.end_date));
  }));
  router.get("/shop-settings/closures", authorize, handle(async (req, res) => {
    if (!req.query.start_date && !req.query.end_date) return res.json(await service.configured());
    const data = await service.availability(req.query.start_date, req.query.end_date);
    data.closures = await service.list(req.query.start_date, req.query.end_date, { includeInactive: true, privateDetails: true });
    res.json(data);
  }));
  router.post("/shop-settings/closures", authorize, handle(async (req, res) => {
    res.status(201).json({ closure: await service.save(req.body || {}, req.authUser), message: "Closed dates saved." });
  }));
  // Deactivation is an update, preserving the historical record and audit owner.
  router.put("/shop-settings/closures/:id", authorize, handle(async (req, res) => {
    res.json({ closure: await service.save(req.body || {}, req.authUser, Number(req.params.id)), message: req.body?.is_active ? "Closed dates updated." : "Closed dates deactivated." });
  }));
  return router;
}
module.exports = { createBusinessClosureRoutes };
