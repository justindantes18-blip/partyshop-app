const {
  transactionQuery
} = require("../../database/query");

async function createSalesOrderInTransaction(
  connection,
  {
    customer,
    sale,
    trustedSales,
    checkoutGroupId = null
  }
) {
  const countRows =
    await transactionQuery(
      connection,
      "SELECT COUNT(*) AS total FROM sales_orders"
    );

  const orderCode =
    `SO-${new Date().getFullYear()}-` +
    `${String(
      Number(
        countRows[0]?.total || 0
      ) + 1
    ).padStart(4, "0")}`;

  const result =
    await transactionQuery(
      connection,
      `INSERT INTO sales_orders
       (order_code, customer_id, customer_name, fulfillment_method, delivery_address, pickup_date, pickup_time,
        notes, total_amount, amount_paid, payment_status, status, stock_deducted, checkout_group_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', 'awaiting_payment', 0, ?)`,
      [
        orderCode,
        customer.id,
        customer.full_name,
        sale.fulfillment_method,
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
     (order_id, inventory_id, variant_id, item_name, selected_color, selected_size, qty, unit_price, image)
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

  return {
    orderId,
    orderCode
  };
}

module.exports = {
  createSalesOrderInTransaction
};