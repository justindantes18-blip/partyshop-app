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
    requestHash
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
             (attempt_key, customer_id, checkout_mode, request_hash, status)
             VALUES (?, ?, ?, ?, 'processing')`,
            [
              attemptKey,
              Number(customerId),
              checkoutMode,
              requestHash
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
            "awaiting_payment",
            "paid",
            "cancelled"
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
          ([key]) =>
            `${key} = ?`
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
      return transactionQuery(
        connection,
        query,
        values
      );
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
      }
    ).catch(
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
