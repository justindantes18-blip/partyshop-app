const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  evaluateServiceTeamTransition,
  assignCommitmentsToCapacity,
  normalizeCommitment,
  commitmentIdentity,
  actionableServiceTeamTransitions,
  overallSchedulingStatus
} = require(
  "../src/services/booking/service-team-scheduler"
);

function booking({
  id,
  date = "2026-09-10",
  start,
  endDate = date,
  end,
  requirements = [
    {
      service_id: 1,
      service_name: "Photography",
      preparation_minutes: 60,
      setup_minutes: 30,
      timing_source: "service_config"
    }
  ]
}) {
  return {
    booking_id: id,
    booking_code: `BK-${id}`,
    event_date: date,
    event_start_time: start,
    event_end_date: endDate,
    event_end_time: end,
    requirements
  };
}

function orsRoute(minutes) {
  return {
    status: "verified",
    duration_seconds: minutes * 60,
    distance_meters: minutes * 300,
    provider: "openrouteservice",
    profile: "driving-car"
  };
}

const routeResolver = async (_commitment, direction) =>
  orsRoute(direction === "venue_to_partyshop" ? 30 : 30);

test("transition formula applies the booking gap and the next booking's trusted preparation and setup", async () => {
  const previous = normalizeCommitment(
    booking({ id: 1, start: "11:00", end: "13:00" }),
    "candidate"
  );
  const nextBooking = start => normalizeCommitment(
    booking({
      id: 2,
      start,
      end: "17:00",
      requirements: [{
        service_id: 1,
        service_name: "Photography",
        preparation_minutes: 30,
        setup_minutes: 30,
        timing_source: "service_config"
      }]
    }),
    "candidate"
  );

  const conflict = await evaluateServiceTeamTransition({
    previous,
    next: nextBooking("14:15"),
    minimumBufferMinutes: 60
  });
  const preparationRequired = await evaluateServiceTeamTransition({
    previous,
    next: nextBooking("14:30"),
    minimumBufferMinutes: 60
  });
  const clear = await evaluateServiceTeamTransition({
    previous,
    next: nextBooking("15:00"),
    minimumBufferMinutes: 60
  });

  assert.equal(conflict.status, SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT);
  assert.equal(preparationRequired.status, SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED);
  assert.equal(clear.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(conflict.timeline.team_ready_at, "2026-09-10T14:00:00+08:00");
  assert.equal(conflict.timeline.required_arrival_at, "2026-09-10T13:45:00+08:00");
  assert.equal(preparationRequired.timeline.preparation_deadline_at, "2026-09-10T13:30:00+08:00");
  assert.equal(clear.timeline.preparation_deadline_at, "2026-09-10T14:00:00+08:00");
  assert.equal(clear.routes, null);
});

test("missing trusted preparation or setup remains unable to verify", async () => {
  const previous = normalizeCommitment(
    booking({ id: 1, start: "11:00", end: "13:00" }),
    "candidate"
  );
  const missingPreparation = normalizeCommitment(
    booking({
      id: 2,
      start: "15:00",
      end: "17:00",
      requirements: [{
        service_id: 1,
        service_name: "Photography",
        preparation_minutes: null,
        setup_minutes: 30
      }]
    }),
    "candidate"
  );

  const result = await evaluateServiceTeamTransition({
    previous,
    next: missingPreparation,
    minimumBufferMinutes: 60
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY);
  assert.equal(result.reason, "service_timing_requirements_unavailable");
});

test("same-team service timing uses a conservative envelope without consuming another lane", async () => {
  const previous = normalizeCommitment(
    booking({ id: 1, start: "11:00", end: "13:00" }),
    "candidate"
  );
  const next = normalizeCommitment(
    booking({
      id: 2,
      start: "15:45",
      end: "17:00",
      requirements: [
        { service_id: 1, preparation_minutes: 60, setup_minutes: 15 },
        { service_id: 2, preparation_minutes: 15, setup_minutes: 60 }
      ]
    }),
    "candidate"
  );

  const transition = await evaluateServiceTeamTransition({
    previous,
    next,
    minimumBufferMinutes: 60
  });
  const assignment = await assignCommitmentsToCapacity({
    candidate: booking({
      id: 2,
      start: "15:45",
      end: "17:00",
      requirements: next.requirements
    }),
    existingCommitments: [booking({ id: 1, start: "11:00", end: "13:00" })],
    availableTeamCount: 1,
    minimumBufferMinutes: 60
  });

  assert.equal(transition.timeline.preparation_minutes, 60);
  assert.equal(transition.timeline.setup_minutes, 60);
  assert.equal(transition.status, SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED);
  assert.equal(assignment.commitment_count, 2);
});

test("capacity lanes allow overlap only when another anonymous team is available", async () => {
  const candidate = booking({ id: 10, start: "10:00", end: "12:00" });
  const existing = booking({ id: 11, start: "11:00", end: "13:00" });

  const oneTeam = await assignCommitmentsToCapacity({
    candidate,
    existingCommitments: [existing],
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  const twoTeams = await assignCommitmentsToCapacity({
    candidate,
    existingCommitments: [existing],
    availableTeamCount: 2,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  assert.equal(oneTeam.status, SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT);
  assert.equal(twoTeams.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(twoTeams.commitment_count, 2);
});

test("multiple same-team services remain one booking commitment", async () => {
  const candidate = booking({
    id: 20,
    start: "10:00",
    end: "12:00",
    requirements: [
      {
        service_id: 1,
        service_name: "Photography",
        preparation_minutes: 60,
        setup_minutes: 30
      },
      {
        service_id: 2,
        service_name: "Videography",
        preparation_minutes: 90,
        setup_minutes: 45
      }
    ]
  });

  const result = await assignCommitmentsToCapacity({
    candidate,
    existingCommitments: [],
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.commitment_count, 1);
});

test("a new candidate may use a deterministic key before booking_id exists", async () => {
  const candidate = {
    ...booking({ id: null, start: "10:00", end: "12:00" }),
    booking_id: null,
    commitment_key: "candidate"
  };
  const result = await assignCommitmentsToCapacity({
    candidate,
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.commitment_count, 1);
});

test("an unpersisted candidate without an explicit key fails closed", async () => {
  const result = await assignCommitmentsToCapacity({
    candidate: {
      ...booking({ id: null, start: "10:00", end: "12:00" }),
      booking_id: null,
      commitment_key: null
    },
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });
  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY);
  assert.equal(result.reason, "candidate_booking_identity_unavailable");
});

test("a persisted commitment without booking_id still fails closed", async () => {
  const result = await assignCommitmentsToCapacity({
    candidate: {
      ...booking({ id: null, start: "10:00", end: "12:00" }),
      booking_id: null,
      commitment_key: "candidate"
    },
    existingCommitments: [{
      ...booking({ id: null, start: "06:00", end: "08:00" }),
      id: 999,
      booking_id: null,
      commitment_key: "candidate"
    }],
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY);
  assert.equal(result.reason, "booking_schedule_incomplete");
});

test("candidate and persisted transition identities cannot collide on null ids", () => {
  assert.equal(
    commitmentIdentity({ commitment_key: "candidate", booking_id: null }),
    "candidate:candidate"
  );
  assert.equal(commitmentIdentity({ booking_id: 42 }), "booking:42");
  assert.notEqual(
    commitmentIdentity({ commitment_key: "candidate", booking_id: null }),
    commitmentIdentity({ booking_id: 42 })
  );
});

test("actionable transitions preserve their direction and target booking", () => {
  const preparation = { status: SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED };
  const transitions = actionableServiceTeamTransitions({
    candidate_booking: { booking_id: 20, booking_code: "BK-20" },
    next_booking: { booking_id: 21, booking_code: "BK-21" },
    previous_transition: preparation,
    next_transition: preparation
  });

  assert.deepEqual(
    transitions.map(item => [item.direction, item.target_booking.booking_id]),
    [["previous_to_candidate", 20], ["candidate_to_next", 21]]
  );
});

test("the assigned candidate lane reports both adjacent bookings", async () => {
  const result = await assignCommitmentsToCapacity({
    candidate: booking({ id: 31, start: "11:30", end: "13:00" }),
    existingCommitments: [
      booking({ id: 30, start: "06:00", end: "08:00" }),
      booking({ id: 32, start: "16:30", end: "18:00" })
    ],
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: async () => orsRoute(15)
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.previous_booking.booking_id, 30);
  assert.equal(result.next_booking.booking_id, 32);
  assert.equal(result.previous_transition.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(result.next_transition.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
});

test("cross-midnight schedules use full Manila datetimes", async () => {
  const result = await evaluateServiceTeamTransition({
    previous: require("../src/services/booking/service-team-scheduler")
      .normalizeCommitment(
        booking({
          id: 40,
          date: "2026-09-10",
          start: "22:00",
          endDate: "2026-09-11",
          end: "00:30"
        }),
        99
      ),
    next: require("../src/services/booking/service-team-scheduler")
      .normalizeCommitment(
        booking({
          id: 41,
          date: "2026-09-11",
          start: "04:30",
          end: "06:00"
        }),
        99
      ),
    minimumBufferMinutes: 60,
    resolveRoute: async () => orsRoute(15)
  });

  assert.equal(result.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(
    result.timeline.actual_gap_minutes,
    240
  );
});

test("missing authoritative timing fails closed while routing outages remain advisory", async () => {
  const missingTiming = await assignCommitmentsToCapacity({
    candidate: booking({
      id: 50,
      start: "10:00",
      end: "12:00",
      requirements: [
        {
          service_id: 1,
          preparation_minutes: null,
          setup_minutes: 30
        }
      ]
    }),
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: routeResolver
  });

  const routingUnavailable = await assignCommitmentsToCapacity({
    candidate: booking({ id: 52, start: "13:00", end: "15:00" }),
    existingCommitments: [booking({ id: 51, start: "08:00", end: "10:00" })],
    availableTeamCount: 1,
    minimumBufferMinutes: 60,
    resolveRoute: async () => ({
      status: "unavailable",
      reason: "routing_provider_unavailable"
    })
  });

  assert.equal(
    missingTiming.status,
    SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY
  );
  assert.equal(
    routingUnavailable.status,
    SERVICE_TEAM_SCHEDULING_STATUS.CLEAR
  );
});

test("overall status preserves conflicts and explicit unavailable evidence", () => {
  assert.equal(
    overallSchedulingStatus([
      { status: SERVICE_TEAM_SCHEDULING_STATUS.CLEAR },
      { status: SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED }
    ]),
    SERVICE_TEAM_SCHEDULING_STATUS.PREPARATION_REQUIRED
  );

  assert.equal(
    overallSchedulingStatus([
      { status: SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE },
      { status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT }
    ]),
    SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT
  );
});

test("authoritative route remains snapshot based and exposes the central schedule", () => {
  const root = path.join(__dirname, "..");
  const evidence = fs.readFileSync(
    path.join(root, "src/services/booking/service-team-scheduling-evidence.js"),
    "utf8"
  );
  const route = fs.readFileSync(
    path.join(root, "src/routes/booking/booking-conflict-routes.js"),
    "utf8"
  );
  const ui = fs.readFileSync(
    path.join(root, "public/js/admin/features/ops-booking-conflicts.js"),
    "utf8"
  );

  assert.match(evidence, /booking_service_team_snapshots/);
  assert.match(evidence, /event_interval_plus_booking_gap_preparation_and_setup/);
  assert.doesNotMatch(evidence, /routingService|ROUTE_DIRECTIONS|storedVerifiedVenueCoordinate/);
  assert.match(evidence, /availability_status:\s*"NOT_EVALUATED"/);
  assert.doesNotMatch(
    evidence,
    /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP)\b/i
  );
  assert.match(
    route,
    /router\.get\([\s\S]*service-team-schedule/
  );
  assert.match(ui, /Preparation Required/);
  assert.match(ui, /Authoritative team capacity/);
});
