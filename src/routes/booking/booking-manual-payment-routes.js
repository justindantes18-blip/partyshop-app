const express = require("express");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  markServiceTeamReservationsBookedInTransaction
} = require("../../services/booking/service-team-reservations");

const {
  updateBookingEventDateReservationStatusInTransaction
} = require("../../services/booking/event-date-reservations");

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

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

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

const {
  tryAutoCompleteBookingFromQr
} = require("../../services/booking/booking-qr-auto-completion");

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
    requireBackOffice,
    async (req, res) => {
      const actor =
        getBackOfficeActor(req);

      const staffName =
        actor.name;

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

      const idempotencyKey = String(
        req.body?.idempotency_key || ""
      ).trim();

      if (!/^[A-Za-z0-9-]{16,100}$/.test(idempotencyKey)) {
        return res.status(400).json({
          message: "A valid manual payment attempt key is required."
        });
      }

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
                     customer_id,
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

              const duplicateRows = await transactionQuery(
                connection,
                `SELECT receipt_no, amount, balance_after, payment_status
                 FROM transactions
                 WHERE booking_id = ?
                   AND source_type = 'manual_booking_payment'
                   AND source_label = ?
                 LIMIT 1
                 FOR UPDATE`,
                [booking.id, idempotencyKey]
              );
              if (duplicateRows.length) {
                await activateConfirmedCustomizationRequestsInTransaction(connection, {
                  bookingId: booking.id
                });
                return {
                  booking,
                  receiptNo: duplicateRows[0].receipt_no,
                  amountReceived: Number(duplicateRows[0].amount || 0),
                  newPaid: Number(booking.amount_paid || 0),
                  newBalance: Number(duplicateRows[0].balance_after || 0),
                  newPaymentStatus: duplicateRows[0].payment_status,
                  newBookingStatus: booking.status,
                  alreadyProcessed: true
                };
              }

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

              if (["confirmed", "completed"].includes(newBookingStatus)) {
                await updateBookingEventDateReservationStatusInTransaction(
                  connection,
                  {
                    bookingId: booking.id,
                    reservationStatus: "booked",
                    holdExpiresAt: null
                  }
                );
                await markServiceTeamReservationsBookedInTransaction(
                  connection,
                  booking.id
                );
                await activateConfirmedCustomizationRequestsInTransaction(connection, {
                  bookingId: booking.id
                });
              }

              await insertBookingCollectionTransactionInTransaction(
                connection,
                {
                  bookingId: booking.id,
                  receiptNo,
                  paymentType,
                  totalAmount,
                  amount: amountReceived,
                  balanceAfter: newBalance,
                  method: paymentMethod,
                  paymentStatus: newPaymentStatus,
                  sourceType: "manual_booking_payment",
                  sourceLabel: idempotencyKey
                }
              );

              queuePaymentRealtimeEventAfterCommit(connection, {
                eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
                bookingId: booking.id,
                customerId: booking.customer_id
              });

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

        if (!result.alreadyProcessed) logAdminActivity({
          admin_id:
            actor.id,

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

        const qrCompletion =
          await tryAutoCompleteBookingFromQr({
            bookingId: result.booking.id,
            actor,
            logAdminActivity
          });

        return res.json({
          success: true,

          message:
            qrCompletion.changed
              ? `Payment recorded and Booking ${result.booking.booking_code} completed successfully.`
              : result.alreadyProcessed
              ? `Payment was already recorded for booking ${result.booking.booking_code}.`
              : `Payment recorded for booking ${result.booking.booking_code}.`,

          already_processed:
            Boolean(result.alreadyProcessed),

          receipt_no:
            result.receiptNo,

          amount_paid:
            result.newPaid,

          balance:
            result.newBalance,

          payment_status:
            result.newPaymentStatus,

          status:
            qrCompletion.completed
              ? "completed"
              : result.newBookingStatus,

          booking_completed:
            Boolean(qrCompletion.completed)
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
