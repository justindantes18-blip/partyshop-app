const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const {
  BUSINESS_SERVICE_TEAM_CODES,
  aggregateTeamCommitments,
  attachServiceSchedulingConfiguration,
  canManageServiceScheduling,
  loadServiceTeams,
  parseMinimumTurnaroundMinutes,
  parseServiceSchedulingConfiguration,
  snapshotBookingServiceTeam,
  syncServiceSchedulingConfiguration,
  validateAvailableTeamCount,
  hasTrustedServiceTiming
} = require("../src/services/services/service-scheduling-configuration");
const {
  createServiceTeamRoutes
} = require("../src/routes/services/service-team-routes");
const {
  canEditServiceBookingInterval
} = require("../src/routes/system/shop-settings-routes");

const root = path.join(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("the business exposes exactly the four approved Service Team codes", () => {
  assert.deepEqual(BUSINESS_SERVICE_TEAM_CODES, [
    "PHOTO_VIDEO",
    "CATERING",
    "HOST_EMCEE",
    "ENTERTAINMENT"
  ]);
});

test("Service Teams are loaded from the reviewed database rows", async () => {
  const calls = [];
  const expected = [
    { id: 1, team_code: "PHOTO_VIDEO", team_name: "Photo & Video Team", available_team_count: 1, is_active: 1 }
  ];
  const result = await loadServiceTeams(async (sql, params) => {
    calls.push({ sql, params });
    return expected;
  });
  assert.deepEqual(result, expected);
  assert.match(calls[0].sql, /FROM service_teams/);
  assert.match(calls[0].sql, /PHOTO_VIDEO/);
  assert.match(calls[0].sql, /ENTERTAINMENT/);
  assert.match(calls[0].sql, /WHERE team_code IN/);
});

test("available team count must be a positive whole number", () => {
  assert.equal(validateAvailableTeamCount("1"), 1);
  assert.equal(validateAvailableTeamCount(12), 12);
  for (const value of [null, "", 0, -1, 1.5, 10001, "many"]) {
    assert.throws(() => validateAvailableTeamCount(value), /Available Teams/);
  }
});

test("service scheduling accepts one reviewed team plus trusted preparation and setup", () => {
  assert.deepEqual(parseServiceSchedulingConfiguration({
    service_team_id: "4",
    preparation_minutes: "30",
    setup_minutes: "60"
  }), {
    provided: true,
    timingProvided: true,
    preparationMinutes: 30,
    setupMinutes: 60,
    teamProvided: true,
    serviceTeamId: 4
  });

  const unassigned = parseServiceSchedulingConfiguration({
    service_team_id: "",
    preparation_minutes: "",
    setup_minutes: ""
  });
  assert.equal(unassigned.serviceTeamId, null);
  assert.equal(unassigned.preparationMinutes, null);
  assert.equal(unassigned.setupMinutes, null);

  assert.throws(() => parseServiceSchedulingConfiguration({
    service_team_id: [1, 2],
    preparation_minutes: 30,
    setup_minutes: 30
  }), /Service Team ID/);
  assert.throws(() => parseServiceSchedulingConfiguration({
    preparation_minutes: 10,
    setup_minutes: ""
  }), /both be configured/i);
});

test("service categories never infer a Service Team assignment", () => {
  assert.deepEqual(parseServiceSchedulingConfiguration({
    category: "Photography",
    service_name: "Photography and Videography"
  }), { provided: false });
});

test("an unassigned service remains valid catalog data but scheduling-incomplete", async () => {
  const [service] = await attachServiceSchedulingConfiguration([
    { id: 5, service_name: "Unreviewed Service", preparation_minutes: null, setup_minutes: null }
  ], async () => []);
  assert.equal(service.service_name, "Unreviewed Service");
  assert.equal(service.service_team_id, null);
  assert.equal(service.service_team, null);
  assert.equal(service.scheduling_configuration_complete, false);
});

test("an active reviewed team and trusted timing complete service configuration", async () => {
  const [service] = await attachServiceSchedulingConfiguration([
    { id: 8, preparation_minutes: 0, setup_minutes: 15 }
  ], async () => [{
    service_id: 8,
    service_team_id: 1,
    team_code: "PHOTO_VIDEO",
    team_name: "Photo & Video Team",
    available_team_count: 1,
    assignment_is_active: 1,
    team_is_active: 1
  }]);
  assert.equal(service.service_team_id, 1);
  assert.equal(service.service_team.team_code, "PHOTO_VIDEO");
  assert.equal(service.scheduling_configuration_complete, true);
  assert.equal(hasTrustedServiceTiming(service), true);
});

test("service assignment sync validates an active business-defined team", async () => {
  const calls = [];
  await syncServiceSchedulingConfiguration({}, 9, parseServiceSchedulingConfiguration({
    service_team_id: 2,
    preparation_minutes: 60,
    setup_minutes: 30
  }), async (_connection, sql, params) => {
    calls.push({ sql, params });
    if (/FROM service_teams/.test(sql)) {
      return [{ id: 2, team_code: "CATERING", is_active: 1 }];
    }
    return { affectedRows: 1 };
  });
  assert.ok(calls.some(call => /UPDATE services/.test(call.sql)));
  assert.ok(calls.some(call => /INSERT INTO service_team_assignments/.test(call.sql)));
  assert.equal(calls.filter(call => /INSERT INTO service_team_assignments/.test(call.sql)).length, 1);

  await assert.rejects(
    syncServiceSchedulingConfiguration({}, 9, parseServiceSchedulingConfiguration({
      service_team_id: 99,
      preparation_minutes: 30,
      setup_minutes: 30
    }), async (_connection, sql) => /FROM service_teams/.test(sql) ? [] : { affectedRows: 1 }),
    /no longer exists/
  );
});

test("clearing a reviewed team preserves the row and marks only that assignment inactive", async () => {
  const calls = [];
  await syncServiceSchedulingConfiguration({}, 9, parseServiceSchedulingConfiguration({
    service_team_id: ""
  }), async (_connection, sql, params) => {
    calls.push({ sql, params });
    return { affectedRows: 1 };
  });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /SELECT id, service_team_id[\s\S]*FOR UPDATE/);
  assert.match(calls[1].sql, /UPDATE service_team_assignments/);
  assert.match(calls[1].sql, /SET is_active = 0/);
  assert.deepEqual(calls[1].params, [9]);
});

test("multiple services using one team aggregate to one booking commitment", () => {
  const commitments = aggregateTeamCommitments([
    { service_id: 10, service_team_id: 1 },
    { service_id: 11, service_team_id: 1 },
    { service_id: 12, service_team_id: 2 }
  ]);
  assert.equal(commitments.get(1), 1);
  assert.equal(commitments.get(2), 1);
  assert.equal(commitments.size, 2);
});

test("new booking snapshots use one booking and Service Team identity", async () => {
  const calls = [];
  const result = await snapshotBookingServiceTeam({}, {
    bookingId: 10,
    serviceId: 30
  }, async (_connection, sql, params) => {
    calls.push({ sql, params });
    if (/FROM service_team_assignments/.test(sql)) {
      return [{
        service_team_id: 1,
        team_code: "PHOTO_VIDEO",
        team_name: "Photo & Video Team"
      }];
    }
    return { affectedRows: 1 };
  });
  assert.equal(result, 1);
  const insert = calls.find(call => /INSERT INTO booking_service_team_snapshots/.test(call.sql));
  assert.ok(insert);
  assert.match(insert.sql, /ON DUPLICATE KEY UPDATE/);
  assert.deepEqual(insert.params, [10, 1, "PHOTO_VIDEO", "Photo & Video Team"]);
  assert.doesNotMatch(insert.sql, /booking_service_selection_id/);
  assert.doesNotMatch(insert.sql, /service_id/);
});

test("an unassigned service creates no booking team snapshot", async () => {
  const calls = [];
  const result = await snapshotBookingServiceTeam({}, {
    bookingId: 10,
    serviceId: 30
  }, async (_connection, sql) => {
    calls.push(sql);
    return [];
  });
  assert.equal(result, 0);
  assert.equal(calls.some(sql => /INSERT INTO/.test(sql)), false);
});

test("service booking interval accepts only the five approved values", () => {
  for (const value of [60, 90, 120, 150, 180]) {
    assert.equal(parseMinimumTurnaroundMinutes(String(value)), value);
  }
  for (const value of [null, undefined, "", 0, 59, 61, 181, 90.5, "one hour", [60], true]) {
    assert.throws(
      () => parseMinimumTurnaroundMinutes(value),
      /Time Between Service Bookings/
    );
  }
});

test("only owners and admins can edit business scheduling configuration", () => {
  for (const role of ["owner", "admin"]) {
    assert.equal(canManageServiceScheduling({ role }), true);
    assert.equal(canEditServiceBookingInterval({ role }), true);
  }
  for (const role of ["staff", "customer", ""]) {
    assert.equal(canManageServiceScheduling({ role }), false);
    assert.equal(canEditServiceBookingInterval({ role }), false);
  }
});

test("unauthenticated users cannot list or mutate Service Teams", async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", createServiceTeamRoutes({
    schedulingSetup: { ready: Promise.resolve(), error: null }
  }));
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const address = server.address();
    for (const request of [
      ["GET", "/api/service-teams"],
      ["PUT", "/api/service-teams/1"]
    ]) {
      const response = await fetch(`http://127.0.0.1:${address.port}${request[1]}`, {
        method: request[0],
        headers: { "Content-Type": "application/json" },
        body: request[0] === "GET" ? undefined : "{}"
      });
      assert.equal(response.status, 401);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("startup verification requires Service Team metadata and reservation tables", () => {
  const schema = read("src/services/schema/catalog-schema-setup.js");
  const schedulingSchema = schema.slice(
    schema.indexOf("async function verifySchedulingMetadataSchema"),
    schema.indexOf("async function verifyCateringEnhancementSchema")
  );
  for (const table of [
    "service_teams",
    "service_team_assignments",
    "booking_service_team_snapshots",
    "service_team_reservations"
  ]) {
    assert.match(schema, new RegExp(table));
  }
  assert.doesNotMatch(schedulingSchema, /"status"/);

  const configuration = read("src/services/services/service-scheduling-configuration.js");
  assert.doesNotMatch(configuration, /team\.status|team_status|st\.status/);
  assert.match(configuration, /st\.is_active = 1/);
});

test("admin UI uses fixed Service Teams and no arbitrary resource creation", () => {
  const serviceUi = read("public/js/admin/features/ops-service-manager.js");
  const settingsUi = read("public/js/admin/features/ops-config.js");
  assert.match(serviceUi, /Service Scheduling/);
  assert.match(serviceUi, /name="service_team_id"/);
  assert.match(serviceUi, /Preparation Time/);
  assert.match(serviceUi, /Setup Time/);
  assert.match(serviceUi, /Choose the team responsible for this service/);
  assert.match(serviceUi, /\["owner", "admin"\]/);
  assert.doesNotMatch(serviceUi, /capacity_units_required/);

  assert.match(settingsUi, /<h4>Service Teams<\/h4>/);
  assert.match(settingsUi, /Available Teams/);
  assert.match(settingsUi, /Time Between Service Bookings/);
  assert.match(settingsUi, /Minimum buffer required between bookings assigned to the same Service Team\./);
  assert.match(settingsUi, /<select name="minimum_turnaround_minutes"/);
  assert.doesNotMatch(settingsUi, /Add Resource/);
  assert.doesNotMatch(settingsUi, /Resource Code/);
  assert.doesNotMatch(settingsUi, /Resource Name/);
  assert.doesNotMatch(read("src/routes/services/service-team-routes.js"), /router\.post/);
});

test("resource scheduling replaces whole-date authority without changing rental, PayMongo, or ORS modules", () => {
  assert.match(read("src/services/booking/event-date-reservations.js"), /INSERT INTO event_date_reservations/);
  assert.doesNotMatch(read("src/services/booking/booking-creation.js"), /reserveBookingEventDatesInTransaction/);
  assert.match(read("src/services/booking/booking-availability.js"), /inventory_id/);
  assert.match(read("src/services/checkout/paymongo-checkout.js"), /PayMongo/i);
  assert.match(read("src/services/checkout/prepared-booking-checkout.js"), /checkout/i);
  assert.match(read("src/services/routing/openrouteservice-provider.js"), /OpenRouteService|ORS/i);

  const schedulingSource = read("src/services/services/service-scheduling-configuration.js");
  assert.doesNotMatch(schedulingSource, /travel_minutes|travel time/i);
  assert.doesNotMatch(schedulingSource, /UPDATE bookings|UPDATE booking_service_selections/i);
});

test("the Part 1 interval contract remains booking-level and resource-scoped", () => {
  const contract = read("docs/scheduling-phase1-contract.md");
  for (const field of ["event_date", "event_start_time", "event_end_date", "event_end_time"]) {
    assert.match(contract, new RegExp(`bookings\\.${field}`));
  }
  assert.match(contract, /must not infer separate service start or end times/i);
  assert.match(contract, /Business closures now use the existing `business_closures` table/);
  assert.match(contract, /240 minutes of advance notice/);
  assert.match(contract, /minimum_turnaround_minutes/);
  assert.match(contract, /No fixed travel\s+time is stored/);
  assert.match(contract, /UNABLE_TO_VERIFY/);
});
