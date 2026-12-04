const {
  dbQuery
} = require("../../database/query");

function createTrustedBookingGuestCountResolver({
  isCateringCategory
}) {
  async function deriveTrustedPackageGuestCount(
    packageId
  ) {
    const normalizedPackageId =
      Number(packageId || 0);

    if (
      !Number.isInteger(
        normalizedPackageId
      ) ||
      normalizedPackageId <= 0
    ) {
      return null;
    }

    const packageRows =
      await dbQuery(
        "SELECT min_pax, max_pax FROM packages WHERE id = ? LIMIT 1",
        [normalizedPackageId]
      );

    if (!packageRows.length) {
      throw Object.assign(
        new Error(
          "The selected package is unavailable."
        ),
        {
          statusCode: 404
        }
      );
    }

    const trustedMaximum =
      Number(
        packageRows[0].max_pax ||
        0
      );

    const trustedMinimum =
      Number(
        packageRows[0].min_pax ||
        0
      );

    return (
      Number.isInteger(
        trustedMaximum
      ) &&
      trustedMaximum > 0
    )
      ? trustedMaximum
      : Number.isInteger(trustedMinimum) && trustedMinimum > 0
        ? trustedMinimum
        : null;
  }

  return async function resolveTrustedBookingGuestCount({
    packageId = null,
    submittedGuestCount = null,
    structuredServices = [],
    serviceAddons = [],
    preserveGeneralGuestCount = false
  } = {}) {
    if (preserveGeneralGuestCount) {
      const raw =
        String(
          submittedGuestCount ?? ""
        ).trim();

      if (!raw) {
        return null;
      }

      const guests =
        Number(raw);

      if (
        !Number.isInteger(guests) ||
        guests <= 0 ||
        guests > 10000
      ) {
        throw Object.assign(
          new Error(
            "Guest Count must be a positive whole number."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        Number(packageId) > 0
      ) {
        const rows =
          await dbQuery(
            "SELECT min_pax, max_pax FROM packages WHERE id = ? AND status = 'active' LIMIT 1",
            [Number(packageId)]
          );

        if (!rows.length) {
          throw Object.assign(
            new Error(
              "The selected package is unavailable."
            ),
            {
              statusCode: 404
            }
          );
        }

        const min =
          Number(
            rows[0].min_pax || 0
          );

        const max =
          Number(
            rows[0].max_pax || 0
          );

        if (
          (
            min &&
            guests < min
          ) ||
          (
            max &&
            guests > max
          )
        ) {
          throw Object.assign(
            new Error(
              "Guest Count is outside this Package's supported capacity."
            ),
            {
              statusCode: 400
            }
          );
        }
      }

      return guests;
    }

    if (
      Number(packageId) > 0
    ) {
      return deriveTrustedPackageGuestCount(
        packageId
      );
    }

    const cateringServices = [
      ...(structuredServices || []),
      ...(serviceAddons || [])
    ].filter(
      (service) =>
        isCateringCategory(
          service.category
        )
    );

    if (
      !cateringServices.length
    ) {
      return null;
    }

    const trustedPaxValues = [];

    for (const service of cateringServices) {
      const guests = Number(
        service.catering_pax ??
        service.guest_count
      );

      if (!Number.isInteger(guests) || guests <= 0) {
        throw Object.assign(
          new Error("The selected Catering configuration has an invalid pax value."),
          { statusCode: 400 }
        );
      }

      const min =
        Number(
          service.min_pax || 0
        );

      const max =
        Number(
          service.max_pax || 0
        );

      if (
        (
          min &&
          guests < min
        ) ||
        (
          max &&
          guests > max
        )
      ) {
        const range =
          min && max
            ? `${min}–${max}`
            : min
              ? `at least ${min}`
              : `up to ${max}`;

        throw Object.assign(
          new Error(
            `This Catering service supports ${range} guests.`
          ),
          {
            statusCode: 400
          }
        );
      }

      trustedPaxValues.push(guests);
    }

    return Math.max(...trustedPaxValues);
  };
}

module.exports = {
  createTrustedBookingGuestCountResolver
};
