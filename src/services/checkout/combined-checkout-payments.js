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
  finalizeSalesOrderPaymentInTransaction,
  createSalesOrderPaymentNotifications
} = require("../sales/sales-order-payments");

function createCombinedCheckoutPaymentFinalizer({
  checkoutGroupStorageReady,
  getCheckoutGroupStorageError
}) {
  return async function finalizeCombinedCheckoutPayment({
    checkoutGroupId,
    checkoutSessionId,
    paymongoPaymentId,
    paidAmount
  }) {
    await checkoutGroupStorageReady;

    const checkoutGroupStorageError =
      getCheckoutGroupStorageError();

    if (checkoutGroupStorageError) {
      throw checkoutGroupStorageError;
    }

    return withDbTransaction(
      async (connection) => {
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

        if (
          Number(paidAmount || 0) +
            0.01 <
          Number(
            group.payment_required_now ||
            0
          )
        ) {
          throw new Error(
            "Combined checkout payment amount is incomplete."
          );
        }

        let bookingResult = null;
        let salesResult = null;

        if (
          Number(
            group.booking_id || 0
          ) > 0
        ) {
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

                paidAmount:
                  Number(
                    group
                      .booking_payment_required ||
                    0
                  ),

                paymentType:
                  "downpayment"
              }
            );
        }

        if (
          Number(
            group.sales_order_id || 0
          ) > 0
        ) {
          salesResult =
            await finalizeSalesOrderPaymentInTransaction(
              connection,
              {
                salesOrderId:
                  Number(
                    group.sales_order_id
                  ),

                paymongoPaymentId,

                paidAmount:
                  Number(
                    group
                      .sales_payment_required ||
                    0
                  )
              }
            );
        }

        if (
          bookingResult &&
          !bookingResult.alreadyFinalized
        ) {
          await createBookingPaymentNotifications(
            bookingResult,
            connection
          );
        }

        if (
          salesResult &&
          !salesResult.alreadyFinalized
        ) {
          await createSalesOrderPaymentNotifications(
            salesResult.order,
            connection
          );
        }

        await transactionQuery(
          connection,
          `UPDATE checkout_groups
           SET payment_status = 'paid',
               status = 'paid',
               paymongo_checkout_id = ?,
               paymongo_payment_id = ?,
               paid_at = NOW()
           WHERE id = ?`,
          [
            checkoutSessionId,
            paymongoPaymentId,
            group.id
          ]
        );

        await transactionQuery(
          connection,
          `UPDATE checkout_attempts
           SET status = 'paid',
               updated_at = NOW()
           WHERE checkout_group_id = ?`,
          [group.id]
        );

        return {
          alreadyFinalized: false,
          group
        };
      }
    );
  };
}

module.exports = {
  createCombinedCheckoutPaymentFinalizer
};