const {
  businessDateTimeString,
  businessLocalDateTime
} = require("../../utils/shared/date-time");

const SERVICE_TEAM_SCHEDULING_STATUS = Object.freeze({
  CLEAR: "CLEAR",
  PREPARATION_REQUIRED: "PREPARATION_REQUIRED",
  CONFLICT: "CONFLICT",
  UNABLE_TO_VERIFY: "UNABLE_TO_VERIFY",
  SYSTEM_UNAVAILABLE: "SYSTEM_UNAVAILABLE"
});

const STATUS_RANK = Object.freeze({
  [SERVICE_TEAM_SCHEDULING_STATUS.CLEAR]: 0,
  [SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED]: 1,
  [SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY]: 2,
  [SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE]: 3,
  [SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT]: 4
});

const DEFAULT_ASSIGNMENT_SEARCH_LIMIT = 50000;

function nonNegativeInteger(value) {
  if (
    value === null ||
    value === undefined ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const number = Number(value);
  return Number.isInteger(number) && number >= 0
    ? number
    : null;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0
    ? number
    : null;
}

function commitmentDate(value, dateKey, timeKey) {
  return businessLocalDateTime(
    value?.[dateKey],
    value?.[timeKey]
  );
}

function normalizeRequirement(requirement = {}) {
  const preparationMinutes = nonNegativeInteger(
    requirement.preparation_minutes
  );
  const setupMinutes = nonNegativeInteger(
    requirement.setup_minutes
  );

  if (
    preparationMinutes === null ||
    setupMinutes === null
  ) {
    return null;
  }

  return {
    service_id:
      positiveInteger(requirement.service_id),

    service_name:
      String(
        requirement.service_name ||
        "Service"
      ).slice(0, 160),

    preparation_minutes:
      preparationMinutes,

    setup_minutes:
      setupMinutes,

    timing_source:
      String(
        requirement.timing_source ||
        "service_config"
      ).slice(0, 40)
  };
}

function normalizeCommitment(
  value = {},
  candidateId = null,
  isCandidateOverride = null
) {
  const startAt = commitmentDate(
    value,
    "event_date",
    "event_start_time"
  );

  const endAt = commitmentDate(
    value,
    "event_end_date",
    "event_end_time"
  );

  const requirements = Array.isArray(value.requirements)
    ? value.requirements.map(normalizeRequirement).filter(Boolean)
    : [];

  const id = positiveInteger(value.booking_id);
  const commitmentKey = String(
    value.commitment_key || (id ? `booking:${id}` : "")
  ).trim() || null;

  return {
    ...value,
    booking_id: id,
    commitment_key: commitmentKey,
    booking_code:
      String(value.booking_code || "").slice(0, 64) || null,
    start_at: startAt,
    end_at: endAt,
    requirements,
    requirements_complete:
      requirements.length > 0 &&
      requirements.length ===
        (Array.isArray(value.requirements)
          ? value.requirements.length
          : 0),
    is_candidate: typeof isCandidateOverride === "boolean"
      ? isCandidateOverride
      : commitmentKey !== null && commitmentKey === candidateId
  };
}

function commitmentIdentity(commitment = {}) {
  const bookingId = positiveInteger(commitment.booking_id);
  if (bookingId) return `booking:${bookingId}`;

  const commitmentKey = String(
    commitment.commitment_key || ""
  ).trim();
  return commitmentKey
    ? `candidate:${commitmentKey}`
    : null;
}

function publicCommitment(commitment) {
  if (!commitment) return null;

  return {
    booking_id: commitment.booking_id,
    booking_code: commitment.booking_code,
    event_start_at:
      commitment.start_at
        ? businessDateTimeString(commitment.start_at)
        : null,
    event_end_at:
      commitment.end_at
        ? businessDateTimeString(commitment.end_at)
        : null
  };
}

function shiftMinutes(date, minutes) {
  return new Date(
    date.getTime() + Number(minutes) * 60000
  );
}

function conservativeTimingRequirement(commitment = {}) {
  if (
    commitment.requirements_complete !== true ||
    !Array.isArray(commitment.requirements) ||
    commitment.requirements.length === 0
  ) {
    return null;
  }

  return commitment.requirements.reduce(
    (timing, requirement) => ({
      preparation_minutes: Math.max(
        timing.preparation_minutes,
        requirement.preparation_minutes
      ),
      setup_minutes: Math.max(
        timing.setup_minutes,
        requirement.setup_minutes
      )
    }),
    {
      preparation_minutes: 0,
      setup_minutes: 0
    }
  );
}

function strongestStatus(statuses = []) {
  return statuses.reduce(
    (strongest, candidate) =>
      (STATUS_RANK[candidate] ?? -1) >
      (STATUS_RANK[strongest] ?? -1)
        ? candidate
        : strongest,
    SERVICE_TEAM_SCHEDULING_STATUS.CLEAR
  );
}

function transitionReason(status) {
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.CLEAR) {
    return "The team can complete the required booking gap, preparation, and setup before the next event.";
  }
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED) {
    return "The team can depart on time only if preparation is staged before the expected return to Party Shop.";
  }
  if (status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT) {
    return "The event intervals overlap or do not leave enough time for the required booking gap and setup.";
  }
  return "The transition could not be verified from trusted scheduling evidence.";
}

async function evaluateServiceTeamTransition({
  previous,
  next,
  minimumBufferMinutes
} = {}) {
  if (
    !previous?.end_at ||
    !next?.start_at
  ) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "booking_schedule_incomplete",
      timeline: null,
      routes: null
    };
  }

  if (previous.end_at > next.start_at) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
      reason: "direct_event_overlap",
      timeline: {
        previous_event_end_at:
          businessDateTimeString(previous.end_at),
        next_event_start_at:
          businessDateTimeString(next.start_at)
      },
      routes: null
    };
  }

  const buffer = nonNegativeInteger(
    minimumBufferMinutes
  );

  if (buffer === null) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "service_booking_interval_unavailable",
      timeline: null,
      routes: null
    };
  }

  const timing = conservativeTimingRequirement(next);
  if (!timing) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "service_timing_requirements_unavailable",
      timeline: null,
      routes: null
    };
  }

  const actualGapMinutes = Math.floor(
    (next.start_at.getTime() - previous.end_at.getTime()) / 60000
  );
  const teamReadyAt = shiftMinutes(previous.end_at, buffer);
  const requiredArrivalAt = shiftMinutes(
    next.start_at,
    -timing.setup_minutes
  );
  const preparationDeadlineAt = shiftMinutes(
    requiredArrivalAt,
    -timing.preparation_minutes
  );

  let status = SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT;
  if (teamReadyAt <= preparationDeadlineAt) {
    status = SERVICE_TEAM_SCHEDULING_STATUS.CLEAR;
  } else if (teamReadyAt <= requiredArrivalAt) {
    status = SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED;
  }

  return {
    status,
    reason: status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
      ? "required_arrival_deadline_not_met"
      : transitionReason(status),
    timeline: {
      previous_event_end_at:
        businessDateTimeString(previous.end_at),
      minimum_buffer_minutes: buffer,
      preparation_minutes: timing.preparation_minutes,
      setup_minutes: timing.setup_minutes,
      actual_gap_minutes: actualGapMinutes,
      team_ready_at:
        businessDateTimeString(teamReadyAt),
      preparation_deadline_at:
        businessDateTimeString(preparationDeadlineAt),
      required_arrival_at:
        businessDateTimeString(requiredArrivalAt),
      next_earliest_start_at:
        businessDateTimeString(
          shiftMinutes(
            teamReadyAt,
            timing.preparation_minutes + timing.setup_minutes
          )
        ),
      next_event_start_at:
        businessDateTimeString(next.start_at)
    },
    routes: null
  };
}

function resultQuality(result) {
  if (!result) return Number.POSITIVE_INFINITY;
  if (result.uncertainties.length) {
    return result.uncertainties.some(
      item => item.status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
    ) ? 30 : 20;
  }
  return result.candidate_status ===
    SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
    ? 10
    : 0;
}

async function assignCommitmentsToCapacity({
  candidate,
  existingCommitments = [],
  availableTeamCount,
  minimumBufferMinutes,
  searchLimit = DEFAULT_ASSIGNMENT_SEARCH_LIMIT
} = {}) {
  const candidateBookingId = positiveInteger(candidate?.booking_id);
  const candidateId = String(
    candidate?.commitment_key ||
    (candidateBookingId ? `booking:${candidateBookingId}` : "")
  ).trim();

  const capacity = positiveInteger(
    availableTeamCount
  );

  if (!candidateId) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "candidate_booking_identity_unavailable"
    };
  }

  if (!capacity) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "available_team_count_unavailable"
    };
  }

  const commitments = [
    normalizeCommitment(candidate, candidateId, true),
    ...(Array.isArray(existingCommitments)
      ? existingCommitments
      : [])
      .filter(
        item =>
          !candidateBookingId ||
          positiveInteger(item?.booking_id) !== candidateBookingId
      )
      .map(item => normalizeCommitment(item, candidateId, false))
  ];

  const incomplete = commitments.find(item => {
    const identity = commitmentIdentity(item);
    const identityIncomplete = item.is_candidate
      ? !item.commitment_key || !identity
      : !item.booking_id || !identity;

    return identityIncomplete ||
      !item.start_at ||
      !item.end_at ||
      item.end_at <= item.start_at;
  });

  if (incomplete) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "booking_schedule_incomplete",
      booking: publicCommitment(incomplete)
    };
  }

  const timingIncomplete = commitments.find(
    item => item.requirements_complete !== true
  );
  if (timingIncomplete) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "service_timing_requirements_unavailable",
      booking: publicCommitment(timingIncomplete)
    };
  }

  const candidateCommitment = commitments.find(
    item => item.is_candidate
  );

  if (!candidateCommitment) {
    return {
      status: SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY,
      reason: "candidate_booking_identity_unavailable"
    };
  }

  commitments.sort(
    (left, right) =>
      left.start_at - right.start_at ||
      left.end_at - right.end_at ||
      String(commitmentIdentity(left)).localeCompare(
        String(commitmentIdentity(right))
      )
  );

  const laneCount = Math.min(
    capacity,
    commitments.length
  );

  const transitionCache = new Map();
  let visited = 0;
  let limitReached = false;
  let best = null;

  async function transition(previous, next) {
    const key = JSON.stringify([
      commitmentIdentity(previous),
      commitmentIdentity(next)
    ]);
    if (!transitionCache.has(key)) {
      transitionCache.set(
        key,
        Promise.resolve(
          evaluateServiceTeamTransition({
            previous,
            next,
            minimumBufferMinutes
          })
        )
      );
    }
    return transitionCache.get(key);
  }

  async function search(index, state) {
    if (best && resultQuality(best) === 0) return;

    visited += 1;
    if (visited > searchLimit) {
      limitReached = true;
      return;
    }

    if (index >= commitments.length) {
      const result = {
        candidate_status:
          state.candidateStatus,
        candidate_lane:
          state.candidateLane,
        previous:
          state.previous,
        next:
          state.next,
        previous_transition:
          state.previousTransition,
        next_transition:
          state.nextTransition,
        uncertainties:
          state.uncertainties
      };

      if (!best || resultQuality(result) < resultQuality(best)) {
        best = result;
      }
      return;
    }

    const item = commitments[index];
    const triedEmptyLane = { value: false };

    for (let laneIndex = 0; laneIndex < laneCount; laneIndex += 1) {
      const last = state.lanes[laneIndex];

      if (!last) {
        if (triedEmptyLane.value) continue;
        triedEmptyLane.value = true;
      }

      const edge = last
        ? await transition(last, item)
        : null;

      if (edge?.status === SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT) {
        continue;
      }

      const lanes = state.lanes.slice();
      lanes[laneIndex] = item;

      const nextState = {
        ...state,
        lanes,
        uncertainties: state.uncertainties.slice()
      };

      if (
        edge &&
        (
          edge.status === SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY ||
          edge.status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
        )
      ) {
        nextState.uncertainties.push({
          status: edge.status,
          reason: edge.reason,
          previous_booking_id: last.booking_id,
          next_booking_id: item.booking_id
        });
      }

      if (item.is_candidate) {
        nextState.candidateLane = laneIndex + 1;
        nextState.previous = last || null;
        nextState.previousTransition = edge;
        if (edge?.status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED) {
          nextState.candidateStatus =
            SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED;
        }
      } else if (last?.is_candidate && !nextState.next) {
        nextState.next = item;
        nextState.nextTransition = edge;
        if (edge?.status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED) {
          nextState.candidateStatus =
            SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED;
        }
      }

      await search(index + 1, nextState);
    }
  }

  await search(0, {
    lanes: Array(laneCount).fill(null),
    candidateLane: null,
    candidateStatus: SERVICE_TEAM_SCHEDULING_STATUS.CLEAR,
    previous: null,
    next: null,
    previousTransition: null,
    nextTransition: null,
    uncertainties: []
  });

  if (!best) {
    const persisted = commitments.filter(item => !item.is_candidate);
    const previous = persisted
      .filter(item => item.start_at < candidateCommitment.start_at)
      .sort((left, right) => right.start_at - left.start_at)[0] || null;
    const next = persisted
      .filter(item => item.start_at >= candidateCommitment.start_at)
      .sort((left, right) => left.start_at - right.start_at)[0] || null;
    const previousTransition = previous
      ? await transition(previous, candidateCommitment)
      : null;
    const nextTransition = next
      ? await transition(candidateCommitment, next)
      : null;

    return {
      status: limitReached
        ? SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY
        : SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
      reason: limitReached
        ? "capacity_assignment_search_limit_reached"
        : "no_feasible_team_lane",
      available_team_count: capacity,
      commitment_count: commitments.length,
      candidate_booking: publicCommitment(candidateCommitment),
      previous_booking: publicCommitment(previous),
      next_booking: publicCommitment(next),
      previous_transition: previousTransition,
      next_transition: nextTransition,
      actionable_transitions: actionableServiceTeamTransitions({
        candidate_booking: publicCommitment(candidateCommitment),
        previous_booking: publicCommitment(previous),
        next_booking: publicCommitment(next),
        previous_transition: previousTransition,
        next_transition: nextTransition
      })
    };
  }

  if (best.uncertainties.length) {
    const status = best.uncertainties.some(
      item => item.status === SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
    )
      ? SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE
      : SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY;

    const result = {
      status,
      reason: best.uncertainties[0].reason,
      available_team_count: capacity,
      commitment_count: commitments.length,
      assigned_lane: best.candidate_lane,
      candidate_booking: publicCommitment(candidateCommitment),
      previous_booking: publicCommitment(best.previous),
      next_booking: publicCommitment(best.next),
      previous_transition: best.previous_transition,
      next_transition: best.next_transition,
      uncertainties: best.uncertainties
    };
    return {
      ...result,
      actionable_transitions: actionableServiceTeamTransitions(result)
    };
  }

  const result = {
    status: best.candidate_status,
    reason:
      best.candidate_status === SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
        ? "advance_preparation_required"
        : "feasible_team_lane_found",
    available_team_count: capacity,
    commitment_count: commitments.length,
    assigned_lane: best.candidate_lane,
    candidate_booking: publicCommitment(candidateCommitment),
    previous_booking: publicCommitment(best.previous),
    next_booking: publicCommitment(best.next),
    previous_transition: best.previous_transition,
    next_transition: best.next_transition,
    uncertainties: []
  };
  return {
    ...result,
    actionable_transitions: actionableServiceTeamTransitions(result)
  };
}

function actionableServiceTeamTransitions(teamResult = {}, statuses = [
  SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED,
  SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
]) {
  const allowed = new Set(statuses);
  const transitions = [];

  if (allowed.has(teamResult.previous_transition?.status)) {
    transitions.push({
      direction: "previous_to_candidate",
      transition: teamResult.previous_transition,
      previous_booking: teamResult.previous_booking || null,
      target_booking: teamResult.candidate_booking || null
    });
  }

  if (allowed.has(teamResult.next_transition?.status)) {
    transitions.push({
      direction: "candidate_to_next",
      transition: teamResult.next_transition,
      previous_booking: teamResult.candidate_booking || null,
      target_booking: teamResult.next_booking || null
    });
  }

  return transitions;
}

function overallSchedulingStatus(teamResults = []) {
  const statuses = teamResults.map(result => result.status);

  if (statuses.includes(SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT)) {
    return SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT;
  }
  if (statuses.includes(SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE)) {
    return SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE;
  }
  if (statuses.includes(SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY)) {
    return SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY;
  }
  if (statuses.includes(SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED)) {
    return SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED;
  }
  return statuses.length
    ? SERVICE_TEAM_SCHEDULING_STATUS.CLEAR
    : SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY;
}

module.exports = {
  SERVICE_TEAM_SCHEDULING_STATUS,
  DEFAULT_ASSIGNMENT_SEARCH_LIMIT,
  nonNegativeInteger,
  positiveInteger,
  normalizeCommitment,
  conservativeTimingRequirement,
  commitmentIdentity,
  strongestStatus,
  evaluateServiceTeamTransition,
  assignCommitmentsToCapacity,
  actionableServiceTeamTransitions,
  overallSchedulingStatus
};
