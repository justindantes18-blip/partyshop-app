const express = require('express');
const multer = require('multer');
const { requireCustomer, requireBackOffice, getBackOfficeActor } = require('../../middleware/auth');
const { dbQuery } = require('../../database/query');
const {
  eligibility,
  utc,
  requestRefund,
  decideRefund,
  claimCashRefund,
  processRefund,
  LEDGER_SELECT,
  isSchemaMissing
} = require('../../services/finance/refund-requests');
const { orderRefundWindow } = require('../../../public/js/shared/payment-policy');
const {
  selectCustomerClaimMethod,
  changeAdminClaimMethod,
  recordOnlineTransfer,
  verifyOnlineTransfer,
  finalizeOnlineRefund,
  resolveOnlineTransferProof
} = require('../../services/finance/refund-claim-methods');
const { logServerError } = require('../../utils/shared/logger');
const { sendSafeApiError } = require('../../middleware/errors');
const {
  MAX_ATTACHMENT_BYTES,
  claimReadiness,
  conversationState,
  normalizeClaimMethod,
  resolveEffectiveClaimMethod,
  presentClaimMethodLabel,
  claimMethodLocked
} = require('../../services/finance/refund-conversation');

const refundRoutes = express.Router();

const uploadProof = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1, fields: 12, parts: 14, fieldSize: 16 * 1024 }
});

function parseProofUpload(req, res, next) {
  uploadProof.single('proof_image')(req, res, error => {
    if (!error) return next();
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      message: tooLarge ? 'Proof images must be 5 MB or smaller.' : 'The transfer proof image could not be processed.'
    });
  });
}

function presentRefundRow(row) {
  const claimMethod = resolveEffectiveClaimMethod(row);
  const state = conversationState(row);
  return {
    ...row,
    claim_method: normalizeClaimMethod(row.claim_method),
    effective_claim_method: claimMethod,
    claim_method_label: presentClaimMethodLabel(row),
    claim_method_locked: claimMethodLocked(row),
    amount_transferred: row.amount_transferred == null ? null : Number(row.amount_transferred),
    has_transfer_proof: Boolean(row.proof_attachment_key),
    eligibility: eligibility(row).eligibility,
    claim_ready: claimReadiness(row).ready,
    state_label: state.label,
    state_key: state.key
  };
}

const action = handler => async (req, res) => {
  try { return res.json(await handler(req)); }
  catch (error) {
    return sendSafeApiError(res, error, {
      req,
      fallbackMessage: 'Unable to complete the refund request. Please try again.',
      operation: 'refund request'
    });
  }
};

const sendProofImage = async (req, res) => {
  try {
    const file = await resolveOnlineTransferProof(req.params.id, req.authUser);
    res.set({
      'Content-Type': file.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="online-transfer-proof"',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox"
    });
    return res.sendFile(file.path, { dotfiles: 'deny' }, error => {
      if (error && !res.headersSent) res.status(404).json({ success: false, code: 'PROOF_NOT_FOUND', message: 'Transfer proof not found.' });
    });
  } catch (error) {
    return sendSafeApiError(res, error, {
      req,
      fallbackMessage: 'Unable to load the transfer proof.',
      operation: 'online transfer proof'
    });
  }
};
refundRoutes.get('/admin/product-holds', requireBackOffice, action(() => dbQuery(`SELECT h.id, h.status, h.booking_id,
  h.sales_order_id, h.checkout_group_id, h.expires_at, h.release_reason, u.full_name AS customer_name,
  b.booking_code, so.order_code, cg.checkout_code
  FROM product_stock_hold_batches h
  JOIN users u ON u.id = h.customer_id
  LEFT JOIN bookings b ON b.id = h.booking_id
  LEFT JOIN sales_orders so ON so.id = h.sales_order_id
  LEFT JOIN checkout_groups cg ON cg.id = h.checkout_group_id
  WHERE h.status NOT IN ('consumed','released','expired') ORDER BY h.id DESC LIMIT 100`)));
refundRoutes.post('/admin/product-holds/:id/reconcile', requireBackOffice, action(req => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('Invalid reservation reference.'), { statusCode: 400 });
  return require('../../services/inventory/product-hold-reconciliation').reconcileProductHolds({ holdId: id });
}));
refundRoutes.get('/customer/refunds', requireCustomer, action(async req => {
  const enrichedSql = `SELECT r.id, r.booking_id, r.sales_order_id, r.checkout_group_id, r.source_transaction_id,
    r.request_kind, r.reason, r.amount_requested, r.amount_approved, r.status, r.decision_reason,
    r.payment_paid_at, r.eligibility_deadline_at, r.request_effective_at, r.requested_at, r.reviewed_at, r.refunded_at,
    r.provider, r.provider_refund_id,
    r.claim_method, DATE_FORMAT(r.claim_method_selected_at, '%Y-%m-%dT%H:%i:%s.000Z') AS claim_method_selected_at,
    b.booking_code, b.cancellation_status, so.order_code, cg.checkout_code, cc.id AS cash_claim_id,
    ot.id AS online_transfer_id, ot.agreed_channel, ot.transfer_reference, ot.receipt_reference,
    ot.amount_transferred, ot.transfer_status, ot.verification_confirmed, ot.proof_attachment_key,
    ot.proof_attachment_name, DATE_FORMAT(ot.recorded_at, '%Y-%m-%dT%H:%i:%s.000Z') AS transfer_recorded_at,
    DATE_FORMAT(ot.finalized_at, '%Y-%m-%dT%H:%i:%s.000Z') AS transfer_finalized_at
    FROM refund_requests r
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN checkout_groups cg ON cg.id = r.checkout_group_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    LEFT JOIN refund_online_transfers ot ON ot.refund_request_id = r.id
    WHERE r.customer_id = ? ORDER BY r.id DESC LIMIT 100`;
  const legacySql = `SELECT r.id, r.booking_id, r.sales_order_id, r.checkout_group_id, r.source_transaction_id,
    r.request_kind, r.reason, r.amount_requested, r.amount_approved, r.status, r.decision_reason,
    r.payment_paid_at, r.eligibility_deadline_at, r.request_effective_at, r.requested_at, r.reviewed_at, r.refunded_at,
    r.provider, r.provider_refund_id,
    b.booking_code, b.cancellation_status, so.order_code, cg.checkout_code, cc.id AS cash_claim_id
    FROM refund_requests r
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN checkout_groups cg ON cg.id = r.checkout_group_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    WHERE r.customer_id = ? ORDER BY r.id DESC LIMIT 100`;
  let rows;
  try {
    rows = await dbQuery(enrichedSql, [req.authUser.id]);
  } catch (error) {
    if (!isSchemaMissing(error)) throw error;
    rows = await dbQuery(legacySql, [req.authUser.id]);
  }
  return rows.map(presentRefundRow);
}));
refundRoutes.get('/customer/refund-payments', requireCustomer, action(async req => {
  const nowIso = new Date().toISOString();
  const rows = await dbQuery(`SELECT t.*, COALESCE(t.customer_id, b.customer_id, so.customer_id) AS owner_id,
    COALESCE(b.checkout_group_id, so.checkout_group_id) AS checkout_group_id,
    b.booking_code, so.order_code, so.paid_at AS sales_order_paid_at
    FROM transactions t
    LEFT JOIN bookings b ON b.id = t.booking_id
    LEFT JOIN sales_orders so ON so.id = t.sales_order_id
    WHERE COALESCE(t.customer_id,b.customer_id,so.customer_id) = ?
    AND COALESCE(NULLIF(t.amount,0),t.amount_paid,0) > 0
    AND COALESCE(t.payment_type, '') <> 'refund_adjustment'
    AND (t.status IN ('paid','partial','success','completed') OR t.payment_status IN ('paid','partial','success','completed'))
    ORDER BY t.id DESC LIMIT 500`, [req.authUser.id]);
  const existingRequests = await dbQuery(
    `SELECT id, status, booking_id, sales_order_id, checkout_group_id, source_transaction_id, paymongo_payment_id
     FROM refund_requests WHERE customer_id = ? ORDER BY id DESC LIMIT 200`,
    [req.authUser.id]
  );
  const allocationByTx = new Map();
  if (rows.length) {
    try {
      const allocs = await dbQuery(
        `SELECT a.transaction_id, r.id AS refund_request_id, r.status
         FROM refund_request_allocations a
         JOIN refund_requests r ON r.id = a.refund_request_id
         WHERE r.customer_id = ?
         ORDER BY r.id DESC`,
        [req.authUser.id]
      );
      for (const a of allocs) {
        const txId = Number(a.transaction_id || 0);
        if (txId && !allocationByTx.has(txId)) {
          allocationByTx.set(txId, { id: Number(a.refund_request_id), status: a.status });
        }
      }
    } catch (error) {
      if (!isSchemaMissing(error)) throw error;
    }
  }
  const groups = new Map();
  for (const row of rows) {
    const key = row.paymongo_payment_id || `transaction:${row.id}`;
    const paidAtIso = utc(row.paid_at) || (!row.paymongo_payment_id && row.sales_order_id && !row.booking_id ? utc(row.sales_order_paid_at) : null);
    const group = groups.get(key) || {
      transaction_id: row.id,
      receipt_no: row.receipt_no,
      booking_id: row.booking_id || null,
      booking_code: row.booking_code || null,
      sales_order_id: row.sales_order_id || null,
      order_code: row.order_code || null,
      checkout_group_id: row.checkout_group_id || null,
      paymongo_payment_id: row.paymongo_payment_id || null,
      paid_at: paidAtIso || (row.sales_order_id && !row.booking_id ? null : (row.paid_at || row.transaction_date || null)),
      amount: 0,
      payment_method: row.payment_method || row.method || 'PayMongo',
      transaction_ids: []
    };
    if (!group.booking_id && row.booking_id) group.booking_id = row.booking_id;
    if (!group.booking_code && row.booking_code) group.booking_code = row.booking_code;
    if (!group.sales_order_id && row.sales_order_id) group.sales_order_id = row.sales_order_id;
    if (!group.order_code && row.order_code) group.order_code = row.order_code;
    if (!group.paid_at && paidAtIso) group.paid_at = paidAtIso;
    group.amount = Math.round((group.amount + Number(row.amount || row.amount_paid)) * 100) / 100;
    group.transaction_ids.push(row.id);
    groups.set(key, group);
  }
  const findExistingRefundForGroup = group => {
    for (const txId of group.transaction_ids) {
      const allocated = allocationByTx.get(Number(txId));
      if (allocated) return allocated;
    }
    return existingRequests.find(r => {
      if (group.paymongo_payment_id && r.paymongo_payment_id === group.paymongo_payment_id) return true;
      if (group.transaction_ids.some(id => Number(id) === Number(r.source_transaction_id))) return true;
      if (group.sales_order_id && !group.booking_id && Number(r.sales_order_id) === Number(group.sales_order_id)) return true;
      if (group.booking_id && Number(r.booking_id) === Number(group.booking_id)) return true;
      if (group.checkout_group_id && Number(r.checkout_group_id) === Number(group.checkout_group_id)) return true;
      return false;
    }) || null;
  };
  return [...groups.values()].map(group => {
    const existing = findExistingRefundForGroup(group);
    const isStandaloneOrder = Number(group.sales_order_id) > 0 && !Number(group.booking_id);
    const paidAtIso = utc(group.paid_at);
    const win = orderRefundWindow({ paidAt: paidAtIso, requestedAt: nowIso, isPaid: true });
    const withinWindow = isStandaloneOrder ? Boolean(win.eligible) : Boolean(win.eligible);
    const existingId = existing ? Number(existing.id) : null;
    const existingStatus = existing ? String(existing.status || '') : null;
    const eligible = isStandaloneOrder
      ? Boolean(win.eligible && !existingId)
      : !existingId;
    return {
      ...group,
      paid_at: paidAtIso || group.paid_at || null,
      eligibility_deadline_at: win.deadline || null,
      within_refund_window: withinWindow,
      existing_refund_id: existingId,
      existing_refund_status: existingStatus,
      refund_eligible: eligible,
      ineligible_reason: existingId
        ? 'existing_refund'
        : isStandaloneOrder
          ? (win.status === 'missing_paid_at' ? 'missing_paid_at' : (!win.eligible ? 'expired' : null))
          : null,
      server_now: nowIso
    };
  });
}));
refundRoutes.post('/customer/refunds', requireCustomer, action(req => requestRefund(req.authUser.id, req.body || {})));
refundRoutes.post('/customer/refunds/:id/claim-method', requireCustomer,
  action(req => selectCustomerClaimMethod(Number(req.params.id), req.authUser, req.body || {})));
refundRoutes.get('/customer/refunds/:id/online-transfer-proof', requireCustomer, sendProofImage);

refundRoutes.get('/admin/refunds', requireBackOffice, action(async () => {
  const enrichedSql = `SELECT r.*, u.full_name AS customer_name, reviewer.full_name AS reviewer_name,
    b.booking_code, b.cancellation_status, b.status AS booking_status, so.order_code, cg.checkout_code,
    cc.id AS cash_claim_id, cc.claimant_name, cc.id_type_checked,
    cc.identity_verified_by, cc.identity_verified_at,
    cc.acknowledgment_reference, cc.acknowledgment_signed_at,
    cc.cash_receipt_reference, cc.amount_released,
    cc.released_by, cc.released_at, cc.created_at AS cash_claim_created_at,
    verifier.full_name AS identity_verified_by_name,
    releaser.full_name AS released_by_name,
    ot.id AS online_transfer_id, ot.agreed_channel, ot.transfer_reference,
    ot.amount_transferred, ot.transfer_status, ot.receipt_reference,
    ot.notes AS transfer_notes, ot.proof_attachment_key, ot.proof_attachment_name,
    DATE_FORMAT(ot.recorded_at, '%Y-%m-%dT%H:%i:%s.000Z') AS transfer_recorded_at,
    ot.verification_confirmed,
    DATE_FORMAT(ot.verification_confirmed_at, '%Y-%m-%dT%H:%i:%s.000Z') AS transfer_verified_at,
    DATE_FORMAT(ot.finalized_at, '%Y-%m-%dT%H:%i:%s.000Z') AS transfer_finalized_at,
    ot_rec.full_name AS transfer_recorded_by_name,
    ot_ver.full_name AS transfer_verified_by_name,
    ot_fin.full_name AS transfer_finalized_by_name
    FROM refund_requests r
    JOIN users u ON u.id = r.customer_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN checkout_groups cg ON cg.id = r.checkout_group_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    LEFT JOIN users verifier ON verifier.id = cc.identity_verified_by
    LEFT JOIN users releaser ON releaser.id = cc.released_by
    LEFT JOIN refund_online_transfers ot ON ot.refund_request_id = r.id
    LEFT JOIN users ot_rec ON ot_rec.id = ot.recorded_by
    LEFT JOIN users ot_ver ON ot_ver.id = ot.verification_confirmed_by
    LEFT JOIN users ot_fin ON ot_fin.id = ot.finalized_by
    ORDER BY r.id DESC LIMIT 200`;
  const legacySql = `SELECT r.*, u.full_name AS customer_name, reviewer.full_name AS reviewer_name,
    b.booking_code, b.cancellation_status, b.status AS booking_status, so.order_code, cg.checkout_code,
    cc.id AS cash_claim_id, cc.claimant_name, cc.id_type_checked,
    cc.identity_verified_by, cc.identity_verified_at,
    cc.acknowledgment_reference, cc.acknowledgment_signed_at,
    cc.cash_receipt_reference, cc.amount_released,
    cc.released_by, cc.released_at, cc.created_at AS cash_claim_created_at,
    verifier.full_name AS identity_verified_by_name,
    releaser.full_name AS released_by_name
    FROM refund_requests r
    JOIN users u ON u.id = r.customer_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN checkout_groups cg ON cg.id = r.checkout_group_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    LEFT JOIN users verifier ON verifier.id = cc.identity_verified_by
    LEFT JOIN users releaser ON releaser.id = cc.released_by
    ORDER BY r.id DESC LIMIT 200`;
  let rows;
  try {
    rows = await dbQuery(enrichedSql);
  } catch (error) {
    if (!isSchemaMissing(error)) throw error;
    rows = await dbQuery(legacySql);
  }
  return rows.map(presentRefundRow);
}));

refundRoutes.get('/admin/refunds/:id/acknowledgment', requireBackOffice, action(async req => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('Invalid refund request ID.'), { statusCode: 400 });
  const rows = await dbQuery(`SELECT r.*, u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
    b.booking_code, b.cancellation_status, b.status AS booking_status, b.event_date,
    so.order_code, cg.checkout_code,
    reviewer.full_name AS reviewer_name
    FROM refund_requests r
    JOIN users u ON u.id = r.customer_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN checkout_groups cg ON cg.id = r.checkout_group_id
    WHERE r.id = ?`, [id]);
  if (!rows[0]) throw Object.assign(new Error('Refund request not found.'), { statusCode: 404 });
  const refund = rows[0];
  const claimRows = await dbQuery(`SELECT cc.*,
    verifier.full_name AS identity_verified_by_name,
    releaser.full_name AS released_by_name
    FROM refund_cash_claims cc
    LEFT JOIN users verifier ON verifier.id = cc.identity_verified_by
    LEFT JOIN users releaser ON releaser.id = cc.released_by
    WHERE cc.refund_request_id = ?`, [id]);
  const claim = claimRows[0] || null;

  let onlineTransfer = null;
  try {
    const otRows = await dbQuery(`SELECT ot.*,
      rec.full_name AS recorded_by_name,
      ver.full_name AS verification_confirmed_by_name,
      fin.full_name AS finalized_by_name
      FROM refund_online_transfers ot
      LEFT JOIN users rec ON rec.id = ot.recorded_by
      LEFT JOIN users ver ON ver.id = ot.verification_confirmed_by
      LEFT JOIN users fin ON fin.id = ot.finalized_by
      WHERE ot.refund_request_id = ?`, [id]);
    onlineTransfer = otRows[0] || null;
  } catch (error) {
    if (!isSchemaMissing(error)) throw error;
  }

  let shopName = 'YUS Party Favors';
  let shopAddress = '';
  try {
    const shopRows = await dbQuery('SELECT shop_name, address FROM shop_settings LIMIT 1');
    if (shopRows && shopRows[0]) {
      if (shopRows[0].shop_name) shopName = String(shopRows[0].shop_name).trim();
      if (shopRows[0].address) shopAddress = String(shopRows[0].address).trim();
    }
  } catch (err) {
    // Keep safe defaults when shop_settings is unavailable
  }

  const claimMethod = normalizeClaimMethod(refund.claim_method);
  const printMode = (claimMethod === 'online_manual' || (onlineTransfer && !claim))
    ? 'online_transfer_receipt'
    : 'in_person_cash_acknowledgment';

  const enrichedRefund = presentRefundRow({
    ...refund,
    cash_claim_id: claim?.id || null,
    transfer_status: onlineTransfer?.transfer_status || null,
    agreed_channel: onlineTransfer?.agreed_channel || null,
    transfer_reference: onlineTransfer?.transfer_reference || null,
    receipt_reference: onlineTransfer?.receipt_reference || null,
    amount_transferred: onlineTransfer?.amount_transferred || null,
    proof_attachment_key: onlineTransfer?.proof_attachment_key || null
  });

  return {
    print_mode: printMode,
    shop: {
      name: shopName,
      address: shopAddress,
      policy: printMode === 'online_transfer_receipt'
        ? `Manual online refunds at ${shopName} are transferred externally by staff to the receiving details coordinated in the official refund conversation and finalized upon management verification.`
        : `Approved in-person cash refunds are claimed personally at ${shopName} with physical valid ID inspection and signed acknowledgment.`
    },
    refund: enrichedRefund,
    claim,
    online_transfer: onlineTransfer
  };
}));

refundRoutes.post('/admin/refunds/:id/claim-method', requireBackOffice,
  action(req => {
    const actor = getBackOfficeActor(req);
    return changeAdminClaimMethod(Number(req.params.id), {
      id: actor.id || req.authUser?.id,
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    }, req.body || {});
  }));

refundRoutes.post('/admin/refunds/:id/online-transfer', requireBackOffice, parseProofUpload,
  action(req => {
    const actor = getBackOfficeActor(req);
    return recordOnlineTransfer(Number(req.params.id), {
      id: actor.id || req.authUser?.id,
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    }, req.body || {}, req.file || null);
  }));

refundRoutes.post('/admin/refunds/:id/online-verify', requireBackOffice,
  action(req => {
    const actor = getBackOfficeActor(req);
    return verifyOnlineTransfer(Number(req.params.id), {
      id: actor.id || req.authUser?.id,
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    }, req.body || {});
  }));

refundRoutes.post('/admin/refunds/:id/online-finalize', requireBackOffice,
  action(req => {
    const actor = getBackOfficeActor(req);
    return finalizeOnlineRefund(Number(req.params.id), {
      id: actor.id || req.authUser?.id,
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    }, req.body || {});
  }));

refundRoutes.get('/admin/refunds/:id/online-transfer-proof', requireBackOffice, sendProofImage);

// Audit actions `refund_approved`, `refund_rejected`, and `refund_cash_released` commit atomically inside service transactions.
refundRoutes.post('/admin/refunds/:id/decision', requireBackOffice,
  action(async req => {
    const actor = getBackOfficeActor(req);
    return decideRefund(Number(req.params.id), req.authUser.id, req.body || {}, {
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    });
  }));

refundRoutes.post('/admin/refunds/:id/claim-cash', requireBackOffice,
  action(req => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('Invalid refund request ID.'), { statusCode: 400 });
    const actor = getBackOfficeActor(req);
    return claimCashRefund(id, {
      id: actor.id || req.authUser?.id,
      name: actor.name || req.authUser?.full_name || 'Staff',
      role: req.authUser?.role || 'staff'
    }, req.body || {});
  }));
refundRoutes.post('/admin/refunds/:id/process', requireBackOffice,
  action(() => {
    const err = new Error('Electronic PayMongo refund execution has been disabled. Approved refunds must be claimed manually in cash at YUS Party Favors.');
    err.statusCode = 409;
    err.code = 'PAYMONGO_REFUNDS_DISABLED';
    throw err;
  }));
refundRoutes.post('/admin/refunds/:id/reconcile', requireBackOffice,
  action(req => {
    const providerRefundId = String(req.body?.provider_refund_id || '').trim();
    if (!providerRefundId) {
      const err = new Error('A historical PayMongo refund ID is required to reconcile existing provider records. Electronic refund creation is disabled.');
      err.statusCode = 400;
      throw err;
    }
    return processRefund(Number(req.params.id), providerRefundId);
  }));
module.exports = { refundRoutes };
