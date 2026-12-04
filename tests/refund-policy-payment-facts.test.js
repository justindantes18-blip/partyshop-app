const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const policy = require('../public/js/shared/payment-policy');
const { verifiedPaymentFacts, providerPaidAtSql } = require('../src/services/checkout/provider-payment-facts');

test('refund request window includes exactly 12 hours and excludes the following second', () => {
  const paidAt = '2026-11-08T00:00:00.000Z';
  assert.equal(policy.refundWindow({ paidAt, requestedAt: '2026-11-08T12:00:00.000Z' }).eligibility, 'within_window');
  assert.equal(policy.refundWindow({ paidAt, requestedAt: '2026-11-08T12:00:01.000Z' }).eligibility, 'outside_window');
  assert.equal(policy.refundWindow({ paidAt, requestedAt: '2026-11-08T12:00:00.001Z' }).eligibility, 'outside_window');
});
test('later staff review does not invalidate a timely request or imply approval', () => {
  const result = policy.refundWindow({ paidAt: '2026-11-08T00:00:00.000Z', requestedAt: '2026-11-08T11:00:00.000Z', reviewedAt: '2026-12-01T00:00:00.000Z' });
  assert.equal(result.eligibility, 'within_window');
  assert.equal(result.approved, undefined);
});
test('missing reliable payment time and protected exception reasons require review', () => {
  for (const paidAt of [null, '', 'invalid', '2026-11-08 00:00:00', '2026-02-30T00:00:00.000Z']) {
    assert.equal(policy.refundWindow({ paidAt, requestedAt: '2026-11-08T11:00:00.000Z' }).eligibility, 'manual_review');
  }
  for (const reason of ['duplicate_payment', 'payment_error', 'consumer_remedy']) {
    assert.equal(policy.refundWindow({ paidAt: '2026-11-01T00:00:00.000Z', requestedAt: '2026-11-08T11:00:00.000Z', reason }).eligibility, 'manual_review');
  }
});
test('installments have separate deadlines based on their completion time', () => {
  const requestedAt = '2026-11-08T12:00:01.000Z';
  assert.equal(policy.refundWindow({ paidAt: '2026-11-08T00:00:00.000Z', requestedAt }).eligibility, 'outside_window');
  assert.equal(policy.refundWindow({ paidAt: '2026-11-08T06:00:00.000Z', requestedAt }).eligibility, 'within_window');
});
test('provider facts retain actual method and completion time without guessing from creation time', () => {
  const paidAt = Date.parse('2026-11-08T00:00:00.000Z') / 1000;
  const facts = verifiedPaymentFacts({ attributes: { status: 'paid', source: { type: 'card' }, paid_at: paidAt, created_at: paidAt - 7200 } });
  assert.equal(facts.paymentMethod, 'card');
  assert.equal(facts.paidAt, '2026-11-08T00:00:00.000Z');
  assert.equal(providerPaidAtSql(facts.paidAt), '2026-11-08 00:00:00');
  assert.equal(verifiedPaymentFacts({ attributes: { status: 'paid', created_at: paidAt, source: { type: 'token' } } }).paidAt, null);
  assert.equal(verifiedPaymentFacts({ attributes: { status: 'paid', source: { type: 'token' } } }).paymentMethod, 'paymongo');
  assert.equal(verifiedPaymentFacts({ attributes: { status: 'pending', paid_at: paidAt } }).paidAt, null);
});

function balanceRouteHarness() {
  let handler, queries = 0, expiryCalls = 0;
  const context = vm.createContext({ module: { exports: {} }, process: { env: {} }, require: name => {
    if (name.includes('shared/payment-policy')) return policy;
    if (name === 'express') return { Router: () => ({ post(_path, _auth, action) { handler = action; } }) };
    if (name.includes('database/query')) return { dbQuery: async () => { queries++; return []; }, transactionQuery: async () => { queries++; return []; } };
    if (name.includes('rental-checkout-holds')) return { expireStaleRentalCheckoutHolds: async () => { expiryCalls++; }, consumeExpiredRentalCheckoutNotice: async () => false };
    if (name.includes('checkout-http-error')) return { checkoutAttemptHttpError: (res, error) => res.status(error.statusCode || 500).json({ code: error.code }) };
    if (name.endsWith('/paymongo-checkout')) return require('../src/services/checkout/paymongo-checkout');
    if (name.includes('logger')) return { logServerError() {} };
    return {};
  } });
  vm.runInContext(fs.readFileSync('src/routes/booking/booking-paymongo-checkout-routes.js', 'utf8'), context);
  context.module.exports.createBookingPayMongoCheckoutRoutes({});
  return { async submit(body) {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await handler({ authUser: { id: 7 }, body: { booking_id: 9, payment_type: 'remaining_balance', ...body } }, response);
    return { response, queries, expiryCalls };
  } };
}
test('remaining-balance endpoint rejects unchecked or obsolete consent before any DB/provider work', async () => {
  for (const body of [{}, { agreed_terms: false, consent_version: policy.version }, { agreed_terms: true, consent_version: 'checkout-conditions-v1' }]) {
    const { response, queries, expiryCalls } = await balanceRouteHarness().submit(body);
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, 'PAYMENT_CONSENT_REQUIRED');
    assert.equal(queries, 0); assert.equal(expiryCalls, 0);
  }
});
test('current balance consent still requires an owned existing booking', async () => {
  const { response, queries } = await balanceRouteHarness().submit({ agreed_terms: true, consent_version: policy.version });
  assert.equal(response.statusCode, 404);
  assert.equal(queries, 1);
});
