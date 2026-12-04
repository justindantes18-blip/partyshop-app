

const ADMIN_EVENT_TYPE_OPTIONS = Object.freeze([
  "Birthday",
  "Wedding",
  "Debut",
  "Christening / Baptism",
  "Corporate",
  "Graduation",
  "Anniversary",
  "Kids Party",
  "Others"
]);


function $(selector, root = document) {
  return root.querySelector(selector);
}

function $all(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function showToast(message, type = "info") {
  const host = $("#toastHost");
  if (!host) return;
  const normalizedType = ["success", "error", "warning", "info"].includes(String(type).toLowerCase()) ? String(type).toLowerCase() : "info";
  const text = String(message ?? "");
  const signature = `${normalizedType}:${text}`;
  if ([...host.children].some(toast => toast.dataset.signature === signature)) return;
  const toast = document.createElement("div");
  toast.className = `toast ${normalizedType} is-entering`;
  toast.dataset.signature = signature;
  toast.tabIndex = 0;
  toast.setAttribute("role", normalizedType === "warning" || normalizedType === "error" ? "alert" : "status");
  toast.setAttribute("aria-live", normalizedType === "warning" || normalizedType === "error" ? "assertive" : "polite");
  const icon = document.createElement("span");
  icon.className = "toast-icon material-symbols-rounded";
  icon.textContent = { success: "check_circle", error: "error", warning: "warning", info: "info" }[normalizedType];
  const content = document.createElement("div");
  content.className = "toast-content";
  const title = document.createElement("strong");
  title.textContent = {
  success: "Success",
  error: "Error",
  warning: "Please check",
  info: "Notice"
  }[normalizedType];
  const body = document.createElement("span");
  body.className = "toast-text";
  body.textContent = text;
  content.append(title, body);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";
  const progress = document.createElement("span");
  progress.className = "toast-progress";
  toast.append(icon, content, close, progress);
  host.appendChild(toast);
  requestAnimationFrame(() => toast.classList.remove("is-entering"));
  while (host.children.length > 4) host.firstElementChild?.remove();
  const duration = normalizedType === "warning" || normalizedType === "error" ? 6000 : 4500;
  let remaining = duration;
  let startedAt = Date.now();
  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (timer) clearTimeout(timer);
    toast.classList.add("is-leaving");
    toast.addEventListener("animationend", () => toast.remove(), { once: true });
    setTimeout(() => toast.remove(), 350);
  };
  const pause = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
    progress.classList.add("is-paused");
  };
  const resume = () => {
    if (dismissed || timer) return;
    startedAt = Date.now();
    progress.classList.remove("is-paused");
    timer = setTimeout(dismiss, remaining);
  };
  close.addEventListener("click", dismiss);
  toast.addEventListener("mouseenter", pause);
  toast.addEventListener("mouseleave", resume);
  toast.addEventListener("focusin", pause);
  toast.addEventListener("focusout", event => { if (!toast.contains(event.relatedTarget)) resume(); });
  resume();
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function syncAdminModalScrollLock() {
  const hasOpenModal = Boolean(document.querySelector(".admin-modal.is-open, .customer-drawer.is-open"));
  document.body.classList.toggle("modal-open", hasOpenModal);
}

let confirmActionHandler = null;
let confirmActionPending = false;
let confirmTriggerElement = null;
let confirmOriginalActionText = "Delete";

function openConfirmModal({ title = "Confirm Action", message = "Are you sure?", actionText = "Delete", onConfirm = null }) {
  if (confirmActionPending) return;
  confirmTriggerElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  confirmOriginalActionText = actionText;
  $("#confirmModalTitle").textContent = title;
  $("#confirmModalMessage").textContent = message;
  const errorBox = $("#confirmModalError");
  if (errorBox) {
  errorBox.textContent = "";
  errorBox.hidden = true; }

  $("#confirmModalAction").textContent = actionText;
  confirmActionHandler = onConfirm;
  $("#confirmModalAction").disabled = false;
  $("#confirmModal")?.classList.add("is-open");
  $("#confirmModal")?.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => $("#confirmModalAction")?.focus());
  syncAdminModalScrollLock();
}

function closeConfirmModal() {
  if (confirmActionPending) return;
  $("#confirmModal")?.classList.remove("is-open");
  $("#confirmModal")?.setAttribute("aria-hidden", "true");
  confirmActionHandler = null;
  confirmActionPending = false;
  const errorBox =
  $("#confirmModalError");

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }
  const actionButton = $("#confirmModalAction");
  if (actionButton) { actionButton.disabled = false; actionButton.textContent = confirmOriginalActionText; }
  const trigger = confirmTriggerElement;
  confirmTriggerElement = null;
  if (trigger && document.contains(trigger)) trigger.focus();
  syncAdminModalScrollLock();
}

function findById(list, id) {
  return asArray(list).find(item => String(firstValue(item, ["id", "service_id", "item_id", "package_id"], "")) === String(id));
}

function detailGrid(rows) {
  return `<div class="management-detail-grid">${rows.map(([label, value]) => `<div><small>${esc(label)}</small><strong>${value || "—"}</strong></div>`).join("")}</div>`;
}

function imagePreview(src, empty = "No image selected.") {
  return src
    ? `<div class="management-image-preview"><img src="${esc(src)}" alt=""></div>`
    : `<p class="muted-text">${esc(empty)}</p>`;
}

function debounce(callback, delay = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

function syncAdminRequiredFields(root = document) {
  root.querySelectorAll("[required]").forEach(input => {
    input.setAttribute("aria-required", "true");
    const label = input.closest("label");
    if (!label) return;
    let labelText = label.querySelector(".field-label-text, .field-label") || [...label.children].find(element => element.tagName === "SPAN" && !element.classList.contains("sr-only") && !element.classList.contains("material-symbols-rounded"));
    if (labelText) {
      labelText.classList.add("field-label-text");
    } else {
      const textNode = [...label.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.nodeValue.trim());
      if (textNode) {
        labelText = document.createElement("span");
        labelText.className = "field-label-text";
        labelText.textContent = textNode.nodeValue.trim();
        textNode.replaceWith(labelText);
      }
    }
    const target = labelText || label;
    const existingMarker = target.querySelector(".required-marker, .required-mark");
    if (existingMarker) return;
    const markerHtml = `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>`;
    if (labelText) {
      labelText.insertAdjacentHTML("beforeend", markerHtml);
      return;
    }
    const firstControl = label.querySelector("input, select, textarea");
    const previousText = firstControl && [...label.childNodes].reverse().find(node => node.nodeType === Node.TEXT_NODE && node.nodeValue.trim());
    if (previousText) {
      const labelSpan = document.createElement("span");
      labelSpan.className = "field-label-text";
      labelSpan.textContent = previousText.nodeValue.trim();
      previousText.replaceWith(labelSpan);
      labelSpan.insertAdjacentHTML("beforeend", markerHtml);
    } else {
      label.insertAdjacentHTML("beforeend", markerHtml);
    }
  });
}
