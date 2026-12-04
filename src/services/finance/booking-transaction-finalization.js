const { providerPaidAtSql } = require("../checkout/provider-payment-facts");
const BOOKING_COLLECTION_PAYMENT_STATUSES = Object.freeze([
  "paid",
  "partial"
]);

function finiteMoney(value, fieldName) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new TypeError(`${fieldName} must be a valid non-negative amount.`);
  }
  return Number(amount.toFixed(2));
}

function canonicalBookingCollectionTransaction(input = {}) {
  const bookingId = Number(input.bookingId || 0);
  const amount = finiteMoney(input.amount, "Collected amount");
  const totalAmount = finiteMoney(input.totalAmount, "Transaction total");
  const balanceAfter = finiteMoney(input.balanceAfter, "Balance after payment");
  const paymentStatus = String(input.paymentStatus || "").trim().toLowerCase();

  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    throw new TypeError("A valid Booking ID is required.");
  }
  if (amount <= 0) {
    throw new TypeError("Collected amount must be greater than zero.");
  }
  if (!BOOKING_COLLECTION_PAYMENT_STATUSES.includes(paymentStatus)) {
    throw new TypeError("Booking collection payment status must be paid or partial.");
  }
  if (paymentStatus === "paid" && balanceAfter > 0) {
    throw new TypeError("A paid Booking collection cannot retain a balance.");
  }
  if (paymentStatus === "partial" && balanceAfter <= 0) {
    throw new TypeError("A partial Booking collection must retain a balance.");
  }

  const method = String(input.method || "").trim().toLowerCase();
  if (!method) {
    throw new TypeError("Payment method is required.");
  }

  return Object.freeze({
    booking_id: bookingId,
    receipt_no: String(input.receiptNo || "").trim(),
    payment_type: String(input.paymentType || "").trim().toLowerCase(),
    total_amount: totalAmount,
    amount,
    // transactions.amount_paid is the amount collected by this transaction,
    // not the Booking's cumulative paid total.
    amount_paid: amount,
    balance_after: balanceAfter,
    method,
    payment_method: method,
    // A row exists only after collection succeeds. The balance state remains
    // separately represented by payment_status.
    status: "paid",
    payment_status: paymentStatus,
    paymongo_checkout_id: input.checkoutSessionId || null,
    paymongo_payment_id: input.paymongoPaymentId || null,
    source_type: input.sourceType || null,
    source_label: input.sourceLabel || null
  });
}

async function insertBookingCollectionTransactionInTransaction(
  connection,
  input,
  query = null
) {
  const record = canonicalBookingCollectionTransaction(input);
  if (!record.receipt_no || !record.payment_type) {
    throw new TypeError("Receipt number and payment type are required.");
  }

  const executeQuery = query || require("../../database/query").transactionQuery;

  await executeQuery(
    connection,
    `INSERT INTO transactions
     (
       booking_id,
       receipt_no,
       payment_type,
       total_amount,
       amount,
       amount_paid,
       balance_after,
       method,
       payment_method,
       status,
       payment_status,
       transaction_date,
       paid_at,
       paymongo_checkout_id,
       paymongo_payment_id,
       source_type,
       source_label
     )
     VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ${input.paymongoPaymentId ? "?" : "NOW()"}, ?, ?, ?, ?
     )`,
    [
      record.booking_id,
      record.receipt_no,
      record.payment_type,
      record.total_amount,
      record.amount,
      record.amount_paid,
      record.balance_after,
      record.method,
      record.payment_method,
      record.status,
      record.payment_status,
      ...(input.paymongoPaymentId ? [providerPaidAtSql(input.paidAt)] : []),
      record.paymongo_checkout_id,
      record.paymongo_payment_id,
      record.source_type,
      record.source_label
    ]
  );

  return record;
}

module.exports = {
  BOOKING_COLLECTION_PAYMENT_STATUSES,
  canonicalBookingCollectionTransaction,
  insertBookingCollectionTransactionInTransaction
};
