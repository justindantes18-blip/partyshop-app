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

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  queueBookingRealtimeEventAfterCommit
} = require("../../services/realtime/booking-realtime");

const {
  tryAutoCompleteBookingFromQr
} = require("../../services/booking/booking-qr-auto-completion");

const {
  assertPostEventFulfillmentAvailable
} = require("../../services/booking/booking-fulfillment");

function defaultReturnValidationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function normalizeSubmittedReturnItems(
  value,
  createValidationError = defaultReturnValidationError
) {
  if (!Array.isArray(value) || value.length > 500) {
    throw createValidationError("Invalid return item details.");
  }

  const seenIds = new Set();

  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw createValidationError("Invalid return item details.");
    }

    const bookingItemId = Number(
      item.bookingItemId ?? item.booking_item_id ?? item.id
    );

    if (
      !Number.isSafeInteger(bookingItemId) ||
      bookingItemId <= 0 ||
      seenIds.has(bookingItemId)
    ) {
      throw createValidationError("Invalid return item details.");
    }

    seenIds.add(bookingItemId);

    const readRequiredQuantity = (...keys) => {
      const key = keys.find((candidate) => item[candidate] !== undefined);
      const rawQuantity = key ? item[key] : undefined;
      const quantity = typeof rawQuantity === "number"
        ? rawQuantity
        : typeof rawQuantity === "string" && /^\d+$/.test(rawQuantity.trim())
          ? Number(rawQuantity)
          : NaN;

      if (!Number.isSafeInteger(quantity) || quantity < 0) {
        throw createValidationError(
          "Damaged and lost quantities must be non-negative whole numbers."
        );
      }

      return quantity;
    };

    const itemNotes = String(item.return_notes || "").trim();

    if (itemNotes.length > 500) {
      throw createValidationError(
        "Return notes must be 500 characters or fewer."
      );
    }

    return {
      bookingItemId,
      qtyDamaged: readRequiredQuantity("qty_damaged", "damaged_qty"),
      qtyLost: readRequiredQuantity("qty_lost", "lost_qty"),
      returnNotes: itemNotes
    };
  });
}

function deriveFinalReturnQuantities({
  releasedQty,
  qtyDamaged,
  qtyLost,
  existingReturned = 0,
  existingDamaged = 0,
  existingLost = 0
}) {
  const quantities = [
    releasedQty,
    qtyDamaged,
    qtyLost,
    existingReturned,
    existingDamaged,
    existingLost
  ];

  if (quantities.some((quantity) =>
    !Number.isSafeInteger(quantity) || quantity < 0
  )) {
    throw defaultReturnValidationError(
      "Return quantities must be non-negative whole numbers."
    );
  }

  if (qtyDamaged + qtyLost > releasedQty) {
    throw defaultReturnValidationError(
      "Damaged and lost quantities cannot exceed the released quantity."
    );
  }

  const qtyReturned = releasedQty - qtyDamaged - qtyLost;
  const returnedDelta = qtyReturned - existingReturned;
  const damagedDelta = qtyDamaged - existingDamaged;
  const lostDelta = qtyLost - existingLost;

  if (returnedDelta < 0 || damagedDelta < 0 || lostDelta < 0) {
    throw defaultReturnValidationError(
      "Previously recorded return quantities cannot be reduced."
    );
  }

  return {
    qtyReturned,
    qtyDamaged,
    qtyLost,
    accountedQty: qtyReturned + qtyDamaged + qtyLost,
    returnedDelta,
    damagedDelta,
    lostDelta
  };
}

function validateReturnItemCoverage(
  submittedItems,
  returnItems,
  createValidationError = defaultReturnValidationError
) {
  const knownIds = new Set(
    (returnItems || []).map((item) => Number(item.id))
  );

  if (
    submittedItems.length !== returnItems.length ||
    submittedItems.some((item) => !knownIds.has(item.bookingItemId))
  ) {
    throw createValidationError(
      "Every released rental item must be represented exactly once."
    );
  }
}

function createBookingReturnRoutes({
  createQrActionError,
  logInventoryMovement,
  logAdminActivity,
  notificationWriter = null
} = {}) {
  const bookingReturnRoutes =
    express.Router();

  bookingReturnRoutes.post(
    "/booking-verification/:token/return",
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    requireBackOffice,
    async (req, res) => {
      const actor =
        getBackOfficeActor(req);

      const returnedBy =
        actor.name;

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
            submittedSource,
            (message) =>
              createQrActionError(
                400,
                message
              )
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
                     customer_id,
                     release_status,
                     return_status,
                     status,
                     DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date,
                     TIME_FORMAT(event_end_time, '%H:%i') AS event_end_time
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
                return {
                  booking,
                  alreadyCompleted:
                    true,
                  allAccounted:
                    true
                };
              }

              assertPostEventFulfillmentAvailable(
                booking,
                {
                  createError: (message) =>
                    createQrActionError(409, message)
                }
              );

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
                     AND COALESCE(
                       bi.qty_released,
                       0
                     ) > 0
                   FOR UPDATE`,
                  [booking.id]
                );

              if (
                !returnItems.length
              ) {
                throw createQrActionError(
                  400,
                  "This booking has no released rental items to return."
                );
              }

              validateReturnItemCoverage(
                submittedItems,
                returnItems,
                (message) =>
                  createQrActionError(
                    400,
                    message
                  )
              );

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

              for (
                const item of
                returnItems || []
              ) {
                const itemId =
                  Number(item.id);

                const submitted =
                  submittedById.get(
                    itemId
                  );

                const releasedQty =
                  Number(
                    item.qty_released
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

                let finalQuantities;

                try {
                  finalQuantities =
                    deriveFinalReturnQuantities({
                      releasedQty,
                      qtyDamaged:
                        submitted.qtyDamaged,
                      qtyLost:
                        submitted.qtyLost,
                      existingReturned,
                      existingDamaged,
                      existingLost
                    });
                } catch (error) {
                  throw createQrActionError(
                    400,
                    error.message
                  );
                }

                const {
                  qtyReturned,
                  qtyDamaged,
                  qtyLost,
                  returnedDelta,
                  damagedDelta,
                  lostDelta
                } = finalQuantities;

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

                    "returned",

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
                   return_notes = ?
                 WHERE id = ?`,
                [
                  "returned",

                  returnedBy,
                  returnNotes || null,
                  booking.id
                ]
              );

              queueBookingRealtimeEventAfterCommit(connection, {
                eventName: REALTIME_EVENTS.BOOKING_UPDATED,
                bookingId: booking.id,
                customerId: booking.customer_id
              });

              return {
                booking,
                alreadyCompleted:
                  false,
                allAccounted:
                  true
              };
            }
          );

        if (
          !result.alreadyCompleted
        ) {
          logAdminActivity({
            admin_id:
              actor.id,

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

        const qrCompletion =
          await tryAutoCompleteBookingFromQr({
            bookingId: result.booking.id,
            actor,
            logAdminActivity
          });

        if (
          !result.alreadyCompleted &&
          typeof notificationWriter === "function"
        ) {
          await notificationWriter({
            user_role: "customer",
            user_id: result.booking.customer_id,
            title: "Rental Return Confirmed",
            message: qrCompletion.changed
              ? `Rental return for booking ${result.booking.booking_code} was confirmed and the Booking was completed.`
              : `Rental return for booking ${result.booking.booking_code} was confirmed.`,
            type: "booking",
            ref_id: result.booking.id
          }).catch(error =>
            logServerError(
              "send rental return notification",
              error
            )
          );
        }

        return res.json({
          success: true,

          message:
            qrCompletion.changed
              ? (
                  `Booking ${result.booking.booking_code} ` +
                  "return confirmed and Booking completed successfully."
                )
              : result.alreadyCompleted
              ? (
                  `Booking ` +
                  `${result.booking.booking_code} ` +
                  `is already marked as returned.`
                )
              : (
                  `Booking ` +
                  `${result.booking.booking_code} ` +
                  "marked as returned. Post-event fulfillment has been refreshed."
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
  createBookingReturnRoutes,
  deriveFinalReturnQuantities,
  normalizeSubmittedReturnItems,
  validateReturnItemCoverage
};
