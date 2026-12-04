const { dbQuery, transactionQuery } = require("../../database/query");
const { CHECKOUT_HOLD_MINUTES } = require("../checkout/checkout-hold-policy");
const {
  UNRESOLVED_PROVIDER_STATUS_SQL
} = require("../checkout/checkout-attempt-status");
const {
  BUSINESS_SERVICE_TEAM_CODES,
  MAX_OPERATIONAL_MINUTES
} = require("../services/service-scheduling-configuration");
const {
  businessDateString,
  businessLocalDateTime
} = require("../../utils/shared/date-time");
const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  assignCommitmentsToCapacity,
  actionableServiceTeamTransitions,
  overallSchedulingStatus,
  positiveInteger
} = require("./service-team-scheduler");
const {
  loadMinimumBuffer,
  loadTeamCommitments,
  loadActiveBookingsMissingTeamSnapshots,
  loadServiceFacts,
  loadPreparationRentals,
  servicesByBooking,
  requirementsForTeam,
  checklistFromFacts
} = require("./service-team-scheduling-evidence");
const {
  logMissingHistoricalServiceTeamSnapshots
} = require("./service-team-snapshot-diagnostics");

const BUSINESS_TEAM_CODES = new Set(BUSINESS_SERVICE_TEAM_CODES);
const PROCEED_STATUSES = new Set([
  SERVICE_TEAM_SCHEDULING_STATUS.CLEAR,
  SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
]);

function schedulerError(result) {
  const status = result?.overall_status || SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY;
  const error = new Error(
    status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
      ? "The selected service schedule is no longer available. Please choose another date or time."
      : status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
        ? "Schedule check is temporarily unavailable. Please try again."
        : "We can't check this service's schedule yet. Please try again later or contact us."
  );
  error.statusCode = status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE ? 503 : 409;
  error.code = `SERVICE_TEAM_${status}`;
  error.scheduling = result;
  return error;
}

function txQuery(connection) {
  return (sql, params = []) => transactionQuery(connection, sql, params);
}

function uniqueServiceIds(services = []) {
  return [...new Set((Array.isArray(services) ? services : [])
    .map(service => positiveInteger(service?.service_id))
    .filter(Boolean))].sort((left, right) => left - right);
}

function serviceTeamTimingWindowMinutes(requirements, fallbackMinutes) {
  if (!Array.isArray(requirements) || !requirements.length) {
    return fallbackMinutes;
  }
  let preparationMinutes = 0;
  let setupMinutes = 0;
  for (const requirement of requirements) {
    const preparation = Number(requirement?.preparation_minutes);
    const setup = Number(requirement?.setup_minutes);
    if (
      !Number.isInteger(preparation) || preparation < 0 ||
      !Number.isInteger(setup) || setup < 0
    ) {
      return fallbackMinutes;
    }
    preparationMinutes = Math.max(preparationMinutes, preparation);
    setupMinutes = Math.max(setupMinutes, setup);
  }
  return preparationMinutes + setupMinutes;
}

function serviceTeamCommitmentCanAffectCandidate({
  candidate,
  candidateRequirements,
  commitment,
  commitmentRequirements,
  minimumBufferMinutes
} = {}) {
  const buffer = Number(minimumBufferMinutes);
  const candidateStart = businessLocalDateTime(
    candidate?.event_date,
    candidate?.event_start_time
  );
  const candidateEnd = businessLocalDateTime(
    candidate?.event_end_date || candidate?.event_date,
    candidate?.event_end_time
  );
  if (
    !candidateStart || !candidateEnd || candidateEnd <= candidateStart ||
    !Number.isInteger(buffer) || buffer < 0
  ) {
    return true;
  }

  const commitmentStart = businessLocalDateTime(
    commitment?.event_date,
    commitment?.event_start_time
  ) || businessLocalDateTime(commitment?.event_date, "00:00:00");
  const commitmentEndDate = commitment?.event_end_date || commitment?.event_date;
  const commitmentEnd = businessLocalDateTime(
    commitmentEndDate,
    commitment?.event_end_time
  ) || businessLocalDateTime(commitmentEndDate, "23:59:59");
  if (!commitmentStart || !commitmentEnd) return true;

  const maximumUnknownTimingMinutes = MAX_OPERATIONAL_MINUTES * 2;
  if (commitmentEnd <= candidateStart) {
    const candidateTimingMinutes = serviceTeamTimingWindowMinutes(
      candidateRequirements,
      maximumUnknownTimingMinutes
    );
    const earliestRelevantEnd = new Date(
      candidateStart.getTime() - (buffer + candidateTimingMinutes) * 60000
    );
    return commitmentEnd > earliestRelevantEnd;
  }

  if (commitmentStart >= candidateEnd) {
    const commitmentTimingMinutes = serviceTeamTimingWindowMinutes(
      commitmentRequirements,
      maximumUnknownTimingMinutes
    );
    const latestRelevantStart = new Date(
      candidateEnd.getTime() + (buffer + commitmentTimingMinutes) * 60000
    );
    return commitmentStart < latestRelevantStart;
  }

  return true;
}

function serviceTeamRelevantDateBounds(candidate, minimumBufferMinutes) {
  const candidateStart = businessLocalDateTime(
    candidate?.event_date,
    candidate?.event_start_time
  );
  const candidateEnd = businessLocalDateTime(
    candidate?.event_end_date || candidate?.event_date,
    candidate?.event_end_time
  );
  const buffer = Number(minimumBufferMinutes);
  if (
    !candidateStart || !candidateEnd || candidateEnd <= candidateStart ||
    !Number.isInteger(buffer) || buffer < 0
  ) {
    return { startDate: null, endDate: null };
  }

  const maximumUnknownTimingMinutes = MAX_OPERATIONAL_MINUTES * 2;
  return {
    startDate: businessDateString(new Date(
      candidateStart.getTime() - (buffer + maximumUnknownTimingMinutes) * 60000
    )),
    endDate: businessDateString(new Date(
      candidateEnd.getTime() + (buffer + maximumUnknownTimingMinutes) * 60000
    ))
  };
}

function buildTrustedPreparationChecklist({ services = [], items = [], teamResults = [] } = {}) {
  const checklist = [];

  for (const team of teamResults) {
    for (const entry of actionableServiceTeamTransitions(team, [
      SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
    ])) {
      if (entry.direction !== "previous_to_candidate") continue;
      const timeline = entry.transition?.timeline || {};
      const targetLabel = entry.target_booking?.booking_code ||
        (entry.direction === "previous_to_candidate" ? "this booking" : "the next booking");
      const groupItems = [];

      if (entry.direction === "previous_to_candidate") {
        for (const service of services) {
          const serviceId = positiveInteger(service?.service_id);
          const requirement = (team.service_requirements || [])
            .find(item => Number(item.service_id) === serviceId);
          if (!serviceId || !requirement) continue;
          const selectedDishes = (Array.isArray(service.dish_groups) ? service.dish_groups : [])
            .flatMap(group => Array.isArray(group?.dishes) ? group.dishes : [])
            .map(dish => String(dish?.dish_name || "").trim())
            .filter(Boolean);
          const trustedContents = [
            ...(Array.isArray(service.materials) ? service.materials : []),
            ...(Array.isArray(service.inclusions) ? service.inclusions : []),
            service.service_details?.equipment_details
          ]
            .map(value => typeof value === "string"
              ? value.trim()
              : String(value?.name || value?.item_name || "").trim())
            .filter(Boolean);
          groupItems.push({
            type: "service",
            service_id: serviceId,
            service_name: String(service.service_name || `Service ${serviceId}`).slice(0, 160),
            serving_style: String(service.serving_style_name || "").trim() || null,
            selected_menu: selectedDishes,
            trusted_contents: trustedContents,
            preparation_minutes: requirement.preparation_minutes,
            setup_minutes: requirement.setup_minutes,
            instruction: timeline.latest_departure_at
              ? `Prepare the trusted selection and leave Party Shop by ${timeline.latest_departure_at}.`
              : "Prepare the trusted service selection before departure."
          });
        }
        for (const item of items) {
          const quantity = Number(item?.qty || item?.quantity || 0);
          const name = String(item?.item_name || item?.name || "").trim();
          if (!name || !Number.isFinite(quantity) || quantity <= 0) continue;
          groupItems.push({
            type: "rental",
            inventory_id: positiveInteger(item.inventory_id),
            item_name: name.slice(0, 160),
            quantity,
            instruction: "Stage the booked quantity before the calculated departure deadline."
          });
        }
      }

      checklist.push({
        type: "preparation_group",
        direction: entry.direction,
        service_team_id: team.service_team_id,
        team_name: team.team_name,
        booking_id: entry.target_booking?.booking_id || null,
        booking_code: entry.target_booking?.booking_code || null,
        title: `Preparation for ${targetLabel}`,
        transition_status: entry.transition.status,
        preparation_deadline_at: timeline.preparation_deadline_at || null,
        latest_departure_at: timeline.latest_departure_at || null,
        required_arrival_at: timeline.required_arrival_at || null,
        items: groupItems
      });
    }
  }

  return checklist;
}

async function resolveRequiredServiceTeamsInTransaction(
  connection,
  services = [],
  { lockRows = false, query = null } = {}
) {
  const serviceIds = uniqueServiceIds(services);
  if (!serviceIds.length) return [];

  const runQuery = query || txQuery(connection);
  const rows = await runQuery(
    `SELECT s.id AS service_id,
            s.service_name,
            s.preparation_minutes,
            s.setup_minutes,
            sta.service_team_id,
            st.team_code,
            st.team_name,
            st.available_team_count,
            st.is_active
     FROM services s
     LEFT JOIN service_team_assignments sta
       ON sta.service_id = s.id
      AND sta.is_active = 1
     LEFT JOIN service_teams st
       ON st.id = sta.service_team_id
     WHERE s.id IN (?)
     ORDER BY s.id ASC${lockRows ? " FOR UPDATE" : ""}`,
    [serviceIds]
  );

  const byService = new Map(rows.map(row => [Number(row.service_id), row]));
  const teams = new Map();

  for (const serviceId of serviceIds) {
    const row = byService.get(serviceId);
    const teamId = positiveInteger(row?.service_team_id);
    const teamCode = String(row?.team_code || "").trim().toUpperCase();
    const preparationMinutes = Number(row?.preparation_minutes);
    const setupMinutes = Number(row?.setup_minutes);
    if (
      !row || !teamId || Number(row.is_active) !== 1 ||
      !BUSINESS_TEAM_CODES.has(teamCode)
    ) {
      throw Object.assign(
        new Error("We can't check this service's schedule yet. Please try again later or contact us."),
        { statusCode: 409, code: "SERVICE_TEAM_ASSIGNMENT_REQUIRED" }
      );
    }
    if (!teams.has(teamId)) {
      teams.set(teamId, {
        service_team_id: teamId,
        team_code: teamCode,
        team_name: String(row.team_name || "Service Team"),
        requirements: []
      });
    }
    teams.get(teamId).requirements.push({
      service_id: serviceId,
      service_name: String(row.service_name || `Service ${serviceId}`),
      preparation_minutes: Number.isInteger(preparationMinutes) && preparationMinutes >= 0
        ? preparationMinutes
        : null,
      setup_minutes: Number.isInteger(setupMinutes) && setupMinutes >= 0
        ? setupMinutes
        : null,
      timing_source: "service_config"
    });
  }

  return [...teams.values()].sort((left, right) => left.service_team_id - right.service_team_id);
}

async function lockServiceTeamsInTransaction(
  connection,
  requiredTeams,
  { lockRows = true, query = null } = {}
) {
  const ids = requiredTeams.map(team => team.service_team_id).sort((a, b) => a - b);
  const runQuery = query || txQuery(connection);
  const rows = await runQuery(
    `SELECT id, team_code, team_name, available_team_count, is_active
     FROM service_teams
     WHERE id IN (?)
     ORDER BY id ASC${lockRows ? " FOR UPDATE" : ""}`,
    [ids]
  );
  if (rows.length !== ids.length) {
    throw schedulerError({ overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY });
  }
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  return requiredTeams.map(team => {
    const row = byId.get(team.service_team_id);
    const count = Number(row?.available_team_count);
    if (
      Number(row?.is_active) !== 1 ||
      !BUSINESS_TEAM_CODES.has(String(row?.team_code || "").toUpperCase()) ||
      !Number.isInteger(count) || count <= 0
    ) {
      throw schedulerError({ overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY });
    }
    return { ...team, available_team_count: count };
  });
}

async function removeExpiredPreparedReservationsInTransaction(connection, teamIds) {
  if (!teamIds.length) return 0;
  const result = await transactionQuery(
    connection,
    `DELETE reservation
     FROM service_team_reservations reservation
     LEFT JOIN checkout_attempts attempt
       ON attempt.id = reservation.checkout_attempt_id
     WHERE reservation.service_team_id IN (?)
       AND reservation.reservation_status = 'prepared'
       AND reservation.hold_expires_at IS NOT NULL
       AND reservation.hold_expires_at <= NOW()
       AND (
         attempt.id IS NULL
         OR LOWER(COALESCE(attempt.status, '')) NOT IN
           (${UNRESOLVED_PROVIDER_STATUS_SQL})
       )`,
    [teamIds]
  );
  return Number(result?.affectedRows || 0);
}

function createServiceTeamReservationService({
  holdMinutes = CHECKOUT_HOLD_MINUTES,
  readQuery = dbQuery
} = {}) {
  async function checkRequiredTeamsInTransaction(connection, {
    candidate,
    services,
    preparationItems = [],
    excludeBookingId = null,
    requiredTeamsOverride = null,
    readOnly = false,
    queryOverride = null,
    throwOnUnavailable = true
  }) {
    const query = queryOverride || txQuery(connection);
    const requiredTeams = Array.isArray(requiredTeamsOverride)
      ? requiredTeamsOverride
      : await resolveRequiredServiceTeamsInTransaction(connection, services, {
          query,
          lockRows: false
        });
    if (!requiredTeams.length) {
      return { scheduler_covered: false, overall_status: null, teams: [], required_teams: [] };
    }

    let lockedTeams = await lockServiceTeamsInTransaction(
      connection,
      requiredTeams,
      { lockRows: !readOnly, query }
    );
    if (!Array.isArray(requiredTeamsOverride)) {
      const verifiedTeams = await resolveRequiredServiceTeamsInTransaction(
        connection,
        services,
        { lockRows: !readOnly, query }
      );
      const expectedIds = lockedTeams.map(team => team.service_team_id).join(",");
      const verifiedIds = verifiedTeams.map(team => team.service_team_id).join(",");
      if (expectedIds !== verifiedIds) {
        throw schedulerError({
          overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
          reason: "service_team_assignment_changed_during_checkout"
        });
      }
      const capacityById = new Map(lockedTeams.map(team => [team.service_team_id, team.available_team_count]));
      lockedTeams = verifiedTeams.map(team => ({
        ...team,
        available_team_count: capacityById.get(team.service_team_id)
      }));
    }
    const teamIds = lockedTeams.map(team => team.service_team_id);
    if (!readOnly) {
      await removeExpiredPreparedReservationsInTransaction(connection, teamIds);
    }

    const minimumBufferMinutes = await loadMinimumBuffer(query);
    const commitmentRows = await loadTeamCommitments({ teamIds, excludeBookingId, query });
    const relevantDateBounds = serviceTeamRelevantDateBounds(
      candidate,
      minimumBufferMinutes
    );
    const missingSnapshotRows = await loadActiveBookingsMissingTeamSnapshots({
      excludeBookingId,
      relevantStartDate: relevantDateBounds.startDate,
      relevantEndDate: relevantDateBounds.endDate,
      query
    });
    const relevantMissingSnapshotRows = missingSnapshotRows.filter(row =>
      lockedTeams.some(team => serviceTeamCommitmentCanAffectCandidate({
        candidate,
        candidateRequirements: team.requirements,
        commitment: row,
        commitmentRequirements: null,
        minimumBufferMinutes
      }))
    );
    logMissingHistoricalServiceTeamSnapshots({
      candidate,
      excludeBookingId,
      missingSnapshotRows: relevantMissingSnapshotRows
    });
    if (minimumBufferMinutes === null || relevantMissingSnapshotRows.length) {
      throw schedulerError({
        overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        reason: minimumBufferMinutes === null
          ? "service_booking_interval_unavailable"
          : "active_historical_service_booking_missing_team_snapshot"
      });
    }

    const candidateCommitment = {
      ...candidate,
      commitment_key: "candidate"
    };
    const teamById = new Map(
      lockedTeams.map(team => [team.service_team_id, team])
    );
    const potentiallyRelevantRows = commitmentRows.filter(row => {
      const team = teamById.get(Number(row.service_team_id));
      return serviceTeamCommitmentCanAffectCandidate({
        candidate: candidateCommitment,
        candidateRequirements: team?.requirements || [],
        commitment: row,
        commitmentRequirements: null,
        minimumBufferMinutes
      });
    });
    const bookingIds = [...new Set(potentiallyRelevantRows.map(row => positiveInteger(row.id)).filter(Boolean))];
    const serviceRows = await loadServiceFacts(bookingIds, query);
    const serviceMap = servicesByBooking(serviceRows);
    const snapshotTeamIdsByBooking = new Map();
    for (const row of potentiallyRelevantRows) {
      const id = Number(row.id);
      if (!snapshotTeamIdsByBooking.has(id)) snapshotTeamIdsByBooking.set(id, new Set());
      snapshotTeamIdsByBooking.get(id).add(Number(row.service_team_id));
    }

    const commitmentsByTeam = new Map();
    for (const team of lockedTeams) {
      commitmentsByTeam.set(
        team.service_team_id,
        potentiallyRelevantRows
          .filter(row => Number(row.service_team_id) === team.service_team_id)
          .map(row => {
            const mapping = requirementsForTeam({
              bookingId: row.id,
              teamId: team.service_team_id,
              snapshotTeamIds: snapshotTeamIdsByBooking.get(Number(row.id)) || new Set(),
              serviceMap
            });
            return {
              ...row,
              booking_id: Number(row.id),
              commitment_key: `booking:${Number(row.id)}`,
              requirements: mapping.mappingIncomplete
                ? [...mapping.requirements, { service_id: null, preparation_minutes: null, setup_minutes: null }]
                : mapping.requirements
            };
          })
          .filter(commitment => serviceTeamCommitmentCanAffectCandidate({
            candidate: candidateCommitment,
            candidateRequirements: team.requirements,
            commitment,
            commitmentRequirements: commitment.requirements,
            minimumBufferMinutes
          }))
      );
    }
    const invalidPreparedHold = [...commitmentsByTeam.values()]
      .flat()
      .find(row =>
        String(row.reservation_status || "").toLowerCase() === "prepared" &&
        !row.hold_expires_at
      );
    if (invalidPreparedHold) {
      throw schedulerError({
        overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        reason: "prepared_service_team_hold_expiry_unavailable"
      });
    }
    const teamResults = [];
    for (const team of lockedTeams) {
      const commitments = commitmentsByTeam.get(team.service_team_id) || [];
      const result = await assignCommitmentsToCapacity({
        candidate: { ...candidateCommitment, requirements: team.requirements },
        existingCommitments: commitments,
        availableTeamCount: team.available_team_count,
        minimumBufferMinutes
      });
      teamResults.push({
        service_team_id: team.service_team_id,
        team_code: team.team_code,
        team_name: team.team_name,
        minimum_buffer_minutes: minimumBufferMinutes,
        service_requirements: team.requirements,
        ...result
      });
    }

    const nextPreparationBookingIds = [...new Set(
      teamResults.flatMap(team =>
        actionableServiceTeamTransitions(team, [
          SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
        ])
          .filter(entry => entry.direction === "candidate_to_next")
          .map(entry => positiveInteger(entry.target_booking?.booking_id))
          .filter(Boolean)
      )
    )];
    const historicalRentalRowsByBooking = new Map();
    await Promise.all(nextPreparationBookingIds.map(async bookingId => {
      historicalRentalRowsByBooking.set(
        bookingId,
        await loadPreparationRentals(bookingId, query)
      );
    }));
    const currentPreparation = buildTrustedPreparationChecklist({
      services,
      items: preparationItems,
      teamResults
    });
    const followingPreparation = checklistFromFacts({
      teamResults,
      serviceMap,
      rentalRowsByBooking: historicalRentalRowsByBooking
    }).filter(group => group.direction === "candidate_to_next");

    const scheduling = {
      authoritative: true,
      scheduler_covered: true,
      overall_status: overallSchedulingStatus(teamResults),
      teams: teamResults,
      preparation_checklist: [...currentPreparation, ...followingPreparation],
      required_teams: lockedTeams
    };
    if (
      throwOnUnavailable &&
      !PROCEED_STATUSES.has(scheduling.overall_status)
    ) {
      throw schedulerError(scheduling);
    }
    return scheduling;
  }

  async function checkRequiredTeamsReadOnly(args = {}) {
    return checkRequiredTeamsInTransaction(null, {
      ...args,
      readOnly: true,
      queryOverride: readQuery,
      throwOnUnavailable: args.throwOnUnavailable !== false
    });
  }

  async function checkExistingBookingInTransaction(connection, {
    booking,
    preparationItems = [],
    checkoutAttemptId = null,
    checkoutGroupId = null
  }) {
    const bookingId = positiveInteger(booking?.id);
    if (!bookingId) throw schedulerError({ overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY });
    const query = txQuery(connection);
    const teamRows = await query(
        `SELECT snapshot.service_team_id, snapshot.team_code_snapshot, snapshot.team_name_snapshot
         FROM booking_service_team_snapshots snapshot
         WHERE snapshot.booking_id = ?
         ORDER BY snapshot.service_team_id ASC`,
        [bookingId]
      );
    const serviceRows = await loadServiceFacts([bookingId], query);
    if (!teamRows.length || !serviceRows.length) {
      throw schedulerError({
        overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
        reason: "booking_service_team_snapshot_unavailable"
      });
    }
    const snapshotIds = new Set(teamRows.map(row => Number(row.service_team_id)));
    const serviceMap = servicesByBooking(serviceRows);
    const requiredTeams = teamRows.map(row => {
      const mapping = requirementsForTeam({
        bookingId,
        teamId: row.service_team_id,
        snapshotTeamIds: snapshotIds,
        serviceMap
      });
      if (mapping.mappingIncomplete || !mapping.requirements.length) {
        throw schedulerError({
          overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
          reason: "historical_service_team_mapping_unavailable"
        });
      }
      return {
        service_team_id: Number(row.service_team_id),
        team_code: String(row.team_code_snapshot || "").toUpperCase(),
        team_name: String(row.team_name_snapshot || "Service Team"),
        requirements: mapping.requirements
      };
    });
    const historicalServices = serviceRows.map(row => {
      try {
        const selection = typeof row.selection_json === "string"
          ? JSON.parse(row.selection_json || "{}")
          : row.selection_json || {};
        return {
          ...selection,
          service_id: Number(row.service_id),
          service_name: row.service_name_snapshot
        };
      } catch (_error) {
        return {
          service_id: Number(row.service_id),
          service_name: row.service_name_snapshot
        };
      }
    });
    const result = await checkRequiredTeamsInTransaction(connection, {
      candidate: { ...booking, commitment_key: "candidate" },
      services: historicalServices,
      preparationItems,
      excludeBookingId: bookingId,
      requiredTeamsOverride: requiredTeams
    });
    await reservePreparedInTransaction(connection, {
      bookingId,
      requiredTeams: result.required_teams,
      checkoutAttemptId,
      checkoutGroupId
    });
    return result;
  }

  async function reservePreparedInTransaction(connection, {
    bookingId,
    requiredTeams,
    checkoutAttemptId = null,
    checkoutGroupId = null
  }) {
    const normalizedBookingId = positiveInteger(bookingId);
    const teamIds = [...new Set(requiredTeams
      .map(team => positiveInteger(team?.service_team_id))
      .filter(Boolean))]
      .sort((left, right) => left - right);
    if (!normalizedBookingId || !teamIds.length) return 0;

    const existingRows = await transactionQuery(
      connection,
      `SELECT id, service_team_id, checkout_attempt_id, checkout_group_id,
              reservation_status, hold_expires_at
       FROM service_team_reservations
       WHERE booking_id = ?
         AND service_team_id IN (?)
       ORDER BY service_team_id ASC
       FOR UPDATE`,
      [normalizedBookingId, teamIds]
    );
    const existingByTeam = new Map(
      existingRows.map(row => [Number(row.service_team_id), row])
    );
    let affected = 0;

    for (const teamId of teamIds) {
      const existing = existingByTeam.get(teamId);
      if (!existing) {
        const inserted = await transactionQuery(
          connection,
          `INSERT INTO service_team_reservations
             (booking_id, service_team_id, checkout_attempt_id, checkout_group_id,
              reservation_status, hold_expires_at)
           VALUES (?, ?, ?, ?, 'prepared', DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
          [
            normalizedBookingId,
            teamId,
            checkoutAttemptId || null,
            checkoutGroupId || null,
            Math.max(1, Number(holdMinutes) || CHECKOUT_HOLD_MINUTES)
          ]
        );
        affected += Number(inserted?.affectedRows || 0);
        continue;
      }

      const status = String(existing.reservation_status || "").toLowerCase();
      const attemptMismatch = checkoutAttemptId && existing.checkout_attempt_id &&
        Number(checkoutAttemptId) !== Number(existing.checkout_attempt_id);
      const groupMismatch = checkoutGroupId && existing.checkout_group_id &&
        Number(checkoutGroupId) !== Number(existing.checkout_group_id);
      if (attemptMismatch || groupMismatch) {
        throw Object.assign(
          new Error("This Service Team reservation belongs to a different checkout attempt."),
          { statusCode: 409, code: "SERVICE_TEAM_RESERVATION_CONTEXT_MISMATCH" }
        );
      }

      if (status === "awaiting_payment" || status === "booked") {
        continue;
      }
      if (status !== "prepared") {
        throw schedulerError({
          overall_status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
          reason: "service_team_reservation_lifecycle_unknown"
        });
      }

      const refreshed = await transactionQuery(
        connection,
        `UPDATE service_team_reservations
         SET checkout_attempt_id = COALESCE(?, checkout_attempt_id),
             checkout_group_id = COALESCE(?, checkout_group_id),
             hold_expires_at = DATE_ADD(NOW(), INTERVAL ? MINUTE),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
           AND reservation_status = 'prepared'`,
        [
          checkoutAttemptId || null,
          checkoutGroupId || null,
          Math.max(1, Number(holdMinutes) || CHECKOUT_HOLD_MINUTES),
          existing.id
        ]
      );
      affected += Number(refreshed?.affectedRows || 0);
    }

    return affected;
  }

  return Object.freeze({
    checkRequiredTeamsInTransaction,
    checkRequiredTeamsReadOnly,
    checkExistingBookingInTransaction,
    reservePreparedInTransaction
  });
}

async function markServiceTeamReservationsAwaitingPaymentInTransaction(connection, {
  bookingId,
  checkoutAttemptId = null,
  checkoutGroupId = null
}) {
  const bookingIdValue = positiveInteger(bookingId);
  if (!bookingIdValue) return { affectedRows: 0 };
  const existingRows = await transactionQuery(
    connection,
    `SELECT id, checkout_attempt_id, checkout_group_id, reservation_status
     FROM service_team_reservations
     WHERE booking_id = ?
     ORDER BY service_team_id ASC
     FOR UPDATE`,
    [bookingIdValue]
  );
  const snapshotRows = await transactionQuery(
    connection,
    `SELECT COUNT(*) AS total
     FROM booking_service_team_snapshots
     WHERE booking_id = ?`,
    [bookingIdValue]
  );
  const expectedReservationCount = Number(snapshotRows[0]?.total || 0);
  if (expectedReservationCount !== existingRows.length) {
    throw Object.assign(
      new Error("The protected Service Team reservation does not match the booking snapshot."),
      { statusCode: 409, code: "SERVICE_TEAM_RESERVATION_INCOMPLETE" }
    );
  }
  for (const existing of existingRows) {
    const attemptMismatch = checkoutAttemptId && existing.checkout_attempt_id &&
      Number(checkoutAttemptId) !== Number(existing.checkout_attempt_id);
    const groupMismatch = checkoutGroupId && existing.checkout_group_id &&
      Number(checkoutGroupId) !== Number(existing.checkout_group_id);
    if (attemptMismatch || groupMismatch) {
      throw Object.assign(
        new Error("Service Team reservation checkout context does not match."),
        { statusCode: 409, code: "SERVICE_TEAM_RESERVATION_CONTEXT_MISMATCH" }
      );
    }
  }

  return transactionQuery(
    connection,
    `UPDATE service_team_reservations
     SET reservation_status = 'awaiting_payment', hold_expires_at = NULL,
         checkout_attempt_id = COALESCE(?, checkout_attempt_id),
         checkout_group_id = COALESCE(?, checkout_group_id),
         updated_at = CURRENT_TIMESTAMP
     WHERE booking_id = ?
       AND reservation_status IN ('prepared', 'awaiting_payment')`,
    [checkoutAttemptId, checkoutGroupId, bookingIdValue]
  );
}

async function markServiceTeamReservationsBookedInTransaction(connection, bookingId) {
  return transactionQuery(
    connection,
    `UPDATE service_team_reservations
     SET reservation_status = 'booked', hold_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE booking_id = ?
       AND reservation_status IN ('prepared', 'awaiting_payment', 'booked')`,
    [Number(bookingId)]
  );
}

async function releaseServiceTeamReservationsInTransaction(
  connection,
  bookingId,
  { allowBooked = false } = {}
) {
  const bookingIdValue = positiveInteger(bookingId);
  if (!bookingIdValue) return { affectedRows: 0 };
  return transactionQuery(
    connection,
    `DELETE reservation
     FROM service_team_reservations reservation
     WHERE reservation.booking_id = ?
       AND (
         ? = 1
         OR (
           reservation.reservation_status <> 'booked'
           AND NOT EXISTS (
             SELECT 1
             FROM bookings booking
             WHERE booking.id = reservation.booking_id
               AND LOWER(COALESCE(booking.status, '')) IN ('confirmed', 'completed')
           )
         )
       )`,
    [bookingIdValue, allowBooked ? 1 : 0]
  );
}

module.exports = {
  PROCEED_STATUSES,
  schedulerError,
  uniqueServiceIds,
  serviceTeamCommitmentCanAffectCandidate,
  serviceTeamRelevantDateBounds,
  buildTrustedPreparationChecklist,
  resolveRequiredServiceTeamsInTransaction,
  lockServiceTeamsInTransaction,
  removeExpiredPreparedReservationsInTransaction,
  createServiceTeamReservationService,
  markServiceTeamReservationsAwaitingPaymentInTransaction,
  markServiceTeamReservationsBookedInTransaction,
  releaseServiceTeamReservationsInTransaction
};
