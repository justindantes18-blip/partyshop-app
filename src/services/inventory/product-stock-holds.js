const { dbQuery, transactionQuery } = require('../../database/query');
const { withDbTransaction } = require('../../database/transaction');
const { providerPaidAtSql } = require('../checkout/provider-payment-facts');

// Time alone never makes a provider-backed reservation available again.
const PROTECTED_SQL = "h.status NOT IN ('consumed', 'released', 'expired')";
const conflict = message => Object.assign(new Error(message), { statusCode: 409, code: 'PRODUCT_STOCK_RESERVED' });

async function lockPaymentAttempts(connection, { bookingId, salesOrderId, checkoutGroupId, checkoutSessionId, customerId } = {}) {
  await transactionQuery(connection, `SELECT id FROM checkout_attempts WHERE booking_id = ? OR sales_order_id = ?
    OR checkout_group_id = ? OR paymongo_checkout_id = ? OR customer_id = ? ORDER BY id FOR UPDATE`,
    [bookingId || null, salesOrderId || null, checkoutGroupId || null, checkoutSessionId || null, customerId || null]);
}

async function assertProductAdjustment(connection, inventoryId, { variantId = null, quantity, itemType, addingVariant = false } = {}) {
  const holds = await protectedProductLines(connection, [Number(inventoryId)]);
  if (holds.length && itemType && itemType !== 'for_sale') throw conflict('A reserved product cannot change inventory type until its checkout is resolved.');
  if (addingVariant && holds.some(row => !row.variant_id)) throw conflict('Resolve existing nonvariant product reservations before adding variants.');
  const reserved = holds.filter(row => Number(row.variant_id || 0) === Number(variantId || 0)).reduce((sum, row) => sum + Number(row.qty), 0);
  if (quantity !== undefined && Number(quantity) < reserved) throw conflict(`At least ${reserved} units are protected by unpaid checkouts.`);
}

function aggregateProductLines(lines) {
  const result = new Map();
  for (const row of lines) {
    const item = { inventory_id: Number(row.inventory_id), variant_id: Number(row.variant_id) || null, qty: Number(row.qty) };
    if (!Number.isSafeInteger(item.inventory_id) || item.inventory_id <= 0 ||
        (item.variant_id !== null && (!Number.isSafeInteger(item.variant_id) || item.variant_id <= 0)) ||
        !Number.isSafeInteger(item.qty) || item.qty <= 0) throw conflict('The stored product quantities need review.');
    const key = `${item.inventory_id}:${item.variant_id || 0}`;
    const current = result.get(key);
    if (current) current.qty += item.qty;
    else result.set(key, item);
    if (!Number.isSafeInteger(result.get(key).qty)) throw conflict('The stored product quantity is invalid.');
  }
  return [...result.values()].sort((a, b) => a.inventory_id - b.inventory_id || (a.variant_id || 0) - (b.variant_id || 0));
}

async function scopeForRecords(connection, scope) {
  if (Number(scope.checkout_group_id) > 0) {
    const groups = await transactionQuery(connection, 'SELECT booking_id, sales_order_id FROM checkout_groups WHERE id = ?', [scope.checkout_group_id]);
    if (groups[0]) return { ...scope, ...groups[0] };
  }
  return scope;
}

async function productLinesForScope(connection, input) {
  const scope = await scopeForRecords(connection, input);
  const lines = [];
  if (Number(scope.booking_id) > 0) {
    const bookingLines = await transactionQuery(connection,
      `SELECT bi.inventory_id, bi.qty, b.selected_variants FROM booking_items bi
       JOIN bookings b ON b.id = bi.booking_id JOIN inventory i ON i.id = bi.inventory_id
       WHERE b.id = ? ${input.includeConsumed ? '' : 'AND COALESCE(b.stock_deducted, 0) = 0'}
         AND LOWER(i.item_type) = 'for_sale'`, [scope.booking_id]);
    lines.push(...bookingLines.map(row => {
      let selections;
      try { selections = typeof row.selected_variants === 'string' ? JSON.parse(row.selected_variants || '{}') : row.selected_variants || {}; }
      catch { throw conflict('The stored product variant selection needs review.'); }
      const choices = Object.values(selections).filter(value => Number(value?.inventory_id) === Number(row.inventory_id));
      const variants = [...new Set(choices.map(value => Number(value.variant_id)).filter(Boolean))];
      if (variants.length > 1) throw conflict('Multiple variants for the same included product need staff review.');
      // This persisted customer selection is still untrusted here. The reserve
      // step verifies parent ownership and stock under locks before persisting
      // its authoritative variant ID in product_stock_hold_lines.
      return { inventory_id: row.inventory_id, qty: row.qty, variant_id: variants[0] || null };
    }));
  }
  if (Number(scope.sales_order_id) > 0) {
    lines.push(...await transactionQuery(connection,
      `SELECT si.inventory_id, si.variant_id, si.qty FROM sales_order_items si
       JOIN sales_orders so ON so.id = si.order_id JOIN inventory i ON i.id = si.inventory_id
       WHERE so.id = ? AND COALESCE(so.stock_deducted, 0) = 0 AND LOWER(i.item_type) = 'for_sale'`, [scope.sales_order_id]));
  }
  return { scope, lines: aggregateProductLines(lines) };
}

async function lockProductRows(connection, lines) {
  const ids = [...new Set(lines.map(line => line.inventory_id))].sort((a, b) => a - b);
  if (!ids.length) return { inventory: [], variants: [] };
  const inventory = await transactionQuery(connection,
    'SELECT id, item_name, item_type, status, quantity FROM inventory WHERE id IN (?) ORDER BY id ASC FOR UPDATE', [ids]);
  // Lock every variant of the selected parents: adding a nonvariant line must
  // not treat a variant-bearing parent as a second physical stock pool.
  const variants = await transactionQuery(connection,
    'SELECT id, inventory_id, quantity, status FROM inventory_variants WHERE inventory_id IN (?) ORDER BY id ASC FOR UPDATE', [ids]);
  return { inventory, variants };
}

async function protectedProductLines(connection, ids) {
  if (!ids.length) return [];
  const sql = `SELECT l.inventory_id, l.variant_id, l.qty, h.id AS hold_batch_id,
      h.checkout_attempt_id, h.booking_id, h.sales_order_id, h.checkout_group_id, h.status
    FROM product_stock_hold_lines l JOIN product_stock_hold_batches h ON h.id = l.hold_batch_id
    WHERE l.inventory_id IN (?) AND ${PROTECTED_SQL} ORDER BY h.id, l.id`;
  return connection ? transactionQuery(connection, `${sql} FOR UPDATE`, [ids]) : dbQuery(sql, [ids]);
}

function assertProductCapacity(lines, inventory, variants, protectedLines, ownBatchIds = []) {
  const own = new Set(ownBatchIds.map(Number));
  for (const line of lines) {
    const parent = inventory.find(row => Number(row.id) === line.inventory_id);
    const children = variants.filter(row => Number(row.inventory_id) === line.inventory_id);
    const variant = line.variant_id ? children.find(row => Number(row.id) === line.variant_id) : null;
    if (!parent || String(parent.item_type).toLowerCase() !== 'for_sale') throw conflict('A product is no longer available.');
    if ((!line.variant_id && children.length) || (line.variant_id && !variant)) {
      throw conflict(`Select a specific variant for ${parent.item_name}. Included booking products with variants need a Shop item selection.`);
    }
    const held = protectedLines.filter(row => !own.has(Number(row.hold_batch_id)) &&
      Number(row.inventory_id) === line.inventory_id && Number(row.variant_id || 0) === Number(line.variant_id || 0))
      .reduce((sum, row) => sum + Number(row.qty), 0);
    const available = Number((variant || parent).quantity) - held;
    if (!Number.isFinite(available) || available < line.qty) {
      throw conflict(`Only ${Math.max(0, available || 0)} ${parent.item_name} are available; other checkouts have reserved the remaining stock.`);
    }
  }
}

async function reserveAttemptProducts(connection, attempt) {
  const { scope, lines } = await productLinesForScope(connection, attempt);
  if (!lines.length) return;
  const { inventory, variants } = await lockProductRows(connection, lines);
  for (const line of lines) if (line.variant_id) {
    const variant = variants.find(row => Number(row.id) === line.variant_id && Number(row.inventory_id) === line.inventory_id);
    if (!variant || !['active','available','low'].includes(String(variant.status).toLowerCase())) {
      throw conflict('The selected product variant is unavailable. Review your selection.');
    }
  }
  const protectedLines = await protectedProductLines(connection, [...new Set(lines.map(line => line.inventory_id))]);
  const related = protectedLines.filter(row => (scope.booking_id && Number(row.booking_id) === Number(scope.booking_id)) ||
    (scope.sales_order_id && Number(row.sales_order_id) === Number(scope.sales_order_id)));
  if (related.some(row => Number(row.checkout_attempt_id) !== Number(attempt.id))) {
    throw conflict('This order already has a protected checkout. Resume that checkout before starting another payment.');
  }
  const batches = await transactionQuery(connection,
    'SELECT * FROM product_stock_hold_batches WHERE checkout_attempt_id = ? FOR UPDATE', [attempt.id]);
  const existing = batches[0];
  assertProductCapacity(lines, inventory, variants, protectedLines, existing ? [existing.id] : []);
  const nextStatus = attempt.status === 'awaiting_payment' ? 'awaiting_payment' :
    ['provider_ambiguous', 'provider_manual_review'].includes(attempt.status) ? 'provider_ambiguous' : 'held';
  if (existing) {
    const stored = await transactionQuery(connection,
      'SELECT inventory_id, variant_id, qty FROM product_stock_hold_lines WHERE hold_batch_id = ? ORDER BY inventory_id, variant_key', [existing.id]);
    if (JSON.stringify(aggregateProductLines(stored)) !== JSON.stringify(lines)) {
      throw conflict('The reserved product manifest changed. This checkout needs staff review.');
    }
    if (existing.status === 'consumed') throw conflict('The products for this checkout have already been paid.');
    await transactionQuery(connection,
      `UPDATE product_stock_hold_batches SET status = ?, expires_at = DATE_ADD(NOW(6), INTERVAL 30 MINUTE),
       resolved_at = NULL, release_reason = NULL WHERE id = ?`, [nextStatus, existing.id]);
  } else {
    const inserted = await transactionQuery(connection,
      `INSERT INTO product_stock_hold_batches
       (checkout_attempt_id, customer_id, booking_id, sales_order_id, checkout_group_id, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(NOW(6), INTERVAL 30 MINUTE))`,
      [attempt.id, attempt.customer_id, scope.booking_id || null, scope.sales_order_id || null, scope.checkout_group_id || null, nextStatus]);
    await transactionQuery(connection,
      'INSERT INTO product_stock_hold_lines (hold_batch_id, inventory_id, variant_id, qty) VALUES ?',
      [lines.map(line => [inserted.insertId, line.inventory_id, line.variant_id, line.qty])]);
  }
}

async function syncAttemptProductHold(connection, attemptId, status) {
  const rows = await transactionQuery(connection, 'SELECT * FROM checkout_attempts WHERE id = ? FOR UPDATE', [attemptId]);
  const attempt = rows[0];
  if (!attempt) throw conflict('The checkout attempt is unavailable.');
  if (['prepared', 'provider_ambiguous', 'provider_manual_review', 'awaiting_payment'].includes(status)) {
    await reserveAttemptProducts(connection, attempt);
  }
  if (status === 'failed') {
    // Before a provider request, failure is safe to release. Once a request
    // may have crossed the network, reconciliation owns the release decision.
    let response;
    try { response = JSON.parse(attempt.response_json || '{}'); } catch { response = { provider_creation: true }; }
    if (!attempt.paymongo_checkout_id && !response.provider_creation) {
      await releaseAttemptProductHold(connection, attempt.id, 'released', 'Preparation failed before provider creation');
    }
  }
}

async function releaseAttemptProductHold(connection, attemptId, status, reason) {
  const lines = await transactionQuery(connection,
    `SELECT l.inventory_id, l.variant_id, l.qty FROM product_stock_hold_lines l
     JOIN product_stock_hold_batches h ON h.id = l.hold_batch_id WHERE h.checkout_attempt_id = ?`, [attemptId]);
  await lockProductRows(connection, lines);
  await transactionQuery(connection,
    `UPDATE product_stock_hold_batches SET status = ?, resolved_at = NOW(6), release_reason = ?
     WHERE checkout_attempt_id = ? AND status NOT IN ('consumed', 'released', 'expired')`, [status, reason.slice(0, 180), attemptId]);
}

async function protectStockForPayment(connection, input) {
  const { scope, lines } = await productLinesForScope(connection, input);
  if (!lines.length) return;
  const { inventory, variants } = await lockProductRows(connection, lines);
  const holds = await protectedProductLines(connection, [...new Set(lines.map(line => line.inventory_id))]);
  const own = holds.filter(row => (scope.booking_id && Number(row.booking_id) === Number(scope.booking_id)) ||
    (scope.sales_order_id && Number(row.sales_order_id) === Number(scope.sales_order_id))).map(row => row.hold_batch_id);
  assertProductCapacity(lines, inventory, variants, holds, own);
}

async function completeProductHolds(connection, input, paidAt) {
  const scope = await scopeForRecords(connection, input);
  // Both halves of a combined capture must have consumed their stock before
  // its shared reservation stops protecting it. Everything commits together.
  await transactionQuery(connection,
    `UPDATE product_stock_hold_batches h
     LEFT JOIN bookings b ON b.id = h.booking_id LEFT JOIN sales_orders so ON so.id = h.sales_order_id
     SET h.status = 'consumed', h.paid_at = ?, h.resolved_at = NOW(6)
     WHERE (h.booking_id = ? OR h.sales_order_id = ?)
       AND (h.booking_id IS NULL OR b.stock_deducted = 1 OR NOT EXISTS (
         SELECT 1 FROM booking_items bi JOIN inventory i ON i.id = bi.inventory_id
         WHERE bi.booking_id = h.booking_id AND LOWER(i.item_type) = 'for_sale'))
       AND (h.sales_order_id IS NULL OR so.stock_deducted = 1)
       AND h.status NOT IN ('consumed', 'released', 'expired')`,
    [providerPaidAtSql(paidAt), scope.booking_id || null, scope.sales_order_id || null]);
}

async function markCapturedProductReview(connection, input, paidAt) {
  await transactionQuery(connection, `UPDATE product_stock_hold_batches SET status = 'captured_review', paid_at = ?,
    release_reason = 'Payment captured after cancellation; inventory was not consumed. Staff reconciliation is required.'
    WHERE (booking_id = ? OR sales_order_id = ?) AND status NOT IN ('consumed','released','expired')`,
    [providerPaidAtSql(paidAt), input.booking_id || null, input.sales_order_id || null]);
}

module.exports = { PROTECTED_SQL, aggregateProductLines, assertProductCapacity, assertProductAdjustment, lockPaymentAttempts, productLinesForScope,
  protectedProductLines, lockProductRows, reserveAttemptProducts, syncAttemptProductHold,
  releaseAttemptProductHold, protectStockForPayment, completeProductHolds, markCapturedProductReview };
