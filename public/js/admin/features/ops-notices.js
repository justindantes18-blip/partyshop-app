

function getNotificationPage(notification = {}) {
  const type = normalize(firstValue(notification, ["type", "notification_type", "category", "event"], ""));
  return {
    custom_request: "requests",
    booking: "bookings",
    sales_order: "transactions",
    payment: "transactions",
    refund: "transactions",
    refund_booking: "transactions",
    refund_sales_order: "transactions",
    refund_request: "transactions",
    refund_request_booking: "transactions",
    refund_request_sales_order: "transactions",
    low_stock: "inventory",
    inventory: "inventory",
    account_administration: "account-management"
  }[type] || "";
}

function renderNotificationsDropdown() {
  const dropdown = $("#notifDropdown");
  if (!dropdown) return;
  const notifications = (appState.data.notifications || []).filter((notification) =>
    normalize(firstValue(notification, ["type", "notification_type", "category"], "")) !== "custom_request"
  );
  const unreadCount = notifications.filter((n) => !n.read_at && !n.is_read && n.read !== true).length;
  if (!notifications.length) {
    dropdown.innerHTML = `<div class="notif-dropdown-head"><strong>Notifications</strong></div><div class="notif-empty">No notifications yet.</div>`;
    setText("notifBadge", "0");
    return;
  }
  dropdown.innerHTML = `<div class="notif-dropdown-head"><strong>Notifications</strong><button type="button" class="notif-head-action" data-notif-read-all>Mark all as read</button></div><div class="notif-list">${notifications.map((notification, index) => {
    const title = firstValue(notification, ["title", "subject", "type", "notification_type"], "Notification");
    const message = firstValue(notification, ["message", "body", "description", "content"], "");
    const date = firstValue(notification, ["created_at", "createdAt", "date", "timestamp"], "");
    const unread = !notification.read_at && !notification.is_read && notification.read !== true;
    const page = getNotificationPage(notification);
    const id = firstValue(notification, ["id", "notification_id"], "");
    const refId = firstValue(notification, ["ref_id", "reference_id", "target_id"], "");
    const type = firstValue(notification, ["type", "notification_type", "category"], "");
    return `<article class="notif-item${unread ? " is-unread" : ""}${index === 0 ? " is-latest" : ""}"><span class="notif-unread-dot" aria-hidden="true"></span><button type="button" class="notif-item-copy" data-notif-id="${esc(id)}" data-notif-ref-id="${esc(refId)}" data-notif-type="${esc(type)}" ${page ? `data-notif-page="${esc(page)}"` : ""}><strong>${esc(title)}</strong><small>${esc(message || "View notification details.")}</small><em>${esc(formatDate(date))}${formatTime(date) ? ` - ${esc(formatTime(date))}` : ""}</em></button><span class="notif-actions">${unread ? `<button type="button" data-notif-read="${esc(id)}">Mark as read</button>` : ""}<button type="button" data-notif-delete="${esc(id)}">Delete</button></span></article>`;
  }).join("")}</div>`;
  setText("notifBadge", formatCount(unreadCount));
}

async function markNotificationRead(id) {
  if (!id) return;
  await fetchJson(API.notificationRead(id), { method: "POST" });
  await loadNotifications();
}

async function deleteNotification(id) {
  if (!id) return;
  await fetchJson(API.notificationDelete(id), { method: "DELETE" });
  await loadNotifications();
}

async function markAllNotificationsRead() {
  await fetchJson(API.notificationsReadAll, {
    method: "POST"
  });
  await loadNotifications();
}

function setupNotificationDropdown() {
  const button = $("#notifBtn");
  const dropdown = $("#notifDropdown");
  if (!button || !dropdown) return;

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    renderNotificationsDropdown();
    const isOpen = dropdown.classList.toggle("is-open");
    button.setAttribute("aria-expanded", String(isOpen));
    $("#profileMenu")?.classList.remove("is-open");
    $("#requestShortcutDropdown")?.classList.remove("is-open");
  });

  dropdown.addEventListener("click", async (event) => {
    event.stopPropagation();
    const readAll = event.target.closest("[data-notif-read-all]");
    if (readAll) {
      await markAllNotificationsRead();
      return;
    }
    const read = event.target.closest("[data-notif-read]");
    if (read) {
      await markNotificationRead(read.dataset.notifRead);
      return;
    }
    const del = event.target.closest("[data-notif-delete]");
    if (del) {
      await deleteNotification(del.dataset.notifDelete);
      return;
    }
    const item = event.target.closest("[data-notif-page]");
    if (!item) return;
    await markNotificationRead(item.dataset.notifId);
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
    appState.activeRequestGroup = "";
    const page = item.dataset.notifPage;
    const refId = item.dataset.notifRefId;
    const type = normalize(item.dataset.notifType || "");
    showPage(page);
    if (type === "custom_request" && refId) {
      await loadRequests();
      await viewRequestDetails(refId);
    } else if (type === "booking" && refId) {
      await loadBookings();
      await openBookingReviewModal(refId);
    } else if (type === "sales_order" && refId) {
      await loadTransactions();
      openTransactionRecord(refId, "sales-order");
    } else if (type.startsWith("refund") || page === "transactions") {
      await loadTransactions();
      const refundTabBtn = document.querySelector('[data-transaction-tab="refunds"]');
      if (refundTabBtn && type.startsWith("refund")) refundTabBtn.click();
      if (type.startsWith("refund_request") && refId && typeof openAdminRefundRequest === "function") {
        await openAdminRefundRequest(refId);
      }
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest("#notifBtn, #notifDropdown")) return;
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
  });
}

async function loadNotifications() {
  const data = await fetchFirstAvailable([API.notifications], []);
  const notifications = asArray(data?.notifications || data).filter((notification) =>
    normalize(firstValue(notification, ["type", "notification_type", "category"], "")) !== "custom_request"
  );
  appState.data.notifications = notifications;
  const unread = notifications.filter((n) => !n.read_at && !n.is_read).length;
  setText("notifBadge", formatCount(unread));
  renderNotificationsDropdown();
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const scheduleBackofficeNotificationRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!appState.adminUser) return;
        await loadNotifications();
      },
      180
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (type.startsWith("notification.")) {
      scheduleBackofficeNotificationRealtimeRefresh();
    }
  });

  document.addEventListener(
    "partyshop:realtime-resync",
    scheduleBackofficeNotificationRealtimeRefresh
  );
}
