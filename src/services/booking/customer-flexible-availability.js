const { createBusinessClosureService } = require("./business-closures");
const {
  dbQuery
} = require("../../database/query");

const {
  createBookingAvailabilitySnapshotLoader,
  mergeRentalAvailabilityItems
} = require("./booking-availability");

const {
  resolveTrustedBookingEventSchedule
} = require("./booking-event-schedule");

const {
  verifyTrustedBookingManifestInTransaction
} = require("./trusted-booking-manifest-consistency");

const {
  SERVICE_TEAM_SCHEDULING_STATUS
} = require("./service-team-scheduler");

const PROCEED_SERVICE_STATUSES = new Set([
  SERVICE_TEAM_SCHEDULING_STATUS.CLEAR,
  SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
]);

function serviceStatusMessage(status) {
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.CLEAR) {
    return "The selected service is available for this schedule.";
  }
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED) {
    return "The schedule is available with advance preparation by our team.";
  }
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT) {
    return "The selected service schedule is unavailable. Please choose another date or time.";
  }
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE) {
    return "We couldn't confirm this service's availability right now. Please try again.";
  }
  return "We couldn't confirm this service's availability right now. Please try again.";
}

function customerConflictMessage(team = {}) {
  const transitions = Array.isArray(team.actionable_transitions)
    ? team.actionable_transitions
    : [];
  const reasons = transitions.map(item => String(item?.transition?.reason || ""));
  if (reasons.includes("required_arrival_deadline_not_met")) {
    return "This service needs more time between bookings. Please choose a later start time or another date.";
  }
  if (Number(team.available_team_count || 0) > 1) {
    return "All available teams for this service are already scheduled during the selected time. Please choose another time or date.";
  }
  if (reasons.includes("direct_event_overlap")) {
    return "This service is already scheduled during the selected time. Please choose another time or date.";
  }
  if (String(team.reason || "") === "no_feasible_team_lane") {
    return "All available teams for this service are already scheduled during the selected time. Please choose another time or date.";
  }
  return serviceStatusMessage(team.status);
}

function customerSafeTeamResult(team = {}) {
  return {
    team_name: String(team.team_name || "Service Team"),
    status: String(team.status || SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY),
    message: team.status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
      ? customerConflictMessage(team)
      : serviceStatusMessage(team.status)
  };
}

function createCustomerFlexibleAvailabilityService({
  resolveTrustedBookingManifest,
  serviceTeamReservations,
  query = dbQuery,
  now = () => new Date()
} = {}) {
  if (
    typeof resolveTrustedBookingManifest !== "function" ||
    typeof serviceTeamReservations?.checkRequiredTeamsReadOnly !== "function"
  ) {
    throw new Error("Customer flexible availability dependencies are required.");
  }

  const readQuery = (_connection, sql, params = []) => query(sql, params);
  const closures = createBusinessClosureService({ query, now });
  const loadRentalSnapshot = createBookingAvailabilitySnapshotLoader({
    query: readQuery,
    lockRows: false
  });

  return async function previewCustomerFlexibleAvailability({
    packageId = null,
    eventType,
    guestCount = null,
    trustedCateringPax = null,
    uploadedReferences = [],
    structuredServices = [],
    serviceAddons = [],
    serviceAddonConfigurations = [],
    bookingItems = [],
    eventAddons = [],
    selectedVariants = {},
    physicalReferenceSelections = [],
    eventDate,
    eventStartTime,
    eventEndDate,
    eventEndTime,
    venue
  } = {}) {
    await closures.assertNewBooking({ startDate: eventDate, startTime: eventStartTime, endDate: eventEndDate || eventDate });
    const manifest = await resolveTrustedBookingManifest({
      packageId,
      eventType,
      guestCount,
      trustedCateringPax,
      uploadedReferences,
      structuredServices,
      serviceAddons,
      serviceAddonConfigurations,
      bookingItems,
      eventAddons,
      selectedVariants,
      physicalReferenceSelections,
      eventDate,
      eventStartTime,
      eventEndDate,
      eventEndTime,
      previewMode: true,
      source: "customer"
    });

    const schedule = resolveTrustedBookingEventSchedule({
      eventDate,
      eventStartTime,
      submittedEventEndDate: eventEndDate,
      submittedEventEndTime: eventEndTime,
      trustedStructuredServices: manifest.trustedStructuredSelections.services,
      trustedServiceAddons: manifest.trustedServiceAddons.items
    });
    const allServices = manifest.services || [];
    const rentalItems = mergeRentalAvailabilityItems(manifest.rental_items || []);

    await verifyTrustedBookingManifestInTransaction(
      null,
      manifest,
      readQuery,
      { lockRows: false }
    );

      let serviceScheduling = {
        scheduler_covered: false,
        overall_status: null,
        teams: []
      };
      if (allServices.length) {
        serviceScheduling = await serviceTeamReservations.checkRequiredTeamsReadOnly({
            candidate: {
              commitment_key: "customer-preview",
              event_date: schedule.eventDate,
              event_start_time: `${schedule.eventStartTime}:00`,
              event_end_date: schedule.eventEndDate,
              event_end_time: `${schedule.eventEndTime}:00`,
              ...venue
            },
            services: allServices,
            preparationItems: manifest.physical_items || [],
            throwOnUnavailable: false
          });
      }

      let rentalAvailable = true;
      let rentalResults = [];
      if (rentalItems.length) {
        const snapshot = await loadRentalSnapshot(
          null,
          rentalItems.map(item => item.inventory_id),
          schedule.eventDate,
          schedule.eventEndDate
        );
        rentalResults = rentalItems.map(item => {
          const row = snapshot.get(Number(item.inventory_id));
          const available = Math.max(0, Number(row?.available_quantity || 0));
          const requested = Number(item.qty || 0);
          return {
            item_name: String(row?.item_name || item.item_name || "Rental item"),
            requested_quantity: requested,
            available_quantity: available,
            available: Boolean(row && available >= requested)
          };
        });
        rentalAvailable = rentalResults.every(item => item.available);
      }

      const serviceStatus = allServices.length
        ? serviceScheduling.overall_status || SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY
        : null;
      const serviceCanProceed = !allServices.length || PROCEED_SERVICE_STATUSES.has(serviceStatus);
      const canProceed = serviceCanProceed && rentalAvailable;
      const safeTeams = (serviceScheduling.teams || []).map(customerSafeTeamResult);
      const serviceMessage = serviceStatus === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
        ? safeTeams.find(team => team.status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT)?.message
          || serviceStatusMessage(serviceStatus)
        : serviceStatusMessage(serviceStatus);

      return {
        status: !serviceCanProceed
            ? serviceStatus
            : rentalAvailable
              ? serviceStatus || SERVICE_TEAM_SCHEDULING_STATUS.CLEAR
              : SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
        can_proceed: canProceed,
        informational_only: true,
        final_checkout_rechecks: true,
        whole_date: {
          unavailable: false,
          message: "Ordinary bookings do not reserve the whole event date."
        },
        service_schedule: {
          required: allServices.length > 0,
          status: serviceStatus,
          can_proceed: serviceCanProceed,
          message: allServices.length
            ? serviceMessage
            : "No Service Team schedule is required for this selection.",
          teams: safeTeams
        },
        rental_items: {
          required: rentalItems.length > 0,
          available: rentalAvailable,
          message: rentalItems.length
            ? rentalAvailable
              ? "The selected rental items are available for these dates."
              : "One or more rental items are unavailable for these dates."
            : "No rental items selected.",
          items: rentalResults
        },
        resolved_schedule: {
          event_date: schedule.eventDate,
          event_start_time: schedule.eventStartTime,
          event_end_date: schedule.eventEndDate,
          event_end_time: schedule.eventEndTime
        }
      };
  };
}

module.exports = {
  PROCEED_SERVICE_STATUSES,
  serviceStatusMessage,
  customerConflictMessage,
  customerSafeTeamResult,
  createCustomerFlexibleAvailabilityService
};
