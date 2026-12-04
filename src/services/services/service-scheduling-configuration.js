const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const MAX_OPERATIONAL_MINUTES = 480;
const ALLOWED_SERVICE_TIMING_MINUTES = Object.freeze(
  Array.from({ length: 16 }, (_value, index) => (index + 1) * 30)
);
const ALLOWED_SERVICE_TIMING_MINUTES_SET = new Set(
  ALLOWED_SERVICE_TIMING_MINUTES
);
const MAX_AVAILABLE_TEAM_COUNT = 10000;
const ALLOWED_MINIMUM_TURNAROUND_MINUTES = Object.freeze([
  60,
  90,
  120,
  150,
  180
]);
const ALLOWED_MINIMUM_TURNAROUND_MINUTES_SET = new Set(
  ALLOWED_MINIMUM_TURNAROUND_MINUTES
);
const BUSINESS_SERVICE_TEAM_CODES = Object.freeze([
  "PHOTO_VIDEO",
  "CATERING",
  "HOST_EMCEE",
  "ENTERTAINMENT"
]);
const BUSINESS_SERVICE_TEAM_CODE_SET = new Set(BUSINESS_SERVICE_TEAM_CODES);
const SERVICE_TEAM_EDITOR_ROLES = new Set(["owner", "admin"]);

function validationError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object || {}, key);
}

function nullableInteger(value, fieldName, {
  minimum = 0,
  maximum = MAX_OPERATIONAL_MINUTES
} = {}) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }

  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw validationError(
      `${fieldName} must be a whole number from ${minimum} to ${maximum}, or left blank.`
    );
  }

  return number;
}

function positiveInteger(value, fieldName, maximum = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > maximum) {
    throw validationError(
      `${fieldName} must be a whole number from 1 to ${maximum}.`
    );
  }
  return number;
}

function canManageServiceScheduling(user) {
  return SERVICE_TEAM_EDITOR_ROLES.has(
    String(user?.role || "").trim().toLowerCase()
  );
}

function validateAvailableTeamCount(value) {
  return positiveInteger(
    value,
    "Available Teams",
    MAX_AVAILABLE_TEAM_COUNT
  );
}

function parseServiceSchedulingConfiguration(payload = {}) {
  const hasPreparation = hasOwn(payload, "preparation_minutes");
  const hasSetup = hasOwn(payload, "setup_minutes");
  const hasServiceTeam = hasOwn(payload, "service_team_id");
  const provided = hasPreparation || hasSetup || hasServiceTeam;

  if (!provided) {
    return { provided: false };
  }
  if (hasPreparation !== hasSetup) {
    throw validationError("Preparation and setup timing must be submitted together.");
  }

  const preparationMinutes = hasPreparation
    ? nullableInteger(payload.preparation_minutes, "Preparation minutes")
    : null;
  const setupMinutes = hasSetup
    ? nullableInteger(payload.setup_minutes, "Setup minutes")
    : null;
  if ((preparationMinutes === null) !== (setupMinutes === null)) {
    throw validationError(
      "Preparation and setup timing must both be configured or both left blank."
    );
  }
  if (
    preparationMinutes !== null &&
    !ALLOWED_SERVICE_TIMING_MINUTES_SET.has(preparationMinutes)
  ) {
    throw validationError("Preparation Time must use one of the available 30-minute choices up to 8 hours, or be left blank.");
  }
  if (
    setupMinutes !== null &&
    !ALLOWED_SERVICE_TIMING_MINUTES_SET.has(setupMinutes)
  ) {
    throw validationError("Setup Time must use one of the available 30-minute choices up to 8 hours, or be left blank.");
  }

  const submittedTeam = hasServiceTeam
    ? String(payload.service_team_id ?? "").trim()
    : "";

  return {
    provided: true,
    timingProvided: hasPreparation,
    preparationMinutes,
    setupMinutes,
    teamProvided: hasServiceTeam,
    serviceTeamId: hasServiceTeam && submittedTeam
      ? positiveInteger(submittedTeam, "Service Team ID")
      : null
  };
}

function parseMinimumTurnaroundMinutes(value) {
  const supportedType = typeof value === "number" || typeof value === "string";
  const number = Number(value);
  if (
    !supportedType ||
    value === null ||
    value === undefined ||
    String(value).trim() === "" ||
    !Number.isInteger(number) ||
    !ALLOWED_MINIMUM_TURNAROUND_MINUTES_SET.has(number)
  ) {
    throw validationError(
      "Time Between Service Bookings must be 1 hour, 1 hour 30 minutes, 2 hours, 2 hours 30 minutes, or 3 hours."
    );
  }

  return number;
}

async function loadServiceTeams(query = dbQuery) {
  return query(
     `SELECT id, team_code, team_name, available_team_count,
            is_active, created_at, updated_at
     FROM service_teams
     WHERE team_code IN ('PHOTO_VIDEO', 'CATERING', 'HOST_EMCEE', 'ENTERTAINMENT')
     ORDER BY FIELD(team_code, 'PHOTO_VIDEO', 'CATERING', 'HOST_EMCEE', 'ENTERTAINMENT'), id ASC`
  );
}

async function loadServiceTeamAssignments(serviceIds, query = dbQuery) {
  const ids = [...new Set((serviceIds || []).map(Number).filter(
    id => Number.isInteger(id) && id > 0
  ))];
  if (!ids.length) return new Map();

  const rows = await query(
    `SELECT sta.service_id, sta.service_team_id,
            st.team_code, st.team_name, st.available_team_count,
            sta.is_active AS assignment_is_active,
            st.is_active AS team_is_active
     FROM service_team_assignments sta
     INNER JOIN service_teams st
       ON st.id = sta.service_team_id
     WHERE sta.service_id IN (?)
       AND sta.is_active = 1
     ORDER BY sta.service_id ASC`,
    [ids]
  );

  return new Map((rows || []).map(row => [Number(row.service_id), row]));
}

function hasTrustedServiceTiming(service = {}) {
  const configuredMinuteValue = value => {
    if (value === null || value === undefined || String(value).trim() === "") {
      return false;
    }
    const number = Number(value);
    return Number.isInteger(number) && number >= 0;
  };
  return configuredMinuteValue(service.preparation_minutes) &&
    configuredMinuteValue(service.setup_minutes);
}

async function attachServiceSchedulingConfiguration(services, query = dbQuery) {
  const list = Array.isArray(services) ? services : [];
  const assignments = await loadServiceTeamAssignments(
    list.map(service => service.id),
    query
  );

  return list.map(service => {
    const team = assignments.get(Number(service.id)) || null;
    const activeTeam = team &&
      Number(team.assignment_is_active) === 1 &&
      Number(team.team_is_active) === 1 &&
      BUSINESS_SERVICE_TEAM_CODE_SET.has(String(team.team_code || "").toUpperCase());
    return {
      ...service,
      service_team_id: team?.service_team_id ?? null,
      service_team: team,
      scheduling_configuration_complete:
        hasTrustedServiceTiming(service) && Boolean(activeTeam)
    };
  });
}

async function syncServiceSchedulingConfiguration(
  connection,
  serviceId,
  configuration,
  txQuery = transactionQuery
) {
  if (!configuration?.provided) return;
  const id = positiveInteger(serviceId, "Service ID");

  if (configuration.timingProvided) {
    await txQuery(
      connection,
      `UPDATE services
       SET preparation_minutes = ?, setup_minutes = ?
       WHERE id = ?`,
      [configuration.preparationMinutes, configuration.setupMinutes, id]
    );
  }

  if (!configuration.teamProvided) return;
  // Lock the Service-owned mapping before any shared Team row. Final checkout
  // follows the same mapping -> Team order after locking Service children.
  await txQuery(
    connection,
    `SELECT id, service_team_id
     FROM service_team_assignments
     WHERE service_id = ?
     ORDER BY id ASC
     FOR UPDATE`,
    [id]
  );
  if (configuration.serviceTeamId === null) {
    await txQuery(
      connection,
      `UPDATE service_team_assignments
       SET is_active = 0
       WHERE service_id = ? AND is_active <> 0`,
      [id]
    );
    return;
  }

  const teams = await txQuery(
    connection,
    `SELECT id, team_code, is_active
     FROM service_teams
     WHERE id = ?
     LIMIT 1
     FOR UPDATE`,
    [configuration.serviceTeamId]
  );
  const team = teams[0];
  if (!team) {
    throw validationError("The selected Service Team no longer exists.");
  }
  if (
    Number(team.is_active) !== 1 ||
    !BUSINESS_SERVICE_TEAM_CODE_SET.has(String(team.team_code || "").toUpperCase())
  ) {
    throw validationError("Only an active business-defined Service Team may be assigned.");
  }

  await txQuery(
    connection,
    `INSERT INTO service_team_assignments
       (service_id, service_team_id, is_active)
     VALUES (?, ?, 1)
     ON DUPLICATE KEY UPDATE
       service_team_id = VALUES(service_team_id),
       is_active = 1`,
    [id, configuration.serviceTeamId]
  );
}

async function snapshotBookingServiceTeam(
  connection,
  { bookingId, serviceId },
  txQuery = transactionQuery
) {
  const booking = positiveInteger(bookingId, "Booking ID");
  const service = positiveInteger(serviceId, "Service ID");
  const teams = await txQuery(
    connection,
    `SELECT st.id AS service_team_id, st.team_code, st.team_name
     FROM service_team_assignments sta
     INNER JOIN service_teams st
       ON st.id = sta.service_team_id
     WHERE sta.service_id = ?
       AND sta.is_active = 1
       AND st.is_active = 1
     LIMIT 1`,
    [service]
  );
  const team = teams[0];
  if (!team) return 0;

  await txQuery(
    connection,
    `INSERT INTO booking_service_team_snapshots
       (booking_id, service_team_id, team_code_snapshot, team_name_snapshot)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE id = id`,
    [
      booking,
      team.service_team_id,
      team.team_code,
      team.team_name
    ]
  );
  return 1;
}

function aggregateTeamCommitments(assignments = []) {
  const commitments = new Map();
  for (const assignment of assignments) {
    const id = positiveInteger(
      assignment.service_team_id,
      "Service Team ID"
    );
    commitments.set(id, 1);
  }
  return commitments;
}

module.exports = {
  MAX_OPERATIONAL_MINUTES,
  ALLOWED_SERVICE_TIMING_MINUTES,
  MAX_AVAILABLE_TEAM_COUNT,
  ALLOWED_MINIMUM_TURNAROUND_MINUTES,
  BUSINESS_SERVICE_TEAM_CODES,
  validationError,
  canManageServiceScheduling,
  validateAvailableTeamCount,
  parseMinimumTurnaroundMinutes,
  parseServiceSchedulingConfiguration,
  loadServiceTeams,
  loadServiceTeamAssignments,
  attachServiceSchedulingConfiguration,
  hasTrustedServiceTiming,
  syncServiceSchedulingConfiguration,
  snapshotBookingServiceTeam,
  aggregateTeamCommitments
};
