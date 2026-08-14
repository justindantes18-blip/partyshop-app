const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  normalizeDateOnly
} = require("../../utils/shared/date-time");

const bookingDateRoutes =
  express.Router();

bookingDateRoutes.get(
  "/unavailable-event-dates",
  (req, res) => {
    db.query(
      `SELECT
         DATE_FORMAT(
           reserved_date,
           '%Y-%m-%d'
         ) AS reserved_date
       FROM event_date_reservations
       WHERE reserved_date >= CURDATE()
         AND (
           reservation_status IN (
             'awaiting_payment',
             'booked'
           )
           OR (
             reservation_status = 'prepared'
             AND (
               hold_expires_at IS NULL
               OR hold_expires_at > NOW()
             )
           )
         )
       ORDER BY reserved_date ASC`,
      [],
      (error, results) => {
        if (error) {
          return res.status(500).json({
            message:
              "Unable to load unavailable event dates right now."
          });
        }

        const dates =
          [...new Set(
            (results || [])
              .map(
                (row) =>
                  normalizeDateOnly(
                    row.reserved_date
                  )
              )
              .filter(Boolean)
          )].sort();

        res.set(
          "Cache-Control",
          "no-store"
        );

        return res.json({
          unavailable_dates:
            dates
        });
      }
    );
  }
);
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

        DATE_FORMAT(
          b.rental_return_date,
          '%Y-%m-%d'
        ) AS rental_return_date,

        TIME_FORMAT(
          b.rental_return_time,
          '%H:%i'
        ) AS rental_return_time,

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