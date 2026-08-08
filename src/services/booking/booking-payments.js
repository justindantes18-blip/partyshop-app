const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  logInventoryMovement
} = require("../inventory/inventory-movements");

const {
  createNotification
} = require("../notifications/notifications");

const {
  DEBUG
} = require("../../utils/shared/logger");

async function deductBookingSaleProductsInTransaction(
  connection,
  booking
) {
  if (
    Number(
      booking.stock_deducted || 0
    ) === 1
  ) {
    return;
  }

  const items =
    await transactionQuery(
      connection,
      `SELECT
         bi.inventory_id,
         SUM(bi.qty) AS qty,
         i.item_name,
         i.quantity
       FROM booking_items bi
       INNER JOIN inventory i
         ON i.id = bi.inventory_id
       WHERE bi.booking_id = ?
         AND LOWER(i.item_type) = 'for_sale'
       GROUP BY
         bi.inventory_id,
         i.item_name,
         i.quantity
       FOR UPDATE`,
      [booking.id]
    );

  if (!items.length) {
    return;
  }

  for (const item of items) {
    const qty = Number(
      item.qty || 0
    );

    const before = Number(
      item.quantity || 0
    );

    const result =
      await transactionQuery(
        connection,
        `UPDATE inventory
         SET
           quantity = quantity - ?,

           status =
             CASE
               WHEN quantity - ? <= 0
                 THEN 'out'
               WHEN quantity - ? < 10
                 THEN 'low'
               ELSE 'active'
             END

         WHERE id = ?
           AND quantity >= ?`,
        [
          qty,
          qty,
          qty,
          item.inventory_id,
          qty
        ]
      );

    if (!result.affectedRows) {
      throw Object.assign(
        new Error(
          `Insufficient stock for included product "${item.item_name}".`
        ),
        {
          statusCode: 409
        }
      );
    }

    await logInventoryMovement({
      inventory_id:
        item.inventory_id,

      movement_type: "sold",
      quantity: qty,

      stock_before: before,
      stock_after: before - qty,

      reference_type:
        "booking",

      reference_id:
        booking.id,

      notes:
        `Included product consumed by booking ` +
        `${booking.booking_code}`,

      created_by:
        booking.customer_name,

      connection
    });
  }

  await transactionQuery(
    connection,
    `UPDATE bookings
     SET stock_deducted = 1
     WHERE id = ?`,
    [booking.id]
  );
}

async function finalizeBookingPaymentInTransaction(
  connection,
  {
    bookingId = null,
    checkoutSessionId = null,
    paymongoPaymentId = null,
    paidAmount = 0,
    paymentType = "downpayment"
  }
) {
  const whereSql = bookingId
    ? "id = ?"
    : "paymongo_checkout_id = ?";

  const whereValue =
    bookingId || checkoutSessionId;

  if (!whereValue) {
    throw new Error(
      "Booking payment reference is required."
    );
  }

  const rows =
    await transactionQuery(
      connection,
      `SELECT
         id,
         booking_code,
         customer_id,
         customer_name,
         event_type,
         subtotal,
         amount,
         downpayment_required,
         amount_paid,
         payment_status,
         stock_deducted,
         status
       FROM bookings
       WHERE ${whereSql}
       LIMIT 1
       FOR UPDATE`,
      [whereValue]
    );

  if (!rows.length) {
    throw new Error(
      "Booking not found for webhook."
    );
  }

  const booking = rows[0];

  const duplicateRows =
    await transactionQuery(
      connection,
      `SELECT id
       FROM transactions
       WHERE
         (
           paymongo_payment_id = ?
           AND ? IS NOT NULL
         )
         OR
         (
           paymongo_checkout_id = ?
           AND ? IS NOT NULL
         )
       LIMIT 1
       FOR UPDATE`,
      [
        paymongoPaymentId,
        paymongoPaymentId,
        checkoutSessionId,
        checkoutSessionId
      ]
    );

  if (duplicateRows.length) {
    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET
         status = 'paid',
         updated_at = NOW()
       WHERE booking_id = ?
         AND status <> 'paid'`,
      [booking.id]
    );

    return {
      booking,
      alreadyFinalized: true
    };
  }

  const subtotal = Number(
    booking.subtotal ||
    booking.amount ||
    0
  );

  const currentAmountPaid = Number(
    booking.amount_paid || 0
  );

  const paymentAmount = Number(
    paidAmount || 0
  );

  if (
    !Number.isFinite(paymentAmount) ||
    paymentAmount <= 0
  ) {
    throw new Error(
      "Invalid booking payment amount."
    );
  }

  const newAmountPaid =
    currentAmountPaid +
    paymentAmount;

  const newBalance = Math.max(
    0,
    subtotal - newAmountPaid
  );

  const newPaymentStatus =
    newBalance <= 0
      ? "paid"
      : "partial";

  const currentStatus = String(
    booking.status || ""
  ).toLowerCase();

  const newStatus =
    currentStatus === "completed" ||
    currentStatus === "cancelled"
      ? currentStatus
      : newAmountPaid >=
          Number(
            booking
              .downpayment_required ||
            0
          )
        ? "confirmed"
        : "pending";

  const normalizedPaymentType =
    String(
      paymentType ||
      "downpayment"
    ).toLowerCase();

  const receiptPaymentType =
    normalizedPaymentType ===
    "remaining_balance"
      ? "final_payment"
      : (
          paymentAmount >= subtotal &&
          newBalance <= 0
        )
        ? "full_payment"
        : newBalance <= 0
          ? "final_payment"
          : "partial_payment";

  await transactionQuery(
    connection,
    `UPDATE bookings
     SET
       payment_status = ?,
       status = ?,
       amount_paid = ?,
       paid_amount = ?,
       balance = ?,
       paid_at = NOW(),
       paymongo_payment_id = ?
     WHERE id = ?`,
    [
      newPaymentStatus,
      newStatus,
      newAmountPaid,
      newAmountPaid,
      newBalance,
      paymongoPaymentId,
      booking.id
    ]
  );

  const countRows =
    await transactionQuery(
      connection,
      `SELECT COUNT(*) AS total
       FROM transactions
       WHERE booking_id = ?`,
      [booking.id]
    );

  const receiptNo =
    `RCPT-${booking.booking_code}-` +
    String(
      Number(
        countRows[0]?.total || 0
      ) + 1
    ).padStart(3, "0");

  await transactionQuery(
    connection,
    `INSERT INTO transactions
     (
       booking_id,
       receipt_no,
       payment_type,
       total_amount,
       amount,
       balance_after,
       method,
       status,
       transaction_date,
       paymongo_checkout_id,
       paymongo_payment_id
     )
     VALUES (
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       'gcash',
       ?,
       NOW(),
       ?,
       ?
     )`,
    [
      booking.id,
      receiptNo,
      receiptPaymentType,
      subtotal,
      paymentAmount,
      newBalance,
      newPaymentStatus,
      checkoutSessionId,
      paymongoPaymentId
    ]
  );

  await deductBookingSaleProductsInTransaction(
    connection,
    booking
  );

  const reservedItems =
    await transactionQuery(
      connection,
      `SELECT
         bi.inventory_id,
         bi.qty
       FROM booking_items bi
       INNER JOIN inventory i
         ON i.id = bi.inventory_id
       WHERE bi.booking_id = ?
         AND LOWER(i.item_type) <> 'for_sale'`,
      [booking.id]
    );

  for (
    const item of
    reservedItems || []
  ) {
    await logInventoryMovement({
      inventory_id:
        item.inventory_id,

      movement_type:
        "reserved",

      quantity:
        Number(item.qty || 0),

      reference_type:
        "booking",

      reference_id:
        booking.id,

      notes:
        `Reservation confirmed by payment for ` +
        `${booking.booking_code}`,

      created_by:
        booking.customer_name,

      connection
    });
  }

  await transactionQuery(
    connection,
    `UPDATE checkout_attempts
     SET
       status = 'paid',
       updated_at = NOW()
     WHERE booking_id = ?`,
    [booking.id]
  );

  return {
    booking,
    alreadyFinalized: false,
    newBalance,
    paymentStatus:
      newPaymentStatus,
    paymentType:
      normalizedPaymentType
  };
}

async function createBookingPaymentNotifications(
  result,
  connection = null
) {
  const {
    booking,
    paymentType
  } = result;

  const isBalancePayment =
    paymentType ===
    "remaining_balance";

  await createNotification(
    {
      user_role: "customer",

      user_id:
        booking.customer_id,

      title:
        isBalancePayment
          ? (
              `Remaining balance paid for ` +
              `${booking.booking_code}`
            )
          : (
              `Booking ` +
              `${booking.booking_code} ` +
              `confirmed`
            ),

      message:
        isBalancePayment
          ? (
              `Your remaining balance payment ` +
              `for booking ` +
              `${booking.booking_code} ` +
              `was successful.`
            )
          : (
              "Your payment was successful and " +
              "your booking is now confirmed."
            ),

      type: "booking",
      ref_id: booking.id
    },
    connection
  );

  await createNotification(
    {
      user_role: "admin",

      title:
        isBalancePayment
          ? (
              `Remaining balance paid: ` +
              `${booking.booking_code}`
            )
          : (
              `New paid booking ` +
              `${booking.booking_code}`
            ),

      message:
        isBalancePayment
          ? (
              `${booking.customer_name} paid ` +
              `the remaining balance for booking ` +
              `${booking.booking_code}.`
            )
          : (
              `${booking.customer_name} ` +
              `successfully paid for a ` +
              `${booking.event_type} booking.`
            ),

      type: "booking",
      ref_id: booking.id
    },
    connection
  );
}

async function finalizeBookingPayment(
  options
) {
  const result =
    await withDbTransaction(
      (connection) =>
        finalizeBookingPaymentInTransaction(
          connection,
          options
        )
    );

  if (!result.alreadyFinalized) {
    try {
      await createBookingPaymentNotifications(
        result
      );
    } catch (notifyError) {
      if (DEBUG) {
        console.warn(
          "Booking payment notification failed:",
          notifyError?.message ||
          notifyError
        );
      }
    }
  }

  return result;
}

module.exports = {
  finalizeBookingPaymentInTransaction,
  createBookingPaymentNotifications,
  finalizeBookingPayment
};