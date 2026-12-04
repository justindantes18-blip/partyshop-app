const { normalizeProviderPaymentMethod, providerPaidAtSql } = require("../checkout/provider-payment-facts");
const crypto = require("crypto");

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

const inventoryAlerts =
  require("../notifications/inventory-alerts");

const {
  DEBUG
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queueSalesOrderRealtimeEventAfterCommit
} = require("../realtime/sales-order-realtime");

const {
  isCancelledSalesOrderStatus
} = require("./sales-order-payment-eligibility");

const {
  activateConfirmedCustomizationRequestsInTransaction
} = require("../custom-requests/customization-request-activation");

async function ensureSalesOrderTransactionInTransaction(
  connection,
  {
    order,
    checkoutSessionId = null,
    paymongoPaymentId = null,
    paidAmount,
    paymentMethod = "paymongo",
    paidAt = null,
    balanceAfter = 0,
    paymentStatus = "paid",
    paymentType = null,
    sourceType = null,
    sourceLabel = null
  }
) {
  const identifiers = [];
  const params = [order.id];
  if (paymongoPaymentId) {
    identifiers.push("paymongo_payment_id = ?");
    params.push(paymongoPaymentId);
  }
  if (checkoutSessionId) {
    identifiers.push("paymongo_checkout_id = ?");
    params.push(checkoutSessionId);
  }

  const existingRows = await transactionQuery(
    connection,
    `SELECT id
     FROM transactions
     WHERE sales_order_id = ?
       ${identifiers.length ? `AND (${identifiers.join(" OR ")})` : ""}
     LIMIT 1
     FOR UPDATE`,
    params
  );

  if (existingRows.length) {
    return false;
  }

  const trustedTotal = Number(
    order.total_amount || 0
  );
  const trustedPaidAmount = Number(
    paidAmount
  );

  if (
    !Number.isFinite(trustedTotal) ||
    trustedTotal <= 0 ||
    !Number.isFinite(trustedPaidAmount) ||
    trustedPaidAmount <= 0
  ) {
    throw new Error(
      "Sales order payment amount is invalid."
    );
  }

  const trustedBalance = Number(
    Math.max(0, Number(balanceAfter || 0)).toFixed(2)
  );
  const normalizedPaymentStatus =
    String(paymentStatus || "").toLowerCase() === "paid"
      ? "paid"
      : "partial";
const resolvedPaymentType = paymentType || (trustedBalance <= 0
  ? trustedPaidAmount + 0.01 >= trustedTotal
    ? "full_payment"
    : "remaining_balance"
  : "downpayment");

const receiptCountRows =
  await transactionQuery(
    connection,
    `SELECT COUNT(*) AS total
     FROM transactions
     WHERE sales_order_id = ?`,
    [order.id]
  );

const receiptSequence =
  Number(
    receiptCountRows[0]?.total || 0
  ) + 1;

const receiptNo =
  receiptSequence === 1
    ? `RCPT-${order.order_code}`
    : `RCPT-${order.order_code}-` +
      String(receiptSequence)
        .padStart(3, "0");

await transactionQuery(
    connection,
    `INSERT INTO transactions
     (
       booking_id,
       sales_order_id,
       customer_id,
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
       NULL,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       'paid',
       ?,
       NOW(),
       ${paymongoPaymentId ? "?" : "COALESCE(?, NOW())"},
       ?,
       ?,
       ?,
       ?
     )`,
    [
      order.id,
      order.customer_id,
      receiptNo,
      resolvedPaymentType,
      trustedTotal,
      trustedPaidAmount,
      trustedPaidAmount,
      trustedBalance,
      normalizeProviderPaymentMethod(paymentMethod),
      normalizeProviderPaymentMethod(paymentMethod),
      normalizedPaymentStatus,
      providerPaidAtSql(paidAt),
      checkoutSessionId ||
        order.paymongo_checkout_id ||
        null,
      paymongoPaymentId ||
        order.paymongo_payment_id ||
        null,
      sourceType,
      sourceLabel
    ]
  );

  return true;
}

async function finalizeSalesOrderPaymentInTransaction(
  connection,
  {
    salesOrderId,
    checkoutSessionId = null,
    paymongoPaymentId = null,
    paidAmount = 0,
    paymentMethod = "paymongo",
    paidAt = null
  }
) {
  await require('../inventory/product-stock-holds').lockPaymentAttempts(connection, { salesOrderId, checkoutSessionId });
  const orderRows =
    await transactionQuery(
      connection,
      `SELECT
         id,
         order_code,
         customer_id,
         customer_name,
         total_amount,
         amount_paid,
         payment_status,
         status,
         stock_deducted,
         checkout_group_id,
         paymongo_checkout_id,
         paymongo_payment_id
       FROM sales_orders
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [salesOrderId]
    );

  if (!orderRows.length) {
    throw new Error(
      "Sales order not found."
    );
  }

  const order = orderRows[0];

  const trustedTotal = Number(
    order.total_amount || 0
  );
  const currentAmountPaid = Number(
    order.amount_paid || 0
  );
  const isCombinedOrder =
    Number(order.checkout_group_id || 0) > 0;

  if (
    String(
      order.payment_status || ""
    ).toLowerCase() === "paid" &&
    Number(
      order.stock_deducted || 0
    ) === 1
  ) {
    await ensureSalesOrderTransactionInTransaction(
      connection,
      {
        order,
        paymentMethod,
        paidAt,
        checkoutSessionId,
        paymongoPaymentId,
        paidAmount:
          Number(
            order.amount_paid || 0
          ) || trustedTotal,
        balanceAfter: 0,
        paymentStatus: "paid"
      }
    );

    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET
         status = 'paid',
         updated_at = NOW()
       WHERE sales_order_id = ?
         AND status <> 'paid'`,
      [order.id]
    );

    await activateConfirmedCustomizationRequestsInTransaction(connection, {
      salesOrderId: order.id
    });

    return {
      order,
      alreadyFinalized: true
    };
  }

  const verifiedPaidAmount = Number(
    paidAmount || 0
  );

  if (
    !Number.isFinite(trustedTotal) ||
    trustedTotal <= 0 ||
    !Number.isFinite(verifiedPaidAmount) ||
    verifiedPaidAmount <= 0 ||
    verifiedPaidAmount >
      Math.max(0, trustedTotal - currentAmountPaid) + 0.01 ||
    (!isCombinedOrder &&
      currentAmountPaid + verifiedPaidAmount + 0.01 < trustedTotal)
  ) {
    throw new Error(
      "Sales order payment amount is incomplete or invalid."
    );
  }

  const newAmountPaid = Number(
    Math.min(
      trustedTotal,
      currentAmountPaid + verifiedPaidAmount
    ).toFixed(2)
  );
  const newBalance = Number(
    Math.max(0, trustedTotal - newAmountPaid).toFixed(2)
  );
  const newPaymentStatus =
    newBalance <= 0.01 ? "paid" : "partial";

  if (isCancelledSalesOrderStatus(order.status)) {
    const financialRecordCreated =
      await ensureSalesOrderTransactionInTransaction(
        connection,
        {
          order,
          paymentMethod,
          paidAt,
          checkoutSessionId,
          paymongoPaymentId,
          paidAmount: verifiedPaidAmount,
          balanceAfter: newBalance,
          paymentStatus: newPaymentStatus,
          paymentType: "cancelled_sales_order_capture",
          sourceType: "paymongo_cancelled_sales_order_capture",
          sourceLabel: "Payment captured after Sales Order cancellation; manual reconciliation or refund review required"
        }
      );

    if (!financialRecordCreated) {
      await transactionQuery(
        connection,
        `UPDATE checkout_attempts
         SET status = ?, updated_at = NOW()
         WHERE sales_order_id = ?`,
        [newPaymentStatus, order.id]
      );

      return {
        order,
        alreadyFinalized: true,
        lateCancelledPayment: true
      };
    }

    await transactionQuery(
      connection,
      `UPDATE sales_orders
       SET
         payment_status = ?,
         amount_paid = ?,
         paymongo_checkout_id = COALESCE(?, paymongo_checkout_id),
         paymongo_payment_id = COALESCE(?, paymongo_payment_id),
         paid_at = NOW()
       WHERE id = ?`,
      [
        newPaymentStatus,
        newAmountPaid,
        checkoutSessionId,
        paymongoPaymentId,
        order.id
      ]
    );

    await transactionQuery(
      connection,
      `UPDATE checkout_attempts
       SET status = ?, updated_at = NOW()
       WHERE sales_order_id = ?`,
      [newPaymentStatus, order.id]
    );

    await require('../inventory/product-stock-holds').markCapturedProductReview(connection, { sales_order_id: order.id }, paidAt);
    queueSalesOrderRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.SALES_ORDER_PAYMENT_UPDATED,
      salesOrderId: order.id,
      customerId: order.customer_id
    });

    return {
      order: {
        ...order,
        amount_paid: newAmountPaid,
        payment_status: newPaymentStatus,
        late_cancelled_payment: true
      },
      alreadyFinalized: false,
      lateCancelledPayment: true,
      newBalance,
      paymentStatus: newPaymentStatus
    };
  }

  if (Number(order.stock_deducted || 0) !== 1) {
    await require('../inventory/product-stock-holds').protectStockForPayment(connection, {
      sales_order_id: order.id, checkout_group_id: order.checkout_group_id
    });
    const items =
      await transactionQuery(
      connection,
      `SELECT
         id,
         inventory_id,
         variant_id,
         item_name,
         qty
       FROM sales_order_items
       WHERE order_id = ?`,
      [order.id]
    );

    if (!items.length) {
      throw new Error(
        "Sales order has no items."
      );
    }

    const inventoryIds = [...new Set(items.map(item => Number(item.inventory_id)))].sort((a, b) => a - b);
    const variantIds = [...new Set(items.map(item => Number(item.variant_id)).filter(id => id > 0))].sort((a, b) => a - b);
    await transactionQuery(connection, "SELECT id FROM inventory WHERE id IN (?) ORDER BY id ASC FOR UPDATE", [inventoryIds]);
    if (variantIds.length) await transactionQuery(connection, "SELECT id FROM inventory_variants WHERE id IN (?) ORDER BY id ASC FOR UPDATE", [variantIds]);
    for (const item of [...items].sort((a, b) => Number(a.inventory_id) - Number(b.inventory_id) || Number(a.variant_id || 0) - Number(b.variant_id || 0))) {
    const qty = Number(
      item.qty || 0
    );

    if (
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      throw new Error(
        `Invalid quantity for ` +
        `${item.item_name}.`
      );
    }

    if (
      Number(
        item.variant_id || 0
      ) > 0
    ) {
      const variantRows =
        await transactionQuery(
          connection,
          `SELECT
             inventory_id,
             quantity
           FROM inventory_variants
           WHERE id = ?
             AND inventory_id = ?
           LIMIT 1
           FOR UPDATE`,
          [
            item.variant_id,
            item.inventory_id
          ]
        );

      if (!variantRows.length) {
        throw new Error(
          `Variant not found for ` +
          `${item.item_name}.`
        );
      }

      const beforeQty = Number(
        variantRows[0].quantity || 0
      );

      const result =
        await transactionQuery(
          connection,
          `UPDATE inventory_variants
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
             AND inventory_id = ?
             AND quantity >= ?`,
          [
            qty,
            qty,
            qty,
            item.variant_id,
            item.inventory_id,
            qty
          ]
        );

      if (!result.affectedRows) {
        throw new Error(
          `Not enough variant stock for ` +
          `${item.item_name}.`
        );
      }

      await logInventoryMovement({
        inventory_id:
          item.inventory_id,

        movement_type:
          "stock_out",

        quantity: qty,

        stock_before:
          beforeQty,

        stock_after:
          beforeQty - qty,

        reference_type:
          "sales_order",

        reference_id:
          order.id,

        notes:
          `Sold ${item.item_name} ` +
          `in sales order ` +
          `${order.order_code}`,

        created_by:
          order.customer_name,

        connection
      });
    } else {
      const inventoryRows =
        await transactionQuery(
          connection,
          `SELECT quantity
           FROM inventory
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [item.inventory_id]
        );

      if (!inventoryRows.length) {
        throw new Error(
          `Inventory item not found for ` +
          `${item.item_name}.`
        );
      }

      const beforeQty = Number(
        inventoryRows[0].quantity ||
        0
      );

      const result =
        await transactionQuery(
          connection,
          `UPDATE inventory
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
            item.inventory_id,
            qty
          ]
        );

      if (!result.affectedRows) {
        throw new Error(
          `Not enough stock for ` +
          `${item.item_name}.`
        );
      }

      await logInventoryMovement({
        inventory_id:
          item.inventory_id,

        movement_type:
          "stock_out",

        quantity: qty,

        stock_before:
          beforeQty,

        stock_after:
          beforeQty - qty,

        reference_type:
          "sales_order",

        reference_id:
          order.id,

        notes:
          `Sold ${item.item_name} ` +
          `in sales order ` +
          `${order.order_code}`,

        created_by:
          order.customer_name,

        connection
      });
    }
    }
    for (const inventoryId of inventoryIds) {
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
  }

  await transactionQuery(
    connection,
    `UPDATE sales_orders
     SET
       payment_status = ?,
       status = 'pending',
       amount_paid = ?,
       stock_deducted = 1,
       paymongo_checkout_id =
         COALESCE(?, paymongo_checkout_id),
       paymongo_payment_id =
         COALESCE(?, paymongo_payment_id),
       paid_at = NOW(),
       receipt_code = ?,
       receipt_qr_token = ?
     WHERE id = ?`,
    [
      newPaymentStatus,
      newAmountPaid,
      checkoutSessionId,
      paymongoPaymentId,
      `RCPT-${order.order_code}`,
      crypto
        .randomBytes(32)
        .toString("hex"),
      order.id
    ]
  );

  await activateConfirmedCustomizationRequestsInTransaction(connection, {
    salesOrderId: order.id
  });
  await require('../inventory/product-stock-holds').completeProductHolds(connection, {
    sales_order_id: order.id, checkout_group_id: order.checkout_group_id
  }, paidAt);

  await ensureSalesOrderTransactionInTransaction(
    connection,
    {
      order,
      paymentMethod,
      paidAt,
      checkoutSessionId,
      paymongoPaymentId,
      paidAmount: verifiedPaidAmount,
      balanceAfter: newBalance,
      paymentStatus: newPaymentStatus
    }
  );

  await transactionQuery(
    connection,
    `UPDATE checkout_attempts
     SET
       status = ?,
       updated_at = NOW()
     WHERE sales_order_id = ?`,
    [newPaymentStatus, order.id]
  );

  queueSalesOrderRealtimeEventAfterCommit(connection, {
    eventName: REALTIME_EVENTS.SALES_ORDER_PAYMENT_UPDATED,
    salesOrderId: order.id,
    customerId: order.customer_id
  });

  return {
    order: {
      ...order,
      amount_paid: newAmountPaid,
      payment_status: newPaymentStatus,
      stock_deducted: 1
    },
    alreadyFinalized: false,
    newBalance,
    paymentStatus: newPaymentStatus
  };
}

async function createSalesOrderPaymentNotifications(
  order,
  connection = null,
  { includeCustomer = true } = {}
) {
  if (order.late_cancelled_payment) {
    await createNotification(
      {
        user_role: "admin",
        title: `Reconciliation required: ${order.order_code}`,
        message: `${order.customer_name}'s PayMongo payment was captured after the Sales Order was cancelled. Review the transaction and handle reconciliation or refund manually.`,
        type: "sales_order",
        ref_id: order.id
      },
      connection
    );

    await createNotification(
      {
        user_role: "customer",
        user_id: order.customer_id,
        title: `Payment received for cancelled Sales Order ${order.order_code}`,
        message: "Your payment was received after this Sales Order was cancelled. The order remains cancelled while PartyShop staff reviews the payment.",
        type: "sales_order",
        ref_id: order.id
      },
      connection
    );

    return;
  }

  await createNotification(
    {
      user_role: "admin",

      title:
        `Paid sales order ` +
        `${order.order_code}`,

      message:
        `${order.customer_name} ` +
        `successfully paid for sales order ` +
        `${order.order_code}.`,

      type: "sales_order",
      ref_id: order.id
    },
    connection
  );

  if (includeCustomer) {
    await createNotification(
      {
        user_role: "customer",
        user_id: order.customer_id,

        title:
          `Sales order ` +
          `${order.order_code} confirmed`,

        message:
          "Your payment was successful. Please present your digital receipt QR code to staff.",

        type: "sales_order",
        ref_id: order.id
      },
      connection
    );
  }
}

async function finalizeSalesOrderPayment({
  salesOrderId,
  checkoutSessionId = null,
  paymongoPaymentId = null,
  paidAmount = 0,
  paymentMethod = "paymongo",
  paidAt = null
}) {
  const result =
    await withDbTransaction(
      (connection) =>
        finalizeSalesOrderPaymentInTransaction(
          connection,
          {
            salesOrderId,
            checkoutSessionId,
            paymongoPaymentId,
            paidAmount,
            paymentMethod,
            paidAt
          }
        )
    );

  if (result.alreadyFinalized) {
    return;
  }

  try {
    await createSalesOrderPaymentNotifications(
      result.order
    );
  } catch (notifyError) {
    if (DEBUG) {
      console.warn(
        "Sales order notification failed:",
        notifyError?.message ||
        notifyError
      );
    }
  }
}

module.exports = {
  finalizeSalesOrderPaymentInTransaction,
  createSalesOrderPaymentNotifications,
  finalizeSalesOrderPayment
};
