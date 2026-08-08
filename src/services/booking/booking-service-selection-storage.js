const crypto = require("crypto");

const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeServiceCategory
} = require("../../utils/shared/service-category");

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

  const processedSelections = new Set();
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

    const sourceType = packageId
      ? "package"
      : "standalone";

    /*
     * Prevent duplicate rows when the same trusted service
     * appears more than once in the prepared checkout arrays.
     */
    const internalSelectionKey = [
      sourceType,
      packageId || 0,
      serviceId
    ].join(":");

    if (
      processedSelections.has(
        internalSelectionKey
      )
    ) {
      continue;
    }

    processedSelections.add(
      internalSelectionKey
    );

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
         ps.id AS package_service_id
       FROM services s
       LEFT JOIN package_services ps
         ON ps.service_id = s.id
        AND ps.package_id = ?
       WHERE s.id = ?
       LIMIT 1`,
      [
        packageId || 0,
        serviceId
      ]
    );

    const canonicalService =
      serviceRows[0];

    if (!canonicalService) {
      throw new Error(
        `Booked service ${serviceId} no longer exists.`
      );
    }

    const packageServiceId = packageId
      ? Number(
          canonicalService.package_service_id ||
          0
        )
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
        ? Number(
            submittedQuantity.toFixed(2)
          )
        : 1;

    const submittedAdditionalCharge =
      Number(
        selection?.additional_charge || 0
      );

    const additionalCharge =
      Number.isFinite(
        submittedAdditionalCharge
      ) &&
      submittedAdditionalCharge > 0
        ? Number(
            submittedAdditionalCharge.toFixed(
              2
            )
          )
        : 0;

    /*
     * Package-included services are not assigned a separate
     * base price because their value is already included in
     * the package price.
     */
    const canonicalBasePrice = Math.max(
      0,
      Number(
        canonicalService.price || 0
      )
    );

    const basePriceSnapshot =
      sourceType === "standalone"
        ? Number(
            canonicalBasePrice.toFixed(2)
          )
        : null;

    const totalValue = Number(
      (
        (
          (basePriceSnapshot || 0) *
          quantity
        ) +
        additionalCharge
      ).toFixed(2)
    );

    const submittedGuestCount = Number(
      selection?.catering_pax ??
      selection?.guest_count
    );

    const guestCount =
      Number.isInteger(
        submittedGuestCount
      ) &&
      submittedGuestCount >= 0
        ? submittedGuestCount
        : null;

    const submittedDuration = Number(
      selection?.duration_hours
    );

    const durationHours =
      Number.isFinite(
        submittedDuration
      ) &&
      submittedDuration >= 0
        ? Number(
            submittedDuration.toFixed(2)
          )
        : null;

    const selectionFingerprint = crypto
      .createHash("sha256")
      .update(
        [
          "booking-service-v1",
          normalizedBookingId,
          sourceType,
          packageId || 0,
          serviceId
        ].join("|")
      )
      .digest("hex");

    const selectionJson =
      JSON.stringify(selection || {});

    const insertResult =
      await transactionQuery(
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
           ?, ?, ?, ?, ?, ?, ?, ?
         )
         ON DUPLICATE KEY UPDATE
           service_name_snapshot =
             VALUES(service_name_snapshot),
           category_snapshot =
             VALUES(category_snapshot),
           price_unit_snapshot =
             VALUES(price_unit_snapshot),
           quantity =
             VALUES(quantity),
           guest_count =
             VALUES(guest_count),
           duration_hours =
             VALUES(duration_hours),
           base_price_snapshot =
             VALUES(base_price_snapshot),
           additional_charge =
             VALUES(additional_charge),
           total_value =
             VALUES(total_value),
           data_quality =
             VALUES(data_quality),
           selection_json =
             VALUES(selection_json),
           updated_at =
             CURRENT_TIMESTAMP`,
        [
          normalizedBookingId,
          serviceId,
          packageId,
          packageServiceId,
          sourceType,
          String(
            canonicalService.service_name ||
            `Service #${serviceId}`
          ).slice(0, 255),
          normalizeServiceCategory(
            canonicalService.category
          ),
          String(
            canonicalService.price_unit ||
            "per service"
          ).slice(0, 80),
          quantity,
          guestCount,
          durationHours,
          basePriceSnapshot,
          additionalCharge,
          totalValue,
          "verified_snapshot",
          selectionFingerprint,
          selectionJson
        ]
      );

    if (
      Number(
        insertResult?.affectedRows || 0
      ) > 0
    ) {
      savedCount += 1;
    }
  }

  return savedCount;
}

module.exports = {
  saveBookingServiceSelections
};