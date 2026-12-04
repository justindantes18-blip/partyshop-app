const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  isCateringCategory,
  isPhotographyService
} = require(
  "../../utils/shared/service-category"
);

const {
  cleanDishCategoryRules,
  validateDishCategoryRules
} = require(
  "../services/service-catering-input"
);

const {
  isAvailableInventoryStatus
} = require(
  "../../utils/inventory/inventory-status"
);

async function validatePackageInventoryRelations(
  connection,
  items
) {
  const submitted =
    Array.isArray(items)
      ? items
      : [];

  const ids =
    submitted.map(
      item =>
        Number(
          item?.inventory_id ||
          0
        )
    );

  if (
    ids.some(
      id =>
        !Number.isInteger(id) ||
        id <= 0
    )
  ) {
    throw Object.assign(
      new Error(
        "Each package inventory item needs a valid inventory selection."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    new Set(ids).size !==
    ids.length
  ) {
    throw Object.assign(
      new Error(
        "The same inventory item cannot be added to a package more than once."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (!ids.length) {
    return [];
  }

  const rows =
    await transactionQuery(
      connection,
      "SELECT id, item_name, item_type, status FROM inventory WHERE id IN (?) ORDER BY id ASC FOR UPDATE",
      [[...ids].sort((left, right) => left - right)]
    );

  const byId =
    new Map(
      rows.map(
        row => [
          Number(row.id),
          row
        ]
      )
    );

  return submitted.map(
    item => {
      const trusted =
        byId.get(
          Number(
            item.inventory_id
          )
        );

      const itemType =
        String(
          trusted?.item_type ||
          ""
        ).toLowerCase();

      if (
        !trusted ||
        ![
          "for_rent",
          "for_sale",
          "event_addon"
        ].includes(itemType)
      ) {
        throw Object.assign(
          new Error(
            "A package inventory selection is missing or has an unsupported item type."
          ),
          {
            statusCode: 400
          }
        );
      }
        if (
        !isAvailableInventoryStatus(
            trusted.status
        )
        ) {
        throw Object.assign(
          new Error(
            `The package item ‘${trusted.item_name}’ is currently unavailable.`
          ),
          {
            statusCode: 400
          }
        );
      }

      const quantity =
        Number(
          item.qty_needed ||
          item.qty ||
          0
        );

      if (
        !Number.isFinite(
          quantity
        ) ||
        quantity <= 0
      ) {
        throw Object.assign(
          new Error(
            `Enter a valid quantity for ‘${trusted.item_name}’.`
          ),
          {
            statusCode: 400
          }
        );
      }

      return {
        ...item,
        inventory_id:
          Number(
            trusted.id
          ),
        item_name:
          trusted.item_name,
        item_type:
          itemType,
        qty_needed:
          quantity
      };
    }
  );
}

async function validatePackageCateringRelations(
  connection,
  services,
  packageId = 0
) {
  const ids =
    (services || []).map(
      input =>
        Number(
          input?.service_id ||
          0
        )
    );

  if (
    ids.some(
      id =>
        !Number.isInteger(id) ||
        id <= 0
    )
  ) {
    throw Object.assign(
      new Error(
        "Each package service needs a valid service selection."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    new Set(ids).size !==
    ids.length
  ) {
    throw Object.assign(
      new Error(
        "The same service cannot be added to a package more than once."
      ),
      {
        statusCode: 400
      }
    );
  }

  const validated = [];

  const sortedIds = [...ids].sort((left, right) => left - right);
  const lockedServiceRows = sortedIds.length
    ? await transactionQuery(
        connection,
        "SELECT id, service_name, category, status, min_coverage_hours, max_coverage_hours FROM services WHERE id IN (?) ORDER BY id ASC FOR UPDATE",
        [sortedIds]
      )
    : [];
  const lockedServicesById = new Map(
    lockedServiceRows.map(service => [Number(service.id), service])
  );

  for (
    const input
    of services || []
  ) {
    const service = lockedServicesById.get(Number(input.service_id));

    if (!service) {
      throw Object.assign(
        new Error(
          "Selected service was not found."
        ),
        {
          statusCode: 400
        }
      );
    }

    if (
      String(
        service.status || ""
      ).toLowerCase() !==
      "active"
    ) {
      throw Object.assign(
        new Error(
          `The included service ‘${service.service_name}’ is currently unavailable.`
        ),
        {
          statusCode: 400
        }
      );
    }

    const submittedPackageServiceId =
      Number(
        input.package_service_id ||
        0
      );

    if (
      submittedPackageServiceId
    ) {
      if (
        !Number.isInteger(
          submittedPackageServiceId
        ) ||
        Number(packageId) <= 0
      ) {
        throw Object.assign(
          new Error(
            "The saved package service selection is invalid."
          ),
          {
            statusCode: 400
          }
        );
      }

      const ownedRows =
        await transactionQuery(
          connection,
          "SELECT id FROM package_services WHERE id = ? AND package_id = ? AND service_id = ? LIMIT 1",
          [
            submittedPackageServiceId,
            Number(packageId),
            service.id
          ]
        );

      if (
        !ownedRows.length
      ) {
        throw Object.assign(
          new Error(
            "The saved package service does not belong to this package."
          ),
          {
            statusCode: 400
          }
        );
      }
    }

    const row = {
      ...input,

      service_id:
        Number(
          input.service_id
        ),

      service_name:
        service.service_name,

      requires_catering_dish_selection:
        input.requires_catering_dish_selection
          ? 1
          : 0,

      requires_serving_style_selection:
        input.requires_serving_style_selection
          ? 1
          : 0
    };

    row.category =
      service.category;

    if (
      isCateringCategory(
        service.category
      )
    ) {
      const requestedRuleMode =
        String(
          input.dish_rule_mode ||
          "inherit"
        );

      if (
        ![
          "inherit",
          "override"
        ].includes(
          requestedRuleMode
        )
      ) {
        throw Object.assign(
          new Error(
            "Catering menu rules must use service rules or package-specific rules."
          ),
          {
            statusCode: 400
          }
        );
      }

      row.dish_rule_mode =
        requestedRuleMode;

      row.dish_category_rules =
        cleanDishCategoryRules(
          input.dish_category_rules,
          "Package menu category rules"
        );

      if (
        row.dish_rule_mode ===
        "override"
      ) {
        const ruleError =
          validateDishCategoryRules(
            row.dish_category_rules,
            "Package menu category"
          );

        if (ruleError) {
          throw Object.assign(
            new Error(
              ruleError
            ),
            {
              statusCode: 400
            }
          );
        }

        if (
          !row.dish_category_rules.some(
            rule =>
              rule.status ===
              "active"
          )
        ) {
          throw Object.assign(
            new Error(
              "Add at least one active package-specific Catering menu rule."
            ),
            {
              statusCode: 400
            }
          );
        }

        const serviceRules =
          await transactionQuery(
            connection,
            "SELECT category_name FROM service_dish_category_rules WHERE service_id = ? AND status = 'active'",
            [
              service.id
            ]
          );

        const serviceCategoryNames =
          new Set(
            serviceRules.map(
              rule =>
                String(
                  rule.category_name ||
                  ""
                )
                  .trim()
                  .toLowerCase()
                  .replace(
                    /\s+/g,
                    " "
                  )
            )
          );

        if (
          row.dish_category_rules.some(
            rule =>
              !serviceCategoryNames.has(
                rule.category_name
                  .toLowerCase()
                  .replace(
                    /\s+/g,
                    " "
                  )
              )
          )
        ) {
          throw Object.assign(
            new Error(
              "Package menu categories must match active categories configured for the Catering service."
            ),
            {
              statusCode: 400
            }
          );
        }
      } else {
        row.dish_category_rules =
          [];
      }

      const submittedDishes =
        Array.isArray(
          input.allowed_dishes
        )
          ? input.allowed_dishes
          : (
              input.allowed_dish_ids ||
              []
            ).map(
              dishId => ({
                dish_id:
                  dishId,
                is_available:
                  1,
                additional_price:
                  0
              })
            );

      const dishIds =
        submittedDishes
          .map(
            item =>
              Number(
                item.dish_id ||
                item.id
              )
          )
          .filter(Boolean);

      if (
        new Set(dishIds).size !==
        dishIds.length
      ) {
        throw Object.assign(
          new Error(
            "A Catering dish cannot be added to the package more than once."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        dishIds.length
      ) {
        const trustedDishes =
          await transactionQuery(
            connection,
            "SELECT id, dish_name, status FROM service_dishes WHERE service_id = ? AND id IN (?)",
            [
              service.id,
              dishIds
            ]
          );

        const trustedById =
          new Map(
            trustedDishes.map(
              dish => [
                Number(dish.id),
                dish
              ]
            )
          );

        row.allowed_dishes =
          submittedDishes.map(
            item => {
              const dish =
                trustedById.get(
                  Number(
                    item.dish_id ||
                    item.id
                  )
                );

              if (!dish) {
                throw Object.assign(
                  new Error(
                    "One or more package dishes do not belong to the selected Catering service."
                  ),
                  {
                    statusCode:
                      400
                  }
                );
              }

              const isAvailable =
                item.is_available ===
                  false ||
                String(
                  item.is_available
                ) === "0"
                  ? 0
                  : 1;

              if (
                isAvailable &&
                String(
                  dish.status
                ) !==
                "available"
              ) {
                throw Object.assign(
                  new Error(
                    `The Catering dish ‘${dish.dish_name}’ is inactive and cannot be newly selected.`
                  ),
                  {
                    statusCode:
                      400
                  }
                );
              }

              const additionalPrice =
                item.additional_price ===
                  "" ||
                item.additional_price ==
                  null
                  ? 0
                  : Number(
                      item.additional_price
                    );

              if (
                !Number.isFinite(
                  additionalPrice
                ) ||
                additionalPrice < 0
              ) {
                throw Object.assign(
                  new Error(
                    "Package dish additional prices must be zero or greater."
                  ),
                  {
                    statusCode:
                      400
                  }
                );
              }

              return {
                dish_id:
                  Number(
                    dish.id
                  ),
                is_available:
                  isAvailable,
                additional_price:
                  additionalPrice
              };
            }
          );
      } else {
        row.allowed_dishes =
          [];
      }

      row.allowed_dish_ids =
        row.allowed_dishes
          .filter(
            item =>
              item.is_available
          )
          .map(
            item =>
              item.dish_id
          );

      if (
        row.requires_catering_dish_selection
      ) {
        const requiredDishCount =
          Number(
            input.dishes_required
          );

        if (
          !Number.isInteger(
            requiredDishCount
          ) ||
          requiredDishCount <= 0
        ) {
          throw Object.assign(
            new Error(
              "Enter a positive whole number of required Catering dishes."
            ),
            {
              statusCode: 400
            }
          );
        }

        if (
          !row.allowed_dish_ids.length
        ) {
          throw Object.assign(
            new Error(
              "Select at least one available Catering dish for this package."
            ),
            {
              statusCode: 400
            }
          );
        }

        if (
          row.allowed_dish_ids.length <
          requiredDishCount
        ) {
          throw Object.assign(
            new Error(
              "Select enough available Catering dishes to satisfy the required dish count."
            ),
            {
              statusCode: 400
            }
          );
        }

        row.dishes_required =
          requiredDishCount;
      } else {
        row.dishes_required =
          input.dishes_required ==
            null ||
          input.dishes_required ===
            ""
            ? null
            : Number(
                input.dishes_required
              );
      }

      const styleIds = [
        ...new Set(
          (
            input.allowed_serving_style_ids ||
            []
          )
            .map(Number)
            .filter(Boolean)
        )
      ];

      if (
        styleIds.length
      ) {
        const validStyles =
          await transactionQuery(
            connection,
            "SELECT id FROM service_serving_styles WHERE service_id = ? AND status = 'active' AND id IN (?)",
            [
              service.id,
              styleIds
            ]
          );

        if (
          validStyles.length !==
          styleIds.length
        ) {
          throw Object.assign(
            new Error(
              "One or more serving styles do not belong to this Catering service or are inactive."
            ),
            {
              statusCode: 400
            }
          );
        }
      }

      row.allowed_serving_style_ids =
        styleIds;

      if (
        row.requires_serving_style_selection &&
        !row.allowed_serving_style_ids.length
      ) {
        throw Object.assign(
          new Error(
            "Select at least one active Catering serving style for this package."
          ),
          {
            statusCode: 400
          }
        );
      }
    } else {
      row.dish_rule_mode =
        "inherit";

      row.dish_category_rules =
        [];

      row.allowed_dishes =
        [];

      row.allowed_dish_ids =
        [];

      row.allowed_serving_style_ids =
        [];
    }

    if (
      isPhotographyService(
        service
      )
    ) {
      row.requires_coverage_type_selection =
        input.requires_coverage_type_selection
          ? 1
          : 0;

      row.requires_duration_selection =
        input.requires_duration_selection
          ? 1
          : 0;

      row.requires_deliverable_selection =
        input.requires_deliverable_selection
          ? 1
          : 0;

      row.min_allowed_hours =
        input.min_allowed_hours ===
          "" ||
        input.min_allowed_hours ==
          null
          ? null
          : Number(
              input.min_allowed_hours
            );

      row.max_allowed_hours =
        input.max_allowed_hours ===
          "" ||
        input.max_allowed_hours ==
          null
          ? null
          : Number(
              input.max_allowed_hours
            );

      row.default_included_hours =
        input.default_included_hours ===
          "" ||
        input.default_included_hours ==
          null
          ? null
          : Number(
              input.default_included_hours
            );

      row.deliverables_required =
        input.deliverables_required ===
          "" ||
        input.deliverables_required ==
          null
          ? null
          : Number(
              input.deliverables_required
            );

      if (
        [
          row.min_allowed_hours,
          row.max_allowed_hours,
          row.default_included_hours,
          row.deliverables_required
        ].some(
          value =>
            value !== null &&
            (
              !Number.isInteger(
                value
              ) ||
              value < 0
            )
        )
      ) {
        throw Object.assign(
          new Error(
            "Photography package limits must be non-negative whole numbers."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        row.min_allowed_hours !==
          null &&
        row.max_allowed_hours !==
          null &&
        row.min_allowed_hours >
          row.max_allowed_hours
      ) {
        throw Object.assign(
          new Error(
            "Minimum allowed coverage hours cannot exceed maximum."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        row.default_included_hours !==
          null &&
        (
          (
            row.min_allowed_hours !==
              null &&
            row.default_included_hours <
              row.min_allowed_hours
          ) ||
          (
            row.max_allowed_hours !==
              null &&
            row.default_included_hours >
              row.max_allowed_hours
          )
        )
      ) {
        throw Object.assign(
          new Error(
            "Default included hours must be within the allowed range."
          ),
          {
            statusCode: 400
          }
        );
      }

      const coverageIds = [
        ...new Set(
          (
            input.allowed_coverage_type_ids ||
            []
          )
            .map(Number)
            .filter(Boolean)
        )
      ];

      const deliverableRows =
        input.allowed_deliverables ||
        [];

      const deliverableIds = [
        ...new Set(
          deliverableRows
            .map(
              item =>
                Number(
                  item.id ||
                  item.deliverable_id
                )
            )
            .filter(Boolean)
        )
      ];

      if (
        coverageIds.length
      ) {
        const valid =
          await transactionQuery(
            connection,
            "SELECT id FROM service_coverage_types WHERE service_id = ? AND status = 'active' AND id IN (?)",
            [
              service.id,
              coverageIds
            ]
          );

        if (
          valid.length !==
          coverageIds.length
        ) {
          throw Object.assign(
            new Error(
              "One or more coverage types do not belong to this service or are inactive."
            ),
            {
              statusCode: 400
            }
          );
        }
      }

      if (
        deliverableIds.length
      ) {
        const valid =
          await transactionQuery(
            connection,
            "SELECT id FROM service_deliverables WHERE service_id = ? AND status = 'active' AND id IN (?)",
            [
              service.id,
              deliverableIds
            ]
          );

        if (
          valid.length !==
          deliverableIds.length
        ) {
          throw Object.assign(
            new Error(
              "One or more deliverables do not belong to this service or are inactive."
            ),
            {
              statusCode: 400
            }
          );
        }
      }

      row.allowed_coverage_type_ids =
        coverageIds;

      row.allowed_deliverables =
        deliverableRows
          .filter(
            item =>
              deliverableIds.includes(
                Number(
                  item.id ||
                  item.deliverable_id
                )
              )
          )
          .map(
            item => ({
              ...item,

              id:
                Number(
                  item.id ||
                  item.deliverable_id
                ),

              is_included:
                item.is_included ===
                  false ||
                String(
                  item.is_included
                ) === "0"
                  ? 0
                  : 1,

              is_optional_addon:
                item.is_optional_addon
                  ? 1
                  : 0,

              addon_price_override:
                item.addon_price_override ==
                  null ||
                item.addon_price_override ===
                  ""
                  ? null
                  : Number(
                      item.addon_price_override
                    )
            })
          );
    }

    validated.push(row);
  }

  return validated;
}

async function syncPackageCateringRelations(
  connection,
  packageId,
  services
) {
  for (
    const service
    of services || []
  ) {
    if (
      isCateringCategory(
        service.category ||
        service.service_category ||
        ""
      )
    ) {
      const packageServiceRows =
        await transactionQuery(
          connection,
          "SELECT id FROM package_services WHERE package_id = ? AND service_id = ? LIMIT 1",
          [
            packageId,
            service.service_id
          ]
        );

      const packageServiceId =
        Number(
          packageServiceRows[0]?.id
        );

      if (
        !packageServiceId
      ) {
        throw Object.assign(
          new Error(
            "The package Catering service could not be linked."
          ),
          {
            statusCode: 400
          }
        );
      }

      if (
        service.dish_rule_mode ===
          "override" &&
        service.dish_category_rules.length
      ) {
        await transactionQuery(
          connection,
          "INSERT INTO package_service_dish_category_rules (package_service_id, category_name, min_choices, max_choices, is_required, status, sort_order) VALUES ?",
          [
            service.dish_category_rules.map(
              rule => [
                packageServiceId,
                rule.category_name,
                rule.min_choices,
                rule.max_choices,
                rule.is_required,
                rule.status,
                rule.sort_order
              ]
            )
          ]
        );
      }

      if (
        service.allowed_dishes.length
      ) {
        await transactionQuery(
          connection,
          "INSERT INTO package_service_dishes (package_service_id, dish_id, is_available, additional_price) VALUES ?",
          [
            service.allowed_dishes.map(
              dish => [
                packageServiceId,
                dish.dish_id,
                dish.is_available,
                dish.additional_price
              ]
            )
          ]
        );
      }

      if (
        service.requires_serving_style_selection &&
        service.allowed_serving_style_ids.length
      ) {
        await transactionQuery(
          connection,
          "INSERT INTO package_service_serving_styles (package_id, service_id, serving_style_id) VALUES ?",
          [
            service.allowed_serving_style_ids.map(
              styleId => [
                packageId,
                service.service_id,
                styleId
              ]
            )
          ]
        );
      }

      continue;
    }

    const coverageIds =
      service.requires_coverage_type_selection
        ? (
            service.allowed_coverage_type_ids ||
            []
          )
        : [];

    if (
      coverageIds.length
    ) {
      await transactionQuery(
        connection,
        "INSERT INTO package_service_coverage_types (package_id, service_id, coverage_type_id, is_default) VALUES ?",
        [
          coverageIds.map(
            id => [
              packageId,
              service.service_id,
              id,
              Number(id) ===
              Number(
                service.default_coverage_type_id
              )
                ? 1
                : 0
            ]
          )
        ]
      );
    }

    const deliverables =
      service.requires_deliverable_selection
        ? (
            service.allowed_deliverables ||
            []
          )
        : [];

    if (
      deliverables.length
    ) {
      await transactionQuery(
        connection,
        "INSERT INTO package_service_deliverables (package_id, service_id, deliverable_id, is_included, is_optional_addon, addon_price_override, sort_order) VALUES ?",
        [
          deliverables.map(
            (item, index) => [
              packageId,
              service.service_id,
              item.id,
              item.is_included
                ? 1
                : 0,
              item.is_optional_addon
                ? 1
                : 0,
              item.addon_price_override,
              index
            ]
          )
        ]
      );
    }
  }
}

module.exports = {
  validatePackageInventoryRelations,
  validatePackageCateringRelations,
  syncPackageCateringRelations
};
