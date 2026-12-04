const crypto = require("crypto");

function defaultQuery(sql, params) {
  const { dbQuery } = require("../../database/query");
  return dbQuery(sql, params);
}

const REVIEW_DECISIONS = new Set([
  "reviewed",
  "keep_flagged"
]);

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0
    ? number
    : null;
}

function finiteNumber(value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function boundedText(value, maximum = 160) {
  return String(value ?? "").trim().slice(0, maximum) || null;
}

function canonicalizeEvidence(value) {
  if (Array.isArray(value)) {
    return value
      .map(canonicalizeEvidence)
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right))
      );
  }

  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        if (value[key] !== undefined) {
          result[key] = canonicalizeEvidence(value[key]);
        }
        return result;
      }, {});
  }

  return value;
}

function buildEvidenceHash(evidence) {
  const canonicalJson = JSON.stringify(canonicalizeEvidence(evidence || {}));
  return crypto
    .createHash("sha256")
    .update(canonicalJson, "utf8")
    .digest("hex");
}

function requiredTeams(schedule = {}, review = {}) {
  const source = Array.isArray(schedule.teams) && schedule.teams.length
    ? schedule.teams
    : review.booking_under_review?.required_service_teams || [];
  return source.map(team => ({
    service_team_id: positiveInteger(team.service_team_id),
    team_code: boundedText(team.team_code, 40)
  }));
}

function relatedBookings(schedule = {}, review = {}) {
  const references = Array.isArray(review.related_booking_references)
    ? review.related_booking_references
    : [];
  if (references.length) {
    return references.map(reference => ({
      booking_id: positiveInteger(reference.booking_id),
      relation: boundedText(reference.relation, 20),
      service_team_id: positiveInteger(reference.service_team_id),
      team_code: boundedText(reference.team_code, 40),
      event_start_at: boundedText(reference.event_start_at, 40),
      event_end_at: boundedText(reference.event_end_at, 40),
      venue_administrative_location: {
        barangay: boundedText(reference.administrative_location?.barangay, 120),
        city: boundedText(reference.administrative_location?.city, 120),
        province: boundedText(reference.administrative_location?.province, 120)
      }
    }));
  }

  return (Array.isArray(schedule.teams) ? schedule.teams : []).flatMap(team => [
    ["previous", team.previous_booking],
    ["next", team.next_booking]
  ].filter(([, booking]) => positiveInteger(booking?.booking_id)).map(([relation, booking]) => ({
    booking_id: positiveInteger(booking.booking_id),
    relation,
    service_team_id: positiveInteger(team.service_team_id),
    team_code: boundedText(team.team_code, 40),
    event_start_at: boundedText(booking.event_start_at, 40),
    event_end_at: boundedText(booking.event_end_at, 40),
    venue_administrative_location: {
      barangay: null,
      city: null,
      province: null
    }
  })));
}

function operationalEvidence(schedule = {}, review = {}, conflict = {}) {
  if (Array.isArray(review.transitions) && review.transitions.length) {
    return review.transitions.map(item => ({
      relation: boundedText(item.relation, 20),
      related_booking_id: positiveInteger(item.related_booking_id),
      service_team_id: positiveInteger(item.service_team_id),
      team_code: boundedText(item.team_code, 40),
      normal_booking_result: boundedText(item.normal_booking_result, 32),
      minimum_turnaround_minutes: finiteNumber(item.configured_booking_gap_minutes),
      actual_gap_minutes: finiteNumber(item.available_gap_minutes),
      preparation_minutes: finiteNumber(item.preparation_minutes),
      setup_minutes: finiteNumber(item.setup_minutes),
      travel_status: boundedText(item.travel_status, 20),
      estimated_travel_minutes: finiteNumber(item.estimated_travel_minutes),
      inbound_distance_meters: finiteNumber(item.inbound_route?.distance_meters),
      outbound_distance_meters: finiteNumber(item.outbound_route?.distance_meters),
      base_turnaround_margin: finiteNumber(item.base_turnaround_margin),
      operational_margin: finiteNumber(item.operational_margin)
    }));
  }

  return [{
    relation: "previous",
    related_booking_id: positiveInteger(conflict.previous_booking?.id),
    service_team_id: null,
    team_code: null,
    normal_booking_result: boundedText(
      review.normal_booking_result || schedule.overall_status,
      32
    ),
    minimum_turnaround_minutes: finiteNumber(
      conflict.timeline?.minimum_turnaround_minutes ??
      schedule.scheduling_policy?.minimum_buffer_minutes
    ),
    actual_gap_minutes: finiteNumber(conflict.timeline?.actual_gap_minutes),
    preparation_minutes: finiteNumber(conflict.driving_service?.preparation_minutes),
    setup_minutes: finiteNumber(conflict.driving_service?.setup_minutes),
    travel_status: boundedText(
      conflict.routes?.previous_venue_to_partyshop?.travel_status ||
      conflict.routes?.previous_venue_to_partyshop?.status,
      20
    ),
    estimated_travel_minutes: finiteNumber(
      conflict.routes?.previous_venue_to_partyshop?.estimated_travel_minutes ??
      conflict.routes?.previous_venue_to_partyshop?.travel_minutes
    ),
    inbound_distance_meters: finiteNumber(
      conflict.routes?.previous_venue_to_partyshop?.distance_meters
    ),
    outbound_distance_meters: finiteNumber(
      conflict.routes?.partyshop_to_target_venue?.distance_meters
    ),
    base_turnaround_margin: finiteNumber(conflict.base_turnaround_margin),
    operational_margin: finiteNumber(conflict.operational_margin)
  }];
}

function relevantServices(schedule = {}, review = {}) {
  if (Array.isArray(review.relevant_services)) {
    return review.relevant_services.map(service => ({
      booking_id: positiveInteger(service.booking_id),
      service_id: positiveInteger(service.service_id),
      service_team_id: positiveInteger(service.service_team_id),
      preparation_minutes: finiteNumber(service.preparation_minutes),
      setup_minutes: finiteNumber(service.setup_minutes)
    }));
  }

  const current = (Array.isArray(schedule.teams) ? schedule.teams : []).flatMap(team =>
    (Array.isArray(team.service_requirements) ? team.service_requirements : []).map(service => ({
      booking_id: positiveInteger(schedule.booking?.booking_id),
      service_id: positiveInteger(service.service_id),
      service_team_id: positiveInteger(team.service_team_id),
      preparation_minutes: finiteNumber(service.preparation_minutes),
      setup_minutes: finiteNumber(service.setup_minutes)
    }))
  );
  const related = (Array.isArray(review.related_booking_references)
    ? review.related_booking_references
    : []).flatMap(reference =>
    (Array.isArray(reference.relevant_services) ? reference.relevant_services : []).map(service => ({
      booking_id: positiveInteger(reference.booking_id),
      service_id: positiveInteger(service.service_id),
      service_team_id: positiveInteger(reference.service_team_id),
      preparation_minutes: finiteNumber(service.preparation_minutes),
      setup_minutes: finiteNumber(service.setup_minutes)
    }))
  );
  return [...current, ...related];
}

function relevantInventory(review = {}) {
  if (Array.isArray(review.relevant_inventory)) {
    return review.relevant_inventory.map(item => ({
      booking_id: positiveInteger(item.booking_id),
      inventory_id: positiveInteger(item.inventory_id),
      quantity: finiteNumber(item.quantity)
    }));
  }

  return (Array.isArray(review.related_booking_references)
    ? review.related_booking_references
    : []).flatMap(reference =>
    (Array.isArray(reference.relevant_items) ? reference.relevant_items : []).map(item => ({
      booking_id: positiveInteger(reference.booking_id),
      inventory_id: positiveInteger(item.inventory_id),
      quantity: finiteNumber(item.quantity)
    }))
  );
}

function buildConflictReviewEvidence({
  bookingId,
  conflict = {},
  schedule = {}
} = {}) {
  const id = positiveInteger(
    bookingId || schedule.booking?.booking_id || conflict.affected_booking?.id
  );
  if (!id) {
    throw Object.assign(new Error("A valid Booking ID is required."), {
      statusCode: 400,
      code: "INVALID_BOOKING_ID"
    });
  }

  const review = schedule.operational_review || conflict.operational_review || {};
  const booking = schedule.booking || review.booking_under_review || conflict.affected_booking || {};
  const location = review.booking_under_review?.administrative_location || {};

  return canonicalizeEvidence({
    booking_id: id,
    booking_schedule: {
      event_date: boundedText(booking.event_date, 10),
      event_start_time: boundedText(booking.event_start_time, 16),
      event_end_date: boundedText(booking.event_end_date, 10),
      event_end_time: boundedText(booking.event_end_time, 16)
    },
    required_service_teams: requiredTeams(schedule, review),
    related_bookings: relatedBookings(schedule, review),
    operational_evidence: operationalEvidence(schedule, review, conflict),
    relevant_services: relevantServices(schedule, review),
    relevant_inventory: relevantInventory(review),
    venue_administrative_location: {
      barangay: boundedText(location.barangay, 120),
      city: boundedText(location.city, 120),
      province: boundedText(location.province, 120)
    }
  });
}

function normalizeReviewRow(row, bookingId, evidenceHash) {
  if (!row) {
    return {
      booking_id: bookingId,
      evidence_hash: evidenceHash,
      review_state: "unreviewed",
      reviewed_at: null,
      reviewed_by: null
    };
  }

  const decision = REVIEW_DECISIONS.has(String(row.review_decision || ""))
    ? String(row.review_decision)
    : "unreviewed";
  return {
    booking_id: bookingId,
    evidence_hash: evidenceHash,
    review_state: decision,
    reviewed_at: row.reviewed_at || null,
    reviewed_by: positiveInteger(row.reviewed_by_user_id)
      ? {
          id: positiveInteger(row.reviewed_by_user_id),
          name: boundedText(row.reviewed_by_name, 160) || "Staff"
        }
      : null
  };
}

function createBookingAiConflictReviewService({ query = defaultQuery } = {}) {
  async function getReviewState({ bookingId, evidenceHash } = {}) {
    const id = positiveInteger(bookingId);
    const hash = String(evidenceHash || "").toLowerCase();
    if (!id || !/^[a-f0-9]{64}$/.test(hash)) {
      throw Object.assign(new Error("Valid current Booking review evidence is required."), {
        statusCode: 400,
        code: "INVALID_CONFLICT_REVIEW_EVIDENCE"
      });
    }

    const rows = await query(
      `SELECT review.review_decision,
              review.reviewed_at,
              review.reviewed_by_user_id,
              reviewer.full_name AS reviewed_by_name
       FROM booking_ai_conflict_reviews review
       LEFT JOIN users reviewer ON reviewer.id = review.reviewed_by_user_id
       WHERE review.booking_id = ?
         AND review.evidence_hash = ?
       LIMIT 1`,
      [id, hash]
    );
    return normalizeReviewRow(rows[0] || null, id, hash);
  }

  async function saveReviewDecision({
    bookingId,
    evidenceHash,
    reviewedByUserId,
    decision
  } = {}) {
    const id = positiveInteger(bookingId);
    const reviewerId = positiveInteger(reviewedByUserId);
    const hash = String(evidenceHash || "").toLowerCase();
    const normalizedDecision = String(decision || "").trim().toLowerCase();
    if (!id || !reviewerId || !/^[a-f0-9]{64}$/.test(hash)) {
      throw Object.assign(new Error("Valid current Booking review evidence is required."), {
        statusCode: 400,
        code: "INVALID_CONFLICT_REVIEW_EVIDENCE"
      });
    }
    if (!REVIEW_DECISIONS.has(normalizedDecision)) {
      throw Object.assign(new Error("Review decision must be reviewed or keep_flagged."), {
        statusCode: 400,
        code: "INVALID_CONFLICT_REVIEW_DECISION"
      });
    }

    await query(
      `INSERT INTO booking_ai_conflict_reviews
         (booking_id, evidence_hash, reviewed_by_user_id, review_decision, reviewed_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON DUPLICATE KEY UPDATE
         reviewed_by_user_id = VALUES(reviewed_by_user_id),
         review_decision = VALUES(review_decision),
         reviewed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP`,
      [id, hash, reviewerId, normalizedDecision]
    );
    return getReviewState({ bookingId: id, evidenceHash: hash });
  }

  return {
    getReviewState,
    saveReviewDecision
  };
}

const bookingAiConflictReviewService = createBookingAiConflictReviewService();

module.exports = {
  REVIEW_DECISIONS,
  canonicalizeEvidence,
  buildEvidenceHash,
  buildConflictReviewEvidence,
  normalizeReviewRow,
  createBookingAiConflictReviewService,
  getReviewState: bookingAiConflictReviewService.getReviewState,
  saveReviewDecision: bookingAiConflictReviewService.saveReviewDecision
};
