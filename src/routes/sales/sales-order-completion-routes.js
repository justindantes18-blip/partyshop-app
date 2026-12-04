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
  createNotification
} = require("../../services/notifications/notifications");

const {
  createQrActionError
} = require("../../utils/shared/qr-actions");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  queueSalesOrderRealtimeEventAfterCommit
} = require("../../services/realtime/sales-order-realtime");

const salesOrderCompletionRoutes =
  express.Router();

salesOrderCompletionRoutes.post(
  "/sales-orders/complete/:token",
  preventQrResponseCaching,
  qrActionIpLimiter,
  qrActionTokenLimiter,
  requireValidQrToken,
  requireBackOffice,
  async (req, res) => {
    const actor =
      getBackOfficeActor(req);

    const completedBy =
      actor.name;

    try {
      const result =
        await withDbTransaction(
          async (connection) => {
            const orders =
              await transactionQuery(
                connection,
                `SELECT
                   id,
                   order_code,
                   customer_id,
                   customer_name,
                   payment_status,
                   status
                 FROM sales_orders
                 WHERE receipt_qr_token = ?
                 LIMIT 1
                 FOR UPDATE`,
                [req.qrToken]
              );

            if (!orders.length) {
              throw createQrActionError(
                404,
                INVALID_QR_MESSAGE
              );
            }

            const order =
              orders[0];

            if (
              String(
                order.payment_status ||
                ""
              ).toLowerCase() !==
              "paid"
            ) {
              throw createQrActionError(
                400,
                "This order cannot be completed because it is not paid yet."
              );
            }

            if (
              String(
                order.status || ""
              ).toLowerCase() ===
              "completed"
            ) {
              return {
                order,
                alreadyCompleted: true
              };
            }

            await transactionQuery(
              connection,
              `UPDATE sales_orders
               SET
                 status = 'completed',
                 completed_at = NOW(),
                 completed_by = ?
               WHERE id = ?`,
              [
                completedBy,
                order.id
              ]
            );

            queueSalesOrderRealtimeEventAfterCommit(connection, {
              eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED,
              salesOrderId: order.id,
              customerId: order.customer_id
            });

            return {
              order,
              alreadyCompleted: false
            };
          }
        );

      if (!result.alreadyCompleted) {
        logAdminActivity({
          admin_id:
            actor.id,

          admin_name:
            completedBy,

          action_type:
            "edit",

          module:
            "sales_orders",

          target_id:
            result.order.id,

          target_name:
            result.order.order_code,

          details:
            "QR sales-order completion confirmed."
        });

        try {
          await createNotification({
            user_role: "admin",

            title:
              `Sales order ` +
              `${result.order.order_code} ` +
              `completed`,

            message:
              `${result.order.customer_name}'s ` +
              `sales order was completed by ` +
              `${completedBy}.`,

            type: "sales_order",

            ref_id:
              result.order.id
          });

          await createNotification({
            user_role: "customer",
            user_id: result.order.customer_id,
            title:
              `Sales order ${result.order.order_code} completed`,
            message:
              "Your Shop order has been completed successfully.",
            type: "sales_order",
            ref_id: result.order.id
          });
        } catch (notifyError) {
          logServerError(
            "send completed sales order notification",
            notifyError
          );
        }
      }

      return res.json({
        success: true,

        message:
          result.alreadyCompleted
            ? (
                `Sales order ` +
                `${result.order.order_code} ` +
                `is already completed.`
              )
            : (
                `Sales order ` +
                `${result.order.order_code} ` +
                `marked as completed.`
              )
      });
    } catch (error) {
      if (!error?.isPublicQrError) {
        logServerError(
          "complete sales order",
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
                  "Unable to complete the " +
                  "sales order right now."
                )
        });
    }
  }
);

module.exports = {
  salesOrderCompletionRoutes
};
