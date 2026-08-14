const express = require("express");

const db = require("../../../db");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  releaseBookingEventDatesInTransaction
} = require(
  "../../services/booking/event-date-reservations"
);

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

function createBookingCancellationRoutes({
  createNotification,
  restoreBookingSaleProducts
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

  bookingCancellationRoutes.delete(
    "/bookings/:id",
    requireCustomer,
    requireBookingAccess,
    (req, res) => {
      const id = Number(
        req.bookingAccess.id
      );

      const reason = String(
        req.body?.reason || ""
      ).trim();

      if (!reason) {
        return res
          .status(400)
          .json({
            message:
              "Cancellation reason is required."
          });
      }

      db.query(
        `SELECT
           id,
           booking_code,
           customer_id,
           customer_name,
           status,
           cancellation_status
         FROM bookings
         WHERE id = ?`,
        [id],
        async (error, results) => {
          if (error) {
            return res
              .status(500)
              .json({
                message:
                  "Unable to submit the cancellation request right now."
              });
          }

          if (!results.length) {
            return res
              .status(404)
              .json({
                message:
                  "Booking not found."
              });
          }

          const booking =
            results[0];

          const bookingStatus =
            String(
              booking.status || ""
            ).toLowerCase();

          const cancellationStatus =
            String(
              booking.cancellation_status ||
                "none"
            ).toLowerCase();

          if (
            ![
              "pending",
              "confirmed"
            ].includes(bookingStatus)
          ) {
            return res
              .status(400)
              .json({
                message:
                  "Only pending or confirmed bookings can request cancellation."
              });
          }

          if (
            cancellationStatus ===
            "pending"
          ) {
            return res
              .status(400)
              .json({
                message:
                  "This booking already has a pending cancellation request."
              });
          }

          db.query(
            `UPDATE bookings
             SET
               cancellation_status =
                 'pending',
               cancellation_reason = ?,
               cancellation_requested_at =
                 NOW(),
               cancellation_reviewed_at =
                 NULL,
               cancellation_reviewed_by =
                 NULL,
               cancellation_rejection_reason =
                 NULL
             WHERE id = ?`,
            [reason, id],
            async (updateError) => {
              if (updateError) {
                return res
                  .status(500)
                  .json({
                    message:
                      "Unable to submit the cancellation request right now."
                  });
              }

              try {
                await Promise.allSettled([
                  createNotification({
                    user_role:
                      "admin",

                    title:
                      `Cancellation Request: ` +
                      `${booking.booking_code}`,

                    message:
                      `${booking.customer_name} ` +
                      `requested to cancel booking ` +
                      `${booking.booking_code}. ` +
                      `Reason: ${reason}`,

                    type:
                      "booking",

                    ref_id:
                      booking.id
                  }),

                  createNotification({
                    user_role:
                      "customer",

                    user_id:
                      booking.customer_id,

                    title:
                      "Cancellation Request Submitted",

                    message:
                      `Your cancellation request for booking ` +
                      `${booking.booking_code} has been ` +
                      `submitted and is waiting for staff review.`,

                    type:
                      "booking",

                    ref_id:
                      booking.id
                  })
                ]);
              } catch (
                notificationError
              ) {
                logServerError(
                  "send cancellation request notifications",
                  notificationError
                );
              }

              return res.json({
                success: true,

                message:
                  "Cancellation request submitted. Waiting for staff review."
              });
            }
          );
        }
      );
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
            }
          );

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
                  `Down payment is non-refundable.`,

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