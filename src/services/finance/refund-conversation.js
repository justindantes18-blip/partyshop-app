const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dbQuery } = require('../../database/query');
const { createNotification } = require('../notifications/notifications');
function refundNotificationType(refund = {}) {
  if (Number(refund.booking_id || 0) > 0) return 'refund_request_booking';
  if (Number(refund.sales_order_id || 0) > 0) return 'refund_request_sales_order';
  return 'refund_request';
}
const { PROJECT_ROOT } = require('../../config/paths');
const { BACKOFFICE_ROLES } = require('../../config/roles');
const { logServerError } = require('../../utils/shared/logger');

const MAX_TEXT = 1000;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_MESSAGES_PER_THREAD = 500;
const MAX_MESSAGES_PER_MINUTE = 15;
const PAGE_SIZE = 200;
const IMAGE_TYPES = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
});
const KEY_PATTERN = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const CLIENT_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, code });
const storageDir = () => path.resolve(process.env.REFUND_CHAT_STORAGE_DIR
  || path.join(PROJECT_ROOT, 'private-uploads', 'refund-chat'));

function isBackOffice(user) { return BACKOFFICE_ROLES.has(String(user?.role || '')); }

/** Detects the real image type from file content, never from the filename or claimed MIME. */
function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function cleanName(value) {
  return String(value || 'image').replace(/\0/g, '').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'image';
}

function cleanText(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
}

/**
 * The customer's "Claim Refund" / method selection actions never complete a refund;
 * completion happens solely through authorized management verification.
 */
function claimReadiness(row = {}) {
  const status = String(row.status || '').toLowerCase();
  if (status === 'completed') return { ready: false, reason: 'This refund has already been completed.' };
  if (status !== 'approved') return { ready: false, reason: 'Claiming opens after staff approve the refund.' };
  if (row.provider_refund_id) return { ready: false, reason: 'This refund was settled by a provider refund.' };
  if (row.cash_claim_id) return { ready: false, reason: 'An in-person cash claim has already been recorded.' };
  if (String(row.request_kind || '').toLowerCase() === 'voluntary_cancellation' && Number(row.booking_id) > 0
      && String(row.cancellation_status || '').toLowerCase() !== 'approved') {
    return { ready: false, reason: 'Your booking cancellation must be approved before claiming this refund.' };
  }
  return { ready: true, reason: null };
}

function normalizeClaimMethod(value) {
  const method = String(value || '').trim().toLowerCase();
  if (method === 'in_person_cash' || method === 'online_manual') return method;
  return null;
}

function claimMethodLabel(method) {
  const clean = normalizeClaimMethod(method);
  if (clean === 'in_person_cash') return 'In-Person Cash Claim (Walk-In)';
  if (clean === 'online_manual') return 'Online Refund (Manual Transfer)';
  return 'Awaiting Customer Claim Method';
}

/**
 * Derives the effective claim method from explicit selection OR verified historical payout records
 * without mutating historical DB rows.
 */
function resolveEffectiveClaimMethod(row = {}) {
  const explicit = normalizeClaimMethod(row.claim_method);
  if (explicit) return explicit;
  const provider = String(row.provider || '').trim().toLowerCase();
  if (row.cash_claim_id || provider === 'in_person_cash') return 'in_person_cash';
  if (row.online_transfer_id || provider === 'online_manual') return 'online_manual';
  return null;
}

/** Consistent human-readable claim method label across customer & admin interfaces. */
function presentClaimMethodLabel(row = {}) {
  const status = String(row.status || '').trim().toLowerCase();
  const provider = String(row.provider || '').trim().toLowerCase();
  const isCashRecord = Boolean(row.cash_claim_id) || (status === 'completed' && provider === 'in_person_cash');
  if (isCashRecord) return 'In-Person Cash Claim (Completed)';

  const effective = resolveEffectiveClaimMethod(row);
  if (effective === 'in_person_cash') {
    return status === 'completed' ? 'In-Person Cash Claim (Completed)' : 'In-Person Cash Claim (Walk-In)';
  }
  if (effective === 'online_manual') {
    return 'Online Refund (Manual Transfer)';
  }
  if (row.provider_refund_id) return 'Electronic Provider Refund (Historical)';
  if (status === 'completed') return 'Completed Refund (Historical)';
  return 'Awaiting Customer Claim Method';
}

function claimMethodLocked(row = {}) {
  const status = String(row.status || '').toLowerCase();
  if (status === 'completed' || status === 'rejected') return true;
  if (row.cash_claim_id || row.provider_refund_id) return true;
  const transferStatus = String(row.transfer_status || row.online_transfer_status || '').toLowerCase();
  return transferStatus === 'pending_verification' || transferStatus === 'verified';
}

/** Customer-facing and admin-consistent refund status display labels. */
function conversationState(row = {}) {
  const status = String(row.status || '').toLowerCase();
  if (status === 'completed') return { key: 'completed', label: 'Refund Completed' };
  if (status === 'rejected') return { key: 'rejected', label: 'Refund Rejected' };
  if (status === 'approved') {
    if (!claimReadiness(row).ready) {
      return { key: 'approved', label: 'Refund Approved' };
    }
    const method = resolveEffectiveClaimMethod(row);
    if (method === 'in_person_cash') {
      return { key: 'ready_cash', label: 'Ready for In-Person Claim' };
    }
    if (method === 'online_manual') {
      const transferStatus = String(row.transfer_status || row.online_transfer_status || '').toLowerCase();
      if (transferStatus === 'verified') {
        return { key: 'online_verified', label: 'Online Refund — Transfer Verified' };
      }
      if (transferStatus === 'pending_verification') {
        return { key: 'online_verification', label: 'Online Refund — Transfer Under Verification' };
      }
      return { key: 'online_processing', label: 'Online Refund — Processing' };
    }
    return { key: 'awaiting_method', label: 'Approved — Awaiting Claim Method' };
  }
  if (['pending_review', 'manual_review', 'processing'].includes(status)) {
    return { key: 'review', label: 'Pending Approval' };
  }
  return { key: 'review', label: 'Pending Approval' };
}

function isSchemaMissingError(error) {
  return error?.code === 'ER_BAD_FIELD_ERROR'
    || error?.code === 'ER_NO_SUCH_TABLE'
    || error?.errno === 1054
    || error?.errno === 1146;
}

function tableMissing(error) {
  return error?.code === 'ER_NO_SUCH_TABLE' || /refund_messages/i.test(String(error?.sqlMessage || '')) && error?.errno === 1146;
}
async function guarded(work) {
  try { return await work(); } catch (error) {
    if (tableMissing(error)) {
      logServerError('refund conversation schema check', error);
      throw fail('Refund conversations are temporarily unavailable. Please contact YUS Party Favors.', 503, 'REFUND_CHAT_NOT_MIGRATED');
    }
    throw error;
  }
}

/** Returns the refund row if this user may use the conversation, otherwise throws 404 (no existence leak). */
async function loadAuthorizedRefund(refundId, user) {
  const id = Number(refundId);
  if (!Number.isSafeInteger(id) || id <= 0 || !user?.id) throw fail('Refund request not found.', 404);
  const enrichedSql = `SELECT r.id, r.customer_id, r.booking_id, r.sales_order_id, r.status, r.request_kind,
      r.amount_requested, r.amount_approved, r.provider, r.provider_refund_id, r.decision_reason,
      r.claim_method, DATE_FORMAT(r.claim_method_selected_at, '%Y-%m-%dT%H:%i:%s.000Z') AS claim_method_selected_at,
      b.cancellation_status, b.booking_code, so.order_code,
      cc.id AS cash_claim_id,
      ot.id AS online_transfer_id, ot.transfer_status, ot.agreed_channel, ot.transfer_reference, ot.receipt_reference,
      ot.amount_transferred, ot.verification_confirmed, ot.proof_attachment_key, ot.proof_attachment_name
    FROM refund_requests r
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    LEFT JOIN refund_online_transfers ot ON ot.refund_request_id = r.id
    WHERE r.id = ?`;
  const legacySql = `SELECT r.id, r.customer_id, r.booking_id, r.sales_order_id, r.status, r.request_kind,
      r.amount_requested, r.amount_approved, r.provider, r.provider_refund_id, r.decision_reason,
      b.cancellation_status, b.booking_code, so.order_code,
      cc.id AS cash_claim_id
    FROM refund_requests r
    LEFT JOIN bookings b ON b.id = r.booking_id
    LEFT JOIN sales_orders so ON so.id = r.sales_order_id
    LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
    WHERE r.id = ?`;
  let rows;
  try {
    rows = await dbQuery(enrichedSql, [id]);
  } catch (error) {
    if (!isSchemaMissingError(error)) throw error;
    rows = await dbQuery(legacySql, [id]);
  }
  const row = rows[0];
  if (!row) throw fail('Refund request not found.', 404);
  if (!isBackOffice(user) && (user.role !== 'customer' || Number(row.customer_id) !== Number(user.id))) {
    throw fail('Refund request not found.', 404);
  }
  return row;
}

function presentMessage(row, viewer, base) {
  const mine = viewer.role === 'customer' ? row.sender_role === 'customer' : row.sender_role === 'staff';
  const staffNameHidden = viewer.role === 'customer' && row.sender_role === 'staff';
  return {
    id: Number(row.id),
    client_message_id: row.client_message_id,
    sender_role: row.sender_role,
    sender_name: row.sender_role === 'customer' ? (row.sender_name || 'Customer')
      : (staffNameHidden ? 'YUS Party Favors' : (row.sender_name || 'Staff')),
    is_mine: mine,
    text: row.message_text || '',
    attachment: row.attachment_key ? {
      url: `${base}/refunds/${Number(row.refund_request_id)}/attachments/${Number(row.id)}`,
      mime: row.attachment_mime,
      name: row.attachment_name || 'image',
      size: Number(row.attachment_size || 0)
    } : null,
    created_at: row.created_at
  };
}

const MESSAGE_SELECT = `SELECT m.id, m.refund_request_id, m.sender_role, m.message_text, m.attachment_key, m.attachment_mime,
    m.attachment_size, m.attachment_name, m.client_message_id, u.full_name AS sender_name,
    DATE_FORMAT(m.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS created_at
  FROM refund_messages m LEFT JOIN users u ON u.id = m.sender_id`;

async function listMessages(refundId, user, { after = 0, base } = {}) {
  const refund = await loadAuthorizedRefund(refundId, user);
  const afterId = Number(after) > 0 ? Math.floor(Number(after)) : 0;
  const rows = await guarded(() => afterId
    ? dbQuery(`${MESSAGE_SELECT} WHERE m.refund_request_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT ${PAGE_SIZE}`, [refund.id, afterId])
    : dbQuery(`SELECT * FROM (${MESSAGE_SELECT} WHERE m.refund_request_id = ? ORDER BY m.id DESC LIMIT ${PAGE_SIZE}) recent ORDER BY id ASC`, [refund.id]));
  return {
    refund: summarize(refund),
    messages: rows.map(row => presentMessage(row, user, base))
  };
}

function summarize(refund) {
  const state = conversationState(refund);
  const claim = claimReadiness(refund);
  const method = resolveEffectiveClaimMethod(refund);
  return {
    id: Number(refund.id),
    status: refund.status,
    state_key: state.key,
    state_label: state.label,
    claim_ready: claim.ready,
    claim_method: method,
    claim_method_label: presentClaimMethodLabel(refund),
    claim_method_locked: claimMethodLocked(refund),
    claim_method_selected_at: refund.claim_method_selected_at || null,
    online_transfer_id: refund.online_transfer_id ? Number(refund.online_transfer_id) : null,
    transfer_status: refund.transfer_status || null,
    verification_confirmed: Boolean(refund.verification_confirmed),
    agreed_channel: refund.agreed_channel || null,
    transfer_reference: refund.transfer_reference || null,
    receipt_reference: refund.receipt_reference || null,
    amount_transferred: refund.amount_transferred == null ? null : Number(refund.amount_transferred),
    has_transfer_proof: Boolean(refund.proof_attachment_key),
    amount_requested: Number(refund.amount_requested || 0),
    amount_approved: refund.amount_approved == null ? null : Number(refund.amount_approved),
    booking_code: refund.booking_code || null,
    order_code: refund.order_code || null,
    reference: `REF-${Number(refund.id)}`
  };
}

async function saveAttachment(file) {
  if (!file?.buffer?.length) throw fail('The image is empty.');
  if (file.buffer.length > MAX_ATTACHMENT_BYTES) throw fail('Images must be 5 MB or smaller.', 413);
  const detected = detectImageType(file.buffer);
  if (!detected) throw fail('Only JPG, PNG, or WebP images are allowed.', 415);
  const claimed = String(file.mimetype || '').toLowerCase().replace('image/jpg', 'image/jpeg');
  if (claimed !== detected) throw fail('The image content does not match its file type.', 415);
  const key = `${crypto.randomBytes(16).toString('hex')}${IMAGE_TYPES[detected]}`;
  const dir = storageDir();
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, key), file.buffer, { flag: 'wx', mode: 0o600 });
  return { key, mime: detected, size: file.buffer.length, name: cleanName(file.originalname) };
}

async function removeAttachment(key) {
  if (!KEY_PATTERN.test(String(key || ''))) return;
  await fs.promises.unlink(path.join(storageDir(), key)).catch(() => {});
}

async function postMessage(refundId, user, input = {}, file = null, { base } = {}) {
  const refund = await loadAuthorizedRefund(refundId, user);
  const text = cleanText(input.text);
  const clientId = String(input.client_message_id || '').trim();
  if (!CLIENT_ID_PATTERN.test(clientId)) throw fail('Invalid message reference. Please try again.');
  if (text.length > MAX_TEXT) throw fail(`Messages can be at most ${MAX_TEXT} characters.`);
  if (!text && !file) throw fail('Write a message or attach an image.');
  const role = isBackOffice(user) ? 'staff' : 'customer';

  const existing = await guarded(() => dbQuery(`${MESSAGE_SELECT} WHERE m.refund_request_id = ? AND m.sender_id = ? AND m.client_message_id = ?`,
    [refund.id, user.id, clientId]));
  if (existing[0]) return { duplicate: true, message: presentMessage(existing[0], user, base) };

  const stats = await guarded(() => dbQuery(`SELECT COUNT(*) AS total,
      SUM(m.sender_id = ? AND m.created_at > (NOW(3) - INTERVAL 1 MINUTE)) AS recent
    FROM refund_messages m WHERE m.refund_request_id = ?`, [user.id, refund.id]));
  if (Number(stats[0]?.total || 0) >= MAX_MESSAGES_PER_THREAD) throw fail('This conversation reached its message limit. Please visit the shop.', 429);
  if (Number(stats[0]?.recent || 0) >= MAX_MESSAGES_PER_MINUTE) throw fail('You are sending messages too quickly. Please wait a moment.', 429);

  const saved = file ? await saveAttachment(file) : null;
  let insertId;
  try {
    const result = await guarded(() => dbQuery(`INSERT INTO refund_messages
      (refund_request_id, sender_id, sender_role, message_text, attachment_key, attachment_mime, attachment_size, attachment_name, client_message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [refund.id, user.id, role, text || null, saved?.key || null, saved?.mime || null, saved?.size || null, saved?.name || null, clientId]));
    insertId = result.insertId;
  } catch (error) {
    if (saved) await removeAttachment(saved.key);
    if (error?.code === 'ER_DUP_ENTRY') {
      const again = await dbQuery(`${MESSAGE_SELECT} WHERE m.refund_request_id = ? AND m.sender_id = ? AND m.client_message_id = ?`,
        [refund.id, user.id, clientId]);
      if (again[0]) return { duplicate: true, message: presentMessage(again[0], user, base) };
    }
    throw error;
  }

  const rows = await dbQuery(`${MESSAGE_SELECT} WHERE m.id = ?`, [insertId]);
  const preview = text ? text.slice(0, 80) : 'Sent an image';
  const notice = role === 'customer'
    ? { user_role: 'backoffice', message: `Refund request #${refund.id}: new customer message — ${preview}` }
    : { user_role: 'customer', user_id: refund.customer_id, message: `Shop reply on your refund request: ${preview}` };
  createNotification({ ...notice, title: 'Refund conversation', type: refundNotificationType(refund), ref_id: refund.id || null })
    .catch(() => {});
  return { duplicate: false, message: presentMessage(rows[0], user, base) };
}

/** Safely resolves a validated private storage key on disk; never web-served under /uploads. */
async function resolvePrivateFilePath(attachmentKey, attachmentMime) {
  if (!KEY_PATTERN.test(String(attachmentKey || '')) || !Object.keys(IMAGE_TYPES).includes(attachmentMime)) {
    throw fail('Attachment not found.', 404);
  }
  const dir = storageDir();
  const full = path.resolve(dir, attachmentKey);
  if (path.dirname(full) !== dir) throw fail('Attachment not found.', 404);
  try { await fs.promises.access(full, fs.constants.R_OK); } catch { throw fail('Attachment file is unavailable.', 404); }
  return { path: full, mime: attachmentMime };
}

/** Resolves an attachment file only for a participant of that exact refund conversation. */
async function resolveAttachment(refundId, messageId, user) {
  const refund = await loadAuthorizedRefund(refundId, user);
  const mid = Number(messageId);
  if (!Number.isSafeInteger(mid) || mid <= 0) throw fail('Attachment not found.', 404);
  const rows = await guarded(() => dbQuery(
    'SELECT attachment_key, attachment_mime FROM refund_messages WHERE id = ? AND refund_request_id = ? AND attachment_key IS NOT NULL',
    [mid, refund.id]));
  const row = rows[0];
  if (!row) throw fail('Attachment not found.', 404);
  return resolvePrivateFilePath(row.attachment_key, row.attachment_mime);
}

/** Read-only claiming guide for the customer. Never changes refund state. */
async function claimInfo(refundId, user) {
  const refund = await loadAuthorizedRefund(refundId, user);
  const readiness = claimReadiness(refund);
  const method = normalizeClaimMethod(refund.claim_method);
  let shop = { name: 'YUS Party Favors', address: '' };
  try {
    const rows = await dbQuery('SELECT shop_name, address FROM shop_settings LIMIT 1');
    if (rows[0]?.shop_name) shop.name = String(rows[0].shop_name).trim();
    if (rows[0]?.address) shop.address = String(rows[0].address).trim();
  } catch { /* keep defaults */ }
  let steps = [];
  if (readiness.ready) {
    if (method === 'in_person_cash') {
      steps = [
        `Visit ${shop.name} in person. In-person cash refunds are not sent online.`,
        'Bring a valid government-issued ID and show your refund reference.',
        'Staff will verify your identity and refund approval.',
        'Sign the refund acknowledgment form.',
        'Staff hand over the cash and record it. Only then is the refund marked completed.'
      ];
    } else if (method === 'online_manual') {
      steps = [
        'Use the Refund Conversation below to share your preferred receiving details or upload an optional QR/account photo.',
        `${shop.name} processes manual transfers outside the app — no automatic gateway refund runs.`,
        'Once staff transfer the funds, they record the transfer reference and verify it for audit safety.',
        'Only authorized management can mark the refund completed after transfer verification.'
      ];
    } else {
      steps = [
        'Choose your preferred refund claim method below: In-Person Cash Claim (Walk-In) or Online Refund (Manual Transfer).',
        'For In-Person Cash Claim: visit the shop with valid government-issued ID, sign the acknowledgment, and receive cash directly.',
        'For Online Refund (Manual Transfer): coordinate your receiving details or QR screenshot directly in the Refund Conversation.'
      ];
    }
  }
  return {
    ...summarize(refund),
    ready: readiness.ready,
    not_ready_reason: readiness.reason,
    shop,
    steps
  };
}

module.exports = {
  MAX_TEXT, MAX_ATTACHMENT_BYTES, detectImageType, claimReadiness, conversationState,
  normalizeClaimMethod, claimMethodLabel, resolveEffectiveClaimMethod, presentClaimMethodLabel,
  claimMethodLocked, isSchemaMissingError,
  loadAuthorizedRefund, listMessages, postMessage, resolveAttachment, resolvePrivateFilePath,
  claimInfo, saveAttachment, removeAttachment, storageDir
};
