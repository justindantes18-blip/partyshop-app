const express = require("express");

const {
  loadOptionalSessionUser
} = require("../../middleware/auth");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  dbQuery
} = require("../../database/query");

const {
  normalizeDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  getInventoryStatus
} = require("../../utils/inventory/inventory-stock-status");

const {
  DEBUG
} = require("../../utils/shared/logger");

const inventoryCatalogRoutes = express.Router();

inventoryCatalogRoutes.get(
  "/inventory",
  loadOptionalSessionUser,
  async (req, res) => {
  const hasBackOfficeAccess = BACKOFFICE_ROLES.has(req.authUser?.role);
  try {
    const columnRows = await dbQuery("SHOW COLUMNS FROM inventory");
    const columns = new Set((columnRows || []).map(row => row.Field));
    const optional = (column, fallback, alias = column) =>
      columns.has(column) ? column : `${fallback} AS ${alias}`;

    const items = await dbQuery(
      `SELECT
        id,
        item_name,
        category,
        description,
        quantity,
        ${optional("pieces_per_pack", "NULL", "pieces_per_pack")},
        ${optional("set_contents", "NULL", "set_contents")},
        ${optional("capacity_per_set", "NULL", "capacity_per_set")},
        ${optional("base_quantity", "quantity", "base_quantity")},
        ${optional("low_stock_threshold", "10", "low_stock_threshold")},
        ${optional("damaged_quantity", "0", "damaged_quantity")},
        ${optional("lost_quantity", "0", "lost_quantity")},
        ${optional("is_event_addon", "0", "is_event_addon")},
        ${optional("ai_builder_enabled", "0", "ai_builder_enabled")},
        ${optional("is_visible", "1", "is_visible")},
        COALESCE((
          SELECT SUM(
            GREATEST(
              0,
              COALESCE(bi.qty, 0)
              - COALESCE(bi.qty_returned, 0)
              - COALESCE(bi.qty_damaged, 0)
              - COALESCE(bi.qty_lost, 0)
            )
          )
          FROM booking_items bi
          JOIN bookings b ON b.id = bi.booking_id
          WHERE bi.inventory_id = inventory.id
            AND LOWER(COALESCE(b.status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled', 'completed')
        ), 0) AS reserved_quantity,
        COALESCE((
          SELECT SUM(COALESCE(bi.qty_damaged, 0) + COALESCE(bi.qty_lost, 0))
          FROM booking_items bi
          WHERE bi.inventory_id = inventory.id
        ), 0) AS damaged_lost_qty,
        price,
        price_unit,
        item_type,
        COALESCE(is_customizable, 0) AS is_customizable,
        COALESCE(customization_note, '') AS customization_note,
        image,
        status,
        created_at
       FROM inventory
       ORDER BY id DESC`
    );

    if (!items.length) return res.json([]);

    const ids = items.map(item => item.id);
    const variants = await dbQuery(
      `SELECT
        id,
        inventory_id,
        color,
        size,
        quantity,
        price_adjustment,
        image,
        status
       FROM inventory_variants
       WHERE inventory_id IN (?)
       ORDER BY id ASC`,
      [ids]
    );

    const productHolds = await require('../../services/inventory/product-stock-holds').protectedProductLines(null, ids);
    const heldQuantity = (inventoryId, variantId = null) => productHolds.filter(row =>
      Number(row.inventory_id) === Number(inventoryId) && Number(row.variant_id || 0) === Number(variantId || 0)
    ).reduce((sum, row) => sum + Number(row.qty), 0);
    const variantsByInventory = {};
    (variants || []).forEach(variant => {
      const inventoryId = Number(variant.inventory_id);
      if (!variantsByInventory[inventoryId]) variantsByInventory[inventoryId] = [];
      variantsByInventory[inventoryId].push({
        id: variant.id,
        inventory_id: variant.inventory_id,
        color: variant.color || "",
        size: variant.size || "",
        quantity: Number(variant.quantity || 0),
        reserved_quantity: heldQuantity(inventoryId, variant.id),
        available_quantity: Math.max(0, Number(variant.quantity || 0) - heldQuantity(inventoryId, variant.id)),
        price_adjustment: Number(variant.price_adjustment || 0),
        image: variant.image || "",
        status: variant.status || "available"
      });
    });

    const operationalItems = items.map(item => {
      const isProduct = String(item.item_type).toLowerCase() === 'for_sale';
      const reservedQuantity = isProduct
        ? productHolds.filter(row => Number(row.inventory_id) === Number(item.id)).reduce((sum, row) => sum + Number(row.qty), 0)
        : Number(item.reserved_quantity || 0);
      const itemVariants = variantsByInventory[Number(item.id)] || [];
      const availableProductQuantity = itemVariants.length
        ? itemVariants.filter(variant => ['available','active','low'].includes(String(variant.status).toLowerCase()))
          .reduce((sum, variant) => sum + variant.available_quantity, 0)
        : Math.max(0, Number(item.quantity || 0) - reservedQuantity);
      const damagedLostQty = Number(item.damaged_lost_qty || 0);
      const damagedQuantity = Number(item.damaged_quantity || 0);
      const lostQuantity = Number(item.lost_quantity || 0);
      const unavailableQty = Math.max(damagedLostQty, damagedQuantity + lostQuantity);
      return {
        ...item,
        description: item.description || "",
        item_type: item.item_type || "for_sale",
        pieces_per_pack: item.pieces_per_pack == null ? null : Number(item.pieces_per_pack),
        set_contents: item.set_contents == null ? null : String(item.set_contents),
        capacity_per_set: item.capacity_per_set == null ? null : Number(item.capacity_per_set),
        low_stock_threshold: Number(item.low_stock_threshold || 10),
        damaged_quantity: damagedQuantity,
        lost_quantity: lostQuantity,
        is_event_addon: normalizeDatabaseFlag(item.is_event_addon),
        ai_builder_enabled: normalizeDatabaseFlag(item.ai_builder_enabled),
        is_visible: normalizeDatabaseFlag(item.is_visible, 1),
        reserved_quantity: reservedQuantity,
        damaged_lost_qty: unavailableQty,
        available_quantity: isProduct ? availableProductQuantity : Math.max(0, Number(item.quantity || 0) - reservedQuantity - unavailableQty),
        is_customizable: Number(item.is_customizable || 0),
        customization_note: item.customization_note || "",
        variants: variantsByInventory[Number(item.id)] || []
      };
    });

    const componentRows = await dbQuery(
      `SELECT set_inventory_id, component_inventory_id, quantity_per_set
       FROM inventory_set_components
       WHERE set_inventory_id IN (?)
       ORDER BY id ASC`,
      [ids]
    );
    const operationalById = new Map(operationalItems.map(item => [Number(item.id), item]));
    operationalItems.forEach(item => {
      item.set_components = [];
      item.calculated_set_quantity = null;
    });
    (componentRows || []).forEach(row => {
      const parent = operationalById.get(Number(row.set_inventory_id));
      const component = operationalById.get(Number(row.component_inventory_id));
      if (!parent || !component) return;
      const quantityPerSet = Number(row.quantity_per_set || 0);
      parent.set_components.push({
        component_inventory_id: Number(component.id),
        component_item_name: component.item_name,
        quantity_per_set: quantityPerSet,
        component_quantity: Number(component.quantity || 0),
        component_available_quantity: Number(component.available_quantity || 0)
      });
    });
    operationalItems.forEach(item => {
      if (!item.set_components.length) return;
      item.calculated_set_quantity = Math.min(...item.set_components.map(component => (
        Math.floor(component.component_available_quantity / Math.max(1, component.quantity_per_set))
      )));
      item.quantity = item.calculated_set_quantity;
      item.base_quantity = item.calculated_set_quantity;
      item.available_quantity = item.calculated_set_quantity;
      item.status = getInventoryStatus(item.calculated_set_quantity);
    });

    if (hasBackOfficeAccess) {
      return res.json(operationalItems);
    }

    const blockedPublicStatuses = new Set(["inactive", "deleted", "archived"]);
    return res.json(
      operationalItems
        .filter(item => (
          Number(item.is_visible ?? 1) === 1
          && !blockedPublicStatuses.has(String(item.status || "").toLowerCase())
        ))
        .map(item => {
          const availableQuantity = Number(item.available_quantity || 0);
          return {
            id: item.id,
            item_name: item.item_name,
            category: item.category,
            description: item.description,
            quantity: availableQuantity,
            available_quantity: availableQuantity,
            price: item.price,
            price_unit: item.price_unit,
            pieces_per_pack: item.pieces_per_pack,
            set_contents: item.set_contents,
            capacity_per_set: item.capacity_per_set,
            calculated_set_quantity: item.calculated_set_quantity,
            set_components: item.set_components.map(component => ({
              component_item_name: component.component_item_name,
              quantity_per_set: component.quantity_per_set
            })),
            item_type: item.item_type,
            is_customizable: item.is_customizable,
            customization_note: item.customization_note,
            image: item.image,
            status: item.status,
            variants: (Array.isArray(item.variants) ? item.variants : [])
              .filter(variant => (
                !blockedPublicStatuses.has(String(variant.status || "").toLowerCase())
              ))
              .map(variant => ({
                id: variant.id,
                inventory_id: variant.inventory_id,
                color: variant.color,
                size: variant.size,
                quantity: variant.available_quantity,
                available_quantity: variant.available_quantity,
                price_adjustment: variant.price_adjustment,
                image: variant.image,
                status: variant.status
              }))
          };
        })
    );
  } catch (error) {
    if (DEBUG) {
      console.error("Inventory API failed:", {
        code: error?.code,
        message: error?.message
      });
    }
    return res.status(500).json({
      message: "Unable to load inventory right now."
    });
  }
  }
);

module.exports = {
  inventoryCatalogRoutes
};
