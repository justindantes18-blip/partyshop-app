let refundLoadSequence = 0;
let cachedRefundRows = [];
let refundActiveFilter = "all";
let refundSearchQuery = "";

const REFUND_STATUS_PRIORITY = Object.freeze({
  pending_review: 0,
  approved: 1,
  completed: 2,
  rejected: 3,
  manual_review: 4,
  processing: 5,
  failed: 6
});

function formatRefundPhDateTime(value, fallback = "—") {
  if (!value) return fallback;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit"
  });
}

function describeAdminRefundStatus(input = "", maybeRow = null) {
  const row = (typeof input === "object" && input !== null) ? input : (maybeRow || {});
  const status = String((typeof input === "string" ? input : row.status) || "").trim().toLowerCase();
  if (status === "completed") {
    if (row.provider === "online_manual" || row.claim_method === "online_manual" || row.online_transfer_id) {
      return { label: "Refund Completed (Online)", tone: "completed" };
    }
    if (row.cash_claim_id || row.provider === "in_person_cash") {
      return { label: "Refund Completed (Cash)", tone: "completed" };
    }
    if (row.provider_refund_id) {
      return { label: "Provider Refund Completed", tone: "completed" };
    }
    return { label: "Completed — Settlement Method Requires Review", tone: "warning" };
  }
  if (status === "approved") {
    const method = String(row.claim_method || "").trim().toLowerCase();
    const isVoluntaryBooking = row.request_kind === "voluntary_cancellation" && Number(row.booking_id) > 0;
    const cancelApproved = String(row.cancellation_status || "").toLowerCase() === "approved";
    if (isVoluntaryBooking && !cancelApproved) {
      return { label: "Refund Approved — Awaiting Cancellation", tone: "pending" };
    }
    if (method === "in_person_cash") {
      return { label: "Ready for In-Person Claim", tone: "approved" };
    }
    if (method === "online_manual") {
      const tStatus = String(row.transfer_status || "").trim().toLowerCase();
      if (tStatus === "verified") {
        return { label: "Online Refund — Transfer Verified", tone: "approved" };
      }
      if (tStatus === "pending_verification") {
        return { label: "Online Refund — Transfer Under Verification", tone: "processing" };
      }
      return { label: "Online Refund — Processing", tone: "processing" };
    }
    return { label: "Approved — Awaiting Claim Method", tone: "pending" };
  }
  const labels = {
    pending_review: { label: "Pending Approval", tone: "pending" },
    processing: { label: "Online Refund — Processing", tone: "processing" },
    manual_review: { label: "Manual Review Needed", tone: "warning" },
    rejected: { label: "Refund Rejected", tone: "rejected" },
    failed: { label: "Claim Failed", tone: "rejected" }
  };
  return labels[status] || {
    label: status ? status.replaceAll("_", " ") : "Pending Approval",
    tone: "pending"
  };
}

function presentAdminClaimMethodDisplay(row = {}) {
  const status = String(row.status || "").trim().toLowerCase();
  const provider = String(row.provider || "").trim().toLowerCase();
  const isCashRecord = Boolean(row.cash_claim_id) || (status === "completed" && provider === "in_person_cash");
  if (isCashRecord) return "In-Person Cash Claim (Completed)";

  const rawMethod = String(row.claim_method || "").trim().toLowerCase();
  if (rawMethod === "in_person_cash") {
    return status === "completed" ? "In-Person Cash Claim (Completed)" : "In-Person Cash Claim (Walk-In)";
  }
  if (rawMethod === "online_manual" || row.online_transfer_id || provider === "online_manual") {
    return "Online Refund (Manual Transfer)";
  }
  if (row.claim_method_label && !/awaiting customer claim method/i.test(row.claim_method_label)) {
    return row.claim_method_label;
  }
  if (row.provider_refund_id) return "Electronic Provider Refund (Historical)";
  if (status === "completed") return "Completed Refund (Historical)";
  return "Awaiting Customer Claim Method";
}

function formatAdminRefundReference(row = {}) {
  const refs = [];
  if (row.booking_code) {
    refs.push(`Booking ${row.booking_code}`);
  } else if (Number(row.booking_id) > 0) {
    refs.push(`Booking #${Number(row.booking_id)}`);
  }
  if (row.order_code) {
    refs.push(`Sales Order ${row.order_code}`);
  } else if (Number(row.sales_order_id) > 0) {
    refs.push(`Sales Order #${Number(row.sales_order_id)}`);
  }
  if (row.checkout_code) {
    refs.push(`Combined ${row.checkout_code}`);
  }
  return refs.length ? refs.join(" · ") : "Standalone payment";
}

function updateAdminRefundCountBadges(rows = []) {
  const actionableCount = rows.filter(row =>
    ["pending_review", "approved", "manual_review"].includes(String(row.status || "").toLowerCase())
  ).length;
  for (const badgeId of ["txnRefundPendingHeaderBadge", "txnRefundPendingTabBadge"]) {
    const badgeEl = document.getElementById(badgeId);
    if (!badgeEl) continue;
    badgeEl.textContent = String(actionableCount);
    badgeEl.hidden = actionableCount <= 0;
  }
}

function safeAdminRefundError(error, action = "general") {
  if (window.PartyShopRefundChat?.sanitizeError) {
    return window.PartyShopRefundChat.sanitizeError(error, "admin", action);
  }
  const msg = String(error?.message || error || "").trim();
  const status = Number(error?.status || error?.statusCode || 0);
  if (status === 503 || /unavailable|migration|\.sql|ER_|mysql|unknown column|doesn't exist/i.test(msg)) {
    return "This refund function is temporarily unavailable. Please contact technical support.";
  }
  if (status >= 500 || !msg) {
    return "Unable to process this refund. Please try again or contact technical support.";
  }
  return msg;
}

async function loadRefundRequests() {
  const sequence = ++refundLoadSequence;
  const container = document.getElementById("refundRequestsBody");
  if (!container) return;
  try {
    const rawRows = await fetchJson("/api/admin/refunds");
    if (sequence !== refundLoadSequence) return;
    const rows = Array.isArray(rawRows) ? [...rawRows] : [];
    rows.sort((left, right) => {
      const leftRank = REFUND_STATUS_PRIORITY[String(left.status || "").toLowerCase()] ?? 99;
      const rightRank = REFUND_STATUS_PRIORITY[String(right.status || "").toLowerCase()] ?? 99;
      if (leftRank !== rightRank) return leftRank - rightRank;
      return Number(right.id || 0) - Number(left.id || 0);
    });
    cachedRefundRows = rows;
    updateAdminRefundCountBadges(rows);
    renderRefundManagementView(container);
  } catch (error) {
    container.textContent = safeAdminRefundError(error, "general");
  }
}

function renderRefundManagementView(container) {
  const rows = cachedRefundRows;
  const isWaitingCancel = r => r.status === "approved" && r.request_kind === "voluntary_cancellation" && Number(r.booking_id) > 0 && String(r.cancellation_status || "").toLowerCase() !== "approved";

  const pendingCount = rows.filter(r => r.status === "pending_review").length;
  const waitingCancelCount = rows.filter(isWaitingCancel).length;
  const readyClaimCount = rows.filter(r => r.status === "approved" && !isWaitingCancel(r)).length;
  const completedCount = rows.filter(r => r.status === "completed").length;
  const rejectedCount = rows.filter(r => r.status === "rejected").length;

  const query = refundSearchQuery.toLowerCase().trim();
  const filteredRows = rows.filter(row => {
    const status = String(row.status || "").toLowerCase();
    if (refundActiveFilter !== "all") {
      if (refundActiveFilter === "pending_review" && status !== "pending_review") return false;
      if (refundActiveFilter === "waiting_cancellation" && !isWaitingCancel(row)) return false;
      if (refundActiveFilter === "approved" && (status !== "approved" || isWaitingCancel(row))) return false;
      if (refundActiveFilter === "completed" && status !== "completed") return false;
      if (refundActiveFilter === "rejected" && status !== "rejected") return false;
    }
    if (query) {
      const hay = [
        String(row.id),
        row.customer_name || "",
        row.booking_code || "",
        row.order_code || "",
        row.claimant_name || "",
        row.acknowledgment_reference || "",
        row.cash_receipt_reference || "",
        row.claim_method_label || "",
        row.agreed_channel || "",
        row.transfer_reference || "",
        row.receipt_reference || "",
        row.reason || ""
      ].join(" ").toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  container.innerHTML = `
    <div class="refund-management-shell">
      <div class="refund-management-guide" role="note">
        <span class="material-symbols-rounded" aria-hidden="true">info</span>
        <p><strong>How refunds work:</strong> Review the request and approve booking cancellation where required. Customers then select <strong>In-Person Cash Claim</strong> or <strong>Online Refund (Manual Transfer)</strong>. For cash, verify ID &amp; signed acknowledgment; for online manual transfer, coordinate via Refund Chat, record the transfer reference, and explicitly finalize verification. Only management can mark a refund completed.</p>
      </div>
      <div class="kpi-grid five refund-kpis">
        <article class="kpi-card glow-yellow ${refundActiveFilter === 'pending_review' ? 'is-selected' : ''}" data-refund-filter="pending_review">
          <span class="kpi-icon material-symbols-rounded">pending_actions</span>
          <div>
            <small>Pending Approval</small>
            <strong>${pendingCount}</strong>
            <span>Awaiting staff review</span>
          </div>
        </article>
        <article class="kpi-card glow-orange ${refundActiveFilter === 'waiting_cancellation' ? 'is-selected' : ''}" data-refund-filter="waiting_cancellation">
          <span class="kpi-icon material-symbols-rounded">hourglass_pause</span>
          <div>
            <small>Waiting for Cancellation</small>
            <strong>${waitingCancelCount}</strong>
            <span>Needs cancellation review</span>
          </div>
        </article>
        <article class="kpi-card glow-green ${refundActiveFilter === 'approved' ? 'is-selected' : ''}" data-refund-filter="approved">
          <span class="kpi-icon material-symbols-rounded">storefront</span>
          <div>
            <small>Approved / Active Claims</small>
            <strong>${readyClaimCount}</strong>
            <span>Cash or online manual transfer</span>
          </div>
        </article>
        <article class="kpi-card glow-blue ${refundActiveFilter === 'completed' ? 'is-selected' : ''}" data-refund-filter="completed">
          <span class="kpi-icon material-symbols-rounded">check_circle</span>
          <div>
            <small>Completed Refunds</small>
            <strong>${completedCount}</strong>
            <span>Cash &amp; verified online</span>
          </div>
        </article>
        <article class="kpi-card glow-red ${refundActiveFilter === 'rejected' ? 'is-selected' : ''}" data-refund-filter="rejected">
          <span class="kpi-icon material-symbols-rounded">cancel</span>
          <div>
            <small>Rejected</small>
            <strong>${rejectedCount}</strong>
            <span>Declined requests</span>
          </div>
        </article>
      </div>

      <div class="filters-grid refund-toolbar">
        <label class="wide">
          Search Refunds
          <input type="search" id="refundSearchInput" placeholder="Search customer, booking code, order, claim/transfer ref, channel, or reason..." value="${esc(refundSearchQuery)}">
        </label>
        <label>
          Filter Status
          <select id="refundStatusFilterSelect">
            <option value="all" ${refundActiveFilter === 'all' ? 'selected' : ''}>All Statuses (${rows.length})</option>
            <option value="pending_review" ${refundActiveFilter === 'pending_review' ? 'selected' : ''}>Pending Approval (${pendingCount})</option>
            <option value="waiting_cancellation" ${refundActiveFilter === 'waiting_cancellation' ? 'selected' : ''}>Waiting for Cancellation (${waitingCancelCount})</option>
            <option value="approved" ${refundActiveFilter === 'approved' ? 'selected' : ''}>Approved / Active Claims (${readyClaimCount})</option>
            <option value="completed" ${refundActiveFilter === 'completed' ? 'selected' : ''}>Completed Refunds (${completedCount})</option>
            <option value="rejected" ${refundActiveFilter === 'rejected' ? 'selected' : ''}>Rejected (${rejectedCount})</option>
          </select>
        </label>
      </div>

      <div class="refund-request-stack">
        ${filteredRows.length ? filteredRows.map(row => renderAdminRefundCard(row)).join("") : '<p class="muted-text">No refund requests match the current filters.</p>'}
      </div>
    </div>
  `;


  container.querySelectorAll("[data-refund-filter]").forEach(el => {
    el.addEventListener("click", () => {
      const targetFilter = el.dataset.refundFilter;
      refundActiveFilter = refundActiveFilter === targetFilter ? "all" : targetFilter;
      renderRefundManagementView(container);
    });
  });

  const searchInput = container.querySelector("#refundSearchInput");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      refundSearchQuery = searchInput.value;
      renderRefundManagementView(container);
    });
  }

  const selectFilter = container.querySelector("#refundStatusFilterSelect");
  if (selectFilter) {
    selectFilter.addEventListener("change", () => {
      refundActiveFilter = selectFilter.value;
      renderRefundManagementView(container);
    });
  }


  container.querySelectorAll("[data-refund-decision-form]").forEach(form => {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const id = form.dataset.refundDecisionForm;
      const body = Object.fromEntries(new FormData(form));
      body.exception_reviewed = form.elements.exception_reviewed?.checked === true;
      await runRefundAction(form, id, "decision", body);
    });
  });

  container.querySelectorAll("[data-refund-claim-form]").forEach(form => {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const id = form.dataset.refundClaimForm;
      const body = Object.fromEntries(new FormData(form));
      body.id_verified = form.elements.id_verified?.checked === true;
      body.acknowledgment_signed = form.elements.acknowledgment_signed?.checked === true;
      body.cash_handed_over = form.elements.cash_handed_over?.checked === true;
      await runRefundAction(form, id, "claim-cash", body);
    });
  });

  container.querySelectorAll("[data-refund-method-form]").forEach(form => {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const id = form.dataset.refundMethodForm;
      const body = Object.fromEntries(new FormData(form));
      await runRefundAction(form, id, "claim-method", body);
    });
  });

  const refreshRefundsAfterModalAction = async () => {
    await loadRefundRequests();
    if (typeof loadTransactions === "function") await loadTransactions();
    if (typeof loadActivityLogs === "function") loadActivityLogs();
  };

  const findCachedRefundRow = id => cachedRefundRows.find(item => Number(item.id) === Number(id)) || { id: Number(id) };

  container.querySelectorAll("[data-refund-online-form]").forEach(form => {
    form.addEventListener("submit", event => {
      event.preventDefault();
      const id = Number(form.dataset.refundOnlineForm);
      const chosenStatus = form.elements.transfer_status?.value || "pending_verification";
      if (!window.PartyShopRefundChat?.openRecordTransferDialog) {
        return runRefundAction(form, id, "online-transfer", {
          conversation_based: true,
          transfer_status: chosenStatus
        });
      }
      window.PartyShopRefundChat.openRecordTransferDialog({
        refundId: id,
        summary: findCachedRefundRow(id),
        initialStatus: chosenStatus,
        onSuccess: refreshRefundsAfterModalAction
      });
    });
  });

  container.querySelectorAll("[data-refund-online-mark-failed]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.refundOnlineMarkFailed);
      if (!window.PartyShopRefundChat?.openRecordTransferDialog) {
        return runRefundAction(btn, id, "online-transfer", {
          conversation_based: true,
          transfer_status: "failed"
        });
      }
      window.PartyShopRefundChat.openRecordTransferDialog({
        refundId: id,
        summary: findCachedRefundRow(id),
        initialStatus: "failed",
        onSuccess: refreshRefundsAfterModalAction
      });
    });
  });

  container.querySelectorAll("[data-refund-online-verify-open]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.refundOnlineVerifyOpen);
      if (!window.PartyShopRefundChat?.openVerifyTransferDialog) return;
      window.PartyShopRefundChat.openVerifyTransferDialog({
        refundId: id,
        summary: findCachedRefundRow(id),
        onSuccess: refreshRefundsAfterModalAction
      });
    });
  });

  container.querySelectorAll("[data-refund-online-finalize]").forEach(form => {
    const finChecks = [...form.querySelectorAll('input[type="checkbox"]')];
    const finSubmit = form.querySelector('button[type="submit"]');
    const syncFinalizeSubmit = () => {
      const ok = finChecks.length >= 2 && finChecks.every(cb => cb.checked === true);
      if (finSubmit) {
        finSubmit.disabled = !ok;
        finSubmit.setAttribute("aria-disabled", ok ? "false" : "true");
      }
    };
    finChecks.forEach(cb => cb.addEventListener("change", syncFinalizeSubmit));
    syncFinalizeSubmit();

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!finChecks.every(cb => cb.checked === true)) return;
      const id = form.dataset.refundOnlineFinalize;
      const body = {
        verification_confirmed: form.elements.verification_confirmed?.checked === true,
        finalize_confirmed: form.elements.finalize_confirmed?.checked === true
      };
      await runRefundAction(form, id, "online-finalize", body);
    });
  });

  container.querySelectorAll("[data-view-online-proof]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.viewOnlineProof);
      openAdminProofPreview(`/api/admin/refunds/${id}/online-transfer-proof`, `Transfer Proof — Refund #${id}`);
    });
  });

  container.querySelectorAll("[data-refund-chat]").forEach(btn => {
    btn.addEventListener("click", () => {
      window.PartyShopRefundChat?.open({
        role: "admin",
        refundId: Number(btn.dataset.refundChat),
        onChange: () => loadRefundRequests()
      });
    });
  });

  container.querySelectorAll("[data-print-ack]").forEach(btn => {
    btn.addEventListener("click", () => {
      openPrintAcknowledgmentModal(Number(btn.dataset.printAck), btn);
    });
  });

  container.querySelectorAll("[data-open-cancellation-review]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const bookingId = Number(btn.dataset.openCancellationReview);
      if (!bookingId) return;
      if (typeof findBookingById === "function" && !findBookingById(bookingId) && typeof loadBookings === "function") {
        await loadBookings();
      }
      if (typeof openBookingReviewModal === "function") {
        await openBookingReviewModal(bookingId, "review");
      }
    });
  });
}

function renderAdminRefundCard(row = {}) {
  const statusMeta = describeAdminRefundStatus(row);
  const isPending = row.status === "pending_review";
  const isApproved = row.status === "approved";
  const isCompleted = row.status === "completed";
  const eligibilityText = String(row.eligibility || "").replaceAll("_", " ");
  const within12h = row.eligibility === "within_window";

  const isVoluntaryBooking = row.request_kind === "voluntary_cancellation" && Number(row.booking_id) > 0;
  const bookingCancellationApproved = String(row.cancellation_status || "").toLowerCase() === "approved";

  const claimMethod = String(row.claim_method || "").trim().toLowerCase();
  const claimMethodDisplay = presentAdminClaimMethodDisplay(row);
  const canSwitchMethod = isApproved && !row.claim_method_locked && (!isVoluntaryBooking || bookingCancellationApproved);
  const methodSwitchHtml = canSwitchMethod ? `
    <form data-refund-method-form="${Number(row.id)}" class="refund-method-switch-form">
      <label>Set / Switch Claim Method (Before Payout Starts)
        <select name="claim_method" required>
          <option value="in_person_cash" ${claimMethod === "in_person_cash" ? "selected" : ""}>In-Person Cash Claim (Walk-In)</option>
          <option value="online_manual" ${claimMethod === "online_manual" ? "selected" : ""}>Online Refund (Manual Transfer)</option>
        </select>
      </label>
      <label>Reason / Coordination Note
        <input name="reason" type="text" required minlength="3" maxlength="200" placeholder="Customer request or desk note...">
      </label>
      <button type="submit" class="btn-secondary btn-sm">${claimMethod ? "Update Method" : "Set Method"}</button>
    </form>
  ` : "";

  let actionSectionHtml = "";

  if (isPending) {
    actionSectionHtml = `
      <details class="refund-card-action-details">
        <summary class="btn-secondary btn-sm"><span class="material-symbols-rounded">rate_review</span> Record Staff Decision</summary>
        <form data-refund-decision-form="${Number(row.id)}" class="refund-review-form">
          <div class="refund-review-form__row">
            <label>Decision
              <select name="decision" required>
                <option value="approve">Approve Refund</option>
                <option value="reject">Reject Refund</option>
              </select>
            </label>
            <label>Approved Refund Amount (PHP)
              <input name="amount_approved" type="number" min="0.01" max="${Number(row.amount_requested)}" step="0.01" value="${Number(row.amount_requested)}" required>
            </label>
          </div>
          <label>Decision Rationale / Notes
            <textarea name="decision_reason" rows="2" required minlength="5" maxlength="2000" placeholder="Audit rationale for approving or declining this refund request..."></textarea>
          </label>
          ${!within12h ? `<label class="refund-review-checkbox"><input name="exception_reviewed" type="checkbox"> <span>I verified that this payment qualifies under an approved manual exception or consumer remedy.</span></label>` : ""}
          <div class="form-actions">
            <button type="submit" class="btn-primary btn-sm">Record Decision</button>
          </div>
          <p data-refund-message class="refund-action-feedback" role="status"></p>
        </form>
      </details>
    `;
  } else if (isApproved) {
    if (isVoluntaryBooking && !bookingCancellationApproved) {
      actionSectionHtml = `
        <div class="refund-card-warning" role="alert">
          <span class="material-symbols-rounded">warning</span>
          <div class="refund-warning-body">
            <strong>Booking Cancellation Prerequisite Not Met</strong>
            <p>Booking ${esc(row.booking_code || row.booking_id)} cancellation status is currently <strong>${esc(row.cancellation_status || 'none')}</strong>. Under store policy, booking cancellation must be approved before claiming or payout.</p>
            <div class="refund-warning-actions">
              <button type="button" class="btn btn-outline btn-sm" data-open-cancellation-review="${Number(row.booking_id)}">
                <span class="material-symbols-rounded">rate_review</span> Open Cancellation Review
              </button>
            </div>
          </div>
        </div>
      `;
    } else if (!claimMethod) {
      actionSectionHtml = `
        <div class="refund-method-banner" role="status">
          <div>
            <strong>Awaiting Customer Claim Method</strong>
            <p>The customer must choose either <strong>In-Person Cash Claim</strong> or <strong>Online Refund (Manual Transfer)</strong> in My Refunds / My Bookings, or staff may set it below if coordinated directly.</p>
          </div>
        </div>
        ${methodSwitchHtml}
        <p data-refund-message class="refund-action-feedback" role="status"></p>
      `;
    } else if (claimMethod === "online_manual") {
      const hasTransfer = Boolean(row.online_transfer_id);
      const tStatus = String(row.transfer_status || "").toLowerCase();
      const isVerifiedTransfer = hasTransfer && tStatus === "verified" && Boolean(row.verification_confirmed);
      const isPendingVerification = hasTransfer && tStatus === "pending_verification";
      const approvedPhp = Number(row.amount_approved ?? row.amount_requested ?? 0).toFixed(2);
      const recordingStatusLabel = !hasTransfer
        ? "Not Yet Recorded"
        : isVerifiedTransfer
          ? "Verified"
          : tStatus === "pending_verification"
            ? "Sent — Pending Verification"
            : tStatus === "failed"
              ? "Transfer Failed / Retry Needed"
              : "Not Yet Recorded";
      const recordingToneClass = isVerifiedTransfer
        ? "is-verified"
        : tStatus === "pending_verification"
          ? "is-pending"
          : tStatus === "failed"
            ? "is-failed"
            : "is-idle";
      const proofViewBtn = row.proof_attachment_key || row.has_transfer_proof
        ? `<button type="button" class="btn-outline btn-sm" data-view-online-proof="${Number(row.id)}">
             <span class="material-symbols-rounded" aria-hidden="true">image</span> View Proof
           </button>`
        : "";
      const receiptBtn = hasTransfer
        ? `<button type="button" class="btn-outline btn-sm" data-print-ack="${Number(row.id)}">
             <span class="material-symbols-rounded" aria-hidden="true">print</span> Print Online Refund Receipt
           </button>`
        : "";

      actionSectionHtml = `
        <div class="refund-method-banner">
          <div>
            <strong>Selected Claim Method: Online Refund (Manual Transfer)</strong>
            <p>Coordinate receiving details or QR codes via <strong>Open Conversation</strong> above, send <strong>PHP ${approvedPhp}</strong> manually, share your transfer proof in chat, then record and verify the transfer below.${row.claim_method_selected_at ? ` Selected ${esc(formatRefundPhDateTime(row.claim_method_selected_at))}.` : ""}</p>
          </div>
        </div>
        ${methodSwitchHtml}
        <section class="refund-online-compact" aria-label="Online refund transfer status controls">
          <div class="refund-online-compact__head">
            <div class="refund-online-compact__status">
              <span class="refund-online-compact__label">Transfer Recording Status</span>
              <span class="refund-transfer-pill ${recordingToneClass}">${esc(recordingStatusLabel)}</span>
            </div>
            <div class="refund-online-compact__amount">Approved Refund: <strong>PHP ${approvedPhp}</strong></div>
          </div>
          ${hasTransfer ? `
            <p class="muted-text">Reference: <code>${esc(row.transfer_reference || `REF-${row.id}`)}</code> &middot; Receipt: <code>${esc(row.receipt_reference || `ONL-${row.id}`)}</code></p>
          ` : `
            <p class="muted-text">No transfer recorded yet. Exchange details and send the transfer screenshot or reference inside the refund conversation first.</p>
          `}
          ${(!hasTransfer || tStatus === "failed") ? `
            <form data-refund-online-form="${Number(row.id)}" class="refund-online-compact-form">
              <label>Transfer Recording Status
                <select name="transfer_status" required>
                  <option value="pending_verification">Sent — Pending Verification</option>
                  <option value="failed" ${tStatus === "failed" ? "selected" : ""}>Transfer Failed / Retry Needed</option>
                </select>
              </label>
              <div class="form-actions">
                ${receiptBtn}
                <button type="submit" class="btn-primary btn-sm">
                  <span class="material-symbols-rounded" aria-hidden="true">save</span> Record Transfer Status
                </button>
              </div>
            </form>
          ` : ""}
          ${isPendingVerification ? `
            <div class="refund-online-verify-box">
              <h5>Verify Online Transfer</h5>
              <p class="muted-text">Transfer ref <code>${esc(row.transfer_reference || "—")}</code> is recorded for <strong>PHP ${approvedPhp}</strong>. Open explicit verification to inspect staff evidence and confirm all checks before marking verified.</p>
              <div class="form-actions">
                ${proofViewBtn}
                ${receiptBtn}
                <button type="button" class="btn-outline btn-sm" data-refund-online-mark-failed="${Number(row.id)}">Transfer Failed / Retry Needed</button>
                <button type="button" class="btn-secondary btn-sm" data-refund-online-verify-open="${Number(row.id)}">
                  <span class="material-symbols-rounded" aria-hidden="true">fact_check</span> Verify Online Transfer
                </button>
              </div>
            </div>
          ` : ""}
          ${isVerifiedTransfer ? `
            <div class="refund-online-finalize-box">
              <h5>Finalize Online Refund</h5>
              <p class="muted-text">Transfer is verified for <strong>PHP ${approvedPhp}</strong>. Finalize to mark Refund Request #${Number(row.id)} as <strong>Completed</strong>.</p>
              <form data-refund-online-finalize="${Number(row.id)}" class="refund-online-finalize-form">
                <label class="refund-review-checkbox">
                  <input name="verification_confirmed" type="checkbox" required>
                  <span>I confirm manual transfer of <strong>PHP ${approvedPhp}</strong> is verified settled.</span>
                </label>
                <label class="refund-review-checkbox">
                  <input name="finalize_confirmed" type="checkbox" required>
                  <span>Finalize and mark Refund Request #${Number(row.id)} as <strong>Completed</strong>.</span>
                </label>
                <div class="form-actions">
                  ${proofViewBtn}
                  ${receiptBtn}
                  <button type="submit" class="btn-primary btn-sm">
                    <span class="material-symbols-rounded" aria-hidden="true">verified</span> Finalize Online Refund
                  </button>
                </div>
              </form>
            </div>
          ` : ""}
          <p data-refund-message class="refund-action-feedback" role="status"></p>
        </section>
      `;
    } else {
      const claimRefPrefill = `ACK-${row.id}-${Date.now().toString().slice(-6)}`;
      const receiptRefPrefill = `CSH-VOUCHER-${row.id}`;

      actionSectionHtml = `
        <div class="refund-method-banner">
          <div>
            <strong>Selected Claim Method: In-Person Cash Claim (Walk-In)</strong>
            <p>Customer will claim cash personally at the shop with valid ID and signed acknowledgment.${row.claim_method_selected_at ? ` Selected ${esc(formatRefundPhDateTime(row.claim_method_selected_at))}.` : ""}</p>
          </div>
        </div>
        ${methodSwitchHtml}
        <details class="refund-card-action-details">
          <summary class="btn-primary btn-sm"><span class="material-symbols-rounded">point_of_sale</span> Process In-Person Cash Claim</summary>
          <form data-refund-claim-form="${Number(row.id)}" class="refund-cash-claim-form">
            <div class="refund-claim-grid">
              <label>Accepted Valid ID Type Inspected <span class="required-marker">*</span>
                <select name="id_type_checked" required>
                  <option value="Philippine Passport">Philippine Passport</option>
                  <option value="Driver's License">Driver's License</option>
                  <option value="UMID">UMID (Unified Multi-Purpose ID)</option>
                  <option value="PhilSys National ID">PhilSys National ID</option>
                  <option value="SSS ID">SSS ID</option>
                  <option value="Postal ID">Postal ID</option>
                  <option value="PRC ID">PRC ID</option>
                  <option value="Voter's ID">Voter's ID</option>
                  <option value="Company / School ID">Company / School ID</option>
                  <option value="Other Valid Government ID">Other Valid Government ID</option>
                </select>
              </label>
              <label>Claimant Full Name on Presented ID <span class="required-marker">*</span>
                <input name="claimant_name" type="text" required minlength="2" value="${esc(row.customer_name || '')}" placeholder="Claimant's full name">
              </label>
              <label>Acknowledgment Reference No. <span class="required-marker">*</span>
                <input name="acknowledgment_reference" type="text" required minlength="2" value="${esc(claimRefPrefill)}" placeholder="ACK-...">
              </label>
              <label>Cash Voucher / Receipt No. <span class="required-marker">*</span>
                <input name="cash_receipt_reference" type="text" required minlength="2" value="${esc(receiptRefPrefill)}" placeholder="CSH-...">
              </label>
            </div>

            <div class="refund-claim-checkboxes">
              <label class="refund-review-checkbox">
                <input name="id_verified" type="checkbox" required>
                <span>I confirm that I have physically inspected and verified the claimant's valid identification.</span>
              </label>
              <label class="refund-review-checkbox">
                <input name="acknowledgment_signed" type="checkbox" required>
                <span>I confirm that the claimant has signed the physical Cash Refund Acknowledgment Form.</span>
              </label>
              <label class="refund-review-checkbox">
                <input name="cash_handed_over" type="checkbox" required>
                <span>I confirm that the cash of <strong>PHP ${Number(row.amount_approved).toFixed(2)}</strong> has been counted and handed over to the claimant in person.</span>
              </label>
            </div>

            <div class="form-actions">
              <button type="button" class="btn-outline btn-sm" data-print-ack="${Number(row.id)}">
                <span class="material-symbols-rounded">print</span> Print Acknowledgment Form
              </button>
              <button type="submit" class="btn-primary btn-sm">
                <span class="material-symbols-rounded">check</span> Finalize Cash Handover
              </button>
            </div>
            <p data-refund-message class="refund-action-feedback" role="status"></p>
          </form>
        </details>
      `;
    }
  } else if (isCompleted) {
    const claimStaff = row.released_by_name || row.identity_verified_by_name || row.claim_staff_name || "Staff";
    const isCashSettled = Boolean(row.cash_claim_id || row.provider === "in_person_cash");
    const isOnlineSettled = Boolean(row.online_transfer_id || row.provider === "online_manual");
    const isProviderSettled = Boolean(row.provider_refund_id);
    const completedTitle = isCashSettled
      ? "Cash Handover Completed"
      : isOnlineSettled
        ? "Online Manual Transfer Completed"
        : isProviderSettled
          ? "Provider Refund Settled"
          : "Completed — Settlement Review";
    const completedDetails = isCashSettled
      ? `Claimant: <strong>${esc(row.claimant_name || row.customer_name)}</strong> (ID: ${esc(row.id_type_checked || 'Verified')}) &middot; Released by ${esc(claimStaff)} &middot; Ack: <code>${esc(row.acknowledgment_reference || 'N/A')}</code> &middot; Voucher: <code>${esc(row.cash_receipt_reference || 'N/A')}</code>`
      : isOnlineSettled
        ? `Channel: <strong>${esc(row.agreed_channel || 'Manual Transfer')}</strong> &middot; Transfer Ref: <code>${esc(row.transfer_reference || 'N/A')}</code> &middot; Receipt: <code>${esc(row.receipt_reference || 'N/A')}</code> &middot; Finalized by ${esc(row.transfer_finalized_by_name || row.transfer_recorded_by_name || "Staff")}`
        : isProviderSettled
          ? `PayMongo Refund ID: <code>${esc(row.provider_refund_id)}</code> &middot; Electronic transfer record preserved`
          : `Completed record requires settlement method audit`;
    const proofBtn = (isOnlineSettled && (row.proof_attachment_key || row.has_transfer_proof))
      ? `<button type="button" class="btn-outline btn-sm" data-view-online-proof="${Number(row.id)}">
           <span class="material-symbols-rounded">image</span> View Proof
         </button>`
      : "";
    actionSectionHtml = `
      <div class="refund-completed-audit">
        <div class="refund-completed-badge">
          <span class="material-symbols-rounded">verified</span>
          <div>
            <strong>${esc(completedTitle)}</strong>
            <p>${completedDetails}</p>
          </div>
        </div>
        <div class="refund-proof-row">
          ${proofBtn}
          ${(isCashSettled || isOnlineSettled) ? `<button type="button" class="btn-outline btn-sm" data-print-ack="${Number(row.id)}">
            <span class="material-symbols-rounded" aria-hidden="true">print</span> ${isOnlineSettled ? "Print Online Refund Receipt" : "Print Receipt Copy"}
          </button>` : ''}
        </div>
      </div>
    `;
  }

  return `
    <article class="refund-request-card ${isPending || isApproved ? 'is-actionable' : 'is-resolved'}" data-refund-id="${Number(row.id)}" tabindex="-1">
      <div class="refund-request-card__head">
        <div>
          <h4>Request #${Number(row.id)} · ${esc(row.customer_name || "Customer")}</h4>
          <p class="refund-request-card__refs">${esc(formatAdminRefundReference(row))}</p>
          <p class="refund-request-card__type">${esc(isVoluntaryBooking ? "Booking cancellation refund" : "Payment / order refund review")} &middot; Method: <strong>${esc(claimMethodDisplay)}</strong></p>
        </div>
        <div class="refund-request-card__badges">
          <span class="refund-admin-badge is-${esc(within12h ? "within" : "outside")}">${esc(within12h ? "Requested within 12h" : row.eligibility === "outside_window" ? "Outside voluntary window" : "Eligibility review")}</span>
          <span class="refund-admin-badge is-${esc(statusMeta.tone)}">${esc(statusMeta.label)}</span>
        </div>
      </div>

      <div class="refund-request-card__metrics">
        <span>Requested: <strong>PHP ${Number(row.amount_requested || 0).toFixed(2)}</strong></span>
        ${row.amount_approved != null ? `<span>Approved Refund: <strong>PHP ${Number(row.amount_approved || 0).toFixed(2)}</strong></span>` : ""}
        <span>Category: <strong>${esc(String(row.request_kind || "").replaceAll("_", " "))}</strong></span>
        ${row.booking_code ? `<span>Booking Cancellation: <strong>${esc(row.cancellation_status || 'none')}</strong></span>` : ''}
      </div>

      <p class="refund-request-card__reason"><strong>Customer reason:</strong> ${esc(row.reason || "")}</p>

      <p class="refund-request-card__meta">
        Request received: ${esc(formatRefundPhDateTime(row.request_effective_at))} &middot;
        Payment completed: ${row.payment_paid_at ? esc(formatRefundPhDateTime(row.payment_paid_at)) : "Manual Review"} &middot;
        12h deadline: ${row.eligibility_deadline_at ? esc(formatRefundPhDateTime(row.eligibility_deadline_at)) : "N/A"}
      </p>

      ${row.reviewer_name ? `<p class="refund-request-card__audit"><strong>Audit:</strong> Reviewed by ${esc(row.reviewer_name)}${row.reviewed_at ? ` on ${esc(formatRefundPhDateTime(row.reviewed_at))}` : ""} — ${esc(row.decision_reason || "")}</p>` : ""}

      <div class="rc-card-actions">
        <button type="button" class="btn-outline btn-sm" data-refund-chat="${Number(row.id)}">
          <span class="material-symbols-rounded" aria-hidden="true">forum</span> Open Conversation
        </button>
      </div>

      ${actionSectionHtml}
    </article>
  `;
}

async function openAdminRefundRequest(refundId) {
  const id = Number(refundId || 0);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  refundActiveFilter = "all";
  refundSearchQuery = "";
  const search = document.getElementById("refundSearchInput");
  if (search) search.value = "";
  await loadRefundRequests();
  const target = document.querySelector(`[data-refund-id="${id}"]`);
  if (!target) {
    if (typeof showToast === "function") {
      showToast("This refund request is no longer available or is outside your access.", "warning");
    }
    return false;
  }
  target.classList.add("is-notification-target");
  target.scrollIntoView?.({ behavior: "smooth", block: "center" });
  target.focus?.({ preventScroll: true });
  return true;
}

globalThis.openAdminRefundRequest = openAdminRefundRequest;

function openAdminProofPreview(url, title) {
  document.getElementById("rc-lightbox")?.remove();
  const box = document.createElement("dialog");
  box.id = "rc-lightbox";
  box.className = "rc-lightbox";
  box.setAttribute("aria-label", title || "Transfer proof preview");
  box.innerHTML = `
    <button type="button" class="rc-icon-btn rc-lightbox-close" data-proof-close aria-label="Close proof preview">
      <span class="material-symbols-rounded" aria-hidden="true">close</span>
    </button>
    <img src="${esc(url)}" alt="${esc(title || "Online transfer proof")}">
  `;
  document.body.append(box);
  box.addEventListener("click", event => {
    if (event.target === box || event.target.closest("[data-proof-close]")) box.close();
  });
  box.addEventListener("close", () => box.remove(), { once: true });
  box.showModal();
}

async function runRefundAction(element, id, action, body, { isMultipart = false } = {}) {
  const button = element.matches("button") ? element : element.querySelector("button[type='submit']");
  if (element.dataset?.submitting === "1" || button?.disabled) return;
  if (element.dataset) element.dataset.submitting = "1";
  const originalHtml = button ? button.innerHTML : "";
  if (button) {
    button.disabled = true;
    button.classList.add("is-loading");
    button.setAttribute("aria-busy", "true");
    button.textContent = "Processing…";
  }
  const feedbackEl = element.closest(".refund-request-card")?.querySelector("[data-refund-message]");
  if (feedbackEl) {
    feedbackEl.textContent = "";
    feedbackEl.className = "refund-action-feedback";
  }

  try {
    if (isMultipart) {
      const response = await fetch(`/api/admin/refunds/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        credentials: "same-origin",
        body
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Unable to complete action.");
    } else {
      await fetchJson(`/api/admin/refunds/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    }
    await loadRefundRequests();
    if (typeof loadTransactions === "function") await loadTransactions();
    if (typeof loadActivityLogs === "function") loadActivityLogs();
  } catch (error) {
    if (feedbackEl) {
      feedbackEl.textContent = safeAdminRefundError(error, action);
      feedbackEl.classList.add("is-error");
    }
  } finally {
    if (element.dataset) delete element.dataset.submitting;
    if (button && button.isConnected) {
      button.disabled = false;
      button.classList.remove("is-loading");
      button.removeAttribute("aria-busy");
      if (originalHtml) button.innerHTML = originalHtml;
    }
  }
}

function buildRefundPrintableHtml(data) {
  const { print_mode, refund, claim, online_transfer: online, shop } = data;
  const amountVal = Number(refund.amount_approved || refund.amount_requested || 0);
  const shopAddressHtml = (shop && shop.address) ? `<p>${esc(shop.address)}</p>` : "";
  const originHref = esc(window.location.origin);

  if (print_mode === "online_transfer_receipt") {
    const isCompleted = refund.status === "completed" && Boolean(online);
    const docTitle = isCompleted
      ? "Online Manual Refund Confirmation Receipt"
      : "Online Manual Transfer Summary";
    const badgeClass = isCompleted ? "completed" : "online";
    const badgeText = isCompleted
      ? "ONLINE REFUND COMPLETED & VERIFIED"
      : (online?.transfer_status === "verified" ? "TRANSFER VERIFIED — AWAITING FINALIZATION" : "ONLINE TRANSFER UNDER VERIFICATION");
    const transferDateStr = online?.finalized_at
      ? formatRefundPhDateTime(online.finalized_at)
      : (online?.recorded_at ? formatRefundPhDateTime(online.recorded_at) : "Pending Manual Transfer Recording");
    const staffActor = online?.finalized_by_name || online?.verification_confirmed_by_name || online?.recorded_by_name || refund.reviewer_name || "Authorized Staff";

    return {
      docTitle,
      html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${esc(docTitle)} - #${Number(refund.id)}</title>
  <base href="${originHref}/">
  <link rel="stylesheet" href="/css/admin-print.css">
</head>
<body>
  <div class="refund-print-document">
    <div class="refund-print-header">
      <h1>${esc(shop?.name || "YUS Party Favors")}</h1>
      ${shopAddressHtml}
      <h2 class="refund-print-title">${esc(docTitle)}</h2>
      <div class="refund-print-badge ${badgeClass}">${esc(badgeText)}</div>
    </div>

    <table class="refund-print-table">
      <tr><th>Refund Request No.:</th><td><strong>#${Number(refund.id)} (REF-${Number(refund.id)})</strong></td></tr>
      <tr><th>Receipt Reference:</th><td>${esc(online?.receipt_reference || `ONL-${refund.id}`)}</td></tr>
      <tr><th>Booking / Order Reference:</th><td>${esc(refund.booking_code ? `Booking ${refund.booking_code}` : (refund.order_code ? `Order ${refund.order_code}` : "Standalone Payment"))}</td></tr>
      <tr><th>Customer:</th><td>${esc(refund.customer_name || "Customer")}</td></tr>
      <tr><th>Refund Claim Method:</th><td>Online Refund (Manual Transfer)</td></tr>
      <tr><th>Agreed Transfer Channel:</th><td>${esc(online?.agreed_channel || "Coordinated via Refund Conversation")}</td></tr>
      <tr><th>External Transfer Reference:</th><td>${esc(online?.transfer_reference || "Pending Recording")}</td></tr>
      <tr><th>Recorded &amp; Verified By:</th><td>${esc(staffActor)}</td></tr>
      <tr><th>Timestamp (Philippine Time):</th><td>${esc(transferDateStr)}</td></tr>
    </table>

    <div class="refund-print-amount-box">
      <div class="amount-label">${isCompleted ? "TOTAL REFUND AMOUNT TRANSFERRED" : "APPROVED REFUND AMOUNT"}</div>
      <div class="amount-val">PHP ${amountVal.toFixed(2)}</div>
    </div>

    <div class="refund-print-verification-box">
      <strong>Manual Transfer Audit Notice:</strong><br>
      ${esc(shop?.policy || "This refund was handled via manual external transfer coordinated directly in the PartyShop refund conversation.")}
      ${isCompleted
        ? "<br>Management has verified the outgoing transfer reference and finalized this refund as completed."
        : "<br>Transfer details are currently pending final management verification. Marking this document printed does not complete the refund."}
    </div>

    <div class="refund-print-actions no-print">
      <button type="button" data-print-doc>Print A4 Document</button>
    </div>
  </div>
</body>
</html>`
    };
  }

  const isCompleted = refund.status === "completed" && Boolean(claim);
  const docTitle = isCompleted ? "Cash Refund Receipt" : "Cash Refund Acknowledgment Form";
  const badgeClass = isCompleted ? "completed" : "pre-claim";
  const badgeText = isCompleted ? "CASH REFUND COMPLETED" : "PRE-CLAIM FORM — CASH NOT YET RELEASED";
  const amountBoxLabel = isCompleted ? "TOTAL CASH AMOUNT RECEIVED" : "TOTAL CASH AMOUNT TO BE CLAIMED";
  const claimDateStr = isCompleted
    ? formatRefundPhDateTime(claim.released_at || claim.created_at || new Date())
    : "Pending In-Person Appearance & Handover";
  const claimantDisplay = isCompleted
    ? `<strong>${esc(claim.claimant_name || refund.customer_name)}</strong>`
    : `${esc(refund.customer_name)} (Must present valid photo ID)`;
  const idTypeDisplay = isCompleted
    ? esc(claim.id_type_checked || "Verified")
    : "Physical presentation of accepted valid government / photo ID";
  const staffDisplay = isCompleted
    ? esc(claim.released_by_name || claim.identity_verified_by_name || refund.reviewer_name || "Authorized Staff")
    : esc(refund.reviewer_name || "Authorized Staff");
  const policyNotice = isCompleted
    ? "<strong>Certification &amp; Confirmation:</strong><br>I hereby certify and confirm that I have personally appeared at YUS Party Favors, presented a valid accepted identification card, and received the exact cash refund amount stated above in full and final settlement of this refund claim."
    : "<strong>Important Notice:</strong><br>Cash has NOT been released. This acknowledgment form must be reviewed, valid identification presented in person at YUS Party Favors, and physically signed by the claimant and authorized staff at the time of cash handover.";
  const sigClaimantName = isCompleted ? esc(claim.claimant_name || refund.customer_name) : "&nbsp;";
  const sigStaffName = isCompleted ? esc(claim.released_by_name || claim.identity_verified_by_name || refund.reviewer_name || "Store Staff") : "&nbsp;";

  return {
    docTitle,
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${esc(docTitle)} - #${Number(refund.id)}</title>
  <base href="${originHref}/">
  <link rel="stylesheet" href="/css/admin-print.css">
</head>
<body>
  <div class="refund-print-document">
    <div class="refund-print-header">
      <h1>${esc(shop?.name || "YUS Party Favors")}</h1>
      ${shopAddressHtml}
      <h2 class="refund-print-title">${esc(docTitle)}</h2>
      <div class="refund-print-badge ${badgeClass}">${esc(badgeText)}</div>
    </div>

    <table class="refund-print-table">
      <tr><th>Refund Request No.:</th><td><strong>#${Number(refund.id)} (REF-${Number(refund.id)})</strong></td></tr>
      <tr><th>Acknowledgment Reference:</th><td>${esc(claim?.acknowledgment_reference || `ACK-${refund.id}`)}</td></tr>
      <tr><th>Cash Voucher No.:</th><td>${esc(claim?.cash_receipt_reference || `CSH-${refund.id}`)}</td></tr>
      <tr><th>Booking / Order Reference:</th><td>${esc(refund.booking_code ? `Booking ${refund.booking_code}` : (refund.order_code ? `Order ${refund.order_code}` : "Standalone Payment"))}</td></tr>
      <tr><th>Customer:</th><td>${esc(refund.customer_name)}</td></tr>
      <tr><th>Claimant Presenting ID:</th><td>${claimantDisplay}</td></tr>
      <tr><th>Valid Identification:</th><td>${idTypeDisplay}</td></tr>
      <tr><th>Date &amp; Time (Philippine Time):</th><td>${esc(claimDateStr)}</td></tr>
      <tr><th>Authorized Staff Officer:</th><td>${staffDisplay}</td></tr>
    </table>

    <div class="refund-print-amount-box">
      <div class="amount-label">${amountBoxLabel}</div>
      <div class="amount-val">PHP ${amountVal.toFixed(2)}</div>
    </div>

    <div class="refund-print-policy">
      ${policyNotice}
    </div>

    <div class="refund-print-signatures">
      <div class="sig-block">
        <div class="sig-line">${sigClaimantName}</div>
        <div class="sig-title">Claimant Signature over Printed Name</div>
      </div>
      <div class="sig-block">
        <div class="sig-line">${sigStaffName}</div>
        <div class="sig-title">Releasing Staff Signature over Printed Name</div>
      </div>
    </div>

    <div class="refund-print-actions no-print">
      <button type="button" data-print-doc>Print A4 Document</button>
    </div>
  </div>
</body>
</html>`
  };
}

async function openPrintAcknowledgmentModal(refundId, triggerButton = null) {
  const feedbackEl = triggerButton?.closest(".refund-request-card")?.querySelector("[data-refund-message]");
  if (triggerButton) triggerButton.disabled = true;
  if (feedbackEl) {
    feedbackEl.textContent = "Loading printable document...";
    feedbackEl.className = "refund-action-feedback";
  }

  try {
    const data = await fetchJson(`/api/admin/refunds/${encodeURIComponent(refundId)}/acknowledgment`);
    const { docTitle, html } = buildRefundPrintableHtml(data);
    if (feedbackEl) feedbackEl.textContent = "";

    document.getElementById("refundPrintPreviewDialog")?.remove();
    const opener = document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.id = "refundPrintPreviewDialog";
    dialog.className = "refund-print-preview-dialog";
    dialog.setAttribute("aria-labelledby", "refundPrintPreviewTitle");
    dialog.innerHTML = `
      <header class="refund-print-preview-head">
        <div>
          <h3 id="refundPrintPreviewTitle">${esc(docTitle)} · REF-${Number(refundId)}</h3>
        </div>
        <div class="refund-print-preview-actions">
          <button type="button" class="btn-outline btn-sm" data-print-newtab>Open in New Tab</button>
          <button type="button" class="btn-primary btn-sm" data-print-trigger>
            <span class="material-symbols-rounded">print</span> Print A4 Document
          </button>
          <button type="button" class="btn-outline btn-sm" data-print-close>Close</button>
        </div>
      </header>
      <div class="refund-print-preview-frame-wrap">
        <iframe id="refundPrintPreviewFrame" class="refund-print-preview-frame" title="${esc(docTitle)}"></iframe>
      </div>
    `;
    document.body.append(dialog);

    const frame = dialog.querySelector("#refundPrintPreviewFrame");
    const wireInnerPrintButton = () => {
      try {
        const innerBtn = frame.contentDocument?.querySelector("[data-print-doc]");
        if (innerBtn) {
          innerBtn.addEventListener("click", () => {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          });
        }
      } catch {

      }
    };
    frame.addEventListener("load", wireInnerPrintButton, { once: true });
    frame.srcdoc = html;

    dialog.querySelector("[data-print-trigger]")?.addEventListener("click", () => {
      try {
        if (!frame.contentDocument?.querySelector(".refund-print-document")) {
          frame.addEventListener("load", () => {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          }, { once: true });
          return;
        }
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        const fallbackWin = window.open("", "_blank", "width=850,height=800");
        if (!fallbackWin) {
          if (feedbackEl) {
            feedbackEl.textContent = "Unable to trigger print automatically. Use Open in New Tab or your browser Print menu.";
            feedbackEl.classList.add("is-error");
          }
          return;
        }
        fallbackWin.document.open();
        fallbackWin.document.write(html);
        fallbackWin.document.close();
      }
    });

    dialog.querySelector("[data-print-newtab]")?.addEventListener("click", () => {
      const tab = window.open("", "_blank", "width=880,height=840");
      if (!tab) {
        if (feedbackEl) {
          feedbackEl.textContent = "Popup blocked by browser. Use the Print A4 Document button inside the preview instead.";
          feedbackEl.classList.add("is-error");
        }
        return;
      }
      tab.document.open();
      tab.document.write(html);
      tab.document.close();
      tab.document.querySelector("[data-print-doc]")?.addEventListener("click", () => tab.print());
    });

    dialog.querySelector("[data-print-close]")?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      opener?.focus?.();
    }, { once: true });

    dialog.showModal();
  } catch (err) {
    const safeMsg = safeAdminRefundError(err, "print");
    if (feedbackEl) {
      feedbackEl.textContent = `Unable to load printable document: ${safeMsg}`;
      feedbackEl.classList.add("is-error");
    } else if (typeof showToast === "function") {
      showToast(`Unable to load printable document: ${safeMsg}`, "error");
    }
  } finally {
    if (triggerButton) triggerButton.disabled = false;
  }
}
