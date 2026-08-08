const express = require("express");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  dbQuery
} = require("../../database/query");

const {
  cleanAdminFilter,
  addAdminDateFilter
} = require("../../utils/shared/admin-transaction-filters");

const {
  logServerError
} = require("../../utils/shared/logger");

const adminSalesOrderRoutes = express.Router();

adminSalesOrderRoutes.get("/admin-sales-orders", requireBackOffice, async (req, res) => {
    try {
    const dateRange = cleanAdminFilter(req.query.date_range);
    const paymentType = cleanAdminFilter(req.query.payment_type);
    const source = cleanAdminFilter(req.query.source);
    const status = cleanAdminFilter(req.query.status);
    const search = cleanAdminFilter(req.query.search).toLowerCase();

    const whereParts = [`so.status <> 'awaiting_payment'`];
    const params = [];

    addAdminDateFilter(whereParts, params, `COALESCE(so.paid_at, so.created_at)`, dateRange);

    if (paymentType && paymentType !== "sales_order") {
      whereParts.push(`1 = 0`);
    }

    if (source && source !== "Sales Orders") {
      whereParts.push(`1 = 0`);
    }

    if (status) {
      whereParts.push(`(so.status = ? OR so.payment_status = ?)`);
      params.push(status, status);
    }

    if (search) {
      whereParts.push(`
        LOWER(CONCAT_WS(' ',
          so.order_code,
          so.receipt_code,
          so.customer_name,
          so.fulfillment_method,
          so.payment_status,
          so.status,
          COALESCE(item_summary.items_text, '')
        )) LIKE ?
      `);
      params.push(`%${search}%`);
    }

    const orders = await dbQuery(`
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
        so.payment_status,
        so.status,
        DATE_FORMAT(COALESCE(so.paid_at, so.created_at), '%Y-%m-%d') AS date,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        so.receipt_code,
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
                WHEN COALESCE(selected_color, '') <> ''
                  OR COALESCE(selected_size, '') <> ''
                THEN CONCAT(
                  ' (',
                  COALESCE(selected_color, ''),
                  CASE
                    WHEN COALESCE(selected_color, '') <> ''
                      AND COALESCE(selected_size, '') <> ''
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
      WHERE ${whereParts.join(" AND ")}
      ORDER BY COALESCE(so.paid_at, so.created_at) DESC, so.id DESC
    `, params);

    const normalizedOrders = (orders || []).map(order => ({
      ...order,
      total_amount: Number(order.total_amount || 0),
      item_count: Number(order.item_count || 0)
    }));

    const totalSalesRevenue = normalizedOrders.reduce((sum, order) => {
      const isPaid = String(order.payment_status || "").toLowerCase() === "paid";
      const isCancelled = String(order.status || "").toLowerCase() === "cancelled";

      if (!isPaid || isCancelled) return sum;

      return sum + Number(order.total_amount || 0);
    }, 0);

    const pendingSalesOrders = normalizedOrders.filter(order => {
      return String(order.status || "").toLowerCase() === "pending";
    }).length;

    res.json({
      orders: normalizedOrders,
      totalSalesRevenue,
      count: normalizedOrders.length,
      pendingSalesOrders
    });
  } catch (error) {
    logServerError("load admin sales orders", error);

    res.status(500).json({
      message: "Failed to load sales orders."
    });
  }
});

adminSalesOrderRoutes.get("/admin-sales-orders/:id", requireBackOffice, async (req, res) => {
    const { id } = req.params;

  try {
    const orders = await dbQuery(
      `
      SELECT
        id,
        order_code,
        customer_id,
        customer_name,
        fulfillment_method,
        delivery_address,
        DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        notes,
        total_amount,
        payment_status,
        status,
        DATE_FORMAT(created_at, '%Y-%m-%d %h:%i %p') AS created_at
      FROM sales_orders
      WHERE id = ?
      LIMIT 1
      `,
      [id]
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
      [id]
    );

    res.json({
      order: {
        ...orders[0],
        total_amount: Number(orders[0].total_amount || 0)
      },
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    logServerError("load sales order details", error);
    res.status(500).json({
      message: "Failed to load sales order details."
    });
  }
});

adminSalesOrderRoutes.put("/admin-sales-orders/:id/status", requireBackOffice, async (req, res) => {

  const { id } = req.params;
  const { payment_status, status } = req.body;

  const allowedPaymentStatuses = ["unpaid", "partial", "paid", "refunded"];
  const allowedOrderStatuses = ["pending", "preparing", "ready", "completed", "cancelled"];

  const nextPaymentStatus = String(payment_status || "").toLowerCase();
  const nextStatus = String(status || "").toLowerCase();

  if (!allowedPaymentStatuses.includes(nextPaymentStatus)) {
    return res.status(400).json({ message: "Invalid payment status." });
  }

  if (!allowedOrderStatuses.includes(nextStatus)) {
    return res.status(400).json({ message: "Invalid order status." });
  }

  try {
    await dbQuery(
      `
      UPDATE sales_orders
      SET payment_status = ?, status = ?
      WHERE id = ?
      `,
      [nextPaymentStatus, nextStatus, id]
    );

    res.json({ message: "Sales order status updated successfully." });
  } catch (error) {
    logServerError("update sales order status", error);
    res.status(500).json({
      message: "Failed to update sales order status."
    });
  }
});

module.exports = {
  adminSalesOrderRoutes
};