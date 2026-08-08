const express = require("express");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  qrActionIpLimiter,
  qrActionTokenLimiter,
  requireValidQrToken
} = require("../../middleware/qr");

const {
  logServerError
} = require("../../utils/shared/logger");

function createBookingReturnRoutes({
  normalizeStaffActorName,
  verifyStaffScanPin,
  createQrActionError,
  logInventoryMovement,
  logAdminActivity
} = {}) {
  function normalizeSubmittedReturnItems(
    value
  ) {
    if (
      !Array.isArray(value) ||
      value.length > 500
    ) {
      throw createQrActionError(
        400,
        "Invalid return item details."
      );
    }

    const seenIds = new Set();

    return value.map((item) => {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item)
      ) {
        throw createQrActionError(
          400,
          "Invalid return item details."
        );
      }

      const bookingItemId =
        Number(
          item.booking_item_id ??
          item.id
        );

      if (
        !Number.isInteger(
          bookingItemId
        ) ||
        bookingItemId <= 0 ||
        seenIds.has(bookingItemId)
      ) {
        throw createQrActionError(
          400,
          "Invalid return item details."
        );
      }

      seenIds.add(bookingItemId);

      const readQuantity = (
        ...keys
      ) => {
        const key = keys.find(
          (candidate) =>
            item[candidate] !==
            undefined
        );

        if (!key) {
          return undefined;
        }

        const quantity =
          Number(item[key]);

        if (
          !Number.isInteger(
            quantity
          ) ||
          quantity < 0
        ) {
          throw createQrActionError(
            400,
            "Invalid return item details."
          );
        }

        return quantity;
      };

      const itemNotes =
        String(
          item.return_notes || ""
        ).trim();

      if (
        itemNotes.length > 500
      ) {
        throw createQrActionError(
          400,
          "Return notes must be 500 characters or fewer."
        );
      }

      return {
        bookingItemId,

        qtyReturned:
          readQuantity(
            "qty_returned",
            "returned_qty"
          ),

        qtyDamaged:
          readQuantity(
            "qty_damaged",
            "damaged_qty"
          ),

        qtyLost:
          readQuantity(
            "qty_lost",
            "lost_qty"
          ),

        returnNotes:
          itemNotes
      };
    });
  }

  const bookingReturnRoutes =
    express.Router();

  bookingReturnRoutes.post(
    "/booking-verification/:token/return",
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    async (req, res) => {
      const returnedBy =
        normalizeStaffActorName(
          req.body?.returned_by ||
          req.body?.staff_name
        );

      if (!returnedBy) {
        return res.status(400).json({
          message:
            "Enter a valid staff name."
        });
      }

      const authorization =
        verifyStaffScanPin(
          req.body?.staff_pin
        );

      if (!authorization.ok) {
        return res
          .status(
            authorization.statusCode
          )
          .json({
            message:
              authorization.message
          });
      }

      const returnNotes =
        String(
          req.body?.return_notes ||
          ""
        ).trim();

      if (
        returnNotes.length > 500
      ) {
        return res.status(400).json({
          message:
            "Return notes must be 500 characters or fewer."
        });
      }

      let submittedItems;

      try {
        const submittedSource =
          req.body?.items !==
          undefined
            ? req.body.items
            : req.body
                ?.return_items !==
              undefined
              ? req.body.return_items
              : [];

        submittedItems =
          normalizeSubmittedReturnItems(
            submittedSource
          );
      } catch (error) {
        return res
          .status(
            error.statusCode ||
            400
          )
          .json({
            message:
              error.message ||
              "Invalid return item details."
          });
      }

      try {
        const result =
          await withDbTransaction(
            async (connection) => {
              const bookings =
                await transactionQuery(
                  connection,
                  `SELECT
                     id,
                     booking_code,
                     release_status,
                     return_status,
                     status
                   FROM bookings
                   WHERE booking_qr_token = ?
                   LIMIT 1
                   FOR UPDATE`,
                  [req.qrToken]
                );

              if (
                !bookings.length
              ) {
                throw createQrActionError(
                  404,
                  INVALID_QR_MESSAGE
                );
              }

              const booking =
                bookings[0];

              if (
                String(
                  booking
                    .release_status ||
                  ""
                ).toLowerCase() !==
                "delivered"
              ) {
                throw createQrActionError(
                  400,
                  "This booking must be marked as delivered before it can be marked as returned."
                );
              }

              if (
                String(
                  booking
                    .return_status ||
                  ""
                ).toLowerCase() ===
                "returned"
              ) {
                if (
                  String(
                    booking.status ||
                    ""
                  ).toLowerCase() !==
                  "completed"
                ) {
                  await transactionQuery(
                    connection,
                    `UPDATE bookings
                     SET status =
                       'completed'
                     WHERE id = ?`,
                    [booking.id]
                  );
                }

                return {
                  booking,
                  alreadyCompleted:
                    true,
                  allAccounted:
                    true
                };
              }

              const returnItems =
                await transactionQuery(
                  connection,
                  `SELECT
                     bi.id,
                     bi.inventory_id,
                     bi.qty,
                     bi.qty_released,
                     bi.qty_returned,
                     bi.qty_damaged,
                     bi.qty_lost,
                     bi.return_status,
                     i.quantity
                   FROM booking_items bi
                   INNER JOIN inventory i
                     ON bi.inventory_id =
                       i.id
                   WHERE bi.booking_id = ?
                     AND LOWER(
                       i.item_type
                     ) <> 'for_sale'
                   FOR UPDATE`,
                  [booking.id]
                );

              const knownIds =
                new Set(
                  (
                    returnItems || []
                  ).map(
                    (item) =>
                      Number(item.id)
                  )
                );

              if (
                submittedItems.some(
                  (item) =>
                    !knownIds.has(
                      item.bookingItemId
                    )
                )
              ) {
                throw createQrActionError(
                  400,
                  "Invalid return item details."
                );
              }

              const submittedById =
                new Map(
                  submittedItems.map(
                    (item) => [
                      item.bookingItemId,
                      item
                    ]
                  )
                );

              const inventoryColumnRows =
                await transactionQuery(
                  connection,
                  "SHOW COLUMNS FROM inventory"
                );

              const inventoryColumns =
                new Set(
                  (
                    inventoryColumnRows ||
                    []
                  ).map(
                    (row) => row.Field
                  )
                );

              let allAccounted =
                true;

              for (
                const item of
                returnItems || []
              ) {
                const itemId =
                  Number(item.id);

                const hasSubmittedDetails =
                  submittedById.has(
                    itemId
                  );

                const submitted =
                  submittedById.get(
                    itemId
                  ) || {};

                const releasedQty =
                  Number(
                    item.qty_released ||
                    item.qty ||
                    0
                  );

                const existingReturned =
                  Number(
                    item.qty_returned ||
                    0
                  );

                const existingDamaged =
                  Number(
                    item.qty_damaged ||
                    0
                  );

                const existingLost =
                  Number(
                    item.qty_lost ||
                    0
                  );

                const hasExistingReturn =
                  existingReturned > 0 ||
                  existingDamaged > 0 ||
                  existingLost > 0 ||
                  String(
                    item.return_status ||
                    ""
                  ).toLowerCase() ===
                    "partial_return";

                const qtyDamaged =
                  hasSubmittedDetails
                    ? (
                        submitted
                          .qtyDamaged ??
                        existingDamaged
                      )
                    : existingDamaged;

                const qtyLost =
                  hasSubmittedDetails
                    ? (
                        submitted
                          .qtyLost ??
                        existingLost
                      )
                    : existingLost;

                const qtyReturned =
                  hasSubmittedDetails
                    ? (
                        submitted
                          .qtyReturned ??
                        existingReturned
                      )
                    : hasExistingReturn
                      ? Math.max(
                          existingReturned,
                          releasedQty -
                            qtyDamaged -
                            qtyLost
                        )
                      : releasedQty;

                const accountedQty =
                  qtyReturned +
                  qtyDamaged +
                  qtyLost;

                if (
                  accountedQty >
                  releasedQty
                ) {
                  throw createQrActionError(
                    400,
                    "Return quantities cannot exceed the released quantity."
                  );
                }

                const returnedDelta =
                  qtyReturned -
                  existingReturned;

                const damagedDelta =
                  qtyDamaged -
                  existingDamaged;

                const lostDelta =
                  qtyLost -
                  existingLost;

                if (
                  returnedDelta < 0 ||
                  damagedDelta < 0 ||
                  lostDelta < 0
                ) {
                  throw createQrActionError(
                    400,
                    "Previously recorded return quantities cannot be reduced."
                  );
                }

                if (
                  accountedQty <
                    releasedQty ||
                  qtyDamaged > 0 ||
                  qtyLost > 0
                ) {
                  allAccounted =
                    false;
                }

                const itemNotes =
                  submitted
                    .returnNotes ||
                  returnNotes;

                await transactionQuery(
                  connection,
                  `UPDATE booking_items
                   SET
                     qty_returned = ?,
                     qty_damaged = ?,
                     qty_lost = ?,
                     return_status = ?,
                     return_notes = ?,
                     returned_at = NOW()
                   WHERE id = ?`,
                  [
                    qtyReturned,
                    qtyDamaged,
                    qtyLost,

                    accountedQty >=
                      releasedQty &&
                    qtyDamaged === 0 &&
                    qtyLost === 0
                      ? "returned"
                      : "partial_return",

                    itemNotes || null,
                    item.id
                  ]
                );

                if (
                  damagedDelta > 0 &&
                  inventoryColumns.has(
                    "damaged_quantity"
                  )
                ) {
                  await transactionQuery(
                    connection,
                    `UPDATE inventory
                     SET damaged_quantity =
                       COALESCE(
                         damaged_quantity,
                         0
                       ) + ?
                     WHERE id = ?`,
                    [
                      damagedDelta,
                      item.inventory_id
                    ]
                  );
                }

                if (
                  lostDelta > 0 &&
                  inventoryColumns.has(
                    "lost_quantity"
                  )
                ) {
                  await transactionQuery(
                    connection,
                    `UPDATE inventory
                     SET lost_quantity =
                       COALESCE(
                         lost_quantity,
                         0
                       ) + ?
                     WHERE id = ?`,
                    [
                      lostDelta,
                      item.inventory_id
                    ]
                  );
                }

                const movementBase = {
                  inventory_id:
                    item.inventory_id,

                  stock_before:
                    Number(
                      item.quantity || 0
                    ),

                  stock_after:
                    Number(
                      item.quantity || 0
                    ),

                  reference_type:
                    "booking",

                  reference_id:
                    booking.id,

                  created_by:
                    returnedBy,

                  connection,

                  required: true
                };

                if (
                  returnedDelta > 0
                ) {
                  await logInventoryMovement({
                    ...movementBase,

                    movement_type:
                      "returned",

                    quantity:
                      returnedDelta,

                    notes:
                      itemNotes ||
                      (
                        `Returned for booking ` +
                        `${booking.booking_code}`
                      )
                  });
                }

                if (
                  damagedDelta > 0
                ) {
                  await logInventoryMovement({
                    ...movementBase,

                    movement_type:
                      "damaged",

                    quantity:
                      damagedDelta,

                    notes:
                      itemNotes ||
                      (
                        `Damaged return for booking ` +
                        `${booking.booking_code}`
                      )
                  });
                }

                if (
                  lostDelta > 0
                ) {
                  await logInventoryMovement({
                    ...movementBase,

                    movement_type:
                      "lost",

                    quantity:
                      lostDelta,

                    notes:
                      itemNotes ||
                      (
                        `Lost return for booking ` +
                        `${booking.booking_code}`
                      )
                  });
                }
              }

              await transactionQuery(
                connection,
                `UPDATE bookings
                 SET
                   return_status = ?,
                   returned_at = NOW(),
                   returned_by = ?,
                   return_notes = ?,
                   status = ?
                 WHERE id = ?`,
                [
                  allAccounted
                    ? "returned"
                    : "partial_return",

                  returnedBy,
                  returnNotes || null,

                  allAccounted
                    ? "completed"
                    : booking.status,

                  booking.id
                ]
              );

              return {
                booking,
                alreadyCompleted:
                  false,
                allAccounted
              };
            }
          );

        if (
          !result.alreadyCompleted
        ) {
          logAdminActivity({
            admin_name:
              returnedBy,

            action_type:
              "edit",

            module:
              "bookings",

            target_id:
              result.booking.id,

            target_name:
              result.booking
                .booking_code,

            details:
              "QR scan return confirmation completed. Rental quantities remain tracked by returned, damaged, and lost status."
          });
        }

        return res.json({
          success: true,

          message:
            result.alreadyCompleted
              ? (
                  `Booking ` +
                  `${result.booking.booking_code} ` +
                  `is already marked as returned and completed.`
                )
              : result.allAccounted
                ? (
                    `Booking ` +
                    `${result.booking.booking_code} ` +
                    `marked as returned and completed.`
                  )
                : (
                    `Booking ` +
                    `${result.booking.booking_code} ` +
                    `marked as partially returned.`
                  )
        });
      } catch (error) {
        if (
          !error?.isPublicQrError
        ) {
          logServerError(
            "mark QR booking as returned",
            error
          );
        }

        return res
          .status(
            error?.isPublicQrError
              ? error.statusCode
              : 500
          )
          .json({
            message:
              error?.isPublicQrError
                ? error.message
                : (
                    "Unable to mark the booking " +
                    "as returned right now."
                  )
          });
      }
    }
  );

  return bookingReturnRoutes;
}

module.exports = {
  createBookingReturnRoutes
};