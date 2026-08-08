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

      const rows = await dbQuery(
        `SELECT id, booking_code, customer_id, customer_name, subtotal, downpayment_required,
                amount_paid, balance, payment_status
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
            "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?",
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
            revalidatePreparedBookingCheckout(connection, {
              bookingId,
              customerId
            })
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