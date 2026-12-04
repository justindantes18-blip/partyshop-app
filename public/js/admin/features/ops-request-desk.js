


const CUSTOM_REQUEST_STATUSES = Object.freeze([
  "pending",
  "reviewed",
  "approved",
  "declined"
]);

const CUSTOM_REQUEST_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif";
let adminCustomRequestMessagePromise = null;
let adminCustomRequestActiveId = "";
let adminCustomRequestLoadSequence = 0;
let adminCustomRequestPreviewUrl = "";

function requestIsUnseen(request) {
  return Number(firstValue(request, ["is_admin_unread"], 0)) === 1 || !firstValue(request, ["admin_viewed_at"], "");
}

function unseenRequests() {
  return appState.data.requests.filter(requestIsUnseen);
}

function customRequestStatusLabel(status = "") {
  const normalized = normalize(status || "pending");
  return normalized === "reviewed" ? "In Review" : normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function customRequestCustomerDisplayName(request = {}) {
  const customerId = String(firstValue(request, ["customer_id", "user_id"], ""));
  const canonicalCustomer = customerId
    ? appState.data.customers.find((customer) => String(firstValue(customer, ["id", "customer_id", "user_id"], "")) === customerId)
    : null;
  return firstValue(
    canonicalCustomer || {},
    ["name", "full_name", "customer_name"],
    firstValue(request, ["customer_name", "customer", "name"], "Customer")
  );
}

function customRequestDate(value) {
  return PartyShopBusinessTime.parseInstant(value);
}

function customRequestDateKey(value) {
  return PartyShopBusinessTime.dateKey(value);
}

function customRequestDateLabel(value) {
  return PartyShopBusinessTime.formatDateSeparator(value);
}

function customRequestShortTime(value) {
  return PartyShopBusinessTime.formatShortTime(value);
}

function customRequestActivityTime(request = {}) {
  const date = customRequestDate(
    firstValue(
      request,
      ["last_message_at", "created_at"],
      ""
    )
  );

  const timestamp = date?.getTime?.();

  return Number.isFinite(timestamp)
    ? timestamp
    : 0;
}

function sortCustomRequestsByLatestActivity(
  requests = []
) {
  return [...asArray(requests)].sort(
    (left, right) => {
      const activityDifference =
        customRequestActivityTime(right) -
        customRequestActivityTime(left);

      if (activityDifference) {
        return activityDifference;
      }

      return (
        Number(
          firstValue(
            right,
            ["id", "custom_request_id"],
            0
          )
        ) -
        Number(
          firstValue(
            left,
            ["id", "custom_request_id"],
            0
          )
        )
      );
    }
  );
}

function safeCustomRequestUploadUrl(value) {
  try {
    const url = new URL(String(value || ""), window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/uploads/")) return "";
    return `${url.pathname}${url.search}`;
  } catch (error) {
    return "";
  }
}

function clearAdminCustomRequestAttachment() {
  if (adminCustomRequestPreviewUrl) URL.revokeObjectURL(adminCustomRequestPreviewUrl);
  adminCustomRequestPreviewUrl = "";
  const input = $("#adminCustomRequestImage");
  if (input) input.value = "";
  const preview = $("#adminCustomRequestAttachmentPreview");
  if (preview) {
    preview.hidden = true;
    preview.innerHTML = "";
  }
}

function previewAdminCustomRequestAttachment(input) {
  const file = input?.files?.[0];
  if (adminCustomRequestPreviewUrl) URL.revokeObjectURL(adminCustomRequestPreviewUrl);
  adminCustomRequestPreviewUrl = "";
  if (!file) {
    const emptyPreview = $("#adminCustomRequestAttachmentPreview");
    if (emptyPreview) {
      emptyPreview.hidden = true;
      emptyPreview.innerHTML = "";
    }
    return;
  }
  adminCustomRequestPreviewUrl = URL.createObjectURL(file);
  const preview = $("#adminCustomRequestAttachmentPreview");
  if (!preview) return;
  preview.hidden = false;
  preview.innerHTML = `<img src="${esc(adminCustomRequestPreviewUrl)}" alt="Selected image preview"><span><strong>${esc(file.name || "Selected image")}</strong><small>Ready to send</small></span><button type="button" class="icon-button" data-request-attachment-remove aria-label="Remove selected image"><span class="material-symbols-rounded">close</span></button>`;
}

async function markRequestViewed(id) {
  if (!id) return;
  try {
    await fetchJson(API.requestViewed(id), { method: "PATCH" });
    appState.data.requests = appState.data.requests.map((request) => {
      const requestId = String(firstValue(request, ["id", "custom_request_id"], ""));
      return requestId === String(id) ? { ...request, admin_viewed_at: new Date().toISOString(), is_admin_unread: 0 } : request;
    });
    renderRequestShortcutDropdown();
    renderRequests();
  } catch (error) {
    console.warn("Unable to mark custom request as viewed:", error.message);
  }
}

function renderRequestShortcutDropdown() {
  const dropdown = $("#requestShortcutDropdown");
  if (!dropdown) return;
  const requests = unseenRequests().slice(0, 8);
  dropdown.innerHTML = `<div class="notif-dropdown-head"><strong>Custom Requests</strong><span class="notif-head-note">Open one request at a time</span></div><div class="notif-list">${requests.length ? requests.map((request) => {
    const id = firstValue(request, ["id", "custom_request_id"], "");
    const unseen = requestIsUnseen(request);
    return `<button type="button" class="request-shortcut-item${unseen ? " is-unseen" : ""}" data-request-open="${esc(id)}"><span class="request-shortcut-top"><strong>CR-${esc(id)}</strong>${unseen ? `<b class="unseen-chip">New</b>` : ""}</span><small>${esc(customRequestCustomerDisplayName(request))} - ${esc(firstValue(request, ["event_type", "request_type"], "Custom Event"))}</small><span>${esc(firstValue(request, ["last_message", "message"], "No details provided."))}</span><em>${esc(PartyShopBusinessTime.formatDateTime(firstValue(request, ["last_message_at", "created_at"], "")))}</em>${badge(firstValue(request, ["status"], "pending"))}</button>`;
  }).join("") : `<div class="notif-empty">No unread Custom Request activity.</div>`}</div>`;
}

function renderRequestGlobalIndicator() {
  setText("requestBadge", formatCount(unseenRequests().length));
  renderRequestShortcutDropdown();
}

function setupRequestShortcutDropdown() {
  const button = $("#requestShortcutBtn");
  const dropdown = $("#requestShortcutDropdown");
  if (!button || !dropdown) return;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    renderRequestShortcutDropdown();
    const isOpen = dropdown.classList.toggle("is-open");
    button.setAttribute("aria-expanded", String(isOpen));
    $("#notifDropdown")?.classList.remove("is-open");
    $("#profileMenu")?.classList.remove("is-open");
  });
  dropdown.addEventListener("click", async (event) => {
    event.stopPropagation();
    const item = event.target.closest("[data-request-open]");
    if (!item) return;
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
    showPage("requests");
    await viewRequestDetails(item.dataset.requestOpen);
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("#requestShortcutBtn, #requestShortcutDropdown")) return;
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
  });
}

async function loadRequests() {
  const [data, customerData] = await Promise.all([
    fetchFirstAvailable([API.requests], []),
    appState.data.customers.length
      ? Promise.resolve(appState.data.customers)
      : fetchFirstAvailable([API.customers], [])
  ]);
  if (!appState.data.customers.length) appState.data.customers = asArray(customerData);
  appState.data.requests =
    sortCustomRequestsByLatestActivity(
      data
    );
  if (!appState.loadErrors[API.requests]) {
    globalThis.BackofficeRealtimeInvalidation?.clear("requests");
  }
  renderRequests();
  renderRequestGlobalIndicator();
  return appState.data.requests;
}

async function refreshRequestGlobalIndicator() {
  const data = await fetchFirstAvailable([API.requests], []);
  if (!appState.loadErrors[API.requests]) {
    appState.data.requests =
      sortCustomRequestsByLatestActivity(
        data
      );
  }
  renderRequestGlobalIndicator();
  return appState.data.requests;
}

function filteredCustomRequests() {
  const requests = appState.data.requests;
  const query = $("#requestSearch")?.value || "";
  const statusSelect = $("#requestStatusFilter");
  if (appState.activeRequestGroup === "pending" && statusSelect && Array.from(statusSelect.options).some((option) => option.value === "pending")) statusSelect.value = "pending";
  const statusFilter = appState.activeRequestGroup === "pending" ? "" : (statusSelect?.value || "");
  const eventFilter = $("#requestEventFilter")?.value || "";
  const budgetFilter = $("#requestBudgetFilter")?.value || "";
  const dateRange = parseBookingDateRange($("#requestDateFilter")?.value || "");
  return requests.filter((request) => {
    const status = normalize(firstValue(request, ["status"], ""));
    if (appState.activeRequestGroup === "pending" && !["pending", "reviewed"].includes(status)) return false;
    if (!filterValueMatches(firstValue(request, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(request, ["request_type", "event_type"]), eventFilter)) return false;
    if (dateRange) {
      const date = toDate(firstValue(request, ["event_date", "created_at", "date"]));
      if (!date || date < dateRange.start || date > dateRange.end) return false;
    }
    const budget = Number(firstValue(request, ["budget", "estimated_budget", "amount"], 0));
    if (budgetFilter === "0-5000" && budget >= 5000) return false;
    if (budgetFilter === "5000-15000" && (budget < 5000 || budget > 15000)) return false;
    if (budgetFilter === "15000-50000" && (budget < 15000 || budget > 50000)) return false;
    if (budgetFilter === "50000+" && budget < 50000) return false;
    return textMatches(
      { ...request, canonical_customer_name: customRequestCustomerDisplayName(request) },
      query,
      ["request_code", "id", "customer_name", "canonical_customer_name", "phone", "email", "event_type", "request_type", "message", "item_name", "status"]
    );
  });
}

function renderRequests() {
  const requests = appState.data.requests;
  populateSelect("requestStatusFilter", requests.map((request) => firstValue(request, ["status"])), "All Statuses");
  populateSelect("requestEventFilter", [...new Set([...requests.map((request) => firstValue(request, ["request_type", "event_type"])), "Host / Emcee Request", "Clown / Magician Request", "Sound Operator Request", "Light Operator Request"])], "All Event Types");
  const budgetSelect = $("#requestBudgetFilter");
  if (budgetSelect && budgetSelect.options.length <= 1) budgetSelect.innerHTML = `<option value="">All Budgets</option><option value="0-5000">Under ₱5,000</option><option value="5000-15000">₱5,000 - ₱15,000</option><option value="15000-50000">₱15,000 - ₱50,000</option><option value="50000+">₱50,000+</option>`;
  setText("requestTotal", formatCount(requests.length));
  setText("requestPending", formatCount(requests.filter((request) => normalize(firstValue(request, ["status"], "")) === "pending").length));
  setText("requestQuoted", formatCount(requests.filter((request) => normalize(firstValue(request, ["status"], "")) === "reviewed").length));
  setText("requestApproved", formatCount(requests.filter((request) => normalize(firstValue(request, ["status"], "")) === "approved").length));
  setText("requestBadge", formatCount(unseenRequests().length));
  const filtered = filteredCustomRequests();
  setText("requestInboxCount", formatCount(filtered.length));
  const list = $("#requestsBody");
  if (!list) return;
  list.innerHTML = filtered.length ? filtered.map((request) => {
    const id = firstValue(request, ["id", "custom_request_id"], "");
    const customer = customRequestCustomerDisplayName(request);
    const item = firstValue(request, ["item_name", "request_type", "event_type"], "Custom Request");
    const lastMessage = firstValue(request, ["last_message", "message"], request.reference_image ? "Sent an image" : "Open conversation");
    const latest = firstValue(request, ["last_message_at", "created_at"], "");
    const unseen = requestIsUnseen(request);
    const status = firstValue(request, ["status"], "pending");
    return `<button type="button" class="custom-request-inbox-item${String(id) === String(adminCustomRequestActiveId) ? " is-active" : ""}${unseen ? " is-unseen" : ""}" data-request-open-exact="${esc(id)}" data-request-row="${esc(id)}"><span class="custom-request-inbox-item__top"><strong>${esc(customer)}</strong><time>${esc(customRequestShortTime(latest))}</time></span><span class="custom-request-inbox-item__meta">${esc(item)} · CR-${esc(id)}</span><span class="custom-request-inbox-item__preview">${esc(lastMessage)}</span><span class="custom-request-inbox-item__bottom"><em class="status ${esc(statusClass(status))}">${esc(customRequestStatusLabel(status))}</em>${unseen ? `<i aria-label="New customer activity"></i>` : ""}</span></button>`;
  }).join("") : `<div class="custom-request-inbox__empty"><span class="material-symbols-rounded">inbox</span><strong>No matching requests</strong><p>Try changing the current filters.</p></div>`;
}

async function updateRequestStatus(id, status) {
  const normalizedStatus = normalize(status);
  if (!CUSTOM_REQUEST_STATUSES.includes(normalizedStatus)) throw new Error("Unsupported request status.");
  const data = await fetchJson(API.requestStatus(id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: normalizedStatus }) });
  showToast(data.unchanged ? "Request status is already up to date." : `Request marked as ${customRequestStatusLabel(normalizedStatus)}.`);
  invalidateAdminDashboardRealtime();
  await loadRequests();
  return data;
}

function customRequestDetailRows(request = {}) {
  return [
    ["Request ID", `CR-${firstValue(request, ["id", "custom_request_id"], "")}`],
    ["Customer", customRequestCustomerDisplayName(request)],
    ["Requested Item / Service", firstValue(request, ["item_name"], "")],
    ["Description", firstValue(request, ["message"], "")],
    ["Request Type", firstValue(request, ["request_type"], "")],
    ["Event Type", firstValue(request, ["event_type"], "")],
    ["Event Date", firstValue(request, ["event_date"], "") ? formatDate(firstValue(request, ["event_date"], "")) : ""],
    ["Booking Reference", firstValue(request, ["booking_code"], "") || (firstValue(request, ["booking_id"], "") ? `#${firstValue(request, ["booking_id"], "")}` : "")],
    ["Order Reference", firstValue(request, ["order_code"], "") || (firstValue(request, ["sales_order_id"], "") ? `#${firstValue(request, ["sales_order_id"], "")}` : "")],
    ["Service Reference", firstValue(request, ["service_id"], "") ? `#${firstValue(request, ["service_id"], "")}` : ""],
    ["Status", customRequestStatusLabel(firstValue(request, ["status"], "pending"))],
    ["Staff Reply", firstValue(request, ["staff_reply"], "")],
    ["Created", firstValue(request, ["created_at"], "") ? `${PartyShopBusinessTime.formatDate(firstValue(request, ["created_at"], ""))} ${customRequestShortTime(firstValue(request, ["created_at"], ""))}` : ""],
    ["Reviewed By", firstValue(request, ["reviewed_by"], "")],
    ["Reviewed", firstValue(request, ["reviewed_at"], "") ? `${PartyShopBusinessTime.formatDate(firstValue(request, ["reviewed_at"], ""))} ${customRequestShortTime(firstValue(request, ["reviewed_at"], ""))}` : ""]
  ].filter(([, value]) => String(value || "").trim());
}

function renderCustomRequestImage(value, alt) {
  const src = safeCustomRequestUploadUrl(value);
  if (!src) return "";
  return `<button type="button" class="custom-request-message-image" data-request-image-open="${esc(src)}" aria-label="Open ${esc(alt)}"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy"></button>`;
}

function renderCustomRequestConversation(messages = [], request = {}) {
  if (!messages.length && (request.message || request.reference_image)) messages = [{ sender_role: "customer", message: request.message || "", image: request.reference_image || "", created_at: request.created_at || "" }];
  if (!messages.length) return `<p class="custom-request-conversation-empty">No messages yet.</p>`;
  let previousDate = "";
  return messages.map((message) => {
    const role = normalize(message.sender_role) === "customer" ? "customer" : "staff";
    const created = firstValue(message, ["created_at"], "");
    const key = customRequestDateKey(created);
    const separator = key && key !== previousDate ? `<div class="custom-request-date-separator"><span>${esc(customRequestDateLabel(created))}</span></div>` : "";
    previousDate = key || previousDate;
    const customerLabel = role === "customer" ? `<strong class="custom-request-message__sender">${esc(customRequestCustomerDisplayName(request))}</strong>` : "";
    return `${separator}<article class="custom-request-message custom-request-message--${role}">${customerLabel}${message.message ? `<p>${esc(message.message)}</p>` : ""}${renderCustomRequestImage(message.image, role === "customer" ? "customer attachment" : "sent attachment")}<time>${esc(customRequestShortTime(created))}</time></article>`;
  }).join("");
}

function renderCustomRequestWorkspace(request = {}, messages = []) {
  const id = firstValue(request, ["id", "custom_request_id"], "");
  const status = normalize(firstValue(request, ["status"], "pending"));
  const customer = customRequestCustomerDisplayName(request);
  const item = firstValue(request, ["item_name", "request_type", "event_type"], "Custom Request");
  const firstName = String(customer).trim().split(/\s+/)[0] || "Customer";
  const details = customRequestDetailRows(request);
  const referenceImage = safeCustomRequestUploadUrl(request.reference_image);
  return `
  <div
    class="custom-request-workspace"
    data-active-request-id="${esc(id)}"
  >
    <header class="custom-request-workspace__header">
      <div class="custom-request-workspace__identity">
        <h3>${esc(customer)}</h3>

        <p>
          ${esc(item)} · Custom Request CR-${esc(id)}
        </p>
      </div>

      <div class="custom-request-header-actions">
        <div class="custom-request-status-control">
          <label
            class="sr-only"
            for="adminCustomRequestStatus"
          >
            Request status
          </label>

          <select
            id="adminCustomRequestStatus"
            data-saved-status="${esc(status)}"
          >
            ${CUSTOM_REQUEST_STATUSES.map(
              (value) => `
                <option
                  value="${value}"
                  ${value === status ? "selected" : ""}
                >
                  ${esc(customRequestStatusLabel(value))}
                </option>
              `
            ).join("")}
          </select>

          <button
            type="button"
            class="btn-secondary custom-request-status-confirm"
            data-request-status-update="${esc(id)}"
            hidden
          >
            Update
          </button>
        </div>

        <button
          type="button"
          class="icon-button custom-request-info-button"
          data-request-info-toggle
          aria-controls="adminCustomRequestInfo"
          aria-expanded="false"
          aria-label="View request details"
        >
          <span class="material-symbols-rounded">
            info
          </span>
        </button>
      </div>
    </header>

    <div class="custom-request-conversation">
      <div
        class="custom-request-conversation__messages"
        id="adminCustomRequestMessages"
      >
        ${renderCustomRequestConversation(messages, request)}
      </div>

      <div
        id="adminCustomRequestAttachmentPreview"
        class="custom-request-attachment-preview"
        hidden
      ></div>

      <div class="custom-request-composer">
        <label
          class="custom-request-attach-button"
          title="Attach image"
        >
          <span class="material-symbols-rounded">
            image
          </span>

          <span class="sr-only">
            Attach image
          </span>

          <input
            type="file"
            id="adminCustomRequestImage"
            accept="${CUSTOM_REQUEST_IMAGE_ACCEPT}"
            hidden
          >
        </label>

        <textarea
          id="adminCustomRequestMessage"
          rows="1"
          maxlength="2000"
          placeholder="Message ${esc(firstName)}..."
          aria-label="Message ${esc(customer)}"
        ></textarea>

        <button
          type="button"
          class="custom-request-send-button"
          data-request-message-send="${esc(id)}"
          aria-label="Send message"
        >
          <span class="material-symbols-rounded">
            send
          </span>
        </button>

        <div
          id="adminCustomRequestMessageError"
          class="custom-request-message-error"
          role="alert"
          aria-live="assertive"
          hidden
        ></div>
      </div>
    </div>

    <aside
      class="custom-request-info-drawer"
      id="adminCustomRequestInfo"
      aria-hidden="true"
      aria-label="Request information"
    >
      <div class="custom-request-info-drawer__head">
        <div>
          <span class="eyebrow">
            Request Information
          </span>

          <h4>
            CR-${esc(id)}
          </h4>
        </div>

        <button
          type="button"
          class="icon-button"
          data-request-info-close
          aria-label="Close request information"
        >
          <span class="material-symbols-rounded">
            close
          </span>
        </button>
      </div>

      <div class="custom-request-info-drawer__body">
        ${details.map(
          ([label, value]) => `
            <div>
              <small>${esc(label)}</small>
              <strong>${esc(value)}</strong>
            </div>
          `
        ).join("")}

        ${
          referenceImage
            ? `
              <section>
                <small>Reference Image</small>

                ${renderCustomRequestImage(
                  referenceImage,
                  "request reference image"
                )}
              </section>
            `
            : ""
        }
      </div>
    </aside>
  </div>
`;
}

function setAdminCustomRequestInfo(open) {
  const drawer = $("#adminCustomRequestInfo");
  const button = document.querySelector("[data-request-info-toggle]");
  if (!drawer) return;
  drawer.classList.toggle("is-open", open);
  drawer.setAttribute("aria-hidden", String(!open));
  button?.setAttribute("aria-expanded", String(open));
  if (open) drawer.querySelector("[data-request-info-close]")?.focus();
  else button?.focus();
}

function scrollAdminCustomRequestHistoryToBottom(root = document) {
  const history = root.querySelector?.(".custom-request-conversation__messages");
  if (!history) return;
  const scrollHistory = () => {
    history.scrollTop = history.scrollHeight;
  };
  requestAnimationFrame(scrollHistory);
  history.querySelectorAll("img").forEach((image) => {
    if (!image.complete) image.addEventListener("load", scrollHistory, { once: true });
  });
}

function adminCustomRequestScrollState(history) {
  if (!history) return null;
  return {
    nearBottom:
      history.scrollHeight - history.clientHeight - history.scrollTop <= 96,
    scrollTop: history.scrollTop
  };
}

function restoreAdminCustomRequestHistoryScroll(history, state = null) {
  if (!history) return;
  if (!state || state.nearBottom) {
    scrollAdminCustomRequestHistoryToBottom(history.parentElement || document);
    return;
  }

  const restore = () => {
    history.scrollTop = state.scrollTop;
  };
  requestAnimationFrame(restore);
  history.querySelectorAll("img").forEach((image) => {
    if (!image.complete) image.addEventListener("load", restore, { once: true });
  });
}

async function refreshActiveAdminCustomRequest(id) {
  if (!id || String(adminCustomRequestActiveId) !== String(id)) return;
  const messagesElement = $("#adminCustomRequestMessages");
  if (!messagesElement) return;
  const scrollState = adminCustomRequestScrollState(messagesElement);

  await markRequestViewed(id).catch(() => {});
  const [request, messages] = await Promise.all([
    fetchFirstAvailable([API.requestDetails(id)], null),
    fetchFirstAvailable([API.requestMessages(id)], [])
  ]);
  if (!request || String(adminCustomRequestActiveId) !== String(id)) return;

  const listIndex = appState.data.requests.findIndex(item =>
    String(firstValue(item, ["id", "custom_request_id"], "")) === String(id)
  );
  if (listIndex >= 0) {
    appState.data.requests[listIndex] = {
      ...appState.data.requests[listIndex],
      ...request,
      is_admin_unread: 0
    };

    appState.data.requests =
      sortCustomRequestsByLatestActivity(
        appState.data.requests
      );
  }

  messagesElement.innerHTML = renderCustomRequestConversation(asArray(messages), request);
  restoreAdminCustomRequestHistoryScroll(messagesElement, scrollState);

  const statusSelect = $("#adminCustomRequestStatus");
  if (statusSelect) {
    const oldSavedStatus = statusSelect.dataset.savedStatus || "";
    const hadUnsavedSelection = statusSelect.value !== oldSavedStatus;
    const authoritativeStatus = normalize(firstValue(request, ["status"], "pending"));
    statusSelect.dataset.savedStatus = authoritativeStatus;
    if (!hadUnsavedSelection) statusSelect.value = authoritativeStatus;
    const statusButton = document.querySelector("[data-request-status-update]");
    if (statusButton) {
      statusButton.hidden = statusSelect.value === authoritativeStatus;
    }
  }

  const identity = document.querySelector(
    "#customRequestActivePane .custom-request-workspace__identity"
  );
  if (identity) {
    const customer = customRequestCustomerDisplayName(request);
    const item = firstValue(request, ["item_name", "request_type", "event_type"], "Custom Request");
    identity.innerHTML = `<h3>${esc(customer)}</h3><p>${esc(item)} · Custom Request CR-${esc(id)}</p>`;
  }

  const infoBody = $("#adminCustomRequestInfo .custom-request-info-drawer__body");
  if (infoBody) {
    const referenceImage = safeCustomRequestUploadUrl(request.reference_image);
    infoBody.innerHTML = `${customRequestDetailRows(request).map(
      ([label, value]) => `<div><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`
    ).join("")}${referenceImage ? `<section><small>Reference Image</small>${renderCustomRequestImage(referenceImage, "request reference image")}</section>` : ""}`;
  }

  renderRequests();
  renderRequestShortcutDropdown();
}

async function viewRequestDetails(id) {
  const pane = $("#customRequestActivePane");
  if (!pane || !id) return;
  clearAdminCustomRequestAttachment();
  adminCustomRequestActiveId = String(id);
  const sequence = ++adminCustomRequestLoadSequence;
  renderRequests();
  pane.innerHTML = `<div class="custom-request-workspace-placeholder"><span class="material-symbols-rounded">progress_activity</span><strong>Loading conversation...</strong></div>`;
  await markRequestViewed(id);
  const [request, messages] = await Promise.all([fetchFirstAvailable([API.requestDetails(id)], null), fetchFirstAvailable([API.requestMessages(id)], [])]);
  if (sequence !== adminCustomRequestLoadSequence) return;
  if (!request) {
    pane.innerHTML = `<div class="custom-request-workspace-placeholder"><span class="material-symbols-rounded">error</span><strong>Unable to load request details.</strong></div>`;
    return showToast("Unable to load request details.", "error");
  }
  pane.innerHTML = renderCustomRequestWorkspace(request, asArray(messages));
  scrollAdminCustomRequestHistoryToBottom(pane);
  renderRequests();
}

function setAdminCustomRequestMessageError(
  message = ""
) {
  const errorBox =
    $("#adminCustomRequestMessageError");

  if (!errorBox) return;

  const text =
    String(message || "").trim();

  errorBox.textContent = text;
  errorBox.hidden = !text;
}

document.addEventListener("input", (event) => {
  if (
    event.target?.id ===
    "adminCustomRequestMessage"
  ) {
    setAdminCustomRequestMessageError("");
  }
});

async function sendAdminCustomRequestMessage(id) {
  if (adminCustomRequestMessagePromise) return adminCustomRequestMessagePromise;

  const input =
    $("#adminCustomRequestMessage");

  const imageInput =
    $("#adminCustomRequestImage");

  const message =
    String(input?.value || "").trim();

  const image =
    imageInput?.files?.[0] || null;

  if (!message && !image) {
    setAdminCustomRequestMessageError(
      "Type a message or attach an image before sending."
    );

    input?.focus();
    return;
  }

  setAdminCustomRequestMessageError("");

  const button =
    document.querySelector(
      `[data-request-message-send="${CSS.escape(String(id))}"]`
    );

  if (button) {
    button.disabled = true;
  }

  const body = new FormData();

  body.append("message", message);

  if (image) {
    body.append("image", image);
  }

  adminCustomRequestMessagePromise =
    (async () => {
      try {

        try {
          await fetchJson(
            API.requestMessages(id),
            {
              method: "POST",
              body
            }
          );
        } catch (error) {
          console.error(
            "Send Custom Request message failed:",
            error
          );

          setAdminCustomRequestMessageError(
            error?.message ||
            "Unable to send message. Please try again."
          );

          return;
        }


        if (input) {
          input.value = "";
        }

        clearAdminCustomRequestAttachment();

        setAdminCustomRequestMessageError("");


        try {
          await loadRequests();
          await refreshActiveAdminCustomRequest(
            id
          );
        } catch (refreshError) {
          console.error(
            "Refresh Custom Request after send failed:",
            refreshError
          );
        }
      } finally {
        adminCustomRequestMessagePromise = null;

        if (
          button &&
          document.contains(button)
        ) {
          button.disabled = false;
        }
      }
    })();

  return adminCustomRequestMessagePromise;
}

function openAdminCustomRequestImage(value) {
  const src = safeCustomRequestUploadUrl(value);
  if (!src) return showToast("This image is unavailable.", "error");
  $("#adminCustomRequestImageViewer")?.remove();
  const viewer = document.createElement("div");
  viewer.id = "adminCustomRequestImageViewer";
  viewer.className = "custom-request-image-viewer";
  viewer.setAttribute("role", "dialog");
  viewer.setAttribute("aria-modal", "true");
  viewer.setAttribute("aria-label", "Attachment preview");
  viewer.innerHTML = `<div class="custom-request-image-viewer__box"><header><strong>Image Attachment</strong><button type="button" class="icon-button" data-request-image-close aria-label="Close image viewer"><span class="material-symbols-rounded">close</span></button></header><img src="${esc(src)}" alt="Custom request attachment"></div>`;
  document.body.appendChild(viewer);
  viewer.querySelector("[data-request-image-close]")?.focus();
}

function closeAdminCustomRequestImage() {
  $("#adminCustomRequestImageViewer")?.remove();
}

function setupRequestActions() {
  document.addEventListener("change", (event) => {
    if (event.target.matches("#adminCustomRequestImage")) previewAdminCustomRequestAttachment(event.target);
    if (event.target.matches("#adminCustomRequestStatus")) {
      const button = document.querySelector("[data-request-status-update]");
      if (button) button.hidden = event.target.value === event.target.dataset.savedStatus;
    }
  });
  document.addEventListener("click", async (event) => {
    const exactButton = event.target.closest("[data-request-open-exact]");
    if (exactButton) return viewRequestDetails(exactButton.dataset.requestOpenExact);
    const messageButton = event.target.closest("[data-request-message-send]");
    if (messageButton) return sendAdminCustomRequestMessage(messageButton.dataset.requestMessageSend);
    if (event.target.closest("[data-request-attachment-remove]")) return clearAdminCustomRequestAttachment();
    if (event.target.closest("[data-request-info-toggle]")) return setAdminCustomRequestInfo(true);
    if (event.target.closest("[data-request-info-close]")) return setAdminCustomRequestInfo(false);
    const imageButton = event.target.closest("[data-request-image-open]");
    if (imageButton) return openAdminCustomRequestImage(imageButton.dataset.requestImageOpen);
    if (event.target.closest("[data-request-image-close]") || event.target.id === "adminCustomRequestImageViewer") return closeAdminCustomRequestImage();
    const statusButton = event.target.closest("[data-request-status-update]");
    if (statusButton) {
      const id = statusButton.dataset.requestStatusUpdate;
      const status = $("#adminCustomRequestStatus")?.value || "";
      statusButton.disabled = true;
      try {
        await updateRequestStatus(id, status);
        await viewRequestDetails(id);
      } finally {
        if (document.contains(statusButton)) statusButton.disabled = false;
      }
    }
  });
  document.addEventListener("keydown", (event) => {
    if (
      event.target?.id === "adminCustomRequestMessage" &&
      PartyShopMessageComposer.shouldSendOnEnter(event)
    ) {
      event.preventDefault();
      const requestId = event.target.closest("[data-active-request-id]")?.dataset.activeRequestId || adminCustomRequestActiveId;
      void sendAdminCustomRequestMessage(requestId);
      return;
    }
    if (event.key !== "Escape") return;
    if ($("#adminCustomRequestImageViewer")) {
      event.preventDefault();
      closeAdminCustomRequestImage();
    } else if ($("#adminCustomRequestInfo")?.classList.contains("is-open")) {
      event.preventDefault();
      setAdminCustomRequestInfo(false);
    }
  });
}

function highlightRequestRow(id) {
  setTimeout(() => document.querySelector(`[data-request-row="${CSS.escape(String(id))}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80);
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const pendingAdminCustomRequestIds = new Set();
  let adminCustomRequestResyncRequested = false;

  const scheduleAdminCustomRequestRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        const activeId = String(adminCustomRequestActiveId || "");
        const refreshActive = Boolean(
          appState.currentPage === "requests" &&
          activeId &&
          (adminCustomRequestResyncRequested || pendingAdminCustomRequestIds.has(activeId))
        );
        pendingAdminCustomRequestIds.clear();
        adminCustomRequestResyncRequested = false;

        if (appState.currentPage === "requests") {
          await loadRequests();
        } else {
          await refreshRequestGlobalIndicator();
        }
        if (refreshActive) await refreshActiveAdminCustomRequest(activeId);
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (!type.startsWith("custom_request.")) return;
    const requestId = Number(event.detail?.payload?.requestId || 0);
    if (requestId) pendingAdminCustomRequestIds.add(String(requestId));
    globalThis.BackofficeRealtimeInvalidation?.mark("requests");
    scheduleAdminCustomRequestRealtimeRefresh();
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    adminCustomRequestResyncRequested = true;
    globalThis.BackofficeRealtimeInvalidation?.mark("requests");
    scheduleAdminCustomRequestRealtimeRefresh();
  });
}
