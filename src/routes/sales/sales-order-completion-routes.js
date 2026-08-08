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
  normalizeStaffActorName,
  verifyStaffScanPin,
  createQrActionError
} = require("../../utils/shared/qr-actions");

const {
  logServerError
} = require("../../utils/shared/logger");

const salesOrderCompletionRoutes =
  express.Router();

salesOrderCompletionRoutes.post(
  "/sales-orders/complete/:token",
  preventQrResponseCaching,
  qrActionIpLimiter,
  qrActionTokenLimiter,
  requireValidQrToken,
  async (req, res) => {
    const completedBy =
      normalizeStaffActorName(
        req.body?.completed_by
      );

    if (!completedBy) {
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
            const orders =
              await transactionQuery(
                connection,
                `SELECT
                   id,
                   order_code,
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

            return {
              order,
              alreadyCompleted: false
            };
          }
        );

      if (!result.alreadyCompleted) {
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