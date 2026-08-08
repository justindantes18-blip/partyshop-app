// Operational custom-request desk
// Classic script: consumes the shared appState and central operational helpers.

function requestIsUnseen(request) {
  return (
    Number(firstValue(request, ["is_admin_unread"], 0)) === 1 ||
    !firstValue(request, ["admin_viewed_at"], "")
  );
}

function unseenRequests() {
  return appState.data.requests.filter((request) => {
    const status = normalize(firstValue(request, ["status"], ""));
    return ["pending", "new", "reviewed"].includes(status) && requestIsUnseen(request);
  });
}

async function markRequestViewed(id) {
  if (!id) return;

  try {
    await fetchJson(API.requestViewed(id), {
      method: "PATCH"
    });

    appState.data.requests = appState.data.requests.map((request) => {
      const requestId = String(firstValue(request, ["id", "custom_request_id"], ""));
      if (requestId !== String(id)) return request;

      return {
        ...request,
        admin_viewed_at: new Date().toISOString(),
        is_admin_unread: 0
      };
    });

    renderRequestShortcutDropdown();
    renderRequests();
  } catch (error) {
    console.warn("Unable to mark custom request as viewed:", error.message);
  }
}

function pendingRequests() {
  return appState.data.requests.filter((r) => ["pending", "new"].includes(normalize(firstValue(r, ["status"], ""))));
}

function renderRequestShortcutDropdown() {
  const dropdown = $("#requestShortcutDropdown");
  if (!dropdown) return;

  const requests = pendingRequests().slice(0, 8);

  dropdown.innerHTML = `
    <div class="notif-dropdown-head">
      <strong>Custom Requests</strong>
      <span class="notif-head-note">Open one request at a time</span>
    </div>

    <div class="notif-list">
      ${
        requests.length
          ? requests.map((r) => {
              const id = firstValue(r, ["id", "custom_request_id"], "");
              const unseen = requestIsUnseen(r);

              return `
                <button type="button" class="request-shortcut-item${unseen ? " is-unseen" : ""}" data-request-open="${esc(id)}">
                  <span class="request-shortcut-top">
                    <strong>${esc(firstValue(r, ["request_code", "id"], `REQ-${id}`))}</strong>
                    ${unseen ? `<b class="unseen-chip">New</b>` : ""}
                  </span>
                  <small>${esc(firstValue(r, ["customer_name", "customer"], "Customer"))} - ${esc(firstValue(r, ["event_type", "request_type"], "Custom Event"))}</small>
                  <span>${esc(firstValue(r, ["message", "requested_items", "item_name"], "No details provided."))}</span>
                  <em>${esc(formatDate(firstValue(r, ["created_at", "requested_at", "date"], "")))}</em>
                  ${badge(firstValue(r, ["status"], "pending"))}
                </button>
              `;
            }).join("")
          : `<div class="notif-empty">No pending custom requests.</div>`
      }
    </div>
  `;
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

  const id = item.dataset.requestOpen;

  dropdown.classList.remove("is-open");
  button.setAttribute("aria-expanded", "false");

  await markRequestViewed(id);
  showPage("requests");
  highlightRequestRow(id);
  await viewRequestDetails(id);
});

  document.addEventListener("click", (event) => {
    if (event.target.closest("#requestShortcutBtn, #requestShortcutDropdown")) return;
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
  });
}

async function loadRequests() {
  const data = await fetchFirstAvailable([API.requests], []);
  appState.data.requests = asArray(data);
  renderRequests();
  renderRequestShortcutDropdown();
  return appState.data.requests;
}

function renderRequests() {
  const requests = appState.data.requests;
  populateSelect("requestStatusFilter", requests.map((r) => firstValue(r, ["status"])), "All Statuses");
  populateSelect("requestEventFilter", [...new Set([...requests.map((r) => firstValue(r, ["request_type", "event_type"])), "Host / Emcee Request", "Clown / Magician Request", "Sound Operator Request", "Light Operator Request"])], "All Event Types");
  const budgetSelect = $("#requestBudgetFilter");
  if (budgetSelect && budgetSelect.options.length <= 1) {
    budgetSelect.innerHTML = `<option value="">All Budgets</option><option value="0-5000">Under ₱5,000</option><option value="5000-15000">₱5,000 - ₱15,000</option><option value="15000-50000">₱15,000 - ₱50,000</option><option value="50000+">₱50,000+</option>`;
  }

  setText("requestTotal", formatCount(requests.length));
  setText("requestPending", formatCount(requests.filter((r) => ["pending", "new", "reviewed"].includes(normalize(firstValue(r, ["status"], "")))).length));
  setText("requestQuoted", formatCount(requests.filter((r) => normalize(firstValue(r, ["status"], "")) === "quoted").length));
  setText("requestApproved", formatCount(requests.filter((r) => ["approved", "completed"].includes(normalize(firstValue(r, ["status"], "")))).length));
  setText("requestBadge", formatCount(unseenRequests().length));
  const query = $("#requestSearch")?.value || "";
  const statusSelect = $("#requestStatusFilter");
  if (appState.activeRequestGroup === "pending" && statusSelect && Array.from(statusSelect.options).some((option) => option.value === "pending")) {
    statusSelect.value = "pending";
  }
  const statusFilter = appState.activeRequestGroup === "pending" ? "" : (statusSelect?.value || "");
  const eventFilter = $("#requestEventFilter")?.value || "";
  const budgetFilter = $("#requestBudgetFilter")?.value || "";
  const dateRange = parseBookingDateRange($("#requestDateFilter")?.value || "");
  const filtered = requests.filter((r) => {
    const requestStatus = normalize(firstValue(r, ["status"], ""));
    if (appState.activeRequestGroup === "pending" && !["pending", "new", "reviewed"].includes(requestStatus)) return false;
    if (!filterValueMatches(firstValue(r, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(r, ["request_type", "event_type"]), eventFilter)) return false;
    if (dateRange) {
      const d = toDate(firstValue(r, ["event_date", "requested_date", "created_at", "requested_at", "date"]));
      if (!d || d < dateRange.start || d > dateRange.end) return false;
    }
    const budget = Number(firstValue(r, ["budget", "estimated_budget", "amount"], 0));
    if (budgetFilter === "0-5000" && budget >= 5000) return false;
    if (budgetFilter === "5000-15000" && (budget < 5000 || budget > 15000)) return false;
    if (budgetFilter === "15000-50000" && (budget < 15000 || budget > 50000)) return false;
    if (budgetFilter === "50000+" && budget < 50000) return false;
    return textMatches(r, query, ["request_code", "id", "customer_name", "phone", "contact", "contact_number", "email", "event_type", "request_type", "requested_items", "requested_services", "requirements", "notes", "message", "item_name", "status"]);
  });

  const body = $("#requestsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((r) => `<tr data-request-row="${esc(firstValue(r, ["id", "custom_request_id"], ""))}">
    <td class="code">${esc(firstValue(r, ["request_code", "id", "custom_request_id"], "—"))}</td>
    <td>${esc(firstValue(r, ["customer_name", "customer", "name"], "Customer"))}<br><small>${esc(firstValue(r, ["phone", "contact_number"], ""))}</small></td>
    <td>${esc(firstValue(r, ["event_type", "request_type"], "Custom Event"))}</td>
    <td>${esc(firstValue(r, ["requested_items", "requested_services", "message", "item_name"], "—"))}</td>
    <td>${esc(formatDate(firstValue(r, ["created_at", "requested_at", "date"])))}</td>
    <td>${formatPeso(firstValue(r, ["budget", "estimated_budget", "amount"], 0))}</td>
    <td>${badge(firstValue(r, ["status"], "pending"))}</td>
    <td><span class="priority ${statusClass(firstValue(r, ["priority"], "medium"))}">${esc(firstValue(r, ["priority"], "Medium"))}</span></td>
    <td>${requestActionMenu(r)}</td>
  </tr>`).join("") : emptyRow(9, "custom requests", requests.length ? "filtered" : "empty");
}

function requestActionMenu(request) {
  const id = firstValue(request, ["id", "custom_request_id"], "");
  const status = normalize(firstValue(request, ["status"], "pending"));
  const actions = [`<button type="button" data-request-action="view" data-request-id="${esc(id)}">View Details</button>`];
  if (["pending", "new"].includes(status)) {
    actions.push(`<button type="button" data-request-action="reviewed" data-request-id="${esc(id)}">Mark as Reviewed</button>`);
    actions.push(`<button type="button" data-request-action="approved" data-request-id="${esc(id)}">Approve</button>`);
    actions.push(`<button type="button" data-request-action="rejected" data-request-id="${esc(id)}">Reject</button>`);
  } else if (status === "reviewed") {
    actions.push(`<button type="button" data-request-action="approved" data-request-id="${esc(id)}">Approve</button>`);
    actions.push(`<button type="button" data-request-action="rejected" data-request-id="${esc(id)}">Reject</button>`);
  } else if (status === "approved") {
    actions.push(`<button type="button" data-request-action="completed" data-request-id="${esc(id)}">Mark as Completed</button>`);
  }
  return `<div class="action-menu-wrap"><button class="row-menu" type="button" data-request-menu="${esc(id)}" aria-label="Request actions"><span class="material-symbols-rounded">more_vert</span></button><div class="action-menu">${actions.join("")}</div></div>`;
}

async function updateRequestStatus(id, status) {
  await fetchJson(API.requestStatus(id), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  showToast(`Request marked as ${status}.`);
  await Promise.allSettled([loadRequests(), loadDashboard()]);
}

async function viewRequestDetails(id) {
   await markRequestViewed(id);

  const request = await fetchFirstAvailable([API.requestDetails(id)], null);
  if (!request) return showToast("Unable to load request details.", "error");
  openManagementModal("Custom Request Details", "Review customer request details and current status.", detailGrid([
    ["Request ID", firstValue(request, ["request_code", "id"], id)],
    ["Customer", firstValue(request, ["customer_name"], "Customer")],
    ["Requested Item", firstValue(request, ["item_name"], "—")],
    ["Message", firstValue(request, ["message"], "—")],
    ["Status", "", badge(firstValue(request, ["status"], "pending"))],
    ["Created", formatDate(firstValue(request, ["created_at"], ""))]
  ]));
}

function setupRequestActions() {
  document.addEventListener("click", async (event) => {
    const menuButton = event.target.closest("[data-request-menu]");
    if (menuButton) {
      event.stopPropagation();
      const wrap = menuButton.closest(".action-menu-wrap");
      document.querySelectorAll(".action-menu-wrap.is-open").forEach((el) => { if (el !== wrap) el.classList.remove("is-open"); });
      wrap?.classList.toggle("is-open");
      return;
    }
    const actionButton = event.target.closest("[data-request-action]");
    if (actionButton) {
      event.stopPropagation();
      actionButton.closest(".action-menu-wrap")?.classList.remove("is-open");
      const id = actionButton.dataset.requestId;
      const action = actionButton.dataset.requestAction;
      if (action === "view") await viewRequestDetails(id);
      else await updateRequestStatus(id, action);
      return;
    }
    if (!event.target.closest(".action-menu-wrap")) {
      document.querySelectorAll(".action-menu-wrap.is-open").forEach((el) => el.classList.remove("is-open"));
    }
  });
}

function highlightRequestRow(id) {
  setTimeout(() => {
    const row = document.querySelector(`[data-request-row="${CSS.escape(String(id))}"]`);
    row?.classList.add("is-highlighted");
    row?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, 80);
}
