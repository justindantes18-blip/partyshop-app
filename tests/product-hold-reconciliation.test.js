const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { checkoutSessionDisposition, paidCheckoutSessionFacts } = require('../src/services/booking/rental-checkout-holds');
function harness({ status = 'active', paid = false, lockedPaid = false, ambiguous = false, neverCreated = false } = {}) {
  const candidate = { id: 1, hold_id: 2, sales_order_id: 3, customer_id: 7, status: ambiguous ? 'provider_ambiguous' : 'prepared',
    paymongo_checkout_id: neverCreated || ambiguous ? null : 'cs_test', response_json: ambiguous ? '{"provider_creation":{}}' : '{}' };
  const effects = { released: 0, finalized: 0, recovered: 0, expired: 0, queries: [] };
  const context = vm.createContext({ module: { exports: {} }, require: name => {
    if (name.includes('database/query')) return { dbQuery: async sql => {
      effects.queries.push(sql); return sql.startsWith('SELECT ca.') ? [candidate] : [];
    }, transactionQuery: async (_connection, sql) => {
      effects.queries.push(sql); return sql.startsWith('SELECT * FROM checkout_attempts') ? [{ ...candidate, status: lockedPaid ? 'paid' : candidate.status }] : {};
    } };
    if (name.includes('database/transaction')) return { withDbTransaction: work => work({}) };
    if (name === './product-stock-holds') return { releaseAttemptProductHold: async () => { effects.released++; } };
    if (name.includes('paymongo-checkout')) return {
      retrievePayMongoCheckoutSession: async () => ({ id: 'cs_test', attributes: { status, payments: paid ? [{ id: 'pay_test', attributes: { status: 'paid', amount: 10000, source: { type: 'card' }, paid_at: 1700000000 } }] : [] } }),
      expirePayMongoCheckoutSession: async () => { effects.expired++; throw new Error('timeout'); }
    };
    if (name.includes('paymongo-creation-recovery')) return { recoverAmbiguousPayMongoCheckoutAttempt: async () => { effects.recovered++; } };
    if (name.includes('rental-checkout-holds')) return { checkoutSessionDisposition, paidCheckoutSessionFacts };
    throw new Error(name);
  } });
  vm.runInContext(fs.readFileSync('src/services/inventory/product-hold-reconciliation.js', 'utf8'), context);
  context.module.exports.configureProductHoldReconciliation({ finalizeSalesOrderPayment: async facts => {
    effects.finalized++; assert.equal(facts.paymentMethod, 'card'); assert.equal(facts.paidAmount, 100);
  } });
  return { effects, run: context.module.exports.reconcileProductHolds };
}
test('an expiry timeout followed by a still-active session never releases product stock', async () => {
  const h = harness(); await h.run(); assert.equal(h.effects.released, 0); assert.equal(h.effects.expired, 1);
});
test('confirmed provider expiry releases once; payment winning the row-lock race prevents release', async () => {
  for (const lockedPaid of [false,true]) {
    const h = harness({ status: 'expired', lockedPaid }); await h.run(); assert.equal(h.effects.released, lockedPaid ? 0 : 1);
  }
});
test('paid evidence takes priority over an expired session status and reconciles trusted payment facts', async () => {
  const h = harness({ status: 'expired', paid: true }); await h.run(); assert.equal(h.effects.finalized, 1); assert.equal(h.effects.released, 0);
});
test('unknown provider creation retains stock while attempting same-key recovery', async () => {
  const h = harness({ ambiguous: true }); await h.run(); assert.equal(h.effects.recovered, 1); assert.equal(h.effects.released, 0);
});
test('expired prepared checkout with no provider creation releases without provider expiry calls', async () => {
  const h = harness({ neverCreated: true }); await h.run(); assert.equal(h.effects.released, 1); assert.equal(h.effects.expired, 0);
});
