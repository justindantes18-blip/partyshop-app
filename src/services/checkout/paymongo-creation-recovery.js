const crypto = require("crypto");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  PAYMONGO_IDEMPOTENCY_WINDOW_MS,
  classifyPayMongoCreationFailure,
  createPayMongoCheckoutSession
} = require("./paymongo-checkout");

const {
  updateBookingEventDateReservationStatusInTransaction,
  releaseBookingEventDatesInTransaction
} = require("../booking/event-date-reservations");

const {
  markServiceTeamReservationsAwaitingPaymentInTransaction,
  releaseServiceTeamReservationsInTransaction
} = require("../booking/service-team-reservations");

const {
  CHECKOUT_ATTEMPT_STATUS
} = require("./checkout-attempt-status");

const PROVIDER_AMBIGUOUS_STATUS =
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_AMBIGUOUS;
const PROVIDER_MANUAL_REVIEW_STATUS =
  CHECKOUT_ATTEMPT_STATUS.PROVIDER_MANUAL_REVIEW;
const PROVIDER_CREATION_CONTEXT_KEY = "provider_creation";

function parseJsonObject(value, fallback = {}) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : fallback;
  } catch (_error) {
    return fallback;
  }
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    ).join(",")}}`;
  }
  return JSON.stringify(value);
}

function requestFingerprint(request) {
  return crypto.createHash("sha256").update(stableJson(request)).digest("hex");
}

function buildPayMongoIdempotencyKey({ attemptId, requestHash, purpose }) {
  const normalizedAttemptId = Number(attemptId);
  if (!Number.isInteger(normalizedAttemptId) || normalizedAttemptId <= 0) {
    throw new Error("A persisted checkout attempt is required before PayMongo creation.");
  }
  const digest = crypto.createHash("sha256")
    .update(`${normalizedAttemptId}:${String(requestHash || "")}:${String(purpose || "")}`)
    .digest("hex")
    .slice(0, 40);
  return `yus-checkout-${normalizedAttemptId}-${digest}`;
}

function creationContextFromAttempt(attempt) {
  return parseJsonObject(attempt?.response_json)[PROVIDER_CREATION_CONTEXT_KEY] || null;
}

function contextIsRecoverable(context, now = Date.now()) {
  const firstAttempted = Date.parse(String(context?.first_attempted_at || ""));
  return Number.isFinite(firstAttempted) &&
    now - firstAttempted < PAYMONGO_IDEMPOTENCY_WINDOW_MS;
}

function manualReviewError() {
  return Object.assign(
    new Error("This payment request needs Owner/Admin review. Its protected booking capacity has not been released."),
    { statusCode: 409, code: "PAYMONGO_PROVIDER_MANUAL_REVIEW" }
  );
}

async function preparePayMongoCreationAttempt({
  attempt,
  purpose,
  request,
  target,
  responseTemplate = {},
  updateAttempt,
  connection = null
}) {
  if (!attempt?.id || typeof updateAttempt !== "function") {
    throw new Error("A persisted checkout attempt is required before PayMongo creation.");
  }

  const storedResponse = parseJsonObject(attempt.response_json);
  const existing = storedResponse[PROVIDER_CREATION_CONTEXT_KEY] || null;

  if (existing) {
    if (String(existing.purpose || "") !== String(purpose || "")) {
      throw Object.assign(
        new Error("This checkout attempt belongs to a different PayMongo creation."),
        { statusCode: 409, code: "PAYMONGO_CREATION_CONTEXT_MISMATCH" }
      );
    }
    if (!contextIsRecoverable(existing)) {
      await updateAttempt(attempt.id, {
        status: PROVIDER_MANUAL_REVIEW_STATUS,
        last_error: "PayMongo creation remains unconfirmed after the documented idempotency recovery window. Capacity remains protected for Owner/Admin review."
      }, connection);
      throw manualReviewError();
    }
    return {
      request: existing.request,
      idempotencyKey: existing.idempotency_key,
      context: existing,
      reused: true
    };
  }

  const normalizedRequest = JSON.parse(JSON.stringify(request || {}));
  const idempotencyKey = buildPayMongoIdempotencyKey({
    attemptId: attempt.id,
    requestHash: attempt.request_hash,
    purpose
  });
  const context = {
    version: 1,
    purpose: String(purpose || ""),
    idempotency_key: idempotencyKey,
    request_fingerprint: requestFingerprint(normalizedRequest),
    first_attempted_at: new Date().toISOString(),
    request: normalizedRequest,
    target: JSON.parse(JSON.stringify(target || {})),
    response_template: JSON.parse(JSON.stringify(responseTemplate || {}))
  };

  await updateAttempt(attempt.id, {
    // Mark before crossing the provider boundary. If the process dies after
    // sending but before receiving a response, generic cleanup must fail closed.
    status: PROVIDER_AMBIGUOUS_STATUS,
    response_json: JSON.stringify({
      ...storedResponse,
      ...responseTemplate,
      [PROVIDER_CREATION_CONTEXT_KEY]: context
    }),
    last_error: null
  }, connection);

  attempt.response_json = JSON.stringify({
    ...storedResponse,
    ...responseTemplate,
    [PROVIDER_CREATION_CONTEXT_KEY]: context
  });

  return {
    request: normalizedRequest,
    idempotencyKey,
    context,
    reused: false
  };
}

async function markPayMongoCreationAmbiguous(attemptId, error, updateAttempt) {
  if (!attemptId) return;
  await updateAttempt(attemptId, {
    status: PROVIDER_AMBIGUOUS_STATUS,
    last_error: String(
      error?.message ||
      "PayMongo checkout creation is unconfirmed; capacity remains protected pending same-key recovery."
    ).slice(0, 2000)
  });
}

async function persistRecoveredSession(attempt, context, created) {
  const target = context.target || {};
  const response = {
    ...(context.response_template || {}),
    checkout_url: created.checkoutUrl,
    checkout_id: created.checkoutId
  };

  await withDbTransaction(async connection => {
    const rows = await transactionQuery(
      connection,
      "SELECT * FROM checkout_attempts WHERE id = ? LIMIT 1 FOR UPDATE",
      [Number(attempt.id)]
    );
    const locked = rows[0] || null;
    if (!locked) throw new Error("Checkout attempt no longer exists.");
    if (["awaiting_payment", "paid"].includes(String(locked.status)) && locked.paymongo_checkout_id) {
      return;
    }
    if (![PROVIDER_AMBIGUOUS_STATUS, "processing", "prepared"].includes(String(locked.status))) {
      throw manualReviewError();
    }

    if (["booking", "combined_checkout"].includes(String(target.kind)) && Number(target.booking_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE bookings SET payment_method = 'paymongo', paymongo_checkout_id = ? WHERE id = ?",
        [created.checkoutId, Number(target.booking_id)]
      );
      await updateBookingEventDateReservationStatusInTransaction(connection, {
        bookingId: Number(target.booking_id),
        reservationStatus: "awaiting_payment",
        holdExpiresAt: null
      });
      await markServiceTeamReservationsAwaitingPaymentInTransaction(connection, {
        bookingId: Number(target.booking_id),
        checkoutAttemptId: Number(attempt.id),
        checkoutGroupId: Number(target.checkout_group_id || 0) || null
      });
    }

    if (String(target.kind) === "booking_balance" && Number(target.booking_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE bookings SET payment_method = 'paymongo', paymongo_checkout_id = ? WHERE id = ?",
        [created.checkoutId, Number(target.booking_id)]
      );
    }

    if (["combined_checkout", "combined_balance"].includes(String(target.kind)) && Number(target.checkout_group_id) > 0) {
      await transactionQuery(
        connection,
        `UPDATE checkout_groups
         SET paymongo_checkout_id = ?,
             payment_status = 'awaiting_payment',
             status = ?
         WHERE id = ?`,
        [
          created.checkoutId,
          String(target.kind) === "combined_balance" ? "awaiting_balance_payment" : "pending",
          Number(target.checkout_group_id)
        ]
      );
    }

    if (["combined_checkout", "combined_balance"].includes(String(target.kind)) && Number(target.booking_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE bookings SET paymongo_checkout_id = ? WHERE id = ?",
        [created.checkoutId, Number(target.booking_id)]
      );
    }

    if (["combined_checkout", "sales_order"].includes(String(target.kind)) && Number(target.sales_order_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ?",
        [created.checkoutId, Number(target.sales_order_id)]
      );
    }

    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET status = 'awaiting_payment', paymongo_checkout_id = ?, checkout_url = ?,
           response_json = ?, last_error = NULL, updated_at = NOW()
       WHERE id = ?`,
      [created.checkoutId, created.checkoutUrl, JSON.stringify(response), Number(attempt.id)]
    );
  });

  return response;
}

async function failDefinitiveCreation(attempt, context, error) {
  const target = context.target || {};
  await withDbTransaction(async connection => {
    const rows = await transactionQuery(
      connection,
      "SELECT status FROM checkout_attempts WHERE id = ? LIMIT 1 FOR UPDATE",
      [Number(attempt.id)]
    );
    if (!rows.length || ![PROVIDER_AMBIGUOUS_STATUS, "processing", "prepared"].includes(String(rows[0].status))) return;
    await require('../inventory/product-stock-holds').releaseAttemptProductHold(
      connection, attempt.id, 'released', 'Provider definitively rejected checkout creation');

    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET status = 'failed', last_error = ?, updated_at = NOW()
       WHERE id = ?`,
      [String(error?.message || error || "PayMongo rejected checkout creation.").slice(0, 2000), Number(attempt.id)]
    );

    if (String(target.kind) === "combined_checkout" && Number(target.checkout_group_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE checkout_groups SET payment_status = 'failed', status = 'failed' WHERE id = ?",
        [Number(target.checkout_group_id)]
      );
    }
    if (String(target.kind) === "combined_balance" && Number(target.checkout_group_id) > 0) {
      await transactionQuery(
        connection,
        "UPDATE checkout_groups SET status = 'partial' WHERE id = ? AND status = 'balance_processing'",
        [Number(target.checkout_group_id)]
      );
    }
    if (["booking", "combined_checkout"].includes(String(target.kind)) && Number(target.booking_id) > 0) {
      await releaseBookingEventDatesInTransaction(connection, {
        bookingId: Number(target.booking_id)
      });
      await releaseServiceTeamReservationsInTransaction(connection, Number(target.booking_id));
    }
  });
}

async function recoverAmbiguousPayMongoCheckoutAttempt(attemptOrId) {
  const attemptId = Number(attemptOrId?.id || attemptOrId || 0);
  if (!attemptId) return { outcome: "not_found" };
  const rows = await dbQuery(
    "SELECT * FROM checkout_attempts WHERE id = ? LIMIT 1",
    [attemptId]
  );
  const attempt = rows[0] || null;
  if (!attempt) return { outcome: "not_found" };
  if (String(attempt.status) === PROVIDER_MANUAL_REVIEW_STATUS) {
    return { outcome: "manual_review", attempt };
  }
  if (String(attempt.status) !== PROVIDER_AMBIGUOUS_STATUS) {
    return { outcome: "not_ambiguous", attempt };
  }

  const context = creationContextFromAttempt(attempt);
  if (!context || !context.request || !context.idempotency_key || !context.first_attempted_at) {
    await dbQuery(
      `UPDATE checkout_attempts SET status = ?, last_error = ?, updated_at = NOW() WHERE id = ? AND status = ?`,
      [PROVIDER_MANUAL_REVIEW_STATUS, "Provider creation recovery evidence is incomplete. Capacity remains protected for Owner/Admin review.", attemptId, PROVIDER_AMBIGUOUS_STATUS]
    );
    return { outcome: "manual_review", attempt };
  }
  if (!contextIsRecoverable(context)) {
    await dbQuery(
      `UPDATE checkout_attempts SET status = ?, last_error = ?, updated_at = NOW() WHERE id = ? AND status = ?`,
      [PROVIDER_MANUAL_REVIEW_STATUS, "PayMongo creation remains unconfirmed after the documented idempotency recovery window. Capacity remains protected for Owner/Admin review.", attemptId, PROVIDER_AMBIGUOUS_STATUS]
    );
    return { outcome: "manual_review", attempt };
  }

  let created = null;
  try {
    created = await createPayMongoCheckoutSession({
      ...context.request,
      idempotencyKey: context.idempotency_key
    });
    const response = await persistRecoveredSession(attempt, context, created);
    return { outcome: "recovered", attempt, created, response };
  } catch (error) {
    const classification = classifyPayMongoCreationFailure(error, {
      requestStarted: true,
      sessionCreated: Boolean(created)
    });
    if (classification === "definitive") {
      await failDefinitiveCreation(attempt, context, error);
      return { outcome: "definitive_failure", attempt, error };
    }
    await dbQuery(
      `UPDATE checkout_attempts
       SET status = ?,
           paymongo_checkout_id = COALESCE(?, paymongo_checkout_id),
           checkout_url = COALESCE(?, checkout_url),
           last_error = ?, updated_at = NOW()
       WHERE id = ? AND status = ?`,
      [
        PROVIDER_AMBIGUOUS_STATUS,
        created?.checkoutId || null,
        created?.checkoutUrl || null,
        String(error?.message || error).slice(0, 2000),
        attemptId,
        PROVIDER_AMBIGUOUS_STATUS
      ]
    );
    return {
      outcome: created ? "known_session_unlinked" : "ambiguous",
      attempt,
      created,
      error
    };
  }
}

module.exports = {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  PROVIDER_CREATION_CONTEXT_KEY,
  buildPayMongoIdempotencyKey,
  creationContextFromAttempt,
  contextIsRecoverable,
  preparePayMongoCreationAttempt,
  markPayMongoCreationAmbiguous,
  recoverAmbiguousPayMongoCheckoutAttempt,
  manualReviewError
};
