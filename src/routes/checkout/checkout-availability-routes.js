const express = require("express");

const {
  dbQuery
} = require(
  "../../database/query"
);

const {
  normalizeDateOnly
} = require(
  "../../utils/shared/date-time"
);

const {
  logServerError
} = require(
  "../../utils/shared/logger"
);

const checkoutAvailabilityRoutes =
  express.Router();

checkoutAvailabilityRoutes.post(
  "/check-availability",
  async (req, res) => {
    try {
      const {
        event_date,
        event_end_date,
        items
      } = req.body || {};

      const startDate =
        normalizeDateOnly(
          event_date
        );

      if (!startDate) {
        return res.status(400).json({
          available: false,
          message:
            "event_date is required."
        });
      }

      const endDate =
        normalizeDateOnly(
          event_end_date
        ) || startDate;

      const submittedItems =
        Array.isArray(items)
          ? items
          : [];

      const checkItems =
        Array.from(
          submittedItems.reduce(
            (map, item) => {
              const id =
                Number(
                  item.inventory_id
                );

              if (!id) {
                return map;
              }

              const current =
                map.get(id);

              if (current) {
                current.qty +=
                  Math.max(
                    1,
                    Number(
                      item.qty || 1
                    )
                  );
              } else {
                map.set(
                  id,
                  {
                    ...item,
                    inventory_id: id,
                    qty:
                      Math.max(
                        1,
                        Number(
                          item.qty ||
                          1
                        )
                      )
                  }
                );
              }

              return map;
            },
            new Map()
          ).values()
        );

      if (
        !checkItems.length
      ) {
        return res.json({
          available: true,
          message:
            "No items to check."
        });
      }

      const inventoryIds =
        checkItems
          .map(
            item =>
              Number(
                item.inventory_id
              )
          )
          .filter(
            id =>
              id > 0
          );

      if (
        !inventoryIds.length
      ) {
        return res.json({
          available: true,
          message:
            "No valid inventory IDs."
        });
      }

      const stockRows =
        await dbQuery(
          "SELECT id, item_name, quantity, item_type FROM inventory WHERE id IN (?)",
          [inventoryIds]
        );

      const stockMap = {};

      for (
        const row
        of stockRows || []
      ) {
        stockMap[
          Number(row.id)
        ] = {
          item_name:
            row.item_name,
          quantity:
            Number(
              row.quantity || 0
            ),
          item_type:
            row.item_type || ""
        };
      }

      const reservedRows =
        await dbQuery(
          `SELECT bi.inventory_id, SUM(bi.qty) AS reserved_qty
           FROM booking_items bi
           JOIN bookings b ON bi.booking_id = b.id
           WHERE b.status NOT IN ('awaiting_payment', 'cancelled')
             AND bi.inventory_id IN (?)
             AND (
               DATE(b.event_date) <= ?
               AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?
             )
           GROUP BY bi.inventory_id`,
          [
            inventoryIds,
            endDate,
            startDate
          ]
        );

      const pendingReservedMap =
        {};

      for (
        const row
        of reservedRows || []
      ) {
        pendingReservedMap[
          Number(
            row.inventory_id
          )
        ] =
          Number(
            row.reserved_qty ||
            0
          );
      }

      const blockedItems = [];

      for (
        const item
        of checkItems
      ) {
        const inventoryId =
          Number(
            item.inventory_id
          );

        const neededQty =
          Math.max(
            1,
            Number(
              item.qty || 1
            )
          );

        const stock =
          stockMap[inventoryId];

        if (!stock) {
          blockedItems.push({
            inventory_id:
              inventoryId,
            item_name:
              item.item_name ||
              "Unknown item",
            reason:
              "Item not found in catalog."
          });

          continue;
        }

        const pendingReserved =
          stock.item_type ===
            "for_sale"
            ? 0
            : pendingReservedMap[
                inventoryId
              ] || 0;

        const effectiveAvailable =
          stock.quantity -
          pendingReserved;

        if (
          effectiveAvailable <
          neededQty
        ) {
          blockedItems.push({
            inventory_id:
              inventoryId,

            item_name:
              stock.item_name,

            reason:
              effectiveAvailable <=
              0
                ? `${stock.item_name} is fully booked on the selected date(s).`
                : `Only ${effectiveAvailable} unit(s) of "${stock.item_name}" are available for the selected date(s), but ${neededQty} was requested.`
          });
        }
      }

      if (
        blockedItems.length
      ) {
        return res.status(409).json({
          available: false,
          message:
            "Some selected items are unavailable for the chosen date(s).",
          blocked_items:
            blockedItems
        });
      }

      return res.json({
        available: true,
        message:
          "All selected items are available."
      });
    } catch (error) {
      logServerError(
        "check rental availability",
        error
      );

      return res.status(500).json({
        available: false,
        message:
          "Availability check failed."
      });
    }
  }
);

module.exports = {
  checkoutAvailabilityRoutes
};