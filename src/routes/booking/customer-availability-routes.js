const { createBusinessClosureService, validateScheduleRange } = require("../../services/booking/business-closures");
const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  submittedStructuredVenue,
  validateStructuredVenue
} = require("../../services/location/structured-venue");

const {
  SERVICE_TEAM_SCHEDULING_STATUS
} = require("../../services/booking/service-team-scheduler");

const {
  serviceStatusMessage
} = require("../../services/booking/customer-flexible-availability");

const {
  trustedAiAvailabilityInput
} = require("../../services/ai/package-builder/ai-package-builder-availability");

function previewFailure(status, message) {
  return {
    status,
    can_proceed: false,
    informational_only: true,
    final_checkout_rechecks: true,
    service_schedule: {
      required: true,
      status,
      can_proceed: false,
      message,
      teams: []
    },
    rental_items: {
      required: false,
      available: true,
      message: "No rental items selected.",
      items: []
    }
  };
}

function dateOnly(value) {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function privacySafeServiceScheduleRows(rows = [], customerId) {
  return (Array.isArray(rows) ? rows : []).map(row => {
    const own = Number(row.customer_id || 0) === Number(customerId || 0);
    return {
      event_date: String(row.event_date || "").slice(0, 10),
      event_end_date: String(row.event_end_date || row.event_date || "").slice(0, 10),
      event_start_time: String(row.event_start_time || "").slice(0, 5),
      event_end_time: String(row.event_end_time || "").slice(0, 5),
      label: own ? "Your Booking" : "Service Booking",
      is_own: own,
      ...(own ? {
        booking_id: Number(row.id || 0) || null,
        booking_code: String(row.booking_code || "") || null
      } : {})
    };
  });
}

function createCustomerAvailabilityRoutes({
  requireCustomer,
  availabilityLimiter = (_req, _res, next) => next(),
  validateSubmittedBookingSelectionIdentity,
  previewCustomerFlexibleAvailability,
  isAiCheckoutDraftRequest = () => false,
  deriveTrustedAiCheckoutPayload = null,
  query = dbQuery,
  logServerError = console.error,
  logScheduleDiagnostic = console.warn
} = {}) {
  const router = express.Router();
  const closures = createBusinessClosureService({ query });

  router.get(
    "/customer-service-schedule",
    requireCustomer,
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      const startDate = dateOnly(req.query?.start_date);
      const endDate = dateOnly(req.query?.end_date);
      if (!startDate || !endDate || endDate < startDate) {
        return res.status(400).json({ message: "Choose a valid calendar range." });
      }
      try {
        validateScheduleRange(startDate, endDate);
        const availability = await closures.availability(startDate, endDate);
        const rows = await query(
          `SELECT
             b.id,
             b.customer_id,
             b.booking_code,
             DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
             DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
             TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
             TIME_FORMAT(b.event_end_time, '%H:%i') AS event_end_time
           FROM bookings b
           WHERE DATE(b.event_date) <= ?
             AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?
             AND LOWER(COALESCE(b.status, '')) IN ('pending', 'confirmed')
             AND EXISTS (
               SELECT 1
               FROM booking_service_selections schedule_service
               WHERE schedule_service.booking_id = b.id
             )
           ORDER BY b.event_date ASC, b.event_start_time ASC, b.id ASC`,
          [endDate, startDate]
        );
        return res.json({
          start_date: startDate,
          end_date: endDate,
          ...availability,
          scheduled_events: privacySafeServiceScheduleRows(rows, req.authUser?.id)
        });
      } catch (error) {
        logServerError("load customer Service schedule calendar", error);
        return res.status(error.statusCode || 503).json({
          message: "The event schedule calendar is temporarily unavailable.",
          scheduled_events: []
        });
      }
    }
  );

  router.post(
    "/booking-availability-preview",
    requireCustomer,
    availabilityLimiter,
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const booking = req.body?.booking && typeof req.body.booking === "object"
          ? req.body.booking
          : req.body || {};
        const venue = submittedStructuredVenue(booking)
          ? validateStructuredVenue(booking)
          : {};

        if (isAiCheckoutDraftRequest(req.body)) {
          if (typeof deriveTrustedAiCheckoutPayload !== "function") {
            throw Object.assign(new Error("Custom Package availability is temporarily unavailable."), {
              statusCode: 503
            });
          }
          const trustedDraft = await deriveTrustedAiCheckoutPayload(req, req.body);
          const result = await previewCustomerFlexibleAvailability({
            ...trustedAiAvailabilityInput(trustedDraft),
            venue
          });
          return res.json(result);
        }

        const submittedAddons = Array.isArray(booking.event_addons)
          ? booking.event_addons
          : [];
        const physicalAddons = submittedAddons.filter(item =>
          String(item?.item_type || "").toLowerCase() !== "event_service"
        );
        const serviceAddons = submittedAddons.filter(item =>
          String(item?.item_type || "").toLowerCase() === "event_service"
        );
        const classified = validateSubmittedBookingSelectionIdentity({
          structuredServices: Array.isArray(booking.structured_services)
            ? booking.structured_services
            : [],
          serviceAddons,
          physicalAddons,
          primaryServiceIds: booking.primary_service_ids
        });
        const evidence = Array.isArray(booking.reference_evidence)
          ? booking.reference_evidence.slice(0, 50)
          : [];
        const uploadedReferences = evidence.map((entry, index) => ({
          path: `preview-evidence://${index}`,
          name: String(entry?.name || entry || "Selected reference")
        }));
        const result = await previewCustomerFlexibleAvailability({
          packageId: Number(booking.package_id || 0) || null,
          eventType: String(booking.event_type || "").trim(),
          guestCount: booking.guest_count,
          uploadedReferences,
          structuredServices: classified.primaryServices,
          serviceAddons,
          serviceAddonConfigurations: classified.addonConfigurations,
          bookingItems: Array.isArray(booking.booking_items) ? booking.booking_items : [],
          eventAddons: physicalAddons,
          selectedVariants: booking.selected_variants || {},
          physicalReferenceSelections: booking.reference_images || [],
          eventDate: booking.event_date,
          eventStartTime: booking.event_start_time,
          eventEndDate: booking.event_end_date,
          eventEndTime: booking.event_end_time,
          venue
        });
        return res.json(result);
      } catch (error) {
        const schedulingStatus = error?.scheduling?.overall_status;
        if (Object.values(SERVICE_TEAM_SCHEDULING_STATUS).includes(schedulingStatus)) {
          if (process.env.NODE_ENV !== "production") {
            logScheduleDiagnostic(
              "Customer schedule preview unable to verify:",
              {
                reason: error?.scheduling?.reason || "schedule_unavailable",
                geocoding_reason: error?.scheduling?.geocoding_reason || null,
                location_basis: error?.scheduling?.location_basis || null
              }
            );
          }
          const statusCode = schedulingStatus === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
            ? 503
            : 409;
          return res.status(statusCode).json(
            previewFailure(schedulingStatus, serviceStatusMessage(schedulingStatus))
          );
        }
        const statusCode = Number(error?.statusCode || 500);
        if (statusCode >= 500) {
          logServerError("preview customer flexible availability", error);
          return res.status(503).json(
            previewFailure(
              SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE,
              serviceStatusMessage(SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE)
            )
          );
        }
        return res.status(statusCode).json({
          ...previewFailure(
            SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
            String(error?.message || "The selected schedule cannot be verified yet.")
          ),
          message: String(error?.message || "The selected schedule cannot be verified yet.")
        });
      }
    }
  );

  return router;
}

module.exports = {
  previewFailure,
  privacySafeServiceScheduleRows,
  createCustomerAvailabilityRoutes
};
