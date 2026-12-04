const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const {
  checklistFromFacts
} = require("../src/services/booking/service-team-scheduling-evidence");
const {
  createServiceTeamReservationService,
  serviceTeamCommitmentCanAffectCandidate,
  serviceTeamRelevantDateBounds
} = require("../src/services/booking/service-team-reservations");
const {
  SERVICE_TEAM_SCHEDULING_STATUS,
  assignCommitmentsToCapacity
} = require("../src/services/booking/service-team-scheduler");

const cateringRequirement = [{
  service_id: 1,
  service_name: "Premium Filipino Buffet",
  preparation_minutes: 120,
  setup_minutes: 60
}];

const september16Candidate = {
  commitment_key: "candidate",
  event_date: "2026-09-16",
  event_start_time: "08:00:00",
  event_end_date: "2026-09-16",
  event_end_time: "12:00:00",
  requirements: cateringRequirement
};

function affectsSeptember16(commitment, commitmentRequirements = null) {
  return serviceTeamCommitmentCanAffectCandidate({
    candidate: september16Candidate,
    candidateRequirements: cateringRequirement,
    commitment,
    commitmentRequirements,
    minimumBufferMinutes: 60
  });
}

test("Service Team availability ignores far commitments but retains cross-day scheduling influence", () => {
  assert.equal(affectsSeptember16({
    event_date: "2026-09-10",
    event_start_time: null,
    event_end_date: "2026-09-10",
    event_end_time: null
  }), false);

  assert.equal(affectsSeptember16({
    event_date: "2026-09-15",
    event_start_time: "22:00:00",
    event_end_date: "2026-09-16",
    event_end_time: "05:30:00"
  }), true);

  assert.deepEqual(
    serviceTeamRelevantDateBounds(september16Candidate, 60),
    { startDate: "2026-09-15", endDate: "2026-09-17" }
  );
});

test("Service Team scope uses the existing preparation, setup, and buffer boundary", () => {
  assert.equal(affectsSeptember16({
    event_date: "2026-09-16",
    event_start_time: "01:00:00",
    event_end_date: "2026-09-16",
    event_end_time: "04:00:00"
  }), false);

  assert.equal(affectsSeptember16({
    event_date: "2026-09-16",
    event_start_time: "01:00:00",
    event_end_date: "2026-09-16",
    event_end_time: "04:01:00"
  }), true);

  const nextRequirement = [{
    service_id: 2,
    preparation_minutes: 30,
    setup_minutes: 30
  }];
  assert.equal(affectsSeptember16({
    event_date: "2026-09-16",
    event_start_time: "14:00:00",
    event_end_date: "2026-09-16",
    event_end_time: "16:00:00"
  }, nextRequirement), false);
  assert.equal(affectsSeptember16({
    event_date: "2026-09-16",
    event_start_time: "13:59:00",
    event_end_date: "2026-09-16",
    event_end_time: "16:00:00"
  }, nextRequirement), true);
});

test("only nearby incomplete Service Team evidence remains unable to verify", async () => {
  const incompleteOldCommitment = {
    booking_id: 10,
    event_date: "2026-09-10",
    event_start_time: "10:00:00",
    event_end_date: "2026-09-10",
    event_end_time: "12:00:00",
    requirements: [{
      service_id: null,
      preparation_minutes: null,
      setup_minutes: null
    }]
  };
  const incompleteNearbyCommitment = {
    ...incompleteOldCommitment,
    booking_id: 11,
    event_date: "2026-09-15",
    event_start_time: "22:00:00",
    event_end_date: "2026-09-16",
    event_end_time: "05:30:00"
  };
  const scopedCommitments = [
    incompleteOldCommitment,
    incompleteNearbyCommitment
  ].filter(commitment => affectsSeptember16(
    commitment,
    commitment.requirements
  ));

  assert.deepEqual(scopedCommitments.map(item => item.booking_id), [11]);

  const oldOnly = await assignCommitmentsToCapacity({
    candidate: september16Candidate,
    existingCommitments: affectsSeptember16(
      incompleteOldCommitment,
      incompleteOldCommitment.requirements
    ) ? [incompleteOldCommitment] : [],
    availableTeamCount: 1,
    minimumBufferMinutes: 60
  });
  const nearby = await assignCommitmentsToCapacity({
    candidate: september16Candidate,
    existingCommitments: scopedCommitments,
    availableTeamCount: 1,
    minimumBufferMinutes: 60
  });

  assert.equal(oldOnly.status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(nearby.status, SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY);
  assert.equal(nearby.reason, "service_timing_requirements_unavailable");
});

async function reservationPreviewWithEvidence({
  commitmentRows = [],
  missingSnapshotRows = []
} = {}) {
  const queries = [];
  const readQuery = async (sql, params = []) => {
    queries.push({ sql, params });
    if (sql.includes("FROM service_teams")) {
      return [{
        id: 1,
        team_code: "CATERING",
        team_name: "Catering Team",
        available_team_count: 1,
        is_active: 1
      }];
    }
    if (sql.includes("FROM shop_settings")) {
      return [{ minimum_turnaround_minutes: 60 }];
    }
    if (sql.includes("FROM bookings b")) {
      return missingSnapshotRows;
    }
    if (sql.includes("FROM booking_service_team_snapshots snapshot")) {
      return commitmentRows;
    }
    if (sql.includes("FROM booking_service_selections selection")) {
      return [];
    }
    throw new Error(`Unexpected test query: ${sql}`);
  };
  const reservations = createServiceTeamReservationService({ readQuery });
  let scheduling = null;
  let error = null;
  try {
    scheduling = await reservations.checkRequiredTeamsReadOnly({
      candidate: september16Candidate,
      services: [],
      requiredTeamsOverride: [{
        service_team_id: 1,
        team_code: "CATERING",
        team_name: "Catering Team",
        requirements: cateringRequirement
      }],
      throwOnUnavailable: false
    });
  } catch (caughtError) {
    error = caughtError;
  }
  return { scheduling, error, queries };
}

test("read-only Package Builder scheduling applies scope before completeness checks", async () => {
  const farIncomplete = {
    id: 10,
    service_team_id: 1,
    event_date: "2026-09-10",
    event_start_time: null,
    event_end_date: "2026-09-10",
    event_end_time: null,
    reservation_status: "booked"
  };
  const farResult = await reservationPreviewWithEvidence({
    commitmentRows: [farIncomplete],
    missingSnapshotRows: [{ ...farIncomplete, id: 12 }]
  });

  assert.equal(farResult.scheduling.overall_status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.equal(farResult.scheduling.teams[0].commitment_count, 1);
  const missingSnapshotQuery = farResult.queries.find(({ sql }) =>
    sql.includes("FROM bookings b")
  );
  assert.deepEqual(
    missingSnapshotQuery.params.slice(-4),
    ["2026-09-15", "2026-09-15", "2026-09-17", "2026-09-17"]
  );
  assert.equal(
    farResult.queries.some(({ sql }) =>
      sql.includes("selection.id AS selection_id")
    ),
    false
  );

  const nearbyResult = await reservationPreviewWithEvidence({
    missingSnapshotRows: [{
      ...farIncomplete,
      id: 13,
      event_date: "2026-09-15",
      event_start_time: "22:00:00",
      event_end_date: "2026-09-16",
      event_end_time: "05:30:00"
    }]
  });
  assert.equal(nearbyResult.scheduling, null);
  assert.equal(nearbyResult.error?.code, "SERVICE_TEAM_UNABLE_TO_VERIFY");
});

test("Service Team capacity locking is deterministic and reservations are idempotent", () => {
  const source = read("src/services/booking/service-team-reservations.js");
  assert.match(source, /ORDER BY id ASC\$\{lockRows \? " FOR UPDATE" : ""\}/);
  assert.match(source, /reservation_status = 'prepared'[\s\S]*hold_expires_at <= NOW\(\)/);
  assert.match(source, /status === "awaiting_payment" \|\| status === "booked"/);
  assert.doesNotMatch(source, /ON DUPLICATE KEY UPDATE[\s\S]*reservation_status = 'prepared'/);
  assert.match(source, /booking_id, service_team_id/);
  assert.match(source, /overallSchedulingStatus/);
});

test("reservation lifecycle covers prepared, awaiting payment, booked, and definitive release", () => {
  const source = read("src/services/booking/service-team-reservations.js");
  assert.match(source, /DATE_ADD\(NOW\(\), INTERVAL \? MINUTE\)/);
  assert.match(source, /reservation_status = 'awaiting_payment', hold_expires_at = NULL/);
  assert.match(source, /reservation_status = 'booked', hold_expires_at = NULL/);
  assert.match(source, /DELETE reservation[\s\S]*FROM service_team_reservations reservation/);
});

test("historical scheduling never uses current assignment or current timing as fallback", () => {
  const evidence = read("src/services/booking/service-team-scheduling-evidence.js");
  assert.match(evidence, /selection\.selection_json/);
  assert.match(evidence, /service_team_snapshot/);
  assert.doesNotMatch(evidence, /configured_preparation_minutes|configured_setup_minutes|assignment_is_active/);
  assert.match(evidence, /active_historical_service_booking_missing_team_snapshot/);
  assert.match(evidence, /relevantStartDate/);
  assert.match(evidence, /relevantEndDate/);
  assert.match(evidence, /COALESCE\(b\.event_end_date, b\.event_date\)/);
});

test("authoritative commitment loading has no arbitrary date window and deduplicates booking-team identity", () => {
  const evidence = read("src/services/booking/service-team-scheduling-evidence.js");
  assert.doesNotMatch(evidence, /INTERVAL\s+8\s+DAY|DATE_SUB|DATE_ADD/);
  assert.match(evidence, /SELECT DISTINCT/);
  assert.match(evidence, /reservation\.booking_id = snapshot\.booking_id/);
  assert.match(evidence, /reservation\.service_team_id = snapshot\.service_team_id/);
});

test("checkout, payment, stale expiry, and approved cancellation share the reservation lifecycle", () => {
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const paymongo = read("src/routes/booking/booking-paymongo-checkout-routes.js");
  const payments = read("src/services/booking/booking-payments.js");
  const stale = read("src/services/booking/rental-checkout-holds.js");
  const cancellation = read("src/routes/booking/booking-cancellation-routes.js");
  assert.match(combined, /markServiceTeamReservationsAwaitingPaymentInTransaction/);
  assert.match(paymongo, /markServiceTeamReservationsAwaitingPaymentInTransaction/);
  assert.match(payments, /markServiceTeamReservationsBookedInTransaction/);
  assert.match(stale, /releaseServiceTeams/);
  assert.match(cancellation, /releaseServiceTeamReservationsInTransaction/);
  assert.match(cancellation, /allowBooked:\s*true/);
});

test("strong Service Team reservation states cannot be downgraded by preparation retries", () => {
  const source = read("src/services/booking/service-team-reservations.js");
  assert.match(source, /if \(status === "awaiting_payment" \|\| status === "booked"\) \{\s*continue;/);
  assert.match(source, /SERVICE_TEAM_RESERVATION_CONTEXT_MISMATCH/);
  assert.match(source, /expectedReservationCount !== existingRows\.length/);
  assert.match(source, /reservation_status IN \('prepared', 'awaiting_payment'\)/);
  assert.match(source, /reservation_status IN \('prepared', 'awaiting_payment', 'booked'\)/);
});

test("definitive and ambiguous PayMongo failures use different hold policies", () => {
  const paymongo = read("src/services/checkout/paymongo-checkout.js");
  const booking = read("src/routes/booking/booking-paymongo-checkout-routes.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(paymongo, /classifyPayMongoCreationFailure/);
  assert.match(paymongo, /status >= 400 && status < 500/);
  assert.match(booking, /creationFailure === "definitive"/);
  assert.match(booking, /markPayMongoCreationAmbiguous/);
  assert.match(booking, /releaseServiceTeamReservationsInTransaction/);
  assert.match(combined, /creationFailure === "definitive"/);
  assert.match(combined, /ambiguous combined PayMongo checkout creation/);
});

test("stale paid, expired, and ambiguous provider states reconcile safely", () => {
  const stale = read("src/services/booking/rental-checkout-holds.js");
  assert.match(stale, /reconcilePaid\(candidate, providerResult\.session\)/);
  assert.match(stale, /finalizeCombinedCheckoutPayment/);
  assert.match(stale, /finalizeBookingPayment/);
  assert.match(stale, /if \(currentDisposition === "expired"\)/);
  assert.match(stale, /PayMongo checkout session state is ambiguous/);
});

test("manual payments and direct confirmation share booked reservation transitions", () => {
  const manualQr = read("src/routes/booking/booking-manual-payment-routes.js");
  const manualDirect = read("src/routes/booking/booking-payment-routes.js");
  const status = read("src/routes/booking/booking-status-routes.js");
  assert.match(manualQr, /manual_booking_payment/);
  assert.match(manualQr, /idempotency_key/);
  assert.match(manualQr, /\["confirmed", "completed"\]\.includes\(newBookingStatus\)/);
  assert.match(manualDirect, /FOR UPDATE/);
  assert.match(manualDirect, /markServiceTeamReservationsBookedInTransaction/);
  assert.match(status, /newStatus === "confirmed"/);
  assert.match(status, /markServiceTeamReservationsBookedInTransaction/);
});

test("AI Builder remains an input to the normal combined checkout pipeline", () => {
  const aiRoute = read("src/routes/ai/package-builder/ai-package-builder-checkout-routes.js");
  const combined = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  assert.match(aiRoute, /checkout_draft_id/);
  assert.match(combined, /deriveTrustedAiCheckoutPayload/);
  assert.match(combined, /createBookingInTransaction/);
  assert.match(combined, /validateBookingAvailabilityInTransaction/);
});

test("preparation checklists use the booking targeted by each transition", () => {
  const serviceRow = (bookingId, serviceId, name) => ({
    booking_id: bookingId,
    service_id: serviceId,
    service_name_snapshot: name,
    snapshot_preparation_minutes: 60,
    snapshot_setup_minutes: 30,
    selection_json: JSON.stringify({
      service_team_snapshot: {
        service_team_id: 1,
        team_code: "PHOTO_VIDEO",
        team_name: "Photo & Video Team"
      }
    })
  });
  const serviceMap = new Map([
    [10, [serviceRow(10, 1, "Candidate Photography")]],
    [11, [serviceRow(11, 2, "Next Videography")]]
  ]);
  const preparation = {
    status: "PREPARATION_REQUIRED",
    timeline: { latest_departure_at: "2026-09-10T12:00:00+08:00" }
  };

  const checklist = checklistFromFacts({
    candidateBookingId: 10,
    candidateServices: serviceMap.get(10),
    serviceMap,
    rentalRowsByBooking: new Map([
      [10, [{ inventory_id: 5, item_name: "Candidate Tripod", qty: 1 }]],
      [11, [{ inventory_id: 6, item_name: "Next Light", qty: 2 }]]
    ]),
    teamResults: [{
      service_team_id: 1,
      team_name: "Photo & Video Team",
      candidate_booking: { booking_id: 10, booking_code: "BK-10" },
      next_booking: { booking_id: 11, booking_code: "BK-11" },
      previous_transition: preparation,
      next_transition: preparation
    }]
  });

  assert.deepEqual(checklist.map(group => group.title), [
    "Preparation for BK-10",
    "Preparation for BK-11"
  ]);
  assert.deepEqual(
    checklist.map(group => group.items.map(item => item.service_name || item.item_name)),
    [
      ["Candidate Photography", "Candidate Tripod"],
      ["Next Videography", "Next Light"]
    ]
  );
});

test("new bookings never use whole-date fallback and rental validation remains present", () => {
  const creation = read("src/services/booking/booking-creation.js");
  const regular = read("src/routes/booking/booking-create-routes.js");
  assert.doesNotMatch(creation, /reserveBookingEventDatesInTransaction|rentalOnlyBooking/);
  assert.match(regular, /validateBookingAvailabilityInTransaction/);
  assert.doesNotMatch(regular, /reserveBookingEventDatesInTransaction|rentalOnlyBooking/);
});
