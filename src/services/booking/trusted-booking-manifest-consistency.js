const crypto = require("crypto");

const { transactionQuery } = require("../../database/query");

const SERVICE_RELATION_FIELDS = Object.freeze([
  "package_service_id",
  "service_id",
  "qty",
  "is_included",
  "requires_reference_image",
  "requires_catering_dish_selection",
  "requires_serving_style_selection",
  "requires_coverage_type_selection",
  "requires_duration_selection",
  "requires_deliverable_selection",
  "deliverables_required",
  "dishes_required",
  "dish_rule_mode",
  "min_allowed_hours",
  "max_allowed_hours",
  "default_included_hours"
]);

const ITEM_RELATION_FIELDS = Object.freeze([
  "package_item_id",
  "inventory_id",
  "qty_needed",
  "is_included",
  "is_priced_addon",
  "requires_variant_selection",
  "requires_reference_image"
]);

function normalizedNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizedFlag(value) {
  return Number(value) === 1 ? 1 : 0;
}

function selectedFields(row, fields) {
  return Object.fromEntries(fields.map(field => {
    const value = row?.[field];
    if (field.startsWith("is_") || field.startsWith("requires_")) {
      return [field, normalizedFlag(value)];
    }
    if (["package_service_id", "service_id", "package_item_id", "inventory_id", "qty", "qty_needed", "item_price", "deliverables_required", "dishes_required", "min_allowed_hours", "max_allowed_hours", "default_included_hours"].includes(field)) {
      return [field, normalizedNumber(value)];
    }
    return [field, String(value || "").trim().toLowerCase()];
  }));
}

function text(value) {
  return String(value ?? "").trim();
}

function canonicalJson(value) {
  if (value == null || value === "") return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    const sort = input => Array.isArray(input)
      ? input.map(sort)
      : input && typeof input === "object"
        ? Object.fromEntries(Object.keys(input).sort().map(key => [key, sort(input[key])]))
        : input;
    return JSON.stringify(sort(parsed));
  } catch (_error) {
    return text(value);
  }
}

function normalizedConfigurationFacts(services = []) {
  const configurations = (services || []).map(service => {
    const config = service?.consistency_configuration || {};
    const catering = config.catering || {};
    const photography = config.photography || {};
    const normalizeRule = row => ({
      id: normalizedNumber(row.id),
      service_id: normalizedNumber(row.service_id),
      package_service_id: normalizedNumber(row.package_service_id),
      category_name: text(row.category_name).toLowerCase(),
      min_choices: normalizedNumber(row.min_choices),
      max_choices: normalizedNumber(row.max_choices),
      is_required: normalizedFlag(row.is_required),
      status: text(row.status).toLowerCase()
    });
    const packagePhoto = normalizedNumber(photography.package_id) > 0;
    return {
      service_id: normalizedNumber(service.service_id || service.id),
      service_facts: {
        service_name: text(config.service_facts?.service_name),
        category: text(config.service_facts?.category),
        price_unit: text(config.service_facts?.price_unit),
        min_pax: normalizedNumber(config.service_facts?.min_pax),
        max_pax: normalizedNumber(config.service_facts?.max_pax),
        min_coverage_hours: normalizedNumber(config.service_facts?.min_coverage_hours),
        max_coverage_hours: normalizedNumber(config.service_facts?.max_coverage_hours),
        overtime_rate: normalizedNumber(config.service_facts?.overtime_rate),
        personnel_count: normalizedNumber(config.service_facts?.personnel_count),
        max_audience: normalizedNumber(config.service_facts?.max_audience),
        requires_reference_image: normalizedFlag(config.service_facts?.requires_reference_image),
        customer_options_schema: canonicalJson(config.service_facts?.customer_options_schema)
      },
      event_compatibility: {
        applies_to_all_events: normalizedFlag(config.event_compatibility?.applies_to_all_events),
        event_types: [...new Set((config.event_compatibility?.event_types || []).map(text).filter(Boolean))].sort()
      },
      option_groups_applicable: config.option_groups_applicable === true,
      option_groups: (config.option_groups || []).map(row => ({
        id: normalizedNumber(row.id),
        service_id: normalizedNumber(row.service_id),
        group_name: text(row.group_name),
        selection_mode: text(row.selection_mode).toLowerCase(),
        is_required: normalizedFlag(row.is_required),
        min_selections: normalizedNumber(row.min_selections),
        max_selections: normalizedNumber(row.max_selections),
        status: text(row.status).toLowerCase()
      })).sort((left, right) => left.id - right.id),
      options: (config.options || []).map(row => ({
        id: normalizedNumber(row.id),
        service_id: normalizedNumber(row.service_id),
        group_id: normalizedNumber(row.group_id),
        option_name: text(row.option_name),
        is_included: normalizedFlag(row.is_included),
        is_optional_addon: normalizedFlag(row.is_optional_addon),
        addon_price: normalizedNumber(row.addon_price),
        status: text(row.status).toLowerCase()
      })).sort((left, right) => left.id - right.id),
      catering: config.catering ? {
        serving_style: catering.serving_style ? {
          id: normalizedNumber(catering.serving_style.id),
          service_id: normalizedNumber(catering.serving_style.service_id),
          style_name: text(catering.serving_style.style_name),
          status: text(catering.serving_style.status).toLowerCase()
        } : null,
        package_serving_style: catering.package_serving_style ? {
          package_id: normalizedNumber(catering.package_serving_style.package_id),
          service_id: normalizedNumber(catering.package_serving_style.service_id),
          serving_style_id: normalizedNumber(catering.package_serving_style.serving_style_id)
        } : null,
        service_rules: (catering.service_rules || []).map(normalizeRule).sort((left, right) => left.id - right.id),
        package_rules: (catering.package_rules || []).map(normalizeRule).sort((left, right) => left.id - right.id),
        dishes: (catering.dishes || []).map(row => ({
          id: normalizedNumber(row.id || row.dish_id),
          service_id: normalizedNumber(row.service_id || service.service_id),
          dish_name: text(row.dish_name),
          dish_category: text(row.dish_category).toLowerCase(),
          status: text(row.status || "available").toLowerCase()
        })).sort((left, right) => left.id - right.id),
        package_dishes: (catering.package_dishes || []).map(row => ({
          package_service_id: normalizedNumber(row.package_service_id),
          dish_id: normalizedNumber(row.dish_id),
          is_available: normalizedFlag(row.is_available),
          additional_price: normalizedNumber(row.additional_price)
        })).sort((left, right) => left.dish_id - right.dish_id)
      } : null,
      photography: config.photography ? {
        package_id: normalizedNumber(photography.package_id),
        service_id: normalizedNumber(photography.service_id || service.service_id),
        coverage: photography.coverage ? {
          id: normalizedNumber(photography.coverage.id || photography.coverage.coverage_type_id),
          package_id: packagePhoto ? normalizedNumber(photography.package_id) : null,
          service_id: normalizedNumber(photography.service_id || service.service_id),
          coverage_name: text(photography.coverage.coverage_name),
          coverage_code: text(photography.coverage.coverage_code),
          status: text(photography.coverage.status).toLowerCase()
        } : null,
        deliverables: (photography.deliverables || []).map(row => ({
          id: normalizedNumber(row.id || row.deliverable_id),
          package_id: packagePhoto ? normalizedNumber(photography.package_id) : null,
          service_id: normalizedNumber(photography.service_id || service.service_id),
          deliverable_name: text(row.deliverable_name),
          default_quantity: normalizedNumber(row.default_quantity),
          unit: text(row.unit),
          is_included: normalizedFlag(row.is_included),
          is_optional_addon: normalizedFlag(row.is_optional_addon),
          addon_price: normalizedNumber(packagePhoto ? row.addon_price_override : row.addon_price),
          status: text(row.status).toLowerCase()
        })).sort((left, right) => left.id - right.id)
      } : null
    };
  });
  return configurations.sort((left, right) => left.service_id - right.service_id);
}

function normalizeFacts({
  packageRow = null,
  services = [],
  packageServices = [],
  packageItems = [],
  physicalItems = [],
  variants = null
} = {}) {
  const variantRows = Array.isArray(variants)
    ? variants
    : (physicalItems || []).filter(row => normalizedNumber(row.variant_id));
  return {
    package: packageRow ? {
      id: normalizedNumber(packageRow.id),
      price: normalizedNumber(packageRow.price),
      status: String(packageRow.status || "").trim().toLowerCase(),
      event_type: text(packageRow.event_type),
      applies_to_all_events: normalizedFlag(packageRow.applies_to_all_events),
      event_types: [...new Set((packageRow.event_types || []).map(text).filter(Boolean))].sort()
    } : null,
    services: (services || []).map(row => ({
      service_id: normalizedNumber(row.service_id || row.id),
      status: String(row.service_status || row.status || "").trim().toLowerCase(),
      base_price: normalizedNumber(
        row.service_base_price ?? row.trusted_price_metadata?.base_price ?? row.price
      ),
      overtime_rate: normalizedNumber(row.trusted_overtime_rate ?? row.overtime_rate),
      preparation_minutes: normalizedNumber(row.preparation_minutes),
      setup_minutes: normalizedNumber(row.setup_minutes),
      service_team_assignment_id: normalizedNumber(row.service_team_assignment_id),
      service_team_id: normalizedNumber(row.service_team_id),
      team_code: String(row.team_code || row.service_team_code || "").trim().toUpperCase(),
      team_is_active: normalizedFlag(row.team_is_active ?? row.service_team_is_active)
    })).sort((left, right) => left.service_id - right.service_id),
    package_services: (packageServices || [])
      .map(row => selectedFields(row, SERVICE_RELATION_FIELDS))
      .sort((left, right) => left.package_service_id - right.package_service_id),
    package_items: (packageItems || [])
      .map(row => selectedFields(row, ITEM_RELATION_FIELDS))
      .sort((left, right) => left.package_item_id - right.package_item_id),
    inventory: [...new Map((physicalItems || []).map(row => [Number(row.inventory_id || row.id), {
      inventory_id: normalizedNumber(row.inventory_id || row.id),
      item_type: String(row.item_type || "").trim().toLowerCase(),
      status: String(row.inventory_status || row.status || "").trim().toLowerCase(),
      price: normalizedNumber(row.inventory_price ?? row.price)
    }])).values()].sort((left, right) => left.inventory_id - right.inventory_id),
    variants: [...new Map(variantRows.map(row => [Number(row.variant_id || row.id), {
      variant_id: normalizedNumber(row.variant_id || row.id),
      inventory_id: normalizedNumber(row.inventory_id),
      color: String(row.selected_color ?? row.color ?? "").trim(),
      size: String(row.selected_size ?? row.size ?? "").trim(),
      quantity: normalizedNumber(row.variant_quantity ?? row.quantity),
      price_adjustment: normalizedNumber(row.variant_price_adjustment ?? row.price_adjustment),
      status: String(row.variant_status ?? row.status ?? "").trim().toLowerCase()
    }])).values()].sort((left, right) => left.variant_id - right.variant_id),
    structured_configuration: normalizedConfigurationFacts(services)
  };
}

function factsFingerprint(facts) {
  return crypto.createHash("sha256").update(JSON.stringify(facts)).digest("hex");
}

function createTrustedManifestConsistencyEnvelope({
  packageComponents = null,
  services = [],
  physicalItems = []
} = {}) {
  const facts = normalizeFacts({
    packageRow: packageComponents?.package || null,
    services,
    packageServices: packageComponents?.services || [],
    packageItems: packageComponents?.inventoryItems || [],
    physicalItems
  });
  return Object.freeze({ facts, fingerprint: factsFingerprint(facts) });
}

function manifestChangedError() {
  return Object.assign(
    new Error("Package or Service configuration changed while checkout was being prepared. Please review your booking."),
    { statusCode: 409, code: "BOOKING_MANIFEST_CHANGED" }
  );
}

async function verifyTrustedBookingManifestInTransaction(
  connection,
  manifest,
  query = transactionQuery,
  {
    lockRows = true,
    additionalInventoryIds = [],
    additionalVariantIds = []
  } = {}
) {
  const expected = manifest?.consistency;
  if (!expected?.facts || !expected.fingerprint) throw manifestChangedError();

  const expectedFacts = expected.facts;
  const packageId = Number(expectedFacts.package?.id || 0);
  const serviceIds = expectedFacts.services.map(row => Number(row.service_id)).filter(Boolean).sort((a, b) => a - b);
  const inventoryIds = expectedFacts.inventory.map(row => Number(row.inventory_id)).filter(Boolean).sort((a, b) => a - b);
  const variantIds = (expectedFacts.variants || []).map(row => Number(row.variant_id)).filter(Boolean).sort((a, b) => a - b);
  const lockedInventoryIds = [...new Set([
    ...inventoryIds,
    ...(additionalInventoryIds || []).map(Number).filter(Number.isInteger).filter(id => id > 0)
  ])].sort((a, b) => a - b);
  const lockedVariantIds = [...new Set([
    ...variantIds,
    ...(additionalVariantIds || []).map(Number).filter(Number.isInteger).filter(id => id > 0)
  ])].sort((a, b) => a - b);
  const expectedConfigurations = expectedFacts.structured_configuration || [];

  const lockClause = lockRows ? " FOR UPDATE" : "";
  const packageRows = packageId
    ? await query(connection, `SELECT id, price, status, event_type, applies_to_all_events FROM packages WHERE id = ? LIMIT 1${lockClause}`, [packageId])
    : [];
  const packageEventTypes = packageId
    ? await query(
        connection,
        `SELECT event_type FROM package_event_types WHERE package_id = ? ORDER BY event_type${lockClause}`,
        [packageId]
      )
    : [];
  const packageServices = packageId
    ? await query(
        connection,
        `SELECT id AS package_service_id, service_id, qty, is_included,
                requires_reference_image, requires_catering_dish_selection,
                requires_serving_style_selection, requires_coverage_type_selection,
                requires_duration_selection, requires_deliverable_selection,
                deliverables_required, dishes_required, dish_rule_mode,
                min_allowed_hours, max_allowed_hours, default_included_hours
         FROM package_services
         WHERE package_id = ?
         ORDER BY id${lockClause}`,
        [packageId]
      )
    : [];
  const packageItems = packageId
    ? await query(
        connection,
        `SELECT id AS package_item_id, inventory_id, qty_needed,
                is_included, is_priced_addon,
                requires_variant_selection, requires_reference_image
         FROM package_items
         WHERE package_id = ?
         ORDER BY id${lockClause}`,
        [packageId]
      )
    : [];
  const services = serviceIds.length
    ? await query(
        connection,
        `SELECT s.id AS service_id, s.status AS service_status,
                s.service_name, s.category, s.price_unit,
                s.min_pax, s.max_pax, s.min_coverage_hours, s.max_coverage_hours,
                s.overtime_rate,
                s.personnel_count, s.max_audience, s.requires_reference_image,
                s.customer_options_schema,
                s.price AS service_base_price, s.preparation_minutes, s.setup_minutes,
                s.applies_to_all_events
         FROM services s
         WHERE s.id IN (?)
         ORDER BY s.id${lockClause}`,
        [serviceIds]
      )
    : [];
  const serviceEventTypes = serviceIds.length
    ? await query(
        connection,
        `SELECT service_id, event_type
         FROM service_event_types
         WHERE service_id IN (?)
         ORDER BY service_id, event_type${lockClause}`,
        [serviceIds]
      )
    : [];
  const optionServiceIds = expectedConfigurations
    .filter(row => row.option_groups_applicable)
    .map(row => Number(row.service_id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const optionIds = expectedConfigurations
    .flatMap(row => row.options.map(option => Number(option.id)))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const optionGroupIds = expectedConfigurations
    .flatMap(row => row.option_groups.map(group => Number(group.id)))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const hostOptionServiceIds = expectedConfigurations
    .filter(row => {
      const category = text(row.service_facts?.category).toLowerCase();
      return category.includes("host") || category.includes("emcee");
    })
    .map(row => Number(row.service_id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const cateringServiceIds = expectedConfigurations
    .filter(row => row.catering && !row.catering.package_rules.length)
    .map(row => Number(row.service_id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const packageRuleServiceIds = expectedConfigurations
    .flatMap(row => row.catering?.package_rules || [])
    .map(row => Number(row.package_service_id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const servingStyleIds = expectedConfigurations
    .map(row => Number(row.catering?.serving_style?.id || 0))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const dishIds = expectedConfigurations
    .flatMap(row => row.catering?.dishes || [])
    .map(row => Number(row.id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const packageDishPairs = expectedConfigurations
    .flatMap(row => row.catering?.package_dishes || []);
  const packageServingStyles = expectedConfigurations
    .map(row => row.catering?.package_serving_style)
    .filter(Boolean);
  const standaloneCoverageIds = expectedConfigurations
    .filter(row => row.photography && !Number(row.photography.package_id))
    .map(row => Number(row.photography.coverage?.id || 0))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const packageCoverageIds = expectedConfigurations
    .filter(row => Number(row.photography?.package_id) > 0)
    .map(row => Number(row.photography.coverage?.id || 0))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const standaloneDeliverableIds = expectedConfigurations
    .filter(row => row.photography && !Number(row.photography.package_id))
    .flatMap(row => row.photography.deliverables.map(item => Number(item.id)))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const packageDeliverableIds = expectedConfigurations
    .filter(row => Number(row.photography?.package_id) > 0)
    .flatMap(row => row.photography.deliverables.map(item => Number(item.id)))
    .filter(Boolean)
    .sort((a, b) => a - b);

  const optionGroups = optionServiceIds.length
    ? await query(
        connection,
        `SELECT id, service_id, group_name, selection_mode, is_required, min_selections, max_selections, status
         FROM service_option_groups
         WHERE service_id IN (?)
           AND status = 'active'
           AND LOWER(TRIM(group_name)) <> 'special program requests'
           AND (
             is_required = 1
             ${optionGroupIds.length ? "OR id IN (?)" : ""}
             ${hostOptionServiceIds.length ? "OR (service_id IN (?) AND LOWER(TRIM(group_name)) IN ('hosting styles', 'languages'))" : ""}
           )
         ORDER BY id${lockClause}`,
        [
          optionServiceIds,
          ...(optionGroupIds.length ? [optionGroupIds] : []),
          ...(hostOptionServiceIds.length ? [hostOptionServiceIds] : [])
        ]
      )
    : [];
  const options = optionIds.length
    ? await query(connection, `SELECT id, service_id, group_id, option_name, is_included, is_optional_addon, addon_price, status FROM service_options WHERE id IN (?) ORDER BY id${lockClause}`, [optionIds])
    : [];
  const servingStyles = servingStyleIds.length
    ? await query(connection, `SELECT id, service_id, style_name, status FROM service_serving_styles WHERE id IN (?) ORDER BY id${lockClause}`, [servingStyleIds])
    : [];
  const packageServingStyleRows = packageServingStyles.length
    ? await query(connection, `SELECT package_id, service_id, serving_style_id FROM package_service_serving_styles WHERE package_id = ? AND service_id IN (?) AND serving_style_id IN (?) ORDER BY service_id, serving_style_id${lockClause}`, [packageId, packageServingStyles.map(row => Number(row.service_id)).sort((a, b) => a - b), packageServingStyles.map(row => Number(row.serving_style_id)).sort((a, b) => a - b)])
    : [];
  const serviceRules = cateringServiceIds.length
    ? await query(connection, `SELECT id, service_id, category_name, min_choices, max_choices, is_required, status FROM service_dish_category_rules WHERE service_id IN (?) AND status = 'active' ORDER BY id${lockClause}`, [cateringServiceIds])
    : [];
  const packageRules = packageRuleServiceIds.length
    ? await query(connection, `SELECT id, package_service_id, category_name, min_choices, max_choices, is_required, status FROM package_service_dish_category_rules WHERE package_service_id IN (?) AND status = 'active' ORDER BY id${lockClause}`, [packageRuleServiceIds])
    : [];
  const dishes = dishIds.length
    ? await query(connection, `SELECT id, service_id, dish_name, dish_category, status FROM service_dishes WHERE id IN (?) ORDER BY id${lockClause}`, [dishIds])
    : [];
  const packageDishes = packageDishPairs.length
    ? await query(connection, `SELECT package_service_id, dish_id, is_available, additional_price FROM package_service_dishes WHERE package_service_id IN (?) AND dish_id IN (?) ORDER BY package_service_id, dish_id${lockClause}`, [[...new Set(packageDishPairs.map(row => Number(row.package_service_id)))].sort((a, b) => a - b), [...new Set(packageDishPairs.map(row => Number(row.dish_id)))].sort((a, b) => a - b)])
    : [];
  const standaloneCoverage = standaloneCoverageIds.length
    ? await query(connection, `SELECT id, service_id, coverage_name, coverage_code, status FROM service_coverage_types WHERE id IN (?) ORDER BY id${lockClause}`, [standaloneCoverageIds])
    : [];
  const packageCoverage = packageCoverageIds.length
    ? await query(connection, `SELECT ct.id, psc.package_id, psc.service_id, ct.coverage_name, ct.coverage_code, ct.status FROM package_service_coverage_types psc INNER JOIN service_coverage_types ct ON ct.id = psc.coverage_type_id WHERE psc.package_id = ? AND psc.coverage_type_id IN (?) ORDER BY psc.service_id, psc.coverage_type_id${lockClause}`, [packageId, packageCoverageIds])
    : [];
  const standaloneDeliverables = standaloneDeliverableIds.length
    ? await query(connection, `SELECT id, service_id, deliverable_name, default_quantity, unit, is_included, is_optional_addon, addon_price, status FROM service_deliverables WHERE id IN (?) ORDER BY id${lockClause}`, [standaloneDeliverableIds])
    : [];
  const packageDeliverables = packageDeliverableIds.length
    ? await query(connection, `SELECT d.id, psd.package_id, psd.service_id, d.deliverable_name, d.default_quantity, d.unit, psd.is_included, psd.is_optional_addon, psd.addon_price_override, d.status FROM package_service_deliverables psd INNER JOIN service_deliverables d ON d.id = psd.deliverable_id WHERE psd.package_id = ? AND psd.deliverable_id IN (?) ORDER BY psd.service_id, psd.deliverable_id${lockClause}`, [packageId, packageDeliverableIds])
    : [];
  const serviceTeamAssignments = serviceIds.length
    ? await query(
        connection,
        `SELECT id AS service_team_assignment_id, service_id, service_team_id
         FROM service_team_assignments
         WHERE service_id IN (?) AND is_active = 1
         ORDER BY service_id ASC, id ASC${lockClause}`,
        [serviceIds]
      )
    : [];
  const serviceTeamIds = [...new Set(serviceTeamAssignments
    .map(row => Number(row.service_team_id))
    .filter(Boolean))]
    .sort((a, b) => a - b);
  const serviceTeams = serviceTeamIds.length
    ? await query(
        connection,
        `SELECT id, team_code, is_active AS team_is_active
         FROM service_teams
         WHERE id IN (?)
         ORDER BY id ASC${lockClause}`,
        [serviceTeamIds]
      )
    : [];
  const serviceTeamsById = new Map(serviceTeams.map(row => [Number(row.id), row]));
  const inventory = lockedInventoryIds.length
    ? await query(
        connection,
        `SELECT id AS inventory_id, item_type, status, price
         FROM inventory
         WHERE id IN (?)
         ORDER BY id${lockClause}`,
        [lockedInventoryIds]
      )
    : [];
  const variants = lockedVariantIds.length
    ? await query(
        connection,
        `SELECT id AS variant_id, inventory_id, color, size, quantity, price_adjustment, status
         FROM inventory_variants
         WHERE id IN (?)
         ORDER BY id${lockClause}`,
        [lockedVariantIds]
      )
    : [];

  const servicesWithTeams = services.flatMap(service => {
    const assignments = serviceTeamAssignments.filter(row =>
      Number(row.service_id) === Number(service.service_id)
    );
    if (!assignments.length) return [{ ...service }];
    return assignments.map(assignment => ({
      ...service,
      ...assignment,
      ...(serviceTeamsById.get(Number(assignment.service_team_id)) || {})
    }));
  });
  const actualServices = servicesWithTeams.map(service => {
    const serviceId = Number(service.service_id);
    const expectedConfiguration = expectedConfigurations.find(row => Number(row.service_id) === serviceId) || {};
    const expectedCatering = expectedConfiguration.catering || null;
    const expectedPhotography = expectedConfiguration.photography || null;
    const packageServiceIds = new Set((expectedCatering?.package_rules || []).map(row => Number(row.package_service_id)));
    const selectedPackageDishKeys = new Set((expectedCatering?.package_dishes || []).map(row => `${Number(row.package_service_id)}:${Number(row.dish_id)}`));
    const photoIsPackage = Number(expectedPhotography?.package_id) > 0;
    return {
      ...service,
      consistency_configuration: {
        service_facts: {
          service_name: service.service_name,
          category: service.category,
          price_unit: service.price_unit,
          min_pax: service.min_pax,
          max_pax: service.max_pax,
          min_coverage_hours: service.min_coverage_hours,
          max_coverage_hours: service.max_coverage_hours,
          overtime_rate: service.overtime_rate,
          personnel_count: service.personnel_count,
          max_audience: service.max_audience,
          requires_reference_image: service.requires_reference_image,
          customer_options_schema: service.customer_options_schema
        },
        event_compatibility: {
          service_id: serviceId,
          applies_to_all_events: service.applies_to_all_events,
          event_types: serviceEventTypes
            .filter(row => Number(row.service_id) === serviceId)
            .map(row => row.event_type)
        },
        option_groups_applicable: expectedConfiguration.option_groups_applicable === true,
        option_groups: optionGroups.filter(row => Number(row.service_id) === serviceId),
        options: options.filter(row => Number(row.service_id) === serviceId),
        catering: expectedCatering ? {
          serving_style: servingStyles.find(row => Number(row.id) === Number(expectedCatering.serving_style?.id)) || null,
          package_serving_style: packageServingStyleRows.find(row =>
            Number(row.service_id) === serviceId &&
            Number(row.serving_style_id) === Number(expectedCatering.package_serving_style?.serving_style_id)
          ) || null,
          service_rules: serviceRules.filter(row => Number(row.service_id) === serviceId),
          package_rules: packageRules.filter(row => packageServiceIds.has(Number(row.package_service_id))),
          dishes: dishes.filter(row => Number(row.service_id) === serviceId),
          package_dishes: packageDishes.filter(row => selectedPackageDishKeys.has(`${Number(row.package_service_id)}:${Number(row.dish_id)}`))
        } : null,
        photography: expectedPhotography ? {
          package_id: expectedPhotography.package_id,
          service_id: serviceId,
          coverage: (photoIsPackage ? packageCoverage : standaloneCoverage)
            .find(row => Number(row.id) === Number(expectedPhotography.coverage?.id)) || null,
          deliverables: (photoIsPackage ? packageDeliverables : standaloneDeliverables)
            .filter(row => Number(row.service_id) === serviceId)
        } : null
      }
    };
  });
  const actualPackage = packageRows[0]
    ? { ...packageRows[0], event_types: packageEventTypes.map(row => row.event_type) }
    : null;
  const actualFacts = normalizeFacts({
    packageRow: actualPackage,
    services: actualServices,
    packageServices,
    packageItems,
    physicalItems: inventory.filter(row => inventoryIds.includes(Number(row.inventory_id))),
    variants: variants.filter(row => variantIds.includes(Number(row.variant_id)))
  });
  if (factsFingerprint(actualFacts) !== expected.fingerprint) {
    throw manifestChangedError();
  }
  return true;
}

module.exports = {
  SERVICE_RELATION_FIELDS,
  ITEM_RELATION_FIELDS,
  normalizeFacts,
  factsFingerprint,
  createTrustedManifestConsistencyEnvelope,
  verifyTrustedBookingManifestInTransaction,
  manifestChangedError
};
