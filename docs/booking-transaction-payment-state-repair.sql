-- Booking transaction payment-state audit and guarded repair.
--
-- This is not a migration. It changes no schema and is intentionally safe by
-- default: @apply_verified_transaction_repair remains 0 unless an operator
-- explicitly changes it after reviewing the audit result.

SELECT
  t.id AS transaction_id,
  t.booking_id,
  b.booking_code,
  t.receipt_no,
  t.payment_type,
  t.amount AS transaction_collected_amount,
  t.amount_paid AS transaction_amount_paid,
  t.balance_after AS transaction_balance_after,
  t.status AS transaction_status,
  t.payment_status AS transaction_payment_status,
  t.transaction_date,
  t.paid_at AS transaction_paid_at,
  t.method,
  t.payment_method,
  t.source_type,
  (NULLIF(t.source_label, '') IS NOT NULL) AS has_idempotency_evidence,
  (NULLIF(t.paymongo_checkout_id, '') IS NOT NULL) AS has_provider_checkout_evidence,
  (NULLIF(t.paymongo_payment_id, '') IS NOT NULL) AS has_provider_payment_evidence,
  b.status AS booking_status,
  b.payment_status AS booking_payment_status,
  b.amount_paid AS booking_amount_paid,
  b.paid_amount AS booking_paid_amount,
  b.balance AS booking_balance,
  b.paid_at AS booking_paid_at,
  (
    NULLIF(t.receipt_no, '') IS NOT NULL
    AND t.amount > 0
    AND t.balance_after = 0
    AND LOWER(COALESCE(t.payment_type, '')) IN ('full_payment', 'final_payment')
    AND LOWER(COALESCE(b.status, '')) IN ('confirmed', 'completed')
    AND LOWER(COALESCE(b.payment_status, '')) = 'paid'
    AND b.amount_paid >= t.amount
    AND b.paid_amount >= t.amount
    AND b.balance = 0
    AND b.paid_at IS NOT NULL
    AND (
      (
        t.source_type IN ('manual_booking_payment', 'manual_booking_payment_api')
        AND NULLIF(t.source_label, '') IS NOT NULL
        AND NULLIF(t.method, '') IS NOT NULL
      )
      OR (
        NULLIF(t.paymongo_payment_id, '') IS NOT NULL
        AND t.paymongo_payment_id = b.paymongo_payment_id
      )
      OR (
        NULLIF(t.paymongo_checkout_id, '') IS NOT NULL
        AND t.paymongo_checkout_id = b.paymongo_checkout_id
      )
    )
  ) AS safe_repair_eligible
FROM transactions t
INNER JOIN bookings b ON b.id = t.booking_id
WHERE LOWER(COALESCE(t.status, '')) = 'paid'
  AND LOWER(COALESCE(t.payment_status, '')) IN ('pending', 'unpaid')
ORDER BY COALESCE(t.paid_at, t.transaction_date, t.created_at), t.id;

-- Run the audit above first. The guarded update below is limited to fully
-- settled Booking collections with receipt evidence and either a manual
-- idempotency source or matching PayMongo provider evidence.
START TRANSACTION;

SET @apply_verified_transaction_repair = 0;

UPDATE transactions t
INNER JOIN bookings b ON b.id = t.booking_id
SET
  t.payment_status = 'paid',
  t.amount_paid = t.amount,
  t.paid_at = COALESCE(t.paid_at, t.transaction_date, b.paid_at),
  t.payment_method = COALESCE(NULLIF(t.payment_method, ''), t.method)
WHERE @apply_verified_transaction_repair = 1
  AND LOWER(COALESCE(t.status, '')) = 'paid'
  AND LOWER(COALESCE(t.payment_status, '')) IN ('pending', 'unpaid')
  AND COALESCE(t.amount_paid, 0) = 0
  AND NULLIF(t.receipt_no, '') IS NOT NULL
  AND t.amount > 0
  AND t.balance_after = 0
  AND LOWER(COALESCE(t.payment_type, '')) IN ('full_payment', 'final_payment')
  AND LOWER(COALESCE(b.status, '')) IN ('confirmed', 'completed')
  AND LOWER(COALESCE(b.payment_status, '')) = 'paid'
  AND b.amount_paid >= t.amount
  AND b.paid_amount >= t.amount
  AND b.balance = 0
  AND b.paid_at IS NOT NULL
  AND (
    (
      t.source_type IN ('manual_booking_payment', 'manual_booking_payment_api')
      AND NULLIF(t.source_label, '') IS NOT NULL
      AND NULLIF(t.method, '') IS NOT NULL
    )
    OR (
      NULLIF(t.paymongo_payment_id, '') IS NOT NULL
      AND t.paymongo_payment_id = b.paymongo_payment_id
    )
    OR (
      NULLIF(t.paymongo_checkout_id, '') IS NOT NULL
      AND t.paymongo_checkout_id = b.paymongo_checkout_id
    )
  );

SELECT ROW_COUNT() AS repaired_transactions;

-- Inspect the rows again in this transaction. Use COMMIT only after the result
-- matches the reviewed safe_repair_eligible set. Otherwise keep this ROLLBACK.
ROLLBACK;
