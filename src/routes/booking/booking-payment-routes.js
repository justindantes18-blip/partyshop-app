const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireBackOffice
} = require("../../middleware/auth");

const bookingPaymentRoutes =
  express.Router();

bookingPaymentRoutes.post(
  "/bookings/:id/pay",
  requireBackOffice,
  async (req, res) => {
    const id = Number(
      req.params.id || 0
    );

    if (!id) {
      return res
        .status(400)
        .json({
          message:
            "Invalid booking id."
        });
    }

    const paymentAmount = Number(
      req.body.amount_paid
    );

    if (
      !Number.isFinite(
        paymentAmount
      ) ||
      paymentAmount <= 0
    ) {
      return res
        .status(400)
        .json({
          message:
            "Invalid payment amount."
        });
    }

    try {
      const bookingRows =
        await dbQuery(
          `SELECT
             id,
             amount_paid,
             downpayment_required,
             subtotal,
             status
           FROM bookings
           WHERE id = ?
           LIMIT 1`,
          [id]
        );

      if (!bookingRows.length) {
        return res
          .status(404)
          .json({
            message:
              "Booking not found"
          });
      }

      const booking =
        bookingRows[0];

      const currentAmountPaid =
        Number(
          booking.amount_paid || 0
        );

      const subtotal =
        Number(
          booking.subtotal || 0
        );

      const remainingBalance =
        Math.max(
          subtotal -
            currentAmountPaid,
          0
        );

      if (
        remainingBalance <= 0
      ) {
        return res
          .status(400)
          .json({
            message:
              "This booking is already fully paid."
          });
      }

      if (
        paymentAmount >
        remainingBalance
      ) {
        return res
          .status(400)
          .json({
            message:
              `Payment exceeds the remaining balance of ` +
              `₱${remainingBalance.toFixed(2)}.`
          });
      }

      const newAmountPaid =
        currentAmountPaid +
        paymentAmount;

      const downpaymentRequired =
        Number(
          booking
            .downpayment_required ||
          0
        );

      const newPaymentStatus =
        newAmountPaid >= subtotal
          ? "paid"
          : newAmountPaid > 0
            ? "partial"
            : "unpaid";

      const nextStatus =
        newAmountPaid >=
        downpaymentRequired
          ? "confirmed"
          : "pending";

      await dbQuery(
        `UPDATE bookings
         SET
           amount_paid = ?,
           payment_status = ?,
           status = ?
         WHERE id = ?`,
        [
          newAmountPaid,
          newPaymentStatus,
          nextStatus,
          id
        ]
      );

      res.json({
        message:
          "Payment recorded. Rental availability is tracked from booking reservations.",

        amount_paid:
          newAmountPaid,

        payment_status:
          newPaymentStatus,

        status:
          nextStatus,

        stock_deducted: 0
      });
    } catch (error) {
      res.status(500).json({
        message:
          "Unable to record the payment right now."
      });
    }
  }
);

module.exports = {
  bookingPaymentRoutes
};