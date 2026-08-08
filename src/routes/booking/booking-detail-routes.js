const express = require("express");

const db = require("../../../db");

const {
  requireAuth,
  requireBookingAccess
} = require("../../middleware/auth");

const bookingDetailRoutes =
  express.Router();

bookingDetailRoutes.get(
  "/bookings/:id",
  requireAuth,
  requireBookingAccess,
  (req, res) => {
    const id = Number(
      req.bookingAccess.id
    );

    db.query(
      `SELECT
         b.id,
         b.booking_code,
         b.customer_id,
         b.customer_name,
         b.event_type,

         DATE_FORMAT(
           b.event_date,
           '%Y-%m-%d'
         ) AS event_date,

         TIME_FORMAT(
           b.event_start_time,
           '%H:%i'
         ) AS event_start_time,

         DATE_FORMAT(
           COALESCE(
             b.event_end_date,
             b.event_date
           ),
           '%Y-%m-%d'
         ) AS event_end_date,

         DATE_FORMAT(
           b.rental_return_date,
           '%Y-%m-%d'
         ) AS rental_return_date,

         TIME_FORMAT(
           b.rental_return_time,
           '%H:%i'
         ) AS rental_return_time,

         b.release_status,

         DATE_FORMAT(
           b.released_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS released_at,

         b.released_by,
         b.return_status,

         DATE_FORMAT(
           b.returned_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS returned_at,

         b.returned_by,
         b.return_notes,
         b.booking_qr_token,
         b.package_id,
         b.package_name,
         b.subtotal,
         b.downpayment_required,
         b.amount_paid,
         b.paid_amount,
         b.required_payment,
         b.balance,
         b.payment_option,
         b.payment_status,
         b.stock_deducted,
         b.amount,
         b.status,
         b.customer_selections,
         b.selected_addons,
         b.selected_variants,
         b.selected_catering_dishes,
         b.reference_images,
         b.service_options,

         COALESCE(
           b.cancellation_status,
           'none'
         ) AS cancellation_status,

         b.cancellation_reason,

         DATE_FORMAT(
           b.cancellation_requested_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS cancellation_requested_at,

         u.email,
         u.phone,
         u.address

       FROM bookings b

       LEFT JOIN users u
         ON b.customer_id = u.id

       WHERE b.id = ?`,
      [id],
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load the booking right now."
            });
        }

        if (!results.length) {
          return res
            .status(404)
            .json({
              message:
                "Booking not found"
            });
        }

        return res.json(
          results[0]
        );
      }
    );
  }
);

module.exports = {
  bookingDetailRoutes
};