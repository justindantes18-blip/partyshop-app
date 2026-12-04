const {
  dbQuery
} = require("../../database/query");

const {
  normalizeDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  isAvailableInventoryStatus
} = require("../../utils/inventory/inventory-status");

const {
  loadTrustedPackageComponents
} = require("../packages/package-component-loader");

const {
  buildTrustedBookingInventoryItems
} = require("./trusted-booking-inventory");

const {
  hasTrustedServiceTiming,
  BUSINESS_SERVICE_TEAM_CODES
} = require("../services/service-scheduling-configuration");

const {
  createTrustedManifestConsistencyEnvelope
} = require("./trusted-booking-manifest-consistency");

const {
  applyTrustedServiceOvertime,
  trustedServicePricingTotal
} = require("./service-overtime");

const BUSINESS_TEAM_CODES = new Set(BUSINESS_SERVICE_TEAM_CODES);

function bookingManifestError(message, code = "TRUSTED_BOOKING_MANIFEST_INVALID") {
  return Object.assign(new Error(message), { statusCode: 409, code });
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function uniqueIds(rows, selector) {
  return [...new Set((Array.isArray(rows) ? rows : [])
    .map(selector)
    .map(positiveInteger)
    .filter(Boolean))];
}

function createTrustedBookingManifestResolver({
  query = dbQuery,
  packageLoader = loadTrustedPackageComponents,
  inventoryResolver = buildTrustedBookingInventoryItems,
  validateStructuredServiceSelections,
  validateTrustedServiceAddons
} = {}) {
  if (
    typeof validateStructuredServiceSelections !== "function" ||
    typeof validateTrustedServiceAddons !== "function"
  ) {
    throw new Error("Trusted service validators are required by the Booking Manifest resolver.");
  }

  async function resolveServiceScheduling(services) {
    const serviceIds = uniqueIds(services, row => row?.service_id);
    if (!serviceIds.length) return { services: [], teams: [] };

    const rows = await query(
      `SELECT
         s.id AS service_id,
         s.status AS service_status,
         s.price AS service_base_price,
         s.overtime_rate AS trusted_overtime_rate,
         s.preparation_minutes,
         s.setup_minutes,
         sta.id AS service_team_assignment_id,
         sta.service_team_id,
         st.team_code,
         st.team_name,
         st.available_team_count,
         st.is_active AS service_team_is_active
       FROM services s
       LEFT JOIN service_team_assignments sta
         ON sta.service_id = s.id
        AND sta.is_active = 1
       LEFT JOIN service_teams st
         ON st.id = sta.service_team_id
       WHERE s.id IN (?)
       ORDER BY s.id, sta.id`,
      [serviceIds]
    );

    const factsByService = new Map();
    for (const row of rows) {
      const serviceId = positiveInteger(row.service_id);
      if (!serviceId) continue;
      if (factsByService.has(serviceId)) {
        throw bookingManifestError(
          `Service ${serviceId} has more than one active Service Team assignment.`,
          "SERVICE_TEAM_ASSIGNMENT_AMBIGUOUS"
        );
      }
      factsByService.set(serviceId, row);
    }

    const teams = new Map();
    const trustedServices = services.map(service => {
      const serviceId = positiveInteger(service?.service_id);
      const facts = factsByService.get(serviceId);
      const teamCode = String(facts?.team_code || "").trim().toUpperCase();
      const serviceTeamId = positiveInteger(facts?.service_team_id);
      const availableTeamCount = positiveInteger(facts?.available_team_count);
      if (!facts || !hasTrustedServiceTiming(facts)) {
        throw bookingManifestError(
          "We can't check this service's schedule yet. Please try again later or contact us.",
          "SERVICE_TEAM_TIMING_REQUIRED"
        );
      }
      if (
        !serviceTeamId ||
        !availableTeamCount ||
        Number(facts.service_team_is_active) !== 1 ||
        !BUSINESS_TEAM_CODES.has(teamCode)
      ) {
        throw bookingManifestError(
          "We can't check this service's schedule yet. Please try again later or contact us.",
          "SERVICE_TEAM_ASSIGNMENT_REQUIRED"
        );
      }

      if (!teams.has(serviceTeamId)) {
        teams.set(serviceTeamId, {
          service_team_id: serviceTeamId,
          team_code: teamCode,
          team_name: String(facts.team_name || "Service Team"),
          available_team_count: availableTeamCount,
          service_ids: []
        });
      }
      teams.get(serviceTeamId).service_ids.push(serviceId);

      return {
        ...service,
        trusted_price_metadata: {
          base_price: Math.max(0, Number(facts.service_base_price || 0)),
          additional_charge: Math.max(0, Number(service.additional_charge || 0)),
          package_included: service.source_type === "package_included",
          pricing_engine_total: service.source_type === "package_included"
            ? Math.max(0, Number(service.additional_charge || 0))
            : Math.max(0, Number(facts.service_base_price || 0)) +
              Math.max(0, Number(service.additional_charge || 0))
        },
        preparation_minutes: Number(facts.preparation_minutes),
        setup_minutes: Number(facts.setup_minutes),
        service_team_id: serviceTeamId,
        service_team_assignment_id: positiveInteger(facts.service_team_assignment_id),
        service_status: String(facts.service_status || "").toLowerCase(),
        trusted_overtime_rate: Math.max(0, Number(facts.trusted_overtime_rate || 0)),
        service_team_is_active: Number(facts.service_team_is_active),
        service_team_code: teamCode,
        service_team_name: String(facts.team_name || "Service Team")
      };
    });

    return {
      services: trustedServices,
      teams: [...teams.values()].map(team => ({
        ...team,
        service_ids: [...new Set(team.service_ids)]
      }))
    };
  }

  async function resolveOptionalPackageItems({
    packageId,
    packageComponents,
    bookingItems,
    eventAddons,
    selectedVariants,
    physicalReferenceSelections,
    uploadedReferences
  }) {
    if (!positiveInteger(packageId)) {
      return { bookingItems, eventAddons, selectedPackageItems: [] };
    }
    const packageRows = Array.isArray(packageComponents?.inventoryItems)
      ? packageComponents.inventoryItems
      : [];
    const packageInventoryIds = new Set(uniqueIds(packageRows, row => row.inventory_id));
    const submitted = [...bookingItems, ...eventAddons];
    const packageSelected = submitted.filter(item =>
      Number(item?.package_id || 0) === Number(packageId) ||
      positiveInteger(item?.package_item_id)
    );
    const standalone = submitted.filter(item => !packageSelected.includes(item));

    if (standalone.some(item => packageInventoryIds.has(Number(item?.inventory_id || 0)))) {
      throw Object.assign(
        new Error("A package item cannot also be submitted as a standalone booking item."),
        { statusCode: 400, code: "DUPLICATE_PACKAGE_ITEM" }
      );
    }

    const variantSelections = selectedVariants && typeof selectedVariants === "object"
      ? Object.values(selectedVariants)
      : [];
    const referenceSelections = Array.isArray(physicalReferenceSelections)
      ? physicalReferenceSelections
      : [];

    const resolvedRows = packageSelected.map(item => {
      const submittedRelationId = positiveInteger(item?.package_item_id);
      const matches = packageRows.filter(candidate =>
        submittedRelationId
          ? Number(candidate.package_item_id) === submittedRelationId
          : Number(candidate.inventory_id) === Number(item?.inventory_id)
      );
      if (matches.length !== 1) {
        throw Object.assign(
          new Error("The selected optional package item relation is unavailable or ambiguous."),
          { statusCode: 400, code: "PACKAGE_ITEM_RELATION_INVALID" }
        );
      }
      return { submitted: item, row: matches[0] };
    });

    const requestedVariantIds = uniqueIds(resolvedRows, entry => {
      const directId = positiveInteger(entry.submitted?.variant_id);
      if (directId) return directId;
      const match = variantSelections.find(selection =>
        (positiveInteger(selection?.package_item_id) &&
          Number(selection.package_item_id) === Number(entry.row.package_item_id)) ||
        Number(selection?.inventory_id || 0) === Number(entry.row.inventory_id)
      );
      return match?.variant_id;
    });
    const variantRows = requestedVariantIds.length
      ? await query(
          `SELECT id, inventory_id, color, size, quantity, price_adjustment, status
           FROM inventory_variants
           WHERE id IN (?)`,
          [requestedVariantIds]
        )
      : [];
    const variantsById = new Map(variantRows.map(row => [Number(row.id), row]));

    const selectedPackageItems = resolvedRows.map(({ submitted: item, row }) => {
      const itemType = String(row.item_type || "").toLowerCase();
      const trustedQuantity = Number(row.qty_needed);
      if (
        normalizeDatabaseFlag(row.is_included) === 1 ||
        normalizeDatabaseFlag(row.is_priced_addon) !== 1 ||
        !positiveInteger(row.inventory_id) ||
        !["for_rent", "event_addon", "for_sale"].includes(itemType) ||
        !isAvailableInventoryStatus(row.status) ||
        !Number.isInteger(trustedQuantity) ||
        trustedQuantity <= 0
      ) {
        throw Object.assign(
          new Error("The selected optional package item is unavailable."),
          { statusCode: 400, code: "PACKAGE_ITEM_RELATION_INVALID" }
        );
      }

      const variantSelection = variantSelections.find(selection =>
        (positiveInteger(selection?.package_item_id) &&
          Number(selection.package_item_id) === Number(row.package_item_id)) ||
        Number(selection?.inventory_id || 0) === Number(row.inventory_id)
      );
      const variantId = positiveInteger(item?.variant_id || variantSelection?.variant_id);
      const requiresVariant = normalizeDatabaseFlag(row.requires_variant_selection) === 1;
      if (requiresVariant && !variantId) {
        throw Object.assign(
          new Error(`${row.item_name || "The selected package item"} requires a variant selection.`),
          { statusCode: 400, code: "PACKAGE_ITEM_VARIANT_REQUIRED" }
        );
      }
      const variant = variantId ? variantsById.get(variantId) : null;
      if (
        variantId &&
        (
          !variant ||
          Number(variant.inventory_id) !== Number(row.inventory_id) ||
          !isAvailableInventoryStatus(variant.status) ||
          Number(variant.quantity || 0) < trustedQuantity
        )
      ) {
        throw Object.assign(
          new Error("The selected package item variant is unavailable."),
          { statusCode: 400, code: "PACKAGE_ITEM_VARIANT_INVALID" }
        );
      }

      const referenceSelection = referenceSelections.find(selection =>
        (positiveInteger(selection?.package_item_id) &&
          Number(selection.package_item_id) === Number(row.package_item_id)) ||
        Number(selection?.inventory_id || 0) === Number(row.inventory_id)
      );
      const referenceIndex = Number(referenceSelection?.reference_image_index);
      const trustedReference = Number.isInteger(referenceIndex) && referenceIndex >= 0
        ? uploadedReferences?.[referenceIndex]
        : null;
      if (
        normalizeDatabaseFlag(row.requires_reference_image) === 1 &&
        !String(trustedReference?.path || "").trim()
      ) {
        throw Object.assign(
          new Error(`${row.item_name || "The selected package item"} requires a reference image.`),
          { statusCode: 400, code: "PACKAGE_ITEM_REFERENCE_REQUIRED" }
        );
      }

      return {
        inventory_id: Number(row.inventory_id),
        package_item_id: Number(row.package_item_id),
        package_id: Number(packageId),
        qty: trustedQuantity,
        item_name: row.item_name || "Package item",
        item_type: itemType,
        inventory_status: String(row.status || ""),
        price: Math.max(0, Number(row.price || 0)),
        inventory_price: Math.max(0, Number(row.price || 0)),
        variant_id: variantId,
        variant_quantity: variant ? Number(variant.quantity || 0) : null,
        variant_price_adjustment: variant ? Number(variant.price_adjustment || 0) : null,
        variant_status: variant ? String(variant.status || "") : "",
        selected_color: variant?.color || "",
        selected_size: variant?.size || "",
        reference_images: trustedReference ? [{
          path: String(trustedReference.path),
          name: String(trustedReference.name || "Reference image")
        }] : [],
        source_type: "package_optional"
      };
    });

    const seenPackageItems = new Set();
    for (const item of selectedPackageItems) {
      if (seenPackageItems.has(item.package_item_id)) {
        throw Object.assign(
          new Error("An optional package item was selected more than once."),
          { statusCode: 400, code: "DUPLICATE_PACKAGE_ITEM" }
        );
      }
      seenPackageItems.add(item.package_item_id);
    }

    return {
      bookingItems: standalone.filter(item =>
        String(item?.item_type || "").toLowerCase() === "for_rent"
      ),
      eventAddons: standalone.filter(item =>
        String(item?.item_type || "").toLowerCase() !== "for_rent"
      ),
      selectedPackageItems
    };
  }

  return async function resolveTrustedBookingManifest({
    packageId = null,
    eventType = "",
    guestCount = null,
    uploadedReferences = [],
    structuredServices = [],
    serviceAddons = [],
    serviceAddonConfigurations = [],
    bookingItems = [],
    eventAddons = [],
    selectedVariants = {},
    physicalReferenceSelections = [],
    trustedCateringPax = null,
    eventDate = null,
    eventStartTime = null,
    eventEndDate = null,
    eventEndTime = null,
    previewMode = false,
    source = "customer"
  } = {}) {
    const normalizedPackageId = positiveInteger(packageId);
    const packageComponents = normalizedPackageId
      ? await packageLoader(normalizedPackageId, eventType)
      : null;
    const packageServiceRows = packageComponents?.services || [];
    const submittedPrimary = Array.isArray(structuredServices)
      ? structuredServices
      : [];
    const submittedPrimaryById = new Map();
    for (const selection of submittedPrimary) {
      const serviceId = positiveInteger(selection?.service_id);
      if (!serviceId || submittedPrimaryById.has(serviceId)) {
        throw Object.assign(
          new Error("One or more service selections are invalid or duplicated."),
          { statusCode: 400 }
        );
      }
      submittedPrimaryById.set(serviceId, selection);
    }

    let canonicalPrimary = submittedPrimary;
    if (normalizedPackageId) {
      const relationByService = new Map();
      for (const relation of packageServiceRows) {
        const serviceId = positiveInteger(relation?.service_id);
        if (!serviceId || relationByService.has(serviceId)) {
          throw bookingManifestError(
            "The selected Package has an invalid or duplicate Service relation.",
            "PACKAGE_SERVICE_RELATION_INVALID"
          );
        }
        relationByService.set(serviceId, relation);
        if (
          normalizeDatabaseFlag(relation.is_included) === 1 &&
          String(relation.status || "").toLowerCase() !== "active"
        ) {
          throw bookingManifestError(
            "An included Package Service is unavailable.",
            "PACKAGE_INCLUDED_SERVICE_UNAVAILABLE"
          );
        }
      }
      if ([...submittedPrimaryById.keys()].some(id => !relationByService.has(id))) {
        throw Object.assign(
          new Error("A selected service is not a valid service relation for this Package."),
          { statusCode: 400, code: "PACKAGE_SERVICE_RELATION_INVALID" }
        );
      }
      canonicalPrimary = packageServiceRows.flatMap(relation => {
        const serviceId = positiveInteger(relation.service_id);
        const submitted = submittedPrimaryById.get(serviceId);
        const included = normalizeDatabaseFlag(relation.is_included) === 1;
        if (!included && !submitted) return [];
        return [{ ...(submitted || {}), service_id: serviceId }];
      });
    }

    const primaryIds = new Set(uniqueIds(canonicalPrimary, row => row.service_id));
    const addonIds = uniqueIds(serviceAddons, row => row?.service_id || row?.inventory_id);
    if (addonIds.some(id => primaryIds.has(id))) {
      throw Object.assign(
        new Error("A service cannot be both a Package/primary service and a standalone add-on."),
        { statusCode: 400, code: "DUPLICATE_BOOKING_SERVICE" }
      );
    }

    const trustedStructuredSelections = await validateStructuredServiceSelections(
      canonicalPrimary,
      uploadedReferences,
      eventType,
      normalizedPackageId,
      guestCount,
      packageComponents,
      trustedCateringPax,
      { previewMode }
    );
    const trustedServiceAddons = await validateTrustedServiceAddons(serviceAddons, {
      configurations: serviceAddonConfigurations,
      eventType,
      guestCount,
      uploadedReferences,
      trustedCateringPax,
      previewMode
    });

    const relationByService = new Map(
      packageServiceRows.map(row => [Number(row.service_id), row])
    );
    const canonicalServices = [
      ...trustedStructuredSelections.services.map(service => {
        const relation = relationByService.get(Number(service.service_id));
        return {
          ...service,
          package_service_id: positiveInteger(relation?.package_service_id),
          qty: Math.max(1, Number(relation?.qty || service.qty || 1)),
          source_type: relation
            ? normalizeDatabaseFlag(relation.is_included) === 1
              ? "package_included"
              : "package_optional"
            : source === "ai" ? "ai_selected" : "standalone"
        };
      }),
      ...trustedServiceAddons.items.map(service => ({
        ...service,
        qty: 1,
        source_type: source === "ai" ? "ai_selected" : "standalone"
      }))
    ];

    const canonicalServiceIds = canonicalServices.map(service => Number(service.service_id));
    if (new Set(canonicalServiceIds).size !== canonicalServiceIds.length) {
      throw Object.assign(
        new Error("The resolved Booking contains a duplicate Service."),
        { statusCode: 400, code: "DUPLICATE_BOOKING_SERVICE" }
      );
    }

    const scheduled = await resolveServiceScheduling(canonicalServices);
    const pricedServices = eventDate && eventStartTime && eventEndTime
      ? applyTrustedServiceOvertime(scheduled.services, {
          eventDate,
          eventStartTime,
          eventEndDate,
          eventEndTime
        })
      : scheduled.services;
    const scheduledById = new Map(pricedServices.map(service => [Number(service.service_id), service]));
    const resolvedStructured = trustedStructuredSelections.services.map(service =>
      scheduledById.get(Number(service.service_id))
    );
    const resolvedAddons = trustedServiceAddons.items.map(service =>
      scheduledById.get(Number(service.service_id))
    );
    const trustedStructuredTotal = trustedServicePricingTotal(resolvedStructured);
    const trustedAddonTotal = trustedServicePricingTotal(resolvedAddons);

    const physicalInput = await resolveOptionalPackageItems({
      packageId: normalizedPackageId,
      packageComponents,
      bookingItems: Array.isArray(bookingItems) ? bookingItems : [],
      eventAddons: Array.isArray(eventAddons) ? eventAddons : [],
      selectedVariants,
      physicalReferenceSelections,
      uploadedReferences
    });
    const trustedInventory = await inventoryResolver({
      packageId: normalizedPackageId,
      bookingItems: physicalInput.bookingItems,
      eventAddons: physicalInput.eventAddons,
      packageComponents
    });
    for (const item of physicalInput.selectedPackageItems.filter(item =>
      ["for_rent", "event_addon"].includes(String(item.item_type || "").toLowerCase())
    )) {
      // Optional Package relations are priced add-ons. Keep them in the
      // trusted add-on collection so the existing pricing function includes
      // them once, while the rental engine still sees their trusted item type.
      trustedInventory.eventAddons.push(item);
    }

    const physicalItems = [
      ...trustedInventory.bookingItems,
      ...trustedInventory.eventAddons,
      ...physicalInput.selectedPackageItems.filter(item =>
        String(item.item_type || "").toLowerCase() === "for_sale"
      )
    ];
    const rentalItems = physicalItems.filter(item =>
      ["for_rent", "event_addon"].includes(String(item.item_type || "").toLowerCase())
    );
    const saleItems = physicalItems.filter(item =>
      String(item.item_type || "").toLowerCase() === "for_sale" &&
      String(item.source_type || "").toLowerCase() === "package_optional"
    );

    return Object.freeze({
      package: packageComponents?.package || null,
      services: pricedServices,
      rental_items: rentalItems,
      sale_items: saleItems,
      physical_items: physicalItems,
      customer_configuration: {
        services: pricedServices.map(service => ({
          service_id: service.service_id,
          source_type: service.source_type,
          configuration: service
        }))
      },
      service_teams: scheduled.teams,
      scheduling_metadata: {
        source: "current_trusted_service_configuration",
        scheduler_covered: pricedServices.length > 0
      },
      source_metadata: {
        source,
        package_id: normalizedPackageId,
        package_contents_source: normalizedPackageId ? "database" : null
      },
      consistency: createTrustedManifestConsistencyEnvelope({
        packageComponents,
        services: pricedServices,
        physicalItems
      }),
      pricing_components: {
        structured_service_total: trustedStructuredTotal,
        standalone_service_total: trustedAddonTotal,
        overtime_total: Number(pricedServices.reduce(
          (total, service) => total + Number(service.overtime_charge || 0),
          0
        ).toFixed(2))
      },
      trustedStructuredSelections: {
        services: resolvedStructured,
        total: trustedStructuredTotal
      },
      trustedServiceAddons: {
        items: resolvedAddons,
        total: trustedAddonTotal
      },
      trustedInventory,
      packageComponents
    });
  };
}

module.exports = {
  BUSINESS_TEAM_CODES,
  bookingManifestError,
  createTrustedBookingManifestResolver
};
