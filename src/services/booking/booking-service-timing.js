const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const {
  buildTrustedTimingEvidence,
  createTimingEvidenceFingerprint,
  createBookingServiceSelectionFingerprint
} = require("../ai/booking-timing/booking-service-timing-estimator");

const TIMING_COLUMNS = Object.freeze([
  "preparation_minutes",
  "setup_minutes",
  "timing_source",
  "timing_confidence",
  "timing_reason",
  "timing_estimated_at"
]);
const REQUIRED_TIMING_COLUMNS = Object.freeze([
  "preparation_minutes",
  "setup_minutes",
  "selection_fingerprint"
]);

function timingSchemaSql(missingColumns = []) {
  const definitions = {
    preparation_minutes: "ADD COLUMN preparation_minutes INT UNSIGNED NULL",
    setup_minutes: "ADD COLUMN setup_minutes INT UNSIGNED NULL",
    timing_source: "ADD COLUMN timing_source VARCHAR(40) NULL",
    timing_confidence: "ADD COLUMN timing_confidence VARCHAR(10) NULL",
    timing_reason: "ADD COLUMN timing_reason VARCHAR(700) NULL",
    timing_estimated_at: "ADD COLUMN timing_estimated_at DATETIME NULL",
    selection_fingerprint: "ADD COLUMN selection_fingerprint CHAR(64) NULL"
  };
  const clauses = missingColumns.map(column => definitions[column]).filter(Boolean);
  return clauses.length ? `ALTER TABLE booking_service_selections\n  ${clauses.join(",\n  ")};` : "";
}

async function inspectBookingTimingSchema(query = dbQuery) {
  let rows;
  try {
    rows = await query("SHOW COLUMNS FROM booking_service_selections");
  } catch (_error) {
    return {
      available: false,
      columns: new Set(),
      missing_columns: [...REQUIRED_TIMING_COLUMNS, ...TIMING_COLUMNS.filter(column => !REQUIRED_TIMING_COLUMNS.includes(column))],
      manual_sql: "-- booking_service_selections is unavailable; verify the table before adding timing columns."
    };
  }
  const columns = new Set((rows || []).map(row => String(row.Field || "")));
  const requiredMissing = REQUIRED_TIMING_COLUMNS.filter(column => !columns.has(column));
  const optionalMissing = TIMING_COLUMNS.filter(column => !columns.has(column) && !requiredMissing.includes(column));
  const missing = [...requiredMissing, ...optionalMissing];
  return {
    available: requiredMissing.length === 0,
    columns,
    missing_columns: missing,
    manual_sql: timingSchemaSql(missing)
  };
}

function timingSelect(column, columns) {
  return columns.has(column) ? `bss.${column}` : `NULL AS ${column}`;
}

async function loadBookingServiceTimingEvidence(bookingId, { query = dbQuery, schema = null } = {}) {
  const id = Number(bookingId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error("A valid Booking ID is required."), { statusCode: 400 });
  const capability = schema || await inspectBookingTimingSchema(query);
  const bookingRows = await query(
    `SELECT id, booking_code, event_type,
            DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
            TIME_FORMAT(event_start_time, '%H:%i') AS event_start_time,
            guest_count
     FROM bookings
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  if (!bookingRows.length) throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
  if (!capability.available) return { booking: bookingRows[0], services: [], schema: capability };
  const columns = capability.columns;
  const rows = await query(
    `SELECT
       bss.id,
       bss.booking_id,
       bss.service_id,
       bss.package_id,
       bss.source_type,
       bss.service_name_snapshot,
       bss.category_snapshot,
       bss.quantity,
       bss.guest_count,
       bss.duration_hours,
       bss.selection_fingerprint,
       bss.selection_json,
       ${timingSelect("preparation_minutes", columns)},
       ${timingSelect("setup_minutes", columns)},
       ${timingSelect("timing_source", columns)},
       ${timingSelect("timing_confidence", columns)},
       ${timingSelect("timing_reason", columns)},
       ${timingSelect("timing_estimated_at", columns)}
     FROM booking_service_selections bss
     WHERE bss.booking_id = ?
     ORDER BY bss.id ASC`,
    [id]
  );
  const booking = bookingRows[0];
  const services = (rows || []).map(row => {
    const evidence = buildTrustedTimingEvidence(row, booking);
    const legacyFingerprint = createTimingEvidenceFingerprint(evidence);
    const resolvedBookingId = Number(row.booking_id || booking?.id || id || 0);
    const bookingScopedFingerprint = Number.isInteger(resolvedBookingId) && resolvedBookingId > 0
      ? createBookingServiceSelectionFingerprint({
          bookingId: resolvedBookingId,
          evidence,
          sourceType: row.source_type,
          packageId: row.package_id,
          serviceId: row.service_id
        })
      : null;
    return {
      row,
      evidence,
      fingerprint: bookingScopedFingerprint || legacyFingerprint,
      bookingScopedFingerprint,
      legacyFingerprint
    };
  });
  return { booking, services, schema: capability };
}

function acceptedSelectionFingerprints(service) {
  const accepted = new Set();
  const add = value => {
    const normalized = String(value || "").trim();
    if (normalized) accepted.add(normalized);
  };
  add(service?.bookingScopedFingerprint);
  add(service?.legacyFingerprint);
  add(service?.fingerprint);

  const evidence = service?.evidence;
  if (evidence && typeof evidence === "object" && !Array.isArray(evidence)) {
    try {
      add(createTimingEvidenceFingerprint(evidence));
    } catch (_error) {
      // Ignore synthetic incomplete evidence objects in unit tests
    }
    const rowBookingId = Number(service?.row?.booking_id || 0);
    const rowServiceId = Number(service?.row?.service_id ?? evidence.service_id ?? 0);
    if (
      Number.isInteger(rowBookingId) &&
      rowBookingId > 0 &&
      Number.isInteger(rowServiceId) &&
      rowServiceId > 0
    ) {
      try {
        add(createBookingServiceSelectionFingerprint({
          bookingId: rowBookingId,
          evidence,
          sourceType: service?.row?.source_type ?? evidence.source_type,
          packageId: service?.row?.package_id ?? evidence.package_id,
          serviceId: rowServiceId
        }));
      } catch (_error) {
        // Ignore synthetic incomplete evidence objects in unit tests
      }
    }
  }

  return accepted;
}

function hasStoredEstimate(service) {
  const row = service?.row || {};
  const hasExplicitNonNegativeInteger = value => {
    if (value === null || value === undefined) return false;
    if (typeof value === "string" && !value.trim()) return false;
    if (!["number", "string"].includes(typeof value)) return false;
    const number = Number(value);
    return Number.isInteger(number) && number >= 0;
  };
  return hasExplicitNonNegativeInteger(row.preparation_minutes) &&
    hasExplicitNonNegativeInteger(row.setup_minutes) &&
    currentFingerprintMatches(service);
}

function storedEstimate(service) {
  const row = service.row;
  const timingSource = row.timing_source || "ai_estimate";
  const isServiceConfiguration = timingSource === "service_config";
  return {
    service_id: Number(row.service_id),
    service_name: row.service_name_snapshot || "Service",
    category: row.category_snapshot || "Service",
    preparation_minutes: Number(row.preparation_minutes),
    setup_minutes: Number(row.setup_minutes),
    confidence: ["high", "medium", "low"].includes(String(row.timing_confidence || "").toLowerCase())
      ? String(row.timing_confidence).toLowerCase()
      : "low",
    reason: String(
      row.timing_reason ||
      (isServiceConfiguration
        ? "Trusted operational timing captured from the Service configuration."
        : "Estimate stored without a detailed reason.")
    ).slice(0, 700),
    timing_source: timingSource,
    timing_estimated_at: row.timing_estimated_at || null,
    reused: true
  };
}

function timingIdentity(service) {
  const row = service?.row || {};

  return {
    service_id:
      Number(row.service_id) || null,

    service_name:
      String(
        row.service_name_snapshot ||
        "Service"
      ).slice(0, 120),

    category:
      String(
        row.category_snapshot ||
        "Service"
      ).slice(0, 120),

    package_id:
      row.package_id == null
        ? null
        : Number(row.package_id),

    source_type:
      String(
        row.source_type ||
        "standalone"
      ).slice(0, 30)
  };
}

function currentFingerprintMatches(
  service
) {
  const stored =
    String(
      service?.row
        ?.selection_fingerprint ||
      ""
    ).trim();

  if (!stored) {
    return false;
  }

  return acceptedSelectionFingerprints(
    service
  ).has(stored);
}

/*
 * Read-only representation of one Booking
 * Service's current AI operational timing.
 *
 * This function NEVER:
 * - calls AI
 * - writes timing values
 * - refreshes estimates
 * - guesses missing values
 */
function storedTimingRecord(service) {
  const identity =
    timingIdentity(service);

  const fingerprintValid =
    currentFingerprintMatches(
      service
    );

  if (
    !hasStoredEstimate(service)
  ) {
    return {
      ...identity,

      status: "needs_review",

      timing_available: false,

      fingerprint_valid:
        fingerprintValid,

      preparation_minutes: null,

      setup_minutes: null,

      confidence: null,

      timing_source: null,

      timing_reason: null,

      timing_estimated_at: null,

      review_reason:
        fingerprintValid
          ? "AI operational timing has not been estimated for this Booking Service."
          : "The stored AI operational timing is missing or no longer matches the current Booking Service configuration."
    };
  }

  const estimate =
    storedEstimate(service);

  const lowConfidence =
    estimate.confidence === "low" && estimate.timing_source !== "service_config";

  return {
    ...identity,

    status:
      estimate.timing_source === "service_config"
        ? "configured"
        : lowConfidence
        ? "needs_review"
        : "estimated",

    timing_available: true,

    fingerprint_valid: true,

    preparation_minutes:
      estimate.preparation_minutes,

    setup_minutes:
      estimate.setup_minutes,

    confidence:
      estimate.confidence,

    timing_source:
      estimate.timing_source,

    timing_reason:
      estimate.reason,

    timing_estimated_at:
      estimate.timing_estimated_at,

    review_reason:
      lowConfidence
        ? "The AI operational timing estimate has low confidence and requires review."
        : null
  };
}

/*
 * Read-only loader used by Booking Conflict.
 *
 * IMPORTANT:
 * This intentionally does NOT call
 * analyzeBooking().
 *
 * Booking Conflict must be able to inspect
 * existing timing facts without causing a new
 * AI request or database write.
 */
async function loadStoredBookingServiceTiming(
  bookingId,
  {
    query = dbQuery,
    schema = null
  } = {}
) {
  const loaded =
    await loadBookingServiceTimingEvidence(
      bookingId,
      {
        query,
        schema
      }
    );

  if (
    !loaded.schema?.available
  ) {
    return {
      status: "needs_review",

      booking:
        loaded.booking || null,

      services: [],

      review_reason:
        "Booking Service timing storage is not ready.",

      missing_columns:
        loaded.schema
          ?.missing_columns || []
    };
  }

  if (
    !Array.isArray(
      loaded.services
    ) ||
    loaded.services.length === 0
  ) {
    return {
      status: "not_applicable",

      booking:
        loaded.booking || null,

      services: [],

      review_reason: null,

      missing_columns:
        loaded.schema
          ?.missing_columns || []
    };
  }

  const services =
    loaded.services.map(
      storedTimingRecord
    );

  const needsReview =
    services.some(
      service =>
        service.status ===
        "needs_review"
    );
  const allServiceConfigured = services.every(
    service => service.status === "configured"
  );

  return {
    status:
      needsReview
        ? "needs_review"
        : allServiceConfigured
        ? "configured"
        : "estimated",

    booking:
      loaded.booking || null,

    services,

    review_reason:
      needsReview
        ? "One or more Booking Services do not have trusted Service timing or a current sufficiently reliable advisory estimate."
        : null,

    missing_columns:
      loaded.schema
        ?.missing_columns || []
  };
}

function createBookingServiceTimingAnalysis({
  estimateServices,
  query = dbQuery,
  transaction = withDbTransaction,
  txQuery = transactionQuery
} = {}) {
  async function analyzeBooking(bookingId, { actor } = {}) {
    const loaded = await loadBookingServiceTimingEvidence(bookingId, { query });
    if (!loaded.schema.available) {
      return {
        status: "needs_review",
        reason: "Booking Service timing storage is not ready.",
        booking_id: Number(bookingId),
        estimates: [],
        missing_columns: loaded.schema.missing_columns,
        manual_sql: loaded.schema.manual_sql
      };
    }
    if (!loaded.services.length) return { status: "not_applicable", booking_id: Number(bookingId), estimates: [] };
    const ids = loaded.services.map(service => Number(service.row.service_id));
    if (new Set(ids).size !== ids.length) {
      return { status: "needs_review", reason: "Duplicate booked Service identities require review.", booking_id: Number(bookingId), estimates: [] };
    }
    if (loaded.services.every(hasStoredEstimate)) {
      const stored = loaded.services.map(storedEstimate);
      return {
        status: stored.every(estimate => estimate.timing_source === "service_config")
          ? "configured"
          : "estimated",
        booking_id: Number(bookingId),
        estimates: stored,
        reused: true,
        missing_columns: loaded.schema.missing_columns
      };
    }
    if (typeof estimateServices !== "function") {
      return { status: "unavailable", reason: "AI estimation is unavailable.", booking_id: Number(bookingId), estimates: [] };
    }
    const servicesNeedingEstimate = loaded.services.filter(
      service => !hasStoredEstimate(service)
    );
    const result = await estimateServices(
      servicesNeedingEstimate.map(service => service.evidence),
      { actor }
    );
    if (result.status !== "estimated") {
      return { ...result, booking_id: Number(bookingId), estimates: [] };
    }
    const estimateById = new Map(result.estimates.map(estimate => [Number(estimate.service_id), estimate]));
    if (servicesNeedingEstimate.some(service => !estimateById.has(Number(service.row.service_id)))) {
      return { status: "needs_review", reason: "The AI timing response was incomplete.", booking_id: Number(bookingId), estimates: [] };
    }

    await transaction(async connection => {
      for (const service of servicesNeedingEstimate) {
        const estimate = estimateById.get(Number(service.row.service_id));
        const assignments = ["preparation_minutes = ?", "setup_minutes = ?", "selection_fingerprint = ?"];
        const values = [estimate.preparation_minutes, estimate.setup_minutes, service.fingerprint];
        if (loaded.schema.columns.has("timing_source")) { assignments.push("timing_source = ?"); values.push("ai_estimate"); }
        if (loaded.schema.columns.has("timing_confidence")) { assignments.push("timing_confidence = ?"); values.push(estimate.confidence); }
        if (loaded.schema.columns.has("timing_reason")) { assignments.push("timing_reason = ?"); values.push(estimate.reason); }
        if (loaded.schema.columns.has("timing_estimated_at")) assignments.push("timing_estimated_at = UTC_TIMESTAMP()");
        values.push(Number(service.row.id), Number(bookingId), Number(service.row.service_id));
        await txQuery(
          connection,
          `UPDATE booking_service_selections
           SET ${assignments.join(", ")}
           WHERE id = ? AND booking_id = ? AND service_id = ?`,
          values
        );
      }
    });

    return {
      status: "estimated",
      booking_id: Number(bookingId),
      estimates: loaded.services.map(service => {
        if (hasStoredEstimate(service)) {
          return storedEstimate(service);
        }
        const estimate = estimateById.get(Number(service.row.service_id));
        return {
          ...estimate,
          service_name: service.row.service_name_snapshot || "Service",
          category: service.row.category_snapshot || "Service",
          timing_source: "ai_estimate",
          timing_estimated_at: new Date().toISOString(),
          reused: false
        };
      }),
      reused: false,
      missing_columns: loaded.schema.missing_columns
    };
  }
  return { analyzeBooking };
}

module.exports = {
  TIMING_COLUMNS,
  REQUIRED_TIMING_COLUMNS,
  timingSchemaSql,
  inspectBookingTimingSchema,
  loadBookingServiceTimingEvidence,
  acceptedSelectionFingerprints,
  currentFingerprintMatches,
  hasStoredEstimate,
  storedTimingRecord,
  loadStoredBookingServiceTiming,
  createBookingServiceTimingAnalysis,
  createBookingServiceSelectionFingerprint
};
