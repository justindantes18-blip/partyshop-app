const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeServiceCategory
} = require("../../utils/shared/service-category");

const {
  buildTrustedTimingEvidence,
  createBookingServiceSelectionFingerprint
} = require("../ai/booking-timing/booking-service-timing-estimator");

const {
  hasTrustedServiceTiming,
  snapshotBookingServiceTeam
} = require("../services/service-scheduling-configuration");

function incompleteServiceManifestError(
  message = "Unable to persist the complete Service manifest for this booking. Please try again."
) {
  return Object.assign(new Error(message), {
    statusCode: 500,
    code: "BOOKING_SERVICE_MANIFEST_INCOMPLETE"
  });
}

function resolveServiceSelectionFinancialSnapshot({
  selection = {},
  canonicalBasePrice = 0,
  quantity = 1,
  additionalCharge = 0
} = {}) {
  const authoritativeSourceType = [
    "package_included",
    "package_optional",
    "standalone",
    "ai_selected"
  ].includes(String(selection?.source_type || ""))
    ? String(selection.source_type)
    : Number(selection?.package_id || 0) > 0
      ? "package_included"
      : "standalone";
  const manifestBasePrice = Number(selection?.trusted_price_metadata?.base_price);
  const trustedBasePrice = Number.isFinite(manifestBasePrice)
    ? manifestBasePrice
    : Math.max(0, Number(canonicalBasePrice || 0));
  const packageIncluded = authoritativeSourceType === "package_included";
  const basePriceSnapshot = packageIncluded
    ? null
    : Number(trustedBasePrice.toFixed(2));
  const manifestPricingTotal = Number(
    selection?.trusted_price_metadata?.pricing_engine_total
  );
  const totalValue = Number((Number.isFinite(manifestPricingTotal)
    ? manifestPricingTotal
    : ((basePriceSnapshot || 0) * Number(quantity || 1)) + Number(additionalCharge || 0)
  ).toFixed(2));
  return {
    authoritativeSourceType,
    packageIncluded,
    manifestBasePrice,
    basePriceSnapshot,
    totalValue
  };
}

async function saveBookingServiceSelections(
  connection,
  {
    bookingId,
    services = []
  } = {}
) {
  const normalizedBookingId = Number(bookingId);

  if (
    !Number.isInteger(normalizedBookingId) ||
    normalizedBookingId <= 0
  ) {
    throw new Error(
      "A valid booking ID is required when saving booked services."
    );
  }

  const selections = Array.isArray(services)
    ? services.filter(Boolean)
    : [];

  if (!selections.length) {
    return 0;
  }

  const [bookingRows, bookingSelectionColumns] = await Promise.all([
    transactionQuery(
      connection,
      `SELECT id,
              event_type,
              DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
              TIME_FORMAT(event_start_time, '%H:%i') AS event_start_time,
              guest_count
       FROM bookings WHERE id = ? LIMIT 1`,
      [normalizedBookingId]
    ),
    transactionQuery(connection, "SHOW COLUMNS FROM booking_service_selections")
      .catch(() => [])
  ]);

  if (!Array.isArray(bookingRows) || !bookingRows.length) {
    throw incompleteServiceManifestError(
      `Booking ${normalizedBookingId} could not be verified while saving booked services.`
    );
  }
  const bookingSnapshot = bookingRows[0];
  if (
    bookingSnapshot.id !== undefined &&
    Number(bookingSnapshot.id) !== normalizedBookingId
  ) {
    throw incompleteServiceManifestError(
      `Booking ownership mismatch while saving booked services for booking ${normalizedBookingId}.`
    );
  }

  const availableSelectionColumns = new Set(
    (bookingSelectionColumns || []).map(row => String(row.Field || ""))
  );
  const timingResetColumns = [
    "preparation_minutes",
    "setup_minutes",
    "timing_source",
    "timing_confidence",
    "timing_reason",
    "timing_estimated_at"
  ].filter(column => availableSelectionColumns.has(column));

  const processedSelections = new Set();
  const seenServiceIds = new Set();
  const expectedSelections = [];
  let savedCount = 0;

  for (const selection of selections) {
    const serviceId = Number(
      selection?.service_id || 0
    );

    if (
      !Number.isInteger(serviceId) ||
      serviceId <= 0
    ) {
      throw new Error(
        "A booked service contains an invalid service ID."
      );
    }

    const submittedPackageId = Number(
      selection?.package_id || 0
    );

    const packageId =
      Number.isInteger(submittedPackageId) &&
      submittedPackageId > 0
        ? submittedPackageId
        : null;

    const authoritativeSourceType = [
      "package_included",
      "package_optional",
      "standalone",
      "ai_selected"
    ].includes(String(selection?.source_type || ""))
      ? String(selection.source_type)
      : packageId
        ? "package_included"
        : "standalone";

    // The database enum intentionally remains legacy-compatible. The richer
    // manifest classification is persisted in selection_json below.
    const sourceType = packageId ? "package" : "standalone";

    /*
     * Prevent duplicate rows when the same trusted service
     * appears more than once in the prepared checkout arrays.
     */
    const internalSelectionKey = [
      sourceType,
      packageId || 0,
      serviceId
    ].join(":");

    if (processedSelections.has(internalSelectionKey)) {
      continue;
    }

    if (seenServiceIds.has(serviceId)) {
      throw Object.assign(
        new Error("A service cannot appear multiple times under conflicting sources in the same booking."),
        { statusCode: 400, code: "DUPLICATE_BOOKING_SERVICE" }
      );
    }

    processedSelections.add(internalSelectionKey);
    seenServiceIds.add(serviceId);

    /*
     * Reload the canonical service information from the
     * database instead of trusting names or prices sent by
     * the browser.
     */
    const serviceRows = await transactionQuery(
      connection,
      `SELECT
         s.id,
         s.service_name,
         s.category,
         s.price,
         s.price_unit,
         s.preparation_minutes,
         s.setup_minutes,
         ps.id AS package_service_id,
         sta.service_team_id,
         st.team_code,
         st.team_name,
         st.is_active AS service_team_is_active
       FROM services s
       LEFT JOIN package_services ps
         ON ps.service_id = s.id
        AND ps.package_id = ?
       LEFT JOIN service_team_assignments sta
         ON sta.service_id = s.id
        AND sta.is_active = 1
       LEFT JOIN service_teams st
         ON st.id = sta.service_team_id
       WHERE s.id = ?
       LIMIT 1`,
      [
        packageId || 0,
        serviceId
      ]
    );

    const canonicalService = serviceRows[0];

    if (!canonicalService) {
      throw new Error(
        `Booked service ${serviceId} no longer exists.`
      );
    }

    const serviceTeamId = Number(canonicalService.service_team_id || 0);
    if (
      !Number.isInteger(serviceTeamId) ||
      serviceTeamId <= 0 ||
      Number(canonicalService.service_team_is_active) !== 1 ||
      !String(canonicalService.team_code || "").trim()
    ) {
      throw Object.assign(
        new Error("We can't check this service's schedule yet. Please try again later or contact us."),
        { statusCode: 409, code: "SERVICE_TEAM_ASSIGNMENT_REQUIRED" }
      );
    }

    const packageServiceId = packageId
      ? Number(canonicalService.package_service_id || 0)
      : null;

    if (
      packageId &&
      (
        !Number.isInteger(packageServiceId) ||
        packageServiceId <= 0
      )
    ) {
      throw new Error(
        "A package service could not be matched to its package."
      );
    }

    const submittedQuantity = Number(
      selection?.qty ??
      selection?.quantity ??
      1
    );

    const quantity =
      Number.isFinite(submittedQuantity) &&
      submittedQuantity > 0
        ? Number(submittedQuantity.toFixed(2))
        : 1;

    const submittedAdditionalCharge = Number(
      selection?.additional_charge || 0
    );

    const additionalCharge =
      Number.isFinite(submittedAdditionalCharge) &&
      submittedAdditionalCharge > 0
        ? Number(submittedAdditionalCharge.toFixed(2))
        : 0;

    /*
     * Package-included services are not assigned a separate
     * base price because their value is already included in
     * the package price.
     */
    const canonicalBasePrice = Math.max(
      0,
      Number(canonicalService.price || 0)
    );

    const financialSnapshot = resolveServiceSelectionFinancialSnapshot({
      selection: { ...selection, source_type: authoritativeSourceType },
      canonicalBasePrice,
      quantity,
      additionalCharge
    });
    const manifestBasePrice = financialSnapshot.manifestBasePrice;
    if (
      Number.isFinite(manifestBasePrice) &&
      Math.abs(manifestBasePrice - canonicalBasePrice) > 0.001
    ) {
      throw Object.assign(
        new Error("Service pricing changed while the Booking was being prepared. Please review checkout."),
        { statusCode: 409, code: "BOOKING_MANIFEST_CHANGED" }
      );
    }
    const packageIncluded = financialSnapshot.packageIncluded;
    const basePriceSnapshot = financialSnapshot.basePriceSnapshot;
    const totalValue = financialSnapshot.totalValue;

    const submittedGuestCount = Number(
      selection?.catering_pax ??
      selection?.guest_count
    );

    const guestCount =
      Number.isInteger(submittedGuestCount) &&
      submittedGuestCount >= 0
        ? submittedGuestCount
        : null;

    const submittedDuration = Number(
      selection?.duration_hours
    );

    const durationHours =
      Number.isFinite(submittedDuration) &&
      submittedDuration >= 0
        ? Number(submittedDuration.toFixed(2))
        : null;

    const normalizedCategory = normalizeServiceCategory(
      canonicalService.category
    );
    const serviceNameSnapshot = String(
      canonicalService.service_name ||
      `Service #${serviceId}`
    ).slice(0, 255);
    const priceUnitSnapshot = String(
      canonicalService.price_unit ||
      "per service"
    ).slice(0, 80);

    const selectionJson = JSON.stringify({
      ...(selection || {}),
      source_type: authoritativeSourceType,
      persisted_source_type: sourceType,
      trusted_price_snapshot: {
        base_price: basePriceSnapshot,
        additional_charge: additionalCharge,
        total_value: totalValue,
        package_included: packageIncluded
      },
      service_team_snapshot: {
        service_team_id: serviceTeamId,
        team_code: String(canonicalService.team_code).trim().toUpperCase(),
        team_name: String(canonicalService.team_name || "Service Team").trim()
      }
    });

    const timingEvidence = buildTrustedTimingEvidence({
      service_id: serviceId,
      package_id: packageId,
      source_type: sourceType,
      service_name_snapshot: canonicalService.service_name,
      category_snapshot: normalizedCategory,
      quantity,
      guest_count: guestCount,
      duration_hours: durationHours,
      selection_json: selectionJson
    }, bookingSnapshot);

    const selectionFingerprint = createBookingServiceSelectionFingerprint({
      bookingId: normalizedBookingId,
      evidence: timingEvidence,
      sourceType,
      packageId,
      serviceId
    });

    const trustedTimingConfigured = hasTrustedServiceTiming(canonicalService);
    if (!trustedTimingConfigured) {
      throw Object.assign(
        new Error("We can't check this service's schedule yet. Please try again later or contact us."),
        { statusCode: 409, code: "SERVICE_TEAM_TIMING_REQUIRED" }
      );
    }
    const trustedPreparationMinutes = Number(canonicalService.preparation_minutes);
    const trustedSetupMinutes = Number(canonicalService.setup_minutes);
    const trustedTimingSource = "service_config";
    const trustedTimingConfidence = "high";
    const trustedTimingReason = "Trusted operational timing captured from the Service configuration.";
    const trustedTimingEstimatedAt = new Date();

    /*
     * Check only rows belonging to THIS booking. Never use cross-booking
     * ON DUPLICATE KEY UPDATE, which could collide on globally unique indexes
     * and mutate or reuse another booking's service-selection row.
     */
    const existingSameBookingRows = await transactionQuery(
      connection,
      `SELECT id, booking_id, selection_fingerprint
       FROM booking_service_selections
       WHERE booking_id = ?
         AND service_id = ?
       LIMIT 1
       FOR UPDATE`,
      [normalizedBookingId, serviceId]
    );
    const existingRow = Array.isArray(existingSameBookingRows)
      ? existingSameBookingRows[0] || null
      : null;

    let bookingServiceSelectionId = 0;

    if (existingRow) {
      if (Number(existingRow.booking_id) !== normalizedBookingId) {
        throw incompleteServiceManifestError(
          `Existing Service selection row ${existingRow.id} does not belong to booking ${normalizedBookingId}.`
        );
      }
      const sameFingerprint =
        String(existingRow.selection_fingerprint || "") === selectionFingerprint;
      const timingValuesByColumn = {
        preparation_minutes: trustedPreparationMinutes,
        setup_minutes: trustedSetupMinutes,
        timing_source: trustedTimingSource,
        timing_confidence: trustedTimingConfidence,
        timing_reason: trustedTimingReason,
        timing_estimated_at: trustedTimingEstimatedAt
      };
      const timingAssignments = sameFingerprint
        ? []
        : timingResetColumns.map(column => `${column} = ?`);
      const timingParams = sameFingerprint
        ? []
        : timingResetColumns.map(column => timingValuesByColumn[column]);

      await transactionQuery(
        connection,
        `UPDATE booking_service_selections
         SET package_id = ?,
             package_service_id = ?,
             source_type = ?,
             service_name_snapshot = ?,
             category_snapshot = ?,
             price_unit_snapshot = ?,
             quantity = ?,
             guest_count = ?,
             duration_hours = ?,
             base_price_snapshot = ?,
             additional_charge = ?,
             total_value = ?,
             data_quality = ?,
             ${timingAssignments.length ? `${timingAssignments.join(",\n             ")},\n             ` : ""}selection_fingerprint = ?,
             selection_json = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
           AND booking_id = ?`,
        [
          packageId,
          packageServiceId,
          sourceType,
          serviceNameSnapshot,
          normalizedCategory,
          priceUnitSnapshot,
          quantity,
          guestCount,
          durationHours,
          basePriceSnapshot,
          additionalCharge,
          totalValue,
          "verified_snapshot",
          ...timingParams,
          selectionFingerprint,
          selectionJson,
          Number(existingRow.id),
          normalizedBookingId
        ]
      );
      bookingServiceSelectionId = Number(existingRow.id);
    } else {
      const insertResult = await transactionQuery(
        connection,
        `INSERT INTO booking_service_selections
         (
           booking_id,
           service_id,
           package_id,
           package_service_id,
           source_type,
           service_name_snapshot,
           category_snapshot,
           price_unit_snapshot,
           quantity,
           guest_count,
           duration_hours,
           preparation_minutes,
           setup_minutes,
           timing_source,
           timing_confidence,
           timing_reason,
           timing_estimated_at,
           base_price_snapshot,
           additional_charge,
           total_value,
           data_quality,
           selection_fingerprint,
           selection_json
         )
         VALUES
         (
           ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?
         )`,
        [
          normalizedBookingId,
          serviceId,
          packageId,
          packageServiceId,
          sourceType,
          serviceNameSnapshot,
          normalizedCategory,
          priceUnitSnapshot,
          quantity,
          guestCount,
          durationHours,
          trustedPreparationMinutes,
          trustedSetupMinutes,
          trustedTimingSource,
          trustedTimingConfidence,
          trustedTimingReason,
          trustedTimingEstimatedAt,
          basePriceSnapshot,
          additionalCharge,
          totalValue,
          "verified_snapshot",
          selectionFingerprint,
          selectionJson
        ]
      );

      bookingServiceSelectionId = Number(insertResult?.insertId || 0);
      if (
        Number(insertResult?.affectedRows || 0) !== 1 ||
        !Number.isInteger(bookingServiceSelectionId) ||
        bookingServiceSelectionId <= 0
      ) {
        throw incompleteServiceManifestError(
          `Service ${serviceNameSnapshot} could not be persisted for booking ${normalizedBookingId}.`
        );
      }
    }

    const snapshotCount = await snapshotBookingServiceTeam(
      connection,
      {
        bookingId: normalizedBookingId,
        serviceId
      }
    );
    if (snapshotCount !== 1) {
      throw Object.assign(
        new Error(`Service ${canonicalService.service_name || serviceId} could not be linked to its Service Team snapshot.`),
        { statusCode: 409, code: "SERVICE_TEAM_SNAPSHOT_REQUIRED" }
      );
    }

    expectedSelections.push({
      id: bookingServiceSelectionId,
      serviceId,
      packageId,
      sourceType,
      selectionFingerprint
    });
    savedCount += 1;
  }

  /*
   * Authoritative post-persistence verification: confirm every expected
   * service record exists in booking_service_selections and is owned by
   * THIS booking. Any incomplete or mis-owned state aborts and rolls back
   * the enclosing booking creation transaction.
   */
  const persistedRows = await transactionQuery(
    connection,
    `SELECT id, booking_id, service_id, package_id, source_type, selection_fingerprint
     FROM booking_service_selections
     WHERE booking_id = ?
     ORDER BY id ASC
     FOR UPDATE`,
    [normalizedBookingId]
  );

  if (!Array.isArray(persistedRows)) {
    throw incompleteServiceManifestError();
  }

  const persistedByServiceId = new Map();
  for (const row of persistedRows) {
    const rowId = Number(row?.id || 0);
    const rowBookingId = Number(row?.booking_id || 0);
    const rowServiceId = Number(row?.service_id || 0);
    if (
      !Number.isInteger(rowId) ||
      rowId <= 0 ||
      rowBookingId !== normalizedBookingId ||
      !Number.isInteger(rowServiceId) ||
      rowServiceId <= 0 ||
      persistedByServiceId.has(rowServiceId)
    ) {
      throw incompleteServiceManifestError(
        `Persisted Service manifest ownership check failed for booking ${normalizedBookingId}.`
      );
    }
    persistedByServiceId.set(rowServiceId, row);
  }

  const manifestComplete =
    savedCount === expectedSelections.length &&
    persistedRows.length === expectedSelections.length &&
    persistedByServiceId.size === expectedSelections.length &&
    expectedSelections.every(expected => {
      const persisted = persistedByServiceId.get(expected.serviceId);
      if (!persisted) return false;
      const persistedPackageId = Number(persisted.package_id || 0) || null;
      return (
        Number(persisted.id) === expected.id &&
        Number(persisted.booking_id) === normalizedBookingId &&
        String(persisted.source_type || "") === expected.sourceType &&
        persistedPackageId === expected.packageId &&
        String(persisted.selection_fingerprint || "") === expected.selectionFingerprint
      );
    });

  if (!manifestComplete) {
    throw incompleteServiceManifestError();
  }

  return savedCount;
}

module.exports = {
  createBookingServiceSelectionFingerprint,
  resolveServiceSelectionFinancialSnapshot,
  saveBookingServiceSelections
};
