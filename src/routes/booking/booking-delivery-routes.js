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

function createBookingDeliveryRoutes({
  normalizeStaffActorName,
  verifyStaffScanPin,
  createQrActionError,
  logInventoryMovement,
  logAdminActivity
} = {}) {
  const bookingDeliveryRoutes =
    express.Router();

  bookingDeliveryRoutes.post(
    "/booking-verification/:token/deliver",
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    async (req, res) => {
      const deliveredBy =
        normalizeStaffActorName(
          req.body?.delivered_by ||
          req.body?.staff_name
        );

      if (!deliveredBy) {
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
                     customer_name,
                     status,
                     release_status
                   FROM bookings
                   WHERE booking_qr_token = ?
                   LIMIT 1
                   FOR UPDATE`,
                  [req.qrToken]
                );

              if (!bookings.length) {
                throw createQrActionError(
                  404,
                  INVALID_QR_MESSAGE
                );
              }

              const booking =
                bookings[0];

              if (
                ![
                  "confirmed",
                  "completed"
                ].includes(
                  String(
                    booking.status || ""
                  ).toLowerCase()
                )
              ) {
                throw createQrActionError(
                  400,
                  "Only confirmed bookings can be marked as delivered."
                );
              }

              if (
                String(
                  booking.release_status ||
                  ""
                ).toLowerCase() ===
                "delivered"
              ) {
                return {
                  booking,
                  alreadyCompleted: true
                };
              }

              const releaseItems =
                await transactionQuery(
                  connection,
                  `SELECT
                     bi.id,
                     bi.inventory_id,
                     bi.qty,
                     i.quantity
                   FROM booking_items bi
                   INNER JOIN inventory i
                     ON bi.inventory_id = i.id
                   WHERE bi.booking_id = ?
                     AND LOWER(i.item_type) <> 'for_sale'
                   FOR UPDATE`,
                  [booking.id]
                );

              await transactionQuery(
                connection,
                `UPDATE bookings
                 SET
                   release_status = 'delivered',
                   released_at = NOW(),
                   released_by = ?
                 WHERE id = ?`,
                [
                  deliveredBy,
                  booking.id
                ]
              );

              await transactionQuery(
                connection,
                `UPDATE booking_items bi
                 INNER JOIN inventory i
                   ON i.id = bi.inventory_id
                 SET
                   qty_released = qty,
                   release_status = 'released',
                   release_notes = ?,
                   released_at = NOW()
                 WHERE bi.booking_id = ?
                   AND LOWER(i.item_type) <> 'for_sale'`,
                [
                  `Released by ${deliveredBy}`,
                  booking.id
                ]
              );

              for (
                const item of
                releaseItems || []
              ) {
                await logInventoryMovement({
                  inventory_id:
                    item.inventory_id,

                  movement_type:
                    "released",

                  quantity:
                    Number(item.qty || 0),

                  stock_before:
                    item.quantity,

                  stock_after:
                    item.quantity,

                  reference_type:
                    "booking",

                  reference_id:
                    booking.id,

                  notes:
                    `Released for booking ` +
                    `${booking.booking_code}`,

                  created_by:
                    deliveredBy,

                  connection,

                  required: true
                });
              }

              return {
                booking,
                alreadyCompleted: false
              };
            }
          );

        if (!result.alreadyCompleted) {
          logAdminActivity({
            admin_name:
              deliveredBy,

            action_type:
              "edit",

            module:
              "bookings",

            target_id:
              result.booking.id,

            target_name:
              result.booking.booking_code,

            details:
              "QR scan release confirmation completed."
          });
        }

        return res.json({
          success: true,

          message:
            result.alreadyCompleted
              ? (
                  `Booking ` +
                  `${result.booking.booking_code} ` +
                  `is already marked as delivered.`
                )
              : (
                  `Booking ` +
                  `${result.booking.booking_code} ` +
                  `marked as delivered.`
                )
        });
      } catch (error) {
        if (!error?.isPublicQrError) {
          logServerError(
            "mark QR booking as delivered",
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
                    "as delivered right now."
                  )
          });
      }
    }
  );

  return bookingDeliveryRoutes;
}

module.exports = {
  createBookingDeliveryRoutes
};