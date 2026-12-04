const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  finalizeBookingPaymentInTransaction,
  createBookingPaymentNotifications
} = require("../booking/booking-payments");

const {
  updateBookingEventDateReservationStatusInTransaction
} = require(
  "../booking/event-date-reservations"
);

const {
  markServiceTeamReservationsBookedInTransaction
} = require("../booking/service-team-reservations");

const {
  finalizeSalesOrderPaymentInTransaction,
  createSalesOrderPaymentNotifications
} = require("../sales/sales-order-payments");

const {
  getTrustedCustomPackageIdentity
} = require("../booking/customer-booking-display");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queuePaymentRealtimeEventAfterCommit
} = require("../realtime/payment-realtime");

const {
  activateConfirmedCustomizationRequestsInTransaction
} = require("../custom-requests/customization-request-activation");

function createCombinedCheckoutPaymentFinalizer({
  checkoutGroupStorageReady,
  getCheckoutGroupStorageError
}) {
  return async function finalizeCombinedCheckoutPayment({
    checkoutGroupId,
    checkoutSessionId,
    paymongoPaymentId,
    paidAmount,
    paymentMethod = "paymongo",
    paidAt = null
  }) {
    await checkoutGroupStorageReady;

    const checkoutGroupStorageError =
      getCheckoutGroupStorageError();

    if (checkoutGroupStorageError) {
      throw checkoutGroupStorageError;
    }

    return withDbTransaction(
      async (connection) => {
        await require('../inventory/product-stock-holds').lockPaymentAttempts(connection, { checkoutGroupId, checkoutSessionId });
        const whereSql =
          checkoutGroupId
            ? "id = ?"
            : "paymongo_checkout_id = ?";

        const reference =
          checkoutGroupId ||
          checkoutSessionId;

        if (!reference) {
          throw new Error(
            "Combined checkout reference is required."
          );
        }

        const rows =
          await transactionQuery(
            connection,
            `SELECT *
             FROM checkout_groups
             WHERE ${whereSql}
             LIMIT 1
             FOR UPDATE`,
            [reference]
          );

        if (!rows.length) {
          throw new Error(
            "Checkout group not found."
          );
        }

        const group = rows[0];
          if (
            String(
              group.payment_status || ""
            ).toLowerCase() === "paid"
          ) {
            if (
              Number(
                group.booking_id || 0
              ) > 0
            ) {
              await updateBookingEventDateReservationStatusInTransaction(
                connection,
                {
                  bookingId:
                    Number(
                      group.booking_id
                    ),

                  reservationStatus:
                    "booked",

                  holdExpiresAt:
                    null
                }
              );
              await markServiceTeamReservationsBookedInTransaction(
                connection,
                Number(group.booking_id)
              );
            }

            return {
              alreadyFinalized: true,
              group
            };
          }

        if (!paymongoPaymentId) {
          throw new Error(
            "Combined checkout payment reference is missing."
          );
        }

        if (
          group.paymongo_checkout_id &&
          checkoutSessionId &&
          String(
            group.paymongo_checkout_id
          ) !==
            String(checkoutSessionId)
        ) {
          throw new Error(
            "Combined checkout session does not match the prepared payment."
          );
        }

        let bookingResult = null;
        let salesResult = null;
        let customPackageMaster = null;
        let lockedBooking = null;
        let lockedSalesOrder = null;

        const duplicatePaymentRows = await transactionQuery(
          connection,
          `SELECT id
           FROM transactions
           WHERE paymongo_payment_id = ?
             AND (
               booking_id = ? OR
               sales_order_id = ?
             )
           LIMIT 1
           FOR UPDATE`,
          [
            paymongoPaymentId,
            Number(group.booking_id || 0) || null,
            Number(group.sales_order_id || 0) || null
          ]
        );

        if (duplicatePaymentRows.length) {
          return {
            alreadyFinalized: true,
            group
          };
        }

        if (Number(group.booking_id || 0) > 0) {
          const bookingRows = await transactionQuery(
            connection,
            `SELECT
               id,
               booking_code,
               customer_id,
               customer_name,
               event_type,
               subtotal,
               amount,
               amount_paid,
               payment_status,
               stock_deducted,
               status,
               customer_selections,
               checkout_group_id
             FROM bookings
             WHERE id = ?
               AND checkout_group_id = ?
             LIMIT 1
             FOR UPDATE`,
            [Number(group.booking_id), Number(group.id)]
          );
          if (!bookingRows.length) {
            throw new Error("Linked booking not found.");
          }
          lockedBooking = bookingRows[0];
          if (getTrustedCustomPackageIdentity(lockedBooking)) {
            customPackageMaster = lockedBooking;
          }
        }

        if (Number(group.sales_order_id || 0) > 0) {
          const salesOrderRows = await transactionQuery(
            connection,
            `SELECT id, total_amount, amount_paid, payment_status, stock_deducted
             FROM sales_orders
             WHERE id = ?
               AND checkout_group_id = ?
             LIMIT 1
             FOR UPDATE`,
            [Number(group.sales_order_id), Number(group.id)]
          );
          if (!salesOrderRows.length) {
            throw new Error("Linked sales order not found.");
          }
          lockedSalesOrder = salesOrderRows[0];
        }

        const bookingOutstanding = Number(
          Math.max(
            0,
            Number(group.booking_subtotal || 0) -
              Number(lockedBooking?.amount_paid || 0)
          ).toFixed(2)
        );
        const salesOutstanding = Number(
          Math.max(
            0,
            Number(group.sales_subtotal || 0) -
              Number(lockedSalesOrder?.amount_paid || 0)
          ).toFixed(2)
        );
        const hasPreviousPayment =
          Number(lockedBooking?.amount_paid || 0) +
            Number(lockedSalesOrder?.amount_paid || 0) > 0.01;
        const bookingAllocation = Number(
          Math.min(
            bookingOutstanding,
            hasPreviousPayment
              ? bookingOutstanding
              : Number(group.booking_payment_required || 0)
          ).toFixed(2)
        );
        const salesAllocation = Number(
          Math.min(
            salesOutstanding,
            hasPreviousPayment
              ? salesOutstanding
              : Number(group.sales_payment_required || 0)
          ).toFixed(2)
        );
        const expectedPayment = Number(
          (bookingAllocation + salesAllocation).toFixed(2)
        );

        if (
          expectedPayment <= 0 ||
          Number(paidAmount || 0) + 0.01 < expectedPayment
        ) {
          throw new Error(
            "Combined checkout payment amount is incomplete."
          );
        }

        if (
          Number(
            group.booking_id || 0
          ) > 0
        ) {
          if (
            customPackageMaster &&
            bookingAllocation <= 0
          ) {
            const cancelledCustomPackage = ["cancelled", "canceled"].includes(
              String(customPackageMaster.status || "").toLowerCase()
            );
            if (cancelledCustomPackage) {
              bookingResult = {
                booking: customPackageMaster,
                alreadyFinalized: true,
                cancelledWithoutBookingAllocation: true
              };
            } else {
            const alreadyFinalized = ["paid", "partial"].includes(
              String(customPackageMaster.payment_status || "").toLowerCase()
            );
            if (!alreadyFinalized) {
              await require('../inventory/product-stock-holds').protectStockForPayment(connection, {
                booking_id: customPackageMaster.id, checkout_group_id: group.id
              });
              await require('../booking/booking-payments').deductBookingSaleProductsInTransaction(connection, customPackageMaster);
              await transactionQuery(
                connection,
                `UPDATE bookings
                 SET payment_status = 'paid',
                     status = 'confirmed',
                     amount_paid = 0,
                     paid_amount = 0,
                     balance = 0,
                     paid_at = NOW(),
                     paymongo_payment_id = ?
                 WHERE id = ?`,
                [paymongoPaymentId, customPackageMaster.id]
              );
            }

            await updateBookingEventDateReservationStatusInTransaction(
            connection,
            {
              bookingId:
                customPackageMaster.id,

              reservationStatus:
                "booked",

              holdExpiresAt:
                null
            }
          );
            await markServiceTeamReservationsBookedInTransaction(
              connection,
              customPackageMaster.id
            );
            await activateConfirmedCustomizationRequestsInTransaction(connection, {
              bookingId: Number(customPackageMaster.id)
            });

            bookingResult = {
              booking: customPackageMaster,
              alreadyFinalized,
              newBalance: 0,
              paymentStatus: "paid",
              paymentType: "downpayment"
            };

            if (!alreadyFinalized) {
              queuePaymentRealtimeEventAfterCommit(connection, {
                eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
                bookingId: customPackageMaster.id,
                customerId: customPackageMaster.customer_id
              });
            }
            }
          } else if (bookingAllocation > 0) {
            bookingResult =
              await finalizeBookingPaymentInTransaction(
                connection,
                {
                  bookingId:
                    Number(
                      group.booking_id
                    ),

                  checkoutSessionId,
                  paymongoPaymentId,
                  paymentMethod,
                  paidAt,

                  paidAmount:
                    bookingAllocation,

                  paymentType:
                    hasPreviousPayment
                      ? "remaining_balance"
                      : "downpayment"
                }
              );
          }
        }

        if (Number(group.sales_order_id || 0) > 0 && salesAllocation > 0) {
          salesResult =
            await finalizeSalesOrderPaymentInTransaction(
              connection,
              {
                salesOrderId:
                  Number(
                    group.sales_order_id
                  ),

                checkoutSessionId,
                paymongoPaymentId,
                paymentMethod,
                paidAt,

                paidAmount:
                  salesAllocation
              }
            );
        }

        if (
          bookingResult &&
          !bookingResult.alreadyFinalized
        ) {
         await createBookingPaymentNotifications(
          bookingResult,
          connection,
          {
            customPackage:
              Boolean(customPackageMaster)
          }
        );
        }

      if (
        salesResult &&
        !salesResult.alreadyFinalized &&
        (
          !customPackageMaster ||
          salesResult.lateCancelledPayment
        )
      ) {
        await createSalesOrderPaymentNotifications(
          salesResult.order,
          connection,
          { includeCustomer: false }
        );
      }

        const remainingCombinedBalance = Number(
          Math.max(
            0,
            bookingOutstanding - bookingAllocation +
              salesOutstanding - salesAllocation
          ).toFixed(2)
        );
        const groupPaymentStatus =
          remainingCombinedBalance <= 0.01 ? "paid" : "partial";

        await transactionQuery(
          connection,
          `UPDATE checkout_groups
           SET payment_status = ?,
               status = ?,
               remaining_booking_balance = ?,
               paymongo_checkout_id = ?,
               paymongo_payment_id = ?,
               paid_at = CASE WHEN ? = 'paid' THEN NOW() ELSE paid_at END
           WHERE id = ?`,
          [
            groupPaymentStatus,
            groupPaymentStatus,
            remainingCombinedBalance,
            checkoutSessionId,
            paymongoPaymentId,
            groupPaymentStatus,
            group.id
          ]
        );

        await transactionQuery(
          connection,
          `UPDATE checkout_attempts
           SET status = ?,
               updated_at = NOW()
           WHERE checkout_group_id = ?`,
          [groupPaymentStatus, group.id]
        );

        return {
          alreadyFinalized: false,
          group: {
            ...group,
            payment_status: groupPaymentStatus,
            status: groupPaymentStatus,
            remaining_booking_balance: remainingCombinedBalance
          }
        };
      }
    );
  };
}

module.exports = {
  createCombinedCheckoutPaymentFinalizer
};
