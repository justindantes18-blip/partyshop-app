const {
  parseJsonArrayField
} = require(
  "../../utils/shared/json-array"
);

const {
  isCateringCategory
} = require(
  "../../utils/shared/service-category"
);

function cleanServingStyles(
  value
) {
  return parseJsonArrayField(
    value,
    "Serving styles"
  )
    .map(
      (style, index) => ({
        id:
          Number(style.id) || null,

        style_name:
          String(
            style.style_name ||
            style.name ||
            ""
          )
            .trim()
            .slice(0, 120),

        status:
          [
            "active",
            "inactive"
          ].includes(
            String(
              style.status ||
              "active"
            )
          )
            ? String(
                style.status ||
                "active"
              )
            : "active",

        sort_order:
          Number.isInteger(
            Number(
              style.sort_order
            )
          )
            ? Number(
                style.sort_order
              )
            : index
      })
    )
    .filter(
      style =>
        style.style_name
    );
}

function cleanServiceDishes(
  value
) {
  return parseJsonArrayField(
    value,
    "Dishes"
  ).map(
    (dish, index) => ({
      id:
        Number(dish.id) || null,

      dish_name:
        String(
          dish.dish_name ||
          dish.name ||
          ""
        )
          .trim()
          .slice(0, 255),

      dish_category:
        String(
          dish.dish_category ||
          dish.category ||
          ""
        )
          .trim()
          .slice(0, 100),

      description:
        String(
          dish.description || ""
        ).trim(),

      existing_image:
        String(
          dish.existing_image ||
          dish.image ||
          ""
        ).trim(),

      remove_image:
        Boolean(
          dish.remove_image
        ),

      status:
        [
          "available",
          "unavailable"
        ].includes(
          String(
            dish.status ||
            "available"
          )
        )
          ? String(
              dish.status ||
              "available"
            )
          : "available",

      sort_order:
        dish.sort_order ===
          undefined ||
        dish.sort_order ===
          null ||
        dish.sort_order ===
          ""
          ? index
          : Number(
              dish.sort_order
            ),

      new_image_index:
        Number.isInteger(
          Number(
            dish.new_image_index
          )
        )
          ? Number(
              dish.new_image_index
            )
          : null
    })
  );
}

function cleanDishCategoryRules(
  value,
  fieldName =
    "Menu category rules"
) {
  return parseJsonArrayField(
    value,
    fieldName
  ).map(
    (rule, index) => ({
      id:
        Number(rule.id) || null,

      category_name:
        String(
          rule.category_name ||
          rule.name ||
          ""
        )
          .trim()
          .slice(0, 100),

      min_choices:
        Number(
          rule.min_choices
        ),

      max_choices:
        Number(
          rule.max_choices
        ),

      is_required:
        rule.is_required === true ||
        String(
          rule.is_required
        ) === "1"
          ? 1
          : 0,

      status:
        String(
          rule.status ||
          "active"
        ) === "inactive"
          ? "inactive"
          : "active",

      sort_order:
        rule.sort_order ===
          undefined ||
        rule.sort_order ===
          null ||
        rule.sort_order ===
          ""
          ? index
          : Number(
              rule.sort_order
            )
    })
  );
}

function validateDishCategoryRules(
  rules,
  label = "Menu category"
) {
  const seen =
    new Set();

  for (
    const rule
    of rules
  ) {
    if (
      !rule.category_name
    ) {
      return (
        `${label} name is required.`
      );
    }

    if (
      !Number.isInteger(
        rule.min_choices
      ) ||
      rule.min_choices < 0
    ) {
      return (
        `${label} minimum choices must be a non-negative whole number.`
      );
    }

    if (
      !Number.isInteger(
        rule.max_choices
      ) ||
      rule.max_choices < 1
    ) {
      return (
        `${label} maximum choices must be a positive whole number.`
      );
    }

    if (
      rule.max_choices <
      rule.min_choices
    ) {
      return (
        `${label} maximum choices cannot be less than minimum choices.`
      );
    }

    if (
      rule.is_required &&
      rule.min_choices < 1
    ) {
      return (
        `Required ${label.toLowerCase()} rules need at least one minimum choice.`
      );
    }

    if (
      !Number.isInteger(
        rule.sort_order
      ) ||
      rule.sort_order < 0
    ) {
      return (
        `${label} positions must be non-negative whole numbers.`
      );
    }

    const key =
      rule.category_name
        .toLowerCase()
        .replace(
          /\s+/g,
          " "
        );

    if (
      seen.has(key)
    ) {
      return (
        `${label} names must be unique.`
      );
    }

    seen.add(key);
  }

  return null;
}

function validateServiceDishImageMapping(
  dishRows,
  dishFiles
) {
  const expected =
    dishRows
      .filter(
        row =>
          row.new_image_index !==
          null
      )
      .map(
        row =>
          row.new_image_index
      );

  if (
    expected.some(
      index =>
        !dishFiles[index]
    )
  ) {
    return (
      "One or more dish image uploads could not be matched to a dish."
    );
  }

  if (
    new Set(expected).size !==
    expected.length
  ) {
    return (
      "Each dish image may only be assigned once."
    );
  }

  return null;
}

function validateCateringServicePayload(
  category,
  status,
  servingStyles,
  categoryRules,
  dishRows
) {
  if (
    !isCateringCategory(
      category
    )
  ) {
    return null;
  }

  const ruleError =
    validateDishCategoryRules(
      categoryRules
    );

  if (ruleError) {
    return ruleError;
  }

  if (
    String(status)
      .toLowerCase() ===
      "active" &&
    !servingStyles.some(
      style =>
        style.status ===
        "active"
    )
  ) {
    return (
      "Add at least one active serving style."
    );
  }

  if (
    String(status)
      .toLowerCase() ===
      "active" &&
    !categoryRules.some(
      rule =>
        rule.status ===
        "active"
    )
  ) {
    return (
      "Add at least one active menu category."
    );
  }

  if (
    String(status)
      .toLowerCase() ===
      "active" &&
    !dishRows.some(
      dish =>
        dish.status ===
        "available"
    )
  ) {
    return (
      "Add at least one available dish."
    );
  }

  const activeCategoryNames =
    new Set(
      categoryRules
        .filter(
          rule =>
            rule.status ===
            "active"
        )
        .map(
          rule =>
            rule.category_name
              .toLowerCase()
              .replace(
                /\s+/g,
                " "
              )
        )
    );

  const allCategoryNames =
    new Set(
      categoryRules.map(
        rule =>
          rule.category_name
            .toLowerCase()
            .replace(
              /\s+/g,
              " "
            )
      )
    );

  const styleNames =
    new Set();

  for (
    const style
    of servingStyles.filter(
      item =>
        item.status ===
        "active"
    )
  ) {
    const key =
      style.style_name
        .toLowerCase()
        .replace(
          /\s+/g,
          " "
        );

    if (
      styleNames.has(key)
    ) {
      return (
        "Active serving style names must be unique."
      );
    }

    styleNames.add(key);
  }

  const names =
    new Set();

  for (
    const row
    of dishRows
  ) {
    if (
      !row.dish_name
    ) {
      return (
        "Every dish must have a name."
      );
    }

    if (
      !Number.isInteger(
        row.sort_order
      ) ||
      row.sort_order < 0
    ) {
      return (
        "Dish positions must be non-negative whole numbers."
      );
    }

    const categoryKey =
      row.dish_category
        .toLowerCase()
        .replace(
          /\s+/g,
          " "
        );

    if (
      !allCategoryNames.has(
        categoryKey
      )
    ) {
      return (
        `Choose a configured menu category for ‘${row.dish_name}’.`
      );
    }

    if (
      row.status ===
        "available" &&
      !activeCategoryNames.has(
        categoryKey
      )
    ) {
      return (
        `Move ‘${row.dish_name}’ to an active menu category or mark the dish inactive.`
      );
    }

    const key =
      `${categoryKey}\u0000${row.dish_name
        .toLowerCase()
        .replace(
          /\s+/g,
          " "
        )}`;

    if (
      names.has(key)
    ) {
      return (
        "Dish names must be unique within each menu category."
      );
    }

    names.add(key);
  }

  return null;
}

function cleanCateringInclusions(
  value,
  category
) {
  if (
    !isCateringCategory(
      category
    )
  ) {
    return {
      value: null,
      isLegacy: false
    };
  }

  const raw =
    String(value || "")
      .trim();

  if (!raw) {
    return {
      value: JSON.stringify({
        version: 1,
        staff: [],
        materials: []
      }),

      isLegacy: false
    };
  }

  let parsed;

  try {
    parsed =
      JSON.parse(raw);
  } catch {
    return {
      value: raw,
      isLegacy: true
    };
  }

  if (
    !parsed ||
    Number(
      parsed.version
    ) !== 1 ||
    !Array.isArray(
      parsed.staff
    ) ||
    !Array.isArray(
      parsed.materials
    )
  ) {
    throw new Error(
      "Catering inclusions must use the supported structured format."
    );
  }

  const cleanEntries = (
    entries,
    type
  ) => {
    const noneKey =
      type === "staff"
        ? "no_staff"
        : "no_materials";

    const seen =
      new Set();

    const cleaned =
      entries.map(
        entry => {
          const key =
            String(
              entry?.key ||
              ""
            )
              .trim()
              .slice(0, 80);

          const label =
            String(
              entry?.label ||
              ""
            )
              .trim()
              .slice(0, 150);

          if (
            !key ||
            !label ||
            seen.has(key)
          ) {
            throw new Error(
              `Each included ${
                type === "staff"
                  ? "staff role"
                  : "material"
              } must be unique and named.`
            );
          }

          seen.add(key);

          if (
            key === noneKey
          ) {
            return {
              key,
              label
            };
          }

          const quantity =
            Number(
              entry.quantity
            );

          if (
            !Number.isInteger(
              quantity
            ) ||
            quantity < 1
          ) {
            throw new Error(
              `Each included ${
                type === "staff"
                  ? "staff role"
                  : "material"
              } needs a whole-number quantity of at least 1.`
            );
          }

          const result = {
            key,
            label,
            quantity
          };

          if (
            type ===
            "materials"
          ) {
            const unit =
              String(
                entry.unit ||
                ""
              )
                .trim()
                .slice(0, 50);

            if (!unit) {
              throw new Error(
                "Each included material needs a unit."
              );
            }

            result.unit =
              unit;
          }

          return result;
        }
      );

    if (
      cleaned.some(
        entry =>
          entry.key ===
          noneKey
      ) &&
      cleaned.length > 1
    ) {
      throw new Error(
        `${
          type === "staff"
            ? "No Staff Included"
            : "No Materials Included"
        } cannot be combined with other selections.`
      );
    }

    return cleaned;
  };

  return {
    value:
      JSON.stringify({
        version: 1,

        staff:
          cleanEntries(
            parsed.staff,
            "staff"
          ),

        materials:
          cleanEntries(
            parsed.materials,
            "materials"
          )
      }),

    isLegacy: false
  };
}

module.exports = {
  cleanServingStyles,
  cleanServiceDishes,
  cleanDishCategoryRules,
  validateDishCategoryRules,
  validateServiceDishImageMapping,
  validateCateringServicePayload,
  cleanCateringInclusions
};