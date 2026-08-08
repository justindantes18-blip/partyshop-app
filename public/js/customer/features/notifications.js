function addActivity(icon,text){
  const acts=DB.activity();
  acts.unshift({icon,text,time:'Just now'});
  if(acts.length>20)acts.pop();
  DB.set('activity',acts);
}

let notificationCache = {
  admin: [],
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

async function fetchNotifications(role, { forceRefresh = false } = {}){
  if (role === "customer") {
    const customer = getLoggedInCustomer();
    const ownerId = Number(customer?.id || 0);
    if (!ownerId || !customerProtectedRequestsEnabled || customerUnauthorizedHandled) {
      notificationCache.customer = [];
      return notificationCache.customer;
    }

    const cacheIsFresh = customerNotificationCacheOwnerId === ownerId
      && customerNotificationsLoadedAt > 0
      && Date.now() - customerNotificationsLoadedAt < CUSTOMER_NOTIFICATION_CACHE_MAX_AGE_MS;
    if (!forceRefresh && cacheIsFresh) return notificationCache.customer;

    if (customerNotificationLoadPromise && customerNotificationLoadOwnerId === ownerId) {
      return customerNotificationLoadPromise;
    }

    if (customerNotificationLoadPromise && customerNotificationLoadOwnerId !== ownerId) {
      customerNotificationLoadVersion += 1;
      customerNotificationLoadPromise = null;
      customerNotificationLoadOwnerId = 0;
    }

    const requestVersion = customerNotificationLoadVersion;
    const requestPromise = (async () => {
      try {
        const response = await fetch("/api/notifications", { credentials: "same-origin" });
        const data = await response.json().catch(() => []);

        if (!response.ok) {
          if (handleCustomerUnauthorizedResponse(response)) return [];
          console.error("Customer notifications could not be loaded.");
          return customerNotificationCacheOwnerId === ownerId ? notificationCache.customer : [];
        }

        const activeOwnerId = Number(getLoggedInCustomer()?.id || 0);
        if (
          activeOwnerId !== ownerId
          || requestVersion !== customerNotificationLoadVersion
          || customerUnauthorizedHandled
        ) {
          return [];
        }

        notificationCache.customer = Array.isArray(data) ? data : [];
        customerNotificationCacheOwnerId = ownerId;
        customerNotificationsLoadedAt = Date.now();
        return notificationCache.customer;
      } catch (error) {
        console.error("Customer notification fetch error:", error);
        return customerNotificationCacheOwnerId === ownerId ? notificationCache.customer : [];
      } finally {
        if (customerNotificationLoadPromise === requestPromise) {
          customerNotificationLoadPromise = null;
          customerNotificationLoadOwnerId = 0;
        }
      }
    })();

    customerNotificationLoadPromise = requestPromise;
    customerNotificationLoadOwnerId = ownerId;
    return requestPromise;
  }

  if (role === "admin" && currentUser !== "admin") return notificationCache.admin;
  try {
    const url = "/api/notifications";
    const res = await fetch(url);
    const data = await res.json();

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return [];
      console.error("Failed to load notifications:", data);
      return [];
    }

    notificationCache[role] = data;
    return data;
  } catch (err) {
    console.error("Notification fetch error:", err);
    return [];
  }
}

function formatNotifTime(createdAt){
  if (!createdAt) return "Just now";
  const d = new Date(String(createdAt).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "Recently";
  return new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(d);
}


function updateNotificationBadge(role, notifications = []) {
  const key = role === "admin" ? "a" : "c";
  const badge = document.getElementById(`notif-badge-${key}`);
  if (!badge) return;
  const unread = notifications.filter(notification => !notification.is_read).length;
  badge.style.display = unread ? "block" : "none";
  badge.textContent = unread;
}

function renderNotificationDropdown(role, notifications = []) {
  const key = role === "admin" ? "a" : "c";
  const el = document.getElementById(`notif-${key}`);
  if (!el) return;

  const unread = notifications.filter(notification => !notification.is_read).length;
  const items = notifications.slice(0, 7).map(n => {
    const title = String(n.title || "Notification").trim();
    const message = String(n.message || "").trim();
    return `
      <button
        type="button"
        class="notif-item${n.is_read ? "" : " notif-unread"}"
        onclick='openNotification(${Number(n.id)}, "${role}", ${Number(n.ref_id || 0)}, ${JSON.stringify(String(n.type || ""))})'
      >
        ${n.is_read ? "" : `<span class="notif-item-dot" aria-hidden="true"></span>`}
        <span class="notif-item-main">
          <strong class="notif-item-title">${escHtml(title)}</strong>
          ${message && message !== title ? `<span class="notif-item-message">${escHtml(message)}</span>` : ""}
          <span class="notif-item-time">${escHtml(formatNotifTime(n.created_at))}</span>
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
        onclick="event.stopPropagation(); markAllNotifRead('${role}')"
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
  renderNotificationDropdown("customer", notifications);
}

function updateCustomerNotificationBadge(notifications = []) {
  updateNotificationBadge("customer", notifications);
}

async function refreshCustomerNotificationUI({ forceRefresh = false } = {}) {
  const ownerId = Number(getLoggedInCustomer()?.id || 0);
  const ownerVersion = customerNotificationLoadVersion;
  if (!ownerId) return [];

  const notifications = await fetchNotifications("customer", { forceRefresh });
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

async function updateNotifBadges(){
  const adminNotifs = currentUser === "admin" ? await fetchNotifications("admin") : notificationCache.admin;
  const customerNotifs = currentUser === "customer" ? await fetchNotifications("customer") : notificationCache.customer;
  updateNotificationBadge("admin", adminNotifs || []);
  updateCustomerNotificationBadge(customerNotifs || []);
}

async function renderNotifDropdowns() {
  for (const role of ["admin", "customer"]) {
    const notifications = await fetchNotifications(role);
    renderNotificationDropdown(role, notifications || []);
  }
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

async function markNotifRead(id, role){
  if (role === "customer" && (!customerProtectedRequestsEnabled || customerUnauthorizedHandled)) return false;

  if (role === "customer") {
    return runCustomerNotificationMutation(`read:${Number(id)}`, async () => {
      try {
        const res = await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
          method: "POST"
        });

        if (!res.ok) {
          if (handleCustomerUnauthorizedResponse(res)) return false;
          console.error("Customer notification could not be marked as read.");
          return false;
        }

        customerNotificationsLoadedAt = 0;
        return refreshCustomerNotificationUI({ forceRefresh: true });
      } catch (err) {
        console.error("Customer notification read error:", err);
        return false;
      }
    });
  }

  try {
    const res = await fetch(`/api/notifications/${id}/read`, {
      method: "POST"
    });

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return false;
      const data = await res.json();
      console.error("Failed to mark notification read:", data);
      return false;
    }

    await renderNotifDropdowns();
    await updateNotifBadges();
    return true;
  } catch (err) {
    console.error("markNotifRead error:", err);
    return false;
  }
}

async function markAllNotifRead(role) {
  if (role === "customer" && (!customerProtectedRequestsEnabled || customerUnauthorizedHandled)) return;

  if (role === "customer") {
    return runCustomerNotificationMutation("read-all", async () => {
      try {
        const res = await fetch("/api/notifications/read-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role })
        });

        if (!res.ok) {
          if (handleCustomerUnauthorizedResponse(res)) return false;
          console.error("Customer notifications could not be marked as read.");
          return false;
        }

        customerNotificationsLoadedAt = 0;
        return refreshCustomerNotificationUI({ forceRefresh: true });
      } catch (err) {
        console.error("Customer notification read-all error:", err);
        return false;
      }
    });
  }

  try {
    const payload = { role };

    const res = await fetch("/api/notifications/read-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return;
      const data = await res.json();
      console.error("Failed to mark all notifications read:", data);
      return;
    }

    await renderNotifDropdowns();
    await updateNotifBadges();
  } catch (err) {
    console.error("markAllNotifRead error:", err);
  }
}

async function openNotification(id, role, refId, notifType = "") {
  await markNotifRead(id, role);
  if (role === "customer" && (!getLoggedInCustomer() || customerUnauthorizedHandled)) return;
  closeAllDrops();

  const type = String(notifType || "").toLowerCase();

  if (role === "admin") {
    if (type === "sales_order") {
      adminNav("sales");

      setTimeout(() => {
        if (refId && typeof openSalesOrderReceipt === "function") {
          openSalesOrderReceipt(refId);
        }
      }, 500);

      return;
    }

    adminNav("bookings");

    setTimeout(async () => {
      if (!adminBookingState.bookings?.length) {
        await loadAdminBookings();
      }

      const notifs = await fetchNotifications(role);
      const notif = notifs.find(n => Number(n.id) === Number(id));

      let bookingSearch = "";

      const bookingCodeFromTitle =
        String(notif?.title || "").match(/BK-\d{4}-\d+/i)?.[0] || "";

      if (bookingCodeFromTitle) {
        bookingSearch = bookingCodeFromTitle;
      } else if (refId) {
        const matchedBooking = (adminBookingState.bookings || []).find(
          b =>
            Number(b.id) === Number(refId) ||
            Number(b.booking_id) === Number(refId)
        );

        bookingSearch = matchedBooking?.booking_code || String(refId);
      }

      const search = document.getElementById("bk-search");
      if (search) search.value = bookingSearch;

      adminBookingState.selectedDate = "";
      adminBookingState.selectedMonth = "";

      filterBookings(bookingSearch);
    }, 120);

    return;
  }

  if (role === "customer") {
    if (type === "sales_order") {
      custNav("orders");

      setTimeout(() => {
        if (refId && typeof openCustomerSalesReceipt === "function") {
          openCustomerSalesReceipt(refId);
        }
      }, 500);

      return;
    }

    custNav("bookings");

    setTimeout(() => {
      if (typeof loadCustomerBookingsPage === "function") {
        loadCustomerBookingsPage();
      }
    }, 100);
  }
}
