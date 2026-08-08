const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  secureSingleImageUpload
} = require("../../middleware/uploads");

const {
  normalizeVariantText
} = require("../../utils/inventory/inventory-variant-text");

const {
  getInventoryStatus
} = require("../../utils/inventory/inventory-stock-status");

const inventoryVariantRoutes = express.Router();

inventoryVariantRoutes.post(
  "/inventory/:id/variants",
  requireBackOffice,
  secureSingleImageUpload("image"),
  (req, res) => {
    const { id } = req.params;

    const color = normalizeVariantText(req.body.color);
    const size = normalizeVariantText(req.body.size);
    const quantity = Number(req.body.quantity || 0);
    const priceAdjustment = Number(req.body.price_adjustment || 0);

    if (!color && !size) {
      return res.status(400).json({
        message: "Variant color or size is required."
      });
    }

    if (Number.isNaN(quantity) || quantity < 0) {
      return res.status(400).json({
        message: "Variant quantity must be 0 or greater."
      });
    }

    if (Number.isNaN(priceAdjustment)) {
      return res.status(400).json({
        message: "Invalid price adjustment."
      });
    }

    const image = req.file
      ? `/uploads/${req.file.filename}`
      : null;

    const status = getInventoryStatus(quantity);

    db.query(
      "SELECT id FROM inventory WHERE id = ?",
      [id],
      (findErr, rows) => {
        if (findErr) {
          return res.status(500).json({
            message: "Unable to add the inventory variant right now."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message: "Inventory item not found."
          });
        }

        db.query(
          `INSERT INTO inventory_variants
           (inventory_id, color, size, quantity, price_adjustment, image, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            color || null,
            size || null,
            quantity,
            priceAdjustment,
            image,
            status
          ],
          (err, result) => {
            if (err) {
              return res.status(500).json({
                message: "Unable to add the inventory variant right now."
              });
            }

            res.json({
              message: "Variant added successfully.",
              variant: {
                id: result.insertId,
                inventory_id: Number(id),
                color,
                size,
                quantity,
                price_adjustment: priceAdjustment,
                image,
                status
              }
            });
          }
        );
      }
    );
  }
);

inventoryVariantRoutes.put(
  "/inventory-variants/:variantId",
  requireBackOffice,
  secureSingleImageUpload("image"),
  (req, res) => {
    const { variantId } = req.params;

    const color = normalizeVariantText(req.body.color);
    const size = normalizeVariantText(req.body.size);
    const quantity = Number(req.body.quantity || 0);
    const priceAdjustment = Number(req.body.price_adjustment || 0);
    const removeImage = String(req.body.remove_image || "0") === "1";

    if (!color && !size) {
      return res.status(400).json({
        message: "Variant color or size is required."
      });
    }

    if (Number.isNaN(quantity) || quantity < 0) {
      return res.status(400).json({
        message: "Variant quantity must be 0 or greater."
      });
    }

    if (Number.isNaN(priceAdjustment)) {
      return res.status(400).json({
        message: "Invalid price adjustment."
      });
    }

    db.query(
      "SELECT image FROM inventory_variants WHERE id = ?",
      [variantId],
      (findErr, rows) => {
        if (findErr) {
          return res.status(500).json({
            message: "Unable to update the inventory variant right now."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message: "Variant not found."
          });
        }

        let image = rows[0].image || null;

        if (removeImage) {
          image = null;
        }

        if (req.file) {
          image = `/uploads/${req.file.filename}`;
        }

        const status = getInventoryStatus(quantity);

        db.query(
          `UPDATE inventory_variants
           SET color = ?,
               size = ?,
               quantity = ?,
               price_adjustment = ?,
               image = ?,
               status = ?
           WHERE id = ?`,
          [
            color || null,
            size || null,
            quantity,
            priceAdjustment,
            image,
            status,
            variantId
          ],
          err => {
            if (err) {
              return res.status(500).json({
                message: "Unable to update the inventory variant right now."
              });
            }

            res.json({
              message: "Variant updated successfully.",
              image,
              status
            });
          }
        );
      }
    );
  }
);

inventoryVariantRoutes.delete(
  "/inventory-variants/:variantId",
  requireBackOffice,
  (req, res) => {
    const { variantId } = req.params;

    db.query(
      "DELETE FROM inventory_variants WHERE id = ?",
      [variantId],
      (err, result) => {
        if (err) {
          return res.status(500).json({
            message: "Unable to delete the inventory variant right now."
          });
        }

        if (!result.affectedRows) {
          return res.status(404).json({
            message: "Variant not found."
          });
        }

        res.json({
          message: "Variant deleted successfully."
        });
      }
    );
  }
);

module.exports = {
  inventoryVariantRoutes
};