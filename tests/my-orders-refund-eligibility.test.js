const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Stub db.js before requiring route/service modules so sandbox tests never wait on mysql2 sockets
const dbPath = require.resolve(path.join(ROOT, 'db'));
const makeStubConn = () => ({
  beginTransaction: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
  commit: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
  rollback: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
  query: (sql, params, cb) => {
    const done = typeof params === 'function' ? params : cb;
    const rows = typeof sql === 'string' && /GET_LOCK/i.test(sql) ? [{ acquired: 1 }] : [];
    return typeof done === 'function' ? done(null, rows) : Promise.resolve([rows]);
  },
  execute: (sql, params, cb) => {
    const done = typeof params === 'function' ? params : cb;
    return typeof done === 'function' ? done(null, []) : Promise.resolve([[]]);
  },
  release() {}
});
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    getConnection: cb => (typeof cb === 'function' ? cb(null, makeStubConn()) : Promise.resolve(makeStubConn())),
    query: (sql, params, cb) => {
      const done = typeof params === 'function' ? params : cb;
      return typeof done === 'function' ? done(null, []) : Promise.resolve([[]]);
    },
    execute: (sql, params, cb) => {
      const done = typeof params === 'function' ? params : cb;
      return typeof done === 'function' ? done(null, []) : Promise.resolve([[]]);
    },
    end: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
    ready: Promise.resolve()
  }
};

const { orderRefundWindow } = require('../public/js/shared/payment-policy');
const {
  evaluateSalesOrderRefundEligibility,
  attachSalesOrderRefundEligibility,
  customerSalesOrderRoutes
} = require('../src/routes/sales/customer-sales-order-routes');

function loadRefundRequestServiceHarness(options = {}) {
  const nowMs = options.nowMs || Date.now();
  const state = {
    transactions: (options.transactions || []).map(t => ({ ...t })),
    requests: (options.requests || []).map(r => ({ ...r })),
    allocations: (options.allocations || []).map(a => ({ ...a })),
    notifications: []
  };

  const query = async (_connection, sql, params = []) => {
    if (sql.includes('FROM transactions t LEFT JOIN bookings')) {
      if (sql.includes('WHERE t.id = ? AND COALESCE(t.customer_id,b.customer_id,so.customer_id) = ?')) {
        const tx = state.transactions.find(r => Number(r.id) === Number(params[0]) && Number(r.owner_id ?? r.customer_id) === Number(params[1]));
        return tx ? [{ ...tx, owner_id: tx.owner_id ?? tx.customer_id }] : [];
      }
      if (sql.includes('WHERE t.sales_order_id = ?')) {
        return state.transactions.filter(r => Number(r.sales_order_id) === Number(params[0]) && ['paid', 'partial', 'success', 'completed'].includes(String(r.status || '').toLowerCase()) && Number(r.amount || r.amount_paid || 0) > 0 && r.payment_type !== 'refund_adjustment')
          .map(tx => ({ ...tx, owner_id: tx.owner_id ?? tx.customer_id }));
      }
      if (sql.includes('WHERE t.paymongo_payment_id = ?')) {
        return state.transactions.filter(r => r.paymongo_payment_id === params[0] && ['paid', 'partial', 'success', 'completed'].includes(String(r.status || '').toLowerCase()))
          .map(tx => ({ ...tx, owner_id: tx.owner_id ?? tx.customer_id }));
      }
      if (sql.includes('WHERE t.id = ?')) {
        return state.transactions.filter(r => Number(r.id) === Number(params[0]) && ['paid', 'partial', 'success', 'completed'].includes(String(r.status || '').toLowerCase()))
          .map(tx => ({ ...tx, owner_id: tx.owner_id ?? tx.customer_id }));
      }
      return [];
    }
    if (sql.includes('FROM refund_requests WHERE customer_id = ?') && sql.includes('completed') && sql.includes('rejected')) {
      const custId = Number(params[0]);
      const orderId = Number(params[1]);
      const txId = Number(params[2]);
      const cgId = params.length > 3 ? Number(params[3]) : null;
      return state.requests.filter(r =>
        Number(r.customer_id) === custId
        && ['pending_review', 'approved', 'processing', 'manual_review', 'completed', 'rejected'].includes(String(r.status || '').toLowerCase())
        && (Number(r.sales_order_id) === orderId || Number(r.source_transaction_id) === txId || (cgId && Number(r.checkout_group_id) === cgId))
      ).sort((a, b) => Number(b.id) - Number(a.id));
    }
    if (sql.includes('SELECT id FROM refund_requests WHERE customer_id = ?')) {
      return state.requests.filter(r =>
        Number(r.customer_id) === Number(params[0])
        && ['pending_review', 'approved', 'processing', 'manual_review'].includes(String(r.status || '').toLowerCase())
        && (Number(r.sales_order_id) === Number(params[1]) || Number(r.source_transaction_id) === Number(params[1]))
      );
    }
    if (sql.includes('SELECT a.transaction_id, a.amount FROM refund_request_allocations')) {
      return state.allocations.filter(a => {
        const req = state.requests.find(r => Number(r.id) === Number(a.refund_request_id));
        return params[0].includes(a.transaction_id) && !['rejected', 'failed'].includes(String(req?.status || '').toLowerCase());
      });
    }
    if (sql.startsWith('INSERT INTO refund_requests')) {
      const row = {
        id: state.requests.length + 1,
        customer_id: params[0],
        source_transaction_id: params[1],
        booking_id: params[2],
        sales_order_id: params[3],
        checkout_group_id: params[4],
        paymongo_payment_id: params[5],
        request_kind: params[6],
        reason: params[7],
        amount_requested: params[8],
        payment_paid_at: params[9],
        eligibility_deadline_at: params[10],
        request_effective_at: params[11],
        provider: params[12],
        status: 'pending_review'
      };
      state.requests.push(row);
      return { insertId: row.id };
    }
    if (sql.startsWith('INSERT INTO refund_request_allocations')) {
      for (const [refund_request_id, transaction_id, amount] of params[0]) {
        state.allocations.push({ refund_request_id, transaction_id, amount });
      }
      return { affectedRows: params[0].length };
    }
    return [];
  };

  class FixedDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }

  const fakeRequire = id => {
    if (id.endsWith('/query')) return { dbQuery: (sql, params) => query(null, sql, params), transactionQuery: query };
    if (id.endsWith('/transaction')) return { withDbTransaction: async work => work({}) };
    if (id.endsWith('/payment-policy')) return require('../public/js/shared/payment-policy');
    if (id.endsWith('/provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
    if (id.endsWith('/paymongo-refunds')) {
      return { retrievePayment: async () => options.verifiedPayment || null };
    }
    if (id.endsWith('/notifications')) return { createNotification: async entry => { state.notifications.push(entry); } };
    if (id.endsWith('/admin-activity')) return { recordAdminActivity: async () => {} };
    if (id.endsWith('/payment-realtime')) return { queuePaymentRealtimeEventAfterCommit: () => {} };
    if (id.endsWith('/sales-order-realtime')) return { queueSalesOrderRealtimeEventAfterCommit: () => {} };
    if (id.endsWith('/realtime-events')) return { REALTIME_EVENTS: { SALES_ORDER_UPDATED: 'sales_order.updated' } };
    return require(id);
  };

  const sandbox = { module: { exports: {} }, require: fakeRequire, Date: FixedDate, Promise, Number, String, Set, Math };
  vm.runInNewContext(read('src/services/finance/refund-requests.js'), sandbox);
  return { service: sandbox.module.exports, state };
}

function loadSalesOrdersFrontendHarness(options = {}) {
  const ctx = {
    PartyShopPaymentPolicy: require('../public/js/shared/payment-policy'),
    module: { exports: {} },
    escHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    formatPesoHtml: n => `₱${Number(n || 0).toFixed(2)}`,
    normalizeCustomerCart: arr => arr,
    positiveCartInteger: n => (Number.isInteger(Number(n)) && Number(n) > 0 ? Number(n) : 0),
    getCheckoutAuthenticatedCustomer: async () => ({ id: 25 }),
    getLoggedInCustomer: () => ({ id: 25 }),
    customerUnauthorizedHandled: false,
    handleCustomerUnauthorizedResponse: () => false,
    custNav: () => {},
    showCustomAlert: () => {},
    openCustomerSalesReceipt: async () => {},
    Number,
    String,
    Array,
    Object,
    Date,
    Math
  };
  const elements = {};
  ctx.document = {
    getElementById: id => elements[id] || null
  };
  vm.createContext(ctx);
  vm.runInContext(read('public/js/customer/features/sales-orders.js'), ctx);
  vm.runInContext('this.customerOrdersState = customerOrdersState;', ctx);
  ctx._elements = elements;
  return ctx;
}

function makeFakeDialogDom() {
  const makeNode = tag => ({
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    innerHTML: '',
    textContent: '',
    hidden: false,
    isConnected: true,
    disabled: false,
    elements: { namedItem: () => null },
    listeners: {},
    setAttribute() {},
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    remove() { this.isConnected = false; },
    showModal() {},
    close() { this.listeners.close?.(); },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  });
  return { makeNode };
}

function runExpressRoute(router, routePath, method, authUser, dbQueryStub) {
  // Helper to invoke /customer-sales-orders or /customer/refund-payments without a listening HTTP port
  return new Promise((resolve, reject) => {
    const layer = router.stack.find(l => l.route?.path === routePath && l.route.methods[method.toLowerCase()]);
    assert.ok(layer, `Expected route ${method.toUpperCase()} ${routePath}`);
    const req = { params: {}, query: {}, body: {}, headers: {}, authUser };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); }
    };
    const stack = layer.route.stack.map(s => s.handle);
    // Skip auth middleware (index 0) because route unit tests supply authUser directly
    const handler = stack[stack.length - 1];
    Promise.resolve(handler(req, res, reject)).catch(reject);
  });
}

test('1-3: Paid Shop Orders Respect Strict 12-Hour Eligibility Window (0-12h Eligible, Exact 12h Inclusive, >12h Expired)', () => {
  const paidAt = '2026-11-10T02:00:00.000Z';
  // Within 12h (e.g. 6 hours after payment)
  const w6h = orderRefundWindow({ paidAt, requestedAt: '2026-11-10T08:00:00.000Z', isPaid: true });
  assert.equal(w6h.eligible, true);
  assert.equal(w6h.status, 'eligible');

  // Boundary: exact 12 hours (12:00:00.000) inclusive
  const w12h = orderRefundWindow({ paidAt, requestedAt: '2026-11-10T14:00:00.000Z', isPaid: true });
  assert.equal(w12h.eligible, true);
  assert.equal(w12h.status, 'eligible');
  assert.equal(w12h.remainingMs, 0);

  // Just past 12 hours (12 hours + 1 second)
  const wExpired = orderRefundWindow({ paidAt, requestedAt: '2026-11-10T14:00:01.000Z', isPaid: true });
  assert.equal(wExpired.eligible, false);
  assert.equal(wExpired.status, 'expired');

  // Attached order eligibility reflects the same strict boundary
  const [eligibleOrder, boundaryOrder, expiredOrder] = attachSalesOrderRefundEligibility(
    [
      { id: 1, amount_paid: 500, payment_status: 'paid', paid_at: paidAt },
      { id: 2, amount_paid: 500, payment_status: 'paid', paid_at: '2026-11-10T02:00:00.000Z' },
      { id: 3, amount_paid: 500, payment_status: 'paid', paid_at: '2026-11-10T01:59:59.000Z' }
    ],
    [],
    [],
    '2026-11-10T14:00:00.000Z'
  );
  assert.equal(eligibleOrder.refund_eligibility.can_request_refund, true);
  assert.equal(boundaryOrder.refund_eligibility.can_request_refund, true);
  assert.equal(expiredOrder.refund_eligibility.can_request_refund, false);
  assert.equal(expiredOrder.refund_eligibility.is_expired, true);
});

test('4-5: Unpaid Orders and Historical Orders Paid Days/Weeks Ago Never Expose Refund Request', () => {
  const nowIso = '2026-11-12T10:00:00.000Z';
  const [unpaid, historical] = attachSalesOrderRefundEligibility(
    [
      { id: 10, amount_paid: 0, payment_status: 'unpaid', paid_at: null, created_at: nowIso },
      { id: 11, amount_paid: 1200, payment_status: 'paid', paid_at: '2026-10-25T10:00:00.000Z', created_at: '2026-10-25T09:50:00.000Z' }
    ],
    [],
    [],
    nowIso
  );
  assert.equal(unpaid.refund_eligibility.can_request_refund, false);
  assert.equal(unpaid.refund_eligibility.window_status, 'unpaid');
  assert.equal(historical.refund_eligibility.can_request_refund, false);
  assert.equal(historical.refund_eligibility.is_expired, true);

  const ui = loadSalesOrdersFrontendHarness();
  ui._elements['customer-orders-list'] = { innerHTML: '' };
  ui._elements['customer-orders-summary'] = { innerHTML: '' };
  ui._elements['customer-orders-count'] = { textContent: '' };
  ui.customerOrdersState.orders = [
    { ...unpaid, order_code: 'SO-UNPAID', status: 'pending', total_amount: 500 },
    { ...historical, order_code: 'SO-OLD', status: 'completed', total_amount: 1200 }
  ];
  ui.customerOrdersState.serverNow = nowIso;
  ui.renderCustomerOrders();

  const html = ui._elements['customer-orders-list'].innerHTML;
  assert.match(html, /View Receipt/);
  assert.doesNotMatch(html, />Refund Request</);
});

test('6-7: Existing Active, Approved, Completed, and Rejected Refunds Prevent Duplicates and Show View Refund Even After 12h', () => {
  const nowIso = '2026-11-12T10:00:00.000Z';
  const paidExpired = '2026-11-11T10:00:00.000Z';
  const paidFresh = '2026-11-12T08:00:00.000Z';

  const orders = attachSalesOrderRefundEligibility(
    [
      { id: 21, order_code: 'SO-21', amount_paid: 500, payment_status: 'paid', paid_at: paidExpired, status: 'completed', total_amount: 500 },
      { id: 22, order_code: 'SO-22', amount_paid: 500, payment_status: 'paid', paid_at: paidExpired, status: 'completed', total_amount: 500 },
      { id: 23, order_code: 'SO-23', amount_paid: 500, payment_status: 'paid', paid_at: paidFresh, status: 'completed', total_amount: 500 }
    ],
    [],
    [
      { id: 801, sales_order_id: 21, status: 'pending_review' },
      { id: 802, sales_order_id: 22, status: 'approved' },
      { id: 803, sales_order_id: 23, status: 'rejected' }
    ],
    nowIso
  );

  for (const ord of orders) {
    assert.equal(ord.refund_eligibility.can_request_refund, false);
    assert.equal(ord.refund_eligibility.has_existing_refund, true);
  }
  assert.equal(orders[0].refund_eligibility.existing_refund_label, 'Refund Pending Review');
  assert.equal(orders[1].refund_eligibility.existing_refund_label, 'Refund Approved');
  assert.equal(orders[2].refund_eligibility.existing_refund_label, 'Refund Rejected');

  const ui = loadSalesOrdersFrontendHarness();
  ui._elements['customer-orders-list'] = { innerHTML: '' };
  ui._elements['customer-orders-summary'] = { innerHTML: '' };
  ui._elements['customer-orders-count'] = { textContent: '' };
  ui.customerOrdersState.orders = orders;
  ui.customerOrdersState.serverNow = nowIso;
  ui.renderCustomerOrders();

  const html = ui._elements['customer-orders-list'].innerHTML;
  assert.equal((html.match(/View Refund/g) || []).length, 3);
  assert.doesNotMatch(html, /Refund Request/);
  assert.match(html, /Refund Pending Review/);
  assert.match(html, /Refund Approved/);
  assert.match(html, /Refund Rejected/);
});

test('8-10: Backend POST /api/customer/refunds Rejects Direct Expired, Unpaid, Duplicate, and Cross-Customer Sales Order Requests', async () => {
  const nowMs = Date.parse('2026-11-12T12:00:00.000Z');
  const h = loadRefundRequestServiceHarness({
    nowMs,
    transactions: [
      { id: 10, customer_id: 25, sales_order_id: 301, booking_id: null, status: 'paid', payment_status: 'paid', amount: 650, paid_at: new Date('2026-11-11T23:59:59.000Z') }, // 12h + 1s ago (expired)
      { id: 11, customer_id: 25, sales_order_id: 302, booking_id: null, status: 'unpaid', payment_status: 'unpaid', amount: 650, paid_at: null },
      { id: 12, customer_id: 25, sales_order_id: 303, booking_id: null, status: 'paid', payment_status: 'paid', amount: 650, paid_at: new Date('2026-11-12T06:00:00.000Z') }, // 6h ago (rejected previously)
      { id: 13, customer_id: 25, sales_order_id: 304, booking_id: null, status: 'paid', payment_status: 'paid', amount: 650, paid_at: new Date('2026-11-12T06:00:00.000Z') }, // 6h ago (completed previously)
      { id: 14, customer_id: 25, sales_order_id: 305, booking_id: null, status: 'paid', payment_status: 'paid', amount: 650, paid_at: new Date('2026-11-12T06:00:00.000Z') }, // 6h ago (valid fresh)
      { id: 15, customer_id: 99, sales_order_id: 306, booking_id: null, status: 'paid', payment_status: 'paid', amount: 650, paid_at: new Date('2026-11-12T06:00:00.000Z') }
    ],
    requests: [
      { id: 901, customer_id: 25, sales_order_id: 303, source_transaction_id: 12, status: 'rejected' },
      { id: 902, customer_id: 25, sales_order_id: 304, source_transaction_id: 13, status: 'completed' }
    ]
  });

  // Expired order fails EVEN when request_kind is duplicate_payment or payment_error
  await assert.rejects(
    () => h.service.requestRefund(25, { transaction_id: 10, request_kind: 'payment_error', amount_requested: 650, reason: 'Direct API bypass test after 12h' }),
    err => err.statusCode === 400 && err.message === 'The 12-hour period for requesting a refund has already expired.'
  );

  // Unpaid order fails cleanly
  await assert.rejects(
    () => h.service.requestRefund(25, { transaction_id: 11, request_kind: 'other', amount_requested: 650, reason: 'Direct API unpaid order test' }),
    err => err.statusCode === 400 && /after payment is successfully completed/i.test(err.message)
  );

  // Duplicate against rejected or completed sales order request fails with 409 (no second row created)
  await assert.rejects(
    () => h.service.requestRefund(25, { transaction_id: 12, request_kind: 'payment_error', amount_requested: 650, reason: 'Try second request after rejection' }),
    err => err.statusCode === 409 && err.code === 'REFUND_ALREADY_REJECTED'
  );
  await assert.rejects(
    () => h.service.requestRefund(25, { transaction_id: 13, request_kind: 'payment_error', amount_requested: 650, reason: 'Try second request after completion' }),
    err => err.statusCode === 409 && err.code === 'REFUND_ALREADY_COMPLETED'
  );

  // Another customer's payment returns 404 without leaking existence
  await assert.rejects(
    () => h.service.requestRefund(25, { transaction_id: 15, request_kind: 'other', amount_requested: 650, reason: 'Unauthorized access check' }),
    err => err.statusCode === 404
  );

  // Valid fresh Shop Order succeeds, then second submission reuses existing row instead of duplicating
  const initialCount = h.state.requests.length;
  const created = await h.service.requestRefund(25, {
    transaction_id: 14,
    request_kind: 'payment_error',
    amount_requested: 650,
    reason: 'Accidental duplicate order placement within 12 hours'
  });
  assert.equal(created.status, 'pending_review');
  assert.equal(h.state.requests.length, initialCount + 1);
  assert.equal(h.state.requests[h.state.requests.length - 1].payment_paid_at, '2026-11-12 06:00:00');
  assert.equal(h.state.requests[h.state.requests.length - 1].eligibility_deadline_at, '2026-11-12 18:00:00');

  const dupSubmit = await h.service.requestRefund(25, {
    transaction_id: 14,
    request_kind: 'payment_error',
    amount_requested: 650,
    reason: 'Accidental second click within 12 hours'
  });
  assert.equal(dupSubmit.already_requested, true);
  assert.equal(dupSubmit.id, created.id);
  assert.equal(h.state.requests.length, initialCount + 1);
});

test('11-12: UTC paid_at Timestamp Governs Eligibility (Never created_at or pickup_date), Plus Checkout Group Linking', () => {
  // Order created days ago on 2026-11-01, pickup scheduled weeks later, but paid_at JUST happened 2h ago in +08:00 / UTC
  const nowIso = '2026-11-12T10:00:00.000Z'; // 18:00 Asia/Manila
  const paid2hAgoInPht = '2026-11-12T16:00:00+08:00'; // 08:00:00.000Z (2h ago)
  const [delayedPaymentOrder, missingPaidAtOrder, groupLinkedRefundOrder] = attachSalesOrderRefundEligibility(
    [
      { id: 401, amount_paid: 500, payment_status: 'paid', created_at: '2026-11-01T08:00:00.000Z', pickup_date: '2026-11-25', paid_at: paid2hAgoInPht },
      { id: 402, amount_paid: 500, payment_status: 'paid', created_at: nowIso, paid_at: null },
      { id: 403, amount_paid: 500, payment_status: 'paid', paid_at: '2026-11-12T08:00:00.000Z', checkout_group_id: 777 }
    ],
    [{ id: 91, sales_order_id: 401, paid_at: paid2hAgoInPht }],
    [{ id: 601, sales_order_id: null, checkout_group_id: 777, status: 'processing' }],
    nowIso
  );

  // Order created days ago is still eligible because payment succeeded only 2h ago
  assert.equal(delayedPaymentOrder.refund_eligibility.can_request_refund, true);
  assert.equal(delayedPaymentOrder.refund_eligibility.paid_at, '2026-11-12T08:00:00.000Z');
  assert.equal(delayedPaymentOrder.refund_eligibility.deadline_at, '2026-11-12T20:00:00.000Z');

  // Missing paid_at never falls back to created_at
  assert.equal(missingPaidAtOrder.refund_eligibility.can_request_refund, false);
  assert.equal(missingPaidAtOrder.refund_eligibility.window_status, 'missing_paid_at');

  // Existing checkout-group refund prevents duplicate on grouped order
  assert.equal(groupLinkedRefundOrder.refund_eligibility.has_existing_refund, true);
  assert.equal(groupLinkedRefundOrder.refund_eligibility.can_request_refund, false);
});

test('13-14: Refund Requests Dialog Hides Expired & Duplicate Orders From Form While Preserving History + Confirmation', async () => {
  const { makeNode } = makeFakeDialogDom();
  const dialogs = [];
  const refundCtx = vm.createContext({
    Promise,
    Object,
    Number,
    String,
    Array,
    Set,
    Date,
    module: { exports: {} },
    PartyShopPaymentPolicy: require('../public/js/shared/payment-policy'),
    escHtml: v => String(v ?? ''),
    formatPesoHtml: n => `₱${Number(n || 0).toFixed(2)}`,
    fetch: async url => {
      if (url.includes('refund-payments')) {
        return {
          ok: true,
          json: async () => [
            { transaction_id: 1, sales_order_id: 701, order_code: 'SO-EXPIRED', receipt_no: 'OR-1', amount: 500, paid_at: '2026-11-10T00:00:00.000Z', refund_eligible: false, ineligible_reason: 'expired' },
            { transaction_id: 2, sales_order_id: 702, order_code: 'SO-HAS-REF', receipt_no: 'OR-2', amount: 800, paid_at: '2026-11-12T08:00:00.000Z', refund_eligible: false, existing_refund_id: 55, ineligible_reason: 'existing_refund' },
            { transaction_id: 3, sales_order_id: 703, order_code: 'SO-ELIGIBLE', receipt_no: 'OR-3', amount: 950, paid_at: '2026-11-12T08:00:00.000Z', eligibility_deadline_at: '2026-11-12T20:00:00.000Z', refund_eligible: true }
          ]
        };
      }
      return {
        ok: true,
        json: async () => [
          { id: 55, sales_order_id: 702, order_code: 'SO-HAS-REF', status: 'approved', claim_ready: true, amount_requested: 800, amount_approved: 800, reason: 'Wrong item', request_effective_at: '2026-11-12T08:30:00.000Z', payment_paid_at: '2026-11-12T08:00:00.000Z' }
        ]
      };
    },
    document: {
      activeElement: makeNode('button'),
      getElementById: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
      body: { append: d => dialogs.push(d) },
      createElement: () => {
        const d = makeNode('dialog');
        const contentBox = makeNode('div');
        const feedbackBox = makeNode('div');
        d.querySelector = sel => (sel === '[data-refund-content]' ? contentBox : sel === '[data-refund-feedback]' ? feedbackBox : null);
        d._contentBox = contentBox;
        return d;
      }
    }
  });
  vm.runInContext(read('public/js/customer/features/refunds.js'), refundCtx);

  // Opening toolbar "Refund Requests": historical request #55 + Claim Refund visible; ONLY order 703 appears in payment select
  await refundCtx.openCustomerRefundRequests();
  const toolbarHtml = dialogs[0]._contentBox.innerHTML;
  assert.match(toolbarHtml, /Request #55/);
  assert.match(toolbarHtml, /Claim Refund/);
  assert.match(toolbarHtml, /SO-ELIGIBLE/);
  assert.doesNotMatch(toolbarHtml, /SO-EXPIRED/);
  assert.match(toolbarHtml, /name="confirm_refund_request" required/);

  // Opening expired order 701 directly hides form and shows 12-hour expired message
  await refundCtx.openCustomerRefundRequests('order', 701);
  const expiredOrderHtml = dialogs[1]._contentBox.innerHTML;
  assert.doesNotMatch(expiredOrderHtml, /data-refund-form/);
  assert.match(expiredOrderHtml, /The 12-hour period for requesting a refund for this order has already expired\./);

  // Opening order 702 with existing refund highlights #55 and blocks duplicate form
  await refundCtx.openCustomerRefundRequests('order', 702);
  const duplicateOrderHtml = dialogs[2]._contentBox.innerHTML;
  assert.doesNotMatch(duplicateOrderHtml, /data-refund-form/);
  assert.match(duplicateOrderHtml, /Refund request #55 is already recorded for this order/);
});

test('15-16: My Orders Moves Refund Requests Into Toolbar and Style Rules Remain Theme-Safe, CSP-Safe, & Responsive', () => {
  const ui = loadSalesOrdersFrontendHarness();
  const pageHtml = ui.custOrders();

  // Header no longer contains Refund Requests button beside <h1>My Orders</h1>
  const headerBlock = pageHtml.match(/<div class="page-header customer-orders-header">[\s\S]*?<div class="customer-orders-summary"/)?.[0] || '';
  assert.match(headerBlock, /<h1>My Orders<\/h1>/);
  assert.doesNotMatch(headerBlock, /Refund Requests/);

  // Toolbar cleanly contains Refund Requests inside .customer-orders-toolbar-actions
  const toolbarBlock = pageHtml.match(/<div class="customer-orders-toolbar">[\s\S]*?<div id="customer-orders-count"/)?.[0] || '';
  assert.match(toolbarBlock, /customer-orders-toolbar-actions[\s\S]*openCustomerRefundRequests[\s\S]*Refund Requests/);

  // CSS rules present & responsive + theme-variable driven + zero inline style/onclick attributes
  const salesOrdersSrc = read('public/js/customer/features/sales-orders.js');
  const refundsSrc = read('public/js/customer/features/refunds.js');
  const css = read('public/css/style.css');
  assert.doesNotMatch(salesOrdersSrc + refundsSrc, /<[^>]+\s(?:on\w+|style)\s*=/i);
  assert.match(css, /#view-customer \.customer-orders-toolbar-actions\s*\{/);
  assert.match(css, /\.customer-order-refund-tag\s*\{/);
  assert.match(css, /\.refund-confirm-check\s*\{/);
  assert.match(css, /@media[\s\S]*#view-customer \.customer-orders-toolbar-actions\s*\{/);

  // Route exports wire /customer-sales-orders and /customer/refund-payments cleanly
  assert.ok(customerSalesOrderRoutes.stack.some(l => l.route?.path === '/customer-sales-orders' && l.route.methods.get));
  const { refundRoutes } = require('../src/routes/checkout/refund-routes');
  assert.ok(refundRoutes.stack.some(l => l.route?.path === '/customer/refund-payments' && l.route.methods.get));
});
