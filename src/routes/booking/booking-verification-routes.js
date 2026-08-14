const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  qrLookupIpLimiter,
  requireValidQrToken
} = require("../../middleware/qr");

const {
  normalizeDateOnly,
  localDateString
} = require("../../utils/shared/date-time");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  getBookingFulfillment
} = require("../../services/booking/booking-fulfillment");

function computeBookingReturnStatusLabel(
  booking = {}
) {
  const currentReturnStatus =
    String(
      booking.return_status || ""
    ).toLowerCase();

  if (
    currentReturnStatus ===
    "returned"
  ) {
    return "returned";
  }

  const returnDate =
    normalizeDateOnly(
      booking.rental_return_date
    );

  const today =
    localDateString(new Date());

  if (!returnDate) {
    return "pending_return";
  }

  if (returnDate < today) {
    return "overdue";
  }

  if (returnDate === today) {
    return "due_today";
  }

  return "pending_return";
}

const bookingVerificationRoutes =
  express.Router();

bookingVerificationRoutes.get(
  "/booking-verification/:token",
  preventQrResponseCaching,
  qrLookupIpLimiter,
  requireValidQrToken,
  async (req, res) => {
    try {
      const bookings = await dbQuery(
        `SELECT
           id,
           booking_code,
           customer_name,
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

           package_name,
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
           subtotal,
           amount,
           amount_paid,
           balance,
           payment_status,
           status

         FROM bookings

         WHERE booking_qr_token = ?

         LIMIT 1`,
        [req.qrToken]
      );

      if (!bookings.length) {
        return res
          .status(404)
          .json({
            message:
              INVALID_QR_MESSAGE
          });
      }

      const booking =
        bookings[0];

      const items = await dbQuery(
        `SELECT
           bi.id AS booking_item_id,
           bi.item_name,
           bi.qty,
           bi.qty_released,
           bi.qty_returned,
           bi.qty_damaged,
           bi.qty_lost,
           bi.release_status,
           bi.return_status,
           i.category,
           i.item_type,
           i.image

         FROM booking_items bi

         LEFT JOIN inventory i
           ON bi.inventory_id = i.id

         WHERE bi.booking_id = ?

         ORDER BY bi.id ASC`,
        [booking.id]
      );

      const totalAmount =
        Number(
          booking.subtotal ||
          booking.amount ||
          0
        );

      const amountPaid =
        Number(
          booking.amount_paid || 0
        );

      const storedBalance =
        Number(booking.balance);

      const fulfillment =
        await getBookingFulfillment(
          booking.id
        );

      return res.json({
        booking: {
          booking_code:
            booking.booking_code || "",

          customer_name:
            booking.customer_name || "",

          event_type:
            booking.event_type || "",

          event_date:
            booking.event_date || "",

          event_start_time:
            booking.event_start_time || "",

          event_end_date:
            booking.event_end_date || "",

          rental_return_date:
            booking.rental_return_date || "",

          rental_return_time:
            booking.rental_return_time || "",

          package_name:
            booking.package_name || "",

          release_status:
            booking.release_status || "",

          released_at:
            booking.released_at || "",

          released_by:
            booking.released_by || "",

          return_status:
            booking.return_status || "",

          returned_at:
            booking.returned_at || "",

          returned_by:
            booking.returned_by || "",

          return_notes:
            booking.return_notes || "",

          subtotal:
            Number(
              booking.subtotal || 0
            ),

          amount:
            Number(
              booking.amount || 0
            ),

          amount_paid:
            amountPaid,

          balance:
            Number.isFinite(
              storedBalance
            )
              ? storedBalance
              : Math.max(
                  0,
                  totalAmount -
                    amountPaid
                ),

          payment_status:
            booking.payment_status || "",

          status:
            booking.status || "",

          computed_return_status:
            computeBookingReturnStatusLabel(
              booking
            )
        },

        items: (items || []).map(
          (item) => ({
            booking_item_id:
              Number(item.booking_item_id),

            item_name:
              item.item_name || "",

            qty:
              Number(item.qty || 0),

            qty_released:
              Number(
                item.qty_released || 0
              ),

            qty_returned:
              Number(
                item.qty_returned || 0
              ),

            qty_damaged:
              Number(
                item.qty_damaged || 0
              ),

            qty_lost:
              Number(
                item.qty_lost || 0
              ),

            release_status:
              item.release_status || "",

            return_status:
              item.return_status || "",

            category:
              item.category || "",

            item_type:
              item.item_type || "",

            image:
              item.image || ""
          })
        ),

        fulfillment
      });
    } catch (error) {
      logServerError(
        "load booking QR verification details",
        error
      );

      return res
        .status(500)
        .json({
          message:
            "Unable to load verification details right now."
        });
    }
  }
);

module.exports = {
  bookingVerificationRoutes
};
