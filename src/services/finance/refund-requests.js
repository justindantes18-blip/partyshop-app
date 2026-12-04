const crypto = require('crypto');
const { dbQuery, transactionQuery } = require('../../database/query');
const { withDbTransaction } = require('../../database/transaction');
const { refundWindow, orderRefundWindow } = require('../../../public/js/shared/payment-policy');
const { providerPaidAtSql } = require('../checkout/provider-payment-facts');
const provider = require('../checkout/paymongo-refunds');
const { createNotification } = require('../notifications/notifications');
const { recordAdminActivity } = require('../admin/admin-activity');
function refundNotificationType(refund = {}) {
  if (Number(refund.booking_id || 0) > 0) return 'refund_request_booking';
  if (Number(refund.sales_order_id || 0) > 0) return 'refund_request_sales_order';
  return 'refund_request';
}
const { queuePaymentRealtimeEventAfterCommit } = require('../realtime/payment-realtime');
const { queueSalesOrderRealtimeEventAfterCommit } = require('../realtime/sales-order-realtime');
const { REALTIME_EVENTS } = require('../realtime/realtime-events');
const fail = (message, statusCode = 409, code) => Object.assign(new Error(message), { statusCode, code });
const isSchemaMissing = error => error?.code === 'ER_BAD_FIELD_ERROR'
  || error?.code === 'ER_NO_SUCH_TABLE'
  || error?.errno === 1054
  || error?.errno === 1146;
const KINDS = new Set(['voluntary_cancellation', 'duplicate_payment', 'payment_error', 'consumer_remedy', 'other']);
const cents = value => Math.round(Number(value) * 100);
const preciseSqlTime = value => value ? value.replace('T', ' ').replace(/Z$/, '') : null;
function utc(value) {
  if (!value) return null;
  if (value instanceof Date || (typeof value === 'object' && typeof value.getTime === 'function' && typeof value.toISOString === 'function')) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function eligibility(row) { return refundWindow({ paidAt: utc(row.payment_paid_at), requestedAt: utc(row.request_effective_at), reason: row.request_kind }); }
function allocateRefund(amount, ledger, protectedAllocations = []) {
  let remaining = cents(amount);
  if (!Number.isSafeInteger(remaining) || remaining <= 0) throw fail('Enter a positive refund amount.', 400);
  const result = [];
  for (const row of ledger) {
    const used = protectedAllocations.filter(a => Number(a.transaction_id) === Number(row.id)).reduce((n, a) => n + cents(a.amount), 0);
    const capacity = Math.max(0, cents(row.amount || row.amount_paid) - used);
    const allocated = Math.min(remaining, capacity);
    if (allocated) result.push({ transaction_id: Number(row.id), amount: allocated / 100 });
    remaining -= allocated;
  }
  if (remaining) throw fail('This amount exceeds the captured payment available for refund.');
  return result;
}
const LEDGER_SELECT = `SELECT t.*, COALESCE(t.customer_id, b.customer_id, so.customer_id) AS owner_id,
  COALESCE(b.checkout_group_id, so.checkout_group_id) AS checkout_group_id,
  so.paid_at AS sales_order_paid_at
  FROM transactions t LEFT JOIN bookings b ON b.id = t.booking_id LEFT JOIN sales_orders so ON so.id = t.sales_order_id`;
async function lockCharge(connection, paymentId, sourceId) {
  // Every request for a charge takes the same transaction-row locks first.
  // No request or provider call can reserve an amount without these locks.
  const rows = await transactionQuery(connection, `${LEDGER_SELECT}
    WHERE ${paymentId ? 't.paymongo_payment_id = ?' : 't.id = ?'}
      AND COALESCE(NULLIF(t.amount, 0), t.amount_paid, 0) > 0 AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
      AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
    ORDER BY t.id FOR UPDATE`, [paymentId || sourceId]);
  if (!rows.length) throw fail('The successful payment could not be found.', 404);
  return rows;
}
async function lockLedgerForRequest(connection, ref = {}) {
  let rows = [];
  if (ref.booking_id) {
    rows = await transactionQuery(connection, `${LEDGER_SELECT}
      WHERE t.booking_id = ? AND (t.sales_order_id IS NULL OR t.sales_order_id = 0)
        AND COALESCE(NULLIF(t.amount, 0), t.amount_paid, 0) > 0 AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
        AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
      ORDER BY t.id FOR UPDATE`, [ref.booking_id]);
  } else if (ref.sales_order_id) {
    rows = await transactionQuery(connection, `${LEDGER_SELECT}
      WHERE t.sales_order_id = ?
        AND COALESCE(NULLIF(t.amount, 0), t.amount_paid, 0) > 0 AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
        AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
      ORDER BY t.id FOR UPDATE`, [ref.sales_order_id]);
  } else if (ref.paymongo_payment_id) {
    rows = await transactionQuery(connection, `${LEDGER_SELECT}
      WHERE t.paymongo_payment_id = ?
        AND COALESCE(NULLIF(t.amount, 0), t.amount_paid, 0) > 0 AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
        AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
      ORDER BY t.id FOR UPDATE`, [ref.paymongo_payment_id]);
  } else if (ref.source_transaction_id || ref.id) {
    rows = await transactionQuery(connection, `${LEDGER_SELECT}
      WHERE t.id = ?
        AND COALESCE(NULLIF(t.amount, 0), t.amount_paid, 0) > 0 AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
        AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
      ORDER BY t.id FOR UPDATE`, [ref.source_transaction_id || ref.id]);
  }
  if (!rows.length) throw fail('The successful payment could not be found.', 404);
  return rows;
}
async function protectedAllocations(connection, ids, excludeId = 0) {
  return transactionQuery(connection, `SELECT a.transaction_id, a.amount FROM refund_request_allocations a
    JOIN refund_requests r ON r.id = a.refund_request_id WHERE a.transaction_id IN (?) AND r.id <> ?
    AND r.status NOT IN ('rejected','failed') ORDER BY r.id, a.id FOR UPDATE`, [ids, excludeId]);
}
async function storeAllocations(connection, requestId, allocations) {
  await transactionQuery(connection, 'INSERT INTO refund_request_allocations (refund_request_id, transaction_id, amount) VALUES ?',
    [allocations.map(a => [requestId, a.transaction_id, a.amount])]);
}
async function notify(connection, row, message) {
  await createNotification({ user_role: 'customer', user_id: row.customer_id, title: 'Refund request update',
    message, type: refundNotificationType(row), ref_id: row.id || null }, connection);
  await createNotification({ user_role: 'backoffice', title: 'Refund request update',
    message: `Refund request #${row.id}: ${message}`, type: refundNotificationType(row), ref_id: row.id || null }, connection);
  if (row.booking_id) queuePaymentRealtimeEventAfterCommit(connection, { bookingId: row.booking_id, customerId: row.customer_id });
  if (row.sales_order_id) queueSalesOrderRealtimeEventAfterCommit(connection, {
    eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED, salesOrderId: row.sales_order_id, customerId: row.customer_id });
}
async function requestRefund(customerId, input) {
  const receivedAt = new Date().toISOString();
  const reason = String(input.reason || '').trim();
  const kind = String(input.request_kind || 'voluntary_cancellation');
  const requestedCents = cents(input.amount_requested);
  if (!Number.isSafeInteger(Number(input.transaction_id)) || Number(input.transaction_id) <= 0 || !KINDS.has(kind) || reason.length < 5 || reason.length > 2000 || !Number.isSafeInteger(requestedCents) || requestedCents <= 0) {
    throw fail('Choose a refund reason, explain your request, and enter a valid amount.', 400);
  }
  const sourceRows = await dbQuery(`${LEDGER_SELECT} WHERE t.id = ? AND COALESCE(t.customer_id,b.customer_id,so.customer_id) = ?`,
    [Number(input.transaction_id), customerId]);
  const source = sourceRows[0];
  if (!source) throw fail('Payment not found.', 404);

  const sourceAmount = Number(source.amount || source.amount_paid || 0);
  const sourceStatus = String(source.status || '').toLowerCase();
  const sourcePayStatus = String(source.payment_status || '').toLowerCase();
  const paidStatuses = new Set(['paid', 'partial', 'success', 'completed']);
  if (
    sourceAmount <= 0
    || String(source.payment_type || '').toLowerCase() === 'refund_adjustment'
    || ((sourceStatus || sourcePayStatus) && !paidStatuses.has(sourceStatus) && !paidStatuses.has(sourcePayStatus))
  ) {
    throw fail('Refund requests are only available after payment is successfully completed.', 400, 'ORDER_PAYMENT_NOT_COMPLETED');
  }

  if (kind === 'voluntary_cancellation' && source.booking_id) {
    const bookingRows = await dbQuery('SELECT id, cancellation_status FROM bookings WHERE id = ?', [source.booking_id]);
    const bStatus = String(bookingRows[0]?.cancellation_status || '').toLowerCase();
    if (!['pending', 'approved'].includes(bStatus)) {
      throw fail('Voluntary cancellation refunds for bookings must be requested through Cancel Booking under My Bookings.', 400);
    }
  }

  let verified = null;
  if (source.paymongo_payment_id) {
    try { verified = await provider.retrievePayment(source.paymongo_payment_id); } catch { /* Unknown time requires review. */ }
  }

  const isSalesOrderPayment = Number(source.sales_order_id) > 0 && !Number(source.booking_id);
  const verifiedOrSourcePaidAt = verified?.paidAt
    || utc(source.paid_at)
    || (!source.paymongo_payment_id && isSalesOrderPayment ? utc(source.sales_order_paid_at) : null);
  let effectiveWindow = null;
  if (isSalesOrderPayment) {
    const orderWin = orderRefundWindow({ paidAt: verifiedOrSourcePaidAt, requestedAt: receivedAt, isPaid: true });
    if (orderWin.status === 'missing_paid_at') {
      throw fail('Refund requests are only available after successful payment confirmation.', 400, 'ORDER_PAYMENT_NOT_CONFIRMED');
    }
    if (!orderWin.eligible) {
      throw fail('The 12-hour period for requesting a refund has already expired.', 400, 'REFUND_WINDOW_EXPIRED');
    }
    effectiveWindow = { eligibility: 'within_window', deadline: orderWin.deadline };
  }

  const window = effectiveWindow || refundWindow({ paidAt: verifiedOrSourcePaidAt, requestedAt: receivedAt, reason: kind });
  if (kind === 'voluntary_cancellation' && window.eligibility === 'outside_window') {
    throw fail('Voluntary refund requests must be submitted within 12 hours of verified payment.', 400);
  }

  return withDbTransaction(async connection => {
    const ledger = await lockLedgerForRequest(connection, {
      booking_id: source.booking_id || null,
      sales_order_id: source.sales_order_id || null,
      paymongo_payment_id: source.paymongo_payment_id || null,
      source_transaction_id: source.id
    });
    if (ledger.some(row => Number(row.owner_id) !== Number(customerId))) throw fail('Payment ownership requires staff review.');
    if (verified && !source.booking_id && cents(ledger.reduce((n, row) => n + Number(row.amount || row.amount_paid), 0)) !== Number(verified.payment.attributes.amount)) {
      throw fail('The captured payment allocations need staff reconciliation before a refund request.');
    }
    if (isSalesOrderPayment) {
      const existingForOrder = await transactionQuery(connection, `SELECT id, status FROM refund_requests WHERE customer_id = ?
        AND (sales_order_id = ? OR source_transaction_id = ?${source.checkout_group_id ? ' OR checkout_group_id = ?' : ''})
        AND status IN ('pending_review','approved','processing','manual_review','completed','rejected')
        ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        source.checkout_group_id
          ? [customerId, Number(source.sales_order_id), Number(source.id), Number(source.checkout_group_id)]
          : [customerId, Number(source.sales_order_id), Number(source.id)]);
      if (existingForOrder.length) {
        const existing = existingForOrder[0];
        const existingStatus = String(existing.status || '').toLowerCase();
        if (existingStatus === 'rejected') {
          throw fail(`Refund request #${existing.id} for this order was already reviewed and rejected.`, 409, 'REFUND_ALREADY_REJECTED');
        }
        if (existingStatus === 'completed') {
          throw fail(`Refund request #${existing.id} for this order has already been completed.`, 409, 'REFUND_ALREADY_COMPLETED');
        }
        return { id: existing.id, already_requested: true, existing_status: existingStatus };
      }
    }
    const prior = await transactionQuery(connection, `SELECT id FROM refund_requests WHERE customer_id = ?
      AND ${source.booking_id ? 'booking_id = ?' : (source.sales_order_id ? 'sales_order_id = ?' : (source.paymongo_payment_id ? 'paymongo_payment_id = ?' : 'source_transaction_id = ?'))}
      AND status IN ('pending_review','approved','processing','manual_review') ORDER BY id FOR UPDATE`,
      [customerId, source.booking_id || source.sales_order_id || source.paymongo_payment_id || source.id]);
    if (prior.length) return { id: prior[0].id, already_requested: true };
    const allocations = allocateRefund(requestedCents / 100, ledger,
      await protectedAllocations(connection, ledger.map(row => row.id)));
    const bookingId = ledger.find(row => row.booking_id)?.booking_id || null;
    const salesOrderId = ledger.find(row => row.sales_order_id)?.sales_order_id || null;
    const inserted = await transactionQuery(connection, `INSERT INTO refund_requests
      (customer_id, source_transaction_id, booking_id, sales_order_id, checkout_group_id, paymongo_payment_id,
       request_kind, reason, amount_requested, status, payment_paid_at, eligibility_deadline_at, request_effective_at, provider)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?)`,
      [customerId, source.id, bookingId, salesOrderId, source.checkout_group_id, source.paymongo_payment_id,
        kind, reason, requestedCents / 100, providerPaidAtSql(verifiedOrSourcePaidAt), providerPaidAtSql(window.deadline),
        preciseSqlTime(receivedAt), source.paymongo_payment_id ? 'paymongo' : 'manual']);
    await storeAllocations(connection, inserted.insertId, allocations);
    await notify(connection, { ...source, booking_id: bookingId, sales_order_id: salesOrderId,
      id: inserted.insertId, customer_id: customerId }, 'Submitted for staff review. Cancellation and refund decisions are separate.');
    return { id: inserted.insertId, status: 'pending_review', eligibility: window.eligibility };
  });
}
async function lockedRequest(connection, id) {
  // Read the immutable charge/booking reference without a lock, then lock the charge/ledger
  // before its request row to keep approval/processing/webhook order consistent.
  const refs = await transactionQuery(connection,
    'SELECT id, customer_id, booking_id, sales_order_id, paymongo_payment_id, source_transaction_id FROM refund_requests WHERE id = ?',
    [id]);
  if (!refs[0]) throw fail('Refund request not found.', 404);
  const ledger = await lockLedgerForRequest(connection, refs[0]);
  const rows = await transactionQuery(connection, 'SELECT * FROM refund_requests WHERE id = ? FOR UPDATE', [id]);
  return { row: rows[0], ledger };
}
async function decideRefund(id, reviewerId, input, actor = {}) {
  if (!['approve','reject'].includes(input.decision)) throw fail('Select approve or reject.', 400);
  const reason = String(input.decision_reason || '').trim();
  if (reason.length < 5 || reason.length > 2000) throw fail('Explain the refund decision.', 400);
  return withDbTransaction(async connection => {
    const { row, ledger } = await lockedRequest(connection, id);
    if (row.status !== 'pending_review') throw fail('This request has already been reviewed.');
    let approved = null;
    if (input.decision === 'approve') {
      approved = cents(input.amount_approved) / 100;
      if (!Number.isFinite(approved) || approved <= 0 || approved > Number(row.amount_requested)) throw fail('Approval must be positive and cannot exceed the requested amount.', 400);
      if (eligibility(row).eligibility !== 'within_window' && input.exception_reviewed !== true) {
        throw fail('Confirm manual review of the payment time or applicable exception before approving this request.');
      }

      // Preserve verified payment allocations if already established.
      // If none exist yet (e.g. historical request or direct creation), allocate across ledger transactions.
      const existingAllocations = await transactionQuery(connection,
        'SELECT id, transaction_id, amount FROM refund_request_allocations WHERE refund_request_id = ? ORDER BY id ASC',
        [row.id]
      );

      let eligibleLedger = [];
      if (existingAllocations.length > 0) {
        const eligibleTxnIds = new Set(existingAllocations.map(a => Number(a.transaction_id)));
        const matchedLedger = ledger.filter(r => eligibleTxnIds.has(Number(r.id)));
        if (!matchedLedger.length) {
          throw fail('Original payment allocation records cannot be verified against the payment ledger. Manual review is required.', 409);
        }
        eligibleLedger = matchedLedger.map(tx => {
          const origAlloc = existingAllocations.find(a => Number(a.transaction_id) === Number(tx.id));
          const origMax = origAlloc ? Number(origAlloc.amount) : 0;
          return {
            ...tx,
            amount: Math.min(Number(tx.amount || tx.amount_paid || 0), origMax)
          };
        });
      } else {
        eligibleLedger = ledger;
      }

      const allocations = allocateRefund(approved, eligibleLedger,
        await protectedAllocations(connection, eligibleLedger.map(r => r.id), row.id));

      const totalAllocatedCents = allocations.reduce((sum, a) => sum + cents(a.amount), 0);
      if (totalAllocatedCents !== cents(approved)) {
        throw fail('Allocated refund amounts do not equal the approved refund amount.', 400);
      }

      await transactionQuery(connection, 'DELETE FROM refund_request_allocations WHERE refund_request_id = ?', [row.id]);
      await storeAllocations(connection, row.id, allocations);
    }
    const status = input.decision === 'approve' ? 'approved' : 'rejected';
    await transactionQuery(connection, `UPDATE refund_requests SET status = ?, amount_approved = ?, reviewed_by = ?,
      reviewed_at = NOW(6), decision_reason = ? WHERE id = ?`, [status, approved, reviewerId, reason, id]);
    const actorName = String(actor.name || actor.full_name || 'Staff').trim() || 'Staff';
    const actorRole = String(actor.role || 'staff').trim();
    const amountLabel = approved != null ? `₱${approved.toFixed(2)}` : `₱${Number(row.amount_requested || 0).toFixed(2)}`;
    await recordAdminActivity({
      admin_id: reviewerId,
      admin_name: `${actorName} (${actorRole})`,
      action_type: status === 'approved' ? 'refund_approved' : 'refund_rejected',
      module: 'refunds',
      target_id: row.id,
      target_name: `Refund request #${row.id}`,
      details: `Refund #${row.id} ${status === 'approved' ? `approved for ${amountLabel}` : 'rejected'} (status: ${row.status} -> ${status}). Reason: ${reason}`
    }, connection);
    await notify(connection, row, status === 'approved'
      ? 'Your refund has been approved. Please choose your preferred claim method (In-Person Cash Claim or Online Refund — Manual Transfer) in My Refunds or My Bookings.'
      : 'The refund request was rejected.');
    return { id: row.id, status };
  });
}

async function applyProviderRefund(id, refund) {
  return withDbTransaction(async connection => {
    const { row } = await lockedRequest(connection, id);
    const attrs = refund?.attributes || {};
    if (!refund?.id || attrs.payment_id !== row.paymongo_payment_id || Number(attrs.amount) !== cents(row.amount_approved) ||
        attrs.currency !== 'PHP' || (row.provider_refund_id && row.provider_refund_id !== refund.id)) {
      throw fail('The provider refund does not match the approved charge and amount.');
    }
    if (row.status === 'completed') return { id: row.id, status: 'completed', duplicate: true };
    if (!row.processing_started_at || !['processing','manual_review','failed'].includes(row.status)) throw fail('Refund processing has not been authorized.');
    const providerStatus = String(attrs.status || 'unknown');
    if (row.status === 'failed' && ['pending', 'processing'].includes(providerStatus)) {
      return { id: row.id, status: 'failed', duplicate: true };
    }
    const status = providerStatus === 'succeeded' ? 'completed' : providerStatus === 'failed' ? 'failed' :
      ['pending','processing'].includes(providerStatus) ? 'processing' : 'manual_review';
    // Refund resource updated_at is provider-confirmed status time. Unknown
    // completion time remains null, never fabricated from local processing.
    const completedSeconds = Number(attrs.refunded_at || attrs.updated_at);
    const completedAt = status === 'completed' && Number.isSafeInteger(completedSeconds) && completedSeconds > 0 && completedSeconds * 1000 <= Date.now() + 300000
      ? providerPaidAtSql(new Date(completedSeconds * 1000).toISOString()) : null;
    await transactionQuery(connection, `UPDATE refund_requests SET status = ?, provider_refund_id = ?, provider_status = ?,
      refunded_at = ?, failure_reason = ? WHERE id = ?`, [status, refund.id, providerStatus, completedAt,
        status === 'failed' ? 'Provider confirmed refund failure.' : status === 'manual_review' ? 'Unknown provider status; reconcile before retrying.' : null, id]);
    if (status === 'completed') {
      const allocations = await transactionQuery(connection, `SELECT a.*, t.booking_id, t.sales_order_id, t.method, t.payment_method, t.source_type
        FROM refund_request_allocations a JOIN transactions t ON t.id = a.transaction_id WHERE a.refund_request_id = ? ORDER BY a.transaction_id`, [id]);
      for (const allocation of allocations) {
        await transactionQuery(connection, `INSERT INTO transactions
          (booking_id, sales_order_id, customer_id, receipt_no, payment_type, total_amount, amount, amount_paid,
           balance_after, method, payment_method, status, payment_status, transaction_date, paid_at, source_type, source_label)
          VALUES (?, ?, ?, ?, 'refund_adjustment', ?, ?, ?, 0, ?, ?, 'paid', 'paid', NOW(), ?, ?, ?)`,
          [allocation.booking_id, allocation.sales_order_id, row.customer_id, `REF-${id}-${allocation.transaction_id}`,
            -Number(allocation.amount), -Number(allocation.amount), -Number(allocation.amount), allocation.method || 'paymongo',
            allocation.payment_method || 'paymongo', completedAt,
            ['paymongo_cancelled_booking_capture','paymongo_cancelled_sales_order_capture'].includes(allocation.source_type)
              ? 'refund_cancelled_capture' : 'refund_adjustment',
            `Refund #${id} of transaction #${allocation.transaction_id}`]);
      }
      await notify(connection, row, 'PayMongo confirmed the refund. Product returns and restocking are handled separately.');
    } else if (row.status !== status) await notify(connection, row, status === 'failed' ? 'Provider processing failed; staff review is needed.' : 'Refund processing is awaiting provider confirmation.');
    return { id: row.id, status };
  });
}
async function processRefund(id, providerRefundId = null) {
  const request = await withDbTransaction(async connection => {
    const { row, ledger } = await lockedRequest(connection, id);
    if (row.status === 'completed') return row;
    if (!['approved','processing','manual_review'].includes(row.status)) throw fail('Approve this request before processing it.');
    allocateRefund(row.amount_approved, ledger, await protectedAllocations(connection, ledger.map(r => r.id), row.id));
    if (!row.paymongo_payment_id) throw fail('This payment requires manual reconciliation; no verified PayMongo charge is linked.');
    if (row.status === 'approved') {
      row.provider_request_key = `partyshop-refund-${row.id}-${crypto.randomUUID()}`;
      row.processing_started_at = new Date();
      await transactionQuery(connection, `UPDATE refund_requests SET status = 'processing', provider_request_key = ?,
        processing_started_at = NOW(6), provider_status = 'request_started' WHERE id = ?`, [row.provider_request_key, id]);
    }
    return row;
  });
  if (request.status === 'completed') return { id: request.id, status: 'completed' };
  try {
    const existingId = request.provider_refund_id || providerRefundId;
    if (!existingId && Date.now() - new Date(request.processing_started_at).getTime() >= 23 * 60 * 60 * 1000) {
      throw fail('The safe retry window ended. Reconcile the existing provider refund ID; do not create another refund.');
    }
    const refund = existingId ? await provider.retrieveRefund(existingId) : await provider.createRefund(request);
    return await applyProviderRefund(id, refund);
  } catch (error) {
    await dbQuery(`UPDATE refund_requests SET status = 'manual_review', failure_reason = ?
      WHERE id = ? AND status IN ('processing','manual_review')`,
      [`Provider outcome requires reconciliation (${error.response?.status || error.code || 'unknown'}). No new refund key will be generated.`, id]);
    throw fail('The refund outcome needs reconciliation. The amount remains protected against another refund.');
  }
}
async function handleRefundWebhook(resource) {
  if (!resource?.id) return { ignored: true };
  const attrs = resource?.attributes || {};
  const requestedId = Number(attrs.metadata?.partyshop_refund_request_id || 0);
  const rows = await dbQuery('SELECT id FROM refund_requests WHERE provider_refund_id = ? OR (id = ? AND paymongo_payment_id = ?)',
    [resource.id, requestedId, attrs.payment_id || null]);
  if (!rows[0]) return { ignored: true };
  return applyProviderRefund(rows[0].id, resource);
}
async function verifyApprovedSettlementAllocations(connection, row, ledger, id, { modeLabel = 'cash' } = {}) {
  if (row.status === 'completed') {
    throw fail('This refund request has already been completed and claimed.', 409);
  }
  if (row.status !== 'approved') {
    throw fail(modeLabel === 'cash'
      ? 'Only approved refund requests can be claimed as cash.'
      : `Only approved refund requests can be finalized as ${modeLabel}.`, 409);
  }
  if (row.provider_refund_id) {
    throw fail('This refund was already settled through an electronic provider refund.', 409);
  }

  if (row.request_kind === 'voluntary_cancellation' && row.booking_id) {
    const bookingRows = await transactionQuery(
      connection,
      'SELECT id, booking_code, status, cancellation_status FROM bookings WHERE id = ? FOR UPDATE',
      [row.booking_id]
    );
    const booking = bookingRows[0];
    if (!booking || String(booking.cancellation_status || '').toLowerCase() !== 'approved') {
      throw fail(`The booking cancellation request must be approved before releasing the ${modeLabel} refund.`, 409);
    }
  }

  const existingClaims = await transactionQuery(connection,
    'SELECT id FROM refund_cash_claims WHERE refund_request_id = ? FOR UPDATE',
    [id]
  );
  if (existingClaims.length) {
    throw fail('A cash claim has already been recorded for this refund request.', 409);
  }

  const amountApproved = Number(row.amount_approved);
  if (!Number.isFinite(amountApproved) || amountApproved <= 0) {
    throw fail('Approved refund amount must be positive.', 400);
  }

  const allocations = await transactionQuery(connection, `SELECT a.*, t.booking_id, t.sales_order_id, t.method, t.payment_method, t.source_type,
    t.status AS txn_status, t.payment_status AS txn_payment_status, t.amount AS txn_amount, t.amount_paid AS txn_amount_paid
    FROM refund_request_allocations a JOIN transactions t ON t.id = a.transaction_id WHERE a.refund_request_id = ? ORDER BY a.transaction_id`, [id]);
  if (!allocations.length) {
    throw fail('No payment allocations found for this refund request.', 409);
  }

  const allocationSumCents = allocations.reduce((sum, a) => sum + cents(a.amount), 0);
  if (allocationSumCents !== cents(amountApproved)) {
    throw fail(`The sum of payment allocations does not match the approved ${modeLabel} refund amount.`, 409);
  }

  for (const alloc of allocations) {
    if (Number(alloc.refund_request_id) !== Number(id)) {
      throw fail('Allocation record does not belong to this refund request.', 409);
    }
    const status = String(alloc.txn_status || alloc.txn_payment_status || alloc.status || alloc.payment_status || '').toLowerCase();
    if (!['paid','partial','success','completed'].includes(status)) {
      throw fail(`Allocation references an invalid or unconfirmed payment (#${alloc.transaction_id}).`, 409);
    }
  }

  const priorCompleted = await transactionQuery(connection, `SELECT a.transaction_id, SUM(a.amount) as total_refunded
    FROM refund_request_allocations a
    JOIN refund_requests r ON r.id = a.refund_request_id
    WHERE a.transaction_id IN (?) AND r.id <> ? AND r.status = 'completed'
    GROUP BY a.transaction_id`, [allocations.map(a => a.transaction_id), id]);
  for (const alloc of allocations) {
    const prior = priorCompleted.find(p => Number(p.transaction_id) === Number(alloc.transaction_id));
    const priorTotalCents = prior ? cents(prior.total_refunded) : 0;
    const allocCents = cents(alloc.amount);
    const ledgerTxn = ledger.find(l => Number(l.id) === Number(alloc.transaction_id));
    const maxAvailableCents = cents(ledgerTxn ? (ledgerTxn.amount || ledgerTxn.amount_paid) : (alloc.txn_amount || alloc.txn_amount_paid || alloc.amount_paid || alloc.amount || 0));
    if (priorTotalCents + allocCents > maxAvailableCents) {
      throw fail('One or more payment allocations have already been refunded and cannot be claimed again.', 409);
    }
  }

  return { amountApproved, allocations };
}

async function recordRefundLedgerAdjustments(connection, { id, row, allocations, receiptPrefix, method, labelBuilder }) {
  for (const allocation of allocations) {
    await transactionQuery(connection, `INSERT INTO transactions
      (booking_id, sales_order_id, customer_id, receipt_no, payment_type, total_amount, amount, amount_paid,
       balance_after, method, payment_method, status, payment_status, transaction_date, paid_at, source_type, source_label)
      VALUES (?, ?, ?, ?, 'refund_adjustment', ?, ?, ?, 0, ?, ?, 'paid', 'paid', NOW(), NOW(), ?, ?)`,
      [allocation.booking_id, allocation.sales_order_id, row.customer_id, `${receiptPrefix}-${id}-${allocation.transaction_id}`,
        -Number(allocation.amount), -Number(allocation.amount), -Number(allocation.amount), method,
        method,
        ['paymongo_cancelled_booking_capture','paymongo_cancelled_sales_order_capture'].includes(allocation.source_type)
          ? 'refund_cancelled_capture' : 'refund_adjustment',
        labelBuilder(allocation)]);
  }
}

async function claimCashRefund(id, staffUser = {}, input = {}) {
  const staffId = Number(staffUser.id || 0);
  const staffName = String(staffUser.name || staffUser.full_name || '').trim();
  const staffRole = String(staffUser.role || 'staff').trim();
  if (!staffId || !staffName) {
    throw fail('Authorized back-office staff credentials are required to release cash refunds.', 401);
  }

  const claimantName = String(input.claimant_name || '').trim();
  const idTypeChecked = String(input.id_type_checked || '').trim();
  const acknowledgmentReference = String(input.acknowledgment_reference || '').trim();
  const cashReceiptReference = String(input.cash_receipt_reference || '').trim();

  if (claimantName.length < 2) {
    throw fail('Please provide the full name of the claimant presenting valid identification.', 400);
  }
  if (idTypeChecked.length < 2) {
    throw fail('Please specify the accepted valid ID type inspected for this claim.', 400);
  }
  if (acknowledgmentReference.length < 2) {
    throw fail('An acknowledgment reference is required.', 400);
  }
  if (cashReceiptReference.length < 2) {
    throw fail('A cash voucher / receipt reference is required.', 400);
  }

  const idVerified = input.id_verified === true || input.id_verified === 'true';
  const acknowledgmentSigned = input.acknowledgment_signed === true || input.acknowledgment_signed === 'true';
  const cashHandedOver = input.cash_handed_over === true || input.cash_handed_over === 'true';

  if (!idVerified || !acknowledgmentSigned || !cashHandedOver) {
    throw fail('All three in-person verification confirmations (valid ID check, signed acknowledgment, and cash handover) are required before completing the claim.', 400);
  }

  return withDbTransaction(async connection => {
    const { row, ledger } = await lockedRequest(connection, id);

    // Check status / cancellation / existing cash claim FIRST so completed historical cash
    // claims with legacy NULL claim_method remain valid and return the clear duplicate-claim error.
    const { amountApproved, allocations } = await verifyApprovedSettlementAllocations(connection, row, ledger, id, { modeLabel: 'cash' });

    const rawMethod = String(row.claim_method || '').trim().toLowerCase();
    if (rawMethod === 'online_manual') {
      throw fail('This refund request is set to Online Refund (Manual Transfer). Switch the claim method to In-Person Cash Claim before releasing cash.', 409);
    }

    let onlineTransfers = [];
    try {
      onlineTransfers = await transactionQuery(connection,
        'SELECT id, transfer_status, finalized_at FROM refund_online_transfers WHERE refund_request_id = ? FOR UPDATE',
        [id]
      );
    } catch (error) {
      if (!isSchemaMissing(error)) throw error;
    }
    if (onlineTransfers.some(t => t.finalized_at || ['pending_verification', 'verified'].includes(String(t.transfer_status || '').toLowerCase()))) {
      throw fail('An online manual transfer is already active or finalized for this refund request.', 409);
    }

    if (Object.prototype.hasOwnProperty.call(row, 'claim_method') && rawMethod !== 'in_person_cash') {
      throw fail('Customer claim method must be set to In-Person Cash Claim (Walk-In) before releasing cash.', 409);
    }

    const duplicateRefs = await transactionQuery(connection,
      'SELECT id FROM refund_cash_claims WHERE acknowledgment_reference = ? OR cash_receipt_reference = ? FOR UPDATE',
      [acknowledgmentReference, cashReceiptReference]
    );
    if (duplicateRefs.length) {
      throw fail('The acknowledgment reference or cash receipt voucher has already been used.', 409);
    }

    const insertResult = await transactionQuery(connection, `INSERT INTO refund_cash_claims
      (refund_request_id, claimant_name, id_type_checked, identity_verified_by, identity_verified_at,
       acknowledgment_reference, acknowledgment_signed_at, cash_receipt_reference,
       amount_released, released_by, released_at, created_at)
      VALUES (?, ?, ?, ?, NOW(6), ?, NOW(6), ?, ?, ?, NOW(6), NOW(6))`,
      [id, claimantName, idTypeChecked, staffId, acknowledgmentReference, cashReceiptReference, amountApproved, staffId]);

    if (!insertResult?.insertId || insertResult.affectedRows !== 1) {
      throw fail('Failed to record cash refund claim.');
    }

    await recordRefundLedgerAdjustments(connection, {
      id,
      row,
      allocations,
      receiptPrefix: 'REF-CASH',
      method: 'cash',
      labelBuilder: allocation => `In-person cash refund #${id} (Ack: ${acknowledgmentReference}) for transaction #${allocation.transaction_id}`
    });

    await transactionQuery(connection, `UPDATE refund_requests
      SET status = 'completed',
          provider = 'in_person_cash',
          provider_status = 'cash_claimed',
          refunded_at = NOW(6)
      WHERE id = ?`, [id]);

    const amountFormatted = amountApproved.toFixed(2);
    const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : `charge`);

    await recordAdminActivity({
      admin_id: staffId,
      admin_name: `${staffName} (${staffRole})`,
      action_type: 'refund_cash_released',
      module: 'refunds',
      target_id: id,
      target_name: `Refund request #${id}`,
      details: `In-person cash refund completed for ₱${amountFormatted} on ${targetRef} (status: ${row.status} -> completed, Ack: ${acknowledgmentReference}, Voucher: ${cashReceiptReference}, ID: ${idTypeChecked}).`
    }, connection);

    await createNotification({
      user_role: 'customer',
      user_id: row.customer_id,
      title: 'Cash Refund Completed',
      message: `Your in-person cash refund of ₱${amountFormatted} for ${targetRef} has been released and completed at YUS Party Favors (Acknowledgment: ${acknowledgmentReference}, Voucher: ${cashReceiptReference}).`,
      type: refundNotificationType(row),
      ref_id: row.id || null
    }, connection);

    await createNotification({
      user_role: 'backoffice',
      title: 'Cash Refund Claimed',
      message: `${staffName} released ₱${amountFormatted} in cash to ${claimantName} (ID: ${idTypeChecked}) for refund request #${id} (Acknowledgment: ${acknowledgmentReference}, Voucher: ${cashReceiptReference}).`,
      type: refundNotificationType(row),
      ref_id: row.id || null
    }, connection);

    if (row.booking_id) queuePaymentRealtimeEventAfterCommit(connection, { bookingId: row.booking_id, customerId: row.customer_id });
    if (row.sales_order_id) queueSalesOrderRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED, salesOrderId: row.sales_order_id, customerId: row.customer_id });

    return {
      id,
      status: 'completed',
      cash_claim_id: insertResult.insertId,
      acknowledgment_reference: acknowledgmentReference,
      cash_receipt_reference: cashReceiptReference,
      amount_released: amountApproved,
      claimant_name: claimantName,
      id_type_checked: idTypeChecked,
      identity_verified_by: staffId,
      released_by: staffId,
      staff_name: staffName,
      claim_reference: acknowledgmentReference,
      amount_claimed: amountApproved
    };
  });
}

module.exports = {
  eligibility,
  utc,
  allocateRefund,
  requestRefund,
  decideRefund,
  claimCashRefund,
  processRefund,
  applyProviderRefund,
  handleRefundWebhook,
  LEDGER_SELECT,
  lockCharge,
  lockLedgerForRequest,
  lockedRequest,
  verifyApprovedSettlementAllocations,
  recordRefundLedgerAdjustments,
  notify,
  fail,
  cents,
  isSchemaMissing
};
