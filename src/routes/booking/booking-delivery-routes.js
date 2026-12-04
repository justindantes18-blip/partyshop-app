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
  queueSalesOrderRealtimeEventAfterCommit
} = require("../../services/realtime/sales-order-realtime");

const {
  tryAutoCompleteBookingFromQr
} = require("../../services/booking/booking-qr-auto-completion");

async function completeLinkedSalesOrderInTransaction(
  connection,
  {
    booking,
    completedBy,
    createActionError,
    query = transactionQuery,
    queueRealtime =
      queueSalesOrderRealtimeEventAfterCommit
  } = {}
) {
  const checkoutGroupId = Number(
    booking?.checkout_group_id || 0
  );

  if (!checkoutGroupId) {
    return {
      order: null,
      changed: false
    };
  }

  const orders = await query(
    connection,
    `SELECT
       so.id,
       so.order_code,
       so.customer_id,
       so.customer_name,
       so.payment_status,
       so.status
     FROM checkout_groups cg
     INNER JOIN sales_orders so
       ON so.id = cg.sales_order_id
      AND so.checkout_group_id = cg.id
     WHERE cg.id = ?
       AND cg.booking_id = ?
       AND so.customer_id = ?
     LIMIT 1
     FOR UPDATE`,
    [
      checkoutGroupId,
      Number(booking.id),
      Number(booking.customer_id)
    ]
  );

  if (!orders.length) {
    return {
      order: null,
      changed: false
    };
  }

  const order = orders[0];

  if (
    String(order.payment_status || "")
      .toLowerCase() !== "paid"
  ) {
    throw createActionError(
      400,
      "The linked Shop Items cannot be delivered because the order is not paid yet."
    );
  }

  if (
    String(order.status || "")
      .toLowerCase() === "completed"
  ) {
    return {
      order,
      changed: false
    };
  }

  await query(
    connection,
    `UPDATE sales_orders
     SET
       status = 'completed',
       completed_at = NOW(),
       completed_by = ?
     WHERE id = ?
       AND checkout_group_id = ?
       AND LOWER(COALESCE(status, '')) <> 'completed'`,
    [completedBy, order.id, checkoutGroupId]
  );

  queueRealtime(connection, {
    eventName:
      REALTIME_EVENTS.SALES_ORDER_UPDATED,
    salesOrderId: order.id,
    customerId: order.customer_id
  });

  return {
    order,
    changed: true
  };
}

function createBookingDeliveryRoutes({
  createQrActionError,
  logInventoryMovement,
  logAdminActivity,
  notificationWriter = null
} = {}) {
  const bookingDeliveryRoutes =
    express.Router();

  bookingDeliveryRoutes.post(
    "/booking-verification/:token/deliver",
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    requireBackOffice,
    async (req, res) => {
      const actor =
        getBackOfficeActor(req);

      const deliveredBy =
        actor.name;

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
                     customer_name,
                     status,
                     release_status,
                     checkout_group_id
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

              const bookingAlreadyDelivered =
                String(
                  booking.release_status || ""
                ).toLowerCase() === "delivered";

              if (!bookingAlreadyDelivered) {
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
                    `Delivered by ${deliveredBy}`,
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
                      `Delivered for booking ` +
                      `${booking.booking_code}`,

                    created_by:
                      deliveredBy,

                    connection,

                    required: true
                  });
                }

                queueBookingRealtimeEventAfterCommit(connection, {
                  eventName: REALTIME_EVENTS.BOOKING_UPDATED,
                  bookingId: booking.id,
                  customerId: booking.customer_id
                });
              }

              const linkedSalesOrder =
                await completeLinkedSalesOrderInTransaction(
                  connection,
                  {
                    booking,
                    completedBy: deliveredBy,
                    createActionError:
                      createQrActionError
                  }
                );

              return {
                booking,
                linkedSalesOrder,
                alreadyCompleted:
                  bookingAlreadyDelivered &&
                  !linkedSalesOrder.changed
              };
            }
          );

        if (!result.alreadyCompleted) {
          logAdminActivity({
            admin_id:
              actor.id,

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
              result.linkedSalesOrder.order
                ? (
                    "QR event delivery confirmed for the Booking " +
                    "and its linked Shop Items."
                  )
                : "QR event delivery confirmed for the Booking."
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
            title: qrCompletion.changed
              ? "Booking Delivered and Completed"
              : "Booking Delivery Confirmed",
            message: qrCompletion.changed
              ? `Booking ${result.booking.booking_code} was delivered and all completion requirements were confirmed.`
              : `Delivery or release was confirmed for booking ${result.booking.booking_code}.`,
            type: "booking",
            ref_id: result.booking.id
          }).catch(error =>
            logServerError(
              "send booking delivery notification",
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
                  "was delivered and completed successfully."
                )
              : result.alreadyCompleted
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
  completeLinkedSalesOrderInTransaction,
  createBookingDeliveryRoutes
};
