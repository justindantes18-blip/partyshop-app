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

const EXPIRED_RENTAL_CHECKOUT_MESSAGE =
  "Your checkout reservation expired. Please review availability and continue again.";

const ACTIVE_ATTEMPT_STATUSES = [
  "prepared",
  "processing",
  "awaiting_payment"
];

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
  if (status === "expired") return "expired";
  if (status === "active") return "active";
  return "unknown";
}

function createRentalCheckoutHoldService({
  query = dbQuery,
  withTransaction = withDbTransaction,
  queryInTransaction = transactionQuery,
  releaseEventDates = releaseBookingEventDatesInTransaction,
  retrieveSession = retrievePayMongoCheckoutSession,
  expireSession = expirePayMongoCheckoutSession,
  logError = logServerError,
  logPaid = candidate => console.warn(
    "Stale rental checkout hold has a completed PayMongo payment; preserving it for webhook finalization.",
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
      filters.push("bi.inventory_id IN (?)");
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
       INNER JOIN booking_items bi ON bi.booking_id = b.id
       INNER JOIN inventory i ON i.id = bi.inventory_id
       LEFT JOIN checkout_groups cg ON cg.id = ca.checkout_group_id
       WHERE LOWER(COALESCE(b.status, '')) = 'awaiting_payment'
         AND LOWER(COALESCE(ca.status, '')) IN (?)
         AND ca.updated_at <= DATE_SUB(NOW(), INTERVAL ${RENTAL_CHECKOUT_HOLD_MINUTES} MINUTE)
         AND LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon')
         ${filters.length ? `AND ${filters.join(" AND ")}` : ""}
       ORDER BY ca.updated_at ASC
       LIMIT 50`,
      [ACTIVE_ATTEMPT_STATUSES, ...params]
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
             response_json = NULL,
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
      releasedAttemptIds: []
    };

    for (const candidate of candidates) {
      const sessionId = String(candidate.paymongo_checkout_id || "").trim();
      try {
        if (sessionId) {
          const providerResult = await confirmSessionNoLongerPayable(sessionId);
          if (providerResult.outcome === "paid") {
            result.paid += 1;
            result.held += 1;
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
  EXPIRED_RENTAL_CHECKOUT_MESSAGE,
  checkoutSessionDisposition,
  createRentalCheckoutHoldService,
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
};
