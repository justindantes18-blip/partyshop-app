const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const inventoryDeleteRoutes = express.Router();

inventoryDeleteRoutes.delete(
  "/inventory/:id",
  requireBackOffice,
  (req, res) => {
    const { id } = req.params;
    const actor = getBackOfficeActor(req);

    db.query(
      "SELECT item_name FROM inventory WHERE id = ?",
      [id],
      (findErr, rows) => {
        if (findErr) {
          return res.status(500).json({
            message:
              "Unable to delete the inventory item right now."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message: "Item not found"
          });
        }

        const itemName =
          rows[0].item_name ||
          "Unknown Item";

        db.query(
          `SELECT
             (SELECT COUNT(*) FROM package_items WHERE inventory_id = ?) AS package_count,
             (SELECT COUNT(*) FROM booking_items WHERE inventory_id = ?) AS booking_count,
             (SELECT COUNT(*) FROM inventory_set_components WHERE component_inventory_id = ?) AS rental_set_count`,
          [id, id, id],
          (usageErr, usageRows) => {
            if (usageErr) {
              return res.status(500).json({
                message:
                  "Unable to check whether this inventory item can be deleted."
              });
            }

            const usage =
              usageRows[0] || {};

            if (
              Number(
                usage.rental_set_count ||
                0
              ) > 0
            ) {
              return res.status(409).json({
                message:
                  "This rental asset is used by a rental set. Remove it from the set before deleting it."
              });
            }

            if (
              Number(
                usage.package_count ||
                0
              ) > 0 ||
              Number(
                usage.booking_count ||
                0
              ) > 0
            ) {
              return res.status(409).json({
                message:
                  "This item cannot be deleted because it is used in packages or bookings."
              });
            }

            db.query(
              "DELETE FROM inventory WHERE id = ?",
              [id],
              (err, result) => {
                if (err) {
                  if (
                    [
                      "ER_ROW_IS_REFERENCED",
                      "ER_ROW_IS_REFERENCED_2"
                    ].includes(err.code)
                  ) {
                    return res.status(409).json({
                      message:
                        "This rental asset is used by a rental set. Remove it from the set before deleting it."
                    });
                  }

                  return res.status(500).json({
                    message:
                      "Unable to delete the inventory item right now."
                  });
                }

                if (!result.affectedRows) {
                  return res.status(404).json({
                    message:
                      "Item not found"
                  });
                }

                logAdminActivity({
                  admin_id:
                    actor.id,
                  admin_name:
                    actor.name,
                  action_type:
                    "delete",
                  module:
                    "inventory",
                  target_id:
                    id,
                  target_name:
                    itemName,
                  details:
                    `Deleted inventory item "${itemName}"`
                });

                res.json({
                  message:
                    "Item deleted successfully"
                });
              }
            );
          }
        );
      }
    );
  }
);

module.exports = {
  inventoryDeleteRoutes
};