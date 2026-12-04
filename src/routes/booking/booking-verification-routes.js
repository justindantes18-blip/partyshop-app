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
  businessDateString
} = require("../../utils/shared/date-time");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  getBookingFulfillment
} = require("../../services/booking/booking-fulfillment");

const {
  getTrustedRentalRecoverySchedule
} = require("../../services/booking/booking-return-policy");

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

  const returnDate = normalizeDateOnly(
    getTrustedRentalRecoverySchedule(booking).date
  );

const today =
  businessDateString(new Date());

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
           customer_id,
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

           TIME_FORMAT(
             event_end_time,
             '%H:%i'
           ) AS event_end_time,

           rental_return_method,

           DATE_FORMAT(
             rental_return_date,
             '%Y-%m-%d'
           ) AS rental_return_date,

           TIME_FORMAT(
             rental_return_time,
             '%H:%i'
           ) AS rental_return_time,

           DATE_FORMAT(
             rental_pickup_date,
             '%Y-%m-%d'
           ) AS rental_pickup_date,

           TIME_FORMAT(
             rental_pickup_window_start,
             '%H:%i'
           ) AS rental_pickup_window_start,

           TIME_FORMAT(
             rental_pickup_window_end,
             '%H:%i'
           ) AS rental_pickup_window_end,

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
           status,
           checkout_group_id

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

      let linkedSalesOrder = null;

      if (Number(booking.checkout_group_id || 0) > 0) {
        const linkedOrders = await dbQuery(
          `SELECT
             so.id,
             so.order_code,
             so.payment_status,
             so.status,
             so.fulfillment_method
           FROM checkout_groups cg
           INNER JOIN sales_orders so
             ON so.id = cg.sales_order_id
            AND so.checkout_group_id = cg.id
           WHERE cg.id = ?
             AND cg.booking_id = ?
             AND so.customer_id = ?
           LIMIT 1`,
          [
            Number(booking.checkout_group_id),
            Number(booking.id),
            Number(booking.customer_id)
          ]
        );

        if (linkedOrders.length) {
          const linkedOrder = linkedOrders[0];
          const shopItems = await dbQuery(
            `SELECT
               id,
               item_name,
               selected_color,
               selected_size,
               qty,
               image
             FROM sales_order_items
             WHERE order_id = ?
             ORDER BY id ASC`,
            [linkedOrder.id]
          );

          linkedSalesOrder = {
            order_code:
              linkedOrder.order_code || "",
            payment_status:
              linkedOrder.payment_status || "",
            status:
              linkedOrder.status || "",
            fulfillment_method:
              linkedOrder.fulfillment_method || "",
            items: (shopItems || []).map((item) => ({
              item_name: item.item_name || "",
              selected_color: item.selected_color || "",
              selected_size: item.selected_size || "",
              qty: Number(item.qty || 0),
              image: item.image || ""
            }))
          };
        }
      }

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

          event_end_time:
            booking.event_end_time || "",

          rental_return_method:
            booking.rental_return_method || "",

          rental_return_date:
            booking.rental_return_date || "",

          rental_return_time:
            booking.rental_return_time || "",

          rental_pickup_date:
            booking.rental_pickup_date || "",

          rental_pickup_window_start:
            booking.rental_pickup_window_start || "",

          rental_pickup_window_end:
            booking.rental_pickup_window_end || "",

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

        fulfillment,

        linked_sales_order:
          linkedSalesOrder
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
