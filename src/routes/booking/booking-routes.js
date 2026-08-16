const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth
} = require("../../middleware/auth");

const {
  customerBookingDisplayModel
} = require("../../services/booking/customer-booking-display");

const {
  withOperationalSourceCategory
} = require("../../services/finance/operational-source-classification");

function createBookingRoutes() {
  const bookingRoutes =
    express.Router();

  bookingRoutes.get(
    "/bookings",
    requireAuth,
    async (req, res) => {
      const sessionRole = String(
        req.authUser?.role || ""
      )
        .trim()
        .toLowerCase();

      const isBackOffice =
        BACKOFFICE_ROLES.has(
          sessionRole
        );

      const isCustomer =
        sessionRole === "customer";

      if (
        !isBackOffice &&
        !isCustomer
      ) {
        return res
          .status(403)
          .json({
            message:
              "Booking access denied."
          });
      }

      let customerId = null;

      if (isCustomer) {
        /*
         * Customers may only load
         * their own bookings.
         */
        customerId = Number(
          req.authUser.id
        );
      } else if (
        req.query.customer_id !==
        undefined
      ) {
        /*
         * Back-office users may
         * optionally filter by customer.
         */
        const requestedCustomerId =
          Number(
            req.query.customer_id
          );

        if (!requestedCustomerId) {
          return res
            .status(400)
            .json({
              message:
                "Invalid customer id."
            });
        }

        customerId =
          requestedCustomerId;
      }

      let sql = `
        SELECT
          id,
          booking_code,
          customer_id,
          customer_name,
          alternate_contact_phone,
          event_type,

          DATE_FORMAT(
            event_date,
            '%Y-%m-%d'
          ) AS event_date,

          TIME_FORMAT(
            event_start_time,
            '%H:%i'
          ) AS event_start_time,

          DATE_FORMAT(
            COALESCE(
              event_end_date,
              event_date
            ),
            '%Y-%m-%d'
          ) AS event_end_date,

          DATE_FORMAT(
            rental_return_date,
            '%Y-%m-%d'
          ) AS rental_return_date,

          TIME_FORMAT(
            rental_return_time,
            '%H:%i'
          ) AS rental_return_time,

          release_status,

          DATE_FORMAT(
            released_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS released_at,

          released_by,
          return_status,

          DATE_FORMAT(
            returned_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS returned_at,

          returned_by,
          return_notes,
          booking_qr_token,
          package_id,
          package_name,
          checkout_group_id,
          customer_selections,
          selected_addons,
          (SELECT cg.checkout_code FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_code,
          (SELECT cg.sales_order_id FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS linked_sales_order_id,
          (SELECT so.order_code FROM sales_orders so WHERE so.checkout_group_id = bookings.checkout_group_id AND so.customer_id = bookings.customer_id LIMIT 1) AS linked_order_code,
          (SELECT cg.booking_subtotal FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_booking_subtotal,
          (SELECT cg.sales_subtotal FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_sales_subtotal,
          (SELECT so.amount_paid FROM sales_orders so WHERE so.checkout_group_id = bookings.checkout_group_id AND so.customer_id = bookings.customer_id LIMIT 1) AS linked_sales_amount_paid,
          (SELECT GROUP_CONCAT(bi.item_name ORDER BY bi.id SEPARATOR '|||') FROM booking_items bi WHERE bi.booking_id = bookings.id) AS booking_items_text,
          (SELECT GROUP_CONCAT(soi.item_name ORDER BY soi.id SEPARATOR '|||') FROM sales_orders so INNER JOIN sales_order_items soi ON soi.order_id = so.id WHERE so.checkout_group_id = bookings.checkout_group_id) AS sales_items_text,
          subtotal,
          downpayment_required,
          amount_paid,
          paid_amount,
          required_payment,
          balance,
          payment_option,
          payment_status,
          stock_deducted,
          amount,
          status,

          COALESCE(
            cancellation_status,
            'none'
          ) AS cancellation_status,

          cancellation_reason,

          DATE_FORMAT(
            cancellation_requested_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS cancellation_requested_at,

          created_at,
          paid_at

        FROM bookings

        WHERE status <>
              'awaiting_payment'
      `;

      const params = [];

      if (customerId) {
        sql +=
          " AND customer_id = ?";

        params.push(customerId);
      }

      sql += `
        ORDER BY
          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) >= CURDATE()
            THEN 0
            ELSE 1
          END ASC,

          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) >= CURDATE()
            THEN DATE(event_date)
          END ASC,

          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) < CURDATE()
            THEN DATE(event_date)
          END DESC,

          id DESC
      `;

      db.query(
        sql,
        params,
        (error, results) => {
          if (error) {
            return res
              .status(500)
              .json({
                message:
                  "Unable to load bookings right now."
              });
          }

          return res.json((results || []).map(booking => withOperationalSourceCategory({
            ...customerBookingDisplayModel(booking),
            record_type: "booking"
          })));
        }
      );
    }
  );

  return bookingRoutes;
}

module.exports = {
  createBookingRoutes
};
