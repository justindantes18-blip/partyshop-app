const { createBusinessClosureService } = require("./business-closures");
const { dbQuery } = require("../../database/query");
const {
  normalizeDateOnly,
  normalizeTimeOnly,
  businessDateString
} = require("../../utils/shared/date-time");
const {
  calculateOperationalConflict,
  localDateTime
} = require("./booking-operational-conflict");
const {
  OPERATIONAL_REVIEW_HORIZON_MINUTES,
  isTightOperationalTransitionGap
} = require("./booking-operational-review");
const {
  loadStoredBookingServiceTiming
} = require("./booking-service-timing");
const {
  BOOKING_ROUTE_DIRECTIONS,
  loadStoredBookingVenueRoute
} = require("./booking-venue-routing");

const EXCLUDED_BOOKING_STATUSES = new Set([
  "awaiting_payment",
  "cancelled",
  "canceled",
  "failed",
  "payment_failed",
  "checkout_failed",
  "expired",
  "abandoned",
  "voided"
]);

const TARGET_EXCLUDED_BOOKING_STATUSES = new Set([
  ...EXCLUDED_BOOKING_STATUSES,
  "completed"
]);

const CONFLICT_FACTOR_TYPES = Object.freeze([
  "preparation_timing_conflict",
  "travel_setup_timing_conflict",
  "operational_turnaround_conflict",
  "compound_booking_conflict"
]);

const REVIEW_STATE = Object.freeze({
  CONFLICT: "conflict",
  NEEDS_REVIEW: "needs_review",
  NO_CONFLICT: "no_conflict",
  NOT_APPLICABLE: "not_applicable"
});

function status(value) {
  return String(value || "").trim().toLowerCase();
}

function actualTransitionGapMinutes(previous = {}, target = {}) {
  const previousEnd = localDateTime(
    previous.event_end_date || previous.event_date,
    previous.event_end_time
  );
  const targetStart = localDateTime(target.event_date, target.event_start_time);
  if (!previousEnd || !targetStart) return null;
  return Math.floor((targetStart.getTime() - previousEnd.getTime()) / 60000);
}

function tightTransitionAdvisory(result = {}, gapMinutes = null) {
  return {
    ...result,
    state: "operational_advisory",
    review_kind: "operational_advisory",
    schedule_status: "SEE_SERVICE_TEAM_SCHEDULE",
    conflict_detected: false,
    needs_review: false,
    operational_risk: false,
    advisory: true,
    advisory_type: "TIGHT_TRANSITION",
    advisory_severity: "INFORMATIONAL",
    review_reason: "Tight transition between consecutive Service Team bookings.",
    transition_gap_minutes: gapMinutes,
    normal_booking_result: "SEE_SERVICE_TEAM_SCHEDULE"
  };
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function normalizeConflictFilters(filters = {}, now = new Date()) {
  const bookingId = filters.booking_id == null || filters.booking_id === ""
    ? null
    : Number(filters.booking_id);

  if (bookingId != null && (!Number.isInteger(bookingId) || bookingId <= 0)) {
    throw Object.assign(
      new Error("booking_id must be a positive whole number."),
      { statusCode: 400 }
    );
  }

  const bookingCode = String(filters.booking_code || "").trim().toUpperCase();
  if (bookingCode && !/^[A-Z0-9-]{3,64}$/.test(bookingCode)) {
    throw Object.assign(
      new Error("booking_code is invalid."),
      { statusCode: 400 }
    );
  }

  const defaultStart = businessDateString(now) || now.toISOString().slice(0, 10);

  const startDate =
    normalizeDateOnly(filters.start_date) ||
    ((!bookingId && !bookingCode)
      ? defaultStart
      : null);

  const endDate =
    normalizeDateOnly(filters.end_date) ||
    (startDate
      ? addDays(startDate, 30)
      : null);

  if (
    filters.start_date &&
    !normalizeDateOnly(filters.start_date)
  ) {
    throw Object.assign(
      new Error("start_date is invalid."),
      { statusCode: 400 }
    );
  }

  if (
    filters.end_date &&
    !normalizeDateOnly(filters.end_date)
  ) {
    throw Object.assign(
      new Error("end_date is invalid."),
      { statusCode: 400 }
    );
  }

  if (
    startDate &&
    endDate &&
    endDate < startDate
  ) {
    throw Object.assign(
      new Error(
        "end_date cannot be earlier than start_date."
      ),
      { statusCode: 400 }
    );
  }

  if (
    startDate &&
    endDate &&
    endDate > addDays(startDate, 89)
  ) {
    throw Object.assign(
      new Error(
        "Booking Conflict ranges are limited to 90 days."
      ),
      { statusCode: 400 }
    );
  }

  return {
    bookingId,
    bookingCode,
    startDate,
    endDate
  };
}

function bookingTimeline(booking = {}) {
  return {
    id:
      Number(
        booking.id ||
        booking.booking_id ||
        0
      ) || null,

    booking_code:
      String(
        booking.booking_code || ""
      ).slice(0, 64) || null,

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

function sharedTeamCodes(booking = {}) {
  return [...new Set(
    String(booking.shared_team_codes || "")
      .split(",")
      .map(value => value.trim().toUpperCase())
      .filter(Boolean)
  )];
}

function publicTimingService(service = {}) {
  return {
    service_id:
      Number(
        service.service_id
      ) || null,

    service_name:
      String(
        service.service_name ||
        "Service"
      ).slice(0, 120),

    category:
      String(
        service.category ||
        "Service"
      ).slice(0, 120),

    preparation_minutes:
      service.preparation_minutes == null
        ? null
        : Number(
            service.preparation_minutes
          ),

    setup_minutes:
      service.setup_minutes == null
        ? null
        : Number(
            service.setup_minutes
          ),

    confidence:
      [
        "high",
        "medium",
        "low"
      ].includes(
        status(
          service.confidence
        )
      )
        ? status(
            service.confidence
          )
        : null,

    timing_source:
      service.timing_source
        ? String(
            service.timing_source
          ).slice(0, 40)
        : null,

    timing_reason:
      service.timing_reason
        ? String(
            service.timing_reason
          ).slice(0, 700)
        : null,

    timing_estimated_at:
      service.timing_estimated_at ||
      null,

    timing_available:
      Boolean(
        service.timing_available
      ),

    fingerprint_valid:
      service.fingerprint_valid ===
      true,

    review_reason:
      service.review_reason
        ? String(
            service.review_reason
          ).slice(0, 240)
        : null
  };
}

function routeForCalculator(result) {
  if (
    result?.route?.status === "verified" &&
    result.route.duration_seconds !== null &&
    result.route.duration_seconds !== undefined &&
    String(result.route.duration_seconds).trim() !== ""
  ) {
    const durationSeconds = Number(result.route.duration_seconds);
    return {
      ...result.route,
      travel_minutes: Number.isFinite(durationSeconds) && durationSeconds >= 0
        ? Math.ceil(durationSeconds / 60)
        : null,
      travel_time_basis: "ors_route_duration"
    };
  }

  return {
    status:
      result?.status ||
      "unavailable",

    reason:
      result?.reason ||
      "routing_unavailable"
  };
}

function publicRoute(result) {
  const route =
    result?.route;

  const hasVerifiedDuration = route?.duration_seconds !== null &&
    route?.duration_seconds !== undefined &&
    String(route.duration_seconds).trim() !== "" &&
    Number.isFinite(Number(route.duration_seconds)) &&
    Number(route.duration_seconds) >= 0;

  if (
    route?.status ===
    "verified" &&
    hasVerifiedDuration
  ) {
    return {
      status: "verified",

      reason: null,

      distance_meters:
        Number(
          route.distance_meters
        ),

      duration_seconds:
        Number(
          route.duration_seconds
        ),

      distance_km:
        Number(
          route.distance_km
        ),

      travel_minutes:
        Number.isFinite(Number(route.duration_seconds))
          ? Math.ceil(Number(route.duration_seconds) / 60)
          : null,

      estimated_travel_minutes:
        Math.ceil(Number(route.duration_seconds) / 60),

      travel_status:
        "available",

      travel_time_basis:
        "ors_route_duration",

      provider:
        String(
          route.provider ||
          "routing_provider"
        ).slice(0, 80),

      profile:
        String(
          route.profile ||
          "driving-car"
        ).slice(0, 40),

      reused:
        Boolean(
          route.reused
        )
    };
  }

  return {
    status:
      result?.status ===
      "needs_review"
        ? "needs_review"
        : "unavailable",

    reason:
      String(
        result?.reason ||
        "routing_unavailable"
      ).slice(0, 120),

    travel_status:
      "unavailable",

    estimated_travel_minutes:
      null,

    travel_minutes:
      null,

    duration_seconds:
      null,

    distance_meters:
      Number.isFinite(Number(route?.distance_meters)) &&
      Number(route?.distance_meters) >= 0
        ? Number(route.distance_meters)
        : null,

    distance_km:
      Number.isFinite(Number(route?.distance_meters)) &&
      Number(route?.distance_meters) >= 0
        ? Math.round((Number(route.distance_meters) / 1000) * 10) / 10
        : null,

    travel_time_basis:
      null
  };
}

function needsReviewRecord({
  target,
  previous,
  reason,
  timingServices = [],
  previousRoute = null,
  targetRoute = null
}) {
  return {
    state:
      REVIEW_STATE.NEEDS_REVIEW,

    conflict_detected:
      false,

    needs_review:
      true,

    conflict_type:
      null,

    primary_type:
      "needs_review",

    confidence:
      "incomplete",

    advisory:
      true,

    affected_resources:
      sharedTeamCodes(previous),

    review_reason:
      String(
        reason ||
        "Operational timing requires review."
      ).slice(0, 240),

    affected_booking:
      bookingTimeline(
        target
      ),

    previous_booking:
      previous
        ? bookingTimeline(
            previous
          )
        : null,

    related_bookings:
      previous
        ? [
            bookingTimeline(
              previous
            )
          ]
        : [],

    routes: {
      previous_venue_to_partyshop:
        previousRoute
          ? publicRoute(
              previousRoute
            )
          : null,

      partyshop_to_target_venue:
        targetRoute
          ? publicRoute(
              targetRoute
            )
          : null
    },

    service_requirements:
      timingServices.map(
        publicTimingService
      ),

    driving_service:
      null,

    timeline:
      null,

    shortfall_minutes:
      null,

    available_margin_minutes:
      null,

    contributing_factors:
      []
  };
}

function enrichCalculatedEvidence(
  calculated,
  {
    target,
    previous,
    timingServices,
    previousRoute,
    targetRoute
  }
) {
  const publicServices =
    timingServices.map(
      publicTimingService
    );

  const calculatedServices =
    Array.isArray(
      calculated.service_requirements
    )
      ? calculated
          .service_requirements
      : [];

  const serviceRequirements =
    calculatedServices.length
      ? calculatedServices.map(
          requirement => {
            const source =
              publicServices.find(
                service =>
                  Number(
                    service.service_id
                  ) ===
                  Number(
                    requirement.service_id
                  )
              );

            return {
              ...source,
              ...requirement,

              timing_reason:
                source?.timing_reason ||
                requirement
                  .timing_reason ||
                null
            };
          }
        )
      : publicServices;

  const drivingService =
    calculated.driving_service
      ? serviceRequirements.find(
          service =>
            Number(
              service.service_id
            ) ===
            Number(
              calculated
                .driving_service
                .service_id
            )
        ) ||
        calculated
          .driving_service
      : null;

  return {
    ...calculated,

    ...(calculated.state === REVIEW_STATE.CONFLICT
      ? {
          state: "operational_risk",
          conflict_detected: false,
          needs_review: true,
          operational_risk: true,
          normal_booking_result: "SEE_SERVICE_TEAM_SCHEDULE"
        }
      : {}),

    primary_type:
      calculated.conflict_type ||
      (
        calculated.state ===
        REVIEW_STATE.NEEDS_REVIEW
          ? "needs_review"
          : null
      ),

    confidence:
      calculated.state ===
      REVIEW_STATE.NEEDS_REVIEW
        ? "incomplete"
        : "verified",

    advisory:
      true,

    affected_resources:
      sharedTeamCodes(previous),

    affected_booking:
      bookingTimeline(
        target
      ),

    previous_booking:
      previous
        ? bookingTimeline(
            previous
          )
        : null,

    related_bookings:
      previous
        ? [
            bookingTimeline(
              previous
            )
          ]
        : [],

    routes: {
      previous_venue_to_partyshop:
        publicRoute(
          previousRoute
        ),

      partyshop_to_target_venue:
        publicRoute(
          targetRoute
        )
    },

    service_requirements:
      serviceRequirements,

    driving_service:
      drivingService
  };
}

async function loadTargetBookings(
  normalized,
  query = dbQuery
) {
const excludedStatuses =
  [
    ...TARGET_EXCLUDED_BOOKING_STATUSES
  ];

  const excludedStatusPlaceholders =
    excludedStatuses
      .map(() => "?")
      .join(", ");

  const conditions = [
    `LOWER(COALESCE(b.status, '')) NOT IN (${excludedStatusPlaceholders})`,

    `EXISTS (
      SELECT 1
      FROM booking_service_selections bss_target
      WHERE bss_target.booking_id = b.id
    )`
  ];

  const params = [
    ...excludedStatuses
  ];

  if (
    normalized.bookingId
  ) {
    conditions.push(
      "b.id = ?"
    );

    params.push(
      normalized.bookingId
    );
  }

  if (
    normalized.bookingCode
  ) {
    conditions.push(
      "UPPER(b.booking_code) = ?"
    );

    params.push(
      normalized.bookingCode
    );
  }

  if (
    normalized.startDate
  ) {
    conditions.push(
      "DATE(b.event_date) >= ?"
    );

    params.push(
      normalized.startDate
    );
  }

  if (
    normalized.endDate
  ) {
    conditions.push(
      "DATE(b.event_date) <= ?"
    );

    params.push(
      normalized.endDate
    );
  }

  return query(
    `SELECT
       b.id,
       b.booking_code,
       b.status,

       DATE_FORMAT(
         b.event_date,
         '%Y-%m-%d'
       ) AS event_date,

       TIME_FORMAT(
         b.event_start_time,
         '%H:%i:%s'
       ) AS event_start_time,

       DATE_FORMAT(
         COALESCE(
           b.event_end_date,
           b.event_date
         ),
         '%Y-%m-%d'
       ) AS event_end_date,

       TIME_FORMAT(
         b.event_end_time,
         '%H:%i:%s'
       ) AS event_end_time

     FROM bookings b

     WHERE
       ${conditions.join(
         " AND "
       )}

     ORDER BY
       b.event_date ASC,
       b.event_start_time ASC,
       b.id ASC

     LIMIT 100`,
    params
  );
}

async function loadPreviousOperationalBooking(
  target,
  query = dbQuery
) {
  const targetDate =
    normalizeDateOnly(
      target?.event_date
    );

  const targetTime =
    normalizeTimeOnly(
      target?.event_start_time
    );

  const targetId =
    Number(
      target?.id
    );

  if (
    !targetDate ||
    !targetTime ||
    !Number.isInteger(
      targetId
    ) ||
    targetId <= 0
  ) {
    return null;
  }

  const excludedStatuses =
    [
      ...EXCLUDED_BOOKING_STATUSES
    ];

  const excludedStatusPlaceholders =
    excludedStatuses
      .map(() => "?")
      .join(", ");

  const rows =
    await query(
      `SELECT
         b.id,
         b.booking_code,
         b.status,

         (
           SELECT GROUP_CONCAT(DISTINCT target_team.team_code_snapshot ORDER BY target_team.team_code_snapshot SEPARATOR ',')
           FROM booking_service_team_snapshots target_team
           INNER JOIN booking_service_team_snapshots related_team
             ON related_team.service_team_id = target_team.service_team_id
            AND related_team.booking_id = b.id
           WHERE target_team.booking_id = ?
         ) AS shared_team_codes,

         DATE_FORMAT(
           b.event_date,
           '%Y-%m-%d'
         ) AS event_date,

         TIME_FORMAT(
           b.event_start_time,
           '%H:%i:%s'
         ) AS event_start_time,

         DATE_FORMAT(
           COALESCE(
             b.event_end_date,
             b.event_date
           ),
           '%Y-%m-%d'
         ) AS event_end_date,

         TIME_FORMAT(
           b.event_end_time,
           '%H:%i:%s'
         ) AS event_end_time

       FROM bookings b

       WHERE
         b.id <> ?

         AND LOWER(
           COALESCE(
             b.status,
             ''
           )
         ) NOT IN (
           ${excludedStatusPlaceholders}
         )

         AND EXISTS (
           SELECT 1
           FROM booking_service_team_snapshots target_team
           INNER JOIN booking_service_team_snapshots related_team
             ON related_team.service_team_id = target_team.service_team_id
            AND related_team.booking_id = b.id
           WHERE target_team.booking_id = ?
         )

         AND (
           DATE(
             b.event_date
           ) < ?

           OR (
             DATE(
               b.event_date
             ) = ?

             AND COALESCE(
               TIME(
                 b.event_start_time
               ),
               '00:00:00'
             ) < TIME(?)
           )
         )

       ORDER BY
         b.event_date DESC,

         COALESCE(
           b.event_start_time,
           '00:00:00'
         ) DESC,

         b.id DESC

       LIMIT 1`,
      [
        targetId,
        targetId,
        ...excludedStatuses,
        targetId,
        targetDate,
        targetDate,
        targetTime
      ]
    );

  return (
    rows[0] ||
    null
  );
}

function createBookingConflictEvidenceService({
  query = dbQuery,

  now =
    () =>
      new Date(),

  loadTiming =
    loadStoredBookingServiceTiming,

  loadRoute =
    loadStoredBookingVenueRoute,

  routingService =
    null,

  calculateConflict =
    calculateOperationalConflict,

  minimumTurnaroundMinutes =
    null
} = {}) {
  return async function loadBookingConflictEvidence(
    filters = {}
  ) {
    const generatedAt =
      now();

    const normalized =
      normalizeConflictFilters(
        filters,
        generatedAt
      );

    const targets =
      await loadTargetBookings(
        normalized,
        query
      );

    // Advisory context only: historical/confirmed bookings are never subjected
    // to the new-booking advance-notice validator.
    const closureService = createBusinessClosureService({ query });
    const businessAvailability = await Promise.all(targets.map(async target => {
      try {
        const closures = await closureService.list(normalizeDateOnly(target.event_date), normalizeDateOnly(target.event_end_date || target.event_date));
        return { booking_id: Number(target.id), status: closures.length ? "closed" : "open", closures };
      } catch {
        return { booking_id: Number(target.id), status: "unavailable", closures: [] };
      }
    }));
    const evidence = [];

    let clearCount = 0;
    let notApplicableCount = 0;

    for (
      const target
      of targets
    ) {
      const targetDate =
        normalizeDateOnly(
          target.event_date
        );

      const targetTime =
        normalizeTimeOnly(
          target.event_start_time
        );

      if (
        !targetDate ||
        !targetTime
      ) {
        evidence.push(
          needsReviewRecord({
            target,

            previous:
              null,

            reason:
              "The target Booking event start date and time must be complete before operational conflict timing can be verified."
          })
        );

        continue;
      }

      const timing =
        await loadTiming(
          target.id,
          {
            query
          }
        );

      if (
        timing?.status ===
        "not_applicable"
      ) {
        notApplicableCount += 1;
        continue;
      }

      const previous =
        await loadPreviousOperationalBooking(
          target,
          query
        );

      if (!previous) {
        clearCount += 1;
        continue;
      }

      const actualGapMinutes = actualTransitionGapMinutes(previous, target);
      if (
        Number.isFinite(actualGapMinutes) &&
        actualGapMinutes > OPERATIONAL_REVIEW_HORIZON_MINUTES
      ) {
        clearCount += 1;
        continue;
      }

      const timingServices =
        Array.isArray(
          timing?.services
        )
          ? timing.services
          : [];

      if (
        timing?.status ===
          "needs_review" &&
        !timingServices.length
      ) {
        evidence.push(
          needsReviewRecord({
            target,
            previous,
            timingServices,

            reason:
              timing.review_reason ||
              "A current Booking Service timing estimate is required before operational conflict timing can be verified."
          })
        );

        continue;
      }

      const [
        previousRoute,
        targetRoute
      ] =
        await Promise.all([
          loadRoute(
            previous.id,

            BOOKING_ROUTE_DIRECTIONS
              .VENUE_TO_PARTYSHOP,

            {
              query,
              routingService
            }
          ),

          loadRoute(
            target.id,

            BOOKING_ROUTE_DIRECTIONS
              .PARTYSHOP_TO_VENUE,

            {
              query,
              routingService
            }
          )
        ]);

      const calculated =
        calculateConflict({
          previousBooking:
            previous,

          targetBooking:
            target,

          previousVenueToPartyShopRoute:
            routeForCalculator(
              previousRoute
            ),

          partyShopToTargetVenueRoute:
            routeForCalculator(
              targetRoute
            ),

          serviceTimings:
            timingServices,

          minimumTurnaroundMinutes
        });

      const result =
        enrichCalculatedEvidence(
          calculated,
          {
            target,
            previous,
            timingServices,
            previousRoute,
            targetRoute
          }
        );

      const tightTransition = isTightOperationalTransitionGap(actualGapMinutes);
      const routeOnlyNeedsReview = result.state === REVIEW_STATE.NEEDS_REVIEW &&
        /road travel time/i.test(String(result.review_reason || ""));

      if (
        result.state ===
          REVIEW_STATE.CONFLICT ||
        result.state ===
          "operational_risk" ||
        result.state ===
          REVIEW_STATE.NEEDS_REVIEW
      ) {
        evidence.push(
          tightTransition && routeOnlyNeedsReview
            ? tightTransitionAdvisory(result, actualGapMinutes)
            : result
        );
      } else if (
        result.state ===
        REVIEW_STATE.NO_CONFLICT
      ) {
        if (tightTransition) {
          evidence.push(tightTransitionAdvisory(result, actualGapMinutes));
        } else {
          clearCount += 1;
        }
      } else {
        notApplicableCount += 1;
      }
    }

    evidence.sort(
      (
        left,
        right
      ) => {
        const stateRank =
          value =>
            value ===
            REVIEW_STATE.CONFLICT
              ? 2
              : value ===
                REVIEW_STATE.NEEDS_REVIEW ||
                value === "operational_risk"
                ? 1
                : 0;

        return (
          stateRank(
            right.state
          ) -
            stateRank(
              left.state
            ) ||

          String(
            left.affected_booking
              ?.event_date ||
            ""
          ).localeCompare(
            String(
              right
                .affected_booking
                ?.event_date ||
              ""
            )
          ) ||

          String(
            left.affected_booking
              ?.event_start_time ||
            ""
          ).localeCompare(
            String(
              right
                .affected_booking
                ?.event_start_time ||
              ""
            )
          ) ||

          Number(
            left.affected_booking
              ?.id ||
            0
          ) -
            Number(
              right
                .affected_booking
                ?.id ||
              0
            )
        );
      }
    );

    return {
      generated_at:
        generatedAt
          .toISOString(),

      requested_booking_id:
        normalized.bookingId ||
        null,

      requested_booking_code:
        normalized.bookingCode ||
        null,

      evaluated_count:
        targets.length,

      clear_count:
        clearCount,

      not_applicable_count:
        notApplicableCount,

      business_availability: businessAvailability,
      conflicts: evidence.map(conflict => ({
        ...conflict,
        business_availability: businessAvailability.find(row => row.booking_id === Number(conflict.affected_booking?.id)) || null
      }))
    };
  };
}

const loadBookingConflictEvidence =
  createBookingConflictEvidenceService();

module.exports = {
  EXCLUDED_BOOKING_STATUSES,
  CONFLICT_FACTOR_TYPES,
  REVIEW_STATE,

  normalizeConflictFilters,
  actualTransitionGapMinutes,
  tightTransitionAdvisory,
  bookingTimeline,
  sharedTeamCodes,
  publicTimingService,
  needsReviewRecord,

  loadTargetBookings,
  loadPreviousOperationalBooking,

  createBookingConflictEvidenceService,
  loadBookingConflictEvidence
};
