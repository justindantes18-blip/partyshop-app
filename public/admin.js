if ("scrollRestoration" in history) {
  history.scrollRestoration = "manual";
}

const DEBUG = false;

window.addEventListener("load", () => {
  window.scrollTo(0, 0);
});


const appState = {
  currentPage: "dashboard",
  activeBookingStatus: "",
  activeTransactionTab: "all",
  activeRequestGroup: "",
  reviewBookingId: "",
  packageImageFiles: [],
  packageExistingImages: [],
  editingPackageId: "",
  serviceImageFile: null,
  serviceImageObjectUrl: "",
  serviceRemoveImage: false,
  editingServiceId: "",
  inventoryImageFile: null,
  inventoryRemoveImage: false,
  editingInventoryId: "",
  calendarDate: new Date(),
  selectedCalendarDate: "",
  aiUsageDays: 30,

  data: {
    dashboard: null,
    bookings: [],
    packages: [],
    services: [],
    inventory: [],
    customers: [],
    transactions: [],
    monthlyCollections: null,
    salesOrders: [],
    requests: [],
    insights: null,
    insightSnapshots: [],
    aiUsage: null,
    logs: [],
    settings: null,
    notifications: [],
  },
  loadErrors: {},
  charts: {},
};

const packageImageObjectUrls = new Map();
const packageImageThumbnailTasks = new Map();
const serviceDishObjectUrls = new Map();
const PACKAGE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const PACKAGE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const PACKAGE_IMAGE_MAX_FILES = 10;
const PACKAGE_IMAGE_THUMBNAIL_SIZE = 160;
let packageImagePreviewRenderVersion = 0;
let packageImagePickerScrollTop = 0;

const API = {
  login: "/api/login",
  dashboard: "/api/admin-dashboard",
  bookings: "/api/bookings",
  inventory: "/api/inventory",
  services: "/api/services",
  packages: "/api/packages",
  customers: "/api/customers",
  customerBookings: (id) => `/api/customers/${encodeURIComponent(id)}/bookings`,
  customerSalesOrders: (id) => `/api/customers/${encodeURIComponent(id)}/sales-orders`,
  adminSales: "/api/admin-sales",
  transactionCollections: "/api/admin-transaction-collections",
  adminSalesOrders: "/api/admin-sales-orders",
  requests: "/api/admin/custom-item-requests",
  insights: "/api/admin-business-insights",
  insightsGenerate: "/api/admin-business-insights/generate",
  insightUsage: "/api/admin-business-insights/usage",
  insightSnapshots: "/api/admin-business-insights/snapshots",
  insightSnapshot: id => `/api/admin-business-insights/snapshots/${encodeURIComponent(id)}`,
  logs: "/api/admin-activity-logs",
  settings: "/api/shop-settings",
  notifications: "/api/notifications",
  notificationRead: (id) => `/api/notifications/${encodeURIComponent(id)}/read`,
  notificationDelete: (id) => `/api/notifications/${encodeURIComponent(id)}`,
  notificationsReadAll: "/api/notifications/read-all",
  requestStatus: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/status`,
  requestDetails: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}`,
  requestViewed: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/viewed`,
};

const ADMIN_STORAGE_KEY = "adminUser";
const THEME_STORAGE_KEY = "adminTheme";
const ADMIN_ROLES = new Set(["admin", "staff", "owner"]);
const VALID_THEMES = new Set(["dark", "light"]);

function readStoredTheme() {
  const storedTheme = String(localStorage.getItem(THEME_STORAGE_KEY) || "dark").trim().toLowerCase();
  return VALID_THEMES.has(storedTheme) ? storedTheme : "dark";
}

function updateThemeControls(theme) {
  const themeInput = $("#settingsThemeInput");
  if (themeInput) themeInput.value = theme;
  $all("[data-theme-choice]").forEach((button) => {
    const isActive = (button.dataset.themeChoice || "dark") === theme;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

function applyTheme(theme, { persist = true } = {}) {
  const nextTheme = VALID_THEMES.has(theme) ? theme : "dark";
  document.documentElement?.setAttribute("data-theme", nextTheme);
  document.body?.setAttribute("data-theme", nextTheme);
  updateThemeControls(nextTheme);
  if (persist) localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  return nextTheme;
}

applyTheme(readStoredTheme(), { persist: false });

function isAllowedAdminRole(role) {
  return ADMIN_ROLES.has(normalize(role));
}

function safeAdminUser(user = {}) {
  if (!user || typeof user !== "object") return null;
  const role = normalize(firstValue(user, ["role"], ""));
  if (!isAllowedAdminRole(role)) return null;
  const name = String(firstValue(user, ["full_name", "name", "username"], "Admin User")).trim() || "Admin User";
  return {
    id: firstValue(user, ["id", "user_id"], ""),
    full_name: name,
    email: String(firstValue(user, ["email"], "")).trim(),
    role,
  };
}



function updateAdminProfile(user = {}) {
  const name = String(firstValue(user, ["full_name", "name"], "Admin User")).trim() || "Admin User";
  const role = normalize(firstValue(user, ["role"], "admin")) || "admin";
  const roleLabel = role.charAt(0).toUpperCase() + role.slice(1);
  setText("adminProfileName", name);
  setText("adminProfileRole", roleLabel);
  setText("adminAvatarInitial", name.charAt(0).toUpperCase() || "A");
}

function setAdminSession(user) {
  const safeUser = safeAdminUser(user);

  if (!safeUser) {
    return null;
  }

  appState.adminUser = safeUser;
  updateAdminProfile(safeUser);

  // Remove old browser-based authorization data.
  // The server session is now the source of truth.
  localStorage.removeItem(ADMIN_STORAGE_KEY);
  localStorage.removeItem("adminName");
  localStorage.removeItem("adminRole");

  return safeUser;
}

function clearAdminSession() {
  appState.adminUser = null;
  localStorage.removeItem(ADMIN_STORAGE_KEY);
  localStorage.removeItem("adminName");
  localStorage.removeItem("adminRole");
}

function setAdminAuthError(message = "") {
  const errorEl = $("#adminLoginError");
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.classList.toggle("is-hidden", !message);
}

function setAdminLoginLoading(isLoading) {
  const submitBtn = $("#adminLoginSubmit");
  const submitText = $("#adminLoginSubmitText");
  const emailInput = $("#adminLoginEmail");
  const passwordInput = $("#adminLoginPassword");
  const toggleBtn = $("#adminPasswordToggle");
  if (submitBtn) submitBtn.disabled = isLoading;
  if (emailInput) emailInput.disabled = isLoading;
  if (passwordInput) passwordInput.disabled = isLoading;
  if (toggleBtn) toggleBtn.disabled = isLoading;
  if (submitText) submitText.textContent = isLoading ? "Signing in..." : "Login";
}

function resetAdminAppState() {
  appState.currentPage = "dashboard";
  appState.activeBookingStatus = "";
  appState.activeTransactionTab = "all";
  appState.activeRequestGroup = "";
  appState.reviewBookingId = "";
  appState.editingPackageId = "";
  appState.editingServiceId = "";
  appState.editingInventoryId = "";
  appState.selectedCalendarDate = "";
  appState.aiUsageDays = 30;
  appState.data = {
    dashboard: null,
    bookings: [],
    packages: [],
    services: [],
    inventory: [],
    customers: [],
    transactions: [],
    monthlyCollections: null,
    salesOrders: [],
    requests: [],
    insights: null,
    insightSnapshots: [],
    aiUsage: null,
    logs: [],
    settings: null,
    notifications: [],
  };
}

function showAdminShell() {
  document.body.classList.remove("auth-pending");
  $("#adminAuthScreen")?.classList.add("is-hidden");
  $("#adminAuthScreen")?.setAttribute("aria-hidden", "true");
  const shell = $("#adminShell");
  shell?.classList.remove("is-hidden");
  shell?.setAttribute("aria-hidden", "false");
}

function showAdminLoginScreen() {
  document.body.classList.remove("auth-pending", "modal-open", "mobile-sidebar-open", "sidebar-collapsed");
  $("#adminShell")?.classList.add("is-hidden");
  $("#adminShell")?.setAttribute("aria-hidden", "true");
  $("#adminAuthScreen")?.classList.remove("is-hidden");
  $("#adminAuthScreen")?.setAttribute("aria-hidden", "false");
}

async function openAdminConsole(user) {
  const safeUser = setAdminSession(user);

  if (!safeUser) {
    return;
  }

  resetAdminAppState();
  showAdminShell();
  appState.currentPage = "dashboard";
  $all(".page").forEach((page) => page.classList.toggle("is-active", page.id === "page-dashboard"));
  $all(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.pageTarget === "dashboard"));
  setText("topbarTitle", "Dashboard");
  setText("topbarCrumb", "Dashboard");
  await loadBaseData();
}

function resetAdminLoginForm() {
  $("#adminLoginForm")?.reset();
  const passwordInput = $("#adminLoginPassword");
  const toggleIcon = $("#adminPasswordToggleIcon");
  const toggleBtn = $("#adminPasswordToggle");
  if (passwordInput) passwordInput.type = "password";
  if (toggleIcon) toggleIcon.textContent = "visibility";
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-label", "Show password");
    toggleBtn.setAttribute("aria-pressed", "false");
  }
  setAdminAuthError("");
  setAdminLoginLoading(false);
}

const SERVICE_CATEGORIES = new Set([
  "catering",
  "photography & video",
  "host / emcee",
  "clown / magician",
  "sound operator",
  "light operator",
  "others",
]);

const PHYSICAL_SERVICE_EXCLUDES = SERVICE_CATEGORIES;

const RENTAL_ASSET_CATEGORIES = [
  "Furniture",
  "Tables & Chairs",
  "Linens & Tableware",
  "Tents & Canopies",
  "Backdrops & Decorations",
  "Lighting Equipment",
  "Sound Equipment",
  "Party Equipment",
];

const SHOP_PRODUCT_CATEGORIES = [
  "Balloons",
  "Decorations",
  "Party Favors & Souvenirs",
  "Invitations & Stationery",
  "Candles & Cake Accessories",
  "Tableware & Disposables",
  "Personalized Items",
  "Party Accessories",
];

function $(selector, root = document) {
  return root.querySelector(selector);
}

function $all(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function num(value) {
  return Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPeso(value) {
  return `₱${num(value)}`;
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-PH");
}

function toDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dateKey(value) {
  const d = toDate(value);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function endOfMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0);
}

function parseFlexibleDate(value, useEndOfMonth = false) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const iso = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(`${iso}T00:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const yearOnly = raw.match(/^(\d{4})$/);
  if (yearOnly) {
    const year = Number(yearOnly[1]);
    return useEndOfMonth
      ? new Date(year, 11, 31)
      : new Date(year, 0, 1);
  }

  const isoMonthOnly = raw.match(/^(\d{4})-(\d{2})$/);
  if (isoMonthOnly) {
    const year = Number(isoMonthOnly[1]);
    const monthIndex = Number(isoMonthOnly[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) return null;
    return useEndOfMonth
      ? endOfMonth(year, monthIndex)
      : new Date(year, monthIndex, 1);
  }

  const monthOnly = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (monthOnly) {
    const monthName = monthOnly[1];
    const year = Number(monthOnly[2]);
    const parsed = new Date(`${monthName} 1, ${year}`);
    const monthIndex = parsed.getMonth();

    if (Number.isNaN(monthIndex)) return null;

    return useEndOfMonth
      ? endOfMonth(year, monthIndex)
      : new Date(year, monthIndex, 1);
  }

  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? null
    : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseBookingDateRange(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  const startRaw = parts[0];
  const endRaw = parts[1] || parts[0];

  const start = parseFlexibleDate(startRaw, false);
  const end = parseFlexibleDate(endRaw, true);

  if (!start || !end) return null;

  if (start > end) {
    return { start: end, end: start };
  }

  return { start, end };
}

function bookingOverlapsDateRange(booking, range) {
  if (!range) return true;

  const bookingStart = parseFlexibleDate(firstValue(booking, ["event_date", "date"]), false);
  const bookingEnd = parseFlexibleDate(firstValue(booking, ["event_end_date", "event_date", "date"]), true);

  if (!bookingStart) return false;

  const effectiveEnd = bookingEnd || bookingStart;

  return bookingStart <= range.end && effectiveEnd >= range.start;
}

function formatDate(value) {
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "2-digit" });
}

function currentMonthYearLabel(date = new Date()) {
  return date.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
}

function formatTime(value) {
  if (!value) return "";
  const raw = String(value);
  if (/^\d{2}:\d{2}/.test(raw)) {
    const [h, m] = raw.split(":").map(Number);
    const d = new Date();
    d.setHours(h, m || 0, 0, 0);
    return d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  }
  const d = toDate(value);
  return d ? d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : "";
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function firstValue(obj, keys, fallback = "") {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") return obj[key];
  }
  return fallback;
}

function statusClass(status = "") {
  const s = normalize(status).replaceAll("_", "-");
  if (["paid", "active", "approved", "confirmed", "completed", "success"].includes(s)) return "paid";
  if (["partial", "processing", "quoted", "in-progress", "reviewed"].includes(s)) return "partial";
  if (["pending", "unpaid", "draft", "new"].includes(s)) return "pending";
  if (["cancelled", "canceled", "declined", "rejected", "failed"].includes(s)) return "cancelled";
  if (["low", "low-stock", "warning"].includes(s)) return "low";
  return "blue";
}

function badge(status) {
  const text = String(status || "—").replaceAll("_", " ");
  return `<span class="status ${statusClass(status)}">${esc(text)}</span>`;
}

function isEnabledFlag(value, defaultValue = false) {
  if (value === undefined || value === null || value === "") return Boolean(defaultValue);
  return ["1", "true", "yes", "on"].includes(normalize(value));
}

function boolLabel(value) {
  return isEnabledFlag(value) ? `<span class="yes">Yes</span>` : `<span class="no">No</span>`;
}

function emptyStateMessage(entity = "records", state = "empty") {
  const label = String(entity || "records").trim().toLowerCase() || "records";
  if (state === "filtered") return "No records match your search or filters.";
  if (state === "error") return `Unable to load ${label} right now. Please try again.`;
  return `No ${label} available.`;
}

function emptyRow(colspan, entity = "records", state = "empty") {
  return `<tr><td colspan="${colspan}" class="table-empty"><span class="table-empty-state"><span class="material-symbols-rounded" aria-hidden="true">inbox</span><span>${esc(emptyStateMessage(entity, state))}</span></span></td></tr>`;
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
  title.textContent = { success: "Success", error: "Something went wrong", warning: "Please check", info: "Notice" }[normalizedType];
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
    progress.style.animationPlayState = "paused";
  };
  const resume = () => {
    if (dismissed || timer) return;
    startedAt = Date.now();
    progress.style.animationDuration = `${remaining}ms`;
    progress.style.animationPlayState = "running";
    timer = setTimeout(dismiss, remaining);
  };
  close.addEventListener("click", dismiss);
  toast.addEventListener("mouseenter", pause);
  toast.addEventListener("mouseleave", resume);
  toast.addEventListener("focusin", pause);
  toast.addEventListener("focusout", event => { if (!toast.contains(event.relatedTarget)) resume(); });
  progress.style.animationDuration = `${duration}ms`;
  resume();
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Accept": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (error) {
    data = text;
  }
  if (!response.ok) {
    const message = typeof data === "object" && data ? (data.message || data.error) : "Request failed";
    throw new Error(message || `Request failed: ${response.status}`);
  }
  return data;
}

async function fetchFirstAvailable(urls, fallback = null) {
  let lastError = null;
  for (const url of urls) {
    try {
      const data = await fetchJson(url);
      appState.loadErrors[url] = false;
      return data;
    } catch (error) {
      appState.loadErrors[url] = true;
      lastError = error;
    }
  }
  if (lastError && DEBUG) console.warn("API unavailable:", urls, lastError.message);
  return fallback;
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function syncAdminModalScrollLock() {
  const hasOpenModal = Boolean(document.querySelector(".admin-modal.is-open, .customer-drawer.is-open"));
  document.body.classList.toggle("modal-open", hasOpenModal);
}

function handleAiRiskNavigation(
  risk = {}
) {
  const targetPage =
    String(
      risk.targetPage || ""
    ).trim();

  const evidence =
    risk.evidence &&
    typeof risk.evidence === "object"
      ? risk.evidence
      : {};

  if (targetPage === "bookings") {
    resetFilters("booking");

    appState.reviewBookingId =
      String(
        evidence.bookingId || ""
      );

    const bookingSearch =
      document.getElementById(
        "bookingSearch"
      );

    if (bookingSearch) {
      bookingSearch.value =
        String(
          evidence.bookingCode ||
          evidence.bookingId ||
          ""
        );
    }

    appState.activeBookingStatus =
      "";

    updateBookingTabs("");

    showPage("bookings");
    renderBookings();

    requestAnimationFrame(() => {
      document
        .getElementById(
          "bookingsBody"
        )
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start"
        });
    });

    return;
  }

  if (targetPage === "inventory") {
    resetFilters("inventory");

    const inventorySearch =
      document.getElementById(
        "inventorySearch"
      );

    if (inventorySearch) {
      inventorySearch.value =
        String(
          evidence.itemName || ""
        );
    }

    showPage("inventory");
    renderInventory();

    requestAnimationFrame(() => {
      document
        .getElementById(
          "inventoryBody"
        )
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start"
        });
    });

    return;
  }

  if (
    targetPage ===
    "shop-items"
  ) {
    resetFilters("shop");

    const shopSearch =
      document.getElementById(
        "shopSearch"
      );

    if (shopSearch) {
      shopSearch.value =
        String(
          evidence.itemName || ""
        );
    }

    showPage("shop-items");
    renderShopItems();

    requestAnimationFrame(() => {
      document
        .getElementById(
          "shopItemsBody"
        )
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start"
        });
    });

    return;
  }

  if (
    targetPage ===
    "transactions"
  ) {
    resetFilters("txn");

    showPage("transactions");
    renderTransactions();

    return;
  }
}

function setupNavigation() {
  document.addEventListener(
  "click",
  event => {
    const riskButton =
      event.target.closest(
        "[data-ai-risk-id]"
      );

    if (riskButton) {
      const riskId =
        String(
          riskButton.dataset
            .aiRiskId || ""
        );

      const risk =
        asArray(
          appState.data.insights
            ?.risks
        ).find(
          item =>
            String(
              item?.id || ""
            ) === riskId
        );

      if (risk) {
        handleAiRiskNavigation(
          risk
        );
      }

      return;
    }

    const target =
      event.target.closest(
        "[data-page-target]"
      );
    if (!target) return;
    const shortcut = target.dataset.shortcutFilter;
    if (shortcut) {
      applyShortcutFilter(shortcut);
      return;
    }
    const page = target.dataset.pageTarget;
    if (page) {
      appState.activeRequestGroup = "";
      showPage(page);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target.closest("[data-page-target]");
    if (!target) return;
    event.preventDefault();
    const shortcut = target.dataset.shortcutFilter;
    if (shortcut) {
      applyShortcutFilter(shortcut);
      return;
    }
    const page = target.dataset.pageTarget;
    if (page) {
      appState.activeRequestGroup = "";
      showPage(page);
    }
  });
}

function updateBookingTabs(activeStatus) {
  $all("[data-booking-status]").forEach((tab) => {
    tab.classList.toggle("is-active", (tab.dataset.bookingStatus || "") === activeStatus);
  });
}

function updateTransactionTabs() {
  $all("[data-transaction-tab]").forEach((tab) => {
    tab.classList.toggle("is-active", (tab.dataset.transactionTab || "all") === appState.activeTransactionTab);
  });
}

function applyShortcutFilter(filterName) {
  if (!filterName) return;

  if (filterName === "all-bookings") {
    resetFilters("booking");
    appState.activeBookingStatus = "";
    appState.activeRequestGroup = "";
    updateBookingTabs("");
    showPage("bookings");
    renderBookings();
    return;
  }

  if (filterName === "upcoming-bookings") {
    resetFilters("booking");
    appState.activeBookingStatus = "upcoming";
    appState.activeRequestGroup = "";
    updateBookingTabs("upcoming");
    showPage("bookings");
    renderBookings();
    return;
  }

  if (filterName === "monthly-revenue") {
    appState.activeBookingStatus = "";
    appState.activeRequestGroup = "";
    showPage("transactions");
    renderTransactions();
    return;
  }

  if (filterName === "pending-requests") {
    resetFilters("request");
    appState.activeBookingStatus = "";
    appState.activeRequestGroup = "pending";
    showPage("requests");
    renderRequests();
  }
}

function getNotificationPage(notification = {}) {
  const type = normalize(firstValue(notification, ["type", "notification_type", "category", "event"], ""));
  const text = normalize([
    type,
    firstValue(notification, ["title", "subject"], ""),
    firstValue(notification, ["message", "body", "description"], ""),
  ].join(" "));

  if (text.includes("custom_request") || text.includes("custom request")) return "requests";
  if (text.includes("payment") || text.includes("paid") || text.includes("partial") || text.includes("full_payment")) return "transactions";
  if (text.includes("low_stock") || text.includes("low stock") || text.includes("inventory")) return "inventory";
  if (text.includes("booking") || text.includes("cancellation") || text.includes("cancelled") || text.includes("canceled") || text.includes("upcoming")) return "bookings";
  return "";
}

function renderNotificationsDropdown() {
  const dropdown = $("#notifDropdown");
  if (!dropdown) return;
  const notifications = appState.data.notifications || [];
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
    return `<article class="notif-item${unread ? " is-unread" : ""}${index === 0 ? " is-latest" : ""}"><span class="notif-unread-dot" aria-hidden="true"></span><button type="button" class="notif-item-copy" data-notif-id="${esc(id)}" ${page ? `data-notif-page="${esc(page)}"` : ""}><strong>${esc(title)}</strong><small>${esc(message || "View notification details.")}</small><em>${esc(formatDate(date))}${formatTime(date) ? ` - ${esc(formatTime(date))}` : ""}</em></button><span class="notif-actions">${unread ? `<button type="button" data-notif-read="${esc(id)}">Mark as read</button>` : ""}<button type="button" data-notif-delete="${esc(id)}">Delete</button></span></article>`;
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
    showPage(item.dataset.notifPage);
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest("#notifBtn, #notifDropdown")) return;
    dropdown.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
  });
}

function showPage(pageName) {
  if (!appState.adminUser) return;
  appState.currentPage = pageName;
  $all(".page").forEach((page) => page.classList.toggle("is-active", page.id === `page-${pageName}`));
  $all(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.pageTarget === pageName));

  const page = document.getElementById(`page-${pageName}`);
  setText("topbarTitle", page?.dataset.title || "Dashboard");
  setText("topbarCrumb", page?.dataset.crumb || page?.dataset.title || "Dashboard");

  $("#adminShell")?.classList.remove("mobile-sidebar-open");
  $("#profileMenu")?.classList.remove("is-open");
  $("#notifDropdown")?.classList.remove("is-open");
  $("#notifBtn")?.setAttribute("aria-expanded", "false");

  const loader = pageLoaders[pageName];
  if (loader) loader();
}

function setupSidebar() {
  const shell = $("#adminShell");
  const toggle = $("#sidebarToggle");
  const backdrop = $("#mobileBackdrop");
  if (!shell || !toggle) return;

  toggle.addEventListener("click", () => {
    if (window.matchMedia("(max-width: 768px)").matches) {
      shell.classList.toggle("mobile-sidebar-open");
    } else {
      shell.classList.toggle("sidebar-collapsed");
    }
  });

  backdrop?.addEventListener("click", () => shell.classList.remove("mobile-sidebar-open"));
}

function setupProfileMenu() {
  const button = $("#profileBtn");
  const menu = $("#profileMenu");
  if (!button || !menu) return;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    menu.classList.toggle("is-open");
    $("#notifDropdown")?.classList.remove("is-open");
    $("#requestShortcutDropdown")?.classList.remove("is-open");
  });
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target) && !button.contains(event.target)) menu.classList.remove("is-open");
  });
}

function setupAdminAuth() {
  $("#adminPasswordToggle")?.addEventListener("click", () => {
    const passwordInput = $("#adminLoginPassword");
    const toggleBtn = $("#adminPasswordToggle");
    const toggleIcon = $("#adminPasswordToggleIcon");
    if (!passwordInput || !toggleBtn || !toggleIcon) return;
    const showPassword = passwordInput.type === "password";
    passwordInput.type = showPassword ? "text" : "password";
    toggleIcon.textContent = showPassword ? "visibility_off" : "visibility";
    toggleBtn.setAttribute("aria-pressed", String(showPassword));
    toggleBtn.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  });

  $("#adminLoginForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = String($("#adminLoginEmail")?.value || "").trim();
    const password = String($("#adminLoginPassword")?.value || "");

    if (!email || !password) {
      setAdminAuthError("Please enter your email and password.");
      return;
    }

    setAdminAuthError("");
    setAdminLoginLoading(true);

    try {
      const response = await fetchJson(API.login, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

   const user = response?.user || response?.account || response;
    const safeUser = safeAdminUser(user);

    if (!safeUser) {
      // The login endpoint already created a session.
      // Destroy it because this role cannot enter the management console.
      try {
        await fetchJson("/api/logout", {
          method: "POST",
        });
      } catch (logoutError) {
        if (DEBUG) {
          console.warn(
            "Unauthorized management session cleanup failed:",
            logoutError.message
          );
        }
      }

      clearAdminSession();
      showAdminLoginScreen();

      setAdminAuthError(
        "This account cannot access the management console."
      );

      return;
    }

    resetAdminLoginForm();
    await openAdminConsole(safeUser);

    } catch (error) {
      const message = normalize(error.message) === "invalid email or password"
        ? "Invalid email or password."
        : (error.message || "Unable to sign in right now.");
      clearAdminSession();
      showAdminLoginScreen();
      setAdminAuthError(message);
    } finally {
      setAdminLoginLoading(false);
    }
  });

      $("#logoutBtn")?.addEventListener("click", async () => {
      const logoutButton = $("#logoutBtn");

      if (logoutButton) {
        logoutButton.disabled = true;
      }

      try {
        await fetchJson("/api/logout", {
          method: "POST",
        });
      } catch (error) {
        if (DEBUG) {
          console.warn(
            "Server logout failed:",
            error.message
          );
        }
      } finally {
        clearAdminSession();
        resetAdminAppState();
        resetAdminLoginForm();

        $all(".admin-modal.is-open").forEach((modal) => {
          modal.classList.remove("is-open");
          modal.setAttribute("aria-hidden", "true");
        });

        $("#customerDrawer")?.classList.remove("is-open");
        $("#customerDrawer")?.setAttribute(
          "aria-hidden",
          "true"
        );

        $("#profileMenu")?.classList.remove("is-open");
        $("#notifDropdown")?.classList.remove("is-open");
        $("#requestShortcutDropdown")?.classList.remove(
          "is-open"
        );

        syncAdminModalScrollLock();
        showAdminLoginScreen();

        if (logoutButton) {
          logoutButton.disabled = false;
        }

        $("#adminLoginEmail")?.focus();
      }
    });
}

async function initializeAdminAuth() {
  try {
    const response = await fetchJson("/api/auth/me");
    const safeUser = safeAdminUser(response?.user);

    if (!safeUser) {
      // A valid session exists, but it belongs to a role
      // that cannot use the management console.
      try {
        await fetchJson("/api/logout", {
          method: "POST",
        });
      } catch (logoutError) {
        if (DEBUG) {
          console.warn(
            "Invalid management session cleanup failed:",
            logoutError.message
          );
        }
      }

      clearAdminSession();
      resetAdminAppState();
      resetAdminLoginForm();
      showAdminLoginScreen();

      setAdminAuthError(
        "This account cannot access the management console."
      );

      $("#adminLoginEmail")?.focus();
      return;
    }

    await openAdminConsole(safeUser);
  } catch (error) {
    clearAdminSession();
    resetAdminAppState();
    resetAdminLoginForm();
    showAdminLoginScreen();

    $("#adminLoginEmail")?.focus();

    const message = normalize(error.message);

    // A missing session is normal when the user has not logged in.
    if (
      message !== "authentication required." &&
      message !== "account not found."
    ) {
      setAdminAuthError(
        "Unable to verify your login session. Please try again."
      );

      if (DEBUG) {
        console.warn(
          "Back-office session validation failed:",
          error.message
        );
      }
    }
  }
}

function debounce(callback, delay = 180) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

function setupFilters() {
  const filterIds = [
    "bookingApplyFilter", "bookingResetFilter", "packageApplyFilter", "packageResetFilter",
    "serviceApplyFilter", "serviceResetFilter", "inventoryApplyFilter", "inventoryResetFilter",
    "shopApplyFilter", "shopResetFilter",
    "txnApplyFilter", "txnResetFilter", "customerApplyFilter", "customerResetFilter",
    "requestApplyFilter", "requestResetFilter", "activityApplyFilter", "activityResetFilter",
  ];
  filterIds.forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (id.includes("Reset")) resetFilters(id.replace("ResetFilter", ""));
      if (id.startsWith("request")) appState.activeRequestGroup = "";
      if (id.startsWith("txn")) {
        loadTransactions();
        return;
      }
      renderCurrentPage();
    });
  });

  $all("[data-transaction-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      appState.activeTransactionTab = tab.dataset.transactionTab || "all";
      updateTransactionTabs();
      renderTransactions();
    });
  });

  const renderDebounced = debounce(() => renderCurrentPage(), 180);
  const transactionsDebounced = debounce(() => loadTransactions(), 300);
  ["bookingSearch", "packageSearch", "serviceSearch", "inventorySearch", "shopSearch", "txnSearch", "customerSearch", "requestSearch", "activitySearch"].forEach((id) => {
    const input = document.getElementById(id);
    input?.addEventListener("input", () => {
      if (id.startsWith("request")) appState.activeRequestGroup = "";
      if (id === "txnSearch") {
        transactionsDebounced();
        return;
      }
      renderDebounced();
    });
    input?.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (id === "txnSearch") loadTransactions();
      else renderCurrentPage();
    });
  });

  const clientSelectIds = [
    "bookingEventFilter", "bookingPaymentFilter", "packageEventFilter", "packageStatusFilter", "packageGuestFilter",
    "serviceCategoryFilter", "serviceStatusFilter", "servicePricingFilter", "serviceCustomFilter",
    "inventoryCategoryFilter", "inventoryStockFilter", "inventoryTypeFilter", "shopCategoryFilter", "shopStockFilter", "shopCustomFilter",
    "customerTypeFilter", "customerActivityFilter", "customerEventFilter", "customerStatusFilter",
    "requestStatusFilter", "requestEventFilter", "requestBudgetFilter", "activityModuleFilter", "activityActionFilter"
  ];
  clientSelectIds.forEach(id => document.getElementById(id)?.addEventListener("change", () => {
    if (id.startsWith("request")) appState.activeRequestGroup = "";
    renderCurrentPage();
  }));
  ["txnTypeFilter", "txnSourceFilter", "txnStatusFilter"].forEach(id => document.getElementById(id)?.addEventListener("change", transactionsDebounced));

  ["bookingDateFilter", "requestDateFilter"].forEach(id => {
    const input = document.getElementById(id);
    input?.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (id.startsWith("request")) appState.activeRequestGroup = "";
      renderCurrentPage();
    });
    input?.addEventListener("change", () => renderCurrentPage());
  });

  const txnDateFilter = document.getElementById("txnDateFilter");

if (txnDateFilter) {
  txnDateFilter.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;

    event.preventDefault();
    loadTransactions();
  });

  txnDateFilter.addEventListener("change", () => {
    loadTransactions();
  });
}
  $all("[data-booking-status]").forEach((tab) => {
    tab.addEventListener("click", () => {
      appState.activeBookingStatus = tab.dataset.bookingStatus || "";
      updateBookingTabs(appState.activeBookingStatus);
      renderBookings();
    });
  });
}

function packageItemName(item) {
  return firstValue(item, ["item_name", "name", "inventory_name", "service_name"], "Unnamed item");
}

function packageItemId(item) {
  return firstValue(item, ["id", "inventory_id", "service_id"], "");
}

function packageOptionMarkup(items, selectedId = "") {
  const options = items.map((item) => {
    const id = String(packageItemId(item));
    const name = packageItemName(item);
    const category = displayCategory(firstValue(item, ["category", "cat", "service_category"], ""));
    const status = firstValue(item, ["status"], "active");
    const selected = id && id === String(selectedId) ? " selected" : "";
    return `<option value="${esc(id)}"${selected}>${esc(name)}${category ? ` - ${esc(category)}` : ""}${status ? ` (${esc(status)})` : ""}</option>`;
  }).join("");
  return `<option value="">Select one</option>${options}`;
}

function formatFileSize(bytes = 0) {
  const size = Number(bytes) || 0;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}

function packageImageFileSignature(file) {
  return [
    String(file?.name || ""),
    Number(file?.size || 0),
    Number(file?.lastModified || 0),
    String(file?.type || "")
  ].join(":");
}

function validatePackageImageSelection(files = []) {
  const selectedSignatures = new Set(appState.packageImageFiles.map(packageImageFileSignature));
  const acceptedFiles = [];
  let hasUnsupportedType = false;
  let hasOversizedFile = false;
  let exceedsMaximum = false;
  let hasDuplicate = false;

  files.forEach((file) => {
    if (!PACKAGE_IMAGE_TYPES.has(String(file.type || "").toLowerCase())) {
      hasUnsupportedType = true;
      return;
    }
    if (Number(file.size || 0) > PACKAGE_IMAGE_MAX_BYTES) {
      hasOversizedFile = true;
      return;
    }

    const signature = packageImageFileSignature(file);
    if (selectedSignatures.has(signature)) {
      hasDuplicate = true;
      return;
    }
    if (appState.packageImageFiles.length + acceptedFiles.length >= PACKAGE_IMAGE_MAX_FILES) {
      exceedsMaximum = true;
      return;
    }

    selectedSignatures.add(signature);
    acceptedFiles.push(file);
  });

  const validationMessages = [];
  if (hasUnsupportedType) {
    validationMessages.push("Unsupported files were skipped. Use JPEG, PNG, WebP, or GIF images.");
  }
  if (hasOversizedFile) validationMessages.push("Images larger than 5 MB were skipped.");
  if (exceedsMaximum) validationMessages.push("You can select up to 10 new package images.");
  if (hasDuplicate) validationMessages.push("Images already selected were skipped.");

  return { acceptedFiles, validationMessages };
}

function syncPackageImagePickerState() {
  const selectedCount = appState.packageImageFiles.length;
  const pickerButton = document.getElementById("pkgImagePickerButton");
  const pickerLabel = document.getElementById("pkgImagePickerLabel");

  if (pickerLabel) {
    pickerLabel.textContent = selectedCount >= PACKAGE_IMAGE_MAX_FILES
      ? "Maximum images selected"
      : selectedCount > 0
        ? "Add more images"
        : "Add package images";
  }
  if (pickerButton) pickerButton.disabled = selectedCount >= PACKAGE_IMAGE_MAX_FILES;
}

function restorePackageImagePickerPosition() {
  requestAnimationFrame(() => {
    const modal = document.getElementById("packageModal");
    const panel = modal?.querySelector(".package-modal-panel");
    const form = document.getElementById("packageForm");
    const pickerButton = document.getElementById("pkgImagePickerButton");

    if (modal) {
      modal.scrollTop = 0;
      modal.scrollLeft = 0;
    }
    if (panel) {
      panel.scrollTop = 0;
      panel.scrollLeft = 0;
    }
    if (form) {
      const maxScrollTop = Math.max(0, form.scrollHeight - form.clientHeight);
      form.scrollTop = Math.min(packageImagePickerScrollTop, maxScrollTop);
    }

    pickerButton?.focus({ preventScroll: true });
  });
}

function packageImagePath(image) {
  return firstValue(image, ["image_path", "image", "url"], "");
}

function clearPackageImageObjectUrls(files = null) {
  const targets = files ? new Set(files) : null;
  Array.from(packageImageObjectUrls.entries()).forEach(([file, url]) => {
    if (!targets || targets.has(file)) {
      URL.revokeObjectURL(url);
      packageImageObjectUrls.delete(file);
    }
  });
}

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

async function createPackageImageThumbnailBlob(file) {
  if (typeof createImageBitmap !== "function") {
    throw new Error("Image thumbnail decoding is unavailable.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const sourceWidth = Number(bitmap.width || 0);
    const sourceHeight = Number(bitmap.height || 0);
    if (!sourceWidth || !sourceHeight) throw new Error("The selected image has invalid dimensions.");

    const scale = Math.min(
      1,
      PACKAGE_IMAGE_THUMBNAIL_SIZE / sourceWidth,
      PACKAGE_IMAGE_THUMBNAIL_SIZE / sourceHeight
    );
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("The image thumbnail canvas is unavailable.");
    context.drawImage(bitmap, 0, 0, width, height);

    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("The image thumbnail could not be created.")),
        "image/webp",
        0.82
      );
    });
  } finally {
    bitmap.close();
  }
}

function getPackageImageThumbnailBlob(file) {
  const existingTask = packageImageThumbnailTasks.get(file);
  if (existingTask) return existingTask;

  const task = createPackageImageThumbnailBlob(file);
  packageImageThumbnailTasks.set(file, task);
  task.then(
    () => {
      if (packageImageThumbnailTasks.get(file) === task) packageImageThumbnailTasks.delete(file);
    },
    () => {
      if (packageImageThumbnailTasks.get(file) === task) packageImageThumbnailTasks.delete(file);
    }
  );
  return task;
}

async function hydratePackageImageThumbnail(file, index, renderVersion) {
  try {
    const thumbnailBlob = await getPackageImageThumbnailBlob(file);
    if (
      renderVersion !== packageImagePreviewRenderVersion
      || appState.packageImageFiles[index] !== file
      || !$("#packageModal")?.classList.contains("is-open")
    ) {
      return;
    }

    const thumbnailUrl = URL.createObjectURL(thumbnailBlob);
    if (
      renderVersion !== packageImagePreviewRenderVersion
      || appState.packageImageFiles[index] !== file
    ) {
      URL.revokeObjectURL(thumbnailUrl);
      return;
    }

    const previousUrl = packageImageObjectUrls.get(file);
    if (previousUrl && previousUrl !== thumbnailUrl) URL.revokeObjectURL(previousUrl);
    packageImageObjectUrls.set(file, thumbnailUrl);

    const thumbnail = document.querySelector(
      `#pkgImagePreview [data-package-thumbnail-index="${index}"]`
    );
    if (!thumbnail || appState.packageImageFiles[index] !== file) {
      clearPackageImageObjectUrls([file]);
      return;
    }

    const image = document.createElement("img");
    image.src = thumbnailUrl;
    image.alt = "";
    thumbnail.replaceChildren(image);
    thumbnail.classList.remove("is-placeholder");
  } catch (error) {
    if (DEBUG) console.warn("Package image thumbnail generation failed:", error);
  }
}

function truthyPackageFlag(row, keys) {
  return keys.some((key) => {
    const value = firstValue(row, [key], "");
    return value === true || value === 1 || String(value).toLowerCase() === "true" || String(value) === "1";
  });
}

function packageVariantTypeOptions(selected = "") {
  const current = normalize(selected || "color_size");
  return [
    ["color_size", "Color / Size"],
    ["color", "Color only"],
    ["size", "Size only"],
    ["design", "Design / Theme"],
    ["custom", "Custom choice"]
  ].map(([value, label]) => `<option value="${value}"${current === value ? " selected" : ""}>${label}</option>`).join("");
}

function addPackageInventoryRow(row = {}) {
  const box = $("#pkgInventoryRows");
  if (!box) return;
  const itemId = firstValue(row, ["inventory_id", "id"], "");
  const qty = Number(firstValue(row, ["qty", "qty_needed", "quantity"], 1)) || 1;
  const requiresVariant = truthyPackageFlag(row, ["requires_variant_selection", "requires_variant"]);
  const requiresReference = truthyPackageFlag(row, ["requires_reference_image", "requires_reference"]);
  const referenceLabel = firstValue(row, ["reference_image_label"], "Reference image");
  const referenceHelp = firstValue(row, ["reference_image_help_text"], "");
  const el = document.createElement("div");
  el.className = "package-combo-row";
  el.innerHTML = `
    <label>Inventory Item<select class="pkg-inventory-select" required>${packageOptionMarkup(appState.data.inventory, itemId)}</select></label>
    <label>Quantity<input type="number" class="pkg-inventory-qty" min="1" step="1" value="${esc(qty)}" required></label>
    <span class="included-chip">Included</span>
    <button type="button" class="row-action danger" data-remove-package-row><span class="material-symbols-rounded">close</span>Remove</button>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-item-requires-variant" ${requiresVariant ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses variant</span></label>
    <label>Variant Type<select class="pkg-item-variant-type">${packageVariantTypeOptions(firstValue(row, ["variant_type"], ""))}</select></label>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-item-requires-reference" ${requiresReference ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Reference image required</span></label>
    <label class="wide">Reference Label<input type="text" class="pkg-item-reference-label" value="${esc(referenceLabel)}" placeholder="Reference image"></label>
    <label class="wide">Customer Help Text<textarea class="pkg-item-reference-help" rows="2" placeholder="Tell customers what image to upload.">${esc(referenceHelp)}</textarea></label>
  `;
  box.appendChild(el);
}

function serviceByPackageRow(row) {
  const id = $(".pkg-service-select", row)?.value || "";
  return appState.data.services.find((entry) => String(packageItemId(entry)) === String(id));
}

function isPhotographyService(serviceOrCategory = "") {
  const category = typeof serviceOrCategory === "object" ? firstValue(serviceOrCategory, ["category"], "") : serviceOrCategory;
  return normalizeAdminServiceCategory(category) === "Photography & Video";
}

function renderPackagePhotographyConfig(row, saved = {}) {
  const service = serviceByPackageRow(row);
  const box = $(".pkg-service-photography-config", row);
  if (!box) return;
  if (!service || !isPhotographyService(service)) { box.innerHTML = ""; box.hidden = true; return; }
  const coverage = asArray(firstValue(service, ["coverage_types"], [])).filter(item => firstValue(item, ["status"], "active") === "active");
  const deliverables = asArray(firstValue(service, ["deliverables"], [])).filter(item => firstValue(item, ["status"], "active") === "active");
  const allowedCoverage = new Set(asArray(firstValue(saved, ["allowed_coverage_type_ids"], [])).map(String));
  const allowedDeliverables = new Set(asArray(firstValue(saved, ["allowed_deliverables"], [])).map(item => String(item.id || item.deliverable_id)));
  box.hidden = false;
  box.innerHTML = `<div class="package-photography-config"><div class="section-title-row"><h5>Photography & Video Configuration</h5></div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-coverage" ${truthyPackageFlag(saved, ["requires_coverage_type_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses coverage type</span></label>
    <div class="package-allowed-grid">${coverage.map(item => `<label class="package-allowed-card"><input type="checkbox" class="pkg-photo-coverage" value="${esc(firstValue(item,["id"],""))}" ${allowedCoverage.size ? allowedCoverage.has(String(firstValue(item,["id"],""))) ? "checked" : "" : "checked"}><span><strong>${esc(firstValue(item,["coverage_name"],"Coverage"))}</strong></span></label>`).join("") || `<p class="muted-text">No active coverage types.</p>`}</div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-duration" ${truthyPackageFlag(saved, ["requires_duration_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses duration</span></label>
    <div class="management-form-grid"><label>Minimum Allowed Hours<input type="number" class="pkg-photo-min-hours" min="0" value="${esc(firstValue(saved,["min_allowed_hours"], firstValue(service,["min_coverage_hours"],"")))}"></label><label>Maximum Allowed Hours<input type="number" class="pkg-photo-max-hours" min="0" value="${esc(firstValue(saved,["max_allowed_hours"], firstValue(service,["max_coverage_hours"],"")))}"></label><label>Default Included Hours<input type="number" class="pkg-photo-default-hours" min="0" value="${esc(firstValue(saved,["default_included_hours"], firstValue(service,["min_coverage_hours"],"")))}"></label></div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-deliverables" ${truthyPackageFlag(saved, ["requires_deliverable_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses deliverables</span></label>
    <label>Required Deliverables<input type="number" class="pkg-photo-deliverables-required" min="0" value="${esc(firstValue(saved,["deliverables_required"],""))}"></label>
    <div class="package-allowed-grid">${deliverables.map(item => { const id=String(firstValue(item,["id"],"")); const savedItem=asArray(firstValue(saved,["allowed_deliverables"],[])).find(entry=>String(entry.id||entry.deliverable_id)===id)||{}; return `<label class="package-allowed-card"><input type="checkbox" class="pkg-photo-deliverable" value="${esc(id)}" ${allowedDeliverables.size ? allowedDeliverables.has(id) ? "checked" : "" : "checked"}><span><strong>${esc(firstValue(item,["deliverable_name"],"Deliverable"))}</strong><small>${firstValue(savedItem,["is_optional_addon"],firstValue(item,["is_optional_addon"],false)) ? "Optional add-on" : "Included"}</small></span><input type="number" class="pkg-photo-addon-override" data-deliverable-id="${esc(id)}" min="0" placeholder="Add-on price" value="${esc(firstValue(savedItem,["addon_price_override"],""))}"></label>`; }).join("") || `<p class="muted-text">No active deliverables.</p>`}</div>
  </div>`;
}

function renderPackageCateringConfig(row, saved = {}) {
  const service = serviceByPackageRow(row);
  const box = $(".pkg-service-catering-config", row);
  if (!box) return;
  if (!service || normalizeAdminServiceCategory(firstValue(service, ["category"], "")) !== "Catering") {
    box.innerHTML = "";
    box.hidden = true;
    return;
  }
  const dishes = asArray(firstValue(service, ["dishes"], []));
  const styles = asArray(firstValue(service, ["serving_styles"], []));
  const requiresDishes = truthyPackageFlag(saved, ["requires_catering_dish_selection", "requires_dish_selection"]);
  const requiresStyle = truthyPackageFlag(saved, ["requires_serving_style_selection"]);
  const selectedDishIds = new Set(asArray(firstValue(saved, ["allowed_dish_ids"], [])).map(String));
  const savedDishes = new Map(asArray(firstValue(saved, ["allowed_dishes"], [])).map(item => [String(item.dish_id || item.id), item]));
  const selectedStyleIds = new Set(asArray(firstValue(saved, ["allowed_serving_style_ids"], [])).map(String));
  const ruleMode = firstValue(saved, ["dish_rule_mode"], "inherit") === "override" ? "override" : "inherit";
  const packageRules = asArray(firstValue(saved, ["package_dish_category_rules"], []));
  const serviceRules = asArray(firstValue(service, ["dish_category_rules"], []));
  box.hidden = false;
  box.innerHTML = `
    <div class="package-catering-config">
      <div class="section-title-row"><h5>Catering Configuration</h5></div>
      <label>Catering Menu Rules<select class="pkg-dish-rule-mode"><option value="inherit"${ruleMode === "inherit" ? " selected" : ""}>Use Service Rules</option><option value="override"${ruleMode === "override" ? " selected" : ""}>Use Package-Specific Rules</option></select></label>
      <div class="pkg-catering-inherited-rules"${ruleMode === "inherit" ? "" : " hidden"}><p class="field-help">This package uses the Catering service's active menu category rules.</p>${serviceRules.filter(rule => firstValue(rule, ["status"], "active") === "active").map(rule => `<span class="included-chip">${esc(firstValue(rule, ["category_name"], "Category"))}: ${Number(firstValue(rule, ["min_choices"], 0))}-${Number(firstValue(rule, ["max_choices"], 1))}</span>`).join("") || `<p class="muted-text">No active service rules are configured.</p>`}</div>
      <div class="pkg-catering-override-rules"${ruleMode === "override" ? "" : " hidden"}>
        <div class="service-inline-actions"><button type="button" class="row-action" data-copy-service-dish-rules>Copy Service Rules</button><button type="button" class="row-action" data-add-package-dish-rule><span class="material-symbols-rounded">add</span>Add Rule</button></div>
        <div class="pkg-dish-rule-list">${packageRules.map((rule, index) => renderPackageDishRule(rule, index, serviceRules)).join("") || `<p class="muted-text" data-package-rule-empty>No package-specific menu rules.</p>`}</div>
      </div>
      <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-dishes" ${requiresDishes ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses dishes</span></label>
      <label>Dishes Required<input type="number" class="pkg-service-dishes-required" min="0" step="1" value="${esc(firstValue(saved, ["dishes_required"], ""))}" placeholder="0"></label>
      <button type="button" class="row-action" data-select-all-package-dishes>Select All Available Dishes</button>
      <div class="package-option-count" data-package-dish-count>0 selected</div>
      <div class="package-allowed-grid">
        ${dishes.map(dish => {
          const available = firstValue(dish, ["status"], "available") === "available";
          const dishId = String(firstValue(dish, ["id"], ""));
          const savedDish = savedDishes.get(dishId);
          const checked = selectedDishIds.size ? selectedDishIds.has(dishId) : (savedDish ? truthyPackageFlag(savedDish, ["is_available"]) : available);
          return `
            <div class="package-allowed-card ${available ? "" : "is-disabled"}">
              <label class="package-allowed-choice">
                <input type="checkbox" class="pkg-service-allowed-dish" value="${esc(dishId)}" ${checked && available ? "checked" : ""} ${available ? "" : "disabled"}>
                <span class="package-allowed-thumb">${firstValue(dish, ["image"], "") ? `<img src="${esc(firstValue(dish, ["image"], ""))}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`}</span>
                <span><strong>${esc(firstValue(dish, ["dish_name"], "Dish"))}</strong><small>${esc(firstValue(dish, ["dish_category"], "Uncategorized"))} ${available ? "" : "Unavailable"}</small></span>
              </label>
              <span class="package-dish-price">Additional Price<input type="number" class="pkg-service-dish-price" min="0" step="0.01" value="${esc(firstValue(savedDish || dish, ["additional_price"], 0))}"></span>
            </div>
          `;
        }).join("") || `<p class="muted-text">No dishes available for this service.</p>`}
      </div>
      <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-serving-style" ${requiresStyle ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses serving style</span></label>
      <button type="button" class="row-action" data-select-all-package-styles>Select All Styles</button>
      <div class="package-allowed-grid">
        ${styles.map(style => {
          const active = firstValue(style, ["status"], "active") === "active";
          const checked = selectedStyleIds.size ? selectedStyleIds.has(String(firstValue(style, ["id"], ""))) : active;
          return `
            <label class="package-allowed-card ${active ? "" : "is-disabled"}">
              <input type="checkbox" class="pkg-service-allowed-style" value="${esc(firstValue(style, ["id"], ""))}" ${checked && active ? "checked" : ""} ${active ? "" : "disabled"}>
              <span><strong>${esc(firstValue(style, ["style_name"], "Style"))}</strong><small>${active ? "Active" : "Inactive"}</small></span>
            </label>
          `;
        }).join("") || `<p class="muted-text">No serving styles available for this service.</p>`}
      </div>
    </div>
  `;
  updatePackageDishCount(row);
}

function renderPackageDishRule(rule = {}, index = 0, serviceRules = []) {
  return `<article class="package-dish-rule service-record-card" data-package-dish-rule>
    <label>Category<select class="pkg-dish-rule-name">${dishCategoryOptions(firstValue(rule, ["category_name"], ""), serviceRules)}</select></label>
    <label>Minimum Selection<input type="number" class="pkg-dish-rule-min" min="0" step="1" value="${esc(firstValue(rule, ["min_choices"], 0))}"></label>
    <label>Maximum Selection<input type="number" class="pkg-dish-rule-max" min="1" step="1" value="${esc(firstValue(rule, ["max_choices"], 1))}"></label>
    <label>Status<select class="pkg-dish-rule-status"><option value="active"${firstValue(rule, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(rule, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label>
    <label title="Controls the order shown to customers. Lower numbers appear first.">Category Position<input type="number" class="pkg-dish-rule-sort" min="0" step="1" value="${esc(firstValue(rule, ["sort_order"], index))}"></label>
    <label class="switch-field"><input type="checkbox" class="pkg-dish-rule-required" ${truthyPackageFlag(rule, ["is_required"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customers Must Choose</span></label>
    <button type="button" class="row-action danger" data-remove-package-dish-rule>Remove</button>
  </article>`;
}

function syncPackageDishRuleMode(row) {
  const override = $(".pkg-dish-rule-mode", row)?.value === "override";
  $(".pkg-catering-inherited-rules", row)?.toggleAttribute("hidden", override);
  $(".pkg-catering-override-rules", row)?.toggleAttribute("hidden", !override);
}

function updatePackageDishCount(row) {
  const count = $all(".pkg-service-allowed-dish:checked", row).length;
  const target = $("[data-package-dish-count]", row);
  if (target) target.textContent = `${count} selected`;
}

function addPackageServiceRow(row = {}) {
  const box = $("#pkgServiceRows");
  if (!box) return;
  const serviceId = firstValue(row, ["service_id", "id"], "");
  const qty = Number(firstValue(row, ["qty", "quantity"], 1)) || 1;
  const unit = firstValue(row, ["unit"], "");
  const requiresReference = truthyPackageFlag(row, ["requires_reference_image", "requires_reference"]);
  const referenceLabel = firstValue(row, ["reference_image_label"], "Reference image");
  const referenceHelp = firstValue(row, ["reference_image_help_text"], "");
  const optionsSchema = firstValue(row, ["customer_options_schema"], "");
  const el = document.createElement("div");
  el.className = "package-combo-row service-row";
  el.dataset.packageServiceId = firstValue(row, ["package_service_id"], "");
  el.dataset.originalServiceId = serviceId;
  el.innerHTML = `
    <label>Service<select class="pkg-service-select" required>${packageOptionMarkup(appState.data.services, serviceId)}</select></label>
    <label>Quantity / Unit<input type="text" class="pkg-service-qty" value="${esc(unit || qty)}" placeholder="1 event" required></label>
    <span class="included-chip">Included</span>
    <button type="button" class="row-action danger" data-remove-package-row><span class="material-symbols-rounded">close</span>Remove</button>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-reference" ${requiresReference ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Reference image required</span></label>
    <label class="wide">Reference Label<input type="text" class="pkg-service-reference-label" value="${esc(referenceLabel)}" placeholder="Reference image"></label>
    <label class="wide">Customer Options / Instructions<textarea class="pkg-service-options" rows="2" placeholder="Example: setup color, backdrop notes, preferred dish list.">${esc(optionsSchema || referenceHelp)}</textarea></label>
    <div class="pkg-service-catering-config wide" hidden></div>
    <div class="pkg-service-photography-config wide" hidden></div>
  `;
  box.appendChild(el);
  renderPackageCateringConfig(el, row);
  renderPackagePhotographyConfig(el, row);
}

function resetPackageForm() {
  $("#packageForm")?.reset();
  clearPackageImageObjectUrls();
  appState.packageImageFiles = [];
  appState.packageExistingImages = [];
  appState.editingPackageId = "";
  const imageInput = $("#pkgImages");
  if (imageInput) imageInput.value = "";
  const title = $("#packageModalTitle");
  if (title) title.textContent = "Add Package";
  const save = $("#pkgSaveBtn");
  if (save) save.innerHTML = `<span class="material-symbols-rounded">save</span>Save Package`;
  const deleteButton = $("#pkgDeleteBtn");
  if (deleteButton) deleteButton.hidden = true;
  const inventoryRows = $("#pkgInventoryRows");
  const serviceRows = $("#pkgServiceRows");
  if (inventoryRows) inventoryRows.innerHTML = "";
  if (serviceRows) serviceRows.innerHTML = "";
  addPackageInventoryRow();
  addPackageServiceRow();
  renderPackageImagePreview();
}

function setPackageModalMode(mode = "add") {
  const title = $("#packageModalTitle");
  const save = $("#pkgSaveBtn");
  const deleteButton = $("#pkgDeleteBtn");
  if (title) title.textContent = mode === "edit" ? "Edit Package" : "Add Package";
  if (save) save.innerHTML = `<span class="material-symbols-rounded">save</span>${mode === "edit" ? "Save Changes" : "Save Package"}`;
  if (deleteButton) deleteButton.hidden = mode !== "edit";
}

function openPackageModal(pkg = null) {
  resetPackageForm();
  if (pkg) {
    appState.editingPackageId = String(firstValue(pkg, ["id", "package_id"], ""));
    appState.packageExistingImages = asArray(firstValue(pkg, ["images", "gallery"], []));
    setPackageModalMode("edit");
    $("#pkgName").value = firstValue(pkg, ["name", "package_name"], "");
    $("#pkgEventType").value = firstValue(pkg, ["event_type"], "");
    $("#pkgDescription").value = firstValue(pkg, ["description", "desc"], "");
    $("#pkgBasePrice").value = firstValue(pkg, ["price"], "");
    $("#pkgMinPax").value = firstValue(pkg, ["min_pax"], "");
    $("#pkgMaxPax").value = firstValue(pkg, ["max_pax"], "");
    $("#pkgStatus").value = firstValue(pkg, ["status"], "active");
    $("#pkgCustomizable").checked = firstValue(pkg, ["is_customizable", "customizable"], false) === true || String(firstValue(pkg, ["is_customizable", "customizable"], "0")) === "1";
    const packageAiBuilderInput = $("#pkgAiBuilderEnabled");
    if (packageAiBuilderInput) {
      packageAiBuilderInput.checked = isEnabledFlag(
        firstValue(pkg, ["ai_builder_enabled"], 0)
      );
    }
    const inventoryRows = $("#pkgInventoryRows");
    const serviceRows = $("#pkgServiceRows");
    if (inventoryRows) inventoryRows.innerHTML = "";
    if (serviceRows) serviceRows.innerHTML = "";
    const rawItems = asArray(firstValue(pkg, ["rawItems", "items"], []));
    const rawServices = asArray(firstValue(pkg, ["rawServices", "services"], []));
    (rawItems.length ? rawItems : [{}]).forEach(row => addPackageInventoryRow(row));
    (rawServices.length ? rawServices : [{}]).forEach(row => addPackageServiceRow(row));
    renderPackageImagePreview();
  }
  const modal = $("#packageModal");
  modal?.classList.add("is-open");
  modal?.setAttribute("aria-hidden", "false");
  $("#packageForm")?.scrollTo({ top: 0, left: 0 });
  syncAdminModalScrollLock();
  $("#pkgName")?.focus();
}

function closePackageModal() {
  const modal = $("#packageModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  packageImagePreviewRenderVersion += 1;
  clearPackageImageObjectUrls();
  syncAdminModalScrollLock();
}

function renderPackageImagePreview() {
  syncPackageImagePickerState();
  const box = $("#pkgImagePreview");
  if (!box) return;
  const renderVersion = ++packageImagePreviewRenderVersion;
  const selectedFiles = new Set(appState.packageImageFiles);
  const removedFiles = Array.from(packageImageObjectUrls.keys())
    .filter((file) => !selectedFiles.has(file));
  if (removedFiles.length) clearPackageImageObjectUrls(removedFiles);

  if (!appState.packageImageFiles.length && !appState.packageExistingImages.length) {
    box.innerHTML = `<p class="muted-text">No package images selected.</p>`;
    return;
  }
  const existing = appState.packageExistingImages.map((img, index) => {
    const src = packageImagePath(img);
    const name = src.split("/").pop() || "Saved package image";
    return `
      <article class="package-attachment-row">
        <span class="package-attachment-thumb"><img src="${esc(src)}" alt=""></span>
        <div class="package-attachment-copy">
          <strong>${esc(name)}</strong>
          <small>Saved image</small>
        </div>
        <span class="package-image-role">${index === 0 ? "Cover image" : "Gallery image"}</span>
        <button type="button" class="row-action danger icon-only" data-remove-existing-package-image="${index}" aria-label="Remove saved image"><span class="material-symbols-rounded">close</span></button>
      </article>
    `;
  });
  const selected = appState.packageImageFiles.map((file, index) => {
    const thumbnailUrl = packageImageObjectUrls.get(file);
    const finalIndex = appState.packageExistingImages.length + index;
    return `
      <article class="package-attachment-row">
        <span class="package-attachment-thumb${thumbnailUrl ? "" : " is-placeholder"}" data-package-thumbnail-index="${index}">
          ${thumbnailUrl
            ? `<img src="${esc(thumbnailUrl)}" alt="">`
            : `<span class="material-symbols-rounded" aria-hidden="true">image</span>`}
        </span>
        <div class="package-attachment-copy">
          <strong>${esc(file.name)}</strong>
          <small>${esc(formatFileSize(file.size))}</small>
        </div>
        <span class="package-image-role">${finalIndex === 0 ? "Cover image" : "Gallery image"}</span>
        <button type="button" class="row-action danger icon-only" data-remove-package-image="${index}" aria-label="Remove selected image"><span class="material-symbols-rounded">close</span></button>
      </article>
    `;
  });
  box.innerHTML = [...existing, ...selected].join("");

  appState.packageImageFiles.forEach((file, index) => {
    if (!packageImageObjectUrls.has(file)) {
      void hydratePackageImageThumbnail(file, index, renderVersion);
    }
  });
}

function collectInventoryPackageRows() {
  return $all(".package-combo-row", $("#pkgInventoryRows") || document).map((row) => {
    const inventoryId = $(".pkg-inventory-select", row)?.value || "";
    const qty = Number($(".pkg-inventory-qty", row)?.value || 0);
    const item = appState.data.inventory.find((entry) => String(packageItemId(entry)) === String(inventoryId));
    return {
      inventory_id: Number(inventoryId),
      qty_needed: qty,
      item_name: item ? packageItemName(item) : "",
      is_included: true,
      requires_variant_selection: $(".pkg-item-requires-variant", row)?.checked ? 1 : 0,
      variant_type: $(".pkg-item-variant-type", row)?.value || "",
      requires_reference_image: $(".pkg-item-requires-reference", row)?.checked ? 1 : 0,
      reference_image_label: $(".pkg-item-reference-label", row)?.value.trim() || "",
      reference_image_help_text: $(".pkg-item-reference-help", row)?.value.trim() || "",
    };
  }).filter((row) => row.inventory_id && row.qty_needed > 0);
}

function collectServicePackageRows() {
  return $all(".package-combo-row", $("#pkgServiceRows") || document).map((row) => {
    const serviceId = $(".pkg-service-select", row)?.value || "";
    const rawQty = $(".pkg-service-qty", row)?.value || "1";
    const qty = Number.parseFloat(rawQty) || 1;
    const service = appState.data.services.find((entry) => String(packageItemId(entry)) === String(serviceId));
    const allowedDishIds = $all(".pkg-service-allowed-dish:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedDishes = $all(".pkg-service-allowed-dish", row).map(input => ({
      dish_id: Number(input.value),
      is_available: input.checked ? 1 : 0,
      additional_price: Number($(".pkg-service-dish-price", input.closest(".package-allowed-card"))?.value || 0)
    })).filter(item => item.dish_id);
    const dishCategoryRules = $all("[data-package-dish-rule]", row).map((rule, index) => ({
      category_name: $(".pkg-dish-rule-name", rule)?.value || "",
      min_choices: Number($(".pkg-dish-rule-min", rule)?.value),
      max_choices: Number($(".pkg-dish-rule-max", rule)?.value),
      is_required: $(".pkg-dish-rule-required", rule)?.checked ? 1 : 0,
      status: $(".pkg-dish-rule-status", rule)?.value || "active",
      sort_order: Number($(".pkg-dish-rule-sort", rule)?.value || index)
    }));
    const allowedStyleIds = $all(".pkg-service-allowed-style:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedCoverageIds = $all(".pkg-photo-coverage:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedDeliverables = $all(".pkg-photo-deliverable:checked", row).map(input => ({ id: Number(input.value), is_included: true, is_optional_addon: false, addon_price_override: Number($(".pkg-photo-addon-override[data-deliverable-id='" + input.value + "']", row)?.value || 0) || null })).filter(item => item.id);
    return {
      package_service_id: Number(row.dataset.packageServiceId || 0) || undefined,
      service_id: Number(serviceId),
      qty,
      unit: rawQty,
      service_name: service ? packageItemName(service) : "",
      is_included: true,
      requires_reference_image: $(".pkg-service-requires-reference", row)?.checked ? 1 : 0,
      reference_image_label: $(".pkg-service-reference-label", row)?.value.trim() || "",
      reference_image_help_text: $(".pkg-service-options", row)?.value.trim() || "",
      requires_catering_dish_selection: $(".pkg-service-requires-dishes", row)?.checked ? 1 : 0,
      requires_serving_style_selection: $(".pkg-service-requires-serving-style", row)?.checked ? 1 : 0,
      dishes_required: Number($(".pkg-service-dishes-required", row)?.value || 0) || null,
      dish_rule_mode: $(".pkg-dish-rule-mode", row)?.value || "inherit",
      dish_category_rules: dishCategoryRules,
      allowed_dishes: allowedDishes,
      allowed_dish_ids: allowedDishIds,
      allowed_serving_style_ids: allowedStyleIds,
      customer_options_schema: $(".pkg-service-options", row)?.value.trim() || "",
      requires_coverage_type_selection: $(".pkg-photo-requires-coverage", row)?.checked ? 1 : 0,
      allowed_coverage_type_ids: allowedCoverageIds,
      requires_duration_selection: $(".pkg-photo-requires-duration", row)?.checked ? 1 : 0,
      min_allowed_hours: Number($(".pkg-photo-min-hours", row)?.value || 0) || null,
      max_allowed_hours: Number($(".pkg-photo-max-hours", row)?.value || 0) || null,
      default_included_hours: Number($(".pkg-photo-default-hours", row)?.value || 0) || null,
      requires_deliverable_selection: $(".pkg-photo-requires-deliverables", row)?.checked ? 1 : 0,
      deliverables_required: Number($(".pkg-photo-deliverables-required", row)?.value || 0) || null,
      allowed_deliverables: allowedDeliverables,
    };
  }).filter((row) => row.service_id);
}

async function savePackage(event) {
  event.preventDefault();
  const name = $("#pkgName")?.value.trim() || "";
  const eventType = $("#pkgEventType")?.value || "";
  const description = $("#pkgDescription")?.value.trim() || "";
  const priceText = $("#pkgBasePrice")?.value.trim() || "";
  const minPaxText = $("#pkgMinPax")?.value.trim() || "";
  const maxPaxText = $("#pkgMaxPax")?.value.trim() || "";
  const price = Number(priceText || 0);
  const minPax = Number(minPaxText || 0);
  const maxPax = Number(maxPaxText || 0);
  const status = $("#pkgStatus")?.value || "active";
  const inventoryItems = collectInventoryPackageRows();
  const services = collectServicePackageRows();

  if (!name || !eventType || !price || !minPax || !maxPax) {
    showToast("Please complete package name, event type, base price, and pax range.", "error");
    return;
  }
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) {
    showToast("Base price must use numbers only, with up to 2 decimal places.", "error");
    return;
  }
  if (price <= 0 || price > 999999) {
    showToast("Base price must be between 1 and 999,999 only.", "error");
    return;
  }
  if (!/^\d+$/.test(minPaxText) || !/^\d+$/.test(maxPaxText) || !Number.isInteger(minPax) || !Number.isInteger(maxPax)) {
    showToast("Minimum pax and maximum pax must be whole numbers only.", "error");
    return;
  }
  if (minPax < 1 || maxPax < 1 || minPax > 120 || maxPax > 120) {
    showToast("Minimum pax and maximum pax must be between 1 and 120 only.", "error");
    return;
  }
  if (minPax > maxPax) {
    showToast("Minimum pax cannot be greater than maximum pax.", "error");
    return;
  }
  if (!inventoryItems.length && !services.length) {
    showToast("Add at least one included inventory item or included service.", "error");
    return;
  }
  for (const svc of services) {
    const service = appState.data.services.find((entry) => String(packageItemId(entry)) === String(svc.service_id));
    if (!service || normalizeAdminServiceCategory(firstValue(service, ["category"], "")) !== "Catering") continue;
    if (svc.allowed_dishes.some(dish => !Number.isFinite(dish.additional_price) || dish.additional_price < 0)) {
      showToast(`${svc.service_name || "Catering"} dish prices must be zero or greater.`, "error");
      return;
    }
    if (svc.dish_rule_mode === "override") {
      const names = svc.dish_category_rules.map(rule => normalize(rule.category_name)).filter(Boolean);
      if (!svc.dish_category_rules.length) {
        showToast(`${svc.service_name || "Catering"} needs at least one package-specific menu rule.`, "error");
        return;
      }
      if (!svc.dish_category_rules.some(rule => rule.status === "active")) {
        showToast(`${svc.service_name || "Catering"} needs at least one active package-specific menu rule.`, "error");
        return;
      }
      if (names.length !== svc.dish_category_rules.length || new Set(names).size !== names.length || svc.dish_category_rules.some(rule => !Number.isInteger(rule.min_choices) || rule.min_choices < 0 || !Number.isInteger(rule.max_choices) || rule.max_choices < 1 || rule.max_choices < rule.min_choices || !Number.isInteger(rule.sort_order) || rule.sort_order < 0 || (rule.is_required && rule.min_choices < 1))) {
        showToast(`${svc.service_name || "Catering"} has invalid or duplicate package menu rules.`, "error");
        return;
      }
    }
    if (svc.requires_catering_dish_selection) {
      if (!svc.dishes_required || svc.dishes_required < 1) {
        showToast(`${svc.service_name || "Catering"} needs a dishes required count.`, "error");
        return;
      }
      if (svc.allowed_dish_ids.length < svc.dishes_required) {
        showToast(`Select at least ${svc.dishes_required} allowed dishes for ${svc.service_name || "Catering"}.`, "error");
        return;
      }
    }
    if (svc.requires_serving_style_selection && !svc.allowed_serving_style_ids.length) {
      showToast(`Select at least one serving style for ${svc.service_name || "Catering"}.`, "error");
      return;
    }
  }

  const formData = new FormData();
  formData.append("name", name);
  formData.append("event_type", eventType);
  formData.append("description", description);
  formData.append("price", String(price));
  formData.append("min_pax", String(minPax));
  formData.append("max_pax", String(maxPax));
  formData.append("status", status);
  formData.append("is_customizable", $("#pkgCustomizable")?.checked ? "1" : "0");
  formData.append("ai_builder_enabled", $("#pkgAiBuilderEnabled")?.checked ? "1" : "0");
  formData.append("items", JSON.stringify(inventoryItems));
  formData.append("services", JSON.stringify(services));
  appState.packageImageFiles.forEach((file, index) => {
    formData.append(index === 0 ? "image" : "images", file);
  });
  if (appState.editingPackageId) {
    const existingImages = appState.packageExistingImages.map(packageImagePath).filter(Boolean);
    formData.append("existing_images", JSON.stringify(existingImages));
    if (!existingImages.length && !appState.packageImageFiles.length) formData.append("remove_image", "1");
  }

  const button = $("#pkgSaveBtn");
  if (button) button.disabled = true;
  try {
    const isEdit = Boolean(appState.editingPackageId);
    const url = isEdit ? `/api/packages/${encodeURIComponent(appState.editingPackageId)}` : API.packages;
    await fetchJson(url, { method: isEdit ? "PUT" : "POST", body: formData });
    showToast(isEdit ? "Package updated successfully." : "Package added successfully.", "success");
    closePackageModal();
    resetFilters("package");
    await loadPackages();
  } catch (error) {
    showToast(error.message || "Unable to save package.", "error");
  } finally {
    if (button) button.disabled = false;
  }
}

function confirmDeletePackageFromModal() {
  const packageId = appState.editingPackageId;
  if (!packageId) return;

  openConfirmModal({
    title: "Delete Package",
    message: "Are you sure you want to delete this package? This action cannot be undone.",
    actionText: "Delete Package",
    onConfirm: async () => {
      try {
        await fetchJson(`/api/packages/${encodeURIComponent(packageId)}`, { method: "DELETE" });
        showToast("Package deleted successfully.", "success");
        closeConfirmModal();
        closePackageModal();
        resetFilters("package");
        await loadPackages();
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete package. It may be connected to existing records.", "error");
      }
    }
  });
}

function preventInvalidNumberCharacters(input, pattern) {
  if (!input) return;

  input.addEventListener("beforeinput", (event) => {
    if (event.data && pattern.test(event.data)) event.preventDefault();
  });
}

function sanitizeMoneyInput(input, maxValue = 999999) {
  if (!input) return;

  input.setAttribute("inputmode", "decimal");
  input.setAttribute("maxlength", "9");
  preventInvalidNumberCharacters(input, /[^\d.]/);

  input.addEventListener("input", () => {
    let value = String(input.value || "").replace(/[^\d.]/g, "");

    const parts = value.split(".");
    const whole = parts[0].slice(0, 6);
    const decimal = parts.length > 1 ? parts.slice(1).join("").slice(0, 2) : "";

    value = parts.length > 1 ? `${whole}.${decimal}` : whole;

    if (Number(value) > maxValue) value = String(maxValue);

    input.value = value;
  });

  input.addEventListener("blur", () => {
    if (input.value === ".") input.value = "";
  });
}

function sanitizeWholeNumberInput(input, maxValue = 120, maxDigits = 3) {
  if (!input) return;

  input.setAttribute("inputmode", "numeric");
  input.setAttribute("maxlength", String(maxDigits));
  preventInvalidNumberCharacters(input, /\D/);

  input.addEventListener("input", () => {
    let value = String(input.value || "").replace(/[^\d]/g, "").slice(0, maxDigits);

    if (Number(value) > maxValue) value = String(maxValue);

    input.value = value;
  });

  input.addEventListener("blur", () => {
    if (input.value && Number(input.value) < 1) input.value = "1";
  });
}

function sanitizeNonNegativeWholeNumberInput(input, maxValue = 999999, maxDigits = 6) {
  if (!input) return;

  input.setAttribute("inputmode", "numeric");
  input.setAttribute("maxlength", String(maxDigits));
  preventInvalidNumberCharacters(input, /\D/);

  input.addEventListener("input", () => {
    let value = String(input.value || "").replace(/[^\d]/g, "").slice(0, maxDigits);

    if (Number(value) > maxValue) value = String(maxValue);

    input.value = value;
  });
}

function setupPackageNumberLimits() {
  sanitizeMoneyInput(document.getElementById("pkgBasePrice"));
  sanitizeWholeNumberInput(document.getElementById("pkgMinPax"), 120, 3);
  sanitizeWholeNumberInput(document.getElementById("pkgMaxPax"), 120, 3);
}

function setupPackageForm() {
  setupPackageNumberLimits();
  const packageImagePickerButton = document.getElementById("pkgImagePickerButton");
  const packageImageInput = document.getElementById("pkgImages");

  $("#addPackageBtn")?.addEventListener("click", openPackageModal);
  $("#packageModalClose")?.addEventListener("click", closePackageModal);
  $("#packageModalCancel")?.addEventListener("click", closePackageModal);
  $("#pkgDeleteBtn")?.addEventListener("click", confirmDeletePackageFromModal);
  $("#pkgAddInventoryRow")?.addEventListener("click", () => addPackageInventoryRow());
  $("#pkgAddServiceRow")?.addEventListener("click", () => addPackageServiceRow());
  $("#packageForm")?.addEventListener("submit", savePackage);
  $("#packageModal")?.addEventListener("click", (event) => {
    if (event.target.id === "packageModal") closePackageModal();
  });
  document.addEventListener("click", (event) => {
    const removeRow = event.target.closest("[data-remove-package-row]");
    if (removeRow) removeRow.closest(".package-combo-row")?.remove();
    const selectAllDishes = event.target.closest("[data-select-all-package-dishes]");
    if (selectAllDishes) {
      const row = selectAllDishes.closest(".package-combo-row");
      $all(".pkg-service-allowed-dish:not(:disabled)", row).forEach(input => { input.checked = true; });
      updatePackageDishCount(row);
    }
    const selectAllStyles = event.target.closest("[data-select-all-package-styles]");
    if (selectAllStyles) {
      const row = selectAllStyles.closest(".package-combo-row");
      $all(".pkg-service-allowed-style:not(:disabled)", row).forEach(input => { input.checked = true; });
    }
    const addPackageRule = event.target.closest("[data-add-package-dish-rule]");
    const copyPackageRules = event.target.closest("[data-copy-service-dish-rules]");
    if (addPackageRule || copyPackageRules) {
      const row = event.target.closest(".package-combo-row");
      const list = $(".pkg-dish-rule-list", row);
      const serviceRules = dishCategoryRulesForService(serviceByPackageRow(row) || {});
      if (list) {
        list.querySelector("[data-package-rule-empty]")?.remove();
        if (copyPackageRules) list.innerHTML = serviceRules.map((rule, index) => renderPackageDishRule(rule, index, serviceRules)).join("");
        else {
          const position = nextAvailablePosition(".pkg-dish-rule-sort", row);
          list.insertAdjacentHTML("beforeend", renderPackageDishRule({ sort_order: position }, position, serviceRules));
        }
      }
    }
    const removePackageRule = event.target.closest("[data-remove-package-dish-rule]");
    if (removePackageRule) {
      const list = removePackageRule.closest(".pkg-dish-rule-list");
      removePackageRule.closest("[data-package-dish-rule]")?.remove();
      if (list && !list.querySelector("[data-package-dish-rule]")) list.innerHTML = `<p class="muted-text" data-package-rule-empty>No package-specific menu rules.</p>`;
    }
    const removeImage = event.target.closest("[data-remove-package-image]");
    if (removeImage) {
      const [removed] = appState.packageImageFiles.splice(Number(removeImage.dataset.removePackageImage), 1);
      if (removed) clearPackageImageObjectUrls([removed]);
      const input = document.getElementById("pkgImages");
      if (input) input.value = "";
      renderPackageImagePreview();
    }
    const removeExistingImage = event.target.closest("[data-remove-existing-package-image]");
    if (removeExistingImage) {
      appState.packageExistingImages.splice(Number(removeExistingImage.dataset.removeExistingPackageImage), 1);
      renderPackageImagePreview();
    }
  });
  document.addEventListener("change", (event) => {
    const serviceSelect = event.target.closest(".pkg-service-select");
    if (serviceSelect) {
      const row = serviceSelect.closest(".package-combo-row");
      if (String(serviceSelect.value) !== String(row.dataset.originalServiceId || "")) row.dataset.packageServiceId = "";
      renderPackageCateringConfig(row, {});
      renderPackagePhotographyConfig(row, {});
    }
    const dishInput = event.target.closest(".pkg-service-allowed-dish");
    if (dishInput) updatePackageDishCount(dishInput.closest(".package-combo-row"));
    const ruleMode = event.target.closest(".pkg-dish-rule-mode");
    if (ruleMode) syncPackageDishRuleMode(ruleMode.closest(".package-combo-row"));
  });
  packageImagePickerButton?.addEventListener("click", () => {
    packageImagePickerScrollTop = document.getElementById("packageForm")?.scrollTop || 0;
    if (appState.packageImageFiles.length >= PACKAGE_IMAGE_MAX_FILES) {
      showToast("You can select up to 10 new package images.", "warning");
      return;
    }
    packageImageInput?.click();
  });

  packageImageInput?.addEventListener("change", () => {
    const files = Array.from(packageImageInput.files || []);
    const { acceptedFiles, validationMessages } = validatePackageImageSelection(files);

    if (acceptedFiles.length) appState.packageImageFiles.push(...acceptedFiles);
    renderPackageImagePreview();

    if (validationMessages.length) showToast(validationMessages.join(" "), "error");

    packageImageInput.value = "";
    packageImageInput.blur();
    restorePackageImagePickerPosition();
  });

  packageImageInput?.addEventListener("cancel", () => {
    packageImageInput.blur();
    restorePackageImagePickerPosition();
  });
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

function openManagementModal(title, subtitle, bodyHtml, footerHtml = "") {
  $("#managementModalTitle").textContent = title;
  $("#managementModalSubtitle").textContent = subtitle;
  $("#managementModalBody").innerHTML = bodyHtml;
  $("#managementModalFooter").innerHTML = footerHtml || `<button type="button" class="btn-ghost" id="managementModalCancel">Close</button>`;
  syncAdminRequiredFields($("#managementModalBody"));
  $("#managementModal")?.classList.add("is-open");
  $("#managementModal")?.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();
}

function closeManagementModal() {
$("#managementModal")
  ?.classList.remove(
    "is-open",
    "ai-snapshot-viewer-modal"
  );
  $("#managementModal")?.setAttribute("aria-hidden", "true");
  revokeServiceImageObjectUrl();
  appState.serviceImageFile = null;
  clearServiceDishObjectUrls();
  syncAdminModalScrollLock();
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

function revokeServiceImageObjectUrl() {
  if (!appState.serviceImageObjectUrl) return;
  URL.revokeObjectURL(appState.serviceImageObjectUrl);
  appState.serviceImageObjectUrl = "";
}

function formatUploadFileSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderServiceImageSelection(src = "", file = null) {
  const preview = src ? `<div class="management-image-preview"><img src="${esc(src)}" alt=""></div>` : `<p class="muted-text">No image selected.</p>`;
  const details = file ? `<strong>${esc(file.name)}</strong><small>${formatUploadFileSize(file.size)}</small>` : "";
  return { preview, details };
}

function openServiceView(id) {
  const service = findById(appState.data.services, id);
  if (!service) return showToast("Service not found.", "error");
  const category = displayCategory(firstValue(service, ["category"], "Others"));
  const rows = [
    ["Service Name", esc(firstValue(service, ["service_name", "name"], ""))],
    ["Category", esc(category)],
    ["Description", esc(firstValue(service, ["description"], "—"))],
    ["Price / Rate", `${formatPeso(firstValue(service, ["price"], 0))} ${esc(firstValue(service, ["price_unit"], ""))}`],
    ["Status", badge(firstValue(service, ["status"], "active"))],
    ["Customizable", boolLabel(firstValue(service, ["is_customizable"], false))],
    ["Created", esc(formatDate(firstValue(service, ["created_at"], "")))],
    ["Updated", esc(formatDate(firstValue(service, ["updated_at"], "")))]
  ];
  if (normalizeAdminServiceCategory(category) === "Catering") {
    const styles = servingStylesForService(service).filter(style => firstValue(style, ["status"], "active") === "active").map(style => firstValue(style, ["style_name", "name"], "")).filter(Boolean);
    const dishes = dishesForService(service).map(dish => firstValue(dish, ["dish_name", "name"], "")).filter(Boolean);
    const inclusions = parseCateringInclusions(firstValue(service, ["included_staff_materials"], ""));
    const inclusionText = entries => entries.map(item => item.key === "no_staff" || item.key === "no_materials" ? item.label : `${Number(item.quantity || 1)} ${item.label}${item.unit ? ` (${item.unit})` : ""}`).join(", ") || "—";
    rows.push(
      ["Minimum Pax", esc(firstValue(service, ["min_pax"], "—"))],
      ["Maximum Pax", esc(firstValue(service, ["max_pax"], "—"))],
      ["Dishes Included", esc(firstValue(service, ["dishes_included"], "—"))],
      ["Available Serving Styles", esc(styles.join(", ") || firstValue(service, ["serving_style"], "—"))],
      ["Menu Dishes", esc(dishes.join(", ") || firstValue(service, ["menu_inclusions"], "—"))],
      ["Included Staff", esc(inclusionText(inclusions.staff))],
      ["Included Materials", esc(inclusionText(inclusions.materials))],
      ...(inclusions.legacyNote ? [["Legacy Inclusion Note", esc(inclusions.legacyNote)]] : [])
    );
  }
  openManagementModal("Service Details", "Review event service information.", `${imagePreview(firstValue(service, ["image"], ""))}${detailGrid(rows)}`);
}

function serviceCategoryOptions(selected = "") {
  const canonicalSelected = normalizeAdminServiceCategory(selected);
  return ["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Others"]
    .map(value => `<option value="${esc(value)}"${value === canonicalSelected ? " selected" : ""}>${esc(value)}</option>`).join("");
}

function normalizeAdminServiceCategory(value = "") {
  const raw = typeof value === "object" ? firstValue(value, ["category"], "") : value;
  const key = String(raw || "").trim().toLowerCase().replace(/[&/]+/g, " and ").replace(/\s+/g, " ");
  if (!key) return "";
  if (key === "catering") return "Catering";
  if (["photography", "videography", "photography and video", "photo and video", "photo video"].includes(key)) return "Photography & Video";
  if (["host", "emcee", "host emcee", "host and emcee"].includes(key)) return "Host / Emcee";
  if (["clown", "magician", "mascot", "magic", "clown magician", "clown and magician"].includes(key)) return "Clown / Magician";
  if (["sound", "sound operator", "sounds operator", "audio operator"].includes(key)) return "Sound Operator";
  if (["light", "light operator", "lights operator", "lighting operator"].includes(key)) return "Light Operator";
  if (["styling", "decoration", "styling and decoration", "styling decoration"].includes(key)) return "Others";
  return "Others";
}

function isHostService(serviceOrCategory = "") {
  return normalizeAdminServiceCategory(serviceOrCategory) === "Host / Emcee";
}

const DEFAULT_SERVING_STYLES = ["Buffet", "Packed Meals", "Plated Service", "Food Trays"];
const DISH_CATEGORY_OPTIONS = ["Appetizer", "Main Dish", "Side Dish", "Dessert", "Beverage", "Other"];
const CATERING_STAFF_OPTIONS = [
  ["catering_coordinator", "Catering Coordinator"], ["head_server", "Head Server"],
  ["food_server", "Food Server / Waiter"], ["buffet_attendant", "Buffet Attendant"],
  ["setup_crew", "Setup Crew"], ["cleanup_crew", "Cleanup Crew"],
  ["cook_chef", "Cook / Chef"], ["beverage_attendant", "Beverage Attendant"],
  ["bartender", "Bartender"], ["no_staff", "No Staff Included"], ["custom", "Custom Staff Role"]
];
const CATERING_MATERIAL_OPTIONS = [
  ["buffet_tables", "Buffet Tables"], ["chafing_dishes", "Chafing Dishes"],
  ["food_trays", "Food Trays"], ["serving_utensils", "Serving Utensils"],
  ["plates", "Plates"], ["cutlery", "Cutlery"], ["drinking_glasses_cups", "Drinking Glasses / Cups"],
  ["table_linens", "Table Linens"], ["beverage_dispensers", "Beverage Dispensers"],
  ["food_warmers", "Food Warmers"], ["waste_bins", "Waste Bins"],
  ["no_materials", "No Materials Included"], ["custom", "Custom Material"]
];
const CATERING_MATERIAL_UNITS = ["pieces", "sets", "tables", "trays", "units", "per event"];

function parseCateringInclusions(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return { version: 1, staff: [], materials: [], legacyNote: "" };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Number(parsed.version) === 1 && Array.isArray(parsed.staff) && Array.isArray(parsed.materials)) {
      return { version: 1, staff: parsed.staff, materials: parsed.materials, legacyNote: "" };
    }
  } catch {}
  return { version: 1, staff: [], materials: [], legacyNote: raw };
}

function renderCateringInclusionCard(type, option, saved = null) {
  const [key, label] = option;
  const noneKey = type === "staff" ? "no_staff" : "no_materials";
  const checked = Boolean(saved);
  const custom = key === "custom";
  const quantity = Number(saved?.quantity || 1);
  const unit = String(saved?.unit || "pieces");
  const customUnit = unit && !CATERING_MATERIAL_UNITS.includes(unit) ? unit : "";
  return `<article class="catering-inclusion-card service-choice-card" data-catering-inclusion-card data-inclusion-type="${type}" data-inclusion-key="${key}"><label class="catering-inclusion-toggle"><input type="checkbox" class="catering-inclusion-check" ${checked ? "checked" : ""}><span><strong>${esc(label)}</strong><small>${key === noneKey ? "Select this when the service does not include any." : "Included in this Catering service"}</small></span><span class="service-choice-status" aria-hidden="true"><span class="material-symbols-rounded">check</span>Included</span></label>${key !== noneKey ? `<div class="catering-inclusion-details"${checked ? "" : " hidden"}>${custom ? `<label>${type === "staff" ? "Custom Staff Role" : "Custom Material Name"}<input type="text" class="catering-inclusion-custom-name" value="${esc(saved?.label && saved.label !== label ? saved.label : "")}"${checked ? " required" : ""}></label>` : ""}<label>Quantity<input type="number" class="catering-inclusion-quantity" min="1" step="1" value="${quantity}"></label>${type === "materials" ? `<label>Unit<select class="catering-inclusion-unit">${CATERING_MATERIAL_UNITS.map(value => `<option value="${value}"${unit === value ? " selected" : ""}>${value}</option>`).join("")}<option value="custom"${customUnit ? " selected" : ""}>Custom Unit</option></select></label><label class="catering-custom-unit"${customUnit ? "" : " hidden"}>Custom Unit<input type="text" class="catering-inclusion-custom-unit" value="${esc(customUnit)}"${checked && customUnit ? " required" : ""}></label>` : ""}</div>` : ""}</article>`;
}

function renderCateringInclusions(service = {}) {
  const parsed = parseCateringInclusions(firstValue(service, ["included_staff_materials"], ""));
  const staffByKey = new Map(parsed.staff.map(item => [String(item.key || ""), item]));
  const materialsByKey = new Map(parsed.materials.map(item => [String(item.key || ""), item]));
  return `<div class="catering-inclusions-editor" data-catering-inclusions>${parsed.legacyNote ? `<div class="catering-legacy-note" role="status"><span class="material-symbols-rounded">info</span><div><strong>Legacy Inclusion Note</strong><p>${esc(parsed.legacyNote)}</p><small>Choose structured staff and material inclusions to replace this note.</small></div><input type="hidden" data-catering-legacy-note value="${esc(parsed.legacyNote)}"></div>` : ""}<section class="catering-inclusion-section">${renderServiceSectionHeading("groups", "Included Staff", "Select every staff role included and enter its quantity.", "", "h6")}<div class="catering-inclusion-grid">${CATERING_STAFF_OPTIONS.map(option => renderCateringInclusionCard("staff", option, staffByKey.get(option[0]))).join("")}</div></section><section class="catering-inclusion-section">${renderServiceSectionHeading("inventory_2", "Included Materials", "Select every supplied material, quantity, and unit.", "", "h6")}<div class="catering-inclusion-grid">${CATERING_MATERIAL_OPTIONS.map(option => renderCateringInclusionCard("materials", option, materialsByKey.get(option[0]))).join("")}</div></section></div>`;
}

function collectCateringInclusions(formRoot = $("#serviceForm")) {
  const result = { version: 1, staff: [], materials: [] };
  for (const card of $all("[data-catering-inclusion-card]", formRoot)) {
    const checked = $(".catering-inclusion-check", card)?.checked;
    if (!checked) continue;
    const type = card.dataset.inclusionType;
    const key = card.dataset.inclusionKey;
    const noneKey = type === "staff" ? "no_staff" : "no_materials";
    const configuredLabel = (type === "staff" ? CATERING_STAFF_OPTIONS : CATERING_MATERIAL_OPTIONS).find(option => option[0] === key)?.[1] || "Inclusion";
    if (key === noneKey) {
      result[type].push({ key, label: configuredLabel });
      continue;
    }
    const quantity = Number($(".catering-inclusion-quantity", card)?.value);
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Enter a whole-number quantity of at least 1 for ${configuredLabel}.` };
    const customName = $(".catering-inclusion-custom-name", card)?.value.trim() || "";
    if (key === "custom" && !customName) return { error: `Enter the custom ${type === "staff" ? "staff role" : "material name"}.` };
    const entry = { key, label: customName || configuredLabel, quantity };
    if (type === "materials") {
      const unitChoice = $(".catering-inclusion-unit", card)?.value || "pieces";
      const customUnit = $(".catering-inclusion-custom-unit", card)?.value.trim() || "";
      if (unitChoice === "custom" && !customUnit) return { error: `Enter the custom unit for ${entry.label}.` };
      entry.unit = unitChoice === "custom" ? customUnit : unitChoice;
    }
    result[type].push(entry);
  }
  const legacyNote = $("[data-catering-legacy-note]", formRoot)?.value.trim() || "";
  if (!result.staff.length && !result.materials.length && legacyNote) return { legacyNote };
  return { value: JSON.stringify(result) };
}

function syncCateringInclusionCard(card) {
  if (!card) return;
  const checked = $(".catering-inclusion-check", card)?.checked || false;
  const details = $(".catering-inclusion-details", card);
  details?.toggleAttribute("hidden", !checked);
  $all(".catering-inclusion-custom-name, .catering-inclusion-custom-unit", card).forEach(input => {
    const customUnit = input.classList.contains("catering-inclusion-custom-unit");
    const customUnitSelected = $(".catering-inclusion-unit", card)?.value === "custom";
    input.required = checked && (!customUnit || customUnitSelected);
  });
  const customUnitField = $(".catering-custom-unit", card);
  customUnitField?.toggleAttribute("hidden", !checked || $(".catering-inclusion-unit", card)?.value !== "custom");
}

function applyCateringInclusionExclusion(input) {
  const card = input?.closest("[data-catering-inclusion-card]");
  const editor = card?.closest("[data-catering-inclusions]");
  if (!card || !editor || !input.checked) return;
  const type = card.dataset.inclusionType;
  const noneKey = type === "staff" ? "no_staff" : "no_materials";
  const cards = $all(`[data-catering-inclusion-card][data-inclusion-type="${type}"]`, editor);
  cards.forEach(otherCard => {
    if (otherCard === card) return;
    const shouldClear = card.dataset.inclusionKey === noneKey || otherCard.dataset.inclusionKey === noneKey;
    if (!shouldClear) return;
    const otherInput = $(".catering-inclusion-check", otherCard);
    if (otherInput) otherInput.checked = false;
    syncCateringInclusionCard(otherCard);
  });
}

function clearServiceDishObjectUrls() {
  serviceDishObjectUrls.forEach(url => URL.revokeObjectURL(url));
  serviceDishObjectUrls.clear();
}

function serviceDishPreviewUrl(input) {
  const file = input?.files?.[0];
  if (!file) return input?.dataset.existingImage || "";
  if (!serviceDishObjectUrls.has(input)) {
    serviceDishObjectUrls.set(input, URL.createObjectURL(file));
  }
  return serviceDishObjectUrls.get(input);
}

function servingStylesForService(service = {}) {
  const saved = asArray(firstValue(service, ["serving_styles"], []));
  if (saved.length) return saved.map((style, index) => ({
    id: firstValue(style, ["id"], ""),
    style_name: firstValue(style, ["style_name", "name"], ""),
    status: firstValue(style, ["status"], "active"),
    sort_order: firstValue(style, ["sort_order"], index)
  })).filter(style => style.style_name);
  const legacy = firstValue(service, ["serving_style"], "");
  return legacy ? [{ style_name: legacy, status: "active", sort_order: 0 }] : [];
}

function dishesForService(service = {}) {
  const saved = asArray(firstValue(service, ["dishes"], []));
  if (saved.length) return saved;
  return String(firstValue(service, ["menu_inclusions"], ""))
    .split(/\r?\n|,/)
    .map((name, index) => ({ dish_name: name.trim(), status: "available", sort_order: index }))
    .filter(dish => dish.dish_name);
}

function dishCategoryRulesForService(service = {}) {
  const saved = asArray(firstValue(service, ["dish_category_rules"], []));
  if (saved.length) return saved;
  const inferred = [...new Set(dishesForService(service).map(dish => firstValue(dish, ["dish_category", "category"], "")).filter(Boolean))];
  return inferred.map((categoryName, index) => ({ category_name: categoryName, min_choices: 0, max_choices: 1, is_required: 0, status: "active", sort_order: index }));
}

function dishCategoryOptions(selected = "", rules = []) {
  const names = [...new Set(asArray(rules).map(rule => firstValue(rule, ["category_name", "name"], "")).filter(Boolean))];
  if (selected && !names.includes(selected)) names.push(selected);
  return `<option value="">Select category</option>${names.map(value => `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(value)}</option>`).join("")}`;
}

function getDishCategoryRuleName(card) {
  const choice = $(".dish-category-rule-choice", card)?.value || "";
  return choice === "custom"
    ? $(".dish-category-rule-custom-name", card)?.value.trim() || ""
    : choice;
}

function syncDishCategoryRuleChoice(card, focusCustom = false) {
  if (!card) return;
  const custom = $(".dish-category-rule-choice", card)?.value === "custom";
  const field = $(".dish-category-custom-field", card);
  const input = $(".dish-category-rule-custom-name", card);
  field?.toggleAttribute("hidden", !custom);
  if (input) {
    input.required = custom;
    input.setAttribute("aria-required", String(custom));
  }
  if (custom) {
    syncAdminRequiredFields(field || card);
    if (focusCustom) input?.focus();
  } else {
    field?.querySelectorAll(".required-marker, .required-mark, .sr-only").forEach(marker => marker.remove());
  }
}

function nextAvailablePosition(selector, root = $("#serviceForm"), exclude = null) {
  const positions = $all(selector, root)
    .filter(input => !exclude || !exclude.contains(input))
    .map(input => Number(input.value))
    .filter(Number.isInteger);
  return positions.length ? Math.max(...positions) + 1 : 0;
}

function nextDishPosition(categoryName, root = $("#serviceForm"), exclude = null) {
  const positions = $all("[data-dish-card]", root)
    .filter(card => card !== exclude && normalize($(".service-dish-category", card)?.value) === normalize(categoryName))
    .map(card => Number($(".service-dish-sort", card)?.value))
    .filter(Number.isInteger);
  return positions.length ? Math.max(...positions) + 1 : 0;
}

function renderDishCategoryRule(rule = {}, index = 0) {
  const name = firstValue(rule, ["category_name", "name"], "");
  const presetName = DISH_CATEGORY_OPTIONS.find(option => normalize(option) === normalize(name)) || "";
  const preset = Boolean(presetName);
  const choice = preset ? presetName : name ? "custom" : "";
  return `<article class="catering-category-rule service-record-card" data-dish-category-rule>
    <input type="hidden" class="dish-category-rule-id" value="${esc(firstValue(rule, ["id"], ""))}">
    <div class="catering-category-rule-fields">
      <label class="wide">Category Name<select class="dish-category-rule-choice" required>${dishCategoryOptions(presetName, DISH_CATEGORY_OPTIONS.map(category_name => ({ category_name })))}<option value="custom"${choice === "custom" ? " selected" : ""}>Custom</option></select></label>
      <label class="wide dish-category-custom-field"${choice === "custom" ? "" : " hidden"}>Custom Category Name<input type="text" class="dish-category-rule-custom-name" maxlength="100" value="${esc(preset ? "" : name)}" placeholder="Example: Soup"${choice === "custom" ? " required aria-required=\"true\"" : ""}></label>
      <label>Minimum Selection<input type="number" class="dish-category-rule-min" min="0" step="1" required value="${esc(firstValue(rule, ["min_choices"], 0))}"></label>
      <label>Maximum Selection<input type="number" class="dish-category-rule-max" min="1" step="1" required value="${esc(firstValue(rule, ["max_choices"], 1))}"></label>
      <label>Status<select class="dish-category-rule-status"><option value="active"${firstValue(rule, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(rule, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label>
      <label title="Controls the order shown to customers. Lower numbers appear first.">Category Position<input type="number" class="dish-category-rule-sort" min="0" step="1" value="${esc(firstValue(rule, ["sort_order"], index))}"></label>
      <label class="switch-field"><input type="checkbox" class="dish-category-rule-required" ${truthyPackageFlag(rule, ["is_required"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customers Must Choose</span></label>
    </div>
    <button type="button" class="row-action danger" data-remove-dish-category-rule><span class="material-symbols-rounded">delete</span>Remove</button>
  </article>`;
}

function renderDishCategoryRuleManager(service = {}) {
  const rules = dishCategoryRulesForService(service);
  return `<div class="catering-category-manager">
    <div class="catering-category-presets" aria-label="Suggested menu categories">${DISH_CATEGORY_OPTIONS.map(name => `<button type="button" class="row-action" data-add-dish-category-preset="${esc(name)}">${esc(name)}</button>`).join("")}</div>
    <div id="dishCategoryRuleList" class="catering-category-rule-list">${rules.length ? rules.map(renderDishCategoryRule).join("") : `<div class="service-empty-state" data-category-rule-empty><span class="material-symbols-rounded">category</span><strong>No menu categories configured</strong><p>Add menu categories before creating dishes.</p></div>`}</div>
  </div>`;
}

function collectDishCategoryRules(root = $("#serviceForm")) {
  return $all("[data-dish-category-rule]", root).map((card, index) => ({
    id: $(".dish-category-rule-id", card)?.value || undefined,
    category_name: getDishCategoryRuleName(card),
    min_choices: Number($(".dish-category-rule-min", card)?.value),
    max_choices: Number($(".dish-category-rule-max", card)?.value),
    is_required: $(".dish-category-rule-required", card)?.checked ? 1 : 0,
    status: $(".dish-category-rule-status", card)?.value || "active",
    sort_order: Number($(".dish-category-rule-sort", card)?.value || index)
  }));
}

function refreshDishCategoryOptions(root = $("#serviceForm")) {
  if (!root) return;
  const rules = collectDishCategoryRules(root);
  $all(".service-dish-category", root).forEach(select => {
    const selected = select.value;
    select.innerHTML = dishCategoryOptions(selected, rules);
    select.value = selected;
    const card = select.closest("[data-dish-card]");
    const warning = $(".service-dish-category-warning", card);
    const matchingRule = rules.find(rule => normalize(rule.category_name) === normalize(selected));
    const message = selected && !matchingRule
      ? `This dish references the removed category "${selected}". Choose an active category before saving.`
      : selected && matchingRule.status === "inactive"
        ? `The category "${selected}" is inactive. Reassign this dish or mark the dish Inactive.`
        : "";
    if (warning) {
      warning.textContent = message;
      warning.hidden = !message;
    }
  });
  const empty = $("[data-category-rule-empty]", root);
  const list = $("#dishCategoryRuleList", root);
  if (rules.length) empty?.remove();
  else if (list && !empty) list.innerHTML = `<div class="service-empty-state" data-category-rule-empty><span class="material-symbols-rounded">category</span><strong>No menu categories configured</strong><p>Add menu categories before creating dishes.</p></div>`;
}

function renderServiceSectionHeading(icon, title, description = "", action = "", level = "h4") {
  return `<div class="service-section-heading"><div class="service-section-copy"><${level}><span class="material-symbols-rounded service-section-icon" aria-hidden="true">${esc(icon)}</span>${esc(title)}</${level}>${description ? `<p>${esc(description)}</p>` : ""}</div>${action ? `<div class="service-inline-actions">${action}</div>` : ""}</div>`;
}

function renderServingStyleManager(service = {}) {
  const savedStyles = servingStylesForService(service);
  const selected = new Set(savedStyles.filter(style => style.status !== "inactive").map(style => normalize(style.style_name)));
  const savedByName = new Map(savedStyles.map(style => [normalize(style.style_name), style]));
  const customStyles = savedStyles.filter(style => !DEFAULT_SERVING_STYLES.some(name => normalize(name) === normalize(style.style_name)));
  return `
    <div class="catering-style-manager">
      <div class="catering-style-manager-head">
        <div class="catering-style-manager-title"><span class="catering-style-count" data-serving-style-count>${selected.size} enabled</span></div>
        <p class="field-help">Select the serving options customers may choose during package booking.</p>
      </div>
      <div class="catering-style-grid service-choice-grid">
        ${DEFAULT_SERVING_STYLES.map((style, index) => `
          <label class="catering-style-chip service-choice-card">
            <input type="checkbox" class="service-serving-style" value="${esc(style)}" data-id="${esc(firstValue(savedByName.get(normalize(style)), ["id"], ""))}" ${selected.has(normalize(style)) ? "checked" : ""}>
            <span class="catering-style-name">${esc(style)}</span><span class="service-choice-status" aria-hidden="true"><span class="material-symbols-rounded">check</span>Enabled</span>
            <span class="catering-style-order">Order<input type="number" class="service-serving-style-sort" min="0" step="1" value="${Number(firstValue(savedByName.get(normalize(style)), ["sort_order"], index))}"></span>
          </label>
        `).join("")}
      </div>
      <div id="customServingStyles" class="catering-custom-style-list">
        ${customStyles.map((style, index) => `
          <span class="catering-style-custom-chip" data-custom-style>
            <input type="hidden" class="service-custom-serving-style" value="${esc(style.style_name)}" data-id="${esc(firstValue(style, ["id"], ""))}" data-status="${esc(firstValue(style, ["status"], "active"))}" data-sort-order="${Number(style.sort_order || index + 10)}">
            <span class="catering-custom-indicator">Custom</span><span class="catering-style-name">${esc(style.style_name)}</span>
            <select class="service-custom-serving-style-status" aria-label="${esc(style.style_name)} status"><option value="active"${firstValue(style, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(style, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select>
            <input type="number" class="service-custom-serving-style-sort" min="0" step="1" aria-label="${esc(style.style_name)} position" value="${Number(firstValue(style, ["sort_order"], index + 10))}">
            <button type="button" class="icon-button" data-remove-custom-style aria-label="Remove ${esc(style.style_name)}"><span class="material-symbols-rounded">close</span></button>
          </span>
        `).join("")}
      </div>
      <div class="catering-custom-style-add">
        <input type="text" id="customServingStyleInput" aria-label="Custom serving style" placeholder="Add custom style">
        <button type="button" class="row-action" id="addCustomServingStyle"><span class="material-symbols-rounded">add</span>Add Style</button>
      </div>
    </div>
  `;
}

function updateServingStyleCount(formRoot = $("#serviceForm")) {
  if (!formRoot) return;
  const predefinedCount = $all(".service-serving-style", formRoot)
    .filter(input => input.checked && !input.disabled).length;
  const customCount = $all(".service-custom-serving-style", formRoot)
    .filter(input => !input.disabled && normalize(input.dataset.status || "active") !== "inactive").length;
  const count = $("[data-serving-style-count]", formRoot);
  if (count) count.textContent = `${predefinedCount + customCount} enabled`;
}

const PHOTOGRAPHY_COVERAGE_SUGGESTIONS = ["Photography Only", "Videography Only", "Photo and Video", "Same-Day Edit", "Prenup / Pre-event Shoot", "Drone Coverage", "Photobooth"];
const PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS = ["photos", "videos", "minutes", "files", "copies", "album", "gallery", "clips"];
const PHOTOGRAPHY_DELIVERABLE_TEMPLATES = {
  "edited-photos": { deliverable_name: "Edited Photos", default_quantity: 100, unit: "photos" },
  "highlight-video": { deliverable_name: "Highlight Video", default_quantity: 5, unit: "minutes" },
  "full-event-video": { deliverable_name: "Full Event Video", default_quantity: 1, unit: "videos" },
  "online-gallery": { deliverable_name: "Online Gallery", default_quantity: 1, unit: "gallery" }
};

function renderPhotographyDeliverableEmptyState() {
  return `<div class="photography-deliverables-empty service-empty-state" data-photography-deliverables-empty><span class="material-symbols-rounded" aria-hidden="true">collections_bookmark</span><strong>No deliverables added</strong><p>Add at least one deliverable, such as Edited Photos or Highlight Video, before saving an active photography service.</p><div class="photography-deliverable-quick-actions service-inline-actions"><button type="button" class="row-action" data-add-photo-deliverable>Add Deliverable</button><button type="button" class="row-action" data-add-photo-deliverable-template="edited-photos">Quick-add Edited Photos</button><button type="button" class="row-action" data-add-photo-deliverable-template="highlight-video">Quick-add Highlight Video</button><button type="button" class="row-action" data-add-photo-deliverable-template="full-event-video">Quick-add Full Event Video</button><button type="button" class="row-action" data-add-photo-deliverable-template="online-gallery">Quick-add Online Gallery</button></div></div>`;
}

function refreshPhotographyDeliverableEmptyState() {
  const list = $("#photographyDeliverableList");
  if (!list) return;
  const hasCards = Boolean(list.querySelector("[data-photography-deliverable]"));
  const empty = list.querySelector("[data-photography-deliverables-empty]");
  if (hasCards && empty) empty.remove();
  if (!hasCards && !empty) list.innerHTML = renderPhotographyDeliverableEmptyState();
}

function addPhotographyDeliverableCard(template = {}) {
  const list = $("#photographyDeliverableList");
  if (!list) return;
  list.querySelector("[data-photography-deliverables-empty]")?.remove();
  list.insertAdjacentHTML("beforeend", renderPhotographyDeliverable({ ...template, status: "active", is_included: 1, is_optional_addon: 0 }));
  const card = list.lastElementChild;
  syncAdminRequiredFields(card || list);
  document.querySelector("[data-photography-deliverables-section]")?.classList.remove("has-validation-error");
  $(".photo-deliverable-name", card)?.focus();
}

function focusPhotographyDeliverablesError() {
  const section = document.querySelector("[data-photography-deliverables-section]");
  if (!section) return;
  section.classList.add("has-validation-error");
  section.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const emptyName = $all("[data-photography-deliverable] .photo-deliverable-name", section).find(input => !input.value.trim());
  const addButton = $("#addPhotographyDeliverable", section) || $("[data-add-photo-deliverable]", section);
  (emptyName || addButton)?.focus();
}

function clearPhotographyDeliverablesError() {
  const section = document.querySelector("[data-photography-deliverables-section]");
  if (!section) return;
  const hasActiveDeliverable = $all("[data-photography-deliverable]", section).some(row =>
    $(".photo-deliverable-status", row)?.value === "active" && $(".photo-deliverable-name", row)?.value.trim()
  );
  if (hasActiveDeliverable) section.classList.remove("has-validation-error");
}

function photographyUnitValue(value = "") {
  const normalized = normalize(value);
  return PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS.includes(normalized) ? normalized : (value ? "other" : "");
}

function renderPhotographyUnitField(value = "") {
  const selected = photographyUnitValue(value);
  return `<select class="photo-deliverable-unit-choice"><option value="">Select unit</option>${PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS.map(unit => `<option value="${unit}"${selected === unit ? " selected" : ""}>${unit}</option>`).join("")}<option value="other"${selected === "other" ? " selected" : ""}>Other</option></select><input class="photo-deliverable-unit-custom" value="${esc(selected === "other" ? value : "")}" placeholder="Enter unit"${selected === "other" ? "" : " hidden"}>`;
}

function renderPhotographyManager(service = {}) {
  const coverage = asArray(firstValue(service, ["coverage_types"], []));
  const deliverables = asArray(firstValue(service, ["deliverables"], []));
  const addCoverage = `<button type="button" class="row-action" id="addPhotographyCoverage"><span class="material-symbols-rounded">add</span>Add Coverage</button>`;
  const addDeliverable = `<button type="button" class="row-action" id="addPhotographyDeliverable"><span class="material-symbols-rounded">add</span>Add Deliverable</button>`;
  return `<section class="service-form-subsection">${renderServiceSectionHeading("photo_camera", "Coverage Types", "Choose the photography and video coverage customers can book.", addCoverage, "h5")}<div class="photography-coverage-suggestions service-inline-actions">${PHOTOGRAPHY_COVERAGE_SUGGESTIONS.map(name=>`<button type="button" class="row-action" data-add-photo-suggestion="${esc(name)}">${esc(name)}</button>`).join("")}</div><div id="photographyCoverageList" class="photography-coverage-list">${coverage.map(renderPhotographyCoverage).join("")}</div></section><section class="service-form-subsection photography-deliverables-section" data-photography-deliverables-section>${renderServiceSectionHeading("collections_bookmark", "Deliverables", "List the files, photos, videos, albums, or outputs the customer will receive.", addDeliverable, "h5")}<p class="field-help photography-deliverable-note">An active Photography & Video service needs at least one active deliverable. Coverage Types do not count as deliverables.</p><div id="photographyDeliverableList" class="photography-deliverable-list">${deliverables.length ? deliverables.map(renderPhotographyDeliverable).join("") : renderPhotographyDeliverableEmptyState()}</div></section>`;
}

function photographyCoverageCode(value = "") {
  return String(value || "").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function renderPhotographyCoverage(row = {}) {
  const name = firstValue(row, ["coverage_name"], "");
  const code = firstValue(row, ["coverage_code"], "");
  return `<div class="photography-coverage-row coverage-entry service-record-card" data-photography-coverage><input type="hidden" class="photo-coverage-id" value="${esc(firstValue(row,["id"],""))}"><div class="coverage-entry-fields"><div class="coverage-field-group"><label><span class="field-label-text">Coverage Name<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span></label><input class="photo-coverage-name" value="${esc(name)}" required aria-required="true"></div><div class="coverage-field-group"><label><span class="field-label-text">Internal Code</span></label><input class="photo-coverage-code" value="${esc(code || photographyCoverageCode(name))}" data-manual-code="${code ? "1" : "0"}" placeholder="wedding-full-day"><small class="field-help">Used internally to identify this option, such as wedding-full-day.</small></div></div><div class="coverage-entry-actions service-inline-actions"><div class="coverage-status-field"><label><span class="field-label-text">Status</span></label><select class="photo-coverage-status"><option value="active"${firstValue(row,["status"],"active")==="active"?" selected":""}>Active</option><option value="inactive"${firstValue(row,["status"],"")==="inactive"?" selected":""}>Inactive</option></select></div><button type="button" class="row-action danger remove-coverage-btn" data-remove-photo-coverage aria-label="Remove coverage ${esc(name || "Coverage")}"><span class="material-symbols-rounded">close</span>Remove</button></div></div>`;
}

function renderPhotographyDeliverable(row = {}) {
  const isAddon = Boolean(firstValue(row, ["is_optional_addon"], false));
  return `<article class="photography-deliverable-card service-record-card" data-photography-deliverable><input type="hidden" class="photo-deliverable-id" value="${esc(firstValue(row,["id"],""))}"><div class="photography-deliverable-header"><label><span class="field-label-text">Deliverable Name<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span><input class="photo-deliverable-name" value="${esc(firstValue(row,["deliverable_name"],""))}" required aria-required="true"></label><label><span class="field-label-text">Status</span><select class="photo-deliverable-status"><option value="active"${firstValue(row,["status"],"active")==="active"?" selected":""}>Active</option><option value="inactive"${firstValue(row,["status"],"")==="inactive"?" selected":""}>Inactive</option></select></label><button type="button" class="row-action danger remove-deliverable-btn" data-remove-photo-deliverable aria-label="Remove deliverable ${esc(firstValue(row,["deliverable_name"],"deliverable"))}"><span class="material-symbols-rounded">delete</span>Remove</button></div><div class="photography-deliverable-details"><label><span class="field-label-text">Default Quantity</span><input type="number" class="photo-deliverable-quantity" min="0" placeholder="Example: 150" value="${esc(firstValue(row,["default_quantity"],""))}"></label><label><span class="field-label-text">Unit</span>${renderPhotographyUnitField(firstValue(row,["unit"],""))}</label></div><label class="photography-deliverable-description"><span class="field-label-text">Description</span><textarea class="photo-deliverable-description-input" rows="2" placeholder="Describe the files or output the customer receives.">${esc(firstValue(row,["description"],""))}</textarea></label><div class="photography-deliverable-options service-choice-grid"><label class="switch-field"><input type="checkbox" class="photo-deliverable-included" ${firstValue(row,["is_included"],true) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Included in base price</span></label><label class="switch-field"><input type="checkbox" class="photo-deliverable-addon" ${isAddon ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Available as optional add-on</span></label></div><label class="photo-deliverable-addon-price-field"${isAddon ? "" : " hidden"}><span class="field-label-text">Add-on Price</span><span class="input-with-unit currency-input"><span>₱</span><input type="number" class="photo-deliverable-addon-price" min="0" step="0.01" value="${esc(firstValue(row,["addon_price"],""))}"${isAddon ? " required aria-required=\"true\"" : ""}><span>PHP</span></span></label></article>`;
}

function hostCodeFromName(value = "") {
  return String(value || "").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function hostRequiredLabel(text) {
  return `<span class="field-label-text">${esc(text)}<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span>`;
}

function renderHostOptionGroup(group = {}) {
  const name = firstValue(group, ["group_name"], "");
  const displayName = firstValue(group, ["host_display_name"], name);
  const key = normalize(name);
  const isAddon = key === "optional add-ons";
  const options = asArray(firstValue(group, ["options"], []));
  const presets = hostOptionPresets[key] || [];
  const icon = { "supported event types": "event", "hosting styles": "record_voice_over", languages: "translate", "optional add-ons": "add_circle" }[key] || "tune";
  const description = { "supported event types": "Enable the event types this Host / Emcee can handle. The booking uses the existing Event Type.", "hosting styles": "Select all hosting styles this Host / Emcee can offer. The customer will choose one during booking.", languages: "Enable the languages this Host / Emcee can use. The customer will choose one during booking.", "optional add-ons": "Add optional hosting upgrades customers may select." }[key] || "";
  const required = key === "hosting styles" || key === "languages";
  const mode = isAddon || key === "supported event types" ? "multiple" : "single";
  return `<article class="structured-option-group host-fixed-option-group${key === "hosting styles" ? " host-hosting-styles-group" : ""}" data-structured-group data-group-id="${esc(firstValue(group, ["id"], ""))}"><div class="section-title-row"><h5><span class="material-symbols-rounded">${icon}</span>${esc(displayName)}${required ? '<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>' : ""}</h5></div><p class="host-section-description">${esc(description)}</p><input type="hidden" class="structured-group-name" value="${esc(name)}"><input type="hidden" class="structured-group-code" value="${esc(firstValue(group, ["group_code"], hostCodeFromName(name)))}"><input type="hidden" class="structured-group-mode" value="${mode}"><input type="hidden" class="structured-group-required" value="${required ? 1 : 0}"><input type="hidden" class="structured-group-min" value="${required ? 1 : ""}"><input type="hidden" class="structured-group-max" value="${required ? 1 : ""}"><input type="hidden" class="structured-group-status" value="active"><div class="host-option-preset-chips" data-host-option-preset-group="${esc(key)}" aria-label="Predefined choices">${presets.map(value => `<button type="button" class="host-preset-chip" data-host-option-preset-value="${esc(value)}">${esc(value)}</button>`).join("")}</div><div class="structured-options-list">${options.map(option => renderHostSimpleOption(option, name)).join("")}</div><button type="button" class="row-action host-add-option-button" data-add-structured-option><span class="material-symbols-rounded">add</span>${isAddon ? "Add Optional Add-on" : "Add Option"}</button></article>`;
}

const HOST_ADDON_UNIT_OPTIONS = [
  { value: "per event", label: "per event" },
  { value: "per hour", label: "per hour" },
  { value: "per additional host", label: "per additional host" },
  { value: "per session", label: "per session" },
  { value: "fixed rate", label: "fixed rate" },
];

function hostAddonUnitState(value = "") {
  const raw = String(value || "").trim();
  const option = HOST_ADDON_UNIT_OPTIONS.find(item => hostComparableValue(item.value) === hostComparableValue(raw));
  return option ? { choice: option.value, customValue: "" } : { choice: raw ? "custom" : "", customValue: raw };
}

function renderHostAddonOption(option = {}) {
  const name = firstValue(option, ["option_name"], "");
  const savedCode = firstValue(option, ["option_code"], "");
  const unitState = hostAddonUnitState(firstValue(option, ["unit"], ""));
  return `<div class="structured-option-row host-simple-option-row host-addon-option-row${firstValue(option, ["status"], "active") === "inactive" ? " is-inactive" : ""}" data-structured-option data-option-id="${esc(firstValue(option, ["id"], ""))}"><div class="structured-option-fields host-addon-option-fields"><label class="host-addon-name-field">${hostRequiredLabel("Add-on Name")}<input class="structured-option-name" value="${esc(name)}" required></label><label class="host-addon-status-field"><span class="field-label-text">Status</span><select class="structured-option-status"><option value="active"${firstValue(option, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(option, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label><label class="wide"><span class="field-label-text">Description</span><input class="structured-option-description" value="${esc(firstValue(option, ["description"], ""))}"></label><label><span class="field-label-text">Additional Price</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" class="structured-option-price" min="0" step="0.01" value="${esc(firstValue(option, ["addon_price"], ""))}"></span></label><label><span class="field-label-text">Pricing Unit</span><select class="structured-option-unit-choice" data-host-addon-unit-choice><option value="">Select a unit</option>${HOST_ADDON_UNIT_OPTIONS.map(item => `<option value="${esc(item.value)}"${unitState.choice === item.value ? " selected" : ""}>${esc(item.label)}</option>`).join("")}<option value="custom"${unitState.choice === "custom" ? " selected" : ""}>Custom</option></select><input class="structured-option-unit" type="hidden" value="${esc(unitState.customValue || unitState.choice)}"><input class="structured-option-unit-custom" value="${esc(unitState.customValue)}" placeholder="Enter a pricing unit"${unitState.choice === "custom" ? "" : " hidden"}></label><input type="hidden" class="structured-option-quantity" value="${esc(firstValue(option, ["default_quantity"], ""))}"><input type="hidden" class="structured-option-default" value="${firstValue(option, ["is_default"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-included" value="${firstValue(option, ["is_included"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-addon" value="1"><input type="hidden" class="structured-option-code" value="${esc(savedCode || hostCodeFromName(name))}" data-manual-code="${savedCode ? "1" : "0"}"></div><div class="row-actions structured-option-actions"><button type="button" class="row-action danger" data-remove-structured-option aria-label="Remove option">Remove</button></div></div>`;
}

function renderHostSimpleOption(option = {}, groupName = "") {
  const name = firstValue(option, ["option_name"], "");
  const savedCode = firstValue(option, ["option_code"], "");
  const key = normalize(groupName);
  if (key === "optional add-ons") return renderHostAddonOption(option);
  const label = key === "supported event types" ? "Event Type" : key === "languages" ? "Language Name" : "Hosting Style";
  return `<div class="structured-option-row host-simple-option-row${firstValue(option, ["status"], "active") === "inactive" ? " is-inactive" : ""}" data-structured-option data-option-id="${esc(firstValue(option, ["id"], ""))}"><div class="structured-option-fields host-simple-option-fields"><label>${hostRequiredLabel(label)}<input class="structured-option-name" value="${esc(name)}" required></label><input type="hidden" class="structured-option-description" value="${esc(firstValue(option, ["description"], ""))}"><input type="hidden" class="structured-option-quantity" value="${esc(firstValue(option, ["default_quantity"], ""))}"><input type="hidden" class="structured-option-unit" value="${esc(firstValue(option, ["unit"], ""))}"><input type="hidden" class="structured-option-default" value="${firstValue(option, ["is_default"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-included" value="${firstValue(option, ["is_included"], true) ? "1" : "0"}"><input type="hidden" class="structured-option-addon" value="0"><input type="hidden" class="structured-option-price" value="${esc(firstValue(option, ["addon_price"], ""))}"><input type="hidden" class="structured-option-code" value="${esc(savedCode || hostCodeFromName(name))}" data-manual-code="${savedCode ? "1" : "0"}"><label>Status<select class="structured-option-status"><option value="active"${firstValue(option, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(option, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label></div><div class="row-actions structured-option-actions"><button type="button" class="row-action danger" data-remove-structured-option aria-label="Remove option">Remove</button></div></div>`;
}
function isHostSimpleOptionGroup(groupName = "") {
  return ["hosting styles", "languages", "supported event types", "optional add-ons"].includes(normalize(groupName));
}
function renderHostOptionManager(service = {}) {
  const savedGroups = asArray(firstValue(service, ["option_groups"], [])).filter(group => normalize(firstValue(group, ["group_name"], "")) !== "special program requests");
  const groupDefinitions = [
    ["Supported Event Types", "supported event types", "supported-event-types"],
    ["Available Hosting Styles", "hosting styles", "hosting-styles"],
    ["Available Languages", "languages", "languages"],
    ["Optional Add-ons", "optional add-ons", "optional-addons"]
  ];
  const groups = groupDefinitions.map(([displayName, key, code]) => {
    const saved = savedGroups.find(group => { const savedName = normalize(firstValue(group, ["group_name"], "")); return savedName === key || (key === "hosting styles" && savedName === "available hosting styles") || (key === "languages" && savedName === "available languages"); });
    return { ...(saved || {}), host_display_name: displayName, group_name: key === "hosting styles" ? "Hosting Styles" : key === "languages" ? "Languages" : key === "optional add-ons" ? "Optional Add-ons" : "Supported Event Types", group_code: firstValue(saved || {}, ["group_code"], code), selection_mode: ["supported event types", "optional add-ons"].includes(key) ? "multiple" : "single", is_required: ["hosting styles", "languages"].includes(key) ? 1 : 0, min_selections: ["hosting styles", "languages"].includes(key) ? 1 : null, max_selections: ["hosting styles", "languages"].includes(key) ? 1 : null, status: "active", options: asArray(firstValue(saved || {}, ["options"], [])) };
  });
  return `<div class="management-form-subsection host-option-manager"><div class="section-title-row"><h5>Host / Emcee Customer Choices</h5></div><p class="field-help">Configure supported event types, available hosting styles, available languages, and optional add-ons. Customers choose their style and language during booking.</p><div id="hostOptionGroupList" class="structured-option-groups">${groups.map(renderHostOptionGroup).join("")}</div></div>`;
}

const hostOptionPresets = {
  "supported event types": ["Birthday Party", "Wedding", "Debut", "Corporate Event", "Kids Party", "Baptism / Christening", "Anniversary", "School Event", "Community Event", "Other"],
  "hosting styles": ["Formal", "Professional / Corporate", "Energetic / Masigla", "Interactive", "Kids-Friendly", "Casual / Relaxed", "Custom Style"],
  languages: ["Filipino / Tagalog", "English", "Taglish", "Bilingual: English and Filipino", "Cebuano", "Ilocano", "Custom Language"],
  "optional add-ons": ["Additional Host", "Extended Hosting Hours", "Custom Script Preparation", "Program Rehearsal", "Games and Activity Materials", "On-site Program Coordination"],
};

function hostPresetKey(value = "") {
  return normalize(value).replace(/\s+/g, " ");
}

function syncHostOptionPresetChips(formRoot = $("#serviceForm")) {
  if (!formRoot) return;
  $all("[data-structured-group]", formRoot).forEach(group => {
    const name = hostPresetKey($(".structured-group-name", group)?.value);
    const presets = hostOptionPresets[name];
    const sectionTitle = group.querySelector(".section-title-row h5");
    const groupIcons = { "supported event types": "event", "hosting styles": "record_voice_over", languages: "translate", "optional add-ons": "add_circle" };
    if (sectionTitle && groupIcons[name]) { const heading = { "supported event types": "Supported Event Types", "hosting styles": "Available Hosting Styles", languages: "Available Languages", "optional add-ons": "Optional Add-ons" }[name] || $(".structured-group-name", group)?.value || name; sectionTitle.innerHTML = `<span class="material-symbols-rounded">${groupIcons[name]}</span>${esc(heading)}${["hosting styles", "languages"].includes(name) ? '<span class="required-marker" aria-hidden="true">*</span>' : ""}`; }
    group.querySelector(".host-option-preset-chips")?.remove();
    if (presets) {
      const title = group.querySelector(".section-title-row");
      title?.insertAdjacentHTML("afterend", `<div class="host-option-preset-chips" data-host-option-preset-group="${esc(name)}" aria-label="Predefined choices">${presets.map(value => `<button type="button" class="host-preset-chip" data-host-option-preset-value="${esc(value)}">${esc(value)}</button>`).join("")}</div>`);
    }
    const list = $(".structured-options-list", group);
    const options = $all("[data-structured-option]", group);
    list?.querySelector("[data-host-group-empty]")?.remove();
    if (!options.length && presets) {
      const empty = {
        "supported event types": ["No supported event types added", "Choose the event types this Host / Emcee can handle."],
        "hosting styles": ["No hosting styles selected", "Choose a predefined style above or add a custom hosting style."],
        languages: ["No languages added", "Choose the languages available for this Host / Emcee service."],
        "optional add-ons": ["No optional add-ons added", "Add paid or free hosting upgrades customers may select."],
      }[name];
      if (empty) list?.insertAdjacentHTML("afterbegin", `<div class="host-group-empty" data-host-group-empty><strong>${esc(empty[0])}</strong><span>${esc(empty[1])}</span><button type="button" class="row-action" data-add-structured-option><span class="material-symbols-rounded">add</span>Add Option</button></div>`);
    }
    const existing = new Set(options.map(option => hostPresetKey($(".structured-option-name", option)?.value)));
    group.querySelectorAll("[data-host-option-preset-value]").forEach(button => {
      const added = existing.has(hostPresetKey(button.dataset.hostOptionPresetValue));
      button.classList.toggle("is-selected", added);
      button.disabled = added;
    });
  });
}

function collectStructuredOptionGroups(formRoot = $("#serviceForm")) {
  if (!formRoot) return [];
  const checkboxOrValue = element => element?.type === "checkbox" ? (element.checked ? 1 : 0) : (element?.value === "1" ? 1 : 0);
  const unitValue = option => {
    const choice = $(".structured-option-unit-choice", option)?.value || "";
    if (choice === "custom") return $(".structured-option-unit-custom", option)?.value.trim() || "";
    return choice || $(".structured-option-unit", option)?.value.trim() || "";
  };
  return $all("[data-structured-group]", formRoot).map((group, groupIndex) => {
    const name = $(".structured-group-name", group)?.value.trim() || "";
    const key = normalize(name);
    const required = ["hosting styles", "languages"].includes(key);
    return {
      id: Number(group.dataset.groupId) || undefined,
      group_name: name,
      group_code: $(".structured-group-code", group)?.value.trim() || hostCodeFromName(name),
      description: $(".structured-group-description", group)?.value.trim() || "",
      selection_mode: required ? "single" : "multiple",
      is_required: required ? 1 : 0,
      min_selections: required ? 1 : null,
      max_selections: required ? 1 : null,
      status: "active",
      sort_order: groupIndex,
      options: $all("[data-structured-option]", group).map((option, optionIndex) => ({
        id: Number(option.dataset.optionId) || undefined,
        option_name: $(".structured-option-name", option)?.value.trim() || "",
        option_code: $(".structured-option-code", option)?.value.trim() || hostCodeFromName($(".structured-option-name", option)?.value || ""),
        description: $(".structured-option-description", option)?.value.trim() || "",
        default_quantity: $(".structured-option-quantity", option)?.value === "" ? null : Number($(".structured-option-quantity", option)?.value),
        unit: unitValue(option),
        is_default: checkboxOrValue($(".structured-option-default", option)),
        is_included: checkboxOrValue($(".structured-option-included", option)),
        is_optional_addon: (checkboxOrValue($(".structured-option-addon", option)) || key === "optional add-ons") ? 1 : 0,
        addon_price: $(".structured-option-price", option)?.value === "" ? null : Number($(".structured-option-price", option)?.value),
        status: $(".structured-option-status", option)?.value || "active",
        sort_order: optionIndex,
      })),
    };
  });
}

function enhanceHostOptionEditor(formRoot = $("#serviceForm")) {
  syncHostOptionPresetChips(formRoot);
}


function validateHostServiceForm(groups, details, status) {
  const numbers = ["min_coverage_hours", "max_coverage_hours", "personnel_count", "max_audience", "overtime_rate"];
  if (numbers.some(field => details[field] != null && (!Number.isFinite(details[field]) || details[field] < 0))) return "Host numeric fields must be non-negative.";
  if (details.personnel_count != null && details.personnel_count < 1) return "Number of hosts must be at least 1 when provided.";
  if (details.min_coverage_hours != null && details.max_coverage_hours != null && details.min_coverage_hours > details.max_coverage_hours) return "Minimum hosting hours cannot exceed maximum hosting hours.";
  const names = new Set(); const codes = new Set(); let styles; let languages; let eventTypes;
  for (const group of groups) {
    const name = normalize(group.group_name); const code = normalize(group.group_code);
    if (!name || names.has(name)) return "Option group names must be unique."; names.add(name);
    if (code && codes.has(code)) return "Option group codes must be unique."; if (code) codes.add(code);
    const active = group.options.filter(option => option.status === "active" && normalize(option.option_name));
    if (group.is_required && group.status === "active" && !active.length) return "Required option groups need at least one active option.";
    if (group.min_selections != null && group.max_selections != null && group.min_selections > group.max_selections) return "Minimum selections cannot exceed maximum selections.";
    if (group.max_selections != null && group.max_selections > active.length) return "Maximum selections cannot exceed active option count.";
    if (group.selection_mode === "single" && group.max_selections != null && group.max_selections > 1) return "Single-selection groups cannot allow more than one option.";
    if (active.filter(option => option.is_default).length > 1 && group.selection_mode === "single") return "Single-selection groups may have only one active default option.";
    const optionNames = new Set();
    for (const option of group.options) { const optionName = normalize(option.option_name); if (!optionName) continue; if (optionNames.has(optionName)) return "Option names must be unique within each group."; optionNames.add(optionName); if (option.default_quantity != null && option.default_quantity < 0) return "Option quantities cannot be negative."; if (option.is_optional_addon && (option.addon_price == null || option.addon_price < 0)) return "Optional add-ons require a non-negative price."; if (option.is_optional_addon && option.is_included && option.addon_price > 0) return "Paid optional add-ons cannot also be included."; }
    if (group.status === "active" && name === "supported event types") eventTypes = group;
    if (group.status === "active" && name === "hosting styles") styles = group;
    if (group.status === "active" && name === "languages") languages = group;
  }
  if (normalize(status) === "active") {
    if (!eventTypes || !eventTypes.options.some(option => option.status === "active" && normalize(option.option_name))) return "Add at least one active Supported Event Type.";
    if (!styles || !styles.is_required || styles.selection_mode !== "single" || styles.min_selections !== 1 || styles.max_selections !== 1 || !styles.options.some(option => option.status === "active" && normalize(option.option_name))) return "Add at least one active Hosting Style and keep it as a required single selection.";
    if (!languages || !languages.is_required || languages.selection_mode !== "single" || languages.min_selections !== 1 || languages.max_selections !== 1 || !languages.options.some(option => option.status === "active" && normalize(option.option_name))) return "Add at least one active Language and keep it as a required single selection.";
  }
  return "";
}

const CLOWN_DETAIL_OPTIONS = Object.freeze({
  base_duration_hours: [{ value: "0.5", label: "30 minutes" }, { value: "0.75", label: "45 minutes" }, { value: "1", label: "1 hour" }, { value: "1.5", label: "1.5 hours" }, { value: "2", label: "2 hours" }],
  performers_included: [1, 2, 3, 4, 5].map(value => ({ value: String(value), label: `${value} performer${value === 1 ? "" : "s"}` })),
  main_performer_type: ["Clown", "Magician", "Clown and Magician", "Custom Performer Type"].map(value => ({ value, label: value })),
  recommended_audience: ["Toddlers: 2–4 years old", "Kids: 5–8 years old", "Pre-teens: 9–12 years old", "Mixed Children’s Ages", "Family / All Ages", "Custom Audience"].map(value => ({ value, label: value })),
  minimum_performance_space: ["Small area: approximately 3 × 3 meters", "Medium area: approximately 4 × 4 meters", "Large area: approximately 5 × 5 meters", "Depends on performance", "Custom Space Requirement"].map(value => ({ value, label: value })),
  sound_microphone_requirement: ["No sound system required", "Venue provides microphone", "Venue provides sound system", "Performer provides microphone", "Depends on venue", "Custom Sound Requirement"].map(value => ({ value, label: value })),
  venue_suitability: ["Indoor", "Outdoor", "Indoor or Outdoor", "Depends on Venue", "Custom Requirement"].map(value => ({ value, label: value })),
  transportation_policy: ["Transportation included", "Additional fee outside service area", "Customer provides transportation", "Depends on event location", "Not applicable", "Custom Transportation Policy"].map(value => ({ value, label: value })),
});

function isClownMagicianService(serviceOrCategory = "") {
  return normalizeAdminServiceCategory(typeof serviceOrCategory === "object" ? firstValue(serviceOrCategory, ["category"], "") : serviceOrCategory) === "Clown / Magician";
}

function clownServiceSchema(service = {}) {
  const raw = firstValue(service, ["customer_options_schema"], "");
  if (raw && typeof raw === "object") return raw;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function clownChoiceState(value, options = []) {
  const raw = String(value ?? "").trim();
  if (!raw) return { choice: "", customValue: "" };
  const match = options.find(option => normalize(option.value) === normalize(raw) || normalize(option.label) === normalize(raw));
  return match ? { choice: match.value, customValue: "" } : { choice: "custom", customValue: raw };
}

function renderClownChoiceField(name, label, value, { type = "text", unit = "", placeholder = "Enter a custom value." } = {}) {
  const options = CLOWN_DETAIL_OPTIONS[name] || [];
  const customOption = options.find(option => normalize(option.value).startsWith("custom"));
  const presetOptions = options.filter(option => option !== customOption);
  const state = clownChoiceState(value, presetOptions);
  return `<label class="host-choice-field clown-choice-field"><span class="field-label-text">${esc(label)}</span><select name="clown_${esc(name)}_choice" data-clown-choice="${esc(name)}"><option value="">Select an option</option>${presetOptions.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>${esc(customOption?.label || "Custom")}</option></select><span class="host-custom-number" data-clown-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><span class="input-with-unit"><input type="${type}" name="clown_${esc(name)}_custom" value="${esc(state.customValue)}" placeholder="${esc(placeholder)}"${type === "number" ? " min=\"0\" step=\"0.25\"" : ""}${state.choice === "custom" ? " required aria-required=\"true\"" : ""}>${unit ? `<span>${esc(unit)}</span>` : ""}</span></span></label>`;
}

function renderClownEventAvailability() {
  return `<section class="service-form-subsection clown-event-availability">${renderServiceSectionHeading("event", "Event Availability", "This event restriction is fixed for every Clown / Magician service.", "", "h5")}<div class="host-switch-card clown-event-info-card"><span class="material-symbols-rounded" aria-hidden="true">cake</span><span class="host-switch-copy"><strong>Kids’ Birthday Events Only</strong><small>This service is intended for children’s birthday parties and kid-focused birthday celebrations.</small></span></div></section>`;
}

function renderStructuredOptionForGroup(groupName, option = {}) {
  const key = normalize(groupName);
  if (key === "optional add-ons") return renderHostAddonOption(option);
  return renderHostSimpleOption(option, groupName);
}

function renderClownDetailsForm(service = {}) {
  const schema = clownServiceSchema(service);
  const details = schema.performance_details || schema.details || {};
  const duration = details.base_duration_hours ?? firstValue(service, ["min_coverage_hours"], "");
  const performers = details.performers_included ?? firstValue(service, ["personnel_count"], "");
  return `<fieldset class="management-form-section service-category-panel clown-fields service-category-fieldset" data-service-category-section data-service-category="Clown / Magician" data-clown-schema="${esc(JSON.stringify(schema))}" hidden disabled>${renderServiceSectionHeading("theater_comedy", "Clown / Magician Details", "Configure the performance setup and optional customer preparation notes.")}<section class="service-form-subsection">${renderServiceSectionHeading("theater_comedy", "Performance Details", "Set the included performance, audience, venue, equipment, and travel details.", "", "h5")}<div class="management-form-grid host-detail-grid clown-detail-grid">${renderClownChoiceField("base_duration_hours", "Base Performance Duration", duration, { type: "number", unit: "hours", placeholder: "Example: 1.5" })}${renderClownChoiceField("performers_included", "Performers Included", performers, { type: "number", unit: "people", placeholder: "Example: 2" })}${renderClownChoiceField("main_performer_type", "Main Performer Type", details.main_performer_type || "", { placeholder: "Describe the performer type." })}${renderClownChoiceField("recommended_audience", "Recommended Audience", details.recommended_audience || "", { placeholder: "Describe the recommended audience." })}${renderClownChoiceField("minimum_performance_space", "Minimum Performance Space", details.minimum_performance_space ?? firstValue(service, ["location_limit"], ""), { placeholder: "Describe the minimum performance area." })}${renderClownChoiceField("sound_microphone_requirement", "Sound / Microphone Requirement", details.sound_microphone_requirement ?? firstValue(service, ["equipment_notes"], ""), { placeholder: "Describe the sound or microphone requirement." })}${renderClownChoiceField("venue_suitability", "Venue Suitability", details.venue_suitability ?? firstValue(service, ["venue_requirements"], ""), { placeholder: "Describe the venue requirement." })}${renderClownChoiceField("transportation_policy", "Transportation Policy", details.transportation_policy ?? firstValue(service, ["transportation_policy"], ""), { placeholder: "Describe the transportation policy." })}<label><span class="field-label-text">Out-of-Area Charge</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="clown_out_of_area_charge" min="0" step="0.01" value="${esc(details.out_of_area_charge ?? "")}"></span></label><label><span class="field-label-text">Overtime Rate</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="clown_overtime_rate" min="0" step="0.01" value="${esc(details.overtime_rate ?? firstValue(service, ["overtime_rate"], ""))}"><span>per hour</span></span></label></div></section>${renderClownEventAvailability()}<section class="service-form-subsection clown-reference-settings">${renderServiceSectionHeading("upload_file", "Customer Notes and Reference", "The customer preparation information for this category is always optional.", "", "h5")}<div class="host-switch-card clown-reference-info-card"><span class="material-symbols-rounded" aria-hidden="true">upload_file</span><span class="host-switch-copy"><strong>Optional customer preparation details</strong><small>Customers may optionally send performance instructions, an inspiration image, both, or neither.</small></span></div></section></fieldset>`;
}

function clownFormValue(formData, name) {
  const choice = String(formData.get(`clown_${name}_choice`) || "");
  return (choice === "custom" ? String(formData.get(`clown_${name}_custom`) || "") : choice).trim();
}

function collectClownServiceConfiguration(form, formData) {
  let existingSchema = {};
  try { existingSchema = JSON.parse($(".clown-fields", form)?.dataset.clownSchema || "{}"); } catch { existingSchema = {}; }
  const baseDurationText = clownFormValue(formData, "base_duration_hours");
  const performersText = clownFormValue(formData, "performers_included");
  const performanceDetails = { base_duration_hours: baseDurationText === "" ? null : Number(baseDurationText), performers_included: performersText === "" ? null : Number(performersText), main_performer_type: clownFormValue(formData, "main_performer_type"), recommended_audience: clownFormValue(formData, "recommended_audience"), minimum_performance_space: clownFormValue(formData, "minimum_performance_space"), sound_microphone_requirement: clownFormValue(formData, "sound_microphone_requirement"), venue_suitability: clownFormValue(formData, "venue_suitability"), transportation_policy: clownFormValue(formData, "transportation_policy"), out_of_area_charge: formData.get("clown_out_of_area_charge") === "" ? null : Number(formData.get("clown_out_of_area_charge")), overtime_rate: formData.get("clown_overtime_rate") === "" ? null : Number(formData.get("clown_overtime_rate")) };
  const structuredDetails = { min_coverage_hours: performanceDetails.base_duration_hours, max_coverage_hours: performanceDetails.base_duration_hours, personnel_count: performanceDetails.performers_included, max_audience: null, program_assistance_included: 0, sound_system_required: 0, overtime_rate: performanceDetails.overtime_rate, location_limit: performanceDetails.minimum_performance_space, transportation_policy: performanceDetails.transportation_policy, venue_requirements: performanceDetails.venue_suitability, equipment_notes: performanceDetails.sound_microphone_requirement, requires_reference_image: 0, reference_image_label: "Optional Theme or Costume Image", reference_image_help_text: "Upload an image only when you have a costume, character, color theme, or show inspiration. You may also continue without an image." };
  return { schema: { ...existingSchema, version: 1, category: "Clown / Magician", supported_event_types: ["Birthday"], performance_choices: [], optional_addons: [], performance_details: performanceDetails }, structuredDetails, groups: [] };
}

function validateClownServiceForm(configuration) {
  const details = configuration.schema.performance_details;
  const numericValues = [details.base_duration_hours, details.performers_included, details.out_of_area_charge, details.overtime_rate].filter(value => value != null);
  if (numericValues.some(value => !Number.isFinite(value) || value < 0)) return "Performance duration, performer count, and charges must be non-negative.";
  if (details.base_duration_hours != null && details.base_duration_hours <= 0) return "Base Performance Duration must be greater than 0.";
  if (details.performers_included != null && (!Number.isInteger(details.performers_included) || details.performers_included < 1)) return "Performers Included must be at least 1.";
  return "";
}

const OPERATOR_CATEGORY_CONFIG = Object.freeze({
  "Sound Operator": {
    key: "sound_operator",
    prefix: "sound_operator",
    className: "sound-operator-fields",
    icon: "graphic_eq",
    scopeOptions: ["Sound Operator Only", "Sound System Setup and Operation", "Full Sound Equipment and Operator", "Custom Scope"],
    capabilities: [
      ["sound_system_included", "Sound System Included", "Speakers, cables, and the core sound system are included with the service."],
      ["mixer_included", "Mixer / Audio Console Included", "An audio mixer or console is supplied for managing the event sound."],
      ["microphones_included", "Microphones Included", "Wired or wireless microphones are supplied as part of the service."],
      ["speaker_setup_included", "Speaker Setup Included", "The operator will position and configure the speaker coverage for the venue."]
    ],
    eventDescription: "Sound operator services may be used for any event that requires managed audio and program sound support.",
    referenceTitle: "Customer Notes and Venue Reference",
    referenceDescription: "Customers may optionally send sound instructions, a venue or setup image, both, or neither."
  },
  "Light Operator": {
    key: "light_operator",
    prefix: "light_operator",
    className: "light-operator-fields",
    icon: "light_mode",
    scopeOptions: ["Light Operator Only", "Lighting Setup and Operation", "Lighting Programming and Operation", "Full Lighting Equipment and Operator", "Custom Scope"],
    capabilities: [
      ["lighting_equipment_included", "Lighting Equipment Included", "Lighting fixtures, stands, cables, and related equipment are included."],
      ["lighting_console_included", "Lighting Console Included", "A lighting console or controller is supplied for operating the setup."],
      ["setup_programming_included", "Setup and Programming Included", "The operator will prepare lighting scenes, cues, and program changes."],
      ["stage_lighting_included", "Stage Lighting Included", "Dedicated lighting for the stage or main program area is included."]
    ],
    eventDescription: "Light operator services may be used for any event that requires managed venue, stage, or program lighting.",
    referenceTitle: "Customer Notes and Venue Reference",
    referenceDescription: "Customers may optionally send lighting instructions, a venue or setup image, both, or neither."
  }
});

function operatorCategoryConfig(category = "") {
  return OPERATOR_CATEGORY_CONFIG[normalizeAdminServiceCategory(category)] || null;
}

function operatorServiceSchema(service = {}) {
  const raw = firstValue(service, ["customer_options_schema"], "");
  if (raw && typeof raw === "object") return raw;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

const OPERATOR_SHARED_CHOICES = Object.freeze({
  transportation_policy: ["Transportation Included", "Transportation Included Within Service Area", "Additional Transportation Fee May Apply", "Customer Provides Transportation", "Pickup and Drop-off Required", "Depends on Event Location", "Custom Transportation Policy"],
  power_requirement: ["Standard 220V Outlet", "Dedicated Electrical Outlet Required", "Multiple 220V Outlets Required", "Separate Electrical Circuit Recommended", "Generator or Backup Power Recommended", "Venue Power Assessment Required", "Customer / Venue Must Provide Power", "Custom Power Requirement"],
  minimum_setup_space: ["Small Control Area", "2 × 2 Meter Setup Area", "3 × 3 Meter Setup Area", "Dedicated Control Booth or Table", "Stage-Side Setup Area", "Venue Assessment Required", "Depends on Equipment Setup", "Custom Setup Space"],
  venue_requirements: ["Reliable Electrical Supply", "Early Venue Access", "Dedicated Setup Area", "Weather Protection for Outdoor Events", "Venue Permission Required", "Stage or Control Table Required", "Clear Cable Path Required", "Equipment Loading Access Required", "Venue Technical Contact Required", "No Special Venue Requirement", "Custom Venue Requirement"],
  technical_limitations: ["Venue Noise Restrictions", "Limited Electrical Capacity", "Outdoor Weather Limitations", "Limited Setup Access", "Limited Setup Time", "Equipment Coverage Limit", "Venue Size Limitation", "No Known Technical Limitation", "Custom Technical Limitation"],
  rigging_requirement: ["No Rigging Required", "Floor Stands Only", "Existing Venue Truss Required", "Ceiling Mounting Points Required", "Stage Truss Required", "Venue Approval Required", "Professional Rigger Required", "Depends on Lighting Setup", "Custom Rigging Requirement"],
  speaker_setup: ["Basic Front Speaker Setup", "Front Speakers with Subwoofer", "Front Speakers with Stage Monitors", "Full Venue Coverage Setup", "Stage and Audience Coverage", "Outdoor Speaker Setup", "Depends on Venue", "Custom Speaker Setup"],
  console_details: ["Basic DMX Controller", "Digital Lighting Console", "Software-Based Lighting Controller", "Venue Console Will Be Used", "Depends on Equipment", "Custom Lighting Console"],
  stage_lighting_setup: ["Basic Stage Wash", "Front Stage Lighting", "Stage Wash with Backlights", "Stage and Audience Lighting", "Program Cue Lighting", "Full Stage Lighting Setup", "Depends on Venue", "Custom Stage Lighting Setup"]
});

const OPERATOR_LEGACY_ALIASES = Object.freeze({
  transportation_policy: { "included within the city": "Transportation Included Within Service Area", "included within service area": "Transportation Included Within Service Area", "additional fee": "Additional Transportation Fee May Apply", "depends on location": "Depends on Event Location" },
  power_requirement: { "venue must provide power": "Customer / Venue Must Provide Power", "standard outlet": "Standard 220V Outlet", "dedicated outlet": "Dedicated Electrical Outlet Required" },
  minimum_setup_space: { "depends on venue": "Depends on Equipment Setup", "venue assessment": "Venue Assessment Required" },
  speaker_setup: { "depends on venue": "Depends on Venue" },
  console_details: { "depends on equipment": "Depends on Equipment" },
  stage_lighting_setup: { "depends on venue": "Depends on Venue" },
  rigging_requirement: { "depends on setup": "Depends on Lighting Setup" }
});

function operatorCustomChoice(options = []) {
  return options.find(option => normalize(option).startsWith("custom")) || "";
}

function operatorChoiceState(value, customValue, options, fieldName) {
  const raw = String(value ?? "").trim();
  const customOption = operatorCustomChoice(options);
  if (!raw) return { choice: "", customValue: String(customValue || "") };
  if (normalize(raw) === "custom" || normalize(raw) === normalize(customOption)) return { choice: "custom", customValue: String(customValue || "") };
  const exact = options.find(option => normalize(option) === normalize(raw));
  if (exact && exact !== customOption) return { choice: exact, customValue: String(customValue || "") };
  const alias = OPERATOR_LEGACY_ALIASES[fieldName]?.[normalize(raw)];
  if (alias) return { choice: alias, customValue: String(customValue || "") };
  return { choice: "custom", customValue: String(customValue || raw) };
}

function operatorMultiChoiceState(value, customValue, options, noValue) {
  const rawValues = Array.isArray(value) ? value : String(value || "").split(/\r?\n|,|;/).map(entry => entry.trim()).filter(Boolean);
  const customOption = operatorCustomChoice(options);
  const selected = [];
  const unknown = [];
  rawValues.forEach(raw => {
    const exact = options.find(option => normalize(option) === normalize(raw));
    if (exact && exact !== customOption) selected.push(exact);
    else if (normalize(raw) === "custom" || exact === customOption) selected.push("custom");
    else unknown.push(raw);
  });
  if (unknown.length) selected.push("custom");
  const unique = [...new Set(selected)];
  return { selected: unique.includes(noValue) ? [noValue] : unique, customValue: String(customValue || unknown.join("; ")) };
}

function operatorRequiredLabel(label, required = false) {
  return `<span class="field-label-text" data-operator-label>${esc(label)}${required ? '<span class="required-mark" aria-hidden="true">*</span>' : ""}</span>`;
}

function renderOperatorChoiceField({ prefix, name, label, value = "", customValue = "", options = [], required = false, customLabel = "Custom value", customMultiline = false, customRequired = false } = {}) {
  const state = operatorChoiceState(value, customValue, options, name);
  const customVisible = state.choice === "custom";
  const predefined = options.filter(option => option !== operatorCustomChoice(options));
  const customControl = customMultiline ? `<textarea name="${prefix}_custom_${name}" rows="3" placeholder="Enter a custom value.">${esc(state.customValue)}</textarea>` : `<input name="${prefix}_custom_${name}" value="${esc(state.customValue)}" placeholder="Enter a custom value.">`;
  return `<div class="operator-field-group" data-operator-choice-field="${name}" data-operator-required="${required ? "true" : "false"}" data-custom-required="${customRequired ? "true" : "false"}"><label>${operatorRequiredLabel(label, required)}<select name="${prefix}_${name}" data-operator-choice="${name}"${required ? ' required aria-required="true"' : ""}><option value="">Select an option</option>${predefined.map(option => `<option value="${esc(option)}"${state.choice === option ? " selected" : ""}>${esc(option)}</option>`).join("")}<option value="custom"${customVisible ? " selected" : ""}>Custom</option></select></label><div class="operator-custom-field" data-operator-custom-field="${name}"${customVisible ? "" : " hidden"}><label>${operatorRequiredLabel(customLabel, customVisible && customRequired)}${customControl}</label></div></div>`;
}

function renderOperatorMultiField({ prefix, name, label, value = [], customValue = "", options = [], noValue, customLabel, customRequired = false } = {}) {
  const state = operatorMultiChoiceState(value, customValue, options, noValue);
  const customVisible = state.selected.includes("custom");
  return `<div class="operator-multi-field wide" data-operator-multi-field="${name}" data-operator-exclusive-value="${esc(noValue)}" data-custom-required="${customRequired ? "true" : "false"}"><span class="field-label-text">${esc(label)}</span><div class="operator-multi-grid">${options.map(option => { const isCustom = option === operatorCustomChoice(options); const storedValue = isCustom ? "custom" : option; return `<label class="host-switch-card operator-multi-card"><input type="checkbox" name="${prefix}_${name}" value="${esc(storedValue)}" data-operator-multi="${name}"${state.selected.includes(storedValue) ? " checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>${esc(option)}</strong></span></label>`; }).join("")}</div><div class="operator-custom-field" data-operator-custom-field="${name}"${customVisible ? "" : " hidden"}><label>${operatorRequiredLabel(customLabel, customVisible && customRequired)}<textarea name="${prefix}_custom_${name}" rows="3" placeholder="Describe the custom requirement."${customVisible && customRequired ? ' required aria-required="true"' : ""}>${esc(state.customValue)}</textarea></label></div></div>`;
}

function renderOperatorCapability(prefix, capability, values = {}) {
  const [name, title, description] = capability;
  return `<label class="host-switch-card operator-capability-card"><input type="checkbox" name="${prefix}_${name}" data-operator-capability="${name}"${values[name] ? " checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>${esc(title)}</strong><small>${esc(description)}</small></span></label>`;
}

function renderOperatorDetailsForm(service = {}, category = "") {
  const config = operatorCategoryConfig(category);
  if (!config) return "";
  const schema = operatorServiceSchema(service);
  const values = schema[config.key] && typeof schema[config.key] === "object" ? schema[config.key] : {};
  const duration = values.duration ?? firstValue(service, ["min_coverage_hours"], "");
  const operators = values.operators_included ?? firstValue(service, ["personnel_count"], 1);
  const overtimeRate = values.overtime_rate ?? firstValue(service, ["overtime_rate"], "");
  const transportation = values.transportation_policy ?? firstValue(service, ["transportation_policy"], "");
  const capabilities = values.capabilities && typeof values.capabilities === "object" ? values.capabilities : {};
  const field = name => `${config.prefix}_${name}`;
  const dependent = (capability, content) => `<div class="management-form-grid operator-dependent-fields" data-operator-dependent="${capability}"${capabilities[capability] ? "" : " hidden"}>${content}</div>`;
  const requiredTextarea = (name, label, value, placeholder) => `<label class="wide">${operatorRequiredLabel(label, capabilities[name === "equipment_details" && config.key === "sound_operator" ? "sound_system_included" : "lighting_equipment_included"])}<textarea name="${field(name)}" rows="3" placeholder="${esc(placeholder)}" data-operator-conditional-control>${esc(value || "")}</textarea></label>`;
  const technicalOptions = config.key === "sound_operator"
    ? [...OPERATOR_SHARED_CHOICES.technical_limitations.slice(0, -2), "Microphone Range Limitation", "Speaker Coverage Limitation", "Sound Volume Restriction", ...OPERATOR_SHARED_CHOICES.technical_limitations.slice(-2)]
    : [...OPERATOR_SHARED_CHOICES.technical_limitations.slice(0, -2), "Ceiling Height Limitation", "Rigging Restriction", "Lighting Mounting Restriction", "Venue Lighting Restriction", ...OPERATOR_SHARED_CHOICES.technical_limitations.slice(-2)];
  const soundFields = config.key === "sound_operator" ? `${dependent("sound_system_included", requiredTextarea("equipment_details", "Included Sound Equipment", values.equipment_details, "List speakers, subwoofers, stands, cables, and other included sound equipment."))}${dependent("microphones_included", `<div class="wide operator-microphone-group" data-operator-microphone-group>${operatorRequiredLabel("Microphone Quantities", capabilities.microphones_included)}<div class="management-form-grid"><label><span class="field-label-text">Number of Wired Microphones</span><input type="number" name="${field("wired_microphones")}" data-operator-microphone-count min="0" step="1" value="${esc(values.wired_microphones ?? 0)}"></label><label><span class="field-label-text">Number of Wireless Microphones</span><input type="number" name="${field("wireless_microphones")}" data-operator-microphone-count min="0" step="1" value="${esc(values.wireless_microphones ?? 0)}"></label></div></div>`)}${dependent("speaker_setup_included", renderOperatorChoiceField({ prefix: config.prefix, name: "speaker_setup", label: "Speaker Setup Type", value: values.speaker_setup, customValue: values.custom_speaker_setup, options: OPERATOR_SHARED_CHOICES.speaker_setup, required: true, customLabel: "Custom Speaker Setup Description", customMultiline: true, customRequired: true }))}` : "";
  const lightFields = config.key === "light_operator" ? `${dependent("lighting_equipment_included", requiredTextarea("equipment_details", "Included Lighting Equipment", values.equipment_details, "List PAR lights, moving heads, spotlights, LED bars, stage wash, stands, and cables."))}${dependent("lighting_console_included", renderOperatorChoiceField({ prefix: config.prefix, name: "console_details", label: "Lighting Console Type", value: values.console_details, customValue: values.custom_console_details, options: OPERATOR_SHARED_CHOICES.console_details, required: true, customLabel: "Custom Lighting Console / Controller Details", customMultiline: true, customRequired: true }))}${dependent("stage_lighting_included", renderOperatorChoiceField({ prefix: config.prefix, name: "stage_lighting_setup", label: "Stage Lighting Setup", value: values.stage_lighting_setup, customValue: values.custom_stage_lighting_setup, options: OPERATOR_SHARED_CHOICES.stage_lighting_setup, required: true, customLabel: "Custom Stage Lighting Setup Description", customMultiline: true, customRequired: true }))}` : "";
  const riggingField = config.key === "light_operator" ? renderOperatorChoiceField({ prefix: config.prefix, name: "rigging_requirement", label: "Rigging or Mounting Requirement", value: values.rigging_requirement, customValue: values.custom_rigging_requirement, options: OPERATOR_SHARED_CHOICES.rigging_requirement, customLabel: "Custom Rigging or Mounting Requirement", customMultiline: true, customRequired: true }) : "";
  return `<fieldset class="management-form-section service-category-panel operator-fields ${config.className} service-category-fieldset" data-service-category-section data-service-category="${esc(category)}" data-operator-category="${esc(config.key)}" hidden disabled>${renderServiceSectionHeading(config.icon, `${category} Details`, "Configure the operator service, included capabilities, venue requirements, and optional customer preparation notes.")}<section class="service-form-subsection">${renderServiceSectionHeading("badge", "Operator Details", "Set the included duration, operator count, service scope, setup time, travel policy, and rates.", "", "h5")}<div class="management-form-grid host-detail-grid operator-detail-grid"><label>${operatorRequiredLabel("Base Service Duration", true)}<span class="input-with-unit"><input type="number" name="${field("duration")}" min="0.25" step="0.25" value="${esc(duration)}" placeholder="Example: 4" required aria-required="true"><span>hours</span></span></label><label>${operatorRequiredLabel(`${category === "Sound Operator" ? "Sound" : "Light"} Operators Included`, true)}<span class="input-with-unit"><input type="number" name="${field("operators_included")}" min="1" step="1" value="${esc(operators)}" placeholder="Example: 1" required aria-required="true"><span>people</span></span></label>${renderOperatorChoiceField({ prefix: config.prefix, name: "service_scope", label: "Service Scope", value: values.service_scope, customValue: values.custom_scope, options: config.scopeOptions, required: true, customLabel: "Custom Service Scope", customRequired: true })}<label>${operatorRequiredLabel("Setup Time Before Event", true)}<input name="${field("setup_time")}" value="${esc(values.setup_time || "")}" placeholder="Example: 2 hours before the event" required aria-required="true"></label>${renderOperatorChoiceField({ prefix: config.prefix, name: "transportation_policy", label: "Transportation Policy", value: transportation, customValue: values.custom_transportation_policy, options: OPERATOR_SHARED_CHOICES.transportation_policy, customLabel: "Custom Transportation Policy", customMultiline: true, customRequired: true })}<label><span class="field-label-text">Out-of-Area Charge</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="${field("out_of_area_charge")}" min="0" step="0.01" value="${esc(values.out_of_area_charge ?? "")}"></span></label><label><span class="field-label-text">Overtime Rate</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="${field("overtime_rate")}" min="0" step="0.01" value="${esc(overtimeRate)}"><span>per hour</span></span></label></div></section><section class="service-form-subsection">${renderServiceSectionHeading(config.icon, "Equipment and Venue Requirements", `Configure the ${category === "Sound Operator" ? "sound" : "lighting"} capabilities included and document the venue's technical requirements.`, "", "h5")}<div class="host-switch-grid operator-capability-grid">${config.capabilities.map(capability => renderOperatorCapability(config.prefix, capability, capabilities)).join("")}</div>${soundFields}${lightFields}<div class="management-form-grid operator-venue-grid">${renderOperatorChoiceField({ prefix: config.prefix, name: "power_requirement", label: "Power Requirement", value: values.power_requirement, customValue: values.custom_power_requirement, options: OPERATOR_SHARED_CHOICES.power_requirement, required: true, customLabel: "Custom Power Requirement", customMultiline: true, customRequired: true })}${renderOperatorChoiceField({ prefix: config.prefix, name: "minimum_setup_space", label: "Minimum Setup Space", value: values.minimum_setup_space, customValue: values.custom_minimum_setup_space, options: OPERATOR_SHARED_CHOICES.minimum_setup_space, required: true, customLabel: "Custom Minimum Setup Space", customMultiline: true, customRequired: true })}${riggingField}${renderOperatorMultiField({ prefix: config.prefix, name: "venue_requirements", label: "Customer / Venue Requirements", value: values.venue_requirements, customValue: values.custom_venue_requirement, options: OPERATOR_SHARED_CHOICES.venue_requirements, noValue: "No Special Venue Requirement", customLabel: "Custom Customer / Venue Requirement", customRequired: true })}${renderOperatorMultiField({ prefix: config.prefix, name: "technical_limitations", label: "Technical Limitations", value: values.technical_limitations, customValue: values.custom_technical_limitation, options: technicalOptions, noValue: "No Known Technical Limitation", customLabel: "Custom Technical Limitation", customRequired: true })}</div></section><section class="service-form-subsection operator-event-availability">${renderServiceSectionHeading("event_available", "Event Availability", "This operator service uses the Event Type already selected for the booking.", "", "h5")}<div class="host-switch-card operator-info-card"><span class="material-symbols-rounded" aria-hidden="true">event_available</span><span class="host-switch-copy"><strong>Available for All Event Types</strong><small>${esc(config.eventDescription)}</small></span></div></section><section class="service-form-subsection operator-reference-settings">${renderServiceSectionHeading("upload_file", config.referenceTitle, "The customer notes and venue reference for this category are always optional.", "", "h5")}<div class="host-switch-card operator-info-card"><span class="material-symbols-rounded" aria-hidden="true">upload_file</span><span class="host-switch-copy"><strong>Optional customer preparation details</strong><small>${esc(config.referenceDescription)}</small></span></div></section></fieldset>`;
}

function collectOperatorServiceConfiguration(form, formData, category) {
  const config = operatorCategoryConfig(category);
  if (!config) return null;
  const value = name => String(formData.get(`${config.prefix}_${name}`) || "").trim();
  const custom = name => String(formData.get(`${config.prefix}_custom_${name}`) || "").trim();
  const number = name => value(name) === "" ? null : Number(value(name));
  const multi = name => [...new Set(formData.getAll(`${config.prefix}_${name}`).map(entry => String(entry).trim()).filter(Boolean))];
  const resolved = name => value(name) === "custom" ? custom(name) : value(name);
  const capabilities = Object.fromEntries(config.capabilities.map(([name]) => [name, Boolean(form.elements[`${config.prefix}_${name}`]?.checked)]));
  const details = {
    duration: number("duration"), operators_included: number("operators_included"), service_scope: value("service_scope"), custom_scope: custom("service_scope"), setup_time: value("setup_time"), capabilities,
    equipment_details: value("equipment_details"), wired_microphones: number("wired_microphones") ?? 0, wireless_microphones: number("wireless_microphones") ?? 0,
    speaker_setup: value("speaker_setup"), custom_speaker_setup: custom("speaker_setup"), console_details: value("console_details"), custom_console_details: custom("console_details"), stage_lighting_setup: value("stage_lighting_setup"), custom_stage_lighting_setup: custom("stage_lighting_setup"),
    power_requirement: value("power_requirement"), custom_power_requirement: custom("power_requirement"), minimum_setup_space: value("minimum_setup_space"), custom_minimum_setup_space: custom("minimum_setup_space"), rigging_requirement: value("rigging_requirement"), custom_rigging_requirement: custom("rigging_requirement"),
    venue_requirements: multi("venue_requirements"), custom_venue_requirement: custom("venue_requirements"), technical_limitations: multi("technical_limitations"), custom_technical_limitation: custom("technical_limitations"), transportation_policy: value("transportation_policy"), custom_transportation_policy: custom("transportation_policy"), out_of_area_charge: number("out_of_area_charge"), overtime_rate: number("overtime_rate")
  };
  const resolvedMulti = (name, customName) => [...details[name].filter(entry => entry !== "custom"), details[name].includes("custom") ? details[customName] : ""].filter(Boolean).join("; ");
  const structuredDetails = { min_coverage_hours: details.duration, max_coverage_hours: details.duration, personnel_count: details.operators_included, max_audience: null, program_assistance_included: 0, sound_system_required: 0, overtime_rate: details.overtime_rate, location_limit: resolved("minimum_setup_space"), transportation_policy: resolved("transportation_policy"), venue_requirements: resolvedMulti("venue_requirements", "custom_venue_requirement"), equipment_notes: details.equipment_details, requires_reference_image: 0, reference_image_label: category === "Sound Operator" ? "Optional Venue or Setup Image" : "Optional Venue or Lighting Reference", reference_image_help_text: category === "Sound Operator" ? "Optionally upload an image of the venue, stage, or sound setup area." : "Optionally upload an image of the venue, stage, or preferred lighting setup." };
  return { schema: { version: 1, category, [config.key]: details }, structuredDetails, groups: [] };
}

function validateOperatorServiceForm(configuration, category, form) {
  const config = operatorCategoryConfig(category);
  const details = configuration?.schema?.[config?.key];
  const invalid = (message, name, custom = false) => ({ message, field: name ? form?.elements[`${config.prefix}_${custom ? "custom_" : ""}${name}`] : null });
  if (!config || !details) return invalid("Operator configuration is unavailable.");
  const numeric = [details.duration, details.operators_included, details.wired_microphones, details.wireless_microphones, details.out_of_area_charge, details.overtime_rate].filter(value => value != null);
  if (numeric.some(value => !Number.isFinite(value) || value < 0)) return invalid("Operator duration, quantities, and charges must be non-negative.", "duration");
  if (details.duration == null || details.duration <= 0) return invalid("Enter a valid Base Service Duration.", "duration");
  if (!Number.isInteger(details.operators_included) || details.operators_included < 1) return invalid(`${category === "Sound Operator" ? "Sound" : "Light"} Operators Included must be at least 1.`, "operators_included");
  if (!details.service_scope) return invalid("Select a service scope.", "service_scope");
  if (details.service_scope === "custom" && !details.custom_scope) return invalid("Enter the custom service scope.", "service_scope", true);
  if (!details.setup_time) return invalid("Enter the setup time before the event.", "setup_time");
  if (details.transportation_policy === "custom" && !details.custom_transportation_policy) return invalid("Enter the custom transportation policy.", "transportation_policy", true);
  if (!details.power_requirement) return invalid("Select a power requirement.", "power_requirement");
  if (details.power_requirement === "custom" && !details.custom_power_requirement) return invalid("Enter the custom power requirement.", "power_requirement", true);
  if (!details.minimum_setup_space) return invalid("Select the minimum setup space.", "minimum_setup_space");
  if (details.minimum_setup_space === "custom" && !details.custom_minimum_setup_space) return invalid("Enter the custom minimum setup space.", "minimum_setup_space", true);
  if (details.rigging_requirement === "custom" && !details.custom_rigging_requirement) return invalid("Enter the custom rigging or mounting requirement.", "rigging_requirement", true);
  if (details.venue_requirements.includes("custom") && !details.custom_venue_requirement) return invalid("Enter the custom customer or venue requirement.", "venue_requirements", true);
  if (details.technical_limitations.includes("custom") && !details.custom_technical_limitation) return invalid("Enter the custom technical limitation.", "technical_limitations", true);
  if (![details.wired_microphones, details.wireless_microphones].every(value => Number.isInteger(value) && value >= 0)) return invalid("Microphone quantities must be non-negative whole numbers.", "wired_microphones");
  if (details.capabilities.sound_system_included && !details.equipment_details) return invalid("Describe the included sound equipment.", "equipment_details");
  if (details.capabilities.microphones_included && details.wired_microphones + details.wireless_microphones <= 0) return invalid("Enter at least one wired or wireless microphone.", "wired_microphones");
  if (details.capabilities.speaker_setup_included && !details.speaker_setup) return invalid("Select the speaker setup type.", "speaker_setup");
  if (details.capabilities.speaker_setup_included && details.speaker_setup === "custom" && !details.custom_speaker_setup) return invalid("Describe the custom speaker setup.", "speaker_setup", true);
  if (details.capabilities.lighting_equipment_included && !details.equipment_details) return invalid("Describe the included lighting equipment.", "equipment_details");
  if (details.capabilities.lighting_console_included && !details.console_details) return invalid("Select the lighting console type.", "console_details");
  if (details.capabilities.lighting_console_included && details.console_details === "custom" && !details.custom_console_details) return invalid("Describe the custom lighting console.", "console_details", true);
  if (details.capabilities.stage_lighting_included && !details.stage_lighting_setup) return invalid("Select the stage lighting setup.", "stage_lighting_setup");
  if (details.capabilities.stage_lighting_included && details.stage_lighting_setup === "custom" && !details.custom_stage_lighting_setup) return invalid("Describe the custom stage lighting setup.", "stage_lighting_setup", true);
  return null;
}

function setOperatorControlRequired(control, required) {
  if (!control) return;
  control.required = required;
  if (required) control.setAttribute("aria-required", "true");
  else control.removeAttribute("aria-required");
  const label = control.closest("label")?.querySelector("[data-operator-label]");
  if (!label) return;
  label.querySelectorAll(".required-mark").forEach(marker => marker.remove());
  if (required) label.insertAdjacentHTML("beforeend", '<span class="required-mark" aria-hidden="true">*</span>');
}

function syncOperatorFormState(panel) {
  if (!panel || panel.disabled) return;
  $all("[data-operator-dependent]", panel).forEach(section => {
    const capability = panel.querySelector(`[data-operator-capability="${CSS.escape(section.dataset.operatorDependent)}"]`);
    const active = Boolean(capability?.checked);
    section.hidden = !active;
    $all("[data-operator-conditional-control]", section).forEach(control => setOperatorControlRequired(control, active));
  });
  $all("[data-operator-choice-field]", panel).forEach(field => {
    const select = $("[data-operator-choice]", field);
    const dependent = field.closest("[data-operator-dependent]");
    const fieldActive = !dependent || !dependent.hidden;
    setOperatorControlRequired(select, fieldActive && field.dataset.operatorRequired === "true");
    const customField = $(`[data-operator-custom-field="${CSS.escape(field.dataset.operatorChoiceField)}"]`, field);
    const customActive = fieldActive && select?.value === "custom";
    customField?.toggleAttribute("hidden", !customActive);
    setOperatorControlRequired(customField?.querySelector("input, textarea"), customActive && field.dataset.customRequired === "true");
  });
  $all("[data-operator-multi-field]", panel).forEach(field => {
    const customSelected = Boolean($("[data-operator-multi][value=\"custom\"]", field)?.checked);
    const customField = $("[data-operator-custom-field]", field);
    customField?.toggleAttribute("hidden", !customSelected);
    setOperatorControlRequired(customField?.querySelector("input, textarea"), customSelected && field.dataset.customRequired === "true");
  });
  const microphoneGroup = $("[data-operator-microphone-group]", panel);
  if (microphoneGroup) {
    const active = !microphoneGroup.closest("[data-operator-dependent]")?.hidden;
    const label = $("[data-operator-label]", microphoneGroup);
    label?.querySelectorAll(".required-mark").forEach(marker => marker.remove());
    if (active) label?.insertAdjacentHTML("beforeend", '<span class="required-mark" aria-hidden="true">*</span>');
    $all("[data-operator-microphone-count]", microphoneGroup).forEach(input => active ? input.setAttribute("aria-required", "true") : input.removeAttribute("aria-required"));
  }
}

function applyOperatorMultiSelectionRules(input) {
  const field = input?.closest("[data-operator-multi-field]");
  if (!field || !input.checked) return;
  const exclusiveValue = field.dataset.operatorExclusiveValue;
  const inputs = $all("[data-operator-multi]", field);
  if (input.value === exclusiveValue) inputs.forEach(candidate => { if (candidate !== input) candidate.checked = false; });
  else inputs.forEach(candidate => { if (candidate.value === exclusiveValue) candidate.checked = false; });
}

function renderDishCard(dish = {}, index = 0) {
  const image = firstValue(dish, ["image", "existing_image"], "");
  const savedId = firstValue(dish, ["id"], "");
  return `
    <article class="service-dish-card service-record-card" data-dish-card data-new-dish="${savedId ? "0" : "1"}">
      <input type="hidden" class="service-dish-id" value="${esc(savedId)}">
      <input type="hidden" class="service-dish-existing-image" value="${esc(image)}">
      <input type="hidden" class="service-dish-remove-image" value="0">
      <div class="service-dish-image">
        <div class="service-dish-preview">${image ? `<img src="${esc(image)}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`}</div>
        <label class="row-action">
          <span class="material-symbols-rounded">add_photo_alternate</span>Image
          <input type="file" class="service-dish-image-input" accept="image/*" hidden>
        </label>
        <button type="button" class="row-action danger" data-remove-dish-image${image ? "" : " hidden"}>Remove Image</button>
      </div>
      <div class="service-dish-fields">
        <label>Dish Name<input type="text" class="service-dish-name" required value="${esc(firstValue(dish, ["dish_name", "name"], ""))}"></label>
        <label>Category<select class="service-dish-category" required>${dishCategoryOptions(firstValue(dish, ["dish_category", "category"], ""))}</select><small class="service-dish-category-warning" role="status" hidden></small></label>
        <label>Status<select class="service-dish-status">${["available", "unavailable"].map(value => `<option value="${value}"${firstValue(dish, ["status"], "available") === value ? " selected" : ""}>${value === "available" ? "Active" : "Inactive"}</option>`).join("")}</select></label>
        <label title="Controls the order shown to customers. Lower numbers appear first.">Dish Position<input type="number" class="service-dish-sort" min="0" step="1" value="${esc(firstValue(dish, ["sort_order"], index))}"></label>
        <label class="wide">Description<textarea class="service-dish-description" rows="3" placeholder="Optional notes, ingredients, or serving information.">${esc(firstValue(dish, ["description"], ""))}</textarea></label>
      </div>
      <button type="button" class="row-action danger" data-remove-dish-card><span class="material-symbols-rounded">delete</span>Remove Dish</button>
    </article>
  `;
}

function addServiceDishCard(dish = {}) {
  const list = $("#serviceDishList");
  if (!list) return;
  const activeCategories = collectDishCategoryRules().filter(rule => rule.status === "active" && rule.category_name);
  const categoryName = dish.dish_category || (activeCategories.length === 1 ? activeCategories[0].category_name : "");
  const nextPosition = dish.sort_order ?? nextDishPosition(categoryName, $("#serviceForm"));
  list.querySelector("[data-dish-empty]")?.remove();
  list.insertAdjacentHTML("beforeend", renderDishCard({ ...dish, dish_category: categoryName, sort_order: nextPosition }, list.children.length));
  refreshDishCategoryOptions($("#serviceForm"));
}

function collectServiceServingStyles() {
  const styles = [];
  $all(".service-serving-style").forEach((input) => {
    if (input.checked || input.dataset.id) styles.push({ id: input.dataset.id || undefined, style_name: input.value, status: input.checked ? "active" : "inactive", sort_order: Number($(".service-serving-style-sort", input.closest(".catering-style-chip"))?.value || styles.length) });
  });
  $all(".service-custom-serving-style").forEach((input) => {
    const name = input.value.trim();
    if (name) styles.push({ id: input.dataset.id || undefined, style_name: name, status: $(".service-custom-serving-style-status", input.closest("[data-custom-style]"))?.value || input.dataset.status || "active", sort_order: Number($(".service-custom-serving-style-sort", input.closest("[data-custom-style]"))?.value || input.dataset.sortOrder || styles.length) });
  });
  const seen = new Set();
  return styles.filter(style => {
    const key = normalize(style.style_name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function collectServiceDishRows(formData) {
  let imageIndex = 0;
  return $all("[data-dish-card]", $("#serviceForm") || document).map((card, index) => {
    const imageInput = $(".service-dish-image-input", card);
    const file = imageInput?.files?.[0] || null;
    const dish = {
      id: $(".service-dish-id", card)?.value || undefined,
      dish_name: $(".service-dish-name", card)?.value.trim() || "",
      dish_category: $(".service-dish-category", card)?.value || "",
      description: $(".service-dish-description", card)?.value.trim() || "",
      status: $(".service-dish-status", card)?.value || "available",
      sort_order: Number($(".service-dish-sort", card)?.value || index),
      existing_image: $(".service-dish-existing-image", card)?.value || "",
      remove_image: $(".service-dish-remove-image", card)?.value === "1"
    };
    if (file) {
      dish.new_image_index = imageIndex;
      formData.append("dish_images", file);
      imageIndex += 1;
    }
    return dish;
  });
}

function refreshDishImagePreview(card) {
  const input = $(".service-dish-image-input", card);
  const preview = $(".service-dish-preview", card);
  if (!preview) return;
  const url = serviceDishPreviewUrl(input);
  preview.innerHTML = url ? `<img src="${esc(url)}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`;
}

function photographyChoice(value, options = []) {
  if (value === null || value === undefined || String(value).trim() === "") return "";
  const normalized = normalize(value);
  return options.some(option => normalize(option.value) === normalized) ? String(value) : "custom";
}

function renderPhotographyChoice({ name, label, value = "", options = [], customType = "text", customPlaceholder = "", unit = "" } = {}) {
  const choice = photographyChoice(value, options);
  const customValue = choice === "custom" ? value : "";
  return `<label><span class="field-label">${esc(label)}</span><select name="${esc(name)}_choice" data-photo-choice="${esc(name)}"><option value="">Select an option</option>${options.map(option => `<option value="${esc(option.value)}"${choice === String(option.value) ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${choice === "custom" ? " selected" : ""}>Custom</option></select><span class="photo-custom-field" data-photo-custom-field="${esc(name)}"${choice === "custom" ? "" : " hidden"}><input type="${customType}" name="${esc(name)}_custom" data-photo-custom-input="${esc(name)}" value="${esc(customValue)}" placeholder="${esc(customPlaceholder)}"${customType === "number" ? " min=\"1\"" : ""}${choice === "custom" ? " required aria-required=\"true\"" : ""}>${unit ? `<span class="input-unit">${esc(unit)}</span>` : ""}</span></label>`;
}

function renderPhotographyDetailsForm(service = {}) {
  const details = service || {};
  const select = (name, label, value, options, customType = "text", customPlaceholder = "") => renderPhotographyChoice({ name, label, value, options, customType, customPlaceholder });
  const photographerOptions = [{ value: "1", label: "1 photographer" }, { value: "2", label: "2 photographers" }, { value: "3", label: "3 photographers" }, { value: "4", label: "4 or more" }];
  const videographerOptions = [{ value: "0", label: "No videographer" }, { value: "1", label: "1 videographer" }, { value: "2", label: "2 videographers" }, { value: "3", label: "3 or more" }];
  const minuteOptions = [1, 3, 5, 10, 15].map(value => ({ value: String(value), label: `${value} minute${value === 1 ? "" : "s"}` }));
  const dayOptions = [3, 7, 14, 21, 30].map(value => ({ value: String(value), label: `${value} days` }));
  const locationOptions = ["Same venue only", "Within the city", "Within the province", "No fixed location limit", "Depends on event location"].map(value => ({ value, label: value }));
  const transportationOptions = ["Transportation included", "Additional fee outside service area", "Customer provides transportation", "Fee depends on event location", "Not applicable"].map(value => ({ value, label: value }));
  const numberField = (name, label, value, placeholder, unit, min = 1) => `<label><span class="field-label">${esc(label)}</span><span class="input-with-unit"><input type="number" name="${esc(name)}" min="${min}" placeholder="${esc(placeholder)}" value="${esc(value ?? "")}"><span>${esc(unit)}</span></span></label>`;
  return `<fieldset class="management-form-section service-category-panel photography-fields service-category-fieldset" data-service-category-section data-service-category="Photography & Video" hidden disabled>
    ${renderServiceSectionHeading("photo_camera", "Photography & Video Details", "Add the team, deliverables, timing, and policy details customers need to compare this service.")}
    <div class="photography-detail-groups">
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">schedule</span>Coverage Duration</legend><div class="photography-detail-grid service-field-grid">${numberField("min_coverage_hours", "Minimum Coverage Hours", details.min_coverage_hours, "Example: 2", "hours")} ${numberField("max_coverage_hours", "Maximum Coverage Hours", details.max_coverage_hours, "Example: 8", "hours")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">groups</span>Photography and Video Team</legend><div class="photography-detail-grid service-field-grid">${select("photographer_count", "Photographers", details.photographer_count, photographerOptions, "number", "Example: 5")} ${select("videographer_count", "Videographers", details.videographer_count, videographerOptions, "number", "Example: 4")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">collections_bookmark</span>Photo and Video Deliverables</legend><div class="photography-detail-grid service-field-grid">${numberField("edited_photos_min", "Minimum Edited Photos", details.edited_photos_min, "Example: 100", "photos")} ${numberField("edited_photos_max", "Maximum Edited Photos", details.edited_photos_max, "Example: 300", "photos")} ${select("highlight_video_minutes_min", "Minimum Highlight Minutes", details.highlight_video_minutes_min, minuteOptions, "number", "Example: 20")} ${select("highlight_video_minutes_max", "Maximum Highlight Minutes", details.highlight_video_minutes_max, minuteOptions, "number", "Example: 20")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">event_available</span>Delivery Time</legend><div class="photography-detail-grid service-field-grid">${select("turnaround_days_min", "Minimum Turnaround Days", details.turnaround_days_min, dayOptions, "number", "Example: 45")} ${select("turnaround_days_max", "Maximum Turnaround Days", details.turnaround_days_max, dayOptions, "number", "Example: 45")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">payments</span>Additional Charges and Location Policies</legend><div class="photography-detail-grid service-field-grid"><label><span class="field-label">Overtime Rate</span><span class="input-with-unit currency-input"><span>₱</span><input type="number" name="overtime_rate" min="0" step="0.01" placeholder="Example: 1500" value="${esc(details.overtime_rate ?? "")}"><span>per hour</span></span></label>${select("location_limit", "Location Limit", details.location_limit, locationOptions, "text", "Example: Within Batangas City")}${select("transportation_policy", "Transportation Policy", details.transportation_policy, transportationOptions, "text", "Example: Additional fee applies outside Batangas City")}</div></fieldset>
    </div>
    ${renderPhotographyManager(details)}
  </fieldset>`;
}

const HOST_FIELD_CONFIG = Object.freeze({
  min_coverage_hours: { label: "Minimum Hosting Duration", unit: "hours", min: 0, options: [1, 2, 3, 4, 5, 6, 8, 10, 12].map(value => ({ value: String(value), label: `${value} hour${value === 1 ? "" : "s"}` })) },
  max_coverage_hours: { label: "Maximum Hosting Duration", unit: "hours", min: 0, options: [1, 2, 3, 4, 5, 6, 8, 10, 12].map(value => ({ value: String(value), label: `${value} hour${value === 1 ? "" : "s"}` })) },
  personnel_count: { label: "Number of Hosts Included", unit: "people", min: 1, options: [1, 2, 3, 4, 5].map(value => ({ value: String(value), label: `${value} host${value === 1 ? "" : "s"}` })) },
  max_audience: { label: "Maximum Audience Capacity", unit: "guests", min: 0, options: [{ value: "50", label: "Up to 50 guests" }, { value: "100", label: "Up to 100 guests" }, { value: "150", label: "Up to 150 guests" }, { value: "200", label: "Up to 200 guests" }, { value: "300", label: "Up to 300 guests" }, { value: "500", label: "Up to 500 guests" }, { value: "501", label: "More than 500 guests" }] },
  venue_requirements: {
    label: "Venue Setup",
    customLabel: "Custom venue setup",
    customPlaceholder: "Describe the venue setup.",
    options: [
      { value: "no_special_setup", label: "No special setup required", aliases: ["no special setup"] },
      { value: "stage_program_area", label: "Stage / program area", aliases: ["stage or program area"] },
      { value: "podium_or_host_table", label: "Podium / host table", aliases: ["podium or host table required", "podium or host table"] },
      { value: "private_preparation_area", label: "Private preparation area" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  equipment_notes: {
    label: "Microphone and Sound Arrangement",
    customLabel: "Custom sound arrangement",
    customPlaceholder: "Describe the microphone or sound arrangement.",
    options: [
      { value: "host_brings_microphone", label: "Host brings microphone" },
      { value: "venue_provides_microphone", label: "Venue provides microphone" },
      { value: "venue_provides_sound_system", label: "Venue provides sound system" },
      { value: "sound_system_included", label: "Sound system included" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  equipment_notes_materials: {
    label: "Hosting Materials",
    customLabel: "Custom hosting materials",
    customPlaceholder: "Describe the hosting materials.",
    options: [
      { value: "cue_cards_included", label: "Cue cards included" },
      { value: "games_materials_included", label: "Games materials included" },
      { value: "customer_provides_program_materials", label: "Customer provides program materials" },
      { value: "no_special_materials", label: "No special materials" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  location_limit: {
    label: "Service Area",
    customLabel: "Custom service area",
    customPlaceholder: "Describe the service area.",
    options: [
      { value: "same_venue_only", label: "Same venue only" },
      { value: "within_city", label: "Within the city" },
      { value: "within_province", label: "Within the province" },
      { value: "depends_on_event_location", label: "Depends on event location", aliases: ["depends on location", "depends on the event location"] },
      { value: "no_fixed_limit", label: "No fixed limit", aliases: ["no fixed location limit"] },
    ],
  },
  transportation_policy: {
    label: "Transportation Arrangement",
    customLabel: "Custom arrangement",
    customPlaceholder: "Describe the transportation arrangement.",
    options: [
      { value: "transportation_included", label: "Included in the service price", aliases: ["transportation included", "transportation included in the service price"] },
      { value: "additional_transportation_fee", label: "Additional transportation fee may apply", aliases: ["additional fee outside service area", "additional transportation fee"] },
      { value: "customer_provides_transportation", label: "Customer provides transportation" },
      { value: "host_handles_transportation", label: "Host handles own transportation" },
      { value: "depends_on_location", label: "Depends on the event location", aliases: ["depends on event location", "depends on location"] },
      { value: "not_applicable", label: "Not applicable" },
    ],
  },
});

function hostComparableValue(value) {
  return normalize(value).replace(/[;/,]+/g, " ").replace(/\bor\b/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function hostChoiceState(value, config) {
  const raw = String(value ?? "").trim();
  if (!raw) return { choice: "", customValue: "" };
  const comparable = hostComparableValue(raw);
  const option = config.options.find(item => [item.label, item.value, ...(item.aliases || [])].some(alias => hostComparableValue(alias) === comparable));
  return option ? { choice: option.value, customValue: "" } : { choice: "custom", customValue: raw };
}

function hostPolicyValue(formData, name) {
  const choice = String(formData.get(`host_${name}_choice`) || "");
  if (choice === "custom") return String(formData.get(`host_${name}_custom`) || "").trim();
  return choice.trim();
}

function renderHostNumericChoice(name, configOrLabel, valueOrOptions, optionsOrUnit, unitOrHelper, helperOrMin) {
  const config = typeof configOrLabel === "object" ? configOrLabel : HOST_FIELD_CONFIG[name] || { label: configOrLabel, unit: unitOrHelper || "", min: Number(helperOrMin) || 0, options: (optionsOrUnit || []).map(option => ({ value: String(option.value), label: option.label })) };
  const value = typeof configOrLabel === "object" ? valueOrOptions : valueOrOptions;
  const state = hostChoiceState(value, config);
  return `<label class="host-choice-field"><span class="field-label-text">${esc(config.label)}</span><select name="host_${esc(name)}_choice" data-host-numeric-choice="${esc(name)}"><option value="">Select an option</option>${config.options.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>Custom</option></select><span class="host-custom-number" data-host-numeric-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><span class="input-with-unit"><input type="number" name="host_${esc(name)}_custom" min="${config.min}" step="1" value="${esc(state.customValue)}"${state.choice === "custom" ? " required aria-required=\"true\"" : ""}><span>${esc(config.unit)}</span></span></span></label>`;
}

function hostNumericValue(formData, name) {
  const choice = String(formData.get(`host_${name}_choice`) || "");
  const value = choice === "custom" ? formData.get(`host_${name}_custom`) : choice;
  return value === "" || value == null ? null : Number(value);
}

function parseHostEquipmentNotes(value) {
  const result = { sound: "", materials: "" };
  const raw = String(value || "").trim();
  if (!raw) return result;
  const parts = raw.split(/\r?\n|;/).map(part => part.trim()).filter(Boolean);
  parts.forEach(part => {
    const soundMatch = part.match(/^sound\s*:\s*(.*)$/i);
    const materialsMatch = part.match(/^materials?\s*:\s*(.*)$/i);
    if (soundMatch) result.sound = soundMatch[1].trim();
    else if (materialsMatch) result.materials = materialsMatch[1].trim();
    else if (!result.sound && hostChoiceState(part, HOST_FIELD_CONFIG.equipment_notes).choice !== "custom") result.sound = part;
    else if (!result.materials && hostChoiceState(part, HOST_FIELD_CONFIG.equipment_notes_materials).choice !== "custom") result.materials = part;
    else if (!result.sound) result.sound = part;
    else if (!result.materials) result.materials = part;
  });
  return result;
}

function renderHostTextChoiceSingle(name, config, value) {
  const state = hostChoiceState(value, config);
  return `<label class="host-choice-field"><span class="field-label-text">${esc(config.label)}</span><select name="host_${esc(name)}_choice" data-host-policy-choice="${esc(name)}"><option value="">Select an option</option>${config.options.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>Custom</option></select><span class="host-policy-custom" data-host-policy-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><textarea name="host_${esc(name)}_custom" rows="2" placeholder="${esc(config.customPlaceholder)}"${state.choice === "custom" ? " required aria-required=\"true\"" : ""}>${esc(state.customValue)}</textarea></span></label>`;
}

function renderHostTextChoice(name, configOrLabel, valueOrOptions, optionsOrHelper, helperOrCustomLabel) {
  const config = typeof configOrLabel === "object" ? configOrLabel : HOST_FIELD_CONFIG[name] || { label: configOrLabel, customLabel: helperOrCustomLabel || "Custom value", customPlaceholder: `Describe the ${String(configOrLabel || "value").toLowerCase()}.`, options: (valueOrOptions || []).map(option => ({ value: String(option), label: String(option) })) };
  const value = valueOrOptions;
  if (name !== "equipment_notes") return renderHostTextChoiceSingle(name, config, value);
  const equipment = parseHostEquipmentNotes(value);
  return `${renderHostTextChoiceSingle("equipment_notes", HOST_FIELD_CONFIG.equipment_notes, equipment.sound)}${renderHostTextChoiceSingle("equipment_notes_materials", HOST_FIELD_CONFIG.equipment_notes_materials, equipment.materials)}`;
}

function renderHostDetailsForm(service = {}) {
  const durationOptions = HOST_FIELD_CONFIG.min_coverage_hours.options;
  const hostOptions = HOST_FIELD_CONFIG.personnel_count.options;
  const audienceOptions = HOST_FIELD_CONFIG.max_audience.options;
  const locationOptions = HOST_FIELD_CONFIG.location_limit.options;
  const transportationOptions = HOST_FIELD_CONFIG.transportation_policy.options;
  const venueOptions = HOST_FIELD_CONFIG.venue_requirements.options;
  const equipmentOptions = HOST_FIELD_CONFIG.equipment_notes.options;
  return `<fieldset class="management-form-section host-fields service-category-fieldset" data-service-category-section data-service-category="Host / Emcee" hidden disabled><h4>Host / Emcee Details</h4><fieldset class="host-detail-group"><legend>Hosting Duration</legend><div class="management-form-grid host-detail-grid">${renderHostNumericChoice("min_coverage_hours", "Minimum Hosting Duration", firstValue(service, ["min_coverage_hours"], ""), durationOptions, "hours", "Shortest number of hours customers may book this host.")} ${renderHostNumericChoice("max_coverage_hours", "Maximum Hosting Duration", firstValue(service, ["max_coverage_hours"], ""), durationOptions, "hours", "Longest number of hours available for one event.")}</div></fieldset><fieldset class="host-detail-group"><legend>Host and Audience Capacity</legend><div class="management-form-grid host-detail-grid">${renderHostNumericChoice("personnel_count", "Number of Hosts Included", firstValue(service, ["personnel_count"], ""), hostOptions, "people", "How many hosts are included in the base service price.", 1)} ${renderHostNumericChoice("max_audience", "Maximum Audience Capacity", firstValue(service, ["max_audience"], ""), audienceOptions, "guests", "Largest number of guests this host service can accommodate.")}</div></fieldset><fieldset class="host-detail-group"><legend>Program Support</legend><div class="host-switch-grid"><label class="host-switch-card"><input type="checkbox" name="host_program_assistance_included" ${Number(firstValue(service, ["program_assistance_included"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>Program Flow Assistance</strong><small>The host will help organize program order, transitions, and event cues.</small></span></label><label class="host-switch-card"><input type="checkbox" name="host_sound_system_required" ${Number(firstValue(service, ["sound_system_required"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>Sound System Required</strong><small>The venue or customer must prepare a suitable microphone and sound system.</small></span></label></div></fieldset><fieldset class="host-detail-group"><legend>Fees and Logistics</legend><div class="management-form-grid host-detail-grid"><label class="host-choice-field"><span class="field-label-text">Overtime Fee</span><small class="field-help">Additional fee charged for every hour beyond the booked duration.</small><span class="input-with-unit currency-input"><span>₱</span><input type="number" name="host_overtime_rate" min="0" step="0.01" placeholder="Example: 1500" value="${esc(firstValue(service, ["overtime_rate"], ""))}"><span>per hour</span></span></label>${renderHostTextChoice("location_limit", "Service Area", firstValue(service, ["location_limit"], ""), locationOptions, "Farthest location where this host service is normally available.", "Custom service area", "input")}${renderHostTextChoice("transportation_policy", "Transportation Arrangement", firstValue(service, ["transportation_policy"], ""), transportationOptions, "Indicates who handles or pays for the host's transportation.", "Custom arrangement")}${renderHostTextChoice("venue_requirements", "Venue Requirements", firstValue(service, ["venue_requirements"], ""), venueOptions, "Venue setup needed by the host, such as a stage, podium, or preparation area.", "Custom requirements")}${renderHostTextChoice("equipment_notes", "Equipment Provided or Required", firstValue(service, ["equipment_notes"], ""), equipmentOptions, "Microphones, speakers, cue cards, or other hosting materials.", "Custom equipment notes")}</div></fieldset><fieldset class="host-detail-group host-customer-options"><legend>Customer Options</legend>${renderHostOptionManager(service || {})}<div class="host-suggestion-actions"><span class="field-help">Add the choices customers can select while booking this Host / Emcee service.</span><button type="button" class="row-action" data-host-suggestion="hosting-styles">Hosting Styles</button><button type="button" class="row-action" data-host-suggestion="languages">Languages</button><button type="button" class="row-action" data-host-suggestion="program-services">Program Services</button><button type="button" class="row-action" data-host-suggestion="optional-addons">Optional Add-ons</button></div></fieldset><fieldset class="host-detail-group host-reference-settings"><legend>Optional Program Notes and Reference</legend><div class="clown-reference-info-card operator-info-card"><span class="material-symbols-rounded">upload_file</span><div><strong>Optional Program Notes and Reference</strong><small>Customers may optionally send hosting instructions, a program flow image, both, or neither.</small></div></div><input type="hidden" name="host_reference_image_label" value="Optional Program Flow or Event Reference"><input type="hidden" name="host_reference_image_help_text" value="Upload an optional program flow image or event reference when it helps the Host / Emcee prepare."></fieldset></fieldset>`;
}

function serviceImageCopy(category = "") {
  if (isHostService(category)) return {
    title: "Host / Emcee Service Image",
    helper: "Upload the photo customers will see on the Host / Emcee service card and details page.",
    chooseLabel: "Choose service photo",
    replaceLabel: "Replace photo",
    removeLabel: "Remove Photo",
    uploadHelp: "Upload a clear photo for this service.",
  };
  if (isClownMagicianService(category)) return {
    title: "Clown / Magician Service Image",
    helper: "Upload the photo customers will see on the Clown / Magician service card and details page.",
    chooseLabel: "Choose service photo",
    replaceLabel: "Replace photo",
    removeLabel: "Remove Photo",
    uploadHelp: "Upload a clear performance photo for this service.",
  };
  const operatorConfig = operatorCategoryConfig(category);
  if (operatorConfig) return {
    title: `${normalizeAdminServiceCategory(category)} Service Image`,
    helper: `Upload the image customers will see on the ${normalizeAdminServiceCategory(category)} service card and details page.`,
    chooseLabel: "Choose service image",
    replaceLabel: "Replace service image",
    removeLabel: "Remove Image",
    uploadHelp: "Upload a clear image of the operator service or equipment setup.",
  };
  return {
    title: "Service Image",
    helper: "Upload the image customers will see on the service card and details page.",
    chooseLabel: "Choose service image",
    replaceLabel: "Replace service image",
    removeLabel: "Remove Image",
    uploadHelp: "Upload an image for this service.",
  };
}

function renderServiceImageSection(service = {}, category = "") {
  const copy = serviceImageCopy(category);
  const existingImage = firstValue(service, ["image"], "");
  return `<section class="management-form-section service-form-section service-image-section" data-service-image-section data-existing-image="${esc(existingImage)}"><div class="service-section-heading"><div class="service-section-copy"><h4><span class="material-symbols-rounded service-section-icon" aria-hidden="true">add_photo_alternate</span><span data-service-image-title>${esc(copy.title)}</span></h4><p data-service-image-help>${esc(copy.helper)}</p></div></div><div class="management-image-upload"><label class="management-upload-box" id="serviceImageUploadLabel" for="serviceImageInput"><span class="material-symbols-rounded">add_photo_alternate</span><strong>${esc(copy.chooseLabel)}</strong><small>${esc(copy.uploadHelp)}</small></label><input id="serviceImageInput" class="management-file-input" type="file" name="image" accept="image/*" aria-label="Choose service image"><div id="serviceImagePreview" class="service-image-preview">${imagePreview(existingImage)}</div><div id="serviceImageDetails" class="management-file-details" hidden></div><button type="button" class="row-action danger" id="serviceRemoveImage" hidden>${esc(copy.removeLabel)}</button></div></section>`;
}

function openServiceForm(service = null) {
  const isEdit = Boolean(service);
  revokeServiceImageObjectUrl();
  appState.serviceImageFile = null;
  appState.serviceRemoveImage = false;
  const category = firstValue(service, ["category"], "");
  const body = `
    <form id="serviceForm" class="management-form">
      <div id="serviceFormError" class="management-form-error" hidden></div>
      <section class="management-form-section service-form-section">
        ${renderServiceSectionHeading("info", "Basic Service Information", "Set the service name, category, pricing, availability, and customer-facing description.")}
        <div class="management-form-grid service-field-grid">
          <label>Service Name<input name="service_name" required value="${esc(firstValue(service, ["service_name", "name"], ""))}"></label>
          <label>Service Category<select name="category" id="serviceCategoryInput" required><option value="">Select category</option>${serviceCategoryOptions(category)}</select></label>
          <label class="wide service-description-field">Description<textarea name="description" rows="3" placeholder="Describe what is included, how the service works, and any important customer information.">${esc(firstValue(service, ["description"], ""))}</textarea><small>This description is visible to customers.</small></label>
          <label>Base Price / Rate<input type="text" id="servicePrice" name="price" inputmode="decimal" maxlength="9" required value="${esc(firstValue(service, ["price"], ""))}"></label>
          <label>Price Unit<select name="price_unit" required>${["per event", "per hour", "per pax", "per service", "per package", "per session", "fixed rate"].map(v => `<option value="${v}"${firstValue(service, ["price_unit"], "per event") === v ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          <label>Status<select name="status" required>${["active", "inactive", "archived"].map(v => `<option value="${v}"${firstValue(service, ["status"], "active") === v ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          <label class="switch-field"><input type="checkbox" name="is_customizable" ${String(firstValue(service, ["is_customizable"], "0")) === "1" || firstValue(service, ["is_customizable"], false) === true ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customizable</span></label>
          <label class="switch-field"><input type="checkbox" name="ai_builder_enabled" ${isEnabledFlag(firstValue(service, ["ai_builder_enabled"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Allow AI Builder Recommendation</span></label>
        </div>
      </section>
      ${renderPhotographyDetailsForm(service || {})}
      <fieldset class="management-form-section service-category-panel catering-fields service-category-fieldset" data-service-category-section data-service-category="Catering" hidden disabled>
        ${renderServiceSectionHeading("room_service", "Catering Details", "Configure guest capacity, inclusions, serving styles, and menu dishes.")}
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("groups", "Guest Capacity", "Set the guest capacity and optional total number of included dishes.", "", "h5")}
          <div class="management-form-grid service-field-grid catering-capacity-grid">
          <label>Minimum Pax<input type="text" id="serviceMinPax" name="min_pax" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["min_pax"], ""))}"></label>
          <label>Maximum Pax<input type="text" id="serviceMaxPax" name="max_pax" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["max_pax"], ""))}"></label>
          <label><span class="field-label-text">Total Dishes Included <span class="field-optional">Optional</span></span><input type="text" id="serviceDishes" name="dishes_included" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["dishes_included"], ""))}"></label>
          </div>
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("inventory_2", "Service Inclusions", "Choose the staff and materials included with this Catering service.", "", "h5")}
          ${renderCateringInclusions(service || {})}
          <div class="management-form-grid service-field-grid catering-legacy-fields">
          <input type="hidden" name="serving_style" value="${esc(firstValue(service, ["serving_style"], ""))}">
          <input type="hidden" name="menu_inclusions" value="${esc(firstValue(service, ["menu_inclusions"], ""))}">
          </div>
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("restaurant_menu", "Available Serving Styles", "Enable the serving styles customers may choose during package booking.", "", "h5")}
          ${renderServingStyleManager(service || {})}
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("category", "Menu Categories and Choice Rules", "Create menu groups and set how many dishes customers may choose from each.", `<button type="button" class="row-action" id="addDishCategoryRule"><span class="material-symbols-rounded">add</span>Add Category</button>`, "h5")}
          ${renderDishCategoryRuleManager(service || {})}
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("restaurant", "Dishes", "Add dishes and assign each one to a configured menu category.", `<button type="button" class="row-action" id="addServiceDish"><span class="material-symbols-rounded">add</span>Add Dish</button>`, "h5")}
          <div id="serviceDishList" class="service-dish-list">
            ${dishesForService(service || {}).length ? dishesForService(service || {}).map(renderDishCard).join("") : `<div class="service-empty-state" data-dish-empty><span class="material-symbols-rounded">restaurant</span><strong>No Catering dishes have been added yet.</strong></div>`}
          </div>
        </section>
      </fieldset>
      ${renderHostDetailsForm(service || {})}
      ${renderClownDetailsForm(service || {})}
      ${renderOperatorDetailsForm(service || {}, "Sound Operator")}
      ${renderOperatorDetailsForm(service || {}, "Light Operator")}
      ${renderServiceImageSection(service || {}, category)}
    </form>`;
  const serviceId = firstValue(service, ["id", "service_id"], "");
  const footer = `
    <div class="modal-footer-left">${isEdit ? `<button type="button" class="btn-primary danger" id="serviceDeleteModalBtn">Delete Service</button>` : ""}</div>
    <div class="modal-footer-actions">
      <button type="button" class="btn-ghost" id="managementModalCancel">Cancel</button>
      <button type="submit" form="serviceForm" class="btn-primary" id="serviceSaveBtn"><span class="material-symbols-rounded">save</span>${isEdit ? "Save Changes" : "Save Service"}</button>
    </div>`;
  openManagementModal(isEdit ? "Edit Service" : "Add Service", "Manage event services, rates, inclusions, and availability.", body, footer);
  const serviceForm = $("#serviceForm");
  const serviceCategoryInput = $("#serviceCategoryInput");
  syncServiceCategorySections(serviceForm);
  syncServiceImageSection(serviceForm);
  serviceCategoryInput?.addEventListener("change", () => {
    syncServiceCategorySections(serviceForm);
    syncServiceImageSection(serviceForm);
  });
  updateServingStyleCount(serviceForm);
  refreshDishCategoryOptions(serviceForm);
  sanitizeMoneyInput(document.getElementById("servicePrice"));
  sanitizeWholeNumberInput(document.getElementById("serviceMinPax"), 120, 3);
  sanitizeWholeNumberInput(document.getElementById("serviceMaxPax"), 120, 3);
  sanitizeNonNegativeWholeNumberInput(document.getElementById("serviceDishes"), 999, 3);
  const hostForm = $("#serviceForm > .host-fields");
  if (hostForm) {
    ["program_assistance_included", "sound_system_required"].forEach(field => { const input = hostForm.querySelector(`[name="host_${field}"]`); if (input) input.checked = Boolean(Number(firstValue(service, [field], 0))); });
    enhanceHostOptionEditor($("#serviceForm"));
  }
  $("#serviceForm")?.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const choice = event.target.closest(".service-choice-card input[type=\"checkbox\"], .service-choice-card input[type=\"radio\"], .host-switch-card input[type=\"checkbox\"], .host-switch-card input[type=\"radio\"]");
    if (!choice) return;
    event.preventDefault();
    choice.click();
  });
  $("#serviceForm")?.addEventListener("click", event => {
    const group = event.target.closest("[data-structured-group]");
    if (event.target.closest("[data-remove-structured-option]")) { event.target.closest("[data-structured-option]")?.remove(); syncHostOptionPresetChips($("#serviceForm")); }
    if (event.target.closest("[data-add-structured-option]")) { $(".structured-options-list", group)?.querySelector("[data-host-group-empty]")?.remove(); const groupName = $(".structured-group-name", group)?.value || ""; $(".structured-options-list", group)?.insertAdjacentHTML("beforeend", renderStructuredOptionForGroup(groupName)); enhanceHostOptionEditor($("#serviceForm")); }
    const option = event.target.closest("[data-structured-option]");
    const optionPreset = event.target.closest("[data-host-option-preset-value]");
    if (optionPreset && group) {
      const list = $(".structured-options-list", group);
      const value = optionPreset.dataset.hostOptionPresetValue;
      const exists = $all(".structured-option-name", group).some(input => hostPresetKey(input.value) === hostPresetKey(value));
      if (!exists) {
        const groupName = hostPresetKey($(".structured-group-name", group)?.value);
        list?.querySelector("[data-host-group-empty]")?.remove();
        list?.insertAdjacentHTML("beforeend", renderStructuredOptionForGroup(groupName, { option_name: value, status: "active" }));
        enhanceHostOptionEditor($("#serviceForm"));
      }
      return;
    }
    const policyPreset = event.target.closest("[data-host-preset-field]");
    if (policyPreset) {
      const select = policyPreset.closest("label")?.querySelector(`[data-host-policy-choice="${CSS.escape(policyPreset.dataset.hostPresetField)}"]`);
      if (select) { select.value = policyPreset.dataset.hostPresetValue; select.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
  });
  $("#serviceForm")?.addEventListener("input", event => {
    const nameInput = event.target.closest(".photo-coverage-name");
    const codeInput = event.target.closest(".photo-coverage-code");
    const hostGroupName = event.target.closest(".structured-group-name");
    const hostGroupCode = event.target.closest(".structured-group-code");
    const hostOptionName = event.target.closest(".structured-option-name");
    const hostOptionCode = event.target.closest(".structured-option-code");
    if (codeInput) codeInput.dataset.manualCode = "1";
    if (hostGroupCode || hostOptionCode) event.target.dataset.manualCode = "1";
    if (nameInput) {
      const code = nameInput.closest("[data-photography-coverage]")?.querySelector(".photo-coverage-code");
      if (code && code.dataset.manualCode !== "1") code.value = photographyCoverageCode(nameInput.value);
    }
    if (hostGroupName) {
      const code = hostGroupName.closest("[data-structured-group]")?.querySelector(".structured-group-code");
      if (code && code.dataset.manualCode !== "1") code.value = hostCodeFromName(hostGroupName.value);
    }
    if (hostOptionName) {
      const code = hostOptionName.closest("[data-structured-option]")?.querySelector(".structured-option-code");
      if (code && code.dataset.manualCode !== "1") code.value = hostCodeFromName(hostOptionName.value);
    }
    if (hostGroupName || hostOptionName) syncHostOptionPresetChips();
    if (event.target.closest("[data-photography-deliverable]")) clearPhotographyDeliverablesError();
    if (event.target.closest(".dish-category-rule-custom-name")) refreshDishCategoryOptions(event.currentTarget);
  });
  $("#serviceForm")?.addEventListener("change", event => {
    const cateringInclusion = event.target.closest(".catering-inclusion-check");
    if (cateringInclusion) {
      applyCateringInclusionExclusion(cateringInclusion);
      syncCateringInclusionCard(cateringInclusion.closest("[data-catering-inclusion-card]"));
      return;
    }
    const cateringUnit = event.target.closest(".catering-inclusion-unit");
    if (cateringUnit) {
      syncCateringInclusionCard(cateringUnit.closest("[data-catering-inclusion-card]"));
      return;
    }
    const operatorChoice = event.target.closest("[data-operator-choice]");
    const operatorCapability = event.target.closest("[data-operator-capability]");
    const operatorMulti = event.target.closest("[data-operator-multi]");
    if (operatorChoice || operatorCapability || operatorMulti) {
      if (operatorMulti) applyOperatorMultiSelectionRules(operatorMulti);
      const panel = event.target.closest("[data-operator-category]");
      syncOperatorFormState(panel);
      if (operatorChoice?.value === "custom") $(`[data-operator-custom-field="${CSS.escape(operatorChoice.dataset.operatorChoice)}"] input, [data-operator-custom-field="${CSS.escape(operatorChoice.dataset.operatorChoice)}"] textarea`, panel)?.focus();
      if (operatorMulti?.checked && operatorMulti.value === "custom") operatorMulti.closest("[data-operator-multi-field]")?.querySelector("[data-operator-custom-field] input, [data-operator-custom-field] textarea")?.focus();
      return;
    }
    const clownChoice = event.target.closest("[data-clown-choice]");
    if (clownChoice) {
      const customField = $(`[data-clown-custom="${CSS.escape(clownChoice.dataset.clownChoice)}"]`, event.currentTarget);
      const active = clownChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const numericChoice = event.target.closest("[data-host-numeric-choice]");
    if (numericChoice) {
      const customField = document.querySelector(`[data-host-numeric-custom="${CSS.escape(numericChoice.dataset.hostNumericChoice)}"]`);
      const active = numericChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const policyChoice = event.target.closest("[data-host-policy-choice]");
    if (policyChoice) {
      const customField = document.querySelector(`[data-host-policy-custom="${CSS.escape(policyChoice.dataset.hostPolicyChoice)}"]`);
      const active = policyChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const addonUnitChoice = event.target.closest("[data-host-addon-unit-choice]");
    if (addonUnitChoice) {
      const row = addonUnitChoice.closest("[data-structured-option]");
      const customInput = $(".structured-option-unit-custom", row);
      const hiddenUnit = $(".structured-option-unit", row);
      const active = addonUnitChoice.value === "custom";
      customInput?.toggleAttribute("hidden", !active);
      if (hiddenUnit) hiddenUnit.value = active ? customInput?.value.trim() || "" : addonUnitChoice.value;
      if (active) customInput?.focus();
      return;
    }
    const addonToggle = event.target.closest(".photo-deliverable-addon");
    if (addonToggle) {
      const card = addonToggle.closest("[data-photography-deliverable]");
      const priceField = $(".photo-deliverable-addon-price-field", card);
      const priceInput = $(".photo-deliverable-addon-price", card);
      priceField?.toggleAttribute("hidden", !addonToggle.checked);
      if (priceInput) {
        priceInput.required = addonToggle.checked;
        priceInput.setAttribute("aria-required", String(addonToggle.checked));
        if (!addonToggle.checked) priceInput.value = "";
      }
      if (addonToggle.checked) syncAdminRequiredFields(priceField || card);
      else priceField?.querySelectorAll(".required-marker, .sr-only").forEach(marker => marker.remove());
      return;
    }
    const unitChoice = event.target.closest(".photo-deliverable-unit-choice");
    if (unitChoice) {
      const customInput = unitChoice.closest("label")?.querySelector(".photo-deliverable-unit-custom");
      const isOther = unitChoice.value === "other";
      customInput?.toggleAttribute("hidden", !isOther);
      if (!isOther && customInput) customInput.value = "";
      if (isOther) customInput?.focus();
      return;
    }
    const choice = event.target.closest("[data-photo-choice]");
    if (!choice) return;
    const customField = document.querySelector(`[data-photo-custom-field="${CSS.escape(choice.dataset.photoChoice)}"]`);
    if (!customField) return;
    const active = choice.value === "custom";
    customField.hidden = !active;
    const input = customField.querySelector("input");
    const fieldLabel = customField.closest("label")?.querySelector(".field-label-text, .field-label");
    fieldLabel?.classList.add("field-label-text");
    fieldLabel?.querySelectorAll(".required-marker, .required-mark, .sr-only").forEach(marker => marker.remove());
    if (input) {
      input.required = active;
      input.setAttribute("aria-required", String(active));
      if (!active) input.value = "";
    }
    if (active && fieldLabel) fieldLabel.insertAdjacentHTML("beforeend", `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>`);
  });
  $("#addPhotographyCoverage")?.addEventListener("click", () => $("#photographyCoverageList")?.insertAdjacentHTML("beforeend", renderPhotographyCoverage()));
  $("#addPhotographyDeliverable")?.addEventListener("click", () => addPhotographyDeliverableCard());
  $("#serviceForm")?.addEventListener("click", event => {
    const coverageRemove = event.target.closest("[data-remove-photo-coverage]");
    if (coverageRemove) coverageRemove.closest("[data-photography-coverage]")?.remove();
    const deliverableRemove = event.target.closest("[data-remove-photo-deliverable]");
    if (deliverableRemove) {
      deliverableRemove.closest("[data-photography-deliverable]")?.remove();
      refreshPhotographyDeliverableEmptyState();
    }
    const addDeliverable = event.target.closest("[data-add-photo-deliverable]");
    if (addDeliverable) addPhotographyDeliverableCard();
    const templateButton = event.target.closest("[data-add-photo-deliverable-template]");
    if (templateButton) addPhotographyDeliverableCard(PHOTOGRAPHY_DELIVERABLE_TEMPLATES[templateButton.dataset.addPhotoDeliverableTemplate] || {});
    const suggestion = event.target.closest("[data-add-photo-suggestion]");
    if (suggestion) $("#photographyCoverageList")?.insertAdjacentHTML("beforeend", renderPhotographyCoverage({ coverage_name: suggestion.dataset.addPhotoSuggestion }));
  });
  $("#serviceImageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    const modalBody = document.getElementById("managementModalBody");
    const previousScrollTop = modalBody?.scrollTop || 0;
    if (file && (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024)) {
      event.target.value = "";
      appState.serviceImageFile = null;
      revokeServiceImageObjectUrl();
      const existingImage = appState.serviceRemoveImage ? "" : firstValue(service, ["image"], "");
      $("#serviceImagePreview").innerHTML = imagePreview(existingImage);
      $("#serviceImageDetails").innerHTML = "";
      $("#serviceImageDetails").hidden = true;
      syncServiceImageSection($("#serviceForm"));
      const currentCategory = $("#serviceCategoryInput")?.value || "";
      showToast(file.type.startsWith("image/") ? `${isHostService(currentCategory) ? "Service photo" : "Service image"} must be 5 MB or smaller.` : "Please choose an image file.", "error");
      return;
    }
    appState.serviceRemoveImage = false;
    appState.serviceImageFile = file || null;
    revokeServiceImageObjectUrl();
    if (file) appState.serviceImageObjectUrl = URL.createObjectURL(file);
    const selection = renderServiceImageSelection(appState.serviceImageObjectUrl || firstValue(service, ["image"], ""), file);
    $("#serviceImagePreview").innerHTML = selection.preview;
    $("#serviceImageDetails").innerHTML = selection.details;
    $("#serviceImageDetails").hidden = !file;
    syncServiceImageSection($("#serviceForm"));
    requestAnimationFrame(() => {
      if (modalBody) modalBody.scrollTop = previousScrollTop;
    });
  });
  $("#serviceRemoveImage")?.addEventListener("click", () => {
    appState.serviceRemoveImage = true;
    appState.serviceImageFile = null;
    revokeServiceImageObjectUrl();
    const input = $("#serviceImageInput");
    if (input) input.value = "";
    $("#serviceImagePreview").innerHTML = imagePreview("");
    $("#serviceImageDetails").innerHTML = "";
    $("#serviceImageDetails").hidden = true;
    syncServiceImageSection($("#serviceForm"));
  });
  const addCustomServingStyle = () => {
    const input = $("#customServingStyleInput");
    const name = input?.value.trim() || "";
    if (!name) return;
    const existing = collectServiceServingStyles().some(style => normalize(style.style_name) === normalize(name));
    if (existing) return showToast("Serving style already exists.", "error");
    $("#customServingStyles")?.insertAdjacentHTML("beforeend", `
      <span class="catering-style-custom-chip" data-custom-style>
        <input type="hidden" class="service-custom-serving-style" value="${esc(name)}" data-status="active" data-sort-order="${collectServiceServingStyles().length + 10}">
        <span class="catering-custom-indicator">Custom</span><span class="catering-style-name">${esc(name)}</span>
        <select class="service-custom-serving-style-status" aria-label="${esc(name)} status"><option value="active">Active</option><option value="inactive">Inactive</option></select>
        <input type="number" class="service-custom-serving-style-sort" min="0" step="1" aria-label="${esc(name)} position" value="${collectServiceServingStyles().length + 10}">
        <button type="button" class="icon-button" data-remove-custom-style aria-label="Remove ${esc(name)}"><span class="material-symbols-rounded">close</span></button>
      </span>
    `);
    input.value = "";
    updateServingStyleCount($("#serviceForm"));
  };
  $("#addCustomServingStyle")?.addEventListener("click", addCustomServingStyle);
  $("#customServingStyleInput")?.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addCustomServingStyle();
  });
  $("#serviceForm")?.addEventListener("change", event => {
    const customStatus = event.target.closest(".service-custom-serving-style-status");
    if (customStatus) {
      const hidden = $(".service-custom-serving-style", customStatus.closest("[data-custom-style]"));
      if (hidden) hidden.dataset.status = customStatus.value;
    }
    if (!event.target.matches(".service-serving-style, .service-custom-serving-style-status")) return;
    updateServingStyleCount(event.currentTarget);
  });
  $("#addServiceDish")?.addEventListener("click", () => addServiceDishCard({ status: "available" }));
  const addDishCategoryRule = (categoryName = "") => {
    const list = $("#dishCategoryRuleList");
    if (!list) return;
    const duplicate = collectDishCategoryRules().some(rule => normalize(rule.category_name) === normalize(categoryName));
    if (categoryName && duplicate) return showToast("That menu category already exists.", "error");
    list.querySelector("[data-category-rule-empty]")?.remove();
    const position = nextAvailablePosition(".dish-category-rule-sort", $("#serviceForm"));
    list.insertAdjacentHTML("beforeend", renderDishCategoryRule({ category_name: categoryName, min_choices: 0, max_choices: 1, status: "active", sort_order: position }, position));
    refreshDishCategoryOptions($("#serviceForm"));
    syncAdminRequiredFields(list.lastElementChild || list);
  };
  $("#addDishCategoryRule")?.addEventListener("click", () => addDishCategoryRule());
  $("#serviceForm")?.addEventListener("click", event => {
    const categoryPreset = event.target.closest("[data-add-dish-category-preset]");
    if (categoryPreset) addDishCategoryRule(categoryPreset.dataset.addDishCategoryPreset || "");
    const removeCategory = event.target.closest("[data-remove-dish-category-rule]");
    if (removeCategory) {
      const card = removeCategory.closest("[data-dish-category-rule]");
      const categoryName = getDishCategoryRuleName(card);
      const hasDishes = $all(".service-dish-category", event.currentTarget).some(select => normalize(select.value) === normalize(categoryName));
      if (hasDishes) return showToast("Reassign or deactivate dishes in this category before removing it.", "error");
      card?.remove();
      refreshDishCategoryOptions(event.currentTarget);
    }
    const removeStyle = event.target.closest("[data-remove-custom-style]");
    if (removeStyle) {
      removeStyle.closest("[data-custom-style]")?.remove();
      updateServingStyleCount(event.currentTarget);
    }
    const removeDish = event.target.closest("[data-remove-dish-card]");
    if (removeDish) {
      const card = removeDish.closest("[data-dish-card]");
      const input = $(".service-dish-image-input", card);
      if (input && serviceDishObjectUrls.has(input)) {
        URL.revokeObjectURL(serviceDishObjectUrls.get(input));
        serviceDishObjectUrls.delete(input);
      }
      card?.remove();
      const list = $("#serviceDishList");
      if (list && !list.querySelector("[data-dish-card]")) list.innerHTML = `<div class="service-empty-state" data-dish-empty><span class="material-symbols-rounded">restaurant</span><strong>No Catering dishes have been added yet.</strong></div>`;
    }
    const removeDishImage = event.target.closest("[data-remove-dish-image]");
    if (removeDishImage) {
      const card = removeDishImage.closest("[data-dish-card]");
      const input = $(".service-dish-image-input", card);
      if (input) {
        if (serviceDishObjectUrls.has(input)) URL.revokeObjectURL(serviceDishObjectUrls.get(input));
        serviceDishObjectUrls.delete(input);
        input.value = "";
      }
      const existing = $(".service-dish-existing-image", card);
      const remove = $(".service-dish-remove-image", card);
      if (existing) existing.value = "";
      if (remove) remove.value = "1";
      removeDishImage.hidden = true;
      refreshDishImagePreview(card);
    }
  });
  $("#serviceForm")?.addEventListener("change", event => {
    const input = event.target.closest(".service-dish-image-input");
    if (input) {
      const card = input.closest("[data-dish-card]");
      const remove = $(".service-dish-remove-image", card);
      if (remove) remove.value = "0";
      if (serviceDishObjectUrls.has(input)) URL.revokeObjectURL(serviceDishObjectUrls.get(input));
      serviceDishObjectUrls.delete(input);
      refreshDishImagePreview(card);
      const removeButton = $("[data-remove-dish-image]", card);
      if (removeButton) removeButton.hidden = !input.files?.length;
      return;
    }
    const categoryStatus = event.target.closest(".dish-category-rule-status");
    if (categoryStatus) {
      refreshDishCategoryOptions(event.currentTarget);
      if (categoryStatus.value === "inactive") {
        const categoryName = getDishCategoryRuleName(categoryStatus.closest("[data-dish-category-rule]"));
        if ($all(".service-dish-category", event.currentTarget).some(select => normalize(select.value) === normalize(categoryName))) showToast("Dishes in this inactive category must be reassigned or marked Inactive before saving.", "warning");
      }
      return;
    }
    const categoryChoice = event.target.closest(".dish-category-rule-choice");
    if (categoryChoice) {
      syncDishCategoryRuleChoice(categoryChoice.closest("[data-dish-category-rule]"), categoryChoice.value === "custom");
      refreshDishCategoryOptions(event.currentTarget);
      return;
    }
    const dishCategory = event.target.closest(".service-dish-category");
    if (dishCategory) {
      const card = dishCategory.closest("[data-dish-card]");
      if (card?.dataset.newDish === "1" && dishCategory.value) {
        const position = $(".service-dish-sort", card);
        if (position) position.value = String(nextDishPosition(dishCategory.value, event.currentTarget, card));
      }
      refreshDishCategoryOptions(event.currentTarget);
    }
  });
  $("#serviceDeleteModalBtn")?.addEventListener("click", () => confirmDeleteServiceFromModal(serviceId));
  $("#serviceForm")?.addEventListener("submit", event => saveService(event, serviceId));
}

function syncServiceImageSection(form) {
  if (!form) return;
  const section = $("[data-service-image-section]", form);
  if (!section) return;
  const category = form.elements.category?.value || "";
  const copy = serviceImageCopy(category);
  const hasImage = Boolean(appState.serviceImageFile) || (Boolean(section.dataset.existingImage) && !appState.serviceRemoveImage);
  const title = $("[data-service-image-title]", section);
  const helper = $("[data-service-image-help]", section);
  const uploadTitle = $("#serviceImageUploadLabel strong", section);
  const uploadHelp = $("#serviceImageUploadLabel small", section);
  const removeButton = $("#serviceRemoveImage", section);
  if (title) title.textContent = copy.title;
  if (helper) helper.textContent = copy.helper;
  if (uploadTitle) uploadTitle.textContent = hasImage ? copy.replaceLabel : copy.chooseLabel;
  if (uploadHelp) uploadHelp.textContent = copy.uploadHelp;
  if (removeButton) {
    removeButton.textContent = copy.removeLabel;
    removeButton.hidden = !hasImage;
  }
}

function syncServiceCategorySections(form = $("#serviceForm")) {
  if (!form) return;
  const category = normalizeAdminServiceCategory(form.elements.category?.value || "");
  let activeFieldset = null;
  $all("[data-service-category-section]", form).forEach(fieldset => {
    const active = Boolean(category) && fieldset.dataset.serviceCategory === category;
    fieldset.hidden = !active;
    fieldset.disabled = !active;
    fieldset.setAttribute("aria-hidden", String(!active));
    if (active) activeFieldset = fieldset;
  });
  if (activeFieldset?.matches("[data-operator-category]")) syncOperatorFormState(activeFieldset);
}

function collectPhotographyServicePayload() {
  const form = $("#serviceForm");
  const field = name => form?.elements[name]?.value === "" ? null : Number(form?.elements[name]?.value);
  const choiceField = (name, numeric = true) => {
    const choice = form?.elements[`${name}_choice`]?.value || "";
    const value = choice === "custom" ? form?.elements[`${name}_custom`]?.value || "" : choice;
    if (value === "") return null;
    return numeric ? Number(value) : String(value).trim();
  };
  const coverageTypes = $all("[data-photography-coverage]").map((row, index) => ({ id: Number($(".photo-coverage-id", row)?.value) || undefined, coverage_name: $(".photo-coverage-name", row)?.value.trim() || "", coverage_code: $(".photo-coverage-code", row)?.value.trim() || "", description: "", status: $(".photo-coverage-status", row)?.value || "active", sort_order: index }));
  const deliverables = $all("[data-photography-deliverable]").map((row, index) => {
    const quantityValue = $(".photo-deliverable-quantity", row)?.value.trim() || "";
    const addonPriceValue = $(".photo-deliverable-addon-price", row)?.value.trim() || "";
    return { id: Number($(".photo-deliverable-id", row)?.value) || undefined, deliverable_name: $(".photo-deliverable-name", row)?.value.trim() || "", description: $(".photo-deliverable-description-input", row)?.value.trim() || "", default_quantity: quantityValue === "" ? null : Number(quantityValue), unit: $(".photo-deliverable-unit-choice", row)?.value === "other" ? $(".photo-deliverable-unit-custom", row)?.value.trim() || "" : $(".photo-deliverable-unit-choice", row)?.value || "", is_included: $(".photo-deliverable-included", row)?.checked ? 1 : 0, is_optional_addon: $(".photo-deliverable-addon", row)?.checked ? 1 : 0, addon_price: addonPriceValue === "" ? null : Number(addonPriceValue), status: $(".photo-deliverable-status", row)?.value || "active", sort_order: index };
  });
  return { min_coverage_hours: field("min_coverage_hours"), max_coverage_hours: field("max_coverage_hours"), photographer_count: choiceField("photographer_count"), videographer_count: choiceField("videographer_count"), edited_photos_min: field("edited_photos_min"), edited_photos_max: field("edited_photos_max"), highlight_video_minutes_min: choiceField("highlight_video_minutes_min"), highlight_video_minutes_max: choiceField("highlight_video_minutes_max"), turnaround_days_min: choiceField("turnaround_days_min"), turnaround_days_max: choiceField("turnaround_days_max"), overtime_rate: field("overtime_rate"), location_limit: choiceField("location_limit", false) || "", transportation_policy: choiceField("transportation_policy", false) || "", coverageTypes, deliverables };
}

function confirmDeleteServiceFromModal(id) {
  if (!id) return;

  openConfirmModal({
    title: "Delete Service",
    message: "Are you sure you want to delete this service? This action cannot be undone.",
    actionText: "Delete Service",
    onConfirm: async () => {
      try {
        $("#confirmModalAction").textContent = "Deleting…";
        const service = findById(appState.data.services, id);
        const url = service && firstValue(service, ["source"], "") === "inventory"
          ? `/api/inventory/${encodeURIComponent(id)}`
          : `/api/services/${encodeURIComponent(id)}`;
        await fetchJson(url, { method: "DELETE" });
        closeConfirmModal();
        closeManagementModal();
        await loadInventoryAndServices();
        await loadDashboard();
        showToast("Service deleted successfully.", "success");
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete the service.", "error");
      }
    }
  });
}

async function saveService(event, id = "") {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.saving === "1") return;
  syncServiceCategorySections(form);
  const errorBox = $("#serviceFormError");
  const saveButton = $("#serviceSaveBtn");
  const originalSaveHtml = saveButton?.innerHTML || "";
  const showFormError = (message) => {
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.hidden = false;
  };
  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }
  const data = new FormData(form);
  data.set("is_customizable", form.elements.is_customizable?.checked ? "1" : "0");
  data.set("ai_builder_enabled", form.elements.ai_builder_enabled?.checked ? "1" : "0");
  if (appState.serviceRemoveImage) data.set("remove_image", "1");
  const isCatering = normalizeAdminServiceCategory(data.get("category")) === "Catering";
  const priceText = String(data.get("price") || "").trim();
  const minText = String(data.get("min_pax") || "").trim();
  const maxText = String(data.get("max_pax") || "").trim();
  const dishesText = String(data.get("dishes_included") || "").trim();
  const min = Number(data.get("min_pax") || 0);
  const max = Number(data.get("max_pax") || 0);
  const dishes = Number(data.get("dishes_included") || 0);
  const price = Number(data.get("price") || 0);
  const isPhotography = isPhotographyService(data.get("category"));
  const isHost = isHostService(data.get("category"));
  const isClown = isClownMagicianService(data.get("category"));
  const operatorConfig = operatorCategoryConfig(data.get("category"));
  if (isHost) {
    const hostSoundArrangement = hostPolicyValue(data, "equipment_notes");
    const hostMaterials = hostPolicyValue(data, "equipment_notes_materials");
    const hostEquipmentNotes = [hostSoundArrangement ? `Sound: ${hostSoundArrangement}` : "", hostMaterials ? `Materials: ${hostMaterials}` : ""].filter(Boolean).join("\n");
    const hostDetails = { min_coverage_hours: hostNumericValue(data, "min_coverage_hours"), max_coverage_hours: hostNumericValue(data, "max_coverage_hours"), personnel_count: hostNumericValue(data, "personnel_count"), max_audience: hostNumericValue(data, "max_audience"), program_assistance_included: form.elements.host_program_assistance_included?.checked ? 1 : 0, sound_system_required: form.elements.host_sound_system_required?.checked ? 1 : 0, overtime_rate: data.get("host_overtime_rate") === "" ? null : Number(data.get("host_overtime_rate")), location_limit: hostPolicyValue(data, "location_limit"), transportation_policy: hostPolicyValue(data, "transportation_policy"), venue_requirements: hostPolicyValue(data, "venue_requirements"), equipment_notes: hostEquipmentNotes, requires_reference_image: 0, reference_image_label: data.get("host_reference_image_label") || "Optional Program Flow or Event Reference", reference_image_help_text: data.get("host_reference_image_help_text") || "Upload an optional program flow image or event reference when it helps the Host / Emcee prepare." };
    const groups = collectStructuredOptionGroups($(".host-fields", form));
    const hostValidationError = validateHostServiceForm(groups, hostDetails, data.get("status"));
    if (hostValidationError) {
      const hostingStylesGroup = $all("[data-structured-group]").find(group => normalize($(".structured-group-name", group)?.value) === "hosting styles");
      const hasActiveHostingStyle = [...(hostingStylesGroup?.querySelectorAll("[data-structured-option]") || [])].some(option => $(".structured-option-status", option)?.value === "active" && $(".structured-option-name", option)?.value.trim());
      const missingHostingStyle = hostValidationError === "Hosting Styles must have at least one active available style." && !hasActiveHostingStyle;
      const message = missingHostingStyle ? "Choose at least one active Hosting Style." : hostValidationError;
      showFormError(message);
      const inlineHostError = hostingStylesGroup?.querySelector("[data-host-group-validation-error]");
      if (inlineHostError) { inlineHostError.textContent = message; inlineHostError.hidden = !missingHostingStyle; }
      hostingStylesGroup?.classList.toggle("has-validation-error", missingHostingStyle);
      if (missingHostingStyle) { hostingStylesGroup?.scrollIntoView({ behavior: "smooth", block: "center" }); hostingStylesGroup?.querySelector("[data-host-option-preset-value], [data-add-structured-option]")?.focus(); }
      else errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(message, "error");
      return;
    }
    $all("[data-structured-group]", $(".host-fields", form)).forEach(group => { group.classList.remove("has-validation-error"); group.querySelector("[data-host-group-validation-error]")?.toggleAttribute("hidden", true); });
    data.set("structured_details", JSON.stringify(hostDetails)); data.set("option_groups", JSON.stringify(groups));
    data.set("customer_options_schema", JSON.stringify({}));
  } else if (isClown) {
    const configuration = collectClownServiceConfiguration(form, data);
    const clownValidationError = validateClownServiceForm(configuration);
    if (clownValidationError) {
      showFormError(clownValidationError);
      errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(clownValidationError, "error");
      return;
    }
    data.set("structured_details", JSON.stringify(configuration.structuredDetails));
    data.set("option_groups", JSON.stringify(configuration.groups));
    data.set("customer_options_schema", JSON.stringify(configuration.schema));
  } else if (operatorConfig) {
    const category = normalizeAdminServiceCategory(data.get("category"));
    const configuration = collectOperatorServiceConfiguration(form, data, category);
    const operatorValidation = validateOperatorServiceForm(configuration, category, form);
    if (operatorValidation) {
      showFormError(operatorValidation.message);
      operatorValidation.field?.scrollIntoView({ behavior: "smooth", block: "center" });
      operatorValidation.field?.focus();
      if (!operatorValidation.field) errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(operatorValidation.message, "error");
      return;
    }
    data.set("structured_details", JSON.stringify(configuration.structuredDetails));
    data.set("option_groups", JSON.stringify(configuration.groups));
    data.set("customer_options_schema", JSON.stringify(configuration.schema));
  } else {
    data.set("structured_details", JSON.stringify({}));
    data.set("option_groups", JSON.stringify([]));
    data.set("customer_options_schema", JSON.stringify({}));
  }
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) return showToast("Base price must use numbers only, with up to 2 decimal places.", "error");
  if (price <= 0 || price > 999999) return showToast("Base price must be between 1 and 999,999 only.", "error");
  if (minText && !/^\d+$/.test(minText)) return showToast("Minimum pax must be a whole number only.", "error");
  if (maxText && !/^\d+$/.test(maxText)) return showToast("Maximum pax must be a whole number only.", "error");
  if (dishesText && !/^\d+$/.test(dishesText)) return showToast("Number of dishes must be a whole number only.", "error");
  if (min && (min < 1 || min > 120)) return showToast("Minimum pax must be between 1 and 120 only.", "error");
  if (max && (max < 1 || max > 120)) return showToast("Maximum pax must be between 1 and 120 only.", "error");
  if (min && max && min > max) return showToast("Minimum pax should not be greater than maximum pax.", "error");
  if (dishes < 0) return showToast("Number of dishes should not be negative.", "error");
  if (isPhotography) {
    const photo = collectPhotographyServicePayload();
    const namedDeliverables = photo.deliverables.filter(row => row.deliverable_name);
    const hasBlankActiveDeliverable = photo.deliverables.some(row => row.status === "active" && !row.deliverable_name);
    const ranges = [["coverage hours", photo.min_coverage_hours, photo.max_coverage_hours], ["edited photos", photo.edited_photos_min, photo.edited_photos_max], ["highlight video duration", photo.highlight_video_minutes_min, photo.highlight_video_minutes_max], ["turnaround", photo.turnaround_days_min, photo.turnaround_days_max]];
    const belowMinimum = [["coverage hours", photo.min_coverage_hours, photo.max_coverage_hours], ["highlight video duration", photo.highlight_video_minutes_min, photo.highlight_video_minutes_max], ["turnaround", photo.turnaround_days_min, photo.turnaround_days_max]].some(([, minValue, maxValue]) => [minValue, maxValue].some(value => value !== null && value < 1));
    const invalidRange = ranges.find(([label, minValue, maxValue]) => minValue !== null && maxValue !== null && minValue > maxValue);
    const namedCoverageTypes = photo.coverageTypes.filter(row => row.coverage_name);
    const duplicateCoverage = new Set(namedCoverageTypes.map(row => normalize(row.coverage_name))).size !== namedCoverageTypes.length;
    const duplicateDeliverable = new Set(namedDeliverables.map(row => normalize(row.deliverable_name))).size !== namedDeliverables.length;
    const hasActiveDeliverable = namedDeliverables.some(row => row.status === "active");
    const invalidAddonPrice = namedDeliverables.some(row => row.is_optional_addon && (row.addon_price === null || !Number.isFinite(row.addon_price) || row.addon_price < 0));
    const message = belowMinimum ? "Coverage, highlight duration, and turnaround values must be at least 1." : invalidRange ? `Minimum ${invalidRange[0]} cannot exceed maximum.` : duplicateCoverage ? "Coverage type names must be unique." : duplicateDeliverable ? "Deliverable names must be unique." : photo.coverageTypes.filter(row => row.status === "active" && row.coverage_name).length === 0 ? "Add at least one named active coverage type." : hasBlankActiveDeliverable || !hasActiveDeliverable ? "Add at least one named active deliverable under the Deliverables section." : invalidAddonPrice ? "Optional deliverables need a non-negative add-on price." : "";
    if (message) { showFormError(message); if (hasBlankActiveDeliverable || !hasActiveDeliverable || invalidAddonPrice) focusPhotographyDeliverablesError(); else errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" }); showToast(message, "error"); return; }
    photo.deliverables = namedDeliverables;
    clearPhotographyDeliverablesError();
    data.set("photography_details", JSON.stringify(photo));
    data.set("coverage_types", JSON.stringify(photo.coverageTypes));
    data.set("deliverables", JSON.stringify(photo.deliverables));
  } else {
    data.set("photography_details", JSON.stringify({}));
    data.set("coverage_types", JSON.stringify([]));
    data.set("deliverables", JSON.stringify([]));
  }
  if (isCatering) {
    const inclusions = collectCateringInclusions(form);
    if (inclusions.error) return showToast(inclusions.error, "error");
    data.set("included_staff_materials", inclusions.value || inclusions.legacyNote || JSON.stringify({ version: 1, staff: [], materials: [] }));
    const servingStyles = collectServiceServingStyles();
    const categoryRules = collectDishCategoryRules(form);
    const dishRows = collectServiceDishRows(data);
    const availableDishCount = dishRows.filter(dish => dish.status === "available").length;
    const dishNames = dishRows.map(dish => `${normalize(dish.dish_category)}\u0000${normalize(dish.dish_name)}`).filter(Boolean);
    const categoryNames = categoryRules.map(rule => normalize(rule.category_name)).filter(Boolean);
    const configuredCategories = new Set(categoryNames);
    const activeCategories = new Set(categoryRules.filter(rule => rule.status === "active").map(rule => normalize(rule.category_name)));
    if (!servingStyles.some(style => style.status === "active")) return showToast("Add at least one active serving style.", "error");
    if (!categoryRules.length) return showToast("Add at least one menu category.", "error");
    if (categoryRules.some(rule => !rule.category_name)) return showToast("Every menu category must have a name.", "error");
    if (new Set(categoryNames).size !== categoryNames.length) return showToast("Menu category names must be unique.", "error");
    if (categoryRules.some(rule => !Number.isInteger(rule.min_choices) || rule.min_choices < 0 || !Number.isInteger(rule.max_choices) || rule.max_choices < 1 || rule.max_choices < rule.min_choices)) return showToast("Each menu category needs valid minimum and maximum choice limits.", "error");
    if (categoryRules.some(rule => !Number.isInteger(rule.sort_order) || rule.sort_order < 0)) return showToast("Category positions must be non-negative whole numbers.", "error");
    if (categoryRules.some(rule => rule.is_required && rule.min_choices < 1)) return showToast("Required menu categories need at least one minimum choice.", "error");
    if (!availableDishCount) return showToast("Add at least one available dish.", "error");
    if (dishRows.some(dish => !dish.dish_name)) return showToast("Every dish must have a name.", "error");
    if (dishRows.some(dish => !Number.isInteger(dish.sort_order) || dish.sort_order < 0)) return showToast("Dish positions must be non-negative whole numbers.", "error");
    if (dishRows.some(dish => !configuredCategories.has(normalize(dish.dish_category)))) return showToast("Every dish must use a configured menu category.", "error");
    if (dishRows.some(dish => dish.status === "available" && !activeCategories.has(normalize(dish.dish_category)))) return showToast("Available dishes must belong to an active menu category.", "error");
    if (new Set(dishNames).size !== dishNames.length) return showToast("Dish names must be unique within each menu category.", "error");
    data.set("serving_styles", JSON.stringify(servingStyles));
    data.set("dish_category_rules", JSON.stringify(categoryRules));
    data.set("dishes", JSON.stringify(dishRows));
    data.set("serving_style", servingStyles[0]?.style_name || "");
    data.set("menu_inclusions", dishRows.map(dish => dish.dish_name).filter(Boolean).join("\n"));
  } else {
    data.set("serving_styles", JSON.stringify([]));
    data.set("dish_category_rules", JSON.stringify([]));
    data.set("dishes", JSON.stringify([]));
  }
  try {
    form.dataset.saving = "1";
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = "Saving...";
    }
    const existing = id ? findById(appState.data.services, id) : null;
    let url = id ? `/api/services/${encodeURIComponent(id)}` : API.services;
    if (existing && firstValue(existing, ["source"], "") === "inventory") {
      data.set("item_name", data.get("service_name"));
      data.set("item_type", "service");
      data.set("quantity", firstValue(existing, ["quantity"], 1));
      url = `/api/inventory/${encodeURIComponent(id)}`;
    }
    const response = await fetch(url, {
      method: id ? "PUT" : "POST",
      credentials: "same-origin",
      headers: { "Accept": "application/json" },
      body: data
    });
    const contentType = response.headers.get("content-type") || "";
    const result = contentType.includes("application/json")
      ? await response.json()
      : { message: await response.text() };

    if (!response.ok) {
      throw new Error(result.message || result.error || "Unable to save service.");
    }

    showToast(id ? "Service updated successfully." : "Service added successfully.", "success");
    appState.serviceRemoveImage = false;
    clearServiceDishObjectUrls();
    closeManagementModal();
    try {
      await loadInventoryAndServices();
    } catch (refreshError) {
      showToast("Service was saved, but the services list could not be refreshed.", "error");
    }
  } catch (error) {
    const message = error.message || "Unable to save service.";
    showFormError(message);
    showToast(message, "error");
  } finally {
    delete form.dataset.saving;
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.innerHTML = originalSaveHtml;
    }
  }
}

function openInventoryView(id) {
  const item = findById(appState.data.inventory, id);
  if (!item) return showToast("Inventory item not found.", "error");
  const isShop = isShopItem(item);
  const priceUnit = firstValue(item, ["price_unit"], "per item");
  const piecesPerPack = firstValue(item, ["pieces_per_pack"], null);
  const setContents = firstValue(item, ["set_contents"], null);
  const setComponents = asArray(firstValue(item, ["set_components"], []));
  const isCompositeSet = !isShop && normalize(priceUnit) === "per set" && setComponents.length > 0;
  const capacityPerSet = Number(firstValue(item, ["capacity_per_set"], 0));
  const rows = [
    ["Item Name", esc(firstValue(item, ["item_name", "name"], ""))],
    ["Category", esc(firstValue(item, ["category"], "—"))],
    ["Description", esc(firstValue(item, ["description"], "—"))],
    ["Quantity / Stock", esc(formatCount(firstValue(item, ["quantity"], 0)))],
    ["Stock Status", badge(stockStatus(item))],
    ["Price", formatPeso(firstValue(item, ["price"], 0))],
    ["Price Unit", esc(priceUnit)],
    ...(normalize(priceUnit) === "per pack"
      ? [["Pieces per Pack", piecesPerPack == null ? "—" : `${formatCount(piecesPerPack)} pieces`]]
      : []),
    ...(normalize(priceUnit) === "per set"
      ? (isCompositeSet
        ? [
            ["Guest Capacity per Set", Number.isFinite(capacityPerSet) && capacityPerSet > 0 ? `${formatCount(capacityPerSet)} guests` : "Not pax-based"],
            ["Calculated Available Sets", formatCount(firstValue(item, ["calculated_set_quantity"], 0))]
          ]
        : [["Set Includes", setContents == null ? "—" : esc(setContents)]])
      : []),
    ["Base Item Type", isShop ? "Shop Item" : "Rental Item"],
    ["Available as Event Add-on", boolLabel(firstValue(item, ["is_event_addon"], 0))],
    ["AI Builder Enabled", boolLabel(firstValue(item, ["ai_builder_enabled"], 0))],
    ["Visible to Customers", boolLabel(firstValue(item, ["is_visible"], 1))],
    ["Customizable", boolLabel(firstValue(item, ["is_customizable"], false))],
    ["Status", badge(firstValue(item, ["status"], "active"))],
    ["Created", esc(formatDate(firstValue(item, ["created_at"], "")))]
  ];
  const variants = asArray(firstValue(item, ["variants"], []));
  const variantHtml = variants.length
    ? `<div class="management-list">${variants.map(v => `<div><strong>${esc([v.color, v.size].filter(Boolean).join(" / ") || "Variant")}</strong><small>Qty: ${formatCount(v.quantity)} | ${esc(v.status || "available")}</small></div>`).join("")}</div>`
    : `<p class="muted-text">No variants added.</p>`;
  const componentHtml = isCompositeSet
    ? `<section class="management-form-section"><h4>Components</h4><div class="management-list">${setComponents.map(component => `<div><strong>${esc(firstValue(component, ["component_item_name"], "Rental asset"))}</strong><small>Quantity per set: ${formatCount(firstValue(component, ["quantity_per_set"], 0))}</small></div>`).join("")}</div></section>`
    : "";
  openManagementModal(isShop ? "Shop Product Details" : "Rental Asset Details", isShop ? "Review sale product stock, pricing, and variants." : "Review rental/event-use asset quantity, pricing, and availability.", `${imagePreview(firstValue(item, ["image"], ""))}${detailGrid(rows)}${componentHtml}<section class="management-form-section"><h4>Variants</h4>${variantHtml}</section>`);
}

function inventoryCategoryOptions(categories, selected = "") {
  return categories
    .map(category => `<option value="${esc(category)}"${category === selected ? " selected" : ""}>${esc(category)}</option>`)
    .join("");
}

function inventorySetComponentCandidates(parentId = "") {
  return appState.data.inventory.filter(item => {
    const id = Number(firstValue(item, ["id", "item_id"], 0));
    const status = normalize(firstValue(item, ["status"], "available"));
    const hasUsableStock = Number.isFinite(availableQty(item)) && availableQty(item) >= 0;
    return id > 0
      && id !== Number(parentId || 0)
      && normalize(firstValue(item, ["item_type"], "")) === "for_rent"
      && !["inactive", "deleted", "archived"].includes(status)
      && normalize(firstValue(item, ["price_unit"], "")) !== "per set"
      && asArray(firstValue(item, ["set_components"], [])).length === 0
      && hasUsableStock;
  });
}

function renderInventorySetComponentRow(component = {}, parentId = "") {
  const selectedId = Number(firstValue(component, ["component_inventory_id", "id"], 0));
  const savedName = firstValue(component, ["component_item_name", "item_name"], "Unavailable rental asset");
  const candidates = inventorySetComponentCandidates(parentId);
  const selectedExists = candidates.some(item => Number(firstValue(item, ["id", "item_id"], 0)) === selectedId);
  const unavailableOption = selectedId && !selectedExists
    ? `<option value="${selectedId}" selected>${esc(savedName)} (Unavailable)</option>`
    : "";
  const options = candidates.map(item => {
    const id = Number(firstValue(item, ["id", "item_id"], 0));
    const name = firstValue(item, ["item_name", "name"], "Rental asset");
    return `<option value="${id}"${id === selectedId ? " selected" : ""}>${esc(name)} — ${formatCount(availableQty(item))} available</option>`;
  }).join("");

  return `<article class="inventory-set-component-row" data-inventory-set-component-row>
    <label>Component Rental Asset*<select data-set-component-id required><option value="">Select a rental asset</option>${unavailableOption}${options}</select></label>
    <label>Quantity per Set*<input type="number" data-set-component-quantity min="1" max="100000" step="1" inputmode="numeric" required value="${esc(firstValue(component, ["quantity_per_set"], 1))}"></label>
    <div class="inventory-component-preview" data-set-component-preview>Choose a component to view availability.</div>
    <button type="button" class="row-action danger" data-remove-set-component><span class="material-symbols-rounded" aria-hidden="true">delete</span>Remove</button>
  </article>`;
}

function refreshInventorySetComponentAvailability(formRoot = document.getElementById("inventoryForm")) {
  const rows = $all("[data-inventory-set-component-row]", formRoot);
  const selectedIds = rows.map(row => Number(row.querySelector("[data-set-component-id]")?.value || 0)).filter(Boolean);
  const duplicateIds = new Set(selectedIds.filter((id, index) => selectedIds.indexOf(id) !== index));
  const candidateMap = new Map(inventorySetComponentCandidates(formRoot?.dataset?.inventoryId).map(item => [Number(firstValue(item, ["id", "item_id"], 0)), item]));
  const supportedSetCounts = [];

  rows.forEach(row => {
    const select = row.querySelector("[data-set-component-id]");
    const quantityInput = row.querySelector("[data-set-component-quantity]");
    const preview = row.querySelector("[data-set-component-preview]");
    const selectedId = Number(select?.value || 0);
    const quantityPerSet = Number(quantityInput?.value || 0);
    row.classList.toggle("is-duplicate", duplicateIds.has(selectedId));

    Array.from(select?.options || []).forEach(option => {
      const optionId = Number(option.value || 0);
      option.disabled = optionId > 0 && optionId !== selectedId && selectedIds.includes(optionId);
    });

    const item = candidateMap.get(selectedId);
    if (!item || !Number.isInteger(quantityPerSet) || quantityPerSet < 1) {
      if (preview) preview.textContent = selectedId ? "Enter a valid quantity per set." : "Choose a component to view availability.";
      return;
    }

    const available = Math.max(0, Math.floor(availableQty(item)));
    const supports = Math.floor(available / quantityPerSet);
    supportedSetCounts.push(supports);
    if (preview) preview.textContent = `Available stock: ${formatCount(available)} · Required per set: ${formatCount(quantityPerSet)} · Supports: ${formatCount(supports)} sets`;
  });

  const calculated = rows.length >= 2
    && supportedSetCounts.length === rows.length
    && duplicateIds.size === 0
      ? Math.min(...supportedSetCounts)
      : 0;
  const quantityInput = formRoot?.elements?.quantity;
  const output = formRoot?.querySelector("[data-calculated-set-availability]");
  if (quantityInput) quantityInput.value = String(calculated);
  if (output) output.textContent = `${formatCount(calculated)} complete sets`;
  return { rows, selectedIds, duplicateIds, calculated };
}

function addInventorySetComponentRow(formRoot = document.getElementById("inventoryForm"), component = {}) {
  const container = formRoot?.querySelector("[data-inventory-set-components]");
  if (!container) return;
  container.insertAdjacentHTML("beforeend", renderInventorySetComponentRow(component, formRoot.dataset.inventoryId));
  sanitizeWholeNumberInput(container.lastElementChild?.querySelector("[data-set-component-quantity]"), 100000, 6);
  refreshInventorySetComponentAvailability(formRoot);
}

function syncInventoryCustomCategory(formRoot = document.getElementById("inventoryForm"), focusCustom = false) {
  const categoryChoice = formRoot?.elements?.category_choice;
  const categoryCustom = formRoot?.elements?.category_custom;
  const customWrap = formRoot?.querySelector("[data-inventory-custom-category-wrap]");
  if (!categoryChoice || !categoryCustom || !customWrap) return;

  const customSelected = categoryChoice.value === "__custom__";
  customWrap.hidden = !customSelected;
  categoryCustom.required = customSelected;
  if (customSelected && focusCustom) categoryCustom.focus();
}

function syncInventoryUnitDetails(formRoot = document.getElementById("inventoryForm")) {
  const priceUnit = formRoot?.elements?.price_unit;
  const piecesPerPack = formRoot?.elements?.pieces_per_pack;
  const setContents = formRoot?.elements?.set_contents;
  const packWrap = formRoot?.querySelector("[data-inventory-pack-size-wrap]");
  const setWrap = formRoot?.querySelector("[data-inventory-set-contents-wrap]");
  const compositeSection = formRoot?.querySelector("[data-inventory-composite-set-section]");
  const componentsContainer = formRoot?.querySelector("[data-inventory-set-components]");
  const capacityPerSet = formRoot?.elements?.capacity_per_set;
  const quantityNote = formRoot?.querySelector("[data-inventory-unit-quantity-note]");
  const quantityLabel = formRoot?.querySelector("[data-inventory-quantity-label]");
  const quantityInput = formRoot?.elements?.quantity;
  if (!priceUnit || !piecesPerPack || !setContents || !packWrap || !setWrap || !compositeSection) return;

  const normalizedUnit = normalize(priceUnit.value);
  const isRental = normalize(formRoot.elements?.item_type?.value) === "for_rent";
  const usesPacks = normalizedUnit === "per pack";
  const usesSets = normalizedUnit === "per set";
  const usesCompositeSet = isRental && usesSets;
  packWrap.hidden = !usesPacks;
  setWrap.hidden = !usesSets || isRental;
  compositeSection.hidden = !usesCompositeSet;
  piecesPerPack.required = usesPacks;
  setContents.required = usesSets && !isRental;
  if (!usesPacks) piecesPerPack.value = "";
  if (!usesSets || isRental) setContents.value = "";

  if (usesCompositeSet) {
    if (componentsContainer && !componentsContainer.children.length) {
      addInventorySetComponentRow(formRoot);
      addInventorySetComponentRow(formRoot);
    }
    if (quantityInput) {
      quantityInput.readOnly = true;
      quantityInput.setAttribute("aria-readonly", "true");
    }
    if (quantityLabel) quantityLabel.textContent = "Available Sets";
    refreshInventorySetComponentAvailability(formRoot);
  } else {
    if (componentsContainer) componentsContainer.innerHTML = "";
    if (capacityPerSet) capacityPerSet.value = "";
    if (quantityInput) {
      quantityInput.readOnly = false;
      quantityInput.removeAttribute("aria-readonly");
    }
    if (quantityLabel) quantityLabel.textContent = "Quantity";
  }

  if (quantityNote) {
    quantityNote.textContent = usesPacks
      ? "Quantity means the number of complete packs currently in stock."
      : usesCompositeSet
        ? "Calculated automatically from the available stock of the selected components."
        : usesSets
        ? "Quantity means the number of complete sets currently in stock."
        : "Quantity unit guidance";
    quantityNote.classList.toggle("is-visible", usesPacks || usesSets);
    quantityNote.setAttribute("aria-hidden", usesPacks || usesSets ? "false" : "true");
  }
}

function openInventoryForm(item = null, mode = "rental") {
  const isEdit = Boolean(item);
  const isShop = mode === "shop" || normalize(firstValue(item, ["item_type"], "")) === "for_sale";
  const baseItemType = isShop ? "for_sale" : "for_rent";
  const baseItemLabel = isShop ? "Shop Item" : "Rental Item";
  const baseItemDescription = isShop
    ? "This item is purchased and is not returned."
    : "This item is reserved for an event and returned afterward.";
  const eventAddonEnabled = isEnabledFlag(firstValue(item, ["is_event_addon"], 0));
  const aiBuilderEnabled = isEnabledFlag(firstValue(item, ["ai_builder_enabled"], 0));
  const customerVisible = isEnabledFlag(firstValue(item, ["is_visible"], 1), true);
  const categories = isShop ? SHOP_PRODUCT_CATEGORIES : RENTAL_ASSET_CATEGORIES;
  const savedCategory = String(firstValue(item, ["category"], "") || "").trim();
  const matchedCategory = categories.find(category => normalize(category) === normalize(savedCategory)) || "";
  const categoryChoice = matchedCategory || (savedCategory ? "__custom__" : "");
  const customCategory = categoryChoice === "__custom__" ? savedCategory : "";
  const savedPriceUnit = firstValue(item, ["price_unit"], "per item");
  const usesPacks = normalize(savedPriceUnit) === "per pack";
  const usesSets = normalize(savedPriceUnit) === "per set";
  const usesCompositeSet = !isShop && usesSets;
  const savedSetContents = usesSets && isShop ? firstValue(item, ["set_contents"], "") : "";
  const itemId = firstValue(item, ["id", "item_id"], "");
  const savedSetComponents = asArray(firstValue(item, ["set_components"], []));
  const initialSetComponents = usesCompositeSet
    ? (savedSetComponents.length ? savedSetComponents : [{}, {}])
    : [];
  appState.inventoryRemoveImage = false;
  const body = `
    <form id="inventoryForm" class="management-form" data-inventory-id="${esc(itemId)}">
      <section class="management-form-section"><h4>${isEdit ? "Edit" : "Add"} ${isShop ? "Shop Item" : "Rental Asset"}</h4>
        <div class="inventory-top-grid">
          <label class="inventory-name-field">${isShop ? "Product Name" : "Asset Name"}<input name="item_name" required value="${esc(firstValue(item, ["item_name", "name"], ""))}"></label>
          <div class="inventory-category-column"><label class="inventory-category-field">Category<select name="category_choice" required><option value=""${categoryChoice ? "" : " selected"}>Select a category</option>${inventoryCategoryOptions(categories, matchedCategory)}<option value="__custom__"${categoryChoice === "__custom__" ? " selected" : ""}>Custom</option></select></label><div class="inventory-custom-category-row" data-inventory-custom-category-wrap${categoryChoice === "__custom__" ? "" : " hidden"}><label>Custom Category*<input name="category_custom" maxlength="100" value="${esc(customCategory)}"></label></div></div>
        </div>
        <label class="inventory-description-field">Description<textarea name="description" rows="3">${esc(firstValue(item, ["description"], ""))}</textarea></label>
        <div class="inventory-pricing-grid">
          <div class="inventory-quantity-field"><label><span data-inventory-quantity-label>${usesCompositeSet ? "Available Sets" : "Quantity"}</span><input type="text" id="inventoryQuantity" name="quantity" inputmode="numeric" maxlength="6" required value="${esc(firstValue(item, ["calculated_set_quantity", "quantity"], ""))}"${usesCompositeSet ? " readonly aria-readonly=\"true\"" : ""}></label><small class="inventory-unit-quantity-note${usesPacks || usesSets ? " is-visible" : ""}" data-inventory-unit-quantity-note aria-hidden="${usesPacks || usesSets ? "false" : "true"}">${usesPacks ? "Quantity means the number of complete packs currently in stock." : usesCompositeSet ? "Calculated automatically from the available stock of the selected components." : usesSets ? "Quantity means the number of complete sets currently in stock." : "Quantity unit guidance"}</small></div>
          <label>Price<input type="text" id="inventoryPrice" name="price" inputmode="decimal" maxlength="9" required value="${esc(firstValue(item, ["price"], ""))}"></label>
          <div class="inventory-price-unit-stack"><label>Price Unit<select name="price_unit">${["per item", "per piece", "per set", "per rental", "per event", "per hour", "per pack", "per box"].map(v => `<option value="${v}"${normalize(savedPriceUnit) === v ? " selected" : ""}>${v}</option>`).join("")}</select></label><label class="inventory-nested-field" data-inventory-pack-size-wrap${usesPacks ? "" : " hidden"}>Pieces per Pack*<input type="number" name="pieces_per_pack" min="1" max="100000" step="1" inputmode="numeric" placeholder="Example: 12" value="${usesPacks ? esc(firstValue(item, ["pieces_per_pack"], "")) : ""}"><small>Enter the number of individual pieces contained in one pack.</small></label><label class="inventory-nested-field" data-inventory-set-contents-wrap${usesSets && isShop ? "" : " hidden"}>Set Includes*<input type="text" name="set_contents" maxlength="255" placeholder="Example: 1 table + 4 chairs" value="${esc(savedSetContents)}"><small>Describe everything included in one complete set.</small></label></div>
        </div>
        <section class="inventory-composite-set-section" data-inventory-composite-set-section${usesCompositeSet ? "" : " hidden"}>
          <div class="inventory-composite-heading"><div><h5>Set Components and Capacity</h5><p>Build one complete rental set from separate Rental Asset stock records.</p></div><button type="button" class="row-action" data-add-set-component><span class="material-symbols-rounded" aria-hidden="true">add</span>Add Component</button></div>
          <label class="inventory-capacity-field">Guest Capacity per Set (Optional)<input type="number" name="capacity_per_set" min="1" max="100000" step="1" inputmode="numeric" placeholder="Example: 4" value="${usesCompositeSet ? esc(firstValue(item, ["capacity_per_set"], "")) : ""}"><small>Enter the number of guests one complete set can accommodate. Leave this blank for decoration, equipment, souvenir, or other sets that are not based on guest capacity.</small></label>
          <div class="inventory-set-components" data-inventory-set-components>${initialSetComponents.map(component => renderInventorySetComponentRow(component, itemId)).join("")}</div>
          <div class="inventory-calculated-sets"><span>Calculated Available Sets</span><strong data-calculated-set-availability>${formatCount(firstValue(item, ["calculated_set_quantity"], 0))} complete sets</strong></div>
          <p class="inventory-composite-stock-note"><span class="material-symbols-rounded" aria-hidden="true">info</span>Component stock remains separate. This preview does not reserve or mutate inventory.</p>
        </section>
        <div class="management-form-grid inventory-classification-grid">
          <input type="hidden" name="item_type" value="${baseItemType}">
          <div class="inventory-classification-field"><span>Base Item Type</span><strong><span class="material-symbols-rounded" aria-hidden="true">${isShop ? "shopping_bag" : "event_seat"}</span>${baseItemLabel}</strong><small>${baseItemDescription}</small></div>
          <p class="inventory-stock-status-note"><span class="material-symbols-rounded" aria-hidden="true">inventory_2</span>Stock status is calculated automatically from the available quantity.</p>
          <label class="switch-field"><input type="checkbox" name="is_customizable" ${String(firstValue(item, ["is_customizable"], "0")) === "1" || firstValue(item, ["is_customizable"], false) === true ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customizable</span></label>
        </div>
      </section>
      <section class="management-form-section inventory-availability-section"><h4>Availability and Recommendations</h4><p class="form-help">Control where this item can appear without changing whether it is rented or sold.</p>
        <div class="inventory-setting-list">
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="is_event_addon" ${eventAddonEnabled ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Available as an event add-on</span><small>Allow this rental or shop item to be included in event packages and booking add-ons.</small></span></label>
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="ai_builder_enabled" ${aiBuilderEnabled ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Allow AI Builder recommendation</span><small>Allow the Custom Package Builder to recommend this item when it matches the customer's preferences.</small></span></label>
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="is_visible" ${customerVisible ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Visible to customers</span><small>Show this item in the appropriate customer catalogue.</small></span></label>
        </div>
      </section>
      <section class="management-form-section"><h4>${isShop ? "Product Image" : "Asset Image"}</h4>
        <label class="management-upload-box" for="inventoryImageInput"><span class="material-symbols-rounded">add_photo_alternate</span><strong>Choose ${isShop ? "product" : "asset"} image</strong><small>Upload an image for this ${isShop ? "shop product" : "rental asset"}.</small></label>
        <input id="inventoryImageInput" class="management-file-input" type="file" name="image" accept="image/*">
        <div id="inventoryImagePreview">${imagePreview(firstValue(item, ["image"], ""))}</div>
        <button type="button" class="row-action danger" id="inventoryRemoveImage">Remove Image</button>
      </section>
    </form>`;
  const footer = `
    <div class="modal-footer-left">${isEdit ? `<button type="button" class="btn-primary danger" id="inventoryDeleteModalBtn">Delete Item</button>` : ""}</div>
    <div class="modal-footer-actions">
      <button type="button" class="btn-ghost" id="managementModalCancel">Cancel</button>
      <button type="submit" form="inventoryForm" class="btn-primary"><span class="material-symbols-rounded">save</span>${isEdit ? "Save Changes" : "Save Item"}</button>
    </div>`;
  openManagementModal(isEdit ? `Edit ${isShop ? "Shop Product" : "Rental Asset"}` : `Add ${isShop ? "Shop Product" : "Rental Asset"}`, isShop ? "Manage sale products, variants, pricing, and stock." : "Add an item used for rental or event setup only.", body, footer);
  sanitizeNonNegativeWholeNumberInput(document.getElementById("inventoryQuantity"), 999999, 6);
  sanitizeMoneyInput(document.getElementById("inventoryPrice"));
  const inventoryForm = document.getElementById("inventoryForm");
  sanitizeWholeNumberInput(inventoryForm?.elements?.pieces_per_pack, 100000, 6);
  sanitizeWholeNumberInput(inventoryForm?.elements?.capacity_per_set, 100000, 6);
  $all("[data-set-component-quantity]", inventoryForm).forEach(input => sanitizeWholeNumberInput(input, 100000, 6));
  inventoryForm?.elements?.category_choice?.addEventListener("change", () => syncInventoryCustomCategory(inventoryForm, true));
  inventoryForm?.elements?.price_unit?.addEventListener("change", () => {
    syncInventoryUnitDetails(inventoryForm);
  });
  inventoryForm?.addEventListener("click", event => {
    if (event.target.closest("[data-add-set-component]")) addInventorySetComponentRow(inventoryForm);
    const removeButton = event.target.closest("[data-remove-set-component]");
    if (removeButton) {
      removeButton.closest("[data-inventory-set-component-row]")?.remove();
      refreshInventorySetComponentAvailability(inventoryForm);
    }
  });
  inventoryForm?.addEventListener("input", event => {
    if (event.target.matches("[data-set-component-quantity]")) refreshInventorySetComponentAvailability(inventoryForm);
  });
  inventoryForm?.addEventListener("change", event => {
    if (event.target.matches("[data-set-component-id]")) refreshInventorySetComponentAvailability(inventoryForm);
  });
  syncInventoryCustomCategory(inventoryForm);
  syncInventoryUnitDetails(inventoryForm);
  $("#inventoryImageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    appState.inventoryRemoveImage = false;
    $("#inventoryImagePreview").innerHTML = file ? imagePreview(URL.createObjectURL(file)) : imagePreview(firstValue(item, ["image"], ""));
  });
  $("#inventoryRemoveImage")?.addEventListener("click", () => {
    appState.inventoryRemoveImage = true;
    const input = $("#inventoryImageInput");
    if (input) input.value = "";
    $("#inventoryImagePreview").innerHTML = imagePreview("");
  });
  $("#inventoryDeleteModalBtn")?.addEventListener("click", () => confirmDeleteInventoryFromModal(itemId));
  $("#inventoryForm")?.addEventListener("submit", event => saveInventory(event, itemId));
}

function confirmDeleteInventoryFromModal(id) {
  if (!id) return;

  openConfirmModal({
    title: "Delete Inventory Item",
    message: "Are you sure you want to delete this inventory item? This action cannot be undone.",
    actionText: "Delete Item",
    onConfirm: async () => {
      try {
        await fetchJson(`/api/inventory/${encodeURIComponent(id)}`, { method: "DELETE" });
        showToast("Inventory item deleted successfully.", "success");
        closeConfirmModal();
        closeManagementModal();
        await loadInventoryAndServices();
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete inventory item. It may be connected to existing records.", "error");
      }
    }
  });
}

async function saveInventory(event, id = "") {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const categoryChoice = String(form.elements.category_choice?.value || "").trim();
  const categoryCustom = String(form.elements.category_custom?.value || "").trim();
  const finalCategory = categoryChoice === "__custom__" ? categoryCustom : categoryChoice;
  if (!finalCategory) return showToast("Select or enter a category.", "error");
  if (finalCategory.length > 100) return showToast("Category must not exceed 100 characters.", "error");
  data.set("category", finalCategory);
  data.delete("category_choice");
  data.delete("category_custom");

  const isShopForm = appState.currentPage === "shop-items";
  data.set("item_type", isShopForm ? "for_sale" : "for_rent");
  data.set("management_context", isShopForm ? "shop_products" : "rental_assets");
  const priceUnit = String(form.elements.price_unit?.value || "").trim().toLowerCase();
  const isCompositeRentalSet = !isShopForm && priceUnit === "per set";
  const piecesPerPack = String(form.elements.pieces_per_pack?.value || "").trim();
  const setContents = String(form.elements.set_contents?.value || "").trim();
  if (priceUnit === "per pack") {
    if (!/^\d+$/.test(piecesPerPack) || Number(piecesPerPack) < 1 || Number(piecesPerPack) > 100000) {
      return showToast("Enter how many pieces are included in each pack.", "error");
    }
    data.set("pieces_per_pack", String(Number(piecesPerPack)));
    data.set("set_contents", "");
  } else if (priceUnit === "per set" && isShopForm) {
    if (!setContents) return showToast("Describe what is included in one complete set.", "error");
    if (setContents.length > 255) return showToast("Set Includes must not exceed 255 characters.", "error");
    data.set("pieces_per_pack", "");
    data.set("set_contents", setContents);
  } else {
    data.set("pieces_per_pack", "");
    data.set("set_contents", "");
  }

  if (isCompositeRentalSet) {
    const capacityText = String(form.elements.capacity_per_set?.value || "").trim();
    if (capacityText && (!/^\d+$/.test(capacityText) || Number(capacityText) < 1 || Number(capacityText) > 100000)) {
      return showToast("Guest Capacity per Set must be a positive whole number.", "error");
    }

    const availability = refreshInventorySetComponentAvailability(form);
    if (availability.rows.length < 2) {
      return showToast("Add at least two rental components to create a complete set.", "error");
    }
    if (availability.duplicateIds.size) {
      return showToast("Each component can only be added once. Increase its Quantity per Set instead.", "error");
    }

    const candidates = new Set(inventorySetComponentCandidates(id).map(item => Number(firstValue(item, ["id", "item_id"], 0))));
    const components = availability.rows.map(row => ({
      component_inventory_id: Number(row.querySelector("[data-set-component-id]")?.value || 0),
      quantity_per_set: Number(row.querySelector("[data-set-component-quantity]")?.value || 0)
    }));
    const invalidRow = availability.rows.find((row, index) => {
      const component = components[index];
      const invalid = !Number.isInteger(component.component_inventory_id)
        || component.component_inventory_id <= 0
        || component.component_inventory_id === Number(id || 0)
        || !candidates.has(component.component_inventory_id)
        || !Number.isInteger(component.quantity_per_set)
        || component.quantity_per_set < 1
        || component.quantity_per_set > 100000;
      row.classList.toggle("is-invalid", invalid);
      return invalid;
    });
    if (invalidRow) return showToast("Select a valid Rental Asset and quantity for every set component.", "error");

    data.set("capacity_per_set", capacityText ? String(Number(capacityText)) : "");
    data.set("set_components_json", JSON.stringify(components));
    data.set("quantity", String(availability.calculated));
  } else {
    data.set("capacity_per_set", "");
    data.set("set_components_json", "");
  }
  data.set("is_customizable", form.elements.is_customizable?.checked ? "1" : "0");
  data.set("is_event_addon", form.elements.is_event_addon?.checked ? "1" : "0");
  data.set("is_visible", form.elements.is_visible?.checked ? "1" : "0");
  data.set("ai_builder_enabled", form.elements.ai_builder_enabled?.checked ? "1" : "0");
  if (appState.inventoryRemoveImage) data.set("remove_image", "1");
  const quantityText = String(data.get("quantity") || "").trim();
  const priceText = String(data.get("price") || "").trim();
  if (!/^\d+$/.test(quantityText)) return showToast("Quantity must be a whole number only.", "error");
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) return showToast("Price must use numbers only, with up to 2 decimal places.", "error");
  if (Number(data.get("quantity") || 0) < 0) return showToast("Quantity cannot be negative.", "error");
  const price = Number(data.get("price") || 0);
  if (price < 0 || price > 999999) return showToast("Price must be between 0 and 999,999 only.", "error");
  try {
    await fetchJson(id ? `/api/inventory/${encodeURIComponent(id)}` : API.inventory, { method: id ? "PUT" : "POST", body: data });
    showToast(id ? "Inventory record updated successfully." : "Inventory record added successfully.", "success");
    appState.inventoryRemoveImage = false;
    closeManagementModal();
    await loadInventoryAndServices();
  } catch (error) {
    showToast(error.message || "Unable to save inventory item.", "error");
  }
}

async function openPackageView(id) {
  try {
    const pkg = await fetchJson(`/api/packages/${encodeURIComponent(id)}`);
    const imageRows = asArray(firstValue(pkg, ["images", "gallery"], []));
    const rawItems = asArray(firstValue(pkg, ["items", "rawItems"], []));
    const rawServices = asArray(firstValue(pkg, ["services", "rawServices"], []));
    const imageHtml = imageRows.length
      ? `<div class="management-image-grid">${imageRows.map(img => imagePreview(firstValue(img, ["image_path", "image"], ""))).join("")}</div>`
      : `<p class="muted-text">No package images uploaded.</p>`;
    const itemHtml = rawItems.length
      ? `<div class="management-list">${rawItems.map(item => `<div><strong>${esc(firstValue(item, ["item_name"], "Inventory item"))}</strong><small>${esc(firstValue(item, ["category"], "Uncategorized"))} | Quantity: ${formatCount(firstValue(item, ["qty_needed"], 0))} | Included</small></div>`).join("")}</div>`
      : `<p class="muted-text">No included inventory items added.</p>`;
    const serviceHtml = rawServices.length
      ? `<div class="management-list">${rawServices.map(svc => `<div><strong>${esc(firstValue(svc, ["service_name"], "Service"))}</strong><small>${esc(firstValue(svc, ["category"], "Uncategorized"))} | Quantity / Unit: ${esc(firstValue(svc, ["unit", "qty"], "1"))} | Included</small></div>`).join("")}</div>`
      : `<p class="muted-text">No included services added.</p>`;
    const rows = [
      ["Package Name", esc(firstValue(pkg, ["name"], ""))],
      ["Event Type", esc(firstValue(pkg, ["event_type"], "—"))],
      ["Description", esc(firstValue(pkg, ["description"], "—"))],
      ["Base Price", formatPeso(firstValue(pkg, ["price"], 0))],
      ["Minimum Pax", esc(firstValue(pkg, ["min_pax"], "—"))],
      ["Maximum Pax", esc(firstValue(pkg, ["max_pax"], "—"))],
      ["Guest Range", esc(packageGuestRange(pkg))],
      ["Status", badge(firstValue(pkg, ["status"], "active"))],
      ["Customizable", boolLabel(firstValue(pkg, ["is_customizable"], false))]
    ];
    openManagementModal("Package Details", "Review package details, inclusions, and images.", `${detailGrid(rows)}<section class="management-form-section"><h4>Package Images</h4>${imageHtml}</section><section class="management-form-section"><h4>Included Inventory Items</h4>${itemHtml}</section><section class="management-form-section"><h4>Included Services</h4>${serviceHtml}</section>`);
  } catch (error) {
    showToast(error.message || "Unable to load package details.", "error");
  }
}

async function openPackageEdit(id) {
  try {
    const pkg = await fetchJson(`/api/packages/${encodeURIComponent(id)}`);
    openPackageModal({
      ...pkg,
      rawItems: asArray(firstValue(pkg, ["items", "rawItems"], [])),
      rawServices: asArray(firstValue(pkg, ["services", "rawServices"], [])),
      images: asArray(firstValue(pkg, ["images", "gallery"], []))
    });
  } catch (error) {
    showToast(error.message || "Unable to load package for editing.", "error");
  }
}

function setupManagementActions() {
  $("#addServiceBtn")?.addEventListener("click", () => openServiceForm());
  $("#addItemBtn")?.addEventListener("click", () => openInventoryForm(null, "rental"));
  $("#addShopItemBtn")?.addEventListener("click", () => openInventoryForm(null, "shop"));
  $("#managementModal")?.addEventListener("click", event => {
    if (event.target.id === "managementModal" || event.target.closest("#managementModalClose, #managementModalCancel")) closeManagementModal();
  });
  $("#confirmModal")?.addEventListener("click", event => {
    if (event.target.id === "confirmModal" || event.target.closest("#confirmModalClose, #confirmModalCancel")) closeConfirmModal();
  });
  $("#confirmModalAction")?.addEventListener("click", async () => {
    if (confirmActionPending || typeof confirmActionHandler !== "function") return;
    const action = confirmActionHandler;
    const actionButton = $("#confirmModalAction");
    const cancelButton = $("#confirmModalCancel");
    confirmActionPending = true;
    actionButton.disabled = true;
    cancelButton.disabled = true;
    $("#confirmModalClose").disabled = true;
    actionButton.innerHTML = '<span class="material-symbols-rounded modal-loading-icon">progress_activity</span> Confirming...';
    try {
      await Promise.resolve(action());
      confirmActionPending = false;
      closeConfirmModal();
    } catch (error) {
      console.error("Admin confirmation failed:", error);
      confirmActionPending = false;
      actionButton.disabled = false;
      cancelButton.disabled = false;
      $("#confirmModalClose").disabled = false;
      actionButton.textContent = confirmOriginalActionText;
      showToast(error.message || "The action could not be completed.", "error");
    }
  });
  document.addEventListener("keydown", event => {
    const modal = $("#confirmModal");
    if (!modal?.classList.contains("is-open")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirmModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll("button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex=\"-1\"])")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  document.addEventListener("click", async event => {
    const serviceView = event.target.closest("[data-service-view]");
    const serviceEdit = event.target.closest("[data-service-edit]");
    const inventoryView = event.target.closest("[data-inventory-view]");
    const inventoryEdit = event.target.closest("[data-inventory-edit]");
    const packageView = event.target.closest("[data-package-id]");
    const packageEdit = event.target.closest("[data-package-edit]");

    if (serviceView) return openServiceView(serviceView.dataset.serviceView);
    if (serviceEdit) {
      const service = findById(appState.data.services, serviceEdit.dataset.serviceEdit);
      return service ? openServiceForm(service) : showToast("Service not found.", "error");
    }
    if (inventoryView) return openInventoryView(inventoryView.dataset.inventoryView);
    if (inventoryEdit) {
      const item = findById(appState.data.inventory, inventoryEdit.dataset.inventoryEdit);
      return item ? openInventoryForm(item, normalize(firstValue(item, ["item_type"], "")) === "for_sale" ? "shop" : "rental") : showToast("Inventory item not found.", "error");
    }
    if (packageView) return openPackageView(packageView.dataset.packageId);
    if (packageEdit) return openPackageEdit(packageEdit.dataset.packageEdit);
  });
}

function resetFilters(prefix) {
  const map = {
    booking: ["bookingDateFilter", "bookingEventFilter", "bookingPaymentFilter", "bookingSearch"],
    package: ["packageEventFilter", "packageStatusFilter", "packageGuestFilter", "packageSearch"],
    service: ["serviceCategoryFilter", "serviceStatusFilter", "servicePricingFilter", "serviceCustomFilter", "serviceSearch"],
    inventory: ["inventoryCategoryFilter", "inventoryStockFilter", "inventoryTypeFilter", "inventorySearch"],
    shop: ["shopCategoryFilter", "shopStockFilter", "shopCustomFilter", "shopSearch"],
    txn: ["txnDateFilter", "txnTypeFilter", "txnSourceFilter", "txnStatusFilter", "txnSearch"],
    customer: ["customerTypeFilter", "customerActivityFilter", "customerEventFilter", "customerStatusFilter", "customerSearch"],
    request: ["requestStatusFilter", "requestEventFilter", "requestBudgetFilter", "requestDateFilter", "requestSearch"],
    activity: ["activityModuleFilter", "activityActionFilter", "activitySearch"],
  };
  (map[prefix] || []).forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  if (prefix === "request") appState.activeRequestGroup = "";
  if (prefix === "booking") {
    appState.activeBookingStatus = "";
    updateBookingTabs("");
  }
  if (prefix === "txn") {
    appState.activeTransactionTab = "all";
    updateTransactionTabs();
  }
}

function renderCurrentPage() {
  const map = {
    bookings: renderBookings,
    packages: renderPackages,
    services: renderServices,
    inventory: renderInventory,
    "shop-items": renderShopItems,
    transactions: renderTransactions,
    customers: renderCustomers,
    requests: renderRequests,
    activity: renderActivityLogs,
  };
  const fn = map[appState.currentPage];
  if (fn) fn();
}

function destroyChart(id) {
  if (appState.charts[id]) {
    appState.charts[id].destroy();
    delete appState.charts[id];
  }
}

function chartCtx(id) {
  const canvas = document.getElementById(id);
  return canvas && window.Chart ? canvas.getContext("2d") : null;
}

function createLineChart(id, labels, datasets, options = {}) {
  const ctx = chartCtx(id);
  if (!ctx) return;
  destroyChart(id);
  appState.charts[id] = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { usePointStyle: true, boxWidth: 8 } },
        tooltip: options.tooltip || {},
      },
      scales: options.scales || {
        x: { grid: { display: false } },
        y: { beginAtZero: true, grid: { color: "rgba(151,174,209,.13)" } },
      },
    },
  });
}

function createBarChart(id, labels, data, options = {}) {
  const ctx = chartCtx(id);
  if (!ctx) return;
  destroyChart(id);
  const gradient = ctx.createLinearGradient(0, 0, 0, 280);
  gradient.addColorStop(0, "rgba(255, 47, 146, 0.92)");
  gradient.addColorStop(1, "rgba(138, 63, 252, 0.72)");
  appState.charts[id] = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets: [{ label: "Collections", data, backgroundColor: gradient, borderColor: "#ff65bb", borderWidth: 1, borderRadius: 8, maxBarThickness: 34 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: options.tooltip || { callbacks: { label: (c) => `Collections: ${formatPeso(c.raw)}` } } },
      scales: {
        x: { grid: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { callback: (v) => `₱${Number(v).toLocaleString("en-PH")}` },
          grid: { color: "rgba(151,174,209,.13)" },
          afterFit: (scale) => {
            scale.width = Math.max(scale.width, options.minYAxisWidth || 110);
          },
        },
      },
    },
  });
}

function createStackedBarChart(id, labels, datasets, options = {}) {
  const ctx = chartCtx(id);
  if (!ctx) return;
  destroyChart(id);
  appState.charts[id] = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: true, labels: { usePointStyle: true, boxWidth: 8 } },
        tooltip: options.tooltip || { callbacks: { label: (c) => `${c.dataset.label}: ${formatPeso(c.raw)}` } },
      },
      scales: {
        x: { stacked: true, grid: { display: false } },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { callback: (v) => `₱${Number(v).toLocaleString("en-PH")}` },
          grid: { color: "rgba(151,174,209,.13)" },
          afterFit: (scale) => {
            scale.width = Math.max(scale.width, options.minYAxisWidth || 100);
          },
        },
      },
    },
  });
}

function createDoughnutChart(id, labels, data, legendId, formatter = null) {
  const ctx = chartCtx(id);
  if (!ctx) return;
  destroyChart(id);
  const colors = ["#ff2f92", "#8a3ffc", "#168cff", "#06d6ff", "#29df75", "#ffb238", "#ff4d68", "#7d8798"];
  appState.charts[id] = new Chart(ctx, {
    type: "doughnut",
    data: { labels, datasets: [{ data, backgroundColor: colors.slice(0, labels.length), borderColor: "rgba(5,12,26,.9)", borderWidth: 4, hoverOffset: 10 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "62%",
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.label}: ${formatter ? formatter(c.raw) : c.raw}` } } },
    },
  });
  const legend = document.getElementById(legendId);
  if (legend) {
    const total = data.reduce((s, n) => s + Number(n || 0), 0);
    legend.innerHTML = labels.length
      ? labels.map((label, index) => {
          const value = Number(data[index] || 0);
          const percent = total ? Math.round((value / total) * 100) : 0;
          return `<span><i class="dot ${["pink", "violet", "blue", "cyan", "green", "orange"][index] || "muted"}"></i>${esc(label)} <strong>${formatter ? formatter(value) : `${formatCount(value)} (${percent}%)`}</strong></span>`;
        }).join("")
      : `<p class="muted-text">No data available.</p>`;
  }
}

async function loadBaseData() {
  if (!appState.adminUser) return;
  await Promise.allSettled([
    loadDashboard(),
    loadBookings(),
    loadPackages(),
    loadInventoryAndServices(),
    loadCustomers(),
    loadTransactions(),
    loadRequests(),
    loadInsights(),
    loadActivityLogs(),
    loadSettings(),
    loadNotifications(),
  ]);
  renderDashboard();
  renderSidebarAlerts();
}

async function loadDashboard() {
  const data = await fetchFirstAvailable([API.dashboard], null);
  appState.data.dashboard = data || null;
  renderDashboard();
  return appState.data.dashboard;
}

async function loadBookings() {
  const data = await fetchFirstAvailable([API.bookings], []);
  appState.data.bookings = asArray(data);
  renderBookings();
  renderBookingCalendar();
  return appState.data.bookings;
}

async function loadPackages() {
  const data = await fetchFirstAvailable([API.packages], []);

  const packages =
    Array.isArray(data) ? data :
    Array.isArray(data?.packages) ? data.packages :
    Array.isArray(data?.data) ? data.data :
    Array.isArray(data?.rows) ? data.rows :
    Array.isArray(data?.results) ? data.results :
    [];

  appState.data.packages = packages;
  renderPackages();
  return appState.data.packages;
}

function isServiceItem(item) {
  const type = normalize(
    firstValue(
      item,
      ["type", "item_type", "inventory_type", "category_type"]
    )
  );

  if (["for_sale", "for_rent", "event_addon"].includes(type)) {
    return false;
  }

  const category = normalizeAdminServiceCategory(
    firstValue(item, ["category", "cat", "service_category"])
  ).toLowerCase();

  return (
    type === "service" ||
    type === "event_service" ||
    SERVICE_CATEGORIES.has(category)
  );
}

function isPhysicalItem(item) {
  const type = normalize(
    firstValue(
      item,
      ["type", "item_type", "inventory_type", "category_type"]
    )
  );

  if (["for_sale", "for_rent", "event_addon"].includes(type)) {
    return true;
  }

  if (type === "service" || type === "event_service") {
    return false;
  }

  const category = normalizeAdminServiceCategory(
    firstValue(item, ["category", "cat", "service_category"])
  ).toLowerCase();

  return !PHYSICAL_SERVICE_EXCLUDES.has(category);
}

async function loadInventoryAndServices() {
  const inventoryData = await fetchFirstAvailable([API.inventory], []);
  const serviceData = await fetchFirstAvailable([API.services], null);
  const inventory = asArray(inventoryData);
  appState.data.inventory = inventory.filter(isPhysicalItem);
  appState.data.services = Array.isArray(serviceData) ? serviceData : inventory.filter(isServiceItem);
  renderInventory();
  renderShopItems();
  renderServices();
  return { inventory: appState.data.inventory, services: appState.data.services };
}

async function loadCustomers() {
  const data = await fetchFirstAvailable([API.customers], []);
  appState.data.customers = asArray(data);
  renderCustomers();
  return appState.data.customers;
}

function transactionQueryString() {
  const params = new URLSearchParams();
  const dateRange = String($("#txnDateFilter")?.value || "").trim();
  const type = $("#txnTypeFilter")?.value || "";
  const source = $("#txnSourceFilter")?.value || "";
  const status = $("#txnStatusFilter")?.value || "";
  const search = String($("#txnSearch")?.value || "").trim().replace(/\s+/g, " ");

  if (dateRange) params.set("date_range", dateRange);
  if (type) params.set("payment_type", type);
  if (source) params.set("source", source);
  if (status) params.set("status", status);
  if (search) params.set("search", search);

  return params.toString();
}

function transactionUrl(baseUrl) {
  const query = transactionQueryString();
  return query ? `${baseUrl}?${query}` : baseUrl;
}

function transactionSummaryUrl() {
  return transactionUrl(API.transactionCollections);
}

let transactionLoadSequence = 0;

async function loadTransactions() {
  const requestSequence = ++transactionLoadSequence;
  const [salesData, collectionsData, orderData] = await Promise.all([
    fetchFirstAvailable([transactionUrl(API.adminSales)], {}),
    fetchFirstAvailable([transactionSummaryUrl()], null),
    fetchFirstAvailable([transactionUrl(API.adminSalesOrders)], {}),
  ]);

  if (requestSequence !== transactionLoadSequence) return appState.data.transactions;

  appState.data.transactions = asArray(salesData?.transactions || salesData);
  appState.data.monthlyCollections = collectionsData;
  appState.data.salesOrders = asArray(orderData?.orders || orderData);

  appState.data.salesMeta = {
    totalRevenue: Number(salesData?.totalRevenue || 0),
    paidRevenue: Number(salesData?.paidRevenue || 0),
    count: Number(salesData?.count || appState.data.transactions.length || 0),
    totalSalesRevenue: Number(orderData?.totalSalesRevenue || 0),
    salesOrderCount: Number(orderData?.count || appState.data.salesOrders.length || 0),
  };

  renderTransactions();
  renderSidebarAlerts();
  return appState.data.transactions;
}

async function loadRequests() {
  const data = await fetchFirstAvailable([API.requests], []);
  appState.data.requests = asArray(data);
  renderRequests();
  renderRequestShortcutDropdown();
  return appState.data.requests;
}

function formatAiUsageCost(
  value
) {
  const amount =
    Number(value);

  if (!Number.isFinite(amount)) {
    return "$0.000000";
  }

  return amount.toLocaleString(
    "en-US",
    {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 6,
      maximumFractionDigits: 6
    }
  );
}

function formatAiUsageDuration(
  value
) {
  const milliseconds =
    Math.max(
      0,
      Number(value) || 0
    );

  if (milliseconds < 1000) {
    return `${Math.round(
      milliseconds
    ).toLocaleString("en-PH")} ms`;
  }

  const seconds =
    milliseconds / 1000;

  if (seconds < 60) {
    return `${seconds.toLocaleString(
      "en-PH",
      {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
      }
    )} sec`;
  }

  const minutes =
    seconds / 60;

  return `${minutes.toLocaleString(
    "en-PH",
    {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    }
  )} min`;
}

function formatAiUsageFeature(
  value
) {
  const labels = {
    ai_business_insights:
      "AI Business Insights",

    customer_party_assistant:
      "Customer Party Assistant",

    ai_workspace:
      "AI Workspace",

    budget_estimator:
      "Budget Estimator",

    openai_request:
      "General OpenAI Request"
  };

  const normalized =
    normalize(value);

  return (
    labels[normalized] ||
    String(value || "Unknown feature")
      .replaceAll("_", " ")
      .replace(/\b\w/g, character =>
        character.toUpperCase()
      )
  );
}

function formatAiUsageDateTime(
  value
) {
  const date =
    toDate(value);

  if (!date) {
    return "—";
  }

  return `${formatDate(date)} ${formatTime(
    date
  )}`;
}

function renderAiUsageBreakdown(
  items,
  {
    hostId,
    type
  }
) {
  const host =
    document.getElementById(hostId);

  if (!host) {
    return;
  }

  const rows =
    asArray(items);

  if (!rows.length) {
    host.innerHTML = `
      <div class="ai-usage-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          ${type === "model"
            ? "deployed_code"
            : "category"}
        </span>

        <div>
          <strong>
            No ${esc(type)} usage recorded
          </strong>

          <p>
            New OpenAI requests will be grouped
            here.
          </p>
        </div>
      </div>
    `;

    return;
  }

  host.innerHTML =
    rows
      .map(item => {
        const label =
          type === "model"
            ? item.model ||
              "Unknown model"
            : formatAiUsageFeature(
                item.feature
              );

        return `
          <article
            class="ai-usage-breakdown-item"
          >
            <div
              class="ai-usage-breakdown-head"
            >
              <div>
                <strong>
                  ${esc(label)}
                </strong>

                <small>
                  ${formatCount(
                    item.requestCount
                  )}
                  actual request(s)
                </small>
              </div>

              <span>
                ${esc(
                  formatAiUsageCost(
                    item.estimatedCostUsd
                  )
                )}
              </span>
            </div>

            <div
              class="ai-usage-breakdown-metrics"
            >
              <div>
                <span>Successful</span>

                <strong>
                  ${formatCount(
                    item.successfulRequests
                  )}
                </strong>
              </div>

              <div>
                <span>Failed</span>

                <strong>
                  ${formatCount(
                    item.failedRequests
                  )}
                </strong>
              </div>

              <div>
                <span>Tokens</span>

                <strong>
                  ${formatCount(
                    item.totalTokens
                  )}
                </strong>
              </div>

              <div>
                <span>Average Time</span>

                <strong>
                  ${esc(
                    formatAiUsageDuration(
                      item.averageDurationMs
                    )
                  )}
                </strong>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
}

function renderAiUsageTrend(
  rows
) {
  const data =
    asArray(rows);

  const empty =
    document.getElementById(
      "aiUsageTrendEmpty"
    );

  const canvas =
    document.getElementById(
      "aiUsageTrendChart"
    );

  if (!data.length) {
    destroyChart(
      "aiUsageTrendChart"
    );

    empty?.classList.remove(
      "is-hidden"
    );

    if (canvas) {
      canvas.hidden = true;
    }

    return;
  }

  empty?.classList.add(
    "is-hidden"
  );

  if (canvas) {
    canvas.hidden = false;
  }

  const labels =
    data.map(row =>
      formatDate(row.date)
    );

  createLineChart(
    "aiUsageTrendChart",
    labels,
    [
      {
        label:
          "Actual OpenAI Requests",

        data:
          data.map(row =>
            Number(
              row.requestCount || 0
            )
          ),

        borderColor:
          "#168cff",

        backgroundColor:
          "rgba(22, 140, 255, 0.12)",

        tension: 0.3,
        fill: false,
        yAxisID: "y"
      },

      {
        label:
          "Cached Analysis Reuse",

        data:
          data.map(row =>
            Number(
              row.cachedAnalysisReuses ||
              0
            )
          ),

        borderColor:
          "#8a3ffc",

        backgroundColor:
          "rgba(138, 63, 252, 0.12)",

        tension: 0.3,
        fill: false,
        yAxisID: "y"
      },

      {
        label:
          "Estimated Cost (USD)",

        data:
          data.map(row =>
            Number(
              row.estimatedCostUsd || 0
            )
          ),

        borderColor:
          "#29df75",

        backgroundColor:
          "rgba(41, 223, 117, 0.10)",

        borderDash: [6, 5],
        tension: 0.3,
        fill: false,
        yAxisID: "yCost"
      }
    ],
    {
      tooltip: {
        callbacks: {
          label: context => {
            if (
              context.dataset.yAxisID ===
              "yCost"
            ) {
              return (
                `${context.dataset.label}: ` +
                formatAiUsageCost(
                  context.raw
                )
              );
            }

            return (
              `${context.dataset.label}: ` +
              formatCount(
                context.raw
              )
            );
          }
        }
      },

      scales: {
        x: {
          grid: {
            display: false
          }
        },

        y: {
          beginAtZero: true,
          position: "left",

          ticks: {
            precision: 0
          },

          grid: {
            color:
              "rgba(151,174,209,.13)"
          }
        },

        yCost: {
          beginAtZero: true,
          position: "right",

          grid: {
            drawOnChartArea: false
          },

          ticks: {
            callback: value =>
              `$${Number(
                value
              ).toFixed(4)}`
          }
        }
      }
    }
  );
}

function renderAiUsageRecentRequests(
  rows
) {
  const body =
    document.getElementById(
      "aiUsageRecentBody"
    );

  if (!body) {
    return;
  }

  const requests =
    asArray(rows);

  if (!requests.length) {
    body.innerHTML = `
      <tr>
        <td
          colspan="8"
          class="table-empty"
        >
          <span
            class="table-empty-state"
          >
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              smart_toy
            </span>

            <span>
              No actual OpenAI requests were
              recorded in this period.
            </span>
          </span>
        </td>
      </tr>
    `;

    return;
  }

  body.innerHTML =
    requests
      .map(request => {
        const actor =
          request.actor || {};

        const status =
          normalize(
            request.status
          ) || "unknown";

        return `
          <tr>
            <td>
              <strong>
                ${esc(
                  formatAiUsageDateTime(
                    request.createdAt
                  )
                )}
              </strong>
            </td>

            <td>
              ${esc(
                formatAiUsageFeature(
                  request.feature
                )
              )}
            </td>

            <td>
              <strong>
                ${esc(
                  request.model ||
                  "Unknown model"
                )}
              </strong>
            </td>

            <td>
              <strong>
                ${esc(
                  actor.name ||
                  "System or unknown user"
                )}
              </strong>

              ${
                actor.role
                  ? `
                    <small class="table-subtext">
                      ${esc(actor.role)}
                    </small>
                  `
                  : ""
              }
            </td>

            <td>
              <strong>
                ${formatCount(
                  request.totalTokens
                )}
              </strong>

              <small class="table-subtext">
                ${formatCount(
                  request.inputTokens
                )}
                input ·
                ${formatCount(
                  request.cachedInputTokens
                )}
                cached ·
                ${formatCount(
                  request.outputTokens
                )}
                output
              </small>
            </td>

            <td>
              ${esc(
                formatAiUsageCost(
                  request.estimatedCostUsd
                )
              )}
            </td>

            <td>
              ${esc(
                formatAiUsageDuration(
                  request.durationMs
                )
              )}
            </td>

            <td>
              ${badge(status)}

              ${
                request.errorCode
                  ? `
                    <small
                      class="table-subtext is-error"
                    >
                      ${esc(
                        request.errorCode
                      )}
                    </small>
                  `
                  : ""
              }
            </td>
          </tr>
        `;
      })
      .join("");
}

function renderAiUsage() {
  const data =
    appState.data.aiUsage || {};

  const summary =
    data.summary || {};

  const periodDays =
    Number(
      data.periodDays ||
      appState.aiUsageDays ||
      30
    );

  setText(
    "aiUsageRequestCount",
    formatCount(
      summary.actualOpenAiRequests
    )
  );

  setText(
    "aiUsageSuccessCount",
    formatCount(
      summary.successfulRequests
    )
  );

  setText(
    "aiUsageFailureCount",
    formatCount(
      summary.failedRequests
    )
  );

  setText(
    "aiUsageCachedCount",
    formatCount(
      summary.cachedAnalysisReuses
    )
  );

  setText(
    "aiUsageTokenCount",
    formatCount(
      summary.totalTokens
    )
  );

  setText(
    "aiUsageTokenBreakdown",
    `${formatCount(
      summary.inputTokens
    )} input · ${formatCount(
      summary.cachedInputTokens
    )} cached · ${formatCount(
      summary.outputTokens
    )} output`
  );

  setText(
    "aiUsageEstimatedCost",
    formatAiUsageCost(
      summary.estimatedCostUsd
    )
  );

  setText(
    "aiUsageAverageDuration",
    formatAiUsageDuration(
      summary.averageDurationMs
    )
  );

  setText(
    "aiUsagePeriodLabel",
    `Last ${formatCount(
      periodDays
    )} days`
  );

  const periodInput =
    document.getElementById(
      "aiUsagePeriod"
    );

  if (periodInput) {
    periodInput.value =
      String(periodDays);
  }

  renderAiUsageTrend(
    data.dailyTrend
  );

  renderAiUsageBreakdown(
    data.byFeature,
    {
      hostId:
        "aiUsageByFeature",

      type: "feature"
    }
  );

  renderAiUsageBreakdown(
    data.byModel,
    {
      hostId:
        "aiUsageByModel",

      type: "model"
    }
  );

  renderAiUsageRecentRequests(
    data.recentRequests
  );
}

async function loadAiUsage({
  days =
    appState.aiUsageDays,

  silent = false
} = {}) {
  const parsedDays =
    Number(days);

  appState.aiUsageDays =
    [7, 30, 90, 365]
      .includes(parsedDays)
      ? parsedDays
      : 30;

  try {
    const data =
      await fetchJson(
        `${API.insightUsage}?days=${encodeURIComponent(
          appState.aiUsageDays
        )}`
      );

    appState.data.aiUsage =
      data || {
        periodDays:
          appState.aiUsageDays,

        summary: {},
        byFeature: [],
        byModel: [],
        dailyTrend: [],
        recentRequests: []
      };

    renderAiUsage();

    return appState.data.aiUsage;
  } catch (error) {
    appState.data.aiUsage =
      null;

    destroyChart(
      "aiUsageTrendChart"
    );

    const body =
      document.getElementById(
        "aiUsageRecentBody"
      );

    if (body) {
      body.innerHTML = `
        <tr>
          <td
            colspan="8"
            class="table-empty"
          >
            Unable to load AI usage and
            cost monitoring.
          </td>
        </tr>
      `;
    }

    for (
      const hostId of [
        "aiUsageByFeature",
        "aiUsageByModel"
      ]
    ) {
      const host =
        document.getElementById(
          hostId
        );

      if (host) {
        host.innerHTML = `
          <div
            class="ai-usage-empty is-error"
          >
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              error
            </span>

            <div>
              <strong>
                Unable to load usage data
              </strong>

              <p>
                ${esc(
                  error?.message ||
                  "Please try again."
                )}
              </p>
            </div>
          </div>
        `;
      }
    }

    if (!silent) {
      showToast(
        error?.message ||
        "Unable to load AI usage monitoring.",
        "error"
      );
    }

    return null;
  } 
}

function formatInsightSnapshotMode(
  value
) {
  return {
    cached:
      "Cached AI result",

    llm_generated:
      "New AI generation",

    metrics_fallback:
      "Metrics fallback",

    metrics_only:
      "Metrics only",

    disabled:
      "AI disabled"
  }[normalize(value)] ||
    "Saved analysis";
}

function formatInsightSnapshotNumber(
  value
) {
  const number =
    Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return number.toLocaleString(
    "en-PH",
    {
      minimumFractionDigits:
        Number.isInteger(number)
          ? 0
          : 1,

      maximumFractionDigits: 2
    }
  );
}

function getInsightSnapshotHealthClass(
  score
) {
  const value =
    Number(score);

  if (!Number.isFinite(value)) {
    return "unknown";
  }

  if (value >= 90) {
    return "excellent";
  }

  if (value >= 75) {
    return "good";
  }

  if (value >= 60) {
    return "attention";
  }

  if (value >= 40) {
    return "risk";
  }

  return "critical";
}

function fitInsightSnapshotListToTwoCards() {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  if (!host) {
    return;
  }

  const cards =
    Array.from(
      host.children
    ).filter(element =>
      element.classList.contains(
        "ai-snapshot-card"
      )
    );

  host.style.removeProperty(
    "--ai-snapshot-list-height"
  );

  /*
   * One or two cards do not need a
   * restricted scrollable height.
   */
  if (cards.length <= 2) {
    return;
  }

  const computedStyle =
    window.getComputedStyle(host);

  const gap =
    Number.parseFloat(
      computedStyle.rowGap ||
      computedStyle.gap
    ) || 0;

  const visibleCards =
    cards.slice(0, 2);

  const visibleHeight =
    visibleCards.reduce(
      (total, card) =>
        total +
        card.getBoundingClientRect()
          .height,
      0
    ) + gap;

  host.style.setProperty(
    "--ai-snapshot-list-height",
    `${Math.ceil(visibleHeight)}px`
  );
}

function renderInsightSnapshots() {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  const snapshots =
    asArray(
      appState.data
        .insightSnapshots
    );

  setText(
    "aiSnapshotCount",
    `${formatCount(
      snapshots.length
    )} saved`
  );

  if (!host) {
    return;
  }

  if (!snapshots.length) {
    host.innerHTML = `
      <div class="ai-snapshot-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          history
        </span>

        <div>
          <strong>
            No saved analyses yet
          </strong>

          <p>
            Generate or refresh the AI
            analysis to save a read-only
            historical snapshot.
          </p>
        </div>
      </div>
    `;

    return;
  }

  host.innerHTML =
    snapshots
      .map(snapshot => {
        const score =
          snapshot
            .businessHealthScore ===
              null ||
          snapshot
            .businessHealthScore ===
              undefined
            ? null
            : Number(
                snapshot
                  .businessHealthScore
              );

        const hasScore =
          Number.isFinite(score);

        const generatedBy =
          snapshot.generatedBy ||
          {};

        const savedTime =
          formatTime(
            snapshot.savedAt
          );

        const periodStart =
          formatDate(
            snapshot.periodStart
          );

        const periodEnd =
          formatDate(
            snapshot.periodEnd
          );

        return `
          <article
            class="ai-snapshot-card"
          >
            <div
              class="ai-snapshot-card-head"
            >
              <div>
                <span>
                  Saved Analysis
                  #${esc(snapshot.id)}
                </span>

                <h4>
                  ${esc(
                    snapshot
                      .businessHealthStatus ||
                    "Status unavailable"
                  )}
                </h4>
              </div>

              <div
                class="ai-snapshot-score is-${esc(
                  getInsightSnapshotHealthClass(
                    score
                  )
                )}"
              >
                <strong>
                  ${
                    hasScore
                      ? esc(
                          formatInsightSnapshotNumber(
                            score
                          )
                        )
                      : "—"
                  }
                </strong>

                <small>/100</small>
              </div>
            </div>

            <div
              class="ai-snapshot-meta-grid"
            >
              <div>
                <span>Period</span>

                <strong>
                  ${esc(periodStart)}
                  –
                  ${esc(periodEnd)}
                </strong>
              </div>

              <div>
                <span>Saved</span>

                <strong>
                  ${esc(
                    formatDate(
                      snapshot.savedAt
                    )
                  )}
                  ${
                    savedTime
                      ? esc(savedTime)
                      : ""
                  }
                </strong>
              </div>

              <div>
                <span>Generated By</span>

                <strong>
                  ${esc(
                    generatedBy.name ||
                    "Former or unknown user"
                  )}
                </strong>
              </div>

              <div>
                <span>Model / Mode</span>

                <strong>
                  ${esc(
                    snapshot.model ||
                    "Unavailable"
                  )}
                  ·
                  ${esc(
                    formatInsightSnapshotMode(
                      snapshot
                        .generationMode
                    )
                  )}
                </strong>
              </div>
            </div>

            <p>
              ${esc(
                snapshot.summaryPreview ||
                "No saved summary was recorded."
              )}
            </p>

            <footer>
              <div>
                <span>
                  ${formatCount(
                    snapshot.findingCount
                  )}
                  finding(s)
                </span>

                <span>
                  ${formatCount(
                    snapshot
                      .recommendationCount
                  )}
                  recommendation(s)
                </span>
              </div>

              <button
                type="button"
                class="btn-secondary small"
                data-view-ai-snapshot="${esc(
                  snapshot.id
                )}"
              >
                <span
                  class="material-symbols-rounded"
                  aria-hidden="true"
                >
                  visibility
                </span>

                View Analysis
              </button>
            </footer>
          </article>
        `;
            })
      .join("");

  host.scrollTop = 0;

  requestAnimationFrame(() => {
    fitInsightSnapshotListToTwoCards();
  });
}

let insightSnapshotResizeFrame = 0;

window.addEventListener(
  "resize",
  () => {
    cancelAnimationFrame(
      insightSnapshotResizeFrame
    );

    insightSnapshotResizeFrame =
      requestAnimationFrame(() => {
        fitInsightSnapshotListToTwoCards();
      });
  }
);

async function loadInsightSnapshots({
  silent = false
} = {}) {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  if (host && !silent) {
    host.innerHTML = `
      <p class="muted-text">
        Loading previous analyses.
      </p>
    `;
  }

  try {
    const data =
      await fetchJson(
        `${API.insightSnapshots}?limit=20`
      );

    appState.data
      .insightSnapshots =
        asArray(data);

    renderInsightSnapshots();

    return appState.data
      .insightSnapshots;
  } catch (error) {
    appState.data
      .insightSnapshots = [];

    setText(
      "aiSnapshotCount",
      "Unavailable"
    );

    if (host) {
      host.innerHTML = `
        <div
          class="ai-snapshot-empty is-error"
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            error
          </span>

          <div>
            <strong>
              Unable to load previous
              analyses
            </strong>

            <p>
              ${esc(
                error?.message ||
                "Please try again."
              )}
            </p>
          </div>
        </div>
      `;
    }

    if (!silent) {
      showToast(
        error?.message ||
        "Unable to load previous AI analyses.",
        "error"
      );
    }

    return [];
  }
}

function formatInsightEvidenceValue(
  item = {}
) {
  if (
    item.textValue !== null &&
    item.textValue !== undefined &&
    item.textValue !== ""
  ) {
    return String(
      item.textValue
    );
  }

  const value =
    Number(
      item.numericValue
    );

  if (!Number.isFinite(value)) {
    return "Recorded evidence";
  }

  const unit =
    normalize(item.unit);

  if (unit === "php") {
    return formatPeso(value);
  }

  if (unit === "percent") {
    return (
      `${formatInsightSnapshotNumber(
        value
      )}%`
    );
  }

  return (
    `${formatInsightSnapshotNumber(
      value
    )}${
      item.unit
        ? ` ${item.unit}`
        : ""
    }`
  );
}

function formatInsightEvidenceGroup(
  value
) {
  return {
    business_health:
      "Business Health",

    bookings:
      "Bookings",

    revenue:
      "Revenue",

    revenue_momentum:
      "Revenue Momentum",

    forecast_quality:
      "Forecast Quality",

    risk:
      "Risks",

    package_performance:
      "Package Performance",

    shop_product_performance:
      "Shop Product Performance",

    service_demand:
      "Service Demand"
  }[normalize(value)] ||
    String(
      value ||
      "Other Evidence"
    ).replaceAll("_", " ");
}

function renderInsightEvidenceGroups(
  evidence = []
) {
  const groups =
    new Map();

  asArray(evidence)
    .forEach(item => {
      const key =
        String(
          item?.group ||
          "other"
        );

      if (!groups.has(key)) {
        groups.set(key, []);
      }

      groups
        .get(key)
        .push(item);
    });

  if (!groups.size) {
    return `
      <p class="muted-text">
        No supporting evidence was saved.
      </p>
    `;
  }

  return [...groups.entries()]
    .map(
      ([group, items]) => `
        <details
          class="ai-snapshot-evidence-group"
          ${
            [
              "business_health",
              "revenue_momentum",
              "risk"
            ].includes(group)
              ? "open"
              : ""
          }
        >
          <summary>
            <span>
              ${esc(
                formatInsightEvidenceGroup(
                  group
                )
              )}
            </span>

            <small>
              ${formatCount(
                items.length
              )}
              item(s)
            </small>
          </summary>

          <div>
            ${items
              .map(item => `
                <article
                  class="ai-snapshot-evidence-row"
                >
                  <div>
                    <strong>
                      ${esc(
                        item.label ||
                        "Evidence"
                      )}
                    </strong>

                    ${
                      item.sourceTable
                        ? `
                          <small>
                            Source:
                            ${esc(
                              item.sourceTable
                            )}
                            ${
                              item
                                .sourceRecordId
                                ? ` #${esc(
                                    item
                                      .sourceRecordId
                                  )}`
                                : ""
                            }
                          </small>
                        `
                        : ""
                    }
                  </div>

                  <span>
                    ${esc(
                      formatInsightEvidenceValue(
                        item
                      )
                    )}
                  </span>
                </article>
              `)
              .join("")}
          </div>
        </details>
      `
    )
    .join("");
}

function renderInsightSnapshotItems(
  items = [],
  emptyMessage =
    "No saved entries."
) {
  const rows =
    asArray(items);

  if (!rows.length) {
    return `
      <p class="muted-text">
        ${esc(emptyMessage)}
      </p>
    `;
  }

  return rows
    .map(
      (item, index) => `
        <article
          class="ai-snapshot-text-item"
        >
          <strong>
            ${esc(
              firstValue(
                item,
                [
                  "title",
                  "type",
                  "priority"
                ],
                `Item ${index + 1}`
              )
                .toString()
                .replaceAll("_", " ")
            )}
          </strong>

          <p>
            ${esc(
              firstValue(
                item,
                [
                  "message",
                  "description",
                  "text"
                ],
                "No saved message."
              )
            )}
          </p>
        </article>
      `
    )
    .join("");
}

function renderInsightSnapshotHealth(
  snapshot = {}
) {
  const metrics =
    snapshot.metrics || {};

  const health =
    metrics.businessHealth || {};

  const summary =
    metrics.summary || {};

  const score =
    Number(
      health.score ??
      summary.businessHealthScore
    );

  const components =
    asArray(
      health.components
    );

  return `
    <section
      class="ai-snapshot-viewer-section"
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>
            Deterministic Score
          </span>

          <h4>Business Health</h4>
        </div>

        <div
          class="ai-snapshot-score is-${esc(
            getInsightSnapshotHealthClass(
              score
            )
          )}"
        >
          <strong>
            ${
              Number.isFinite(score)
                ? esc(
                    formatInsightSnapshotNumber(
                      score
                    )
                  )
                : "—"
            }
          </strong>

          <small>/100</small>
        </div>
      </div>

      <p>
        ${esc(
          health.summary ||
          summary
            .businessHealthStatus ||
          "No saved health summary."
        )}
      </p>

      <div
        class="ai-snapshot-component-grid"
      >
        ${
          components.length
            ? components
                .map(component => `
                  <article>
                    <div>
                      <strong>
                        ${esc(
                          component.label ||
                          component.key ||
                          "Component"
                        )}
                      </strong>

                      <span>
                        ${esc(
                          formatInsightSnapshotNumber(
                            component.score
                          )
                        )}
                        /
                        ${esc(
                          formatInsightSnapshotNumber(
                            component.maximum
                          )
                        )}
                      </span>
                    </div>

                    ${
                      asArray(
                        component
                          .deductions
                      ).length
                        ? `
                          <ul>
                            ${asArray(
                              component
                                .deductions
                            )
                              .map(
                                deduction => `
                                  <li>
                                    ${esc(
                                      deduction
                                        .message ||
                                      "Deduction"
                                    )}

                                    <strong>
                                      −${esc(
                                        formatInsightSnapshotNumber(
                                          deduction
                                            .points
                                        )
                                      )}
                                    </strong>
                                  </li>
                                `
                              )
                              .join("")}
                          </ul>
                        `
                        : `
                          <small>
                            No deduction identified.
                          </small>
                        `
                    }
                  </article>
                `)
                .join("")
            : `
              <p class="muted-text">
                No health-component breakdown
                was saved.
              </p>
            `
        }
      </div>
    </section>
  `;
}

function renderInsightSnapshotForecast(
  snapshot = {}
) {
  const metrics =
    snapshot.metrics || {};

  const forecasts = [
    [
      "Revenue Forecast",

      metrics.salesForecast ||
        {},

      "forecast_revenue",

      value =>
        formatPeso(value)
    ],

    [
      "Booking Forecast",

      metrics
        .bookingDemandForecast ||
        {},

      "forecast_bookings",

      value =>
        `${formatInsightSnapshotNumber(
          value
        )} booking(s)`
    ]
  ];

  return `
    <section
      class="ai-snapshot-viewer-section"
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>
            Statistical Estimates
          </span>

          <h4>
            Forecast Quality &amp;
            Projections
          </h4>
        </div>
      </div>

      <div
        class="ai-snapshot-forecast-grid"
      >
        ${forecasts
          .map(
            ([
              title,
              forecast,
              valueKey,
              formatter
            ]) => {
              const quality =
                forecast
                  .modelQuality ||
                {};

              return `
                <article
                  class="ai-snapshot-forecast-card"
                >
                  <div>
                    <span>
                      ${esc(title)}
                    </span>

                    <strong>
                      ${esc(
                        forecast.model ||
                        "Model unavailable"
                      )}
                    </strong>

                    <small>
                      ${esc(
                        forecast
                          .confidenceLabel ||
                        "Confidence unavailable"
                      )}
                    </small>
                  </div>

                  <div
                    class="ai-snapshot-forecast-metrics"
                  >
                    <div>
                      <span>History</span>

                      <strong>
                        ${
                          forecast
                            .historicalMonthsUsed
                            ? `${formatCount(
                                forecast
                                  .historicalMonthsUsed
                              )} months`
                            : "—"
                        }
                      </strong>
                    </div>

                    <div>
                      <span>Fit</span>

                      <strong>
                        ${
                          quality.fitScore ===
                            undefined ||
                          quality.fitScore ===
                            null
                            ? "—"
                            : `${esc(
                                formatInsightSnapshotNumber(
                                  quality
                                    .fitScore
                                )
                              )}/100`
                        }
                      </strong>
                    </div>

                    <div>
                      <span>MAE</span>

                      <strong>
                        ${
                          quality
                            .meanAbsoluteError ===
                            undefined ||
                          quality
                            .meanAbsoluteError ===
                            null
                            ? "—"
                            : esc(
                                formatter(
                                  quality
                                    .meanAbsoluteError
                                )
                              )
                        }
                      </strong>
                    </div>
                  </div>

                  <div
                    class="ai-snapshot-forecast-points"
                  >
                    ${
                      asArray(
                        forecast.points
                      )
                        .map(
                          point => `
                            <div>
                              <span>
                                ${esc(
                                  point
                                    .month_label ||
                                  point
                                    .month_key ||
                                  "Forecast"
                                )}
                              </span>

                              <strong>
                                ${esc(
                                  formatter(
                                    point[
                                      valueKey
                                    ]
                                  )
                                )}
                              </strong>
                            </div>
                          `
                        )
                        .join("") ||
                      `
                        <p class="muted-text">
                          No forecast points
                          were saved.
                        </p>
                      `
                    }
                  </div>
                </article>
              `;
            }
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderInsightSnapshotRisks(
  risks = []
) {
  const rows =
    asArray(risks);

  if (!rows.length) {
    return `
      <p class="muted-text">
        No saved risks or alerts.
      </p>
    `;
  }

  return rows
    .map(risk => {
      const severity =
        normalizeAiRiskSeverity(
          risk.severity
        );

      const evidenceRows =
        getAiRiskEvidenceRows(
          risk
        );

      return `
        <article
          class="ai-snapshot-risk is-${esc(
            severity
          )}"
        >
          <div>
            <span>
              ${esc(
                severity.toUpperCase()
              )}
            </span>

            <strong>
              ${esc(
                risk.title ||
                "Saved risk"
              )}
            </strong>

            <small>
              ${esc(
                String(
                  risk.category ||
                  "risk"
                ).replaceAll(
                  "_",
                  " "
                )
              )}
            </small>
          </div>

          <p>
            ${esc(
              risk.message ||
              "No saved risk message."
            )}
          </p>

          ${
            evidenceRows.length
              ? `
                <div
                  class="ai-snapshot-risk-evidence"
                >
                  ${evidenceRows
                    .map(
                      row => `
                        <div>
                          <span>
                            ${esc(
                              row.label
                            )}
                          </span>

                          <strong>
                            ${esc(
                              row.value
                            )}
                          </strong>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
        </article>
      `;
    })
    .join("");
}

function renderInsightSnapshotUsage(
  snapshot = {}
) {
  const generationMode =
    normalize(
      snapshot.generationMode
    );

  const usage =
    snapshot.usage;

  if (generationMode === "cached") {
    return `
      <section
        class="
          ai-snapshot-viewer-section
          ai-snapshot-usage-section
        "
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>API Audit</span>

            <h4>
              OpenAI Request Details
            </h4>
          </div>
        </div>

        <div
          class="
            ai-snapshot-usage-note
            is-cached
          "
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            cached
          </span>

          <div>
            <strong>
              Cached response reuse
            </strong>

            <p>
              This analysis reused a cached
              response and did not create a
              new OpenAI request or additional
              token cost.
            </p>
          </div>
        </div>
      </section>
    `;
  }

  if (
    !usage ||
    typeof usage !== "object"
  ) {
    return `
      <section
        class="
          ai-snapshot-viewer-section
          ai-snapshot-usage-section
        "
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>API Audit</span>

            <h4>
              OpenAI Request Details
            </h4>
          </div>
        </div>

        <div
          class="
            ai-snapshot-usage-note
            is-unavailable
          "
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            link_off
          </span>

          <div>
            <strong>
              Request record unavailable
            </strong>

            <p>
              No linked OpenAI usage record
              was found for this saved
              analysis.
            </p>
          </div>
        </div>
      </section>
    `;
  }

  const actor =
    usage.actor || {};

  const normalizedStatus =
    normalize(
      usage.status
    );

  const status =
    [
      "success",
      "failed"
    ].includes(normalizedStatus)
      ? normalizedStatus
      : "unknown";

  const actorRole =
    String(
      actor.role || ""
    )
      .trim()
      .replaceAll("_", " ");

  const requestId =
    String(
      usage.requestId || ""
    ).trim();

  const errorCode =
    String(
      usage.errorCode || ""
    ).trim();

  return `
    <section
      class="
        ai-snapshot-viewer-section
        ai-snapshot-usage-section
      "
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>API Audit</span>

          <h4>
            OpenAI Request Details
          </h4>
        </div>

        <span
          class="
            ai-snapshot-usage-status
            is-${esc(status)}
          "
        >
          ${esc(status)}
        </span>
      </div>

      <div
        class="ai-snapshot-usage-grid"
      >
        <article>
          <span>Requested By</span>

          <strong>
            ${esc(
              actor.name ||
              "System or unknown user"
            )}
          </strong>

          ${
            actorRole
              ? `
                <small>
                  ${esc(actorRole)}
                </small>
              `
              : ""
          }
        </article>

        <article>
          <span>Feature</span>

          <strong>
            ${esc(
              formatAiUsageFeature(
                usage.feature
              )
            )}
          </strong>
        </article>

        <article>
          <span>Model</span>

          <strong>
            ${esc(
              usage.model ||
              "Unknown model"
            )}
          </strong>
        </article>

        <article>
          <span>Requested At</span>

          <strong>
            ${esc(
              formatAiUsageDateTime(
                usage.createdAt
              )
            )}
          </strong>
        </article>

        <article>
          <span>Input Tokens</span>

          <strong>
            ${formatCount(
              usage.inputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Cached Input</span>

          <strong>
            ${formatCount(
              usage.cachedInputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Output Tokens</span>

          <strong>
            ${formatCount(
              usage.outputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Total Tokens</span>

          <strong>
            ${formatCount(
              usage.totalTokens
            )}
          </strong>
        </article>

        <article>
          <span>Estimated Cost</span>

          <strong>
            ${esc(
              formatAiUsageCost(
                usage.estimatedCostUsd
              )
            )}
          </strong>
        </article>

        <article>
          <span>Duration</span>

          <strong>
            ${esc(
              formatAiUsageDuration(
                usage.durationMs
              )
            )}
          </strong>
        </article>

        <article class="is-wide">
          <span>OpenAI Request ID</span>

          ${
            requestId
              ? `
                <code>
                  ${esc(requestId)}
                </code>
              `
              : `
                <strong>
                  Request ID unavailable
                </strong>
              `
          }
        </article>

        ${
          errorCode
            ? `
              <article
                class="is-wide is-error"
              >
                <span>Error Code</span>

                <code>
                  ${esc(errorCode)}
                </code>
              </article>
            `
            : ""
        }
      </div>
    </section>
  `;
}

function renderInsightSnapshotViewer(
  snapshot = {}
) {
  const generatedBy =
    snapshot.generatedBy ||
    {};

  const generatedTime =
    formatTime(
      snapshot.generatedAt
    );

  const savedTime =
    formatTime(
      snapshot.savedAt
    );

  return `
    <div class="ai-snapshot-viewer">
      <div
        class="ai-snapshot-readonly-banner"
      >
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          lock
        </span>

        <div>
          <strong>
            Saved historical analysis —
            read only
          </strong>

          <p>
            Opening this record does not
            call OpenAI or change current
            business records.
          </p>
        </div>
      </div>

      <div
        class="management-detail-grid ai-snapshot-viewer-meta"
      >
        <div>
          <small>Analysis Period</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.periodStart
              )
            )}
            –
            ${esc(
              formatDate(
                snapshot.periodEnd
              )
            )}
          </strong>
        </div>

        <div>
          <small>Generated By</small>

          <strong>
            ${esc(
              generatedBy.name ||
              "Former or unknown user"
            )}
          </strong>
        </div>

        <div>
          <small>AI Generated</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.generatedAt
              )
            )}
            ${
              generatedTime
                ? esc(generatedTime)
                : ""
            }
          </strong>
        </div>

        <div>
          <small>Snapshot Saved</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.savedAt
              )
            )}
            ${
              savedTime
                ? esc(savedTime)
                : ""
            }
          </strong>
        </div>

        <div>
          <small>Model</small>

          <strong>
            ${esc(
              snapshot.model ||
              "Model unavailable"
            )}
          </strong>
        </div>

        <div>
          <small>
            Generation Mode
          </small>

          <strong>
            ${esc(
              formatInsightSnapshotMode(
                snapshot
                  .generationMode
              )
            )}
          </strong>
        </div>
      </div>

      ${renderInsightSnapshotUsage(
        snapshot
      )}

      ${renderInsightSnapshotHealth(
        snapshot
      )}

      ${renderInsightSnapshotForecast(
        snapshot
      )}

      <div
        class="ai-snapshot-viewer-grid"
      >
        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                OpenAI Explanation
              </span>

              <h4>AI Summary</h4>
            </div>
          </div>

          <p>
            ${esc(
              snapshot.aiSummary ||
              "No saved AI summary."
            )}
          </p>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Grounded Results
              </span>

              <h4>
                Generated Findings
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-text-list"
          >
            ${renderInsightSnapshotItems(
              snapshot.aiInsights,
              "No saved findings."
            )}
          </div>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Manual Actions
              </span>

              <h4>
                Smart Recommendations
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-text-list"
          >
            ${renderInsightSnapshotItems(
              snapshot
                .aiRecommendations,
              "No saved recommendations."
            )}
          </div>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Verified Conditions
              </span>

              <h4>
                Risks &amp; Alerts
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-risk-list"
          >
            ${renderInsightSnapshotRisks(
              snapshot.risks
            )}
          </div>
        </section>
      </div>

      <section
        class="ai-snapshot-viewer-section"
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>
              Audit Trail
            </span>

            <h4>
              Supporting Evidence
            </h4>
          </div>
        </div>

        <div
          class="ai-snapshot-evidence-groups"
        >
          ${renderInsightEvidenceGroups(
            snapshot.evidence
          )}
        </div>
      </section>
    </div>
  `;
}

async function openInsightSnapshot(
  snapshotId
) {
  const id =
    Number(snapshotId);

  if (
    !Number.isInteger(id) ||
    id <= 0
  ) {
    showToast(
      "A valid saved analysis is required.",
      "error"
    );

    return;
  }

  openManagementModal(
    `Saved Analysis #${id}`,

    "Loading saved historical analysis.",

    `
      <div
        class="ai-snapshot-viewer-loading"
      >
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          progress_activity
        </span>

        <p>
          Loading the saved analysis and
          supporting evidence.
        </p>
      </div>
    `
  );

  document
    .getElementById(
      "managementModal"
    )
    ?.classList.add(
      "ai-snapshot-viewer-modal"
    );

  try {
    const snapshot =
      await fetchJson(
        API.insightSnapshot(id)
      );

    setText(
      "managementModalTitle",
      `Saved Analysis #${snapshot.id}`
    );

    setText(
      "managementModalSubtitle",
      "Saved historical analysis — read only"
    );

    const body =
      document.getElementById(
        "managementModalBody"
      );

    if (body) {
      body.innerHTML =
        renderInsightSnapshotViewer(
          snapshot
        );
    }
  } catch (error) {
    const body =
      document.getElementById(
        "managementModalBody"
      );

    if (body) {
      body.innerHTML = `
        <div
          class="ai-snapshot-empty is-error"
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            error
          </span>

          <div>
            <strong>
              Unable to open this saved
              analysis
            </strong>

            <p>
              ${esc(
                error?.message ||
                "Please try again."
              )}
            </p>
          </div>
        </div>
      `;
    }
  }
}

async function loadInsights() {
  const data = await fetchFirstAvailable([API.insights], null);
  appState.data.insights = data || null;
  renderInsights();
  return appState.data.insights;
}

async function generateBusinessInsights() {
  const button =
    document.getElementById(
      "refreshAiInsightsBtn"
    );

  const buttonText =
    document.getElementById(
      "refreshAiInsightsText"
    );

  if (button?.disabled) {
    return;
  }

  if (button) {
    button.disabled = true;
  }

  if (buttonText) {
    buttonText.textContent =
      "Generating analysis...";
  }

  try {
    const data = await fetchJson(
      API.insightsGenerate,
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json"
        },

        body: JSON.stringify({})
      }
    );

    appState.data.insights =
      data || null;

    renderInsights();

    await Promise.all([
      loadInsightSnapshots({
        silent: true
      }),

      loadAiUsage({
        days:
          appState.aiUsageDays,

        silent: true
      })
    ]);

    showToast(
      data?.ai?.cached
        ? "The existing AI analysis was reused because the business data has not changed."
        : "AI Business Insights generated successfully.",
      "success"
    );
  } catch (error) {
    showToast(
      error?.message ||
      "Unable to generate AI Business Insights right now.",
      "error"
    );
  } finally {
    if (button) {
      button.disabled = false;
    }

    if (buttonText) {
      buttonText.textContent =
        "Refresh AI Analysis";
    }
  }
}

function setupBusinessInsightsActions() {
  document
    .getElementById(
      "refreshAiInsightsBtn"
    )

    ?.addEventListener(
      "click",
      generateBusinessInsights
    );
  document
  .getElementById(
    "aiUsagePeriod"
  )
  ?.addEventListener(
    "change",
    event => {
      loadAiUsage({
        days:
          Number(
            event.target.value
          )
      });
    }
  );

  document
    .getElementById(
      "aiSnapshotList"
    )
    ?.addEventListener(
      "click",
      event => {
        const button =
          event.target.closest(
            "[data-view-ai-snapshot]"
          );

        if (!button) {
          return;
        }

        openInsightSnapshot(
          button.dataset
            .viewAiSnapshot
        );
      }
    );
}

async function loadActivityLogs() {
  const data = await fetchFirstAvailable([API.logs], []);
  appState.data.logs = asArray(data?.logs || data);
  renderActivityLogs();
  return appState.data.logs;
}

async function loadSettings() {
  const data = await fetchFirstAvailable([API.settings], null);
  appState.data.settings = data || null;
  renderSettings();
  return data;
}

async function loadNotifications() {
  const data = await fetchFirstAvailable([API.notifications], []);
  const notifications = asArray(data?.notifications || data);
  appState.data.notifications = notifications;
  const unread = notifications.filter((n) => !n.read_at && !n.is_read).length;
  setText("notifBadge", formatCount(unread));
  renderNotificationsDropdown();
}

const pageLoaders = {
  dashboard: () => loadDashboard(),
  bookings: () => { if (!appState.data.bookings.length) loadBookings(); else renderBookings(); },
  packages: () => { if (!appState.data.packages.length) loadPackages(); else renderPackages(); },
  services: () => { if (!appState.data.services.length) loadInventoryAndServices(); else renderServices(); },
  inventory: () => { if (!appState.data.inventory.length) loadInventoryAndServices(); else renderInventory(); },
  "shop-items": () => { if (!appState.data.inventory.length) loadInventoryAndServices(); else renderShopItems(); },
  transactions: () => { if (!appState.data.transactions.length && !appState.data.salesOrders.length) loadTransactions(); else renderTransactions(); },
  customers: () => { if (!appState.data.customers.length) loadCustomers(); else renderCustomers(); },
  requests: () => { if (!appState.data.requests.length) loadRequests(); else renderRequests(); },
  ai: () => {
    if (!appState.data.insights) {
      loadInsights();
    } else {
      renderInsights();
    }

    if (
      !appState.data
        .insightSnapshots.length
    ) {
      loadInsightSnapshots();
    } else {
      renderInsightSnapshots();
    }

    if (!appState.data.aiUsage) {
      loadAiUsage();
    } else {
      renderAiUsage();
    }
  },
  activity: () => { if (!appState.data.logs.length) loadActivityLogs(); else renderActivityLogs(); },
  settings: () => renderSettings(),
};

function getBookingCustomer(booking) {
  return firstValue(booking, ["customer_name", "customer", "name", "full_name", "user_name"], "Customer");
}

function getBookingCode(booking) {
  return firstValue(booking, ["booking_code", "code", "id"], "—");
}

function getBookingAmount(booking) {
  return Number(firstValue(booking, ["amount_paid", "paid_amount", "total_amount", "subtotal", "amount"], 0));
}

function isUpcomingBooking(booking) {
  const d = toDate(firstValue(booking, ["event_date", "date"]));
  const status = normalize(firstValue(booking, ["status", "booking_status"]));

  if (!d || ["awaiting_payment", "cancelled", "canceled", "completed"].includes(status)) {
    return false;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const eventDate = new Date(d);
  eventDate.setHours(0, 0, 0, 0);

  const threeDaysFromNow = new Date(today);
  threeDaysFromNow.setDate(today.getDate() + 3);

  return eventDate >= today && eventDate <= threeDaysFromNow;
}

function renderDashboard() {
  const dashboard = appState.data.dashboard || {};
  const bookings = appState.data.bookings;
  const pendingRequests = Number(dashboard.pendingRequests || 0);

  setText("dashTotalBookings", formatCount(dashboard.totalBookings ?? 0));
  setText("dashUpcomingEvents", formatCount(dashboard.upcomingEvents ?? 0));
  setText("dashMonthlyRevenue", formatPeso(dashboard.monthlyRevenue ?? 0));
  setText("dashMonthlyRevenueSub", dashboard.salesRangeLabel || currentMonthYearLabel());
  setText("dashPendingRequests", formatCount(pendingRequests));
  setText("requestBadge", formatCount(pendingRequests));

  const body = $("#dashboardBookingsBody");
  if (body) {
    const recentBookings = asArray(dashboard.recentBookings).length ? asArray(dashboard.recentBookings) : bookings.slice(0, 6);
    const rows = recentBookings.slice(0, 6).map((b) => `
      <tr>
        <td>${esc(getBookingCustomer(b))}</td>
        <td>${esc(firstValue(b, ["event_type", "type"], "—"))}</td>
        <td>${esc(formatDate(firstValue(b, ["event_date", "date"])))}</td>
        <td>${badge(firstValue(b, ["payment_status", "paymentStatus"], "—"))}</td>
        <td>${badge(firstValue(b, ["status", "booking_status"], "—"))}</td>
      </tr>`).join("");
    body.innerHTML = rows || emptyRow(5, "bookings", "empty");
  }

  const ops = $("#dashboardOpsBody");
  if (ops) {
    const operations = asArray(dashboard.operationalTracking).length ? asArray(dashboard.operationalTracking) : requests.slice(0, 6);
    const rows = operations.slice(0, 6).map((r) => `
      <tr>
        <td>${esc(firstValue(r, ["customer_name", "customer", "name"], "Customer"))}</td>
        <td>${esc(firstValue(r, ["request_type", "item_name", "event_type", "message"], "Custom Request"))}</td>
        <td>${esc(formatDate(firstValue(r, ["event_date", "created_at", "date"])))}</td>
        <td>${badge(firstValue(r, ["status"], "pending"))}</td>
      </tr>`).join("");
    ops.innerHTML = rows || emptyRow(4, "custom requests", "empty");
  }

  renderDashboardCharts();
}

function sumCurrentMonth(items, amountKeys) {
  const now = new Date();
  return asArray(items).reduce((sum, item) => {
    const d = toDate(firstValue(item, ["paid_at", "transaction_date", "date", "created_at"]));
    if (!d || d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) return sum;
    return sum + Number(firstValue(item, amountKeys, 0));
  }, 0);
}

function renderDashboardCharts() {
  if (!window.Chart) return;
  Chart.defaults.color = "#9ca8bd";
  Chart.defaults.borderColor = "rgba(151, 174, 209, 0.13)";
  Chart.defaults.font.family = "'DM Sans', system-ui, sans-serif";

  const dashboard = appState.data.dashboard || {};
  const dailySales = asArray(dashboard.dailySales);
  const days = dailySales.length ? dailySales.map((row) => firstValue(row, ["label", "day"], "")) : Array.from({ length: 31 }, (_, i) => String(i + 1));
  const partial = dailySales.length ? dailySales.map((row) => Number(firstValue(row, ["partial_total"], 0))) : Array(31).fill(0);
  const full = dailySales.length ? dailySales.map((row) => Number(firstValue(row, ["full_total"], 0))) : Array(31).fill(0);
  setText("dashSalesRange", dashboard.salesRangeLabel || currentMonthYearLabel());

  createLineChart("dashboardSalesChart", days, [
    { label: "Partial Payments", data: partial, borderColor: "#ff65bb", backgroundColor: "rgba(255, 47, 146, .16)", pointBackgroundColor: "#ff65bb", pointBorderColor: "#fff", pointRadius: 3, pointHoverRadius: 5, borderWidth: 3, tension: .38, fill: true },
    { label: "Full / Final Payments", data: full, borderColor: "#168cff", backgroundColor: "rgba(22, 140, 255, .14)", pointBackgroundColor: "#168cff", pointBorderColor: "#fff", pointRadius: 3, pointHoverRadius: 5, borderWidth: 3, tension: .38, fill: true },
  ], {
    tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${formatPeso(c.raw)}` } },
    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: (v) => `₱${Number(v).toLocaleString("en-PH")}` }, grid: { color: "rgba(151,174,209,.13)" } } },
  });

  const backendDistribution = asArray(dashboard.bookingDistribution);
  const grouped = {
    labels: backendDistribution.map((row) => firstValue(row, ["label"], "Others")),
    values: backendDistribution.map((row) => Number(firstValue(row, ["count"], 0))),
  };
  createDoughnutChart("dashboardBookingChart", grouped.labels, grouped.values, "dashboardBookingLegend");
}

function populateSelect(id, values, defaultLabel) {
  const el = document.getElementById(id);
  if (!el) return;
  const current = el.value;
  const unique = Array.from(new Set([...values, current].filter(Boolean).map(String))).sort();
  el.innerHTML = `<option value="">${esc(defaultLabel)}</option>` + unique.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  if (Array.from(el.options).some(option => option.value === current)) el.value = current;
}

function normalizeSearchText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function filterValueMatches(value, selected) {
  return !selected || normalizeSearchText(value) === normalizeSearchText(selected);
}

function flattenSearchValue(value) {
  if (Array.isArray(value)) return value.map(flattenSearchValue).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(flattenSearchValue).join(" ");
  return String(value ?? "");
}

function textMatches(item, query, keys) {
  const needle = normalizeSearchText(query);
  if (!needle) return true;
  const haystack = normalizeSearchText(keys.map((key) => flattenSearchValue(item?.[key])).join(" "));
  return haystack.includes(needle);
}

function renderBookings() {
  const bookings = appState.data.bookings;
  populateSelect("bookingEventFilter", bookings.map((b) => firstValue(b, ["event_type", "type"])), "All Types");
  populateSelect("bookingPaymentFilter", bookings.map((b) => firstValue(b, ["payment_status"])), "All Statuses");

  const now = new Date();
  setText("bookTotalBookings", formatCount(bookings.length));
  setText("bookUpcomingEvents", formatCount(bookings.filter(isUpcomingBooking).length));
  setText("bookConfirmedBookings", formatCount(bookings.filter((b) => normalize(firstValue(b, ["status", "booking_status"])) === "confirmed").length));
  setText("bookCompletedEvents", formatCount(bookings.filter((b) => normalize(firstValue(b, ["status", "booking_status"])) === "completed").length));
  setText("bookCancelledBookings", formatCount(bookings.filter((b) => ["cancelled", "canceled"].includes(normalize(firstValue(b, ["status", "booking_status"])))).length));

  const eventFilter = $("#bookingEventFilter")?.value || "";
  const paymentFilter = $("#bookingPaymentFilter")?.value || "";
  const dateFilter = $("#bookingDateFilter")?.value || "";
  const dateRange = parseBookingDateRange(dateFilter);
  const query = $("#bookingSearch")?.value || "";
  const active = appState.activeBookingStatus;

  const filtered = bookings.filter((b) => {
    const bookingStatus = normalize(firstValue(b, ["status", "booking_status"]));
    if (active && !bookingMatchesRentalTab(b, active, bookingStatus)) return false;
    if (!bookingOverlapsDateRange(b, dateRange)) return false;
    if (!filterValueMatches(firstValue(b, ["event_type", "type"]), eventFilter)) return false;
    if (!filterValueMatches(firstValue(b, ["payment_status"]), paymentFilter)) return false;
    return textMatches(b, query, ["booking_code", "reference_code", "customer_name", "contact_number", "phone", "mobile_number", "event_type", "package_name", "status", "payment_status", "event_date"]);
  });

  const body = $("#bookingsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((b) => {
    const amountPaid = Number(firstValue(b, ["amount_paid", "paid_amount"], 0));
    const total = Number(firstValue(b, ["total_amount", "subtotal", "amount", "balance_after"], 0));
    const paymentText = total && amountPaid && amountPaid < total ? `${formatPeso(amountPaid)} of ${formatPeso(total)}` : formatPeso(amountPaid || total || 0);
    const time = formatTime(firstValue(b, ["event_start_time", "start_time", "time"]));
    const pendingReason = getBookingPendingReason(b);
    const reasonLine = shouldShowBookingReason(b) ? `<span class="booking-reason ${esc(pendingReason.level)}">${esc(pendingReason.text)}</span>` : "";
    const packageDisplay = splitPackageAndVenue(firstValue(b, ["package_name"], ""));
    return `
      <tr>
        <td class="code">${esc(getBookingCode(b))}</td>
        <td>${esc(getBookingCustomer(b))}<br><small>${esc(firstValue(b, ["contact_number", "phone", "mobile_number"], ""))}</small></td>
        <td>${esc(firstValue(b, ["event_type", "type"], "—"))}<br><small>${esc(firstValue(b, ["event_name", "notes", "event_theme"], ""))}</small></td>
        <td>${esc(formatDate(firstValue(b, ["event_date", "date"])))}<br><small>${esc(time)}</small></td>
        <td>${esc(packageDisplay.packageName)}<br><small>${esc(firstValue(b, ["service_count", "items_count", "included_services"], ""))}</small></td>
        <td>${badge(firstValue(b, ["payment_status"], "—"))}<br>${paymentText}</td>
        <td>${badge(firstValue(b, ["status", "booking_status"], "—"))}${hasPendingCancellation(b) ? `<br><span class="status pending">Cancellation Requested</span>` : ""}${reasonLine}</td>
        <td>${bookingActions(b)}</td>
      </tr>`;
  }).join("") : emptyRow(8, "bookings", bookings.length ? "filtered" : "empty");
}

function bookingMatchesRentalTab(booking, active, bookingStatus = normalize(firstValue(booking, ["status", "booking_status"]))) {
  const releaseStatus = normalize(firstValue(booking, ["release_status"], ""));
  const returnStatus = normalize(firstValue(booking, ["return_status"], ""));
  const returnDate = dateKey(firstValue(booking, ["rental_return_date", "event_end_date", "event_date"], ""));
  const today = dateKey(new Date());
  const cancelled = ["cancelled", "canceled"].includes(bookingStatus);

  if (active === "upcoming") return isUpcomingBooking(booking);
  if (active === "for_release") return !cancelled && ["confirmed", "partial", "paid"].includes(normalize(firstValue(booking, ["payment_status"], ""))) && !["delivered", "released"].includes(releaseStatus);
  if (active === "active_rentals") return !cancelled && ["delivered", "released"].includes(releaseStatus) && !["returned", "completed"].includes(returnStatus);
  if (active === "due_today") return !cancelled && returnDate === today && !["returned", "completed"].includes(returnStatus);
  if (active === "overdue_returns") return !cancelled && returnDate && returnDate < today && !["returned", "completed"].includes(returnStatus);
  if (active === "returned") return ["returned", "completed"].includes(returnStatus);
  if (active === "cancelled") return cancelled;
  return bookingStatus === active;
}

function bookingActions(booking) {
  const id = firstValue(booking, ["id", "booking_id"], "");
  const review = hasPendingCancellation(booking)
    ? `<button type="button" class="row-action danger" data-review-cancellation="${esc(id)}">Review Cancellation</button>`
    : "";
  return `<div class="row-actions"><button type="button" class="row-action" data-open-booking="${esc(id)}">View</button>${review}</div>`;
}

function hasPendingCancellation(booking) {
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"], ""));
  const reason = firstValue(booking, ["cancellation_reason", "cancel_reason", "customer_cancellation_reason"], "");
  return cancellationStatus === "pending" && Boolean(String(reason || "").trim());
}

function formatPaymentOption(value) {
  const raw = String(value || "").trim().toLowerCase();

  if (raw === "20_percent") return "20% Down Payment";
  if (raw === "50_percent") return "50% Down Payment";
  if (raw === "full") return "Full Payment";

  return String(value || "Not provided")
    .replaceAll("_", " ")
    .replace(/\b\w/g, char => char.toUpperCase());
}

function splitPackageAndVenue(value) {
  const raw = String(value || "").trim();

  if (!raw) {
    return {
      packageName: "Not provided",
      extractedVenue: ""
    };
  }

  const venueMatch = raw.match(/\bVenue\s*:\s*/i);

  if (!venueMatch) {
    return {
      packageName: raw,
      extractedVenue: ""
    };
  }

  const index = venueMatch.index;
  const labelLength = venueMatch[0].length;

  return {
    packageName: raw.slice(0, index).trim() || "Not provided",
    extractedVenue: raw.slice(index + labelLength).trim()
  };
}

function getBookingPendingReason(booking) {
  const status = normalize(firstValue(booking, ["status", "booking_status"]));
  const paymentStatus = normalize(firstValue(booking, ["payment_status"]));
  const releaseStatus = normalize(firstValue(booking, ["release_status"]));
  const returnStatus = normalize(firstValue(booking, ["return_status"]));
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"]));
  const eventDate = parseFlexibleDate(firstValue(booking, ["event_date", "date"]), false);
  const eventEndDate = parseFlexibleDate(firstValue(booking, ["event_end_date", "event_date", "date"]), true);
  const rentalReturnDate = parseFlexibleDate(firstValue(booking, ["rental_return_date"]), false);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (cancellationStatus === "pending") return { text: "Cancellation request is pending staff review.", level: "warning" };
  if (status === "cancelled" || status === "canceled") return { text: "Booking was cancelled.", level: "danger" };
  if (status === "completed") return { text: "Event completed and required return process is done.", level: "success" };
  if (paymentStatus === "unpaid") return { text: "Waiting for customer payment.", level: "warning" };
  if (paymentStatus === "partial") return { text: "Partial payment received. Remaining balance is not yet fully paid.", level: "warning" };
  if (status === "pending") return { text: "Booking is pending confirmation.", level: "warning" };
  if (eventDate && eventDate > today) return { text: "Event is upcoming.", level: "info" };
  if (eventEndDate && eventEndDate > today) return { text: "Event is in progress or spans multiple days.", level: "info" };
  if (!["delivered", "released"].includes(releaseStatus)) return { text: "Waiting for staff release/delivery scan.", level: "warning" };
  if (["delivered", "released"].includes(releaseStatus) && returnStatus !== "returned") {
    if (rentalReturnDate) {
      if (rentalReturnDate < today) return { text: "Items were delivered, but rental items are overdue for return.", level: "danger" };
      if (rentalReturnDate.getTime() === today.getTime()) return { text: "Items were delivered. Rental return is due today.", level: "warning" };
    }
    return { text: "Items were delivered, but rental items are not yet returned.", level: "warning" };
  }
  if (returnStatus === "returned") return { text: "Rental items returned. Waiting for system completion if needed.", level: "info" };
  return { text: "Booking is still in progress.", level: "info" };
}

function shouldShowBookingReason(booking) {
  const status = normalize(firstValue(booking, ["status", "booking_status"]));
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"]));
  const releaseStatus = normalize(firstValue(booking, ["release_status"]));
  const returnStatus = normalize(firstValue(booking, ["return_status"]));
  return status !== "completed" || cancellationStatus === "pending" || returnStatus !== "returned" || !["delivered", "released"].includes(releaseStatus);
}

function findBookingById(id) {
  return appState.data.bookings.find((booking) => {
    return String(firstValue(booking, ["id", "booking_id"], "")) === String(id);
  });
}

function detailItem(label, value, valueHtml = "") {
  return `<div><small>${esc(label)}</small><strong>${valueHtml || esc(value || "—")}</strong></div>`;
}

function detailList(items) {
  return `<div class="booking-detail-list">${items.map(([label, value, html]) => detailItem(label, value, html)).join("")}</div>`;
}

function getReceiptItems(receiptData) {
  return asArray(receiptData?.items || receiptData?.booking_items || receiptData?.receipt?.items || receiptData?.data?.items);
}

function findRelatedCustomRequest(booking) {
  const bookingCustomerId = String(firstValue(booking, ["customer_id", "user_id"], ""));
  const bookingCustomer = normalize(getBookingCustomer(booking));
  const bookingEvent = normalize(firstValue(booking, ["event_type", "type"], ""));
  const bookingDate = dateKey(firstValue(booking, ["event_date", "date"]));
  return appState.data.requests.find((request) => {
    const requestCustomerId = String(firstValue(request, ["customer_id", "user_id"], ""));
    const requestCustomer = normalize(firstValue(request, ["customer_name", "customer", "name"], ""));
  const requestEvent = normalize(firstValue(request, ["event_type"], ""));
    const requestDate = dateKey(firstValue(request, ["event_date", "requested_date", "date"]));
    const customerMatch = bookingCustomerId && requestCustomerId ? bookingCustomerId === requestCustomerId : bookingCustomer && requestCustomer && bookingCustomer === requestCustomer;
    const eventMatch = !bookingEvent || !requestEvent || bookingEvent === requestEvent;
    const bookingMatch = String(firstValue(request, ["booking_id"], "")) === String(firstValue(booking, ["id", "booking_id"], ""));
    const dateMatch = !bookingDate || !requestDate || bookingDate === requestDate;
    return bookingMatch || (customerMatch && eventMatch && dateMatch);
  });
}

function renderBookingItems(receiptData) {
  const items = getReceiptItems(receiptData);
  if (!items.length) return `<p class="muted-text">No itemized order details available.</p>`;
  return `<div class="table-wrap booking-items-table"><table><thead><tr><th>Item</th><th>Qty</th><th>Released</th><th>Returned</th><th>Damaged</th><th>Lost</th><th>Release</th><th>Return</th></tr></thead><tbody>${items.map((item) => {
    const isProduct = normalize(firstValue(item, ["item_type"], "")) === "for_sale";
    return `
    <tr>
      <td>${esc(firstValue(item, ["item_name", "name", "package_name", "service_name"], "—"))}</td>
      <td>${esc(firstValue(item, ["qty", "quantity"], "—"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_released"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_returned"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_damaged"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_lost"], "0"))}</td>
      <td>${isProduct ? badge("Included Product") : `${badge(firstValue(item, ["release_status"], "reserved"))}<br><small>${esc(firstValue(item, ["release_notes"], ""))}</small>`}</td>
      <td>${isProduct ? "Not returnable" : `${badge(firstValue(item, ["return_status"], "pending_return"))}<br><small>${esc(firstValue(item, ["return_notes"], ""))}</small>`}</td>
    </tr>`;
  }).join("")}</tbody></table></div>`;
}

function renderRentalTimeline(booking) {
  const paymentStatus = normalize(firstValue(booking, ["payment_status"], ""));
  const releaseStatus = normalize(firstValue(booking, ["release_status"], ""));
  const returnStatus = normalize(firstValue(booking, ["return_status"], ""));
  const bookingStatus = normalize(firstValue(booking, ["status", "booking_status"], ""));
  const steps = [
    ["Reserved", Boolean(firstValue(booking, ["id", "booking_id"], ""))],
    ["Paid/Partial", ["paid", "partial"].includes(paymentStatus)],
    ["Released/Delivered", ["released", "delivered"].includes(releaseStatus)],
    ["Returned", ["returned", "completed"].includes(returnStatus)],
    ["Completed", bookingStatus === "completed"]
  ];
  return `<div class="rental-timeline">${steps.map(([label, done], index) => `<span class="${done ? "is-done" : ""}"><i>${index + 1}</i>${esc(label)}</span>`).join("")}</div>`;
}

function renderRelatedCustomRequest(booking) {
  const request = findRelatedCustomRequest(booking);
  if (!request) return `<p class="muted-text">No related custom request.</p>`;
  return detailList([
    ["Request Code / ID", firstValue(request, ["request_code", "id", "custom_request_id"], "—")],
    ["Event Type", firstValue(request, ["event_type", "request_type"], "—")],
    ["Requested Services / Requirements", firstValue(request, ["requested_items", "requested_services", "requirements"], "—")],
    ["Budget", "", formatPeso(firstValue(request, ["budget", "estimated_budget", "amount"], 0))],
    ["Status", "", badge(firstValue(request, ["status"], "—"))],
    ["Message / Notes", firstValue(request, ["message", "notes", "description"], "—")],
  ]);
}

function renderCancellationReview(booking) {
  const canReview = hasPendingCancellation(booking);
  if (!canReview) return `<section class="booking-modal-section cancellation-review-card" id="cancellationReviewSection"><h4 class="booking-modal-title">Cancellation Review</h4><p class="muted-text">No cancellation request for this booking.</p><div class="cancellation-actions"><button type="button" class="btn-primary danger" disabled>Accept Cancellation</button><button type="button" class="btn-secondary" disabled>Reject Request</button></div></section>`;
  return `<section class="booking-modal-section cancellation-review-card" id="cancellationReviewSection">
    <h4 class="booking-modal-title">Cancellation Review</h4>
    ${detailList([
      ["Cancellation Status", "", badge(firstValue(booking, ["cancellation_status"], "pending"))],
      ["Cancellation Requested At", formatDate(firstValue(booking, ["cancellation_requested_at", "cancel_requested_at", "updated_at"], ""))],
    ])}
    <div class="note-box">${esc(firstValue(booking, ["cancellation_reason", "cancel_reason", "customer_cancellation_reason"], "—"))}</div>
    <label class="admin-modal-field">Rejection Reason
      <textarea id="reviewRejectionReason" rows="3" placeholder="Type the reason for rejecting this cancellation request."></textarea>
    </label>
    <div class="cancellation-actions">
      <button type="button" class="btn-primary danger" id="acceptCancellationBtn">Accept Cancellation</button>
      <button type="button" class="btn-secondary" id="rejectCancellationBtn">Reject Request</button>
    </div>
  </section>`;
}

function parseBookingPayload(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === "object") return Object.entries(value).map(([label, detail]) => ({ label, detail }));
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    if ((text.startsWith("[") && text.endsWith("]")) || (text.startsWith("{") && text.endsWith("}"))) {
      try {
        return parseBookingPayload(JSON.parse(text));
      } catch (error) {
        return [text];
      }
    }
    return text.split(/\r?\n|;/).map(part => part.trim()).filter(Boolean);
  }
  return [String(value)];
}

function renderPayloadList(items, emptyText = "No customer selections recorded.") {
  const rows = parseBookingPayload(items);
  if (!rows.length) return `<p class="muted-text">${esc(emptyText)}</p>`;
  return `<div class="management-list">${rows.map((entry) => {
    if (entry && typeof entry === "object") {
      const label = firstValue(entry, ["label", "name", "item_name", "service_name", "option", "type"], "Selection");
      const rawDetail = firstValue(entry, ["detail", "value", "selected_value", "selection", "variant", "dishes", "notes", "description"], "");
      const detail = Array.isArray(rawDetail)
        ? rawDetail.join(", ")
        : rawDetail && typeof rawDetail === "object"
          ? Object.entries(rawDetail).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`).join(", ")
          : rawDetail;
      const extra = [
        firstValue(entry, ["color", "selected_color"], ""),
        firstValue(entry, ["size", "selected_size"], ""),
        firstValue(entry, ["design", "selected_design"], ""),
        firstValue(entry, ["qty", "quantity"], "")
      ].filter(Boolean).join(" / ");
      return `<div><strong>${esc(label)}</strong><small>${esc([detail, extra].filter(Boolean).join(" - ") || "Recorded")}</small></div>`;
    }
    return `<div><strong>${esc(entry)}</strong><small>Recorded</small></div>`;
  }).join("")}</div>`;
}

function renderCateringSelectionList(booking) {
  const dishGroups = parseBookingPayload(firstValue(booking, ["selected_catering_dishes"], ""));
  const styleOptions = parseBookingPayload(firstValue(booking, ["service_options"], ""));
  const stylesByService = {};
  styleOptions.forEach(entry => {
    if (!entry || typeof entry !== "object") return;
    const key = `${firstValue(entry, ["package_id"], "")}:${firstValue(entry, ["service_id"], "")}`;
    stylesByService[key] = firstValue(entry, ["serving_style_name", "style_name", "detail"], "");
  });
  const groups = dishGroups.filter(entry => entry && typeof entry === "object" && Array.isArray(entry.dishes));
  if (!groups.length && !styleOptions.length) return "";
  return `<div class="management-list catering-selection-list">${groups.map(group => {
    const key = `${firstValue(group, ["package_id"], "")}:${firstValue(group, ["service_id"], "")}`;
    const style = stylesByService[key] || "";
    const dishes = asArray(group.dishes);
    return `<div>
      <strong>Catering Service: ${esc(firstValue(group, ["service_name"], "Catering"))}</strong>
      ${style ? `<small>Serving Style: ${esc(style)}</small>` : ""}
      ${dishes.length ? `<ul>${dishes.map(dish => `<li>${firstValue(dish, ["image"], "") ? `<img src="${esc(firstValue(dish, ["image"], ""))}" alt="">` : ""}<span>${esc(firstValue(dish, ["dish_name", "name"], "Dish"))}${firstValue(dish, ["dish_category"], "") ? `, ${esc(firstValue(dish, ["dish_category"], ""))}` : ""}</span></li>`).join("")}</ul>` : ""}
    </div>`;
  }).join("")}</div>`;
}

function renderAdminStructuredServiceSelection(service = {}) {
  const category = normalizeAdminServiceCategory(firstValue(service, ["category"], ""));
  if (category === "Catering") {
    const dishGroups = asArray(service.dish_groups).filter(group => asArray(group.dishes).length);
    return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], "Catering"))}</strong>${firstValue(service, ["guest_count"], "") ? `<small>Guest count: ${esc(firstValue(service, ["guest_count"], ""))}</small>` : ""}${firstValue(service, ["serving_style_name"], "") ? `<small>Serving style: ${esc(firstValue(service, ["serving_style_name"], ""))}</small>` : ""}${dishGroups.map(group => `<small>${esc(firstValue(group, ["category_name"], "Menu"))}: ${asArray(group.dishes).map(dish => esc(firstValue(dish, ["dish_name"], "Dish"))).join(", ")}</small>`).join("")}${firstValue(service, ["customer_notes"], "") ? `<small>Catering notes: ${esc(firstValue(service, ["customer_notes"], ""))}</small>` : ""}</div>`;
  }
  if (category === "Photography & Video") {
    const included = asArray(service.included_deliverables);
    const optional = asArray(service.optional_deliverables);
    return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], category))}</strong>${firstValue(service, ["coverage_name"], "") ? `<small>Coverage: ${esc(firstValue(service, ["coverage_name"], ""))}</small>` : ""}${firstValue(service, ["duration_hours"], "") ? `<small>Coverage duration: ${esc(firstValue(service, ["duration_hours"], ""))} hours</small>` : ""}${included.length ? `<small>Included deliverables: ${included.map(item => esc(firstValue(item, ["deliverable_name"], "Deliverable"))).join(", ")}</small>` : ""}${optional.length ? `<small>Optional deliverables: ${optional.map(item => esc(firstValue(item, ["deliverable_name"], "Deliverable"))).join(", ")}</small>` : ""}${firstValue(service, ["customer_notes"], "") ? `<small>Photography notes: ${esc(firstValue(service, ["customer_notes"], ""))}</small>` : ""}${Number(firstValue(service, ["additional_charge"], 0)) > 0 ? `<small>Additional charges: ${formatPeso(firstValue(service, ["additional_charge"], 0))}</small>` : ""}</div>`;
  }
  const isClown = category === "Clown / Magician";
  const isSoundOperator = category === "Sound Operator";
  const isLightOperator = category === "Light Operator";
  const isOperator = isSoundOperator || isLightOperator;
  const requestField = isClown ? "special_performance_requests" : isSoundOperator ? "special_sound_requests" : isLightOperator ? "special_lighting_requests" : "special_hosting_requests";
  const request = firstValue(service, [requestField], firstValue(service, ["customer_notes"], ""));
  const requestLabel = isClown ? "Clown / Magician Request" : isSoundOperator ? "Sound Operator Request" : isLightOperator ? "Light Operator Request" : "Special Hosting Requests";
  const durationLabel = isClown ? "Performance" : isOperator ? "Service" : "Hosting";
  return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], firstValue(service, ["category"], "Service")))}</strong><small>${durationLabel} duration: ${esc(firstValue(service, ["duration_hours"], "—"))} hours</small>${(isClown || isOperator ? [] : asArray(service.groups)).filter(group => !["special program requests", "supported event types"].includes(normalize(firstValue(group, ["group_name"], "")))).map(group => `<small>${esc(firstValue(group, ["group_name"], "Options"))}: ${asArray(group.selected_options).map(option => esc(firstValue(option, ["option_name"], "Option"))).join(", ") || "None"}</small>`).join("")}${!isClown && !isOperator && firstValue(service, ["custom_preference"], "") ? `<small>Custom preference: ${esc(firstValue(service, ["custom_preference"], ""))}</small>` : ""}${isOperator && firstValue(service.service_details || {}, ["service_scope"], "") ? `<small>Service scope: ${esc(firstValue(service.service_details, ["service_scope"], ""))}</small>` : ""}${!isClown && !isOperator ? `<small>Additional charges: ${formatPeso(firstValue(service, ["additional_charge"], 0))}</small>` : ""}<small class="booking-special-hosting-requests"><strong>${requestLabel}:</strong> ${esc(request) || `No ${esc(requestLabel.toLowerCase())} provided.`}</small></div>`;
}

function renderBookingCustomerSelections(booking, receiptData = null) {
  const bookingCustomerSelections = parseBookingPayload(firstValue(booking, ["customer_selections"], ""));
  const structuredServices = Array.isArray(bookingCustomerSelections) ? [] : asArray(bookingCustomerSelections.structured_services);
  const structuredHtml = structuredServices.map(renderAdminStructuredServiceSelection).join("");
  const cateringHtml = renderCateringSelectionList(booking);
  const selections = [
    ...parseBookingPayload(firstValue(booking, ["customer_selections", "selected_options", "package_selections"], "")),
    ...parseBookingPayload(firstValue(booking, ["selected_variants"], "")),
    ...parseBookingPayload(firstValue(booking, ["selected_addons"], "")),
    ...parseBookingPayload(firstValue(receiptData || {}, ["customer_selections", "selected_options", "items"], ""))
  ];
  return `${structuredHtml}${cateringHtml}${renderPayloadList(selections, cateringHtml || structuredHtml ? "No other selections recorded." : "No variant, dish, or setup selections recorded.")}`;
}

function renderBookingReferenceImages(booking, receiptData = null) {
  const selectionObject = parseBookingPayload(firstValue(booking, ["customer_selections"], ""));
  const structuredImages = Array.isArray(selectionObject) ? [] : asArray(selectionObject.structured_services).flatMap(service => asArray(service.reference_images));
  const images = [
    ...parseBookingPayload(firstValue(booking, ["reference_images", "reference_image", "customer_reference_images"], "")),
    ...parseBookingPayload(firstValue(receiptData || {}, ["reference_images", "reference_image"], "")),
    ...structuredImages
  ].map((entry) => (entry && typeof entry === "object" ? firstValue(entry, ["url", "path", "image", "reference_image"], "") : entry)).filter(Boolean);
  if (!images.length) return `<p class="muted-text">No reference images uploaded.</p>`;
  return `<div class="package-image-grid">${images.map((src) => `<a href="${esc(src)}" target="_blank" rel="noopener"><img src="${esc(src)}" alt="Customer reference image"></a>`).join("")}</div>`;
}

function renderBookingPrepChecklist(booking, receiptData = null) {
  const items = [
    ["Payment received", Number(firstValue(booking, ["amount_paid", "paid_amount"], 0)) > 0],
    ["Package/services confirmed", Boolean(firstValue(booking, ["package_name", "services", "service_names"], ""))],
    ["Customer selections reviewed", parseBookingPayload(firstValue(booking, ["customer_selections", "selected_options"], "")).length > 0],
    ["Reference images checked", parseBookingPayload(firstValue(booking, ["reference_images", "reference_image"], "")).length > 0],
    ["Rental released", normalize(firstValue(booking, ["release_status"], "")) === "released"],
    ["Rental returned", normalize(firstValue(booking, ["return_status"], "")) === "returned"]
  ];
  return `<div class="management-list">${items.map(([label, done]) => `<div><strong>${esc(label)}</strong><small>${done ? "Done" : "Needs review"}</small></div>`).join("")}</div>`;
}

function renderBookingModal(booking, receiptData = null) {
  const reason = getBookingPendingReason(booking);
  const packageDisplay = splitPackageAndVenue(firstValue(booking, ["package_name"], ""));
  const venue = firstValue(booking, ["venue", "venue_address", "event_venue", "event_location", "location"], "") || packageDisplay.extractedVenue || "Not provided";
  const notes = firstValue(booking, ["notes", "special_notes", "remarks", "message", "event_notes", "return_notes"], "None");
  const total = Number(firstValue(booking, ["total_amount", "amount", "subtotal"], 0));
  const paid = Number(firstValue(booking, ["amount_paid", "paid_amount"], 0));
  const balance = Number(firstValue(booking, ["balance", "balance_after"], Math.max(total - paid, 0)));
  return `<div class="booking-modal-grid">
    <section class="booking-modal-section"><h4 class="booking-modal-title">Booking Summary</h4>${detailList([
      ["Booking Code", getBookingCode(booking)], ["Booking Status", "", badge(firstValue(booking, ["status", "booking_status"], "—"))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))], ["Event Type", firstValue(booking, ["event_type", "type"], "—")], ["Event Date", formatDate(firstValue(booking, ["event_date", "date"]))], ["Event End Date", formatDate(firstValue(booking, ["event_end_date"], ""))], ["Event Start Time", formatTime(firstValue(booking, ["event_start_time", "start_time", "time"], "")) || "—"], ["Rental Return Date", formatDate(firstValue(booking, ["rental_return_date"], ""))], ["Rental Return Time", formatTime(firstValue(booking, ["rental_return_time"], "")) || "—"], ["Package Name", packageDisplay.packageName], ["Total Amount", "", formatPeso(total)], ["Amount Paid", "", formatPeso(paid)], ["Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))]
    ])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Customer Details</h4>${detailList([["Customer Name", getBookingCustomer(booking)], ["Contact Number", firstValue(booking, ["phone", "contact_number", "mobile_number"], "—")], ["Email", firstValue(booking, ["email", "email_address"], "—")], ["Address", firstValue(booking, ["address", "customer_address"], "—")]])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Venue / Event Location</h4><p class="note-box">${esc(venue)}</p></section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Notes / Special Instructions</h4><p class="note-box">${esc(notes)}</p></section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Rental Timeline</h4>${renderRentalTimeline(booking)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">What They Ordered</h4>${detailList([["Package Ordered", packageDisplay.packageName], ["Included Package Items", firstValue(booking, ["package_items", "included_items", "items"], "—")], ["Services", firstValue(booking, ["services", "included_services", "service_names"], "—")], ["Event Add-ons", firstValue(booking, ["addons", "add_ons", "event_addons"], "—")]])}${renderBookingItems(receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Customer Selections</h4>${renderBookingCustomerSelections(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Reference Images</h4>${renderBookingReferenceImages(booking, receiptData)}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Payment Summary</h4>${detailList([["Total Collections", "", formatPeso(paid)], ["Remaining Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))], ["Receipt Status", "", badge(firstValue(receiptData || {}, ["payment_status", "status"], firstValue(booking, ["payment_status"], "—"))) ]])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Preparation Checklist</h4>${renderBookingPrepChecklist(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Custom Request Details</h4>${renderRelatedCustomRequest(booking)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Booking Progress / Pending Reason</h4>${detailList([["Main Booking Status", "", badge(firstValue(booking, ["status", "booking_status"], "—"))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))], ["Release Status", "", badge(firstValue(booking, ["release_status"], "—"))], ["Return Status", "", badge(firstValue(booking, ["return_status"], "—"))], ["Rental Return Date / Time", `${formatDate(firstValue(booking, ["rental_return_date"], ""))} ${formatTime(firstValue(booking, ["rental_return_time"], ""))}`.trim()]])}<span class="booking-reason ${esc(reason.level)}">${esc(reason.text)}</span></section>
    <div class="wide">${renderCancellationReview(booking)}</div>
  </div>`;
}

async function openBookingReviewModal(bookingId, mode = "view") {
  if (!bookingId) return;
  const baseBooking = findBookingById(bookingId);
  const modal = $("#bookingReviewModal");
  const content = $("#bookingModalContent");
  if (!baseBooking || !modal || !content) return;

  appState.reviewBookingId = String(bookingId);

  setText("bookingReviewTitle", mode === "review" ? "Review Cancellation Request" : "Booking Details");
  content.innerHTML = `<p class="muted-text">Loading booking details...</p>`;
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();

  let booking = baseBooking;
  let receiptData = null;
  try {
    const detail = await fetchJson(`/api/bookings/${encodeURIComponent(bookingId)}`);
    booking = { ...baseBooking, ...(detail?.booking || detail || {}) };
  } catch (error) {
    if (DEBUG) console.warn("Booking detail unavailable:", error.message);
  }

  const customerId = firstValue(booking, ["customer_id", "user_id"], "");
  if (customerId) {
    try {
      receiptData = await fetchJson(`/api/customer-booking-receipt/${encodeURIComponent(bookingId)}?customer_id=${encodeURIComponent(customerId)}`);
    } catch (error) {
      if (DEBUG) console.warn("Booking receipt unavailable:", error.message);
    }
  }

  content.innerHTML = renderBookingModal(booking, receiptData);
  if (mode === "review") {
    $("#cancellationReviewSection")?.scrollIntoView({ block: "start" });
    $("#reviewRejectionReason")?.focus();
  }
}

function closeBookingReviewModal() {
  const modal = $("#bookingReviewModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  appState.reviewBookingId = "";
  syncAdminModalScrollLock();
}

async function refreshBookingsAfterCancellation() {
  await Promise.allSettled([loadBookings(), loadNotifications()]);
  renderDashboard();
  renderSidebarAlerts();
}

async function submitCancellationDecision(action) {
  const bookingId = appState.reviewBookingId;
  if (!bookingId) return;

  const isReject = action === "reject";
  const reason = $("#reviewRejectionReason")?.value.trim() || "";
  if (isReject && !reason) {
    showToast("Please type a rejection reason before rejecting this request.", "error");
    return;
  }

  const endpoint = `/api/bookings/${encodeURIComponent(bookingId)}/cancellation/${isReject ? "reject" : "approve"}`;
  const body = isReject
    ? { rejection_reason: reason }
    : {};

  try {
    await fetchJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await refreshBookingsAfterCancellation();
    closeBookingReviewModal();
    showToast(isReject ? "Cancellation request rejected." : "Cancellation request accepted.", "success");
  } catch (error) {
    showToast(error.message || "Unable to update cancellation request.", "error");
  }
}

function renderBookingCalendar() {
  const calendar = $("#bookingCalendar");
  const label = $("#calendarMonthLabel");
  if (!calendar || !label) return;
  const date = appState.calendarDate;
  const year = date.getFullYear();
  const month = date.getMonth();
  label.textContent = date.toLocaleDateString("en-PH", { month: "long", year: "numeric" });

  const first = new Date(year, month, 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const counts = new Map();
  appState.data.bookings.forEach((b) => {
    const status = normalize(firstValue(b, ["status", "booking_status"], ""));
    if (status === "cancelled" || status === "canceled") return;
    const startDate = toDate(firstValue(b, ["event_date", "date"]));
    if (!startDate) return;
    const endDate = toDate(firstValue(b, ["event_end_date", "rental_return_date"], "")) || startDate;
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const finalDate = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const guardDate = new Date(cur);
    guardDate.setDate(guardDate.getDate() + 90);
    const cappedFinal = finalDate > guardDate ? guardDate : finalDate;
    while (cur <= cappedFinal) {
      const key = dateKey(cur);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
      cur.setDate(cur.getDate() + 1);
    }
  });

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    const key = dateKey(cur);
    const count = counts.get(key) || 0;
    const density = count >= 5 ? "high" : count >= 2 ? "moderate" : count === 1 ? "low" : "";
    const outside = cur.getMonth() !== month ? "outside" : "";
    const selected = appState.selectedCalendarDate === key ? "selected" : "";
    cells.push(`<button type="button" class="calendar-day ${density} ${outside} ${selected}" data-date="${key}"><span>${cur.getDate()}</span>${count ? `<small>${count}</small>` : ""}</button>`);
  }
  calendar.innerHTML = cells.join("");
}

function setupCalendarControls() {
  $("#calPrev")?.addEventListener("click", () => {
    const date = appState.calendarDate;
    appState.calendarDate = new Date(date.getFullYear(), date.getMonth() - 1, 1);
    renderBookingCalendar();
  });
  $("#calNext")?.addEventListener("click", () => {
    const date = appState.calendarDate;
    appState.calendarDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    renderBookingCalendar();
  });
  $("#calToday")?.addEventListener("click", () => {
    const today = new Date();
    appState.calendarDate = new Date(today.getFullYear(), today.getMonth(), 1);
    appState.selectedCalendarDate = dateKey(today);
    const dateFilter = $("#bookingDateFilter");
    if (dateFilter) dateFilter.value = appState.selectedCalendarDate;
    renderBookingCalendar();
    renderBookings();
  });
  $("#bookingCalendar")?.addEventListener("click", (event) => {
    const day = event.target.closest("[data-date]");
    if (!day) return;
    appState.selectedCalendarDate = day.dataset.date;
    $("#bookingDateFilter").value = appState.selectedCalendarDate;
    renderBookingCalendar();
    renderBookings();
  });
}

function getPackageName(pkg) {
  return firstValue(pkg, ["package_name", "name", "title"], "Package");
}

function packageGuestRange(pkg) {
  const min = firstValue(pkg, ["min_pax", "minimum_pax", "min_guests"], "");
  const max = firstValue(pkg, ["max_pax", "maximum_pax", "max_guests"], "");
  if (min && max) return `${formatCount(min)}-${formatCount(max)} pax`;
  return firstValue(pkg, ["guest_range", "pax_range", "capacity"], "No guest limit");
}

function packageInclusionSummary(pkg) {
  const inventory = asArray(firstValue(pkg, ["rawItems", "package_items", "included_inventory"], []));
  const services = asArray(firstValue(pkg, ["rawServices", "package_services", "included_services"], []));
  const inventoryPreview = inventory.slice(0, 2).map((item) => firstValue(item, ["item_name", "name"], "")).filter(Boolean);
  const servicePreview = services.slice(0, 2).map((service) => firstValue(service, ["service_name", "name"], "")).filter(Boolean);
  const parts = [];
  if (inventory.length) parts.push(`${formatCount(inventory.length)} item${inventory.length === 1 ? "" : "s"}`);
  if (services.length) parts.push(`${formatCount(services.length)} service${services.length === 1 ? "" : "s"}`);
  const preview = [...inventoryPreview, ...servicePreview].slice(0, 3);
  if (!parts.length && !preview.length) return `<span class="muted-text">No inclusions added.</span>`;
  return `<div class="package-inclusion-cell"><strong>${esc(parts.join(" / ") || "Included")}</strong>${preview.length ? `<small>${esc(preview.join(", "))}</small>` : ""}</div>`;
}

function renderPackages() {
  const packages = appState.data.packages;
  populateSelect("packageEventFilter", packages.map((p) => firstValue(p, ["event_type", "type"])), "All Event Types");
  populateSelect("packageStatusFilter", packages.map((p) => firstValue(p, ["status"])), "All Statuses");
  populateSelect("packageGuestFilter", packages.map(packageGuestRange), "All Guest Ranges");

  const eventFilter = $("#packageEventFilter")?.value || "";
  const statusFilter = $("#packageStatusFilter")?.value || "";
  const guestFilter = $("#packageGuestFilter")?.value || "";
  const query = $("#packageSearch")?.value || "";
  const filtered = packages.filter((p) => {
    if (!filterValueMatches(firstValue(p, ["event_type", "type"]), eventFilter)) return false;
    if (!filterValueMatches(firstValue(p, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(packageGuestRange(p), guestFilter)) return false;
    return textMatches(p, query, ["package_name", "name", "event_type", "description", "status", "rawItems", "items", "rawServices", "services"]);
  });

  const body = $("#packagesBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((p) => {
    const price = Number(firstValue(p, ["price", "package_price", "amount", "subtotal"], 0));
    const packageId = firstValue(p, ["id", "package_id"], "");
    return `<tr>
      <td><div class="item-cell">${imageThumb(p)}<div><strong>${esc(getPackageName(p))}</strong><small>${esc(firstValue(p, ["description", "short_description"], ""))}</small></div></div></td>
      <td>${esc(firstValue(p, ["event_type", "type"], "—"))}</td>
      <td>${esc(packageGuestRange(p))}</td>
      <td>${formatPeso(price)}<br><small>Base price</small></td>
      <td>${packageInclusionSummary(p)}</td>
      <td>${boolLabel(firstValue(p, ["is_customizable", "customizable"], false))}</td>
      <td>${badge(firstValue(p, ["status"], "active"))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-package-id="${esc(packageId)}">View</button><button class="row-action" type="button" data-package-edit="${esc(packageId)}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(8, "packages", packages.length ? "filtered" : "empty");
}

function renderPills(value) {
  if (Array.isArray(value)) return value.slice(0, 4).map((v) => `<span class="pill">${esc(firstValue(v, ["name", "item_name", "service_name"], v))}</span>`).join("");
  const text = String(value || "").trim();
  if (!text) return `<span class="muted-text">—</span>`;
  return text.split(/,|\n/).map((part) => part.trim()).filter(Boolean).slice(0, 4).map((part) => `<span class="pill">${esc(part)}</span>`).join("");
}

function imageThumb(item) {
  const src = firstValue(item, ["image_url", "image", "photo", "thumbnail"], "");
  if (src) return `<span class="thumb image-thumb"><img src="${esc(src)}" alt=""></span>`;
  return `<span class="thumb empty-thumb"><span class="material-symbols-rounded">image</span></span>`;
}

function renderServices() {
  const services = appState.data.services;
  populateSelect("serviceCategoryFilter", services.map((s) => displayCategory(firstValue(s, ["category", "cat", "service_category"]))), "All Categories");
  populateSelect("serviceStatusFilter", services.map((s) => firstValue(s, ["status"])), "All Statuses");
  populateSelect("servicePricingFilter", services.map((s) => firstValue(s, ["price_unit", "pricing_type", "unit"])), "All Pricing");

  setText("serviceTotal", formatCount(services.length));
  setText("serviceActive", formatCount(services.filter((s) => normalize(firstValue(s, ["status"], "active")) === "active").length));
  setText("serviceCustomizable", formatCount(services.filter(isCustomizable).length));
  const most = mostCommon(appState.data.requests.flatMap((r) => String(firstValue(r, ["requested_items", "requested_services", "item_name"], "")).split(/,|\n/).map((x) => x.trim()).filter(Boolean)));
  setText("serviceMostRequested", most?.label || "—");
  setText("serviceMostRequestedSub", most ? `Requested ${most.count} times from custom requests` : "No request data yet");

  const categoryFilter = $("#serviceCategoryFilter")?.value || "";
  const statusFilter = $("#serviceStatusFilter")?.value || "";
  const priceFilter = $("#servicePricingFilter")?.value || "";
  const customFilter = $("#serviceCustomFilter")?.value || "";
  const query = $("#serviceSearch")?.value || "";
  const filtered = services.filter((s) => {
    const custom = isCustomizable(s);
    if (!filterValueMatches(displayCategory(firstValue(s, ["category", "cat", "service_category"])), categoryFilter)) return false;
    if (!filterValueMatches(firstValue(s, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(s, ["price_unit", "pricing_type", "unit"]), priceFilter)) return false;
    if (customFilter === "yes" && !custom) return false;
    if (customFilter === "no" && custom) return false;
    return textMatches({ ...s, normalized_category: displayCategory(firstValue(s, ["category", "cat", "service_category"])) }, query, ["name", "item_name", "service_name", "category", "service_category", "normalized_category", "description", "price_unit", "status", "inclusions", "details", "menu_inclusions", "included_staff_materials"]);
  });

  const body = $("#servicesBody");
  if (!body) return;
  const serviceEmptyState = appState.loadErrors[API.services] && appState.loadErrors[API.inventory]
    ? "error"
    : services.length
      ? "filtered"
      : "empty";
  body.innerHTML = filtered.length ? filtered.map((s) => {
    const name = firstValue(s, ["service_name", "item_name", "name"], "Service");
    const price = Number(firstValue(s, ["price", "rate", "amount"], 0));
    const unit = firstValue(s, ["price_unit", "pricing_type", "unit"], "per event");
    const details = firstValue(s, ["inclusions", "details", "description", "menu_inclusions"], "—");
    return `<tr>
      <td><div class="item-cell">${imageThumb(s)}<div><strong>${esc(name)}</strong><small>${esc(firstValue(s, ["short_description", "subtitle"], ""))}</small></div></div></td>
      <td>${esc(displayCategory(firstValue(s, ["category", "cat", "service_category"], "Others")))}</td>
      <td>${formatPeso(price)} ${esc(unit)}</td>
      <td>${esc(details)}</td>
      <td>${boolLabel(firstValue(s, ["is_customizable", "customizable"], false))}</td>
      <td>${badge(firstValue(s, ["status"], "active"))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-service-view="${esc(firstValue(s, ["id", "service_id"], ""))}">View</button><button class="row-action" type="button" data-service-edit="${esc(firstValue(s, ["id", "service_id"], ""))}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(7, "services", serviceEmptyState);
}

function displayCategory(category = "") {
  return normalizeAdminServiceCategory(category);
}

function mostCommon(items) {
  const map = new Map();
  items.forEach((item) => map.set(item, (map.get(item) || 0) + 1));
  const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  return sorted.length ? { label: sorted[0][0], count: sorted[0][1] } : null;
}

function renderInventory() {
  const inventory = appState.data.inventory.filter(isRentalAsset);
  populateSelect("inventoryCategoryFilter", inventory.map((i) => firstValue(i, ["category", "cat"])), "All Categories");
  populateSelect("inventoryStockFilter", inventory.map((i) => stockStatus(i)), "All Statuses");
  populateSelect("inventoryTypeFilter", inventory.map((i) => itemType(i)), "All Types");

  setText("inventoryTotal", formatCount(inventory.length));
  setText("inventoryLowStock", formatCount(inventory.filter((i) => stockStatus(i) === "Low Stock").length));
  setText("inventoryAvailable", formatCount(inventory.reduce((sum, i) => sum + availableQty(i), 0)));
  setText("inventoryReserved", formatCount(inventory.reduce((sum, i) => sum + reservedQty(i), 0)));
  setText("inventoryDamagedLost", formatCount(inventory.reduce((sum, i) => sum + damagedLostQty(i), 0)));

  const categoryFilter = $("#inventoryCategoryFilter")?.value || "";
  const stockFilter = $("#inventoryStockFilter")?.value || "";
  const typeFilter = $("#inventoryTypeFilter")?.value || "";
  const query = $("#inventorySearch")?.value || "";
  const filtered = inventory.filter((i) => {
    if (!filterValueMatches(firstValue(i, ["category", "cat"]), categoryFilter)) return false;
    if (!filterValueMatches(stockStatus(i), stockFilter)) return false;
    if (!filterValueMatches(itemType(i), typeFilter)) return false;
    return textMatches(i, query, ["name", "item_name", "category", "description", "price_unit", "status", "set_contents", "set_components", "components"]);
  });

  const body = $("#inventoryBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((i) => {
    const name = firstValue(i, ["item_name", "name"], "Item");
    const qty = Number(firstValue(i, ["quantity", "qty", "stock"], 0));
    return `<tr>
      <td><div class="item-cell">${imageThumb(i)}<div><strong>${esc(name)}</strong><small>${esc(firstValue(i, ["description", "sku"], ""))}</small></div></div></td>
      <td>${esc(firstValue(i, ["category", "cat"], "—"))}</td>
      <td>${formatCount(totalQty(i))}</td>
      <td>${formatCount(reservedQty(i))}</td>
      <td>${formatCount(availableQty(i))}</td>
      <td>${formatCount(damagedLostQty(i))}</td>
      <td>${esc(firstValue(i, ["price_unit", "unit"], "per item"))}</td>
      <td>${badge(firstValue(i, ["status"], stockStatus(i)))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-inventory-view="${esc(firstValue(i, ["id", "item_id"], ""))}">View</button><button class="row-action" type="button" data-inventory-edit="${esc(firstValue(i, ["id", "item_id"], ""))}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(9, "rental assets", inventory.length ? "filtered" : "empty");
}

function renderShopItems() {
  const items = appState.data.inventory.filter(isShopItem);
  populateSelect("shopCategoryFilter", items.map((i) => firstValue(i, ["category", "cat"])), "All Categories");
  populateSelect("shopStockFilter", items.map((i) => stockStatus(i)), "All Statuses");

  setText("shopTotal", formatCount(items.length));
  setText("shopInStock", formatCount(items.filter((i) => stockStatus(i) === "In Stock").length));
  setText("shopLowStock", formatCount(items.filter((i) => stockStatus(i) === "Low Stock").length));
  setText("shopOutStock", formatCount(items.filter((i) => stockStatus(i) === "Out of Stock").length));

  const categoryFilter = $("#shopCategoryFilter")?.value || "";
  const stockFilter = $("#shopStockFilter")?.value || "";
  const customFilter = $("#shopCustomFilter")?.value || "";
  const query = $("#shopSearch")?.value || "";
  const filtered = items.filter((i) => {
    const custom = isCustomizable(i);
    if (!filterValueMatches(firstValue(i, ["category", "cat"]), categoryFilter)) return false;
    if (!filterValueMatches(stockStatus(i), stockFilter)) return false;
    if (customFilter === "yes" && !custom) return false;
    if (customFilter === "no" && custom) return false;
    return textMatches(i, query, ["name", "item_name", "category", "description", "price_unit", "status", "size_options", "color_options", "variants"]);
  });

  const body = $("#shopItemsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((item) => {
    const id = firstValue(item, ["id", "item_id"], "");
    const variants = asArray(firstValue(item, ["variants"], []));
    const variantText = variants.length
      ? variants.slice(0, 3).map(v => [v.color, v.size].filter(Boolean).join(" / ") || "Variant").join(", ")
      : "—";
    return `<tr>
      <td><div class="item-cell">${imageThumb(item)}<div><strong>${esc(firstValue(item, ["item_name", "name"], "Product"))}</strong><small>${esc(firstValue(item, ["description", "sku"], ""))}</small></div></div></td>
      <td>${esc(firstValue(item, ["category", "cat"], "—"))}</td>
      <td>${formatCount(totalQty(item))} ${badge(stockStatus(item))}</td>
      <td>${esc(variantText)}${variants.length > 3 ? ` <small>+${formatCount(variants.length - 3)} more</small>` : ""}</td>
      <td>${formatPeso(firstValue(item, ["price", "rate", "amount"], 0))}</td>
      <td>${esc(firstValue(item, ["price_unit", "unit"], "per item"))}</td>
      <td>${boolLabel(isCustomizable(item))}</td>
      <td>${badge(firstValue(item, ["status"], stockStatus(item)))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-inventory-view="${esc(id)}">View</button><button class="row-action" type="button" data-inventory-edit="${esc(id)}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(9, "products", items.length ? "filtered" : "empty");
}

function inventoryItemTypeRaw(item) {
  return normalize(firstValue(item, ["item_type", "type"], ""));
}

function isRentalAsset(item) {
  return ["for_rent", "event_addon"].includes(inventoryItemTypeRaw(item));
}

function isShopItem(item) {
  return inventoryItemTypeRaw(item) === "for_sale";
}

function totalQty(item) {
  return Number(firstValue(item, ["base_quantity", "total_quantity", "total_qty", "quantity", "qty", "stock"], 0));
}

function reservedQty(item) {
  return Number(firstValue(item, ["reserved_quantity", "reserved_qty", "qty_reserved"], 0));
}

function damagedLostQty(item) {
  return Number(firstValue(item, ["damaged_lost_qty", "damaged_lost_quantity"], Number(firstValue(item, ["qty_damaged"], 0)) + Number(firstValue(item, ["qty_lost"], 0))));
}

function availableQty(item) {
  const explicit = firstValue(item, ["available_quantity", "available_qty"], null);
  if (explicit !== null) return Number(explicit || 0);
  return Math.max(0, totalQty(item) - reservedQty(item) - damagedLostQty(item));
}

function isCustomizable(item) {
  const value = firstValue(item, ["is_customizable", "customizable"], false);
  return value === true || value === 1 || value === "1" || normalize(value) === "true" || normalize(value) === "yes";
}

function stockStatus(item) {
  const raw = normalize(firstValue(item, ["stock_status", "availability", "status"], ""));
  if (raw.includes("low")) return "Low Stock";
  if (raw.includes("out")) return "Out of Stock";
  const qty = Number(firstValue(item, ["quantity", "qty", "stock"], 0));
  const threshold = Number(firstValue(item, ["low_stock_threshold", "threshold"], 10));
  if (qty <= 0) return "Out of Stock";
  if (qty <= threshold) return "Low Stock";
  return "In Stock";
}

function itemType(item) {
  const raw = normalize(firstValue(item, ["item_type", "type"], ""));
  if (raw === "for_rent" || raw === "rent") return "For Rent";
  if (raw === "for_sale" || raw === "sale") return "For Sale";
  if (raw === "event_addon" || raw === "addon") return "Event Add-on";
  return firstValue(item, ["item_type", "type"], "Item");
}

const MONTH_SHORT_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG_LABELS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COLLECTED_STATUSES = new Set(["paid", "partial", "success", "completed"]);
const EXCLUDED_COLLECTION_STATUSES = new Set(["pending", "unpaid", "failed", "cancelled", "canceled", "awaiting_payment", "refunded"]);
const COLLECTION_CATEGORY_OPTIONS = ["Booking / Rental Payments", "Sales Orders / Shop Item Orders", "Sales Orders", "Shop Products", "Packages", "Services", "Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Bookings", "Others"];

function isCollectedRecord(record) {
  const status = normalize(firstValue(record, ["status"]));
  const paymentStatus = normalize(firstValue(record, ["payment_status"]));
  if (EXCLUDED_COLLECTION_STATUSES.has(status) || EXCLUDED_COLLECTION_STATUSES.has(paymentStatus)) return false;
  return COLLECTED_STATUSES.has(status) || COLLECTED_STATUSES.has(paymentStatus);
}

function collectionAmount(record, keys = ["collected_amount", "paid_amount_display", "amount", "amount_paid"]) {
  for (const key of keys) {
    const value = Number(record?.[key] || 0);
    if (value) return value;
  }
  return 0;
}

function getTransactionDate(record) {
  return toDate(firstValue(record, ["paid_at", "transaction_date", "created_at", "date"]));
}

function normalizeTransactionDateRangeInput(value) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  return raw
    .replace(/^(\d{4}-\d{2}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4})\s*(?:to|[-–])\s*(\d{4})$/i, "$1 - $2")
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ");
}

function parseTransactionDateFilter(value) {
  const raw = normalizeTransactionDateRangeInput(value);
  const now = new Date();
  if (!raw) {
    const start = new Date(now.getFullYear(), 0, 1);
    const end = endOfMonth(now.getFullYear(), now.getMonth());
    end.setHours(23, 59, 59, 999);
    return {
      mode: "default",
      start,
      end,
      label: "This Month's Collections",
      subtitle: `Collected in ${MONTH_LONG_LABELS[now.getMonth()]} ${now.getFullYear()}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[now.getMonth()]} ${now.getFullYear()}`,
      titleYear: now.getFullYear(),
    };
  }

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const startRaw = parts[0];
  const endRaw = parts[1] || parts[0];
  const start = parseFlexibleDate(startRaw, false);
  const end = parseFlexibleDate(endRaw, true);
  if (!start || !end) return parseTransactionDateFilter("");
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);

  const isRange = parts.length > 1;
  const isYear = !isRange && /^\d{4}$/.test(startRaw);
  const isMonth = !isRange && /^\d{4}-\d{2}$/.test(startRaw);
  const isExactDate = !isRange && /^\d{4}-\d{2}-\d{2}$/.test(startRaw);
  const sameYear = start.getFullYear() === end.getFullYear();
  const monthRange = isRange && /^\d{4}-\d{2}$/.test(startRaw) && /^\d{4}-\d{2}$/.test(endRaw);

  if (isYear) {
    const year = start.getFullYear();
    const currentYearEnd = year === now.getFullYear() ? now.getMonth() : 11;
    const cappedEnd = endOfMonth(year, currentYearEnd);
    cappedEnd.setHours(23, 59, 59, 999);
    return {
      mode: "year",
      start,
      end: cappedEnd,
      label: "Selected Year Collections",
      subtitle: `Collected in ${year}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[currentYearEnd]} ${year}`,
      titleYear: year,
    };
  }

  if (isMonth) {
    return {
      mode: "month",
      start,
      end,
      label: "Selected Month Collections",
      subtitle: `Collected in ${MONTH_LONG_LABELS[start.getMonth()]} ${start.getFullYear()}`,
      rangeLabel: `${MONTH_LONG_LABELS[start.getMonth()]} ${start.getFullYear()}`,
      titleYear: start.getFullYear(),
    };
  }

  if (isExactDate) {
    const fullDate = start.toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" });
    return {
      mode: "date",
      start,
      end,
      label: "Selected Period Collections",
      subtitle: `Collected on ${fullDate}`,
      rangeLabel: fullDate,
      titleYear: start.getFullYear(),
    };
  }

  const subtitleStart = start.toLocaleDateString("en-PH", { month: "short", day: monthRange ? undefined : "numeric", year: "numeric" });
  const subtitleEnd = end.toLocaleDateString("en-PH", { month: "short", day: monthRange ? undefined : "numeric", year: "numeric" });
  return {
    mode: "range",
    start,
    end,
    label: "Selected Period Collections",
    subtitle: `Collected from ${subtitleStart} to ${subtitleEnd}`,
    rangeLabel: sameYear
      ? `${MONTH_SHORT_LABELS[start.getMonth()]}-${MONTH_SHORT_LABELS[end.getMonth()]} ${start.getFullYear()}`
      : `${MONTH_SHORT_LABELS[start.getMonth()]} ${start.getFullYear()}-${MONTH_SHORT_LABELS[end.getMonth()]} ${end.getFullYear()}`,
    titleYear: sameYear ? start.getFullYear() : `${start.getFullYear()}-${end.getFullYear()}`,
  };
}

function transactionFilterState() {
  return {
    date: parseTransactionDateFilter($("#txnDateFilter")?.value || ""),
    query: $("#txnSearch")?.value || "",
    type: $("#txnTypeFilter")?.value || "",
    source: $("#txnSourceFilter")?.value || "",
    status: $("#txnStatusFilter")?.value || "",
    tab: appState.activeTransactionTab || "all",
  };
}

function transactionMatchesFilters(txn, filters) {
  const txnDate = getTransactionDate(txn);

  if (!txnDate || txnDate < filters.date.start || txnDate > filters.date.end) return false;

  const isSales = normalize(firstValue(txn, ["source_type", "source"], "")) === "sales_order" || Boolean(firstValue(txn, ["sales_order_id"], ""));
  const hasBalance = Number(firstValue(txn, ["balance_after", "balance"], 0)) > 0 || isPartialTransaction(txn) || ["partial", "unpaid"].includes(normalize(firstValue(txn, ["status", "payment_status"], "")));
  if (filters.tab === "booking" && isSales) return false;
  if (filters.tab === "sales" && !isSales) return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  if (!filterValueMatches(firstValue(txn, ["payment_type", "type"]), filters.type)) return false;

  if (
    filters.source &&
    !filterValueMatches(firstValue(txn, ["source_label", "category_label", "source_category", "source_type", "source"]), filters.source)
  ) {
    return false;
  }

  if (
    filters.status &&
    !filterValueMatches(firstValue(txn, ["status", "transaction_payment_status", "payment_status"]), filters.status)
  ) {
    return false;
  }

  return textMatches(txn, filters.query, [
    "receipt_no",
    "receipt_number",
    "transaction_id",
    "reference_code",
    "booking_code",
    "sales_order_code",
    "order_code",
    "customer_name",
    "customer",
    "payment_type",
    "type",
    "payment_method",
    "method",
    "source",
    "source_type",
    "source_label",
    "category_label",
    "source_category",
    "status",
    "transaction_payment_status",
    "payment_status",
    "package_name"
  ]);
}

function salesOrderMatchesFilters(order, filters) {
  const orderDate = toDate(firstValue(order, ["paid_at", "created_at", "date", "pickup_date"]));

  if (!orderDate || orderDate < filters.date.start || orderDate > filters.date.end) return false;

  const hasBalance = Number(firstValue(order, ["balance", "balance_after"], 0)) > 0 || ["partial", "unpaid"].includes(normalize(firstValue(order, ["payment_status", "status"], "")));
  if (filters.tab === "booking") return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  if (filters.type && !filterValueMatches("sales_order", filters.type)) return false;

  if (filters.source && !["Sales Orders", "Sales Orders / Items Sold", "Sales Orders / Shop Item Orders", "Shop Products"].some(value => filterValueMatches(value, filters.source))) return false;

  if (
    filters.status &&
    !filterValueMatches(firstValue(order, ["status", "payment_status"]), filters.status) &&
    !filterValueMatches(firstValue(order, ["payment_status", "status"]), filters.status)
  ) {
    return false;
  }

  return textMatches(order, filters.query, [
    "order_code",
    "sales_order_code",
    "reference_code",
    "receipt_code",
    "booking_code",
    "customer_name",
    "items_text",
    "payment_method",
    "source",
    "category",
    "status",
    "payment_status",
    "fulfillment_method"
  ]);
}

function buildMonthBuckets(filters) {
  const buckets = [];
  const cursor = new Date(filters.date.start.getFullYear(), filters.date.start.getMonth(), 1);
  const end = new Date(filters.date.end.getFullYear(), filters.date.end.getMonth(), 1);
  while (cursor <= end) {
    buckets.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth(),
      label: filters.date.mode === "month" ? `${MONTH_SHORT_LABELS[cursor.getMonth()]} ${cursor.getFullYear()}` : MONTH_SHORT_LABELS[cursor.getMonth()],
      total: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  if (filters.date.mode === "date") {
    return [{
      year: filters.date.start.getFullYear(),
      month: filters.date.start.getMonth(),
      label: filters.date.start.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
      total: 0,
    }];
  }
  return buckets;
}

function backendTransactionSummary() {
  const summary = appState.data.monthlyCollections;
  if (!summary || !summary.kpis || !Array.isArray(summary.monthly_collections)) return null;
  const context = summary.filter_context || {};
  const kpis = summary.kpis || {};
  return {
    titleYear: String(context.chart_title || "").replace(/^Collections by Month\s*/i, "").replace(/[()]/g, "") || new Date().getFullYear(),
    chartTitle: context.chart_title || "",
    label: context.collection_label || "This Month's Collections",
    subtitle: context.collection_subtitle || "",
    rangeLabel: context.chart_range_label || context.label || "",
    labels: summary.monthly_collections.map((row) => firstValue(row, ["label", "month"], "")),
    totals: summary.monthly_collections.map((row) => Number(firstValue(row, ["total"], 0))),
    total: Number(kpis.selected_period_collections || 0),
    kpiTotal: Number(kpis.current_month_collections ?? kpis.selected_period_collections ?? 0),
    totalTransactions: Number(kpis.total_transactions || 0),
    partialPayments: Number(kpis.partial_payments || 0),
    fullPayments: Number(kpis.full_payments || 0),
    categoryDistribution: asArray(summary.category_distribution),
    categoryOptions: asArray(summary.category_options || summary.category_distribution).map((row) => firstValue(row, ["label"], row)).filter(Boolean),
  };
}

function emptyTransactionSummary(filters) {
  const buckets = buildMonthBuckets(filters);
  return {
    titleYear: filters.date.titleYear,
    chartTitle: "",
    label: filters.date.label || "Selected Period Collections",
    subtitle: filters.date.subtitle || "",
    rangeLabel: filters.date.rangeLabel || "Loading range",
    labels: buckets.map((bucket) => bucket.label),
    totals: buckets.map(() => 0),
    total: 0,
    kpiTotal: 0,
    totalTransactions: 0,
    packageBookingSales: 0,
    shopItemSales: 0,
    remainingBalances: 0,
    partialPayments: 0,
    fullPayments: 0,
    categoryDistribution: [],
    categoryOptions: [],
  };
}

function salesOrderCollectionAmount(order) {
  return Number(firstValue(order, ["total_amount", "total", "amount"], 0)) || 0;
}

function getSalesOrderDate(order) {
  return toDate(firstValue(order, ["paid_at", "created_at", "date", "pickup_date"]));
}

function isPartialTransaction(txn) {
  const paymentType = normalize(firstValue(txn, ["payment_type", "type"]));
  const status = normalize(firstValue(txn, ["status"]));
  const paymentStatus = normalize(firstValue(txn, ["payment_status", "transaction_payment_status"]));

  return (
    paymentType === "partial_payment" ||
    paymentType === "partial" ||
    status === "partial" ||
    paymentStatus === "partial"
  );
}

function isSalesOrderCollected(order) {
  const status = normalize(firstValue(order, ["status"]));
  const paymentStatus = normalize(firstValue(order, ["payment_status"]));

  if (["cancelled", "canceled", "failed", "refunded", "awaiting_payment"].includes(status)) return false;
  if (["cancelled", "canceled", "failed", "refunded", "unpaid", "pending"].includes(paymentStatus)) return false;

  return paymentStatus === "paid" || status === "completed";
}

function buildFilteredTransactionSummary(filteredTxns, filteredOrders, filters) {
  const buckets = buildMonthBuckets(filters);
  const bucketTotals = new Map();

  buckets.forEach((bucket) => {
    bucketTotals.set(`${bucket.year}-${bucket.month + 1}`, 0);
  });

  const categoryTotals = new Map();
  let totalCollections = 0;
  let partialPayments = 0;
  let fullPayments = 0;
  let totalTransactions = 0;
  let packageBookingSales = 0;
  let shopItemSales = 0;
  let remainingBalances = 0;

  filteredTxns.forEach((txn) => {
    if (!isCollectedRecord(txn)) return;

    const date = getTransactionDate(txn);
    if (!date) return;

    const amount = collectionAmount(txn);
    if (!amount) return;

    const key = `${date.getFullYear()}-${date.getMonth() + 1}`;
    bucketTotals.set(key, Number(bucketTotals.get(key) || 0) + amount);

    const category = firstValue(txn, ["category_label", "source_category", "source"], "Others");
    categoryTotals.set(category, Number(categoryTotals.get(category) || 0) + amount);

    totalCollections += amount;
    totalTransactions += 1;
    remainingBalances += Number(firstValue(txn, ["balance_after", "balance"], 0));

    if (isPartialTransaction(txn)) {
      partialPayments += 1;
    } else {
      fullPayments += 1;
    }

    if (normalize(firstValue(txn, ["source_type", "source"], "")) === "sales_order" || firstValue(txn, ["sales_order_id"], "")) {
      shopItemSales += amount;
    } else {
      packageBookingSales += amount;
    }
  });

  filteredOrders.forEach((order) => {
    if (!isSalesOrderCollected(order)) return;

    const date = getSalesOrderDate(order);
    if (!date) return;

    const amount = salesOrderCollectionAmount(order);
    if (!amount) return;

    const key = `${date.getFullYear()}-${date.getMonth() + 1}`;
    bucketTotals.set(key, Number(bucketTotals.get(key) || 0) + amount);

    categoryTotals.set("Sales Orders", Number(categoryTotals.get("Sales Orders") || 0) + amount);

    totalCollections += amount;
    shopItemSales += amount;
    totalTransactions += 1;
    fullPayments += 1;
  });

  return {
    labels: buckets.map((bucket) => bucket.label),
    totals: buckets.map((bucket) => Number(bucketTotals.get(`${bucket.year}-${bucket.month + 1}`) || 0)),
    categoryDistribution: Array.from(categoryTotals.entries()).map(([label, total]) => ({
      label,
      total
    })),
    totalTransactions,
    kpiTotal: totalCollections,
    packageBookingSales,
    shopItemSales,
    remainingBalances,
    partialPayments,
    fullPayments,
    chartTitle: filters.date.titleYear
      ? `Collections by Month (${filters.date.titleYear})`
      : "Collections by Month",
    rangeLabel: filters.date.rangeLabel || "Selected period",
    label: filters.date.label || "Selected Period Collections",
    subtitle: filters.date.subtitle || "Collected payments"
  };
}

function renderTransactions() {
  updateTransactionTabs();
  const txns = appState.data.transactions;
  const orders = appState.data.salesOrders;
  const monthlySummary = backendTransactionSummary() || emptyTransactionSummary(transactionFilterState());

  const categoryOptions = Array.from(
    new Set([
      ...COLLECTION_CATEGORY_OPTIONS,
      ...monthlySummary.categoryOptions,
      "Sales Orders",
      "Shop Products"
    ])
  ).filter(Boolean);

  populateSelect(
    "txnTypeFilter",
    [
      ...txns.map((t) => firstValue(t, ["payment_type", "type"])),
      "sales_order"
    ],
    "All Types"
  );

  populateSelect("txnSourceFilter", categoryOptions, "All Sources / Categories");

  populateSelect(
    "txnStatusFilter",
    [
      ...txns.map((t) => firstValue(t, ["status", "transaction_payment_status", "payment_status"])),
      ...orders.map((o) => firstValue(o, ["status", "payment_status"]))
    ],
    "All Statuses"
  );

  const filters = transactionFilterState();
  const filtered = txns.filter((t) => transactionMatchesFilters(t, filters));
  const filteredOrders = orders.filter((o) => salesOrderMatchesFilters(o, filters));
  const visualSummary = buildFilteredTransactionSummary(filtered, filteredOrders, filters);
  const activeTab = filters.tab || "all";
  const receiptsCard = $("#transactionsReceiptsCard");
  const salesCard = $("#transactionsSalesCard");
  const salesNote = $("#salesOrdersCardNote");

  const hasActiveFilter = Boolean(
    filters.type ||
    filters.source ||
    filters.status ||
    filters.query ||
    filters.tab !== "all" ||
    $("#txnDateFilter")?.value
  );

  setText("txnTotal", formatPeso(visualSummary.kpiTotal));
  setText("txnTotalSub", hasActiveFilter ? "Matching selected filters" : `${formatCount(visualSummary.totalTransactions)} collection records`);

  setText("txnCollectionsLabel", "Package/Booking Sales");
  setText("txnMonthly", formatPeso(visualSummary.packageBookingSales));
  setText("txnMonthlySub", "Package / booking payments");

  setText("txnPartial", formatPeso(visualSummary.shopItemSales));
  setText("txnPartialSub", "Sales orders / shop products sold");

  setText("txnFull", formatCount(visualSummary.partialPayments));
  setText("txnFullSub", hasActiveFilter ? "Matching selected filters" : "Partial payment records");
  setText("txnBalances", formatPeso(visualSummary.remainingBalances));
  setText("txnBalancesSub", "Remaining balances");

  if (receiptsCard) {
    receiptsCard.hidden = false;
    receiptsCard.classList.toggle("is-secondary", activeTab === "sales");
  }

  if (salesCard) {
    salesCard.hidden = activeTab === "booking";
    salesCard.classList.toggle("is-secondary", activeTab === "all" || activeTab === "balances");
  }

  if (salesNote) {
    const salesNoteByTab = {
      all: "Sold item records remain under Transactions.",
      sales: "Sold item records are shown here, with related sales receipts filtered separately above.",
      balances: "Only sales orders with partial or unpaid balances are shown here."
    };
    salesNote.textContent = salesNoteByTab[activeTab] || salesNoteByTab.all;
  }

  const body = $("#transactionsBody");
  if (body) {
    body.innerHTML = filtered.length
      ? filtered.map((t) => {
          const id = firstValue(t, ["id", "transaction_id", "booking_id"], "");

          return `<tr>
            <td class="code">${esc(firstValue(t, ["receipt_no", "receipt_number", "transaction_id"], "—"))}</td>
            <td>${esc(firstValue(t, ["booking_code"], "—"))}</td>
            <td>${esc(firstValue(t, ["customer_name", "customer"], "—"))}</td>
            <td>${esc(firstValue(t, ["payment_type", "type"], "—"))}</td>
            <td>${formatPeso(collectionAmount(t))}</td>
            <td>${formatPeso(firstValue(t, ["balance_after", "balance"], 0))}</td>
            <td>${esc(firstValue(t, ["payment_method", "method"], "Unspecified"))}</td>
            <td>${esc(firstValue(t, ["source_label", "category_label", "source_category", "source_type", "source"], "Others"))}</td>
            <td>${badge(firstValue(t, ["status", "transaction_payment_status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn" type="button" data-view-receipt="${esc(id)}">View</button>
                <button class="table-link-btn" type="button" data-print-receipt="${esc(id)}">Print</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(10, "receipts", hasActiveFilter ? "filtered" : "empty");
  }

  const orderBody = $("#salesOrdersBody");
  if (orderBody) {
    orderBody.innerHTML = filteredOrders.length
      ? filteredOrders.map((o) => {
          const id = firstValue(o, ["id", "order_id", "sales_order_id"], "");

          return `<tr>
            <td class="code">${esc(firstValue(o, ["order_code", "order_no", "sales_order_no", "code", "id"], "—"))}</td>
            <td>${esc(firstValue(o, ["customer_name", "customer"], "—"))}</td>
            <td>${esc(firstValue(o, ["items_text", "items", "item_names", "product_names", "summary"], "—"))}</td>
            <td>${esc(firstValue(o, ["item_count", "quantity", "qty", "total_qty"], "—"))}</td>
            <td>${formatPeso(firstValue(o, ["total_amount", "total", "amount"], 0))}</td>
            <td>${esc(firstValue(o, ["payment_method", "method"], "Unspecified"))}</td>
            <td>${badge(firstValue(o, ["status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn" type="button" data-view-sales-order="${esc(id)}">View</button>
                <button class="table-link-btn" type="button" data-print-sales-order="${esc(id)}">Print</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(8, "orders", hasActiveFilter ? "filtered" : "empty");
  }

renderTransactionCharts(visualSummary);
}

function renderTransactionCharts(summary) {
  const monthlySummary = summary || backendTransactionSummary() || emptyTransactionSummary(transactionFilterState());

  setText(
    "transactionsMonthlyTitle",
    monthlySummary.chartTitle || `Collections by Month (${monthlySummary.titleYear || ""})`
  );

  setText("transactionsMonthlyRange", monthlySummary.rangeLabel || "Selected period");

  createBarChart(
    "transactionsMonthlyChart",
    monthlySummary.labels || [],
    monthlySummary.totals || [],
    { minYAxisWidth: 110 }
  );

  const labels = (monthlySummary.categoryDistribution || []).map((row) => firstValue(row, ["label"], "Others"));
  const values = (monthlySummary.categoryDistribution || []).map((row) => Number(firstValue(row, ["total"], 0)));

  createDoughnutChart("transactionsMethodChart", labels, values, "transactionsMethodLegend", formatPeso);

  if (!labels.length) {
    const legend = $("#transactionsMethodLegend");
    if (legend) {
      legend.innerHTML = `<p class="muted-text">No collection category data for the selected filters.</p>`;
    }
  }
}

function renderCustomers() {
  const customers = appState.data.customers;
  populateSelect("customerTypeFilter", customers.map((c) => firstValue(c, ["customer_type", "type"])), "All Types");
  populateSelect("customerStatusFilter", customers.map((c) => firstValue(c, ["status"])), "All Statuses");
  populateSelect("customerEventFilter", customers.map((c) => firstValue(c, ["preferred_event_type", "event_type"])), "All Preferences");

  setText("customerTotal", formatCount(customers.length));
  setText("customerActive", formatCount(customers.filter((c) => Number(firstValue(c, ["bookings", "total_bookings"], 0)) > 0).length));
  setText("customerReturning", formatCount(customers.filter((c) => Number(firstValue(c, ["bookings", "total_bookings"], 0)) > 1).length));
  setText("customerUpcoming", formatCount(customers.filter((c) => firstValue(c, ["upcoming_event", "next_event_date"], "")).length));

  const query = $("#customerSearch")?.value || "";
  const typeFilter = $("#customerTypeFilter")?.value || "";
  const statusFilter = $("#customerStatusFilter")?.value || "";
  const activityFilter = $("#customerActivityFilter")?.value || "";
  const eventFilter = $("#customerEventFilter")?.value || "";
  const filtered = customers.filter((c) => {
    const totalBookings = Number(firstValue(c, ["bookings", "total_bookings"], 0));
    if (!filterValueMatches(firstValue(c, ["customer_type", "type"]), typeFilter)) return false;
    if (!filterValueMatches(firstValue(c, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(c, ["preferred_event_type", "event_type"]), eventFilter)) return false;
    if (activityFilter === "active" && totalBookings <= 0) return false;
    if (activityFilter === "none" && totalBookings > 0) return false;
    if (activityFilter === "returning" && totalBookings <= 1) return false;
    return textMatches(c, query, ["name", "full_name", "customer_name", "email", "email_address", "phone", "contact_number", "mobile_number", "customer_code", "address"]);
  });

  const body = $("#customersBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((c) => {
    const id = firstValue(c, ["id", "customer_id", "user_id"], "");
    const name = firstValue(c, ["name", "full_name", "customer_name"], "Customer");
    return `<tr class="customer-row" data-customer-id="${esc(id)}">
      <td><div class="item-cell"><span class="avatar small">${esc(String(name).charAt(0).toUpperCase())}</span><div><strong>${esc(name)}</strong><small>${esc(firstValue(c, ["customer_type", "type"], "Customer"))}</small></div></div></td>
      <td>${esc(firstValue(c, ["phone", "contact_number", "mobile_number"], "—"))}</td>
      <td>${esc(firstValue(c, ["email", "email_address"], "—"))}</td>
      <td>${formatCount(firstValue(c, ["total_bookings", "bookings"], 0))}</td>
      <td>${formatPeso(firstValue(c, ["total_spent", "spent"], 0))}</td>
      <td>${esc(formatDate(firstValue(c, ["last_booking_date", "last_booking"], "")))}</td>
      <td>${esc(formatDate(firstValue(c, ["upcoming_event_date", "upcoming_event", "next_event_date"], "")))}</td>
      <td>${badge(firstValue(c, ["status"], Number(firstValue(c, ["total_bookings", "bookings"], 0)) > 0 ? "Active" : "New"))}</td>
    </tr>`;
  }).join("") : emptyRow(8, "customers", customers.length ? "filtered" : "empty");
}

function setupCustomerDrawer() {
  const drawer = $("#customerDrawer");
  $("#customersBody")?.addEventListener("click", async (event) => {
    const row = event.target.closest(".customer-row");
    if (!row) return;
    await openCustomerDrawer(row.dataset.customerId);
  });
  $("#customerDrawerClose")?.addEventListener("click", closeCustomerDrawer);
  $("#drawerCloseBottom")?.addEventListener("click", closeCustomerDrawer);
  drawer?.addEventListener("click", (event) => { if (event.target === drawer) closeCustomerDrawer(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeCustomerDrawer(); });
}

async function openCustomerDrawer(customerId) {
  const drawer = $("#customerDrawer");
  const customer = appState.data.customers.find((c) => String(firstValue(c, ["id", "customer_id", "user_id"])) === String(customerId)) || {};
  const name = firstValue(customer, ["name", "full_name", "customer_name"], "Customer");
  setText("drawerAvatar", String(name).charAt(0).toUpperCase());
  setText("drawerName", name);
  setText("drawerPhone", firstValue(customer, ["phone", "contact_number", "mobile_number"], "—"));
  setText("drawerEmail", firstValue(customer, ["email", "email_address"], "—"));
  setText("drawerAddress", firstValue(customer, ["address", "location"], "—"));
  setText("drawerBookings", formatCount(firstValue(customer, ["total_bookings", "bookings"], 0)));
  setText("drawerSpent", formatPeso(firstValue(customer, ["total_spent", "spent"], 0)));
  setText("drawerFirst", formatDate(firstValue(customer, ["first_booking", "first_booking_date", "created_at"], "")));
  setText("drawerLast", formatDate(firstValue(customer, ["last_booking_date", "last_booking"], "")));
  setText("drawerUpcoming", formatDate(firstValue(customer, ["upcoming_event_date", "upcoming_event", "next_event_date"], "")));
  setText("drawerNotes", firstValue(customer, ["notes", "remarks"], "—"));
  $("#drawerHistory").innerHTML = `<p class="muted-text">Loading booking history...</p>`;
  $("#drawerSalesHistory").innerHTML = `<p class="muted-text">Loading sales order history...</p>`;
  drawer?.classList.add("is-open");
  drawer?.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();

  const [bookings, orders] = await Promise.all([
    fetchFirstAvailable([API.customerBookings(customerId)], []),
    fetchFirstAvailable([API.customerSalesOrders(customerId)], []),
  ]);
  renderCustomerHistory(asArray(bookings), asArray(orders));
}

function renderCustomerHistory(bookings, orders) {
  const bookingBox = $("#drawerHistory");
  if (bookingBox) bookingBox.innerHTML = bookings.length ? bookings.map((b) => `<article><div><strong class="code">${esc(getBookingCode(b))}</strong><span>${esc(firstValue(b, ["event_type", "type"], "Event"))} - ${esc(firstValue(b, ["package_name"], "—"))}</span></div><div><small>${esc(formatDate(firstValue(b, ["event_date", "date"])))}</small><strong>${formatPeso(getBookingAmount(b))}</strong>${badge(firstValue(b, ["status", "booking_status"], "—"))}</div></article>`).join("") : `<p class="muted-text">No booking history available.</p>`;

  const orderBox = $("#drawerSalesHistory");
  if (orderBox) orderBox.innerHTML = orders.length ? orders.map((o) => `<article><div><strong class="code">${esc(firstValue(o, ["order_no", "sales_order_no", "id"], "—"))}</strong><span>${esc(firstValue(o, ["items", "item_names", "summary"], "Sales Order"))}</span></div><div><small>${esc(formatDate(firstValue(o, ["created_at", "date"])))}</small><strong>${formatPeso(firstValue(o, ["total_amount", "total", "amount"], 0))}</strong>${badge(firstValue(o, ["status", "payment_status"], "—"))}</div></article>`).join("") : `<p class="muted-text">No sales order history available.</p>`;
}

function closeCustomerDrawer() {
  const drawer = $("#customerDrawer");
  drawer?.classList.remove("is-open");
  drawer?.setAttribute("aria-hidden", "true");
  syncAdminModalScrollLock();
}

function setupBookingReviewModal() {
  const modal = $("#bookingReviewModal");

  document.addEventListener("click", (event) => {
    const view = event.target.closest("[data-open-booking]");
    if (view) {
      openBookingReviewModal(view.dataset.openBooking, "view");
      return;
    }

    const review = event.target.closest("[data-review-cancellation]");
    if (review) {
      openBookingReviewModal(review.dataset.reviewCancellation, "review");
    }
  });

  modal?.addEventListener("click", (event) => {
    if (event.target === modal) closeBookingReviewModal();
    if (event.target.closest("#bookingReviewClose, #bookingReviewCloseBottom")) closeBookingReviewModal();
    if (event.target.closest("#acceptCancellationBtn")) submitCancellationDecision("approve");
    if (event.target.closest("#rejectCancellationBtn")) submitCancellationDecision("reject");
  });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeBookingReviewModal(); });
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

function renderAiPackagePerformance(
  packages = []
) {
  const box =
    document.getElementById(
      "aiPackagePerformanceList"
    );

  if (!box) {
    return;
  }

  const rows = asArray(packages)
    .filter(
      item =>
        item &&
        typeof item === "object"
    )
    .slice(0, 5);

  if (!rows.length) {
    box.innerHTML = `
      <div class="ai-performance-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          inventory_2
        </span>

        <div>
          <strong>
            No package-performance data
          </strong>

          <p>
            No eligible package bookings
            are available for this ranking.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML = rows
    .map((item, index) => {
      const bookingCount =
        Number(
          firstValue(
            item,
            [
              "booking_count",
              "total_orders"
            ],
            0
          )
        );

      const revenue =
        Number(
          firstValue(
            item,
            [
              "attributed_revenue",
              "total_sales"
            ],
            0
          )
        );

      const averageRevenue =
        Number(
          firstValue(
            item,
            [
              "average_revenue_per_booking"
            ],
            bookingCount > 0
              ? revenue / bookingCount
              : 0
          )
        );

      return `
        <article
          class="ai-performance-item"
        >
          <span
            class="ai-performance-rank"
          >
            ${index + 1}
          </span>

          <div
            class="ai-performance-copy"
          >
            <strong>
              ${esc(
                firstValue(
                  item,
                  [
                    "package_name",
                    "name"
                  ],
                  "Unnamed Package"
                )
              )}
            </strong>

            <span>
              Ranked by eligible booking count
            </span>
          </div>

          <div
            class="ai-performance-metrics"
          >
            <div>
              <span>Bookings</span>

              <strong>
                ${formatCount(
                  bookingCount
                )}
              </strong>
            </div>

            <div>
              <span>
                Collected Revenue
              </span>

              <strong>
                ${formatPeso(revenue)}
              </strong>
            </div>

            <div>
              <span>
                Average / Booking
              </span>

              <strong>
                ${formatPeso(
                  averageRevenue
                )}
              </strong>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderAiShopProductPerformance(
  products = []
) {
  const box =
    document.getElementById(
      "aiShopProductPerformanceList"
    );

  if (!box) {
    return;
  }

  const rows = asArray(products)
    .filter(
      item =>
        item &&
        typeof item === "object" &&
        normalize(
          firstValue(
            item,
            ["type"],
            "sales_item"
          )
        ) !== "package"
    )
    .slice(0, 5);

  if (!rows.length) {
    box.innerHTML = `
      <div class="ai-performance-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          storefront
        </span>

        <div>
          <strong>
            No shop-product sales data
          </strong>

          <p>
            No paid product orders are
            available for this ranking.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML = rows
    .map((item, index) => {
      const unitsSold =
        Number(
          firstValue(
            item,
            [
              "units_sold",
              "total_orders"
            ],
            0
          )
        );

      const orderCount =
        Number(
          firstValue(
            item,
            ["order_count"],
            0
          )
        );

      const revenue =
        Number(
          firstValue(
            item,
            [
              "sales_revenue",
              "total_sales"
            ],
            0
          )
        );

      return `
        <article
          class="ai-performance-item"
        >
          <span
            class="ai-performance-rank"
          >
            ${index + 1}
          </span>

          <div
            class="ai-performance-copy"
          >
            <strong>
              ${esc(
                firstValue(
                  item,
                  [
                    "item_name",
                    "name"
                  ],
                  "Unnamed Product"
                )
              )}
            </strong>

            <span>
              Ranked by paid units sold
            </span>
          </div>

          <div
            class="ai-performance-metrics"
          >
            <div>
              <span>Units Sold</span>

              <strong>
                ${formatCount(
                  unitsSold
                )}
              </strong>
            </div>

            <div>
              <span>Paid Orders</span>

              <strong>
                ${formatCount(
                  orderCount
                )}
              </strong>
            </div>

            <div>
              <span>Sales Revenue</span>

              <strong>
                ${formatPeso(revenue)}
              </strong>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function normalizeBusinessHealthStatusKey(
  value,
  score
) {
  const normalized =
    normalize(value)
      .replaceAll(" ", "_")
      .replaceAll("-", "_");

  if (
    [
      "excellent",
      "good",
      "needs_attention",
      "at_risk",
      "critical"
    ].includes(normalized)
  ) {
    return normalized;
  }

  const safeScore = Math.max(
    0,
    Math.min(
      100,
      Number(score || 0)
    )
  );

  if (safeScore >= 90) return "excellent";
  if (safeScore >= 75) return "good";
  if (safeScore >= 60) return "needs_attention";
  if (safeScore >= 40) return "at_risk";

  return "critical";
}

function businessHealthStatusLabel(key) {
  const labels = {
    excellent: "Excellent",
    good: "Good",
    needs_attention: "Needs attention",
    at_risk: "At risk",
    critical: "Critical"
  };

  return (
    labels[key] ||
    "Needs attention"
  );
}

function formatBusinessHealthPoints(
  value
) {
  const numeric =
    Number(value || 0);

  return Number.isInteger(numeric)
    ? formatCount(numeric)
    : numeric.toLocaleString(
        "en-PH",
        {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2
        }
      );
}

function renderBusinessHealth(
  data = {}
) {
  const card =
    document.getElementById(
      "aiBusinessHealthCard"
    );

  if (!card) {
    return;
  }

  const summary =
    data.summary &&
    typeof data.summary === "object"
      ? data.summary
      : {};

  const health =
    data.businessHealth &&
    typeof data.businessHealth === "object"
      ? data.businessHealth
      : {};

  const score = Math.max(
    0,
    Math.min(
      100,

      Math.round(
        Number(
          firstValue(
            health,
            ["score"],

            firstValue(
              summary,
              ["businessHealthScore"],
              0
            )
          ) || 0
        )
      )
    )
  );

  const statusKey =
    normalizeBusinessHealthStatusKey(
      firstValue(
        health,
        ["statusKey", "status_key"],

        firstValue(
          summary,
          ["businessHealthStatus"],
          ""
        )
      ),

      score
    );

  const statusLabel =
    String(
      firstValue(
        health,
        ["status"],

        businessHealthStatusLabel(
          statusKey
        )
      )
    ).trim();

  const summaryText =
    String(
      firstValue(
        health,
        ["summary"],

        "The detailed health breakdown is not available yet."
      )
    ).trim();

  const methodologyVersion =
    String(
      firstValue(
        health,
        [
          "methodologyVersion",
          "methodology_version"
        ],

        firstValue(
          data.settingsUsed || {},
          ["methodologyVersion"],
          "1.0"
        )
      )
    ).trim();

  const ring =
    document.getElementById(
      "aiBusinessHealthRing"
    );

  if (ring) {
    ring.style.setProperty(
      "--health-angle",
      `${score * 3.6}deg`
    );

    ring.setAttribute(
      "aria-label",

      `Business health score is ${score} out of 100, ${statusLabel}.`
    );
  }

  card.classList.remove(
    "is-loading",
    "is-excellent",
    "is-good",
    "is-needs-attention",
    "is-at-risk",
    "is-critical"
  );

  card.classList.add(
    `is-${statusKey.replaceAll(
      "_",
      "-"
    )}`
  );

  setText(
    "aiBusinessHealthScore",
    formatCount(score)
  );

  setText(
    "aiBusinessHealthStatus",
    statusLabel
  );

  setText(
    "aiBusinessHealthSummary",
    summaryText
  );

  setText(
    "aiBusinessHealthMethodology",
    `Methodology ${methodologyVersion}`
  );

  const componentBox =
    document.getElementById(
      "aiBusinessHealthComponents"
    );

  if (!componentBox) {
    return;
  }

  const components =
    asArray(health.components)
      .filter(
        component =>
          component &&
          typeof component === "object"
      );

  if (!components.length) {
    componentBox.innerHTML = `
      <div class="ai-health-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          monitoring
        </span>

        <div>
          <strong>
            Breakdown is not available
          </strong>

          <p>
            The summary score is available,
            but component details were not
            returned.
          </p>
        </div>
      </div>
    `;

    return;
  }

  componentBox.innerHTML =
    components
      .map(component => {
        const componentScore =
          Math.max(
            0,
            Number(
              component.score || 0
            )
          );

        const maximum =
          Math.max(
            0,
            Number(
              component.maximum || 0
            )
          );

        const percent =
          maximum > 0
            ? Math.max(
                0,
                Math.min(
                  100,

                  componentScore /
                  maximum *
                  100
                )
              )
            : 0;

        const componentStatus =
          normalize(
            component.status ||
            "watch"
          );

        const deductions =
          asArray(
            component.deductions
          ).filter(
            deduction =>
              deduction &&
              typeof deduction ===
                "object"
          );

        const deductionsHtml =
          deductions.length
            ? `
              <ul
                class="ai-health-deductions"
              >
                ${deductions
                  .map(
                    deduction => `
                      <li>
                        <span>
                          ${esc(
                            deduction.message ||
                            "Verified deduction"
                          )}
                        </span>

                        <strong>
                          −${esc(
                            formatBusinessHealthPoints(
                              deduction.points
                            )
                          )}
                        </strong>
                      </li>
                    `
                  )
                  .join("")}
              </ul>
            `
            : `
              <p
                class="ai-health-no-deduction"
              >
                No deduction identified.
              </p>
            `;

        return `
          <article
            class="ai-health-component is-${esc(
              componentStatus
            )}"
          >
            <div
              class="ai-health-component-head"
            >
              <div>
                <strong>
                  ${esc(
                    component.label ||
                    "Health Component"
                  )}
                </strong>

                <span>
                  ${esc(
                    componentStatus
                      .replaceAll(
                        "_",
                        " "
                      )
                  )}
                </span>
              </div>

              <strong
                class="ai-health-component-score"
              >
                ${esc(
                  formatBusinessHealthPoints(
                    componentScore
                  )
                )}

                <small>
                  /${esc(
                    formatBusinessHealthPoints(
                      maximum
                    )
                  )}
                </small>
              </strong>
            </div>

            <div
              class="ai-health-progress"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="${esc(maximum)}"
              aria-valuenow="${esc(
                componentScore
              )}"
            >
              <span
                style="width: ${percent.toFixed(
                  2
                )}%"
              ></span>
            </div>

            ${deductionsHtml}
          </article>
        `;
      })
      .join("");
}

function normalizeForecastConfidence(
  value
) {
  const normalized =
    normalize(value)
      .replaceAll(" ", "_")
      .replaceAll("-", "_");

  if (
    [
      "good",
      "high",
      "strong"
    ].includes(normalized)
  ) {
    return "good";
  }

  if (
    [
      "moderate",
      "fair"
    ].includes(normalized)
  ) {
    return "moderate";
  }

  if (
    [
      "insufficient",
      "unavailable",
      "none"
    ].includes(normalized)
  ) {
    return "insufficient";
  }

  return "limited";
}

function renderForecastQualityItem({
  targetId,
  title,
  forecast,
  maeFormatter
}) {
  const box =
    document.getElementById(
      targetId
    );

  if (!box) {
    return;
  }

  const safeForecast =
    forecast &&
    typeof forecast === "object"
      ? forecast
      : {};

  const quality =
    safeForecast.modelQuality &&
    typeof safeForecast.modelQuality ===
      "object"
      ? safeForecast.modelQuality
      : {};

  const confidence =
    normalizeForecastConfidence(
      safeForecast.confidence
    );

  const confidenceLabel =
    String(
      safeForecast.confidenceLabel ||
      "Limited forecast information"
    ).trim();

  const historyMonths =
    Number(
      safeForecast
        .historicalMonthsUsed ||
      0
    );

  const fitScore =
    quality.fitScore === null ||
    quality.fitScore === undefined
      ? null
      : Number(
          quality.fitScore
        );

  const meanAbsoluteError =
    quality.meanAbsoluteError ===
      null ||
    quality.meanAbsoluteError ===
      undefined
      ? null
      : Number(
          quality.meanAbsoluteError
        );

  const model =
    String(
      safeForecast.model ||
      safeForecast.method ||
      "Forecast model unavailable"
    ).trim();

  const note =
    String(
      safeForecast.note ||
      "Forecasts are estimates based on completed historical data."
    ).trim();

  box.className =
    `ai-forecast-quality-item ` +
    `is-${confidence}`;

  box.innerHTML = `
    <div
      class="ai-forecast-quality-head"
    >
      <div>
        <span>
          ${esc(title)}
        </span>

        <strong>
          ${esc(model)}
        </strong>
      </div>

      <span
        class="ai-forecast-confidence"
      >
        ${esc(confidenceLabel)}
      </span>
    </div>

    <div
      class="ai-forecast-quality-metrics"
    >
      <div>
        <span>History Used</span>

        <strong>
          ${
            historyMonths > 0
              ? `${formatCount(
                  historyMonths
                )} months`
              : "Unavailable"
          }
        </strong>
      </div>

      <div>
        <span>Fit Score</span>

        <strong>
          ${
            Number.isFinite(fitScore)
              ? `${fitScore.toFixed(
                  0
                )}/100`
              : "Unavailable"
          }
        </strong>
      </div>

      <div>
        <span>
          Mean Absolute Error
        </span>

        <strong>
          ${
            Number.isFinite(
              meanAbsoluteError
            )
              ? esc(
                  maeFormatter(
                    meanAbsoluteError
                  )
                )
              : "Unavailable"
          }
        </strong>
      </div>
    </div>

    <p>
      ${esc(note)}
    </p>

    <small>
      Model quality describes historical
      fit. It does not guarantee future
      results.
    </small>
  `;
}

function renderForecastQuality(
  data = {}
) {
  const salesForecast =
    data.salesForecast ||
    data.revenueForecast ||
    {};

  const bookingForecast =
    data.bookingDemandForecast ||
    data.packageDemandForecast ||
    data.bookingForecast ||
    {};

  renderForecastQualityItem({
    targetId:
      "aiRevenueForecastQuality",

    title:
      "Revenue Forecast",

    forecast:
      salesForecast,

    maeFormatter:
      value =>
        formatPeso(value)
  });

  renderForecastQualityItem({
    targetId:
      "aiBookingForecastQuality",

    title:
      "Booking Forecast",

    forecast:
      bookingForecast,

    maeFormatter:
      value =>
        `${formatCount(
          value
        )} booking(s)`
  });
}

function renderInsights() {
  const data =
    appState.data.insights || {};

  const summary =
    data.summary || {};

  const salesForecast =
    data.salesForecast ||
    data.revenueForecast ||
    {};

  const demandForecast =
    data.bookingDemandForecast ||
    data.packageDemandForecast ||
    data.bookingForecast ||
    {};

  const points = asArray(
    salesForecast.points ||
    data.forecastPoints ||
    []
  );

  const demandPoints = asArray(
    demandForecast.points || []
  );

  const recommendations = asArray(
    data.aiRecommendations ||
    data.recommendations
  );

  const risks = asArray(
    data.risks ||
    data.alerts ||
    data.operationalAlerts
  );

  setText(
    "aiBookingForecast",
    formatCount(
      firstValue(
        demandPoints[0] || summary,
        [
          "forecast_bookings",
          "forecast",
          "bookings",
          "totalBookings",
          "projectedBookings"
        ],
        0
      )
    )
  );

  setText(
    "aiRevenueForecast",
    formatPeso(
      firstValue(
        points[0] || summary,
        [
          "forecast_revenue",
          "forecast",
          "revenue",
          "projectedRevenue",
          "paidRevenue"
        ],
        0
      )
    )
  );

  setText(
    "aiHighDemand",
    formatCount(
      asArray(
        data.serviceDemand ||
        data.highDemandServices ||
        data.demandByServiceCategory
      ).length
    )
  );

  setText(
    "aiRiskAlerts",
    formatCount(risks.length)
  );

  renderBusinessHealth(data);
  renderForecastQuality(data);

  renderForecastCone(data);
  renderDemandChart(data);

  renderAiPackagePerformance(
    data.topPackages
  );

  renderAiShopProductPerformance(
    data.topShopProducts ||
    data.bestSellingItems
  );

  renderStackList(
    "aiSummaryList",
    normalizeInsights(
      data.aiSummary ||
      data.summaryText ||
      data.observations ||
      []
    )
  );

  const generatedInsights =
    asArray(data.aiInsights)
      .map(insight => {
        const title = firstValue(
          insight,
          ["title", "type"],
          ""
        );

        const message = firstValue(
          insight,
          ["message", "text"],
          ""
        );

        if (title && message) {
          return `${title}: ${message}`;
        }

        return message || title;
      })
      .filter(Boolean);

  renderStackList(
    "aiGeneratedInsightsList",
    generatedInsights
  );

  renderStackList(
    "aiRecommendationsList",
    recommendations.map(item =>
      firstValue(
        item,
        [
          "message",
          "text",
          "recommendation"
        ],
        item
      )
    )
  );

    renderAiRiskCards(risks);

  const seasonalContext =
      asArray(
        data.philippineSeasonalContext ||
        data.seasonalContext ||
        data.localContext
      );

    renderAiSeasonalContext(
      seasonalContext
    );

  const aiMeta =
    data.ai || {};

  const statusLabel =
    aiMeta.cached
      ? "Cached AI result"
      : aiMeta.mode === "llm_generated"
        ? "AI generated"
        : aiMeta.mode === "disabled"
          ? "AI disabled"
          : aiMeta.mode === "metrics_fallback"
            ? "Metrics only"
            : "Not generated";

  setText(
    "aiGenerationStatus",
    statusLabel
  );

  const generatedAt =
    aiMeta.generated_at;

  setText(
    "aiGeneratedAt",
    generatedAt
      ? `Last AI analysis: ${formatDate(
          generatedAt
        )} ${formatTime(generatedAt)}`
      : "Database metrics are available without using the OpenAI API."
  );
}

    function normalizeAiRiskSeverity(
      severity
    ) {
      const normalized =
        normalize(severity);

      return [
        "critical",
        "high",
        "medium",
        "low"
      ].includes(normalized)
        ? normalized
        : "medium";
    }

    function getAiRiskEvidenceRows(
      risk = {}
    ) {
      const evidence =
        risk.evidence &&
        typeof risk.evidence === "object"
          ? risk.evidence
          : {};

      const rows = [];

      const addRow = (
        label,
        value,
        formatter = null
      ) => {
        if (
          value === undefined ||
          value === null ||
          value === ""
        ) {
          return;
        }

        rows.push({
          label,
          value:
            typeof formatter ===
            "function"
              ? formatter(value)
              : String(value)
        });
      };

      addRow(
        "Booking",
        evidence.bookingCode
      );

      addRow(
        "Event Date",
        evidence.eventDate,
        value => formatDate(value)
      );

      addRow(
        "Booking Status",
        evidence.bookingStatus,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Payment Status",
        evidence.paymentStatus,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Outstanding Balance",
        evidence.outstandingBalance,
        value => formatPeso(value)
      );

      addRow(
        "Time Remaining",
        evidence.daysRemaining,
        value => {
          const days =
            Number(value || 0);

          if (days === 0) {
            return "Today";
          }

          if (days === 1) {
            return "1 day";
          }

          return `${formatCount(days)} days`;
        }
      );

      addRow(
        "Item",
        evidence.itemName
      );

      addRow(
        "Item Type",
        evidence.itemType,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Current Quantity",
        evidence.quantity,
        value => formatCount(value)
      );

      addRow(
        "Stock Level",
        evidence.stockLevel,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Low-stock Threshold",
        evidence.lowStockThreshold,
        value => formatCount(value)
      );

      addRow(
        "Critical Threshold",
        evidence.criticalStockThreshold,
        value => formatCount(value)
      );

      addRow(
        "Pending Bookings",
        evidence.pendingBookings,
        value => formatCount(value)
      );

      addRow(
        "Warning Threshold",
        evidence.warningThreshold,
        value => formatCount(value)
      );

      addRow(
        "Cancellation Rate",
        evidence.cancellationRatePercent,
        value =>
          `${Number(value || 0).toFixed(1)}%`
      );

            addRow(
        "Previous 3-Month Period",
        Array.isArray(
          evidence.previousPeriodMonths
        )
          ? evidence
              .previousPeriodMonths
              .join(", ")
          : ""
      );

      addRow(
        "Previous Average",
        evidence.previousAverage,
        value =>
          formatPeso(value)
      );

      addRow(
        "Latest 3-Month Period",
        Array.isArray(
          evidence.recentPeriodMonths
        )
          ? evidence
              .recentPeriodMonths
              .join(", ")
          : ""
      );

      addRow(
        "Latest Average",
        evidence.recentAverage,
        value =>
          formatPeso(value)
      );

      addRow(
        "Revenue Decline",
        evidence.declinePercent,
        value =>
          `${Number(
            value || 0
          ).toFixed(1)}%`
      );

      addRow(
        "Zero-Revenue Months",
        evidence
          .recentZeroRevenueMonths,
        value =>
          formatCount(value)
      );

      addRow(
        "Revenue Warning Threshold",
        evidence
          .warningThresholdPercent,
        value =>
          `${Number(
            value || 0
          ).toFixed(1)}%`
      );

      if (
        Number(risk.affectedCount || 0) >
        1
      ) {
        addRow(
          "Affected Records",
          risk.affectedCount,
          value => formatCount(value)
        );
      }

      return rows.slice(0, 8);
    }

    function getAiRiskActionLabel(
      targetPage
    ) {
      const labels = {
        bookings:
          "Review Booking",

        inventory:
          "Open Rental Assets",

        "shop-items":
          "Open Shop Products",

        transactions:
          "View Transactions"
      };

      return (
        labels[targetPage] ||
        "Review Details"
      );
    }

    function renderAiRiskCards(
      risks = []
    ) {
      const box =
        document.getElementById(
          "aiRisksList"
        );

      if (!box) {
        return;
      }

      const safeRisks =
        Array.isArray(risks)
          ? risks.filter(
              risk =>
                risk &&
                typeof risk === "object"
            )
          : [];

      box.classList.remove(
        "stack-list"
      );

      box.classList.add(
        "ai-risk-list"
      );

      if (!safeRisks.length) {
        box.innerHTML = `
          <div class="ai-risk-empty">
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              verified
            </span>

            <div>
              <strong>
                No active risk alerts
              </strong>

              <p>
                No records currently meet the
                configured warning thresholds.
              </p>
            </div>
          </div>
        `;

        return;
      }

      box.innerHTML =
        safeRisks
          .map(risk => {
            const severity =
              normalizeAiRiskSeverity(
                risk.severity
              );

            const category =
              String(
                risk.category ||
                "operations"
              )
                .trim()
                .replaceAll("_", " ");

            const title =
              String(
                risk.title ||
                "Business risk"
              ).trim();

            const message =
              String(
                risk.message ||
                "This item needs review."
              ).trim();

            const evidenceRows =
              getAiRiskEvidenceRows(
                risk
              );

            const evidenceHtml =
              evidenceRows.length
                ? `
                  <div
                    class="ai-risk-evidence"
                  >
                    ${evidenceRows
                      .map(
                        row => `
                          <div
                            class="ai-risk-evidence-item"
                          >
                            <span>
                              ${esc(row.label)}
                            </span>

                            <strong>
                              ${esc(row.value)}
                            </strong>
                          </div>
                        `
                      )
                      .join("")}
                  </div>
                `
                : "";

            const targetPage =
              String(
                risk.targetPage || ""
              ).trim();

            const actionHtml =
              targetPage
                ? `
                  <div
                    class="ai-risk-actions"
                  >
                    <button
                      type="button"
                      class="btn-secondary small ai-risk-review-btn"
                      data-ai-risk-id="${esc(
                        risk.id || ""
                      )}"
                    >
                      <span
                        class="material-symbols-rounded"
                        aria-hidden="true"
                      >
                        open_in_new
                      </span>

                      ${esc(
                        getAiRiskActionLabel(
                          targetPage
                        )
                      )}
                    </button>
                  </div>
                `
                : "";

            return `
              <article
                class="ai-risk-card is-${esc(
                  severity
                )}"
              >
                <div class="ai-risk-head">
                  <div
                    class="ai-risk-labels"
                  >
                    <span
                      class="ai-risk-badge"
                    >
                      ${esc(
                        severity.toUpperCase()
                      )}
                    </span>

                    <span
                      class="ai-risk-category"
                    >
                      ${esc(
                        category.toUpperCase()
                      )}
                    </span>
                  </div>
                </div>

                <div class="ai-risk-content">
                  <h4 class="ai-risk-title">
                    ${esc(title)}
                  </h4>

                  <p class="ai-risk-message">
                    ${esc(message)}
                  </p>
                </div>

                ${evidenceHtml}
                ${actionHtml}
              </article>
            `;
          })
          .join("");
    }
function formatAiSeasonalDate(
  value
) {
  const raw =
    String(value || "").trim();

  const match =
    raw.match(
      /^(\d{4})-(\d{2})-(\d{2})$/
    );

  if (!match) {
    return formatDate(value);
  }

  const date =
    new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3])
    );

  return date.toLocaleDateString(
    "en-PH",
    {
      year: "numeric",
      month: "short",
      day: "2-digit"
    }
  );
}

function formatAiSeasonalType(
  value
) {
  return String(
    value || "custom"
  )
    .trim()
    .replaceAll("_", " ")
    .replace(
      /\b\w/g,
      character =>
        character.toUpperCase()
    );
}

function renderAiSeasonalContext(
  items = []
) {
  const box =
    document.getElementById(
      "aiSeasonalList"
    );

  if (!box) {
    return;
  }

  const contextItems =
    (
      Array.isArray(items)
        ? items
        : []
    )
      .filter(item =>
        item &&
        typeof item === "object"
      );

  box.classList.remove(
    "stack-list"
  );

  box.classList.add(
    "ai-seasonal-list"
  );

  if (!contextItems.length) {
    box.innerHTML = `
      <div class="ai-seasonal-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          event_available
        </span>

        <div>
          <strong>
            No seasonal occasions matched
          </strong>

          <p>
            No active configured occasion
            overlaps the current forecast
            months.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML =
    contextItems
      .map(item => {
        const occasionName =
          String(
            firstValue(
              item,
              [
                "occasionName",
                "occasion_name",
                "name"
              ],
              "Seasonal Occasion"
            )
          ).trim();

        const occasionType =
          formatAiSeasonalType(
            firstValue(
              item,
              [
                "occasionType",
                "occasion_type",
                "type"
              ],
              "custom"
            )
          );

        const forecastMonth =
          String(
            firstValue(
              item,
              [
                "forecastMonthLabel",
                "forecast_month_label",
                "monthLabel",
                "month_label"
              ],
              "Forecast period"
            )
          ).trim();

        const phase =
          normalize(
            firstValue(
              item,
              ["phase"],
              "active"
            )
          ) === "preparation"
            ? "preparation"
            : "active";

        const phaseLabel =
          String(
            firstValue(
              item,
              [
                "phaseLabel",
                "phase_label"
              ],
              phase === "active"
                ? "Active occasion period"
                : "Preparation window"
            )
          ).trim();

        const periodStart =
          firstValue(
            item,
            [
              "occasionPeriodStart",
              "occasion_period_start"
            ],
            ""
          );

        const periodEnd =
          firstValue(
            item,
            [
              "occasionPeriodEnd",
              "occasion_period_end"
            ],
            ""
          );

        const preparationStart =
          firstValue(
            item,
            [
              "preparationStart",
              "preparation_start"
            ],
            ""
          );

        const preparationLeadDays =
          Number(
            firstValue(
              item,
              [
                "preparationLeadDays",
                "preparation_lead_days"
              ],
              0
            )
          );

        const notes =
          String(
            firstValue(
              item,
              [
                "notes",
                "message",
                "context"
              ],
              ""
            )
          ).trim();

        const eventTypes =
          asArray(
            firstValue(
              item,
              [
                "applicableEventTypes",
                "applicable_event_types"
              ],
              []
            )
          )
            .map(value =>
              String(value || "")
                .trim()
            )
            .filter(Boolean);

        const periodText =
          periodStart &&
          periodEnd
            ? `${formatAiSeasonalDate(
                periodStart
              )} – ${formatAiSeasonalDate(
                periodEnd
              )}`
            : "Recurring configured period";

        const preparationText =
          preparationLeadDays > 0
            ? `${formatCount(
                preparationLeadDays
              )} days`
            : "No preparation period";

        const eventTypesHtml =
          eventTypes.length
            ? `
              <div
                class="ai-seasonal-tags"
                aria-label="Applicable event types"
              >
                ${eventTypes
                  .map(
                    eventType => `
                      <span>
                        ${esc(eventType)}
                      </span>
                    `
                  )
                  .join("")}
              </div>
            `
            : "";

        const preparationStartHtml =
          phase === "preparation" &&
          preparationStart
            ? `
              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Preparation Starts
                </span>

                <strong>
                  ${esc(
                    formatAiSeasonalDate(
                      preparationStart
                    )
                  )}
                </strong>
              </div>
            `
            : "";

        return `
          <article
            class="ai-seasonal-card is-${esc(
              phase
            )}"
          >
            <div
              class="ai-seasonal-head"
            >
              <div
                class="ai-seasonal-labels"
              >
                <span
                  class="ai-seasonal-phase"
                >
                  ${esc(
                    phaseLabel
                      .toUpperCase()
                  )}
                </span>

                <span
                  class="ai-seasonal-month"
                >
                  ${esc(forecastMonth)}
                </span>
              </div>

              <span
                class="material-symbols-rounded ai-seasonal-icon"
                aria-hidden="true"
              >
                ${
                  phase === "active"
                    ? "celebration"
                    : "calendar_clock"
                }
              </span>
            </div>

            <div
              class="ai-seasonal-content"
            >
              <h4>
                ${esc(occasionName)}
              </h4>

              <p
                class="ai-seasonal-type"
              >
                ${esc(occasionType)}
              </p>
            </div>

            <div
              class="ai-seasonal-details"
            >
              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Occasion Period
                </span>

                <strong>
                  ${esc(periodText)}
                </strong>
              </div>

              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Preparation Lead
                </span>

                <strong>
                  ${esc(preparationText)}
                </strong>
              </div>

              ${preparationStartHtml}
            </div>

            ${
              notes
                ? `
                  <div
                    class="ai-seasonal-context"
                  >
                    <span
                      class="material-symbols-rounded"
                      aria-hidden="true"
                    >
                      lightbulb
                    </span>

                    <p>
                      ${esc(notes)}
                    </p>
                  </div>
                `
                : ""
            }

            ${eventTypesHtml}
          </article>
        `;
      })
      .join("");
}
    
function normalizeInsights(value) {
  if (Array.isArray(value)) return value.map((v) => firstValue(v, ["message", "text", "title"], v)).filter(Boolean);
  if (typeof value === "string" && value.trim()) return value.split(/\n|•/).map((x) => x.trim()).filter(Boolean);
  return [];
}

function renderStackList(id, items) {
  const box = document.getElementById(id);
  if (!box) return;
  box.innerHTML = items.length ? items.map((item) => `<p><span class="material-symbols-rounded">chevron_right</span>${esc(item)}</p>`).join("") : `<p class="muted-text">No data available for this section.</p>`;
}

function renderForecastCone(data) {
  const salesPoints = asArray(
    data?.salesForecast?.points ||
    data?.revenueForecast?.points ||
    data?.forecastPoints
  );

  const demandPoints = asArray(
    data?.bookingDemandForecast?.points ||
    data?.packageDemandForecast?.points ||
    data?.bookingForecast?.points ||
    data?.demandForecast?.points
  );

  const labels = Array.from(
    new Set(
      [
        ...salesPoints,
        ...demandPoints
      ]
        .map(point =>
          firstValue(
            point,
            [
              "month_label",
              "month_key",
              "month",
              "label",
              "period",
              "date"
            ],
            ""
          )
        )
        .filter(Boolean)
    )
  );

  const bookingExpected =
    labels.map(label =>
      findPointValue(
        demandPoints,
        label,
        [
          "forecast_bookings",
          "forecast",
          "expected",
          "bookings",
          "value"
        ]
      )
    );

  const revenueExpected =
    labels.map(label =>
      findPointValue(
        salesPoints,
        label,
        [
          "forecast_revenue",
          "forecast",
          "expected",
          "revenue",
          "value"
        ]
      )
    );

  createLineChart(
    "aiForecastChart",
    labels,
    [
      {
        label:
          "Expected Booking Forecast",

        data:
          bookingExpected,

        borderColor:
          "#ff2f92",

        borderDash:
          [7, 7],

        pointRadius:
          4,

        tension:
          0.35,

        yAxisID:
          "y"
      },

      {
        label:
          "Expected Revenue Forecast",

        data:
          revenueExpected,

        borderColor:
          "#168cff",

        borderDash:
          [7, 7],

        pointRadius:
          4,

        tension:
          0.35,

        yAxisID:
          "y1"
      }
    ],
    {
      tooltip: {
        callbacks: {
          label: context =>
            context.dataset.yAxisID === "y1"
              ? `${context.dataset.label}: ${formatPeso(
                  context.raw
                )}`
              : `${context.dataset.label}: ${
                  context.raw ?? 0
                } bookings`
        }
      },

      scales: {
        x: {
          grid: {
            display: false
          }
        },

        y: {
          beginAtZero: true,

          grid: {
            color:
              "rgba(151,174,209,.13)"
          },

          title: {
            display: true,
            text: "Bookings"
          }
        },

        y1: {
          position: "right",
          beginAtZero: true,

          grid: {
            drawOnChartArea: false
          },

          ticks: {
            callback: value =>
              `₱${Number(
                value
              ).toLocaleString("en-PH")}`
          },

          title: {
            display: true,
            text: "Revenue"
          }
        }
      }
    }
  );
}

function findPointValue(
  points,
  label,
  keys
) {
  const point = points.find(item => {
    const pointLabel =
      firstValue(
        item,
        [
          "month_label",
          "month_key",
          "month",
          "label",
          "period",
          "date"
        ],
        ""
      );

    return (
      String(pointLabel) ===
      String(label)
    );
  });

  if (!point) {
    return null;
  }

  const value =
    firstValue(
      point,
      keys,
      null
    );

  return value === null
    ? null
    : Number(value);
}

function renderDemandChart(data) {
  const demand = asArray(
    data?.serviceDemand ||
    data?.demandByServiceCategory ||
    data?.highDemandServices
  );

  const labels = demand.map(item =>
    firstValue(
      item,
      [
        "service_name",
        "service",
        "name",
        "category",
        "label"
      ],
      "Service"
    )
  );

  const values = demand.map(item =>
    Number(
      firstValue(
        item,
        [
          "booking_count",
          "total_quantity",
          "demand",
          "count",
          "bookings",
          "value"
        ],
        0
      )
    )
  );

  createDoughnutChart(
    "aiDemandChart",
    labels,
    values,
    "aiDemandLegend"
  );
}

function renderActivityLogs() {
  const logs = appState.data.logs;
  populateSelect("activityModuleFilter", logs.map((l) => firstValue(l, ["module", "entity", "area"])), "All Modules");
  populateSelect("activityActionFilter", logs.map((l) => firstValue(l, ["action_type", "action", "activity"])), "All Actions");
  const query = $("#activitySearch")?.value || "";
  const moduleFilter = $("#activityModuleFilter")?.value || "";
  const actionFilter = $("#activityActionFilter")?.value || "";
  const filtered = logs.filter((l) => {
    if (!filterValueMatches(firstValue(l, ["module", "entity", "area"]), moduleFilter)) return false;
    if (!filterValueMatches(firstValue(l, ["action_type", "action", "activity"]), actionFilter)) return false;
    return textMatches({ ...l, date_text: `${formatDate(firstValue(l, ["created_at", "date", "timestamp"]))} ${formatTime(firstValue(l, ["created_at", "time", "timestamp"]))}` }, query, ["staff_name", "admin_name", "user_name", "action_type", "action", "activity", "module", "entity", "area", "target_name", "details", "description", "created_at", "date", "timestamp", "date_text"]);
  });
  const body = $("#activityBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((l) => `<tr>
    <td>${esc(formatDate(firstValue(l, ["created_at", "date", "timestamp"])))}<br><small>${esc(formatTime(firstValue(l, ["created_at", "time", "timestamp"])))}</small></td>
    <td>${esc(firstValue(l, ["staff_name", "admin_name", "user_name"], "Admin"))}</td>
    <td>${esc(firstValue(l, ["action_type", "action", "activity"], "—"))}</td>
    <td>${esc(firstValue(l, ["module", "entity", "area"], "—"))}</td>
    <td>${esc(firstValue(l, ["details", "description", "message"], "—"))}</td>
    <td>${badge(firstValue(l, ["status"], "Recorded"))}</td>
  </tr>`).join("") : emptyRow(6, "activity logs", logs.length ? "filtered" : "empty");
}

function renderSettings() {
  const box = $("#shopSettingsFields");
  const preview = $("#shopProfilePreview");
  if (!box) return;
  const settings = appState.data.settings || {};
  const currentTheme = document.documentElement?.dataset.theme || readStoredTheme();
  const shopName = firstValue(settings, ["shop_name", "name"], "");
  const contactEmail = firstValue(settings, ["contact_email", "email", "support_email"], "");
  const phone = firstValue(settings, ["phone", "contact_number"], "");
  const address = firstValue(settings, ["address", "location"], "");
  const updatedAt = firstValue(settings, ["updated_at", "updatedAt"], "");
  box.innerHTML = `
    <form id="shopSettingsForm" class="management-form">
      <section class="settings-section">
        <div class="settings-section-head">
          <div>
            <h4>Appearance</h4>
            <p>Choose the admin console theme used across the login page and dashboard.</p>
          </div>
        </div>
        <input type="hidden" id="settingsThemeInput" value="${esc(currentTheme)}">
        <div class="theme-segmented-control" role="group" aria-label="Theme preference">
          <button type="button" class="theme-option${currentTheme === "dark" ? " is-active" : ""}" data-theme-choice="dark" aria-pressed="${currentTheme === "dark" ? "true" : "false"}">
            <span class="material-symbols-rounded">dark_mode</span>
            <span>Dark Mode</span>
          </button>
          <button type="button" class="theme-option${currentTheme === "light" ? " is-active" : ""}" data-theme-choice="light" aria-pressed="${currentTheme === "light" ? "true" : "false"}">
            <span class="material-symbols-rounded">light_mode</span>
            <span>Light Mode</span>
          </button>
        </div>
      </section>

      <div class="management-form-grid">
        <label>Shop Name<input name="shop_name" required value="${esc(shopName)}"></label>
        <label>Contact Email<input name="contact_email" type="email" required value="${esc(contactEmail)}"></label>
        <label>Phone<input name="phone" value="${esc(phone)}"></label>
        <label class="wide">Address<textarea name="address" rows="3">${esc(address)}</textarea></label>
      </div>
      <div class="form-actions">
        <button type="button" class="btn-ghost" id="settingsResetBtn">Reset</button>
        <button type="submit" class="btn-primary"><span class="material-symbols-rounded">save</span>Save Settings</button>
      </div>
    </form>
  `;
  if (preview) {
    const rows = [
      ["Theme", currentTheme === "light" ? "Light Mode" : "Dark Mode"],
      ["Shop Name", shopName || "—"],
      ["Contact Email", contactEmail || "—"],
      ["Phone", phone || "—"],
      ["Address", address || "—"],
      ["Last Updated", updatedAt ? `${formatDate(updatedAt)}${formatTime(updatedAt) ? ` ${formatTime(updatedAt)}` : ""}` : "Not updated yet"],
    ];
    preview.innerHTML = rows.map(([label, value]) => `<p><span class="material-symbols-rounded">chevron_right</span><strong>${esc(label)}:</strong> ${esc(value)}</p>`).join("");
  }
}

async function saveShopSettings(event) {
  event.preventDefault();
  const form = event.target;
  const payload = {
    shop_name: String(form.elements.shop_name?.value || "").trim(),
    contact_email: String(form.elements.contact_email?.value || "").trim(),
    phone: String(form.elements.phone?.value || "").trim(),
    address: String(form.elements.address?.value || "").trim(),
  };

  if (!payload.shop_name || !payload.contact_email) {
    showToast("Shop name and contact email are required.", "error");
    return;
  }

  try {
    const data = await fetchJson(API.settings, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    appState.data.settings = data?.settings || data || payload;
    showToast("Shop settings saved successfully.", "success");
    await loadSettings();
  } catch (error) {
    showToast(error.message || "Unable to save shop settings.", "error");
  }
}

function setupSettingsForm() {
  document.addEventListener("submit", (event) => {
    if (event.target.id === "shopSettingsForm") saveShopSettings(event);
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("#settingsResetBtn")) renderSettings();
    const themeChoice = event.target.closest("[data-theme-choice]");
    if (themeChoice) {
      applyTheme(themeChoice.dataset.themeChoice || "dark");
      return;
    }
  });
}

function renderSidebarAlerts() {
  const box = $("#sidebarAlerts");
  if (!box) return;
  const low = appState.data.inventory.filter((i) => stockStatus(i) === "Low Stock").length;
  const backendPartial = appState.data.monthlyCollections?.kpis?.partial_payments;
  const pending = backendPartial !== undefined
    ? Number(backendPartial || 0)
    : countOpenPartialPayments(appState.data.transactions);
  const alerts = [];
  if (low) alerts.push(["warning", "Low Stock Alert", `${low} item${low === 1 ? "" : "s"} below threshold.`]);
  if (pending) alerts.push(["receipt_long", "Payment Follow-ups", `${pending} partial payment${pending === 1 ? "" : "s"} need follow-up.`]);
  box.innerHTML = alerts.map(([icon, title, body]) => `<article class="mini-alert"><span class="material-symbols-rounded">${icon}</span><div><strong>${esc(title)}</strong><small>${esc(body)}</small></div></article>`).join("");
}

function countOpenPartialPayments(transactions) {
  const bookingIds = new Set();
  let count = 0;
  asArray(transactions).forEach((txn) => {
    const statusText = normalize([
      firstValue(txn, ["payment_type"], ""),
      firstValue(txn, ["payment_status"], ""),
      firstValue(txn, ["status"], ""),
    ].join(" "));
    if (!statusText.includes("partial_payment") && !statusText.includes("partial")) return;
    const balance = Number(firstValue(txn, ["balance_after", "balance"], 0));
    if (balance <= 0) return;
    const bookingId = firstValue(txn, ["booking_id"], "");
    if (bookingId) {
      if (bookingIds.has(String(bookingId))) return;
      bookingIds.add(String(bookingId));
    }
    count += 1;
  });
  return count;
}

function transactionById(id) {
  return appState.data.transactions.find((txn) => String(firstValue(txn, ["id", "transaction_id", "booking_id"], "")) === String(id));
}

function salesOrderById(id) {
  return appState.data.salesOrders.find((order) => String(firstValue(order, ["id", "order_id", "sales_order_id"], "")) === String(id));
}

function transactionDetailHtml(record, type = "transaction") {
  if (!record) return `<p class="muted-text">Record not found.</p>`;
  const rows = type === "sales-order"
    ? [
        ["Order No.", firstValue(record, ["order_no", "sales_order_no", "code", "id"], "—")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Items", firstValue(record, ["items", "item_names", "product_names", "summary"], "—")],
        ["Quantity", firstValue(record, ["quantity", "qty", "total_qty"], "—")],
        ["Total", formatPeso(firstValue(record, ["total_amount", "total", "amount"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "—")],
        ["Status", "", badge(firstValue(record, ["status", "payment_status"], "—"))],
      ]
    : [
        ["Receipt No.", firstValue(record, ["receipt_no", "receipt_number", "transaction_id"], "—")],
        ["Booking Code", firstValue(record, ["booking_code"], "—")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Payment Type", firstValue(record, ["payment_type", "type"], "—")],
        ["Amount Paid", formatPeso(firstValue(record, ["amount_paid", "paid_amount", "amount", "total_amount"], 0))],
        ["Balance After", formatPeso(firstValue(record, ["balance_after", "balance"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "—")],
        ["Source", firstValue(record, ["source"], "—")],
        ["Status", "", badge(firstValue(record, ["status", "payment_status"], "—"))],
      ];
  return detailGrid(rows);
}

function openTransactionRecord(id, type = "transaction") {
  const record = type === "sales-order" ? salesOrderById(id) : transactionById(id);
  openManagementModal(
    type === "sales-order" ? "Sales Order Details" : "Receipt Details",
    "Review payment and transaction information.",
    transactionDetailHtml(record, type)
  );
}

function printTransactionRecord(id, type = "transaction") {
  const record = type === "sales-order" ? salesOrderById(id) : transactionById(id);
  if (!record) return showToast("Record not found.", "error");
  const title = type === "sales-order" ? "Sales Order" : "Receipt";
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>${esc(title)}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #111; }
          h1 { margin: 0 0 16px; }
          table { width: 100%; border-collapse: collapse; }
          td { padding: 9px 0; border-bottom: 1px solid #ddd; vertical-align: top; }
          td:first-child { width: 180px; font-weight: 700; }
        </style>
      </head>
      <body>
        <h1>${esc(title)}</h1>
        ${transactionDetailHtml(record, type).replaceAll("management-detail-grid", "print-detail-grid").replaceAll("status ", "status-")}
        <script>window.print();</script>
      </body>
    </html>`;
  const win = window.open("", "_blank");
  if (!win) return showToast("Popup blocked. Allow popups to print this record.", "error");
  win.document.write(html);
  win.document.close();
}

function setupBackendActionButtons() {
  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-view-receipt], [data-print-receipt], [data-view-sales-order], [data-print-sales-order]");
    if (!target) return;
    if (target.dataset.viewReceipt) return openTransactionRecord(target.dataset.viewReceipt, "transaction");
    if (target.dataset.printReceipt) return printTransactionRecord(target.dataset.printReceipt, "transaction");
    if (target.dataset.viewSalesOrder) return openTransactionRecord(target.dataset.viewSalesOrder, "sales-order");
    if (target.dataset.printSalesOrder) return printTransactionRecord(target.dataset.printSalesOrder, "sales-order");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(readStoredTheme(), { persist: false });
  setupNavigation();
  setupSidebar();
  setupProfileMenu();
  setupAdminAuth();
  setupNotificationDropdown();
  setupRequestShortcutDropdown();
  setupRequestActions();
  setupFilters();
  setupCalendarControls();
  setupCustomerDrawer();
  setupBookingReviewModal();
  setupPackageForm();
  setupManagementActions();
  setupSettingsForm();
  setupBusinessInsightsActions();
  setupBackendActionButtons();
  syncAdminRequiredFields(document);
  initializeAdminAuth().catch((error) => {
    console.error(error);
    clearAdminSession();
    resetAdminAppState();
    resetAdminLoginForm();
    showAdminLoginScreen();
    setAdminAuthError("Please sign in again to access the admin console.");
  });
});
