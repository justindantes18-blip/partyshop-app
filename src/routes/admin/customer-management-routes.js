const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  BUSINESS_SQL_CURRENT_DATE
} = require(
  "../../utils/shared/date-time"
);

const customerManagementRoutes = express.Router();

customerManagementRoutes.get(
  "/customers",
  requireBackOffice,
  (req, res) => {
    db.query(
      `SELECT
        u.id,
        CONCAT('CUS-', LPAD(u.id, 3, '0')) AS customer_code,
        u.full_name AS name,
        u.email,
        u.phone,
        DATE_FORMAT(u.created_at, '%b %e, %Y') AS joined,
        COALESCE(bs.total_bookings, 0) AS bookings,
        COALESCE(bs.total_bookings, 0) AS total_bookings,
        COALESCE(ts.total_spent, 0) AS total_spent,
        DATE_FORMAT(bs.first_booking_date, '%Y-%m-%d') AS first_booking_date,
        DATE_FORMAT(bs.last_booking_date, '%Y-%m-%d') AS last_booking_date,
        DATE_FORMAT(bs.upcoming_event_date, '%Y-%m-%d') AS upcoming_event_date,
        DATE_FORMAT(bs.upcoming_event_date, '%Y-%m-%d') AS next_event_date,
        CASE
          WHEN COALESCE(bs.total_bookings, 0) > 0
            OR COALESCE(ts.transaction_count, 0) > 0
            OR COALESCE(ss.sales_order_count, 0) > 0
          THEN 'Active'
          ELSE 'New'
        END AS status
       FROM users u
       LEFT JOIN (
         SELECT
           customer_id,
           COUNT(*) AS total_bookings,
           MIN(event_date) AS first_booking_date,
           MAX(event_date) AS last_booking_date,
           MIN(CASE
             WHEN event_date >= ${BUSINESS_SQL_CURRENT_DATE}
               AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'awaiting_payment', 'completed')
             THEN event_date
             ELSE NULL
           END) AS upcoming_event_date
         FROM bookings
         WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
         GROUP BY customer_id
       ) bs ON bs.customer_id = u.id
       LEFT JOIN (
         SELECT
           customer_id,
           COUNT(*) AS transaction_count,
           COALESCE(SUM(COALESCE(NULLIF(amount, 0), NULLIF(amount_paid, 0), 0)), 0) AS total_spent
         FROM transactions
         WHERE (
             LOWER(COALESCE(status, '')) IN ('paid', 'partial', 'success', 'completed')
             OR LOWER(COALESCE(payment_status, '')) IN ('paid', 'partial', 'success', 'completed')
           )
           AND LOWER(COALESCE(status, '')) NOT IN ('pending', 'unpaid', 'failed', 'cancelled', 'canceled', 'awaiting_payment', 'refunded')
           AND LOWER(COALESCE(payment_status, '')) NOT IN ('pending', 'unpaid', 'failed', 'cancelled', 'canceled', 'awaiting_payment', 'refunded')
         GROUP BY customer_id
       ) ts ON ts.customer_id = u.id
       LEFT JOIN (
         SELECT customer_id, COUNT(*) AS sales_order_count
         FROM sales_orders
         WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
         GROUP BY customer_id
       ) ss ON ss.customer_id = u.id
       WHERE u.role = 'customer'
       ORDER BY u.id DESC`,
      (err, results) => {
        if (err) {
          return res.status(500).json({
            message: "Unable to load customers right now."
          });
        }

        res.json(results);
      }
    );
  }
);

customerManagementRoutes.get(
  "/customers/:id/bookings",
  requireBackOffice,
  (req, res) => {
    const { id } = req.params;

    db.query(
      `SELECT
         b.id,
         b.booking_code,
         b.customer_id,
         b.customer_name,
         b.event_type,
         DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
         b.package_name,
         b.amount,
         b.payment_status,
         b.status,
         u.email,
         u.phone
       FROM bookings b
       LEFT JOIN users u ON b.customer_id = u.id
       WHERE b.customer_id = ?
       ORDER BY b.event_date DESC, b.id DESC`,
      [id],
      (err, results) => {
        if (err) {
          return res.status(500).json({
            message: "Unable to load customer bookings right now."
          });
        }

        res.json(results);
      }
    );
  }
);

customerManagementRoutes.get(
  "/customers/:id/sales-orders",
  requireBackOffice,
  async (req, res) => {
    const customerId = Number(req.params.id || 0);

    if (!customerId) {
      return res.status(400).json({
        message: "Valid customer id is required."
      });
    }

    try {
      const orders = await dbQuery(
        `
        SELECT
          so.id,
          so.order_code,
          so.order_code AS order_no,
          so.customer_id,
          so.customer_name,
          so.total_amount,
          so.amount_paid,
          so.payment_status,
          so.status,
          DATE_FORMAT(
            so.created_at,
            '%Y-%m-%dT%H:%i:%s.000Z'
          ) AS created_at,
          COALESCE(item_summary.item_count, 0) AS item_count,
          COALESCE(item_summary.items_text, '') AS summary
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
        ) item_summary
          ON item_summary.order_id = so.id
        WHERE so.customer_id = ?
          AND LOWER(COALESCE(so.status, ''))
              <> 'awaiting_payment'
        ORDER BY so.id DESC
        `,
        [customerId]
      );

      return res.json(
        (orders || []).map(order => ({
          ...order,
          total_amount: Number(order.total_amount || 0),
          amount_paid: Number(order.amount_paid || 0),
          item_count: Number(order.item_count || 0)
        }))
      );
    } catch (error) {
      logServerError(
        "load back-office customer sales orders",
        error
      );

      return res.status(500).json({
        message: "Failed to load customer sales orders."
      });
    }
  }
);

module.exports = {
  customerManagementRoutes
};