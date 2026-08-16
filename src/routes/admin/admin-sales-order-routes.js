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

const {
  withOperationalSourceCategory
} = require("../../services/finance/operational-source-classification");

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

    if (paymentType && !["sales_order", "combined_checkout"].includes(paymentType)) {
      whereParts.push(`1 = 0`);
    }
    if (paymentType === "combined_checkout") {
      whereParts.push(`cg.id IS NOT NULL AND cg.booking_id IS NOT NULL`);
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
          cg.checkout_code,
          b.booking_code,
          so.customer_name,
          u.full_name,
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
        so.checkout_group_id,
        cg.checkout_code,
        cg.booking_id AS linked_booking_id,
        cg.sales_order_id AS linked_sales_order_id,
        b.booking_code AS linked_booking_code,
        b.package_id AS linked_booking_package_id,
        b.customer_selections AS linked_booking_customer_selections,
        so.customer_id,
        COALESCE(NULLIF(TRIM(so.customer_name), ''), NULLIF(TRIM(u.full_name), ''), 'Customer') AS customer_name,
        COALESCE(NULLIF(TRIM(so.contact_phone), ''), NULLIF(TRIM(u.phone), ''), '') AS contact_phone,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        DATE_FORMAT(COALESCE(so.paid_at, so.created_at), '%Y-%m-%d') AS date,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        so.receipt_code,
        COALESCE(
          (
            SELECT COALESCE(NULLIF(TRIM(t.payment_method), ''), NULLIF(TRIM(t.method), ''))
            FROM transactions t
            WHERE t.sales_order_id = so.id
              AND (
                LOWER(COALESCE(t.payment_status, '')) IN ('paid', 'partial', 'partially_paid', 'completed', 'success', 'succeeded')
                OR LOWER(COALESCE(t.status, '')) IN ('paid', 'partial', 'partially_paid', 'completed', 'success', 'succeeded')
              )
              AND COALESCE(NULLIF(TRIM(t.payment_method), ''), NULLIF(TRIM(t.method), '')) IS NOT NULL
            ORDER BY COALESCE(t.paid_at, t.transaction_date, t.created_at) DESC, t.id DESC
            LIMIT 1
          ),
          'Not recorded'
        ) AS payment_method,
        COALESCE(item_summary.item_count, 0) AS item_count,
        COALESCE(item_summary.items_text, '') AS items_text
      FROM sales_orders so
      LEFT JOIN users u ON u.id = so.customer_id
      LEFT JOIN checkout_groups cg
        ON cg.id = so.checkout_group_id
       AND cg.sales_order_id = so.id
      LEFT JOIN bookings b ON b.id = cg.booking_id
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

    const normalizedOrders = (orders || []).map(order => withOperationalSourceCategory({
      ...order,
      record_type: "sales_order",
      is_combined_checkout: Boolean(Number(order.checkout_group_id || 0) && Number(order.linked_booking_id || 0)),
      total_amount: Number(order.total_amount || 0),
      item_count: Number(order.item_count || 0)
    })).filter(order => !source || order.source_category === source);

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
        so.id,
        so.order_code,
        so.receipt_code,
        so.checkout_group_id,
        cg.checkout_code,
        cg.booking_id AS linked_booking_id,
        cg.sales_order_id AS linked_sales_order_id,
        b.booking_code AS linked_booking_code,
        b.package_id AS linked_booking_package_id,
        b.customer_selections AS linked_booking_customer_selections,
        so.customer_id,
        COALESCE(NULLIF(TRIM(so.customer_name), ''), NULLIF(TRIM(u.full_name), ''), 'Customer') AS customer_name,
        COALESCE(NULLIF(TRIM(so.contact_phone), ''), NULLIF(TRIM(u.phone), ''), '') AS contact_phone,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        COALESCE(
          (
            SELECT COALESCE(NULLIF(TRIM(t.payment_method), ''), NULLIF(TRIM(t.method), ''))
            FROM transactions t
            WHERE t.sales_order_id = so.id
              AND (
                LOWER(COALESCE(t.payment_status, '')) IN ('paid', 'partial', 'partially_paid', 'completed', 'success', 'succeeded')
                OR LOWER(COALESCE(t.status, '')) IN ('paid', 'partial', 'partially_paid', 'completed', 'success', 'succeeded')
              )
              AND COALESCE(NULLIF(TRIM(t.payment_method), ''), NULLIF(TRIM(t.method), '')) IS NOT NULL
            ORDER BY COALESCE(t.paid_at, t.transaction_date, t.created_at) DESC, t.id DESC
            LIMIT 1
          ),
          'Not recorded'
        ) AS payment_method
      FROM sales_orders so
      LEFT JOIN users u ON u.id = so.customer_id
      LEFT JOIN checkout_groups cg
        ON cg.id = so.checkout_group_id
       AND cg.sales_order_id = so.id
      LEFT JOIN bookings b ON b.id = cg.booking_id
      WHERE so.id = ?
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
      order: withOperationalSourceCategory({
        ...orders[0],
        record_type: "sales_order",
        is_combined_checkout: Boolean(Number(orders[0].checkout_group_id || 0) && Number(orders[0].linked_booking_id || 0)),
        total_amount: Number(orders[0].total_amount || 0)
      }),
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
