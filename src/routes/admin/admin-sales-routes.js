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

  if (paymentType) {
    whereParts.push(`x.payment_type = ?`);
    params.push(paymentType);
  }

  if (source) {
    whereParts.push(`(x.category_label = ? OR x.source_label = ? OR x.source_type = ?)`);
    params.push(source, source, source);
  }

  if (status) {
    whereParts.push(`(x.status = ? OR x.payment_status = ? OR x.booking_payment_status = ?)`);
    params.push(status, status, status);
  }

  if (search) {
    whereParts.push(`
      LOWER(CONCAT_WS(' ',
        x.receipt_no,
        x.booking_code,
        x.customer_name,
        x.payment_type,
        x.method,
        x.payment_method,
        x.source,
        x.source_type,
        x.source_label,
        x.category_label,
        x.status,
        x.payment_status,
        x.package_name
      )) LIKE ?
    `);
    params.push(`%${search}%`);
  }

  db.query(
    `
    SELECT *
    FROM (
      SELECT
        t.id,
        t.booking_id,
        t.sales_order_id,
        t.customer_id,
        t.receipt_no,
        t.payment_type,
        t.total_amount,
        t.amount,
        t.amount_paid,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS paid_amount_display,
        t.balance_after,
        t.method,
        t.payment_method,
        t.status,
        COALESCE(t.payment_status, b.payment_status) AS payment_status,
        DATE_FORMAT(t.transaction_date, '%Y-%m-%d %H:%i:%s') AS transaction_date,
        DATE_FORMAT(t.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at,
        DATE_FORMAT(t.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
        COALESCE(t.paid_at, t.transaction_date, t.created_at) AS date_raw,
        DATE_FORMAT(COALESCE(t.paid_at, t.transaction_date, t.created_at, NOW()), '%Y-%m-%d') AS date,
        t.paymongo_checkout_id,
        t.paymongo_payment_id,
        b.booking_code,
        b.customer_name,
        b.subtotal AS booking_total,
        b.amount AS booking_amount,
        b.status AS booking_status,
        b.payment_status AS booking_payment_status,
        b.package_id,
        COALESCE(
          NULLIF(TRIM(p.name), ''),
          NULLIF(TRIM(b.package_name), ''),
          'Custom Order'
        ) AS package_name,
        CASE
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source,
        CASE
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source_type,
        CASE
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
      LEFT JOIN packages p ON b.package_id = p.id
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

      const transactions = rows || [];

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