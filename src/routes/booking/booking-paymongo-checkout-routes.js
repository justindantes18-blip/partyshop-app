const express = require("express");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  normalizeCheckoutAttemptKey,
  parseCheckoutAttemptJson,
  checkoutAttemptResponse
} = require("../../utils/checkout/checkout-attempt");

const {
  checkoutAttemptHttpError
} = require("../../utils/checkout/checkout-http-error");

const {
  createPayMongoCheckoutSession
} = require("../../services/checkout/paymongo-checkout");

const {
  EXPIRED_RENTAL_CHECKOUT_MESSAGE,
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
} = require(
  "../../services/booking/rental-checkout-holds"
);


const {
  updateBookingEventDateReservationStatusInTransaction,
  releaseBookingEventDatesInTransaction
} = require(
  "../../services/booking/event-date-reservations"
);

const {
  logServerError
} = require("../../utils/shared/logger");

function createBookingPayMongoCheckoutRoutes({
  readCheckoutAttemptForUpdate,
  updateCheckoutAttempt,
  markCheckoutAttemptFailed,
  revalidatePreparedBookingCheckout
}) {
  const router = express.Router();

  router.post("/paymongo/checkout", requireCustomer, async (req, res) => {
    const bookingId = Number(req.body?.booking_id || 0);
    const customerId = Number(req.authUser.id);
    const paymentType = String(req.body?.payment_type || "downpayment").trim().toLowerCase();

      let attempt = null;
      let paymongoCreated = null;
      let paymongoRequestStarted = false;
      let preparedValidation = null;

    try {
      if (!bookingId) {
        throw Object.assign(
          new Error("Valid booking id is required."),
          { statusCode: 400 }
        );
      }

      if (!["downpayment", "remaining_balance"].includes(paymentType)) {
        throw Object.assign(
          new Error("Invalid payment type."),
          { statusCode: 400 }
        );
      }

      await expireStaleRentalCheckoutHolds({
        bookingId,
        customerId
      });
      if (await consumeExpiredRentalCheckoutNotice({ bookingId, customerId })) {
        throw Object.assign(
          new Error(EXPIRED_RENTAL_CHECKOUT_MESSAGE),
          { statusCode: 409, code: "CHECKOUT_RESERVATION_EXPIRED" }
        );
      }

      const rows = await dbQuery(
        `SELECT id, booking_code, customer_id, customer_name, subtotal, downpayment_required,
                amount_paid, balance, payment_status, checkout_group_id,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date
         FROM bookings
         WHERE id = ? AND customer_id = ?
         LIMIT 1`,
        [bookingId, customerId]
      );

      if (!rows.length) {
        throw Object.assign(
          new Error("Booking not found."),
          { statusCode: 404 }
        );
      }

      const booking = rows[0];

      const rentalItems = await dbQuery(
        `SELECT bi.inventory_id
         FROM booking_items bi
         INNER JOIN inventory i ON i.id = bi.inventory_id
         WHERE bi.booking_id = ?
           AND LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon')`,
        [booking.id]
      );
      if (rentalItems.length) {
        await expireStaleRentalCheckoutHolds({
          inventoryIds: rentalItems.map(item => Number(item.inventory_id || 0)),
          startDate: booking.event_date,
          endDate: booking.event_end_date || booking.event_date
        });
      }

      if (
        paymentType === "remaining_balance" &&
        Number(booking.checkout_group_id || 0) > 0
      ) {
        const combined = await withDbTransaction(async connection => {
          const groupRows = await transactionQuery(
            connection,
            `SELECT
               cg.*,
               b.amount_paid AS booking_amount_paid,
               so.amount_paid AS sales_amount_paid
             FROM checkout_groups cg
             INNER JOIN bookings b
               ON b.id = cg.booking_id
              AND b.customer_id = cg.customer_id
             LEFT JOIN sales_orders so
               ON so.id = cg.sales_order_id
              AND so.customer_id = cg.customer_id
             WHERE cg.id = ?
               AND cg.booking_id = ?
               AND cg.customer_id = ?
             LIMIT 1
             FOR UPDATE`,
            [Number(booking.checkout_group_id), booking.id, customerId]
          );

          if (!groupRows.length) {
            throw Object.assign(
              new Error("Combined checkout not found."),
              { statusCode: 404 }
            );
          }

          const group = groupRows[0];
          const remaining = Number(
            Math.max(
              0,
              Number(group.booking_subtotal || 0) +
                Number(group.sales_subtotal || 0) -
                Number(group.booking_amount_paid || 0) -
                Number(group.sales_amount_paid || 0)
            ).toFixed(2)
          );

          if (remaining <= 0) {
            throw Object.assign(
              new Error("This combined checkout is already fully paid."),
              { statusCode: 409 }
            );
          }

          const attemptRows = await transactionQuery(
            connection,
            `SELECT *
             FROM checkout_attempts
             WHERE checkout_group_id = ?
             LIMIT 1
             FOR UPDATE`,
            [group.id]
          );
          const combinedAttempt = attemptRows[0] || null;

          if (
            String(group.status || "") === "awaiting_balance_payment" &&
            combinedAttempt?.checkout_url &&
            String(combinedAttempt.paymongo_checkout_id || "") ===
              String(group.paymongo_checkout_id || "")
          ) {
            return {
              group,
              attempt: combinedAttempt,
              remaining,
              reused: true
            };
          }

          if (String(group.status || "") === "balance_processing") {
            throw Object.assign(
              new Error("This balance payment is already being prepared."),
              { statusCode: 409, code: "CHECKOUT_PROCESSING" }
            );
          }

          await transactionQuery(
            connection,
            `UPDATE checkout_groups
             SET status = 'balance_processing'
             WHERE id = ?`,
            [group.id]
          );
          if (combinedAttempt) {
            await transactionQuery(
              connection,
              `UPDATE checkout_attempts
               SET status = 'processing', updated_at = NOW()
               WHERE id = ?`,
              [combinedAttempt.id]
            );
          }

          return {
            group,
            attempt: combinedAttempt,
            remaining,
            reused: false
          };
        });

        if (combined.reused) {
          return res.json({
            booking_id: booking.id,
            checkout_group_id: Number(combined.group.id),
            checkout_url: combined.attempt.checkout_url,
            checkout_id: combined.attempt.paymongo_checkout_id,
            trusted_totals: {
              payment_required_now: combined.remaining,
              remaining_booking_balance: combined.remaining
            }
          });
        }

        try {
          paymongoRequestStarted = true;
          paymongoCreated = await createPayMongoCheckoutSession({
            lineItems: [{
              currency: "PHP",
              amount: Math.round(combined.remaining * 100),
              name: `Remaining balance for ${combined.group.checkout_code}`,
              quantity: 1
            }],
            description: `Combined remaining balance for ${booking.customer_name}`,
            successUrl: `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&checkout_group_id=${combined.group.id}`,
            cancelUrl: `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&checkout_group_id=${combined.group.id}`,
            metadata: {
              payment_for: "combined_checkout",
              checkout_group_id: String(combined.group.id),
              checkout_code: combined.group.checkout_code,
              payment_type: "remaining_balance",
              amount_to_pay: String(combined.remaining)
            }
          });

          const response = {
            booking_id: booking.id,
            checkout_group_id: Number(combined.group.id),
            checkout_url: paymongoCreated.checkoutUrl,
            checkout_id: paymongoCreated.checkoutId,
            trusted_totals: {
              booking_subtotal: Number(combined.group.booking_subtotal || 0),
              sales_subtotal: Number(combined.group.sales_subtotal || 0),
              payment_required_now: combined.remaining,
              remaining_booking_balance: combined.remaining
            }
          };

          await withDbTransaction(async connection => {
            await transactionQuery(
              connection,
              `UPDATE checkout_groups
               SET status = 'awaiting_balance_payment',
                   paymongo_checkout_id = ?
               WHERE id = ? AND customer_id = ?`,
              [paymongoCreated.checkoutId, combined.group.id, customerId]
            );
            await transactionQuery(
              connection,
              `UPDATE bookings
               SET payment_method = 'gcash', paymongo_checkout_id = ?
               WHERE id = ? AND customer_id = ?`,
              [paymongoCreated.checkoutId, booking.id, customerId]
            );
            if (combined.attempt) {
              await updateCheckoutAttempt(
                combined.attempt.id,
                {
                  status: "awaiting_payment",
                  paymongo_checkout_id: paymongoCreated.checkoutId,
                  checkout_url: paymongoCreated.checkoutUrl,
                  response_json: JSON.stringify(response),
                  trusted_totals_json: JSON.stringify(response.trusted_totals)
                },
                connection
              );
            }
          });

          return res.json(response);
        } catch (combinedError) {
          if (paymongoCreated) {
            const recoveryResponse = {
              booking_id: booking.id,
              checkout_group_id: Number(combined.group.id),
              checkout_url: paymongoCreated.checkoutUrl,
              checkout_id: paymongoCreated.checkoutId,
              trusted_totals: {
                booking_subtotal: Number(combined.group.booking_subtotal || 0),
                sales_subtotal: Number(combined.group.sales_subtotal || 0),
                payment_required_now: combined.remaining,
                remaining_booking_balance: combined.remaining
              }
            };

            const recovered = await withDbTransaction(async connection => {
              await transactionQuery(
                connection,
                `UPDATE checkout_groups
                 SET status = 'awaiting_balance_payment',
                     paymongo_checkout_id = ?
                 WHERE id = ? AND customer_id = ?`,
                [paymongoCreated.checkoutId, combined.group.id, customerId]
              );
              await transactionQuery(
                connection,
                `UPDATE bookings
                 SET payment_method = 'gcash', paymongo_checkout_id = ?
                 WHERE id = ? AND customer_id = ?`,
                [paymongoCreated.checkoutId, booking.id, customerId]
              );
              if (combined.attempt) {
                await updateCheckoutAttempt(
                  combined.attempt.id,
                  {
                    status: "awaiting_payment",
                    paymongo_checkout_id: paymongoCreated.checkoutId,
                    checkout_url: paymongoCreated.checkoutUrl,
                    response_json: JSON.stringify(recoveryResponse),
                    trusted_totals_json: JSON.stringify(recoveryResponse.trusted_totals),
                    last_error: String(combinedError.message || combinedError).slice(0, 2000)
                  },
                  connection
                );
              }
              return true;
            }).catch(() => false);

            if (recovered) {
              return res.json(recoveryResponse);
            }
          } else {
            await dbQuery(
              `UPDATE checkout_groups
               SET status = 'partial'
               WHERE id = ? AND customer_id = ? AND status = 'balance_processing'`,
              [combined.group.id, customerId]
            ).catch(() => {});
          }
          throw combinedError;
        }
      }

      let subtotal = Number(booking.subtotal || 0);
      const amountPaid = Number(booking.amount_paid || 0);
      let remainingBalance = Math.max(subtotal - amountPaid, 0);

      let amountToPay = paymentType === "remaining_balance"
        ? remainingBalance
        : Math.min(
            Math.max(Number(booking.downpayment_required || 0) - amountPaid, 0),
            remainingBalance
          );

      if (paymentType === "downpayment") {
        const attemptKey = normalizeCheckoutAttemptKey(
          req.body?.checkout_attempt_key
        );

        attempt = await withDbTransaction(async connection => {
          const locked = await readCheckoutAttemptForUpdate(
            connection,
            customerId,
            attemptKey
          );

          if (
            !locked ||
            Number(locked.booking_id || 0) !== bookingId ||
            String(locked.checkout_mode) !== "booking"
          ) {
            throw Object.assign(
              new Error("Checkout attempt does not match this booking."),
              {
                statusCode: 409,
                code: "CHECKOUT_ATTEMPT_MISMATCH"
              }
            );
          }

          if (String(locked.status) === "paid") {
            return locked;
          }

          if (
            String(locked.status) === "awaiting_payment" &&
            locked.checkout_url
          ) {
            return locked;
          }

          if (String(locked.status) === "processing") {
            throw Object.assign(
              new Error(
                "This checkout is already being processed. Please wait a moment."
              ),
              {
                statusCode: 409,
                code: "CHECKOUT_PROCESSING"
              }
            );
          }

          await transactionQuery(
            connection,
            "UPDATE checkout_attempts SET status = 'processing', last_error = NULL, updated_at = NOW() WHERE id = ?",
            [locked.id]
          );

          return {
            ...locked,
            status: "processing"
          };
        });

        if (String(attempt.status) === "paid") {
          return res.json({
            already_paid: true,
            completed: true,
            ...checkoutAttemptResponse(attempt)
          });
        }

        if (
          String(attempt.status) === "awaiting_payment" &&
          attempt.checkout_url
        ) {
          return res.json(
            checkoutAttemptResponse(attempt)
          );
        }

      preparedValidation = await withDbTransaction(
        connection =>
          revalidatePreparedBookingCheckout(
            connection,
            {
              bookingId,
              customerId,

              checkoutAttemptId:
                attempt.id,

              checkoutGroupId:
                null
            }
          )
      );
        subtotal =
          preparedValidation.trustedTotals.booking_subtotal;

        amountToPay =
          preparedValidation.trustedTotals.booking_payment_required;

        remainingBalance = subtotal;
      }

      if (remainingBalance <= 0) {
        throw Object.assign(
          new Error("This booking is already fully paid."),
          { statusCode: 409 }
        );
      }

      if (amountToPay <= 0) {
        throw Object.assign(
          new Error("The required down payment has already been completed."),
          { statusCode: 409 }
        );
      }

      const trustedTotals = preparedValidation
        ? preparedValidation.trustedTotals
        : attempt
          ? parseCheckoutAttemptJson(
              attempt.trusted_totals_json,
              {}
            )
          : {
              booking_subtotal: subtotal,
              booking_payment_required: amountToPay,
              sales_subtotal: 0,
              sales_payment_required: 0,
              payment_required_now: amountToPay,
              remaining_booking_balance: Number(
                (remainingBalance - amountToPay).toFixed(2)
              )
            };

      paymongoRequestStarted = true;

      paymongoCreated = await createPayMongoCheckoutSession({
        lineItems: [{
          currency: "PHP",
          amount: Math.round(amountToPay * 100),
          name: paymentType === "remaining_balance"
            ? `Remaining balance for ${booking.booking_code}`
            : `Booking payment for ${booking.booking_code}`,
          quantity: 1
        }],

        description: paymentType === "remaining_balance"
          ? `Remaining balance payment for ${booking.customer_name}`
          : `Required booking payment for ${booking.customer_name}`,

        successUrl:
          `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&booking_id=${booking.id}`,

        cancelUrl:
          `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&booking_id=${booking.id}`,

        metadata: {
          payment_for: "booking",
          booking_id: String(booking.id),
          booking_code: booking.booking_code,
          payment_type: paymentType,
          amount_to_pay: String(amountToPay),
          checkout_attempt_key: attempt?.attempt_key || ""
        }
      });

      await withDbTransaction(async connection => {
        await transactionQuery(
          connection,
          "UPDATE bookings SET payment_method = 'gcash', paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?",
          [
            paymongoCreated.checkoutId,
            booking.id,
            customerId
          ]
        );

        if (paymentType === "downpayment") {
          await updateBookingEventDateReservationStatusInTransaction(
            connection,
            {
              bookingId: booking.id,
              reservationStatus:
                "awaiting_payment",
              holdExpiresAt: null
            }
          );
        }

        if (attempt) {
          const response = {
            booking_id: booking.id,
            booking_code: booking.booking_code,
            checkout_url: paymongoCreated.checkoutUrl,
            checkout_id: paymongoCreated.checkoutId,
            trusted_totals: trustedTotals
          };

          await updateCheckoutAttempt(
            attempt.id,
            {
              status: "awaiting_payment",
              paymongo_checkout_id: paymongoCreated.checkoutId,
              checkout_url: paymongoCreated.checkoutUrl,
              response_json: JSON.stringify(response),
              trusted_totals_json: JSON.stringify(trustedTotals)
            },
            connection
          );
        }
      });

      return res.json({
        booking_id: booking.id,
        booking_code: booking.booking_code,
        checkout_url: paymongoCreated.checkoutUrl,
        checkout_id: paymongoCreated.checkoutId,
        trusted_totals: trustedTotals
      });
      } catch (error) {
        const providerStatus =
          Number(
            error?.response?.status || 0
          );

        const canSafelyReleasePreparedDate =
          paymentType === "downpayment" &&
          !paymongoCreated &&
          (
            !paymongoRequestStarted ||
            (
              providerStatus >= 400 &&
              providerStatus < 500
            )
          );

        if (
          canSafelyReleasePreparedDate
        ) {
          await withDbTransaction(
            async (connection) => {
              await releaseBookingEventDatesInTransaction(
                connection,
                {
                  bookingId
                }
              );
            }
          ).catch(
            (reservationError) =>
              logServerError(
                "release failed booking checkout event date",
                reservationError
              )
          );
        }

        if (attempt && !paymongoCreated) {
          await markCheckoutAttemptFailed(
            attempt.id,
            error
          );
        }

        if (paymongoCreated) {
        const recoveryTotals = parseCheckoutAttemptJson(
          attempt?.trusted_totals_json,
          {}
        );

        const recoveryResponse = {
          booking_id: bookingId,
          checkout_url: paymongoCreated.checkoutUrl,
          checkout_id: paymongoCreated.checkoutId,
          trusted_totals: recoveryTotals
        };

        await dbQuery(
          "UPDATE bookings SET payment_method = 'gcash', paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?",
          [
            paymongoCreated.checkoutId,
            bookingId,
            customerId
          ]
        ).catch(() => {});

        if (paymentType === "downpayment") {
        await withDbTransaction(
          async (connection) => {
            await updateBookingEventDateReservationStatusInTransaction(
              connection,
              {
                bookingId,
                reservationStatus:
                  "awaiting_payment",
                holdExpiresAt: null
              }
            );
          }
        ).catch(
          (reservationError) =>
            logServerError(
              "preserve booking event date after PayMongo checkout creation",
              reservationError
            )
        );
      }

        await updateCheckoutAttempt(
          attempt?.id,
          {
            status: "awaiting_payment",
            paymongo_checkout_id: paymongoCreated.checkoutId,
            checkout_url: paymongoCreated.checkoutUrl,
            response_json: JSON.stringify(recoveryResponse),
            last_error: String(error.message || error).slice(0, 2000)
          }
        ).catch(() => {});

        logServerError(
          "persist booking PayMongo checkout",
          error
        );
      } else {
        logServerError(
          "create booking PayMongo checkout",
          error
        );
      }

      return checkoutAttemptHttpError(
        res,
        error
      );
    }
  });

  return router;
}

module.exports = {
  createBookingPayMongoCheckoutRoutes
};
