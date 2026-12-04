const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  qrLookupIpLimiter,
  requireValidQrToken
} = require("../../middleware/qr");

const {
  logServerError
} = require("../../utils/shared/logger");

const salesOrderReceiptRoutes =
  express.Router();

salesOrderReceiptRoutes.get(
  "/sales-orders/receipt/:token",
  preventQrResponseCaching,
  qrLookupIpLimiter,
  requireValidQrToken,
  async (req, res) => {
    try {
      const orders =
        await dbQuery(
          `SELECT
             id,
             order_code,
             customer_name,
             fulfillment_method,

             DATE_FORMAT(
               pickup_date,
               '%Y-%m-%d'
             ) AS pickup_date,

             DATE_FORMAT(
               pickup_time,
               '%H:%i'
             ) AS pickup_time,

             total_amount,
             payment_status,
             status,
             receipt_code,

             DATE_FORMAT(
               paid_at,
               '%Y-%m-%dT%H:%i:%s.000Z'
             ) AS paid_at,

             DATE_FORMAT(
               completed_at,
               '%Y-%m-%dT%H:%i:%s.000Z'
             ) AS completed_at,

             completed_by

           FROM sales_orders so

           WHERE so.receipt_qr_token = ?

             AND NOT EXISTS (
               SELECT 1
               FROM checkout_groups cg
               INNER JOIN bookings b ON b.id = cg.booking_id
               WHERE cg.sales_order_id = so.id
                 AND b.customer_id = so.customer_id
                 AND CASE
                   WHEN JSON_VALID(b.customer_selections)
                   THEN JSON_UNQUOTE(
                     JSON_EXTRACT(
                       b.customer_selections,
                       '$._trusted_transaction_identity.booking_origin'
                     )
                   )
                   ELSE NULL
                 END = 'custom_package_builder'
             )

           LIMIT 1`,
          [req.qrToken]
        );

      if (!orders.length) {
        return res
          .status(404)
          .json({
            message:
              INVALID_QR_MESSAGE
          });
      }

      const order = orders[0];

      const items =
        await dbQuery(
          `SELECT
             item_name,
             selected_color,
             selected_size,
             qty,
             unit_price,
             qty * unit_price AS subtotal

           FROM sales_order_items

           WHERE order_id = ?

           ORDER BY id ASC`,
          [order.id]
        );

      return res.json({
        order: {
          refund_summary: await require('../../services/finance/refund-receipts').loadConfirmedRefundSummary({ salesOrderId: order.id }),
          order_code:
            order.order_code || "",

          customer_name:
            order.customer_name || "",

          fulfillment_method:
            order.fulfillment_method ||
            "",

          pickup_date:
            order.pickup_date || "",

          pickup_time:
            order.pickup_time || "",

          total_amount:
            Number(
              order.total_amount || 0
            ),

          payment_status:
            order.payment_status || "",

          status:
            order.status || "",

          receipt_code:
            order.receipt_code || "",

          paid_at:
            order.paid_at || "",

          completed_at:
            order.completed_at || "",

          completed_by:
            order.completed_by || ""
        },

        items: (items || []).map(
          (item) => ({
            item_name:
              item.item_name || "",

            selected_color:
              item.selected_color || "",

            selected_size:
              item.selected_size || "",

            qty:
              Number(item.qty || 0),

            unit_price:
              Number(
                item.unit_price || 0
              ),

            subtotal:
              Number(
                item.subtotal || 0
              )
          })
        )
      });
    } catch (error) {
      logServerError(
        "load receipt",
        error
      );

      return res
        .status(500)
        .json({
          message:
            "Unable to load receipt verification right now."
        });
    }
  }
);

module.exports = {
  salesOrderReceiptRoutes
};
