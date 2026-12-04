const {
  dbQuery
} = require("../../database/query");

const {
  normalizeDateOnly,
  normalizeTimeOnly
} = require("../../utils/shared/date-time");

const {
  ALLOWED_MINIMUM_TURNAROUND_MINUTES,
  BUSINESS_SERVICE_TEAM_CODES
} = require("../services/service-scheduling-configuration");

const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  assignCommitmentsToCapacity,
  actionableServiceTeamTransitions,
  overallSchedulingStatus,
  positiveInteger
} = require("./service-team-scheduler");

const {
  UNRESOLVED_PROVIDER_STATUS_SQL
} = require("../checkout/checkout-attempt-status");

const ACTIVE_COMMITMENT_STATUSES = new Set([
  "awaiting_payment",
  "pending",
  "confirmed"
]);

const KNOWN_NON_COMMITMENT_STATUSES = new Set([
  "cancelled",
  "canceled",
  "completed",
  "failed",
  "payment_failed",
  "checkout_failed",
  "expired",
  "abandoned",
  "voided"
]);

const BUSINESS_TEAM_CODE_SET = new Set(
  BUSINESS_SERVICE_TEAM_CODES
);

const ALLOWED_BUFFER_SET = new Set(
  ALLOWED_MINIMUM_TURNAROUND_MINUTES
);

function normalizedStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function databaseEvidenceStatus(error) {
  const code = String(error?.code || "");
  return [
    "ER_NO_SUCH_TABLE",
    "ER_BAD_FIELD_ERROR",
    "ER_NO_SUCH_COLUMN"
  ].includes(code)
    ? SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY
    : SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE;
}

function unavailableResponse({
  booking = null,
  generatedAt = new Date(),
  status = SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
  reason = "scheduling_evidence_unavailable"
} = {}) {
  return {
    authoritative: true,
    generated_at: generatedAt.toISOString(),
    overall_status: status,
    reason,
    booking: booking
      ? {
          booking_id: Number(booking.id) || null,
          booking_code: booking.booking_code || null,
          status: booking.status || null,
          event_date: normalizeDateOnly(booking.event_date) || null,
          event_start_time: normalizeTimeOnly(booking.event_start_time) || null,
          event_end_date: normalizeDateOnly(booking.event_end_date) || null,
          event_end_time: normalizeTimeOnly(booking.event_end_time) || null
        }
      : null,
    teams: [],
    preparation_checklist: [],
    recommendations: [
      "Complete or restore the missing trusted scheduling evidence before accepting another Service Team commitment."
    ],
    limitations: []
  };
}

async function loadCandidateBooking(bookingId, query = dbQuery) {
  const rows = await query(
    `SELECT
       b.id,
       b.booking_code,
       b.status,
       b.event_type,
       DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
       TIME_FORMAT(b.event_start_time, '%H:%i:%s') AS event_start_time,
       DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
       TIME_FORMAT(b.event_end_time, '%H:%i:%s') AS event_end_time,
       b.venue_barangay,
       b.venue_barangay_code,
       b.venue_city,
       b.venue_city_code,
       b.venue_province,
       b.venue_province_code
     FROM bookings b
     WHERE b.id = ?
     LIMIT 1`,
    [bookingId]
  );

  if (!rows.length) {
    throw Object.assign(
      new Error("Booking not found."),
      { statusCode: 404 }
    );
  }

  return rows[0];
}

async function loadMinimumBuffer(query = dbQuery) {
  const rows = await query(
    `SELECT minimum_turnaround_minutes
     FROM shop_settings
     ORDER BY id ASC
     LIMIT 1`
  );

  const value = Number(
    rows[0]?.minimum_turnaround_minutes
  );

  return ALLOWED_BUFFER_SET.has(value)
    ? value
    : null;
}

async function loadCandidateTeams(bookingId, query = dbQuery) {
  return query(
    `SELECT
       snapshot.service_team_id,
       snapshot.team_code_snapshot,
       snapshot.team_name_snapshot,
       snapshot.captured_at,
       team.team_code,
       team.team_name,
       team.available_team_count,
       team.is_active
     FROM booking_service_team_snapshots snapshot
     LEFT JOIN service_teams team
       ON team.id = snapshot.service_team_id
     WHERE snapshot.booking_id = ?
     ORDER BY snapshot.service_team_id ASC`,
    [bookingId]
  );
}

async function loadProviderPaymentReview(bookingId, query = dbQuery) {
  const rows = await query(
    `SELECT id, status, last_error, response_json, created_at, updated_at
     FROM checkout_attempts
     WHERE booking_id = ?
       AND LOWER(COALESCE(status, '')) IN
         (${UNRESOLVED_PROVIDER_STATUS_SQL})
     ORDER BY id DESC
     LIMIT 1`,
    [Number(bookingId)]
  );
  const attempt = rows[0] || null;
  if (!attempt) return null;
  let response = {};
  try {
    response = typeof attempt.response_json === "string"
      ? JSON.parse(attempt.response_json || "{}")
      : attempt.response_json || {};
  } catch (_error) {
    response = {};
  }
  return {
    checkout_attempt_id: Number(attempt.id),
    status: String(attempt.status || ""),
    reason: String(attempt.last_error || "Provider creation is unconfirmed."),
    first_attempted_at:
      response?.provider_creation?.first_attempted_at ||
      attempt.created_at ||
      null,
    last_checked_at: attempt.updated_at || null,
    release_allowed: false
  };
}

async function loadTeamCommitments({
  teamIds,
  excludeBookingId = null,
  query = dbQuery
} = {}) {
  return query(
    `SELECT DISTINCT
       b.id,
       b.booking_code,
       b.status,
       b.event_type,
       DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
       TIME_FORMAT(b.event_start_time, '%H:%i:%s') AS event_start_time,
       DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
       TIME_FORMAT(b.event_end_time, '%H:%i:%s') AS event_end_time,
       b.venue_barangay,
       b.venue_barangay_code,
       b.venue_city,
       b.venue_city_code,
       b.venue_province,
       b.venue_province_code,
       snapshot.service_team_id,
       snapshot.team_code_snapshot,
       snapshot.team_name_snapshot,
       reservation.reservation_status,
       reservation.hold_expires_at
     FROM booking_service_team_snapshots snapshot
     INNER JOIN bookings b
       ON b.id = snapshot.booking_id
     LEFT JOIN service_team_reservations reservation
       ON reservation.booking_id = snapshot.booking_id
      AND reservation.service_team_id = snapshot.service_team_id
     LEFT JOIN checkout_attempts reservation_attempt
       ON reservation_attempt.id = reservation.checkout_attempt_id
     WHERE snapshot.service_team_id IN (?)
       AND (? IS NULL OR b.id <> ?)
       AND (
         (
           reservation.reservation_status IN ('awaiting_payment', 'booked')
         )
         OR (
           reservation.reservation_status = 'prepared'
           AND (
             reservation.hold_expires_at IS NULL
             OR reservation.hold_expires_at > NOW()
             OR LOWER(COALESCE(reservation_attempt.status, '')) IN
               (${UNRESOLVED_PROVIDER_STATUS_SQL})
           )
         )
         OR (
           reservation.id IS NULL
           AND LOWER(COALESCE(b.status, '')) IN ('pending', 'confirmed')
         )
       )
     ORDER BY b.event_date ASC, b.event_start_time ASC, b.id ASC`,
    [teamIds, excludeBookingId, excludeBookingId]
  );
}

async function loadActiveBookingsMissingTeamSnapshots({
  excludeBookingId = null,
  relevantStartDate = null,
  relevantEndDate = null,
  query = dbQuery
} = {}) {
  return query(
    `SELECT b.id,
            b.booking_code,
            b.event_date,
            b.event_end_date,
            b.event_start_time,
            b.event_end_time,
            b.status
     FROM bookings b
     WHERE (? IS NULL OR b.id <> ?)
       AND (? IS NULL OR DATE(COALESCE(b.event_end_date, b.event_date)) >= ?)
       AND (? IS NULL OR DATE(b.event_date) <= ?)
       AND (
         LOWER(COALESCE(b.status, '')) IN ('pending', 'confirmed')
         OR EXISTS (
           SELECT 1
           FROM service_team_reservations team_hold
           WHERE team_hold.booking_id = b.id
             AND (
               team_hold.reservation_status IN ('awaiting_payment', 'booked')
               OR (
               team_hold.reservation_status = 'prepared'
                 AND (
                   team_hold.hold_expires_at > NOW()
                   OR EXISTS (
                     SELECT 1 FROM checkout_attempts team_attempt
                     WHERE team_attempt.id = team_hold.checkout_attempt_id
                       AND LOWER(COALESCE(team_attempt.status, '')) IN
                         (${UNRESOLVED_PROVIDER_STATUS_SQL})
                   )
                 )
               )
             )
         )
       )
       AND EXISTS (
         SELECT 1
         FROM booking_service_selections selection
         WHERE selection.booking_id = b.id
       )
       AND (
         NOT EXISTS (
           SELECT 1
           FROM booking_service_team_snapshots snapshot
           WHERE snapshot.booking_id = b.id
         )
         OR EXISTS (
           SELECT 1
           FROM booking_service_selections unmapped_selection
           WHERE unmapped_selection.booking_id = b.id
             AND NOT EXISTS (
               SELECT 1
               FROM booking_service_team_snapshots mapped_snapshot
               WHERE mapped_snapshot.booking_id = b.id
                 AND mapped_snapshot.service_team_id = CAST(
                   JSON_UNQUOTE(JSON_EXTRACT(
                     CASE
                       WHEN JSON_VALID(unmapped_selection.selection_json)
                       THEN unmapped_selection.selection_json
                       ELSE '{}'
                     END,
                     '$.service_team_snapshot.service_team_id'
                   )) AS UNSIGNED
                 )
             )
         )
       )
     ORDER BY b.event_date ASC, b.event_start_time ASC, b.id ASC`,
    [
      excludeBookingId,
      excludeBookingId,
      relevantStartDate,
      relevantStartDate,
      relevantEndDate,
      relevantEndDate
    ]
  );
}

async function loadServiceFacts(bookingIds, query = dbQuery) {
  if (!bookingIds.length) return [];

  return query(
    `SELECT
       selection.id AS selection_id,
       selection.booking_id,
       selection.service_id,
       selection.service_name_snapshot,
       selection.category_snapshot,
       selection.package_id,
       selection.source_type,
       selection.quantity,
       selection.duration_hours,
       selection.preparation_minutes AS snapshot_preparation_minutes,
       selection.setup_minutes AS snapshot_setup_minutes,
       selection.timing_source,
       selection.selection_json
     FROM booking_service_selections selection
     WHERE selection.booking_id IN (?)
     ORDER BY selection.booking_id ASC, selection.id ASC`,
    [bookingIds]
  );
}

async function loadPreparationRentals(bookingId, query = dbQuery) {
  return query(
    `SELECT id, inventory_id, item_name, qty
     FROM booking_items
     WHERE booking_id = ?
     ORDER BY id ASC`,
    [bookingId]
  );
}

function trustedTiming(service = {}) {
  const snapshotPreparation = Number(
    service.snapshot_preparation_minutes
  );
  const snapshotSetup = Number(
    service.snapshot_setup_minutes
  );
  const snapshotConfigured =
    service.snapshot_preparation_minutes !== null &&
    service.snapshot_setup_minutes !== null &&
    Number.isInteger(snapshotPreparation) &&
    snapshotPreparation >= 0 &&
    Number.isInteger(snapshotSetup) &&
    snapshotSetup >= 0 &&
    normalizedStatus(service.timing_source) === "service_config";

  if (snapshotConfigured) {
    return {
      preparation_minutes: snapshotPreparation,
      setup_minutes: snapshotSetup,
      timing_source: "booking_service_config_snapshot"
    };
  }

  return null;
}

function selectionTeamSnapshot(service = {}) {
  try {
    const selection = typeof service.selection_json === "string"
      ? JSON.parse(service.selection_json || "{}")
      : service.selection_json || {};
    const snapshot = selection.service_team_snapshot || {};
    const serviceTeamId = positiveInteger(snapshot.service_team_id);
    const teamCode = String(snapshot.team_code || "").trim().toUpperCase();
    if (!serviceTeamId || !BUSINESS_TEAM_CODE_SET.has(teamCode)) return null;
    return {
      service_team_id: serviceTeamId,
      team_code: teamCode,
      team_name: String(snapshot.team_name || "Service Team").slice(0, 160)
    };
  } catch (_error) {
    return null;
  }
}

function servicesByBooking(serviceRows = []) {
  const result = new Map();

  for (const service of serviceRows) {
    const bookingId = Number(service.booking_id);
    if (!result.has(bookingId)) result.set(bookingId, []);
    result.get(bookingId).push(service);
  }

  return result;
}

function requirementsForTeam({
  bookingId,
  teamId,
  snapshotTeamIds,
  serviceMap
} = {}) {
  const services = serviceMap.get(Number(bookingId)) || [];
  const requirements = [];
  const seenServices = new Set();
  let mappingIncomplete = false;

  for (const service of services) {
    const serviceId = positiveInteger(service.service_id);
    const teamSnapshot = selectionTeamSnapshot(service);
    const assignedTeamId = teamSnapshot?.service_team_id || null;

    if (
      !teamSnapshot ||
      !assignedTeamId ||
      !snapshotTeamIds.has(assignedTeamId)
    ) {
      mappingIncomplete = true;
      continue;
    }

    if (assignedTeamId !== Number(teamId)) continue;
    if (seenServices.has(serviceId)) continue;
    seenServices.add(serviceId);

    const timing = trustedTiming(service);
    requirements.push({
      service_id: serviceId,
      service_name:
        service.service_name_snapshot ||
        `Service ${serviceId}`,
      category:
        service.category_snapshot ||
        "Service",
      preparation_minutes:
        timing?.preparation_minutes ?? null,
      setup_minutes:
        timing?.setup_minutes ?? null,
      timing_source:
        timing?.timing_source ?? null,
      package_id:
        positiveInteger(service.package_id),
      source_type:
        service.source_type || "standalone"
    });
  }

  return {
    requirements,
    mappingIncomplete
  };
}

function checklistFromFacts({
  candidateServices = [],
  rentalRows = [],
  teamResults = [],
  candidateBookingId = null,
  serviceMap = null,
  rentalRowsByBooking = null
} = {}) {
  const resolvedCandidateId = positiveInteger(candidateBookingId);
  const servicesById = serviceMap instanceof Map
    ? serviceMap
    : new Map(resolvedCandidateId ? [[resolvedCandidateId, candidateServices]] : []);
  const rentalsById = rentalRowsByBooking instanceof Map
    ? rentalRowsByBooking
    : new Map(resolvedCandidateId ? [[resolvedCandidateId, rentalRows]] : []);
  const groups = [];
  const seenGroups = new Set();

  for (const team of teamResults) {
    const actionable = actionableServiceTeamTransitions(team, [
      SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
    ]);

    for (const entry of actionable) {
      const targetBookingId = positiveInteger(entry.target_booking?.booking_id);
      if (!targetBookingId) continue;
      const groupKey = `${team.service_team_id}:${entry.direction}:${targetBookingId}`;
      if (seenGroups.has(groupKey)) continue;
      seenGroups.add(groupKey);

      const timeline = entry.transition?.timeline || {};
      const serviceItems = [];
      const seenServices = new Set();

      for (const service of servicesById.get(targetBookingId) || []) {
        const serviceId = positiveInteger(service.service_id);
        if (!serviceId || seenServices.has(serviceId)) continue;
        const serviceTeam = selectionTeamSnapshot(service);
        if (Number(serviceTeam?.service_team_id) !== Number(team.service_team_id)) continue;
        seenServices.add(serviceId);

        const timing = trustedTiming(service);
        let selection = {};
        try {
          selection = typeof service.selection_json === "string"
            ? JSON.parse(service.selection_json || "{}")
            : service.selection_json || {};
        } catch (_error) {
          selection = {};
        }
        const selectedDishes = (Array.isArray(selection.dish_groups) ? selection.dish_groups : [])
          .flatMap(group => Array.isArray(group?.dishes) ? group.dishes : [])
          .map(dish => String(dish?.dish_name || "").trim())
          .filter(Boolean);
        const trustedContents = [
          ...(Array.isArray(selection.materials) ? selection.materials : []),
          ...(Array.isArray(selection.inclusions) ? selection.inclusions : []),
          selection.service_details?.equipment_details
        ]
          .map(value => typeof value === "string"
            ? value.trim()
            : String(value?.name || value?.item_name || "").trim())
          .filter(Boolean);
        const facts = [
          selection.serving_style_name
            ? `Serving style: ${String(selection.serving_style_name).trim()}`
            : "",
          selectedDishes.length ? `Selected menu: ${selectedDishes.join(", ")}` : "",
          trustedContents.length ? `Materials or equipment: ${trustedContents.join(", ")}` : "",
          timeline.preparation_deadline_at
            ? `Preparation must be complete by ${timeline.preparation_deadline_at}`
            : "",
          timeline.latest_departure_at
            ? `Leave Party Shop no later than ${timeline.latest_departure_at}`
            : ""
        ].filter(Boolean);

        serviceItems.push({
          type: "service",
          service_id: serviceId,
          service_name: String(service.service_name_snapshot || `Service ${serviceId}`).slice(0, 160),
          team_code: serviceTeam?.team_code || null,
          preparation_minutes: timing?.preparation_minutes ?? null,
          setup_minutes: timing?.setup_minutes ?? null,
          timing_source: timing?.timing_source ?? null,
          instruction: facts.length
            ? facts.join(". ")
            : "Review the trusted service selection and calculated deadline."
        });
      }

      const rentalItems = (rentalsById.get(targetBookingId) || []).map(item => ({
        type: "rental",
        inventory_id: positiveInteger(item.inventory_id),
        item_name: String(item.item_name || "Rental item").slice(0, 160),
        quantity: Math.max(0, Number(item.qty || 0)),
        availability_status: "NOT_EVALUATED",
        instruction: timeline.latest_departure_at
          ? `Stage this booked quantity before departure at ${timeline.latest_departure_at}.`
          : "Stage the booked quantity before the calculated departure deadline."
      }));

      groups.push({
        type: "preparation_group",
        direction: entry.direction,
        service_team_id: Number(team.service_team_id),
        team_name: team.team_name || "Service Team",
        booking_id: targetBookingId,
        booking_code: entry.target_booking?.booking_code || null,
        title: `Preparation for ${entry.target_booking?.booking_code || `Booking ${targetBookingId}`}`,
        transition_status: entry.transition.status,
        preparation_deadline_at: timeline.preparation_deadline_at || null,
        latest_departure_at: timeline.latest_departure_at || null,
        required_arrival_at: timeline.required_arrival_at || null,
        items: [...serviceItems, ...rentalItems]
      });
    }
  }

  return groups;
}

function recommendationsForTeams(teams = []) {
  const recommendations = [];

  for (const team of teams) {
    if (team.status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT) {
      recommendations.push(
        `${team.team_name}: assign another available team lane or adjust one of the event times.`
      );
    } else if (team.status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED) {
      recommendations.push(
        `${team.team_name}: stage preparation before the assigned team returns to Party Shop.`
      );
    } else if (team.status === SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY) {
      recommendations.push(
        `${team.team_name}: review missing capacity, timing, lifecycle, or venue evidence.`
      );
    } else if (team.status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE) {
      recommendations.push(
        `${team.team_name}: retry when OpenRouteService is available.`
      );
    }
  }

  return recommendations.length
    ? recommendations
    : [
        "The deterministic Service Team schedule has no operational conflict."
      ];
}

function createServiceTeamSchedulingEvidenceService({
  query = dbQuery,
  now = () => new Date()
} = {}) {
  return async function loadServiceTeamSchedulingEvidence(bookingIdValue) {
    const bookingId = positiveInteger(bookingIdValue);
    if (!bookingId) {
      throw Object.assign(
        new Error("A valid Booking ID is required."),
        { statusCode: 400 }
      );
    }

    const generatedAt = now();
    let candidate;

    try {
      candidate = await loadCandidateBooking(bookingId, query);
    } catch (error) {
      if (error?.statusCode === 404) throw error;
      return unavailableResponse({
        generatedAt,
        status: databaseEvidenceStatus(error),
        reason: "candidate_booking_evidence_unavailable"
      });
    }

    const candidateStatus = normalizedStatus(candidate.status);
    if (!ACTIVE_COMMITMENT_STATUSES.has(candidateStatus)) {
      return unavailableResponse({
        booking: candidate,
        generatedAt,
        status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        reason: KNOWN_NON_COMMITMENT_STATUSES.has(candidateStatus)
          ? `booking_status_${candidateStatus}_is_not_an_active_commitment`
          : "booking_status_semantics_unknown"
      });
    }

    const startDate = normalizeDateOnly(candidate.event_date);
    const endDate = normalizeDateOnly(candidate.event_end_date);
    const startTime = normalizeTimeOnly(candidate.event_start_time);
    const endTime = normalizeTimeOnly(candidate.event_end_time);

    if (!startDate || !endDate || !startTime || !endTime) {
      return unavailableResponse({
        booking: candidate,
        generatedAt,
        reason: "candidate_booking_schedule_incomplete"
      });
    }

    try {
      const [minimumBufferMinutes, candidateTeamRows, rentalRows, providerPaymentReview] =
        await Promise.all([
          loadMinimumBuffer(query),
          loadCandidateTeams(bookingId, query),
          loadPreparationRentals(bookingId, query),
          loadProviderPaymentReview(bookingId, query)
        ]);

      if (minimumBufferMinutes === null) {
        return unavailableResponse({
          booking: candidate,
          generatedAt,
          reason: "service_booking_interval_unavailable"
        });
      }

      if (!candidateTeamRows.length) {
        return unavailableResponse({
          booking: candidate,
          generatedAt,
          reason: "booking_service_team_snapshot_unavailable"
        });
      }

      const teamIds = [
        ...new Set(
          candidateTeamRows
            .map(row => positiveInteger(row.service_team_id))
            .filter(Boolean)
        )
      ];

      const [nearbyRows, missingSnapshotRows] = await Promise.all([
        loadTeamCommitments({
        teamIds,
        excludeBookingId: bookingId,
        query
        }),
        loadActiveBookingsMissingTeamSnapshots({
          excludeBookingId: bookingId,
          relevantStartDate: startDate,
          relevantEndDate: endDate,
          query
        })
      ]);

      if (missingSnapshotRows.length) {
        return unavailableResponse({
          booking: candidate,
          generatedAt,
          reason: "active_historical_service_booking_missing_team_snapshot"
        });
      }

      if (nearbyRows.some(row =>
        normalizedStatus(row.reservation_status) === "prepared" && !row.hold_expires_at
      )) {
        return unavailableResponse({
          booking: candidate,
          generatedAt,
          reason: "prepared_service_team_hold_expiry_unavailable"
        });
      }

      const bookingIds = [
        ...new Set([
          bookingId,
          ...nearbyRows
            .map(row => positiveInteger(row.id))
            .filter(Boolean)
        ])
      ];

      const serviceRows = await loadServiceFacts(bookingIds, query);
      const serviceMap = servicesByBooking(serviceRows);
      const snapshotsByBooking = new Map();

      for (const row of nearbyRows) {
        const id = Number(row.id);
        if (!snapshotsByBooking.has(id)) {
          snapshotsByBooking.set(id, new Set());
        }
        snapshotsByBooking.get(id).add(
          Number(row.service_team_id)
        );
      }

      snapshotsByBooking.set(
        bookingId,
        new Set(teamIds)
      );

      const teamResults = [];

      for (const teamRow of candidateTeamRows) {
        const teamId = positiveInteger(teamRow.service_team_id);
        const teamCode = String(
          teamRow.team_code_snapshot || teamRow.team_code || ""
        ).toUpperCase();
        const teamName = String(
          teamRow.team_name_snapshot || teamRow.team_name || "Service Team"
        ).slice(0, 160);
        const availableTeamCount =
          teamRow.available_team_count === null
            ? null
            : positiveInteger(teamRow.available_team_count);

        const base = {
          service_team_id: teamId,
          team_code: teamCode || null,
          team_name: teamName,
          available_team_count: availableTeamCount,
          commitment_units_for_booking: 1,
          snapshot_source: "booking_service_team_snapshots"
        };

        if (
          !teamId ||
          !BUSINESS_TEAM_CODE_SET.has(teamCode) ||
          Number(teamRow.is_active) !== 1 ||
          availableTeamCount === null
        ) {
          teamResults.push({
            ...base,
            status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
            reason: availableTeamCount === null
              ? "available_team_count_unavailable"
              : "business_service_team_unavailable"
          });
          continue;
        }

        const candidateRequirementResult = requirementsForTeam({
          bookingId,
          teamId,
          snapshotTeamIds: snapshotsByBooking.get(bookingId),
          serviceMap
        });

        const nearbyForTeam = nearbyRows.filter(
          row =>
            Number(row.service_team_id) === teamId &&
            Number(row.id) !== bookingId
        );

        const unknownLifecycle = nearbyForTeam.find(row => {
          const value = normalizedStatus(row.status);
          return !ACTIVE_COMMITMENT_STATUSES.has(value) &&
            !KNOWN_NON_COMMITMENT_STATUSES.has(value);
        });

        if (unknownLifecycle) {
          teamResults.push({
            ...base,
            status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
            reason: "nearby_booking_status_semantics_unknown",
            affected_booking_id: Number(unknownLifecycle.id) || null
          });
          continue;
        }

        const activeNearby = nearbyForTeam.filter(row =>
          ACTIVE_COMMITMENT_STATUSES.has(normalizedStatus(row.status))
        );

        const commitments = activeNearby.map(row => {
          const requirementResult = requirementsForTeam({
            bookingId: row.id,
            teamId,
            snapshotTeamIds:
              snapshotsByBooking.get(Number(row.id)) || new Set([teamId]),
            serviceMap
          });

          return {
            ...row,
            booking_id: Number(row.id),
            requirements: requirementResult.mappingIncomplete
              ? [
                  ...requirementResult.requirements,
                  {
                    service_id: null,
                    service_name: "Unmapped booked service",
                    preparation_minutes: null,
                    setup_minutes: null,
                    timing_source: null
                  }
                ]
              : requirementResult.requirements
          };
        });

        const candidateRequirements = candidateRequirementResult.mappingIncomplete
          ? [
              ...candidateRequirementResult.requirements,
              {
                service_id: null,
                service_name: "Unmapped booked service",
                preparation_minutes: null,
                setup_minutes: null,
                timing_source: null
              }
            ]
          : candidateRequirementResult.requirements;

        const assignment = await assignCommitmentsToCapacity({
          candidate: {
            ...candidate,
            booking_id: bookingId,
            requirements: candidateRequirements
          },
          existingCommitments: commitments,
          availableTeamCount,
          minimumBufferMinutes
        });

        teamResults.push({
          ...base,
          ...assignment,
          service_requirements: candidateRequirements,
          minimum_buffer_minutes: minimumBufferMinutes
        });
      }

      const preparationBookingIds = [...new Set(
        teamResults.flatMap(team =>
          actionableServiceTeamTransitions(team, [
            SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
          ])
            .map(entry => positiveInteger(entry.target_booking?.booking_id))
            .filter(Boolean)
        )
      )];
      const rentalRowsByBooking = new Map([[bookingId, rentalRows]]);
      await Promise.all(
        preparationBookingIds
          .filter(id => id !== bookingId)
          .map(async id => {
            rentalRowsByBooking.set(id, await loadPreparationRentals(id, query));
          })
      );

      const checklist = checklistFromFacts({
        candidateServices: serviceMap.get(bookingId) || [],
        rentalRows,
        teamResults,
        candidateBookingId: bookingId,
        serviceMap,
        rentalRowsByBooking
      });

      return {
        authoritative: true,
        generated_at: generatedAt.toISOString(),
        overall_status: overallSchedulingStatus(teamResults),
        reason: null,
        booking: {
          booking_id: bookingId,
          booking_code: candidate.booking_code || null,
          status: candidate.status || null,
          event_date: startDate,
          event_start_time: startTime,
          event_end_date: endDate,
          event_end_time: endTime
        },
        scheduling_policy: {
          minimum_buffer_minutes: minimumBufferMinutes,
          transition_basis: "event_interval_plus_booking_gap_preparation_and_setup",
          capacity_model: "anonymous_team_lanes"
        },
        teams: teamResults,
        provider_payment_review: providerPaymentReview
          ? {
              ...providerPaymentReview,
              affected_service_teams: teamResults.map(team => ({
                service_team_id: team.service_team_id,
                team_code: team.team_code,
                team_name: team.team_name
              }))
            }
          : null,
        preparation_checklist: checklist,
        recommendations: recommendationsForTeams(teamResults),
        limitations: [
          "Rental availability is not evaluated by this service-team scheduler.",
          "Availability is enforced again under Service Team row locks at checkout."
        ]
      };
    } catch (error) {
      return unavailableResponse({
        booking: candidate,
        generatedAt,
        status: databaseEvidenceStatus(error),
        reason: "service_team_scheduling_evidence_unavailable"
      });
    }
  };
}

const loadServiceTeamSchedulingEvidence =
  createServiceTeamSchedulingEvidenceService();

module.exports = {
  ACTIVE_COMMITMENT_STATUSES,
  KNOWN_NON_COMMITMENT_STATUSES,
  databaseEvidenceStatus,
  unavailableResponse,
  loadCandidateBooking,
  loadMinimumBuffer,
  loadCandidateTeams,
  loadProviderPaymentReview,
  loadTeamCommitments,
  loadActiveBookingsMissingTeamSnapshots,
  loadServiceFacts,
  loadPreparationRentals,
  servicesByBooking,
  trustedTiming,
  requirementsForTeam,
  checklistFromFacts,
  recommendationsForTeams,
  selectionTeamSnapshot,
  createServiceTeamSchedulingEvidenceService,
  loadServiceTeamSchedulingEvidence
};
