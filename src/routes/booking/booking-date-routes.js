const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  normalizeDateOnly
} = require(
  "../../utils/shared/date-time"
);

const bookingDateRoutes =
  express.Router();

bookingDateRoutes.get(
  "/bookings-by-date/:date",
  requireBackOffice,
  (req, res) => {
    const pickedDate =
      normalizeDateOnly(
        req.params.date
      );

    if (!pickedDate) {
      return res
        .status(400)
        .json({
          message:
            "Invalid date."
        });
    }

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

        TIME_FORMAT(
          b.event_end_time,
          '%H:%i'
        ) AS event_end_time,

        b.rental_return_method,

        DATE_FORMAT(
          b.rental_return_date,
          '%Y-%m-%d'
        ) AS rental_return_date,

        TIME_FORMAT(
          b.rental_return_time,
          '%H:%i'
        ) AS rental_return_time,

        DATE_FORMAT(
          b.rental_pickup_date,
          '%Y-%m-%d'
        ) AS rental_pickup_date,

        TIME_FORMAT(
          b.rental_pickup_window_start,
          '%H:%i'
        ) AS rental_pickup_window_start,

        TIME_FORMAT(
          b.rental_pickup_window_end,
          '%H:%i'
        ) AS rental_pickup_window_end,

        b.release_status,
        b.return_status,
        b.package_id,
        b.package_name,
        b.subtotal,
        b.downpayment_required,
        b.amount_paid,
        b.payment_status,
        b.stock_deducted,
        b.amount,
        b.status,
        u.email,
        u.phone,
        u.address

       FROM bookings b

       LEFT JOIN users u
         ON b.customer_id = u.id

       WHERE ? BETWEEN
         DATE(b.event_date)
         AND DATE(
           COALESCE(
             b.event_end_date,
             b.event_date
           )
         )

         AND b.status NOT IN (
           'awaiting_payment',
           'cancelled'
         )

       ORDER BY
         b.event_date DESC,
         b.id DESC`,
      [pickedDate],
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load bookings for this date right now."
            });
        }

        return res.json(
          results || []
        );
      }
    );
  }
);

module.exports = {
  bookingDateRoutes
};
