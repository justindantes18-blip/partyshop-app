const express = require("express");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  secureImageUploadFields,
  serviceRequestUploadPaths,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  normalizeStrictDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  normalizeServiceCategory,
  isPhotographyService,
  isCateringCategory,
  isGenericStructuredService
} = require("../../utils/shared/service-category");

const {
  cleanCustomerOptionsSchema
} = require("../../services/services/service-customer-options-schema");

const {
  cleanServiceStructuredOptionGroups,
  cleanStructuredDetails,
  validateStructuredOptionGroups,
  syncServiceOptionGroups
} = require("../../services/services/service-structured-options");

const {
  cleanServingStyles,
  cleanServiceDishes,
  cleanDishCategoryRules,
  validateServiceDishImageMapping,
  validateCateringServicePayload,
  cleanCateringInclusions
} = require("../../services/services/service-catering-input");

const {
  cleanPhotographyPayload,
  validatePhotographyPayload,
  cleanPhotographyChildren,
  syncServicePhotographyChildren
} = require("../../services/services/service-photography-input");

const {
  syncServiceCateringChildren
} = require("../../services/services/service-catering-sync");

const {
  catalogServiceMutationLockName,
  lockAffectedPackageCatalogForServiceMutation
} = require("../../services/services/service-catalog-locks");

const {
  attachServiceChildren
} = require("../../services/services/service-catalog-enrichment");

const {
  normalizeServiceEventSelection,
  attachServiceEventTypes
} = require("../../services/services/service-event-compatibility");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  attachServiceSchedulingConfiguration,
  canManageServiceScheduling,
  parseServiceSchedulingConfiguration,
  syncServiceSchedulingConfiguration
} = require("../../services/services/service-scheduling-configuration");

const {
  DEBUG
} = require("../../utils/shared/logger");

function hasServiceSchedulingFields(body = {}) {
  return [
    "service_team_id",
    "preparation_minutes",
    "setup_minutes"
  ].some(field => Object.prototype.hasOwnProperty.call(body, field));
}

function createServiceWriteRoutes({
  servicesSetup,
  cateringSetup,
  schedulingSetup
}) {
  const router = express.Router();
router.post("/services", requireBackOffice, secureImageUploadFields([
  { name: "image", maxCount: 1 },
  { name: "dish_images", maxCount: 50 }
]), async (req, res) => {
  const uploadedPaths = serviceRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);

  try {
        await servicesSetup.ready;
        await cateringSetup.ready;
        await schedulingSetup.ready;

        if (servicesSetup.error) {
        throw servicesSetup.error;
        }

        if (cateringSetup.error) {
        throw cateringSetup.error;
        }

        if (schedulingSetup.error) {
        throw schedulingSetup.error;
        }
  } catch (setupErr) {
    cleanupFailedUploads();
    return res.status(503).json({ message: "Services are temporarily unavailable." });
  }

  const {
    service_name,
    category,
    description,
    price,
    price_unit,
    status,
    is_customizable,
    ai_builder_enabled,
    min_pax,
    max_pax,
    dishes_included,
    menu_inclusions,
    serving_style,
    included_staff_materials
  } = req.body;
  const actor = getBackOfficeActor(req);

  if (
    hasServiceSchedulingFields(req.body) &&
    !canManageServiceScheduling(req.authUser)
  ) {
    cleanupFailedUploads();
    return res.status(403).json({
      message: "Only an Owner or Admin can change Service Team and operational timing configuration."
    });
  }

  if (!service_name || !category || price === undefined || !price_unit || !status) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Service name, category, price, price unit, and status are required." });
  }

  let servingStyles = [];
  let dishCategoryRules = [];
  let dishRows = [];
  let photographyDetails = {};
  let photographyChildren = { coverageTypes: [], deliverables: [] };
  let structuredOptionGroups = [];
  let structuredDetails = {};
  let customerOptionsSchema = null;
  let cateringInclusions = { value: null, isLegacy: false };
  let eventSelection;
  let schedulingConfiguration;
  try {
    servingStyles = cleanServingStyles(req.body.serving_styles);
    dishCategoryRules = cleanDishCategoryRules(req.body.dish_category_rules);
    dishRows = cleanServiceDishes(req.body.dishes);
    photographyDetails = cleanPhotographyPayload(req.body);
    photographyChildren = cleanPhotographyChildren(req.body);
    structuredOptionGroups = cleanServiceStructuredOptionGroups(req.body.option_groups, category);
    structuredDetails = cleanStructuredDetails(req.body.structured_details, category);
    customerOptionsSchema = cleanCustomerOptionsSchema(req.body.customer_options_schema, category);
    cateringInclusions = cleanCateringInclusions(included_staff_materials, category);
    eventSelection = normalizeServiceEventSelection({
      appliesToAllEvents: req.body.applies_to_all_events,
      eventTypes: req.body.event_types
    });
    schedulingConfiguration = parseServiceSchedulingConfiguration(req.body);
    if (cateringInclusions.isLegacy) throw new Error("Choose structured Catering staff and material inclusions before saving a new service.");
  } catch (parseErr) {
    cleanupFailedUploads();
    return res.status(400).json({ message: parseErr.message });
  }

  const servicePrice = Number(price);
  const minPax = min_pax ? Number(min_pax) : null;
  const maxPax = max_pax ? Number(max_pax) : null;
  const dishes = dishes_included ? Number(dishes_included) : null;

  if (Number.isNaN(servicePrice) || servicePrice < 0) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Base price must be 0 or greater." });
  }

  if (minPax && maxPax && minPax > maxPax) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Minimum pax should not be greater than maximum pax." });
  }

  if (dishes !== null && (Number.isNaN(dishes) || dishes < 0)) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Number of dishes should not be negative." });
  }

  const validationError = validateCateringServicePayload(category, status, servingStyles, dishCategoryRules, dishRows);
  if (validationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: validationError });
  }
  const photographyValidationError = validatePhotographyPayload(category, status, photographyDetails, photographyChildren.coverageTypes, photographyChildren.deliverables);
  if (photographyValidationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: photographyValidationError });
  }
  const structuredValidationError = validateStructuredOptionGroups(category, status, structuredOptionGroups, structuredDetails);
  if (structuredValidationError) { cleanupFailedUploads(); return res.status(400).json({ message: structuredValidationError }); }

  const imageFile = req.files?.image?.[0] || null;
  const dishFiles = req.files?.dish_images || [];
  const dishImageMappingError = validateServiceDishImageMapping(dishRows, dishFiles);
  if (dishImageMappingError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: dishImageMappingError });
  }
  const image = imageFile ? `/uploads/${imageFile.filename}` : null;

  try {
    const transactionResult = await withDbTransaction(async (connection) => {
      const result = await transactionQuery(
      connection,
      `INSERT INTO services
       (service_name, category, description, price, price_unit, status, is_customizable, ai_builder_enabled, applies_to_all_events, image,
        min_pax, max_pax, dishes_included, menu_inclusions, serving_style, included_staff_materials,
        min_coverage_hours, max_coverage_hours, photographer_count, videographer_count, edited_photos_min, edited_photos_max,
        highlight_video_minutes_min, highlight_video_minutes_max, turnaround_days_min, turnaround_days_max, overtime_rate, location_limit, transportation_policy,
        customer_options_schema)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        service_name,
        normalizeServiceCategory(category),
        description || null,
        servicePrice,
        price_unit,
        status || "active",
        String(is_customizable || "0") === "1" ? 1 : 0,
        normalizeStrictDatabaseFlag(ai_builder_enabled),
        eventSelection.appliesToAllEvents ? 1 : 0,
        image,
        minPax,
        maxPax,
        dishes,
        menu_inclusions || null,
        serving_style || null,
        cateringInclusions.value,
        isPhotographyService(category) ? photographyDetails.min_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.max_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.photographer_count : null,
        isPhotographyService(category) ? photographyDetails.videographer_count : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_min : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_max : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_min : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_max : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_min : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_max : null,
        isPhotographyService(category) ? photographyDetails.overtime_rate : null,
        isPhotographyService(category) ? photographyDetails.location_limit : null,
        isPhotographyService(category) ? photographyDetails.transportation_policy : null,
        customerOptionsSchema
      ]
    );
      const serviceId = result.insertId;
      await syncServiceSchedulingConfiguration(
        connection,
        serviceId,
        schedulingConfiguration
      );
      if (eventSelection.eventTypes.length) {
        await transactionQuery(
          connection,
          "INSERT INTO service_event_types (service_id, event_type) VALUES ?",
          [eventSelection.eventTypes.map(eventType => [serviceId, eventType])]
        );
      }
      const oldDishImagesToDelete = isCateringCategory(category)
        ? await syncServiceCateringChildren(connection, serviceId, servingStyles, dishCategoryRules, dishRows, dishFiles)
        : [];
      if (isPhotographyService(category)) await syncServicePhotographyChildren(connection, serviceId, photographyChildren);
      if (isGenericStructuredService(category)) await syncServiceOptionGroups(connection, serviceId, structuredOptionGroups, structuredDetails);
      return { serviceId, oldDishImagesToDelete };
    });

    const serviceId = transactionResult.serviceId;
    (transactionResult.oldDishImagesToDelete || []).forEach(safeDeleteUploadFile);

    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "add",
      module: "service",
      target_id: serviceId,
      target_name: service_name,
      details: `Added service "${service_name}"`
    });

    let savedService = null;
    try {
      const savedRows = await dbQuery("SELECT * FROM services WHERE id = ? LIMIT 1", [serviceId]);
      const enriched = await attachServiceChildren(await attachServiceEventTypes(savedRows, dbQuery));
      savedService = (await attachServiceSchedulingConfiguration(enriched, dbQuery))[0] || null;
    } catch (readError) {
      if (DEBUG) console.warn("Saved service reload failed:", readError.message);
    }
    res.json({ message: "Service added successfully.", id: serviceId, image, service: savedService });
  } catch (error) {
    cleanupFailedUploads();
    const statusCode = Number(error.statusCode) || 500;
    if (DEBUG) {
      console.error("Service creation failed:", {
        code: error?.code,
        message: error?.message
      });
    }
    return res.status(statusCode).json({
      message: statusCode < 500 ? error.message : "Unable to save service."
    });
  }
});

router.put("/services/:id", requireBackOffice, secureImageUploadFields([
  { name: "image", maxCount: 1 },
  { name: "dish_images", maxCount: 50 }
]), async (req, res) => {
  const uploadedPaths = serviceRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);

  try {
        await servicesSetup.ready;
        await cateringSetup.ready;
        await schedulingSetup.ready;

        if (servicesSetup.error) {
        throw servicesSetup.error;
        }

        if (cateringSetup.error) {
        throw cateringSetup.error;
        }

        if (schedulingSetup.error) {
        throw schedulingSetup.error;
        }
  } catch (setupErr) {
    cleanupFailedUploads();
    return res.status(503).json({ message: "Services are temporarily unavailable." });
  }

  const { id } = req.params;
  const {
    service_name,
    category,
    description,
    price,
    price_unit,
    status,
    is_customizable,
    ai_builder_enabled,
    remove_image,
    min_pax,
    max_pax,
    dishes_included,
    menu_inclusions,
    serving_style,
    included_staff_materials
  } = req.body;
  const actor = getBackOfficeActor(req);

  if (
    hasServiceSchedulingFields(req.body) &&
    !canManageServiceScheduling(req.authUser)
  ) {
    cleanupFailedUploads();
    return res.status(403).json({
      message: "Only an Owner or Admin can change Service Team and operational timing configuration."
    });
  }

  if (!service_name || !category || price === undefined || !price_unit || !status) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Service name, category, price, price unit, and status are required." });
  }

  let servingStyles = [];
  let dishCategoryRules = [];
  let dishRows = [];
  let photographyDetails = {};
  let photographyChildren = { coverageTypes: [], deliverables: [] };
  let structuredOptionGroups = [];
  let structuredDetails = {};
  let customerOptionsSchema = null;
  let cateringInclusions = { value: null, isLegacy: false };
  let eventSelection;
  let schedulingConfiguration;
  try {
    servingStyles = cleanServingStyles(req.body.serving_styles);
    dishCategoryRules = cleanDishCategoryRules(req.body.dish_category_rules);
    dishRows = cleanServiceDishes(req.body.dishes);
    photographyDetails = cleanPhotographyPayload(req.body);
    photographyChildren = cleanPhotographyChildren(req.body);
    structuredOptionGroups = cleanServiceStructuredOptionGroups(req.body.option_groups, category);
    structuredDetails = cleanStructuredDetails(req.body.structured_details, category);
    customerOptionsSchema = cleanCustomerOptionsSchema(req.body.customer_options_schema, category);
    cateringInclusions = cleanCateringInclusions(included_staff_materials, category);
    eventSelection = normalizeServiceEventSelection({
      appliesToAllEvents: req.body.applies_to_all_events,
      eventTypes: req.body.event_types
    });
    schedulingConfiguration = parseServiceSchedulingConfiguration(req.body);
  } catch (parseErr) {
    cleanupFailedUploads();
    return res.status(400).json({ message: parseErr.message });
  }

  const servicePrice = Number(price);
  const minPax = min_pax ? Number(min_pax) : null;
  const maxPax = max_pax ? Number(max_pax) : null;
  const dishes = dishes_included ? Number(dishes_included) : null;

  if (Number.isNaN(servicePrice) || servicePrice < 0) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Base price must be 0 or greater." });
  }

  if (minPax && maxPax && minPax > maxPax) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Minimum pax should not be greater than maximum pax." });
  }

  if (dishes !== null && (Number.isNaN(dishes) || dishes < 0)) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Number of dishes should not be negative." });
  }

  const validationError = validateCateringServicePayload(category, status, servingStyles, dishCategoryRules, dishRows);
  if (validationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: validationError });
  }
  const photographyValidationError = validatePhotographyPayload(category, status, photographyDetails, photographyChildren.coverageTypes, photographyChildren.deliverables);
  if (photographyValidationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: photographyValidationError });
  }
  const structuredValidationError = validateStructuredOptionGroups(category, status, structuredOptionGroups, structuredDetails);
  if (structuredValidationError) { cleanupFailedUploads(); return res.status(400).json({ message: structuredValidationError }); }

  try {
    const imageFile = req.files?.image?.[0] || null;
    const dishFiles = req.files?.dish_images || [];
    const dishImageMappingError = validateServiceDishImageMapping(dishRows, dishFiles);
    if (dishImageMappingError) {
      cleanupFailedUploads();
      return res.status(400).json({ message: dishImageMappingError });
    }

    const transactionResult = await withDbTransaction(async (connection) => {
      await lockAffectedPackageCatalogForServiceMutation(connection, Number(id));
      const rows = await transactionQuery(connection, "SELECT image, included_staff_materials FROM services WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!rows.length) {
        const notFound = new Error("Service not found.");
        notFound.statusCode = 404;
        throw notFound;
      }

      const oldImage = rows[0].image || null;
      if (cateringInclusions.isLegacy && String(rows[0].included_staff_materials || "").trim() !== cateringInclusions.value) {
        throw Object.assign(new Error("Choose structured Catering staff and material inclusions before replacing the legacy note."), { statusCode: 400 });
      }
      let image = oldImage;
      if (remove_image === "1") image = null;
      if (imageFile) image = `/uploads/${imageFile.filename}`;

      await transactionQuery(
      connection,
      `UPDATE services
       SET service_name = ?, category = ?, description = ?, price = ?, price_unit = ?,
           status = ?, is_customizable = ?, ai_builder_enabled = ?, applies_to_all_events = ?, image = ?, min_pax = ?, max_pax = ?,
           dishes_included = ?, menu_inclusions = ?, serving_style = ?, included_staff_materials = ?,
           min_coverage_hours = ?, max_coverage_hours = ?, photographer_count = ?, videographer_count = ?,
           edited_photos_min = ?, edited_photos_max = ?, highlight_video_minutes_min = ?, highlight_video_minutes_max = ?,
           turnaround_days_min = ?, turnaround_days_max = ?, overtime_rate = ?, location_limit = ?, transportation_policy = ?,
           customer_options_schema = COALESCE(?, customer_options_schema)
       WHERE id = ?`,
      [
        service_name,
        normalizeServiceCategory(category),
        description || null,
        servicePrice,
        price_unit,
        status || "active",
        String(is_customizable || "0") === "1" ? 1 : 0,
        normalizeStrictDatabaseFlag(ai_builder_enabled),
        eventSelection.appliesToAllEvents ? 1 : 0,
        image,
        minPax,
        maxPax,
        dishes,
        menu_inclusions || null,
        serving_style || null,
        cateringInclusions.value,
        isPhotographyService(category) ? photographyDetails.min_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.max_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.photographer_count : null,
        isPhotographyService(category) ? photographyDetails.videographer_count : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_min : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_max : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_min : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_max : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_min : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_max : null,
        isPhotographyService(category) ? photographyDetails.overtime_rate : null,
        isPhotographyService(category) ? photographyDetails.location_limit : null,
        isPhotographyService(category) ? photographyDetails.transportation_policy : null,
        customerOptionsSchema,
        id
      ]
    );
      await transactionQuery(connection, "DELETE FROM service_event_types WHERE service_id = ?", [id]);
      if (eventSelection.eventTypes.length) {
        await transactionQuery(
          connection,
          "INSERT INTO service_event_types (service_id, event_type) VALUES ?",
          [eventSelection.eventTypes.map(eventType => [Number(id), eventType])]
        );
      }
      let oldDishImagesToDelete = [];
      if (isCateringCategory(category)) {
        oldDishImagesToDelete = await syncServiceCateringChildren(connection, Number(id), servingStyles, dishCategoryRules, dishRows, dishFiles);
      } else if (isPhotographyService(category)) {
        await syncServicePhotographyChildren(connection, Number(id), photographyChildren);
      } else if (isGenericStructuredService(category)) {
        await syncServiceOptionGroups(connection, Number(id), structuredOptionGroups, structuredDetails);
      } else {
        await transactionQuery(connection, `DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM package_service_serving_styles WHERE service_id = ?`, [id]);
        const oldDishes = await transactionQuery(connection, `SELECT image FROM service_dishes WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_dishes WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_dish_category_rules WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_serving_styles WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `UPDATE package_services SET dish_rule_mode = 'inherit', requires_catering_dish_selection = 0, requires_serving_style_selection = 0 WHERE service_id = ?`, [id]);
        oldDishImagesToDelete = (oldDishes || []).map(dish => dish.image).filter(Boolean);
      }
      // Service configuration children are finalized before the shared Team
      // mapping/Team locks, matching final manifest verification order.
      await syncServiceSchedulingConfiguration(
        connection,
        Number(id),
        schedulingConfiguration
      );

      return {
        image,
        oldCoverImageToDelete: (remove_image === "1" || imageFile) && oldImage && oldImage !== image ? oldImage : null,
        oldDishImagesToDelete
      };
    }, {
      advisoryLocks: [catalogServiceMutationLockName(id)]
    });

    const image = transactionResult.image;
    if (transactionResult.oldCoverImageToDelete) safeDeleteUploadFile(transactionResult.oldCoverImageToDelete);
    (transactionResult.oldDishImagesToDelete || []).forEach(safeDeleteUploadFile);

    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "edit",
      module: "service",
      target_id: id,
      target_name: service_name,
      details: `Updated service "${service_name}"`
    });

    let savedService = null;
    try {
      const savedRows = await dbQuery("SELECT * FROM services WHERE id = ? LIMIT 1", [id]);
      const enriched = await attachServiceChildren(await attachServiceEventTypes(savedRows, dbQuery));
      savedService = (await attachServiceSchedulingConfiguration(enriched, dbQuery))[0] || null;
    } catch (readError) {
      if (DEBUG) console.warn("Saved service reload failed:", readError.message);
    }
    res.json({ message: "Service updated successfully.", image, service: savedService });
  } catch (error) {
    cleanupFailedUploads();
    if (Number(error.statusCode) > 0 && Number(error.statusCode) < 500) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (DEBUG) {
      console.error("Service update failed:", {
        code: error?.code,
        message: error?.message
      });
    }
    return res.status(500).json({
      message: "Unable to save service."
    });
  }
});

  return router;
}

module.exports = {
  createServiceWriteRoutes
};
