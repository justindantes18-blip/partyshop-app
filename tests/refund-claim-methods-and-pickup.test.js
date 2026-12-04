const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Pre-stub db.js so route factory tests never open a live mysql2 connection pool inside sandbox
const dbPath = require.resolve(path.join(ROOT, 'db'));
const makeMockConn = () => ({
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
    getConnection: cb => (typeof cb === 'function' ? cb(null, makeMockConn()) : Promise.resolve(makeMockConn())),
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

function createRefundClaimHarness(options = {}) {
  const storageDir = options.storageDir || fs.mkdtempSync(path.join(os.tmpdir(), 'partyshop-refund-claim-'));
  const prevStorage = process.env.REFUND_CHAT_STORAGE_DIR;
  process.env.REFUND_CHAT_STORAGE_DIR = storageDir;

  const state = {
    schemaMissingOnTransfers: Boolean(options.schemaMissingOnTransfers),
    requests: options.requests ? options.requests.map(r => ({ ...r })) : [{
      id: 501,
      customer_id: 25,
      booking_id: 901,
      sales_order_id: null,
      checkout_group_id: null,
      source_transaction_id: 101,
      request_kind: 'voluntary_cancellation',
      reason: 'Customer cancelled within 12 hours',
      amount_requested: 2500,
      amount_approved: 2500,
      status: 'approved',
      provider: 'paymongo',
      provider_refund_id: null,
      provider_status: null,
      claim_method: null,
      claim_method_selected_at: null,
      claim_method_selected_by: null,
      claim_method_updated_by: null,
      claim_method_updated_at: null,
      payment_paid_at: new Date(Date.now() - 3 * 3600000),
      eligibility_deadline_at: new Date(Date.now() + 9 * 3600000),
      request_effective_at: new Date(Date.now() - 1800000),
      requested_at: new Date(Date.now() - 1800000),
      reviewed_by: 2,
      reviewed_at: new Date(Date.now() - 600000),
      decision_reason: 'Approved within 12h policy'
    }],
    bookings: options.bookings ? options.bookings.map(b => ({ ...b })) : [{
      id: 901,
      booking_code: 'BK-2026-901',
      customer_id: 25,
      status: 'cancelled',
      cancellation_status: 'approved',
      event_date: '2026-12-20'
    }],
    salesOrders: options.salesOrders ? options.salesOrders.map(s => ({ ...s })) : [],
    transactions: options.transactions ? options.transactions.map(t => ({ ...t })) : [{
      id: 101,
      booking_id: 901,
      sales_order_id: null,
      customer_id: 25,
      amount: 2500,
      amount_paid: 2500,
      status: 'paid',
      payment_status: 'paid',
      payment_type: 'full_payment',
      method: 'paymongo',
      payment_method: 'gcash',
      source_type: 'paymongo_booking',
      paid_at: new Date(Date.now() - 3 * 3600000),
      transaction_date: new Date(Date.now() - 3 * 3600000),
      paymongo_payment_id: 'pay_test_501'
    }],
    allocations: options.allocations ? options.allocations.map(a => ({ ...a })) : [{
      id: 1,
      refund_request_id: 501,
      transaction_id: 101,
      amount: 2500
    }],
    cashClaims: options.cashClaims ? options.cashClaims.map(c => ({ ...c })) : [],
    onlineTransfers: options.onlineTransfers ? options.onlineTransfers.map(o => ({ ...o })) : [],
    messages: options.messages ? options.messages.map(m => ({ ...m })) : [],
    activityLogs: [],
    notifications: [],
    sqlLog: []
  };

  let nextOnlineId = 10;
  let nextCashId = 20;
  let nextTxnId = 200;
  let queue = Promise.resolve();

  const query = async (_conn, sql, p = []) => {
    state.sqlLog.push(sql);

    if (sql.includes('INSERT INTO admin_activity_logs')) {
      state.activityLogs.push({
        admin_id: p[0],
        admin_name: p[1],
        action_type: p[2],
        module: p[3],
        target_id: p[4],
        target_name: p[5],
        details: p[6]
      });
      return { insertId: state.activityLogs.length, affectedRows: 1 };
    }

    if (sql.includes('FROM refund_online_transfers')) {
      if (state.schemaMissingOnTransfers) {
        const err = new Error("Table 'partyshop_db.refund_online_transfers' doesn't exist");
        err.code = 'ER_NO_SUCH_TABLE';
        err.errno = 1146;
        throw err;
      }
      if (sql.includes('transfer_reference = ? AND refund_request_id <> ?')) {
        return state.onlineTransfers.filter(o => o.transfer_reference === p[0] && o.refund_request_id !== Number(p[1]));
      }
      if (sql.includes('proof_attachment_key IS NOT NULL')) {
        return state.onlineTransfers.filter(o => o.refund_request_id === Number(p[0]) && o.proof_attachment_key);
      }
      return state.onlineTransfers.filter(o => o.refund_request_id === Number(p[0])).map(o => ({ ...o }));
    }

    if (sql.includes('INSERT INTO refund_online_transfers')) {
      if (state.schemaMissingOnTransfers) {
        const err = new Error("Table 'partyshop_db.refund_online_transfers' doesn't exist");
        err.code = 'ER_NO_SUCH_TABLE';
        err.errno = 1146;
        throw err;
      }
      const row = {
        id: ++nextOnlineId,
        refund_request_id: Number(p[0]),
        agreed_channel: p[1],
        transfer_reference: p[2],
        amount_transferred: Number(p[3]),
        transfer_status: p[4],
        proof_attachment_key: p[5],
        proof_attachment_mime: p[6],
        proof_attachment_size: p[7],
        proof_attachment_name: p[8],
        receipt_reference: p[9],
        notes: p[10],
        recorded_by: p[11],
        recorded_at: new Date(),
        verification_confirmed: p[12] ?? 0,
        verification_confirmed_by: p[13] ?? null,
        verification_confirmed_at: p[14] ?? null,
        finalized_by: null,
        finalized_at: null
      };
      state.onlineTransfers.push(row);
      return { insertId: row.id, affectedRows: 1 };
    }

    if (sql.includes('UPDATE refund_online_transfers') && sql.includes('finalized_by = ?')) {
      const row = state.onlineTransfers.find(o => o.refund_request_id === Number(p[1]));
      if (row) {
        Object.assign(row, {
          finalized_by: p[0],
          finalized_at: new Date()
        });
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_online_transfers') && sql.includes("transfer_status = 'verified'") && sql.includes('verification_confirmed = 1')) {
      const row = state.onlineTransfers.find(o => o.refund_request_id === Number(p[6]));
      if (row) {
        Object.assign(row, {
          transfer_status: 'verified',
          proof_attachment_key: p[0],
          proof_attachment_mime: p[1],
          proof_attachment_size: p[2],
          proof_attachment_name: p[3],
          verification_confirmed: 1,
          verification_confirmed_by: p[4],
          verification_confirmed_at: new Date(),
          notes: p[5]
        });
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_online_transfers')) {
      const row = state.onlineTransfers.find(o => o.refund_request_id === Number(p[11]));
      if (row) {
        Object.assign(row, {
          agreed_channel: p[0],
          transfer_reference: p[1],
          amount_transferred: Number(p[2]),
          transfer_status: p[3],
          proof_attachment_key: p[4],
          proof_attachment_mime: p[5],
          proof_attachment_size: p[6],
          proof_attachment_name: p[7],
          receipt_reference: p[8],
          notes: p[9],
          recorded_by: p[10],
          recorded_at: new Date(),
          verification_confirmed: 0,
          verification_confirmed_by: null,
          verification_confirmed_at: null
        });
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_requests') && sql.includes('SET claim_method = ?')) {
      if (state.schemaMissingOnTransfers) {
        const err = new Error("Unknown column 'claim_method' in 'field list'");
        err.code = 'ER_BAD_FIELD_ERROR';
        err.errno = 1054;
        throw err;
      }
      const row = state.requests.find(r => r.id === Number(p[3]));
      if (row) {
        row.claim_method = p[0];
        row.claim_method_selected_at = row.claim_method_selected_at || new Date();
        row.claim_method_selected_by = row.claim_method_selected_by || p[1];
        row.claim_method_updated_by = p[2];
        row.claim_method_updated_at = new Date();
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_requests') && sql.includes("SET provider = 'online_manual'")) {
      const row = state.requests.find(r => r.id === Number(p[1]) && r.status === 'approved');
      if (row) {
        row.provider = 'online_manual';
        row.provider_status = p[0];
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_requests') && sql.includes("SET status = 'completed'") && sql.includes("provider = 'online_manual'")) {
      const row = state.requests.find(r => r.id === Number(p[0]));
      if (row) {
        row.status = 'completed';
        row.provider = 'online_manual';
        row.provider_status = 'online_transferred';
        row.refunded_at = new Date();
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_requests') && sql.includes("SET status = 'completed'") && sql.includes("provider = 'in_person_cash'")) {
      const row = state.requests.find(r => r.id === Number(p[0]));
      if (row) {
        row.status = 'completed';
        row.provider = 'in_person_cash';
        row.provider_status = 'cash_claimed';
        row.refunded_at = new Date();
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('UPDATE refund_requests SET status = ?, amount_approved = ?, reviewed_by = ?')) {
      const row = state.requests.find(r => r.id === Number(p[4]));
      if (row) {
        row.status = p[0];
        row.amount_approved = p[1];
        row.reviewed_by = p[2];
        row.reviewed_at = new Date();
        row.decision_reason = p[3];
      }
      return { affectedRows: row ? 1 : 0 };
    }

    if (sql.includes('FROM refund_requests r') && sql.includes('WHERE r.id = ?')) {
      if (sql.includes('r.claim_method') && state.schemaMissingOnTransfers) {
        const err = new Error("Unknown column 'r.claim_method' in 'field list'");
        err.code = 'ER_BAD_FIELD_ERROR';
        err.errno = 1054;
        throw err;
      }
      const reqRow = state.requests.find(r => r.id === Number(p[0]));
      if (!reqRow) return [];
      const booking = state.bookings.find(b => b.id === reqRow.booking_id) || {};
      const cash = state.cashClaims.find(c => c.refund_request_id === reqRow.id) || {};
      const ot = state.onlineTransfers.find(o => o.refund_request_id === reqRow.id) || {};
      return [{
        ...reqRow,
        cancellation_status: booking.cancellation_status || null,
        booking_code: booking.booking_code || null,
        cash_claim_id: cash.id || null,
        transfer_status: ot.transfer_status || null,
        agreed_channel: ot.agreed_channel || null,
        transfer_reference: ot.transfer_reference || null,
        receipt_reference: ot.receipt_reference || null,
        amount_transferred: ot.amount_transferred ?? null,
        verification_confirmed: ot.verification_confirmed ?? null,
        verification_confirmed_by: ot.verification_confirmed_by ?? null,
        verification_confirmed_at: ot.verification_confirmed_at ?? null,
        proof_attachment_key: ot.proof_attachment_key || null,
        proof_attachment_name: ot.proof_attachment_name || null,
        transfer_notes: ot.notes || null
      }];
    }

    if (/FROM refund_requests\s+WHERE id = \?/i.test(sql)) {
      const row = state.requests.find(r => r.id === Number(p[0]));
      return row ? [{ ...row }] : [];
    }

    if (sql.includes('FROM bookings WHERE id = ?')) {
      const row = state.bookings.find(b => b.id === Number(p[0]));
      return row ? [{ ...row }] : [];
    }

    if (sql.includes('FROM refund_cash_claims WHERE refund_request_id = ?')) {
      return state.cashClaims.filter(c => c.refund_request_id === Number(p[0])).map(c => ({ ...c }));
    }

    if (sql.includes('FROM refund_cash_claims WHERE acknowledgment_reference = ? OR cash_receipt_reference = ?')) {
      return state.cashClaims.filter(c => c.acknowledgment_reference === p[0] || c.cash_receipt_reference === p[1]);
    }

    if (sql.includes('INSERT INTO refund_cash_claims')) {
      const claim = {
        id: ++nextCashId,
        refund_request_id: p[0],
        claimant_name: p[1],
        id_type_checked: p[2],
        identity_verified_by: p[3],
        acknowledgment_reference: p[4],
        cash_receipt_reference: p[5],
        amount_released: p[6],
        released_by: p[7],
        notes: p[8]
      };
      state.cashClaims.push(claim);
      return { insertId: claim.id, affectedRows: 1 };
    }

    if (sql.includes('FROM refund_request_allocations a') && sql.includes('JOIN refund_requests r')) {
      const txnIds = Array.isArray(p[0]) ? p[0].map(Number) : [Number(p[0])];
      const excludeId = Number(p[1]);
      return state.allocations
        .filter(a => txnIds.includes(a.transaction_id) && a.refund_request_id !== excludeId)
        .filter(a => state.requests.some(r => r.id === a.refund_request_id && r.status === 'completed'))
        .map(a => ({ transaction_id: a.transaction_id, total_refunded: a.amount }));
    }

    if (sql.includes('FROM refund_request_allocations a') && sql.includes('JOIN transactions t')) {
      return state.allocations
        .filter(a => a.refund_request_id === Number(p[0]))
        .map(a => {
          const t = state.transactions.find(tx => tx.id === a.transaction_id) || {};
          return {
            ...a,
            booking_id: t.booking_id,
            sales_order_id: t.sales_order_id,
            method: t.method,
            payment_method: t.payment_method,
            source_type: t.source_type,
            txn_status: t.status,
            txn_payment_status: t.payment_status,
            txn_amount: t.amount,
            txn_amount_paid: t.amount_paid
          };
        });
    }

    if (sql.includes('FROM refund_request_allocations WHERE refund_request_id = ?')) {
      return state.allocations.filter(a => a.refund_request_id === Number(p[0])).map(a => ({ ...a }));
    }

    if (sql.includes('DELETE FROM refund_request_allocations WHERE refund_request_id = ?')) {
      state.allocations = state.allocations.filter(a => a.refund_request_id !== Number(p[0]));
      return { affectedRows: 1 };
    }

    if (sql.includes('INSERT INTO refund_request_allocations')) {
      state.allocations.push({ id: state.allocations.length + 1, refund_request_id: p[0], transaction_id: p[1], amount: p[2] });
      return { affectedRows: 1 };
    }

    if (sql.includes('FROM refund_request_allocations a') && sql.includes('WHERE a.transaction_id IN')) {
      return [];
    }

    if (sql.includes('INSERT INTO transactions')) {
      const txn = {
        id: ++nextTxnId,
        booking_id: p[0],
        sales_order_id: p[1],
        customer_id: p[2],
        receipt_no: p[3],
        payment_type: 'refund_adjustment',
        total_amount: p[4],
        amount: p[5],
        amount_paid: p[6],
        method: p[7],
        payment_method: p[8],
        source_type: p[9],
        source_label: p[10]
      };
      state.transactions.push(txn);
      return { insertId: txn.id, affectedRows: 1 };
    }

    if (sql.includes('FROM transactions t') && (sql.includes('t.booking_id = ?') || sql.includes('t.id = ?'))) {
      return state.transactions.filter(t => t.payment_type !== 'refund_adjustment').map(t => ({ ...t }));
    }

    if (sql.includes('FROM refund_messages')) {
      if (sql.includes('WHERE id = ? AND refund_request_id = ?')) {
        return state.messages
          .filter(m => Number(m.id) === Number(p[0]) && Number(m.refund_request_id) === Number(p[1]))
          .map(m => ({ ...m }));
      }
      return state.messages
        .filter(m => Number(m.refund_request_id) === Number(p[0]))
        .sort((a, b) => Number(b.id) - Number(a.id))
        .map(m => ({ ...m }));
    }

    throw new Error(`Unexpected SQL in claim harness: ${sql}`);
  };

  const modules = [
    'src/database/query.js',
    'src/database/transaction.js',
    'src/services/notifications/notifications.js',
    'src/services/admin/admin-activity.js',
    'src/services/finance/refund-requests.js',
    'src/services/finance/refund-conversation.js',
    'src/services/finance/refund-claim-methods.js'
  ].map(rel => path.join(ROOT, rel));

  const savedCache = new Map();
  for (const modPath of modules) {
    savedCache.set(modPath, require.cache[modPath]);
    delete require.cache[modPath];
  }

  require.cache[path.join(ROOT, 'src/database/query.js')] = {
    exports: {
      dbQuery: (sql, p) => query(null, sql, p),
      transactionQuery: query
    }
  };
  require.cache[path.join(ROOT, 'src/database/transaction.js')] = {
    exports: {
      withDbTransaction: work => {
        const result = queue.then(() => work({ __tx: true }));
        queue = result.catch(() => {});
        return result;
      },
      runAfterTransactionCommit: (_connection, work) => {
        if (typeof work === 'function') {
          Promise.resolve().then(() => work()).catch(() => {});
        }
      }
    }
  };
  require.cache[path.join(ROOT, 'src/services/notifications/notifications.js')] = {
    exports: {
      createNotification: async n => {
        state.notifications.push(n);
        return { insertId: state.notifications.length };
      }
    }
  };

  const adminActivity = require('../src/services/admin/admin-activity');
  const refundRequests = require('../src/services/finance/refund-requests');
  const refundConversation = require('../src/services/finance/refund-conversation');
  const claimMethods = require('../src/services/finance/refund-claim-methods');

  const cleanup = () => {
    for (const modPath of modules) {
      if (savedCache.get(modPath)) require.cache[modPath] = savedCache.get(modPath);
      else delete require.cache[modPath];
    }
    if (prevStorage === undefined) delete process.env.REFUND_CHAT_STORAGE_DIR;
    else process.env.REFUND_CHAT_STORAGE_DIR = prevStorage;
    if (!options.storageDir) fs.rmSync(storageDir, { recursive: true, force: true });
  };

  return { state, storageDir, adminActivity, refundRequests, refundConversation, claimMethods, cleanup };
}

const VALID_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
  Buffer.from('fake-png-body')
]);

test('Claim Method Selection, Mutex Enforcement, and Schema-Missing Guard', async () => {
  const h = createRefundClaimHarness();
  try {
    // Unauthorized / wrong customer gets 404 (no existence leak)
    await assert.rejects(
      () => h.claimMethods.selectCustomerClaimMethod(501, { id: 99, full_name: 'Other' }, { claim_method: 'online_manual' }),
      err => err.statusCode === 404
    );

    // Unapproved booking cancellation blocks method selection
    h.state.bookings[0].cancellation_status = 'pending';
    await assert.rejects(
      () => h.claimMethods.selectCustomerClaimMethod(501, { id: 25, full_name: 'Ana Cruz' }, { claim_method: 'in_person_cash' }),
      err => err.statusCode === 409 && /cancellation must be approved/i.test(err.message)
    );
    h.state.bookings[0].cancellation_status = 'approved';

    // Customer selects Online Refund (Manual Transfer)
    const selected = await h.claimMethods.selectCustomerClaimMethod(
      501,
      { id: 25, full_name: 'Ana Cruz' },
      { claim_method: 'online_manual' }
    );
    assert.equal(selected.claim_method, 'online_manual');
    assert.equal(selected.state_label, 'Online Refund — Processing');
    assert.equal(h.state.requests[0].claim_method, 'online_manual');

    // Customer cannot silently switch directly to in_person_cash once chosen
    await assert.rejects(
      () => h.claimMethods.selectCustomerClaimMethod(501, { id: 25, full_name: 'Ana Cruz' }, { claim_method: 'in_person_cash' }),
      err => err.statusCode === 409 && /already set/i.test(err.message)
    );

    // Mutex: cash release cannot run while claim_method is online_manual
    await assert.rejects(
      () => h.refundRequests.claimCashRefund(501, { id: 2, name: 'Owner', role: 'owner' }, {
        claimant_name: 'Ana Cruz',
        id_type_checked: 'Passport',
        id_verified: true,
        acknowledgment_signed: true,
        cash_handed_over: true,
        acknowledgment_reference: 'ACK-MUTEX-501',
        cash_receipt_reference: 'CSH-MUTEX-501'
      }),
      err => err.statusCode === 409 && /Online Refund \(Manual Transfer\)/i.test(err.message)
    );

    // Controlled staff override requires reason & succeeds BEFORE online payout starts
    await assert.rejects(
      () => h.claimMethods.changeAdminClaimMethod(501, { id: 2, name: 'Owner', role: 'owner' }, { claim_method: 'in_person_cash', reason: 'no' }),
      err => err.statusCode === 400
    );
    const switched = await h.claimMethods.changeAdminClaimMethod(
      501,
      { id: 2, name: 'Owner', role: 'owner' },
      { claim_method: 'in_person_cash', reason: 'Customer prefers walk-in claim' }
    );
    assert.equal(switched.claim_method, 'in_person_cash');
    assert.equal(switched.state_label, 'Ready for In-Person Claim');

    // Recording online transfer is blocked when method is in_person_cash
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(501, { id: 2, name: 'Owner', role: 'owner' }, {
        agreed_channel: 'Customer e-wallet',
        transfer_reference: 'TXN-9901',
        amount_transferred: 2500
      }),
      err => err.statusCode === 409 && /Online Refund \(Manual Transfer\)/i.test(err.message)
    );

    // Missing schema returns clear 503 REFUND_SERVICE_UNAVAILABLE without leaking SQL or migration filenames
    h.state.schemaMissingOnTransfers = true;
    await assert.rejects(
      () => h.claimMethods.selectCustomerClaimMethod(501, { id: 25, full_name: 'Ana Cruz' }, { claim_method: 'online_manual' }),
      err => err.statusCode === 503
        && err.code === 'REFUND_SERVICE_UNAVAILABLE'
        && !/\.sql|20261112|refund_online_transfers|refund_requests|unknown column/i.test(err.message)
    );
  } finally {
    h.cleanup();
  }
});

test('Cash claim blocks subsequent online method switches and transfers (mutex symmetry)', async () => {
  const h = createRefundClaimHarness();
  try {
    await h.claimMethods.selectCustomerClaimMethod(501, { id: 25, full_name: 'Ana Cruz' }, { claim_method: 'in_person_cash' });
    const released = await h.refundRequests.claimCashRefund(501, { id: 2, name: 'Owner', role: 'owner' }, {
      claimant_name: 'Ana Cruz',
      id_type_checked: 'Driver License',
      id_verified: true,
      acknowledgment_signed: true,
      cash_handed_over: true,
      acknowledgment_reference: 'ACK-501',
      cash_receipt_reference: 'CR-501'
    });
    assert.equal(released.status, 'completed');
    assert.equal(h.state.transactions.some(t => t.payment_type === 'refund_adjustment' && Number(t.amount) === -2500), true);

    await assert.rejects(
      () => h.claimMethods.changeAdminClaimMethod(501, { id: 2, name: 'Owner', role: 'owner' }, {
        claim_method: 'online_manual',
        reason: 'Attempt switch after cash payout'
      }),
      err => err.statusCode === 409
    );
  } finally {
    h.cleanup();
  }
});

test('Online Manual Transfer Workflow: Validation, Private Proof, Explicit Finalization, Zero Auto-Complete', async () => {
  const h = createRefundClaimHarness({
    requests: [{
      id: 601, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'voluntary_cancellation', reason: 'Within 12h', amount_requested: 2500, amount_approved: 2500,
      status: 'approved', claim_method: 'online_manual', provider: 'paymongo', provider_refund_id: null
    }, {
      id: 602, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'other', reason: 'Overcharge', amount_requested: 100, amount_approved: 100,
      status: 'approved', claim_method: 'online_manual', provider: 'paymongo', provider_refund_id: null
    }],
    onlineTransfers: [{
      id: 1, refund_request_id: 602, agreed_channel: 'Manual Bank Transfer', transfer_reference: 'DUP-REF-777',
      amount_transferred: 100, transfer_status: 'verified', finalized_at: null
    }],
    allocations: [
      { id: 1, refund_request_id: 601, transaction_id: 101, amount: 2500 },
      { id: 2, refund_request_id: 602, transaction_id: 101, amount: 100 }
    ]
  });

  try {
    // Reject mismatched amount
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        agreed_channel: 'Agreed e-wallet',
        transfer_reference: 'ONL-TXN-1001',
        amount_transferred: 2400
      }),
      err => err.statusCode === 400 && /2500\.00/.test(err.message)
    );

    // Reject duplicate reference on another refund
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        agreed_channel: 'Agreed bank transfer',
        transfer_reference: 'DUP-REF-777',
        amount_transferred: 2500
      }),
      err => err.statusCode === 409 && /already been recorded/i.test(err.message)
    );

    // Reject spoofed proof file
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        agreed_channel: 'Customer e-wallet',
        transfer_reference: 'ONL-TXN-1001',
        amount_transferred: 2500
      }, { originalname: 'proof.png', mimetype: 'image/png', buffer: Buffer.from('not-an-image') }),
      err => err.statusCode === 415 || err.statusCode === 400
    );

    // Reject direct 'verified' during record/proof upload (must use explicit verify step)
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        agreed_channel: 'Customer QR via chat',
        transfer_reference: 'ONL-TXN-1001',
        amount_transferred: 2500,
        transfer_status: 'verified'
      }, { originalname: 'proof.png', mimetype: 'image/png', buffer: VALID_PNG }),
      err => err.statusCode === 400 && /Verify Online Transfer/i.test(err.message)
    );

    // Record valid transfer with private PNG proof -> status MUST stay 'approved', transfer_status stays 'pending_verification'
    const recorded = await h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
      agreed_channel: 'Customer QR via chat',
      transfer_reference: 'ONL-TXN-1001',
      amount_transferred: 2500,
      transfer_status: 'pending_verification',
      notes: 'Sent after confirming QR in chat'
    }, { originalname: 'proof.png', mimetype: 'image/png', buffer: VALID_PNG });

    assert.equal(recorded.status, 'approved');
    assert.equal(recorded.transfer_status, 'pending_verification');
    assert.equal(recorded.verification_confirmed, false);
    assert.equal(recorded.has_transfer_proof, true);
    assert.equal(recorded.state_label, 'Online Refund — Transfer Under Verification');
    assert.equal(h.state.requests[0].status, 'approved');
    assert.equal(h.state.transactions.filter(t => t.payment_type === 'refund_adjustment').length, 0);

    // Proof file is inside REFUND_CHAT_STORAGE_DIR and private to owner + backoffice
    const customerFile = await h.claimMethods.resolveOnlineTransferProof(601, { id: 25, role: 'customer' });
    assert.ok(customerFile.path.startsWith(h.storageDir));
    assert.equal(fs.existsSync(customerFile.path), true);
    await assert.rejects(
      () => h.claimMethods.resolveOnlineTransferProof(601, { id: 99, role: 'customer' }),
      err => err.statusCode === 404
    );

    // While pending_verification, cash claim AND claim-method switch AND unverified finalization are ALL blocked
    await assert.rejects(
      () => h.refundRequests.claimCashRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
        claimant_name: 'Ana', id_type_checked: 'ID', id_verified: true, acknowledgment_signed: true,
        cash_handed_over: true, acknowledgment_reference: 'ACK-MUTEX-601', cash_receipt_reference: 'CSH-MUTEX-601'
      }),
      err => err.statusCode === 409
    );
    await assert.rejects(
      () => h.claimMethods.changeAdminClaimMethod(601, { id: 2, name: 'Owner', role: 'owner' }, {
        claim_method: 'in_person_cash', reason: 'Try switch while transfer pending verification'
      }),
      err => err.statusCode === 409
    );
    await assert.rejects(
      () => h.claimMethods.finalizeOnlineRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
        verification_confirmed: true,
        finalize_confirmed: true
      }),
      err => err.statusCode === 409 && /pending verification/i.test(err.message)
    );

    // Verification requires all 3 staff checks
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true,
        amount_matched: false,
        evidence_verified: true
      }),
      err => err.statusCode === 400
    );

    // Recording a failed transfer blocks verification & finalization until retried cleanly
    const failedTransfer = await h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
      agreed_channel: 'Customer QR via chat',
      transfer_reference: 'ONL-TXN-1001',
      amount_transferred: 2500,
      transfer_status: 'failed',
      notes: 'Initial bank timeout, retrying'
    });
    assert.equal(failedTransfer.transfer_status, 'failed');
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true, amount_matched: true, evidence_verified: true
      }),
      err => err.statusCode === 409 && /pending manual online transfer/i.test(err.message)
    );
    await assert.rejects(
      () => h.claimMethods.finalizeOnlineRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
        verification_confirmed: true, finalize_confirmed: true
      }),
      err => err.statusCode === 409 && /failed/i.test(err.message)
    );

    // Retry transfer cleanly as pending_verification -> must NOT inherit failed Transfer A's proof attachment!
    const retried = await h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
      agreed_channel: 'Customer QR via chat',
      transfer_reference: 'ONL-TXN-1001-R2',
      amount_transferred: 2500,
      transfer_status: 'pending_verification',
      notes: 'Resent successfully, awaiting verification'
    });
    const transfer601 = h.state.onlineTransfers.find(o => o.refund_request_id === 601);
    assert.equal(retried.has_transfer_proof, false, 'Failed Transfer A proof must never carry over to Transfer B');
    assert.equal(transfer601.proof_attachment_key, null);
    assert.match(transfer601.notes, /Prior attempt \(failed\): Ref ONL-TXN-1001/);
    assert.notEqual(retried.receipt_reference, failedTransfer.receipt_reference);
    assert.equal(fs.existsSync(customerFile.path), true, 'Historical Transfer A proof file remains intact on disk');

    // Duplicate double-click save with identical parameters must NOT create duplicate activity log entries
    const logsBeforeRepeat = h.state.activityLogs.length;
    const repeatedSave = await h.claimMethods.recordOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
      agreed_channel: 'Customer QR via chat',
      transfer_reference: 'ONL-TXN-1001-R2',
      amount_transferred: 2500,
      transfer_status: 'pending_verification',
      notes: 'Resent successfully, awaiting verification'
    });
    assert.equal(repeatedSave.unchanged, true);
    assert.equal(h.state.activityLogs.length, logsBeforeRepeat);

    const verified = await h.claimMethods.verifyOnlineTransfer(601, { id: 2, name: 'Owner', role: 'owner' }, {
      receiving_details_matched: true,
      amount_matched: true,
      evidence_verified: true,
      verification_notes: 'Matched QR receipt ONL-TXN-1001-R2 cleanly'
    });
    assert.equal(verified.status, 'approved');
    assert.equal(verified.transfer_status, 'verified');
    assert.equal(verified.verification_confirmed, true);
    assert.equal(verified.state_label, 'Online Refund — Transfer Verified');
    assert.equal(h.state.requests[0].status, 'approved');

    // Finalizing requires both explicit confirmations
    await assert.rejects(
      () => h.claimMethods.finalizeOnlineRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
        verification_confirmed: true,
        finalize_confirmed: false
      }),
      err => err.statusCode === 400
    );

    // Explicit management completion after verified transfer writes ledger adjustment + marks completed
    const finalized = await h.claimMethods.finalizeOnlineRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
      verification_confirmed: true,
      finalize_confirmed: true
    });
    assert.equal(finalized.status, 'completed');
    assert.equal(h.state.requests[0].status, 'completed');
    assert.equal(h.state.transactions.some(t =>
      t.payment_type === 'refund_adjustment' &&
      t.receipt_no === 'REF-ONL-601-101' &&
      Number(t.amount) === -2500
    ), true);

    // Second finalization fails with 409 (no double ledger write)
    await assert.rejects(
      () => h.claimMethods.finalizeOnlineRefund(601, { id: 2, name: 'Owner', role: 'owner' }, {
        verification_confirmed: true,
        finalize_confirmed: true
      }),
      err => err.statusCode === 409
    );
  } finally {
    h.cleanup();
  }
});

test('Cash Claim Requires in_person_cash Method & Historical Completed Cash Claims Preserve Accurate Labels', async () => {
  const h = createRefundClaimHarness({
    transactions: [
      { id: 101, customer_id: 25, booking_id: 901, sales_order_id: null, payment_type: 'downpayment', status: 'paid', amount: 2500, paid_at: new Date(Date.now() - 3 * 3600000) },
      { id: 102, customer_id: 25, booking_id: 902, sales_order_id: null, payment_type: 'downpayment', status: 'paid', amount: 2500, paid_at: new Date(Date.now() - 3 * 3600000) }
    ],
    requests: [{
      id: 651, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'voluntary_cancellation', reason: 'Customer has not picked method yet',
      amount_requested: 2500, amount_approved: 2500, status: 'approved', claim_method: null,
      provider: 'paymongo', provider_refund_id: null
    }, {
      id: 652, customer_id: 25, booking_id: 902, sales_order_id: null, source_transaction_id: 102,
      request_kind: 'voluntary_cancellation', reason: 'Completed before claim_method existed',
      amount_requested: 2500, amount_approved: 2500, status: 'completed', claim_method: null,
      provider: 'in_person_cash', provider_refund_id: null
    }],
    cashClaims: [{
      id: 88, refund_request_id: 652, claimant_name: 'Ana Cruz', id_type_checked: 'Passport',
      acknowledgment_reference: 'ACK-OLD-652', cash_receipt_reference: 'CSH-OLD-652', amount_released: 2500
    }],
    allocations: [
      { id: 1, refund_request_id: 651, transaction_id: 101, amount: 2500 },
      { id: 2, refund_request_id: 652, transaction_id: 102, amount: 2500 }
    ]
  });

  try {
    // New approved refund with claim_method = NULL cannot release cash prematurely
    await assert.rejects(
      () => h.refundRequests.claimCashRefund(651, { id: 2, name: 'Owner', role: 'owner' }, {
        claimant_name: 'Ana Cruz', id_type_checked: 'Passport', id_verified: true, acknowledgment_signed: true,
        cash_handed_over: true, acknowledgment_reference: 'ACK-LEGACY-651', cash_receipt_reference: 'CSH-LEGACY-651'
      }),
      err => err.statusCode === 409 && /claim method must be set to In-Person Cash Claim/i.test(err.message)
    );

    // Completed historical cash claim returns accurate derived method & label (never Awaiting Customer Claim Method)
    const legacyRow = { ...h.state.requests[1], cash_claim_id: 88, cancellation_status: 'approved' };
    assert.equal(h.refundConversation.resolveEffectiveClaimMethod(legacyRow), 'in_person_cash');
    assert.equal(h.refundConversation.presentClaimMethodLabel(legacyRow), 'In-Person Cash Claim (Completed)');
    assert.equal(h.refundConversation.conversationState(legacyRow).label, 'Refund Completed');

    // Duplicate cash release against completed legacy record stays blocked cleanly with 409
    await assert.rejects(
      () => h.refundRequests.claimCashRefund(652, { id: 2, name: 'Owner', role: 'owner' }, {
        claimant_name: 'Ana Cruz', id_type_checked: 'Passport', id_verified: true, acknowledgment_signed: true,
        cash_handed_over: true, acknowledgment_reference: 'ACK-LEGACY-652', cash_receipt_reference: 'CSH-LEGACY-652'
      }),
      err => err.statusCode === 409
    );
  } finally {
    h.cleanup();
  }
});

test('Conversation-Based Online Transfer Flow & Centralized Backend/Frontend Error Sanitization', async () => {
  const { sanitizeApiError } = require('../src/middleware/errors');
  const { redactSensitiveLogText } = require('../src/utils/shared/logger');
  const chatClient = require('../public/js/shared/refund-chat.js');

  // 1. Strict online transfer verification: no synthetic CHAT-* refs, no customer QR fallback, explicit staff evidence
  const VALID_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const h = createRefundClaimHarness({
    requests: [{
      id: 680, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'voluntary_cancellation', reason: 'Within 12h', amount_requested: 2500, amount_approved: 2500,
      status: 'approved', claim_method: 'online_manual', provider: 'paymongo', provider_refund_id: null
    }],
    allocations: [{ id: 1, refund_request_id: 680, transaction_id: 101, amount: 2500 }],
    messages: [{
      id: 41, refund_request_id: 680, sender_role: 'customer',
      message_text: 'Please send to my e-wallet QR attached.', attachment_key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png',
      attachment_mime: 'image/png', attachment_size: VALID_PNG.length, attachment_name: 'qr.png', created_at: new Date()
    }]
  });

  try {
    // Write customer QR dummy file and genuine staff receipt file inside private storage
    const staffReceiptKey = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png';
    fs.writeFileSync(path.join(h.storageDir, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png'), VALID_PNG);
    fs.writeFileSync(path.join(h.storageDir, staffReceiptKey), VALID_PNG);

    // Ordinary staff reply in conversation does NOT auto-record, allow missing ref, or generate synthetic CHAT- refs
    h.state.messages.push({
      id: 42, refund_request_id: 680, sender_role: 'staff',
      message_text: "I'll send it shortly.", attachment_key: null,
      attachment_mime: null, attachment_size: null, attachment_name: null, created_at: new Date()
    });

    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        conversation_based: true, transfer_status: 'pending_verification'
      }),
      err => err.statusCode === 400 && /external payment transaction reference/i.test(err.message)
    );

    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'CHAT-680-M42'
      }),
      err => err.statusCode === 400 && /placeholders cannot be used/i.test(err.message)
    );

    // Selecting a customer QR message as staff evidence is strictly rejected and NEVER copied as proof
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680111', evidence_message_id: 41
      }),
      err => err.statusCode === 400 && /customer qr codes cannot be used/i.test(err.message)
    );

    // Customer role cannot call back-office online transfer endpoints
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(680, { id: 25, name: 'Ana Cruz', role: 'customer' }, {
        conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680111'
      }),
      err => err.statusCode === 403
    );

    // Recording with authentic external ref alone does NOT silently copy customer QR attachment #41
    const recordedNoAttach = await h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680222'
    });
    assert.equal(recordedNoAttach.transfer_reference, 'GCASH-REF-680222');
    assert.equal(recordedNoAttach.has_transfer_proof, false, 'Customer QR image must NEVER be copied onto transfer proof');

    // Ordinary unlinked staff chat message #42 ("I'll send it shortly.") does NOT satisfy verification evidence!
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true, amount_matched: true, evidence_verified: true
      }),
      err => err.statusCode === 400 && /staff transfer proof|staff receipt/i.test(err.message)
    );

    // Explicitly passing customer QR message #41 during verification also fails strictly
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true, amount_matched: true, evidence_verified: true, evidence_message_id: 41
      }),
      err => err.statusCode === 400 && /customer qr codes cannot be used/i.test(err.message)
    );

    // Authorized staff uploads their outgoing receipt image in chat (#43) and links it explicitly
    h.state.messages.push({
      id: 43, refund_request_id: 680, sender_role: 'staff',
      message_text: 'Transfer receipt attached for GCASH-REF-680999.', attachment_key: staffReceiptKey,
      attachment_mime: 'image/png', attachment_size: VALID_PNG.length, attachment_name: 'gcash-receipt.png', created_at: new Date()
    }, {
      id: 99, refund_request_id: 999, sender_role: 'staff',
      message_text: 'Receipt from another refund thread.', attachment_key: staffReceiptKey,
      attachment_mime: 'image/png', attachment_size: VALID_PNG.length, attachment_name: 'other.png', created_at: new Date()
    });

    // Attachment from a different refund conversation MUST be rejected
    await assert.rejects(
      () => h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680999', evidence_message_id: 99
      }),
      err => err.statusCode === 400 && /does not belong to this refund/i.test(err.message)
    );

    const recordedA = await h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680888', evidence_message_id: 43
    });
    assert.equal(recordedA.has_transfer_proof, true);

    // Transfer A fails (keeping chat messages intact), then Transfer B with new reference must NOT inherit Transfer A's receipt or staff-msg verification tag
    await h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      conversation_based: true, transfer_status: 'failed'
    });
    assert.equal(h.state.messages.length, 4, 'Existing chat messages must never be deleted');

    const recordedBWithoutEvidence = await h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680900'
    });
    assert.equal(recordedBWithoutEvidence.has_transfer_proof, false);
    assert.doesNotMatch(h.state.onlineTransfers[0].notes || '', /Linked staff message #43/);
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true, amount_matched: true, evidence_verified: true
      }),
      err => err.statusCode === 400 && /staff transfer proof|staff receipt/i.test(err.message)
    );

    // Explicitly re-linking authorized staff receipt #43 on Transfer B associates the receipt for Transfer B
    const recorded = await h.claimMethods.recordOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      conversation_based: true, transfer_status: 'pending_verification', transfer_reference: 'GCASH-REF-680999', evidence_message_id: 43
    });
    assert.equal(recorded.status, 'approved');
    assert.equal(recorded.transfer_status, 'pending_verification');
    assert.equal(recorded.amount_transferred, 2500);
    assert.equal(recorded.transfer_reference, 'GCASH-REF-680999');
    assert.equal(recorded.has_transfer_proof, true);

    // Verification still fails if ANY checkbox is false
    await assert.rejects(
      () => h.claimMethods.verifyOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
        receiving_details_matched: true, amount_matched: true, evidence_verified: false
      }),
      err => err.statusCode === 400
    );

    // Explicit verification succeeds cleanly with all 3 checkboxes true & linked staff evidence, then finalizes cleanly
    const verified = await h.claimMethods.verifyOnlineTransfer(680, { id: 2, name: 'Owner', role: 'owner' }, {
      receiving_details_matched: true, amount_matched: true, evidence_verified: true
    });
    assert.equal(verified.transfer_status, 'verified');
    assert.equal(verified.verification_confirmed, true);
    const finalized = await h.claimMethods.finalizeOnlineRefund(680, { id: 2, name: 'Owner', role: 'owner' }, {
      verification_confirmed: true, finalize_confirmed: true
    });
    assert.equal(finalized.status, 'completed');
  } finally {
    h.cleanup();
  }

  // 2. Centralized backend error sanitizer strips SQL, table/column names, migration files, & stack traces for both customer & admin
  const leakError = Object.assign(
    new Error("Refund claim methods require database migration 20261112_002_refund_claim_methods_and_online_transfers.sql; Unknown column 'r.claim_method' in 'refund_requests'"),
    { statusCode: 400, code: 'ER_BAD_FIELD_ERROR', errno: 1054, sqlMessage: "Unknown column 'r.claim_method'" }
  );
  const prevErrLog = console.error;
  const capturedLogs = [];
  console.error = (...args) => capturedLogs.push(args);
  try {
    const custResp = sanitizeApiError(leakError, { method: 'POST', originalUrl: '/api/customer/refunds/1/claim-method' }, '', 'claim method');
    assert.equal(custResp.statusCode, 503);
    assert.equal(custResp.body.code, 'REFUND_SERVICE_UNAVAILABLE');
    assert.doesNotMatch(custResp.body.message, /\.sql|20261112|claim_method|refund_requests|Unknown column/i);
    assert.ok(custResp.body.correlationId);

    const adminResp = sanitizeApiError(leakError, { method: 'POST', originalUrl: '/api/admin/refunds/1/online-verify' }, '', 'verify online');
    assert.equal(adminResp.statusCode, 503);
    assert.equal(adminResp.body.code, 'REFUND_SERVICE_UNAVAILABLE');
    assert.doesNotMatch(adminResp.body.message, /\.sql|20261112|claim_method|refund_requests|Unknown column/i);

    // Safe deliberate business-rule errors stay intact
    const bizResp = sanitizeApiError(
      Object.assign(new Error('Transfer verification is still pending.'), { statusCode: 409 }),
      { method: 'POST', originalUrl: '/api/admin/refunds/1/online-finalize' },
      '',
      'finalize'
    );
    assert.equal(bizResp.statusCode, 409);
    assert.equal(bizResp.body.message, 'Transfer verification is still pending.');
  } finally {
    console.error = prevErrLog;
  }
  assert.ok(capturedLogs.length >= 2);

  // Server log redaction scrubs secrets, credentials, data URIs, & long account numbers
  const redacted = redactSensitiveLogText('token=abc12345 account 12345678901234 sk_live_secretkey999 mysql://root:pass123@localhost/db');
  assert.doesNotMatch(redacted, /abc12345|12345678901234|secretkey999|pass123/);

  // 3. Centralized frontend sanitizer protects both customer & admin views
  assert.doesNotMatch(
    chatClient.sanitizeError({ status: 400, message: "SELECT * FROM refund_online_transfers ER_NO_SUCH_TABLE" }, 'admin', 'verify'),
    /refund_online_transfers|SELECT|ER_NO_SUCH_TABLE/i
  );
  assert.doesNotMatch(
    chatClient.sanitizeError({ status: 503, code: 'REFUND_SERVICE_UNAVAILABLE', message: '20261112_002.sql' }, 'customer', 'claim-method'),
    /\.sql|20261112/i
  );
  assert.equal(
    chatClient.sanitizeError({ status: 409, message: 'This refund has already been completed.' }, 'customer', 'claim-method'),
    'This refund has already been completed.'
  );
});

test('UI & Backend Guardrails: Compact Conversational Online Flow, Radios, Admin Buttons, Verification Flow', () => {
  const chatJs = read('public/js/shared/refund-chat.js');
  const chatCss = read('public/css/refund-chat.css');
  const refundsJs = read('public/js/customer/features/refunds.js');
  const opsRefundsJs = read('public/js/admin/features/ops-refunds.js');
  const adminCss = read('public/css/admin.css');
  const claimMethodsSrc = read('src/services/finance/refund-claim-methods.js');

  // No standalone large online transfer form fields remain in admin refund UI
  assert.doesNotMatch(opsRefundsJs, /name=["']agreed_channel["']/);
  assert.doesNotMatch(opsRefundsJs, /name=["']transfer_reference["']/);
  assert.doesNotMatch(opsRefundsJs, /name=["']amount_transferred["']/);
  assert.doesNotMatch(opsRefundsJs, /name=["']proof_image["']/);
  assert.doesNotMatch(opsRefundsJs, /name=["']verification_notes["']/);

  // Compact conversational transfer status & state-gated actions exist
  assert.match(opsRefundsJs, /Transfer Recording Status/);
  assert.match(opsRefundsJs, /Record Transfer Status/);
  assert.match(opsRefundsJs, /Verify Online Transfer/);
  assert.match(opsRefundsJs, /Finalize Online Refund/);

  // Transfer Recording Status <select name="transfer_status"> must NOT expose verified or completed directly
  const transferStatusSelects = [...opsRefundsJs.matchAll(/<select[^>]*name=["']transfer_status["'][^>]*>([\s\S]*?)<\/select>/gi)].map(m => m[1]);
  assert.ok(transferStatusSelects.length >= 1, 'Expected Transfer Recording Status select element');
  for (const selectBody of transferStatusSelects) {
    assert.doesNotMatch(selectBody, /<option[^>]+value=["'](?:verified|completed)["']/i);
  }
  assert.doesNotMatch(claimMethodsSrc, /CHAT-\$\{/);

  // Verification UI in refund-chat.js must open explicit 3-checkbox confirmation dialog (never auto-true in bar)
  const barFnMatch = chatJs.match(/function renderAdminTransferBar\(\)[\s\S]*?\n    function renderClaimPanelContent/)?.[0] || '';
  assert.ok(barFnMatch.length > 0);
  assert.doesNotMatch(barFnMatch, /receiving_details_matched:\s*true/);
  assert.match(chatJs, /function openRecordTransferDialog/);
  assert.match(chatJs, /function openVerifyTransferDialog/);
  assert.match(chatJs, /data-rc-ver-submit disabled aria-disabled="true"/);
  assert.match(chatJs, /filterStaffEvidenceMessages/);
  assert.match(opsRefundsJs, /openVerifyTransferDialog/);

  assert.doesNotMatch(chatJs + refundsJs, /Money Received|Not Received|Mark Refund Completed/i);
  assert.doesNotMatch(chatJs + refundsJs, /<select[^>]+(?:provider|channel|wallet)/i);
  assert.doesNotMatch(opsRefundsJs, /<select[^>]+(?:agreed_channel|provider)/i);
  assert.doesNotMatch(claimMethodsSrc, /createRefund/);
  assert.match(read('database/migrations/20261112_002_refund_claim_methods_and_online_transfers.sql'), /CREATE TABLE IF NOT EXISTS refund_online_transfers/);
  assert.match(chatCss, /\.rc-method-option\s+input\[type="radio"\][\s\S]*width:\s*18px[\s\S]*height:\s*18px/);
  assert.match(chatCss, /\.rc-claim-foot\s*\{[\s\S]*flex:\s*0 0 auto/);
  assert.match(adminCss, /\.btn-outline\s*\{/);
  assert.match(adminCss, /\.btn-sm\s*\{/);
  assert.match(adminCss, /\.refund-online-compact\s*\{/);
});

test('Durable Transactional Activity Logging Covers All 8 Refund Lifecycle Actions & Asia/Manila Formatters', async () => {
  const h = createRefundClaimHarness({
    requests: [{
      id: 701, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'voluntary_cancellation', reason: 'Timely cancellation', amount_requested: 2500,
      amount_approved: null, status: 'pending_review', claim_method: null,
      payment_paid_at: new Date(Date.now() - 2 * 3600000),
      eligibility_deadline_at: new Date(Date.now() + 10 * 3600000),
      request_effective_at: new Date(Date.now() - 1800000),
      requested_at: new Date(Date.now() - 1800000)
    }, {
      id: 702, customer_id: 25, booking_id: 901, sales_order_id: null, source_transaction_id: 101,
      request_kind: 'voluntary_cancellation', reason: 'Reject case', amount_requested: 500,
      amount_approved: null, status: 'pending_review', claim_method: null,
      payment_paid_at: new Date(Date.now() - 2 * 3600000),
      eligibility_deadline_at: new Date(Date.now() + 10 * 3600000),
      request_effective_at: new Date(Date.now() - 1800000),
      requested_at: new Date(Date.now() - 1800000)
    }],
    allocations: [
      { id: 1, refund_request_id: 701, transaction_id: 101, amount: 2500 },
      { id: 2, refund_request_id: 702, transaction_id: 101, amount: 500 }
    ]
  });

  try {
    await h.refundRequests.decideRefund(701, 2, { decision: 'approve', amount_approved: 2500, decision_reason: 'Approved cleanly' }, { name: 'Owner', role: 'owner' });
    await h.refundRequests.decideRefund(702, 2, { decision: 'reject', decision_reason: 'Duplicate request' }, { name: 'Owner', role: 'owner' });
    await h.claimMethods.selectCustomerClaimMethod(701, { id: 25, full_name: 'Ana Cruz' }, { claim_method: 'in_person_cash' });
    await h.claimMethods.changeAdminClaimMethod(701, { id: 2, name: 'Owner', role: 'owner' }, { claim_method: 'online_manual', reason: 'Customer moved out of town' });
    await h.claimMethods.recordOnlineTransfer(701, { id: 2, name: 'Owner', role: 'owner' }, {
      agreed_channel: 'Customer Bank', transfer_reference: 'TR-701', amount_transferred: 2500, transfer_status: 'pending_verification',
      notes: 'Sent to BPI account ending 1234'
    });
    await h.claimMethods.verifyOnlineTransfer(701, { id: 2, name: 'Owner', role: 'owner' }, {
      receiving_details_matched: true, amount_matched: true, evidence_verified: true,
      verification_notes: 'Confirmed bank ref TR-701 against transfer slip'
    });
    await h.claimMethods.finalizeOnlineRefund(701, { id: 2, name: 'Owner', role: 'owner' }, {
      verification_confirmed: true, finalize_confirmed: true
    });

    // Separate cash request on its own paid transaction to verify `refund_cash_released` activity log atomically
    h.state.transactions.push({ id: 102, customer_id: 25, booking_id: 902, sales_order_id: null, payment_type: 'downpayment', status: 'paid', amount: 2500, paid_at: new Date(Date.now() - 2 * 3600000) });
    h.state.requests.push({
      id: 703, customer_id: 25, booking_id: 902, sales_order_id: null, source_transaction_id: 102,
      request_kind: 'other', reason: 'Cash claim audit check', amount_requested: 2500, amount_approved: 2500,
      status: 'approved', claim_method: 'in_person_cash'
    });
    h.state.allocations.push({ id: 3, refund_request_id: 703, transaction_id: 102, amount: 2500 });
    await h.refundRequests.claimCashRefund(703, { id: 2, name: 'Owner', role: 'owner' }, {
      claimant_name: 'Ana Cruz', id_type_checked: 'Passport', id_verified: true, acknowledgment_signed: true,
      cash_handed_over: true, acknowledgment_reference: 'ACK-LOG-703', cash_receipt_reference: 'CSH-LOG-703'
    });

    const recordedActions = new Set(h.state.activityLogs.map(a => a.action_type));
    for (const requiredAction of [
      'refund_approved',
      'refund_rejected',
      'refund_claim_method_selected',
      'refund_claim_method_changed',
      'refund_online_transfer_recorded',
      'refund_online_transfer_verified',
      'refund_online_completed',
      'refund_cash_released'
    ]) {
      assert.ok(recordedActions.has(requiredAction), `Expected transactional activity log for ${requiredAction}`);
    }

    assert.match(read('public/js/admin/core/ops-formatters.js'), /timeZone:\s*"Asia\/Manila"/);
    assert.match(read('public/js/admin/features/ops-refunds.js'), /formatRefundPhDateTime[\s\S]*Asia\/Manila/);
  } finally {
    h.cleanup();
  }
});

test('Print Acknowledgment Route & UI Separate Cash Form vs Online Transfer Receipt Without Mutating Data', async () => {
  const routesPath = path.join(ROOT, 'src/routes/checkout/refund-routes.js');
  const queryPath = path.join(ROOT, 'src/database/query.js');
  const authPath = path.join(ROOT, 'src/middleware/auth.js');
  const prevRoute = require.cache[routesPath];
  const prevQuery = require.cache[queryPath];
  const prevAuth = require.cache[authPath];

  const writeQueries = [];
  let activeRefund = {
    id: 801, customer_id: 25, customer_name: 'Ana Cruz', customer_email: 'ana@example.com', customer_phone: '09171234567',
    booking_id: 901, booking_code: 'BK-2026-901', status: 'approved', claim_method: 'in_person_cash',
    request_kind: 'voluntary_cancellation', cancellation_status: 'approved', amount_requested: 1800, amount_approved: 1800,
    reason: 'Timely cancel', reviewer_name: 'Owner'
  };
  let activeClaim = null;
  let activeTransfer = null;

  try {
    delete require.cache[routesPath];
    require.cache[authPath] = {
      exports: {
        requireCustomer: (_req, _res, next) => next(),
        requireBackOffice: (req, _res, next) => { req.authUser = { id: 2, role: 'owner', full_name: 'Owner' }; next(); },
        getBackOfficeActor: () => ({ id: 2, name: 'Owner' })
      }
    };
    require.cache[queryPath] = {
      exports: {
        transactionQuery: async () => [],
        dbQuery: async sql => {
          if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql)) writeQueries.push(sql);
          if (sql.includes('FROM refund_requests r')) return [{ ...activeRefund }];
          if (sql.includes('FROM refund_cash_claims cc')) return activeClaim ? [activeClaim] : [];
          if (sql.includes('FROM refund_online_transfers ot')) return activeTransfer ? [activeTransfer] : [];
          if (sql.includes('FROM shop_settings')) return [{ shop_name: 'YUS Party Favors', address: 'Marilao, Bulacan' }];
          return [];
        }
      }
    };

    const { refundRoutes } = require('../src/routes/checkout/refund-routes');
    const ackLayer = refundRoutes.stack.find(l => l.route?.path === '/admin/refunds/:id/acknowledgment');
    assert.ok(ackLayer);

    const callAck = () => new Promise((resolve, reject) => {
      const req = { params: { id: '801' }, headers: {}, authUser: { id: 2, role: 'owner', full_name: 'Owner' } };
      const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve({ status: this.statusCode, body }); } };
      const handlers = ackLayer.route.stack.map(s => s.handle);
      handlers[0](req, res, err => (err ? reject(err) : handlers[1](req, res, reject)));
    });

    const cashAck = await callAck();
    assert.equal(cashAck.status, 200);
    assert.equal(cashAck.body.print_mode, 'in_person_cash_acknowledgment');
    assert.equal(cashAck.body.online_transfer, null);

    // Online mode returns online_transfer_receipt + transfer fields and still runs ZERO write SQL
    activeRefund = { ...activeRefund, claim_method: 'online_manual', status: 'completed' };
    activeTransfer = {
      id: 12, refund_request_id: 801, agreed_channel: 'Customer e-wallet', transfer_reference: 'REF-ONL-99',
      receipt_reference: 'ONL-801-XYZ', amount_transferred: 1800, transfer_status: 'verified',
      recorded_by_name: 'Staff One', finalized_by_name: 'Owner'
    };
    const onlineAck = await callAck();
    assert.equal(onlineAck.status, 200);
    assert.equal(onlineAck.body.print_mode, 'online_transfer_receipt');
    assert.equal(onlineAck.body.online_transfer.transfer_reference, 'REF-ONL-99');
    assert.equal(writeQueries.length, 0, 'printing acknowledgment/receipt must never write to the DB');

    // UI print modal & A4 CSS checks
    const opsRefundsJs = read('public/js/admin/features/ops-refunds.js');
    const adminPrintCss = read('public/css/admin-print.css');
    assert.match(opsRefundsJs, /refundPrintPreviewDialog/);
    assert.match(opsRefundsJs, /srcdoc\s*=/);
    assert.match(opsRefundsJs, /Open in New Tab/);
    assert.match(opsRefundsJs, /online_transfer_receipt/);
    assert.match(opsRefundsJs, /Online Manual Refund Confirmation Receipt/);
    assert.match(opsRefundsJs, /Cash Refund Acknowledgment Form/);
    assert.match(adminPrintCss, /@page\s*\{[^}]*A4/);
    assert.match(adminPrintCss, /@media\s+print[\s\S]*#ffffff|@media\s+print[\s\S]*#fff/i);
  } finally {
    if (prevRoute) require.cache[routesPath] = prevRoute; else delete require.cache[routesPath];
    if (prevQuery) require.cache[queryPath] = prevQuery; else delete require.cache[queryPath];
    if (prevAuth) require.cache[authPath] = prevAuth; else delete require.cache[authPath];
  }
});

test('Sales Order Store Pickup 7:00 PM Cutoff (Asia/Manila) Unit & Lead-Time Rules', () => {
  const dt = require('../src/utils/shared/date-time');
  // 2026-12-10 10:00 AM Manila time = 2026-12-10T02:00:00Z
  const now10amManila = new Date('2026-12-10T02:00:00.000Z');

  // Allowed pickup times <= 19:00 with >= 4h notice
  assert.equal(dt.validateSalesOrderPickupSchedule('2026-12-10', '18:30', 'pickup', now10amManila), '');
  assert.equal(dt.validateSalesOrderPickupSchedule('2026-12-10', '19:00', 'pickup', now10amManila), '');

  // Blocked pickup times > 19:00
  const at1901 = dt.validateSalesOrderPickupSchedule('2026-12-10', '19:01', 'pickup', now10amManila);
  assert.match(at1901, /7:00 PM/);

  const at1930 = dt.validateSalesOrderPickupSchedule('2026-12-10', '19:30', 'pickup', now10amManila);
  assert.match(at1930, /7:00 PM/);

  // Delivery at 19:30 and 21:00 stays allowed
  assert.equal(dt.validateSalesOrderPickupSchedule('2026-12-10', '19:30', 'delivery', now10amManila), '');
  assert.equal(dt.validateSalesOrderPickupSchedule('2026-12-10', '21:00', 'delivery', now10amManila), '');

  // 4-hour lead time still enforced for same-day pickup before 19:00
  const now1pmManila = new Date('2026-12-10T05:00:00.000Z'); // 13:00 PHT
  const only3hLater = dt.validateSalesOrderPickupSchedule('2026-12-10', '16:00', 'pickup', now1pmManila);
  assert.match(only3hLater, /4 hours/);

  // Booking / rental event start time remains unaffected by 7:00 PM pickup rule
  assert.equal(dt.validateEventStartDateTime('2026-12-10', '20:30', now10amManila), '');
});

test('Sales Order Store Pickup 7:00 PM Cutoff Route Enforcement & Legacy Order Preservation', async () => {
  const { createSalesOrderCheckoutRoutes } = require('../src/routes/checkout/sales-order-checkout-routes');
  const dt = require('../src/utils/shared/date-time');

  let existingOrderId = null;
  let createOrderCalls = 0;

  const router = createSalesOrderCheckoutRoutes({
    requireCustomer: (req, _res, next) => { req.authUser = { id: 25 }; next(); },
    checkoutGroupStorageReady: () => true,
    checkoutAttemptStorageReady: () => true,
    getCheckoutGroupStorageError: () => null,
    isAiCheckoutDraftRequest: () => false,
    deriveTrustedAiCheckoutPayload: async () => ({}),
    normalizeDateOnly: dt.normalizeDateOnly,
    normalizeTimeOnly: dt.normalizeTimeOnly,
    normalizeCheckoutAttemptKey: v => String(v || 'attempt-key-1234'),
    buildCheckoutRequestHash: () => 'hash-1',
    claimCheckoutAttempt: async () => ({
      attempt: {
        id: 1, attempt_key: 'attempt-key-1234', status: existingOrderId ? 'awaiting_payment' : 'pending',
        sales_order_id: existingOrderId, paymongo_checkout_url: 'https://checkout.example/reuse',
        paymongo_checkout_session_id: 'cs_reuse', paymongo_expires_at: null,
        checkout_group_id: null, request_snapshot_json: '{}'
      },
      isNew: !existingOrderId
    }),
    checkoutAttemptResponse: a => ({ sales_order_id: a.sales_order_id, checkout_url: a.paymongo_checkout_url }),
    updateCheckoutAttempt: async () => {},
    markCheckoutAttemptFailed: async () => {},
    readCheckoutAttemptForUpdate: async () => ({
      id: 1, status: 'pending', sales_order_id: existingOrderId, customer_id: 25
    }),
    withDbTransaction: work => work({
      query: (sql, params, cb) => {
        const done = typeof params === 'function' ? params : cb;
        return typeof done === 'function' ? done(null, []) : Promise.resolve([[]]);
      },
      execute: (sql, params, cb) => {
        const done = typeof params === 'function' ? params : cb;
        return typeof done === 'function' ? done(null, []) : Promise.resolve([[]]);
      },
      beginTransaction: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
      commit: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
      rollback: cb => (typeof cb === 'function' ? cb(null) : Promise.resolve()),
      release() {}
    }),
    transactionQuery: async (_conn, sql) => {
      if (sql.includes('FROM sales_orders WHERE id = ?')) {
        return [{ id: existingOrderId, order_code: 'SO-EXISTING', total: 600, total_amount: 600, delivery_fee: 0, payment_status: 'paid', status: 'pending', order_status: 'confirmed' }];
      }
      if (sql.includes('FROM transactions WHERE')) return [];
      return [];
    },
    dbQuery: async (_sql) => {
      if (_sql.includes('FROM sales_orders')) return [{ status: 'pending' }];
      return [];
    },
    validateTrustedSalesItems: async () => ({ items: [{ inventory_id: 1, name: 'Balloon', qty: 1, unit_price: 600 }], subtotal: 600 }),
    createSalesOrderInTransaction: async () => {
      createOrderCalls += 1;
      return { order: { id: 999, order_code: 'SO-999', total: 600, total_amount: 600, delivery_fee: 0 } };
    },
    createPayMongoCheckoutSession: async () => ({ id: 'cs_new', url: 'https://checkout.example/new' }),
    parseCheckoutAttemptJson: () => ({}),
    checkoutAttemptHttpError: (res, err) => res.status(err?.statusCode || 400).json({ message: err?.message || String(err) }),
    logServerError: () => {}
  });

  const postSalesOrder = body => new Promise((resolve, reject) => {
    const layer = router.stack.find(l => l.route?.path === '/sales-orders' && l.route.methods.post);
    const req = { body, files: {}, headers: {}, authUser: { id: 25 } };
    const res = {
      statusCode: 200,
      listeners: {},
      once(ev, fn) { this.listeners[ev] = fn; },
      status(c) { this.statusCode = c; return this; },
      json(data) { this.listeners.finish?.(); resolve({ status: this.statusCode, body: data }); }
    };
    const [authMw, _uploadMw, handler] = layer.route.stack.map(s => s.handle);
    authMw(req, res, err => (err ? reject(err) : Promise.resolve(handler(req, res, reject)).catch(reject)));
  });

  // New pickup order at 19:30 is rejected with 400 and never creates a sales order
  const blocked = await postSalesOrder({
    fulfillment_method: 'pickup',
    pickup_date: '2099-12-10',
    pickup_time: '19:30',
    contact_phone: '09171234567',
    agreed_terms: true,
    order_items: [{ inventory_id: 1, qty: 1 }]
  });
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.message, /7:00 PM/);
  assert.equal(createOrderCalls, 0);

  // Standalone /api/combined-checkout/prepare MUST enforce 7:00 PM cutoff ONLY for standalone Shop Items orders,
  // while Combined Checkout and Custom Package Builder (AI) checkouts remain unrestricted by the 7:00 PM shop rule.
  const combinedPrepareSrc = read('src/routes/checkout/combined-checkout-prepare-routes.js');
  assert.match(combinedPrepareSrc, /const isStandaloneShopCheckout = !hasSubmittedBookingItems && !aiCheckout && hasSubmittedSalesItems/);

  const { createCombinedCheckoutPrepareRoutes } = require('../src/routes/checkout/combined-checkout-prepare-routes');
  let mockAiDraft = null;
  let prepareTransactionEntered = false;
  const combinedRouter = createCombinedCheckoutPrepareRoutes({
    requireCustomer: (req, _res, next) => { req.authUser = { id: 25 }; next(); },
    handleBookingUpload: (_req, _res, next) => next(),
    bookingRequestUploadPaths: () => [],
    safeDeleteUploadFile: () => {},
    checkoutGroupStorageReady: () => true,
    bookingSelectionColumnsReady: () => true,
    checkoutAttemptStorageReady: () => true,
    getCheckoutGroupStorageError: () => null,
    getBookingSelectionColumnsError: () => null,
    parseBookingJsonValue: (v, fallback) => (v == null ? fallback : typeof v === 'string' ? JSON.parse(v) : v),
    isAiCheckoutDraftRequest: () => Boolean(mockAiDraft),
    deriveTrustedAiCheckoutPayload: async () => mockAiDraft,
    normalizeCheckoutAttemptKey: v => String(v || 'attempt-key-comb-1234'),
    buildCheckoutRequestHash: () => 'hash-comb-1',
    claimCheckoutAttempt: async () => ({
      attempt: {
        id: 2, attempt_key: 'attempt-key-comb-1234', status: 'pending',
        checkout_group_id: null, request_snapshot_json: '{}'
      },
      isNew: true
    }),
    checkoutAttemptResponse: () => ({}),
    validateSubmittedBookingSelectionIdentity: () => ({ primaryServices: [], addonConfigurations: [] }),
    normalizeDateOnly: dt.normalizeDateOnly,
    normalizeTimeOnly: dt.normalizeTimeOnly,
    validateEventStartDateTime: () => '',
    resolveTrustedBookingGuestCount: async () => 50,
    buildTrustedBookingInventoryItems: async () => [],
    validateStructuredServiceSelections: async () => [],
    validateTrustedServiceAddons: async () => [],
    resolveTrustedBookingManifest: async () => ({
      trustedInventory: { bookingItems: [], eventAddons: [] },
      trustedStructuredSelections: { services: [], total: 0 },
      trustedServiceAddons: { items: [], total: 0 },
      sale_items: []
    }),
    calculateTrustedNonHostBookingAmount: async () => 3000,
    validateTrustedSalesItems: async () => ({ items: [{ inventory_id: 1, name: 'Balloon', qty: 1, unit_price: 500 }], subtotal: 500 }),
    normalizeBookingPaymentPlan: p => String(p || 'full'),
    calculateTrustedCheckoutPayment: ({ bookingSubtotal = 0, salesSubtotal = 0 }) => ({
      bookingPaymentRequired: bookingSubtotal,
      salesPaymentRequired: salesSubtotal,
      paymentRequiredNow: bookingSubtotal + salesSubtotal,
      remainingBookingBalance: 0
    }),
    withDbTransaction: async () => { prepareTransactionEntered = true; throw Object.assign(new Error('TX_REACHED_AFTER_VALIDATION'), { statusCode: 418 }); },
    transactionQuery: async () => [],
    dbQuery: async sql => (/FROM users/i.test(sql) ? [{ id: 25, full_name: 'Ana Cruz', role: 'customer' }] : []),
    updateCheckoutAttempt: async () => {},
    markCheckoutAttemptFailed: async () => {},
    readCheckoutAttemptForUpdate: async () => null,
    createPayMongoCheckoutSession: async () => ({ id: 'cs_comb', url: 'https://checkout.example/comb' }),
    checkoutAttemptHttpError: (res, err) => res.status(err?.statusCode || 400).json({ message: err?.message || String(err) }),
    logServerError: () => {}
  });

  const postCombinedPrepare = body => new Promise((resolve, reject) => {
    prepareTransactionEntered = false;
    const layer = combinedRouter.stack.find(l => l.route?.path === '/api/combined-checkout/prepare' && l.route.methods.post);
    const req = { body, files: {}, headers: {}, authUser: { id: 25 } };
    const res = {
      statusCode: 200,
      listeners: {},
      once(ev, fn) { this.listeners[ev] = fn; },
      status(c) { this.statusCode = c; return this; },
      json(data) { this.listeners.finish?.(); resolve({ status: this.statusCode, body: data, reachedTx: prepareTransactionEntered }); }
    };
    const stack = layer.route.stack.map(s => s.handle);
    const runAt = i => {
      const fn = stack[i];
      if (!fn) return;
      if (i < stack.length - 1) return fn(req, res, err => (err ? reject(err) : runAt(i + 1)));
      Promise.resolve(fn(req, res, reject)).catch(reject);
    };
    runAt(0);
  });

  // Standalone Shop Items via /api/combined-checkout/prepare with pickup at 19:30 MUST be rejected with 7:00 PM rule
  mockAiDraft = null;
  const standaloneBlocked = await postCombinedPrepare({
    sale_order: {
      fulfillment_method: 'pickup',
      fulfillment_date: '2099-12-10',
      fulfillment_time: '19:30',
      contact_phone: '09171234567',
      order_items: [{ inventory_id: 1, qty: 1 }]
    },
    payment: { agreed_payment: true, agreed_terms: true, option: 'full' }
  });
  assert.equal(standaloneBlocked.status, 400);
  assert.match(standaloneBlocked.body.message, /7:00 PM/);
  assert.equal(standaloneBlocked.reachedTx, false);

  // Combined Checkout (booking + Shop Items) with pickup at 20:00 bypasses 7:00 PM rule and reaches checkout TX cleanly
  const combinedAllowed = await postCombinedPrepare({
    booking: {
      package_id: 10,
      event_date: '2099-12-10',
      event_start_time: '18:00',
      event_end_time: '22:00',
      event_type: 'Birthday',
      guest_count: 50,
      venue: '123 Main St, Poblacion, Marilao, Bulacan',
      venue_address: '123 Main St, Poblacion, Marilao, Bulacan'
    },
    sale_order: {
      fulfillment_method: 'pickup',
      fulfillment_date: '2099-12-10',
      fulfillment_time: '20:00',
      contact_phone: '09171234567',
      order_items: [{ inventory_id: 1, qty: 1 }]
    },
    payment: { agreed_payment: true, agreed_terms: true, option: 'full' }
  });
  assert.equal(combinedAllowed.reachedTx, true, `Combined checkout at 20:00 must NOT be blocked by 7:00 PM standalone shop cutoff (${combinedAllowed.status}: ${combinedAllowed.body?.message})`);

  // Custom Package Builder / AI package checkout with Shop Items and pickup at 20:00 bypasses 7:00 PM rule cleanly
  mockAiDraft = {
    ai_package_request_id: 88,
    packageId: 10,
    packageName: 'Party Package',
    eventDate: '2099-12-10',
    eventEndDate: '2099-12-10',
    eventStartTime: '18:00',
    eventEndTime: '22:00',
    eventType: 'Birthday',
    guestCount: 50,
    bookingItems: [{ inventory_id: 10, qty: 1 }],
    salesItems: [{ inventory_id: 1, qty: 1 }],
    structuredServices: [],
    customizationRequests: []
  };
  const aiAllowed = await postCombinedPrepare({
    ai_checkout_draft_id: 88,
    booking: {
      venue: '123 Main St, Poblacion, Marilao, Bulacan',
      venue_address: '123 Main St, Poblacion, Marilao, Bulacan'
    },
    sale_order: {
      fulfillment_method: 'pickup',
      fulfillment_date: '2099-12-10',
      fulfillment_time: '20:00',
      contact_phone: '09171234567'
    },
    payment: { agreed_payment: true, agreed_terms: true, option: 'full' }
  });
  assert.equal(aiAllowed.reachedTx, true, `Custom Package Builder checkout at 20:00 must NOT be blocked by 7:00 PM standalone shop cutoff (${aiAllowed.status}: ${aiAllowed.body?.message})`);
  mockAiDraft = null;

  // Reusing an existing confirmed/created order is NOT blocked by 19:30
  existingOrderId = 55;
  const reused = await postSalesOrder({
    fulfillment_method: 'pickup',
    pickup_date: '2099-12-10',
    pickup_time: '19:30',
    contact_phone: '09171234567',
    agreed_terms: true,
    order_items: [{ inventory_id: 1, qty: 1 }]
  });
  assert.equal(reused.status, 200);
  assert.equal(reused.body.already_prepared, true);
  assert.equal(createOrderCalls, 0);
});

test('Client Checkout Pickup Cutoff Applies Only to Standalone Shop Items (Combined & Custom Package Builder Unaffected)', () => {
  const checkoutSrc = read('public/js/customer/features/checkout.js');
  const start = checkoutSrc.indexOf('const SALE_PICKUP_CUTOFF_TIME');
  const end = checkoutSrc.indexOf('function updateEventTimeMinimums');
  assert.ok(start !== -1 && end > start);

  let method = 'pickup';
  let composition = { mode: 'sale', hasBookingItems: false, hasSaleItems: true };
  let wizardMode = 'sale';
  const win = { aiCheckoutDraft: null };

  const ctx = vm.createContext({
    window: win,
    document: { getElementById: id => (id === 'sale-fulfillment-panel' ? { hidden: false } : null) },
    Intl,
    Date,
    Number,
    String,
    Boolean,
    CustomerUiUtils: { normalizeTimeValue: v => String(v || '').slice(0, 5) },
    getCheckoutShopFulfillmentState: () => ({ method }),
    getCheckoutComposition: () => composition,
    checkoutWizardState: { get mode() { return wizardMode; } },
    checkoutState: () => ({ sales: { method } })
  });
  vm.runInContext(checkoutSrc.slice(start, end), ctx);

  // 1-2. Standalone Shop Items with pickup: 19:00 allowed, 19:01 & 19:30 rejected
  assert.equal(ctx.isStandaloneShopItemsCheckoutContext(), true);
  assert.equal(ctx.validateSalePickupScheduleClient('2099-12-10', '19:00').ok, true);
  assert.equal(ctx.validateSalePickupScheduleClient('2099-12-10', '19:01').ok, false);
  assert.equal(ctx.eventTimeAllowed('sale-pickup-time', '19:00'), true);
  assert.equal(ctx.eventTimeAllowed('sale-pickup-time', '19:30'), false);

  // 3. Combined Checkout (package/rental/service + Shop Items): 20:00 pickup is NOT restricted by 7:00 PM rule
  composition = { mode: 'combined', hasBookingItems: true, hasSaleItems: true };
  wizardMode = 'combined';
  assert.equal(ctx.isStandaloneShopItemsCheckoutContext(), false);
  assert.equal(ctx.eventTimeAllowed('sale-pickup-time', '20:00'), true);

  // 4. Custom Package Builder (AI package checkout, even if operational lines include Shop Items): 20:00 pickup NOT restricted
  win.aiCheckoutDraft = { id: 42, review: { event_date: '2099-12-10' } };
  composition = { mode: 'sale', hasBookingItems: false, hasSaleItems: true };
  wizardMode = 'sale';
  assert.equal(ctx.isStandaloneShopItemsCheckoutContext(), false);
  assert.equal(ctx.eventTimeAllowed('sale-pickup-time', '20:00'), true);

  // 5. Delivery remains unrestricted regardless of mode
  win.aiCheckoutDraft = null;
  method = 'delivery';
  assert.equal(ctx.eventTimeAllowed('sale-pickup-time', '20:30'), true);

  // 6. Combined/AI checkout does not set 7:00 PM max attribute or cutoff hint in applyCheckoutShopFulfillmentState
  const fulfillmentUiFn = checkoutSrc.slice(
    checkoutSrc.indexOf('function applyCheckoutShopFulfillmentState'),
    checkoutSrc.indexOf('function populateCheckoutStates')
  );
  assert.match(fulfillmentUiFn, /enforceStandalonePickupCutoff\s*=\s*isStandaloneShopItemsCheckoutContext\(\)/);
  assert.match(fulfillmentUiFn, /customTime\.removeAttribute\("max"\)/);

  // 7. Ensure applySaleFulfillmentUi does not overwrite timeInput.value
  const fnStart = checkoutSrc.indexOf('function applySaleFulfillmentUi');
  const fnEnd = checkoutSrc.indexOf('async function prepareSalesCheckout');
  const fnBody = checkoutSrc.slice(fnStart, fnEnd);
  assert.doesNotMatch(fnBody, /timeInput\.value\s*=/);
});
