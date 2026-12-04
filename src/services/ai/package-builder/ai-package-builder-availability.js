const {
  SERVICE_TEAM_SCHEDULING_STATUS
} = require("../../booking/service-team-scheduler");

const BUILDER_PROCEED_STATUSES = new Set([
  SERVICE_TEAM_SCHEDULING_STATUS.CLEAR,
  SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
]);

function trustedAiAvailabilityInput(trusted = {}) {
  const uploadedReferences = [];
  const sourceServices = Array.isArray(trusted.structuredServices)
    ? trusted.structuredServices
    : [];
  const structuredServices = sourceServices.map(service => {
    const { _reference_path: referencePath, ...selection } = service;
    if (referencePath) {
      selection.reference_image_index = uploadedReferences.length;
      uploadedReferences.push({ path: referencePath, name: "Custom Package reference" });
    }
    return selection;
  });
  const packageId = Number(trusted.packageId || 0) || null;
  const primaryServices = packageId
    ? structuredServices.filter((_, index) => sourceServices[index]?._package_service)
    : structuredServices;
  const standaloneServices = packageId
    ? structuredServices.filter((_, index) => !sourceServices[index]?._package_service)
    : [];

return {
  packageId,

  eventType:
    trusted.eventType,

  guestCount:
    trusted.guestCount,

  trustedCateringPax:
    Number(trusted.cateringPax) > 0
      ? Number(trusted.cateringPax)
      : null,

  uploadedReferences,
    structuredServices: primaryServices,
    serviceAddons: standaloneServices.map(service => ({ service_id: service.service_id })),
    serviceAddonConfigurations: standaloneServices,
    bookingItems: (trusted.bookingItems || []).filter(item =>
      ["rental", "package_item_addon"].includes(String(item.source_component_kind || ""))
    ),
    eventAddons: [],
    selectedVariants: {},
    physicalReferenceSelections: [],
    eventDate: trusted.eventDate,
    eventStartTime: trusted.eventStartTime,
    eventEndDate: trusted.eventEndDate,
    eventEndTime: trusted.eventEndTime,
    venue: {}
  };
}

function packageAvailabilityError(result = {}) {
  if (result.can_proceed) return null;
  const technical = ["SYSTEM_UNAVAILABLE", "UNABLE_TO_VERIFY"].includes(String(result.status || ""));
  const message = technical
    ? "We couldn't confirm this Custom Package's availability right now. Please try again."
    : !result.service_schedule?.can_proceed
      ? result.service_schedule?.message || "One or more services are unavailable for this schedule."
      : result.rental_items?.message || "One or more rental items are unavailable for these dates.";
  return Object.assign(new Error(message), {
    statusCode: technical ? 503 : 409,
    code: "CUSTOM_PACKAGE_SCHEDULE_UNAVAILABLE"
  });
}

function builderCandidateSchedule(request = {}) {
  return {
    commitment_key: "custom-package-builder-preview",
    event_date: request.eventDate,
    event_end_date: request.eventEndDate || request.eventDate,
    event_start_time: `${request.eventStartTime}:00`,
    event_end_time: `${request.eventEndTime}:00`
  };
}

function packageCandidateFacts(base = {}) {
  const components = Array.isArray(base.included_components)
    ? base.included_components
    : [];
  return {
    services: components
      .filter(component => component.kind === "service" && Number(component.service_id) > 0)
      .map(component => ({ service_id: Number(component.service_id) })),
    rentals: components
      .filter(component => component.kind === "rental" && Number(component.inventory_id) > 0)
      .map(component => ({
        inventory_id: Number(component.inventory_id),
        qty: Math.max(1, Number(component.included_quantity || 1)),
        item_type: "for_rent"
      }))
  };
}

function technicalPreviewError(error) {
  const schedulingStatus = String(error?.scheduling?.overall_status || "").toUpperCase();
  if ([
    SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
    SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
  ].includes(schedulingStatus) || Number(error?.statusCode || 0) >= 500) {
    return {
      available: null,
      verified: false,
      reason: "Availability could not be confirmed right now."
    };
  }
  return null;
}

function verifiedAvailability(available) {
  return {
    available: Boolean(available),
    verified: true
  };
}

function combineAvailabilityChecks(...checks) {
  if (checks.some(check => check?.verified === true && check.available === false)) {
    return verifiedAvailability(false);
  }
  return checks.some(check => check?.verified === false)
    ? technicalPreviewError({ statusCode: 503 })
    : verifiedAvailability(true);
}

async function buildCurrentAiBuilderRequirementAvailability({
  request,
  candidates,
  initialAvailability,
  compatibility,
  serviceTeamReservations,
  previewCustomerFlexibleAvailability,
  resultMetadata = null
} = {}) {
  if (
    typeof serviceTeamReservations?.checkRequiredTeamsReadOnly !== "function" ||
    typeof previewCustomerFlexibleAvailability !== "function"
  ) {
    throw Object.assign(new Error("Availability could not be checked. Please try again."), {
      statusCode: 503,
      code: "CUSTOM_PACKAGE_AVAILABILITY_UNAVAILABLE"
    });
  }

  const requirements = { ...(initialAvailability || {}) };
  const servicesById = new Map((candidates?.services || []).map(item => [Number(item.id), item]));
  const rentalsById = new Map((candidates?.rentals || []).map(item => [Number(item.id), item]));
  const packagesById = new Map((candidates?.basePackages || []).map(item => [Number(item.id), item]));
  const serviceChecks = new Map();
  const rentalChecks = new Map();
  const metadata = resultMetadata || {};
  metadata.availableServiceIds = metadata.availableServiceIds || new Set();
  metadata.availableRentalIds = metadata.availableRentalIds || new Set();
  metadata.availableShopItemIds = metadata.availableShopItemIds || new Set();
  metadata.availablePackageIds = metadata.availablePackageIds || new Set();
  metadata.unverifiedServiceIds = metadata.unverifiedServiceIds || new Set();
  metadata.unverifiedRentalIds = metadata.unverifiedRentalIds || new Set();
  metadata.unverifiedPackageIds = metadata.unverifiedPackageIds || new Set();

  const checkServices = async services => {
    if (!services.length) return verifiedAvailability(true);
    const key = services.map(service => Number(service.service_id)).sort((a, b) => a - b).join(",");
    if (serviceChecks.has(key)) return serviceChecks.get(key);
    try {
      const result = await serviceTeamReservations.checkRequiredTeamsReadOnly({
        candidate: builderCandidateSchedule(request),
        services,
        preparationItems: [],
        throwOnUnavailable: false
      });
      if ([
        SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
      ].includes(String(result?.overall_status || "").toUpperCase())) {
        const unverified = technicalPreviewError({
          scheduling: { overall_status: result.overall_status }
        });
        serviceChecks.set(key, unverified);
        return unverified;
      }
      const availability = verifiedAvailability(
        BUILDER_PROCEED_STATUSES.has(result?.overall_status)
      );
      serviceChecks.set(key, availability);
      return availability;
    } catch (error) {
      const technical = technicalPreviewError(error);
      const availability = technical || verifiedAvailability(false);
      serviceChecks.set(key, availability);
      return availability;
    }
  };

  const checkRentals = async bookingItems => {
    if (!bookingItems.length) return verifiedAvailability(true);
    const key = bookingItems
      .map(item => `${Number(item.inventory_id)}:${Number(item.qty)}`)
      .sort()
      .join(",");
    if (rentalChecks.has(key)) return rentalChecks.get(key);
    try {
      const result = await previewCustomerFlexibleAvailability({
        packageId: null,
        eventType: request.eventType,
        guestCount: request.guestCount,
        structuredServices: [],
        serviceAddons: [],
        bookingItems,
        eventDate: request.eventDate,
        eventEndDate: request.eventEndDate,
        eventStartTime: request.eventStartTime,
        eventEndTime: request.eventEndTime,
        venue: {}
      });
      if ([
        SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
      ].includes(String(result?.status || "").toUpperCase())) {
        const unverified = technicalPreviewError({
          scheduling: { overall_status: result.status }
        });
        rentalChecks.set(key, unverified);
        return unverified;
      }
      const availability = typeof result?.rental_items?.available === "boolean"
        ? verifiedAvailability(result.rental_items.available)
        : technicalPreviewError({ statusCode: 503 });
      rentalChecks.set(key, availability);
      return availability;
    } catch (error) {
      const technical = technicalPreviewError(error);
      const availability = technical || verifiedAvailability(false);
      rentalChecks.set(key, availability);
      return availability;
    }
  };

  for (const requirement of request?.physicalRequirements || []) {
    if (requirements[requirement.key]?.available !== true) {
      requirements[requirement.key] = {
        ...requirements[requirement.key],
        available: false,
        verified: true
      };
      continue;
    }
    const trusted = compatibility.get(requirement.key);
    let directAvailable = false;
    let packageAvailable = false;
    let directUnverified = false;
    let packageUnverified = false;

    for (const id of trusted?.eligibleIds || []) {
      if (requirement.kind === "service") {
        const service = servicesById.get(Number(id));
        if (!service) continue;
        const availability = await checkServices([{ service_id: Number(service.id) }]);
        if (availability.available === true) {
          metadata.availableServiceIds.add(Number(service.id));
          directAvailable = true;
        } else if (availability.verified === false) {
          metadata.unverifiedServiceIds.add(Number(service.id));
          directUnverified = true;
        }
      } else if (requirement.kind === "rental") {
        const rental = rentalsById.get(Number(id));
        if (!rental) continue;
        const availability = await checkRentals([{
          inventory_id: Number(rental.id),
          qty: Math.max(1, Number(requirement.quantity || 1)),
          item_type: "for_rent"
        }]);
        if (availability.available === true) {
          metadata.availableRentalIds.add(Number(rental.id));
          directAvailable = true;
        } else if (availability.verified === false) {
          metadata.unverifiedRentalIds.add(Number(rental.id));
          directUnverified = true;
        }
      } else if (requirement.kind === "shop_item") {
        metadata.availableShopItemIds.add(Number(id));
        directAvailable = true;
      }
    }

    if (request.useBasePackage) {
      for (const packageId of trusted?.packageCoverage?.keys?.() || []) {
        const base = packagesById.get(Number(packageId));
        if (!base) continue;
        const facts = packageCandidateFacts(base);
        const availability = combineAvailabilityChecks(
          await checkServices(facts.services),
          await checkRentals(facts.rentals)
        );
        if (availability.available === true) {
          metadata.availablePackageIds.add(Number(base.id));
          packageAvailable = true;
        } else if (availability.verified === false) {
          metadata.unverifiedPackageIds.add(Number(base.id));
          packageUnverified = true;
        }
      }
    }

    requirements[requirement.key] = directAvailable || packageAvailable
      ? { available: true, verified: true }
      : directUnverified || packageUnverified
        ? {
            available: null,
            verified: false,
            reason: "Availability could not be confirmed right now."
          }
        : {
            available: false,
            verified: true,
            reason: requirement.kind === "service"
              ? `No ${requirement.label} service is available for the selected schedule.`
              : "No matching rental is available for the selected dates."
          };
  }

  return requirements;
}

module.exports = {
  BUILDER_PROCEED_STATUSES,
  trustedAiAvailabilityInput,
  packageAvailabilityError,
  builderCandidateSchedule,
  packageCandidateFacts,
  buildCurrentAiBuilderRequirementAvailability
};
