const { dbQuery } = require("../../database/query");

const {
  loadServiceTeamSchedulingEvidence,
  loadCandidateBooking,
  loadServiceFacts,
  loadPreparationRentals,
  selectionTeamSnapshot,
  trustedTiming
} = require("./service-team-scheduling-evidence");

const {
  BOOKING_ROUTE_DIRECTIONS,
  loadStoredBookingVenueRoute
} = require("./booking-venue-routing");

const {
  buildOperationalReview,
  operationalTransitionWithinHorizon
} = require("./booking-operational-review");

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function relatedBookingIds(schedule = {}) {
  return [...new Set(
    (Array.isArray(schedule.teams) ? schedule.teams : [])
      .flatMap(team => [
        operationalTransitionWithinHorizon(team?.previous_transition)
          ? positiveInteger(team?.previous_booking?.booking_id)
          : null,
        operationalTransitionWithinHorizon(team?.next_transition)
          ? positiveInteger(team?.next_booking?.booking_id)
          : null
      ])
      .filter(Boolean)
  )];
}

function operationalRouteRequirements(schedule = {}) {
  const bookingId = positiveInteger(schedule?.booking?.booking_id);
  const requirements = new Map();
  const requireRoute = (idValue, direction) => {
    const id = positiveInteger(idValue);
    if (!id) return;
    if (!requirements.has(id)) requirements.set(id, new Set());
    requirements.get(id).add(direction);
  };

  for (const team of Array.isArray(schedule.teams) ? schedule.teams : []) {
    if (operationalTransitionWithinHorizon(team?.previous_transition)) {
      requireRoute(
        team?.previous_booking?.booking_id,
        BOOKING_ROUTE_DIRECTIONS.VENUE_TO_PARTYSHOP
      );
      requireRoute(bookingId, BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE);
    }
    if (operationalTransitionWithinHorizon(team?.next_transition)) {
      requireRoute(bookingId, BOOKING_ROUTE_DIRECTIONS.VENUE_TO_PARTYSHOP);
      requireRoute(
        team?.next_booking?.booking_id,
        BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE
      );
    }
  }

  return requirements;
}

const SAFE_TRAVEL_DIAGNOSTIC_REASONS = new Set([
  "geocoding_provider_unavailable",
  "geocoding_service_unavailable",
  "no_verified_geocode",
  "incomplete_psgc_location_identity",
  "psgc_directory_unavailable",
  "invalid_psgc_location_hierarchy",
  "psgc_location_names_do_not_match_codes",
  "insufficient_location_information",
  "inconsistent_or_unresolved_location",
  "wrong_country",
  "unsupported_layer",
  "province_mismatch",
  "city_mismatch",
  "barangay_mismatch",
  "invalid_coordinate",
  "osm_barangay_geocoding_unavailable",
  "venue_changed_during_analysis",
  "verified_venue_coordinates_unavailable",
  "invalid_shop_coordinates",
  "invalid_coordinates",
  "invalid_venue_coordinates",
  "routing_provider_unavailable",
  "routing_service_unavailable",
  "booking_routing_schema_unavailable",
  "fetch_unavailable",
  "provider_unavailable",
  "provider_http_error",
  "provider_timeout",
  "route_or_location_unavailable",
  "malformed_provider_response"
]);

function safeTravelDiagnosticReason(result = {}) {
  const route = result?.route;
  const hasDuration = route?.duration_seconds !== null &&
    route?.duration_seconds !== undefined &&
    String(route.duration_seconds).trim() !== "" &&
    Number.isFinite(Number(route.duration_seconds)) &&
    Number(route.duration_seconds) >= 0;
  if (result?.status === "verified" && route?.status === "verified" && !hasDuration) {
    return "malformed_provider_response";
  }
  const reason = String(result?.reason || route?.reason || "").trim().toLowerCase();
  return SAFE_TRAVEL_DIAGNOSTIC_REASONS.has(reason)
    ? reason
    : "route_or_location_unavailable";
}

function hasVerifiedTravelRoute(result = {}) {
  const duration = result?.route?.duration_seconds;
  return result?.status === "verified" &&
    result?.route?.status === "verified" &&
    duration !== null &&
    duration !== undefined &&
    String(duration).trim() !== "" &&
    Number.isFinite(Number(duration)) &&
    Number(duration) >= 0;
}

function logTravelUnavailable({ bookingId, direction, result } = {}) {
  if (
    process.env.NODE_ENV === "production" ||
    hasVerifiedTravelRoute(result)
  ) return;
  console.warn("Travel unavailable:", {
    booking_id: positiveInteger(bookingId),
    direction: String(direction || "").slice(0, 40) || null,
    reason: safeTravelDiagnosticReason(result)
  });
}

function operationalServiceFacts(serviceRows = []) {
  const facts = new Map();
  for (const service of serviceRows) {
    const bookingId = positiveInteger(service.booking_id);
    const team = selectionTeamSnapshot(service);
    if (!bookingId || !team) continue;
    const timing = trustedTiming(service);
    if (!facts.has(bookingId)) facts.set(bookingId, []);
    facts.get(bookingId).push({
      service_id: positiveInteger(service.service_id),
      service_team_id: team.service_team_id,
      team_code: team.team_code,
      service_name: service.service_name_snapshot || "Service",
      category: service.category_snapshot || "Service",
      preparation_minutes: timing?.preparation_minutes ?? null,
      setup_minutes: timing?.setup_minutes ?? null
    });
  }
  return facts;
}

function routesFromAdvisoryAnalyses(analyses = []) {
  const routes = new Map();
  for (const analysis of Array.isArray(analyses) ? analyses : []) {
    const bookingId = positiveInteger(analysis?.booking_id);
    if (!bookingId) continue;
    const wrap = route => route?.status === "verified"
      ? { status: "verified", reason: null, route }
      : {
          status: route?.status === "needs_review" ? "needs_review" : "unavailable",
          reason: route?.reason || analysis?.reason || "routing_unavailable",
          route: null
        };
    routes.set(bookingId, {
      partyshop_to_venue: wrap(analysis?.routes?.partyshop_to_venue),
      venue_to_partyshop: wrap(analysis?.routes?.venue_to_partyshop)
    });
  }
  return routes;
}

function createBookingOperationalReviewEvidenceService({
  query = dbQuery,
  loadSchedule = loadServiceTeamSchedulingEvidence,
  loadRoute = loadStoredBookingVenueRoute,
  routingService = null
} = {}) {
  return async function loadBookingOperationalReviewEvidence(
    bookingIdValue,
    {
      allowStoredRouting = true,
      advisoryVenueAnalyses = []
    } = {}
  ) {
    const bookingId = positiveInteger(bookingIdValue);
    if (!bookingId) {
      throw Object.assign(new Error("A valid Booking ID is required."), { statusCode: 400 });
    }

    const schedule = await loadSchedule(bookingId);
    if (!schedule?.booking || !Array.isArray(schedule.teams) || !schedule.teams.length) {
      return schedule;
    }

    try {
      const relatedIds = relatedBookingIds(schedule);
      const allIds = [...new Set([bookingId, ...relatedIds])];
      const [bookingRows, serviceRows, rentalEntries] = await Promise.all([
        Promise.all(allIds.map(id => loadCandidateBooking(id, query))),
        loadServiceFacts(allIds, query),
        Promise.all(allIds.map(async id => [id, await loadPreparationRentals(id, query)]))
      ]);

      const bookingRowsById = new Map(
        bookingRows.map(row => [positiveInteger(row.id), row]).filter(([id]) => id)
      );
      const rentalFactsByBooking = new Map(rentalEntries);
      const routesByBooking = routesFromAdvisoryAnalyses(advisoryVenueAnalyses);
      const routeRequirements = operationalRouteRequirements(schedule);

      if (allowStoredRouting) {
        await Promise.all([...routeRequirements].flatMap(([id, directions]) =>
          [...directions].map(async direction => {
            const existing = routesByBooking.get(id)?.[direction];
            if (existing) return;
            const result = await Promise.resolve()
              .then(() => loadRoute(id, direction, { query, routingService }))
              .catch(() => ({
                status: "unavailable",
                reason: "route_or_location_unavailable",
                route: null
              }));
            routesByBooking.set(id, {
              ...(routesByBooking.get(id) || {}),
              [direction]: result
            });
          })
        ));
      }

      for (const [id, directions] of routeRequirements) {
        for (const direction of directions) {
          logTravelUnavailable({
            bookingId: id,
            direction,
            result: routesByBooking.get(id)?.[direction]
          });
        }
      }

      return {
        ...schedule,
        operational_review: buildOperationalReview({
          schedule,
          bookingRowsById,
          serviceFactsByBooking: operationalServiceFacts(serviceRows),
          rentalFactsByBooking,
          routesByBooking
        })
      };
    } catch (_error) {
      return {
        ...schedule,
        operational_review: buildOperationalReview({ schedule }),
        advisory_status: "unavailable",
        advisory_reason: "operational_evidence_unavailable"
      };
    }
  };
}

const loadBookingOperationalReviewEvidence =
  createBookingOperationalReviewEvidenceService();

module.exports = {
  relatedBookingIds,
  operationalRouteRequirements,
  safeTravelDiagnosticReason,
  hasVerifiedTravelRoute,
  logTravelUnavailable,
  operationalServiceFacts,
  routesFromAdvisoryAnalyses,
  createBookingOperationalReviewEvidenceService,
  loadBookingOperationalReviewEvidence
};
