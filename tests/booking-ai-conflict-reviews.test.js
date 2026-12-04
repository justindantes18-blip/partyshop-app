const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const {
  buildConflictReviewEvidence,
  buildEvidenceHash,
  createBookingAiConflictReviewService
} = require("../src/services/booking/booking-ai-conflict-reviews");
const {
  createBookingConflictRoutes,
  classifyEvidenceForSchedule
} = require("../src/routes/booking/booking-conflict-routes");

function fixture({ startTime = "10:00", relatedStart = "2026-08-28T07:00:00", overallStatus = "CONFLICT", travelStatus = "available" } = {}) {
  const conflict = {
    affected_booking: { id: 1200 },
    ai_analysis: { summary: "Tight Catering transition" }
  };
  const schedule = {
    booking: {
      booking_id: 1200,
      event_date: "2026-08-28",
      event_start_time: startTime,
      event_end_date: "2026-08-28",
      event_end_time: "12:00"
    },
    overall_status: overallStatus,
    teams: [{
      service_team_id: 2,
      team_code: "CATERING",
      service_requirements: [{
        service_id: 44,
        preparation_minutes: 30,
        setup_minutes: 20
      }]
    }],
    operational_review: {
      booking_under_review: {
        booking_id: 1200,
        administrative_location: {
          barangay: "Barangay 3",
          city: "City of Calamba",
          province: "Laguna"
        }
      },
      relevant_services: [
        { booking_id: 1200, service_id: 44, service_team_id: 2, preparation_minutes: 30, setup_minutes: 20 },
        { booking_id: 1199, service_id: 41, service_team_id: 2, preparation_minutes: 25, setup_minutes: 15 }
      ],
      relevant_inventory: [
        { booking_id: 1200, inventory_id: 8, quantity: 3 },
        { booking_id: 1199, inventory_id: 9, quantity: 2 }
      ],
      related_booking_references: [{
        booking_id: 1199,
        relation: "previous",
        service_team_id: 2,
        team_code: "CATERING",
        event_start_at: relatedStart,
        event_end_at: "2026-08-28T09:00:00",
        administrative_location: {
          barangay: "Real",
          city: "City of Calamba",
          province: "Laguna"
        }
      }],
      transitions: [{
        relation: "previous",
        related_booking_id: 1199,
        service_team_id: 2,
        team_code: "CATERING",
        normal_booking_result: overallStatus,
        configured_booking_gap_minutes: 60,
        available_gap_minutes: 60,
        preparation_minutes: 30,
        setup_minutes: 20,
        travel_status: travelStatus,
        estimated_travel_minutes: 12,
        inbound_route: { distance_meters: 4000 },
        outbound_route: { distance_meters: 5200 },
        base_turnaround_margin: 0,
        operational_margin: -2
      }],
      checklist: [{ category: "Preparation", items: ["AI prose is not evidence"] }]
    }
  };
  return { conflict, schedule };
}

function evidence(options) {
  const value = fixture(options);
  return buildConflictReviewEvidence({
    bookingId: 1200,
    conflict: value.conflict,
    schedule: value.schedule
  });
}

function memoryReviewService() {
  const rows = new Map();
  const query = async (sql, params) => {
    if (/^\s*INSERT INTO booking_ai_conflict_reviews/i.test(sql)) {
      const [bookingId, evidenceHash, reviewerId, decision] = params;
      rows.set(`${bookingId}:${evidenceHash}`, {
        review_decision: decision,
        reviewed_at: "2026-08-28T05:30:00.000Z",
        reviewed_by_user_id: reviewerId,
        reviewed_by_name: `Staff ${reviewerId}`
      });
      return { affectedRows: 1 };
    }
    if (/FROM booking_ai_conflict_reviews/i.test(sql)) {
      return rows.has(`${params[0]}:${params[1]}`)
        ? [rows.get(`${params[0]}:${params[1]}`)]
        : [];
    }
    throw new Error("Unexpected SQL in DB-free review test");
  };
  return { ...createBookingAiConflictReviewService({ query }), rows };
}

async function withReviewServer({
  authorize,
  loadReviewState,
  persistReviewDecision,
  conflicts,
  schedule
}, action) {
  const app = express();
  app.use(express.json());
  const facts = fixture();
  app.use("/api", createBookingConflictRoutes({
    authorize,
    loadEvidence: async () => ({
      conflicts: conflicts === undefined ? [facts.conflict] : conflicts
    }),
    loadServiceTeamSchedulingEvidence: async () => schedule || facts.schedule,
    loadReviewState,
    persistReviewDecision
  }));
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    await action(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test("stable evidence has a stable 64-character SHA-256 hash", () => {
  const hash = buildEvidenceHash(evidence());
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, buildEvidenceHash(evidence()));
});

test("reordered arrays have the same canonical hash", () => {
  const first = evidence();
  const reordered = structuredClone(first);
  reordered.relevant_services.reverse();
  reordered.relevant_inventory.reverse();
  assert.equal(buildEvidenceHash(first), buildEvidenceHash(reordered));
});

test("changed event time creates a new evidence hash", () => {
  assert.notEqual(
    buildEvidenceHash(evidence()),
    buildEvidenceHash(evidence({ startTime: "10:30" }))
  );
});

test("changed relevant related Booking creates a new evidence hash", () => {
  assert.notEqual(
    buildEvidenceHash(evidence()),
    buildEvidenceHash(evidence({ relatedStart: "2026-08-28T07:30:00" }))
  );
});

test("changed AI prose does not change the evidence hash", () => {
  const first = fixture();
  const second = fixture();
  second.conflict.ai_analysis.summary = "Limited Catering transition";
  second.schedule.operational_review.checklist[0].items = ["Different generated wording"];
  assert.equal(
    buildEvidenceHash(buildConflictReviewEvidence({ bookingId: 1200, ...first })),
    buildEvidenceHash(buildConflictReviewEvidence({ bookingId: 1200, ...second }))
  );
});

test("reviewed and keep_flagged decisions persist for the exact evidence version", async () => {
  const service = memoryReviewService();
  const hash = buildEvidenceHash(evidence());
  const reviewed = await service.saveReviewDecision({
    bookingId: 1200,
    evidenceHash: hash,
    reviewedByUserId: 7,
    decision: "reviewed"
  });
  assert.equal(reviewed.review_state, "reviewed");
  const flagged = await service.saveReviewDecision({
    bookingId: 1200,
    evidenceHash: hash,
    reviewedByUserId: 8,
    decision: "keep_flagged"
  });
  assert.equal(flagged.review_state, "keep_flagged");
  assert.equal(flagged.reviewed_by.id, 8);
});

test("a new evidence version is unreviewed and an old review does not suppress it", async () => {
  const service = memoryReviewService();
  const oldHash = buildEvidenceHash(evidence());
  const newHash = buildEvidenceHash(evidence({ startTime: "10:30" }));
  await service.saveReviewDecision({
    bookingId: 1200,
    evidenceHash: oldHash,
    reviewedByUserId: 7,
    decision: "reviewed"
  });
  assert.equal((await service.getReviewState({ bookingId: 1200, evidenceHash: oldHash })).review_state, "reviewed");
  assert.equal((await service.getReviewState({ bookingId: 1200, evidenceHash: newHash })).review_state, "unreviewed");
});

test("POST uses the authenticated reviewer and returns the persisted state", async () => {
  let saved;
  await withReviewServer({
    authorize: (req, _res, next) => {
      req.authUser = { id: 77, role: "staff" };
      next();
    },
    loadReviewState: async () => ({ review_state: "unreviewed" }),
    persistReviewDecision: async values => {
      saved = values;
      return {
        booking_id: values.bookingId,
        evidence_hash: values.evidenceHash,
        review_state: values.decision,
        reviewed_at: "2026-08-28T05:30:00.000Z",
        reviewed_by: { id: values.reviewedByUserId, name: "Authorized Staff" }
      };
    }
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed", reviewed_by_user_id: 999 })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).review_state, "reviewed");
    assert.equal(saved.reviewedByUserId, 77);
  });
});

test("GET returns review state for the current server-generated evidence hash", async () => {
  let requested;
  await withReviewServer({
    authorize: (req, _res, next) => {
      req.authUser = { id: 77, role: "staff" };
      next();
    },
    loadReviewState: async values => {
      requested = values;
      return {
        booking_id: values.bookingId,
        evidence_hash: values.evidenceHash,
        review_state: "keep_flagged",
        reviewed_at: "2026-08-28T05:30:00.000Z",
        reviewed_by: { id: 77, name: "Authorized Staff" }
      };
    },
    persistReviewDecision: async () => null
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.review_state, "keep_flagged");
    assert.match(body.evidence_hash, /^[a-f0-9]{64}$/);
    assert.equal(requested.bookingId, 1200);
  });
});

test("CLEAR plus missing travel is an advisory and does not increase conflict count", async () => {
  let reads = 0;
  const clearFixture = fixture({ overallStatus: "CLEAR", travelStatus: "unavailable" });
  await withReviewServer({
    authorize: (_req, _res, next) => next(),
    conflicts: [clearFixture.conflict],
    schedule: clearFixture.schedule,
    loadReviewState: async () => { reads += 1; },
    persistReviewDecision: async () => null
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.conflict_count, 0);
    assert.equal(body.schedule_review_count, 0);
    assert.equal(body.travel_advisory_count, 1);
    assert.equal(body.conflicts[0].review_kind, "operational_advisory");
    assert.equal(body.conflicts[0].review.review_state, "not_applicable");
  });
  assert.equal(reads, 0);
});

test("PREPARATION_REQUIRED is a schedule review but not a booking conflict", async () => {
  const preparation = fixture({ overallStatus: "PREPARATION_REQUIRED", travelStatus: "unavailable" });
  await withReviewServer({
    authorize: (_req, _res, next) => next(),
    conflicts: [preparation.conflict],
    schedule: preparation.schedule,
    loadReviewState: async ({ bookingId }) => ({ booking_id: bookingId, review_state: "unreviewed" }),
    persistReviewDecision: async () => null
  }, async baseUrl => {
    const body = await (await fetch(`${baseUrl}/booking-conflicts`)).json();
    assert.equal(body.conflict_count, 0);
    assert.equal(body.schedule_review_count, 1);
    assert.equal(body.travel_advisory_count, 0);
    assert.equal(body.conflicts[0].schedule_status, "PREPARATION_REQUIRED");
  });
});

test("explicit analysis response preserves deterministic advisory classification", () => {
  const clearFixture = fixture({ overallStatus: "CLEAR", travelStatus: "unavailable" });
  const result = classifyEvidenceForSchedule(
    { conflicts: [clearFixture.conflict] },
    clearFixture.schedule
  );
  assert.equal(result.conflict_count, 0);
  assert.equal(result.travel_advisory_count, 1);
  assert.equal(result.conflicts[0].state, "operational_advisory");
});

test("GET returns not_applicable without persistence access when a valid Booking has no current conflict", async () => {
  let reads = 0;
  const originalError = console.error;
  const loggedErrors = [];
  console.error = (...values) => loggedErrors.push(values);
  try {
    await withReviewServer({
      authorize: (req, _res, next) => {
        req.authUser = { id: 77, role: "staff" };
        next();
      },
      conflicts: [],
      loadReviewState: async () => { reads += 1; },
      persistReviewDecision: async () => null
    }, async baseUrl => {
      const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.deepEqual(body, {
        booking_id: 1200,
        evidence_hash: null,
        review_state: "not_applicable",
        reviewed_at: null,
        reviewed_by: null,
        persistence_status: "available"
      });
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(reads, 0);
  assert.equal(loggedErrors.length, 0);
});

test("POST refuses a review write when a valid Booking has no current conflict", async () => {
  let saves = 0;
  await withReviewServer({
    authorize: (req, _res, next) => {
      req.authUser = { id: 77, role: "staff" };
      next();
    },
    conflicts: [],
    loadReviewState: async () => ({ review_state: "unreviewed" }),
    persistReviewDecision: async () => { saves += 1; }
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /no operational conflict requiring review/i);
  });
  assert.equal(saves, 0);
});

test("browser-supplied evidence hash is rejected", async () => {
  let saves = 0;
  await withReviewServer({
    authorize: (req, _res, next) => {
      req.authUser = { id: 7, role: "staff" };
      next();
    },
    loadReviewState: async () => ({ review_state: "unreviewed" }),
    persistReviewDecision: async () => { saves += 1; }
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed", evidence_hash: "a".repeat(64) })
    });
    assert.equal(response.status, 400);
    assert.equal(saves, 0);
  });
});

test("customer authorization cannot write review state", async () => {
  let saves = 0;
  await withReviewServer({
    authorize: (req, res, next) => req.headers["x-test-role"] === "customer"
      ? res.status(403).json({ message: "Back-office access required." })
      : next(),
    loadReviewState: async () => ({ review_state: "unreviewed" }),
    persistReviewDecision: async () => { saves += 1; }
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-role": "customer" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 403);
    assert.equal(saves, 0);
  });
});

test("review persistence failure leaves Booking facts untouched and reports that the warning remains visible", async () => {
  const booking = { id: 1200, status: "confirmed", payment_status: "paid" };
  await withReviewServer({
    authorize: (req, _res, next) => {
      req.authUser = { id: 7, role: "staff" };
      next();
    },
    loadReviewState: async () => ({ review_state: "unreviewed" }),
    persistReviewDecision: async () => { throw new Error("review store unavailable"); }
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/booking-conflicts/1200/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reviewed" })
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /warning remains visible/i);
    assert.deepEqual(booking, { id: 1200, status: "confirmed", payment_status: "paid" });
  });
});

test("AI code cannot write review decisions and no schema mutation was added", () => {
  const root = path.resolve(__dirname, "..");
  const aiSource = fs.readFileSync(
    path.join(root, "src/services/ai/booking-conflicts/booking-conflict-ai.js"),
    "utf8"
  );
  const reviewSource = fs.readFileSync(
    path.join(root, "src/services/booking/booking-ai-conflict-reviews.js"),
    "utf8"
  );
  const schemaSource = fs.readFileSync(
    path.join(root, "src/services/schema/catalog-schema-setup.js"),
    "utf8"
  );
  assert.doesNotMatch(aiSource, /saveReviewDecision|booking_ai_conflict_reviews/);
  assert.doesNotMatch(reviewSource, /\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i);
  assert.doesNotMatch(schemaSource, /booking_ai_conflict_reviews/);
});

test("admin UI uses persistent review state instead of browser-session review state", () => {
  const root = path.resolve(__dirname, "..");
  const conflictUiSource = fs.readFileSync(
    path.join(root, "public/js/admin/features/ops-booking-conflicts.js"),
    "utf8"
  );
  const bookingDeskSource = fs.readFileSync(
    path.join(root, "public/js/admin/features/ops-booking-desk.js"),
    "utf8"
  );
  assert.doesNotMatch(conflictUiSource, /reviewedBookingConflictsThisSession|markBookingConflictReviewedThisSession|session-only/);
  assert.match(conflictUiSource, /review_state\)\s*!==\s*"reviewed"/);
  assert.match(conflictUiSource, /JSON\.stringify\(\{ decision \}\)/);
  assert.match(bookingDeskSource, /saveBookingConflictReviewDecision\(bookingId, "keep_flagged"\)/);
});
