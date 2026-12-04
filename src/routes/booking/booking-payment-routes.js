const express = require("express");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  updateBookingEventDateReservationStatusInTransaction
} = require("../../services/booking/event-date-reservations");

const {
  markServiceTeamReservationsBookedInTransaction
} = require("../../services/booking/service-team-reservations");

const {
  insertBookingCollectionTransactionInTransaction
} = require("../../services/finance/booking-transaction-finalization");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  queuePaymentRealtimeEventAfterCommit
} = require("../../services/realtime/payment-realtime");

const {
  activateConfirmedCustomizationRequestsInTransaction
} = require("../../services/custom-requests/customization-request-activation");

const bookingPaymentRoutes = express.Router();

bookingPaymentRoutes.post(
  "/bookings/:id/pay",
  requireBackOffice,
  async (req, res) => {
    const bookingId = Number(req.params.id || 0);
    const paymentAmount = Number(req.body.amount_paid);
    const idempotencyKey = String(req.body.idempotency_key || "").trim();
    const paymentMethod = String(req.body.payment_method || "cash").trim().toLowerCase();

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: "Invalid booking id." });
    }
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return res.status(400).json({ message: "Invalid payment amount." });
    }
    if (!/^[A-Za-z0-9-]{16,100}$/.test(idempotencyKey)) {
      return res.status(400).json({ message: "A valid payment attempt key is required." });
    }
    if (!["cash", "gcash", "bank_transfer", "other"].includes(paymentMethod)) {
      return res.status(400).json({ message: "Invalid payment method." });
    }

    try {
      const result = await withDbTransaction(async connection => {
        const bookingRows = await transactionQuery(
          connection,
          `SELECT id, booking_code, customer_id, amount_paid, downpayment_required, subtotal, status
           FROM bookings
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [bookingId]
        );
        if (!bookingRows.length) {
          throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
        }

        const booking = bookingRows[0];
        const duplicateRows = await transactionQuery(
          connection,
          `SELECT receipt_no, balance_after, payment_status
           FROM transactions
           WHERE booking_id = ?
             AND source_type = 'manual_booking_payment_api'
             AND source_label = ?
           LIMIT 1
           FOR UPDATE`,
          [bookingId, idempotencyKey]
        );
        if (duplicateRows.length) {
          await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId });
          return {
            newAmountPaid: Number(booking.amount_paid || 0),
            newPaymentStatus: duplicateRows[0].payment_status,
            nextStatus: booking.status,
            receiptNo: duplicateRows[0].receipt_no,
            alreadyProcessed: true
          };
        }
        const currentStatus = String(booking.status || "").trim().toLowerCase();
        if (["cancelled", "canceled"].includes(currentStatus)) {
          throw Object.assign(
            new Error("Payments cannot be recorded for a cancelled booking."),
            { statusCode: 409 }
          );
        }

        const currentAmountPaid = Number(booking.amount_paid || 0);
        const subtotal = Number(booking.subtotal || 0);
        const remainingBalance = Math.max(subtotal - currentAmountPaid, 0);
        if (remainingBalance <= 0) {
          throw Object.assign(
            new Error("This booking is already fully paid."),
            { statusCode: 409 }
          );
        }
        if (paymentAmount > remainingBalance) {
          throw Object.assign(
            new Error(`Payment exceeds the remaining balance of PHP ${remainingBalance.toFixed(2)}.`),
            { statusCode: 400 }
          );
        }

        const newAmountPaid = currentAmountPaid + paymentAmount;
        const downpaymentRequired = Number(booking.downpayment_required || 0);
        const newPaymentStatus = newAmountPaid >= subtotal ? "paid" : "partial";
        const nextStatus = currentStatus === "completed"
          ? "completed"
          : newAmountPaid >= downpaymentRequired
            ? "confirmed"
            : "pending";

        const newBalance = Math.max(subtotal - newAmountPaid, 0);

        await transactionQuery(
          connection,
          `UPDATE bookings
           SET
             amount_paid = ?,
             paid_amount = ?,
             balance = ?,
             payment_status = ?,
             status = ?,
             paid_at = NOW()
           WHERE id = ?`,
          [
            newAmountPaid,
            newAmountPaid,
            newBalance,
            newPaymentStatus,
            nextStatus,
            bookingId
          ]
        );

        if (["confirmed", "completed"].includes(nextStatus)) {
          await updateBookingEventDateReservationStatusInTransaction(
            connection,
            {
              bookingId,
              reservationStatus: "booked",
              holdExpiresAt: null
            }
          );
          await markServiceTeamReservationsBookedInTransaction(
            connection,
            bookingId
          );
          await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId });
        }

        const countRows = await transactionQuery(
          connection,
          "SELECT COUNT(*) AS total FROM transactions WHERE booking_id = ?",
          [bookingId]
        );
        const receiptNo = `RCPT-${booking.booking_code}-${String(
          Number(countRows[0]?.total || 0) + 1
        ).padStart(3, "0")}`;
        const paymentType = newPaymentStatus === "partial"
          ? "partial_payment"
          : currentAmountPaid > 0
            ? "final_payment"
            : "full_payment";

        await insertBookingCollectionTransactionInTransaction(
          connection,
          {
            bookingId,
            receiptNo,
            paymentType,
            totalAmount: subtotal,
            amount: paymentAmount,
            balanceAfter: newBalance,
            method: paymentMethod,
            paymentStatus: newPaymentStatus,
            sourceType: "manual_booking_payment_api",
            sourceLabel: idempotencyKey
          }
        );

        queuePaymentRealtimeEventAfterCommit(connection, {
          eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
          bookingId,
          customerId: booking.customer_id
        });

        return {
          newAmountPaid,
          newPaymentStatus,
          nextStatus,
          receiptNo,
          alreadyProcessed: false
        };
      });

      return res.json({
        message: result.alreadyProcessed
          ? "Payment was already recorded."
          : "Payment recorded. Rental availability is tracked from booking reservations.",
        already_processed: result.alreadyProcessed,
        receipt_no: result.receiptNo,
        amount_paid: result.newAmountPaid,
        payment_status: result.newPaymentStatus,
        status: result.nextStatus,
        stock_deducted: 0
      });
    } catch (error) {
      const statusCode = Number(error.statusCode) || 500;
      return res.status(statusCode).json({
        message: statusCode < 500
          ? error.message
          : "Unable to record the payment right now."
      });
    }
  }
);

module.exports = {
  bookingPaymentRoutes
};
