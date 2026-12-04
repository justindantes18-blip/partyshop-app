const {
  transactionQuery
} = require("../../database/query");

const {
  reserveBusinessCode
} = require(
  "../../utils/shared/business-code-sequence"
);

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queueSalesOrderRealtimeEventAfterCommit
} = require("../realtime/sales-order-realtime");

async function createSalesOrderInTransaction(
  connection,
  {
    customer,
    sale,
    trustedSales,
    checkoutGroupId = null
  }
) {
  const orderCode =
    await reserveBusinessCode({
      connection,
      codeType: "SO",
      padLength: 4
    });

  const contactPhone = normalizeOptionalPhone(sale.contact_phone);
  if (!contactPhone) {
    throw Object.assign(new Error("Enter a valid contact phone number."), { statusCode: 400 });
  }

  const result =
    await transactionQuery(
      connection,
      `INSERT INTO sales_orders
       (
         order_code,
         customer_id,
         customer_name,
         fulfillment_method,
         contact_phone,
         delivery_address,
         pickup_date,
         pickup_time,
         notes,
         total_amount,
         amount_paid,
         payment_status,
         status,
         stock_deducted,
         checkout_group_id
       )
       VALUES (
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         0,
         'unpaid',
         'awaiting_payment',
         0,
         ?
       )`,
      [
        orderCode,
        customer.id,
        customer.full_name,
        sale.fulfillment_method,
        contactPhone,
        sale.delivery_address || null,
        sale.fulfillment_date,
        sale.fulfillment_time,
        sale.notes || null,
        trustedSales.subtotal,
        checkoutGroupId
      ]
    );

  const orderId =
    result.insertId;

  await transactionQuery(
    connection,
    `INSERT INTO sales_order_items
     (
       order_id,
       inventory_id,
       variant_id,
       item_name,
       selected_color,
       selected_size,
       qty,
       unit_price,
       image
     )
     VALUES ?`,
    [
      trustedSales.items.map(
        (item) => [
          orderId,
          item.inventory_id,
          item.variant_id,
          item.item_name,
          item.selected_color,
          item.selected_size,
          item.qty,
          item.unit_price,
          item.image
        ]
      )
    ]
  );

  queueSalesOrderRealtimeEventAfterCommit(connection, {
    eventName: REALTIME_EVENTS.SALES_ORDER_CREATED,
    salesOrderId: orderId,
    customerId: customer.id
  });

  return {
    orderId,
    orderCode
  };
}

module.exports = {
  createSalesOrderInTransaction
};
