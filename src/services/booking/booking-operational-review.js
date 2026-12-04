const RISK_LEVELS = Object.freeze([
  "LOW",
  "MODERATE",
  "HIGH",
  "CRITICAL"
]);

const OPERATIONAL_REVIEW_HORIZON_MINUTES = 8 * 60;
const TIGHT_TRANSITION_MIN_MINUTES = 2 * 60;
const TIGHT_TRANSITION_MAX_MINUTES = 3 * 60;

const PUBLIC_ROUTE_FAILURE_REASONS = new Set([
  "verified_venue_coordinates_unavailable",
  "booking_routing_schema_unavailable",
  "invalid_shop_coordinates",
  "invalid_coordinates",
  "invalid_venue_coordinates",
  "routing_provider_unavailable",
  "routing_service_unavailable",
  "fetch_unavailable",
  "missing_api_key",
  "provider_unavailable",
  "provider_http_error",
  "provider_timeout",
  "route_or_location_unavailable",
  "malformed_provider_response"
]);

function finiteMinutes(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? Math.ceil(number)
    : null;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0
    ? number
    : null;
}

function operationalTransitionWithinHorizon(transition = null) {
  const gap = Number(transition?.timeline?.actual_gap_minutes);
  return Number.isFinite(gap) &&
    gap <= OPERATIONAL_REVIEW_HORIZON_MINUTES;
}

function isTightOperationalTransitionGap(value) {
  const gap = Number(value);
  return Number.isFinite(gap) &&
    gap >= TIGHT_TRANSITION_MIN_MINUTES &&
    gap <= TIGHT_TRANSITION_MAX_MINUTES;
}

function publicRouteFailureReason(result = {}) {
  const reason = String(result?.reason || result?.route?.reason || "")
    .trim()
    .toLowerCase();
  return PUBLIC_ROUTE_FAILURE_REASONS.has(reason)
    ? reason
    : "route_or_location_unavailable";
}

function publicAdministrativeLocation(value = {}) {
  return {
    barangay: String(value.venue_barangay || "").slice(0, 120) || null,
    city: String(value.venue_city || "").slice(0, 120) || null,
    province: String(value.venue_province || "").slice(0, 120) || null
  };
}

function publicRouteEvidence(result = null) {
  const route = result?.route;
  const durationSeconds = route?.duration_seconds;
  const hasVerifiedDuration = durationSeconds !== null &&
    durationSeconds !== undefined &&
    String(durationSeconds).trim() !== "" &&
    Number.isFinite(Number(durationSeconds)) &&
    Number(durationSeconds) >= 0;
  if (
    result?.status === "verified" &&
    route?.status === "verified" &&
    hasVerifiedDuration
  ) {
    return {
      travel_status: "available",
      estimated_travel_minutes: finiteMinutes(
        Number(durationSeconds) / 60
      ),
      duration_seconds: Number(durationSeconds),
      distance_meters: Number.isFinite(Number(route.distance_meters))
        ? Number(route.distance_meters)
        : null,
      provider: String(route.provider || "openrouteservice").slice(0, 80),
      reason: null
    };
  }

  return {
    travel_status: "unavailable",
    estimated_travel_minutes: null,
    duration_seconds: null,
    distance_meters: Number.isFinite(Number(route?.distance_meters)) &&
      Number(route?.distance_meters) >= 0
      ? Number(route.distance_meters)
      : null,
    provider: null,
    reason: publicRouteFailureReason(result)
  };
}

function serviceRecommendations(teamCode, { alternateLaneAvailable = false } = {}) {
  const code = String(teamCode || "").toUpperCase();
  const shared = [
    {
      title: "Confirm venue access before departure",
      reason: "Early access and loading details reduce avoidable delay during the transition."
    },
    {
      title: "Prepare a booking-specific loading checklist",
      reason: "A checked loading order keeps the transition focused on the materials needed next."
    }
  ];

  const byTeam = {
    CATERING: [
      {
        title: "Pre-stage the next Catering booking",
        reason: "Separate serving equipment, containers, and tools by Booking before the earlier event finishes."
      },
      {
        title: "Prepare the Catering loading sequence",
        reason: "Follow the configured Catering preparation plan so the order is ready for packing and loading before departure."
      }
    ],
    PHOTO_VIDEO: [
      {
        title: "Pre-pack the next Photo & Video kit",
        reason: "Separate the next Booking's confirmed equipment and event notes before the transition begins."
      },
      {
        title: "Review the next event program early",
        reason: "Prepared shot and program information reduces work that would otherwise consume transition time."
      }
    ],
    HOST_EMCEE: [
      {
        title: "Prepare scripts and cue information early",
        reason: "Review confirmed names, program details, and event notes before the preceding commitment ends."
      },
      {
        title: "Coordinate the venue contact in advance",
        reason: "Confirmed access and program contacts reduce avoidable handoff delays."
      }
    ],
    ENTERTAINMENT: [
      {
        title: "Pre-stage confirmed performance materials",
        reason: "Separate props, costumes, sound requirements, and equipment by Booking when those items are present."
      },
      {
        title: "Organize the performance loading order",
        reason: "Loading the next event's confirmed requirements together shortens the transition."
      }
    ]
  };

  const actions = [...(byTeam[code] || shared), ...shared];
  if (alternateLaneAvailable) {
    actions.push({
      title: "Consider another available team lane",
      reason: "Trusted capacity evidence shows another anonymous lane may be available; Staff must still coordinate it manually."
    });
  }

  actions.push({
    title: "Treat a later event start as a fallback",
    reason: "Only discuss a time change if preparation, access, loading, or another available lane cannot provide enough margin."
  });

  return actions.slice(0, 5);
}

function riskFromEvidence({ hardStatus, marginMinutes, travelStatus }) {
  if (String(hardStatus || "").toUpperCase() === "CONFLICT") return "CRITICAL";
  if (marginMinutes !== null && marginMinutes < 0) return "HIGH";
  if (marginMinutes !== null && marginMinutes <= 15) return "HIGH";
  if (marginMinutes !== null && marginMinutes <= 30) return "MODERATE";
  // Missing route evidence is advisory only. It cannot increase the
  // authoritative Service Team scheduling severity.
  if (travelStatus !== "available") return "LOW";
  return "LOW";
}

function scheduleReviewClassification(schedule = {}, operationalReview = null) {
  const status = String(
    schedule.overall_status ||
    operationalReview?.normal_booking_result ||
    "UNABLE_TO_VERIFY"
  ).trim().toUpperCase();
  const transitions = Array.isArray(operationalReview?.transitions)
    ? operationalReview.transitions
    : [];
  const travelUnavailable = transitions.some(
    transition => String(transition?.travel_status || "").toLowerCase() !== "available"
  );
  const tightTransition = transitions.some(
    transition => transition?.tight_transition === true ||
      isTightOperationalTransitionGap(transition?.available_gap_minutes)
  );
  const advisoryType = tightTransition
    ? "TIGHT_TRANSITION"
    : travelUnavailable
      ? "TRAVEL_UNAVAILABLE"
      : null;

  if (status === "CONFLICT") {
    return Object.freeze({
      schedule_status: status,
      review_kind: "booking_conflict",
      conflict_detected: true,
      needs_review: true,
      counts_as_conflict: true,
      advisory_type: advisoryType,
      advisory_severity: advisoryType ? "INFORMATIONAL" : null
    });
  }

  if (status === "PREPARATION_REQUIRED") {
    return Object.freeze({
      schedule_status: status,
      review_kind: "schedule_review",
      conflict_detected: false,
      needs_review: true,
      counts_as_conflict: false,
      advisory_type: advisoryType,
      advisory_severity: advisoryType ? "INFORMATIONAL" : null
    });
  }

  if (["UNABLE_TO_VERIFY", "SYSTEM_UNAVAILABLE"].includes(status)) {
    return Object.freeze({
      schedule_status: status,
      review_kind: "schedule_review",
      conflict_detected: false,
      needs_review: true,
      counts_as_conflict: false,
      advisory_type: null,
      advisory_severity: null
    });
  }

  return Object.freeze({
    schedule_status: status === "CLEAR" ? "CLEAR" : status,
    review_kind: tightTransition || travelUnavailable ? "operational_advisory" : "no_issue",
    conflict_detected: false,
    needs_review: false,
    counts_as_conflict: false,
    advisory_type: advisoryType,
    advisory_severity: advisoryType ? "INFORMATIONAL" : null
  });
}

function requirementsForReference(reference = {}, serviceFactsByBooking = new Map()) {
  const bookingId = positiveInteger(reference.booking_id);
  const teamId = positiveInteger(reference.service_team_id);
  return (serviceFactsByBooking.get(bookingId) || [])
    .filter(service => !teamId || Number(service.service_team_id) === teamId)
    .map(service => ({
      service_id: positiveInteger(service.service_id),
      service_name: String(service.service_name || "Service").slice(0, 160),
      category: String(service.category || "Service").slice(0, 120),
      preparation_minutes: finiteMinutes(service.preparation_minutes),
      setup_minutes: finiteMinutes(service.setup_minutes)
    }));
}

function operationalRequirement(requirements = [], inbound, outbound) {
  const complete = requirements.filter(item =>
    item.preparation_minutes !== null && item.setup_minutes !== null
  );
  const preparationMinutes = complete.length
    ? Math.max(...complete.map(item => item.preparation_minutes))
    : null;
  const setupMinutes = complete.length
    ? Math.max(...complete.map(item => item.setup_minutes))
    : null;
  const inboundMinutes = inbound.estimated_travel_minutes;
  const outboundMinutes = outbound.estimated_travel_minutes;
  const allKnown = [preparationMinutes, setupMinutes, inboundMinutes, outboundMinutes]
    .every(value => value !== null);

  return {
    preparation_minutes: preparationMinutes,
    setup_minutes: setupMinutes,
    estimated_travel_minutes: inboundMinutes === null || outboundMinutes === null
      ? null
      : inboundMinutes + outboundMinutes,
    estimated_operational_requirement_minutes: allKnown
      ? preparationMinutes + setupMinutes + inboundMinutes + outboundMinutes
      : null
  };
}

function buildOperationalReview({
  schedule = {},
  bookingRowsById = new Map(),
  serviceFactsByBooking = new Map(),
  rentalFactsByBooking = new Map(),
  routesByBooking = new Map()
} = {}) {
  const bookingId = positiveInteger(schedule.booking?.booking_id);
  const booking = bookingRowsById.get(bookingId) || schedule.booking || {};
  const references = [];
  const transitions = [];
  const seen = new Set();

  for (const team of Array.isArray(schedule.teams) ? schedule.teams : []) {
    const teamId = positiveInteger(team.service_team_id);
    const teamCode = String(team.team_code || "").toUpperCase();
    const adjacent = [
      ["previous", team.previous_booking, team.previous_transition, team.previous_booking, booking],
      ["next", team.next_booking, team.next_transition, booking, team.next_booking]
    ];

    for (const [relation, related, transition, fromBooking, toBooking] of adjacent) {
      const relatedId = positiveInteger(related?.booking_id);
      if (
        !relatedId ||
        !transition ||
        !operationalTransitionWithinHorizon(transition)
      ) continue;
      const key = `${teamId}:${relation}:${relatedId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const relatedRow = bookingRowsById.get(relatedId) || related;
      const fromId = positiveInteger(fromBooking?.booking_id) || bookingId;
      const toId = positiveInteger(toBooking?.booking_id) || bookingId;
      const inbound = publicRouteEvidence(routesByBooking.get(fromId)?.venue_to_partyshop);
      const outbound = publicRouteEvidence(routesByBooking.get(toId)?.partyshop_to_venue);
      const targetRequirements = relation === "previous"
        ? (Array.isArray(team.service_requirements) ? team.service_requirements : [])
        : requirementsForReference({ booking_id: relatedId, service_team_id: teamId }, serviceFactsByBooking);
      const requirements = targetRequirements.map(item => ({
        service_id: positiveInteger(item.service_id),
        service_name: String(item.service_name || "Service").slice(0, 160),
        category: String(item.category || "Service").slice(0, 120),
        preparation_minutes: finiteMinutes(item.preparation_minutes),
        setup_minutes: finiteMinutes(item.setup_minutes)
      }));
      const requirement = operationalRequirement(requirements, inbound, outbound);
      const availableGap = finiteMinutes(transition.timeline?.actual_gap_minutes);
      const configuredGap = finiteMinutes(
        transition.timeline?.minimum_buffer_minutes ?? team.minimum_buffer_minutes
      );
      const margin = availableGap !== null && requirement.estimated_operational_requirement_minutes !== null
        ? availableGap - requirement.estimated_operational_requirement_minutes
        : null;
      const baseTurnaroundMargin = availableGap !== null && configuredGap !== null
        ? availableGap - configuredGap
        : null;
      const travelStatus = inbound.travel_status === "available" && outbound.travel_status === "available"
        ? "available"
        : "unavailable";
      const tightTransition = isTightOperationalTransitionGap(availableGap);
      const riskLevel = riskFromEvidence({
        hardStatus: transition.status,
        marginMinutes: margin,
        travelStatus
      });

      const relevantServices = requirementsForReference(
        { booking_id: relatedId, service_team_id: teamId },
        serviceFactsByBooking
      );
      const relevantItems = (rentalFactsByBooking.get(relatedId) || []).map(item => ({
        inventory_id: positiveInteger(item.inventory_id),
        item_name: String(item.item_name || "Rental item").slice(0, 160),
        quantity: finiteMinutes(item.quantity ?? item.qty) || 0
      }));

      references.push({
        booking_id: relatedId,
        booking_code: relatedRow.booking_code || related.booking_code || null,
        relation,
        relation_label: `${relation === "previous" ? "Previous" : "Next"} Booking using ${team.team_name || teamCode}`,
        service_team_id: teamId,
        team_code: teamCode,
        team_name: team.team_name || teamCode,
        event_start_at: related.event_start_at || null,
        event_end_at: related.event_end_at || null,
        relevant_services: relevantServices,
        relevant_items: relevantItems,
        administrative_location: publicAdministrativeLocation(relatedRow),
        transition_gap_minutes: availableGap
      });

      transitions.push({
        relation,
        related_booking_id: relatedId,
        related_booking_code: relatedRow.booking_code || related.booking_code || null,
        inbound_booking_id: fromId,
        outbound_booking_id: toId,
        service_team_id: teamId,
        team_code: teamCode,
        team_name: team.team_name || teamCode,
        normal_booking_result: String(transition.status || team.status || "UNABLE_TO_VERIFY").toUpperCase(),
        configured_booking_gap_minutes: configuredGap,
        available_gap_minutes: availableGap,
        tight_transition: tightTransition,
        advisory_type: tightTransition ? "TIGHT_TRANSITION" : null,
        advisory_reason: tightTransition
          ? "Tight transition between consecutive Service Team bookings."
          : null,
        ...requirement,
        travel_status: travelStatus,
        inbound_route: inbound,
        outbound_route: outbound,
        estimated_margin_minutes: margin,
        base_turnaround_margin: baseTurnaroundMargin,
        operational_margin: margin,
        risk_level: riskLevel,
        service_requirements: requirements,
        recommended_actions: serviceRecommendations(teamCode, {
          alternateLaneAvailable: Number(team.available_team_count || 0) > 1
        })
      });
    }
  }

  const riskLevel = transitions.reduce((current, item) =>
    RISK_LEVELS.indexOf(item.risk_level) > RISK_LEVELS.indexOf(current)
      ? item.risk_level
      : current,
  "LOW");
  const affectedResources = [...new Set(transitions.map(item => item.team_code).filter(Boolean))];
  const recommendedActions = [];
  const seenActions = new Set();
  for (const action of transitions.flatMap(item => item.recommended_actions)) {
    const key = action.title.toLowerCase();
    if (seenActions.has(key)) continue;
    seenActions.add(key);
    recommendedActions.push({ priority: recommendedActions.length + 1, ...action });
    if (recommendedActions.length >= 5) break;
  }

  const relevantServices = [...serviceFactsByBooking.entries()].flatMap(
    ([factBookingId, services]) => (Array.isArray(services) ? services : []).map(service => ({
      booking_id: positiveInteger(factBookingId),
      service_id: positiveInteger(service.service_id),
      service_team_id: positiveInteger(service.service_team_id),
      preparation_minutes: finiteMinutes(service.preparation_minutes),
      setup_minutes: finiteMinutes(service.setup_minutes)
    }))
  );
  const relevantInventory = [...rentalFactsByBooking.entries()].flatMap(
    ([factBookingId, items]) => (Array.isArray(items) ? items : []).map(item => ({
      booking_id: positiveInteger(factBookingId),
      inventory_id: positiveInteger(item.inventory_id),
      quantity: finiteMinutes(item.quantity ?? item.qty) || 0
    }))
  );

  const normalBookingResult = String(
    schedule.overall_status || "UNABLE_TO_VERIFY"
  ).toUpperCase();
  const classification = scheduleReviewClassification(
    schedule,
    { normal_booking_result: normalBookingResult, transitions }
  );

  return {
    advisory: true,
    booking_authority: "normal_booking_system",
    normal_booking_result: normalBookingResult,
    ...classification,
    risk_level: riskLevel,
    affected_resources: affectedResources,
    primary_issue: transitions.length
      ? (transitions.some(item => item.tight_transition)
          ? "Tight transition between consecutive Service Team bookings."
          : transitions.some(item => item.travel_status === "unavailable")
          ? normalBookingResult === "CLEAR"
            ? "Service Team scheduling is clear. Travel-time information could not be estimated for this venue. Availability is based on the configured Service Team schedule."
            : "Travel assessment unavailable for at least one shared-team transition."
          : `${transitions[0].team_name} transition requires operational review.`)
      : "No adjacent shared-team Booking requires operational review.",
    booking_under_review: {
      booking_id: bookingId,
      booking_code: booking.booking_code || schedule.booking?.booking_code || null,
      event_type: String(booking.event_type || "").slice(0, 120) || null,
      event_date: booking.event_date || schedule.booking?.event_date || null,
      event_start_time: booking.event_start_time || schedule.booking?.event_start_time || null,
      event_end_date: booking.event_end_date || schedule.booking?.event_end_date || null,
      event_end_time: booking.event_end_time || schedule.booking?.event_end_time || null,
      required_service_teams: (Array.isArray(schedule.teams) ? schedule.teams : []).map(team => ({
        service_team_id: positiveInteger(team.service_team_id),
        team_code: String(team.team_code || "").toUpperCase() || null,
        team_name: String(team.team_name || "Service Team").slice(0, 160)
      })),
      administrative_location: publicAdministrativeLocation(booking)
    },
    relevant_services: relevantServices,
    relevant_inventory: relevantInventory,
    related_booking_references: references,
    transitions,
    recommended_actions: recommendedActions,
    time_efficiency_plan: [
      {
        stage: "before_previous_booking_ends",
        label: "Before Previous Booking Ends",
        actions: recommendedActions.slice(0, 2).map(item => item.title)
      },
      {
        stage: "transition",
        label: "Transition",
        actions: ["Load the pre-staged Booking materials in checklist order.", "Use verified routing evidence when available; otherwise confirm the route manually."]
      },
      {
        stage: "arrival_setup",
        label: "Arrival / Setup",
        actions: ["Prioritize the configured setup requirements.", "Complete final readiness checks before service begins."]
      }
    ],
    checklist: [
      { category: "Preparation", items: ["Booking materials staged", "Service-specific requirements reviewed"] },
      { category: "Team / Capacity", items: ["Assigned team lane confirmed", "Alternate lane considered only when trusted capacity supports it"] },
      { category: "Equipment / Items", items: ["Items separated by Booking", "Loading order prepared"] },
      { category: "Venue / Travel", items: ["Venue access confirmed", travelStatusForTransitions(transitions)] },
      { category: "Setup", items: ["Setup sequence reviewed", "Priority requirements identified"] }
    ]
  };
}

function travelStatusForTransitions(transitions = []) {
  return transitions.length && transitions.every(item => item.travel_status === "available")
    ? "Route assessment reviewed"
    : "Travel assessment unavailable; route must be confirmed manually";
}

module.exports = {
  RISK_LEVELS,
  OPERATIONAL_REVIEW_HORIZON_MINUTES,
  TIGHT_TRANSITION_MIN_MINUTES,
  TIGHT_TRANSITION_MAX_MINUTES,
  finiteMinutes,
  operationalTransitionWithinHorizon,
  isTightOperationalTransitionGap,
  publicRouteFailureReason,
  publicAdministrativeLocation,
  publicRouteEvidence,
  serviceRecommendations,
  riskFromEvidence,
  scheduleReviewClassification,
  operationalRequirement,
  buildOperationalReview
};
