const express = require("express");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  secureSingleImageUpload,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeInventoryItemType
} = require("../../utils/inventory/inventory-item-type");

const {
  normalizeInventoryUnitDetails
} = require("../../utils/inventory/inventory-unit-details");

const {
  normalizeInventorySetCapacity
} = require("../../utils/inventory/inventory-set-capacity");

const {
  cleanInventorySetComponents
} = require("../../utils/inventory/inventory-set-components");

const {
  cleanInventoryText,
  normalizeOptionText
} = require("../../utils/inventory/inventory-text");

const {
  normalizeStrictDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  getInventoryStatus
} = require("../../utils/inventory/inventory-stock-status");

const {
  validateInventorySetComponents
} = require("../../services/inventory/inventory-set-validation");

const {
  replaceInventorySetComponents
} = require("../../services/inventory/inventory-set-component-sync");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  syncInventoryLowStockNotificationForItem
} = require("../../services/notifications/inventory-alerts");

const {
  logInventoryMovement
} = require("../../services/inventory/inventory-movements");

const {
  DEBUG,
  logServerError
} = require("../../utils/shared/logger");

const inventoryItemWriteRoutes = express.Router();

inventoryItemWriteRoutes.post("/inventory", requireBackOffice, secureSingleImageUpload("image"), async (req, res) => {
  const actor = getBackOfficeActor(req);
  const image = req.file ? `/uploads/${req.file.filename}` : null;
  try {
    const {
      item_name,
      category,
      description,
      quantity,
      price,
      price_unit,
      pieces_per_pack,
      set_contents,
      capacity_per_set,
      set_components_json,
      item_type,
      size_options,
      color_options,
      is_customizable,
      customization_note,
      is_event_addon,
      ai_builder_enabled,
      is_visible,
      management_context
    } = req.body;
    const cleanCategory = String(category || "").trim();
    if (!item_name || !cleanCategory) throw Object.assign(new Error("Item name and category are required"), { statusCode: 400 });
    if (cleanCategory.length > 100) throw Object.assign(new Error("Category must not exceed 100 characters."), { statusCode: 400 });

    const normalizedItemType = normalizeInventoryItemType(item_type);
    if (management_context === "shop_products" && normalizedItemType !== "for_sale") throw Object.assign(new Error("Shop Products can only save items with item_type for_sale."), { statusCode: 400 });
    if (management_context === "rental_assets" && normalizedItemType !== "for_rent") throw Object.assign(new Error("Rental Assets can only save items with item_type for_rent."), { statusCode: 400 });
    if (String(item_type || "").trim() !== normalizedItemType || !["for_sale", "for_rent"].includes(normalizedItemType)) throw Object.assign(new Error("Inventory items must be saved as a Shop Item or Rental Item."), { statusCode: 400 });

    const isCompositeRentalSet = normalizedItemType === "for_rent" && String(price_unit || "").trim().toLowerCase() === "per set";
    const unitDetails = normalizeInventoryUnitDetails(price_unit, pieces_per_pack, set_contents, isCompositeRentalSet);
    if (!unitDetails.valid) throw Object.assign(new Error(unitDetails.message), { statusCode: 400 });
    const setCapacity = isCompositeRentalSet ? normalizeInventorySetCapacity(capacity_per_set) : null;
    const submittedComponents = isCompositeRentalSet ? cleanInventorySetComponents(set_components_json) : [];
    const submittedQty = Number(quantity);
    const itemPrice = Number(price);
    if (!isCompositeRentalSet && (Number.isNaN(submittedQty) || submittedQty <= 0)) throw Object.assign(new Error("Quantity must be greater than 0"), { statusCode: 400 });
    if (Number.isNaN(itemPrice) || itemPrice <= 0) throw Object.assign(new Error("Price must be greater than 0"), { statusCode: 400 });

    const cleanDescription = cleanInventoryText(description, 1200);
    const cleanSizeOptions = normalizeOptionText(size_options);
    const cleanColorOptions = normalizeOptionText(color_options);
    const allowCustomization = String(is_customizable || "0") === "1" ? 1 : 0;
    const cleanCustomizationNote = cleanInventoryText(customization_note, 1200);
    const allowEventAddon = normalizeStrictDatabaseFlag(is_event_addon);
    const allowAiBuilder = normalizeStrictDatabaseFlag(ai_builder_enabled);
    const visibleToCustomers = normalizeStrictDatabaseFlag(is_visible, 1);

    const saved = await withDbTransaction(async connection => {
      const validatedSet = isCompositeRentalSet
        ? await validateInventorySetComponents(connection, submittedComponents)
        : { components: [], calculatedSetQuantity: submittedQty };
      const finalQty = isCompositeRentalSet ? validatedSet.calculatedSetQuantity : submittedQty;
      const status = getInventoryStatus(finalQty);
      const result = await transactionQuery(connection, `INSERT INTO inventory
        (item_name, category, description, quantity, base_quantity, price, price_unit, pieces_per_pack, set_contents, capacity_per_set, item_type, is_event_addon, ai_builder_enabled, is_visible, size_options, color_options, is_customizable, customization_note, image, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        item_name, cleanCategory, cleanDescription, finalQty, finalQty, itemPrice,
        unitDetails.priceUnit, unitDetails.piecesPerPack, unitDetails.setContents, setCapacity,
        normalizedItemType, allowEventAddon, allowAiBuilder, visibleToCustomers,
        cleanSizeOptions, cleanColorOptions, allowCustomization, cleanCustomizationNote, image, status
      ]);
      if (isCompositeRentalSet) await replaceInventorySetComponents(connection, result.insertId, validatedSet.components);
      await syncInventoryLowStockNotificationForItem(
        result.insertId,
        connection
      );
      return { id: Number(result.insertId), quantity: finalQty, components: validatedSet.components };
    });

    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "inventory", target_id: saved.id, target_name: item_name, details: `Added inventory item "${item_name}" with quantity ${saved.quantity}` });
    if (saved.quantity > 0) logInventoryMovement({ inventory_id: saved.id, movement_type: "stock_in", quantity: saved.quantity, stock_before: 0, stock_after: saved.quantity, reference_type: "admin_inventory", reference_id: saved.id, notes: `Initial stock for ${item_name}`, created_by: actor.name });
    return res.json({
      message: "Inventory added successfully", id: saved.id, image, item_type: normalizedItemType,
      pieces_per_pack: unitDetails.piecesPerPack, set_contents: unitDetails.setContents,
      capacity_per_set: setCapacity, set_components: saved.components,
      calculated_set_quantity: isCompositeRentalSet ? saved.quantity : null,
      is_event_addon: allowEventAddon, ai_builder_enabled: allowAiBuilder, is_visible: visibleToCustomers,
      description: cleanDescription, size_options: cleanSizeOptions, color_options: cleanColorOptions,
      is_customizable: allowCustomization, customization_note: cleanCustomizationNote
    });
  } catch (error) {
    if (image) safeDeleteUploadFile(image);
    if (DEBUG) logServerError("save inventory item", error);
    return res.status(Number(error?.statusCode) || 500).json({ message: error?.statusCode ? error.message : "Unable to add the inventory item right now." });
  }
});

inventoryItemWriteRoutes.put("/inventory/:id", requireBackOffice, secureSingleImageUpload("image"), async (req, res) => {
  const id = Number(req.params.id);
  const actor = getBackOfficeActor(req);
  const uploadedImage = req.file ? `/uploads/${req.file.filename}` : null;
  try {
    if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error("Item not found"), { statusCode: 404 });
    const {
      item_name, category, description, quantity, price, price_unit, pieces_per_pack, set_contents,
      capacity_per_set, set_components_json, item_type, size_options, color_options, is_customizable,
      customization_note, is_event_addon, ai_builder_enabled, is_visible, management_context, remove_image
    } = req.body;
    const cleanCategory = String(category || "").trim();
    if (!item_name || !cleanCategory) throw Object.assign(new Error("Item name and category are required"), { statusCode: 400 });
    if (cleanCategory.length > 100) throw Object.assign(new Error("Category must not exceed 100 characters."), { statusCode: 400 });

    const normalizedItemType = normalizeInventoryItemType(item_type);
    if (management_context === "shop_products" && normalizedItemType !== "for_sale") throw Object.assign(new Error("Shop Products can only save items with item_type for_sale."), { statusCode: 400 });
    if (management_context === "rental_assets" && normalizedItemType !== "for_rent") throw Object.assign(new Error("Rental Assets can only save items with item_type for_rent."), { statusCode: 400 });
    if (String(item_type || "").trim() !== normalizedItemType || !["for_sale", "for_rent"].includes(normalizedItemType)) throw Object.assign(new Error("Inventory items must be saved as a Shop Item or Rental Item."), { statusCode: 400 });

    const isCompositeRentalSet = normalizedItemType === "for_rent" && String(price_unit || "").trim().toLowerCase() === "per set";
    const unitDetails = normalizeInventoryUnitDetails(price_unit, pieces_per_pack, set_contents, isCompositeRentalSet);
    if (!unitDetails.valid) throw Object.assign(new Error(unitDetails.message), { statusCode: 400 });
    const setCapacity = isCompositeRentalSet ? normalizeInventorySetCapacity(capacity_per_set) : null;
    const submittedComponents = isCompositeRentalSet ? cleanInventorySetComponents(set_components_json) : [];
    const submittedQty = Number(quantity);
    const itemPrice = Number(price);
    if (!isCompositeRentalSet && (Number.isNaN(submittedQty) || submittedQty <= 0)) throw Object.assign(new Error("Quantity must be greater than 0"), { statusCode: 400 });
    if (Number.isNaN(itemPrice) || itemPrice <= 0) throw Object.assign(new Error("Price must be greater than 0"), { statusCode: 400 });

    const cleanDescription = cleanInventoryText(description, 1200);
    const cleanSizeOptions = normalizeOptionText(size_options);
    const cleanColorOptions = normalizeOptionText(color_options);
    const allowCustomization = String(is_customizable || "0") === "1" ? 1 : 0;
    const cleanCustomizationNote = cleanInventoryText(customization_note, 1200);
    const allowEventAddon = normalizeStrictDatabaseFlag(is_event_addon);
    const allowAiBuilder = normalizeStrictDatabaseFlag(ai_builder_enabled);
    const visibleToCustomers = normalizeStrictDatabaseFlag(is_visible, 1);

    const saved = await withDbTransaction(async connection => {
      const parentRows = await transactionQuery(connection, "SELECT image, quantity FROM inventory WHERE id = ? FOR UPDATE", [id]);
      if (!parentRows.length) throw Object.assign(new Error("Item not found"), { statusCode: 404 });
      const oldImage = parentRows[0].image || null;
      const oldQty = Number(parentRows[0].quantity || 0);
      const image = uploadedImage || (String(remove_image || "0") === "1" ? null : oldImage);
      const validatedSet = isCompositeRentalSet
        ? await validateInventorySetComponents(connection, submittedComponents, id)
        : { components: [], calculatedSetQuantity: submittedQty };
      const finalQty = isCompositeRentalSet ? validatedSet.calculatedSetQuantity : submittedQty;
      const status = getInventoryStatus(finalQty);
      await require('../../services/inventory/product-stock-holds').assertProductAdjustment(connection, id, {
        quantity: finalQty, itemType: normalizedItemType
      });
      await transactionQuery(connection, `UPDATE inventory SET
        item_name = ?, category = ?, description = ?, quantity = ?, base_quantity = ?, price = ?, price_unit = ?,
        pieces_per_pack = ?, set_contents = ?, capacity_per_set = ?, item_type = ?, is_event_addon = ?,
        ai_builder_enabled = ?, is_visible = ?, size_options = ?, color_options = ?, is_customizable = ?,
        customization_note = ?, image = ?, status = ? WHERE id = ?`, [
        item_name, cleanCategory, cleanDescription, finalQty, finalQty, itemPrice, unitDetails.priceUnit,
        unitDetails.piecesPerPack, unitDetails.setContents, setCapacity, normalizedItemType,
        allowEventAddon, allowAiBuilder, visibleToCustomers, cleanSizeOptions, cleanColorOptions,
        allowCustomization, cleanCustomizationNote, image, status, id
      ]);
      if (isCompositeRentalSet) {
        await replaceInventorySetComponents(connection, id, validatedSet.components);
      } else {
        await replaceInventorySetComponents(connection, id, []);
      }
      await syncInventoryLowStockNotificationForItem(
        id,
        connection
      );
      return { image, oldImage, oldQty, quantity: finalQty, components: validatedSet.components };
    });

    if (saved.oldImage && saved.oldImage !== saved.image) safeDeleteUploadFile(saved.oldImage);
    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "edit", module: "inventory", target_id: id, target_name: item_name, details: `Updated inventory item "${item_name}" (qty: ${saved.quantity}, price: ${itemPrice})` });
    if (saved.oldQty !== saved.quantity) logInventoryMovement({ inventory_id: id, movement_type: "adjustment", quantity: saved.quantity - saved.oldQty, stock_before: saved.oldQty, stock_after: saved.quantity, reference_type: "admin_inventory", reference_id: id, notes: `Manual stock adjustment for ${item_name}`, created_by: actor.name });
    return res.json({
      message: "Inventory updated successfully", image: saved.image, item_type: normalizedItemType,
      pieces_per_pack: unitDetails.piecesPerPack, set_contents: unitDetails.setContents,
      capacity_per_set: setCapacity, set_components: saved.components,
      calculated_set_quantity: isCompositeRentalSet ? saved.quantity : null,
      is_event_addon: allowEventAddon, ai_builder_enabled: allowAiBuilder, is_visible: visibleToCustomers,
      description: cleanDescription, size_options: cleanSizeOptions, color_options: cleanColorOptions,
      is_customizable: allowCustomization, customization_note: cleanCustomizationNote
    });
  } catch (error) {
    if (uploadedImage) safeDeleteUploadFile(uploadedImage);
    if (DEBUG) logServerError("update inventory item", error);
    return res.status(Number(error?.statusCode) || 500).json({ message: error?.statusCode ? error.message : "Unable to update the inventory item right now." });
  }
});

module.exports = {
  inventoryItemWriteRoutes
};
