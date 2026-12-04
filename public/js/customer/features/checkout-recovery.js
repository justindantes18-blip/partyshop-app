
let pendingCheckoutFormRestore = null;
function checkoutDraftFields() {
  return [...document.querySelectorAll('.party-checkout-page input, .party-checkout-page select, .party-checkout-page textarea')]
    .filter(field => !['password', 'file', 'submit', 'button'].includes(field.type) &&
      !['cco-name', 'cco-email', 'cco-agree-terms'].includes(field.id));
}
function captureCheckoutFormDraft() {
  return {
    fields: checkoutDraftFields().map((field, index) => ({ id: field.id, name: field.name,
      index, value: String(field.value || '').slice(0, 10000), checked: Boolean(field.checked) })),
    paymentPlan: getSelectedBookingPaymentPlan(),
    shopFulfillment: checkoutWizardState.shopFulfillment,
    eventType: checkoutWizardState.eventType,
    ai: window.aiCheckoutDraft ? { id: window.aiCheckoutDraft.id, version: window.aiCheckoutDraft.version,
      review: window.aiCheckoutDraft.review } : null,
    filesNeeded: [...new Set([
      ...[...document.querySelectorAll('.party-checkout-page input[type="file"]')]
        .filter(field => field.files?.length).map(field => field.id || field.name || 'Reference images'),
      ...(typeof hostReferenceFiles !== 'undefined' ? [...hostReferenceFiles.keys()].map(id => `Service reference ${id}`) : [])
    ])]
  };
}

const CHECKOUT_RECOVERY_DRAFT_KEY = 'yps_checkout_recovery_draft';
const CHECKOUT_RECOVERY_DRAFT_MAX_AGE_MS = 2 * 60 * 60 * 1000;
function sanitizeCheckoutRecoveryDraft(draft) {
  if (!draft || typeof draft !== 'object') return null;
  return {
    fields: Array.isArray(draft.fields) ? draft.fields : [],
    paymentPlan: draft.paymentPlan,
    shopFulfillment: draft.shopFulfillment || null,
    eventType: draft.eventType || '',
    ai: draft.ai || null,
    filesNeeded: Array.isArray(draft.filesNeeded) ? draft.filesNeeded : []
  };
}
function writeCheckoutRecoveryDraft(draft) {
  try {
    const safe = sanitizeCheckoutRecoveryDraft(draft);
    if (!safe) return;
    sessionStorage.setItem(CHECKOUT_RECOVERY_DRAFT_KEY, JSON.stringify({
      customer_id: Number(getLoggedInCustomer()?.id || 0),
      created_at: new Date().toISOString(),
      draft: safe
    }));
  } catch {}
}
function readCheckoutRecoveryDraft() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(CHECKOUT_RECOVERY_DRAFT_KEY) || 'null');
    if (!stored) return null;
    const age = Date.now() - Date.parse(stored.created_at);
    if (!Number.isFinite(age) || age < 0 || age > CHECKOUT_RECOVERY_DRAFT_MAX_AGE_MS ||
        Number(stored.customer_id) !== Number(getLoggedInCustomer()?.id || 0)) {
      sessionStorage.removeItem(CHECKOUT_RECOVERY_DRAFT_KEY);
      return null;
    }
    return sanitizeCheckoutRecoveryDraft(stored.draft);
  } catch { return null; }
}
function consumeCheckoutRecoveryDraft() {
  try { sessionStorage.removeItem(CHECKOUT_RECOVERY_DRAFT_KEY); } catch {}
}

function restoreCheckoutFormDraft({ finish = false } = {}) {
  if (!pendingCheckoutFormRestore && typeof sessionStorage !== 'undefined') {
    pendingCheckoutFormRestore = readCheckoutRecoveryDraft();
  }
  const draft = pendingCheckoutFormRestore;
  if (!draft) return;
  const fields = checkoutDraftFields();
  for (const saved of draft.fields || []) {
    const field = saved.id ? document.getElementById(saved.id) : fields[saved.index];
    if (!field || field.type === 'file' || field.type === 'password' || field.name !== saved.name) continue;
    field.value = saved.value;
    if (['checkbox', 'radio'].includes(field.type)) field.checked = saved.checked;
  }
  checkoutWizardState.shopFulfillment = draft.shopFulfillment;
  checkoutWizardState.eventType = draft.eventType || '';
  checkoutWizardState.termsAccepted = false;
  window.aiCheckoutDraft = draft.ai;
  setSelectedBookingPaymentPlan(draft.paymentPlan);
  checkoutWizardState.currentStep = getCheckoutWizardFinalStep();
  checkoutWizardState.highestCompletedStep = checkoutWizardState.currentStep - 1;
  document.querySelectorAll('.checkout-date-native').forEach(refreshCheckoutDateControl);
  ['cco-start-time', 'cco-end-time'].forEach(prefix => {
    const input = document.getElementById(prefix);
    if (input && typeof setCheckoutEventTimeControlValue === 'function') setCheckoutEventTimeControlValue(prefix, input.value);
  });
  for (const [level, parent] of [['city', 'province'], ['barangay', 'city']]) {
    const input = document.getElementById(`cco-venue-${level}`);
    if (input) input.disabled = !document.getElementById(`cco-venue-${parent}-code`)?.value;
  }
  if (finish) {
    pendingCheckoutFormRestore = null;
    consumeCheckoutRecoveryDraft();
    const pending = getPendingCustomerCheckout();
    if (draft.filesNeeded?.length && !pending?.booking_id && !pending?.sales_order_id && !pending?.checkout_group_id) showCustomAlert('Your checkout details were restored. Please reselect the reference files for: ' +
      draft.filesNeeded.map(escHtml).join(', ') + '. Other details are retained.', 'Reference files needed');
  }
}

async function readCustomerCheckoutAttempt(key) {
  const response = await fetch(`/api/checkout-attempts/${encodeURIComponent(key)}/status`, { cache: 'no-store' });
  if (response.status === 404) return null;
  const data = await parseCheckoutApiResponse(response);
  if (!response.ok || data.invalidResponse) throw new Error(data.message || 'Unable to verify the previous payment. Please try again.');
  return data;
}

async function resolveCustomerCheckoutAttempt(key) {
  const response = await fetch(`/api/checkout-attempts/${encodeURIComponent(key)}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  if (response.status === 404) return { resolved: true, already_paid: false, not_found: true };
  const data = await parseCheckoutApiResponse(response);
  if (!response.ok || data.invalidResponse) {
    throw Object.assign(
      new Error(data.message || 'Unable to resolve the previous checkout session right now.'),
      { code: data.code || 'CHECKOUT_RESOLUTION_FAILED', status: response.status }
    );
  }
  return data;
}

function getPreviousAuthoritativeTotals(pending = {}, serverStatus = {}) {
  const authoritative = serverStatus?.authoritative_totals || {};
  const trusted = serverStatus?.trusted_totals || pending?.trusted_totals || {};
  const pick = (...values) => {
    for (const value of values) {
      if (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) {
        return Math.round(Number(value) * 100) / 100;
      }
    }
    return 0;
  };
  const bookingSubtotal = pick(authoritative.booking_subtotal, trusted.booking_subtotal);
  const salesSubtotal = pick(authoritative.sales_subtotal, trusted.sales_subtotal);
  const combinedFromSubtotals = Math.round((bookingSubtotal + salesSubtotal) * 100) / 100;
  const totalAmount = pick(
    authoritative.total_amount > 0 ? authoritative.total_amount : null,
    trusted.total_amount > 0 ? trusted.total_amount : null,
    combinedFromSubtotals > 0 ? combinedFromSubtotals : null,
    pending?.reviewed_snapshot?.totals?.total_amount,
    authoritative.payment_required_now,
    trusted.payment_required_now
  );
  const paymentRequiredNow = pick(
    authoritative.payment_required_now,
    trusted.payment_required_now,
    pending?.reviewed_snapshot?.totals?.payment_required_now
  );
  const remainingBalance = pick(
    authoritative.remaining_balance,
    trusted.remaining_booking_balance,
    Math.max(0, totalAmount - paymentRequiredNow)
  );
  return { totalAmount, paymentRequiredNow, remainingBalance, bookingSubtotal, salesSubtotal };
}

function evaluateExistingCheckoutMatch(pending = {}, serverStatus = {}, currentSnapshot = null) {
  const snapshot = currentSnapshot || (typeof buildCurrentReviewedCheckoutSnapshot === 'function'
    ? buildCurrentReviewedCheckoutSnapshot()
    : null);
  const reasons = [];
  const prevTotals = getPreviousAuthoritativeTotals(pending, serverStatus);
  const currTotals = {
    totalAmount: Number(snapshot?.totals?.total_amount || 0),
    paymentRequiredNow: Number(snapshot?.totals?.payment_required_now || 0),
    remainingBalance: Number(snapshot?.totals?.remaining_balance || 0)
  };

  const prevMode = String(serverStatus?.checkout_mode || pending?.mode || '').trim().toLowerCase();
  const currMode = String(snapshot?.mode || checkoutWizardState?.mode || '').trim().toLowerCase();
  if (prevMode && currMode && prevMode !== currMode) {
    reasons.push('The checkout type changed (for example, between shop items, event booking, or combined checkout).');
  }

  if (currMode === 'booking' && (Number(serverStatus?.sales_order_id || 0) > 0 || Number(serverStatus?.checkout_group_id || 0) > 0)) {
    reasons.push('The previous session included shop items that are no longer part of this booking checkout.');
  } else if (currMode === 'sale' && (Number(serverStatus?.booking_id || 0) > 0 || Number(serverStatus?.checkout_group_id || 0) > 0)) {
    reasons.push('The previous session included an event booking that is no longer part of this shop order.');
  } else if (currMode === 'combined' && !serverStatus?.checkout_group_id && (serverStatus?.booking_id || serverStatus?.sales_order_id)) {
    reasons.push('The previous session did not cover both booking and shop items together.');
  }

  const prevOption = String(serverStatus?.payment_option || pending?.reviewed_snapshot?.payment_option || pending?.form_draft?.paymentPlan || '').trim().toLowerCase();
  const currOption = String(snapshot?.payment_option || (currMode === 'sale' ? 'full' : getSelectedBookingPaymentPlan())).trim().toLowerCase();
  if (prevOption && currOption && prevOption !== currOption) {
    reasons.push('Your selected payment plan changed.');
  }

  const totalDiffers = prevTotals.totalAmount > 0 && currTotals.totalAmount > 0 &&
    Math.abs(prevTotals.totalAmount - currTotals.totalAmount) >= 0.01;
  const dueDiffers = prevTotals.paymentRequiredNow > 0 && currTotals.paymentRequiredNow > 0 &&
    Math.abs(prevTotals.paymentRequiredNow - currTotals.paymentRequiredNow) >= 0.01;
  if (dueDiffers || totalDiffers) {
    reasons.push('The reviewed checkout total or payment due now no longer matches the previous payment session.');
  }

  const changes = {
    modeChanged: Boolean(prevMode && currMode && prevMode !== currMode),
    paymentOptionChanged: Boolean(prevOption && currOption && prevOption !== currOption),
    amountChanged: Boolean(dueDiffers || totalDiffers),
    totalChanged: Boolean(totalDiffers),
    dueChanged: Boolean(dueDiffers),
    scheduleChanged: false,
    fulfillmentChanged: false,
    shopItemsChanged: false,
    packageChanged: false,
    cartChanged: false,
    selectionsChanged: false
  };

  const normDate = value => String(value || '').trim().slice(0, 10);
  const normTime = value => String(value || '').trim().slice(0, 5);

  if (snapshot) {
    const fingerprintMismatch = Boolean(pending?.checkout_fingerprint && pending.checkout_fingerprint !== snapshot.fingerprint);
    if (pending?.cart_signature && snapshot.cart_signature && pending.cart_signature !== snapshot.cart_signature) {
      changes.cartChanged = true;
    }
    if (pending?.selection_modified_since_save) {
      changes.cartChanged = true;
    }
    changes.__fingerprintMismatch = fingerprintMismatch;
  }

  const serverSchedule = serverStatus?.event_schedule;
  const currSchedule = snapshot?.event_schedule;
  if (currMode !== 'sale' && serverSchedule?.event_date && currSchedule?.event_date) {
    const sameDates = normDate(serverSchedule.event_date) === normDate(currSchedule.event_date) &&
      normDate(serverSchedule.event_end_date || serverSchedule.event_date) === normDate(currSchedule.event_end_date || currSchedule.event_date);
    const sameTimes = (!serverSchedule.event_start_time || normTime(serverSchedule.event_start_time) === normTime(currSchedule.event_start_time)) &&
      (!serverSchedule.event_end_time || normTime(serverSchedule.event_end_time) === normTime(currSchedule.event_end_time));
    if (!sameDates || !sameTimes) {
      changes.scheduleChanged = true;
      reasons.push('Your event schedule changed.');
    }
  }

  const serverFulfillment = serverStatus?.fulfillment;
  const currFulfillment = snapshot?.fulfillment;
  if (currMode !== 'booking' && serverFulfillment?.fulfillment_method && currFulfillment?.fulfillment_method) {
    const sameMethod = String(serverFulfillment.fulfillment_method).toLowerCase() === String(currFulfillment.fulfillment_method).toLowerCase();
    const samePickupDate = !serverFulfillment.pickup_date || serverFulfillment.pickup_date === currFulfillment.pickup_date;
    if (!sameMethod || !samePickupDate) {
      changes.fulfillmentChanged = true;
      reasons.push('Your shop fulfillment details changed.');
    }
  }

  const serverManifest = serverStatus?.authoritative_manifest;
  if (serverManifest && snapshot) {
    if (currMode !== 'booking' && typeof serverManifest.sales_items_sig === 'string' &&
        (serverManifest.sales_items_sig || snapshot.sales_items_sig) &&
        serverManifest.sales_items_sig !== snapshot.sales_items_sig) {
      changes.shopItemsChanged = true;
      reasons.push('Your shop products, variants, or quantities changed.');
    }
    if (currMode !== 'sale' && (serverManifest.package_id || snapshot.package_id) &&
        Number(serverManifest.package_id || 0) !== Number(snapshot.package_id || 0)) {
      changes.packageChanged = true;
      reasons.push('Your selected package changed.');
    }
  }

  if (changes.cartChanged) {
    reasons.push(pending?.selection_modified_since_save
      ? 'Your cart or package selection was updated after returning from payment.'
      : 'Your shopping cart selections changed.');
  }


  const explained = changes.modeChanged || changes.paymentOptionChanged || changes.amountChanged ||
    changes.scheduleChanged || changes.fulfillmentChanged || changes.shopItemsChanged ||
    changes.packageChanged || changes.cartChanged;
  if (changes.__fingerprintMismatch && !explained) {
    changes.selectionsChanged = true;
    reasons.push('Your selected items, variants, quantities, schedule, or fulfillment details changed.');
  }
  delete changes.__fingerprintMismatch;

  const uniqueReasons = [...new Set(reasons)];
  const statusLower = String(serverStatus?.status || '').trim().toLowerCase();
  const hasResumableUrl = statusLower === 'awaiting_payment' && typeof isValidTrustedCheckoutUrl === 'function' && isValidTrustedCheckoutUrl(serverStatus?.checkout_url);
  const hasResumablePreparedStandalone = ['prepared', 'awaiting_payment'].includes(statusLower) &&
    !serverStatus?.checkout_group_id && Boolean(serverStatus?.booking_id || serverStatus?.sales_order_id);
  const amountsMatch = !dueDiffers && !totalDiffers && prevTotals.paymentRequiredNow > 0;
  const matches = uniqueReasons.length === 0 && amountsMatch;

  return {
    matches,
    amountsMatch,
    canContinueExisting: Boolean(matches && (hasResumableUrl || hasResumablePreparedStandalone)),
    canReplace: Boolean(!serverStatus?.already_paid && (serverStatus?.can_replace !== false) &&
      !['provider_manual_review', 'processing'].includes(statusLower)),
    reasons: uniqueReasons,
    changes,
    previousTotals: prevTotals,
    currentTotals: currTotals
  };
}

function formatExistingCheckoutStatusLabel(status, paymentStatus) {
  const raw = String(status || paymentStatus || '').trim().toLowerCase();
  if (raw === 'awaiting_payment') return 'Awaiting payment';
  if (raw === 'prepared') return 'Prepared — awaiting payment session';
  if (raw === 'provider_ambiguous') return 'Verifying PayMongo session';
  if (raw === 'provider_manual_review') return 'Needs staff verification';
  if (raw === 'processing') return 'Processing payment request';
  if (raw === 'paid') return 'Paid';
  if (raw === 'expired') return 'Expired';
  if (raw === 'cancelled' || raw === 'canceled') return 'Cancelled';
  if (raw === 'failed') return 'Incomplete';
  return raw ? raw.replace(/_/g, ' ') : 'Pending review';
}

function formatExistingCheckoutSchedule(schedule) {
  if (!schedule?.event_date) return '';
  const start = schedule.event_date;
  const end = schedule.event_end_date && schedule.event_end_date !== start ? ` to ${schedule.event_end_date}` : '';
  const timeRange = schedule.event_start_time
    ? ` • ${schedule.event_start_time}${schedule.event_end_time ? ` – ${schedule.event_end_time}` : ''}`
    : '';
  return `${start}${end}${timeRange}`;
}

function getExistingCheckoutReferenceLabel(pending = {}, serverStatus = {}) {
  const parts = [
    serverStatus?.reference_code,
    !serverStatus?.reference_code ? serverStatus?.checkout_code : null,
    !serverStatus?.reference_code ? (serverStatus?.booking_code || pending?.booking_code) : null,
    !serverStatus?.reference_code ? (serverStatus?.order_code || pending?.order_code) : null
  ].filter(Boolean);
  if (parts.length) return [...new Set(parts)].join(' / ');
  if (serverStatus?.booking_id || pending?.booking_id) return `Booking #${serverStatus?.booking_id || pending?.booking_id}`;
  if (serverStatus?.sales_order_id || pending?.sales_order_id) return `Order #${serverStatus?.sales_order_id || pending?.sales_order_id}`;
  if (serverStatus?.checkout_group_id || pending?.checkout_group_id) return `Checkout #${serverStatus?.checkout_group_id || pending?.checkout_group_id}`;
  return 'Previous checkout attempt';
}

function showReviewExistingCheckoutDialog({ pending, serverStatus, currentSnapshot, evaluation, onUpdateCheckout }) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return Promise.resolve('back');
  }
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'before-pay-dialog existing-checkout-dialog';
  dialog.setAttribute('aria-labelledby', 'existing-checkout-title');
  dialog.setAttribute('aria-describedby', 'existing-checkout-summary');

  const safeEsc = typeof escHtml === 'function' ? escHtml : value => String(value ?? '');
  const moneyHtml = typeof formatPesoHtml === 'function'
    ? formatPesoHtml
    : value => `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const reference = getExistingCheckoutReferenceLabel(pending, serverStatus);
  const statusLabel = formatExistingCheckoutStatusLabel(serverStatus?.status, serverStatus?.payment_status);
  const scheduleText = formatExistingCheckoutSchedule(serverStatus?.event_schedule);
  const currentScheduleText = formatExistingCheckoutSchedule(currentSnapshot?.event_schedule);
  const prevTotals = evaluation.previousTotals;
  const currTotals = evaluation.currentTotals;
  const changes = evaluation.changes || {};
  const matches = Boolean(evaluation.matches);

  const statusToneClass = matches ? 'is-matching' : evaluation.canReplace ? 'is-mismatch' : 'is-blocked';
  const bannerHeading = matches ? 'Checkout Unchanged' : 'Checkout Changed';
  const bannerBody = matches
    ? 'Your current selections match the existing payment session. You can continue without creating another checkout.'
    : `Your booking or order details have changed. The previous payment session must be safely resolved before continuing.${evaluation.canReplace ? '' : ' It cannot be replaced right now because its payment status still requires verification.'}`;

  const changedLabels = [];
  if (changes.scheduleChanged) changedLabels.push('Event schedule');
  if (changes.amountChanged) changedLabels.push('Payment amount');
  if (changes.paymentOptionChanged) changedLabels.push('Payment plan');
  if (changes.cartChanged || changes.selectionsChanged) changedLabels.push('Selected items or services');
  if (changes.packageChanged) changedLabels.push('Package');
  if (changes.shopItemsChanged) changedLabels.push('Shop products');
  if (changes.fulfillmentChanged) changedLabels.push('Shop fulfillment');
  if (changes.modeChanged) changedLabels.push('Checkout type');

  const row = (label, valueHtml, { changed = false, wide = false } = {}) =>
    `<div class="existing-checkout-row${changed ? ' is-changed' : ''}${wide ? ' is-wide' : ''}">` +
    `<dt>${safeEsc(label)}</dt><dd>${valueHtml}${changed ? '<span class="existing-checkout-changed-tag">Changed</span>' : ''}</dd></div>`;

  const previousRows = [
    row('Reference', safeEsc(reference)),
    row('Payment status', `<span class="existing-checkout-status-pill">${safeEsc(statusLabel)}</span>`),
    scheduleText ? row('Event schedule', safeEsc(scheduleText), { wide: true }) : '',
    row('Checkout total', moneyHtml(prevTotals.totalAmount)),
    row('Amount due', moneyHtml(prevTotals.paymentRequiredNow))
  ].join('');

  const updatedRows = [
    row('Checkout total', moneyHtml(currTotals.totalAmount), { changed: Boolean(changes.totalChanged) }),
    row('Amount due now', moneyHtml(currTotals.paymentRequiredNow), { changed: Boolean(changes.dueChanged) }),
    currentScheduleText ? row('Event schedule', safeEsc(currentScheduleText), { wide: true, changed: Boolean(changes.scheduleChanged) }) : ''
  ].join('');

  const amountNote = !changes.amountChanged && changedLabels.length
    ? '<p class="existing-checkout-note">Your payment amounts are unchanged.</p>'
    : '';
  const changedList = changedLabels.length
    ? `<div class="existing-checkout-changes"><span class="existing-checkout-changes-label">What changed</span><ul>${changedLabels.map(label => `<li>${safeEsc(label)}</li>`).join('')}</ul></div>`
    : '';

  dialog.innerHTML = `
    <header class="existing-checkout-header">
      <h2 id="existing-checkout-title">Review Existing Checkout</h2>
      <p id="existing-checkout-summary">You have an unfinished checkout. Review the details before continuing.</p>
    </header>
    <div class="existing-checkout-body">
      <div class="existing-checkout-banner ${statusToneClass}" role="status">
        <strong>${safeEsc(bannerHeading)}</strong>
        <p>${safeEsc(bannerBody)}</p>
      </div>
      <section class="existing-checkout-card" aria-labelledby="existing-checkout-prev-title">
        <h3 id="existing-checkout-prev-title">Previous Checkout</h3>
        <dl class="existing-checkout-rows">${previousRows}</dl>
      </section>
      ${!matches ? `
        <section class="existing-checkout-card is-updated" aria-labelledby="existing-checkout-new-title">
          <h3 id="existing-checkout-new-title">Updated Checkout</h3>
          <dl class="existing-checkout-rows">${updatedRows}</dl>
          ${amountNote}
          ${changedList}
        </section>
      ` : ''}
      <p class="existing-checkout-error" data-existing-checkout-error role="alert" hidden></p>
    </div>
    <footer class="before-pay-actions existing-checkout-actions">
      <button type="button" class="btn btn-outline" data-existing-action="back">Back to Review</button>
      ${evaluation.canContinueExisting ? '<button type="button" class="btn btn-primary" data-existing-action="continue">Continue Existing Payment</button>' : ''}
      ${!matches && evaluation.canReplace ? '<button type="button" class="btn btn-primary" data-existing-action="update">Update Checkout</button>' : ''}
    </footer>
  `;

  document.body.append(dialog);
  return new Promise(resolve => {
    let settled = false;
    let busy = false;
    const backBtn = dialog.querySelector('[data-existing-action="back"]');
    const continueBtn = dialog.querySelector('[data-existing-action="continue"]');
    const updateBtn = dialog.querySelector('[data-existing-action="update"]');
    const errorEl = dialog.querySelector('[data-existing-checkout-error]');

    const finish = outcome => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      if (previousFocus?.isConnected) previousFocus.focus();
      resolve(outcome);
    };

    backBtn?.addEventListener('click', () => {
      if (busy) return;
      finish('back');
    });

    continueBtn?.addEventListener('click', () => {
      if (busy || !evaluation.canContinueExisting) return;
      continueBtn.disabled = true;
      finish('continue');
    });

    updateBtn?.addEventListener('click', async () => {
      if (busy || typeof onUpdateCheckout !== 'function') return;
      busy = true;
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
      if (backBtn) backBtn.disabled = true;
      updateBtn.disabled = true;
      const originalLabel = updateBtn.textContent;
      updateBtn.textContent = 'Updating Checkout...';
      try {
        const updateOutcome = await onUpdateCheckout();
        finish(updateOutcome || 'updated');
      } catch (error) {
        busy = false;
        if (backBtn) backBtn.disabled = false;
        updateBtn.disabled = false;
        updateBtn.textContent = originalLabel;
        if (errorEl) {
          errorEl.textContent = error?.message || 'Unable to safely cancel the previous payment session right now. Please wait a moment or return to review.';
          errorEl.hidden = false;
        }
      }
    });

    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (busy) return;
      finish('back');
    });

    dialog.showModal();
    (backBtn || continueBtn || updateBtn)?.focus();
  });
}

function resetPendingAttemptForFreshCheckout({ reason = '' } = {}) {

  let keptDraft = null;
  try {
    keptDraft = (typeof document !== 'undefined' && document.querySelector?.('.party-checkout-page') ? captureCheckoutFormDraft() : null) ||
      getPendingCustomerCheckout()?.form_draft || null;
  } catch { keptDraft = getPendingCustomerCheckout()?.form_draft || null; }
  clearPendingCustomerCheckout();
  if (keptDraft) {
    const safe = sanitizeCheckoutRecoveryDraft(keptDraft);
    pendingCheckoutFormRestore = safe;
    writeCheckoutRecoveryDraft(safe);
  }
  if (reason && typeof showToast === 'function') showToast('info', reason);
  if (typeof clearCheckoutAttemptMetadata === 'function') clearCheckoutAttemptMetadata();
  checkoutWizardState.attemptKey = getOrCreateCheckoutAttemptKey({ renew: true });
  checkoutWizardState.attemptNeedsReset = false;
  const activeItems = typeof resolveActiveCheckoutSelection === 'function'
    ? resolveActiveCheckoutSelection().items
    : getActiveCheckoutCart();
  const signature = getCheckoutAttemptCompositionSignature(activeItems);
  checkoutWizardState.compositionSignature = signature;
  rememberCheckoutAttemptContext(checkoutWizardState.attemptKey, checkoutWizardState.mode, signature);
}

async function reconcileCheckoutBeforePayment() {
  const pending = getPendingCustomerCheckout();
  if (!pending?.checkout_attempt_key) return false;
  let result;
  try { result = await readCustomerCheckoutAttempt(pending.checkout_attempt_key); }
  catch (error) { showCustomAlert(error.message, 'Payment verification unavailable'); return true; }
  if (!result) {
    resetPendingAttemptForFreshCheckout({ reason: 'The previous payment session is no longer valid, so it was not reused. Your details were kept for a fresh checkout.' });
    return false;
  }
  if (result.already_paid) {
    handleAlreadyPaidCheckout({ ...pending, ...result });
    return true;
  }

  const normalizedStatus = String(result.status || '').trim().toLowerCase();
  if (['expired', 'cancelled'].includes(normalizedStatus) ||
      (normalizedStatus === 'failed' && !result.has_active_session)) {
    try {
      const resolved = await resolveCustomerCheckoutAttempt(pending.checkout_attempt_key);
      if (resolved?.already_paid) {
        handleAlreadyPaidCheckout({ ...pending, ...result, ...resolved });
        return true;
      }
      resetPendingAttemptForFreshCheckout({ reason: 'The previous payment session expired and was safely released. Your details were kept for a fresh checkout.' });
      return false;
    } catch (error) {
      showCustomAlert(error.message || 'Unable to clear the expired checkout reservation right now. Please try again.', 'Checkout verification');
      return true;
    }
  }

  const currentSnapshot = typeof buildCurrentReviewedCheckoutSnapshot === 'function'
    ? buildCurrentReviewedCheckoutSnapshot()
    : null;
  const evaluation = evaluateExistingCheckoutMatch(pending, result, currentSnapshot);

  const action = await showReviewExistingCheckoutDialog({
    pending,
    serverStatus: result,
    currentSnapshot,
    evaluation,
    onUpdateCheckout: async () => {
      const resolved = await resolveCustomerCheckoutAttempt(pending.checkout_attempt_key);
      if (resolved?.already_paid) {
        handleAlreadyPaidCheckout({ ...pending, ...result, ...resolved });
        return 'paid';
      }
      resetPendingAttemptForFreshCheckout();
      return 'updated';
    }
  });

  if (action === 'paid') return true;
  if (action === 'updated') return false;
  if (action !== 'continue') return true;

  if (!evaluation.matches || !evaluation.amountsMatch) {
    return true;
  }

  if (normalizedStatus === 'awaiting_payment' && isValidTrustedCheckoutUrl(result.checkout_url)) {
    window.location.href = result.checkout_url;
    return true;
  }



  if (!result.checkout_group_id && (result.booking_id || result.sales_order_id)) {
    const booking = Boolean(result.booking_id);
    const expectedPaymentNow = evaluation.currentTotals.paymentRequiredNow;
    try {
      const response = await fetch(booking ? '/api/paymongo/checkout' : '/api/paymongo/sales-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkout_attempt_key: pending.checkout_attempt_key,
          ...(booking ? { booking_id: result.booking_id } : { order_id: result.sales_order_id })
        })
      });
      const data = await parseCheckoutApiResponse(response);
      if (!response.ok || data.invalidResponse) handleCheckoutApiFailure(response, data, 'payment_provider');
      else if (data.already_paid || data.completed) handleAlreadyPaidCheckout({ ...pending, ...data });
      else if (canRedirectToPreparedCheckout({ ...pending, ...data }, pending.mode, { expectedPaymentNow })) {
        window.location.href = data.checkout_url;
      } else {
        showCustomAlert(
          data.amountMismatch
            ? 'The existing checkout amount no longer matches your reviewed summary. Please update your checkout before continuing.'
            : 'The existing checkout could not be resumed. Your details are saved.',
          'Checkout unavailable'
        );
      }
    } catch {
      showCustomAlert('The existing payment could not be verified. Your details are saved. Please retry.', 'Checkout unavailable');
    }
    return true;
  }

  showCustomAlert('The existing payment session could not be resumed safely. Please review your checkout and try again.', 'Checkout unavailable');
  return true;
}

window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  checkoutWizardState.isSubmitting = false;
  checkoutWizardState.termsAccepted = false;
  document.querySelectorAll('.js-place-customer-booking').forEach(button => { button.disabled = false; });
  handlePaymongoReturn({ interrupted: true });
});
