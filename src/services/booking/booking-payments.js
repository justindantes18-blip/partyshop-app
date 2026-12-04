const { normalizeProviderPaymentMethod } = require("../checkout/provider-payment-facts");
const { protectStockForPayment, completeProductHolds } = require('../inventory/product-stock-holds');
const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queueBookingRealtimeEventAfterCommit
} = require("../realtime/booking-realtime");

const {
  queuePaymentRealtimeEventAfterCommit
} = require("../realtime/payment-realtime");

const {
  logInventoryMovement
} = require("../inventory/inventory-movements");

const {
  createNotification
} = require("../notifications/notifications");

const inventoryAlerts =
  require("../notifications/inventory-alerts");

const {
  updateBookingEventDateReservationStatusInTransaction
} = require(
  "./event-date-reservations"
);

const {
  markServiceTeamReservationsBookedInTransaction
} = require("./service-team-reservations");

const {
  DEBUG
} = require("../../utils/shared/logger");

const {
  insertBookingCollectionTransactionInTransaction
} = require("../finance/booking-transaction-finalization");

const {
  activateConfirmedCustomizationRequestsInTransaction
} = require("../custom-requests/customization-request-activation");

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

  const stockHolds = require('../inventory/product-stock-holds');
  const { lines: items } = await stockHolds.productLinesForScope(connection, { booking_id: booking.id });
  const stocks = await stockHolds.lockProductRows(connection, items);
  if (!items.length) {
    return;
  }

  for (const item of items) {
    const qty = Number(
      item.qty || 0
    );

    const stock = item.variant_id
      ? stocks.variants.find(row => Number(row.id) === item.variant_id)
      : stocks.inventory.find(row => Number(row.id) === item.inventory_id);
    const parent = stocks.inventory.find(row => Number(row.id) === item.inventory_id);
    const before = Number(stock?.quantity || 0);

    const result =
      await transactionQuery(
        connection,
        `UPDATE ${item.variant_id ? 'inventory_variants' : 'inventory'}
         SET
           status =
             CASE
               WHEN quantity - ? <= 0
                 THEN 'out'
               WHEN quantity - ? < 10
                 THEN 'low'
               ELSE 'available'
             END,
           quantity = quantity - ?

         WHERE id = ?
           AND quantity >= ?`,
        [
          qty,
          qty,
          qty,
          item.variant_id || item.inventory_id,
          qty
        ]
      );

    if (!result.affectedRows) {
      throw Object.assign(
        new Error(
          `Insufficient stock for included product "${parent?.item_name || item.inventory_id}".`
        ),
        {
          statusCode: 409
        }
      );
    }

    await logInventoryMovement({
      inventory_id:
        item.inventory_id,

      movement_type: "stock_out",
      quantity: qty,

      stock_before: before,
      stock_after: before - qty,

      reference_type:
        "booking",

      reference_id:
        booking.id,

      notes:
        `Included product consumed by booking ` +
        `${booking.booking_code}${item.variant_id ? ` (variant ${item.variant_id})` : ''}`,

      created_by:
        booking.customer_name,

      connection
    });
  }

  for (const inventoryId of new Set(
    items.map(item => Number(item.inventory_id || 0))
  )) {
    if (
      typeof inventoryAlerts
        .syncInventoryLowStockNotificationForItem ===
        "function"
    ) {
      await inventoryAlerts
        .syncInventoryLowStockNotificationForItem(
          inventoryId,
          connection
        );
    }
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
    paymentMethod = "paymongo",
    paidAt = null,
    paymentType = "downpayment"
  }
) {
  const whereSql = bookingId
    ? "id = ?"
    : "paymongo_checkout_id = ?";

  const whereValue =
    bookingId || checkoutSessionId;

  await require('../inventory/product-stock-holds').lockPaymentAttempts(connection, { bookingId, checkoutSessionId });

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
         checkout_group_id,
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

  const existingBookingStatus =
    String(
      booking.status || ""
    ).toLowerCase();

  if (
    [
      "confirmed",
      "completed"
    ].includes(
      existingBookingStatus
    )
  ) {
    await updateBookingEventDateReservationStatusInTransaction(
      connection,
      {
        bookingId:
          booking.id,

        reservationStatus:
          "booked",

        holdExpiresAt:
          null
      }
    );
    await markServiceTeamReservationsBookedInTransaction(connection, booking.id);
    await activateConfirmedCustomizationRequestsInTransaction(connection, {
      bookingId: booking.id
    });
  }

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

  const normalizedPaymentType =
    String(
      paymentType ||
      "downpayment"
    ).toLowerCase();

  const currentStatus = String(
    booking.status || ""
  ).toLowerCase();

  if (["cancelled", "canceled"].includes(currentStatus)) {
    await require('../inventory/product-stock-holds').markCapturedProductReview(connection, { booking_id: booking.id }, paidAt);
    await transactionQuery(
      connection,
      `UPDATE bookings
       SET
         payment_status = ?,
         amount_paid = ?,
         paid_amount = ?,
         balance = ?,
         paid_at = NOW(),
         paymongo_payment_id = ?
       WHERE id = ?`,
      [
        newPaymentStatus,
        newAmountPaid,
        newAmountPaid,
        newBalance,
        paymongoPaymentId,
        booking.id
      ]
    );

    const countRows = await transactionQuery(
      connection,
      `SELECT COUNT(*) AS total
       FROM transactions
       WHERE booking_id = ?`,
      [booking.id]
    );

    const receiptNo =
      `RCPT-${booking.booking_code}-` +
      String(Number(countRows[0]?.total || 0) + 1).padStart(3, "0");

    await insertBookingCollectionTransactionInTransaction(
      connection,
      {
        bookingId: booking.id,
        receiptNo,
        paymentType: "cancelled_booking_capture",
        totalAmount: subtotal,
        amount: paymentAmount,
        balanceAfter: newBalance,
        method: normalizeProviderPaymentMethod(paymentMethod),
        paidAt,
        paymentStatus: newPaymentStatus,
        checkoutSessionId,
        paymongoPaymentId,
        sourceType: "paymongo_cancelled_booking_capture",
        sourceLabel: "Payment captured after cancellation; manual reconciliation or refund review required"
      }
    );

    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET status = 'paid', updated_at = NOW()
       WHERE booking_id = ?`,
      [booking.id]
    );

    queuePaymentRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
      bookingId: booking.id,
      customerId: booking.customer_id
    });

    return {
      booking,
      alreadyFinalized: false,
      lateCancelledPayment: true,
      newBalance,
      paymentStatus: newPaymentStatus,
      paymentType: normalizedPaymentType
    };
  }

  const newStatus =
    currentStatus === "completed" ||
    currentStatus === "cancelled" ||
    currentStatus === "canceled"
      ? currentStatus
      : newAmountPaid >=
          Number(
            booking
              .downpayment_required ||
            0
          )
        ? "confirmed"
        : "pending";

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

  await protectStockForPayment(connection, { booking_id: booking.id, checkout_group_id: booking.checkout_group_id });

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

  if (
  [
    "confirmed",
    "completed"
  ].includes(
    newStatus
  )
) {
  await updateBookingEventDateReservationStatusInTransaction(
    connection,
    {
      bookingId:
        booking.id,

      reservationStatus:
        "booked",

      holdExpiresAt:
        null
    }
  );
  await markServiceTeamReservationsBookedInTransaction(connection, booking.id);
  await activateConfirmedCustomizationRequestsInTransaction(connection, {
    bookingId: booking.id
  });
}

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

  await insertBookingCollectionTransactionInTransaction(
    connection,
    {
      bookingId: booking.id,
      receiptNo,
      paymentType: receiptPaymentType,
      totalAmount: subtotal,
      amount: paymentAmount,
      balanceAfter: newBalance,
      method: normalizeProviderPaymentMethod(paymentMethod),
        paidAt,
      paymentStatus: newPaymentStatus,
      checkoutSessionId,
      paymongoPaymentId
    }
  );

  await deductBookingSaleProductsInTransaction(
    connection,
    booking
  );
  await completeProductHolds(connection, { booking_id: booking.id, checkout_group_id: booking.checkout_group_id }, paidAt);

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

  queueBookingRealtimeEventAfterCommit(connection, {
    eventName: REALTIME_EVENTS.BOOKING_STATUS_CHANGED,
    bookingId: booking.id,
    customerId: booking.customer_id
  });

  queuePaymentRealtimeEventAfterCommit(connection, {
    eventName: REALTIME_EVENTS.PAYMENT_UPDATED,
    bookingId: booking.id,
    customerId: booking.customer_id
  });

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
  connection = null,
  { customPackage = false } = {}
) {
  const {
    booking,
    paymentType
  } = result;

  if (result.lateCancelledPayment) {
    await createNotification(
      {
        user_role: "customer",
        user_id: booking.customer_id,
        title: `Payment received for cancelled booking ${booking.booking_code}`,
        message: "Your payment was received after this booking was cancelled. The booking remains cancelled while PartyShop staff reviews the payment.",
        type: "booking",
        ref_id: booking.id
      },
      connection
    );

    await createNotification(
      {
        user_role: "admin",
        title: `Reconciliation required: ${booking.booking_code}`,
        message: `${booking.customer_name}'s PayMongo payment was captured after cancellation. Review the transaction and handle reconciliation or refund manually.`,
        type: "booking",
        ref_id: booking.id
      },
      connection
    );

    return;
  }

  const isBalancePayment =
    paymentType ===
    "remaining_balance";

  const customerTitle =
    customPackage
      ? isBalancePayment
        ? `Remaining balance paid for Custom Package ${booking.booking_code}`
        : `Custom Package ${booking.booking_code} confirmed`
      : isBalancePayment
        ? `Remaining balance paid for ${booking.booking_code}`
        : `Booking ${booking.booking_code} confirmed`;

  const customerMessage =
    customPackage
      ? isBalancePayment
        ? `Your remaining balance payment for Custom Package ${booking.booking_code} was successful.`
        : "Your Custom Package payment was successful and your booking is now confirmed."
      : isBalancePayment
        ? `Your remaining balance payment for booking ${booking.booking_code} was successful.`
        : "Your payment was successful and your booking is now confirmed.";

  await createNotification(
    {
      user_role: "customer",
      user_id: booking.customer_id,
      title: customerTitle,
      message: customerMessage,
      type: "booking",
      ref_id: booking.id
    },
    connection
  );

  const adminTitle =
    customPackage
      ? isBalancePayment
        ? `Custom Package balance paid: ${booking.booking_code}`
        : `Paid Custom Package ${booking.booking_code}`
      : isBalancePayment
        ? `Remaining balance paid: ${booking.booking_code}`
        : `New paid booking ${booking.booking_code}`;

  const adminMessage =
    customPackage
      ? isBalancePayment
        ? `${booking.customer_name} paid the remaining balance for Custom Package ${booking.booking_code}.`
        : `${booking.customer_name} successfully paid for Custom Package ${booking.booking_code}.`
      : isBalancePayment
        ? `${booking.customer_name} paid the remaining balance for booking ${booking.booking_code}.`
        : `${booking.customer_name} successfully paid for a ${booking.event_type} booking.`;

  await createNotification(
    {
      user_role: "admin",
      title: adminTitle,
      message: adminMessage,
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
  deductBookingSaleProductsInTransaction,
  finalizeBookingPaymentInTransaction,
  createBookingPaymentNotifications,
  finalizeBookingPayment
};
