const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  logMissingHistoricalServiceTeamSnapshots
} = require("../src/services/booking/service-team-snapshot-diagnostics");

const root = path.join(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

function withDiagnosticEnvironment(nodeEnv, callback) {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalLog = console.log;
  const calls = [];
  process.env.NODE_ENV = nodeEnv;
  console.log = (...args) => calls.push(args);

  try {
    callback(calls);
  } finally {
    console.log = originalLog;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
}

const diagnosticInput = {
  candidate: {
    event_date: "2026-09-10",
    event_end_date: "2026-09-11"
  },
  excludeBookingId: 41,
  missingSnapshotRows: [{
    id: 72,
    booking_code: "BK-072",
    event_date: "2026-09-10",
    event_end_date: null,
    event_start_time: "13:00:00",
    event_end_time: "17:00:00",
    status: "confirmed"
  }]
};

test("development logs only safe historical snapshot scheduling evidence", () => {
  withDiagnosticEnvironment("development", calls => {
    logMissingHistoricalServiceTeamSnapshots(diagnosticInput);

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "Historical Service Team snapshot check:");
    assert.deepEqual(calls[0][1], {
      candidate_event_date: "2026-09-10",
      candidate_event_end_date: "2026-09-11",
      exclude_booking_id: 41,
      missing_bookings: [{
        booking_id: 72,
        booking_code: "BK-072",
        event_date: "2026-09-10",
        event_end_date: "2026-09-10",
        event_start_time: "13:00:00",
        event_end_time: "17:00:00",
        status: "confirmed"
      }]
    });
  });
});

test("production and empty results produce no historical snapshot diagnostic", () => {
  withDiagnosticEnvironment("production", calls => {
    logMissingHistoricalServiceTeamSnapshots(diagnosticInput);
    assert.equal(calls.length, 0);
  });

  withDiagnosticEnvironment("development", calls => {
    logMissingHistoricalServiceTeamSnapshots({
      ...diagnosticInput,
      missingSnapshotRows: []
    });
    assert.equal(calls.length, 0);
  });
});

test("diagnostic preserves the fail-closed result and introduces no DB writes", () => {
  const reservations = read("src/services/booking/service-team-reservations.js");
  const evidence = read("src/services/booking/service-team-scheduling-evidence.js");
  const diagnostic = read("src/services/booking/service-team-snapshot-diagnostics.js");
  const diagnosticCall = reservations.indexOf("logMissingHistoricalServiceTeamSnapshots({");
  const failClosedReason = reservations.indexOf(
    '"active_historical_service_booking_missing_team_snapshot"',
    diagnosticCall
  );

  assert.ok(diagnosticCall >= 0);
  assert.ok(failClosedReason > diagnosticCall);
  assert.match(
    evidence,
    /SELECT b\.id,[\s\S]*b\.event_date,[\s\S]*b\.event_end_time,[\s\S]*b\.status[\s\S]*FROM bookings b/
  );

  assert.doesNotMatch(
    diagnostic,
    /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP)\b/i
  );

  const queryStart = evidence.indexOf(
    "async function loadActiveBookingsMissingTeamSnapshots"
  );
  const queryEnd = evidence.indexOf(
    "\nasync function loadServiceFacts",
    queryStart
  );
  assert.doesNotMatch(
    evidence.slice(queryStart, queryEnd),
    /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP)\b/i
  );
});

test("scheduling evidence exports its single servicesByBooking implementation", () => {
  const dbPath = require.resolve("../db");
  const queryPath = require.resolve("../src/database/query");
  const evidencePath = require.resolve(
    "../src/services/booking/service-team-scheduling-evidence"
  );
  const originalDb = require.cache[dbPath];
  const originalQuery = require.cache[queryPath];
  const originalEvidence = require.cache[evidencePath];

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
      query() {
        throw new Error("DB access is not allowed in this unit test.");
      }
    }
  };
  delete require.cache[queryPath];
  delete require.cache[evidencePath];

  try {
    const evidence = require(evidencePath);
    const source = read("src/services/booking/service-team-scheduling-evidence.js");
    assert.equal(typeof evidence.servicesByBooking, "function");
    assert.equal(
      (source.match(/function servicesByBooking\(/g) || []).length,
      1
    );
  } finally {
    delete require.cache[evidencePath];
    delete require.cache[queryPath];
    if (originalEvidence) require.cache[evidencePath] = originalEvidence;
    if (originalQuery) require.cache[queryPath] = originalQuery;
    if (originalDb) require.cache[dbPath] = originalDb;
    else delete require.cache[dbPath];
  }
});
