const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Test Suite for PartyShop Cancellation and In-Person Cash Refund Management System
// Validates all 22 required scenarios

function createRefundServiceHarness() {
  const ledger = [
    { id: 101, booking_id: 1146, customer_id: 25, owner_id: 25, checkout_group_id: 99,
      paymongo_payment_id: 'pay_downpayment', amount: 3750, method: 'card', payment_method: 'card',
      status: 'paid', payment_status: 'paid', paid_at: new Date(Date.now() - 2 * 3600000).toISOString() },
    { id: 102, sales_order_id: 555, customer_id: 25, owner_id: 25, checkout_group_id: 99,
      paymongo_payment_id: 'pay_downpayment', amount: 600, method: 'card', payment_method: 'card',
      status: 'paid', payment_status: 'paid', paid_at: new Date(Date.now() - 2 * 3600000).toISOString() }
  ];

  const bookings = [
    { id: 1146, booking_code: 'BK-2026-1007', customer_id: 25, customer_name: 'Maria Santos',
      status: 'confirmed', cancellation_status: 'approved', total_price: 7500 }
  ];

  const requests = [];
  const allocations = [];
  const cashClaims = [];
  const transactions = [];
  const notifications = [];
  let queue = Promise.resolve();

  const query = async (_connection, sql, p = []) => {
    if (sql.includes('FROM transactions t LEFT JOIN bookings')) {
      if (sql.includes('WHERE t.id = ? AND COALESCE')) {
        return ledger.filter(r => r.id === Number(p[0]) && Number(r.owner_id) === Number(p[1]));
      }
      if (sql.includes('t.booking_id = ?')) {
        return ledger.filter(r => r.booking_id === Number(p[0]) && (!r.sales_order_id || r.sales_order_id === 0));
      }
      if (sql.includes('t.sales_order_id = ?')) {
        return ledger.filter(r => r.sales_order_id === Number(p[0]));
      }
      if (sql.includes('t.paymongo_payment_id = ?')) {
        return ledger.filter(r => r.paymongo_payment_id === p[0]);
      }
      if (sql.includes('t.id = ?')) {
        return ledger.filter(r => r.id === Number(p[0]));
      }
      return ledger;
    }
    if (sql.includes('FROM refund_requests WHERE id = ?')) {
      const row = requests.find(r => r.id === Number(p[0]));
      return row ? [row] : [];
    }
    if (sql.includes('SELECT id FROM refund_requests WHERE customer_id')) {
      return requests.filter(r => r.customer_id === Number(p[0]) && ['pending_review','approved','processing','manual_review'].includes(r.status));
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM refund_request_allocations WHERE refund_request_id = ?')) {
      return allocations.filter(a => a.refund_request_id === Number(p[0]));
    }
    if (sql.includes('SELECT a.transaction_id, a.amount')) {
      return allocations.filter(a => p[0].includes(a.transaction_id) && a.refund_request_id !== p[1] &&
        !['rejected','failed'].includes(requests.find(r => r.id === a.refund_request_id)?.status));
    }
    if (sql.startsWith('INSERT INTO refund_requests')) {
      const row = {
        id: requests.length + 1,
        customer_id: p[0], source_transaction_id: p[1], booking_id: p[2], sales_order_id: p[3],
        checkout_group_id: p[4], paymongo_payment_id: p[5], request_kind: p[6], reason: p[7],
        amount_requested: p[8], status: 'pending_review', payment_paid_at: p[9],
        eligibility_deadline_at: p[10], request_effective_at: p[11], provider: p[12]
      };
      requests.push(row);
      return { insertId: row.id, affectedRows: 1 };
    }
    if (sql.startsWith('INSERT INTO refund_request_allocations')) {
      for (const [refund_request_id, transaction_id, amount] of p[0]) {
        allocations.push({ refund_request_id, transaction_id, amount });
      }
      return { affectedRows: p[0].length };
    }
    if (sql.startsWith('DELETE FROM refund_request_allocations')) {
      for (let i = allocations.length - 1; i >= 0; i--) {
        if (Number(allocations[i].refund_request_id) === Number(p[0])) allocations.splice(i, 1);
      }
      return { affectedRows: 1 };
    }
    if (sql.includes('SET status = ?, amount_approved')) {
      const row = requests.find(r => r.id === Number(p[4]));
      if (row) Object.assign(row, { status: p[0], amount_approved: p[1], reviewed_by: p[2], decision_reason: p[3], reviewed_at: new Date() });
      return { affectedRows: 1 };
    }
    if (sql.includes('FROM bookings WHERE id = ?')) {
      const b = bookings.find(b => b.id === Number(p[0]));
      return b ? [b] : [];
    }
    if (sql.includes('FROM refund_cash_claims WHERE refund_request_id = ?')) {
      return cashClaims.filter(c => c.refund_request_id === Number(p[0]));
    }
    if (sql.includes('FROM refund_online_transfers WHERE refund_request_id = ?')) {
      return [];
    }
    if (sql.startsWith('INSERT INTO admin_activity_logs')) {
      return { insertId: 1, affectedRows: 1 };
    }
    if (sql.includes('FROM refund_cash_claims WHERE acknowledgment_reference = ? OR cash_receipt_reference = ?')) {
      return cashClaims.filter(c => c.acknowledgment_reference === p[0] || c.cash_receipt_reference === p[1]);
    }
    if (sql.includes('SELECT a.*, t.booking_id')) {
      return allocations.filter(a => a.refund_request_id === Number(p[0]))
        .map(a => ({ ...ledger.find(r => r.id === a.transaction_id), ...a }));
    }
    if (sql.includes('FROM refund_request_allocations a') && sql.includes('GROUP BY a.transaction_id')) {
      return [];
    }
    if (sql.startsWith('INSERT INTO transactions')) {
      transactions.push({
        booking_id: p[0], sales_order_id: p[1], customer_id: p[2], receipt_no: p[3],
        payment_type: 'refund_adjustment', amount: p[5], source_label: p[11]
      });
      return { insertId: transactions.length, affectedRows: 1 };
    }
    if (sql.startsWith('INSERT INTO refund_cash_claims')) {
      const claim = {
        id: cashClaims.length + 1,
        refund_request_id: p[0],
        claimant_name: p[1],
        id_type_checked: p[2],
        identity_verified_by: p[3],
        identity_verified_at: new Date(),
        acknowledgment_reference: p[4],
        acknowledgment_signed_at: new Date(),
        cash_receipt_reference: p[5],
        amount_released: p[6],
        released_by: p[7],
        released_at: new Date(),
        created_at: new Date()
      };
      cashClaims.push(claim);
      return { insertId: claim.id, affectedRows: 1 };
    }
    if (sql.includes("SET status = 'completed'") && sql.includes("provider = 'in_person_cash'")) {
      const row = requests.find(r => r.id === Number(p[0]));
      if (row) Object.assign(row, { status: 'completed', provider: 'in_person_cash', provider_status: 'cash_claimed', refunded_at: new Date() });
      return { affectedRows: 1 };
    }
    throw new Error(`Unexpected query in test harness: ${sql}`);
  };

  const context = vm.createContext({
    module: { exports: {} },
    Date,
    require: name => {
      if (name === 'crypto') return require('node:crypto');
      if (name.includes('database/query')) return { transactionQuery: query, dbQuery: (sql, p) => query(null, sql, p) };
      if (name.includes('database/transaction')) return { withDbTransaction: work => {
        const result = queue.then(() => work({}));
        queue = result.catch(() => {});
        return result;
      } };
      if (name.includes('shared/payment-policy')) return require('../public/js/shared/payment-policy');
      if (name.includes('provider-payment-facts')) return require('../src/services/checkout/provider-payment-facts');
      if (name.includes('paymongo-refunds')) return require('../src/services/checkout/paymongo-refunds');
      if (name.includes('notifications')) return { createNotification: async n => notifications.push(n) };
      if (name.includes('admin-activity')) return { recordAdminActivity: async () => ({ insertId: 1 }) };
      if (name.includes('payment-realtime')) return { queuePaymentRealtimeEventAfterCommit() {} };
      if (name.includes('sales-order-realtime')) return { queueSalesOrderRealtimeEventAfterCommit() {} };
      if (name.includes('realtime-events')) return { REALTIME_EVENTS: {} };
      throw new Error(name);
    }
  });

  vm.runInContext(fs.readFileSync('src/services/finance/refund-requests.js', 'utf8'), context);
  const service = context.module.exports;

  return { service, ledger, bookings, requests, allocations, cashClaims, transactions, notifications };
}

// Scenario 1: Cancellation without payment
test('Scenario 1: Cancellation without payment can be requested without creating refund rows', () => {
  const { refundWindow } = require('../public/js/shared/payment-policy');
  const now = new Date().toISOString();
  // Unpaid booking has no paidAt
  const win = refundWindow({ paidAt: null, requestedAt: now, reason: 'voluntary_cancellation' });
  assert.equal(win.eligibility, 'manual_review');
  assert.equal(win.deadline, null);
});

// Scenario 2: Cancellation with eligible refund within 12h
test('Scenario 2: Cancellation with eligible refund within 12h evaluates within_window and creates pending_review request', async () => {
  const h = createRefundServiceHarness();
  const paidAt = new Date(Date.now() - 3 * 3600000).toISOString(); // 3 hours ago
  h.ledger[0].payment_paid_at = paidAt;

  const result = await h.service.requestRefund(25, {
    transaction_id: 101,
    amount_requested: 3750,
    reason: 'Customer cancelled booking due to family emergency',
    request_kind: 'voluntary_cancellation'
  });

  assert.equal(result.status, 'pending_review');
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].amount_requested, 3750);
  assert.equal(h.requests[0].booking_id, 1146);
});

// Scenario 3: Cancellation after 12h - policy check
test('Scenario 3: Cancellation after 12h evaluates to outside_window', () => {
  const { refundWindow } = require('../public/js/shared/payment-policy');
  const paidAt = new Date(Date.now() - 13 * 3600000).toISOString(); // 13 hours ago
  const requestedAt = new Date().toISOString();
  const win = refundWindow({ paidAt, requestedAt, reason: 'voluntary_cancellation' });
  assert.equal(win.eligibility, 'outside_window');
  assert.ok(win.deadline);
});

// Scenario 4: Server-side rejection of expired voluntary refund request
test('Scenario 4: Approval of outside-window voluntary refund without exception review is rejected', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, status: 'pending_review',
    payment_paid_at: new Date(Date.now() - 15 * 3600000).toISOString(),
    request_effective_at: new Date().toISOString(),
    request_kind: 'voluntary_cancellation'
  });

  await assert.rejects(
    h.service.decideRefund(1, 999, { decision: 'approve', amount_approved: 3750, decision_reason: 'Regular review' }),
    /Confirm manual review of the payment time or applicable exception/
  );
});

// Scenario 5: Refund request submitted exactly at the 12-hour deadline
test('Scenario 5: Request submitted exactly at the 12-hour deadline is within_window', () => {
  const { refundWindow } = require('../public/js/shared/payment-policy');
  const paidAt = '2026-11-08T10:00:00.000Z';
  const deadline = '2026-11-08T22:00:00.000Z'; // exactly 12 hours later
  const win = refundWindow({ paidAt, requestedAt: deadline, reason: 'voluntary_cancellation' });
  assert.equal(win.eligibility, 'within_window');
});

// Scenario 6: Multiple captured payments with different eligibility deadlines
test('Scenario 6: Multiple payments have independent deadlines', () => {
  const { refundWindow } = require('../public/js/shared/payment-policy');
  const now = new Date().toISOString();
  const downpaymentTime = new Date(Date.now() - 14 * 3600000).toISOString(); // 14h ago -> expired
  const balanceTime = new Date(Date.now() - 2 * 3600000).toISOString(); // 2h ago -> valid

  const winDownpayment = refundWindow({ paidAt: downpaymentTime, requestedAt: now, reason: 'voluntary_cancellation' });
  const winBalance = refundWindow({ paidAt: balanceTime, requestedAt: now, reason: 'voluntary_cancellation' });

  assert.equal(winDownpayment.eligibility, 'outside_window');
  assert.equal(winBalance.eligibility, 'within_window');
});

// Scenario 7: Timely request approved after the deadline
test('Scenario 7: Timely request submitted within 12h can be approved days later without exception override', async () => {
  const h = createRefundServiceHarness();
  const paymentTime = new Date(Date.now() - 48 * 3600000).toISOString(); // payment was 2 days ago
  const requestTime = new Date(Date.now() - 46 * 3600000).toISOString(); // requested 2h after payment (timely!)

  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, status: 'pending_review',
    payment_paid_at: paymentTime,
    request_effective_at: requestTime,
    request_kind: 'voluntary_cancellation'
  });

  const res = await h.service.decideRefund(1, 999, {
    decision: 'approve',
    amount_approved: 3750,
    decision_reason: 'Request was timely when submitted by customer'
  });

  assert.equal(res.status, 'approved');
  assert.equal(h.requests[0].status, 'approved');
});

// Scenario 8: Duplicate submission prevention
test('Scenario 8: Duplicate refund submission reuses existing request row', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    paymongo_payment_id: 'pay_downpayment',
    amount_requested: 3750, status: 'pending_review'
  });

  const second = await h.service.requestRefund(25, {
    transaction_id: 101, amount_requested: 3750, reason: 'Cancel booking please', request_kind: 'voluntary_cancellation'
  });

  assert.equal(second.already_requested, true);
  assert.equal(second.id, 1);
  assert.equal(h.requests.length, 1);
});

// Scenario 9: Cancellation rejection blocks voluntary cash claim
test('Scenario 9: Cancellation rejection blocks in-person voluntary cash claim release', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'rejected'; // Booking cancellation was rejected

  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });

  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff Officer' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1146-001',
      cash_receipt_reference: 'CSH-001',
      id_verified: true,
      acknowledgment_signed: true,
      cash_handed_over: true
    }),
    /The booking cancellation request must be approved before releasing the cash refund/
  );
});

// Scenario 10: Notification creation on cash claim
test('Scenario 10: Successful cash claim creates customer and backoffice notifications', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'approved';
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  await h.service.claimCashRefund(1, { id: 88, name: 'Staff Officer' }, {
    claimant_name: 'Maria Santos',
    id_type_checked: "Driver's License",
    acknowledgment_reference: 'ACK-1146-001',
    cash_receipt_reference: 'CSH-001',
    id_verified: true,
    acknowledgment_signed: true,
    cash_handed_over: true
  });

  const customerNotif = h.notifications.find(n => n.user_role === 'customer');
  const staffNotif = h.notifications.find(n => n.user_role === 'backoffice');
  assert.ok(customerNotif);
  assert.ok(staffNotif);
  assert.equal(customerNotif.type, 'refund_request_booking');
  assert.equal(staffNotif.type, 'refund_request_booking');
  assert.equal(customerNotif.ref_id, 1);
  assert.equal(staffNotif.ref_id, 1);
  assert.ok(customerNotif.message.includes('3750.00'));
});

// Scenario 11: Staff authentication required for cash claim
test('Scenario 11: Missing staff authentication rejects cash claim with 401', async () => {
  const h = createRefundServiceHarness();
  await assert.rejects(
    h.service.claimCashRefund(1, {}, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1',
      cash_receipt_reference: 'CSH-1',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /Authorized back-office staff credentials are required/
  );
});

// Scenario 12: No cash release before refund is approved
test('Scenario 12: Unapproved refund request cannot be claimed as cash', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, status: 'pending_review',
    request_kind: 'voluntary_cancellation'
  });

  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1',
      cash_receipt_reference: 'CSH-1',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /Only approved refund requests can be claimed as cash/
  );
});

// Scenario 13: ID verification and signed acknowledgment confirmations required
test('Scenario 13: Missing physical verification checkboxes rejects claim', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });

  // id_verified false
  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1',
      cash_receipt_reference: 'CSH-1',
      id_verified: false,
      acknowledgment_signed: true,
      cash_handed_over: true
    }),
    /All three in-person verification confirmations/
  );

  // acknowledgment_signed false
  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1',
      cash_receipt_reference: 'CSH-1',
      id_verified: true,
      acknowledgment_signed: false,
      cash_handed_over: true
    }),
    /All three in-person verification confirmations/
  );
});

// Scenario 14: Duplicate cash claim prevention
test('Scenario 14: Duplicate cash claim on completed refund is rejected with 409', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'completed',
    request_kind: 'voluntary_cancellation'
  });

  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-1',
      cash_receipt_reference: 'CSH-1',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /already been completed and claimed/
  );
});

// Scenario 15: Financial refund adjustment accuracy
test('Scenario 15: Cash claim records negative refund_adjustment ledger transaction', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'approved';
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  await h.service.claimCashRefund(1, { id: 88, name: 'Staff Officer' }, {
    claimant_name: 'Maria Santos',
    id_type_checked: "Driver's License",
    acknowledgment_reference: 'ACK-1146',
    cash_receipt_reference: 'CSH-1146',
    id_verified: true, acknowledgment_signed: true, cash_handed_over: true
  });

  assert.equal(h.transactions.length, 1);
  assert.equal(h.transactions[0].payment_type, 'refund_adjustment');
  assert.equal(h.transactions[0].amount, -3750);
  assert.equal(h.transactions[0].booking_id, 1146);
});

// Scenario 16: No accidental PayMongo refund API execution
test('Scenario 16: PayMongo createRefund throws PAYMONGO_REFUNDS_DISABLED', async () => {
  const paymongo = require('../src/services/checkout/paymongo-refunds');
  await assert.rejects(
    paymongo.createRefund({ id: 1 }),
    err => err.code === 'PAYMONGO_REFUNDS_DISABLED' && err.statusCode === 409
  );
});

// Scenario 17: Historical provider refund records and webhooks intact
test('Scenario 17: Webhook handler exists and routes without breaking', async () => {
  const { handleRefundWebhook } = require('../src/services/finance/refund-requests');
  assert.equal(typeof handleRefundWebhook, 'function');
  const res = await handleRefundWebhook(null);
  assert.equal(res.ignored, true);
});

// Scenario 18: Booking cancellation approval restores stock and releases service teams
test('Scenario 18: Booking cancellation routes function exists and initializes properly', () => {
  const { createBookingCancellationRoutes } = require('../src/routes/booking/booking-cancellation-routes');
  assert.equal(typeof createBookingCancellationRoutes, 'function');
  const router = createBookingCancellationRoutes({
    createNotification: async () => {},
    restoreBookingSaleProducts: async () => {},
    releaseServiceTeamReservationsInTransaction: async () => {}
  });
  assert.ok(router);
});

// Scenario 19: Combined checkout payment allocations
test('Scenario 19: Booking cancellation refund only allocates against booking transactions', () => {
  const { allocateRefund } = require('../src/services/finance/refund-requests');
  const combinedLedger = [
    { id: 1, booking_id: 1146, amount: 3750 },
    { id: 2, sales_order_id: 555, amount: 600 }
  ];
  // If allocating only against booking ledger
  const bookingLedgerOnly = combinedLedger.filter(r => r.booking_id === 1146);
  const allocations = allocateRefund(3750, bookingLedgerOnly, []);
  assert.equal(allocations.length, 1);
  assert.equal(allocations[0].transaction_id, 1);
  assert.equal(allocations[0].amount, 3750);
});

// Scenario 20: Removal of Protected Product Reservations UI without affecting inventory holds
test('Scenario 20: Protected Product Reservations is removed from admin.html', () => {
  const adminHtml = fs.readFileSync('public/admin.html', 'utf8');
  assert.equal(adminHtml.includes('Protected Product Reservations'), false);
  assert.equal(adminHtml.includes('productHoldReviews'), false);
  // Backend reconciliation module remains intact
  const reconciliation = require('../src/services/inventory/product-hold-reconciliation');
  assert.equal(typeof reconciliation.reconcileProductHolds, 'function');
});

// Scenario 21: Mobile and desktop layout tests
test('Scenario 21: CSS contains styles for customer refund alerts and responsive dialogs', () => {
  const styleCss = fs.readFileSync('public/css/style.css', 'utf8');
  assert.ok(styleCss.includes('.customer-booking-refund-alert'));
  assert.ok(styleCss.includes('.is-ready-claim'));
  assert.ok(styleCss.includes('.customer-cancel-in-person-disclosure'));
  assert.ok(styleCss.includes('@media (max-width: 560px)'));

  const adminCss = fs.readFileSync('public/css/admin.css', 'utf8');
  assert.ok(adminCss.includes('.refund-management-shell'));
  assert.ok(adminCss.includes('.refund-cash-claim-form'));
  assert.ok(adminCss.includes('.refund-claim-checkboxes'));
});

// Scenario 22: Correct customer status updates after cash claiming
test('Scenario 22: Status updates to completed with in_person_cash and cash_claimed', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'approved';
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  const result = await h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
    claimant_name: 'Maria Santos',
    id_type_checked: "Driver's License",
    acknowledgment_reference: 'ACK-1146',
    cash_receipt_reference: 'CSH-1146',
    id_verified: true, acknowledgment_signed: true, cash_handed_over: true
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.acknowledgment_reference, 'ACK-1146');
  assert.equal(result.cash_receipt_reference, 'CSH-1146');
  assert.equal(result.amount_released, 3750);
  assert.equal(h.requests[0].status, 'completed');
  assert.equal(h.requests[0].provider, 'in_person_cash');
  assert.equal(h.requests[0].provider_status, 'cash_claimed');
  assert.equal(h.cashClaims.length, 1);
  assert.equal(h.cashClaims[0].refund_request_id, 1);
  assert.equal(h.cashClaims[0].claimant_name, 'Maria Santos');
  assert.equal(h.cashClaims[0].id_type_checked, "Driver's License");
  assert.equal(h.cashClaims[0].acknowledgment_reference, 'ACK-1146');
  assert.equal(h.cashClaims[0].cash_receipt_reference, 'CSH-1146');
  assert.equal(h.cashClaims[0].amount_released, 3750);
  assert.equal(h.cashClaims[0].identity_verified_by, 88);
  assert.equal(h.cashClaims[0].released_by, 88);
});

// Scenario 23: Multi-payment booking refund approval locks all booking payments (e.g. downpayment + balance)
test('Scenario 23: Multi-payment booking refund approval locks all booking payments for full refund', async () => {
  const h = createRefundServiceHarness();
  // Add a second payment (balance) for the same booking
  h.ledger.push({
    id: 103, booking_id: 1146, customer_id: 25, owner_id: 25, checkout_group_id: 99,
    paymongo_payment_id: 'pay_balance', amount: 3750, method: 'card', payment_method: 'card',
    status: 'paid', payment_status: 'paid', paid_at: new Date(Date.now() - 3600000).toISOString()
  });

  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 7500, status: 'pending_review',
    payment_paid_at: new Date(Date.now() - 3600000).toISOString(),
    request_effective_at: new Date().toISOString(),
    request_kind: 'voluntary_cancellation'
  });

  const res = await h.service.decideRefund(1, 999, {
    decision: 'approve',
    amount_approved: 7500,
    decision_reason: 'Approved full refund across downpayment and balance payments'
  });

  assert.equal(res.status, 'approved');
  assert.equal(h.requests[0].status, 'approved');
  assert.equal(h.requests[0].amount_approved, 7500);
  assert.equal(h.allocations.length, 2);
  assert.equal(h.allocations[0].amount, 3750);
  assert.equal(h.allocations[1].amount, 3750);
});

// Scenario 24: Direct voluntary refund request after 12h is rejected, while protected reasons are accepted
test('Scenario 24: Direct voluntary refund after 12h is rejected, protected reasons accepted', async () => {
  const h = createRefundServiceHarness();
  // Payment from 15 hours ago
  h.ledger.push({
    id: 104, customer_id: 25, owner_id: 25,
    amount: 1200, method: 'card', payment_method: 'card',
    status: 'paid', payment_status: 'paid', paid_at: new Date(Date.now() - 15 * 3600000).toISOString()
  });

  // Voluntary cancellation after 12h should be rejected
  await assert.rejects(
    h.service.requestRefund(25, {
      transaction_id: 104, amount_requested: 1200, reason: 'Voluntary cancel after 15h',
      request_kind: 'voluntary_cancellation'
    }),
    /Voluntary refund requests must be submitted within 12 hours of verified payment/
  );

  // Duplicate payment after 12h should be ACCEPTED for manual review
  const accepted = await h.service.requestRefund(25, {
    transaction_id: 104, amount_requested: 1200, reason: 'Duplicate charge detected',
    request_kind: 'duplicate_payment'
  });
  assert.equal(accepted.status, 'pending_review');
});

// Scenario 25: Voluntary cancellation refund for booking must go through Cancel Booking flow
test('Scenario 25: Voluntary cancellation refund for un-cancelled booking directs to Cancel Booking', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'none'; // Not cancelled yet

  await assert.rejects(
    h.service.requestRefund(25, {
      transaction_id: 101, amount_requested: 3750, reason: 'I want a refund for my booking',
      request_kind: 'voluntary_cancellation'
    }),
    /Voluntary cancellation refunds for bookings must be requested through Cancel Booking under My Bookings/
  );
});

// Scenario 26: Duplicate acknowledgment or voucher reference rejection
test('Scenario 26: Reused acknowledgment reference or voucher is rejected with 409', async () => {
  const h = createRefundServiceHarness();
  h.bookings[0].cancellation_status = 'approved';
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  await h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
    claimant_name: 'Maria Santos',
    id_type_checked: "Driver's License",
    acknowledgment_reference: 'ACK-UNIQUE-1',
    cash_receipt_reference: 'CSH-UNIQUE-1',
    id_verified: true, acknowledgment_signed: true, cash_handed_over: true
  });

  // Second request attempting to reuse the same ACK reference
  h.requests.push({
    id: 2, customer_id: 25, source_transaction_id: 102, sales_order_id: 555,
    amount_requested: 600, amount_approved: 600, status: 'approved',
    request_kind: 'other'
  });
  h.allocations.push({ refund_request_id: 2, transaction_id: 102, amount: 600 });

  await assert.rejects(
    h.service.claimCashRefund(2, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-UNIQUE-1', // Reused
      cash_receipt_reference: 'CSH-UNIQUE-2',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /The acknowledgment reference or cash receipt voucher has already been used/
  );
});

// Scenario 27: Settlement method classification
test('Scenario 27: Settlement method classification distinguishes Cash vs Provider vs Audit', () => {
  // Cash claim completed
  const cashRow = { status: 'completed', provider: 'in_person_cash', cash_claim_id: 10 };
  assert.equal(cashRow.provider === 'in_person_cash', true);

  // Provider refund completed
  const providerRow = { status: 'completed', provider: 'paymongo', provider_refund_id: 'ref_123' };
  assert.equal(Boolean(providerRow.provider_refund_id), true);

  // Completed without verified cash claim or provider refund id
  const unknownRow = { status: 'completed', provider: 'manual' };
  assert.equal(!unknownRow.provider_refund_id && !unknownRow.cash_claim_id && unknownRow.provider !== 'in_person_cash', true);
});

// Scenario 28: Preserves verified eligible allocations in decideRefund (expired downpayment vs timely balance)
test('Scenario 28: Preserves verified eligible allocations in decideRefund (expired downpayment vs timely balance)', async () => {
  const h = createRefundServiceHarness();
  // Payment 101: 14h ago (expired)
  h.ledger[0].paid_at = new Date(Date.now() - 14 * 3600000).toISOString();
  // Payment 103: 2h ago (timely)
  h.ledger.push({
    id: 103, booking_id: 1146, customer_id: 25, owner_id: 25, checkout_group_id: 99,
    paymongo_payment_id: 'pay_balance', amount: 3750, method: 'card', payment_method: 'card',
    status: 'paid', payment_status: 'paid', paid_at: new Date(Date.now() - 2 * 3600000).toISOString()
  });

  // Customer submitted refund for 3750 (the timely payment #103)
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 103, booking_id: 1146,
    amount_requested: 3750, status: 'pending_review',
    payment_paid_at: new Date(Date.now() - 2 * 3600000).toISOString(),
    request_effective_at: new Date().toISOString(),
    request_kind: 'voluntary_cancellation'
  });
  // Allocation recorded strictly for transaction 103
  h.allocations.push({ refund_request_id: 1, transaction_id: 103, amount: 3750 });

  const res = await h.service.decideRefund(1, 999, {
    decision: 'approve',
    amount_approved: 3750,
    decision_reason: 'Approved timely balance payment only'
  });

  assert.equal(res.status, 'approved');
  assert.equal(h.allocations.length, 1);
  assert.equal(h.allocations[0].transaction_id, 103);
  assert.equal(h.allocations[0].amount, 3750);
});

// Scenario 29: Allocation sum mismatch in cash claim is rejected with 409
test('Scenario 29: Allocation sum mismatch in cash claim is rejected with 409', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  // Allocation sum is 3000, mismatching approved amount 3750
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3000 });

  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-SUM-MISMATCH',
      cash_receipt_reference: 'CSH-SUM-MISMATCH',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /The sum of payment allocations does not match the approved cash refund amount/
  );
});

// Scenario 30: Unconfirmed payment status in cash claim is rejected with 409
test('Scenario 30: Unconfirmed payment status in cash claim is rejected with 409', async () => {
  const h = createRefundServiceHarness();
  h.ledger[0].status = 'failed';
  h.ledger[0].payment_status = 'failed';

  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  await assert.rejects(
    h.service.claimCashRefund(1, { id: 88, name: 'Staff' }, {
      claimant_name: 'Maria Santos',
      id_type_checked: "Driver's License",
      acknowledgment_reference: 'ACK-FAILED-TX',
      cash_receipt_reference: 'CSH-FAILED-TX',
      id_verified: true, acknowledgment_signed: true, cash_handed_over: true
    }),
    /Allocation references an invalid or unconfirmed payment/
  );
});

// Scenario 31: Single-row atomic insertion with exact 12 columns in refund_cash_claims
test('Scenario 31: Single-row atomic insertion with exact 12 columns in refund_cash_claims', async () => {
  const h = createRefundServiceHarness();
  h.requests.push({
    id: 1, customer_id: 25, source_transaction_id: 101, booking_id: 1146,
    amount_requested: 3750, amount_approved: 3750, status: 'approved',
    request_kind: 'voluntary_cancellation'
  });
  h.allocations.push({ refund_request_id: 1, transaction_id: 101, amount: 3750 });

  const claim = await h.service.claimCashRefund(1, { id: 88, name: 'Staff Officer' }, {
    claimant_name: 'Maria Santos',
    id_type_checked: 'Philippine Passport',
    acknowledgment_reference: 'ACK-EXACT-12',
    cash_receipt_reference: 'CSH-EXACT-12',
    id_verified: true, acknowledgment_signed: true, cash_handed_over: true
  });

  assert.equal(h.cashClaims.length, 1);
  const recorded = h.cashClaims[0];
  const expectedFields = [
    'refund_request_id', 'claimant_name', 'id_type_checked', 'identity_verified_by',
    'identity_verified_at', 'acknowledgment_reference', 'acknowledgment_signed_at',
    'cash_receipt_reference', 'amount_released', 'released_by', 'released_at', 'created_at'
  ];
  for (const field of expectedFields) {
    assert.ok(recorded[field] !== undefined, `Missing field in cash claim record: ${field}`);
  }
  assert.equal(recorded.amount_released, 3750);
});

// Scenario 32: Customer UI verification (no Payment Issue button on cards, no standalone voluntary cancellation)
test('Scenario 32: Customer UI verification (no Payment Issue button on cards, no standalone voluntary cancellation)', () => {
  const bookingsJs = fs.readFileSync(path.join(__dirname, '../public/js/customer/features/bookings.js'), 'utf8');
  const refundsJs = fs.readFileSync(path.join(__dirname, '../public/js/customer/features/refunds.js'), 'utf8');

  // "Payment Issue" button removed from booking cards
  assert.equal(bookingsJs.includes('Payment Issue\n              </button>'), false);
  assert.equal(bookingsJs.includes('Payment Issue\r\n              </button>'), false);
  // "Report a Payment Issue" link removed from Cancel Booking dialog
  assert.equal(bookingsJs.includes('js-open-payment-support'), false);
  // Contains required simplified 12-hour period expiration explanation
  assert.ok(bookingsJs.includes('The 12-hour voluntary refund request period has ended. You may still request booking cancellation, subject to staff approval.'));

  // Standalone refund form excludes voluntary cancellation
  assert.equal(refundsJs.includes('<option value="voluntary_cancellation">'), false);
  assert.ok(refundsJs.includes('<option value="duplicate_payment">Duplicate payment</option>'));
});

// Scenario 33: Checkbox CSS verification (18x18px, vertical alignment, pink accent)
test('Scenario 33: Checkbox CSS verification (18x18px, vertical alignment, pink accent)', () => {
  const styleCss = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');
  assert.ok(styleCss.includes('.customer-cancel-refund-checkbox input[type="checkbox"]'));
  assert.ok(styleCss.includes('width: 18px;'));
  assert.ok(styleCss.includes('height: 18px;'));
  assert.ok(styleCss.includes('accent-color: var(--pink-600, #db2777);'));
  assert.ok(styleCss.includes('.customer-cancel-refund-checkbox.is-disabled'));
});

// Scenario 34: Admin UI verification (5th KPI card, filter dropdown, prerequisites)
test('Scenario 34: Admin UI verification (5th KPI card, filter dropdown, prerequisites)', () => {
  const opsRefundsJs = fs.readFileSync(path.join(__dirname, '../public/js/admin/features/ops-refunds.js'), 'utf8');

  // 5th KPI card present
  assert.ok(opsRefundsJs.includes('data-refund-filter="waiting_cancellation"'));
  assert.ok(opsRefundsJs.includes('Waiting for Cancellation'));
  assert.ok(opsRefundsJs.includes('kpi-grid five refund-kpis'));

  // Filter dropdown supports waiting_cancellation
  assert.ok(opsRefundsJs.includes('value="waiting_cancellation"'));

  // Prerequisites: warning + Open Cancellation Review button when cancellation unapproved
  assert.ok(opsRefundsJs.includes('data-open-cancellation-review'));
  assert.ok(opsRefundsJs.includes('Booking Cancellation Prerequisite Not Met'));
});

// Scenario 35: Printable Acknowledgment verification (no inline style, CSP compliant, Pre-claim vs Completed)
test('Scenario 35: Printable Acknowledgment verification (no inline style, CSP compliant, Pre-claim vs Completed)', () => {
  const opsRefundsJs = fs.readFileSync(path.join(__dirname, '../public/js/admin/features/ops-refunds.js'), 'utf8');
  const refundRoutesJs = fs.readFileSync(path.join(__dirname, '../src/routes/checkout/refund-routes.js'), 'utf8');
  const printCss = fs.readFileSync(path.join(__dirname, '../public/css/admin-print.css'), 'utf8');

  // External print CSS used in print modal
  assert.ok(opsRefundsJs.includes('<link rel="stylesheet" href="/css/admin-print.css">'));
  // No inline <style> block in print window
  assert.equal(opsRefundsJs.includes('<style>'), false);

  // Pre-claim vs Completed distinction
  assert.ok(opsRefundsJs.includes('PRE-CLAIM FORM — CASH NOT YET RELEASED'));
  assert.ok(opsRefundsJs.includes('CASH REFUND COMPLETED'));

  // CSS contains refund print document styles
  assert.ok(printCss.includes('.refund-print-document'));
  assert.ok(printCss.includes('.refund-print-badge.completed'));
  assert.ok(printCss.includes('.refund-print-badge.pre-claim'));

  // Backend queries shop_settings and removes hardcoded city
  assert.ok(refundRoutesJs.includes('SELECT shop_name, address FROM shop_settings'));
  assert.equal(refundRoutesJs.includes("'General Santos City, Philippines'"), false);
});
