const { version: checkoutConditionsVersion } = require("../../../public/js/shared/payment-policy");
const { syncAttemptProductHold } = require('../inventory/product-stock-holds');
const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  manualReviewError
} = require("./paymongo-creation-recovery");

const {
  CHECKOUT_ATTEMPT_STATUS
} = require("./checkout-attempt-status");

function createCheckoutAttemptService({
  checkoutAttemptStorageReady,
  getCheckoutAttemptStorageError
}) {
  async function readCheckoutAttemptForUpdate(
    connection,
    customerId,
    attemptKey
  ) {
    const rows =
      await transactionQuery(
        connection,
        `SELECT *
         FROM checkout_attempts
         WHERE customer_id = ?
           AND attempt_key = ?
         LIMIT 1
         FOR UPDATE`,
        [
          Number(customerId),
          attemptKey
        ]
      );

    return rows[0] || null;
  }

  async function claimCheckoutAttempt({
    customerId,
    attemptKey,
    checkoutMode,
    requestHash,
    acknowledged = false
  }) {
    await checkoutAttemptStorageReady;

    const checkoutAttemptStorageError =
      getCheckoutAttemptStorageError();

    if (checkoutAttemptStorageError) {
      throw checkoutAttemptStorageError;
    }

    return withDbTransaction(
      async (connection) => {
        const insert =
          await transactionQuery(
            connection,
            `INSERT IGNORE INTO checkout_attempts
             (attempt_key, customer_id, checkout_mode, request_hash, status, response_json)
             VALUES (?, ?, ?, ?, 'processing', ?)`,
            [
              attemptKey,
              Number(customerId),
              checkoutMode,
              requestHash,
              JSON.stringify(acknowledged ? { payment_acknowledgment: {
                version: checkoutConditionsVersion, accepted_at: new Date().toISOString()
              } } : {})
            ]
          );

        let attempt =
          await readCheckoutAttemptForUpdate(
            connection,
            customerId,
            attemptKey
          );

        if (!attempt) {
          throw new Error(
            "Unable to claim checkout attempt."
          );
        }

        if (
          String(
            attempt.request_hash
          ) !== requestHash ||
          String(
            attempt.checkout_mode
          ) !== checkoutMode
        ) {
          throw Object.assign(
            new Error(
              "This checkout attempt key was already used for different checkout details."
            ),
            {
              statusCode: 409,
              code:
                "CHECKOUT_ATTEMPT_MISMATCH"
            }
          );
        }

        const isNew =
          Number(
            insert.affectedRows || 0
          ) === 1;

        if (!isNew && String(attempt.status) === 'expired') {
          throw Object.assign(new Error('This reservation expired. Review availability and start a new checkout.'),
            { statusCode: 409, code: 'CHECKOUT_REVIEW_REQUIRED' });
        }

        if (
          !isNew &&
          String(attempt.status) === PROVIDER_MANUAL_REVIEW_STATUS
        ) {
          throw manualReviewError();
        }

        if (
          !isNew &&
          String(attempt.status) ===
            "processing"
        ) {
          throw Object.assign(
            new Error(
              "This checkout is already being processed. Please wait a moment."
            ),
            {
              statusCode: 409,
              code:
                "CHECKOUT_PROCESSING"
            }
          );
        }

        if (
          !isNew &&
          ![
            CHECKOUT_ATTEMPT_STATUS.AWAITING_PAYMENT,
            CHECKOUT_ATTEMPT_STATUS.PAID,
            CHECKOUT_ATTEMPT_STATUS.CANCELLED,
            PROVIDER_AMBIGUOUS_STATUS,
            PROVIDER_MANUAL_REVIEW_STATUS
          ].includes(
            String(attempt.status)
          )
        ) {
          await transactionQuery(
            connection,
            `UPDATE checkout_attempts
             SET status = 'processing',
                 last_error = NULL,
                 updated_at = NOW()
             WHERE id = ?`,
            [attempt.id]
          );

          attempt = {
            ...attempt,
            status: "processing"
          };
        }

        return {
          attempt,
          isNew
        };
      }
    );
  }

  async function updateCheckoutAttempt(
    attemptId,
    fields = {},
    connection = null
  ) {
    if (!connection) return withDbTransaction(conn => updateCheckoutAttempt(attemptId, fields, conn));
    const allowed = [
      "status",
      "booking_id",
      "sales_order_id",
      "checkout_group_id",
      "paymongo_checkout_id",
      "checkout_url",
      "trusted_totals_json",
      "response_json",
      "last_error"
    ];

    const entries =
      Object.entries(fields)
        .filter(
          ([key]) =>
            allowed.includes(key)
        );

    if (!entries.length) {
      return;
    }

    const query =
      `UPDATE checkout_attempts SET ` +
      entries
        .map(
          ([key]) => key === "response_json"
            ? `response_json = JSON_SET(?, '$.payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.payment_acknowledgment'), '$.balance_payment_acknowledgment', JSON_EXTRACT(CASE WHEN JSON_VALID(response_json) THEN response_json ELSE '{}' END, '$.balance_payment_acknowledgment'))`
            : `${key} = ?`
        )
        .join(", ") +
      `, updated_at = NOW()` +
      ` WHERE id = ?`;

    const values =
      entries
        .map(
          ([, value]) =>
            value
        )
        .concat(
          Number(attemptId)
        );

    if (connection) {
      const result = await transactionQuery(
        connection,
        query,
        values
      );
      if (fields.status) await syncAttemptProductHold(connection, attemptId, fields.status);
      return result;
    }

    return dbQuery(
      query,
      values
    );
  }

  async function markCheckoutAttemptFailed(
    attemptId,
    error
  ) {
    if (!attemptId) {
      return;
    }

    await withDbTransaction(async connection => {
      const rows = await transactionQuery(connection, 'SELECT status, paymongo_checkout_id FROM checkout_attempts WHERE id = ? FOR UPDATE', [attemptId]);
      if (!rows[0] || ['paid', 'awaiting_payment'].includes(rows[0].status)) return;
      await updateCheckoutAttempt(
      attemptId,
      {
        status: "failed",

        last_error:
          String(
            error?.message ||
            error ||
            "Checkout failed."
          ).slice(0, 2000)
      }, connection
      );
      const providerStatus = Number(error?.response?.status || 0);
      if (!rows[0].paymongo_checkout_id && providerStatus >= 400 && providerStatus < 500 && ![408,409,425,429].includes(providerStatus)) {
        await require('../inventory/product-stock-holds').releaseAttemptProductHold(connection, attemptId,
          'released', 'Provider definitively rejected checkout creation');
      }
    }).catch(
      (updateError) =>
        logServerError(
          "mark checkout attempt as failed",
          updateError
        )
    );
  }

  return {
    readCheckoutAttemptForUpdate,
    claimCheckoutAttempt,
    updateCheckoutAttempt,
    markCheckoutAttemptFailed
  };
}

module.exports = {
  createCheckoutAttemptService
};
