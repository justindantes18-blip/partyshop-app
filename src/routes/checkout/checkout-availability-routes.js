const { businessClosures, validateScheduleRange } = require("../../services/booking/business-closures");
const express = require("express");

const {
  dbQuery
} = require(
  "../../database/query"
);

const {
  strictDateOnly: normalizeDateOnly
} = require(
  "../../utils/shared/date-time"
);

const {
  logServerError
} = require(
  "../../utils/shared/logger"
);

const {
  createBookingAvailabilitySnapshotLoader
} = require(
  "../../services/booking/booking-availability"
);

const {
  expireStaleRentalCheckoutHolds
} = require(
  "../../services/booking/rental-checkout-holds"
);

const loadPublicAvailabilitySnapshot =
  createBookingAvailabilitySnapshotLoader({
    query: (_connection, sql, params) => dbQuery(sql, params),
    lockRows: false
  });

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

      validateScheduleRange(startDate, event_end_date || startDate);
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

      await expireStaleRentalCheckoutHolds({
        inventoryIds,
        startDate,
        endDate
      });

      const availability =
        await loadPublicAvailabilitySnapshot(
          null,
          inventoryIds,
          startDate,
          endDate
        );

      if ([...availability.values()].some(stock => String(stock.item_type || "").toLowerCase() !== "for_sale")) {
        await businessClosures.assertNewBooking({ startDate, endDate, startTime: req.body.event_start_time });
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
          availability.get(inventoryId);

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

        const effectiveAvailable =
          String(stock.item_type || "").toLowerCase() === "for_sale"
            ? Number(stock.physical_quantity || 0)
            : Number(stock.available_quantity || 0);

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
      if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ available: false, message: error.message, code: error.code });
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
