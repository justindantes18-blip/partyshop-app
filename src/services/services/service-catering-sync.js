const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  parseBookingJsonValue
} = require(
  "../../utils/booking/booking-json"
);

async function syncServiceCateringChildren(
  connection,
  serviceId,
  servingStyles,
  categoryRules,
  dishRows,
  dishFiles
) {
  const oldDishImagesToDelete =
    [];

  const historicalRows =
    await transactionQuery(
      connection,
      "SELECT selected_catering_dishes, service_options FROM bookings WHERE selected_catering_dishes IS NOT NULL OR service_options IS NOT NULL"
    );

  const historicalDishIds =
    new Set();

  const historicalStyleIds =
    new Set();

  for (
    const booking
    of historicalRows
  ) {
    const dishGroups =
      parseBookingJsonValue(
        booking.selected_catering_dishes,
        []
      );

    for (
      const group
      of Array.isArray(dishGroups)
        ? dishGroups
        : []
    ) {
      if (
        Number(
          group.service_id
        ) !==
        Number(serviceId)
      ) {
        continue;
      }

      for (
        const dish
        of Array.isArray(
          group.dishes
        )
          ? group.dishes
          : []
      ) {
        const dishId =
          Number(
            dish.dish_id ||
            dish.id
          );

        if (dishId) {
          historicalDishIds.add(
            dishId
          );
        }
      }
    }

    const serviceOptions =
      parseBookingJsonValue(
        booking.service_options,
        {}
      );

    for (
      const [
        key,
        option
      ] of Object.entries(
        serviceOptions &&
        typeof serviceOptions ===
          "object"
          ? serviceOptions
          : {}
      )
    ) {
      const keyServiceId =
        Number(
          String(key)
            .split(":")
            .pop()
        );

      if (
        Number(
          option?.service_id ||
          keyServiceId
        ) !==
        Number(serviceId)
      ) {
        continue;
      }

      const styleId =
        Number(
          option?.serving_style_id
        );

      if (styleId) {
        historicalStyleIds.add(
          styleId
        );
      }
    }
  }

  const existingStyles =
    await transactionQuery(
      connection,
      "SELECT * FROM service_serving_styles WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const styleIds =
    new Set();

  for (
    const row
    of servingStyles
  ) {
    if (row.id) {
      if (
        !existingStyles.some(
          item =>
            Number(item.id) ===
            row.id
        )
      ) {
        throw Object.assign(
          new Error(
            "One or more serving styles do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      await transactionQuery(
        connection,
        "UPDATE service_serving_styles SET style_name = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          row.style_name,
          row.status,
          row.sort_order,
          row.id,
          serviceId
        ]
      );

      styleIds.add(
        row.id
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_serving_styles (service_id, style_name, status, sort_order) VALUES (?, ?, ?, ?)",
          [
            serviceId,
            row.style_name,
            row.status,
            row.sort_order
          ]
        );

      styleIds.add(
        Number(
          result.insertId
        )
      );
    }
  }

  for (
    const row
    of existingStyles
  ) {
    if (
      styleIds.has(
        Number(row.id)
      )
    ) {
      continue;
    }

    const usage =
      await transactionQuery(
        connection,
        "SELECT 1 FROM package_service_serving_styles WHERE service_id = ? AND serving_style_id = ? LIMIT 1",
        [
          serviceId,
          row.id
        ]
      );

    if (
      usage.length ||
      historicalStyleIds.has(
        Number(row.id)
      )
    ) {
      await transactionQuery(
        connection,
        "UPDATE service_serving_styles SET status = 'inactive' WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    } else {
      await transactionQuery(
        connection,
        "DELETE FROM service_serving_styles WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    }
  }

  const existingRules =
    await transactionQuery(
      connection,
      "SELECT * FROM service_dish_category_rules WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const ruleIds =
    new Set();

  for (
    const row
    of categoryRules
  ) {
    if (row.id) {
      if (
        !existingRules.some(
          item =>
            Number(item.id) ===
            row.id
        )
      ) {
        throw Object.assign(
          new Error(
            "One or more menu categories do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      await transactionQuery(
        connection,
        "UPDATE service_dish_category_rules SET category_name = ?, min_choices = ?, max_choices = ?, is_required = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          row.category_name,
          row.min_choices,
          row.max_choices,
          row.is_required,
          row.status,
          row.sort_order,
          row.id,
          serviceId
        ]
      );

      ruleIds.add(
        row.id
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_dish_category_rules (service_id, category_name, min_choices, max_choices, is_required, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [
            serviceId,
            row.category_name,
            row.min_choices,
            row.max_choices,
            row.is_required,
            row.status,
            row.sort_order
          ]
        );

      ruleIds.add(
        Number(
          result.insertId
        )
      );
    }
  }

  for (
    const row
    of existingRules
  ) {
    if (
      ruleIds.has(
        Number(row.id)
      )
    ) {
      continue;
    }

    const dishUsage =
      await transactionQuery(
        connection,
        "SELECT 1 FROM service_dishes WHERE service_id = ? AND LOWER(TRIM(dish_category)) = LOWER(TRIM(?)) LIMIT 1",
        [
          serviceId,
          row.category_name
        ]
      );

    const packageUsage =
      await transactionQuery(
        connection,
        "SELECT 1 FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.service_id = ? AND LOWER(TRIM(pr.category_name)) = LOWER(TRIM(?)) LIMIT 1",
        [
          serviceId,
          row.category_name
        ]
      );

    if (
      dishUsage.length ||
      packageUsage.length
    ) {
      await transactionQuery(
        connection,
        "UPDATE service_dish_category_rules SET status = 'inactive' WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    } else {
      await transactionQuery(
        connection,
        "DELETE FROM service_dish_category_rules WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    }
  }

  const existingDishes =
    await transactionQuery(
      connection,
      "SELECT * FROM service_dishes WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const dishIds =
    new Set();

  for (
    const row
    of dishRows
  ) {
    let image =
      row.existing_image ||
      null;

    if (
      row.new_image_index !==
        null &&
      dishFiles[
        row.new_image_index
      ]
    ) {
      image =
        `/uploads/${
          dishFiles[
            row.new_image_index
          ].filename
        }`;
    }

    if (row.id) {
      const current =
        existingDishes.find(
          item =>
            Number(item.id) ===
            row.id
        );

      if (!current) {
        throw Object.assign(
          new Error(
            "One or more dishes do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        (
          row.remove_image ||
          row.new_image_index !==
            null
        ) &&
        current.image &&
        current.image !== image
      ) {
        oldDishImagesToDelete.push(
          current.image
        );
      }

      await transactionQuery(
        connection,
        "UPDATE service_dishes SET dish_name = ?, dish_category = ?, description = ?, image = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          row.dish_name,
          row.dish_category ||
            null,
          row.description ||
            null,
          row.remove_image
            ? null
            : image,
          row.status,
          row.sort_order,
          row.id,
          serviceId
        ]
      );

      dishIds.add(
        row.id
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_dishes (service_id, dish_name, dish_category, description, image, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [
            serviceId,
            row.dish_name,
            row.dish_category ||
              null,
            row.description ||
              null,
            image,
            row.status,
            row.sort_order
          ]
        );

      dishIds.add(
        Number(
          result.insertId
        )
      );
    }
  }

  for (
    const row
    of existingDishes
  ) {
    if (
      dishIds.has(
        Number(row.id)
      )
    ) {
      continue;
    }

    const usage =
      await transactionQuery(
        connection,
        "SELECT 1 FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ? AND psd.dish_id = ? LIMIT 1",
        [
          serviceId,
          row.id
        ]
      );

    if (
      usage.length ||
      historicalDishIds.has(
        Number(row.id)
      )
    ) {
      await transactionQuery(
        connection,
        "UPDATE service_dishes SET status = 'unavailable' WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    } else {
      if (row.image) {
        oldDishImagesToDelete.push(
          row.image
        );
      }

      await transactionQuery(
        connection,
        "DELETE FROM service_dishes WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    }
  }

  return oldDishImagesToDelete;
}

module.exports = {
  syncServiceCateringChildren
};
