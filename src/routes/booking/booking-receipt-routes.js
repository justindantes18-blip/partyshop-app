const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  logServerError
} = require("../../utils/shared/logger");

const bookingReceiptRoutes =
  express.Router();

bookingReceiptRoutes.get(
  "/customer-booking-receipt/:id",
  requireCustomer,
  async (req, res) => {
    const bookingId = Number(
      req.params.id || 0
    );

    const customerId = Number(
      req.authUser.id
    );

    if (!bookingId) {
      return res.status(400).json({
        message:
          "Booking ID is required."
      });
    }

    try {
      const bookings = await dbQuery(
        `
        SELECT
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
          b.package_name,
          b.subtotal,
          b.amount,
          b.downpayment_required,
          b.amount_paid,
          b.paid_amount,
          b.required_payment,
          b.balance,
          b.payment_option,
          b.payment_status,
          b.status,
          b.customer_selections,
          b.selected_addons,
          b.selected_variants,
          b.selected_catering_dishes,
          b.reference_images,
          b.service_options,

          DATE_FORMAT(
            b.created_at,
            '%Y-%m-%d %h:%i %p'
          ) AS created_at,

          DATE_FORMAT(
            b.paid_at,
            '%Y-%m-%d %h:%i %p'
          ) AS paid_at,

          u.email,
          u.phone,
          u.address

        FROM bookings b

        LEFT JOIN users u
          ON b.customer_id = u.id

        WHERE b.id = ?
          AND b.customer_id = ?

        LIMIT 1
        `,
        [
          bookingId,
          customerId
        ]
      );

      if (!bookings.length) {
        return res.status(404).json({
          message:
            "Booking receipt not found."
        });
      }

      const booking =
        bookings[0];

      const items = await dbQuery(
        `
        SELECT
          bi.id,
          bi.inventory_id,
          bi.item_name,
          bi.qty,
          bi.qty_released,
          bi.qty_returned,
          bi.qty_damaged,
          bi.qty_lost,
          bi.release_status,
          bi.return_status,
          bi.release_notes,
          bi.return_notes,

          DATE_FORMAT(
            bi.released_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS released_at,

          DATE_FORMAT(
            bi.returned_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS returned_at,

          COALESCE(
            i.price,
            0
          ) AS unit_price,

          bi.qty *
          COALESCE(
            i.price,
            0
          ) AS subtotal,

          i.category,
          i.item_type,
          i.description

        FROM booking_items bi

        LEFT JOIN inventory i
          ON bi.inventory_id = i.id

        WHERE bi.booking_id = ?

        ORDER BY bi.id ASC
        `,
        [booking.id]
      );

      return res.json({
        booking: {
          ...booking,

          subtotal: Number(
            booking.subtotal ||
            booking.amount ||
            0
          ),

          amount: Number(
            booking.amount ||
            booking.subtotal ||
            0
          ),

          amount_paid: Number(
            booking.amount_paid ||
            booking.paid_amount ||
            0
          ),

          paid_amount: Number(
            booking.paid_amount ||
            booking.amount_paid ||
            0
          ),

          balance: Number(
            booking.balance || 0
          )
        },

        items: (items || []).map(
          (item) => ({
            id:
              item.id,

            inventory_id:
              item.inventory_id,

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

            release_notes:
              item.release_notes || "",

            return_notes:
              item.return_notes || "",

            released_at:
              item.released_at || "",

            returned_at:
              item.returned_at || "",

            unit_price:
              Number(
                item.unit_price || 0
              ),

            subtotal:
              Number(
                item.subtotal || 0
              ),

            category:
              item.category || "",

            item_type:
              item.item_type || ""
          })
        )
      });
    } catch (error) {
      logServerError(
        "load customer booking receipt",
        error
      );

      return res.status(500).json({
        message:
          "Failed to load booking receipt."
      });
    }
  }
);

bookingReceiptRoutes.get(
  "/customer/receipts/:bookingId",
  requireCustomer,
  async (req, res) => {
    const bookingId = Number(
      req.params.bookingId || 0
    );

    const customerId = Number(
      req.authUser.id
    );

    if (!bookingId) {
      return res.status(400).json({
        message:
          "Booking ID is required."
      });
    }

    try {
      const receipts = await dbQuery(
        `
        SELECT
          transaction_id,
          receipt_no,
          booking_id,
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
            event_end_date,
            '%Y-%m-%d'
          ) AS event_end_date,

          package_name,
          payment_type,

          CASE
            WHEN payment_type =
              'partial_payment'
            THEN
              'Partial Payment Receipt'

            WHEN payment_type =
              'final_payment'
            THEN
              'Final Payment Receipt'

            WHEN payment_type =
              'full_payment'
            THEN
              'Full Payment Receipt'

            ELSE
              'Payment Receipt'
          END AS receipt_label,

          total_amount,
          amount_paid,
          balance_after,
          payment_method,
          payment_status,
          paymongo_checkout_id,
          paymongo_payment_id,

          DATE_FORMAT(
            paid_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS paid_at

        FROM v_customer_receipts

        WHERE booking_id = ?
          AND customer_id = ?

        ORDER BY transaction_id ASC
        `,
        [
          bookingId,
          customerId
        ]
      );

      return res.json(
        (receipts || []).map(
          (receipt) => ({
            ...receipt,

            total_amount: Number(
              receipt.total_amount || 0
            ),

            amount_paid: Number(
              receipt.amount_paid || 0
            ),

            balance_after: Number(
              receipt.balance_after || 0
            )
          })
        )
      );
    } catch (error) {
      logServerError(
        "load customer receipts",
        error
      );

      return res.status(500).json({
        message:
          "Failed to load customer receipts."
      });
    }
  }
);

module.exports = {
  bookingReceiptRoutes
};