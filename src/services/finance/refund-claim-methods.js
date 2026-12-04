const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dbQuery, transactionQuery } = require('../../database/query');
const { withDbTransaction } = require('../../database/transaction');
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
const { logServerError } = require('../../utils/shared/logger');
const {
  lockedRequest,
  verifyApprovedSettlementAllocations,
  recordRefundLedgerAdjustments,
  fail,
  cents,
  isSchemaMissing
} = require('./refund-requests');
const {
  claimReadiness,
  conversationState,
  normalizeClaimMethod,
  claimMethodLabel,
  loadAuthorizedRefund,
  saveAttachment,
  removeAttachment,
  resolvePrivateFilePath,
  storageDir
} = require('./refund-conversation');

const VALID_METHODS = new Set(['in_person_cash', 'online_manual']);
const VALID_RECORD_STATUSES = new Set(['pending_verification', 'failed']);
const BACKOFFICE_ROLES = new Set(['owner', 'admin', 'staff']);
const CHAT_KEY_EXT = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
});

function migrationRequiredError(error = null) {
  if (error) {
    logServerError('refund claim methods schema check', error);
  }
  return fail(
    'This refund function is temporarily unavailable. Please try again shortly.',
    503,
    'REFUND_SERVICE_UNAVAILABLE'
  );
}

function isSyntheticTransferReference(reference) {
  const ref = String(reference || '').trim();
  if (!ref) return false;
  return /^(?:CHAT-\d+-M\d+|MSG-\d+-\d+|RETRY-\d+-[A-F0-9]+|FAIL-\d+-[A-F0-9]+)$/i.test(ref);
}

async function loadValidatedStaffEvidenceMessage(connection, refundId, rawMessageId) {
  const msgId = Number(rawMessageId);
  if (!Number.isSafeInteger(msgId) || msgId <= 0) {
    throw fail('Select a valid refund conversation message as payment evidence.', 400);
  }
  const rows = await transactionQuery(
    connection,
    `SELECT id, sender_role, message_text, attachment_key, attachment_mime, attachment_size, attachment_name
       FROM refund_messages
      WHERE id = ? AND refund_request_id = ? FOR UPDATE`,
    [msgId, refundId]
  );
  const message = rows[0];
  if (!message) {
    throw fail('The selected conversation message does not belong to this refund request.', 400);
  }
  if (String(message.sender_role || '').toLowerCase() !== 'staff') {
    throw fail(
      'Customer messages and customer QR codes cannot be used as payment transfer proof. Select an authorized staff message or receipt instead.',
      400
    );
  }
  return message;
}

async function copyChatAttachmentAsProof(messageRow) {
  if (!messageRow?.attachment_key || !CHAT_KEY_EXT[messageRow.attachment_mime]) return null;
  try {
    const resolved = await resolvePrivateFilePath(messageRow.attachment_key, messageRow.attachment_mime);
    const buffer = await fs.promises.readFile(resolved.path);
    const key = `${crypto.randomBytes(16).toString('hex')}${CHAT_KEY_EXT[resolved.mime]}`;
    const dir = storageDir();
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, key), buffer, { flag: 'wx', mode: 0o600 });
    return {
      key,
      mime: resolved.mime,
      size: Number(messageRow.attachment_size || buffer.length),
      name: String(messageRow.attachment_name || 'chat-transfer-proof').slice(0, 120)
    };
  } catch {
    return null;
  }
}

function asBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function assertStaffActor(refundId, staffUser = {}) {
  const id = Number(refundId);
  const staffId = Number(staffUser.id || 0);
  const staffName = String(staffUser.name || staffUser.full_name || '').trim();
  const staffRole = String(staffUser.role || 'staff').trim();
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('Invalid refund request ID.', 400);
  if (!staffId || !staffName) throw fail('Authorized back-office staff credentials are required.', 401);
  if (!BACKOFFICE_ROLES.has(staffRole.toLowerCase())) {
    throw fail('Authorized back-office staff role is required.', 403);
  }
  return { id, staffId, staffName, staffRole };
}

async function lockClaimMutexState(connection, row, id) {
  if (String(row.status || '').toLowerCase() === 'completed') {
    throw fail('This refund request has already been completed.', 409);
  }
  if (String(row.status || '').toLowerCase() !== 'approved') {
    throw fail('Claim method is only available after the refund request is approved.', 409);
  }
  if (row.provider_refund_id) {
    throw fail('This refund was already settled through an electronic provider refund.', 409);
  }
  if (String(row.request_kind || '').toLowerCase() === 'voluntary_cancellation' && Number(row.booking_id) > 0) {
    const bookingRows = await transactionQuery(
      connection,
      'SELECT id, cancellation_status FROM bookings WHERE id = ? FOR UPDATE',
      [row.booking_id]
    );
    const cancellationStatus = String(bookingRows[0]?.cancellation_status || '').toLowerCase();
    if (cancellationStatus !== 'approved') {
      throw fail('Your booking cancellation must be approved before choosing or changing the refund claim method.', 409);
    }
  }
  const cashClaims = await transactionQuery(
    connection,
    'SELECT id FROM refund_cash_claims WHERE refund_request_id = ? FOR UPDATE',
    [id]
  );
  if (cashClaims.length) {
    throw fail('An in-person cash claim has already been recorded and cannot be changed.', 409);
  }
  let transfer = null;
  try {
    const transfers = await transactionQuery(
      connection,
      'SELECT * FROM refund_online_transfers WHERE refund_request_id = ? FOR UPDATE',
      [id]
    );
    transfer = transfers[0] || null;
  } catch (error) {
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
  if (transfer && (transfer.finalized_at || ['pending_verification', 'verified'].includes(String(transfer.transfer_status || '').toLowerCase()))) {
    throw fail('An online manual transfer is already under verification or completed for this refund.', 409);
  }
  return { transfer };
}

function queueRealtimeForRefund(connection, row) {
  if (row.booking_id) {
    queuePaymentRealtimeEventAfterCommit(connection, { bookingId: row.booking_id, customerId: row.customer_id });
  }
  if (row.sales_order_id) {
    queueSalesOrderRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.SALES_ORDER_UPDATED,
      salesOrderId: row.sales_order_id,
      customerId: row.customer_id
    });
  }
}

/** Customer selects In-Person Cash Claim or Online Refund (Manual Transfer) once eligible. */
async function selectCustomerClaimMethod(refundId, customerUser = {}, input = {}) {
  const id = Number(refundId);
  const customerId = Number(customerUser.id || 0);
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('Invalid refund request ID.', 400);
  if (!customerId) throw fail('Authentication required.', 401);

  const method = normalizeClaimMethod(input.claim_method);
  if (!method || !VALID_METHODS.has(method)) {
    throw fail('Choose either In-Person Cash Claim or Online Refund (Manual Transfer).', 400);
  }

  try {
    return await withDbTransaction(async connection => {
      const { row } = await lockedRequest(connection, id);
      if (Number(row.customer_id) !== customerId) {
        throw fail('Refund request not found.', 404);
      }

      const prevMethod = normalizeClaimMethod(row.claim_method);
      if (prevMethod === method) {
        const currentState = conversationState({ ...row, claim_method: method });
        return {
          id: row.id,
          claim_method: method,
          claim_method_label: claimMethodLabel(method),
          state_key: currentState.key,
          state_label: currentState.label,
          claim_ready: claimReadiness({ ...row, claim_method: method }).ready,
          unchanged: true
        };
      }

      await lockClaimMutexState(connection, row, id);

      if (prevMethod && prevMethod !== method) {
        throw fail(
          `Your claim method is already set to ${claimMethodLabel(prevMethod)}. Contact YUS Party Favors in the refund conversation if you need management to update it before payout starts.`,
          409
        );
      }

      try {
        await transactionQuery(
          connection,
          `UPDATE refund_requests
             SET claim_method = ?,
                 claim_method_selected_at = COALESCE(claim_method_selected_at, NOW(6)),
                 claim_method_selected_by = COALESCE(claim_method_selected_by, ?),
                 claim_method_updated_by = ?,
                 claim_method_updated_at = NOW(6)
           WHERE id = ?`,
          [method, customerId, customerId, id]
        );
      } catch (error) {
        if (isSchemaMissing(error)) throw migrationRequiredError(error);
        throw error;
      }

      const nextRow = { ...row, claim_method: method, cancellation_status: 'approved' };
      const nextState = conversationState(nextRow);
      const actorName = String(customerUser.full_name || customerUser.name || 'Customer').trim() || 'Customer';
      const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : `charge`);

      await recordAdminActivity({
        admin_id: customerId,
        admin_name: `${actorName} (customer)`,
        action_type: 'refund_claim_method_selected',
        module: 'refunds',
        target_id: row.id,
        target_name: `Refund request #${row.id}`,
        details: `Customer selected "${claimMethodLabel(method)}" for ${targetRef} (${row.status}: ${conversationState(row).label} -> ${nextState.label}).`
      }, connection);

      await createNotification({
        user_role: 'backoffice',
        title: 'Refund Claim Method Selected',
        message: `${actorName} selected ${claimMethodLabel(method)} for refund request #${row.id} (${targetRef}).`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      queueRealtimeForRefund(connection, row);

      return {
        id: row.id,
        claim_method: method,
        claim_method_label: claimMethodLabel(method),
        state_key: nextState.key,
        state_label: nextState.label,
        claim_ready: true,
        unchanged: false
      };
    });
  } catch (error) {
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

/** Controlled management override of claim method ONLY before payout starts or if a transfer failed. */
async function changeAdminClaimMethod(refundId, staffUser = {}, input = {}) {
  const id = Number(refundId);
  const staffId = Number(staffUser.id || 0);
  const staffName = String(staffUser.name || staffUser.full_name || '').trim();
  const staffRole = String(staffUser.role || 'staff').trim();
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('Invalid refund request ID.', 400);
  if (!staffId || !staffName) throw fail('Authorized back-office credentials are required.', 401);

  const method = normalizeClaimMethod(input.claim_method);
  if (!method || !VALID_METHODS.has(method)) {
    throw fail('Choose a valid claim method (in_person_cash or online_manual).', 400);
  }
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (reason.length < 3) {
    throw fail('Please provide a short reason for changing the claim method.', 400);
  }

  try {
    return await withDbTransaction(async connection => {
      const { row } = await lockedRequest(connection, id);
      const prevMethod = normalizeClaimMethod(row.claim_method);
      if (prevMethod === method) {
        return {
          id: row.id,
          claim_method: method,
          claim_method_label: claimMethodLabel(method),
          unchanged: true
        };
      }

      await lockClaimMutexState(connection, row, id);

      await transactionQuery(
        connection,
        `UPDATE refund_requests
           SET claim_method = ?,
               claim_method_selected_at = COALESCE(claim_method_selected_at, NOW(6)),
               claim_method_selected_by = COALESCE(claim_method_selected_by, ?),
               claim_method_updated_by = ?,
               claim_method_updated_at = NOW(6)
         WHERE id = ?`,
        [method, staffId, staffId, id]
      );

      const nextState = conversationState({ ...row, claim_method: method, cancellation_status: 'approved' });
      const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : `charge`);

      await recordAdminActivity({
        admin_id: staffId,
        admin_name: `${staffName} (${staffRole})`,
        action_type: 'refund_claim_method_changed',
        module: 'refunds',
        target_id: row.id,
        target_name: `Refund request #${row.id}`,
        details: `Claim method changed from "${claimMethodLabel(prevMethod)}" to "${claimMethodLabel(method)}" on ${targetRef}. Reason: ${reason}`
      }, connection);

      await createNotification({
        user_role: 'customer',
        user_id: row.customer_id,
        title: 'Refund Claim Method Updated',
        message: `YUS Party Favors updated the claim method for refund request #${row.id} (${targetRef}) to ${claimMethodLabel(method)}.`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      queueRealtimeForRefund(connection, row);

      return {
        id: row.id,
        claim_method: method,
        claim_method_label: claimMethodLabel(method),
        state_key: nextState.key,
        state_label: nextState.label,
        unchanged: false
      };
    });
  } catch (error) {
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

/**
 * Staff records a manual external transfer (channel label, reference, amount, optional private proof).
 * Does NOT finalize the refund as `completed`; completion remains an explicit management verification step.
 */
async function recordOnlineTransfer(refundId, staffUser = {}, input = {}, file = null) {
  const { id, staffId, staffName, staffRole } = assertStaffActor(refundId, staffUser);

  const rawChannel = String(input.agreed_channel || '').trim().slice(0, 120);
  const rawReference = String(input.transfer_reference || '').trim().slice(0, 120);
  const transferStatus = String(input.transfer_status || 'pending_verification').trim().toLowerCase();
  const rawNotes = String(input.notes || '').trim().slice(0, 1000);
  const hasEvidenceMessageId = input.evidence_message_id !== undefined
    && input.evidence_message_id !== null
    && String(input.evidence_message_id).trim() !== '';
  const hasExplicitAmount = input.amount_transferred !== undefined && input.amount_transferred !== null && String(input.amount_transferred).trim() !== '';
  const parsedAmount = hasExplicitAmount ? Number(input.amount_transferred) : null;
  const conversationBased = asBool(input.conversation_based) || (!rawChannel && !hasExplicitAmount);

  if (transferStatus === 'verified') {
    throw fail('Manual online transfers must be recorded as Sent — Pending Verification first, then explicitly verified through Verify Online Transfer.', 400);
  }
  if (!VALID_RECORD_STATUSES.has(transferStatus)) {
    throw fail('Invalid online transfer status. Choose pending_verification or failed.', 400);
  }
  if (rawReference && isSyntheticTransferReference(rawReference)) {
    throw fail('Ordinary chat message identifiers or auto-generated placeholders cannot be used as an external transfer reference.', 400);
  }
  if (transferStatus === 'pending_verification' && rawReference.length < 4) {
    throw fail('Enter the genuine external payment transaction reference number (at least 4 characters) from the bank or e-wallet transfer.', 400);
  }
  if (!conversationBased) {
    if (rawChannel.length < 2) {
      throw fail('Enter the agreed manual transfer channel discussed in the refund conversation.', 400);
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      throw fail('Enter a valid positive transfer amount.', 400);
    }
  } else if (hasExplicitAmount && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
    throw fail('Enter a valid positive transfer amount.', 400);
  }

  let savedProof = file ? await saveAttachment(file) : null;

  try {
    const result = await withDbTransaction(async connection => {
      const { row } = await lockedRequest(connection, id);

      if (String(row.status || '').toLowerCase() === 'completed') {
        throw fail('This refund request has already been completed.', 409);
      }
      if (String(row.status || '').toLowerCase() !== 'approved') {
        throw fail('Only approved refund requests can record a manual online transfer.', 409);
      }
      if (row.provider_refund_id) {
        throw fail('This refund was already settled through an electronic provider refund.', 409);
      }
      if (normalizeClaimMethod(row.claim_method) !== 'online_manual') {
        throw fail('Customer claim method must be set to Online Refund (Manual Transfer) before recording an online transfer.', 409);
      }
      if (String(row.request_kind || '').toLowerCase() === 'voluntary_cancellation' && Number(row.booking_id) > 0) {
        const bookingRows = await transactionQuery(
          connection,
          'SELECT cancellation_status FROM bookings WHERE id = ? FOR UPDATE',
          [row.booking_id]
        );
        if (String(bookingRows[0]?.cancellation_status || '').toLowerCase() !== 'approved') {
          throw fail('The booking cancellation must be approved before recording a refund transfer.', 409);
        }
      }

      const cashClaims = await transactionQuery(
        connection,
        'SELECT id FROM refund_cash_claims WHERE refund_request_id = ? FOR UPDATE',
        [id]
      );
      if (cashClaims.length) {
        throw fail('An in-person cash claim has already been recorded for this refund request.', 409);
      }

      const amountTransferred = conversationBased && !hasExplicitAmount
        ? Number(row.amount_approved || 0)
        : parsedAmount;

      if (!Number.isFinite(amountTransferred) || amountTransferred <= 0 || cents(amountTransferred) !== cents(row.amount_approved)) {
        throw fail(`Transfer amount must match the approved refund amount (₱${Number(row.amount_approved || 0).toFixed(2)}).`, 400);
      }

      let existingTransfer = null;
      try {
        const existingRows = await transactionQuery(
          connection,
          'SELECT * FROM refund_online_transfers WHERE refund_request_id = ? FOR UPDATE',
          [id]
        );
        existingTransfer = existingRows[0] || null;
      } catch (error) {
        if (isSchemaMissing(error)) throw migrationRequiredError(error);
        throw error;
      }

      if (existingTransfer?.finalized_at) {
        throw fail('The online transfer for this refund has already been finalized and completed.', 409);
      }
      const existingStatus = String(existingTransfer?.transfer_status || '').trim().toLowerCase();
      const existingRef = String(existingTransfer?.transfer_reference || '').trim();
      if (existingTransfer && existingStatus === 'verified') {
        throw fail('This online transfer has already been verified and cannot be overwritten.', 409);
      }

      let linkedStaffMessage = null;
      if (hasEvidenceMessageId) {
        linkedStaffMessage = await loadValidatedStaffEvidenceMessage(connection, id, input.evidence_message_id);
        if (!savedProof && linkedStaffMessage.attachment_key) {
          const copiedChatProof = await copyChatAttachmentAsProof(linkedStaffMessage);
          if (copiedChatProof) savedProof = copiedChatProof;
        }
      }

      const agreedChannel = rawChannel || 'Refund Conversation';
      const transferReference = rawReference
        || (transferStatus === 'failed' && existingRef ? existingRef : '')
        || `FAIL-${id}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const duplicateRefs = await transactionQuery(
        connection,
        'SELECT id FROM refund_online_transfers WHERE transfer_reference = ? AND refund_request_id <> ? FOR UPDATE',
        [transferReference, id]
      );
      if (duplicateRefs.length) {
        throw fail('This transfer reference number has already been recorded on another refund request.', 409);
      }

      // Distinguish a new retry / reference change from an update to the active attempt
      // so old failed-transfer receipts never carry over automatically.
      const isRetryAfterFailure = Boolean(
        existingTransfer
        && existingStatus === 'failed'
        && transferStatus === 'pending_verification'
      );
      const isReferenceChanged = Boolean(
        existingTransfer
        && existingRef
        && transferReference !== existingRef
      );
      const isNewAttempt = Boolean(isRetryAfterFailure || isReferenceChanged);
      const clearProof = asBool(input.clear_proof);

      if (
        existingTransfer
        && !isNewAttempt
        && !savedProof
        && !linkedStaffMessage
        && !clearProof
        && String(existingTransfer.agreed_channel || '') === agreedChannel
        && existingRef === transferReference
        && cents(existingTransfer.amount_transferred) === cents(amountTransferred)
        && existingStatus === transferStatus
        && (!rawNotes
          || String(existingTransfer.notes || '') === rawNotes
          || String(existingTransfer.notes || '').startsWith(`${rawNotes} · Prior attempt`.slice(0, 1000)))
      ) {
        const currentState = conversationState({
          ...row,
          claim_method: 'online_manual',
          transfer_status: transferStatus,
          cancellation_status: 'approved'
        });
        return {
          id,
          status: 'approved',
          claim_method: 'online_manual',
          transfer_status: transferStatus,
          agreed_channel: agreedChannel,
          transfer_reference: transferReference,
          receipt_reference: existingTransfer.receipt_reference,
          amount_transferred: amountTransferred,
          verification_confirmed: false,
          has_transfer_proof: Boolean(existingTransfer.proof_attachment_key),
          state_key: currentState.key,
          state_label: currentState.label,
          unchanged: true
        };
      }

      const receiptReference = (!existingTransfer || isRetryAfterFailure)
        ? (String(input.receipt_reference || '').trim().slice(0, 80)
          || `ONL-${id}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`)
        : (existingTransfer.receipt_reference
          || String(input.receipt_reference || '').trim().slice(0, 80)
          || `ONL-${id}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`);

      const canKeepExistingProof = Boolean(existingTransfer && !isNewAttempt && !clearProof);
      const proofKey = savedProof ? savedProof.key : (canKeepExistingProof ? (existingTransfer.proof_attachment_key || null) : null);
      const proofMime = savedProof ? savedProof.mime : (canKeepExistingProof ? (existingTransfer.proof_attachment_mime || null) : null);
      const proofSize = savedProof ? savedProof.size : (canKeepExistingProof ? (existingTransfer.proof_attachment_size || null) : null);
      const proofName = savedProof ? savedProof.name : (canKeepExistingProof ? (existingTransfer.proof_attachment_name || null) : null);

      const linkedAuditTag = linkedStaffMessage
        ? `Linked staff message #${linkedStaffMessage.id}${linkedStaffMessage.attachment_key ? ' (staff receipt attached)' : ''}`
        : '';
      let priorHistoryNote = '';
      if (existingTransfer && isNewAttempt) {
        const sanitizedExistingNotes = String(existingTransfer.notes || '')
          .replace(/Linked staff message #(\d+)/gi, 'Prior staff msg #$1')
          .trim();
        const attemptSummary = `Prior attempt (${existingStatus || 'recorded'}): Ref ${existingRef || 'N/A'}, Receipt ${existingTransfer.receipt_reference || 'N/A'}${existingTransfer.proof_attachment_name ? `, Proof ${existingTransfer.proof_attachment_name}` : ''}`;
        priorHistoryNote = [attemptSummary, sanitizedExistingNotes].filter(Boolean).join(' · ');
      } else if (existingTransfer && !rawNotes && existingTransfer.notes) {
        priorHistoryNote = String(existingTransfer.notes || '').trim();
      }
      const notes = [rawNotes, linkedAuditTag, priorHistoryNote].filter(Boolean).join(' · ').slice(0, 1000) || null;

      // Uploading a screenshot or saving transfer details NEVER auto-verifies the transfer;
      // explicit staff verification is always required via verifyOnlineTransfer().
      if (existingTransfer) {
        await transactionQuery(
          connection,
          `UPDATE refund_online_transfers
             SET agreed_channel = ?,
                 transfer_reference = ?,
                 amount_transferred = ?,
                 transfer_status = ?,
                 proof_attachment_key = ?,
                 proof_attachment_mime = ?,
                 proof_attachment_size = ?,
                 proof_attachment_name = ?,
                 receipt_reference = ?,
                 notes = ?,
                 recorded_by = ?,
                 recorded_at = NOW(6),
                 verification_confirmed = 0,
                 verification_confirmed_by = NULL,
                 verification_confirmed_at = NULL
           WHERE refund_request_id = ?`,
          [
            agreedChannel, transferReference, amountTransferred, transferStatus,
            proofKey, proofMime, proofSize, proofName,
            receiptReference, notes || null, staffId,
            id
          ]
        );
      } else {
        await transactionQuery(
          connection,
          `INSERT INTO refund_online_transfers
             (refund_request_id, agreed_channel, transfer_reference, amount_transferred, transfer_status,
              proof_attachment_key, proof_attachment_mime, proof_attachment_size, proof_attachment_name,
              receipt_reference, notes, recorded_by, recorded_at,
              verification_confirmed, verification_confirmed_by, verification_confirmed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(6), 0, NULL, NULL)`,
          [
            id, agreedChannel, transferReference, amountTransferred, transferStatus,
            proofKey, proofMime, proofSize, proofName,
            receiptReference, notes || null, staffId
          ]
        );
      }

      await transactionQuery(
        connection,
        `UPDATE refund_requests
           SET provider = 'online_manual',
               provider_status = ?
         WHERE id = ? AND status = 'approved'`,
        [transferStatus === 'failed' ? 'online_transfer_failed' : transferStatus, id]
      );

      const nextState = conversationState({ ...row, claim_method: 'online_manual', transfer_status: transferStatus, cancellation_status: 'approved' });
      const amountLabel = `₱${Number(row.amount_approved).toFixed(2)}`;
      const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : `charge`);

      await recordAdminActivity({
        admin_id: staffId,
        admin_name: `${staffName} (${staffRole})`,
        action_type: 'refund_online_transfer_recorded',
        module: 'refunds',
        target_id: id,
        target_name: `Refund request #${id}`,
        details: `Manual online transfer recorded for ${amountLabel} on ${targetRef} via ${agreedChannel} (Ref: ${transferReference}, Receipt: ${receiptReference}, Transfer status: ${transferStatus}, State: ${nextState.label}).`
      }, connection);

      await createNotification({
        user_role: 'customer',
        user_id: row.customer_id,
        title: transferStatus === 'failed' ? 'Online Refund Transfer Needs Attention' : 'Online Refund Transfer Recorded',
        message: transferStatus === 'failed'
          ? `Your manual online transfer attempt (${transferReference}) could not be verified. Please check the refund conversation with YUS Party Favors.`
          : `YUS Party Favors recorded a manual online transfer of ${amountLabel} via ${agreedChannel} (Ref: ${transferReference}). Status: ${nextState.label}.`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      queueRealtimeForRefund(connection, row);

      return {
        id,
        status: 'approved',
        claim_method: 'online_manual',
        transfer_status: transferStatus,
        agreed_channel: agreedChannel,
        transfer_reference: transferReference,
        receipt_reference: receiptReference,
        amount_transferred: amountTransferred,
        verification_confirmed: false,
        has_transfer_proof: Boolean(proofKey),
        state_key: nextState.key,
        state_label: nextState.label
      };
    });

    return result;
  } catch (error) {
    if (savedProof) {
      await removeAttachment(savedProof.key);
    }
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

/**
 * Explicit authorized owner/staff verification step confirming that a recorded manual transfer
 * succeeded, matches the approved amount & coordinated receiving channel, and has supporting evidence.
 * Keeps `refund_requests.status = 'approved'` until explicit finalization via `finalizeOnlineRefund()`.
 */
async function verifyOnlineTransfer(refundId, staffUser = {}, input = {}) {
  const { id, staffId, staffName, staffRole } = assertStaffActor(refundId, staffUser);

  const receivingDetailsMatched = asBool(input.receiving_details_matched);
  const amountMatched = asBool(input.amount_matched);
  const evidenceVerified = asBool(input.evidence_verified);
  const verificationNotes = String(input.verification_notes || '').trim().slice(0, 500);
  const hasEvidenceMessageId = input.evidence_message_id !== undefined
    && input.evidence_message_id !== null
    && String(input.evidence_message_id).trim() !== '';

  if (!receivingDetailsMatched || !amountMatched || !evidenceVerified) {
    throw fail('Confirm that receiving details match, amount matches the approved refund, and transfer evidence has been verified.', 400);
  }

  let copiedProofOnVerify = null;

  try {
    return await withDbTransaction(async connection => {
      const { row } = await lockedRequest(connection, id);

      if (String(row.status || '').toLowerCase() === 'completed') {
        throw fail('This refund request has already been completed.', 409);
      }
      if (String(row.status || '').toLowerCase() !== 'approved') {
        throw fail('Only approved refund requests can verify an online transfer.', 409);
      }
      if (row.provider_refund_id) {
        throw fail('This refund was already settled through an electronic provider refund.', 409);
      }
      if (normalizeClaimMethod(row.claim_method) !== 'online_manual') {
        throw fail('Customer claim method must be Online Refund (Manual Transfer).', 409);
      }
      if (String(row.request_kind || '').toLowerCase() === 'voluntary_cancellation' && Number(row.booking_id) > 0) {
        const bookingRows = await transactionQuery(
          connection,
          'SELECT cancellation_status FROM bookings WHERE id = ? FOR UPDATE',
          [row.booking_id]
        );
        if (String(bookingRows[0]?.cancellation_status || '').toLowerCase() !== 'approved') {
          throw fail('The booking cancellation must be approved before verifying a refund transfer.', 409);
        }
      }

      const cashClaims = await transactionQuery(
        connection,
        'SELECT id FROM refund_cash_claims WHERE refund_request_id = ? FOR UPDATE',
        [id]
      );
      if (cashClaims.length) {
        throw fail('An in-person cash claim has already been recorded for this refund request.', 409);
      }

      let transferRows;
      try {
        transferRows = await transactionQuery(
          connection,
          'SELECT * FROM refund_online_transfers WHERE refund_request_id = ? FOR UPDATE',
          [id]
        );
      } catch (error) {
        if (isSchemaMissing(error)) throw migrationRequiredError(error);
        throw error;
      }

      const transfer = transferRows[0];
      if (!transfer) {
        throw fail('Record the manual online transfer details before verifying the transfer.', 409);
      }
      if (transfer.finalized_at) {
        throw fail('This online manual transfer has already been finalized.', 409);
      }

      const currentStatus = String(transfer.transfer_status || '').toLowerCase();
      if (currentStatus === 'verified') {
        throw fail('This online transfer has already been verified.', 409);
      }
      if (currentStatus !== 'pending_verification') {
        throw fail('Only a pending manual online transfer can be verified. Update the transfer record first if retrying after failure.', 409);
      }

      if (
        String(transfer.agreed_channel || '').trim().length < 2
        || String(transfer.transfer_reference || '').trim().length < 4
        || isSyntheticTransferReference(transfer.transfer_reference)
      ) {
        throw fail('A genuine external transaction reference number is required before verification.', 409);
      }
      if (cents(transfer.amount_transferred) !== cents(row.amount_approved)) {
        throw fail(`Recorded transfer amount does not match the approved refund amount (₱${Number(row.amount_approved || 0).toFixed(2)}).`, 409);
      }

      let linkedStaffMessage = null;
      if (hasEvidenceMessageId) {
        linkedStaffMessage = await loadValidatedStaffEvidenceMessage(connection, id, input.evidence_message_id);
        if (!transfer.proof_attachment_key && linkedStaffMessage.attachment_key) {
          copiedProofOnVerify = await copyChatAttachmentAsProof(linkedStaffMessage);
        }
      }

      const effectiveProofKey = transfer.proof_attachment_key || copiedProofOnVerify?.key || null;
      const effectiveProofMime = transfer.proof_attachment_mime || copiedProofOnVerify?.mime || null;
      const effectiveProofSize = transfer.proof_attachment_size || copiedProofOnVerify?.size || null;
      const effectiveProofName = transfer.proof_attachment_name || copiedProofOnVerify?.name || null;

      const linkedAuditTag = linkedStaffMessage
        ? `Linked staff message #${linkedStaffMessage.id}${linkedStaffMessage.attachment_key ? ' (staff receipt attached)' : ''}`
        : '';
      const hasLinkedStaffEvidence = Boolean(
        linkedStaffMessage
        || /Linked staff message #\d+/i.test(String(transfer.notes || ''))
      );

      if (!effectiveProofKey && !hasLinkedStaffEvidence && verificationNotes.length < 10) {
        throw fail(
          'Attach a staff transfer proof image, link an authorized staff receipt/message, or enter explicit verification details (at least 10 characters) before verifying.',
          400
        );
      }

      const combinedNotes = [String(transfer.notes || '').trim(), linkedAuditTag, verificationNotes]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 1000);

      await transactionQuery(
        connection,
        `UPDATE refund_online_transfers
            SET transfer_status = 'verified',
                proof_attachment_key = ?,
                proof_attachment_mime = ?,
                proof_attachment_size = ?,
                proof_attachment_name = ?,
                verification_confirmed = 1,
                verification_confirmed_by = ?,
                verification_confirmed_at = NOW(6),
                notes = ?
          WHERE refund_request_id = ?`,
        [
          effectiveProofKey,
          effectiveProofMime,
          effectiveProofSize,
          effectiveProofName,
          staffId,
          combinedNotes || null,
          id
        ]
      );

      await transactionQuery(
        connection,
        `UPDATE refund_requests
            SET provider = 'online_manual',
                provider_status = 'verified'
          WHERE id = ? AND status = 'approved'`,
        [id]
      );

      const nextState = conversationState({ ...row, claim_method: 'online_manual', transfer_status: 'verified', cancellation_status: 'approved' });
      const amountFormatted = Number(row.amount_approved || 0).toFixed(2);
      const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : 'charge');

      await recordAdminActivity({
        admin_id: staffId,
        admin_name: `${staffName} (${staffRole})`,
        action_type: 'refund_online_transfer_verified',
        module: 'refunds',
        target_id: id,
        target_name: `Refund request #${id}`,
        details: `Manual online transfer verified for ₱${amountFormatted} on ${targetRef} via ${transfer.agreed_channel} (pending_verification -> verified, Ref: ${transfer.transfer_reference}, Receipt: ${transfer.receipt_reference}).`
      }, connection);

      await createNotification({
        user_role: 'customer',
        user_id: row.customer_id,
        title: 'Online Refund Transfer Verified',
        message: `YUS Party Favors verified your manual online transfer of ₱${amountFormatted} (Ref: ${transfer.transfer_reference}). Final completion will follow shortly.`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      queueRealtimeForRefund(connection, row);

      return {
        id,
        status: 'approved',
        claim_method: 'online_manual',
        transfer_status: 'verified',
        agreed_channel: transfer.agreed_channel,
        transfer_reference: transfer.transfer_reference,
        receipt_reference: transfer.receipt_reference,
        amount_transferred: Number(transfer.amount_transferred),
        verification_confirmed: true,
        has_transfer_proof: Boolean(effectiveProofKey),
        state_key: nextState.key,
        state_label: nextState.label
      };
    });
  } catch (error) {
    if (copiedProofOnVerify) {
      await removeAttachment(copiedProofOnVerify.key);
    }
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

/** Explicit management completion ONLY after stored transfer is explicitly verified. */
async function finalizeOnlineRefund(refundId, staffUser = {}, input = {}) {
  const { id, staffId, staffName, staffRole } = assertStaffActor(refundId, staffUser);

  const verificationConfirmed = asBool(input.verification_confirmed);
  const finalizeConfirmed = asBool(input.finalize_confirmed);
  if (!verificationConfirmed || !finalizeConfirmed) {
    throw fail('Both transfer verification confirmation and explicit finalization confirmation are required before completing an online refund.', 400);
  }

  try {
    return await withDbTransaction(async connection => {
      const { row, ledger } = await lockedRequest(connection, id);

      if (normalizeClaimMethod(row.claim_method) !== 'online_manual') {
        throw fail('Only refunds using Online Refund (Manual Transfer) can be finalized through online transfer completion.', 409);
      }

      const { amountApproved, allocations } = await verifyApprovedSettlementAllocations(
        connection,
        row,
        ledger,
        id,
        { modeLabel: 'online manual transfer' }
      );

      let transferRows;
      try {
        transferRows = await transactionQuery(
          connection,
          'SELECT * FROM refund_online_transfers WHERE refund_request_id = ? FOR UPDATE',
          [id]
        );
      } catch (error) {
        if (isSchemaMissing(error)) throw migrationRequiredError(error);
        throw error;
      }

      const transfer = transferRows[0];
      if (!transfer) {
        throw fail('Record and verify the manual online transfer before finalizing completion.', 409);
      }
      if (transfer.finalized_at) {
        throw fail('This online manual transfer has already been finalized.', 409);
      }
      const storedStatus = String(transfer.transfer_status || '').toLowerCase();
      if (storedStatus !== 'verified') {
        throw fail(
          storedStatus === 'failed'
            ? 'A failed online transfer cannot be finalized. Record and verify a successful transfer first.'
            : 'This online transfer is still pending verification and cannot be finalized until verified by authorized staff.',
          409
        );
      }
      if (Number(transfer.verification_confirmed) !== 1 || !transfer.verification_confirmed_by || !transfer.verification_confirmed_at) {
        throw fail('Explicit staff transfer verification metadata is missing. Verify the transfer before finalizing completion.', 409);
      }
      if (
        String(transfer.agreed_channel || '').trim().length < 2
        || String(transfer.transfer_reference || '').trim().length < 4
        || isSyntheticTransferReference(transfer.transfer_reference)
      ) {
        throw fail('A genuine external transaction reference number is required before finalizing completion.', 409);
      }
      if (!transfer.proof_attachment_key && String(transfer.notes || '').trim().length < 10) {
        throw fail('Supporting transfer evidence (proof screenshot or verification note) is required before finalizing completion.', 409);
      }
      if (cents(transfer.amount_transferred) !== cents(amountApproved)) {
        throw fail('Recorded online transfer amount does not match the approved refund amount.', 409);
      }

      await transactionQuery(
        connection,
        `UPDATE refund_online_transfers
           SET finalized_by = ?,
               finalized_at = NOW(6)
         WHERE refund_request_id = ?`,
        [staffId, id]
      );

      await recordRefundLedgerAdjustments(connection, {
        id,
        row,
        allocations,
        receiptPrefix: 'REF-ONL',
        method: 'online_manual',
        labelBuilder: allocation =>
          `Online manual refund #${id} (${transfer.agreed_channel}, Ref: ${transfer.transfer_reference}) for transaction #${allocation.transaction_id}`
      });

      await transactionQuery(
        connection,
        `UPDATE refund_requests
           SET status = 'completed',
               provider = 'online_manual',
               provider_status = 'online_transferred',
               refunded_at = NOW(6)
         WHERE id = ?`,
        [id]
      );

      const amountFormatted = amountApproved.toFixed(2);
      const targetRef = row.booking_id ? `booking #${row.booking_id}` : (row.sales_order_id ? `order #${row.sales_order_id}` : `charge`);

      await recordAdminActivity({
        admin_id: staffId,
        admin_name: `${staffName} (${staffRole})`,
        action_type: 'refund_online_completed',
        module: 'refunds',
        target_id: id,
        target_name: `Refund request #${id}`,
        details: `Online manual refund completed for ₱${amountFormatted} on ${targetRef} via ${transfer.agreed_channel} (status: ${row.status} -> completed, Ref: ${transfer.transfer_reference}, Receipt: ${transfer.receipt_reference}).`
      }, connection);

      await createNotification({
        user_role: 'customer',
        user_id: row.customer_id,
        title: 'Online Refund Completed',
        message: `Your manual online refund of ₱${amountFormatted} for ${targetRef} via ${transfer.agreed_channel} (Ref: ${transfer.transfer_reference}, Receipt: ${transfer.receipt_reference}) has been verified and completed.`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      await createNotification({
        user_role: 'backoffice',
        title: 'Online Refund Completed',
        message: `${staffName} verified and finalized online manual refund #${id} (₱${amountFormatted} via ${transfer.agreed_channel}, Ref: ${transfer.transfer_reference}).`,
        type: refundNotificationType(row),
        ref_id: row.id || null
      }, connection);

      queueRealtimeForRefund(connection, row);

      return {
        id,
        status: 'completed',
        claim_method: 'online_manual',
        agreed_channel: transfer.agreed_channel,
        transfer_reference: transfer.transfer_reference,
        receipt_reference: transfer.receipt_reference,
        amount_transferred: amountApproved,
        finalized_by: staffId,
        staff_name: staffName
      };
    });
  } catch (error) {
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

/** Resolves the private transfer proof attachment only for backoffice or owning customer. */
async function resolveOnlineTransferProof(refundId, user) {
  const refund = await loadAuthorizedRefund(refundId, user);
  try {
    const rows = await dbQuery(
      'SELECT proof_attachment_key, proof_attachment_mime FROM refund_online_transfers WHERE refund_request_id = ? AND proof_attachment_key IS NOT NULL',
      [refund.id]
    );
    const row = rows[0];
    if (!row) throw fail('Transfer proof attachment not found.', 404);
    return resolvePrivateFilePath(row.proof_attachment_key, row.proof_attachment_mime);
  } catch (error) {
    if (isSchemaMissing(error)) throw migrationRequiredError(error);
    throw error;
  }
}

module.exports = {
  selectCustomerClaimMethod,
  changeAdminClaimMethod,
  recordOnlineTransfer,
  verifyOnlineTransfer,
  finalizeOnlineRefund,
  resolveOnlineTransferProof
};
