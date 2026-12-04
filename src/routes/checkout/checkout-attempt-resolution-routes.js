const express = require("express");

const {
  dbQuery: defaultDbQuery,
  transactionQuery: defaultTransactionQuery
} = require("../../database/query");

const {
  withDbTransaction: defaultWithDbTransaction
} = require("../../database/transaction");

const {
  requireCustomer: defaultRequireCustomer
} = require("../../middleware/auth");

const {
  retrievePayMongoCheckoutSession: defaultRetrieveSession,
  expirePayMongoCheckoutSession: defaultExpireSession
} = require("../../services/checkout/paymongo-checkout");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  recoverAmbiguousPayMongoCheckoutAttempt: defaultRecoverAmbiguous
} = require("../../services/checkout/paymongo-creation-recovery");

const {
  checkoutSessionDisposition,
  paidCheckoutSessionFacts
} = require("../../services/booking/rental-checkout-holds");

const {
  releaseBookingEventDatesInTransaction: defaultReleaseEventDates
} = require("../../services/booking/event-date-reservations");

const {
  releaseServiceTeamReservationsInTransaction: defaultReleaseServiceTeams
} = require("../../services/booking/service-team-reservations");

const {
  lockPaymentAttempts: defaultLockPaymentAttempts,
  releaseAttemptProductHold: defaultReleaseAttemptProductHold
} = require("../../services/inventory/product-stock-holds");

const {
  logServerError: defaultLogServerError
} = require("../../utils/shared/logger");

const CUSTOMER_REPLACED_MESSAGE =
  "Superseded by customer checkout update after provider session expiration.";

function parseJsonSafe(value, fallback = {}) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : fallback;
  } catch {
    return fallback;
  }
}

function createCheckoutAttemptResolutionRoutes({
  requireCustomer = defaultRequireCustomer,
  dbQuery = defaultDbQuery,
  transactionQuery = defaultTransactionQuery,
  withDbTransaction = defaultWithDbTransaction,
  retrievePayMongoCheckoutSession = defaultRetrieveSession,
  expirePayMongoCheckoutSession = defaultExpireSession,
  recoverAmbiguousPayMongoCheckoutAttempt = defaultRecoverAmbiguous,
  releaseBookingEventDatesInTransaction = defaultReleaseEventDates,
  releaseServiceTeamReservationsInTransaction = defaultReleaseServiceTeams,
  lockPaymentAttempts = defaultLockPaymentAttempts,
  releaseAttemptProductHold = defaultReleaseAttemptProductHold,
  finalizeCombinedCheckoutPayment = null,
  finalizeSalesOrderPayment = null,
  finalizeBookingPayment = null,
  logServerError = defaultLogServerError
} = {}) {
  const router = express.Router();

  async function loadOwnedAttempt(customerId, attemptKey) {
    const rows = await dbQuery(
      `SELECT
         ca.id AS attempt_id,
         ca.attempt_key,
         ca.customer_id,
         ca.checkout_mode,
         ca.status,
         ca.booking_id,
         ca.sales_order_id,
         ca.checkout_group_id,
         ca.paymongo_checkout_id AS attempt_paymongo_id,
         ca.checkout_url,
         ca.trusted_totals_json,
         ca.response_json,
         b.amount_paid AS booking_paid,
         b.paymongo_checkout_id AS booking_paymongo_id,
         so.amount_paid AS sales_paid,
         so.paymongo_checkout_id AS sales_paymongo_id,
         cg.paymongo_checkout_id AS group_paymongo_id
       FROM checkout_attempts ca
       LEFT JOIN bookings b ON b.id = ca.booking_id AND b.customer_id = ca.customer_id
       LEFT JOIN sales_orders so ON so.id = ca.sales_order_id AND so.customer_id = ca.customer_id
       LEFT JOIN checkout_groups cg ON cg.id = ca.checkout_group_id AND cg.customer_id = ca.customer_id
       WHERE ca.customer_id = ? AND ca.attempt_key = ?
       LIMIT 1`,
      [Number(customerId), String(attemptKey)]
    );
    return rows[0] || null;
  }

  function effectiveSessionId(row) {
    return String(
      row?.attempt_paymongo_id ||
      row?.group_paymongo_id ||
      row?.booking_paymongo_id ||
      row?.sales_paymongo_id ||
      ""
    ).trim() || null;
  }

  function isRowPaid(row) {
    return (
      String(row?.status || "").trim().toLowerCase() === "paid" ||
      Number(row?.booking_paid || 0) > 0 ||
      Number(row?.sales_paid || 0) > 0
    );
  }

  router.post("/api/checkout-attempts/:key/resolve", requireCustomer, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const attemptKey = String(req.params.key || "").trim();
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(attemptKey)) {
      return res.status(400).json({ message: "Invalid checkout reference." });
    }

    const customerId = Number(req.authUser.id);

    try {
      let row = await loadOwnedAttempt(customerId, attemptKey);
      if (!row) {
        return res.status(404).json({ message: "Checkout not found." });
      }

      const buildPaidPayload = sourceRow => ({
        resolved: false,
        already_paid: true,
        status: "paid",
        booking_id: sourceRow.booking_id || null,
        sales_order_id: sourceRow.sales_order_id || null,
        checkout_group_id: sourceRow.checkout_group_id || null,
        trusted_totals: parseJsonSafe(sourceRow.trusted_totals_json, {})
      });

      if (isRowPaid(row)) {
        return res.json(buildPaidPayload(row));
      }

      let currentStatus = String(row.status || "").trim().toLowerCase();

      if (currentStatus === "processing") {
        return res.status(409).json({
          code: "CHECKOUT_PROCESSING",
          message: "This previous checkout is still being processed. Please wait a moment and try again."
        });
      }

      if (currentStatus === PROVIDER_MANUAL_REVIEW_STATUS) {
        return res.status(409).json({
          code: "PAYMONGO_PROVIDER_MANUAL_REVIEW",
          message: "This previous payment request needs staff verification before its reservation can be replaced. Please contact PartyShop staff or check My Bookings / My Orders."
        });
      }

      let sessionId = effectiveSessionId(row);
      const responsePayload = parseJsonSafe(row.response_json, {});
      const hasUnconfirmedProviderCreation = Boolean(!sessionId && responsePayload.provider_creation);

      if (currentStatus === PROVIDER_AMBIGUOUS_STATUS || hasUnconfirmedProviderCreation) {
        let recovery;
        try {
          recovery = await recoverAmbiguousPayMongoCheckoutAttempt(Number(row.attempt_id));
        } catch (recoveryError) {
          logServerError("recover ambiguous checkout attempt before update", recoveryError);
          return res.status(503).json({
            code: "CHECKOUT_SESSION_AMBIGUOUS",
            message: "We cannot confirm whether the previous PayMongo session was created yet. Replacement is blocked right now to prevent duplicate charges."
          });
        }

        row = await loadOwnedAttempt(customerId, attemptKey);
        if (!row) {
          return res.status(404).json({ message: "Checkout not found." });
        }
        if (isRowPaid(row)) {
          return res.json(buildPaidPayload(row));
        }

        currentStatus = String(row.status || "").trim().toLowerCase();
        sessionId = effectiveSessionId(row);

        if (
          recovery?.outcome !== "definitive_failure" &&
          recovery?.outcome !== "recovered" &&
          !["failed", "expired", "cancelled"].includes(currentStatus)
        ) {
          return res.status(409).json({
            code: recovery?.outcome === "manual_review"
              ? "PAYMONGO_PROVIDER_MANUAL_REVIEW"
              : "CHECKOUT_SESSION_AMBIGUOUS",
            message: "The previous PayMongo checkout status could not be confirmed safely. Replacement is blocked to avoid duplicate payment or reservation conflicts."
          });
        }
      }

      if (sessionId) {
        let session;
        try {
          session = await retrievePayMongoCheckoutSession(sessionId);
        } catch (providerReadError) {
          logServerError("retrieve PayMongo session during checkout replacement", providerReadError);
          return res.status(503).json({
            code: "CHECKOUT_PROVIDER_UNAVAILABLE",
            message: "Unable to verify the previous PayMongo payment session right now. Please wait a moment and try again so you are not charged twice."
          });
        }

        let disposition = checkoutSessionDisposition(session);
        if (disposition === "active") {
          try {
            session = await expirePayMongoCheckoutSession(sessionId);
            disposition = checkoutSessionDisposition(session);
          } catch (expireError) {
            try {
              session = await retrievePayMongoCheckoutSession(sessionId);
              disposition = checkoutSessionDisposition(session);
            } catch (refreshError) {
              logServerError("refresh PayMongo session after expire error", refreshError || expireError);
              return res.status(503).json({
                code: "CHECKOUT_SESSION_ACTIVE_UNEXPIRABLE",
                message: "The previous PayMongo session could not be cancelled right now. Please close any open PayMongo tab and try again in a moment."
              });
            }
          }
        }

        if (disposition === "paid") {
          const facts = paidCheckoutSessionFacts(session);
          const finalizer = Number(row.checkout_group_id || 0) > 0
            ? finalizeCombinedCheckoutPayment
            : Number(row.sales_order_id || 0) > 0
              ? finalizeSalesOrderPayment
              : finalizeBookingPayment;

          if (typeof finalizer === "function" && facts.checkoutSessionId && facts.paymongoPaymentId && facts.paidAmount > 0) {
            await finalizer({
              ...facts,
              checkoutGroupId: row.checkout_group_id ? Number(row.checkout_group_id) : null,
              salesOrderId: row.sales_order_id ? Number(row.sales_order_id) : null,
              bookingId: row.booking_id ? Number(row.booking_id) : null,
              paymentType: facts.metadata?.payment_type || "downpayment"
            });
          }

          const refreshedPaidRow = await loadOwnedAttempt(customerId, attemptKey);
          return res.json(buildPaidPayload(refreshedPaidRow || row));
        }

        if (disposition !== "expired") {
          return res.status(409).json({
            code: "CHECKOUT_SESSION_ACTIVE_UNEXPIRABLE",
            message: "The previous PayMongo payment session is still active and could not be cancelled safely. Please complete or close that payment window before updating your checkout."
          });
        }
      }

      const outcome = await withDbTransaction(async connection => {
        await lockPaymentAttempts(connection, {
          customerId,
          bookingId: row.booking_id || null,
          salesOrderId: row.sales_order_id || null,
          checkoutGroupId: row.checkout_group_id || null,
          checkoutSessionId: sessionId
        });

        const lockedRows = await transactionQuery(
          connection,
          `SELECT
             ca.*,
             b.amount_paid AS booking_paid,
             so.amount_paid AS sales_paid
           FROM checkout_attempts ca
           LEFT JOIN bookings b ON b.id = ca.booking_id AND b.customer_id = ca.customer_id
           LEFT JOIN sales_orders so ON so.id = ca.sales_order_id AND so.customer_id = ca.customer_id
           WHERE ca.id = ? AND ca.customer_id = ?
           LIMIT 1
           FOR UPDATE`,
          [Number(row.attempt_id), customerId]
        );
        const locked = lockedRows[0] || null;
        if (!locked) {
          return { notFound: true };
        }

        if (
          String(locked.status || "").trim().toLowerCase() === "paid" ||
          Number(locked.booking_paid || 0) > 0 ||
          Number(locked.sales_paid || 0) > 0
        ) {
          return { alreadyPaid: true, locked };
        }

        const lockedSessionId = String(locked.paymongo_checkout_id || "").trim() || null;
        if (lockedSessionId && lockedSessionId !== sessionId) {
          return { sessionChanged: true };
        }

        await transactionQuery(
          connection,
          `UPDATE checkout_attempts
           SET status = 'expired',
               paymongo_checkout_id = NULL,
               checkout_url = NULL,
               response_json = JSON_OBJECT(
                 'payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.payment_acknowledgment'),
                 'balance_payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.balance_payment_acknowledgment')
               ),
               last_error = ?,
               updated_at = NOW()
           WHERE id = ? AND customer_id = ?`,
          [CUSTOMER_REPLACED_MESSAGE, Number(locked.id), customerId]
        );

        if (sessionId) {
          if (Number(locked.booking_id || 0) > 0) {
            await transactionQuery(
              connection,
              `UPDATE bookings
               SET paymongo_checkout_id = NULL
               WHERE id = ? AND customer_id = ? AND paymongo_checkout_id = ? AND COALESCE(amount_paid, 0) <= 0`,
              [Number(locked.booking_id), customerId, sessionId]
            );
          }
          if (Number(locked.sales_order_id || 0) > 0) {
            await transactionQuery(
              connection,
              `UPDATE sales_orders
               SET paymongo_checkout_id = NULL
               WHERE id = ? AND customer_id = ? AND paymongo_checkout_id = ? AND COALESCE(amount_paid, 0) <= 0`,
              [Number(locked.sales_order_id), customerId, sessionId]
            );
          }
          if (Number(locked.checkout_group_id || 0) > 0) {
            await transactionQuery(
              connection,
              `UPDATE checkout_groups
               SET paymongo_checkout_id = NULL
               WHERE id = ? AND customer_id = ? AND paymongo_checkout_id = ?`,
              [Number(locked.checkout_group_id), customerId, sessionId]
            );
          }
        }

        if (Number(locked.booking_id || 0) > 0) {
          await releaseBookingEventDatesInTransaction(connection, {
            bookingId: Number(locked.booking_id)
          });
          await releaseServiceTeamReservationsInTransaction(
            connection,
            Number(locked.booking_id)
          );
        }

        await releaseAttemptProductHold(
          connection,
          Number(locked.id),
          "released",
          "Customer updated checkout after provider session expiration"
        );

        return { resolved: true };
      });

      if (outcome.notFound) {
        return res.status(404).json({ message: "Checkout not found." });
      }
      if (outcome.alreadyPaid) {
        return res.json(buildPaidPayload(outcome.locked));
      }
      if (outcome.sessionChanged) {
        return res.status(409).json({
          code: "CHECKOUT_SESSION_CHANGED",
          message: "The previous checkout state changed while updating. Please review again before continuing."
        });
      }

      return res.json({
        resolved: true,
        already_paid: false,
        status: "expired",
        released_holds: true
      });
    } catch (error) {
      logServerError("resolve customer checkout attempt", error);
      return res.status(503).json({
        code: "CHECKOUT_RESOLUTION_FAILED",
        message: "Unable to safely resolve the previous checkout right now. Please try again."
      });
    }
  });

  return router;
}

module.exports = {
  CUSTOMER_REPLACED_MESSAGE,
  createCheckoutAttemptResolutionRoutes
};
