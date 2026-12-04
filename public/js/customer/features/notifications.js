let notificationCache = {
  customer: []
};

let customerNotificationLoadPromise = null;
let customerNotificationLoadOwnerId = 0;
let customerNotificationCacheOwnerId = 0;
let customerNotificationLoadVersion = 0;
let customerNotificationsLoadedAt = 0;
let customerNotificationMutationPromise = null;
let customerNotificationMutationKey = "";
const CUSTOMER_NOTIFICATION_CACHE_MAX_AGE_MS = 15 * 1000;

function isGeneralCustomerNotification(notification = {}) {
  return String(notification.type || "").trim().toLowerCase() !== "custom_request";
}

function invalidateCustomerNotificationState() {
  customerNotificationLoadVersion += 1;
  customerNotificationLoadPromise = null;
  customerNotificationLoadOwnerId = 0;
  customerNotificationCacheOwnerId = 0;
  customerNotificationsLoadedAt = 0;
  customerNotificationMutationPromise = null;
  customerNotificationMutationKey = "";
  if (typeof notificationCache !== "undefined") notificationCache.customer = [];
}

async function fetchNotifications({ forceRefresh = false } = {}) {
  const customer = getLoggedInCustomer();
  const ownerId = Number(customer?.id || 0);

  if (
    !ownerId ||
    !customerProtectedRequestsEnabled ||
    customerUnauthorizedHandled
  ) {
    notificationCache.customer = [];
    return notificationCache.customer;
  }

  const cacheIsFresh =
    customerNotificationCacheOwnerId === ownerId &&
    customerNotificationsLoadedAt > 0 &&
    Date.now() - customerNotificationsLoadedAt <
      CUSTOMER_NOTIFICATION_CACHE_MAX_AGE_MS;

  if (!forceRefresh && cacheIsFresh) {
    return notificationCache.customer;
  }

  if (
    customerNotificationLoadPromise &&
    customerNotificationLoadOwnerId === ownerId
  ) {
    return customerNotificationLoadPromise;
  }

  if (
    customerNotificationLoadPromise &&
    customerNotificationLoadOwnerId !== ownerId
  ) {
    customerNotificationLoadVersion += 1;
    customerNotificationLoadPromise = null;
    customerNotificationLoadOwnerId = 0;
  }

  const requestVersion = customerNotificationLoadVersion;

  const requestPromise = (async () => {
    try {
      const response = await fetch(
        "/api/notifications",
        { credentials: "same-origin" }
      );

      const data = await response.json().catch(() => []);

      if (!response.ok) {
        if (handleCustomerUnauthorizedResponse(response)) {
          return [];
        }

        console.error(
          "Customer notifications could not be loaded."
        );

        return customerNotificationCacheOwnerId === ownerId
          ? notificationCache.customer
          : [];
      }

      const activeOwnerId =
        Number(getLoggedInCustomer()?.id || 0);

      if (
        activeOwnerId !== ownerId ||
        requestVersion !== customerNotificationLoadVersion ||
        customerUnauthorizedHandled
      ) {
        return [];
      }

      notificationCache.customer = Array.isArray(data)
        ? data.filter(isGeneralCustomerNotification)
        : [];

      customerNotificationCacheOwnerId = ownerId;
      customerNotificationsLoadedAt = Date.now();

      return notificationCache.customer;
    } catch (error) {
      console.error(
        "Customer notification fetch error:",
        error
      );

      return customerNotificationCacheOwnerId === ownerId
        ? notificationCache.customer
        : [];
    } finally {
      if (
        customerNotificationLoadPromise === requestPromise
      ) {
        customerNotificationLoadPromise = null;
        customerNotificationLoadOwnerId = 0;
      }
    }
  })();

  customerNotificationLoadPromise = requestPromise;
  customerNotificationLoadOwnerId = ownerId;

  return requestPromise;
}


function updateNotificationBadge(notifications = []) {
  const badge =
    document.getElementById("notif-badge-c");

  if (!badge) return;

  const unread = notifications.filter(
    notification => !notification.is_read
  ).length;

  badge.hidden = !unread;
  badge.textContent = unread;
}

function renderNotificationDropdown(notifications = []) {
  const el = document.getElementById("notif-c");
  if (!el) return;

  const unread = notifications.filter(notification => !notification.is_read).length;
  const items = notifications.slice(0, 7).map(n => {
    const title = String(n.title || "Notification").trim();
    const message = String(n.message || "").trim();
    return `
      <button
        type="button"
        class="notif-item${n.is_read ? "" : " notif-unread"}"
        data-csp-click="openNotification" data-csp-arg-0="${Number(n.id)}" data-csp-arg-0-kind="string" data-csp-arg-1="${Number(n.ref_id || 0)}" data-csp-arg-1-kind="string" data-csp-arg-2="${escHtml(String(n.type || ''))}" data-csp-arg-2-kind="string"
      >
        ${n.is_read ? "" : `<span class="notif-item-dot" aria-hidden="true"></span>`}
        <span class="notif-item-main">
          <strong class="notif-item-title">${escHtml(title)}</strong>
          ${message && message !== title ? `<span class="notif-item-message">${escHtml(message)}</span>` : ""}
          <span class="notif-item-time">${escHtml(CustomerUiUtils.formatTimestamp(n.created_at))}</span>
        </span>
      </button>
    `;
  }).join("");

  el.innerHTML = `
    <div class="notif-header">
      <div>
        <strong>Notifications</strong>
        <span>${unread ? `${unread} unread` : "All caught up"}</span>
      </div>
      ${unread ? `<button
        type="button"
        class="btn btn-ghost btn-sm"
        data-csp-click="markAllNotifRead" data-csp-stop-propagation="true"
      >
        Mark all as read
      </button>` : ""}
    </div>
    <div class="notif-list customer-inner-scroll">
      ${items || `
        <div class="notif-empty">
          <span class="material-symbols-rounded">notifications_off</span>
          <strong>All caught up</strong>
          <p>New booking and payment updates will appear here.</p>
        </div>
      `}
    </div>
  `;
}

function renderCustomerNotificationDropdown(notifications = []) {
  renderNotificationDropdown(notifications);
}


function updateCustomerNotificationBadge(notifications = []) {
  updateNotificationBadge(notifications);
}

async function refreshCustomerNotificationUI({ forceRefresh = false } = {}) {
  const ownerId = Number(getLoggedInCustomer()?.id || 0);
  const ownerVersion = customerNotificationLoadVersion;
  if (!ownerId) return [];

  const notifications =
  await fetchNotifications({ forceRefresh });
  if (
    Number(getLoggedInCustomer()?.id || 0) !== ownerId
    || customerNotificationLoadVersion !== ownerVersion
    || customerUnauthorizedHandled
  ) {
    return [];
  }
  renderCustomerNotificationDropdown(notifications);
  updateCustomerNotificationBadge(notifications);
  return notifications;
}

async function updateNotifBadges() {
  if (!getLoggedInCustomer()) return;

  const customerNotifs =
    await fetchNotifications();

  updateCustomerNotificationBadge(
    customerNotifs || []
  );
}

async function renderNotifDropdowns() {
  if (!getLoggedInCustomer()) return;

  const notifications =
    await fetchNotifications();

  renderCustomerNotificationDropdown(
    notifications || []
  );
}

function runCustomerNotificationMutation(actionKey, action) {
  if (customerNotificationMutationPromise) {
    return customerNotificationMutationKey === actionKey
      ? customerNotificationMutationPromise
      : Promise.resolve(false);
  }

  let mutationPromise;
  mutationPromise = (async () => {
    try {
      return await action();
    } finally {
      if (customerNotificationMutationPromise === mutationPromise) {
        customerNotificationMutationPromise = null;
        customerNotificationMutationKey = "";
      }
    }
  })();
  customerNotificationMutationPromise = mutationPromise;
  customerNotificationMutationKey = actionKey;
  return mutationPromise;
}

async function markNotifRead(id) {
  if (
    !customerProtectedRequestsEnabled ||
    customerUnauthorizedHandled
  ) {
    return false;
  }

  return runCustomerNotificationMutation(
    `read:${Number(id)}`,
    async () => {
      try {
        const res = await fetch(
          `/api/notifications/${encodeURIComponent(id)}/read`,
          {
            method: "POST"
          }
        );

        if (!res.ok) {
          if (handleCustomerUnauthorizedResponse(res)) {
            return false;
          }

          console.error(
            "Customer notification could not be marked as read."
          );

          return false;
        }

        customerNotificationsLoadedAt = 0;

        return refreshCustomerNotificationUI({
          forceRefresh: true
        });
      } catch (err) {
        console.error(
          "Customer notification read error:",
          err
        );

        return false;
      }
    }
  );
}

async function markAllNotifRead() {
  if (
    !customerProtectedRequestsEnabled ||
    customerUnauthorizedHandled
  ) {
    return false;
  }

  return runCustomerNotificationMutation(
    "read-all",
    async () => {
      try {
        const res = await fetch(
          "/api/notifications/read-all",
          {
            method: "POST",
            credentials: "same-origin"
          }
        );

        if (!res.ok) {
          if (handleCustomerUnauthorizedResponse(res)) {
            return false;
          }

          console.error(
            "Customer notifications could not be marked as read."
          );

          return false;
        }

        customerNotificationsLoadedAt = 0;

        return refreshCustomerNotificationUI({
          forceRefresh: true
        });
      } catch (err) {
        console.error(
          "Customer notification read-all error:",
          err
        );

        return false;
      }
    }
  );
}

async function openNotification(
  id,
  refId,
  notifType = ""
) {
  await markNotifRead(id);

  if (
    !getLoggedInCustomer() ||
    customerUnauthorizedHandled
  ) {
    return;
  }

  closeAllDrops();

  const type =
    String(notifType || "").toLowerCase();

  if (type === "custom_request") {
    openCustomRequestPanel(refId);
    return;
  }

  if (type === "sales_order") {
    openCustomerSalesOrderNotification(refId);
    return;
  }

  if (type === "booking") {
    openCustomerBookingNotification(refId);
    return;
  }

  if (
    type === "refund" ||
    type === "refund_booking"
  ) {
    openCustomerRefundRequests('booking', refId);
    return;
  }

  if (type === "refund_sales_order") {
    openCustomerRefundRequests('sales_order', refId);
    return;
  }

  if (type === "refund_request_booking") {
    openCustomerRefundRequests("booking", null, refId);
    return;
  }

  if (type === "refund_request_sales_order") {
    openCustomerRefundRequests("sales_order", null, refId);
    return;
  }

  if (type === "refund_request") {
    openCustomerRefundRequests(null, null, refId);
    return;
  }

  custNav("bookings");
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const scheduleCustomerNotificationRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!getLoggedInCustomer() || customerUnauthorizedHandled) return;
        customerNotificationsLoadedAt = 0;
        await refreshCustomerNotificationUI({ forceRefresh: true });
      },
      180
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (type.startsWith("notification.")) {
      scheduleCustomerNotificationRealtimeRefresh();
    }
  });

  document.addEventListener(
    "partyshop:realtime-resync",
    scheduleCustomerNotificationRealtimeRefresh
  );
}
