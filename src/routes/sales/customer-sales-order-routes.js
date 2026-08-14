const express = require("express");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

const customerSalesOrderRoutes = express.Router();

customerSalesOrderRoutes.get("/customer-sales-orders", requireCustomer, async (req, res) => {
  const customerId = Number(req.authUser.id);

  try {
    const orders = await dbQuery(
      `
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        so.receipt_code,
        so.receipt_qr_token,
        DATE_FORMAT(so.created_at, '%Y-%m-%d') AS date,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        DATE_FORMAT(so.completed_at, '%Y-%m-%d %h:%i %p') AS completed_at,
        cg.id AS checkout_group_id,
        cg.checkout_code,
        b.id AS linked_booking_id,
        b.booking_code AS linked_booking_code,
        COALESCE(item_summary.item_count, 0) AS item_count,
        COALESCE(item_summary.items_text, '') AS items_text
      FROM sales_orders so
      LEFT JOIN (
        SELECT
          order_id,
          COUNT(*) AS item_count,
          GROUP_CONCAT(
            CONCAT(
              item_name,
              CASE
                WHEN COALESCE(selected_color, '') <> '' OR COALESCE(selected_size, '') <> ''
                THEN CONCAT(
                  ' (',
                  COALESCE(selected_color, ''),
                  CASE
                    WHEN COALESCE(selected_color, '') <> '' AND COALESCE(selected_size, '') <> ''
                    THEN ' / '
                    ELSE ''
                  END,
                  COALESCE(selected_size, ''),
                  ')'
                )
                ELSE ''
              END,
              ' x',
              qty
            )
            SEPARATOR ', '
          ) AS items_text
        FROM sales_order_items
        GROUP BY order_id
      ) item_summary ON item_summary.order_id = so.id
      LEFT JOIN checkout_groups cg
        ON cg.sales_order_id = so.id
       AND cg.customer_id = so.customer_id
      LEFT JOIN bookings b
        ON b.id = cg.booking_id
       AND b.customer_id = so.customer_id
      WHERE so.customer_id = ?
        AND so.status <> 'awaiting_payment'
        AND b.id IS NULL
      ORDER BY so.id DESC
      `,
      [customerId]
    );

    const orderIds = (orders || []).map(order => Number(order.id)).filter(Boolean);
    let itemsByOrder = new Map();

    if (orderIds.length) {
      const items = await dbQuery(
        `
        SELECT
          order_id,
          inventory_id,
          variant_id,
          item_name,
          selected_color,
          selected_size,
          qty,
          unit_price,
          image,
          qty * unit_price AS subtotal
        FROM sales_order_items
        WHERE order_id IN (?)
        ORDER BY id ASC
        `,
        [orderIds]
      );

      itemsByOrder = (items || []).reduce((map, item) => {
        const orderId = Number(item.order_id || 0);
        if (!map.has(orderId)) map.set(orderId, []);
        map.get(orderId).push({
          ...item,
          qty: Number(item.qty || 0),
          unit_price: Number(item.unit_price || 0),
          subtotal: Number(item.subtotal || 0)
        });
        return map;
      }, new Map());
    }

    res.json({
      orders: (orders || []).map(order => ({
        ...order,
        total_amount: Number(order.total_amount || 0),
        amount_paid: Number(order.amount_paid || 0),
        item_count: Number(order.item_count || 0),
        items: itemsByOrder.get(Number(order.id)) || []
      }))
    });
  } catch (error) {
    logServerError("load customer sales orders", error);
    res.status(500).json({
      message: "Failed to load customer sales orders."
    });
  }
});

customerSalesOrderRoutes.get("/customer-sales-orders/:id", requireCustomer, async (req, res) => {
  const orderId = Number(req.params.id || 0);
  const customerId = Number(req.authUser.id);

  if (!orderId) {
    return res.status(400).json({
      message: "Valid sales order id is required."
    });
  }

  try {
    const orders = await dbQuery(
      `
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        so.receipt_code,
        so.receipt_qr_token,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        DATE_FORMAT(so.completed_at, '%Y-%m-%d %h:%i %p') AS completed_at,
        cg.id AS checkout_group_id,
        cg.checkout_code,
        b.id AS linked_booking_id,
        b.booking_code AS linked_booking_code
      FROM sales_orders so
      LEFT JOIN checkout_groups cg
        ON cg.sales_order_id = so.id
       AND cg.customer_id = so.customer_id
      LEFT JOIN bookings b
        ON b.id = cg.booking_id
       AND b.customer_id = so.customer_id
      WHERE so.id = ?
        AND so.customer_id = ?
        AND so.status <> 'awaiting_payment'
        AND b.id IS NULL
      LIMIT 1
      `,
      [orderId, customerId]
    );

    if (!orders.length) {
      return res.status(404).json({ message: "Sales order not found." });
    }

    const items = await dbQuery(
      `
      SELECT
        id,
        order_id,
        inventory_id,
        variant_id,
        item_name,
        selected_color,
        selected_size,
        qty,
        unit_price,
        image,
        qty * unit_price AS subtotal
      FROM sales_order_items
      WHERE order_id = ?
      ORDER BY id ASC
      `,
      [orderId]
    );

    res.json({
      order: {
        ...orders[0],
        total_amount: Number(orders[0].total_amount || 0),
        amount_paid: Number(orders[0].amount_paid || 0)
      },
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    logServerError("load customer sales order details", error);
    res.status(500).json({
      message: "Failed to load sales order receipt."
    });
  }
});


module.exports = {
  customerSalesOrderRoutes
};
