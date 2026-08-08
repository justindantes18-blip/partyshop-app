const {
  dbQuery
} = require(
  "../../database/query"
);

async function attachServiceChildren(
  rows
) {
  const services =
    rows.map(
      service => ({
        ...service,

        coverage_types: [],
        deliverables: [],
        serving_styles: [],
        dish_category_rules: [],
        dishes: [],
        option_groups: []
      })
    );

  const ids =
    services
      .map(
        service =>
          Number(service.id)
      )
      .filter(Boolean);

  if (!ids.length) {
    return services;
  }

  const [
    styles,
    categoryRules,
    dishes,
    coverageTypes,
    deliverables,
    optionGroups,
    options
  ] = await Promise.all([
    dbQuery(
      "SELECT * FROM service_serving_styles WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT id, service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM service_dish_category_rules WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT * FROM service_dishes WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT id, service_id, coverage_name, coverage_code, description, status, sort_order FROM service_coverage_types WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT id, service_id, deliverable_name, description, default_quantity, unit, is_included, is_optional_addon, addon_price, status, sort_order FROM service_deliverables WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT * FROM service_option_groups WHERE service_id IN (?) ORDER BY service_id, sort_order, id",
      [ids]
    ),

    dbQuery(
      "SELECT * FROM service_options WHERE service_id IN (?) ORDER BY service_id, group_id, sort_order, id",
      [ids]
    )
  ]);

  const byId =
    new Map(
      services.map(
        service => [
          Number(service.id),
          service
        ]
      )
    );

  for (
    const row
    of styles || []
  ) {
    byId
      .get(
        Number(
          row.service_id
        )
      )
      ?.serving_styles
      .push(row);
  }

  for (
    const row
    of categoryRules || []
  ) {
    byId
      .get(
        Number(
          row.service_id
        )
      )
      ?.dish_category_rules
      .push(row);
  }

  for (
    const row
    of dishes || []
  ) {
    byId
      .get(
        Number(
          row.service_id
        )
      )
      ?.dishes
      .push(row);
  }

  for (
    const row
    of coverageTypes || []
  ) {
    byId
      .get(
        Number(
          row.service_id
        )
      )
      ?.coverage_types
      .push(row);
  }

  for (
    const row
    of deliverables || []
  ) {
    byId
      .get(
        Number(
          row.service_id
        )
      )
      ?.deliverables
      .push(row);
  }

  for (
    const row
    of optionGroups || []
  ) {
    const service =
      byId.get(
        Number(
          row.service_id
        )
      );

    if (service) {
      service.option_groups.push({
        ...row,

        options:
          (options || [])
            .filter(
              option =>
                Number(
                  option.group_id
                ) ===
                Number(row.id)
            )
      });
    }
  }

  for (
    const service
    of services
  ) {
    service.active_dish_category_rules =
      service.dish_category_rules
        .filter(
          rule =>
            rule.status ===
            "active"
        );

    service.active_dishes =
      service.dishes
        .filter(
          dish =>
            dish.status ===
            "available"
        );

    service.active_serving_styles =
      service.serving_styles
        .filter(
          style =>
            style.status ===
            "active"
        );
  }

  return services;
}

function filterPublicServiceChildren(
  service
) {
  const activeOnly =
    rows =>
      (
        Array.isArray(rows)
          ? rows
          : []
      ).filter(
        row =>
          String(
            row?.status || ""
          ).toLowerCase() ===
          "active"
      );

  const availableDishes =
    (
      Array.isArray(
        service.dishes
      )
        ? service.dishes
        : []
    ).filter(
      dish =>
        String(
          dish?.status || ""
        ).toLowerCase() ===
        "available"
    );

  const servingStyles =
    activeOnly(
      service.serving_styles
    );

  const dishCategoryRules =
    activeOnly(
      service.dish_category_rules
    );

  return {
    ...service,

    serving_styles:
      servingStyles,

    dish_category_rules:
      dishCategoryRules,

    dishes:
      availableDishes,

    coverage_types:
      activeOnly(
        service.coverage_types
      ),

    deliverables:
      activeOnly(
        service.deliverables
      ),

    option_groups:
      activeOnly(
        service.option_groups
      ).map(
        group => ({
          ...group,

          options:
            activeOnly(
              group.options
            )
        })
      ),

    active_serving_styles:
      servingStyles,

    active_dish_category_rules:
      dishCategoryRules,

    active_dishes:
      availableDishes
  };
}

async function enrichPackageServiceRows(services, isAdmin = false) {
  const rows = services || [];
  const ids = [...new Set(rows.map(row => Number(row.service_id)).filter(Boolean))];
  if (!ids.length) return rows;
  const packageServiceIds = [...new Set(rows.map(row => Number(row.package_service_id)).filter(Boolean))];
  const [coverage, deliverables, optionGroups, options, serviceDetails, serviceRules, serviceDishes, serviceStyles, packageRules, packageDishes, packageStyles] = await Promise.all([
    dbQuery("SELECT psc.package_id, psc.service_id, psc.coverage_type_id, psc.is_default, ct.coverage_name, ct.status FROM package_service_coverage_types psc JOIN service_coverage_types ct ON ct.id = psc.coverage_type_id WHERE psc.service_id IN (?)", [ids]),
    dbQuery("SELECT psd.package_id, psd.service_id, psd.deliverable_id, psd.is_included, psd.is_optional_addon, psd.addon_price_override, d.deliverable_name, d.status FROM package_service_deliverables psd JOIN service_deliverables d ON d.id = psd.deliverable_id WHERE psd.service_id IN (?)", [ids]),
    dbQuery("SELECT * FROM service_option_groups WHERE service_id IN (?) AND status = 'active' ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT * FROM service_options WHERE service_id IN (?) AND status = 'active' ORDER BY service_id, group_id, sort_order, id", [ids]),
    dbQuery("SELECT id, min_coverage_hours, max_coverage_hours, personnel_count, max_audience FROM services WHERE id IN (?)", [ids]),
    dbQuery(`SELECT id, service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM service_dish_category_rules WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY service_id, sort_order, id`, [ids]),
    dbQuery(`SELECT id, service_id, dish_name, dish_category, description, image, status, sort_order FROM service_dishes WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'available'"} ORDER BY service_id, sort_order, id`, [ids]),
    dbQuery(`SELECT id, service_id, style_name, status, sort_order FROM service_serving_styles WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY service_id, sort_order, id`, [ids]),
    packageServiceIds.length ? dbQuery(`SELECT id, package_service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM package_service_dish_category_rules WHERE package_service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY package_service_id, sort_order, id`, [packageServiceIds]) : Promise.resolve([]),
    packageServiceIds.length ? dbQuery("SELECT psd.package_service_id, psd.dish_id, psd.is_available, psd.additional_price FROM package_service_dishes psd WHERE psd.package_service_id IN (?)", [packageServiceIds]) : Promise.resolve([]),
    dbQuery("SELECT package_id, service_id, serving_style_id FROM package_service_serving_styles WHERE service_id IN (?)", [ids])
  ]);
  return rows.map(row => {
    const details = (serviceDetails || []).find(item => Number(item.id) === Number(row.service_id)) || {};
    const groups = (optionGroups || []).filter(group => Number(group.service_id) === Number(row.service_id) && !["supported event types", "special program requests"].includes(String(group.group_name || "").trim().toLowerCase())).map(group => ({ ...group, options: (options || []).filter(option => Number(option.group_id) === Number(group.id)) }));
    const cateringRules = (serviceRules || []).filter(item => Number(item.service_id) === Number(row.service_id));
    const overrides = (packageRules || []).filter(item => Number(item.package_service_id) === Number(row.package_service_id));
    const dishRelations = (packageDishes || []).filter(item => Number(item.package_service_id) === Number(row.package_service_id));
    const dishes = (serviceDishes || []).filter(item => Number(item.service_id) === Number(row.service_id)).map(dish => {
      const relation = dishRelations.find(item => Number(item.dish_id) === Number(dish.id));
      return { ...dish, package_is_available: relation ? Boolean(relation.is_available) : false, additional_price: relation?.additional_price ?? 0 };
    });
    const servingStyles = (serviceStyles || []).filter(item => Number(item.service_id) === Number(row.service_id));
    const allowedServingStyleIds = (packageStyles || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => Number(item.serving_style_id));
    const effectiveRules = String(row.dish_rule_mode || "inherit") === "override" ? overrides : cateringRules;
    return { ...row, min_coverage_hours: details.min_coverage_hours, max_coverage_hours: details.max_coverage_hours, personnel_count: details.personnel_count, max_audience: details.max_audience, option_groups: groups, dish_rule_mode: String(row.dish_rule_mode || "inherit") === "override" ? "override" : "inherit", dish_category_rules: cateringRules, package_dish_category_rules: overrides, effective_dish_category_rules: effectiveRules, effective_dish_rule_source: String(row.dish_rule_mode || "inherit") === "override" ? "package" : "service", dishes, allowed_dishes: dishRelations, allowed_dish_ids: dishRelations.filter(item => Boolean(item.is_available)).map(item => Number(item.dish_id)), serving_styles: servingStyles, allowed_serving_style_ids: allowedServingStyleIds, allowed_coverage_type_ids: (coverage || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => Number(item.coverage_type_id)), allowed_coverage_types: (coverage || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => ({ id: item.coverage_type_id, coverage_name: item.coverage_name, is_default: Boolean(item.is_default), status: item.status })), allowed_deliverables: (deliverables || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => ({ id: item.deliverable_id, deliverable_name: item.deliverable_name, is_included: Boolean(item.is_included), is_optional_addon: Boolean(item.is_optional_addon), addon_price_override: item.addon_price_override, status: item.status })) };
  });
}

module.exports = {
  attachServiceChildren,
  filterPublicServiceChildren,
  enrichPackageServiceRows
};