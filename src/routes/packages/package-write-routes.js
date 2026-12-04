const express = require("express");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  secureImageUploadFields,
  packageRequestUploadPaths,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  normalizeStrictDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  parseJsonArrayField
} = require("../../utils/shared/json-array");

const {
  validatePackageInventoryRelations,
  validatePackageCateringRelations,
  syncPackageCateringRelations
} = require("../../services/packages/package-relations");

const {
  catalogServiceMutationLockNames
} = require("../../services/services/service-catalog-locks");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  normalizePackageEventSelection
} = require("../../services/packages/package-event-compatibility");

const {
  SERVICE_EVENT_TYPE_LABELS,
  attachServiceEventTypes,
  serviceSupportsEvent
} = require("../../services/services/service-event-compatibility");

const {
  DEBUG
} = require("../../utils/shared/logger");

function createPackageWriteRoutes({
  packageSetup,
  servicesSetup,
  cateringSetup,
  packageDiagnostics
}) {
  const router = express.Router();

  async function validateIncludedServiceEventCoverage(connection, services, appliesToAllEvents, eventTypes) {
    const includedIds = [...new Set((services || [])
      .filter(service => service.is_included !== false && String(service.is_included ?? "1") !== "0")
      .map(service => Number(service.service_id || 0))
      .filter(Boolean))];
    if (!includedIds.length) return;
    const serviceRows = await transactionQuery(
      connection,
      `SELECT id, service_name, category, applies_to_all_events
       FROM services
       WHERE id IN (?)`,
      [includedIds]
    );
    const servicesWithEvents = await attachServiceEventTypes(
      serviceRows,
      (sql, params) => transactionQuery(connection, sql, params)
    );
    const supportedPackageEvents = appliesToAllEvents ? SERVICE_EVENT_TYPE_LABELS : eventTypes;
    for (const service of servicesWithEvents) {
      const unsupportedEvent = supportedPackageEvents.find(eventType => !serviceSupportsEvent(service, eventType));
      if (unsupportedEvent) {
        throw Object.assign(
          new Error(`This Package cannot support ${unsupportedEvent} because ${service.service_name} is not available for ${unsupportedEvent} events.`),
          { statusCode: 400 }
        );
      }
    }
  }

  async function auditExistingPackageMappings(connection, packageId) {
  const services = await transactionQuery(
      connection,
      `SELECT ps.id, ps.service_id, ps.service_name AS configured_name, s.service_name, s.status
       FROM package_services ps
       LEFT JOIN services s ON s.id = ps.service_id
       WHERE ps.package_id = ?
       ORDER BY ps.id`,
      [packageId]
    );
  const inventoryItems = await transactionQuery(
      connection,
      `SELECT pi.id, pi.inventory_id, i.item_name, i.item_type, i.status
       FROM package_items pi
       LEFT JOIN inventory i ON i.id = pi.inventory_id
       WHERE pi.package_id = ?
       ORDER BY pi.id`,
      [packageId]
    );
  const invalidServices = services.filter(row => !row.service_id || !row.service_name);
  const invalidItems = inventoryItems.filter(row => !row.inventory_id || !row.item_name || !["for_rent", "for_sale", "event_addon"].includes(String(row.item_type || "").toLowerCase()));
 if (packageDiagnostics) {
    console.info("Package editor mapping audit:", {
      packageId,
      services: services.map(row => ({ id: Number(row.service_id || 0) || null, name: row.service_name || row.configured_name || null, status: row.status || null })),
      inventoryItems: inventoryItems.map(row => ({ id: Number(row.inventory_id || 0) || null, name: row.item_name || null, type: row.item_type || null, status: row.status || null }))
    });
  }
  if (invalidServices.length || invalidItems.length) {
    if (DEBUG) console.warn(`Package ${packageId} contains an invalid inventory or service relation.`);
    throw Object.assign(new Error("This package contains an invalid saved item or service mapping."), { statusCode: 409 });
  }
}

async function savePackageTransaction(connection, payload) {
  const {
    id,
    name,
    description,
    packagePrice,
    cleanStatus,
    image,
    appliesToAllEvents,
    eventTypes,
    legacyEventType,
    minPax,
    maxPax,
    is_customizable,
    ai_builder_enabled,
    items,
    services,
    imagePaths,
    isEdit
  } = payload;
  const packageId = Number(id || 0);
  let oldImagePaths = [];
  let existing = [];

  if (isEdit) {
    existing = await transactionQuery(connection, `SELECT image FROM packages WHERE id = ? FOR UPDATE`, [packageId]);
    if (!existing.length) throw Object.assign(new Error("Package not found"), { statusCode: 404 });
    await transactionQuery(connection, "SELECT package_id, event_type FROM package_event_types WHERE package_id = ? ORDER BY event_type FOR UPDATE", [packageId]);
    await transactionQuery(connection, "SELECT id FROM package_services WHERE package_id = ? ORDER BY id ASC FOR UPDATE", [packageId]);
    await transactionQuery(connection, "SELECT id FROM package_items WHERE package_id = ? ORDER BY id ASC FOR UPDATE", [packageId]);
  } else {
    const result = await transactionQuery(
      connection,
      `INSERT INTO packages (name, description, price, status, image, event_type, applies_to_all_events, min_pax, max_pax, is_customizable, is_featured, ai_builder_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, description || null, packagePrice, cleanStatus, image, legacyEventType, appliesToAllEvents ? 1 : 0, minPax, maxPax, normalizeStrictDatabaseFlag(is_customizable), 0, normalizeStrictDatabaseFlag(ai_builder_enabled)]
    );
    payload.id = result.insertId;
  }

  const savedPackageId = Number(payload.id);
  // Parent and relation locks are acquired first. Services and inventory then
  // follow the same deterministic order as final checkout. Package relations
  // do not store a concrete variant ID to lock here.
  const validatedServices = await validatePackageCateringRelations(connection, services, savedPackageId);
  await validateIncludedServiceEventCoverage(connection, validatedServices, appliesToAllEvents, eventTypes);
  const validatedItems = await validatePackageInventoryRelations(connection, items);
  if (isEdit) await auditExistingPackageMappings(connection, savedPackageId);

  if (isEdit) {
    const savedImage = image === undefined ? (existing[0].image || null) : image;
    oldImagePaths = (await transactionQuery(connection, `SELECT COALESCE(NULLIF(image_path, ''), image_url) AS image_path FROM package_images WHERE package_id = ?`, [packageId])).map(row => row.image_path).filter(Boolean);
    await transactionQuery(connection, `DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_service_serving_styles WHERE package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_items WHERE package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_services WHERE package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_event_types WHERE package_id = ?`, [packageId]);
    if (imagePaths) await transactionQuery(connection, `DELETE FROM package_images WHERE package_id = ?`, [packageId]);
    await transactionQuery(
      connection,
      `UPDATE packages SET name = ?, description = ?, price = ?, image = ?, event_type = ?, applies_to_all_events = ?, min_pax = ?, max_pax = ?, status = ?, is_customizable = ?, ai_builder_enabled = ? WHERE id = ?`,
      [name, description || null, packagePrice, savedImage, legacyEventType, appliesToAllEvents ? 1 : 0, minPax, maxPax, cleanStatus, normalizeStrictDatabaseFlag(is_customizable), normalizeStrictDatabaseFlag(ai_builder_enabled), packageId]
    );
  }

  if (!appliesToAllEvents && eventTypes.length) {
    await transactionQuery(connection, `INSERT INTO package_event_types (package_id, event_type) VALUES ?`, [eventTypes.map(eventType => [savedPackageId, eventType])]);
  }
  const itemValues = validatedItems.map(item => [
    savedPackageId, Number(item.inventory_id), Number(item.qty_needed || item.qty),
    item.is_included === false || String(item.is_included) === "0" ? 0 : 1,
    item.is_priced_addon === true || String(item.is_priced_addon) === "1" ? 1 : 0,
    item.requires_variant_selection === true || String(item.requires_variant_selection) === "1" ? 1 : 0,
    item.variant_type || null,
    item.requires_reference_image === true || String(item.requires_reference_image) === "1" ? 1 : 0,
    item.reference_image_label || null, item.reference_image_help_text || null
  ]);
  if (itemValues.length) await transactionQuery(connection, `INSERT INTO package_items (package_id, inventory_id, qty_needed, is_included, is_priced_addon, requires_variant_selection, variant_type, requires_reference_image, reference_image_label, reference_image_help_text) VALUES ?`, [itemValues]);

  const serviceValues = validatedServices.map(service => [
    savedPackageId, service.service_id, Number(service.qty || 1), service.service_name || "", service.unit || "",
    service.is_included === false || String(service.is_included) === "0" ? 0 : 1,
    service.requires_reference_image === true || String(service.requires_reference_image) === "1" ? 1 : 0,
    service.reference_image_label || null, service.reference_image_help_text || null,
    service.requires_catering_dish_selection, service.requires_serving_style_selection, service.dishes_required,
    service.customer_options_schema || null, service.requires_coverage_type_selection || 0, service.requires_duration_selection || 0,
    service.min_allowed_hours ?? null, service.max_allowed_hours ?? null, service.default_included_hours ?? null,
    service.requires_deliverable_selection || 0, service.deliverables_required ?? null, service.dish_rule_mode || "inherit"
  ]);
  if (serviceValues.length) await transactionQuery(connection, `INSERT INTO package_services (package_id, service_id, qty, service_name, unit, is_included, requires_reference_image, reference_image_label, reference_image_help_text, requires_catering_dish_selection, requires_serving_style_selection, dishes_required, customer_options_schema, requires_coverage_type_selection, requires_duration_selection, min_allowed_hours, max_allowed_hours, default_included_hours, requires_deliverable_selection, deliverables_required, dish_rule_mode) VALUES ?`, [serviceValues]);

  if (imagePaths) {
    const imageValues = imagePaths.map((pathName, index) => [savedPackageId, pathName, index === 0 ? 1 : 0, index]);
    if (imageValues.length) await transactionQuery(connection, `INSERT INTO package_images (package_id, image_path, is_cover, sort_order) VALUES ?`, [imageValues]);
  }
  await syncPackageCateringRelations(connection, savedPackageId, validatedServices);
  return { packageId: savedPackageId, validatedServices, oldImagePaths };
}

function parsePackagePayloadArray(value, fieldName) {
  try {
    return parseJsonArrayField(value, fieldName);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
}

router.post("/packages", requireBackOffice, secureImageUploadFields([
  { name: "image", maxCount: 1 },
  { name: "images", maxCount: 10 }
]), async (req, res) => {
  const uploadedPaths = packageRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);
  try {
     await packageSetup.ready;
    await servicesSetup.ready;
    await cateringSetup.ready;

    if (packageSetup.error) {
    throw packageSetup.error;
    }

    if (servicesSetup.error) {
    throw servicesSetup.error;
    }

    if (cateringSetup.error) {
    throw cateringSetup.error;
    }
    const { name, description, price, min_pax, max_pax, status, is_customizable, ai_builder_enabled } = req.body;
    const actor = getBackOfficeActor(req);
    const items = parsePackagePayloadArray(req.body.items, "package items");
    const services = parsePackagePayloadArray(req.body.services, "package services");
    const eventSelection = normalizePackageEventSelection({ appliesToAllEvents: req.body.applies_to_all_events, eventTypes: req.body.event_types, legacyEventType: req.body.event_type });
    if (!name || price === undefined) throw Object.assign(new Error("Package name and price are required"), { statusCode: 400 });
    if (!items.length && !services.length) throw Object.assign(new Error("Add at least one included inventory item or included service"), { statusCode: 400 });
    const packagePrice = Number(price);
    const minPax = min_pax ? Number(min_pax) : null;
    const maxPax = max_pax ? Number(max_pax) : null;
    if (Number.isNaN(packagePrice) || packagePrice <= 0) throw Object.assign(new Error("Invalid package price"), { statusCode: 400 });
    if ((minPax && !maxPax) || (!minPax && maxPax) || (minPax && maxPax && minPax > maxPax)) throw Object.assign(new Error("Invalid package guest range"), { statusCode: 400 });
    const imagePaths = uploadedPaths;
    const image = imagePaths[0] || null;
    const cleanStatus = ["active", "inactive", "archived"].includes(String(status || "").toLowerCase()) ? String(status).toLowerCase() : "active";
    const result = await withDbTransaction(
      connection => savePackageTransaction(connection, { name, description, packagePrice, cleanStatus, image, ...eventSelection, minPax, maxPax, is_customizable, ai_builder_enabled, items, services, imagePaths }),
      { advisoryLocks: catalogServiceMutationLockNames(services) }
    );
    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "package", target_id: result.packageId, target_name: name, details: "Created package " + name });
    return res.json({ message: "Package added successfully", packageId: result.packageId, image, images: imagePaths, applies_to_all_events: eventSelection.appliesToAllEvents, event_types: eventSelection.eventTypes });
  } catch (error) {
    cleanupFailedUploads();
    const schemaUnavailable = error.code === "SCHEMA_NOT_READY";
    const statusCode = schemaUnavailable ? 503 : (Number(error.statusCode) || 500);
    return res.status(statusCode).json({
      message: schemaUnavailable
        ? "Package configuration is temporarily unavailable."
        : (statusCode < 500 ? error.message : "Unable to save package.")
    });
  }
});

router.put("/packages/:id", requireBackOffice, secureImageUploadFields([
  { name: "image", maxCount: 1 },
  { name: "images", maxCount: 10 }
]), async (req, res) => {
  const uploadedPaths = packageRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);
  try {
    await packageSetup.ready;
    await servicesSetup.ready;
    await cateringSetup.ready;

    if (packageSetup.error) {
    throw packageSetup.error;
    }

    if (servicesSetup.error) {
    throw servicesSetup.error;
    }

    if (cateringSetup.error) {
    throw cateringSetup.error;
    }
    const { id } = req.params;
    const { name, description, price, min_pax, max_pax, status, is_customizable, ai_builder_enabled, remove_image, existing_images } = req.body;
    const actor = getBackOfficeActor(req);
    const items = parsePackagePayloadArray(req.body.items, "package items");
    const services = parsePackagePayloadArray(req.body.services, "package services");
    const eventSelection = normalizePackageEventSelection({ appliesToAllEvents: req.body.applies_to_all_events, eventTypes: req.body.event_types, legacyEventType: req.body.event_type });
    if (!name || price === undefined || (!items.length && !services.length)) throw Object.assign(new Error("Name, price, and at least one included item or service are required"), { statusCode: 400 });
    let keptExistingImages = [];
    if (existing_images !== undefined) keptExistingImages = parsePackagePayloadArray(existing_images, "existing package images").filter(pathName => typeof pathName === "string" && pathName.trim()).map(pathName => pathName.trim());
    const packagePrice = Number(price);
    const minPax = min_pax ? Number(min_pax) : null;
    const maxPax = max_pax ? Number(max_pax) : null;
    if (Number.isNaN(packagePrice) || packagePrice <= 0) throw Object.assign(new Error("Invalid package price"), { statusCode: 400 });
    if ((minPax && !maxPax) || (!minPax && maxPax) || (minPax && maxPax && minPax > maxPax)) throw Object.assign(new Error("Invalid package guest range"), { statusCode: 400 });
    const shouldSyncImages = existing_images !== undefined || uploadedPaths.length || remove_image === "1";
    const finalImagePaths = shouldSyncImages ? (remove_image === "1" ? [] : [...keptExistingImages, ...uploadedPaths]) : null;
    const image = shouldSyncImages ? (finalImagePaths[0] || null) : undefined;
    const cleanStatus = ["active", "inactive", "archived"].includes(String(status || "").toLowerCase()) ? String(status).toLowerCase() : "active";
    const result = await withDbTransaction(
      connection => savePackageTransaction(connection, { id, name, description, packagePrice, cleanStatus, image, ...eventSelection, minPax, maxPax, is_customizable, ai_builder_enabled, items, services, imagePaths: finalImagePaths, isEdit: true }),
      { advisoryLocks: catalogServiceMutationLockNames(services) }
    );
    if (result.oldImagePaths.length) result.oldImagePaths.filter(pathName => !finalImagePaths?.includes(pathName)).forEach(safeDeleteUploadFile);
    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "edit", module: "package", target_id: id, target_name: name, details: "Updated package " + name });
    return res.json({ message: "Package updated successfully", image: image === undefined ? null : image, images: finalImagePaths || [], applies_to_all_events: eventSelection.appliesToAllEvents, event_types: eventSelection.eventTypes });
  } catch (error) {
    cleanupFailedUploads();
    const schemaUnavailable = error.code === "SCHEMA_NOT_READY";
    const statusCode = schemaUnavailable ? 503 : (Number(error.statusCode) || 500);
    return res.status(statusCode).json({
      message: schemaUnavailable
        ? "Package configuration is temporarily unavailable."
        : (statusCode < 500 ? error.message : "Unable to save package.")
    });
  }
});

  return router;
}

module.exports = {
  createPackageWriteRoutes
};
