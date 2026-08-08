const {
  dbQuery
} = require(
  "../../database/query"
);

async function validateBookingCateringSelections(
  packageId,
  selectedDishes,
  serviceOptions,
  guestCount,
  selectedPackageServiceIds = null
) {
  const packageNumber =
    Number(packageId || 0);

  if (!packageNumber) {
    return {
      selected_catering_dishes: [],
      service_options: {}
    };
  }

  const packageServices =
    await dbQuery(
      `SELECT ps.id AS package_service_id, ps.package_id, ps.service_id, ps.dishes_required,
              ps.requires_catering_dish_selection, ps.requires_serving_style_selection,
              s.service_name, s.min_pax, s.max_pax
       FROM package_services ps
       INNER JOIN services s ON s.id = ps.service_id
       WHERE ps.package_id = ? AND LOWER(s.category) = 'catering'`,
      [packageNumber]
    );

  const submittedDishes =
    Array.isArray(selectedDishes)
      ? selectedDishes
      : [];

  const submittedOptions =
    serviceOptions &&
    typeof serviceOptions ===
      "object" &&
    !Array.isArray(
      serviceOptions
    )
      ? serviceOptions
      : {};

  const trustedDishes = [];
  const trustedOptions = {};

  for (
    const packageService
    of packageServices
  ) {
    const serviceId =
      Number(
        packageService.service_id
      );

    if (
      selectedPackageServiceIds
        instanceof Set &&
      !selectedPackageServiceIds.has(
        serviceId
      )
    ) {
      continue;
    }

    const key =
      `${packageNumber}:${serviceId}`;

    trustedOptions[key] = {
      package_id:
        packageNumber,

      service_id:
        serviceId,

      service_name:
        packageService.service_name,

      catering_pax:
        Number(
          guestCount || 0
        ) || null
    };

    const selection =
      submittedDishes.find(
        row =>
          Number(
            row.package_id
          ) ===
            packageNumber &&
          Number(
            row.service_id
          ) ===
            serviceId
      ) || {};

    const dishIds = [
      ...new Set(
        (
          selection.dishes ||
          []
        )
          .map(
            row =>
              Number(
                row.dish_id
              )
          )
          .filter(Boolean)
      )
    ];

    if (
      packageService
        .requires_catering_dish_selection
    ) {
      const required =
        Number(
          packageService
            .dishes_required ||
          0
        );

      if (
        dishIds.length !==
        required
      ) {
        throw Object.assign(
          new Error(
            `${packageService.service_name} requires exactly ${required} dish${required === 1 ? "" : "es"}.`
          ),
          {
            statusCode: 400
          }
        );
      }

      const allowed =
        dishIds.length
          ? await dbQuery(
              `SELECT psd.dish_id
               FROM package_service_dishes psd
               INNER JOIN package_services ps ON ps.id = psd.package_service_id
               WHERE ps.package_id = ? AND ps.service_id = ? AND psd.is_available = 1 AND psd.dish_id IN (?)`,
              [
                packageNumber,
                serviceId,
                dishIds
              ]
            )
          : [];

      if (
        allowed.length !==
        dishIds.length
      ) {
        throw Object.assign(
          new Error(
            "One or more selected Catering dishes are unavailable for this package."
          ),
          {
            statusCode: 400
          }
        );
      }

      trustedDishes.push({
        package_id:
          packageNumber,

        service_id:
          serviceId,

        service_name:
          packageService.service_name,

        dishes_required:
          required,

        dishes:
          dishIds.map(
            dishId => ({
              dish_id:
                dishId
            })
          )
      });
    }

    if (
      packageService
        .requires_serving_style_selection
    ) {
      const styleId =
        Number(
          submittedOptions[key]
            ?.serving_style_id ||
          0
        );

      if (!styleId) {
        throw Object.assign(
          new Error(
            `Choose a serving style for ${packageService.service_name}.`
          ),
          {
            statusCode: 400
          }
        );
      }

      const allowed =
        await dbQuery(
          "SELECT pss.serving_style_id, ss.style_name FROM package_service_serving_styles pss INNER JOIN service_serving_styles ss ON ss.id = pss.serving_style_id WHERE pss.package_id = ? AND pss.service_id = ? AND pss.serving_style_id = ? AND ss.status = 'active' LIMIT 1",
          [
            packageNumber,
            serviceId,
            styleId
          ]
        );

      if (
        !allowed.length
      ) {
        throw Object.assign(
          new Error(
            "The selected Catering serving style is unavailable for this package."
          ),
          {
            statusCode: 400
          }
        );
      }

      trustedOptions[key] = {
        ...trustedOptions[key],

        serving_style_id:
          styleId,

        serving_style_name:
          allowed[0]
            .style_name ||
          ""
      };
    }

    const guests =
      Number(
        guestCount || 0
      );

    if (
      (
        Number(
          packageService.min_pax ||
          0
        ) ||
        Number(
          packageService.max_pax ||
          0
        )
      ) &&
      (
        !Number.isInteger(
          guests
        ) ||
        guests <= 0
      )
    ) {
      throw Object.assign(
        new Error(
          "Enter the guest count for the selected Catering service."
        ),
        {
          statusCode: 400
        }
      );
    }

    if (
      Number(
        packageService.min_pax ||
        0
      ) &&
      guests <
        Number(
          packageService.min_pax
        )
    ) {
      throw Object.assign(
        new Error(
          `${packageService.service_name} requires at least ${Number(packageService.min_pax)} guests.`
        ),
        {
          statusCode: 400
        }
      );
    }

    if (
      Number(
        packageService.max_pax ||
        0
      ) &&
      guests >
        Number(
          packageService.max_pax
        )
    ) {
      throw Object.assign(
        new Error(
          `${packageService.service_name} supports up to ${Number(packageService.max_pax)} guests.`
        ),
        {
          statusCode: 400
        }
      );
    }
  }

  return {
    selected_catering_dishes:
      trustedDishes,

    service_options:
      trustedOptions
  };
}

module.exports = {
  validateBookingCateringSelections
};