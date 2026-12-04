const {
  loadBookingConflictEvidence
} = require("./booking-conflict-evidence");
const {
  operationalTransitionWithinHorizon
} = require("./booking-operational-review");

function positiveInteger(value) {
  const number = Number(value);

  return Number.isInteger(number) &&
    number > 0
    ? number
    : null;
}

function exactBookingFilter(
  filters = {}
) {
  const bookingId =
    positiveInteger(
      filters.booking_id
    );

  const bookingCode =
    String(
      filters.booking_code || ""
    )
      .trim()
      .toUpperCase();

  if (
    !bookingId &&
    !bookingCode
  ) {
    throw Object.assign(
      new Error(
        "Explicit Booking Conflict analysis requires an exact Booking ID or Booking code."
      ),
      {
        statusCode: 400
      }
    );
  }

  return {
    booking_id:
      bookingId ||
      undefined,

    booking_code:
      bookingCode ||
      undefined
  };
}

function uniquePositiveIds(
  values = []
) {
  return [
    ...new Set(
      values
        .map(
          positiveInteger
        )
        .filter(
          Boolean
        )
    )
  ];
}

function affectedBookingIdFromEvidence(
  evidence = {},
  requestedId = null
) {
  if (requestedId) {
    return requestedId;
  }

  for (
    const conflict
    of Array.isArray(
      evidence.conflicts
    )
      ? evidence.conflicts
      : []
  ) {
    const id =
      positiveInteger(
        conflict
          ?.affected_booking
          ?.id
      );

    if (id) {
      return id;
    }
  }

  return null;
}

function previousBookingIdsFromEvidence(
  evidence = {}
) {
  const ids = [];

  for (
    const conflict
    of Array.isArray(
      evidence.conflicts
    )
      ? evidence.conflicts
      : []
  ) {
    const direct =
      positiveInteger(
        conflict
          ?.previous_booking
          ?.id
      );

    if (direct) {
      ids.push(direct);
    }

    for (
      const related
      of Array.isArray(
        conflict
          ?.related_bookings
      )
        ? conflict.related_bookings
        : []
    ) {
      const id =
        positiveInteger(
          related?.id
        );

      if (id) {
        ids.push(id);
      }
    }
  }

  return uniquePositiveIds(
    ids
  );
}

function relatedBookingIdsFromScheduling(schedule = {}) {
  return uniquePositiveIds(
    (Array.isArray(schedule.teams) ? schedule.teams : [])
      .flatMap(team => [
        operationalTransitionWithinHorizon(team?.previous_transition)
          ? team?.previous_booking?.booking_id
          : null,
        operationalTransitionWithinHorizon(team?.next_transition)
          ? team?.next_booking?.booking_id
          : null
      ])
  );
}

function settledStatus(
  result,
  fallbackReason
) {
  if (!result) {
    return {
      status:
        "not_requested",

      reason:
        fallbackReason ||
        null
    };
  }

  if (
    result.status ===
    "fulfilled"
  ) {
    const value =
      result.value || {};

    return {
      status:
        String(
          value.status ||
          "completed"
        ),

      reason:
        value.reason ||
        null
    };
  }

  return {
    status:
      "unavailable",

    reason:
      fallbackReason ||
      "analysis_unavailable"
  };
}

function createBookingConflictAnalysis({
  loadEvidence =
    loadBookingConflictEvidence,

  analyzeBookingTiming =
    null,

  analyzeBookingVenue =
    null,

  loadServiceTeamSchedulingEvidence =
    null
} = {}) {
  async function refreshBookingConflictEvidence(
    filters = {},
    {
      actor
    } = {}
  ) {
    const exact =
      exactBookingFilter(
        filters
      );

    /*
     * First perform a completely read-only
     * conflict evidence check.
     *
     * This lets us identify the operational
     * previous Booking without invoking AI or
     * writing geocoding information.
     */
    const [before, beforeScheduling] = await Promise.all([
      loadEvidence(exact),
      typeof loadServiceTeamSchedulingEvidence === "function" && exact.booking_id
        ? loadServiceTeamSchedulingEvidence(exact.booking_id)
        : null
    ]);

    const targetBookingId =
      affectedBookingIdFromEvidence(
        before,
        positiveInteger(
          exact.booking_id
        )
      );

    /*
     * If a Booking code was supplied but there
     * is no attention row, do not guess its
     * internal database ID.
     */
    if (!targetBookingId) {
      return {
        ...before,

        refresh: {
          requested:
            true,

          status:
            "not_required",

          timing: {
            status:
              "not_requested",

            reason:
              null
          },

          venues: []
        }
      };
    }

    const previousBookingIds =
      relatedBookingIdsFromScheduling(beforeScheduling || {});

    /*
     * Target Booking:
     *
     * Refresh its Booking-specific AI
     * preparation/setup estimate.
     *
     * This remains outside checkout/payment.
     */
    const timingPromise =
      typeof analyzeBookingTiming ===
      "function"

        ? Promise
            .resolve()
            .then(
              () =>
                analyzeBookingTiming(
                  targetBookingId,
                  {
                    actor
                  }
                )
            )

        : null;

    /*
     * Venue/routing refresh:
     *
     * Target Booking venue
     * +
     * previous operational Booking venue(s)
     *
     * This is an explicit administrative analysis action. A successfully
     * verified administrative coordinate may therefore be stored through the
     * guarded fingerprint-aware persistence path. Passive panel reads remain
     * read-only and never invoke this refresh function.
     */
    const venueIds =
      uniquePositiveIds([
        targetBookingId,
        ...previousBookingIds
      ]);

    const venuePromises =
      typeof analyzeBookingVenue ===
      "function"

        ? venueIds.map(
            bookingId =>
              Promise
                .resolve()
                .then(
                  () =>
                    analyzeBookingVenue(
                      bookingId
                    )
                )
          )

        : [];

    /*
     * Use allSettled.
     *
     * AI or ORS failure must never turn this
     * endpoint into a Booking/payment failure.
     */
    const timingSettled =
      timingPromise

        ? await Promise.allSettled([
            timingPromise
          ])

        : [];

    const venueSettled =
      venuePromises.length

        ? await Promise.allSettled(
            venuePromises
          )

        : [];

    /*
     * Re-read the authoritative deterministic
     * evidence after refresh attempts.
     *
     * Missing/unreliable evidence becomes
     * Needs Review through the normal conflict
     * engine.
     */
    const advisoryVenueAnalyses = venueSettled
      .filter(result => result.status === "fulfilled" && result.value)
      .map(result => result.value);

    const [after, afterScheduling] = await Promise.all([
      loadEvidence(exact),
      typeof loadServiceTeamSchedulingEvidence === "function" && targetBookingId
        ? loadServiceTeamSchedulingEvidence(targetBookingId, {
            allowStoredRouting: true,
            advisoryVenueAnalyses
          })
        : null
    ]);

    const timingStatus =
      settledStatus(
        timingSettled[0],

        typeof analyzeBookingTiming ===
        "function"
          ? "timing_analysis_unavailable"
          : "timing_analysis_not_configured"
      );

    const venueStatuses =
      venueIds.map(
        (
          bookingId,
          index
        ) => ({
          booking_id:
            bookingId,

          ...settledStatus(
            venueSettled[index],

            typeof analyzeBookingVenue ===
            "function"
              ? "venue_analysis_unavailable"
              : "venue_analysis_not_configured"
          )
        })
      );

    const refreshUnavailable =
      timingStatus.status ===
        "unavailable" ||

      venueStatuses.some(
        item =>
          item.status ===
          "unavailable"
      );

    return {
      ...after,

      ...(afterScheduling
        ? { service_team_scheduling: afterScheduling }
        : {}),

      refresh: {
        requested:
          true,

        status:
          refreshUnavailable
            ? "partial"
            : "completed",

        timing:
          timingStatus,

        venues:
          venueStatuses
      }
    };
  }

  return Object.freeze({
    refreshBookingConflictEvidence
  });
}

module.exports = {
  positiveInteger,
  exactBookingFilter,
  uniquePositiveIds,
  affectedBookingIdFromEvidence,
  previousBookingIdsFromEvidence,
  relatedBookingIdsFromScheduling,
  createBookingConflictAnalysis
};
