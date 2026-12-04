const { dbQuery } = require("../../../database/query");
const { safeJsonParse } = require("../../../utils/shared/json");

const {
  BUSINESS_SQL_CURRENT_DATE,
  businessDateRangeToUtcMysqlBounds,
  businessDateString,
  businessDateTimeString,
  addDaysToDateOnly
} = require(
  "../../../utils/shared/date-time"
);

const {
  createBookingAvailabilitySnapshotLoader
} = require("../../booking/booking-availability");
const {
  loadBusinessInsightSettings
} = require("../business-insights/business-insight-settings");
const {
  validateWorkspaceToolArguments
} = require("./workspace-validation");
const {
  buildTrustedCollectionLedgerQuery,
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets,
  loadTrustedCollectionComparison,
  loadTrustedCollectionSourceBreakdown
} = require("../../finance/trusted-collection-ledger");
const {
  loadTrustedBookingSeries
} = require("../../booking/trusted-booking-analytics");
const {
  loadBookingOperationalState
} = require("../../booking/booking-readiness");
const {
  loadBookingConflictEvidence
} = require("../../booking/booking-conflict-evidence");
const {
  loadBookingOperationalReviewEvidence
} = require("../../booking/booking-operational-review-evidence");
const {
  OPERATIONAL_REVIEW_HORIZON_MINUTES,
  TIGHT_TRANSITION_MIN_MINUTES,
  TIGHT_TRANSITION_MAX_MINUTES,
  scheduleReviewClassification
} = require("../../booking/booking-operational-review");

const {
  loadTrustedServicePerformance
} = require(
  "../../services/trusted-service-analytics"
);

const {
  withOperationalSourceCategory
} = require("../../finance/operational-source-classification");

const loadReadOnlyAvailability = createBookingAvailabilitySnapshotLoader({
  query: (_connection, sql, params) => dbQuery(sql, params),
  lockRows: false
});

const TRUSTED_SOURCE_ALLOWLIST = new Set([
  "Bookings",
  "Transactions",
  "Sales Orders",
  "Rental Assets",
  "Inventory",
  "Packages",
  "Services",
  "AI Business Insights"
]);

const TRUSTED_TOOL_SOURCES = Object.freeze({
  get_booking: ["Bookings"],
  search_bookings: ["Bookings"],
  get_upcoming_bookings: ["Bookings"],
  get_bookings_needing_attention: ["Bookings", "Transactions", "Services"],
  get_outstanding_booking_balances: ["Bookings", "Transactions"],
  get_overdue_rental_returns: ["Bookings", "Rental Assets"],
  get_booking_readiness: ["Bookings", "Transactions", "Rental Assets", "Inventory", "Services", "Sales Orders"],
  get_booking_preparation: ["Bookings", "Rental Assets", "Inventory", "Services", "Sales Orders"],
  get_booking_conflicts: ["Bookings", "Rental Assets", "Inventory", "Services"],
  get_conflict_details: ["Bookings", "Rental Assets", "Inventory", "Services"],
  get_operational_risk_summary: ["Bookings", "Rental Assets", "Inventory", "Services"],
  get_sales_order: ["Sales Orders", "Transactions"],
  get_recent_sales_orders: ["Sales Orders", "Transactions"],
  search_customers: ["Bookings", "Sales Orders"],
  get_customer_operational_summary: ["Bookings", "Transactions", "Sales Orders"],
  get_inventory_status: ["Inventory"],
  get_catalog: ["Packages", "Services"],
  check_rental_availability: ["Bookings", "Rental Assets", "Inventory"],
  check_booking_rental_availability: ["Bookings", "Rental Assets", "Inventory"],
  get_revenue_comparison: ["Transactions"],
  get_collection_source_breakdown: ["Transactions"],
  get_revenue_summary_range: ["Transactions"],
  get_revenue_series: ["Transactions"],
  get_booking_series: ["Bookings"],
  get_package_revenue_performance: ["Transactions", "Packages"],
  get_service_performance: ["Bookings", "Services"],
  get_top_packages: ["Bookings", "Packages"],
  get_top_services: ["Bookings", "Services"],
  search_transactions: ["Transactions"],
  get_operational_summary: ["Bookings", "Transactions", "Sales Orders", "Rental Assets", "Inventory", "Services"],
  get_operational_priorities: ["Bookings", "Transactions", "Sales Orders", "Rental Assets", "Inventory", "Services"],
  get_inventory_issue_summary: ["Rental Assets", "Inventory"],
  get_business_insights: ["AI Business Insights"]
});

function attachTrustedResultMetadata(result, now = new Date()) {
  const safeResult = result && typeof result === "object" ? result : {};
  const sources = (Array.isArray(safeResult.sources) ? safeResult.sources : TRUSTED_TOOL_SOURCES[safeResult.tool] || [])
    .filter(source => TRUSTED_SOURCE_ALLOWLIST.has(source));
  const snapshot = safeResult.tool === "get_business_insights";
  const generatedAt = safeResult.rows?.[0]?.generated_at || null;

  return {
    ...safeResult,
    sources,
    freshness: snapshot ? "snapshot" : "live",
    data_as_of: snapshot ? generatedAt : businessDateTimeString(now)
  };
}

function number(value) {
  const result = Number(value || 0);
  return Number.isFinite(result) ? result : 0;
}

function normalizeMoneyRows(rows, keys) {
  return (rows || []).map(row => {
    const normalized = { ...row };
    keys.forEach(key => { normalized[key] = number(row[key]); });
    return normalized;
  });
}

function paymentStage(total, collected, remaining, persistedStatus = "") {
  const status = String(persistedStatus || "").trim().toLowerCase();
  if (remaining <= 0 && (collected > 0 || status === "paid")) return "Full Payment";
  if (collected > 0) return "Partial Payment";
  return status === "pending" ? "Pending Payment" : "Unpaid";
}

const BOOKING_COLUMNS = [
  "booking_code", "customer_name", "event_date", "package_name", "total",
  "amount_collected", "remaining_balance", "payment_status", "payment_stage", "status"
];

const RENTAL_RECOVERY_DATE_SQL = `CASE
  WHEN LOWER(COALESCE(b.rental_return_method, '')) = 'staff_pickup'
    THEN b.rental_pickup_date
  ELSE COALESCE(b.rental_return_date, b.event_end_date, b.event_date)
END`;

const BOOKING_SELECT = `
  SELECT b.id, b.booking_code, b.customer_id, b.customer_name, b.event_type,
    DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
    TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
    DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
    TIME_FORMAT(b.event_end_time, '%H:%i') AS event_end_time,
    b.rental_return_method,
    DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
    TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
    DATE_FORMAT(b.rental_pickup_date, '%Y-%m-%d') AS rental_pickup_date,
    TIME_FORMAT(b.rental_pickup_window_start, '%H:%i') AS rental_pickup_window_start,
    TIME_FORMAT(b.rental_pickup_window_end, '%H:%i') AS rental_pickup_window_end,
    b.package_id, b.package_name, b.subtotal, b.amount, b.amount_paid, b.balance,
    b.payment_status, b.status, b.release_status, b.return_status,
    COALESCE(items.item_count, 0) AS rental_item_count,
    COALESCE(items.items_text, '') AS rental_items,
    COALESCE(services.service_count, 0) AS service_count,
    COALESCE(services.completed_count, 0) AS completed_service_count
  FROM bookings b
  LEFT JOIN (
    SELECT booking_id, COUNT(*) AS item_count,
      GROUP_CONCAT(CONCAT(item_name, ' x', qty) ORDER BY id SEPARATOR ', ') AS items_text
    FROM booking_items GROUP BY booking_id
  ) items ON items.booking_id = b.id
  LEFT JOIN (
    SELECT booking_id, COUNT(*) AS service_count,
      SUM(CASE WHEN LOWER(COALESCE(status, '')) = 'completed' THEN 1 ELSE 0 END) AS completed_count
    FROM booking_service_fulfillments GROUP BY booking_id
  ) services ON services.booking_id = b.id`;

function normalizeBookings(rows) {
  return normalizeMoneyRows(rows, ["subtotal", "amount", "amount_paid", "balance"]).map(row => {
    const total = number(row.amount) || number(row.subtotal);
    const collected = number(row.amount_paid);
    const remaining = remainingBalance(total, collected, row.balance);
    return {
      ...row,
      total,
      amount_collected: collected,
      remaining_balance: remaining,
      payment_stage: paymentStage(total, collected, remaining, row.payment_status),
      rental_item_count: number(row.rental_item_count),
      service_count: number(row.service_count),
      completed_service_count: number(row.completed_service_count)
    };
  });
}

async function getBooking(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT} WHERE UPPER(b.booking_code) = ? AND b.status <> 'awaiting_payment' LIMIT 1`,
    [args.bookingCode]
  ));
  return {
    tool: "get_booking", rows, columns: BOOKING_COLUMNS,
    navigation: "bookings",
    reference: rows[0] ? { type: "booking", code: rows[0].booking_code, id: rows[0].id } : null
  };
}

const BOOKING_CONFLICT_LABELS = Object.freeze({
  rental_quantity_shortage: "Rental Quantity Shortage",
  rental_return_dependency: "Rental Return Dependency",
  partial_return_dependency: "Partial Return Dependency",
  overdue_return_dependency: "Overdue Rental Return",
  damaged_inventory_dependency: "Damaged Inventory Dependency",
  lost_inventory_dependency: "Lost Inventory Dependency",
  return_timing_conflict: "Rental Return Timing Conflict",
  staff_pickup_return_time_unknown: "Staff Pickup Return Timing Review",
  consecutive_rental_dependency: "Consecutive Rental Dependency"
});

const BOOKING_CONFLICT_SEVERITY_RANK = Object.freeze({
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  needs_review: 1
});

function formatBookingConflictLabel(value) {
  const key = String(value || "").trim().toLowerCase();
  if (BOOKING_CONFLICT_LABELS[key]) return BOOKING_CONFLICT_LABELS[key];
  return key.replaceAll("_", " ").replace(/\b\w/g, character => character.toUpperCase()) || "Booking Conflict";
}

function trustedConflictQuantity(value) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function conflictTimeline(value = {}) {
  return {
    booking_code: String(value.booking_code || ""),
    event_date: value.event_date || null,
    event_start_time: value.event_start_time || null,
    event_end_date: value.event_end_date || null,
    event_end_time: value.event_end_time || null
  };
}

function conflictInventory(value = {}) {
  return {
    item_name: String(value.item_name || ""),
    required_quantity: trustedConflictQuantity(value.required_quantity),
    usable_quantity: trustedConflictQuantity(value.usable_quantity),
    outstanding_quantity: trustedConflictQuantity(value.outstanding_quantity),
    unavailable_dependency_quantity: trustedConflictQuantity(value.unavailable_dependency_quantity),
    effectively_available_quantity: trustedConflictQuantity(value.effectively_available_quantity),
    damaged_quantity: trustedConflictQuantity(value.damaged_quantity),
    lost_quantity: trustedConflictQuantity(value.lost_quantity),
    shortage_quantity: trustedConflictQuantity(value.shortage_quantity)
  };
}

function conflictRecovery(value = {}) {
  const method = String(value.rental_return_method || "").toLowerCase();
  return {
    rental_return_method: method === "staff_pickup"
      ? "Staff Pickup"
      : method === "customer_return"
        ? "Return to Store"
        : "Not recorded",
    rental_return_date: value.rental_return_date || null,
    rental_return_time: value.rental_return_time || null,
    rental_pickup_date: value.rental_pickup_date || null,
    rental_pickup_window_start: value.rental_pickup_window_start || null,
    rental_pickup_window_end: value.rental_pickup_window_end || null
  };
}

function conflictDependency(value = {}, itemName = "") {
  const factors = (Array.isArray(value.factors) ? value.factors : []).map(formatBookingConflictLabel);
  return {
    item_name: String(itemName || ""),
    related_booking_code: String(value.related_booking_code || ""),
    related_booking_timeline: conflictTimeline(value.relevant_timeline),
    recovery: conflictRecovery(value.recovery),
    prior_reserved_quantity: trustedConflictQuantity(value.prior_reserved_quantity),
    released_quantity: trustedConflictQuantity(value.released_quantity),
    returned_quantity: trustedConflictQuantity(value.returned_quantity),
    damaged_quantity: trustedConflictQuantity(value.damaged_quantity),
    lost_quantity: trustedConflictQuantity(value.lost_quantity),
    outstanding_quantity: trustedConflictQuantity(value.outstanding_quantity),
    material_unavailable_quantity: trustedConflictQuantity(value.material_unavailable_quantity),
    released_at: value.released_at || null,
    returned_at: value.returned_at || null,
    factors,
    review_note: factors.includes("Staff Pickup Return Timing Review")
      ? "The actual return-to-shop time has not been verified."
      : null
  };
}

function trustedOperationalRoute(value = {}) {
  return {
    travel_status: String(value.travel_status || "unavailable"),
    estimated_travel_minutes: trustedConflictQuantity(value.estimated_travel_minutes),
    duration_seconds: trustedConflictQuantity(value.duration_seconds),
    distance_meters: trustedConflictQuantity(value.distance_meters),
    provider: value.provider ? String(value.provider).slice(0, 80) : null,
    reason: value.reason ? String(value.reason).slice(0, 100) : null
  };
}

function trustedServiceTeamOperationalDetails(schedule = {}) {
  if (!schedule || typeof schedule !== "object" || !schedule.booking) return null;

  const review = schedule.operational_review || {};
  const classification = scheduleReviewClassification(schedule, review);
  const reviewTransitions = Array.isArray(review.transitions) ? review.transitions : [];
  const teams = Array.isArray(schedule.teams) ? schedule.teams : [];
  const transitions = reviewTransitions.map(item => {
    const team = teams.find(value =>
      Number(value?.service_team_id || 0) === Number(item?.service_team_id || 0)
    ) || {};
    const relatedId = Number(item?.related_booking_id || 0);
    const schedulerTransition = item.relation === "previous"
      ? team.previous_transition
      : team.next_transition;
    const timeline = schedulerTransition?.timeline || {};
    const previousBooking = item.relation === "previous"
      ? team.previous_booking
      : schedule.booking;
    const nextBooking = item.relation === "previous"
      ? schedule.booking
      : team.next_booking;

    return {
      service_team: {
        service_team_id: Number(item.service_team_id || team.service_team_id) || null,
        team_code: String(item.team_code || team.team_code || "") || null,
        team_name: String(item.team_name || team.team_name || "Service Team")
      },
      affected_resource: String(item.team_name || team.team_name || item.team_code || team.team_code || "Service Team"),
      relation: String(item.relation || "") || null,
      previous_booking: previousBooking || null,
      next_booking: nextBooking || null,
      related_booking_id: relatedId || null,
      related_booking_code: item.related_booking_code || null,
      previous_event_end: timeline.previous_event_end_at || null,
      next_event_start: timeline.next_event_start_at || null,
      transition_gap_minutes: trustedConflictQuantity(
        timeline.actual_gap_minutes ?? item.available_gap_minutes
      ),
      minimum_turnaround_minutes: trustedConflictQuantity(
        timeline.minimum_buffer_minutes ?? item.configured_booking_gap_minutes
      ),
      preparation_minutes: trustedConflictQuantity(
        timeline.preparation_minutes ?? item.preparation_minutes
      ),
      setup_minutes: trustedConflictQuantity(
        timeline.setup_minutes ?? item.setup_minutes
      ),
      team_ready_at: timeline.team_ready_at || null,
      required_arrival_at: timeline.required_arrival_at || null,
      preparation_deadline_at: timeline.preparation_deadline_at || null,
      authoritative_result: String(
        schedulerTransition?.status || item.normal_booking_result || team.status || "UNABLE_TO_VERIFY"
      ).toUpperCase(),
      authoritative_reason: schedulerTransition?.reason || team.reason || null,
      operational_finding: item.advisory_type || null,
      operational_reason: item.advisory_reason || null,
      tight_transition: item.tight_transition === true,
      travel_advisory: {
        authority: "advisory_only",
        travel_status: String(item.travel_status || "unavailable"),
        previous_venue_to_party_shop: trustedOperationalRoute(item.inbound_route),
        party_shop_to_next_venue: trustedOperationalRoute(item.outbound_route),
        estimated_total_road_travel_minutes: trustedConflictQuantity(item.estimated_travel_minutes),
        estimated_operational_requirement_minutes: trustedConflictQuantity(
          item.estimated_operational_requirement_minutes
        ),
        estimated_margin_minutes: trustedConflictQuantity(item.estimated_margin_minutes)
      }
    };
  });

  return {
    evidence_kind: "trusted_service_team_operational_review",
    authoritative: schedule.authoritative === true,
    authoritative_result: String(
      schedule.overall_status || review.normal_booking_result || "UNABLE_TO_VERIFY"
    ).toUpperCase(),
    authoritative_reason: schedule.reason || null,
    operational_finding: classification.advisory_type || null,
    operational_reason: review.primary_issue || null,
    review_kind: classification.review_kind,
    is_authoritative_booking_conflict: classification.counts_as_conflict === true,
    needs_operational_review: classification.needs_review === true ||
      classification.review_kind === "operational_advisory",
    booking: schedule.booking,
    scheduling_policy: {
      ...(schedule.scheduling_policy || {}),
      operational_relationship_horizon_minutes: OPERATIONAL_REVIEW_HORIZON_MINUTES,
      tight_transition_minimum_minutes: TIGHT_TRANSITION_MIN_MINUTES,
      tight_transition_maximum_minutes: TIGHT_TRANSITION_MAX_MINUTES,
      tight_transition_bounds: "inclusive",
      horizon_is_scheduling_buffer: false,
      travel_authority: "advisory_only"
    },
    authoritative_formula_meaning: {
      team_ready_at: "previous_event_end + minimum_turnaround_minutes",
      required_arrival_at: "next_event_start - setup_minutes",
      preparation_deadline_at: "required_arrival_at - preparation_minutes",
      note: "These formulas explain trusted timestamps already calculated by the Service Team scheduler; AI must not recalculate or override its result."
    },
    authoritative_classification_meaning: [
      "If previous_event_end is after next_event_start, the authoritative result is CONFLICT.",
      "Otherwise, team_ready_at at or before preparation_deadline_at means CLEAR.",
      "Otherwise, team_ready_at at or before required_arrival_at means PREPARATION_REQUIRED.",
      "Otherwise, the authoritative result is CONFLICT."
    ],
    status_meanings: {
      CLEAR: "The authoritative Service Team scheduler permits the transition normally.",
      PREPARATION_REQUIRED: "The transition is technically possible, but the normal preparation window is insufficient.",
      CONFLICT: "The authoritative Service Team scheduler cannot support the transition."
    },
    service_teams: teams.map(team => ({
      service_team_id: Number(team.service_team_id || 0) || null,
      team_code: String(team.team_code || "") || null,
      team_name: String(team.team_name || "Service Team"),
      available_team_count: trustedConflictQuantity(team.available_team_count),
      authoritative_result: String(team.status || "UNABLE_TO_VERIFY").toUpperCase()
    })),
    transitions
  };
}

function trustedBookingConflictDetails(conflict = {}) {
  const verifiedFacts = (Array.isArray(conflict.verified_facts) ? conflict.verified_facts : []).map(fact => ({
    item_name: String(fact.item_name || ""),
    required_quantity: trustedConflictQuantity(fact.required_quantity),
    physical_quantity: trustedConflictQuantity(fact.physical_quantity),
    usable_quantity: trustedConflictQuantity(fact.usable_quantity),
    outstanding_quantity: trustedConflictQuantity(fact.outstanding_quantity),
    unavailable_dependency_quantity: trustedConflictQuantity(fact.unavailable_dependency_quantity),
    effectively_available_quantity: trustedConflictQuantity(fact.effectively_available_quantity),
    damaged_quantity: trustedConflictQuantity(fact.damaged_quantity),
    lost_quantity: trustedConflictQuantity(fact.lost_quantity),
    shortage_quantity: trustedConflictQuantity(fact.shortage_quantity),
    related_dependencies: (Array.isArray(fact.related_dependencies) ? fact.related_dependencies : [])
      .map(dependency => conflictDependency(dependency, fact.item_name))
  }));
  const operationalDetails = trustedServiceTeamOperationalDetails(
    conflict.service_team_schedule
  );
  return {
    affected_booking: conflictTimeline(conflict.affected_booking),
    primary_conflict: formatBookingConflictLabel(conflict.primary_type),
    severity: String(conflict.severity || "needs_review"),
    confidence: String(conflict.confidence || "incomplete"),
    needs_review: Boolean(conflict.needs_review),
    related_booking_codes: (Array.isArray(conflict.related_bookings) ? conflict.related_bookings : [])
      .map(booking => String(booking?.booking_code || "")).filter(Boolean),
    inventory: (Array.isArray(conflict.inventory) ? conflict.inventory : []).map(conflictInventory),
    contributing_factors: (Array.isArray(conflict.contributing_factors) ? conflict.contributing_factors : [])
      .map(formatBookingConflictLabel),
    verified_facts: verifiedFacts,
    ...(operationalDetails ? { service_team_operational_review: operationalDetails } : {})
  };
}

function conflictListRow(conflict = {}) {
  const details = trustedBookingConflictDetails(conflict);
  const operational = details.service_team_operational_review;
  const shortages = details.inventory
    .filter(item => Number(item.shortage_quantity) > 0)
    .map(item => `${item.item_name}: ${item.shortage_quantity}`);
  return {
    booking_code: details.affected_booking.booking_code,
    event_date: details.affected_booking.event_date,
    severity: details.severity,
    primary_conflict: details.primary_conflict,
    confidence: details.confidence,
    data_status: details.confidence === "verified" ? "Verified" : "Additional Review Required",
    related_bookings: details.related_booking_codes.join(", "),
    affected_items: details.inventory.map(item => item.item_name).filter(Boolean).join(", "),
    shortages: shortages.join(", "),
    contributing_factors: details.contributing_factors.join(", "),
    review_status: details.needs_review ? "Needs Review" : "Verified Evidence",
    ...(operational ? {
      authoritative_result: operational.authoritative_result,
      operational_finding: operational.operational_finding || "None",
      affected_service_teams: operational.transitions
        .map(item => item.service_team.team_name).filter(Boolean).join(", "),
      travel_evidence: operational.transitions.some(
        item => item.travel_advisory.travel_status === "available"
      ) ? "Available (advisory only)" : "Unavailable (advisory only)"
    } : {})
  };
}

function prioritizeBookingConflicts(conflicts) {
  return [...conflicts].sort((left, right) =>
    (BOOKING_CONFLICT_SEVERITY_RANK[String(right?.severity || "")] || 0) -
      (BOOKING_CONFLICT_SEVERITY_RANK[String(left?.severity || "")] || 0) ||
    String(left?.affected_booking?.event_date || "").localeCompare(String(right?.affected_booking?.event_date || "")) ||
    Number(left?.affected_booking?.id || 0) - Number(right?.affected_booking?.id || 0)
  );
}

async function loadWorkspaceConflictEvidence(args, dependencies = {}) {
  const loader = dependencies.loadEvidence || loadBookingConflictEvidence;
  const response = await loader({
    booking_code: args.bookingCode || undefined,
    start_date: args.startDate || undefined,
    end_date: args.endDate || undefined
  });
  const conflicts = Array.isArray(response?.conflicts) ? response.conflicts : [];
  const operationalLoader = dependencies.loadOperationalReviewEvidence ||
    (!dependencies.loadEvidence ? loadBookingOperationalReviewEvidence : null);
  const enriched = operationalLoader
    ? await Promise.all(conflicts.map(async conflict => {
        const bookingId = Number(conflict?.affected_booking?.id || 0);
        if (!Number.isInteger(bookingId) || bookingId <= 0) return conflict;
        try {
          const schedule = await operationalLoader(bookingId);
          return { ...conflict, service_team_schedule: schedule };
        } catch (_error) {
          return conflict;
        }
      }))
    : conflicts;
  return prioritizeBookingConflicts(
    args.severity ? enriched.filter(conflict => String(conflict?.severity || "") === args.severity) : enriched
  );
}

async function getBookingConflicts(args, dependencies = {}) {
  const conflicts = (await loadWorkspaceConflictEvidence(args, dependencies)).slice(0, args.limit);
  const rows = conflicts.map(conflictListRow);
  const exact = args.bookingCode && conflicts.length === 1 ? conflicts[0] : null;
  return {
    tool: "get_booking_conflicts",
    rows,
    columns: [
      "booking_code", "event_date", "severity", "primary_conflict", "confidence", "data_status",
      "authoritative_result", "operational_finding", "affected_service_teams", "travel_evidence",
      "related_bookings", "affected_items", "shortages", "contributing_factors", "review_status"
    ],
    navigation: "bookings",
    reference: exact ? {
      type: "booking",
      code: exact.affected_booking.booking_code,
      id: exact.affected_booking.id
    } : null,
    message: rows.length ? undefined : "No active Booking Conflict or bounded Operational Review evidence was found for the requested scope."
  };
}

async function loadWorkspaceOperationalReview(bookingId, dependencies = {}) {
  const loader = dependencies.loadOperationalReviewEvidence ||
    (!dependencies.loadEvidence ? loadBookingOperationalReviewEvidence : null);
  if (!loader) return null;
  try {
    return await loader(bookingId);
  } catch (_error) {
    return null;
  }
}

async function getConflictDetails(args, dependencies = {}) {
  const loadBooking = dependencies.getBooking || getBooking;
  const bookingResult = await loadBooking({ bookingCode: args.bookingCode });
  const booking = bookingResult?.rows?.[0];
  if (!booking) {
    return {
      tool: "get_conflict_details", rows: [], columns: [], navigation: "bookings", reference: null,
      message: `No Booking record was found for ${args.bookingCode}.`
    };
  }

  const conflicts = await loadWorkspaceConflictEvidence({ ...args, limit: 1 }, dependencies);
  const conflict = conflicts.find(value =>
    String(value?.affected_booking?.booking_code || "").toUpperCase() === args.bookingCode
  );
  const reference = { type: "booking", code: booking.booking_code, id: booking.id };
  if (!conflict) {
    const schedule = await loadWorkspaceOperationalReview(booking.id, dependencies);
    const operational = trustedServiceTeamOperationalDetails(schedule);
    if (operational) {
      return {
        tool: "get_conflict_details",
        rows: [{
          booking_code: booking.booking_code,
          authoritative_result: operational.authoritative_result,
          operational_finding: operational.operational_finding || "None",
          review_kind: operational.review_kind,
          is_authoritative_booking_conflict: operational.is_authoritative_booking_conflict
        }],
        columns: ["booking_code", "authoritative_result", "operational_finding", "review_kind", "is_authoritative_booking_conflict"],
        navigation: "bookings",
        reference,
        details: {
          booking_code: booking.booking_code,
          has_active_conflict: operational.is_authoritative_booking_conflict,
          service_team_operational_review: operational
        },
        sections: operational.transitions.length ? [{
          key: "service_team_operational_review",
          title: "Trusted Service Team Operational Review",
          rows: operational.transitions,
          columns: ["affected_resource", "authoritative_result", "operational_finding", "transition_gap_minutes", "minimum_turnaround_minutes", "preparation_minutes", "setup_minutes", "team_ready_at", "required_arrival_at", "preparation_deadline_at"]
        }] : [],
        message: operational.is_authoritative_booking_conflict
          ? `The authoritative Service Team scheduler reports a Booking Conflict for ${booking.booking_code}.`
          : `The authoritative Service Team result and any separate operational advisory are shown for ${booking.booking_code}.`
      };
    }
    return {
      tool: "get_conflict_details", rows: [], columns: [], navigation: "bookings", reference,
      details: { booking_code: booking.booking_code, has_active_conflict: false },
      message: `No active Booking Conflict or bounded Operational Review evidence was found for ${booking.booking_code}.`
    };
  }

  const details = trustedBookingConflictDetails(conflict);
  const dependencyRows = details.verified_facts.flatMap(fact => fact.related_dependencies);
  const operationalRows = details.service_team_operational_review?.transitions || [];
  return {
    tool: "get_conflict_details",
    rows: [conflictListRow(conflict)],
    columns: ["booking_code", "event_date", "authoritative_result", "operational_finding", "severity", "primary_conflict", "confidence", "data_status", "related_bookings", "affected_items", "shortages", "review_status"],
    sections: [
      ...(operationalRows.length ? [{
        key: "service_team_operational_review",
        title: "Trusted Service Team Operational Review",
        rows: operationalRows,
        columns: ["affected_resource", "authoritative_result", "operational_finding", "transition_gap_minutes", "minimum_turnaround_minutes", "preparation_minutes", "setup_minutes", "team_ready_at", "required_arrival_at", "preparation_deadline_at", "travel_advisory"]
      }] : []),
      {
        key: "verified_inventory",
        title: "Verified Inventory Facts",
        rows: details.inventory,
        columns: ["item_name", "required_quantity", "usable_quantity", "unavailable_dependency_quantity", "effectively_available_quantity", "outstanding_quantity", "damaged_quantity", "lost_quantity", "shortage_quantity"]
      },
      ...(dependencyRows.length ? [{
        key: "verified_related_bookings",
        title: "Verified Related Booking Recovery Facts",
        rows: dependencyRows,
        columns: ["item_name", "related_booking_code", "prior_reserved_quantity", "released_quantity", "returned_quantity", "outstanding_quantity", "material_unavailable_quantity", "damaged_quantity", "lost_quantity", "released_at", "returned_at", "recovery", "review_note"]
      }] : [])
    ],
    details: {
      evidence_kind: details.service_team_operational_review
        ? "verified_booking_conflict_with_trusted_service_team_operational_review"
        : "verified_booking_conflict",
      has_active_conflict: details.service_team_operational_review
        ? details.service_team_operational_review.is_authoritative_booking_conflict
        : true,
      ...details
    },
    navigation: "bookings",
    reference: {
      type: "booking",
      code: conflict.affected_booking.booking_code,
      id: conflict.affected_booking.id
    }
  };
}

async function getOperationalRiskSummary(args, dependencies = {}) {
  const range = operationalDateRange(args.period, dependencies.now || new Date());
  const conflicts = await loadWorkspaceConflictEvidence({
    startDate: range.startDate,
    endDate: range.endDate,
    severity: args.severity
  }, dependencies);
  if (!conflicts.length) {
    return {
      tool: "get_operational_risk_summary", rows: [], columns: [], navigation: "bookings",
      details: {
        period: range.label,
        start_date: range.startDate,
        end_date: range.endDate,
        total_conflict_groups: 0,
        authoritative_service_team_conflicts: 0,
        preparation_required_reviews: 0,
        operational_advisories: 0,
        needs_additional_review: 0
      },
      message: `No active Booking Conflict or bounded Operational Review evidence was found for ${range.label.toLowerCase()}.`
    };
  }

  const counts = Object.fromEntries(Object.keys(BOOKING_CONFLICT_SEVERITY_RANK).map(severity => [severity, 0]));
  conflicts.forEach(conflict => {
    const severity = String(conflict?.severity || "needs_review");
    if (Object.hasOwn(counts, severity)) counts[severity] += 1;
  });
  const visibleConflicts = conflicts.slice(0, args.limit);
  const operationalDetails = conflicts
    .map(conflict => trustedBookingConflictDetails(conflict).service_team_operational_review)
    .filter(Boolean);
  const rows = [{
    period: range.label,
    start_date: range.startDate,
    end_date: range.endDate,
    total_conflict_groups: conflicts.length,
    critical_conflicts: counts.critical,
    high_conflicts: counts.high,
    medium_conflicts: counts.medium,
    low_conflicts: counts.low,
    needs_review_conflicts: counts.needs_review,
    needs_additional_review: conflicts.filter(conflict => conflict.needs_review).length,
    authoritative_service_team_conflicts: operationalDetails.filter(
      details => details.authoritative_result === "CONFLICT"
    ).length,
    preparation_required_reviews: operationalDetails.filter(
      details => details.authoritative_result === "PREPARATION_REQUIRED"
    ).length,
    operational_advisories: operationalDetails.filter(
      details => details.review_kind === "operational_advisory"
    ).length,
    nearest_event_date: conflicts.map(conflict => conflict?.affected_booking?.event_date).filter(Boolean).sort()[0] || null,
    affected_booking_codes: visibleConflicts.map(conflict => conflict?.affected_booking?.booking_code).filter(Boolean).join(", "),
    primary_conflicts: [...new Set(visibleConflicts.map(conflict => formatBookingConflictLabel(conflict?.primary_type)))].join(", ")
  }];
  return {
    tool: "get_operational_risk_summary",
    rows,
    columns: ["period", "total_conflict_groups", "authoritative_service_team_conflicts", "preparation_required_reviews", "operational_advisories", "critical_conflicts", "high_conflicts", "medium_conflicts", "low_conflicts", "needs_review_conflicts", "needs_additional_review", "nearest_event_date", "affected_booking_codes"],
    sections: [{
      key: "booking_conflicts",
      title: `Booking Conflicts and Operational Review — ${range.label}`,
      scope: "requested_period",
      start_date: range.startDate,
      end_date: range.endDate,
      rows: visibleConflicts.map(conflictListRow),
      columns: ["booking_code", "event_date", "severity", "primary_conflict", "confidence", "related_bookings", "affected_items", "shortages", "review_status"]
    }],
    details: {
      ordering: "Deterministic severity followed by nearest event date",
      severity_counts: counts
    },
    navigation: "bookings"
  };
}

function blockerRows(readiness) {
  return [
    ...(readiness.blockers || []).map(item => ({
      level: "blocker",
      type: item.type,
      item: item.item_name || item.order_code || "Booking",
      verified_reason: item.message
    })),
    ...(readiness.warnings || []).map(item => ({
      level: "warning",
      type: item.type,
      item: item.item_name || item.service_name || "Booking",
      verified_reason: item.message
    }))
  ].slice(0, 25);
}

async function getBookingReadiness(args, dependencies = {}) {
  const loader = dependencies.loadBookingOperationalState || loadBookingOperationalState;
  const state = await loader(args.bookingCode, dependencies);
  if (!state) {
    return { tool: "get_booking_readiness", rows: [], columns: [], navigation: "bookings", reference: null };
  }
  const readiness = state.readiness;
  const rows = [{
    booking_code: readiness.booking_code,
    event_date: readiness.event_date,
    event_start_time: readiness.event_start_time,
    booking_status: readiness.booking_status,
    event_timing: readiness.event_timing,
    event_notice: readiness.event_notice,
    readiness_status: readiness.readiness_status,
    blocker_count: readiness.blockers.length,
    warning_count: readiness.warnings.length,
    expected_services: readiness.services.expected_count,
    fulfillment_tracked_services: readiness.services.fulfillment_tracked_count,
    missing_service_information: readiness.services.missing_fulfillment_count
  }];
  const issueRows = blockerRows(readiness);

  return {
    tool: "get_booking_readiness",
    rows,
    columns: Object.keys(rows[0]),
    details: readiness,
    sections: [
      {
        title: "Verified Payment Readiness",
        rows: [readiness.payment],
        columns: ["total_amount", "required_payment", "amount_collected", "remaining_balance", "payment_status", "payment_plan", "requirement_satisfied", "ready"]
      },
      {
        title: "Verified Rental Readiness",
        rows: readiness.rentals.items,
        columns: ["item_name", "required_quantity", "usable_quantity", "reserved_quantity", "available_quantity", "shortage_quantity", "damaged_quantity", "lost_quantity", "release_status", "return_status"]
      },
      {
        title: "Verified Service Fulfillment",
        rows: readiness.services.items,
        columns: ["service_name", "status", "tracking_status", "event_ready", "completion_status"]
      },
      {
        title: "Verified Completion Readiness",
        rows: [readiness.completion],
        columns: ["ready_to_complete", "progress_percent", "completed_count", "total_count"]
      },
      ...(readiness.sales_order.linked ? [{
        title: "Verified Linked Sales Order",
        rows: [readiness.sales_order],
        columns: ["order_code", "status", "payment_status", "fulfillment_status", "total_amount", "amount_collected", "remaining_balance", "fulfillment_method", "fulfillment_date", "fulfillment_time"]
      }] : []),
      ...(issueRows.length ? [{
        title: "Verified Readiness Review",
        rows: issueRows,
        columns: ["level", "type", "item", "verified_reason"]
      }] : [])
    ],
    navigation: "bookings",
    navigations: readiness.sales_order.linked ? ["transactions"] : [],
    reference: { type: "booking", code: readiness.booking_code, id: state.booking.id }
  };
}

async function getBookingPreparation(args, dependencies = {}) {
  const loader = dependencies.loadBookingOperationalState || loadBookingOperationalState;
  const state = await loader(args.bookingCode, dependencies);
  if (!state) {
    return { tool: "get_booking_preparation", rows: [], columns: [], navigation: "bookings", reference: null };
  }
  const preparation = state.preparation;
  const rows = [{
    booking_code: preparation.booking.booking_code,
    event_date: preparation.booking.event_date,
    event_start_time: preparation.booking.event_start_time,
    event_timing: preparation.booking.event_timing,
    preparation_notice: preparation.preparation_notice,
    readiness_status: preparation.readiness_status,
    checklist_items: preparation.checklist.length,
    unresolved_items: preparation.checklist.filter(item => item.status !== "ready").length,
    expected_services: state.readiness.services.expected_count,
    fulfillment_tracked_services: state.readiness.services.fulfillment_tracked_count,
    missing_service_information: state.readiness.services.missing_fulfillment_count
  }];

  return {
    tool: "get_booking_preparation",
    rows,
    columns: Object.keys(rows[0]),
    details: preparation,
    sections: [
      {
        title: "Verified Preparation Checklist",
        rows: preparation.checklist,
        columns: ["category", "item", "status", "verified_requirement"]
      },
      {
        title: "Verified Rental Preparation",
        rows: preparation.rental_preparation,
        columns: ["item_name", "required_quantity", "usable_quantity", "reserved_quantity", "available_quantity", "shortage_quantity", "damaged_quantity", "lost_quantity"]
      },
      {
        title: "Verified Service Preparation",
        rows: preparation.services,
        columns: ["service_name", "status", "tracking_status", "event_ready", "completion_status"]
      },
      {
        title: "Verified Shop Item Preparation",
        rows: preparation.for_sale_items,
        columns: ["item_name", "required_quantity", "stock_quantity", "stock_state", "shortage_quantity", "ready"]
      }
    ],
    navigation: "bookings",
    reference: { type: "booking", code: preparation.booking.booking_code, id: state.booking.id }
  };
}

async function searchBookings(args) {
  const where = ["b.status <> 'awaiting_payment'"];
  const params = [];
  if (args.query) {
    where.push("LOWER(CONCAT_WS(' ', b.booking_code, b.customer_name, b.event_type, b.package_name)) LIKE ?");
    params.push(`%${args.query.toLowerCase()}%`);
  }
  if (args.status) { where.push("LOWER(b.status) = ?"); params.push(args.status); }
  if (args.startDate) { where.push("DATE(b.event_date) >= ?"); params.push(args.startDate); }
  if (args.endDate) { where.push("DATE(COALESCE(b.event_end_date, b.event_date)) <= ?"); params.push(args.endDate); }
  params.push(args.limit);
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT} WHERE ${where.join(" AND ")} ORDER BY b.event_date DESC, b.id DESC LIMIT ?`, params
  ));
  return { tool: "search_bookings", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getUpcomingBookings(args, query = dbQuery) {
  const rangeCondition = args.startDate && args.endDate
    ? "AND DATE(b.event_date) BETWEEN ? AND ?"
    : "";
  const params = args.startDate && args.endDate
    ? [args.startDate, args.endDate, args.limit]
    : [args.limit];
  const rows = normalizeBookings(await query(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled', 'completed')
       AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ${BUSINESS_SQL_CURRENT_DATE}
       ${rangeCondition}
     ORDER BY b.event_date ASC, b.id ASC LIMIT ?`, params
  ));
  return { tool: "get_upcoming_bookings", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getBookingsNeedingAttention(args, query = dbQuery) {
  const rangeCondition = args.startDate && args.endDate
    ? "AND DATE(b.event_date) BETWEEN ? AND ?"
    : "";
  const params = args.startDate && args.endDate
    ? [args.startDate, args.endDate, args.limit]
    : [args.limit];
  const rows = normalizeBookings(await query(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled', 'completed')
       AND (
         LOWER(COALESCE(b.status, '')) = 'pending'
         OR LOWER(COALESCE(b.payment_status, '')) IN ('unpaid', 'partial', 'pending')
         OR (LOWER(COALESCE(b.release_status, '')) = 'released'
             AND LOWER(COALESCE(b.return_status, '')) <> 'returned'
             AND DATE(${RENTAL_RECOVERY_DATE_SQL}) < ${BUSINESS_SQL_CURRENT_DATE})
         OR COALESCE(services.completed_count, 0) < COALESCE(services.service_count, 0)
       )
       ${rangeCondition}
     ORDER BY b.event_date ASC, b.id ASC LIMIT ?`, params
  ));
  return { tool: "get_bookings_needing_attention", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getOutstandingBookingBalances(args, query = dbQuery) {
  const rows = normalizeBookings(await query(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND (COALESCE(b.balance, 0) > 0 OR LOWER(COALESCE(b.payment_status, '')) IN ('unpaid', 'partial', 'pending'))
     ORDER BY COALESCE(b.balance, 0) DESC, b.event_date ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_outstanding_booking_balances", rows, columns: BOOKING_COLUMNS, navigation: "transactions" };
}

async function getOverdueRentalReturns(args, query = dbQuery) {
  const rows = normalizeBookings(await query(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND LOWER(COALESCE(b.release_status, '')) = 'released'
       AND LOWER(COALESCE(b.return_status, '')) <> 'returned'
       AND DATE(${RENTAL_RECOVERY_DATE_SQL}) < ${BUSINESS_SQL_CURRENT_DATE}
     ORDER BY ${RENTAL_RECOVERY_DATE_SQL} ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_overdue_rental_returns", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

const SALES_SELECT = `
  SELECT so.id, so.order_code, so.customer_id, so.customer_name, so.fulfillment_method,
    DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
    TIME_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
    so.total_amount, so.amount_paid, so.payment_status, so.status,
    DATE_FORMAT(so.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
    COALESCE(items.item_count, 0) AS item_count, COALESCE(items.items_text, '') AS items
  FROM sales_orders so
  LEFT JOIN (
    SELECT order_id, COUNT(*) AS item_count,
      GROUP_CONCAT(CONCAT(item_name, ' x', qty) ORDER BY id SEPARATOR ', ') AS items_text
    FROM sales_order_items GROUP BY order_id
  ) items ON items.order_id = so.id`;

function normalizeSalesOrders(rows) {
  return normalizeMoneyRows(rows, ["total_amount", "amount_paid"]).map(row => {
    const total = number(row.total_amount);
    const collected = number(row.amount_paid);
    const remaining = Math.max(0, total - collected);
    return {
      ...row,
      amount_collected: collected,
      remaining_balance: remaining,
      payment_stage: paymentStage(total, collected, remaining, row.payment_status),
      item_count: number(row.item_count)
    };
  });
}

async function getSalesOrder(args) {
  const rows = normalizeSalesOrders(await dbQuery(
    `${SALES_SELECT} WHERE UPPER(so.order_code) = ? AND so.status <> 'awaiting_payment' LIMIT 1`, [args.orderCode]
  ));
  return {
    tool: "get_sales_order", rows,
    columns: ["order_code", "customer_name", "fulfillment_method", "pickup_date", "total_amount", "amount_collected", "remaining_balance", "payment_status", "payment_stage", "status"],
    navigation: "sales_orders",
    reference: rows[0] ? { type: "sales_order", code: rows[0].order_code, id: rows[0].id } : null
  };
}

async function getRecentSalesOrders(args, query = dbQuery) {
  const rows = normalizeSalesOrders(await query(
    `${SALES_SELECT} WHERE so.status <> 'awaiting_payment' ORDER BY so.created_at DESC, so.id DESC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_recent_sales_orders", rows, columns: ["order_code", "customer_name", "total_amount", "amount_collected", "remaining_balance", "payment_status", "payment_stage", "status", "created_at"], navigation: "sales_orders" };
}

async function loadCustomerMatches(args, query = dbQuery) {
  const where = args.customerId ? "u.id = ?" : "LOWER(CONCAT_WS(' ', u.full_name, u.phone)) LIKE ?";
  const value = args.customerId || `%${String(args.query || "").toLowerCase()}%`;
  return query(
    `SELECT u.id, u.full_name, u.phone,
       COUNT(DISTINCT b.id) AS booking_count, COUNT(DISTINCT so.id) AS sales_order_count,
       MAX(DATE(b.event_date)) AS latest_event_date
     FROM users u
     LEFT JOIN bookings b ON b.customer_id = u.id AND b.status <> 'awaiting_payment'
     LEFT JOIN sales_orders so ON so.customer_id = u.id AND so.status <> 'awaiting_payment'
     WHERE LOWER(u.role) = 'customer' AND ${where}
     GROUP BY u.id, u.full_name, u.phone ORDER BY u.full_name ASC LIMIT ?`,
    [value, args.limit]
  );
}

function normalizedCustomerMatches(rows, args) {
  const normalized = (rows || []).map(row => ({
    id: number(row.id),
    full_name: String(row.full_name || ""),
    phone: String(row.phone || ""),
    booking_count: number(row.booking_count),
    sales_order_count: number(row.sales_order_count),
    latest_event_date: row.latest_event_date || null
  }));
  if (args.customerId) return normalized.filter(row => row.id === args.customerId);
  const sought = String(args.query || "").trim().toLowerCase();
  const exact = normalized.filter(row =>
    row.full_name.trim().toLowerCase() === sought || row.phone.trim().toLowerCase() === sought
  );
  return exact.length ? exact : normalized;
}

function maskedContact(value) {
  const text = String(value || "").trim();
  if (!text) return "Not recorded";
  const visible = text.slice(-4);
  return `${"•".repeat(Math.max(0, Math.min(7, text.length - visible.length)))}${visible}`;
}

async function searchCustomers(args, query = dbQuery) {
  const rows = await loadCustomerMatches(args, query);
  return {
    tool: "search_customers",
    rows: normalizedCustomerMatches(rows, args),
    columns: ["full_name", "phone", "booking_count", "sales_order_count", "latest_event_date"], navigation: "customers"
  };
}

function remainingBalance(total, paid, persistedBalance) {
  const persisted = Number(persistedBalance);
  if (Number.isFinite(persisted) && persisted >= 0) return persisted;
  return Math.max(0, number(total) - number(paid));
}

function customerBookingRows(rows) {
  return (rows || []).map(raw => {
    const classified = withOperationalSourceCategory({ ...raw, record_type: "booking" });
    const total = number(raw.amount ?? raw.subtotal);
    const collected = number(raw.amount_paid);
    const remaining = remainingBalance(total, collected, raw.balance);
    return {
      booking_code: String(raw.booking_code || ""),
      event_date: raw.event_date || null,
      event_end_date: raw.event_end_date || raw.event_date || null,
      event_type: String(raw.event_type || ""),
      package_service_summary: String(raw.package_service_summary || raw.package_name || raw.rental_items || "Custom booking"),
      booking_status: String(raw.status || ""),
      payment_status: String(raw.payment_status || ""),
      total,
      amount_collected: collected,
      remaining_balance: remaining,
      payment_stage: paymentStage(total, collected, remaining, raw.payment_status),
      release_status: String(raw.release_status || ""),
      return_status: String(raw.return_status || ""),
      linked_sales_order_code: String(raw.linked_sales_order_code || ""),
      source_category: classified.source_category,
      is_upcoming: Boolean(number(raw.is_upcoming)),
      overdue_return: Boolean(number(raw.overdue_return))
    };
  });
}

function customerSalesOrderRows(rows) {
  return (rows || []).map(raw => {
    const classified = withOperationalSourceCategory({ ...raw, record_type: "sales_order" });
    const total = number(raw.total_amount);
    const collected = number(raw.amount_paid);
    const remaining = Math.max(0, total - collected);
    return {
      order_code: String(raw.order_code || ""),
      total,
      amount_collected: collected,
      remaining_balance: remaining,
      payment_stage: paymentStage(total, collected, remaining, raw.payment_status),
      payment_status: String(raw.payment_status || ""),
      fulfillment_method: String(raw.fulfillment_method || ""),
      order_status: String(raw.status || ""),
      fulfillment_date: raw.fulfillment_date || null,
      source_category: classified.source_category,
      is_upcoming: Boolean(number(raw.is_upcoming))
    };
  });
}

async function getCustomerOperationalSummary(args, query = dbQuery) {
  const candidates = normalizedCustomerMatches(
    await loadCustomerMatches({ ...args, limit: Math.min(args.limit, 5) }, query),
    args
  );
  if (candidates.length !== 1) {
    const safeCandidates = candidates.slice(0, 5).map(candidate => ({
      customer_id: candidate.id,
      full_name: candidate.full_name,
      contact_hint: maskedContact(candidate.phone),
      booking_count: candidate.booking_count,
      sales_order_count: candidate.sales_order_count,
      latest_event_date: candidate.latest_event_date
    }));
    return {
      tool: "get_customer_operational_summary",
      rows: safeCandidates,
      columns: ["customer_id", "full_name", "contact_hint", "booking_count", "sales_order_count", "latest_event_date"],
      navigation: "customers",
      reference: null,
      disambiguation: candidates.length > 1,
      message: candidates.length > 1
        ? "Multiple verified customer records matched. Please choose the correct customer before requesting an operational summary."
        : "I couldn't find that customer in PartyShop records."
    };
  }

  const customer = candidates[0];
  const [bookingRecords, salesOrderRecords] = await Promise.all([
    query(
      `SELECT b.id, b.booking_code, b.package_id, b.package_name, b.customer_selections,
         b.event_type,
         DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
         DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
         b.subtotal, b.amount, b.amount_paid, b.balance, b.payment_status, b.status,
         b.release_status, b.return_status, b.checkout_group_id,
         cg.booking_id AS linked_booking_id, cg.sales_order_id AS linked_sales_order_id,
         so.order_code AS linked_sales_order_code,
         COALESCE(NULLIF(TRIM(b.package_name), ''), NULLIF(items.items_text, ''),
           CASE WHEN COALESCE(services.service_count, 0) > 0 THEN CONCAT(services.service_count, ' service(s)') ELSE 'Custom booking' END
         ) AS package_service_summary,
         COALESCE(items.items_text, '') AS rental_items,
         CASE WHEN DATE(COALESCE(b.event_end_date, b.event_date)) >= ${BUSINESS_SQL_CURRENT_DATE}
           AND LOWER(COALESCE(b.status, '')) NOT IN ('completed', 'cancelled', 'canceled') THEN 1 ELSE 0 END AS is_upcoming,
         CASE WHEN LOWER(COALESCE(b.release_status, '')) = 'released'
           AND LOWER(COALESCE(b.return_status, '')) <> 'returned'
           AND DATE(${RENTAL_RECOVERY_DATE_SQL}) < ${BUSINESS_SQL_CURRENT_DATE} THEN 1 ELSE 0 END AS overdue_return
       FROM bookings b
       LEFT JOIN checkout_groups cg ON cg.id = b.checkout_group_id AND cg.booking_id = b.id
       LEFT JOIN sales_orders so ON so.id = cg.sales_order_id
       LEFT JOIN (
         SELECT booking_id, GROUP_CONCAT(CONCAT(item_name, ' x', qty) ORDER BY id SEPARATOR ', ') AS items_text
         FROM booking_items GROUP BY booking_id
       ) items ON items.booking_id = b.id
       LEFT JOIN (
         SELECT booking_id, COUNT(*) AS service_count FROM booking_service_fulfillments GROUP BY booking_id
       ) services ON services.booking_id = b.id
       WHERE b.customer_id = ?
         AND LOWER(COALESCE(b.status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled')
       ORDER BY b.event_date DESC, b.id DESC LIMIT ?`,
      [customer.id, args.limit]
    ),
    query(
      `SELECT so.id, so.order_code, so.total_amount, so.amount_paid, so.payment_status,
         so.fulfillment_method, so.status,
         DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS fulfillment_date,
         so.checkout_group_id, cg.booking_id AS linked_booking_id,
         cg.sales_order_id AS linked_sales_order_id,
         b.package_id AS linked_booking_package_id,
         b.customer_selections AS linked_booking_customer_selections,
         CASE WHEN DATE(so.pickup_date) >= ${BUSINESS_SQL_CURRENT_DATE}
           AND LOWER(COALESCE(so.status, '')) NOT IN ('completed', 'cancelled', 'canceled') THEN 1 ELSE 0 END AS is_upcoming
       FROM sales_orders so
       LEFT JOIN checkout_groups cg ON cg.id = so.checkout_group_id AND cg.sales_order_id = so.id
       LEFT JOIN bookings b ON b.id = cg.booking_id
       WHERE so.customer_id = ?
         AND LOWER(COALESCE(so.status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled')
       ORDER BY COALESCE(so.pickup_date, DATE(so.created_at)) DESC, so.id DESC LIMIT ?`,
      [customer.id, args.limit]
    )
  ]);
  const bookings = customerBookingRows(bookingRecords);
  const salesOrders = customerSalesOrderRows(salesOrderRecords);
  const upcomingActivities = [
    ...bookings.filter(row => row.is_upcoming && row.event_date).map(row => ({ code: row.booking_code, date: row.event_date, type: "Booking" })),
    ...salesOrders.filter(row => row.is_upcoming && row.fulfillment_date).map(row => ({ code: row.order_code, date: row.fulfillment_date, type: "Sales Order" }))
  ].sort((left, right) => left.date.localeCompare(right.date));
  const nearest = upcomingActivities[0];
  const summary = {
    customer_name: customer.full_name,
    phone: customer.phone,
    total_valid_bookings: bookings.length,
    upcoming_bookings: bookings.filter(row => row.is_upcoming).length,
    outstanding_booking_balance: bookings.reduce((total, row) => total + row.remaining_balance, 0),
    valid_sales_orders: salesOrders.length,
    outstanding_sales_order_balance: salesOrders.reduce((total, row) => total + row.remaining_balance, 0),
    nearest_upcoming_activity: nearest ? `${nearest.type} ${nearest.code} on ${nearest.date}` : "None recorded",
    has_overdue_return: bookings.some(row => row.overdue_return)
  };

  return {
    tool: "get_customer_operational_summary",
    rows: [summary],
    columns: Object.keys(summary),
    sections: [
      {
        title: "Bookings",
        rows: bookings,
        columns: ["booking_code", "event_date", "event_type", "package_service_summary", "total", "amount_collected", "remaining_balance", "payment_status", "payment_stage", "booking_status"]
      },
      {
        title: "Sales Orders",
        rows: salesOrders,
        columns: ["order_code", "fulfillment_date", "total", "amount_collected", "remaining_balance", "payment_status", "payment_stage", "fulfillment_method", "order_status", "source_category"]
      }
    ],
    navigation: "customers",
    navigations: ["bookings", "transactions"],
    reference: { type: "customer", id: customer.id }
  };
}

async function getInventoryStatus(args) {
  const where = ["LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon', 'for_sale')"];
  const params = [];
  if (args.inventoryId) { where.push("i.id = ?"); params.push(args.inventoryId); }
  if (args.query) {
    where.push("LOWER(CONCAT_WS(' ', i.item_name, i.category, i.item_type, i.status)) LIKE ?");
    params.push(`%${args.query.toLowerCase()}%`);
  }
  if (args.stockState === "low") {
    const settings = await loadBusinessInsightSettings();
    where.push("GREATEST(0, i.quantity - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) <= ?");
    params.push(Math.max(0, Number(settings.defaultLowStockThreshold || 5)));
  }
  params.push(args.limit);
  const rows = await dbQuery(
    `SELECT i.id, i.item_name, i.category, i.item_type, i.price, i.quantity,
       COALESCE(i.damaged_quantity, 0) AS damaged_quantity,
       COALESCE(i.lost_quantity, 0) AS lost_quantity, i.status,
       GREATEST(0, i.quantity - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) AS usable_quantity,
       (SELECT COUNT(*) FROM inventory_variants iv WHERE iv.inventory_id = i.id) AS variant_count,
       (SELECT GROUP_CONCAT(CONCAT_WS(' / ', NULLIF(iv.color, ''), NULLIF(iv.size, ''), CONCAT('qty ', iv.quantity)) ORDER BY iv.id SEPARATOR ', ')
          FROM inventory_variants iv WHERE iv.inventory_id = i.id) AS variants
     FROM inventory i WHERE ${where.join(" AND ")} ORDER BY i.item_name ASC LIMIT ?`, params
  );
  return {
    tool: "get_inventory_status",
    rows: normalizeMoneyRows(rows, ["price", "quantity", "damaged_quantity", "lost_quantity", "usable_quantity"]),
    columns: ["item_name", "item_type", "price", "quantity", "damaged_quantity", "lost_quantity", "usable_quantity", "variant_count", "variants", "status"],
    navigation: "inventory",
    reference: rows.length === 1 ? { type: "inventory", id: rows[0].id, name: rows[0].item_name } : null
  };
}

async function getCatalog(args, query = dbQuery) {
  const search = args.query ? `%${args.query.toLowerCase()}%` : "%";
  if (args.catalogType === "services") {
    const rows = await query(
      `SELECT id, service_name, category, price, price_unit, status
       FROM services
       WHERE LOWER(CONCAT_WS(' ', service_name, category, status)) LIKE ?
       ORDER BY service_name ASC LIMIT ?`,
      [search, args.limit]
    );
    const exact = args.query
      ? rows.filter(row => String(row.service_name || "").trim().toLowerCase() === args.query.trim().toLowerCase())
      : [];
    const selected = exact.length ? exact : rows;
    if (args.query && selected.length !== 1) {
      return {
        tool: "get_catalog",
        rows: selected.slice(0, 5).map(row => ({
          service_id: number(row.id),
          service_name: String(row.service_name || ""),
          category: String(row.category || ""),
          status: String(row.status || "")
        })),
        columns: ["service_id", "service_name", "category", "status"],
        navigation: "services",
        disambiguation: selected.length > 1,
        message: selected.length > 1
          ? "I found several matching Services. Choose the Service you want to review."
          : "I couldn't find that Service in the PartyShop catalog.",
        sources: ["Services"]
      };
    }
    return {
      tool: "get_catalog",
      rows: normalizeMoneyRows(selected, ["price"]),
      columns: ["service_name", "category", "price", "price_unit", "status"],
      navigation: "services",
      sources: ["Services"]
    };
  }
  const rows = await query(
    `SELECT id, name AS package_name, price, status
     FROM packages
     WHERE LOWER(CONCAT_WS(' ', name, status)) LIKE ?
     ORDER BY name ASC LIMIT ?`,
    [search, args.limit]
  );
  const exact = args.query
    ? rows.filter(row => String(row.package_name || "").trim().toLowerCase() === args.query.trim().toLowerCase())
    : [];
  const selected = exact.length ? exact : rows;
  if (args.query && selected.length !== 1) {
    return {
      tool: "get_catalog",
      rows: selected.slice(0, 5).map(row => ({
        package_id: number(row.id),
        package_name: String(row.package_name || ""),
        status: String(row.status || "")
      })),
      columns: ["package_id", "package_name", "status"],
      navigation: "packages",
      disambiguation: selected.length > 1,
      message: selected.length > 1
        ? "I found several matching Packages. Choose the Package you want to review."
        : "I couldn't find that Package in the PartyShop catalog.",
      sources: ["Packages"]
    };
  }
  return {
    tool: "get_catalog",
    rows: normalizeMoneyRows(selected, ["price"]),
    columns: ["package_name", "price", "status"],
    navigation: "packages",
    sources: ["Packages"]
  };
}

async function checkRentalAvailability(args, dependencies = {}) {
  if (args.endDate < args.startDate) throw new TypeError("The availability end date cannot be before the start date.");
  const query = dependencies.query || dbQuery;
  const loadAvailability = dependencies.loadAvailability || loadReadOnlyAvailability;
  let inventoryId = args.inventoryId;
  if (!inventoryId) {
    const matches = await query(
      `SELECT i.id, i.item_name, i.item_type
       FROM inventory i
       WHERE LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon')
         AND LOWER(CONCAT_WS(' ', i.item_name, i.category)) LIKE ?
       ORDER BY i.item_name ASC LIMIT 5`,
      [`%${args.query.toLowerCase()}%`]
    );
    const exact = (matches || []).filter(row => String(row.item_name || "").trim().toLowerCase() === args.query.trim().toLowerCase());
    const candidates = (exact.length ? exact : (matches || [])).slice(0, 5);
    if (candidates.length !== 1) {
      return {
        tool: "check_rental_availability",
        rows: candidates.map(row => ({ inventory_id: number(row.id), item_name: String(row.item_name || ""), item_type: String(row.item_type || "") })),
        columns: ["inventory_id", "item_name", "item_type"],
        navigation: "inventory",
        reference: null,
        disambiguation: candidates.length > 1,
        message: candidates.length > 1
          ? "Multiple rental items matched. Please choose the exact inventory item before checking availability."
          : "I couldn't find that rental item in PartyShop inventory."
      };
    }
    inventoryId = number(candidates[0].id);
  }

  const snapshot = await loadAvailability(null, [inventoryId], args.startDate, args.endDate);
  const item = snapshot.get(inventoryId);
  const availableQuantity = Math.max(0, number(item?.available_quantity));
  const conflicts = (Array.isArray(item?.conflicting_reservations) ? item.conflicting_reservations : [])
    .slice(0, 10)
    .map(conflict => ({
      booking_code: String(conflict.booking_code || ""),
      event_date: conflict.event_date || null,
      event_end_date: conflict.event_end_date || conflict.event_date || null,
      reserved_quantity: number(conflict.reserved_quantity),
      booking_status: String(conflict.booking_status || "")
    }));
  const rows = item ? [{
    inventory_id: inventoryId,
    item_name: item.item_name,
    start_date: args.startDate,
    end_date: args.endDate,
    date_range: args.startDate === args.endDate ? args.startDate : `${args.startDate} to ${args.endDate}`,
    requested_quantity: args.quantity,
    physical_quantity: number(item.physical_quantity),
    usable_physical_quantity: number(item.usable_physical_quantity),
    damaged_quantity: number(item.damaged_quantity),
    lost_quantity: number(item.lost_quantity),
    reserved_quantity: number(item.reserved_quantity),
    available_quantity: availableQuantity,
    is_available: availableQuantity >= args.quantity,
    limiting_date: item.peak_reserved_date || args.startDate
  }] : [];
  return {
    tool: "check_rental_availability", rows,
    columns: ["item_name", "date_range", "requested_quantity", "physical_quantity", "usable_physical_quantity", "damaged_quantity", "lost_quantity", "reserved_quantity", "available_quantity", "is_available"],
    sections: conflicts.length ? [{
      title: "Conflicting Reservations",
      rows: conflicts,
      columns: ["booking_code", "event_date", "event_end_date", "reserved_quantity", "booking_status"]
    }] : [],
    navigation: "inventory",
    reference: item ? { type: "inventory", id: inventoryId, name: item.item_name, startDate: args.startDate, endDate: args.endDate } : null
  };
}

async function checkBookingRentalAvailability(args) {
  const bookings = await dbQuery(
    `SELECT id, booking_code,
       DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
       DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date
     FROM bookings
     WHERE UPPER(booking_code) = ? AND status <> 'awaiting_payment'
     LIMIT 1`,
    [args.bookingCode]
  );
  if (!bookings.length) {
    return { tool: "check_booking_rental_availability", rows: [], columns: [], navigation: "bookings" };
  }
  const booking = bookings[0];
  const items = await dbQuery(
    `SELECT bi.inventory_id, bi.item_name, SUM(bi.qty) AS requested_quantity
     FROM booking_items bi
     INNER JOIN inventory i ON i.id = bi.inventory_id
     WHERE bi.booking_id = ? AND LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon')
     GROUP BY bi.inventory_id, bi.item_name
     ORDER BY bi.item_name ASC
     LIMIT 25`,
    [booking.id]
  );
  if (!items.length) {
    return {
      tool: "check_booking_rental_availability", rows: [], columns: [], navigation: "bookings",
      reference: { type: "booking", code: booking.booking_code, id: booking.id }
    };
  }
  const snapshot = await loadReadOnlyAvailability(
    null,
    items.map(item => item.inventory_id),
    booking.event_date,
    booking.event_end_date,
    { excludeBookingId: booking.id }
  );
  const rows = items.map(item => {
    const availability = snapshot.get(Number(item.inventory_id));
    const requested = number(item.requested_quantity);
    const available = number(availability?.available_quantity);
    return {
      booking_code: booking.booking_code,
      item_name: item.item_name,
      event_date: booking.event_date,
      event_end_date: booking.event_end_date,
      requested_quantity: requested,
      available_excluding_this_booking: available,
      is_available_for_booking: Boolean(availability && available >= requested)
    };
  });
  return {
    tool: "check_booking_rental_availability", rows,
    columns: ["booking_code", "item_name", "requested_quantity", "available_excluding_this_booking", "is_available_for_booking"],
    navigation: "inventory",
    reference: { type: "booking", code: booking.booking_code, id: booking.id }
  };
}

function operationalDateRange(period = "today", now = new Date()) {
  const today = businessDateString(now);
  if (!today) throw new TypeError("Unable to resolve the PartyShop business date.");
  if (period === "today") return { label: "Today", startDate: today, endDate: today };
  if (period === "month") {
    const [year, month] = today.split("-").map(Number);
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return {
      label: "This month",
      startDate: `${year}-${String(month).padStart(2, "0")}-01`,
      endDate: monthEnd
    };
  }
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const daysSinceMonday = (weekday + 6) % 7;
  const startDate = addDaysToDateOnly(today, -daysSinceMonday);
  return {
    label: "This week",
    startDate,
    endDate: addDaysToDateOnly(startDate, 6)
  };
}

async function searchTransactions(args, query = dbQuery) {
  const range = args.startDate
    ? businessDateRangeToUtcMysqlBounds(args.startDate, args.endDate)
    : {};
  if (args.startDate && !range) throw new TypeError("Invalid transaction search date range.");
  const { sql, params } = buildTrustedCollectionLedgerQuery(range);
  const conditions = [];
  const searchParams = [...params];
  const addExact = (expression, value) => {
    if (!value) return;
    conditions.push(`UPPER(${expression}) = ?`);
    searchParams.push(String(value).toUpperCase());
  };
  const addContains = (expression, value) => {
    if (!value) return;
    conditions.push(`LOWER(${expression}) LIKE ?`);
    searchParams.push(`%${String(value).toLowerCase()}%`);
  };
  addExact("booking_code", args.bookingCode);
  addExact("order_code", args.orderCode);
  addContains("customer_name", args.customer);
  addContains("receipt_no", args.reference);
  addContains("COALESCE(NULLIF(payment_method, ''), method)", args.paymentMethod);
  addContains("payment_type", args.paymentStage);
  if (args.status) {
    conditions.push("(LOWER(status) = ? OR LOWER(payment_status) = ?)");
    searchParams.push(args.status, args.status);
  }
  searchParams.push(args.limit);
  const rows = await query(
    `SELECT receipt_no AS payment_reference, booking_code, order_code,
       customer_name, collected_at, collected_amount, balance_after,
       COALESCE(NULLIF(payment_method, ''), method) AS payment_method,
       payment_type AS payment_stage, status, payment_status,
       category_label AS source_category
     FROM (${sql}) trusted_transaction_search
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY collected_at DESC, id DESC
     LIMIT ?`,
    searchParams
  );
  return {
    tool: "search_transactions",
    rows: normalizeMoneyRows(rows, ["collected_amount", "balance_after"]),
    columns: [
      "payment_reference", "booking_code", "order_code", "customer_name",
      "collected_at", "collected_amount", "balance_after", "payment_method",
      "payment_stage", "payment_status"
    ],
    navigation: "transactions"
  };
}

async function getSalesOrdersNeedingReview(args, query = dbQuery) {
  const rangeCondition = args.startDate && args.endDate
    ? "AND DATE(COALESCE(so.pickup_date, so.created_at)) BETWEEN ? AND ?"
    : "";
  const params = args.startDate && args.endDate
    ? [args.startDate, args.endDate, args.limit]
    : [args.limit];
  const rows = normalizeSalesOrders(await query(
    `${SALES_SELECT}
     WHERE LOWER(COALESCE(so.status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled', 'completed')
       AND (
         LOWER(COALESCE(so.status, '')) IN ('pending', 'processing')
         OR LOWER(COALESCE(so.payment_status, '')) IN ('unpaid', 'partial', 'pending')
       )
       ${rangeCondition}
     ORDER BY COALESCE(so.pickup_date, so.created_at) ASC, so.id ASC
     LIMIT ?`,
    params
  ));
  return {
    tool: "get_sales_orders_needing_review",
    rows,
    columns: [
      "order_code", "customer_name", "pickup_date", "total_amount",
      "amount_collected", "remaining_balance", "payment_status",
      "payment_stage", "status"
    ],
    navigation: "sales_orders"
  };
}

async function getInventoryIssueSummary(args, queryOrDependencies = dbQuery, extraDependencies = {}) {
  const dependencies = typeof queryOrDependencies === "function"
    ? { ...extraDependencies, query: queryOrDependencies }
    : (queryOrDependencies || {});
  const query = dependencies.query || dbQuery;
  const loadAvailability = dependencies.loadAvailability || loadReadOnlyAvailability;
  const now = dependencies.now || new Date();
  const issueScope = ["all", "damaged_lost", "condition", "availability"].includes(args.issueScope)
    ? args.issueScope
    : "all";
  const range = args.startDate && args.endDate
    ? {
        label: args.period ? operationalDateRange(args.period, now).label : "Requested period",
        startDate: args.startDate,
        endDate: args.endDate
      }
    : operationalDateRange(args.period || "today", now);
  const stockRows = await query(
    `SELECT i.id, i.item_name, i.category, i.item_type, i.status,
       COALESCE(i.quantity, 0) AS physical_quantity,
       COALESCE(i.damaged_quantity, 0) AS damaged_quantity,
       COALESCE(i.lost_quantity, 0) AS lost_quantity,
       GREATEST(0, COALESCE(i.quantity, 0) - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) AS usable_quantity,
       COALESCE(i.low_stock_threshold, 10) AS low_stock_threshold
     FROM inventory i
     WHERE LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon', 'for_sale')
     ORDER BY i.item_name ASC, i.id ASC`
  );
  const inventory = (stockRows || []).map(row => ({
    ...row,
    id: number(row.id),
    physical_quantity: Math.max(0, number(row.physical_quantity)),
    damaged_quantity: Math.max(0, number(row.damaged_quantity)),
    lost_quantity: Math.max(0, number(row.lost_quantity)),
    usable_quantity: Math.max(0, number(row.usable_quantity)),
    low_stock_threshold: Math.max(0, number(row.low_stock_threshold))
  }));
  const conditionRows = inventory
    .filter(row => {
      if (issueScope === "damaged_lost") {
        return row.damaged_quantity > 0 || row.lost_quantity > 0;
      }
      return row.damaged_quantity > 0 || row.lost_quantity > 0 ||
        row.usable_quantity <= row.low_stock_threshold ||
        !["available", "active"].includes(String(row.status || "").toLowerCase());
    })
    .map(row => {
      const issues = [];
      if (row.damaged_quantity > 0) issues.push(`${row.damaged_quantity} damaged`);
      if (row.lost_quantity > 0) issues.push(`${row.lost_quantity} lost`);
      if (issueScope !== "damaged_lost" && row.usable_quantity <= row.low_stock_threshold) {
        issues.push(`${row.usable_quantity} usable physical units`);
      }
      if (
        issueScope !== "damaged_lost" &&
        !["available", "active"].includes(String(row.status || "").toLowerCase())
      ) {
        issues.push(`status ${String(row.status || "not available")}`);
      }
      return {
        inventory_id: row.id,
        item_name: String(row.item_name || ""),
        category: String(row.category || ""),
        item_type: String(row.item_type || ""),
        issue_scope: "current_physical_condition",
        physical_quantity: row.physical_quantity,
        usable_quantity: row.usable_quantity,
        damaged_quantity: row.damaged_quantity,
        lost_quantity: row.lost_quantity,
        reserved_quantity: null,
        available_quantity: null,
        peak_reserved_date: null,
        shortage_quantity: 0,
        issue: issues.join("; ")
      };
    })
    .sort((left, right) => right.lost_quantity - left.lost_quantity || right.damaged_quantity - left.damaged_quantity || left.item_name.localeCompare(right.item_name))
    .slice(0, args.limit);

  let availabilityRows = [];
  if (["all", "availability"].includes(issueScope)) {
    const rentals = inventory.filter(row => ["for_rent", "event_addon"].includes(String(row.item_type || "").toLowerCase()));
    const snapshot = await loadAvailability(
      null,
      rentals.map(row => row.id),
      range.startDate,
      range.endDate
    );
    availabilityRows = rentals.map(row => {
      const availability = snapshot.get(row.id);
      const usable = Math.max(0, number(availability?.usable_physical_quantity ?? row.usable_quantity));
      const reserved = Math.max(0, number(availability?.reserved_quantity));
      const rawAvailable = number(availability?.available_quantity ?? usable - reserved);
      const available = Math.max(0, rawAvailable);
      const shortage = Math.max(0, -rawAvailable);
      return {
        inventory_id: row.id,
        item_name: String(row.item_name || ""),
        category: String(row.category || ""),
        item_type: String(row.item_type || ""),
        issue_scope: "period_specific_availability",
        physical_quantity: number(availability?.physical_quantity ?? row.physical_quantity),
        usable_quantity: usable,
        damaged_quantity: number(availability?.damaged_quantity ?? row.damaged_quantity),
        lost_quantity: number(availability?.lost_quantity ?? row.lost_quantity),
        reserved_quantity: reserved,
        available_quantity: available,
        peak_reserved_date: String(availability?.peak_reserved_date || range.startDate),
        shortage_quantity: shortage,
        conflicting_reservations: Array.isArray(availability?.conflicting_reservations)
          ? availability.conflicting_reservations.length
          : 0,
        issue: shortage > 0
          ? `${shortage} unit availability shortage at peak demand`
          : `${available} available at peak demand`
      };
    }).filter(row => row.available_quantity <= inventory.find(item => item.id === row.inventory_id).low_stock_threshold)
      .sort((left, right) => right.shortage_quantity - left.shortage_quantity || left.available_quantity - right.available_quantity || left.item_name.localeCompare(right.item_name))
      .slice(0, args.limit);
  }

  const columns = [
    "item_name", "item_type", "issue_scope", "physical_quantity", "usable_quantity",
    "damaged_quantity", "lost_quantity", "reserved_quantity", "available_quantity",
    "peak_reserved_date", "shortage_quantity", "issue"
  ];
  const selectedConditionRows = issueScope === "availability" ? [] : conditionRows;
  const selectedAvailabilityRows = ["all", "availability"].includes(issueScope) ? availabilityRows : [];
  const rows = [...selectedConditionRows, ...selectedAvailabilityRows].slice(0, args.limit);
  const damagedLostChartRows = selectedConditionRows
    .filter(row => row.damaged_quantity > 0 || row.lost_quantity > 0);
  const chartUsesAvailability = issueScope === "availability" ||
    (issueScope === "all" && !damagedLostChartRows.length && selectedAvailabilityRows.length > 0);
  const chartRows = (chartUsesAvailability ? selectedAvailabilityRows : damagedLostChartRows).slice(0, 24);
  const chart = chartRows.length
    ? chartUsesAvailability
      ? {
          type: "chart", chartType: "bar", valueFormat: "count",
          title: `Rental availability — ${range.label}`,
          labels: chartRows.map(row => row.item_name),
          datasets: [
            { label: "Usable physical", values: chartRows.map(row => row.usable_quantity) },
            { label: "Peak reserved", values: chartRows.map(row => row.reserved_quantity) }
          ]
        }
      : {
          type: "chart", chartType: "bar", valueFormat: "count",
          title: "Damaged and lost inventory",
          labels: chartRows.map(row => row.item_name),
          datasets: [
            { label: "Damaged", values: chartRows.map(row => row.damaged_quantity) },
            { label: "Lost", values: chartRows.map(row => row.lost_quantity) }
          ]
        }
    : undefined;
  const message = issueScope === "damaged_lost" && !rows.length
    ? "No damaged or lost inventory is currently recorded."
    : !rows.length
      ? "No matching verified inventory issues were found."
      : undefined;
  return {
    tool: "get_inventory_issue_summary",
    rows,
    columns,
    navigation: "inventory",
    message,
    sections: [
      ...(["all", "damaged_lost", "condition"].includes(issueScope) ? [{
        key: "current_inventory_condition",
        title: issueScope === "damaged_lost" ? "Current Damaged / Lost Inventory" : "Current Physical Inventory Condition",
        scope: "current_unresolved_snapshot",
        as_of_date: businessDateString(now),
        rows: selectedConditionRows,
        columns
      }] : []),
      ...(["all", "availability"].includes(issueScope) ? [{
        key: "period_rental_availability",
        title: `Period-specific Rental Availability — ${range.label}`,
        scope: "requested_period",
        start_date: range.startDate,
        end_date: range.endDate,
        rows: selectedAvailabilityRows,
        columns
      }] : [])
    ],
    ...(chart ? { chart } : {})
  };
}

async function getOperationalSummary(args, dependencies = {}) {
  const range = operationalDateRange(args.period, dependencies.now || new Date());
  const query = dependencies.query || dbQuery;
  const limit = args.limit;
  const loaders = {
    upcoming: dependencies.getUpcomingBookings || getUpcomingBookings,
    attention: dependencies.getBookingsNeedingAttention || getBookingsNeedingAttention,
    balances: dependencies.getOutstandingBookingBalances || getOutstandingBookingBalances,
    overdue: dependencies.getOverdueRentalReturns || getOverdueRentalReturns,
    sales: dependencies.getSalesOrdersNeedingReview || getSalesOrdersNeedingReview,
    inventory: dependencies.getInventoryIssueSummary || getInventoryIssueSummary
  };
  const periodArgs = { limit, startDate: range.startDate, endDate: range.endDate };
  const [upcoming, attention, balances, overdue, sales, inventory] = await Promise.all([
    loaders.upcoming(periodArgs, query),
    loaders.attention(periodArgs, query),
    loaders.balances({ limit }, query),
    loaders.overdue({ limit }, query),
    loaders.sales(periodArgs, query),
    loaders.inventory({
      limit,
      issueScope: "all",
      period: args.period,
      startDate: range.startDate,
      endDate: range.endDate
    }, query, { now: dependencies.now || new Date() })
  ]);
  const sources = [upcoming, attention, balances, overdue, sales];
  const rows = [{
    period: range.label,
    start_date: range.startDate,
    end_date: range.endDate,
    upcoming_bookings: upcoming.rows.length,
    bookings_needing_attention: attention.rows.length,
    outstanding_balances: balances.rows.length,
    overdue_returns: overdue.rows.length,
    sales_orders_needing_review: sales.rows.length,
    inventory_issues: inventory.rows.length
  }];
  const sectionDefinitions = [
    { key: "upcoming_bookings", title: `Upcoming Bookings — ${range.label}`, scope: "requested_period" },
    { key: "bookings_needing_attention", title: `Bookings Needing Attention — ${range.label}`, scope: "requested_period" },
    { key: "outstanding_balances", title: "Current Outstanding Balances", scope: "current_unresolved_snapshot" },
    { key: "overdue_returns", title: "Current Overdue Rental Returns", scope: "current_unresolved_snapshot" },
    { key: "sales_orders_needing_review", title: `Sales Orders Needing Review — ${range.label}`, scope: "requested_period" }
  ];
  const baseSections = sources.map((source, index) => ({
    ...sectionDefinitions[index],
    ...(sectionDefinitions[index].scope === "requested_period"
      ? { start_date: range.startDate, end_date: range.endDate }
      : { as_of_date: businessDateString(dependencies.now || new Date()) }),
    rows: source.rows,
    columns: source.columns
  }));
  const inventorySections = Array.isArray(inventory.sections) && inventory.sections.length
    ? inventory.sections
    : [{
        key: "inventory_issues",
        title: "Current Inventory / Availability Issues",
        scope: "current_unresolved_snapshot",
        as_of_date: businessDateString(dependencies.now || new Date()),
        rows: inventory.rows,
        columns: inventory.columns
      }];
  return {
    tool: "get_operational_summary",
    rows,
    columns: Object.keys(rows[0]),
    sections: [...baseSections, ...inventorySections],
    navigations: ["bookings", "transactions", "inventory", "sales_orders"]
  };
}

function priorityRank(severity) {
  return { critical: 4, high: 3, medium: 2, low: 1 }[severity] || 0;
}

function daysFromBusinessDate(dateValue, now = new Date()) {
  const today = businessDateString(now);
  const date = String(dateValue || "").slice(0, 10);
  if (!today || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return Math.round((new Date(`${date}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000);
}

async function getOperationalPriorities(args, dependencies = {}) {
  const summary = dependencies.summary || await getOperationalSummary(args, dependencies);
  const sections = new Map();
  (summary.sections || []).forEach(section => {
    sections.set(section.key || section.title, section.rows || []);
    if (section.title) sections.set(section.title, section.rows || []);
  });
  const sectionRows = (key, legacyTitle) => sections.get(key) || sections.get(legacyTitle) || [];
  const priorities = [];
  const push = priority => priorities.push(priority);
  for (const row of sectionRows("overdue_returns", "Overdue Rental Returns")) {
    push({
      type: "overdue_rental_return", reference: row.booking_code,
      verified_reason: `Rental return is overdue; release is ${row.release_status || "released"} and return is ${row.return_status || "not returned"}.`,
      relevant_date: row.rental_return_method === "staff_pickup"
        ? row.rental_pickup_date
        : row.rental_return_date || row.event_end_date || row.event_date,
      severity: "critical", review_destination: "bookings",
      expected_impact: "Inventory can remain unavailable for other verified reservations until the return is reviewed."
    });
  }
  for (const row of sectionRows("outstanding_balances", "Outstanding Balances")) {
    const days = daysFromBusinessDate(row.event_date, dependencies.now || new Date());
    push({
      type: "outstanding_booking_balance", reference: row.booking_code,
      verified_reason: "This Booking has a verified outstanding balance.",
      total_amount: number(row.total || row.amount),
      amount_collected: number(row.amount_collected || row.amount_paid),
      remaining_balance: number(row.remaining_balance || row.balance),
      relevant_date: row.event_date, severity: days !== null && days <= 0 ? "critical" : days !== null && days <= 7 ? "high" : "medium", review_destination: "transactions",
      expected_impact: "The verified Booking balance remains unresolved until Staff reviews the payment record."
    });
  }
  for (const row of sectionRows("bookings_needing_attention", "Bookings Needing Attention")) {
    const days = daysFromBusinessDate(row.event_date, dependencies.now || new Date());
    push({
      type: "booking_review", reference: row.booking_code,
      verified_reason: `Booking status is ${row.status || "pending"}; payment status is ${row.payment_status || "not recorded"}.`,
      relevant_date: row.event_date, severity: days !== null && days <= 0 ? "critical" : days !== null && days <= 3 ? "high" : "medium", review_destination: "bookings",
      expected_impact: "Event preparation, release, or service fulfillment may remain unresolved without review."
    });
  }
  for (const row of sectionRows("sales_orders_needing_review", "Sales Orders Needing Review")) {
    const relevantDate = row.pickup_date || row.created_at;
    const days = daysFromBusinessDate(relevantDate, dependencies.now || new Date());
    push({
      type: "sales_order_review", reference: row.order_code,
      verified_reason: `Order status is ${row.status || "pending"}; payment status is ${row.payment_status || "not recorded"}.`,
      relevant_date: relevantDate, severity: days !== null && days <= 2 ? "high" : "medium", review_destination: "sales_orders",
      expected_impact: "Pickup, delivery, or payment completion may remain unresolved without review."
    });
  }
  for (const row of sectionRows("current_inventory_condition", "Current Physical Inventory Condition")) {
    push({
      type: "inventory_condition", reference: row.item_name,
      verified_reason: row.issue || "The current physical inventory condition requires review.",
      relevant_date: summary.rows?.[0]?.start_date || null,
      severity: number(row.lost_quantity) > 0 ? "high" : "medium",
      review_destination: "inventory",
      expected_impact: "Verified physical condition may reduce usable stock until Staff reviews the inventory record."
    });
  }
  for (const row of sectionRows("period_rental_availability", "Period-specific Rental Availability")) {
    push({
      type: "inventory_availability", reference: row.item_name,
      verified_reason: row.issue || "Date-aware rental availability requires review.",
      relevant_date: row.peak_reserved_date || summary.rows?.[0]?.start_date || null,
      severity: number(row.shortage_quantity) > 0 ? "high" : "medium",
      review_destination: "inventory",
      expected_impact: "Canonical date-overlap availability may be insufficient during the requested operational period."
    });
  }
  if (!sections.has("current_inventory_condition") && !sections.has("period_rental_availability")) {
    for (const row of sectionRows("inventory_issues", "Inventory / Availability Issues")) {
      push({
        type: "inventory_issue", reference: row.item_name,
        verified_reason: row.issue || "The verified inventory record requires review.",
        relevant_date: summary.rows?.[0]?.start_date || null,
        severity: number(row.shortage_quantity) > 0 || number(row.lost_quantity) > 0 ? "high" : "medium",
        review_destination: "inventory",
        expected_impact: "Verified inventory condition or date-aware availability may require Staff review."
      });
    }
  }
  const seen = new Set();
  const rows = priorities
    .filter(row => {
      const key = `${row.type}:${row.reference}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => priorityRank(right.severity) - priorityRank(left.severity) || String(left.relevant_date || "").localeCompare(String(right.relevant_date || "")))
    .slice(0, args.limit);
  return {
    tool: "get_operational_priorities",
    rows,
    columns: ["severity", "type", "reference", "verified_reason", "total_amount", "amount_collected", "remaining_balance", "relevant_date", "review_destination", "expected_impact"],
    navigations: [...new Set(rows.map(row => row.review_destination))]
  };
}

async function getRevenueComparison(args) {
  const normalized =
    await loadTrustedCollectionComparison(args.period);
  return {
    tool: "get_revenue_comparison", rows: normalized,
    columns: ["period_label", "collected_revenue"], navigation: "transactions",
    chart: { type: "chart", chartType: "bar", valueFormat: "currency", title: `Collected revenue: current vs previous ${args.period}`, labels: normalized.map(row => row.period_label), datasets: [{ label: "Collected revenue", values: normalized.map(row => row.collected_revenue) }] }
  };
}

async function getCollectionSourceBreakdown(
  args,
  query = dbQuery
) {
  const range =
    collectionRange(args);

  const rows =
    await loadTrustedCollectionSourceBreakdown(
      range,
      query
    );

  return {
    tool: "get_collection_source_breakdown",
    rows,
    columns: [
      "label",
      "total"
    ],
    navigation:
      "transactions",

    chart: {
      type:
        "chart",

      chartType:
        "doughnut",

      valueFormat:
        "currency",

      title:
        `Collections by Source / Category: ${args.startDate} to ${args.endDate}`,

      labels:
        rows.slice(0, 24).map(
          row => row.label
        ),

      datasets: [
        {
          label:
            "Collected revenue",

          values:
            rows.slice(0, 24).map(
              row => row.total
            )
        }
      ]
    }
  };
}


function collectionRange(args) {
  const utcBounds =
    businessDateRangeToUtcMysqlBounds(
      args.startDate,
      args.endDate
    );

  if (!utcBounds) {
    throw new TypeError(
      "Invalid collection date range."
    );
  }

  return {
    ...utcBounds,
    source:
      args.category || ""
  };
}

async function getRevenueSummaryRange(args, query = dbQuery) {
  const summary = await loadTrustedCollectionSummary(collectionRange(args), query);
  const row = {
    start_date: args.startDate,
    end_date: args.endDate,
    category: args.category || "All collected revenue",
    payment_count: summary.total_transactions,
    collected_revenue: summary.total
  };
  return {
    tool: "get_revenue_summary_range",
    rows: [row],
    columns: ["start_date", "end_date", "category", "payment_count", "collected_revenue"],
    navigation: "transactions"
  };
}

async function getRevenueSeries(args, query = dbQuery) {
  const buckets = await loadTrustedCollectionBuckets({
    bucket: args.bucket,
    ...collectionRange(args)
  }, query);
  const rows = buckets.map(row => ({
    period: String(row.bucket_key || ""),
    partial_revenue: number(row.partial_total),
    full_revenue: number(row.full_total),
    collected_revenue: number(row.total)
  }));
  return {
    tool: "get_revenue_series",
    rows,
    columns: ["period", "partial_revenue", "full_revenue", "collected_revenue"],
    navigation: "transactions",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "currency",
      title: `${args.category || "Collected revenue"}: ${args.startDate} to ${args.endDate}`,
      labels: rows.map(row => row.period),
      datasets: [{
        label: args.category || "Collected revenue",
        values: rows.map(row => row.collected_revenue)
      }]
    }
  };
}

async function getBookingSeries(args, query = dbQuery) {
  const rows = await loadTrustedBookingSeries(args, query);
  return {
    tool: "get_booking_series",
    rows,
    columns: ["period", "booking_count"],
    navigation: "bookings",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "count",
      title: `Bookings: ${args.startDate} to ${args.endDate}`,
      labels: rows.map(row => row.period),
      datasets: [{ label: "Bookings", values: rows.map(row => row.booking_count) }]
    }
  };
}

async function getPackageRevenuePerformance(args, query = dbQuery) {
  const { sql, params } = buildTrustedCollectionLedgerQuery({
    ...collectionRange(args),
    source: "Packages"
  });
  const rows = await query(
    `SELECT
       COALESCE(NULLIF(TRIM(package_name), ''), 'Custom booking') AS package_name,
       COUNT(*) AS payment_count,
       COALESCE(SUM(collected_amount), 0) AS collected_revenue
     FROM (${sql}) trusted_package_collections
     GROUP BY COALESCE(NULLIF(TRIM(package_name), ''), 'Custom booking')
     ORDER BY collected_revenue DESC, package_name ASC
     LIMIT ?`,
    [...params, args.limit]
  );
  const normalized = normalizeMoneyRows(rows, ["payment_count", "collected_revenue"]);
  return {
    tool: "get_package_revenue_performance",
    rows: normalized,
    columns: ["package_name", "payment_count", "collected_revenue"],
    navigation: "transactions",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "currency",
      title: `Collected package revenue: ${args.startDate} to ${args.endDate}`,
      labels: normalized.map(row => row.package_name),
      datasets: [{ label: "Collected revenue", values: normalized.map(row => row.collected_revenue) }]
    }
  };
}

async function getTopPackages(args) {
  const rows = await dbQuery(
    `SELECT b.package_id, COALESCE(NULLIF(TRIM(b.package_name), ''), 'Custom booking') AS package_name,
       COUNT(*) AS booking_count, COALESCE(SUM(COALESCE(b.amount, b.subtotal, 0)), 0) AS booked_value
     FROM bookings b
     WHERE b.status <> 'awaiting_payment' AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
     GROUP BY b.package_id, b.package_name ORDER BY booking_count DESC, booked_value DESC LIMIT ?`, [args.limit]
  );
  const normalized = normalizeMoneyRows(rows, ["booking_count", "booked_value"]);
  return {
    tool: "get_top_packages", rows: normalized,
    columns: ["package_name", "booking_count", "booked_value"], navigation: "packages",
    chart: { type: "chart", chartType: "bar", title: "Top packages by bookings", labels: normalized.map(row => row.package_name), datasets: [{ label: "Bookings", values: normalized.map(row => row.booking_count) }] }
  };
}

async function getServicePerformance(
  args,
  query = dbQuery
) {
  const rows =
    await loadTrustedServicePerformance(
      {
        startDate:
          args.startDate,

        endDate:
          args.endDate,

        limit:
          args.limit
      },
      query
    );

  const chartRows = rows.slice(0, 24);

  return {
    tool:
      "get_service_performance",

    /*
     * Intentionally expose demand metrics,
     * not attributed_booked_value.
     *
     * This prevents the Workspace from
     * presenting booked Service value as
     * collected revenue.
     */
    rows:
      rows.map(row => ({
        service_name:
          row.service_name,

        category:
          row.category,

        booking_count:
          row.booking_count,

        total_quantity:
          row.total_quantity
      })),

    columns: [
      "service_name",
      "category",
      "booking_count",
      "total_quantity"
    ],

    navigation:
      "services",

    chart: {
      type:
        "chart",

      chartType:
        "bar",

      valueFormat:
        "count",

      title:
        `Service demand: ${args.startDate} to ${args.endDate}`,

      labels:
        chartRows.map(
          row =>
            row.service_name
        ),

      datasets: [
        {
          label:
            "Bookings",

          values:
            chartRows.map(
              row =>
              row.booking_count
            )
        },
        {
          label:
            "Selected quantity",

          values:
            chartRows.map(
              row =>
                row.total_quantity
            )
        }
      ]
    }
  };
}

async function getTopServices(
  args,
  query = dbQuery
) {
  const rows =
    await loadTrustedServicePerformance(
      {
        limit:
          args.limit
      },
      query
    );

  const chartRows = rows.slice(0, 24);

  return {
    tool:
      "get_top_services",

    rows:
      rows.map(row => ({
        service_name:
          row.service_name,

        category:
          row.category,

        booking_count:
          row.booking_count,

        total_quantity:
          row.total_quantity
      })),

    columns: [
      "service_name",
      "category",
      "booking_count",
      "total_quantity"
    ],

    navigation:
      "services",

    chart: {
      type:
        "chart",

      chartType:
        "bar",

      valueFormat:
        "count",

      title:
        "Top services by bookings",

      labels:
        chartRows.map(
          row =>
            row.service_name
        ),

      datasets: [
        {
          label:
            "Bookings",

          values:
            chartRows.map(
              row =>
              row.booking_count
            )
        },
        {
          label:
            "Selected quantity",

          values:
            chartRows.map(
              row =>
                row.total_quantity
            )
        }
      ]
    }
  };
}

async function getBusinessInsights() {
  const rows = await dbQuery(
    `SELECT id, metrics_json, risks_json, ai_summary, ai_findings_json, ai_recommendations_json,
       generation_mode, model, DATE_FORMAT(generated_at, '%Y-%m-%d %H:%i:%s') AS generated_at
     FROM business_insight_snapshots WHERE status = 'success' ORDER BY generated_at DESC, id DESC LIMIT 1`
  );
  if (!rows.length) return { tool: "get_business_insights", rows: [], columns: [], navigation: "business_insights" };
  const row = rows[0];
  const metrics = safeJsonParse(row.metrics_json, {}) || {};
  const insight = {
    generated_at: row.generated_at,
    generation_mode: row.generation_mode,
    summary: metrics.summary || {},
    business_health: metrics.businessHealth || null,
    current_month_to_date: metrics.currentMonthToDate || null,
    top_packages: Array.isArray(metrics.topPackages) ? metrics.topPackages.slice(0, 5) : [],
    revenue_forecast: metrics.revenueForecast || metrics.salesForecast || null,
    booking_forecast: metrics.bookingDemandForecast || metrics.packageDemandForecast || null,
    verified_risks: (safeJsonParse(row.risks_json, []) || []).slice(0, 10),
    ai_summary: String(row.ai_summary || "").slice(0, 2000),
    ai_findings: (safeJsonParse(row.ai_findings_json, []) || []).slice(0, 10),
    ai_recommendations: (safeJsonParse(row.ai_recommendations_json, []) || []).slice(0, 10)
  };
  return { tool: "get_business_insights", rows: [insight], columns: ["generated_at", "generation_mode", "summary", "business_health", "ai_summary"], navigation: "business_insights" };
}

const TOOL_HANDLERS = Object.freeze({
  get_booking: getBooking,
  get_booking_readiness: getBookingReadiness,
  get_booking_preparation: getBookingPreparation,
  get_booking_conflicts: getBookingConflicts,
  get_conflict_details: getConflictDetails,
  get_operational_risk_summary: getOperationalRiskSummary,
  search_bookings: searchBookings,
  get_upcoming_bookings: getUpcomingBookings,
  get_bookings_needing_attention: getBookingsNeedingAttention,
  get_outstanding_booking_balances: getOutstandingBookingBalances,
  get_overdue_rental_returns: getOverdueRentalReturns,
  get_sales_order: getSalesOrder,
  get_recent_sales_orders: getRecentSalesOrders,
  search_customers: searchCustomers,
  get_customer_operational_summary: getCustomerOperationalSummary,
  get_inventory_status: getInventoryStatus,
  get_catalog: getCatalog,
  check_rental_availability: checkRentalAvailability,
  check_booking_rental_availability: checkBookingRentalAvailability,
  get_revenue_comparison: getRevenueComparison,
  get_collection_source_breakdown: getCollectionSourceBreakdown,
  get_revenue_summary_range: getRevenueSummaryRange,
  get_revenue_series: getRevenueSeries,
  get_booking_series: getBookingSeries,
  get_package_revenue_performance:
  getPackageRevenuePerformance,
  get_service_performance:
  getServicePerformance,
  get_top_packages:
    getTopPackages,
  get_top_services:
    getTopServices,
  search_transactions:
    searchTransactions,
  get_operational_summary:
    getOperationalSummary,
  get_operational_priorities:
    getOperationalPriorities,
  get_inventory_issue_summary:
    getInventoryIssueSummary,
  get_business_insights:
    getBusinessInsights
});

async function executeTrustedWorkspaceTool(toolName, rawArguments = {}) {
  const args = validateWorkspaceToolArguments(toolName, rawArguments);
  const handler = TOOL_HANDLERS[toolName];
  if (!handler) throw new TypeError("Unknown AI Workspace tool.");
  return attachTrustedResultMetadata(await handler(args));
}

module.exports = {
  TOOL_HANDLERS,
  executeTrustedWorkspaceTool,
  attachTrustedResultMetadata,
  getBookingReadiness,
  getBookingPreparation,
  formatBookingConflictLabel,
  trustedBookingConflictDetails,
  trustedServiceTeamOperationalDetails,
  getBookingConflicts,
  getConflictDetails,
  getOperationalRiskSummary,
  getCatalog,
  getCustomerOperationalSummary,
  checkRentalAvailability,
  getCollectionSourceBreakdown,
  getRevenueSummaryRange,
  getRevenueSeries,
  getBookingSeries,
  getPackageRevenuePerformance,
  getServicePerformance,
  getTopServices,
  searchTransactions,
  operationalDateRange,
  getInventoryIssueSummary,
  getOperationalSummary,
  getOperationalPriorities
};
