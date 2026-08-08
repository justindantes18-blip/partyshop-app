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

const {
  DEBUG
} = require("../../utils/shared/logger");

async function finalizeSalesOrderPaymentInTransaction(
  connection,
  {
    salesOrderId,
    paymongoPaymentId = null,
    paidAmount = 0
  }
) {
  const orderRows =
    await transactionQuery(
      connection,
      `SELECT
         id,
         order_code,
         customer_id,
         customer_name,
         total_amount,
         payment_status,
         stock_deducted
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

  if (
    String(
      order.payment_status || ""
    ).toLowerCase() === "paid" &&
    Number(
      order.stock_deducted || 0
    ) === 1
  ) {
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

    return {
      order,
      alreadyFinalized: true
    };
  }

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

  for (const item of items) {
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
             quantity =
               quantity - ?,

             status =
               CASE
                 WHEN quantity - ? <= 0
                   THEN 'out'
                 WHEN quantity - ? < 10
                   THEN 'low'
                 ELSE 'available'
               END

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
             quantity =
               quantity - ?,

             status =
               CASE
                 WHEN quantity - ? <= 0
                   THEN 'out'
                 WHEN quantity - ? < 10
                   THEN 'low'
                 ELSE 'available'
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

  const finalPaidAmount =
    paidAmount > 0
      ? paidAmount
      : Number(
          order.total_amount || 0
        );

  await transactionQuery(
    connection,
    `UPDATE sales_orders
     SET
       payment_status = 'paid',
       status = 'pending',
       amount_paid = ?,
       stock_deducted = 1,
       paymongo_payment_id = ?,
       paid_at = NOW(),
       receipt_code = ?,
       receipt_qr_token = ?
     WHERE id = ?`,
    [
      finalPaidAmount,
      paymongoPaymentId,
      `RCPT-${order.order_code}`,
      crypto
        .randomBytes(32)
        .toString("hex"),
      order.id
    ]
  );

  await transactionQuery(
    connection,
    `UPDATE checkout_attempts
     SET
       status = 'paid',
       updated_at = NOW()
     WHERE sales_order_id = ?`,
    [order.id]
  );

  return {
    order,
    alreadyFinalized: false
  };
}

async function createSalesOrderPaymentNotifications(
  order,
  connection = null
) {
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

async function finalizeSalesOrderPayment({
  salesOrderId,
  paymongoPaymentId = null,
  paidAmount = 0
}) {
  const result =
    await withDbTransaction(
      (connection) =>
        finalizeSalesOrderPaymentInTransaction(
          connection,
          {
            salesOrderId,
            paymongoPaymentId,
            paidAmount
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