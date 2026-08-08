const express = require("express");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  qrActionIpLimiter,
  qrActionTokenLimiter,
  requireValidQrToken
} = require("../../middleware/qr");

const {
  logServerError
} = require("../../utils/shared/logger");

function qrMoneyToCents(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return null;
  }

  return Math.round(
    (amount + Number.EPSILON) * 100
  );
}

function createBookingManualPaymentRoutes({
  normalizeStaffActorName,
  verifyStaffScanPin,
  createQrActionError,
  logAdminActivity
} = {}) {
  const bookingManualPaymentRoutes =
    express.Router();

  bookingManualPaymentRoutes.post(
    "/booking-verification/:token/manual-payment",
    preventQrResponseCaching,
    qrActionIpLimiter,
    qrActionTokenLimiter,
    requireValidQrToken,
    async (req, res) => {
      const staffName =
        normalizeStaffActorName(
          req.body?.staff_name ||
          req.body?.recorded_by
        );

      if (!staffName) {
        return res.status(400).json({
          message:
            "Enter a valid staff name."
        });
      }

      const authorization =
        verifyStaffScanPin(
          req.body?.staff_pin
        );

      if (!authorization.ok) {
        return res
          .status(
            authorization.statusCode
          )
          .json({
            message:
              authorization.message
          });
      }

      const paymentMethod =
        String(
          req.body?.payment_method ||
          ""
        )
          .trim()
          .toLowerCase();

      const allowedMethods =
        new Set([
          "cash",
          "manual_gcash",
          "bank_transfer",
          "other"
        ]);

      if (
        !allowedMethods.has(
          paymentMethod
        )
      ) {
        return res.status(400).json({
          message:
            "Select a valid manual payment method."
        });
      }

      const referenceNumber =
        String(
          req.body?.reference_number ||
          ""
        ).trim();

      const paymentNotes =
        String(
          req.body?.payment_notes ||
          ""
        ).trim();

      if (
        referenceNumber.length > 100
      ) {
        return res.status(400).json({
          message:
            "Reference number must be 100 characters or fewer."
        });
      }

      if (
        paymentNotes.length > 500
      ) {
        return res.status(400).json({
          message:
            "Payment notes must be 500 characters or fewer."
        });
      }

      const amountReceivedCents =
        qrMoneyToCents(
          req.body?.amount_received ??
          req.body?.amount_paid
        );

      if (
        amountReceivedCents === null ||
        amountReceivedCents <= 0
      ) {
        return res.status(400).json({
          message:
            "Amount received must be greater than 0."
        });
      }

      try {
        const result =
          await withDbTransaction(
            async (connection) => {
              const rows =
                await transactionQuery(
                  connection,
                  `SELECT
                     id,
                     booking_code,
                     subtotal,
                     amount,
                     amount_paid,
                     downpayment_required,
                     payment_status,
                     status
                   FROM bookings
                   WHERE booking_qr_token = ?
                   LIMIT 1
                   FOR UPDATE`,
                  [req.qrToken]
                );

              if (!rows.length) {
                throw createQrActionError(
                  404,
                  INVALID_QR_MESSAGE
                );
              }

              const booking =
                rows[0];

              const currentStatus =
                String(
                  booking.status || ""
                )
                  .trim()
                  .toLowerCase();

              if (
                currentStatus ===
                  "cancelled" ||
                currentStatus ===
                  "canceled"
              ) {
                throw createQrActionError(
                  400,
                  "Payments cannot be recorded for a cancelled booking."
                );
              }

              const totalCents =
                qrMoneyToCents(
                  booking.subtotal ||
                  booking.amount ||
                  0
                );

              const currentPaidCents =
                qrMoneyToCents(
                  booking.amount_paid ||
                  0
                );

              if (
                totalCents === null ||
                currentPaidCents === null ||
                totalCents < 0 ||
                currentPaidCents < 0
              ) {
                throw new Error(
                  "Booking payment values are invalid."
                );
              }

              const remainingCents =
                Math.max(
                  0,
                  totalCents -
                  currentPaidCents
                );

              if (
                remainingCents <= 0
              ) {
                throw createQrActionError(
                  409,
                  "This booking has no remaining balance."
                );
              }

              if (
                amountReceivedCents >
                remainingCents
              ) {
                throw createQrActionError(
                  400,
                  "Amount received cannot exceed the remaining booking balance."
                );
              }

              const newPaidCents =
                currentPaidCents +
                amountReceivedCents;

              const newBalanceCents =
                totalCents -
                newPaidCents;

              const downpaymentCents =
                Math.max(
                  0,
                  qrMoneyToCents(
                    booking
                      .downpayment_required ||
                    0
                  ) || 0
                );

              const newPaymentStatus =
                newBalanceCents === 0
                  ? "paid"
                  : "partial";

              const newBookingStatus =
                currentStatus ===
                "completed"
                  ? "completed"
                  : (
                      newPaidCents >=
                      downpaymentCents
                    )
                    ? "confirmed"
                    : "pending";

              const txCountRows =
                await transactionQuery(
                  connection,
                  `SELECT
                     COUNT(*) AS total
                   FROM transactions
                   WHERE booking_id = ?`,
                  [booking.id]
                );

              const receiptNo =
                `RCPT-` +
                `${booking.booking_code}-` +
                `${String(
                  Number(
                    txCountRows[0]
                      ?.total || 0
                  ) + 1
                ).padStart(3, "0")}`;

              const paymentType =
                (
                  newBalanceCents === 0 &&
                  currentPaidCents === 0
                )
                  ? "full_payment"
                  : (
                      newBalanceCents ===
                      0
                    )
                    ? "final_payment"
                    : "partial_payment";

              const totalAmount =
                totalCents / 100;

              const amountReceived =
                amountReceivedCents / 100;

              const newPaid =
                newPaidCents / 100;

              const newBalance =
                newBalanceCents / 100;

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
                  newPaid,
                  newPaid,
                  newBalance,
                  newPaymentStatus,
                  newBookingStatus,
                  booking.id
                ]
              );

              await transactionQuery(
                connection,
                `INSERT INTO transactions
                 (
                   booking_id,
                   receipt_no,
                   payment_type,
                   total_amount,
                   amount,
                   balance_after,
                   method,
                   status,
                   transaction_date
                 )
                 VALUES (
                   ?, ?, ?, ?, ?,
                   ?, ?, ?, NOW()
                 )`,
                [
                  booking.id,
                  receiptNo,
                  paymentType,
                  totalAmount,
                  amountReceived,
                  newBalance,
                  paymentMethod,
                  newPaymentStatus
                ]
              );

              return {
                booking,
                receiptNo,
                amountReceived,
                newPaid,
                newBalance,
                newPaymentStatus,
                newBookingStatus
              };
            }
          );

        const auditParts = [
          `Manual QR payment recorded using ${paymentMethod}`,
          `amount ${result.amountReceived.toFixed(2)}`
        ];

        if (referenceNumber) {
          auditParts.push(
            `reference ${referenceNumber}`
          );
        }

        if (paymentNotes) {
          auditParts.push(
            `notes: ${paymentNotes}`
          );
        }

        logAdminActivity({
          admin_name:
            staffName,

          action_type:
            "add",

          module:
            "payments",

          target_id:
            result.booking.id,

          target_name:
            result.booking.booking_code,

          details:
            `${auditParts.join(", ")}.`
        });

        return res.json({
          success: true,

          message:
            `Payment recorded for booking ` +
            `${result.booking.booking_code}.`,

          receipt_no:
            result.receiptNo,

          amount_paid:
            result.newPaid,

          balance:
            result.newBalance,

          payment_status:
            result.newPaymentStatus,

          status:
            result.newBookingStatus
        });
      } catch (error) {
        if (!error?.isPublicQrError) {
          logServerError(
            "record manual QR payment",
            error
          );
        }

        return res
          .status(
            error?.isPublicQrError
              ? error.statusCode
              : 500
          )
          .json({
            message:
              error?.isPublicQrError
                ? error.message
                : (
                    "Unable to record the " +
                    "payment right now."
                  )
          });
      }
    }
  );

  return bookingManualPaymentRoutes;
}

module.exports = {
  createBookingManualPaymentRoutes
};