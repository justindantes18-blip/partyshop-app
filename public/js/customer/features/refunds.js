async function customerRefundApi(path, body) {
  const response = await fetch(`/api/customer/${path}`, body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  } : {});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallbackMsg = "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.";
    const safeMsg = window.PartyShopRefundChat?.sanitizeError
      ? window.PartyShopRefundChat.sanitizeError(
          { status: response.status, code: data.code, message: data.message },
          "customer",
          "general"
        )
      : (response.status >= 500 ? fallbackMsg : (data.message || fallbackMsg));
    throw new Error(safeMsg);
  }
  return data;
}

function describeCustomerRefundStatus(input = "", maybeRow = null) {
  const row = (typeof input === "object" && input !== null) ? input : (maybeRow || {});
  const status = String((typeof input === "string" ? input : row.status) || "").trim().toLowerCase();
  if (status === "completed") {
    if (row.provider === "online_manual" || row.claim_method === "online_manual" || row.online_transfer_id) {
      return { label: "Refund Completed", tone: "completed" };
    }
    if (row.provider === "in_person_cash" || row.cash_claim_id) {
      return { label: "Refund Completed", tone: "completed" };
    }
    if (row.provider_refund_id) {
      return { label: "Provider Refund Completed", tone: "completed" };
    }
    return { label: "Completed — Settlement Review", tone: "warning" };
  }
  if (status === "approved") {
    const method = String(row.claim_method || "").trim().toLowerCase();
    if (method === "online_manual") {
      const tStatus = String(row.transfer_status || "").trim().toLowerCase();
      if (tStatus === "pending_verification" || tStatus === "verified") {
        return { label: "Online Refund — Transfer Under Verification", tone: "processing" };
      }
      return { label: "Online Refund — Processing", tone: "processing" };
    }
    if (method === "in_person_cash") {
      return { label: "Ready for In-Person Claim", tone: "approved" };
    }
    return { label: row.claim_ready === false ? "Refund Approved" : "Approved — Awaiting Claim Method", tone: "approved" };
  }
  const map = {
    pending_review: { label: "Pending Approval", tone: "pending" },
    processing: { label: "Online Refund — Processing", tone: "processing" },
    rejected: { label: "Refund Rejected", tone: "rejected" },
    manual_review: { label: "Under Staff Verification", tone: "warning" },
    failed: { label: "Claim Verification Failed", tone: "rejected" }
  };
  return map[status] || {
    label: status ? status.replaceAll("_", " ") : "Pending Approval",
    tone: "pending"
  };
}

function buildCustomerRefundReferenceLabel(row = {}) {
  const parts = [];
  if (row.booking_code) {
    parts.push(`Booking ${row.booking_code}`);
  } else if (Number(row.booking_id) > 0) {
    parts.push(`Booking #${Number(row.booking_id)}`);
  }
  if (row.order_code) {
    parts.push(`Order ${row.order_code}`);
  } else if (Number(row.sales_order_id) > 0) {
    parts.push(`Order #${Number(row.sales_order_id)}`);
  }
  if (!parts.length && row.checkout_code) {
    parts.push(`Checkout ${row.checkout_code}`);
  }
  return parts.join(" · ");
}

function buildCustomerRefundPaymentOptionLabel(row = {}) {
  const ref = buildCustomerRefundReferenceLabel(row);
  const receipt = row.receipt_no || `Payment #${Number(row.transaction_id)}`;
  const prefix = ref ? `${ref} (${receipt})` : receipt;
  return `${prefix} — PHP ${Number(row.amount || 0).toFixed(2)}`;
}

function openCustomerRefundConversation(refundId) {
  return window.PartyShopRefundChat?.open({ role: "customer", refundId: Number(refundId) });
}

function openCustomerRefundClaim(refundId) {
  return window.PartyShopRefundChat?.open({ role: "customer", refundId: Number(refundId), showClaim: true });
}

function findMatchingOrderRefunds(requests = [], orderId = 0, paymentGroup = null) {
  const targetOrderId = Number(orderId || paymentGroup?.sales_order_id || 0);
  const groupCheckoutId = Number(paymentGroup?.checkout_group_id || 0);
  const txIds = new Set(
    (Array.isArray(paymentGroup?.transaction_ids) ? paymentGroup.transaction_ids : [paymentGroup?.transaction_id])
      .map(id => Number(id || 0))
      .filter(Boolean)
  );
  return (Array.isArray(requests) ? requests : []).filter(row => {
    if (!row) return false;
    if (targetOrderId > 0 && Number(row.sales_order_id || 0) === targetOrderId) return true;
    if (groupCheckoutId > 0 && Number(row.checkout_group_id || 0) === groupCheckoutId) return true;
    if (txIds.size && txIds.has(Number(row.source_transaction_id || 0))) return true;
    return false;
  });
}

function isEligibleOrderPaymentForRefund(row = {}, requests = []) {
  if (!row || Number(row.sales_order_id || 0) <= 0 || Number(row.booking_id || 0) > 0) return false;
  if (findMatchingOrderRefunds(requests, row.sales_order_id, row).length > 0) return false;
  if (typeof row.refund_eligible === "boolean") return row.refund_eligible;
  if (row.ineligible_reason) return false;
  if (row.paid_at === undefined) return true;
  const policy = globalThis.PartyShopPaymentPolicy;
  if (!policy?.orderRefundWindow) return false;
  return policy.orderRefundWindow({
    paidAt: row.paid_at || null,
    requestedAt: row.server_now || undefined,
    isPaid: true
  }).eligible;
}

function formatCustomerRefundDeadline(deadlineIso = "") {
  if (!deadlineIso) return "";
  const dt = new Date(deadlineIso);
  if (!Number.isFinite(dt.getTime())) return "";
  return dt.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}

function customerRefundActionButtons(row = {}) {
  const id = Number(row.id);
  if (!id) return "";
  const claim = row.claim_ready === true
    ? `<button type="button" class="btn btn-primary btn-sm" data-csp-click="openCustomerRefundClaim" data-csp-arg-0="${id}" data-csp-arg-0-kind="number">
         <span class="material-symbols-rounded" aria-hidden="true">storefront</span>Claim Refund</button>` : "";
  return `<div class="rc-card-actions">${claim}
    <button type="button" class="btn btn-outline btn-sm" data-csp-click="openCustomerRefundConversation" data-csp-arg-0="${id}" data-csp-arg-0-kind="number">
      <span class="material-symbols-rounded" aria-hidden="true">forum</span>Message Shop</button></div>`;
}

async function openCustomerRefundRequests(contextKind = null, contextId = null, focusRefundId = null) {
  const existingDialog = document.getElementById("customer-refund-dialog");
  if (existingDialog) {
    existingDialog.remove();
  }

  const normalizedKind = contextKind ? String(contextKind).trim().toLowerCase() : "";
  const normalizedTargetId = Number(contextId || 0) || 0;
  const normalizedRefundId = Number(focusRefundId || 0) || 0;
  const historyOnly = normalizedKind === 'booking' || normalizedKind === 'history';

  const dialog = document.createElement("dialog");
  const previousFocus = document.activeElement;
  dialog.id = "customer-refund-dialog";
  dialog.className = "before-pay-dialog refund-dialog";
  dialog.setAttribute("aria-labelledby", "customer-refund-title");
  dialog.innerHTML = `
    <div class="refund-dialog-content">
      <div class="refund-dialog-header">
        <div>
          <p class="before-pay-eyebrow">Payments &amp; Refunds</p>
          <h2 id="customer-refund-title">${historyOnly ? "Refund History" : "Order Refund Requests"}</h2>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-refund-close>Close</button>
      </div>
      <aside class="before-pay-refund-policy refund-dialog-policy" aria-label="Refund eligibility policy">
        <strong>Refund Claiming Options &middot; Refund Status</strong>
        <p>For a voluntary booking cancellation, open <strong>My Bookings → Cancel Booking</strong>. The optional refund request is available for eligible payments within 12 hours after successful payment.</p>
        <p class="refund-dialog-policy-note">Once approved and eligible, choose either <strong>In-Person Cash Claim</strong> at YUS Party Favors (with valid ID and signed acknowledgment) or <strong>Online Refund (Manual Transfer)</strong> coordinated directly in your refund conversation. Automatic payment gateway refunds are not used; only management marks a refund completed after verification.</p>
      </aside>
      <div data-refund-feedback class="refund-dialog-feedback" role="status" aria-live="polite" hidden></div>
      <div data-refund-content class="refund-dialog-body">Loading your payments and refund requests...</div>
    </div>
  `;
  document.body.append(dialog);

  let amountEditedManually = false;
  const refresh = () => {
    if (dialog.isConnected && !dialog.querySelector("form:focus-within, form button:disabled")) {
      render();
    }
  };
  document.addEventListener("partyshop:realtime", refresh);
  dialog.addEventListener("close", () => {
    document.removeEventListener("partyshop:realtime", refresh);
    dialog.remove();
    if (previousFocus?.isConnected && typeof previousFocus.focus === "function") {
      previousFocus.focus();
    }
  }, { once: true });
  dialog.querySelectorAll("[data-refund-close]").forEach(btn => {
    btn.addEventListener("click", () => dialog.close());
  });
  dialog.showModal();

  async function render(feedbackMessage = "") {
    const previousForm = dialog.querySelector("[data-refund-form]");
    const draft = previousForm ? Object.fromEntries(new FormData(previousForm)) : null;
    const feedbackEl = dialog.querySelector("[data-refund-feedback]");
    if (feedbackEl) {
      if (feedbackMessage) {
        feedbackEl.textContent = feedbackMessage;
        feedbackEl.hidden = false;
      } else if (!feedbackEl.textContent) {
        feedbackEl.hidden = true;
      }
    }

    try {
      const [payments, requests] = await Promise.all([
        customerRefundApi("refund-payments"),
        customerRefundApi("refunds")
      ]);
      if (!dialog.isConnected) return;

      const orderPayments = payments.filter(row => isEligibleOrderPaymentForRefund(row, requests));
      const matchedOrderPayment = normalizedKind === "order" && normalizedTargetId > 0
        ? payments.find(row => Number(row.sales_order_id) === normalizedTargetId && !Number(row.booking_id))
        : null;
      const targetExistingRefunds = normalizedKind === "order" && normalizedTargetId > 0
        ? findMatchingOrderRefunds(requests, normalizedTargetId, matchedOrderPayment)
        : [];
      const targetEligiblePayment = normalizedKind === "order" && normalizedTargetId > 0
        ? orderPayments.find(row => Number(row.sales_order_id) === normalizedTargetId) || null
        : null;
      const targetOrderBlocked = normalizedKind === "order" && normalizedTargetId > 0 && (targetExistingRefunds.length > 0 || !targetEligiblePayment);
      const exactRefund = normalizedRefundId > 0
        ? requests.find(row => Number(row.id) === normalizedRefundId) || null
        : null;
      const contextOrderedRequests = targetExistingRefunds.length
        ? [...targetExistingRefunds, ...requests.filter(r => !targetExistingRefunds.some(m => Number(m.id) === Number(r.id)))]
        : requests;
      const displayedRequests = exactRefund
        ? [exactRefund, ...contextOrderedRequests.filter(row => Number(row.id) !== normalizedRefundId)]
        : contextOrderedRequests;

      if (normalizedRefundId > 0 && !exactRefund && feedbackEl) {
        feedbackEl.textContent = "This refund request is no longer available or does not belong to your account.";
        feedbackEl.hidden = false;
      }

      const defaultPayment = targetEligiblePayment
        || (matchedOrderPayment && orderPayments.some(row => Number(row.transaction_id) === Number(matchedOrderPayment.transaction_id)) ? matchedOrderPayment : null)
        || orderPayments[0]
        || null;

      let orderIneligibleNotice = "No completed online payments are currently within the 12-hour refund request window.";
      if (targetExistingRefunds.length > 0) {
        orderIneligibleNotice = `Refund request #${Number(targetExistingRefunds[0].id)} is already recorded for this order. Review its status, staff decision, Claim Refund option, or refund conversation above.`;
      } else if (normalizedKind === "order" && normalizedTargetId > 0 && !targetEligiblePayment) {
        orderIneligibleNotice = matchedOrderPayment?.ineligible_reason === "expired"
          ? "The 12-hour period for requesting a refund for this order has already expired."
          : "This order is not currently eligible for a new refund request.";
      }

      dialog.querySelector("[data-refund-content]").innerHTML = `
        <section class="refund-dialog-section">
          <div class="refund-section-heading">
            <h3>Submitted Requests</h3>
            <span class="refund-count-pill">${requests.length} total</span>
          </div>
          <div class="refund-request-list" aria-live="polite">
            ${displayedRequests.length ? displayedRequests.map(row => {
              const isHighlighted = Number(row.id) === normalizedRefundId || targetExistingRefunds.some(m => Number(m.id) === Number(row.id));
              const statusMeta = { ...describeCustomerRefundStatus(row), ...(row.state_label ? { label: row.state_label } : {}) };
              const refLabel = buildCustomerRefundReferenceLabel(row);
              const withinWindow = PartyShopPaymentPolicy?.withinRefundWindow
                ? PartyShopPaymentPolicy.withinRefundWindow(row.payment_paid_at, row.request_effective_at)
                : null;
              const windowText = withinWindow === true
                ? "Submitted within 12-hour window"
                : withinWindow === false
                  ? "Outside 12-hour window — staff exception review"
                  : "";
              const statusLower = String(row.status || "").trim().toLowerCase();
              const isCompletedCash = Boolean(row.cash_claim_id) || (statusLower === "completed" && String(row.provider || "").trim().toLowerCase() === "in_person_cash");
              const methodSummary = row.claim_method_label || (
                isCompletedCash
                  ? "In-Person Cash Claim (Completed)"
                  : row.claim_method === "online_manual"
                    ? "Online Refund (Manual Transfer)"
                    : row.claim_method === "in_person_cash"
                      ? (statusLower === "completed" ? "In-Person Cash Claim (Completed)" : "In-Person Cash Claim (Walk-In)")
                      : (statusLower === "approved" && row.claim_ready ? "Awaiting Customer Claim Method" : "")
              );
              const onlineSummary = row.transfer_reference
                ? `<p class="refund-request-decision"><strong>Manual transfer (${escHtml(row.agreed_channel || "Coordinated online")}):</strong> Ref ${escHtml(row.transfer_reference)}${row.receipt_reference ? ` · Receipt ${escHtml(row.receipt_reference)}` : ""}</p>`
                : "";
              return `
                <article class="refund-request-card${isHighlighted ? " is-highlighted-order-refund" : ""}" data-refund-id="${Number(row.id)}" tabindex="-1">
                  <div class="refund-request-card__top">
                    <div>
                      <strong>Request #${Number(row.id)}</strong>
                      ${refLabel ? `<span class="refund-request-ref">${escHtml(refLabel)}</span>` : ""}
                    </div>
                    <span class="refund-status-pill is-${escHtml(statusMeta.tone)}">${escHtml(statusMeta.label)}</span>
                  </div>
                  <div class="refund-request-amounts">
                    <span>Requested: <strong>${formatPesoHtml(Number(row.amount_requested || 0))}</strong></span>
                    ${row.amount_approved != null ? `<span>Approved: <strong>${formatPesoHtml(Number(row.amount_approved || 0))}</strong></span>` : ""}
                    ${methodSummary ? `<span>Method: <strong>${escHtml(methodSummary)}</strong></span>` : ""}
                  </div>
                  <p class="refund-request-reason">${escHtml(row.reason || "")}</p>
                  ${row.decision_reason ? `<p class="refund-request-decision"><strong>Staff note:</strong> ${escHtml(row.decision_reason)}</p>` : ""}
                  ${onlineSummary}
                  <div class="refund-request-meta">
                    <span>Submitted ${escHtml(new Date(row.request_effective_at).toLocaleString())}</span>
                    ${windowText ? `<span>${escHtml(windowText)}</span>` : ""}
                  </div>
                  ${customerRefundActionButtons(row)}
                </article>
              `;
            }).join("") : '<p class="refund-empty-copy">You have not submitted any refund requests yet.</p>'}
          </div>
        </section>

        ${historyOnly ? `<section class="refund-dialog-section refund-history-help"><p>Voluntary booking refunds are requested inside <strong>Cancel Booking</strong>. Your submitted requests and decisions remain available above. For other payment concerns, please contact YUS Party Favors through customer support.</p></section>` : `<section class="refund-dialog-section">
          <h3>Request an Order Refund Review</h3>
          ${!targetOrderBlocked && orderPayments.length ? `
            <form data-refund-form class="refund-request-form">
              <label class="refund-form-field">
                <span>Eligible Recorded Payment</span>
                <select name="transaction_id" class="form-input" required>
                  ${orderPayments.map(row => `
                    <option value="${Number(row.transaction_id)}" data-amount="${Number(row.amount || 0).toFixed(2)}" data-booking-id="${row.booking_id || ''}" data-deadline="${escHtml(row.eligibility_deadline_at || '')}" ${defaultPayment && Number(defaultPayment.transaction_id) === Number(row.transaction_id) ? "selected" : ""}>
                      ${escHtml(buildCustomerRefundPaymentOptionLabel(row))}
                    </option>
                  `).join("")}
                </select>
              </label>
              <p data-refund-window-note class="refund-eligibility-hint"${defaultPayment?.eligibility_deadline_at ? "" : " hidden"}>${defaultPayment?.eligibility_deadline_at ? `Eligible within 12 hours of payment (deadline: ${escHtml(formatCustomerRefundDeadline(defaultPayment.eligibility_deadline_at))})` : ""}</p>
              <div class="refund-form-row">
                <label class="refund-form-field">
                  <span>Request Category</span>
                  <select name="request_kind" class="form-input">
                    <option value="duplicate_payment">Duplicate payment</option>
                    <option value="payment_error">Payment error</option>
                    <option value="consumer_remedy">Consumer remedy</option>
                    <option value="other">Other reason for review</option>
                  </select>
                </label>
                <label class="refund-form-field">
                  <span>Amount Requested (PHP)</span>
                  <input
                    name="amount_requested"
                    class="form-input"
                    type="number"
                    min="0.01"
                    max="${defaultPayment ? Number(defaultPayment.amount || 0).toFixed(2) : ""}"
                    step="0.01"
                    value="${defaultPayment ? Number(defaultPayment.amount || 0).toFixed(2) : ""}"
                    required
                  >
                </label>
              </div>
              <p data-refund-booking-note class="customer-booking-refund-alert" hidden></p>
              <label class="refund-form-field">
                <span>Reason &amp; Details</span>
                <textarea
                  name="reason"
                  class="form-input"
                  rows="3"
                  minlength="5"
                  maxlength="2000"
                  placeholder="Describe why you are requesting a refund for staff review."
                  required
                ></textarea>
              </label>
              <label class="refund-confirm-check">
                <input type="checkbox" name="confirm_refund_request" required>
                <span>I confirm these refund details are accurate and understand PartyShop staff must review and approve this request before any refund is released.</span>
              </label>
              <p data-refund-error class="modal-inline-error" role="alert" hidden></p>
              <div class="refund-form-actions">
                <button type="button" class="btn btn-outline" data-refund-close>Cancel</button>
                <button class="btn btn-primary" type="submit">Submit Refund Request</button>
              </div>
            </form>
          ` : `<p class="refund-empty-copy">${escHtml(orderIneligibleNotice)}</p>`}
        </section>`}
      `;

      if (exactRefund) {
        const target = dialog.querySelector(`[data-refund-id="${normalizedRefundId}"]`);
        target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        target?.focus?.({ preventScroll: true });
      }

      dialog.querySelectorAll("[data-refund-content] [data-refund-close]").forEach(btn => {
        btn.addEventListener("click", () => dialog.close());
      });

      const formElement = dialog.querySelector("[data-refund-form]");
      if (formElement && draft) {
        for (const [key, value] of Object.entries(draft)) {
          if (formElement.elements.namedItem(key)) {
            formElement.elements.namedItem(key).value = value;
          }
        }
      }

      const selectEl = formElement?.elements?.namedItem("transaction_id");
      const amountEl = formElement?.elements?.namedItem("amount_requested");
      const kindEl = formElement?.elements?.namedItem("request_kind");
      const bookingNoteEl = formElement?.querySelector("[data-refund-booking-note]");
      const windowNoteEl = formElement?.querySelector("[data-refund-window-note]");
      const updateBookingNotice = () => {
        const opt = selectEl?.selectedOptions?.[0];
        const isBooking = Boolean(opt?.dataset?.bookingId);
        if (bookingNoteEl) {
          if (isBooking) {
            bookingNoteEl.textContent = "Voluntary booking cancellations with cash refunds are requested through Cancel Booking on your booking details page.";
            bookingNoteEl.hidden = false;
          } else {
            bookingNoteEl.textContent = "";
            bookingNoteEl.hidden = true;
          }
        }
        if (windowNoteEl) {
          const deadline = opt?.dataset?.deadline || "";
          const formattedDeadline = formatCustomerRefundDeadline(deadline);
          if (formattedDeadline) {
            windowNoteEl.textContent = `Eligible within 12 hours of payment (deadline: ${formattedDeadline})`;
            windowNoteEl.hidden = false;
          } else {
            windowNoteEl.textContent = "";
            windowNoteEl.hidden = true;
          }
        }
      };
      amountEl?.addEventListener("input", () => {
        amountEditedManually = true;
      });
      selectEl?.addEventListener("change", () => {
        const selectedOption = selectEl.selectedOptions?.[0];
        const selectedAmount = selectedOption?.dataset?.amount || "";
        if (amountEl && selectedAmount) {
          amountEl.max = selectedAmount;
          if (!amountEditedManually) {
            amountEl.value = selectedAmount;
          }
        }
        updateBookingNotice();
      });
      kindEl?.addEventListener("change", updateBookingNotice);
      updateBookingNotice();

      formElement?.addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const submitBtn = form.querySelector('button[type="submit"]');
        const errorEl = form.querySelector("[data-refund-error]");
        if (submitBtn.disabled || !form.reportValidity()) return;
        submitBtn.disabled = true;
        if (errorEl) {
          errorEl.textContent = "";
          errorEl.hidden = true;
        }
        try {
          const payload = Object.fromEntries(new FormData(form));
          delete payload.confirm_refund_request;
          await customerRefundApi("refunds", payload);
          amountEditedManually = false;
          form.reset();
          await render("Refund request submitted for PartyShop staff review.");
        } catch (error) {
          if (errorEl) {
            errorEl.textContent = window.PartyShopRefundChat?.sanitizeError
              ? window.PartyShopRefundChat.sanitizeError(error, "customer", "general")
              : "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.";
            errorEl.hidden = false;
          }
          submitBtn.disabled = false;
        }
      });
    } catch (error) {
      dialog.querySelector("[data-refund-content]").textContent = window.PartyShopRefundChat?.sanitizeError
        ? window.PartyShopRefundChat.sanitizeError(error, "customer", "general")
        : "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.";
    }
  }

  await render();
}

if (typeof module === "object" && module.exports) {
  module.exports = {
    findMatchingOrderRefunds,
    isEligibleOrderPaymentForRefund,
    formatCustomerRefundDeadline,
    openCustomerRefundRequests
  };
}
