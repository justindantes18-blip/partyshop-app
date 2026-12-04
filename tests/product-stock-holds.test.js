const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
  const inventory = [{ id: 1, item_name: 'Last balloon', item_type: 'for_sale', quantity: 1 },
    { id: 2, item_name: 'Banners', item_type: 'for_sale', quantity: 8 }];
  const variants = [], manifests = new Map(), batches = [], lines = [], calls = [];
  let owner = null, waiting = [];
  const query = async (connection, sql, params) => {
    calls.push(sql);
    if (sql.includes('FROM sales_order_items')) return manifests.get(Number(params[0])) || [];
    if (sql.includes('FROM booking_items')) return manifests.get(`booking:${params[0]}`) || [];
    if (sql.includes('FROM inventory WHERE')) {
      if (owner && owner !== connection) await new Promise(resolve => waiting.push(resolve));
      owner = connection;
      return inventory.filter(row => params[0].includes(row.id));
    }
    if (sql.includes('FROM inventory_variants')) return variants.filter(row => params[0].includes(row.inventory_id));
    if (sql.includes('JOIN product_stock_hold_batches')) return lines.flatMap(line => {
      const batch = batches.find(row => row.id === line.hold_batch_id);
      return !['consumed','released','expired'].includes(batch.status) && params[0].includes(line.inventory_id)
        ? [{ ...batch, ...line }] : [];
    });
    if (sql.includes('SELECT * FROM product_stock_hold_batches')) return batches.filter(row => row.checkout_attempt_id === params[0]);
    if (sql.includes('FROM product_stock_hold_lines')) return lines.filter(line => line.hold_batch_id === params[0]);
    if (sql.includes('INSERT INTO product_stock_hold_batches')) {
      const [checkout_attempt_id, customer_id, booking_id, sales_order_id, checkout_group_id, status] = params;
      const row = { id: batches.length + 1, checkout_attempt_id, customer_id, booking_id, sales_order_id, checkout_group_id, status };
      batches.push(row); return { insertId: row.id };
    }
    if (sql.includes('INSERT INTO product_stock_hold_lines')) {
      for (const [hold_batch_id, inventory_id, variant_id, qty] of params[0]) lines.push({ hold_batch_id, inventory_id, variant_id, qty });
      return { affectedRows: params[0].length };
    }
    if (sql.includes('UPDATE product_stock_hold_batches')) {
      batches.find(row => row.id === params[1]).status = params[0]; return { affectedRows: 1 };
    }
    throw new Error(`Unexpected test query: ${sql}`);
  };
  const context = vm.createContext({ module: { exports: {} }, require: name => {
    if (name.includes('database/query')) return { transactionQuery: query };
    if (name.includes('provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
    return {};
  } });
  vm.runInContext(fs.readFileSync('src/services/inventory/product-stock-holds.js', 'utf8'), context);
  const service = context.module.exports;
  return { service, inventory, variants, manifests, batches, lines, calls, async reserve(attempt) {
    const connection = {};
    try { return await service.reserveAttemptProducts(connection, { customer_id: 9, status: 'prepared', ...attempt }); }
    finally { if (owner === connection) { owner = null; waiting.shift()?.(); } }
  } };
}
test('simultaneous attempts for the final item result in exactly one durable hold', async () => {
  const h = harness();
  for (const id of [10, 11]) h.manifests.set(id, [{ inventory_id: 1, qty: 1 }]);
  const results = await Promise.allSettled([h.reserve({ id: 20, sales_order_id: 10 }), h.reserve({ id: 21, sales_order_id: 11 })]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.equal(results.find(row => row.status === 'rejected').reason.statusCode, 409);
  assert.equal(h.batches.length, 1); assert.equal(h.inventory[0].quantity, 1);
  assert.ok(h.calls.findIndex(sql => sql.includes('FROM inventory WHERE')) < h.calls.findIndex(sql => sql.includes('FROM inventory_variants')));
});
test('same-attempt replay reuses lines and another attempt on that order is blocked', async () => {
  const h = harness(); h.manifests.set(10, [{ inventory_id: 1, qty: 1 }]);
  await h.reserve({ id: 20, sales_order_id: 10 }); await h.reserve({ id: 20, sales_order_id: 10 });
  assert.equal(h.lines.length, 1);
  await assert.rejects(h.reserve({ id: 21, sales_order_id: 10 }), /already has a protected checkout/);
});
test('booking products and shop products aggregate against the same physical stock', async () => {
  const h = harness(); h.manifests.set('booking:30', [{ inventory_id: 2, qty: 3 }, { inventory_id: 2, qty: 2 }]);
  h.manifests.set(10, [{ inventory_id: 2, qty: 4 }]);
  await assert.rejects(h.reserve({ id: 20, booking_id: 30, sales_order_id: 10 }), /Only 8/);
  assert.equal(h.batches.length, 0);
});
test('multi-product failure creates no partial reservation', async () => {
  const h = harness(); h.manifests.set(10, [{ inventory_id: 2, qty: 2 }, { inventory_id: 1, qty: 2 }]);
  await assert.rejects(h.reserve({ id: 20, sales_order_id: 10 }), /Only 1/);
  assert.equal(h.lines.length, 0);
});
test('variant holds use variant quantities and never treat parent quantity as a second pool', async () => {
  const h = harness(); h.variants.push({ id: 7, inventory_id: 1, quantity: 1, status: 'available' }); h.inventory[0].quantity = 100;
  h.manifests.set(10, [{ inventory_id: 1, variant_id: 7, qty: 1 }]);
  h.manifests.set(11, [{ inventory_id: 1, variant_id: 7, qty: 1 }]);
  await h.reserve({ id: 20, sales_order_id: 10 });
  await assert.rejects(h.reserve({ id: 21, sales_order_id: 11 }), /Only 0/);
  h.manifests.set('booking:30', [{ inventory_id: 1, qty: 1 }]);
  await assert.rejects(h.reserve({ id: 22, booking_id: 30 }), /specific variant/);
});
test('ambiguous and awaiting-payment holds remain protected regardless of local expiry', async () => {
  for (const status of ['awaiting_payment','provider_ambiguous','provider_manual_review']) {
    const h = harness(); h.manifests.set(10, [{ inventory_id: 1, qty: 1 }]); h.manifests.set(11, [{ inventory_id: 1, qty: 1 }]);
    await h.reserve({ id: 20, sales_order_id: 10, status }); h.batches[0].expires_at = '2000-01-01';
    await assert.rejects(h.reserve({ id: 21, sales_order_id: 11 }), /Only 0/);
  }
});
test('released holds stop reducing availability; consumed holds do not subtract stock twice', async () => {
  for (const status of ['released','expired','consumed']) {
    const h = harness(); h.manifests.set(10, [{ inventory_id: 2, qty: 1 }]); h.manifests.set(11, [{ inventory_id: 2, qty: 7 }]);
    await h.reserve({ id: 20, sales_order_id: 10 }); h.batches[0].status = status;
    if (status === 'consumed') h.inventory[1].quantity--;
    await h.reserve({ id: 21, sales_order_id: 11 }); assert.equal(h.batches.length, 2);
  }
});
test('manual adjustment cannot remove protected units or change the product stock pool', async () => {
  const h = harness(); h.manifests.set(10, [{ inventory_id: 1, qty: 1 }]); await h.reserve({ id: 20, sales_order_id: 10 });
  await assert.rejects(h.service.assertProductAdjustment({}, 1, { quantity: 0 }), /protected/);
  await assert.rejects(h.service.assertProductAdjustment({}, 1, { itemType: 'for_rent' }), /cannot change/);
  await assert.rejects(h.service.assertProductAdjustment({}, 1, { addingVariant: true }), /before adding variants/);
});
test('trusted Shop validator accepts the final available low-stock variant', async () => {
  const query = async sql => {
    if (sql.includes('COUNT(*)')) return [{ inventory_id: 1, total: 1 }];
    if (sql.includes('FROM inventory_variants')) return [{ id: 7, inventory_id: 1, quantity: 1, status: 'low', price_adjustment: 0 }];
    return [{ id: 1, item_name: 'Balloons', item_type: 'for_sale', status: 'available', quantity: 20, price: 10 }];
  };
  const context = vm.createContext({ module: { exports: {} }, require: name => name.includes('database/query')
    ? { dbQuery: query } : require('../src/utils/inventory/inventory-status') });
  vm.runInContext(fs.readFileSync('src/services/sales/trusted-sales-items.js', 'utf8'), context);
  const result = await context.module.exports.validateTrustedSalesItems([{ inventory_id: 1, variant_id: 7, qty: 1 }]);
  assert.equal(result.items[0].variant_id, 7); assert.equal(result.subtotal, 10);
});
