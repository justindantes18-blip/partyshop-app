const path = require("path");
const { evaluateServiceEventCompatibility } = require("./service-event-compatibility");
const { resolveCanonicalServiceDuration } = require("./canonical-service-duration");

function createStructuredServiceSelectionValidator({
  dbQuery,
  loadTrustedPackageComponents,
  resolveTrustedBookingGuestCount,
  normalizeDatabaseFlag,
  normalizeServiceCategory,
  isHostService,
  isPhotographyService,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isLightOperatorService,
  normalizeCheckoutEventTypeKey
}) {
    async function validateStructuredServiceSelections(selections, uploadedReferences = [], eventType = "", packageId = null, guestCount = null, packageComponents = null, trustedCateringPax = null, { previewMode = false } = {}) {
  const services = Array.isArray(selections) ? selections : [];
  const submittedServiceIds = services.map(service => Number(service?.service_id || 0));
  if (submittedServiceIds.some(serviceId => !Number.isInteger(serviceId) || serviceId <= 0)) {
    throw Object.assign(new Error("One or more service selections are invalid."), { statusCode: 400 });
  }
  if (new Set(submittedServiceIds).size !== submittedServiceIds.length) {
    throw Object.assign(new Error("A service was selected more than once."), { statusCode: 400 });
  }
  if (Number(packageId) > 0) {
    const packageRows = (packageComponents || await loadTrustedPackageComponents(packageId)).services;
    const requiredIds = packageRows
      .filter(row => normalizeDatabaseFlag(row.is_included) === 1)
      .map(row => Number(row.service_id));
    const submittedIds = new Set(services.map(row => Number(row.service_id)).filter(Boolean));
    if (requiredIds.some(serviceId => !submittedIds.has(serviceId))) throw Object.assign(new Error("Complete the required package service configuration before continuing."), { statusCode: 400 });
  }
  if (!services.length) return { services: [], total: 0 };
  const eventTypeRows = await dbQuery(
    `SELECT service_id, event_type
     FROM service_event_types
     WHERE service_id IN (?)
     ORDER BY service_id, event_type`,
    [submittedServiceIds]
  );
  const eventTypesByService = new Map();
  for (const row of eventTypeRows || []) {
    const serviceId = Number(row.service_id);
    if (!eventTypesByService.has(serviceId)) eventTypesByService.set(serviceId, []);
    eventTypesByService.get(serviceId).push(String(row.event_type || "").trim());
  }
  const trusted = [];
  let total = 0;
  for (const submitted of services) {
    const serviceRows = await dbQuery("SELECT * FROM services WHERE id = ? AND status = 'active' LIMIT 1", [Number(submitted.service_id)]);
    const service = serviceRows[0];
    const canonicalCategory = service ? normalizeServiceCategory(service.category) : "";
    const isHost = service && isHostService(service);
    const isPhotography = service && isPhotographyService(service);
    const isClown = service && isKidsEntertainmentService(service);
    const isSoundOperator = service && isSoundOperatorService(service);
    const isLightOperator = service && isLightOperatorService(service);
    const isOperator = isSoundOperator || isLightOperator;
    const isCatering = canonicalCategory === "Catering";
    if (!service || !["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Others"].includes(canonicalCategory)) throw Object.assign(new Error("The selected service is unavailable."), { statusCode: 400 });
    let packageService = null;
    if (Number(packageId) > 0) {
      const packageRows = await dbQuery("SELECT * FROM package_services WHERE package_id = ? AND service_id = ? LIMIT 1", [Number(packageId), service.id]);
      packageService = packageRows[0];
      if (!packageService) throw Object.assign(new Error("The selected service is not included in this package."), { statusCode: 400 });
    }
    const serviceLabel = canonicalCategory;
    const supportsOptionGroups = isHost || canonicalCategory === "Others";
    const groupRows = !supportsOptionGroups ? [] : (await dbQuery("SELECT * FROM service_option_groups WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id]))
      .filter(group => String(group.group_name || "").trim().toLowerCase() !== "special program requests");
    const optionRows = !supportsOptionGroups ? [] : await dbQuery("SELECT * FROM service_options WHERE service_id = ? AND status = 'active' ORDER BY group_id, sort_order, id", [service.id]);
    const supportedEventTypes = eventTypesByService.get(Number(service.id)) || [];
    const eventCompatibility = evaluateServiceEventCompatibility({ ...service, event_types: supportedEventTypes }, eventType);
    if ((!previewMode || String(eventType || "").trim()) && !eventCompatibility.supported) {
      throw Object.assign(new Error(eventCompatibility.message), { statusCode: 400 });
    }
    const consistencyConfiguration = {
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
        service_id: Number(service.id),
        applies_to_all_events: normalizeDatabaseFlag(service.applies_to_all_events),
        event_types: [...new Set(supportedEventTypes.map(value => String(value || "").trim()).filter(Boolean))].sort()
      },
      option_groups: [],
      option_groups_applicable: supportsOptionGroups,
      options: [],
      catering: null,
      photography: null
    };
    let addons = 0;
    let cateringSelection = null;
    if (isCatering) {
      const selectedCateringPax = Number(
        trustedCateringPax ??
        (packageService ? guestCount : submitted.catering_pax ?? submitted.guest_count)
      );
      await resolveTrustedBookingGuestCount({
        submittedGuestCount: selectedCateringPax,
        structuredServices: [{
          category: canonicalCategory,
          min_pax: service.min_pax,
          max_pax: service.max_pax,
          catering_pax: selectedCateringPax
        }]
      });
      const [allStyleRows, serviceRuleRows, dishRows, packageStyleRows, packageRuleRows] = await Promise.all([
        dbQuery("SELECT id, service_id, style_name, status FROM service_serving_styles WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id]),
        dbQuery("SELECT id, service_id, category_name, min_choices, max_choices, is_required, status FROM service_dish_category_rules WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id]),
        dbQuery("SELECT id, service_id, dish_name, dish_category, status FROM service_dishes WHERE service_id = ? AND status = 'available' ORDER BY sort_order, id", [service.id]),
        packageService
          ? dbQuery("SELECT package_id, service_id, serving_style_id FROM package_service_serving_styles WHERE package_id = ? AND service_id = ? ORDER BY serving_style_id", [Number(packageId), service.id])
          : Promise.resolve([]),
        packageService && String(packageService.dish_rule_mode || "inherit").toLowerCase() === "override"
          ? dbQuery("SELECT id, package_service_id, category_name, min_choices, max_choices, is_required, status FROM package_service_dish_category_rules WHERE package_service_id = ? AND status = 'active' ORDER BY sort_order, id", [Number(packageService.id)])
          : Promise.resolve([])
      ]);
      const allowedStyleIds = new Set(packageStyleRows.map(row => Number(row.serving_style_id)));
      if (
        packageService &&
        normalizeDatabaseFlag(packageService.requires_serving_style_selection) === 1 &&
        !packageStyleRows.length
      ) {
        throw Object.assign(
          new Error("The Package Catering serving styles are unavailable. Please ask staff to review this Package."),
          { statusCode: 409, code: "PACKAGE_CATERING_STYLES_UNAVAILABLE" }
        );
      }
      const styleRows = packageService && packageStyleRows.length
        ? allStyleRows.filter(row => allowedStyleIds.has(Number(row.id)))
        : allStyleRows;
      if (
        packageService &&
        String(packageService.dish_rule_mode || "inherit").toLowerCase() === "override" &&
        !packageRuleRows.length
      ) {
        throw Object.assign(
          new Error("The Package Catering menu rules are unavailable. Please ask staff to review this Package."),
          { statusCode: 409, code: "PACKAGE_CATERING_RULES_UNAVAILABLE" }
        );
      }
      const ruleRows = packageRuleRows.length ? packageRuleRows : serviceRuleRows;
      const submittedStyleId = Number(submitted.serving_style_id || 0);
      const trustedStyle = styleRows.find(row => Number(row.id) === submittedStyleId) || null;
      if (styleRows.length && !trustedStyle) throw Object.assign(new Error(submittedStyleId ? "The selected serving style is no longer available." : "Choose one Catering serving style."), { statusCode: 400 });
      if (!styleRows.length && submittedStyleId) throw Object.assign(new Error("The selected Catering serving style is unavailable."), { statusCode: 400 });

      const submittedDishGroups = Array.isArray(submitted.dish_groups) ? submitted.dish_groups : [];
      const submittedGroupsByCategory = new Map();
      for (const group of submittedDishGroups) {
        const categoryKey = String(group?.category_name || "").trim().toLowerCase();
        if (!categoryKey || submittedGroupsByCategory.has(categoryKey)) throw Object.assign(new Error("Duplicate or invalid Catering menu group."), { statusCode: 400 });
        submittedGroupsByCategory.set(categoryKey, group);
      }
      const trustedDishGroups = [];
      const trustedDishIds = new Set();
      const selectedPackageDishRows = [];
      for (const rule of ruleRows) {
        const categoryName = String(rule.category_name || "Other").trim();
        const categoryKey = categoryName.toLowerCase();
        const submittedGroup = submittedGroupsByCategory.get(categoryKey) || {};
        const ids = (Array.isArray(submittedGroup.dishes) ? submittedGroup.dishes : []).map(row => Number(row?.dish_id)).filter(Boolean);
        if (new Set(ids).size !== ids.length || ids.some(id => trustedDishIds.has(id))) throw Object.assign(new Error("Duplicate Catering dish selection."), { statusCode: 400 });
        const allowed = ids.map(id => dishRows.find(row => Number(row.id) === id && String(row.dish_category || "Other").trim().toLowerCase() === categoryKey)).filter(Boolean);
        if (allowed.length !== ids.length) throw Object.assign(new Error("One selected Catering dish does not belong to this service."), { statusCode: 400 });
        if (packageService && ids.length) {
          const packageDishRows = await dbQuery("SELECT dish_id, is_available, additional_price FROM package_service_dishes WHERE package_service_id = ? AND dish_id IN (?)", [Number(packageService.id), ids]);
          if (packageDishRows.length !== ids.length || packageDishRows.some(row => normalizeDatabaseFlag(row.is_available) !== 1)) throw Object.assign(new Error("One selected Catering dish is unavailable for this Package."), { statusCode: 400 });
          addons += packageDishRows.reduce((sum, row) => sum + Math.max(0, Number(row.additional_price || 0)), 0);
          selectedPackageDishRows.push(...packageDishRows.map(row => ({ ...row, package_service_id: Number(packageService.id) })));
        }
        const minimum = Math.max(0, Number(rule.min_choices || 0));
        const maximum = Math.max(minimum, Number(rule.max_choices ?? minimum));
        const isRequired = normalizeDatabaseFlag(rule.is_required) === 1;
        const requiredMinimum = isRequired ? Math.max(1, minimum) : ids.length ? minimum : 0;
        if (ids.length < requiredMinimum) {
          const exactRequired = isRequired && maximum === requiredMinimum;
          throw Object.assign(new Error(exactRequired
            ? `Choose ${requiredMinimum} ${categoryName} option${requiredMinimum === 1 ? "" : "s"} for ${service.service_name}.`
            : isRequired
              ? `Choose at least ${requiredMinimum} ${categoryName} option${requiredMinimum === 1 ? "" : "s"} for ${service.service_name}.`
              : `Choose at least ${minimum} ${categoryName} options or leave this group empty.`), { statusCode: 400 });
        }
        if (maximum > 0 && ids.length > maximum) throw Object.assign(new Error(`Choose no more than ${maximum} ${categoryName} option${maximum === 1 ? "" : "s"}.`), { statusCode: 400 });
        allowed.forEach(dish => trustedDishIds.add(Number(dish.id)));
        trustedDishGroups.push({ category_name: categoryName, min_choices: minimum, max_choices: maximum, dishes: allowed.map(dish => ({ dish_id: Number(dish.id), dish_name: dish.dish_name, dish_category: dish.dish_category || categoryName })) });
        submittedGroupsByCategory.delete(categoryKey);
      }
      if (submittedGroupsByCategory.size) throw Object.assign(new Error("One or more Catering menu groups are unavailable."), { statusCode: 400 });
      cateringSelection = {
        catering_pax: selectedCateringPax || null,
        serving_style_id: trustedStyle ? Number(trustedStyle.id) : null,
        serving_style_name: trustedStyle?.style_name || "",
        dish_groups: trustedDishGroups
      };
      consistencyConfiguration.catering = {
        serving_style: trustedStyle ? {
          id: Number(trustedStyle.id),
          service_id: Number(service.id),
          style_name: trustedStyle.style_name,
          status: trustedStyle.status
        } : null,
        package_serving_style: trustedStyle && packageService ? {
          package_id: Number(packageId),
          service_id: Number(service.id),
          serving_style_id: Number(trustedStyle.id)
        } : null,
        service_rules: packageRuleRows.length ? [] : ruleRows,
        package_rules: packageRuleRows,
        dishes: trustedDishGroups.flatMap(group => group.dishes).map(dish => {
          const row = dishRows.find(candidate => Number(candidate.id) === Number(dish.dish_id));
          return row || dish;
        }),
        package_dishes: selectedPackageDishRows
      };
    }
    const hostingStylesGroup = groupRows.find(group => String(group.group_name || "").trim().toLowerCase() === "hosting styles");
    const languagesGroup = groupRows.find(group => String(group.group_name || "").trim().toLowerCase() === "languages");
    if (isHost && (!hostingStylesGroup || !optionRows.some(option => Number(option.group_id) === Number(hostingStylesGroup.id) && String(option.option_name || "").trim()))) throw Object.assign(new Error("This Host / Emcee service has no active hosting styles available."), { statusCode: 400 });
    if (isHost && (!languagesGroup || !optionRows.some(option => Number(option.group_id) === Number(languagesGroup.id) && String(option.option_name || "").trim()))) throw Object.assign(new Error("This Host / Emcee service has no active languages available."), { statusCode: 400 });
    const submittedGroups = new Map();
    const submittedOptionIds = new Set();
    for (const group of supportsOptionGroups ? (Array.isArray(submitted.groups) ? submitted.groups : []) : []) {
      const groupId = Number(group.group_id);
      if (!groupId || submittedGroups.has(groupId)) throw Object.assign(new Error("Duplicate or invalid service option group."), { statusCode: 400 });
      const rawOptionIds = (group.selected_options || []).map(option => Number(option.option_id)).filter(Boolean);
      if (new Set(rawOptionIds).size !== rawOptionIds.length || rawOptionIds.some(optionId => submittedOptionIds.has(optionId))) throw Object.assign(new Error("Duplicate service option selection."), { statusCode: 400 });
      rawOptionIds.forEach(optionId => submittedOptionIds.add(optionId));
      submittedGroups.set(groupId, rawOptionIds);
    }
    if ([...submittedGroups.keys()].some(groupId => !groupRows.some(group => Number(group.id) === groupId))) throw Object.assign(new Error("One or more service option groups are invalid."), { statusCode: 400 });
    const trustedGroups = [];
    for (const group of groupRows) {
      const ids = submittedGroups.get(Number(group.id)) || [];
      const groupKey = String(group.group_name || "").trim().toLowerCase();
      if (groupKey === "supported event types") continue;
      if (groupKey === "hosting styles" && ids.length !== 1) throw Object.assign(new Error("Choose exactly one Hosting Style."), { statusCode: 400 });
      if (groupKey === "languages" && ids.length !== 1) throw Object.assign(new Error("Choose exactly one preferred language."), { statusCode: 400 });
      if (group.is_required && ids.length < Math.max(1, Number(group.min_selections || 1))) throw Object.assign(new Error(`Select the required ${group.group_name} option.`), { statusCode: 400 });
      if (group.max_selections != null && ids.length > Number(group.max_selections)) throw Object.assign(new Error(`${group.group_name} has too many selections.`), { statusCode: 400 });
      if (group.selection_mode === 'single' && ids.length > 1) throw Object.assign(new Error(`${group.group_name} allows one selection only.`), { statusCode: 400 });
      const selected = ids.map(id => optionRows.find(option => Number(option.id) === id && Number(option.group_id) === Number(group.id))).filter(Boolean);
      if (selected.length !== ids.length) throw Object.assign(new Error("One or more service options are invalid."), { statusCode: 400 });
      trustedGroups.push({ group_id: group.id, group_name: group.group_name, selection_mode: group.selection_mode, selected_options: selected.map(option => { const price = option.is_optional_addon && !option.is_included ? Number(option.addon_price || 0) : 0; addons += price; return { option_id: option.id, option_name: option.option_name, is_included: Boolean(option.is_included), is_optional_addon: Boolean(option.is_optional_addon), price }; }) });
    }
    const consistencyGroupIds = new Set(submittedGroups.keys());
    const isSemanticallyRequiredGroup = group => isHost && [
      "hosting styles",
      "languages"
    ].includes(String(group.group_name || "").trim().toLowerCase());
    consistencyConfiguration.option_groups = groupRows
      .filter(group => (
        normalizeDatabaseFlag(group.is_required) === 1 ||
        consistencyGroupIds.has(Number(group.id)) ||
        isSemanticallyRequiredGroup(group)
      ))
      .map(group => ({
      id: Number(group.id),
      service_id: Number(service.id),
      group_name: group.group_name,
      selection_mode: group.selection_mode,
      is_required: normalizeDatabaseFlag(group.is_required),
      min_selections: group.min_selections,
      max_selections: group.max_selections,
      status: group.status
      }));
    consistencyConfiguration.options = [...submittedOptionIds].map(optionId => {
      const option = optionRows.find(row => Number(row.id) === Number(optionId));
      return option ? {
        id: Number(option.id),
        service_id: Number(service.id),
        group_id: Number(option.group_id),
        option_name: option.option_name,
        is_included: normalizeDatabaseFlag(option.is_included),
        is_optional_addon: normalizeDatabaseFlag(option.is_optional_addon),
        addon_price: Number(option.addon_price || 0),
        status: option.status
      } : null;
    }).filter(Boolean);
    let operatorDetails = {};
    if (isOperator) {
      try {
        const storedSchema = typeof service.customer_options_schema === "string" ? JSON.parse(service.customer_options_schema || "{}") : service.customer_options_schema || {};
        operatorDetails = storedSchema[isSoundOperator ? "sound_operator" : "light_operator"] || {};
      } catch { operatorDetails = {}; }
    }
    const configuredDuration = isOperator ? Number(operatorDetails.duration || 0) || null : null;
    const hasConfiguredDuration = Number(service.min_coverage_hours || 0) > 0 || Number(service.max_coverage_hours || 0) > 0;
    const durationApplicable = !isCatering && (packageService
      ? Boolean(packageService.requires_duration_selection) || isHost || isClown || isOperator
      : isHost || isPhotography || isClown || isOperator || hasConfiguredDuration);
    const canonicalDuration = durationApplicable
      ? resolveCanonicalServiceDuration({ service, packageService, configuredDuration, isCatering })
      : null;
    if (durationApplicable && canonicalDuration == null) {
      throw Object.assign(new Error("The configured Service duration is invalid."), { statusCode: 409 });
    }
    let photographySelection = null;
    if (isPhotography) {
      const selectedCoverageId = Number(submitted.coverage_type_id || 0);
      const submittedOptionalIds = Array.isArray(submitted.optional_deliverables)
        ? submitted.optional_deliverables.map(row => Number(row?.deliverable_id)).filter(Boolean)
        : (submitted.deliverable_ids || []).map(Number).filter(Boolean);
      const selectedDeliverableIds = [...new Set(submittedOptionalIds)];
      if (selectedDeliverableIds.length !== submittedOptionalIds.length) throw Object.assign(new Error("Duplicate Photography & Video deliverable selection."), { statusCode: 400 });
      if (packageService) {
        const allowedCoverage = await dbQuery("SELECT psc.coverage_type_id, psc.package_id, psc.service_id, ct.coverage_name, ct.coverage_code, ct.status FROM package_service_coverage_types psc INNER JOIN service_coverage_types ct ON ct.id = psc.coverage_type_id WHERE psc.package_id = ? AND psc.service_id = ? AND ct.status = 'active'", [Number(packageId), service.id]);
        const allowedDeliverables = await dbQuery("SELECT psd.deliverable_id, psd.package_id, psd.service_id, psd.is_included, psd.is_optional_addon, psd.addon_price_override, d.deliverable_name, d.default_quantity, d.unit, d.status FROM package_service_deliverables psd INNER JOIN service_deliverables d ON d.id = psd.deliverable_id WHERE psd.package_id = ? AND psd.service_id = ? AND d.status = 'active'", [Number(packageId), service.id]);
        const coverage = allowedCoverage.find(row => Number(row.coverage_type_id) === selectedCoverageId) || null;
        const deliverableById = new Map(allowedDeliverables.map(row => [Number(row.deliverable_id), row]));
        if (packageService.requires_coverage_type_selection && !coverage) throw Object.assign(new Error("Choose an available Photography & Video coverage type."), { statusCode: 400 });
        if (selectedDeliverableIds.some(id => !deliverableById.has(id))) throw Object.assign(new Error("One or more Photography & Video deliverables are invalid."), { statusCode: 400 });
        const selectedIncludedCount = selectedDeliverableIds.filter(id => normalizeDatabaseFlag(deliverableById.get(id)?.is_included) === 1).length;
        if (packageService.requires_deliverable_selection && selectedIncludedCount !== Number(packageService.deliverables_required || 0)) throw Object.assign(new Error(`Choose exactly ${Number(packageService.deliverables_required || 0)} included Photography & Video deliverable(s). Optional add-ons may be selected separately.`), { statusCode: 400 });
        selectedDeliverableIds.forEach(id => { const row = deliverableById.get(id); if (row?.is_optional_addon) addons += Math.max(0, Number(row.addon_price_override || 0)); });
        photographySelection = { coverage_type_id: coverage ? Number(coverage.coverage_type_id) : null, coverage_name: coverage?.coverage_name || "", coverage_code: coverage?.coverage_code || "", included_deliverables: allowedDeliverables.filter(row => row.is_included).map(row => ({ deliverable_id: Number(row.deliverable_id), deliverable_name: row.deliverable_name, quantity: Number(row.default_quantity || 0) || null, unit: row.unit || "" })), optional_deliverables: selectedDeliverableIds.filter(id => deliverableById.get(id)?.is_optional_addon).map(id => ({ deliverable_id: id, deliverable_name: deliverableById.get(id).deliverable_name, price: Math.max(0, Number(deliverableById.get(id).addon_price_override || 0)) })), deliverable_ids: selectedDeliverableIds };
        consistencyConfiguration.photography = {
          package_id: Number(packageId),
          service_id: Number(service.id),
          coverage: coverage ? { ...coverage, package_id: Number(packageId), service_id: Number(service.id) } : null,
          deliverables: allowedDeliverables
            .filter(row => normalizeDatabaseFlag(row.is_included) === 1 || selectedDeliverableIds.includes(Number(row.deliverable_id)))
            .map(row => ({ ...row, package_id: Number(packageId), service_id: Number(service.id) }))
        };
      } else {
        const [coverageRows, deliverableRows] = await Promise.all([
          dbQuery("SELECT id, service_id, coverage_name, coverage_code, status FROM service_coverage_types WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id]),
          dbQuery("SELECT id, service_id, deliverable_name, default_quantity, unit, is_included, is_optional_addon, addon_price, status FROM service_deliverables WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id])
        ]);
        const coverage = coverageRows.find(row => Number(row.id) === selectedCoverageId) || null;
        if (coverageRows.length && !coverage) throw Object.assign(new Error("Choose one Photography & Video coverage type."), { statusCode: 400 });
        const optionalById = new Map(deliverableRows.filter(row => row.is_optional_addon && !row.is_included).map(row => [Number(row.id), row]));
        if (selectedDeliverableIds.some(id => !optionalById.has(id))) throw Object.assign(new Error("One or more Photography & Video deliverables are invalid."), { statusCode: 400 });
        selectedDeliverableIds.forEach(id => { addons += Math.max(0, Number(optionalById.get(id)?.addon_price || 0)); });
        photographySelection = { coverage_type_id: coverage ? Number(coverage.id) : null, coverage_name: coverage?.coverage_name || "", coverage_code: coverage?.coverage_code || "", included_deliverables: deliverableRows.filter(row => row.is_included).map(row => ({ deliverable_id: Number(row.id), deliverable_name: row.deliverable_name, quantity: Number(row.default_quantity || 0) || null, unit: row.unit || "" })), optional_deliverables: selectedDeliverableIds.map(id => ({ deliverable_id: id, deliverable_name: optionalById.get(id).deliverable_name, price: Math.max(0, Number(optionalById.get(id).addon_price || 0)) })), deliverable_ids: selectedDeliverableIds };
        consistencyConfiguration.photography = {
          package_id: null,
          service_id: Number(service.id),
          coverage: coverage || null,
          deliverables: deliverableRows.filter(row =>
            normalizeDatabaseFlag(row.is_included) === 1 || selectedDeliverableIds.includes(Number(row.id))
          )
        };
      }
    }
    const serviceTotal = (packageService && normalizeDatabaseFlag(packageService.is_included) === 1 ? 0 : Number(service.price || 0)) + addons;
    total += serviceTotal;
    const referencePool = Number.isInteger(Number(submitted.reference_image_index)) && uploadedReferences[Number(submitted.reference_image_index)]
      ? [uploadedReferences[Number(submitted.reference_image_index)]]
      : (services.length === 1 ? uploadedReferences : []);
    const validatedReferences = (Array.isArray(referencePool) ? referencePool : [])
      .map(image => {
        const referencePath = String(image?.path || "").trim();
        const referenceName = String(image?.name || path.basename(referencePath)).trim().replace(/[^a-zA-Z0-9 ._-]/g, "_").slice(0, 255);
        return { path: referencePath, name: referenceName };
      })
      .filter(image => (
        image.path.startsWith("/uploads/") ||
        (previewMode && image.path.startsWith("preview-evidence://"))
      ) && image.name);
    const requiresReference = normalizeDatabaseFlag(service.requires_reference_image) === 1
      || normalizeDatabaseFlag(packageService?.requires_reference_image) === 1;
    if (requiresReference && !validatedReferences.length) {
      throw Object.assign(new Error(`Upload the required reference image for ${service.service_name}.`), { statusCode: 400 });
    }
    const submittedRequest = isHost ? submitted.special_hosting_requests : isClown ? submitted.special_performance_requests || submitted.customer_notes : isSoundOperator ? submitted.special_sound_requests || submitted.customer_notes : isLightOperator ? submitted.special_lighting_requests || submitted.customer_notes : submitted.customer_notes;
    const specialRequest = String(submittedRequest || "").slice(0, 1000).trim();
    const customPreference = isHost || isCatering || isPhotography || canonicalCategory === "Others" ? String(submitted.custom_preference || "").slice(0, 500).trim() : "";
    let trustedServiceDetails = { personnel_count: service.personnel_count, max_audience: service.max_audience };
    if (isOperator) {
      const capabilities = operatorDetails.capabilities && typeof operatorDetails.capabilities === "object" ? operatorDetails.capabilities : {};
      const resolveChoice = (field, customField) => {
        const selected = String(operatorDetails[field] || "").trim();
        return ["custom", "Custom Scope"].includes(selected) ? String(operatorDetails[customField] || "").trim() : selected;
      };
      const resolveMulti = (field, customField) => {
        const values = Array.isArray(operatorDetails[field]) ? operatorDetails[field] : String(operatorDetails[field] || "").split(/\r?\n|,|;/);
        const customValue = String(operatorDetails[customField] || "").trim();
        return [...new Set(values.map(value => String(value || "").trim() === "custom" ? customValue : String(value || "").trim()).filter(Boolean))];
      };
      trustedServiceDetails = {
        operators_included: Number(operatorDetails.operators_included || service.personnel_count || 1),
        service_scope: resolveChoice("service_scope", "custom_scope"),
        capabilities,
        equipment_details: (isSoundOperator ? capabilities.sound_system_included : capabilities.lighting_equipment_included) ? String(operatorDetails.equipment_details || "").trim() : "",
        wired_microphones: isSoundOperator && capabilities.microphones_included ? Number(operatorDetails.wired_microphones || 0) : 0,
        wireless_microphones: isSoundOperator && capabilities.microphones_included ? Number(operatorDetails.wireless_microphones || 0) : 0,
        speaker_setup: isSoundOperator && capabilities.speaker_setup_included ? resolveChoice("speaker_setup", "custom_speaker_setup") : "",
        console_details: isLightOperator && capabilities.lighting_console_included ? resolveChoice("console_details", "custom_console_details") : "",
        stage_lighting_setup: isLightOperator && capabilities.stage_lighting_included ? resolveChoice("stage_lighting_setup", "custom_stage_lighting_setup") : "",
        power_requirement: resolveChoice("power_requirement", "custom_power_requirement"),
        minimum_setup_space: resolveChoice("minimum_setup_space", "custom_minimum_setup_space"),
        rigging_requirement: resolveChoice("rigging_requirement", "custom_rigging_requirement"),
        venue_requirements: resolveMulti("venue_requirements", "custom_venue_requirement"),
        technical_limitations: resolveMulti("technical_limitations", "custom_technical_limitation"),
        transportation_policy: resolveChoice("transportation_policy", "custom_transportation_policy"),
        configured_out_of_area_charge: Number(operatorDetails.out_of_area_charge || 0),
        configured_overtime_rate: Number(operatorDetails.overtime_rate || 0)
      };
    }
    trusted.push({ package_id: packageService ? Number(packageId) : null, service_id: service.id, service_name: service.service_name, category: serviceLabel, price_unit: service.price_unit || "per service", min_pax: Number(service.min_pax || 0) || null, max_pax: Number(service.max_pax || 0) || null, guest_count: isCatering ? Number(cateringSelection?.catering_pax || 0) || null : null, supported_event_types: isClown ? ["Birthday"] : isHost ? supportedEventTypes : [], duration_hours: canonicalDuration, ...(cateringSelection || {}), ...(photographySelection || {}), photography_selection: photographySelection, service_details: trustedServiceDetails, groups: trustedGroups, special_hosting_requests: isHost ? specialRequest : "", special_performance_requests: isClown ? specialRequest : "", special_sound_requests: isSoundOperator ? specialRequest : "", special_lighting_requests: isLightOperator ? specialRequest : "", custom_preference: customPreference, customer_notes: [specialRequest, customPreference ? `Custom preference: ${customPreference}` : ""].filter(Boolean).join("\n"), reference_images: validatedReferences, additional_charge: addons, consistency_configuration: consistencyConfiguration });
  }
  return { services: trusted, total };
}

 return {
    validateStructuredServiceSelections
  };
}

module.exports = {
  createStructuredServiceSelectionValidator
};
