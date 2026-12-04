const express = require("express");
const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const { requireBackOffice, getBackOfficeActor } = require("../../middleware/auth");
const { logAdminActivity } = require("../../services/admin/admin-activity");
const { secureSingleImageUpload } = require("../../middleware/uploads");
const { normalizeVariantText } = require("../../utils/inventory/inventory-variant-text");
const { getInventoryStatus } = require("../../utils/inventory/inventory-stock-status");
const { assertProductAdjustment } = require("../../services/inventory/product-stock-holds");
const { syncInventoryLowStockNotificationForItem } = require("../../services/notifications/inventory-alerts");
const inventoryVariantRoutes = express.Router();
async function syncVariantAlert(connection, inventoryId) {
  await syncInventoryLowStockNotificationForItem(
    inventoryId,
    connection
  );
}
function input(req) {
  const data = { color: normalizeVariantText(req.body.color), size: normalizeVariantText(req.body.size),
    quantity: Number(req.body.quantity || 0), priceAdjustment: Number(req.body.price_adjustment || 0) };
  if (!data.color && !data.size) throw Object.assign(new Error("Variant color or size is required."), { statusCode: 400 });
  if (!Number.isSafeInteger(data.quantity) || data.quantity < 0) throw Object.assign(new Error("Variant quantity must be a whole number of 0 or greater."), { statusCode: 400 });
  if (!Number.isFinite(data.priceAdjustment)) throw Object.assign(new Error("Invalid price adjustment."), { statusCode: 400 });
  return data;
}
function respondError(res, error) {
  const referenced = ['ER_ROW_IS_REFERENCED', 'ER_ROW_IS_REFERENCED_2'].includes(error.code);
  return res.status(referenced ? 409 : error.statusCode || 500).json({ message: referenced
    ? 'This variant has order or reservation history and cannot be deleted.'
    : error.statusCode ? error.message : 'Unable to update the inventory variant right now.' });
}
inventoryVariantRoutes.post('/inventory/:id/variants', requireBackOffice, secureSingleImageUpload('image'), async (req, res) => {
  try {
    const data = input(req), inventoryId = Number(req.params.id);
    const image = req.file ? `/uploads/${req.file.filename}` : null;
    const status = getInventoryStatus(data.quantity);
    const variant = await withDbTransaction(async connection => {
      const parents = await transactionQuery(connection, 'SELECT id FROM inventory WHERE id = ? FOR UPDATE', [inventoryId]);
      if (!parents.length) throw Object.assign(new Error('Inventory item not found.'), { statusCode: 404 });
      await transactionQuery(connection, 'SELECT id FROM inventory_variants WHERE inventory_id = ? ORDER BY id FOR UPDATE', [inventoryId]);
      await assertProductAdjustment(connection, inventoryId, { addingVariant: true });
      const result = await transactionQuery(connection,
        'INSERT INTO inventory_variants (inventory_id, color, size, quantity, price_adjustment, image, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [inventoryId, data.color || null, data.size || null, data.quantity, data.priceAdjustment, image, status]);
      await syncVariantAlert(connection, inventoryId);
      return { id: result.insertId, inventory_id: inventoryId, color: data.color, size: data.size,
        quantity: data.quantity, price_adjustment: data.priceAdjustment, image, status };
    });
    const actor = getBackOfficeActor(req);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: `${actor.name} (${actor.role})`,
      action_type: 'inventory_variant_created',
      module: 'inventory',
      target_id: variant.id,
      target_name: `Inventory #${inventoryId} variant`,
      details: `Created variant ${data.color || 'No color'} / ${data.size || 'No size'} with quantity ${data.quantity}.`
    });
    return res.json({ message: 'Variant added successfully.', variant });
  } catch (error) { return respondError(res, error); }
});
inventoryVariantRoutes.put('/inventory-variants/:variantId', requireBackOffice, secureSingleImageUpload('image'), async (req, res) => {
  try {
    const data = input(req), variantId = Number(req.params.variantId);
    const refs = await dbQuery('SELECT inventory_id FROM inventory_variants WHERE id = ?', [variantId]);
    if (!refs.length) return res.status(404).json({ message: 'Variant not found.' });
    const saved = await withDbTransaction(async connection => {
      await transactionQuery(connection, 'SELECT id FROM inventory WHERE id = ? FOR UPDATE', [refs[0].inventory_id]);
      const variants = await transactionQuery(connection, 'SELECT * FROM inventory_variants WHERE id = ? FOR UPDATE', [variantId]);
      if (!variants.length) throw Object.assign(new Error('Variant not found.'), { statusCode: 404 });
      await assertProductAdjustment(connection, refs[0].inventory_id, { variantId, quantity: data.quantity });
      const image = req.file ? `/uploads/${req.file.filename}` : String(req.body.remove_image || '0') === '1' ? null : variants[0].image;
      const status = getInventoryStatus(data.quantity);
      await transactionQuery(connection, 'UPDATE inventory_variants SET color = ?, size = ?, quantity = ?, price_adjustment = ?, image = ?, status = ? WHERE id = ?',
        [data.color || null, data.size || null, data.quantity, data.priceAdjustment, image, status, variantId]);
      await syncVariantAlert(connection, refs[0].inventory_id);
      return { image, status };
    });
    const actor = getBackOfficeActor(req);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: `${actor.name} (${actor.role})`,
      action_type: 'inventory_variant_updated',
      module: 'inventory',
      target_id: variantId,
      target_name: `Inventory #${refs[0].inventory_id} variant`,
      details: `Updated variant ${data.color || 'No color'} / ${data.size || 'No size'} to quantity ${data.quantity}.`
    });
    return res.json({ message: 'Variant updated successfully.', ...saved });
  } catch (error) { return respondError(res, error); }
});
inventoryVariantRoutes.delete('/inventory-variants/:variantId', requireBackOffice, async (req, res) => {
  try {
    const variantId = Number(req.params.variantId);
    const refs = await dbQuery('SELECT inventory_id FROM inventory_variants WHERE id = ?', [variantId]);
    if (!refs.length) return res.status(404).json({ message: 'Variant not found.' });
    await withDbTransaction(async connection => {
      await transactionQuery(connection, 'SELECT id FROM inventory WHERE id = ? FOR UPDATE', [refs[0].inventory_id]);
      await transactionQuery(connection, 'SELECT id FROM inventory_variants WHERE id = ? FOR UPDATE', [variantId]);
      await assertProductAdjustment(connection, refs[0].inventory_id, { variantId, quantity: 0 });
      await transactionQuery(connection, 'DELETE FROM inventory_variants WHERE id = ?', [variantId]);
      await syncVariantAlert(connection, refs[0].inventory_id);
    });
    const actor = getBackOfficeActor(req);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: `${actor.name} (${actor.role})`,
      action_type: 'inventory_variant_deleted',
      module: 'inventory',
      target_id: variantId,
      target_name: `Inventory #${refs[0].inventory_id} variant`,
      details: `Deleted inventory variant #${variantId}.`
    });
    return res.json({ message: 'Variant deleted successfully.' });
  } catch (error) { return respondError(res, error); }
});
module.exports = { inventoryVariantRoutes };
