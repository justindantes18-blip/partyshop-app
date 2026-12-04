const { refundText, refundWindow } = require("../../../public/js/shared/payment-policy");
const express = require("express");

const db = require("../../../db");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

function toUtcIso(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(`${String(value).replace(' ', 'T').replace(/Z$/, '')}Z`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

const {
  releaseBookingEventDatesInTransaction
} = require(
  "../../services/booking/event-date-reservations"
);

const {
  releaseServiceTeamReservationsInTransaction: releaseServiceTeamsDefault
} = require("../../services/booking/service-team-reservations");

const {
  requireCustomer,
  requireBackOffice,
  requireBookingAccess,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  DEBUG,
  logServerError
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishBookingRealtimeEvent
} = require("../../services/realtime/booking-realtime");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  declineCustomizationRequestsForCancelledTransactionInTransaction
} = require("../../services/custom-requests/customization-request-activation");

function createBookingCancellationRoutes({
  createNotification,
  restoreBookingSaleProducts,
  releaseServiceTeamReservationsInTransaction = releaseServiceTeamsDefault
} = {}) {
  if (
    typeof createNotification !==
    "function"
  ) {
    throw new TypeError(
      "createNotification must be a function."
    );
  }

  if (
    typeof restoreBookingSaleProducts !==
    "function"
  ) {
    throw new TypeError(
      "restoreBookingSaleProducts must be a function."
    );
  }

  const bookingCancellationRoutes =
    express.Router();

  bookingCancellationRoutes.get(
    "/bookings/:id/cancellation-preview",
    requireCustomer,
    requireBookingAccess,
    async (req, res) => {
      const id = Number(req.bookingAccess.id);
      try {
        const bookingRows = await dbQuery(
          `SELECT id, booking_code, customer_id, customer_name, status, cancellation_status,
                  event_date, event_start_time, event_end_time, amount AS total_price, cancellation_reason,
                  cancellation_requested_at, cancellation_reviewed_at
           FROM bookings WHERE id = ? LIMIT 1`,
          [id]
        );
        if (!bookingRows.length) {
          return res.status(404).json({ message: "Booking not found." });
        }
        const booking = bookingRows[0];
        const bookingStatus = String(booking.status || "").toLowerCase();
        const cancellationStatus = String(booking.cancellation_status || "none").toLowerCase();

        const paymentRows = await dbQuery(
          `SELECT id AS transaction_id, receipt_no, amount, amount_paid, payment_method, method,
                  status, payment_status, paid_at, transaction_date, paymongo_payment_id
           FROM transactions
           WHERE booking_id = ?
             AND COALESCE(NULLIF(amount, 0), amount_paid, 0) > 0
             AND COALESCE(payment_type, '') <> 'refund_adjustment'
             AND (status IN ('paid','partial','success','completed') OR payment_status IN ('paid','partial','success','completed'))
           ORDER BY id ASC`,
          [id]
        );

        const refundRows = await dbQuery(
          `SELECT id, status, request_kind, reason, amount_requested, amount_approved,
                  provider_status, payment_paid_at, eligibility_deadline_at, request_effective_at, refunded_at
           FROM refund_requests
           WHERE booking_id = ?
           ORDER BY id DESC LIMIT 1`,
          [id]
        );
        const existingRefund = refundRows[0] || null;

        const nowIso = new Date().toISOString();
        const nowMs = Date.now();

        let totalPaid = 0;
        let eligibleRefundAmount = 0;
        let unverifiablePayments = 0;

        const payments = paymentRows.map(row => {
          const amt = Number(row.amount || row.amount_paid || 0);
          totalPaid += amt;
          const paidAtIso = toUtcIso(row.paid_at || row.transaction_date);
          const win = refundWindow({ paidAt: paidAtIso, requestedAt: nowIso, reason: 'voluntary_cancellation' });
          const isEligible = win.eligibility === 'within_window';
          if (win.eligibility === 'manual_review') unverifiablePayments += 1;
          if (isEligible) {
            eligibleRefundAmount += amt;
          }
          const deadlineMs = win.deadline ? new Date(win.deadline).getTime() : 0;
          const remainingMs = Math.max(0, deadlineMs - nowMs);
          return {
            transaction_id: row.transaction_id,
            receipt_no: row.receipt_no || `TXN-${row.transaction_id}`,
            amount: amt,
            payment_method: row.payment_method || row.method || 'Online Payment',
            paid_at: paidAtIso,
            deadline_at: win.deadline,
            eligibility: win.eligibility,
            is_eligible: isEligible,
            time_remaining_ms: remainingMs
          };
        });

        totalPaid = Math.round(totalPaid * 100) / 100;
        eligibleRefundAmount = Math.round(eligibleRefundAmount * 100) / 100;
        const hasCapturedPayments = totalPaid > 0;
        const isCancellable = ['pending', 'confirmed'].includes(bookingStatus) && cancellationStatus !== 'pending' && cancellationStatus !== 'approved';

        let scenario = 'unpaid';
        if (cancellationStatus === 'pending' || cancellationStatus === 'approved') {
          scenario = 'already_submitted';
        } else if (!hasCapturedPayments) {
          scenario = 'unpaid';
        } else if (eligibleRefundAmount > 0) {
          scenario = 'within_window';
        } else if (unverifiablePayments > 0) {
          // Missing or inconsistent payment timestamps are NOT an expired 12-hour window.
          scenario = 'verification_required';
        } else {
          scenario = 'outside_window';
        }

        return res.json({
          booking: {
            id: booking.id,
            booking_code: booking.booking_code,
            status: booking.status,
            cancellation_status: booking.cancellation_status,
            event_date: booking.event_date,
            total_price: Number(booking.total_price || 0)
          },
          payments,
          summary: {
            total_paid: totalPaid,
            eligible_refund_amount: eligibleRefundAmount,
            has_captured_payments: hasCapturedPayments,
            has_eligible_voluntary_refund: eligibleRefundAmount > 0,
            eligibility_needs_verification: unverifiablePayments > 0,
            all_payments_expired: hasCapturedPayments && eligibleRefundAmount === 0 && unverifiablePayments === 0,
            is_cancellable: isCancellable,
            scenario
          },
          existing_refund_request: existingRefund
        });
      } catch (err) {
        logServerError("cancellation preview error", err);
        return res.status(500).json({ message: "Unable to load cancellation preview details." });
      }
    }
  );

  bookingCancellationRoutes.delete(
    "/bookings/:id",
    requireCustomer,
    requireBookingAccess,
    async (req, res) => {
      const id = Number(req.bookingAccess.id);
      const reason = String(req.body?.reason || "").trim();
      const requestRefund = req.body?.request_refund === true || req.body?.request_refund === "true";

      if (!reason || reason.length < 5) {
        return res.status(400).json({
          message: "Please provide a valid cancellation reason (at least 5 characters)."
        });
      }

      try {
        const rows = await dbQuery(
          `SELECT id, booking_code, customer_id, customer_name, status, cancellation_status, checkout_group_id
           FROM bookings WHERE id = ? LIMIT 1`,
          [id]
        );

        if (!rows.length) {
          return res.status(404).json({ message: "Booking not found." });
        }

        const booking = rows[0];
        const bookingStatus = String(booking.status || "").toLowerCase();
        const cancellationStatus = String(booking.cancellation_status || "none").toLowerCase();

        if (!["pending", "confirmed"].includes(bookingStatus)) {
          return res.status(400).json({
            message: "Only pending or confirmed bookings can request cancellation."
          });
        }

        if (cancellationStatus === "pending") {
          return res.status(400).json({
            message: "This booking already has a pending cancellation request."
          });
        }

        if (cancellationStatus === "approved") {
          return res.status(400).json({
            message: "This booking has already been cancelled and approved."
          });
        }

        const paymentRows = await dbQuery(
          `SELECT id, receipt_no, amount, amount_paid, payment_method, method,
                  status, payment_status, paid_at, transaction_date, paymongo_payment_id
           FROM transactions
           WHERE booking_id = ?
             AND COALESCE(NULLIF(amount, 0), amount_paid, 0) > 0
             AND COALESCE(payment_type, '') <> 'refund_adjustment'
             AND (status IN ('paid','partial','success','completed') OR payment_status IN ('paid','partial','success','completed'))
           ORDER BY id ASC`,
          [id]
        );

        const nowIso = new Date().toISOString();
        const eligiblePayments = [];
        let eligibleRefundAmount = 0;

        for (const p of paymentRows) {
          const amt = Number(p.amount || p.amount_paid || 0);
          const paidAtIso = toUtcIso(p.paid_at || p.transaction_date);
          const win = refundWindow({ paidAt: paidAtIso, requestedAt: nowIso, reason: 'voluntary_cancellation' });
          if (win.eligibility === 'within_window') {
            eligiblePayments.push({ ...p, calculated_amount: amt, deadline: win.deadline, paidAtIso });
            eligibleRefundAmount += amt;
          }
        }
        eligibleRefundAmount = Math.round(eligibleRefundAmount * 100) / 100;

        if (requestRefund) {
          if (!paymentRows.length) {
            return res.status(400).json({
              message: "No payments were captured for this booking. Refund cannot be requested."
            });
          }
          if (!eligiblePayments.length || eligibleRefundAmount <= 0) {
            return res.status(400).json({
              message: "The 12-hour voluntary refund request window has expired for this booking's payments. Voluntary refund requests cannot be submitted after 12 hours from payment."
            });
          }
        }

        let refundRequestId = null;

        await withDbTransaction(async connection => {
          const lockedBooking = await transactionQuery(connection,
            'SELECT id, cancellation_status FROM bookings WHERE id = ? FOR UPDATE', [id]);
          if (!lockedBooking.length || String(lockedBooking[0].cancellation_status || '').toLowerCase() === 'pending') {
            throw Object.assign(new Error("This booking already has a pending cancellation request."), { statusCode: 400 });
          }

          await transactionQuery(connection,
            `UPDATE bookings
             SET cancellation_status = 'pending',
                 cancellation_reason = ?,
                 cancellation_requested_at = NOW(),
                 cancellation_reviewed_at = NULL,
                 cancellation_reviewed_by = NULL,
                 cancellation_rejection_reason = NULL
             WHERE id = ?`,
            [reason, id]
          );

          if (requestRefund && eligiblePayments.length > 0) {
            const existingRefund = await transactionQuery(connection,
              `SELECT id FROM refund_requests
               WHERE booking_id = ? AND status IN ('pending_review', 'approved', 'processing', 'completed')
               FOR UPDATE`, [id]);
            if (!existingRefund.length) {
              const primaryPayment = eligiblePayments[0];
              const insertedRefund = await transactionQuery(connection,
                `INSERT INTO refund_requests
                  (customer_id, source_transaction_id, booking_id, checkout_group_id, paymongo_payment_id,
                   request_kind, reason, amount_requested, status, payment_paid_at, eligibility_deadline_at,
                   request_effective_at, provider)
                 VALUES (?, ?, ?, ?, ?, 'voluntary_cancellation', ?, ?, 'pending_review', ?, ?, NOW(), ?)`,
                [booking.customer_id, primaryPayment.id, booking.id, booking.checkout_group_id || null,
                 primaryPayment.paymongo_payment_id || null, reason, eligibleRefundAmount,
                 primaryPayment.paidAtIso ? primaryPayment.paidAtIso.replace('T', ' ').replace(/Z$/, '') : null,
                 primaryPayment.deadline ? primaryPayment.deadline.replace('T', ' ').replace(/Z$/, '') : null,
                 primaryPayment.paymongo_payment_id ? 'paymongo' : 'manual']
              );
              refundRequestId = insertedRefund.insertId;

              const allocInserts = eligiblePayments.map(p => [refundRequestId, p.id, p.calculated_amount]);
              if (allocInserts.length) {
                await transactionQuery(connection,
                  'INSERT INTO refund_request_allocations (refund_request_id, transaction_id, amount) VALUES ?',
                  [allocInserts]
                );
              }
            }
          }
        });

        publishBookingRealtimeEvent({
          eventName: REALTIME_EVENTS.BOOKING_CANCELLATION_REQUESTED,
          bookingId: booking.id,
          customerId: booking.customer_id
        });

        try {
          if (requestRefund && refundRequestId) {
            const formattedAmount = eligibleRefundAmount.toFixed(2);
            await Promise.allSettled([
              createNotification({
                user_role: "admin",
                title: `Cancellation & Refund Request: ${booking.booking_code}`,
                message: `${booking.customer_name} requested cancellation and a voluntary refund of ₱${formattedAmount} for booking ${booking.booking_code} within the 12-hour window. Reason: ${reason}`,
                type: "booking",
                ref_id: booking.id
              }),
              createNotification({
                user_role: "customer",
                user_id: booking.customer_id,
                title: "Cancellation & Refund Request Submitted",
                message: `Your cancellation and refund request (₱${formattedAmount}) for booking ${booking.booking_code} has been submitted for staff review. Cancellation and refund are reviewed independently. If approved, follow the claim method and instructions shown in your refund conversation.`,
                type: "booking",
                ref_id: booking.id
              })
            ]);
          } else {
            await Promise.allSettled([
              createNotification({
                user_role: "admin",
                title: `Cancellation Request: ${booking.booking_code}`,
                message: `${booking.customer_name} requested to cancel booking ${booking.booking_code}. Reason: ${reason}`,
                type: "booking",
                ref_id: booking.id
              }),
              createNotification({
                user_role: "customer",
                user_id: booking.customer_id,
                title: "Cancellation Request Submitted",
                message: `Your cancellation request for booking ${booking.booking_code} has been submitted and is waiting for staff review.`,
                type: "booking",
                ref_id: booking.id
              })
            ]);
          }
        } catch (notificationError) {
          logServerError("send cancellation request notifications", notificationError);
        }

        return res.json({
          success: true,
          refund_requested: Boolean(requestRefund && refundRequestId),
          refund_request_id: refundRequestId,
          amount_requested: refundRequestId ? eligibleRefundAmount : 0,
          message: refundRequestId
            ? "Cancellation and voluntary refund request submitted. Waiting for staff review."
            : "Cancellation request submitted. Waiting for staff review."
        });
      } catch (err) {
        logServerError("submit cancellation request", err);
        return res.status(err.statusCode || 500).json({
          message: err.message || "Unable to submit the cancellation request right now."
        });
      }
    }
  );

  bookingCancellationRoutes.post(
    "/bookings/:id/cancellation/approve",
    requireBackOffice,
    async (req, res) => {
      const {
        id
      } = req.params;

      const actor =
        getBackOfficeActor(req);

      const adminName =
        actor.name;

      try {
        const rows = await dbQuery(
          `SELECT
             id,
             booking_code,
             customer_id,
             customer_name,
             status,
             stock_deducted,
             cancellation_status,
             cancellation_reason
           FROM bookings
           WHERE id = ?
           LIMIT 1`,
          [id]
        );

        if (!rows.length) {
          return res
            .status(404)
            .json({
              message:
                "Booking not found."
            });
        }

        const booking =
          rows[0];

        if (
          String(booking.cancellation_status || "").toLowerCase() === "approved" &&
          String(booking.status || "").toLowerCase() === "cancelled"
        ) {
          return res.json({
            success: true,
            already_approved: true,
            message: "Cancellation request was already approved."
          });
        }

        if (
          String(
            booking.cancellation_status ||
              ""
          ).toLowerCase() !==
          "pending"
        ) {
          return res
            .status(400)
            .json({
              message:
                "This booking has no pending cancellation request."
            });
        }

        const finishApprove =
          async () => {
            await restoreBookingSaleProducts(
            booking.id,
            booking.booking_code
          );

          await withDbTransaction(
            async (connection) => {
              await transactionQuery(
                connection,
                `UPDATE bookings
                SET
                  status = 'cancelled',

                  stock_deducted =
                    CASE
                      WHEN stock_deducted = 1
                      THEN 0
                      ELSE stock_deducted
                    END,

                  cancellation_status =
                    'approved',

                  cancellation_reviewed_at =
                    NOW(),

                  cancellation_reviewed_by =
                    ?

                WHERE id = ?`,
                [
                  adminName,
                  booking.id
                ]
              );

              await releaseBookingEventDatesInTransaction(
                connection,
                {
                  bookingId:
                    booking.id
                }
              );
              await releaseServiceTeamReservationsInTransaction(
                connection,
                booking.id,
                { allowBooked: true }
              );
              await declineCustomizationRequestsForCancelledTransactionInTransaction(
                connection,
                { bookingId: Number(booking.id) }
              );
            }
          );

            publishBookingRealtimeEvent({
              eventName:
                REALTIME_EVENTS.BOOKING_CANCELLATION_UPDATED,
              bookingId: booking.id,
              customerId: booking.customer_id
            });

            logAdminActivity({
              admin_id: actor.id,
              admin_name:
                `${actor.name} (${actor.role})`,
              action_type:
                "booking_cancellation_approved",
              module: "bookings",
              target_id: booking.id,
              target_name: booking.booking_code,
              details:
                `Cancellation request approved for ${booking.booking_code}. Booking status changed to cancelled.`
            });

            await Promise.allSettled([
              createNotification({
                user_role:
                  "customer",

                user_id:
                  booking.customer_id,

                title:
                  "Cancellation Approved",

                message:
                  `Your cancellation request for booking ` +
                  `${booking.booking_code} has been approved. ` +
                  refundText,

                type:
                  "booking",

                ref_id:
                  booking.id
              }),

              createNotification({
                user_role:
                  "admin",

                title:
                  `Cancellation Approved: ` +
                  `${booking.booking_code}`,

                message:
                  `${adminName} approved the cancellation ` +
                  `request for ${booking.booking_code}.`,

                type:
                  "booking",

                ref_id:
                  booking.id
              })
            ]);

            return res.json({
              success: true,

              message:
                "Cancellation request approved."
            });
          };

        return await finishApprove();
      } catch (error) {
        if (DEBUG) {
          console.error(
            "Cancellation approval failed:",
            {
              code: error?.code,
              message:
                error?.message
            }
          );
        }

        return res
          .status(500)
          .json({
            message:
              "Failed to approve cancellation request."
          });
      }
    }
  );

  bookingCancellationRoutes.post(
    "/bookings/:id/cancellation/reject",
    requireBackOffice,
    async (req, res) => {
      const {
        id
      } = req.params;

      const actor =
        getBackOfficeActor(req);

      const adminName =
        actor.name;

      const rejectionReason =
        String(
          req.body
            ?.rejection_reason ||
            ""
        ).trim();

      try {
        const rows = await dbQuery(
          `SELECT
             id,
             booking_code,
             customer_id,
             customer_name,
             cancellation_status
           FROM bookings
           WHERE id = ?
           LIMIT 1`,
          [id]
        );

        if (!rows.length) {
          return res
            .status(404)
            .json({
              message:
                "Booking not found."
            });
        }

        const booking =
          rows[0];

        if (
          String(
            booking.cancellation_status ||
              ""
          ).toLowerCase() !==
          "pending"
        ) {
          return res
            .status(400)
            .json({
              message:
                "This booking has no pending cancellation request."
            });
        }

        await dbQuery(
          `UPDATE bookings
           SET
             cancellation_status =
               'rejected',

             cancellation_reviewed_at =
               NOW(),

             cancellation_reviewed_by =
               ?,

             cancellation_rejection_reason =
               ?

           WHERE id = ?`,
          [
            adminName,
            rejectionReason || null,
            booking.id
          ]
        );

        publishBookingRealtimeEvent({
          eventName:
            REALTIME_EVENTS.BOOKING_CANCELLATION_UPDATED,
          bookingId: booking.id,
          customerId: booking.customer_id
        });

        logAdminActivity({
          admin_id: actor.id,
          admin_name:
            `${actor.name} (${actor.role})`,
          action_type:
            "booking_cancellation_rejected",
          module: "bookings",
          target_id: booking.id,
          target_name: booking.booking_code,
          details: rejectionReason
            ? `Cancellation request rejected for ${booking.booking_code}. Reason: ${rejectionReason}`
            : `Cancellation request rejected for ${booking.booking_code}.`
        });

        await Promise.allSettled([
          createNotification({
            user_role:
              "customer",

            user_id:
              booking.customer_id,

            title:
              "Cancellation Request Rejected",

            message:
              rejectionReason
                ? (
                    `Your cancellation request for booking ` +
                    `${booking.booking_code} was rejected. ` +
                    `Reason: ${rejectionReason}`
                  )
                : (
                    `Your cancellation request for booking ` +
                    `${booking.booking_code} was rejected.`
                  ),

            type:
              "booking",

            ref_id:
              booking.id
          }),

          createNotification({
            user_role:
              "admin",

            title:
              `Cancellation Rejected: ` +
              `${booking.booking_code}`,

            message:
              `${adminName} rejected the cancellation ` +
              `request for ${booking.booking_code}.`,

            type:
              "booking",

            ref_id:
              booking.id
          })
        ]);

        return res.json({
          success: true,

          message:
            "Cancellation request rejected."
        });
      } catch (error) {
        if (DEBUG) {
          console.error(
            "Cancellation rejection failed:",
            {
              code: error?.code,
              message:
                error?.message
            }
          );
        }

        return res
          .status(500)
          .json({
            message:
              "Failed to reject cancellation request."
          });
      }
    }
  );

  return bookingCancellationRoutes;
}

module.exports = {
  createBookingCancellationRoutes
};
