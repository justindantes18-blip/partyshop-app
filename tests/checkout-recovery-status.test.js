const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function harness(rows) {
  const reads = [], routes = [];
  const context = vm.createContext({ module: { exports: {} }, require: name => {
    if (name === 'express') return { Router: () => ({ get(path, ...handlers) { routes.push({ path, handler: handlers.at(-1) }); } }) };
    if (name.includes('database/query')) return { dbQuery: async (sql, params) => { reads.push({ sql, params }); return rows; } };
    if (name.includes('middleware/auth')) return { requireCustomer() {} };
    if (name.includes('logger')) return { logServerError() {} };
    return {};
  } });
  vm.runInContext(fs.readFileSync('src/routes/checkout/combined-checkout-status-routes.js', 'utf8'), context);
  context.module.exports.createCombinedCheckoutStatusRoutes({});
  const handler = routes.find(route => route.path.includes(':key')).handler;
  const response = { code: 200, headers: {}, set(key, value) { this.headers[key] = value; }, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } };
  return { reads, response, invoke: key => handler({ authUser: { id: 27 }, params: { key: key || 'checkout-test-key' } }, response) };
}
for (const status of ['prepared', 'awaiting_payment', 'provider_ambiguous', 'provider_manual_review', 'failed', 'expired', 'paid']) {
  test(`owned recovery status ${status} is read-only and only exposes a ready provider session`, async () => {
    const { invoke, reads, response } = harness([{ status, booking_id: 12, checkout_url: 'https://checkout.example/session', trusted_totals_json: '{"payment_required_now":500}' }]);
    await invoke();
    assert.equal(response.code, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.equal(response.data.already_paid, status === 'paid');
    assert.equal(Boolean(response.data.checkout_url), status === 'awaiting_payment');
    assert.equal(reads[0].params[0], 27);
    assert.match(reads[0].sql, /ca.customer_id = \? AND ca.attempt_key = \?/);
    assert.match(reads[0].sql.trim(), /^SELECT/);
  });
}
test('recorded payment wins over a stale attempt status or cancel navigation', async () => {
  const { invoke, response } = harness([{ status: 'awaiting_payment', sales_paid: 50, checkout_url: 'https://checkout.example/session' }]);
  await invoke();
  assert.equal(response.data.already_paid, true);
  assert.equal(response.data.checkout_url, null);
});
test('missing or other-customer attempt exposes no record; invalid keys never query', async () => {
  const { invoke, response, reads } = harness([]);
  await invoke(); assert.equal(response.code, 404);
  await invoke('bad'); assert.equal(response.code, 400); assert.equal(reads.length, 1);
});
