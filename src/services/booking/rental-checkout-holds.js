const { verifiedPaymentFacts } = require("../checkout/provider-payment-facts");
const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  RENTAL_CHECKOUT_HOLD_MINUTES
} = require("./booking-availability");

const {
  retrievePayMongoCheckoutSession,
  expirePayMongoCheckoutSession
} = require("../checkout/paymongo-checkout");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  releaseBookingEventDatesInTransaction
} = require("./event-date-reservations");

const {
  releaseServiceTeamReservationsInTransaction
} = require("./service-team-reservations");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  recoverAmbiguousPayMongoCheckoutAttempt
} = require("../checkout/paymongo-creation-recovery");

const {
  CHECKOUT_ATTEMPT_STATUS,
  ACTIVE_CAPACITY_PROTECTION_STATUSES
} = require("../checkout/checkout-attempt-status");

const EXPIRED_RENTAL_CHECKOUT_MESSAGE =
  "Your checkout reservation expired. Please review availability and continue again.";

const ACTIVE_ATTEMPT_STATUSES = [
  CHECKOUT_ATTEMPT_STATUS.PREPARED,
  CHECKOUT_ATTEMPT_STATUS.PROCESSING,
  CHECKOUT_ATTEMPT_STATUS.AWAITING_PAYMENT
];

const STALE_CANDIDATE_STATUSES = ACTIVE_CAPACITY_PROTECTION_STATUSES
  .filter(status => ![
    CHECKOUT_ATTEMPT_STATUS.PAID,
    CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW
  ].includes(status));

const STALE_CLEANUP_BATCH_SIZE = 50;

let paidCheckoutReconcilers = null;

function configurePaidCheckoutReconciliation({
  finalizeBookingPayment,
  finalizeCombinedCheckoutPayment
} = {}) {
  paidCheckoutReconcilers = {
    finalizeBookingPayment:
      typeof finalizeBookingPayment === "function" ? finalizeBookingPayment : null,
    finalizeCombinedCheckoutPayment:
      typeof finalizeCombinedCheckoutPayment === "function"
        ? finalizeCombinedCheckoutPayment
        : null
  };
}

function paidCheckoutSessionFacts(session) {
  const attributes = session?.attributes || {};
  const payments = Array.isArray(attributes.payments) ? attributes.payments : [];
  const payment = payments.find(item =>
    String(item?.attributes?.status || "").toLowerCase() === "paid"
  ) || payments[0] || null;
  const paymentAttributes = payment?.attributes || {};
  const amount = Number(paymentAttributes.amount || 0) / 100;
  return {
    checkoutSessionId: String(session?.id || "").trim() || null,
    paymongoPaymentId: String(payment?.id || "").trim() || null,
    paidAmount: Number.isFinite(amount) ? amount : 0,
    ...verifiedPaymentFacts(payment),
    metadata: paymentAttributes.metadata || attributes.metadata || {}
  };
}

async function reconcilePaidCheckoutCandidate(candidate, session) {
  const facts = paidCheckoutSessionFacts(session);
  if (!facts.checkoutSessionId || !facts.paymongoPaymentId || facts.paidAmount <= 0) {
    throw new Error("Paid PayMongo checkout evidence is incomplete for reconciliation.");
  }

  if (Number(candidate.checkout_group_id || 0) > 0) {
    if (!paidCheckoutReconcilers?.finalizeCombinedCheckoutPayment) {
      throw new Error("Combined checkout payment reconciliation is unavailable.");
    }
    return paidCheckoutReconcilers.finalizeCombinedCheckoutPayment({
      checkoutGroupId: Number(candidate.checkout_group_id),
      checkoutSessionId: facts.checkoutSessionId,
      paymongoPaymentId: facts.paymongoPaymentId,
      paidAmount: facts.paidAmount,
      paymentMethod: facts.paymentMethod,
      paidAt: facts.paidAt
    });
  }

  if (!paidCheckoutReconcilers?.finalizeBookingPayment) {
    throw new Error("Booking payment reconciliation is unavailable.");
  }
  return paidCheckoutReconcilers.finalizeBookingPayment({
    bookingId: Number(candidate.booking_id),
    checkoutSessionId: facts.checkoutSessionId,
    paymongoPaymentId: facts.paymongoPaymentId,
    paidAmount: facts.paidAmount,
    paymentMethod: facts.paymentMethod,
    paidAt: facts.paidAt,
    paymentType: facts.metadata?.payment_type || "downpayment"
  });
}

function checkoutSessionDisposition(session) {
  const attributes = session?.attributes || {};
  const payments = Array.isArray(attributes.payments)
    ? attributes.payments
    : [];
  const hasPaidPayment = payments.some(
    payment =>
      String(payment?.attributes?.status || "").toLowerCase() === "paid"
  );
  const paymentIntentSucceeded =
    String(attributes.payment_intent?.attributes?.status || "").toLowerCase() ===
    "succeeded";

  if (hasPaidPayment || paymentIntentSucceeded) return "paid";

  const status = String(attributes.status || "").toLowerCase();
  if (["expired", "cancelled", "canceled", "failed"].includes(status)) {
    return "expired";
  }
  if (status === "active") return "active";
  return "unknown";
}

function createRentalCheckoutHoldService({
  query = dbQuery,
  withTransaction = withDbTransaction,
  queryInTransaction = transactionQuery,
  releaseEventDates = releaseBookingEventDatesInTransaction,
  releaseServiceTeams = releaseServiceTeamReservationsInTransaction,
  releaseProducts = (connection, attemptId) => require('../inventory/product-stock-holds')
    .releaseAttemptProductHold(connection, attemptId, 'expired', 'Provider session confirmed unpayable or never created'),
  retrieveSession = retrievePayMongoCheckoutSession,
  expireSession = expirePayMongoCheckoutSession,
  reconcilePaid = reconcilePaidCheckoutCandidate,
  recoverAmbiguous = recoverAmbiguousPayMongoCheckoutAttempt,
  logError = logServerError,
  logPaid = candidate => console.info(
    "Stale checkout payment was reconciled from trusted PayMongo state.",
    {
      checkout_attempt_id: Number(candidate.attempt_id),
      booking_id: Number(candidate.booking_id)
    }
  )
} = {}) {
  async function confirmSessionNoLongerPayable(checkoutSessionId) {
    const current = await retrieveSession(checkoutSessionId);
    const currentDisposition = checkoutSessionDisposition(current);

    if (currentDisposition === "paid") return { outcome: "paid", session: current };
    if (currentDisposition === "expired") return { outcome: "expired", session: current };
    if (currentDisposition !== "active") {
      throw new Error("PayMongo checkout session state is ambiguous.");
    }

    try {
      const expired = await expireSession(checkoutSessionId);
      const expiredDisposition = checkoutSessionDisposition(expired);
      if (expiredDisposition === "paid") return { outcome: "paid", session: expired };
      if (expiredDisposition === "expired") return { outcome: "expired", session: expired };
      throw new Error("PayMongo did not confirm checkout session expiration.");
    } catch (expirationError) {
      // A 400 can mean payment won, expiration won elsewhere, or payment is ongoing.
      // Retrieve again and release only for a definitive terminal provider state.
      const refreshed = await retrieveSession(checkoutSessionId);
      const refreshedDisposition = checkoutSessionDisposition(refreshed);
      if (refreshedDisposition === "paid") return { outcome: "paid", session: refreshed };
      if (refreshedDisposition === "expired") return { outcome: "expired", session: refreshed };
      throw expirationError;
    }
  }

  async function findStaleCandidates({
    customerId = null,
    attemptKey = null,
    bookingId = null,
    inventoryIds = [],
    startDate = null,
    endDate = null
  } = {}) {
    const filters = [];
    const params = [];

    if (Number(customerId) > 0) {
      filters.push("ca.customer_id = ?");
      params.push(Number(customerId));
    }
    if (String(attemptKey || "").trim()) {
      filters.push("ca.attempt_key = ?");
      params.push(String(attemptKey).trim());
    }
    if (Number(bookingId) > 0) {
      filters.push("ca.booking_id = ?");
      params.push(Number(bookingId));
    }

    const ids = [...new Set((inventoryIds || []).map(Number).filter(id => id > 0))];
    if (ids.length) {
      filters.push("EXISTS (SELECT 1 FROM booking_items filtered_bi WHERE filtered_bi.booking_id = b.id AND filtered_bi.inventory_id IN (?))");
      params.push(ids);
    }
    if (startDate && endDate) {
      filters.push("DATE(b.event_date) <= ?");
      params.push(endDate);
      filters.push("DATE(COALESCE(b.event_end_date, b.event_date)) >= ?");
      params.push(startDate);
    }

    return query(
      `SELECT DISTINCT
         ca.id AS attempt_id,
         ca.booking_id,
         ca.checkout_group_id,
         ca.status AS attempt_status,
         ca.updated_at,
         COALESCE(
           NULLIF(ca.paymongo_checkout_id, ''),
           NULLIF(cg.paymongo_checkout_id, ''),
           NULLIF(b.paymongo_checkout_id, '')
         ) AS paymongo_checkout_id
       FROM checkout_attempts ca
       INNER JOIN bookings b ON b.id = ca.booking_id
       LEFT JOIN checkout_groups cg ON cg.id = ca.checkout_group_id
       WHERE LOWER(COALESCE(b.status, '')) = 'awaiting_payment'
         AND LOWER(COALESCE(ca.status, '')) IN (?)
         AND ca.updated_at <= DATE_SUB(NOW(), INTERVAL ${RENTAL_CHECKOUT_HOLD_MINUTES} MINUTE)
         ${filters.length ? `AND ${filters.join(" AND ")}` : ""}
       ORDER BY ca.updated_at ASC, ca.id ASC
       LIMIT ${STALE_CLEANUP_BATCH_SIZE}`,
      [STALE_CANDIDATE_STATUSES, ...params]
    );
  }

  async function deferFailedAutomaticCandidate(candidate) {
    return query(
      `UPDATE checkout_attempts
       SET updated_at = NOW()
       WHERE id = ?
         AND LOWER(COALESCE(status, '')) IN (?)`,
      [Number(candidate.attempt_id), STALE_CANDIDATE_STATUSES]
    );
  }

  async function markCandidateExpired(candidate) {
    const sessionId = String(candidate.paymongo_checkout_id || "").trim();
    return withTransaction(async connection => {
      const rows = await queryInTransaction(
        connection,
        `SELECT
           ca.id,
           ca.booking_id,
           ca.checkout_group_id,
           COALESCE(
             NULLIF(ca.paymongo_checkout_id, ''),
             NULLIF(cg.paymongo_checkout_id, ''),
             NULLIF(b.paymongo_checkout_id, '')
           ) AS paymongo_checkout_id
         FROM checkout_attempts ca
         INNER JOIN bookings b ON b.id = ca.booking_id
         LEFT JOIN checkout_groups cg ON cg.id = ca.checkout_group_id
         WHERE ca.id = ?
           AND ca.booking_id = ?
           AND LOWER(COALESCE(b.status, '')) = 'awaiting_payment'
           AND LOWER(COALESCE(ca.status, '')) IN (?)
           AND ca.updated_at <= DATE_SUB(NOW(), INTERVAL ${RENTAL_CHECKOUT_HOLD_MINUTES} MINUTE)
         LIMIT 1
         FOR UPDATE`,
        [
          Number(candidate.attempt_id),
          Number(candidate.booking_id),
          ACTIVE_ATTEMPT_STATUSES
        ]
      );
      const locked = rows[0] || null;
      if (!locked) return false;

      const lockedSessionId = String(locked.paymongo_checkout_id || "").trim();
      if (lockedSessionId !== sessionId) return false;

      const update = await queryInTransaction(
        connection,
        `UPDATE checkout_attempts
         SET status = 'failed',
             paymongo_checkout_id = NULL,
             checkout_url = NULL,
             response_json = JSON_OBJECT(
               'payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.payment_acknowledgment'),
               'balance_payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.balance_payment_acknowledgment')),
             last_error = ?,
             updated_at = NOW()
         WHERE id = ?
           AND booking_id = ?
           AND LOWER(COALESCE(status, '')) IN (?)`,
        [
          EXPIRED_RENTAL_CHECKOUT_MESSAGE,
          Number(candidate.attempt_id),
          Number(candidate.booking_id),
          ACTIVE_ATTEMPT_STATUSES
        ]
      );
      if (Number(update?.affectedRows || 0) !== 1) return false;

      if (sessionId) {
        await queryInTransaction(
          connection,
          `UPDATE bookings
           SET paymongo_checkout_id = NULL
           WHERE id = ?
             AND paymongo_checkout_id = ?`,
          [Number(candidate.booking_id), sessionId]
        );
        if (Number(locked.checkout_group_id || 0) > 0) {
          await queryInTransaction(
            connection,
            `UPDATE checkout_groups
             SET paymongo_checkout_id = NULL
             WHERE id = ?
               AND paymongo_checkout_id = ?`,
            [Number(locked.checkout_group_id), sessionId]
          );
        }
      }

      await releaseEventDates(connection, {
        bookingId: Number(candidate.booking_id)
      });
      await releaseServiceTeams(connection, Number(candidate.booking_id));
      await releaseProducts(connection, Number(candidate.attempt_id));

      return true;
    });
  }

  async function expireStaleRentalCheckoutHolds(filters = {}) {
    const candidates = await findStaleCandidates(filters);
    const result = {
      checked: candidates.length,
      released: 0,
      held: 0,
      paid: 0,
      recovered: 0,
      manualReview: 0,
      releasedAttemptIds: []
    };

    for (const candidate of candidates) {
      const sessionId = String(candidate.paymongo_checkout_id || "").trim();
      try {
        const attemptStatus = String(candidate.attempt_status || "").toLowerCase();
        if (attemptStatus === PROVIDER_MANUAL_REVIEW_STATUS) {
          result.held += 1;
          result.manualReview += 1;
          continue;
        }
        if (attemptStatus === PROVIDER_AMBIGUOUS_STATUS) {
          const recovery = await recoverAmbiguous(Number(candidate.attempt_id));
          if (recovery?.outcome === "recovered") {
            result.recovered += 1;
          } else if (recovery?.outcome === "definitive_failure") {
            result.released += 1;
            result.releasedAttemptIds.push(Number(candidate.attempt_id));
          } else {
            result.held += 1;
            if (recovery?.outcome === "manual_review") result.manualReview += 1;
          }
          continue;
        }
        if (sessionId) {
          const providerResult = await confirmSessionNoLongerPayable(sessionId);
          if (providerResult.outcome === "paid") {
            await reconcilePaid(candidate, providerResult.session);
            result.paid += 1;
            logPaid(candidate);
            continue;
          }
        }

        if (await markCandidateExpired(candidate)) {
          result.released += 1;
          result.releasedAttemptIds.push(Number(candidate.attempt_id));
        }
      } catch (error) {
        result.held += 1;
        logError("expire stale rental checkout hold", error);
        try {
          // Keep capacity fail-closed, but move a transiently failing automatic
          // candidate behind other stale work so a bounded batch stays fair.
          await deferFailedAutomaticCandidate(candidate);
        } catch (deferError) {
          logError("defer failed stale checkout cleanup candidate", deferError);
        }
      }
    }

    return result;
  }

  async function consumeExpiredRentalCheckoutNotice({
    customerId = null,
    attemptKey = null,
    bookingId = null
  } = {}) {
    const filters = [];
    const params = [EXPIRED_RENTAL_CHECKOUT_MESSAGE];
    if (Number(customerId) > 0) {
      filters.push("customer_id = ?");
      params.push(Number(customerId));
    }
    if (String(attemptKey || "").trim()) {
      filters.push("attempt_key = ?");
      params.push(String(attemptKey).trim());
    }
    if (Number(bookingId) > 0) {
      filters.push("booking_id = ?");
      params.push(Number(bookingId));
    }
    if (!filters.length) return false;

    const rows = await query(
      `SELECT id
       FROM checkout_attempts
       WHERE status = 'failed'
         AND last_error = ?
         AND ${filters.join(" AND ")}
       ORDER BY updated_at DESC
       LIMIT 1`,
      params
    );
    const attemptId = Number(rows[0]?.id || 0);
    if (!attemptId) return false;

    const update = await query(
      `UPDATE checkout_attempts
       SET last_error = NULL
       WHERE id = ?
         AND status = 'failed'
         AND last_error = ?`,
      [attemptId, EXPIRED_RENTAL_CHECKOUT_MESSAGE]
    );
    return Number(update?.affectedRows || 0) === 1;
  }

  return {
    confirmSessionNoLongerPayable,
    findStaleCandidates,
    expireStaleRentalCheckoutHolds,
    consumeExpiredRentalCheckoutNotice
  };
}

const {
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
} = createRentalCheckoutHoldService();

module.exports = {
  ACTIVE_ATTEMPT_STATUSES,
  STALE_CANDIDATE_STATUSES,
  STALE_CLEANUP_BATCH_SIZE,
  EXPIRED_RENTAL_CHECKOUT_MESSAGE,
  checkoutSessionDisposition,
  paidCheckoutSessionFacts,
  configurePaidCheckoutReconciliation,
  reconcilePaidCheckoutCandidate,
  createRentalCheckoutHoldService,
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
};
