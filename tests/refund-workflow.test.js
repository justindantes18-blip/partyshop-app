const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
  const ledger = [{ id: 1, booking_id: 10, customer_id: 7, owner_id: 7, checkout_group_id: 30,
    paymongo_payment_id: 'pay_combined', amount: 60, method: 'card', payment_method: 'card' },
    { id: 2, sales_order_id: 20, customer_id: 7, owner_id: 7, checkout_group_id: 30,
      paymongo_payment_id: 'pay_combined', amount: 40, method: 'card', payment_method: 'card' }];
  const requests = [], allocations = [], adjustments = [], notifications = [], operations = [], calls = [];
  const providerByKey = new Map();
  let providerFailure = false, paidAt = new Date(Date.now() - 3600000).toISOString(), queue = Promise.resolve();
  const query = async (_connection, sql, p = []) => {
    calls.push({ sql, p });
    if (sql.includes('FROM transactions t LEFT JOIN bookings')) {
      if (sql.includes('WHERE t.id = ? AND COALESCE')) return Number(p[1]) === 7 ? [ledger.find(row => row.id === Number(p[0]))].filter(Boolean) : [];
      return ledger;
    }
    if (sql.includes('FROM refund_requests WHERE id = ?')) {
      const row = requests.find(row => row.id === Number(p[0])); return row ? [row] : [];
    }
    if (sql.includes('FROM bookings WHERE id = ?')) {
      return [{ id: Number(p[0]), cancellation_status: 'approved' }];
    }
    if (sql.startsWith('SELECT paymongo_payment_id')) {
      const row = requests.find(row => row.id === Number(p[0])); return row ? [row] : [];
    }
    if (sql.startsWith('SELECT * FROM refund_requests')) return requests.filter(row => row.id === Number(p[0]));
    if (sql.includes('SELECT id FROM refund_requests WHERE customer_id')) return requests.filter(row => row.customer_id === Number(p[0]) && ['pending_review','approved','processing','manual_review'].includes(row.status));
    if (sql.includes('SELECT a.transaction_id, a.amount')) return allocations.filter(a => p[0].includes(a.transaction_id) && a.refund_request_id !== p[1] && !['rejected','failed'].includes(requests.find(row => row.id === a.refund_request_id).status));
    if (sql.startsWith('INSERT INTO refund_requests')) {
      const [customer_id, source_transaction_id, booking_id, sales_order_id, checkout_group_id, paymongo_payment_id,
        request_kind, reason, amount_requested, payment_paid_at, eligibility_deadline_at, request_effective_at, provider] = p;
      const row = { id: requests.length + 1, customer_id, source_transaction_id, booking_id, sales_order_id, checkout_group_id, paymongo_payment_id,
        request_kind, reason, amount_requested, payment_paid_at, eligibility_deadline_at, request_effective_at, provider, status: 'pending_review' };
      requests.push(row); return { insertId: row.id };
    }
    if (sql.startsWith('INSERT INTO refund_request_allocations')) {
      for (const [refund_request_id, transaction_id, amount] of p[0]) allocations.push({ refund_request_id, transaction_id, amount });
      return { affectedRows: p[0].length };
    }
    if (sql.startsWith('DELETE FROM refund_request_allocations')) {
      for (let i = allocations.length - 1; i >= 0; i--) if (allocations[i].refund_request_id === p[0]) allocations.splice(i, 1);
      return {};
    }
    if (sql.includes('SET status = ?, amount_approved')) {
      Object.assign(requests.find(row => row.id === Number(p[4])), { status: p[0], amount_approved: p[1], reviewed_by: p[2], decision_reason: p[3] }); return {};
    }
    if (sql.includes("SET status = 'processing', provider_request_key")) {
      Object.assign(requests.find(row => row.id === Number(p[1])), { status: 'processing', provider_request_key: p[0], processing_started_at: new Date() }); return {};
    }
    if (sql.includes('SET status = ?, provider_refund_id')) {
      Object.assign(requests.find(row => row.id === Number(p[5])), { status: p[0], provider_refund_id: p[1], provider_status: p[2], refunded_at: p[3] }); return {};
    }
    if (sql.includes("SET status = 'manual_review'")) {
      const row = requests.find(row => row.id === Number(p[1]));
      if (['processing','manual_review'].includes(row.status)) row.status = 'manual_review'; return {};
    }
    if (sql.includes('FROM refund_request_allocations WHERE refund_request_id = ?')) return allocations.filter(a => a.refund_request_id === Number(p[0]));
    if (sql.includes('SELECT a.*, t.booking_id')) return allocations.filter(a => a.refund_request_id === Number(p[0])).map(a => ({ ...ledger.find(r => r.id === a.transaction_id), ...a }));
    if (sql.startsWith('INSERT INTO transactions')) { adjustments.push(p); return {}; }
    if (sql.startsWith('INSERT INTO admin_activity_logs')) return { insertId: 1 };
    throw new Error(`Unexpected refund query: ${sql}`);
  };
  const provider = {
    retrievePayment: async () => ({ paidAt, payment: { attributes: { amount: 10000, status: 'paid' } } }),
    createRefund: async row => {
      operations.push(row.provider_request_key);
      let refund = providerByKey.get(row.provider_request_key);
      if (!refund) {
        refund = { id: `ref_${row.id}`, attributes: { payment_id: row.paymongo_payment_id, amount: Math.round(row.amount_approved * 100), currency: 'PHP', status: 'processing' } };
        providerByKey.set(row.provider_request_key, refund);
      }
      if (providerFailure) throw new Error('network timeout after provider accepted request');
      return refund;
    },
    retrieveRefund: async id => [...providerByKey.values()].find(refund => refund.id === id)
  };
  const context = vm.createContext({ module: { exports: {} }, Date, require: name => {
    if (name === 'crypto') return require('node:crypto');
    if (name.includes('database/query')) return { transactionQuery: query, dbQuery: (sql, p) => query(null, sql, p) };
    if (name.includes('database/transaction')) return { withDbTransaction: work => {
      const result = queue.then(() => work({})); queue = result.catch(() => {}); return result;
    } };
    if (name.includes('shared/payment-policy')) return require('../public/js/shared/payment-policy');
    if (name.includes('provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
    if (name.includes('paymongo-refunds')) return provider;
    if (name.includes('notifications')) return { createNotification: async input => notifications.push(input) };
    if (name.includes('admin-activity')) return { recordAdminActivity: async () => ({ insertId: 1 }) };
    if (name.includes('payment-realtime')) return { queuePaymentRealtimeEventAfterCommit() {} };
    if (name.includes('sales-order-realtime')) return { queueSalesOrderRealtimeEventAfterCommit() {} };
    if (name.includes('realtime-events')) return { REALTIME_EVENTS: {} };
    throw new Error(name);
  } });
  vm.runInContext(fs.readFileSync('src/services/finance/refund-requests.js', 'utf8'), context);
  const service = context.module.exports;
  return { service, requests, ledger, allocations, adjustments, operations, notifications, providerByKey, calls,
    timeout: value => { providerFailure = value; }, paidAt: value => { paidAt = value; },
    request: (amount = 100, extra = {}) => service.requestRefund(7, { transaction_id: 1, amount_requested: amount, reason: 'Please cancel my order', ...extra }),
    approve: (id = 1, amount = 100, extra = {}) => service.decideRefund(id, 9, { decision: 'approve', amount_approved: amount, decision_reason: 'Reviewed customer request', ...extra }) };
}
test('combined charge request allocates once across both ledgers and duplicate submit reuses request', async () => {
  const h = harness(); await Promise.all([h.request(), h.request()]);
  assert.equal(h.requests.length, 1); assert.deepEqual(h.allocations.map(a => a.amount), [60,40]);
  assert.equal(h.operations.length, 0); assert.equal(h.requests[0].status, 'pending_review');
});
test('approval is separate from processing and supports a smaller amount', async () => {
  const h = harness(); await h.request(); await h.approve(1, 75);
  assert.equal(h.requests[0].status, 'approved'); assert.deepEqual(h.allocations.map(a => a.amount), [60,15]);
  assert.equal(h.operations.length, 0); assert.equal(h.adjustments.length, 0);
  await h.service.processRefund(1); assert.equal(h.requests[0].status, 'processing'); assert.equal(h.adjustments.length, 0);
});
test('confirmed provider refund writes negative adjustments once, preserving captured records', async () => {
  const h = harness(); await h.request(); await h.approve(); await h.service.processRefund(1);
  const refund = [...h.providerByKey.values()][0]; refund.attributes.status = 'succeeded'; refund.attributes.updated_at = Math.floor(Date.now() / 1000);
  await Promise.all([h.service.applyProviderRefund(1, refund), h.service.applyProviderRefund(1, refund)]);
  assert.equal(h.requests[0].status, 'completed'); assert.equal(h.adjustments.length, 2);
  assert.deepEqual(h.adjustments.map(row => row[5]), [-60,-40]); assert.deepEqual(h.ledger.map(row => row.amount), [60,40]);
  assert.equal(h.calls.some(call => /UPDATE inventory|UPDATE bookings|UPDATE sales_orders/.test(call.sql)), false);
});
test('provider timeout retains protected amount and retries use exactly the same key', async () => {
  const h = harness(); await h.request(); await h.approve(); h.timeout(true);
  await assert.rejects(h.service.processRefund(1), /needs reconciliation/);
  assert.equal(h.requests[0].status, 'manual_review'); h.timeout(false); await h.service.processRefund(1);
  assert.equal(h.providerByKey.size, 1); assert.equal(new Set(h.operations).size, 1);
});
test('ambiguous refund after retry window requires existing provider ID and never posts again', async () => {
  const h = harness(); await h.request(); await h.approve(); h.timeout(true);
  await assert.rejects(h.service.processRefund(1)); h.requests[0].processing_started_at = new Date(Date.now() - 25 * 3600000);
  h.timeout(false); await assert.rejects(h.service.processRefund(1)); assert.equal(h.operations.length, 1);
  await h.service.processRefund(1, 'ref_1'); assert.equal(h.requests[0].status, 'processing'); assert.equal(h.operations.length, 1);
});
test('refunds cannot exceed captured amounts, including previous completed allocations', async () => {
  const h = harness(); await assert.rejects(h.request(101), /exceeds/);
  await h.request(70); await h.approve(1, 70); await h.service.processRefund(1);
  const refund = [...h.providerByKey.values()][0]; refund.attributes.status = 'succeeded'; await h.service.applyProviderRefund(1, refund);
  await assert.rejects(h.request(31), /exceeds/); await h.request(30);
  assert.equal(h.allocations.reduce((n, a) => n + a.amount, 0), 100);
});
test('staff cannot process an unapproved request or approve a request twice', async () => {
  const h = harness(); await h.request(); await assert.rejects(h.service.processRefund(1), /Approve/);
  await h.approve(); await assert.rejects(h.approve(), /already been reviewed/); assert.equal(h.operations.length, 0);
});
test('outside-window and unknown payment times require explicit exception review', async () => {
  for (const time of [null, new Date(Date.now() - 13 * 3600000).toISOString()]) {
    const h = harness(); h.paidAt(time);
    await h.request(100, time ? { request_kind: 'consumer_remedy' } : {});
    await assert.rejects(h.approve(), /manual review/); await h.approve(1, 100, { exception_reviewed: true });
  }
});
test('customer cannot request against another customer payment', async () => {
  const h = harness(); await assert.rejects(h.service.requestRefund(8, {
    transaction_id: 1, amount_requested: 20, reason: 'Customer request'
  }), /Payment not found/); assert.equal(h.requests.length, 0);
});
test('mismatched provider amount or charge never completes a refund', async () => {
  const h = harness(); await h.request(); await h.approve(); await h.service.processRefund(1);
  for (const attributes of [{ amount: 9999, payment_id: 'pay_combined' }, { amount: 10000, payment_id: 'pay_other' }]) {
    await assert.rejects(h.service.applyProviderRefund(1, { id: 'ref_1', attributes: { ...attributes, status: 'succeeded' } }), /does not match/);
  }
  assert.equal(h.adjustments.length, 0);
});
test('rejecting a request does not cancel a booking, restock products, or call PayMongo', async () => {
  const h = harness(); await h.request(); await h.service.decideRefund(1, 9, { decision: 'reject', decision_reason: 'Reviewed and declined' });
  assert.equal(h.requests[0].status, 'rejected'); assert.equal(h.operations.length, 0);
  assert.equal(h.calls.some(call => /UPDATE inventory|UPDATE bookings|UPDATE sales_orders/.test(call.sql)), false);
});
test('refunding a capture excluded from revenue does not reduce ordinary revenue again', async () => {
  const h = harness(); h.ledger[0].source_type = 'paymongo_cancelled_booking_capture';
  await h.request(); await h.approve(); await h.service.processRefund(1);
  const refund = [...h.providerByKey.values()][0]; refund.attributes.status = 'succeeded';
  await h.service.applyProviderRefund(1, refund);
  assert.equal(h.adjustments[0][10], 'refund_cancelled_capture');
  const { isTrustedCollectedRecord } = require('../src/services/finance/trusted-collection-ledger');
  assert.equal(isTrustedCollectedRecord({ amount: -60, status: 'paid', payment_status: 'paid', source_type: h.adjustments[0][10] }), false);
});
test('a stale processing refund event cannot reverse a confirmed terminal failure', async () => {
  const h = harness(); await h.request(); await h.approve(); await h.service.processRefund(1);
  const refund = [...h.providerByKey.values()][0]; refund.attributes.status = 'failed';
  await h.service.applyProviderRefund(1, refund); refund.attributes.status = 'processing';
  await h.service.applyProviderRefund(1, refund);
  assert.equal(h.requests[0].status, 'failed'); assert.equal(h.adjustments.length, 0);
});
