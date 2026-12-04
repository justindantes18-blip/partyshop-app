
(function attachRefundChat(root) {
  "use strict";

  const MAX_TEXT = 1000;
  const MAX_BYTES = 5 * 1024 * 1024;
  const TYPES = ["image/jpeg", "image/png", "image/webp"];
  const POLL_MS = 6000;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const uuid = () => (root.crypto?.randomUUID ? root.crypto.randomUUID()
    : `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  const peso = value => `PHP ${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const when = iso => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  };

  const TECHNICAL_ERROR_RE = /(\.sql\b|\b202\d{5}_|\bER_[A-Z0-9_]+\b|\bsqlMessage\b|\bsqlState\b|\bmysql\b|\bmariadb\b|\bselect\s+.+\s+from\b|\binsert\s+into\b|\bupdate\s+[a-z0-9_`]+\s+set\b|\bdelete\s+from\b|\bunknown column\b|\bdoesn't exist\b|\bdatabase migration\b|\brefund_online_transfers\b|\brefund_requests\b|\brefund_messages\b|\brefund_cash_claims\b|\bECONNREFUSED\b|\bETIMEDOUT\b|\bstack trace\b|\bat\s+[a-z0-9_$.]+\s*\(|[a-z]:\\(?:users|inetpub|var|app|srv)\\|\/(?:var|home|srv|usr)\/|unexpected server error|internal server error)/i;

  function sanitizeError(error, role = "customer", action = "general") {
    const status = Number(error?.status || error?.statusCode || 0);
    const code = String(error?.code || "").trim();
    const raw = String(error?.message || error || "").trim();
    const isAdmin = role === "admin";
    const isUnavailable = status === 503 || code === "REFUND_SERVICE_UNAVAILABLE" || code === "REFUND_CLAIM_METHOD_NOT_MIGRATED" || code === "REFUND_CHAT_NOT_MIGRATED";

    if (isUnavailable) {
      return isAdmin
        ? "This refund function is temporarily unavailable. Please contact technical support."
        : "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.";
    }

    if (status >= 500 || !raw || TECHNICAL_ERROR_RE.test(raw)) {
      if (isAdmin) {
        if (action === "verify" || action === "online-verify") {
          return "Transfer verification couldn't be completed. Please review the transaction and try again.";
        }
        if (action === "finalize" || action === "online-finalize") {
          return "Unable to finalize this refund. Please check its current status.";
        }
        return "Unable to process this refund. Please try again or contact technical support.";
      }
      if (action === "claim-method") return "We couldn't save your selected refund method. Please try again.";
      if (action === "message") return "Your message couldn't be sent. Please try again.";
      if (action === "attachment") return "We couldn't upload your image. Please check the file and try again.";
      return "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.";
    }

    return raw;
  }

  async function request(url, options) {
    const roleHint = /\/api\/admin\//i.test(String(url)) ? "admin" : "customer";
    const actionHint = /claim-method/i.test(String(url))
      ? "claim-method"
      : /online-verify/i.test(String(url))
        ? "online-verify"
        : /online-finalize/i.test(String(url))
          ? "online-finalize"
          : /messages/i.test(String(url))
            ? "message"
            : "general";
    const response = await fetch(url, { credentials: "same-origin", ...options });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const safeMsg = sanitizeError({ status: response.status, code: data.code, message: data.message }, roleHint, actionHint);
      throw Object.assign(new Error(safeMsg), { status: response.status, code: data.code });
    }
    return data;
  }

  function validateImage(file) {
    if (!file) return "";
    if (!TYPES.includes(String(file.type).toLowerCase())) return "Only JPG, PNG, or WebP images can be attached.";
    if (file.size > MAX_BYTES) return "Images must be 5 MB or smaller.";
    if (file.size <= 0) return "That image is empty.";
    return "";
  }

  function openLightbox(url, label, opener) {
    root.document.getElementById("rc-lightbox")?.remove();
    const box = root.document.createElement("dialog");
    box.id = "rc-lightbox";
    box.className = "rc-lightbox";
    box.setAttribute("aria-label", "Image preview");
    box.innerHTML = `<button type="button" class="rc-icon-btn rc-lightbox-close" data-rc-lightbox-close aria-label="Close image preview">
        <span class="material-symbols-rounded" aria-hidden="true">close</span></button>
      <img src="${esc(url)}" alt="${esc(label)}">`;
    root.document.body.append(box);
    box.addEventListener("click", event => { if (event.target === box || event.target.closest("[data-rc-lightbox-close]")) box.close(); });
    box.addEventListener("close", () => { box.remove(); opener?.focus?.(); }, { once: true });
    box.showModal();
  }

  function isSyntheticTransferRef(reference) {
    const ref = String(reference || "").trim();
    return /^(?:CHAT-\d+-M\d+|MSG-\d+-\d+|RETRY-\d+-[A-F0-9]+|FAIL-\d+-[A-F0-9]+)$/i.test(ref);
  }

  function filterStaffEvidenceMessages(messages = []) {
    return (Array.isArray(messages) ? messages : []).filter(
      item => String(item?.sender_role || "").toLowerCase() === "staff"
    );
  }

  function buildStaffMessageOptionsHtml(messages = [], emptyLabel = "— Optional: none selected —") {
    const staffMessages = filterStaffEvidenceMessages(messages);
    const items = [`<option value="">${esc(emptyLabel)}</option>`];
    for (let index = staffMessages.length - 1; index >= 0; index -= 1) {
      const msg = staffMessages[index];
      const textPart = String(msg.text || msg.message_text || "").trim().slice(0, 56);
      const attachmentPart = msg.attachment ? ` [Staff attachment: ${msg.attachment.name || "receipt"}]` : "";
      const label = `#${Number(msg.id)}: ${textPart || "Staff receipt"}${attachmentPart}`;
      items.push(`<option value="${Number(msg.id)}">${esc(label)}</option>`);
    }
    return items.join("");
  }

  async function loadAdminTransferContext(refundId) {
    const data = await request(`/api/admin/refunds/${Number(refundId)}/messages`);
    return {
      refund: data?.refund || null,
      staffMessages: filterStaffEvidenceMessages(data?.messages || [])
    };
  }

  function createTransferModal(doc, dialogId, titleId, titleText, bodyHtml, opener) {
    doc.getElementById(dialogId)?.remove();
    const modal = doc.createElement("dialog");
    modal.id = dialogId;
    modal.className = "rc-confirm-dialog";
    modal.setAttribute("aria-labelledby", titleId);
    modal.innerHTML = `
      <section class="rc-confirm-panel">
        <header class="rc-confirm-head">
          <h3 id="${esc(titleId)}">${esc(titleText)}</h3>
          <button type="button" class="rc-icon-btn" data-rc-modal-close aria-label="Close dialog">
            <span class="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </header>
        ${bodyHtml}
      </section>`;
    doc.body.append(modal);
    const closeBtn = modal.querySelector("[data-rc-modal-close]");
    closeBtn?.addEventListener("click", () => modal.close());
    modal.addEventListener("click", event => { if (event.target === modal) modal.close(); });
    modal.addEventListener("close", () => { modal.remove(); opener?.focus?.(); }, { once: true });
    modal.showModal();
    return modal;
  }


  function openRecordTransferDialog(options = {}) {
    const doc = root.document;
    const refundId = Number(options.refundId);
    if (!Number.isSafeInteger(refundId) || refundId <= 0 || !doc) return null;
    const opener = doc.activeElement;
    const initialSummary = options.summary || {};
    const initialStatus = String(options.initialStatus || "pending_verification").toLowerCase() === "failed"
      ? "failed"
      : "pending_verification";
    const approvedAmount = Number(initialSummary.amount_approved ?? initialSummary.amount_requested ?? 0);
    const initialMessages = filterStaffEvidenceMessages(options.messages || []);
    const previousTransferFailed = String(initialSummary.transfer_status || "").toLowerCase() === "failed";
    const prefillRef = (initialStatus === "pending_verification" && previousTransferFailed)
      ? ""
      : (initialSummary.transfer_reference && !isSyntheticTransferRef(initialSummary.transfer_reference)
        ? initialSummary.transfer_reference
        : "");

    const modal = createTransferModal(
      doc,
      "rc-transfer-action-dialog",
      "rc-record-title",
      "Record Online Transfer Status",
      `<form class="rc-confirm-form" data-rc-record-form novalidate>
         <div class="rc-confirm-summary">
           <div><span>Refund Request</span><strong>REF-${refundId}</strong></div>
           <div><span>Approved Amount</span><strong>${esc(peso(approvedAmount))}</strong></div>
         </div>
         <p class="rc-note">Enter the genuine external transaction reference from GCash, Maya, or your bank. Customer messages and customer QR images are never treated as payout proof.</p>
         <label class="rc-confirm-field">
           <span>Transfer Recording Status</span>
           <select class="rc-admin-select" data-rc-rec-status>
             <option value="pending_verification" ${initialStatus === "pending_verification" ? "selected" : ""}>Sent — Pending Verification</option>
             <option value="failed" ${initialStatus === "failed" ? "selected" : ""}>Transfer Failed / Retry Needed</option>
           </select>
         </label>
         <label class="rc-confirm-field" data-rc-rec-ref-wrap>
           <span>External Transaction Reference Number</span>
           <input type="text" class="rc-confirm-input" data-rc-rec-ref minlength="4" maxlength="120" autocomplete="off"
             value="${esc(prefillRef)}"
             placeholder="e.g., GCASH-8844123456 or BANK-REF-9012">
         </label>
         <label class="rc-confirm-field" data-rc-rec-ev-wrap>
           <span>Link Authorized Staff Message / Receipt (Optional)</span>
           <select class="rc-admin-select" data-rc-rec-ev>
             ${buildStaffMessageOptionsHtml(initialMessages, initialMessages.length ? "— None linked (external reference only) —" : "— Optional: none selected —")}
           </select>
         </label>
         <p class="rc-error" data-rc-modal-err role="alert" hidden></p>
         <div class="rc-confirm-actions">
           <button type="button" class="btn btn-outline btn-sm" data-rc-modal-cancel>Cancel</button>
           <button type="submit" class="btn btn-primary btn-sm" data-rc-rec-submit>Save Transfer Status</button>
         </div>
       </form>`,
      opener
    );

    const form = modal.querySelector("[data-rc-record-form]");
    const statusSel = modal.querySelector("[data-rc-rec-status]");
    const refWrap = modal.querySelector("[data-rc-rec-ref-wrap]");
    const refInput = modal.querySelector("[data-rc-rec-ref]");
    const evSel = modal.querySelector("[data-rc-rec-ev]");
    const errEl = modal.querySelector("[data-rc-modal-err]");
    const submitBtn = modal.querySelector("[data-rc-rec-submit]");

    const showModalErr = msg => {
      if (!errEl) return;
      errEl.textContent = msg || "";
      errEl.hidden = !msg;
    };

    const syncStatusFields = () => {
      const isPending = statusSel?.value === "pending_verification";
      if (refWrap) refWrap.hidden = !isPending;
      if (refInput) refInput.required = isPending;
    };
    syncStatusFields();
    statusSel?.addEventListener("change", () => { showModalErr(""); syncStatusFields(); });
    modal.querySelector("[data-rc-modal-cancel]")?.addEventListener("click", () => modal.close());

    if (!options.messages) {
      loadAdminTransferContext(refundId).then(({ staffMessages }) => {
        if (!modal.isConnected || !evSel) return;
        evSel.innerHTML = buildStaffMessageOptionsHtml(
          staffMessages,
          staffMessages.length ? "— None linked (external reference only) —" : "— No staff messages sent yet —"
        );
      }).catch(() => {});
    }

    form?.addEventListener("submit", async event => {
      event.preventDefault();
      if (submitBtn?.disabled) return;
      showModalErr("");
      const chosenStatus = statusSel?.value || "pending_verification";
      const refVal = String(refInput?.value || "").trim();
      const evVal = String(evSel?.value || "").trim();

      if (chosenStatus === "pending_verification") {
        if (refVal.length < 4) {
          showModalErr("Enter the genuine external payment transaction reference number (at least 4 characters).");
          refInput?.focus();
          return;
        }
        if (isSyntheticTransferRef(refVal)) {
          showModalErr("Chat message IDs or auto-generated placeholders cannot be used as an external transfer reference.");
          refInput?.focus();
          return;
        }
      }

      const prevText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = "Saving…";
      try {
        await request(`/api/admin/refunds/${refundId}/online-transfer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_based: true,
            transfer_status: chosenStatus,
            transfer_reference: chosenStatus === "pending_verification" ? refVal : "",
            evidence_message_id: evVal ? Number(evVal) : undefined
          })
        });
        modal.close();
        await options.onSuccess?.();
      } catch (error) {
        showModalErr(sanitizeError(error, "admin", "record"));
      } finally {
        if (submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = prevText;
        }
      }
    });

    return modal;
  }


  function openVerifyTransferDialog(options = {}) {
    const doc = root.document;
    const refundId = Number(options.refundId);
    if (!Number.isSafeInteger(refundId) || refundId <= 0 || !doc) return null;
    const opener = doc.activeElement;
    const initialSummary = options.summary || {};
    const initialMessages = filterStaffEvidenceMessages(options.messages || []);

    const modal = createTransferModal(
      doc,
      "rc-transfer-action-dialog",
      "rc-verify-title",
      "Verify Online Transfer",
      `<form class="rc-confirm-form" data-rc-verify-form novalidate>
         <div class="rc-confirm-summary" data-rc-verify-summary>
           <div><span>Refund Request</span><strong>REF-${refundId}</strong></div>
           <div><span>Approved Amount</span><strong data-rc-ver-amount>${esc(peso(initialSummary.amount_approved ?? initialSummary.amount_requested ?? 0))}</strong></div>
           <div><span>External Transfer Ref</span><code data-rc-ver-ref>${esc(initialSummary.transfer_reference || "Loading…")}</code></div>
           <div><span>Receipt Reference</span><code data-rc-ver-receipt>${esc(initialSummary.receipt_reference || "—")}</code></div>
         </div>
         <div class="rc-confirm-evidence" data-rc-ver-evidence>
           <p class="rc-note">Loading staff transfer evidence…</p>
         </div>
         <div class="rc-confirm-checks" role="group" aria-label="Transfer verification confirmations">
           <label class="rc-confirm-check">
             <input type="checkbox" name="receiving_details_matched" data-rc-ver-check>
             <span>Receiving details match the customer's agreed instructions in the refund conversation.</span>
           </label>
           <label class="rc-confirm-check">
             <input type="checkbox" name="amount_matched" data-rc-ver-check>
             <span>Transferred amount matches the approved refund (<strong data-rc-ver-amount-inline>${esc(peso(initialSummary.amount_approved ?? initialSummary.amount_requested ?? 0))}</strong>).</span>
           </label>
           <label class="rc-confirm-check">
             <input type="checkbox" name="evidence_verified" data-rc-ver-check>
             <span>External transfer reference and staff payment evidence are checked and verified successful.</span>
           </label>
         </div>
         <p class="rc-error" data-rc-modal-err role="alert" hidden></p>
         <div class="rc-confirm-actions">
           <button type="button" class="btn btn-outline btn-sm" data-rc-modal-cancel>Cancel</button>
           <button type="submit" class="btn btn-primary btn-sm" data-rc-ver-submit disabled aria-disabled="true">Verify Online Transfer</button>
         </div>
       </form>`,
      opener
    );

    const form = modal.querySelector("[data-rc-verify-form]");
    const evidenceBox = modal.querySelector("[data-rc-ver-evidence]");
    const errEl = modal.querySelector("[data-rc-modal-err]");
    const submitBtn = modal.querySelector("[data-rc-ver-submit]");
    const checkboxes = [...modal.querySelectorAll("[data-rc-ver-check]")];
    const showModalErr = msg => {
      if (!errEl) return;
      errEl.textContent = msg || "";
      errEl.hidden = !msg;
    };
    const syncVerifyButton = () => {
      const allChecked = checkboxes.length === 3 && checkboxes.every(box => box.checked === true);
      if (submitBtn) {
        submitBtn.disabled = !allChecked;
        submitBtn.setAttribute("aria-disabled", allChecked ? "false" : "true");
      }
    };
    checkboxes.forEach(box => box.addEventListener("change", () => { showModalErr(""); syncVerifyButton(); }));
    modal.querySelector("[data-rc-modal-cancel]")?.addEventListener("click", () => modal.close());
    syncVerifyButton();

    const renderEvidenceSection = (summaryData, staffMsgs) => {
      if (!modal.isConnected || !evidenceBox) return;
      const amtText = peso(summaryData?.amount_approved ?? summaryData?.amount_requested ?? 0);
      const amountNode = modal.querySelector("[data-rc-ver-amount]");
      const amountInlineNode = modal.querySelector("[data-rc-ver-amount-inline]");
      const refNode = modal.querySelector("[data-rc-ver-ref]");
      const receiptNode = modal.querySelector("[data-rc-ver-receipt]");
      if (amountNode) amountNode.textContent = amtText;
      if (amountInlineNode) amountInlineNode.textContent = amtText;
      if (refNode) refNode.textContent = summaryData?.transfer_reference || "Missing";
      if (receiptNode) receiptNode.textContent = summaryData?.receipt_reference || "—";

      const proofImgHtml = summaryData?.has_transfer_proof
        ? `<div class="rc-confirm-proof-wrap">
             <span class="rc-confirm-proof-tag">Associated Staff Transfer Proof (Customer QR Excluded)</span>
             <button type="button" class="rc-img-btn" data-rc-ver-proof>
               <img src="/api/admin/refunds/${refundId}/online-transfer-proof" alt="Recorded staff transfer proof">
             </button>
           </div>`
        : `<div class="rc-confirm-proof-wrap">
             <span class="rc-confirm-proof-tag">Staff Payment Evidence (Customer QR Excluded)</span>
             <label class="rc-confirm-field">
               <span>Link Authorized Staff Receipt / Message (Optional)</span>
               <select class="rc-admin-select" data-rc-ver-ev>
                 ${buildStaffMessageOptionsHtml(staffMsgs, staffMsgs.length ? "— None linked yet —" : "— No staff conversation messages yet —")}
               </select>
             </label>
             <label class="rc-confirm-field">
               <span>Verification Audit Note (Required if no staff receipt/message is linked)</span>
               <input type="text" class="rc-confirm-input" data-rc-ver-note maxlength="500" autocomplete="off"
                 placeholder="Confirm how you verified the outgoing transfer (min 10 chars)">
             </label>
           </div>`;
      evidenceBox.innerHTML = proofImgHtml;
      evidenceBox.querySelector("[data-rc-ver-proof]")?.addEventListener("click", btn => {
        openLightbox(`/api/admin/refunds/${refundId}/online-transfer-proof`, "Staff transfer proof", btn.currentTarget);
      });
    };

    renderEvidenceSection(initialSummary, initialMessages);
    loadAdminTransferContext(refundId).then(({ refund, staffMessages }) => {
      renderEvidenceSection(refund || initialSummary, staffMessages);
    }).catch(() => {});

    form?.addEventListener("submit", async event => {
      event.preventDefault();
      if (submitBtn?.disabled) return;
      showModalErr("");
      if (!checkboxes.every(box => box.checked === true)) {
        showModalErr("Confirm all three verification checks before verifying this online transfer.");
        return;
      }
      const evVal = String(modal.querySelector("[data-rc-ver-ev]")?.value || "").trim();
      const noteVal = String(modal.querySelector("[data-rc-ver-note]")?.value || "").trim();

      const prevText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.setAttribute("aria-disabled", "true");
      submitBtn.textContent = "Verifying…";
      try {
        await request(`/api/admin/refunds/${refundId}/online-verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            receiving_details_matched: true,
            amount_matched: true,
            evidence_verified: true,
            evidence_message_id: evVal ? Number(evVal) : undefined,
            verification_notes: noteVal || undefined
          })
        });
        modal.close();
        await options.onSuccess?.();
      } catch (error) {
        showModalErr(sanitizeError(error, "admin", "verify"));
        syncVerifyButton();
      } finally {
        if (submitBtn.isConnected) {
          submitBtn.textContent = prevText;
          syncVerifyButton();
        }
      }
    });

    return modal;
  }


  function openFinalizeTransferDialog(options = {}) {
    const doc = root.document;
    const refundId = Number(options.refundId);
    if (!Number.isSafeInteger(refundId) || refundId <= 0 || !doc) return null;
    const opener = doc.activeElement;
    const s = options.summary || {};
    const amtText = peso(s.amount_approved ?? s.amount_requested ?? 0);

    const modal = createTransferModal(
      doc,
      "rc-transfer-action-dialog",
      "rc-finalize-title",
      "Finalize Online Refund",
      `<form class="rc-confirm-form" data-rc-finalize-form novalidate>
         <div class="rc-confirm-summary">
           <div><span>Refund Request</span><strong>REF-${refundId}</strong></div>
           <div><span>Verified Amount</span><strong>${esc(amtText)}</strong></div>
           <div><span>External Transfer Ref</span><code>${esc(s.transfer_reference || "Verified")}</code></div>
         </div>
         <div class="rc-confirm-checks" role="group" aria-label="Online refund finalization confirmations">
           <label class="rc-confirm-check">
             <input type="checkbox" name="verification_confirmed" data-rc-fin-check>
             <span>I confirm the manual transfer of <strong>${esc(amtText)}</strong> is verified settled.</span>
           </label>
           <label class="rc-confirm-check">
             <input type="checkbox" name="finalize_confirmed" data-rc-fin-check>
             <span>Finalize and mark Refund Request #${refundId} as <strong>Completed</strong>.</span>
           </label>
         </div>
         <p class="rc-error" data-rc-modal-err role="alert" hidden></p>
         <div class="rc-confirm-actions">
           <button type="button" class="btn btn-outline btn-sm" data-rc-modal-cancel>Cancel</button>
           <button type="submit" class="btn btn-primary btn-sm" data-rc-fin-submit disabled aria-disabled="true">Finalize Online Refund</button>
         </div>
       </form>`,
      opener
    );

    const form = modal.querySelector("[data-rc-finalize-form]");
    const submitBtn = modal.querySelector("[data-rc-fin-submit]");
    const errEl = modal.querySelector("[data-rc-modal-err]");
    const checks = [...modal.querySelectorAll("[data-rc-fin-check]")];
    const showModalErr = msg => {
      if (!errEl) return;
      errEl.textContent = msg || "";
      errEl.hidden = !msg;
    };
    const syncBtn = () => {
      const ok = checks.length === 2 && checks.every(c => c.checked === true);
      if (submitBtn) {
        submitBtn.disabled = !ok;
        submitBtn.setAttribute("aria-disabled", ok ? "false" : "true");
      }
    };
    checks.forEach(c => c.addEventListener("change", () => { showModalErr(""); syncBtn(); }));
    modal.querySelector("[data-rc-modal-cancel]")?.addEventListener("click", () => modal.close());

    form?.addEventListener("submit", async event => {
      event.preventDefault();
      if (submitBtn?.disabled) return;
      showModalErr("");
      if (!checks.every(c => c.checked === true)) {
        showModalErr("Confirm both checks before finalizing completion.");
        return;
      }
      const prevText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.setAttribute("aria-disabled", "true");
      submitBtn.textContent = "Finalizing…";
      try {
        await request(`/api/admin/refunds/${refundId}/online-finalize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ verification_confirmed: true, finalize_confirmed: true })
        });
        modal.close();
        await options.onSuccess?.();
      } catch (error) {
        showModalErr(sanitizeError(error, "admin", "finalize"));
      } finally {
        if (submitBtn.isConnected) {
          submitBtn.textContent = prevText;
          syncBtn();
        }
      }
    });

    return modal;
  }


  function open(options) {
    const doc = root.document;
    const role = options.role === "admin" ? "admin" : "customer";
    const refundId = Number(options.refundId);
    if (!Number.isSafeInteger(refundId) || refundId <= 0) return null;
    doc.getElementById("rc-dialog")?.remove();

    const base = `/api/${role}/refunds/${refundId}`;
    const opener = doc.activeElement;
    const dialog = doc.createElement("dialog");
    dialog.id = "rc-dialog";
    dialog.className = `rc-dialog is-${role}`;
    dialog.setAttribute("aria-labelledby", "rc-title");
    dialog.innerHTML = `
      <section class="rc-panel">
        <header class="rc-head">
          <div class="rc-head-text">
            <h2 id="rc-title">Refund Conversation</h2>
            <p class="rc-ref" data-rc-ref>Request #${refundId}</p>
          </div>
          <span class="rc-status" data-rc-status>Loading…</span>
          <button type="button" class="rc-icon-btn" data-rc-close aria-label="Close conversation">
            <span class="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </header>
        <div class="rc-summary" data-rc-summary hidden></div>
        <div class="rc-claim" data-rc-claim hidden></div>
        <div class="rc-thread" data-rc-thread role="log" aria-live="polite" aria-label="Refund messages" tabindex="0">
          <p class="rc-empty">Loading conversation…</p>
        </div>
        <form class="rc-composer" data-rc-form novalidate>
          <div class="rc-preview" data-rc-preview hidden>
            <img alt="Selected attachment preview" data-rc-preview-img>
            <div class="rc-preview-meta"><strong data-rc-preview-name></strong><span data-rc-preview-size></span></div>
            <button type="button" class="rc-icon-btn" data-rc-preview-remove aria-label="Remove attachment">
              <span class="material-symbols-rounded" aria-hidden="true">close</span>
            </button>
          </div>
          <div class="rc-row">
            <label class="rc-attach" title="Attach a photo or QR code" aria-label="Attach a photo or QR code">
              <input type="file" accept="image/jpeg,image/png,image/webp" data-rc-file hidden>
              <span class="material-symbols-rounded" aria-hidden="true">add_photo_alternate</span>
            </label>
            <textarea class="rc-input" data-rc-text rows="1" maxlength="${MAX_TEXT}" placeholder="Write a message…" aria-label="Message"></textarea>
            <button type="submit" class="btn btn-primary rc-send" data-rc-send>
              <span class="material-symbols-rounded" aria-hidden="true">send</span><span class="rc-send-label">Send</span>
            </button>
          </div>
          <p class="rc-note">Photos and QR codes are for coordination only. Sharing one does not approve, send, or complete a refund.</p>
          <p class="rc-error" data-rc-error role="alert" hidden></p>
        </form>
        <div class="rc-admin-transfer" data-rc-admin-transfer hidden></div>
      </section>`;
    doc.body.append(dialog);

    const q = selector => dialog.querySelector(selector);
    const thread = q("[data-rc-thread]");
    const form = q("[data-rc-form]");
    const textEl = q("[data-rc-text]");
    const fileEl = q("[data-rc-file]");
    const errorEl = q("[data-rc-error]");
    const state = { messages: [], pending: [], summary: null, lastId: 0, file: null, previewUrl: null, timer: null, closed: false, polling: false };

    const showError = message => { errorEl.textContent = message || ""; errorEl.hidden = !message; };

    function clearAttachment() {
      if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
      state.file = null; state.previewUrl = null; fileEl.value = "";
      q("[data-rc-preview]").hidden = true;
    }

    function renderSummary() {
      const s = state.summary;
      if (!s) return;
      const ref = [s.booking_code ? `Booking ${s.booking_code}` : "", s.order_code ? `Order ${s.order_code}` : "", `Request #${s.id}`]
        .filter(Boolean).join(" · ");
      q("[data-rc-ref]").textContent = ref;
      const badge = q("[data-rc-status]");
      badge.textContent = s.state_label;
      badge.className = `rc-status is-${s.state_key}`;
      const box = q("[data-rc-summary]");
      box.hidden = false;
      const claimBtnLabel = !s.claim_method
        ? "Choose Claim Method"
        : s.claim_method === "online_manual"
          ? "Online Refund Guide"
          : "Claim Refund";
      const claimButton = role === "customer" && s.claim_ready
        ? `<button type="button" class="btn btn-primary rc-claim-btn" data-rc-claim-toggle aria-expanded="${!q("[data-rc-claim]")?.hidden}">
             <span class="material-symbols-rounded" aria-hidden="true">${s.claim_method === "online_manual" ? "account_balance_wallet" : "storefront"}</span>${esc(claimBtnLabel)}</button>` : "";
      const hint = role === "admin"
        ? `<p class="rc-hint">Manage decisions, claim method, cash handover, or manual online transfer verification on the refund card in Management Console. Chat messages never change the refund status.</p>`
        : (s.state_key === "review"
            ? `<p class="rc-hint">Staff are reviewing your request. You can message the shop below.</p>`
            : (role === "customer" && s.claim_ready && !s.claim_method
                ? `<p class="rc-hint">Your refund is approved. Click <strong>Choose Claim Method</strong> to select In-Person Cash Claim or Online Refund (Manual Transfer).</p>`
                : ""));
      box.innerHTML = `
        <dl class="rc-facts">
          <div><dt>Requested</dt><dd>${esc(peso(s.amount_requested))}</dd></div>
          ${s.amount_approved != null ? `<div><dt>Approved</dt><dd>${esc(peso(s.amount_approved))}</dd></div>` : ""}
          <div><dt>Claim Method</dt><dd>${esc(s.claim_method_label || "Awaiting Customer Claim Method")}</dd></div>
          <div><dt>Reference</dt><dd>${esc(s.reference)}</dd></div>
        </dl>
        ${claimButton}${hint}`;
      q("[data-rc-claim-toggle]")?.addEventListener("click", () => toggleClaim());
      renderAdminTransferBar();
    }

    function renderAdminTransferBar() {
      const bar = q("[data-rc-admin-transfer]");
      if (!bar) return;
      const s = state.summary;
      if (role !== "admin" || !s || s.claim_method !== "online_manual" || !["approved", "completed"].includes(String(s.status || "").toLowerCase())) {
        bar.hidden = true;
        bar.innerHTML = "";
        return;
      }

      const tStatus = String(s.transfer_status || "").toLowerCase();
      const amountLabel = esc(peso(s.amount_approved ?? s.amount_requested));
      const statusText = s.status === "completed"
        ? "Completed"
        : tStatus === "verified"
          ? "Verified"
          : tStatus === "pending_verification"
            ? "Sent — Pending Verification"
            : tStatus === "failed"
              ? "Transfer Failed / Retry Needed"
              : "Not Yet Recorded";
      const statusTone = s.status === "completed" || tStatus === "verified"
        ? "is-verified"
        : tStatus === "failed"
          ? "is-failed"
          : tStatus === "pending_verification"
            ? "is-pending"
            : "";

      let controlsHtml = "";
      if (s.status === "approved") {
        if (!tStatus || tStatus === "failed") {
          controlsHtml = `
            <div class="rc-admin-transfer-controls">
              <select class="rc-admin-select" data-rc-transfer-select aria-label="Transfer Recording Status">
                <option value="pending_verification">Sent — Pending Verification</option>
                <option value="failed" ${tStatus === "failed" ? "selected" : ""}>Transfer Failed / Retry Needed</option>
              </select>
              <button type="button" class="btn btn-primary btn-sm" data-rc-transfer-action="record">Record Transfer Status</button>
            </div>`;
        } else if (tStatus === "pending_verification") {
          controlsHtml = `
            <div class="rc-admin-transfer-controls">
              <button type="button" class="btn btn-outline btn-sm" data-rc-transfer-action="mark-failed">Mark Failed</button>
              <button type="button" class="btn btn-primary btn-sm" data-rc-transfer-action="verify">Verify Online Transfer</button>
            </div>`;
        } else if (tStatus === "verified" && s.verification_confirmed) {
          controlsHtml = `
            <div class="rc-admin-transfer-controls">
              <button type="button" class="btn btn-primary btn-sm" data-rc-transfer-action="finalize">Finalize Online Refund</button>
            </div>`;
        }
      }

      bar.hidden = false;
      bar.innerHTML = `
        <div class="rc-admin-transfer-row">
          <div class="rc-admin-transfer-meta">
            <span class="rc-admin-transfer-label">Transfer Recording Status (${amountLabel})</span>
            <strong class="rc-admin-transfer-pill ${statusTone}">${esc(statusText)}</strong>
          </div>
          ${controlsHtml}
        </div>`;

      bar.querySelectorAll("[data-rc-transfer-action]").forEach(btn => {
        btn.addEventListener("click", () => {
          const action = btn.dataset.rcTransferAction;
          showError("");
          const onSuccess = async () => {
            await refresh();
            options.onChange?.();
          };
          if (action === "record") {
            const chosenStatus = bar.querySelector("[data-rc-transfer-select]")?.value || "pending_verification";
            openRecordTransferDialog({
              refundId,
              summary: state.summary,
              messages: state.messages,
              initialStatus: chosenStatus,
              onSuccess
            });
          } else if (action === "mark-failed") {
            openRecordTransferDialog({
              refundId,
              summary: state.summary,
              messages: state.messages,
              initialStatus: "failed",
              onSuccess
            });
          } else if (action === "verify") {
            openVerifyTransferDialog({
              refundId,
              summary: state.summary,
              messages: state.messages,
              onSuccess
            });
          } else if (action === "finalize") {
            openFinalizeTransferDialog({
              refundId,
              summary: state.summary,
              onSuccess
            });
          }
        });
      });
    }

    function renderClaimPanelContent(panel, info) {
      if (!info.ready) {
        panel.innerHTML = `<div class="rc-claim-body"><p class="rc-hint">${esc(info.not_ready_reason || "Claiming is not available yet.")}</p></div>`;
        return;
      }
      const method = info.claim_method;
      if (!method) {
        panel.innerHTML = `
          <form class="rc-method-form" data-rc-method-form>
            <div class="rc-claim-head">
              <div>
                <h3>Choose Your Refund Claim Method</h3>
              </div>
              <button type="button" class="rc-claim-close" data-rc-claim-hide>Hide</button>
            </div>
            <div class="rc-claim-body">
              <p class="rc-claim-amount">${esc(peso(info.amount_approved ?? info.amount_requested))}
                <span>Reference: <strong>${esc(info.reference)}</strong>${info.booking_code ? ` · Booking ${esc(info.booking_code)}` : ""}</span></p>
              <div class="rc-method-list" role="radiogroup" aria-label="Refund Claim Method">
                <label class="rc-method-option">
                  <input type="radio" class="rc-method-radio" name="claim_method" value="in_person_cash" required>
                  <span class="rc-method-copy">
                    <strong>In-Person Cash Claim (Walk-In)</strong>
                    <small>Claim cash personally at ${esc(info.shop.name || "YUS Party Favors")} with a valid government-issued ID and signed acknowledgment.</small>
                  </span>
                </label>
                <label class="rc-method-option">
                  <input type="radio" class="rc-method-radio" name="claim_method" value="online_manual" required>
                  <span class="rc-method-copy">
                    <strong>Online Refund (Manual Transfer)</strong>
                    <small>Coordinate your receiving details or optional QR image in the conversation below. Management sends and verifies transfers manually.</small>
                  </span>
                </label>
              </div>
            </div>
            <div class="rc-claim-foot">
              <p class="rc-error" data-rc-method-error role="alert" hidden></p>
              <div class="rc-method-actions">
                <button type="submit" class="btn btn-primary rc-method-submit" data-rc-method-submit>Confirm Claim Method</button>
              </div>
            </div>
          </form>`;
        panel.querySelector("[data-rc-claim-hide]")?.addEventListener("click", () => toggleClaim());
        const methodForm = panel.querySelector("[data-rc-method-form]");
        methodForm?.addEventListener("submit", async event => {
          event.preventDefault();
          const chosen = methodForm.querySelector('input[name="claim_method"]:checked')?.value || "";
          const errNode = methodForm.querySelector("[data-rc-method-error]");
          const submitBtn = methodForm.querySelector("[data-rc-method-submit]");
          if (!chosen) {
            if (errNode) { errNode.textContent = "Please choose a claim method first."; errNode.hidden = false; }
            return;
          }
          if (errNode) errNode.hidden = true;
          if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Saving…"; }
          try {
            await request(`${base}/claim-method`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ claim_method: chosen })
            });
            await refresh();
            options.onChange?.();
            await toggleClaim({ forceOpen: true });
          } catch (error) {
            if (errNode) { errNode.textContent = error.message; errNode.hidden = false; }
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Confirm Claim Method"; }
          }
        });
        return;
      }

      if (method === "online_manual") {
        const transferBadge = info.transfer_status === "pending_verification" || info.transfer_status === "verified"
          ? `<p class="rc-claim-where"><span class="material-symbols-rounded" aria-hidden="true">verified_user</span>Transfer Reference: <strong>${esc(info.transfer_reference || "Recorded")}</strong> (${esc(info.agreed_channel || "Manual transfer")}) — ${esc(info.state_label)}</p>`
          : info.transfer_status === "failed"
            ? `<p class="rc-error">Previous manual transfer attempt failed verification. Please confirm your receiving details in the conversation below.</p>`
            : "";
        const proofAction = info.has_transfer_proof
          ? `<button type="button" class="btn btn-outline btn-sm" data-rc-proof-img="${esc(`${base}/online-transfer-proof`)}">
               <span class="material-symbols-rounded" aria-hidden="true">receipt_long</span>View Transfer Proof</button>` : "";
        panel.innerHTML = `
          <div class="rc-claim-head">
            <div><h3>Online Refund (Manual Transfer)</h3></div>
            <button type="button" class="rc-claim-close" data-rc-claim-hide>Hide</button>
          </div>
          <div class="rc-claim-body">
            <p class="rc-claim-amount">${esc(peso(info.amount_approved ?? info.amount_requested))}
              <span>Reference: <strong>${esc(info.reference)}</strong>${info.booking_code ? ` · Booking ${esc(info.booking_code)}` : ""}</span></p>
            ${transferBadge}
            <ol>${info.steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>
            ${proofAction}
            <p class="rc-hint">Send your preferred receiving details or QR code in the conversation below. Only YUS Party Favors management can verify and mark the refund completed.</p>
          </div>`;
        panel.querySelector("[data-rc-claim-hide]")?.addEventListener("click", () => toggleClaim());
        panel.querySelector("[data-rc-proof-img]")?.addEventListener("click", ev => {
          openLightbox(ev.currentTarget.dataset.rcProofImg, "Online Transfer Proof", ev.currentTarget);
        });
        return;
      }

      panel.innerHTML = `
        <div class="rc-claim-head">
          <div><h3>How to claim your cash refund</h3></div>
          <button type="button" class="rc-claim-close" data-rc-claim-hide>Hide</button>
        </div>
        <div class="rc-claim-body">
          <p class="rc-claim-amount">${esc(peso(info.amount_approved ?? info.amount_requested))}
            <span>Reference: <strong>${esc(info.reference)}</strong>${info.booking_code ? ` · Booking ${esc(info.booking_code)}` : ""}</span></p>
          <ol>${info.steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>
          ${info.shop.address ? `<p class="rc-claim-where"><span class="material-symbols-rounded" aria-hidden="true">location_on</span>${esc(info.shop.name)} — ${esc(info.shop.address)}</p>` : ""}
          <p class="rc-hint">Viewing this guide does not complete your refund. It is completed only after staff hand over your cash in person.</p>
        </div>`;
      panel.querySelector("[data-rc-claim-hide]")?.addEventListener("click", () => toggleClaim());
    }

    async function toggleClaim({ forceOpen = false } = {}) {
      const panel = q("[data-rc-claim]");
      const button = q("[data-rc-claim-toggle]");
      if (!panel) return;
      if (!forceOpen && !panel.hidden) { panel.hidden = true; button?.setAttribute("aria-expanded", "false"); return; }
      panel.hidden = false;
      button?.setAttribute("aria-expanded", "true");
      panel.innerHTML = `<p class="rc-empty">Loading claiming instructions…</p>`;
      try {
        const info = await request(`${base}/claim-info`);
        if (state.closed) return;
        renderClaimPanelContent(panel, info);
      } catch (error) {
        panel.innerHTML = `<p class="rc-error">${esc(error.message)}</p>`;
      }
    }

    function bubble(message, status) {
      const mine = message.is_mine;
      const failed = status === "failed";
      const attachment = message.attachment ? `
        <button type="button" class="rc-img-btn" data-rc-image="${esc(message.attachment.url)}" data-rc-label="${esc(message.attachment.name)}" aria-label="View image ${esc(message.attachment.name)}">
          <img src="${esc(message.attachment.url)}" alt="Attachment: ${esc(message.attachment.name)}" loading="lazy">
        </button>` : "";
      const footer = status === "sending" ? `<span class="rc-state">Sending…</span>`
        : failed ? `<span class="rc-state is-failed">Not sent</span>
            <button type="button" class="rc-link" data-rc-retry="${esc(message.client_message_id)}">Retry</button>
            <button type="button" class="rc-link" data-rc-discard="${esc(message.client_message_id)}">Discard</button>`
        : `<time datetime="${esc(message.created_at)}">${esc(when(message.created_at))}</time>`;
      return `<article class="rc-msg ${mine ? "is-mine" : "is-theirs"} ${status ? `is-${status}` : ""}">
        <div class="rc-bubble">
          <span class="rc-sender">${esc(mine ? "You" : message.sender_name)}</span>
          ${attachment}
          ${message.text ? `<p class="rc-text">${esc(message.text)}</p>` : ""}
          <div class="rc-meta">${footer}</div>
        </div></article>`;
    }

    function renderThread(forceBottom) {
      const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
      const items = [
        ...state.messages.map(message => bubble(message)),
        ...state.pending.map(item => bubble(item.view, item.status))
      ];
      thread.innerHTML = items.length ? items.join("")
        : `<p class="rc-empty">No messages yet. ${role === "customer" ? "Say hello or share a photo or QR code with the shop." : "The customer has not written yet."}</p>`;
      if (forceBottom || nearBottom) thread.scrollTop = thread.scrollHeight;
    }

    function absorb(messages) {
      let added = false;
      for (const message of messages) {
        if (state.messages.some(item => item.id === message.id)) continue;
        state.messages.push(message);
        state.lastId = Math.max(state.lastId, message.id);
        state.pending = state.pending.filter(item => item.view.client_message_id !== message.client_message_id);
        added = true;
      }
      return added;
    }

    async function refresh({ initial = false } = {}) {
      if (state.polling || state.closed) return;
      state.polling = true;
      try {
        const data = await request(`${base}/messages${initial || !state.lastId ? "" : `?after=${state.lastId}`}`);
        if (state.closed) return;
        const previousKey = state.summary?.state_key;
        const previousMethod = state.summary?.claim_method;
        const previousTransfer = state.summary?.transfer_status;
        state.summary = data.refund;
        const added = absorb(data.messages);
        const stateChanged = previousKey !== data.refund.state_key
          || previousMethod !== data.refund.claim_method
          || previousTransfer !== data.refund.transfer_status;
        if (initial || added || stateChanged) { renderSummary(); renderThread(initial); }
        if (previousKey && stateChanged) options.onChange?.();
        showError("");
      } catch (error) {
        if (initial) thread.innerHTML = `<p class="rc-error" role="alert">${esc(sanitizeError(error, role, "general"))}</p>`;
        else if (error.status === 404 || error.status === 401) showError(sanitizeError(error, role, "general"));
      } finally { state.polling = false; }
    }

    async function transmit(item) {
      item.status = "sending";
      renderThread(true);
      const body = new FormData();
      body.append("client_message_id", item.view.client_message_id);
      if (item.text) body.append("text", item.text);
      if (item.file) body.append("image", item.file, item.file.name);
      try {
        const data = await request(`${base}/messages`, { method: "POST", body });
        if (state.closed) return;
        absorb([data.message]);
        state.pending = state.pending.filter(entry => entry !== item);
        if (item.blob) URL.revokeObjectURL(item.blob);
        renderThread(true);
      } catch (error) {
        item.status = "failed";
        showError(sanitizeError(error, role, item.file ? "attachment" : "message"));
        renderThread(true);
      }
    }

    function send() {
      const text = textEl.value.trim();
      const file = state.file;
      if (!text && !file) { showError("Write a message or attach an image."); return; }
      if (text.length > MAX_TEXT) { showError(`Messages can be at most ${MAX_TEXT} characters.`); return; }
      showError("");
      const blob = file ? URL.createObjectURL(file) : null;
      const item = {
        status: "sending", text, file, blob,
        view: {
          id: 0, client_message_id: uuid(), is_mine: true, sender_name: "You", text,
          attachment: file ? { url: blob, name: file.name, mime: file.type, size: file.size } : null,
          created_at: new Date().toISOString()
        }
      };
      state.pending.push(item);
      textEl.value = ""; textEl.style.height = ""; clearAttachment();
      transmit(item);
    }

    form.addEventListener("submit", event => { event.preventDefault(); send(); });
    textEl.addEventListener("keydown", event => {
      const desktop = root.matchMedia?.("(pointer: fine)").matches;
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && desktop) { event.preventDefault(); send(); }
    });
    textEl.addEventListener("input", () => { textEl.style.height = "auto"; textEl.style.height = `${Math.min(textEl.scrollHeight, 140)}px`; });
    fileEl.addEventListener("change", () => {
      const file = fileEl.files?.[0] || null;
      const problem = validateImage(file);
      if (problem) { showError(problem); clearAttachment(); return; }
      if (!file) return;
      showError("");
      if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
      state.file = file; state.previewUrl = URL.createObjectURL(file);
      q("[data-rc-preview-img]").src = state.previewUrl;
      q("[data-rc-preview-name]").textContent = file.name;
      q("[data-rc-preview-size]").textContent = `${(file.size / 1024).toFixed(file.size > 1024 * 1024 ? 0 : 1)} KB`;
      q("[data-rc-preview]").hidden = false;
    });
    q("[data-rc-preview-remove]").addEventListener("click", () => { clearAttachment(); showError(""); });
    q("[data-rc-preview-img]").addEventListener("click", () => state.previewUrl && openLightbox(state.previewUrl, "Selected attachment", q("[data-rc-preview-img]")));

    thread.addEventListener("click", event => {
      const image = event.target.closest("[data-rc-image]");
      if (image) return openLightbox(image.dataset.rcImage, image.dataset.rcLabel, image);
      const retry = event.target.closest("[data-rc-retry]");
      if (retry) { const item = state.pending.find(entry => entry.view.client_message_id === retry.dataset.rcRetry); if (item) transmit(item); return; }
      const discard = event.target.closest("[data-rc-discard]");
      if (discard) {
        state.pending = state.pending.filter(entry => entry.view.client_message_id !== discard.dataset.rcDiscard);
        showError(""); renderThread();
      }
    });
    thread.addEventListener("error", event => {
      if (event.target.tagName !== "IMG") return;
      event.target.closest(".rc-img-btn")?.replaceWith(Object.assign(doc.createElement("p"), { className: "rc-img-missing", textContent: "Image unavailable" }));
    }, true);

    const onRealtime = () => refresh();
    const onVisible = () => { if (doc.visibilityState === "visible") refresh(); };
    doc.addEventListener("partyshop:realtime", onRealtime);
    doc.addEventListener("visibilitychange", onVisible);
    state.timer = root.setInterval(() => { if (doc.visibilityState === "visible") refresh(); }, POLL_MS);

    q("[data-rc-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => {
      state.closed = true;
      root.clearInterval(state.timer);
      doc.removeEventListener("partyshop:realtime", onRealtime);
      doc.removeEventListener("visibilitychange", onVisible);
      clearAttachment();
      state.pending.forEach(item => item.blob && URL.revokeObjectURL(item.blob));
      dialog.remove();
      opener?.focus?.();
    }, { once: true });

    dialog.showModal();
    refresh({ initial: true }).then(() => { if (options.showClaim) toggleClaim(); else textEl.focus(); });
    return dialog;
  }

  const api = {
    open,
    openRecordTransferDialog,
    openVerifyTransferDialog,
    openFinalizeTransferDialog,
    detectable: { MAX_BYTES, TYPES },
    validateImage,
    sanitizeError
  };
  root.PartyShopRefundChat = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
