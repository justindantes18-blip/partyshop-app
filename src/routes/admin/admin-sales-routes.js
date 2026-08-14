const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  cleanAdminFilter,
  addAdminDateFilter
} = require("../../utils/shared/admin-transaction-filters");

const {
  DEBUG
} = require("../../utils/shared/logger");

const {
  groupCombinedCheckoutTransactions,
  filterAdminTransactionPresentations
} = require("../../services/finance/admin-transaction-presentation");

const adminSalesRoutes = express.Router();

adminSalesRoutes.get("/admin-sales", requireBackOffice, (req, res) => {
  const dateRange = cleanAdminFilter(req.query.date_range);
  const paymentType = cleanAdminFilter(req.query.payment_type);
  const source = cleanAdminFilter(req.query.source);
  const status = cleanAdminFilter(req.query.status);
  const search = cleanAdminFilter(req.query.search).toLowerCase();

  const whereParts = [`x.date_raw IS NOT NULL`];
  const params = [];

  addAdminDateFilter(whereParts, params, `x.date_raw`, dateRange);

  db.query(
    `
    SELECT *
    FROM (
      SELECT
        t.id,
        t.booking_id,
        t.sales_order_id,
        COALESCE(t.customer_id, b.customer_id, so.customer_id) AS customer_id,
        t.receipt_no,
        CASE
          WHEN cg.id IS NOT NULL AND cg.booking_id IS NOT NULL AND cg.sales_order_id IS NOT NULL
          THEN 'combined_checkout'
          ELSE t.payment_type
        END AS payment_type,
        t.payment_type AS allocation_payment_type,
        t.total_amount,
        t.amount,
        t.amount_paid,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS paid_amount_display,
        t.balance_after,
        t.method,
        t.payment_method,
        t.status,
        COALESCE(t.payment_status, b.payment_status, so.payment_status) AS payment_status,
        DATE_FORMAT(t.transaction_date, '%Y-%m-%d %H:%i:%s') AS transaction_date,
        DATE_FORMAT(t.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at,
        DATE_FORMAT(t.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
        COALESCE(t.paid_at, t.transaction_date, t.created_at) AS date_raw,
        DATE_FORMAT(COALESCE(t.paid_at, t.transaction_date, t.created_at, NOW()), '%Y-%m-%d') AS date,
        t.paymongo_checkout_id,
        t.paymongo_payment_id,
        cg.id AS checkout_group_id,
        cg.checkout_code,
        cg.booking_id AS linked_booking_id,
        cg.sales_order_id AS linked_sales_order_id,
        linked_b.booking_code AS linked_booking_code,
        linked_so.order_code AS linked_order_code,
        cg.booking_subtotal AS checkout_booking_subtotal,
        cg.sales_subtotal AS checkout_sales_subtotal,
        cg.remaining_booking_balance AS combined_remaining_balance,
        cg.payment_status AS checkout_payment_status,
        cg.status AS checkout_status,
        linked_so.fulfillment_method AS linked_fulfillment_method,
        linked_so.total_amount AS linked_sales_order_total,
        linked_so.payment_status AS linked_sales_order_payment_status,
        linked_so.status AS linked_sales_order_status,
        COALESCE(b.booking_code, linked_b.booking_code) AS booking_code,
        COALESCE(so.order_code, linked_so.order_code) AS order_code,
        COALESCE(so.order_code, linked_so.order_code) AS sales_order_code,
        COALESCE(linked_b.booking_code, b.booking_code, so.order_code) AS reference_code,
        COALESCE(
          NULLIF(TRIM(linked_b.customer_name), ''),
          NULLIF(TRIM(linked_so.customer_name), ''),
          NULLIF(TRIM(b.customer_name), ''),
          NULLIF(TRIM(so.customer_name), ''),
          NULLIF(TRIM(u.full_name), ''),
          'Customer'
        ) AS customer_name,
        COALESCE(linked_b.subtotal, b.subtotal) AS booking_total,
        COALESCE(linked_b.amount, b.amount) AS booking_amount,
        COALESCE(linked_b.status, b.status) AS booking_status,
        COALESCE(linked_b.payment_status, b.payment_status) AS booking_payment_status,
        COALESCE(linked_b.package_id, b.package_id) AS package_id,
        COALESCE(
          NULLIF(TRIM(p.name), ''),
          NULLIF(TRIM(linked_b.package_name), ''),
          NULLIF(TRIM(b.package_name), ''),
          'Custom Order'
        ) AS package_name,
        CASE
          WHEN cg.id IS NOT NULL AND cg.booking_id IS NOT NULL AND cg.sales_order_id IS NOT NULL THEN 'combined_checkout'
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source,
        CASE
          WHEN cg.id IS NOT NULL AND cg.booking_id IS NOT NULL AND cg.sales_order_id IS NOT NULL THEN 'combined_checkout'
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source_type,
        CASE
          WHEN cg.id IS NOT NULL AND cg.booking_id IS NOT NULL AND cg.sales_order_id IS NOT NULL THEN 'Combined Checkout'
          WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders'
          WHEN t.booking_id IS NOT NULL AND (
            b.package_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
          ) THEN 'Packages'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('service', 'services') THEN 'Services'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('catering') THEN 'Catering'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('photography', 'photography & video', 'photography/video') THEN 'Photography & Video'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('host/emcee', 'host / emcee', 'host', 'emcee') THEN 'Host / Emcee'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('clown', 'magician', 'mascot', 'magic') THEN 'Clown / Magician'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('sound', 'sound operator', 'sounds operator', 'audio operator') THEN 'Sound Operator'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('light', 'light operator', 'lights operator', 'lighting operator') THEN 'Light Operator'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('styling & decoration', 'styling/decoration', 'styling and decoration') THEN 'Others'
          WHEN t.booking_id IS NOT NULL THEN 'Bookings'
          ELSE 'Others'
        END AS category_label,
        CASE
          WHEN cg.id IS NOT NULL AND cg.booking_id IS NOT NULL AND cg.sales_order_id IS NOT NULL THEN 'Combined Checkout'
          WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders / Items Sold'
          WHEN t.booking_id IS NOT NULL AND (
            b.package_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
          ) THEN 'Package / Booking Payments'
          WHEN t.booking_id IS NOT NULL THEN 'Booking Payments'
          ELSE 'Other Receipts'
        END AS source_label
      FROM transactions t
      LEFT JOIN bookings b ON t.booking_id = b.id
      LEFT JOIN sales_orders so ON so.id = t.sales_order_id
      LEFT JOIN checkout_groups cg
        ON cg.id = COALESCE(b.checkout_group_id, so.checkout_group_id)
       AND (t.booking_id IS NULL OR cg.booking_id = t.booking_id)
       AND (t.sales_order_id IS NULL OR cg.sales_order_id = t.sales_order_id)
      LEFT JOIN bookings linked_b ON linked_b.id = cg.booking_id
      LEFT JOIN sales_orders linked_so ON linked_so.id = cg.sales_order_id
      LEFT JOIN users u
        ON u.id = COALESCE(t.customer_id, linked_b.customer_id, linked_so.customer_id, b.customer_id, so.customer_id)
      LEFT JOIN packages p ON p.id = COALESCE(linked_b.package_id, b.package_id)
    ) x
    WHERE ${whereParts.join(" AND ")}
    ORDER BY x.date_raw DESC, x.id DESC
    `,
    params,
    (err, rows) => {
      if (err) {
        if (DEBUG) {
          console.error("Admin sales query failed:", {
            code: err?.code,
            message: err?.message
          });
        }
        return res.status(500).json({
          message: "Unable to load sales records right now."
        });
      }

      const transactions = filterAdminTransactionPresentations(
        groupCombinedCheckoutTransactions(rows || []),
        { paymentType, source, status, search }
      );

      const bookingMap = new Map();
      transactions.forEach(t => {
        const bookingId = Number(t.booking_id || 0);
        const bookingTotal = Number(t.booking_total || t.booking_amount || 0);
        const bookingStatus = String(t.booking_status || "").toLowerCase();

        if (
          bookingId &&
          bookingTotal > 0 &&
          (bookingStatus === "confirmed" || bookingStatus === "completed")
        ) {
          bookingMap.set(bookingId, bookingTotal);
        }
      });

      const totalRevenue = [...bookingMap.values()].reduce((a, v) => a + v, 0);
      const paidRevenue = transactions.reduce((a, t) => a + Number(t.collected_amount || 0), 0);

      return res.json({
        transactions,
        totalRevenue,
        paidRevenue,
        count: transactions.length,
        avgPerBooking: bookingMap.size ? totalRevenue / bookingMap.size : 0
      });
    }
  );
});

module.exports = {
  adminSalesRoutes
};
