const {
  normalizeDateOnly,
  normalizeTimeOnly
} = require("../../utils/shared/date-time");

const BUSINESS_OFFSET = "+08:00";

const CONFLICT_TYPES = Object.freeze([
  "preparation_timing_conflict",
  "travel_setup_timing_conflict",
  "operational_turnaround_conflict",
  "compound_booking_conflict"
]);

function explicitNonNegativeInteger(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (
    typeof value === "string" &&
    !value.trim()
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isInteger(number) &&
    number >= 0
    ? number
    : null;
}

function localDateTime(
  dateValue,
  timeValue
) {
  const date =
    normalizeDateOnly(dateValue);

  const time =
    normalizeTimeOnly(timeValue);

  if (!date || !time) {
    return null;
  }

  const parsed =
    new Date(
      `${date}T${time}:00${BUSINESS_OFFSET}`
    );

  return Number.isNaN(parsed.getTime())
    ? null
    : parsed;
}

function businessIso(date) {
  if (
    !(date instanceof Date) ||
    Number.isNaN(date.getTime())
  ) {
    return null;
  }

  const local =
    new Date(
      date.getTime() +
      8 * 60 * 60 * 1000
    );

  return (
    `${local
      .toISOString()
      .slice(0, 19)}${BUSINESS_OFFSET}`
  );
}

function shiftMinutes(
  date,
  minutes
) {
  return new Date(
    date.getTime() +
    minutes * 60000
  );
}

function verifiedRoute(route) {
  if (
    String(
      route?.status || ""
    ).toLowerCase() !== "verified"
  ) {
    return null;
  }

  const durationSeconds =
    Number(
      route?.duration_seconds
    );

  const distanceMeters = Number(route?.distance_meters);
  const travelMinutes = Math.ceil(durationSeconds / 60);

  if (
    route?.duration_seconds === null ||
    route?.duration_seconds === undefined ||
    String(route.duration_seconds).trim() === "" ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds < 0 ||
    !Number.isInteger(travelMinutes) ||
    travelMinutes < 0
  ) {
    return null;
  }

  return {
    status: "verified",

    duration_seconds:
      durationSeconds,

    distance_meters:
      Number.isFinite(distanceMeters) && distanceMeters >= 0
        ? distanceMeters
        : null,

    travel_minutes:
      travelMinutes,

    estimated_travel_minutes:
      travelMinutes,

    travel_status:
      "available",

    travel_time_basis:
      "ors_route_duration",

    distance_km:
      Number.isFinite(distanceMeters) && distanceMeters >= 0
        ? Math.round((distanceMeters / 1000) * 10) / 10
        : null,

    provider:
      String(
        route?.provider ||
        "routing_provider"
      ).slice(0, 80)
  };
}

function unavailableRoute(route = {}) {
  const distanceMeters = Number(route?.distance_meters);
  return {
    status: String(route?.status || "unavailable").toLowerCase() === "needs_review"
      ? "needs_review"
      : "unavailable",
    reason: String(route?.reason || "routing_unavailable").slice(0, 120),
    travel_status: "unavailable",
    estimated_travel_minutes: null,
    travel_minutes: null,
    duration_seconds: null,
    distance_meters: Number.isFinite(distanceMeters) && distanceMeters >= 0
      ? distanceMeters
      : null,
    distance_km: Number.isFinite(distanceMeters) && distanceMeters >= 0
      ? Math.round((distanceMeters / 1000) * 10) / 10
      : null,
    travel_time_basis: null,
    provider: null
  };
}

function bookingSummary(
  booking = {}
) {
  return {
    id:
      Number(booking.id) ||
      null,

    booking_code:
      String(
        booking.booking_code || ""
      ).slice(0, 64) ||
      null,

    event_date:
      normalizeDateOnly(
        booking.event_date
      ) || null,

    event_start_time:
      normalizeTimeOnly(
        booking.event_start_time
      ) || null,

    event_end_date:
      normalizeDateOnly(
        booking.event_end_date ||
        booking.event_date
      ) || null,

    event_end_time:
      normalizeTimeOnly(
        booking.event_end_time
      ) || null
  };
}

function needsReview(
  reason,
  previousBooking,
  targetBooking,
  routes = {}
) {
  return {
    state: "needs_review",

    conflict_detected: false,

    needs_review: true,

    conflict_type: null,

    review_reason:
      String(
        reason ||
        "Operational timing requires review."
      ).slice(0, 240),

    affected_booking:
      bookingSummary(
        targetBooking
      ),

    previous_booking:
      bookingSummary(
        previousBooking
      ),

    routes,

    service_requirements: [],

    driving_service: null,

    timeline: null,

    shortfall_minutes: null,

    available_margin_minutes: null,

    contributing_factors: []
  };
}

function normalizeServiceTiming(
  service,
  eventStart,
  outboundTravelMinutes
) {
  const serviceId =
    Number(
      service?.service_id
    );

  const preparation =
    explicitNonNegativeInteger(
      service?.preparation_minutes
    );

  const setup =
    explicitNonNegativeInteger(
      service?.setup_minutes
    );

  const confidence =
    String(
      service?.confidence ||
      service?.timing_confidence ||
      ""
    )
      .trim()
      .toLowerCase();

  if (
    !Number.isInteger(serviceId) ||
    serviceId <= 0
  ) {
    return {
      error:
        "A booked Service has an invalid trusted identity."
    };
  }

  if (
    preparation === null ||
    setup === null ||
    service?.fingerprint_valid === false
  ) {
    return {
      error:
        `A current timing estimate is unavailable for Service ${serviceId}.`
    };
  }

  if (
    ![
      "high",
      "medium",
      "low"
    ].includes(confidence)
  ) {
    return {
      error:
        `Timing confidence is unavailable for Service ${serviceId}.`
    };
  }

  /*
   * Low-confidence AI timing must never
   * produce a definitive "No Conflict".
   */
  if (confidence === "low") {
    return {
      error:
        `The timing estimate for Service ${serviceId} needs review.`
    };
  }

  /*
   * Event start
   * - on-site setup
   * - PartyShop -> venue travel
   * = required departure
   */
  const requiredDeparture =
    shiftMinutes(
      eventStart,
      -(
        setup +
        outboundTravelMinutes
      )
    );

  /*
   * Required departure
   * - preparation
   * = required operational start
   */
  const requiredOperationalStart =
    shiftMinutes(
      requiredDeparture,
      -preparation
    );

  return {
    service_id:
      serviceId,

    service_name:
      String(
        service.service_name ||
        `Service ${serviceId}`
      ).slice(0, 120),

    category:
      String(
        service.category ||
        "Service"
      ).slice(0, 120),

    preparation_minutes:
      preparation,

    setup_minutes:
      setup,

    confidence,

    timing_source:
      String(
        service.timing_source ||
        "ai_estimate"
      ).slice(0, 40),

    timing_reason:
      String(
        service.reason ||
        service.timing_reason ||
        ""
      ).slice(0, 700) ||
      null,

    timing_estimated_at:
      service.timing_estimated_at ||
      null,

    required_departure_at:
      businessIso(
        requiredDeparture
      ),

    required_operational_start_at:
      businessIso(
        requiredOperationalStart
      ),

    _requiredDeparture:
      requiredDeparture,

    _requiredOperationalStart:
      requiredOperationalStart
  };
}

function calculateOperationalConflict({
  previousBooking,
  targetBooking,

  previousVenueToPartyShopRoute,
  partyShopToTargetVenueRoute,

  serviceTimings = [],

  /*
   * NULL means PartyShop has no configured
   * minimum-turnaround policy.
   *
   * Do NOT invent a buffer.
   */
  minimumTurnaroundMinutes = null
} = {}) {
  const previousEnd =
    localDateTime(
      previousBooking?.event_end_date ||
        previousBooking?.event_date,

      previousBooking?.event_end_time
    );

  const targetStart =
    localDateTime(
      targetBooking?.event_date,
      targetBooking?.event_start_time
    );

  if (
    !previousEnd ||
    !targetStart
  ) {
    return needsReview(
      "Complete previous-event end time and target-event start time are required.",
      previousBooking,
      targetBooking
    );
  }

  const inbound =
    verifiedRoute(
      previousVenueToPartyShopRoute
    );

  const outbound =
    verifiedRoute(
      partyShopToTargetVenueRoute
    );

  if (
    !inbound ||
    !outbound
  ) {
    return needsReview(
      "Verified road travel time is required for both Booking route legs.",

      previousBooking,
      targetBooking,

      {
        previous_venue_to_partyshop:
          inbound ||
          unavailableRoute(previousVenueToPartyShopRoute),

        partyshop_to_target_venue:
          outbound ||
          unavailableRoute(partyShopToTargetVenueRoute)
      }
    );
  }

  /*
   * Rental-only Bookings are not part of the
   * operational Service timing conflict model.
   */
  if (
    !Array.isArray(serviceTimings) ||
    serviceTimings.length === 0
  ) {
    return {
      state: "not_applicable",

      conflict_detected: false,

      needs_review: false,

      conflict_type: null,

      review_reason: null,

      affected_booking:
        bookingSummary(
          targetBooking
        ),

      previous_booking:
        bookingSummary(
          previousBooking
        ),

      routes: {
        previous_venue_to_partyshop:
          inbound,

        partyshop_to_target_venue:
          outbound
      },

      service_requirements: [],

      driving_service: null,

      timeline: null,

      shortfall_minutes: null,

      available_margin_minutes: null,

      contributing_factors: []
    };
  }

  const requirements = [];

  /*
   * Every Service is evaluated independently.
   *
   * Never add all Service preparation durations
   * together.
   */
  for (
    const timing of serviceTimings
  ) {
    const requirement =
      normalizeServiceTiming(
        timing,
        targetStart,
        outbound.travel_minutes
      );

    if (requirement.error) {
      return needsReview(
        requirement.error,

        previousBooking,
        targetBooking,

        {
          previous_venue_to_partyshop:
            inbound,

          partyshop_to_target_venue:
            outbound
        }
      );
    }

    requirements.push(
      requirement
    );
  }

  /*
   * Earliest required operational start wins.
   */
  requirements.sort(
    (left, right) =>
      left._requiredOperationalStart -
        right._requiredOperationalStart ||

      left.service_id -
        right.service_id
  );

  const drivingService =
    requirements[0];

  /*
   * Previous event ends
   * + venue -> PartyShop travel
   * = operational clear time
   */
  const previousClear =
    shiftMinutes(
      previousEnd,
      inbound.travel_minutes
    );

  const turnaround =
    explicitNonNegativeInteger(
      minimumTurnaroundMinutes
    );

  const nextTurnaroundAvailability =
    turnaround === null
      ? null
      : shiftMinutes(
          previousEnd,
          turnaround
        );

  const actualGapMinutes = Math.floor(
    (targetStart.getTime() - previousEnd.getTime()) / 60000
  );

  const baseTurnaroundMargin = turnaround === null
    ? null
    : actualGapMinutes - turnaround;

  const operationalRequirementMinutes =
    inbound.travel_minutes +
    drivingService.preparation_minutes +
    drivingService.setup_minutes +
    outbound.travel_minutes;

  const operationalMargin =
    actualGapMinutes - operationalRequirementMinutes;

  const factors =
    new Set();

  /*
   * Determine which stage becomes impossible.
   */
  for (
    const requirement
    of requirements
  ) {
    if (
      previousClear >
      requirement
        ._requiredOperationalStart
    ) {
      factors.add(
        previousClear >
        requirement
          ._requiredDeparture

          ? "travel_setup_timing_conflict"

          : "preparation_timing_conflict"
      );
    }
  }

  const directConflict =
    previousClear >
    drivingService
      ._requiredOperationalStart;

  const turnaroundConflict =
    turnaround !== null &&
    baseTurnaroundMargin < 0;

  if (
    turnaroundConflict &&
    turnaround > 0
  ) {
    factors.add(
      "operational_turnaround_conflict"
    );
  }

  const conflictDetected =
    directConflict ||
    turnaroundConflict;

  const contributingFactors =
    CONFLICT_TYPES.filter(
      type =>
        factors.has(type)
    );

  const conflictType =
    !conflictDetected
      ? null

      : contributingFactors.length > 1
        ? "compound_booking_conflict"

        : contributingFactors[0] ||
          "preparation_timing_conflict";

  const publicRequirements =
    requirements.map(
      ({
        _requiredDeparture,
        _requiredOperationalStart,
        ...requirement
      }) => requirement
    );

  return {
    state:
      conflictDetected
        ? "conflict"
        : "no_conflict",

    conflict_detected:
      conflictDetected,

    needs_review: false,

    conflict_type:
      conflictType,

    review_reason: null,

    affected_booking:
      bookingSummary(
        targetBooking
      ),

    previous_booking:
      bookingSummary(
        previousBooking
      ),

    routes: {
      previous_venue_to_partyshop:
        inbound,

      partyshop_to_target_venue:
        outbound
    },

    service_requirements:
      publicRequirements,

    driving_service:
      publicRequirements[0],

    timeline: {
      previous_event_end_at:
        businessIso(
          previousEnd
        ),

      previous_operational_clear_at:
        businessIso(
          previousClear
        ),

      minimum_turnaround_minutes:
        turnaround,

      next_operation_may_begin_at:
        turnaround === null
          ? null
          : businessIso(
              nextTurnaroundAvailability
            ),

      required_operational_start_at:
        drivingService
          .required_operational_start_at,

      required_departure_at:
        drivingService
          .required_departure_at,

      target_event_start_at:
        businessIso(
          targetStart
        )
    },

    shortfall_minutes:
      conflictDetected
        ? Math.max(
            Math.max(0, -operationalMargin),
            baseTurnaroundMargin === null
              ? 0
              : Math.max(0, -baseTurnaroundMargin)
          )
        : 0,

    available_margin_minutes:
      Math.max(0, operationalMargin),

    base_turnaround_margin:
      baseTurnaroundMargin,

    operational_requirement_minutes:
      operationalRequirementMinutes,

    operational_margin:
      operationalMargin,

    contributing_factors:
      contributingFactors
  };
}

module.exports = {
  BUSINESS_OFFSET,
  CONFLICT_TYPES,
  explicitNonNegativeInteger,
  localDateTime,
  verifiedRoute,
  calculateOperationalConflict
};
