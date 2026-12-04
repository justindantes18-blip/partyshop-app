const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function finalizerHarness(variant, providerFacts = {}) {
  const stock = { quantity: 2, status: 'available' }, calls = [];
  const order = { id: 1, order_code: 'SO-TEST', customer_id: 2, total_amount: 100,
    amount_paid: 0, payment_status: 'unpaid', status: 'awaiting_payment', stock_deducted: 0 };
  const query = async (_connection, sql, params) => {
    calls.push({ sql, params });
    if (/FROM sales_orders/.test(sql)) return [{ ...order }];
    if (/FROM sales_order_items/.test(sql)) return [{ id: 5, inventory_id: 3, variant_id: variant ? 8 : null, item_name: 'Balloons', qty: 1 }];
    if (/FROM inventory_variants/.test(sql)) return variant ? [{ id: 8, inventory_id: 3, quantity: stock.quantity, status: stock.status }] : [];
    if (/FROM inventory/.test(sql)) return [{ id: 3, inventory_id: 3, item_type: 'for_sale', item_name: 'Balloons', status: stock.status, quantity: stock.quantity }];
    if (/FROM product_stock_hold/.test(sql)) return [];
    if (/UPDATE inventory/.test(sql)) {
      const qty = params[0];
      if (stock.quantity < params.at(-1)) return { affectedRows: 0 };
      // Model documented MySQL single-table assignment order, using the actual
      // finalizer SQL. This is a SQL-adapter test, not a real database write.
      const quantityFirst = sql.indexOf('quantity =') < sql.indexOf('status =');
      if (quantityFirst) stock.quantity -= qty;
      const remainingForStatus = stock.quantity - qty;
      stock.status = remainingForStatus <= 0 ? 'out' : remainingForStatus < 10 ? 'low' : 'available';
      if (!quantityFirst) stock.quantity -= qty;
      return { affectedRows: 1 };
    }
    if (/UPDATE sales_orders/.test(sql)) Object.assign(order, { payment_status: 'paid', amount_paid: 100, stock_deducted: 1 });
    if (/FROM transactions/.test(sql)) return [];
    return { affectedRows: 1, insertId: 9 };
  };
  const holdsContext = vm.createContext({ module: { exports: {} }, require: name => {
    if (name.includes('database/query')) return { transactionQuery: query };
    if (name.includes('provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
    return {};
  } });
  vm.runInContext(fs.readFileSync('src/services/inventory/product-stock-holds.js', 'utf8'), holdsContext);
  const context = vm.createContext({ module: { exports: {} }, require: name => {
    if (name.includes('product-stock-holds')) return holdsContext.module.exports;
    if (name.includes('provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
    if (name === 'crypto') return require('node:crypto');
    if (name.includes('database/query')) return { transactionQuery: query };
    if (name.includes('payment-eligibility')) return { isCancelledSalesOrderStatus: () => false };
    if (name.includes('customization-request-activation')) return { activateConfirmedCustomizationRequestsInTransaction: async () => {} };
    if (name.includes('inventory-movements')) return { logInventoryMovement: async () => {} };
    if (name.includes('sales-order-realtime')) return { queueSalesOrderRealtimeEventAfterCommit() {} };
    if (name.includes('realtime-events')) return { REALTIME_EVENTS: {} };
    return {};
  } });
  vm.runInContext(fs.readFileSync('src/services/sales/sales-order-payments.js', 'utf8'), context);
  return { stock, calls, finalize: () => context.module.exports.finalizeSalesOrderPaymentInTransaction({}, {
    salesOrderId: 1, paidAmount: 100, checkoutSessionId: 'session-test', paymongoPaymentId: 'payment-test', ...providerFacts
  }) };
}
for (const variant of [false, true]) test(`${variant ? 'variant' : 'product'} payment leaves one unit available and replay deducts nothing`, async () => {
  const { stock, calls, finalize } = finalizerHarness(variant);
  await finalize();
  assert.equal(stock.quantity, 1);
  assert.equal(stock.status, 'low');
  const initialUpdates = calls.filter(call => /UPDATE inventory/.test(call.sql)).length;
  await finalize();
  assert.equal(stock.quantity, 1);
  assert.equal(calls.filter(call => /UPDATE inventory/.test(call.sql)).length, initialUpdates);
  const parentLock = calls.findIndex(call => /SELECT id FROM inventory WHERE/.test(call.sql));
  const mutation = calls.findIndex(call => /UPDATE inventory/.test(call.sql));
  assert.ok(parentLock >= 0 && parentLock < mutation);
  if (variant) assert.ok(calls.findIndex(call => /SELECT id FROM inventory_variants WHERE/.test(call.sql)) > parentLock);
});

for (const method of ['card', 'gcash', 'paymaya', 'qrph', undefined]) test(`sales ledger records trusted ${method || 'unknown'} method and provider completion time`, async () => {
  const { calls, finalize } = finalizerHarness(false, { paymentMethod: method, paidAt: '2026-11-08T00:00:00.000Z' });
  await finalize();
  const ledger = calls.find(call => /INSERT INTO transactions/.test(call.sql));
  assert.equal(ledger.params[8], method || 'paymongo');
  assert.equal(ledger.params[9], method || 'paymongo');
  assert.equal(ledger.params[11], '2026-11-08 00:00:00');
});
