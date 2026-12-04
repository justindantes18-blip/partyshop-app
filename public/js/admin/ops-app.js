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
  reviewBookingMode: "view",
  bookingConflictState: "idle",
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
    bookingConflicts: [],
    packages: [],
    services: [],
    serviceTeams: [],
    inventory: [],
    customers: [],
    transactions: [],
    monthlyCollections: null,
    salesOrders: [],
    requests: [],
    workspaceMessages: [],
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

const THEME_STORAGE_KEY = "adminTheme";
const VALID_THEMES = new Set(["dark", "light"]);

function readStoredTheme() {
  let storedTheme = "dark";
  if (globalThis.PartyShopAdminThemeStorage?.read) {
    storedTheme = globalThis.PartyShopAdminThemeStorage.read();
  } else {
    try {
      storedTheme = String(localStorage.getItem(THEME_STORAGE_KEY) || "dark").trim().toLowerCase();
    } catch {
      storedTheme = "dark";
    }
  }
  return VALID_THEMES.has(storedTheme) ? storedTheme : "dark";
}

function updateThemeControls(theme) {
  const isDark = theme === "dark";
  const themeInput = $("#settingsThemeInput");
  if (themeInput) themeInput.value = theme;
  $all("[data-theme-choice]").forEach((button) => {
    const isActive = (button.dataset.themeChoice || "dark") === theme;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  const profileToggle = $("#adminAccountThemeToggle");
  if (profileToggle) profileToggle.checked = isDark;
  const nextLabel = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";
  [
    [$("#adminLoginThemeToggle"), $("#adminLoginThemeIcon")],
    [$("#adminHeaderThemeToggle"), $("#adminHeaderThemeIcon")]
  ].forEach(([toggle, icon]) => {
    if (toggle) {
      toggle.setAttribute("aria-label", nextLabel);
      toggle.setAttribute("title", nextLabel);
      toggle.setAttribute("aria-pressed", String(isDark));
    }
    if (icon) icon.textContent = isDark ? "light_mode" : "dark_mode";
  });
}

function applyTheme(theme, { persist = true } = {}) {
  const nextTheme = VALID_THEMES.has(theme) ? theme : "dark";
  document.documentElement?.setAttribute("data-theme", nextTheme);
  document.body?.setAttribute("data-theme", nextTheme);
  updateThemeControls(nextTheme);
  if (persist) {
    if (globalThis.PartyShopAdminThemeStorage?.write) {
      globalThis.PartyShopAdminThemeStorage.write(nextTheme);
    } else {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      } catch {
      }
    }
  }
  if (
    appState.currentPage === "ai" &&
    appState.data.insights &&
    typeof renderForecastCharts === "function"
  ) {
    renderForecastCharts(appState.data.insights);
  }
  return nextTheme;
}

function setupAdminThemeToggles() {
  [$("#adminLoginThemeToggle"), $("#adminHeaderThemeToggle")].forEach(toggle => {
    if (!toggle || toggle.dataset.themeHandlerBound === "1") return;
    toggle.dataset.themeHandlerBound = "1";
    toggle.addEventListener("click", () => {
      const currentTheme = document.documentElement?.dataset.theme === "light" ? "light" : "dark";
      applyTheme(currentTheme === "dark" ? "light" : "dark");
    });
  });
  updateThemeControls(readStoredTheme());
}

applyTheme(readStoredTheme(), { persist: false });

function resetAdminAppState() {
  globalThis.cancelAiWorkspaceVoiceInput?.();
  globalThis.resetMediaCaptionState?.();
  resetVideoStudioState();
  revokeInventoryImagePreviewObjectUrl();
  globalThis.BackofficeRealtimeInvalidation?.reset();
  appState.currentPage = "dashboard";
  appState.activeBookingStatus = "";
  appState.activeTransactionTab = "all";
  appState.activeRequestGroup = "";
  appState.reviewBookingId = "";
  appState.reviewBookingMode = "view";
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
    serviceTeams: [],
    inventory: [],
    customers: [],
    transactions: [],
    monthlyCollections: null,
    salesOrders: [],
    requests: [],
    workspaceMessages: [],
    insights: null,
    insightSnapshots: [],
    aiUsage: null,
    logs: [],
    settings: null,
    notifications: [],
  };
}

async function openAdminConsole(user) {
  const safeUser = setAdminSession(user);

  if (!safeUser) {
    return;
  }

  resetAdminAppState();
  showAdminShell();
  syncCustomerMediaRoleVisibility(safeUser);
  const requestedPage =
    window.location.pathname === "/admin/customer-media" &&
    canManageCustomerMedia(safeUser)
      ? "customer-media"
      : "dashboard";
  appState.currentPage = requestedPage;
  $all(".page").forEach((page) => page.classList.toggle("is-active", page.id === `page-${requestedPage}`));
  $all(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.pageTarget === requestedPage));
  const requestedPanel = document.getElementById(`page-${requestedPage}`);
  setText("topbarTitle", requestedPanel?.dataset.title || "Dashboard");
  setText("topbarCrumb", requestedPanel?.dataset.crumb || "Dashboard");
  await loadBaseData();
  if (requestedPage === "customer-media") {
    await loadCustomerMediaPage();
  }
  globalThis.startBackofficeRealtime?.(safeUser.id);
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

function parseBookingDateRange(value) {
  if (value && typeof value === "object") {
    const startKey = value.startKey && isValidIsoDateKey(value.startKey) ? value.startKey : "";
    const endKey = value.endKey && isValidIsoDateKey(value.endKey) ? value.endKey : "";
    if (!startKey || !endKey || startKey > endKey) return null;
    return {
      mode: startKey === endKey ? "date" : (value.mode || "range"),
      preset: value.preset || "custom",
      startKey,
      endKey,
      start: isoKeyToLocalCalendarDate(startKey, false),
      end: isoKeyToLocalCalendarDate(endKey, true)
    };
  }

  const raw = String(value || "").trim();
  if (!raw) return null;

  const presetResolved = resolveAdminDatePresetRange(raw);
  if (presetResolved) {
    return presetResolved.mode === "all" ? null : presetResolved;
  }

  if (normalizeAdminDatePresetValue(raw) === "custom") {
    const state = resolveDateRangeControlState("booking", { defaultPreset: "all" });
    return state?.valid && state.mode !== "all" ? state : null;
  }

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  if (!parts.length || parts.length > 2) return null;

  const startRaw = parts[0];
  const endRaw = parts[1] || parts[0];

  const start = parseFlexibleDate(startRaw, false);
  const end = parseFlexibleDate(endRaw, true);

  if (!start || !end) return null;

  const startKey = dateKey(start);
  const endKey = dateKey(end);
  if (!startKey || !endKey || startKey > endKey) {
    return null;
  }

  return {
    mode: startKey === endKey ? "date" : "range",
    preset: "",
    startKey,
    endKey,
    start,
    end
  };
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

      if (
        isSessionExpiredError(error) ||
        Number(error?.status) === 403
      ) {
        throw error;
      }
    }
  }
  if (lastError && DEBUG) console.warn("API unavailable:", urls, lastError.message);
  return fallback;
}

function setupProfileMenu() {
  const button = $("#profileBtn");
  const menu = $("#profileMenu");
  if (!button || !menu) return;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = menu.classList.toggle("is-open");
    button.setAttribute("aria-expanded", String(isOpen));
    $("#notifDropdown")?.classList.remove("is-open");
    $("#requestShortcutDropdown")?.classList.remove("is-open");
  });
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target) && !button.contains(event.target)) {
      menu.classList.remove("is-open");
      button.setAttribute("aria-expanded", "false");
    }
  });
}

function commitDateRangeFilterState(prefix, state) {
  if (!state?.valid) return false;
  if (prefix === "booking") {
    appState.bookingDateRangeState = state;
    if (state.mode === "date" && state.startKey) {
      appState.selectedCalendarDate = state.startKey;
    } else {
      appState.selectedCalendarDate = "";
    }
    if (typeof renderBookingCalendar === "function") renderBookingCalendar();
  } else if (prefix === "txn") {
    appState.txnDateRangeState = state;
  }
  return true;
}

function applyDateRangeFilter(prefix, { defaultPreset, onApply, notifyInvalid = true } = {}) {
  const state = syncDateRangeControlUi(prefix, {
    defaultPreset,
    showIncompleteError: true,
    notifyInvalid
  });
  if (!state?.valid) return false;
  commitDateRangeFilterState(prefix, state);
  if (typeof onApply === "function") onApply();
  return true;
}

function setupDateRangeFilterControl(prefix, { defaultPreset = "all", onApply } = {}) {
  const select = document.getElementById(`${prefix}DateFilter`);
  const fromInput = document.getElementById(`${prefix}DateFrom`);
  const toInput = document.getElementById(`${prefix}DateTo`);
  if (!select) return;

  const initialState = syncDateRangeControlUi(prefix, { defaultPreset });
  if (initialState?.valid) {
    if (prefix === "booking") appState.bookingDateRangeState = initialState;
    if (prefix === "txn") appState.txnDateRangeState = initialState;
  }

  select.addEventListener("change", () => {
    const isCustom = select.value === "custom";
    const state = syncDateRangeControlUi(prefix, {
      defaultPreset,
      showIncompleteError: false,
      notifyInvalid: true,
      focusCustom: isCustom
    });
    if (state?.valid) {
      commitDateRangeFilterState(prefix, state);
      if (typeof onApply === "function") onApply();
    }
  });

  [fromInput, toInput].forEach((input) => {
    if (!input) return;
    input.addEventListener("change", () => {
      const state = syncDateRangeControlUi(prefix, {
        defaultPreset,
        showIncompleteError: false,
        notifyInvalid: true
      });
      if (state?.valid) {
        commitDateRangeFilterState(prefix, state);
        if (typeof onApply === "function") onApply();
      }
    });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      applyDateRangeFilter(prefix, { defaultPreset, onApply, notifyInvalid: true });
    });
  });

  select.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    applyDateRangeFilter(prefix, { defaultPreset, onApply, notifyInvalid: true });
  });
}

function setupFilters() {
  const filterIds = [
    "bookingApplyFilter", "bookingResetFilter", "packageApplyFilter", "packageResetFilter",
    "serviceApplyFilter", "serviceResetFilter", "inventoryApplyFilter", "inventoryResetFilter",
    "shopApplyFilter", "shopResetFilter",
    "txnApplyFilter", "txnResetFilter", "customerApplyFilter", "customerResetFilter",
    "requestApplyFilter", "requestResetFilter", "activityApplyFilter", "activityResetFilter"
  ];
  filterIds.forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (id.includes("Reset")) resetFilters(id.replace("ResetFilter", ""));
      if (id.startsWith("request")) appState.activeRequestGroup = "";
      if (id === "bookingApplyFilter") {
        applyDateRangeFilter("booking", {
          defaultPreset: "all",
          onApply: renderCurrentPage,
          notifyInvalid: true
        });
        return;
      }
      if (id === "txnApplyFilter") {
        applyDateRangeFilter("txn", {
          defaultPreset: "this_year",
          onApply: loadTransactions,
          notifyInvalid: true
        });
        return;
      }
      if (id.startsWith("txn")) {
        loadTransactions();
        return;
      }
      if (id === "activityApplyFilter") {
        loadActivityLogs();
        return;
      }
      if (id === "activityResetFilter") {
        const scope = document.getElementById("activityScopeFilter");
        if (scope) scope.value = "all";
        loadActivityLogs();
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
      if (appState.activeTransactionTab === "refunds") {
        document.getElementById("refundRequestsCard")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  });

  document.getElementById("txnJumpRefundsBtn")?.addEventListener("click", () => {
    appState.activeTransactionTab = "refunds";
    updateTransactionTabs();
    renderTransactions();
    document.getElementById("refundRequestsCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
  document.getElementById("activityScopeFilter")?.addEventListener("change", loadActivityLogs);
  ["txnTypeFilter", "txnSourceFilter", "txnStatusFilter"].forEach(id => document.getElementById(id)?.addEventListener("change", transactionsDebounced));

  setupDateRangeFilterControl("booking", { defaultPreset: "all", onApply: renderCurrentPage });
  setupDateRangeFilterControl("txn", { defaultPreset: "this_year", onApply: loadTransactions });

  const requestDateFilter = document.getElementById("requestDateFilter");
  if (requestDateFilter) {
    requestDateFilter.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      appState.activeRequestGroup = "";
      renderCurrentPage();
    });
    requestDateFilter.addEventListener("change", () => renderCurrentPage());
  }
  $all("[data-booking-status]").forEach((tab) => {
    tab.addEventListener("click", () => {
      appState.activeBookingStatus = tab.dataset.bookingStatus || "";
      updateBookingTabs(appState.activeBookingStatus);
      renderBookings();
    });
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

function openManagementModal(title, subtitle, bodyHtml, footerHtml = "") {
  const modal = $("#managementModal");
  const headerActions = $("#managementModalHeaderActions");
  modal?.classList.remove("receipt-viewer-modal");
  if (headerActions) {
    headerActions.hidden = true;
    headerActions.innerHTML = "";
  }
  $("#managementModalTitle").textContent = title;
  $("#managementModalSubtitle").textContent = subtitle;
  $("#managementModalBody").innerHTML = bodyHtml;
  $("#managementModalFooter").innerHTML = footerHtml || `<button type="button" class="btn-ghost" id="managementModalCancel">Close</button>`;
  syncAdminRequiredFields($("#managementModalBody"));
  modal?.classList.add("is-open");
  modal?.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();
}

function closeManagementModal() {
const modal = $("#managementModal");
modal
  ?.classList.remove(
    "is-open",
    "ai-snapshot-viewer-modal",
    "receipt-viewer-modal"
  );
  modal?.setAttribute("aria-hidden", "true");
  const headerActions = $("#managementModalHeaderActions");
  if (headerActions) {
    headerActions.hidden = true;
    headerActions.innerHTML = "";
  }
  if (typeof clearActiveAdminReceipt === "function") clearActiveAdminReceipt();
  revokeInventoryImagePreviewObjectUrl();
  revokeServiceImageObjectUrl();
  appState.serviceImageFile = null;
  clearServiceDishObjectUrls();
  syncAdminModalScrollLock();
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
      console.error(
        "Admin confirmation failed:",
        error
      );

      confirmActionPending = false;

      actionButton.disabled = false;
      cancelButton.disabled = false;

      $("#confirmModalClose").disabled = false;

      actionButton.textContent =
        confirmOriginalActionText;

      const errorBox =
        $("#confirmModalError");

      if (errorBox) {
        errorBox.textContent =
          error?.message ||
          "The action could not be completed. Please try again.";

        errorBox.hidden = false;
      }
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
    booking: ["bookingEventFilter", "bookingPaymentFilter", "bookingSearch"],
    package: ["packageEventFilter", "packageStatusFilter", "packageGuestFilter", "packageSearch"],
    service: ["serviceCategoryFilter", "serviceStatusFilter", "servicePricingFilter", "serviceCustomFilter", "serviceSearch"],
    inventory: ["inventoryCategoryFilter", "inventoryStockFilter", "inventoryTypeFilter", "inventorySearch"],
    shop: ["shopCategoryFilter", "shopStockFilter", "shopCustomFilter", "shopSearch"],
    txn: ["txnTypeFilter", "txnSourceFilter", "txnStatusFilter", "txnSearch"],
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
    const select = document.getElementById("bookingDateFilter");
    const fromInput = document.getElementById("bookingDateFrom");
    const toInput = document.getElementById("bookingDateTo");
    if (select) select.value = "all";
    if (fromInput) fromInput.value = "";
    if (toInput) toInput.value = "";
    appState.selectedCalendarDate = "";
    appState.bookingDateRangeState = syncDateRangeControlUi("booking", { defaultPreset: "all" });
    appState.activeBookingStatus = "";
    updateBookingTabs("");
    if (typeof renderBookingCalendar === "function") renderBookingCalendar();
  }
  if (prefix === "txn") {
    const select = document.getElementById("txnDateFilter");
    const fromInput = document.getElementById("txnDateFrom");
    const toInput = document.getElementById("txnDateTo");
    if (select) select.value = "this_year";
    if (fromInput) fromInput.value = "";
    if (toInput) toInput.value = "";
    appState.txnDateRangeState = syncDateRangeControlUi("txn", { defaultPreset: "this_year" });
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
    "customer-media": renderCustomerMediaDirectory,
    "video-studio": renderVideoStudioPage,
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
    plugins: Array.isArray(options.chartPlugins) ? options.chartPlugins : [],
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
    loadServiceTeams(),
    loadCustomers(),
    loadTransactions(),
    loadRequests(),
    loadInsights(),
    loadActivityLogs(),
    loadSettings(),
    loadNotifications(),
  ]);




  if (!appState.adminUser) return;

  renderDashboard();
  renderSidebarAlerts();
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
  if (!appState.loadErrors[API.inventory]) {
    globalThis.BackofficeRealtimeInvalidation?.clear("inventory");
  }
  renderInventory();
  renderShopItems();
  renderServices();
  renderSidebarAlerts();
  return { inventory: appState.data.inventory, services: appState.data.services };
}

let realtimeInventoryRequestSequence = 0;

async function loadRealtimeInventoryState() {
  const requestSequence = ++realtimeInventoryRequestSequence;
  try {
    const inventoryData = await fetchJson(API.inventory);
    if (requestSequence !== realtimeInventoryRequestSequence) {
      return appState.data.inventory;
    }

    appState.data.inventory = asArray(inventoryData).filter(isPhysicalItem);
    globalThis.BackofficeRealtimeInvalidation?.clear("inventory");

    if (appState.currentPage === "inventory") renderInventory();
    if (appState.currentPage === "shop-items") renderShopItems();
    renderSidebarAlerts();
    return appState.data.inventory;
  } catch (error) {
    globalThis.BackofficeRealtimeInvalidation?.mark("inventory");
    if (DEBUG) console.warn("Realtime inventory refresh failed:", error);
    return appState.data.inventory;
  }
}

async function loadServiceTeams() {
  const data = await fetchFirstAvailable([API.serviceTeams], []);
  appState.data.serviceTeams = asArray(data);
  if (appState.currentPage === "settings") renderSettings();
  return appState.data.serviceTeams;
}

function getBookingCustomer(booking) {
  return firstValue(booking, ["customer_name", "customer", "name", "full_name", "user_name"], "Customer");
}

function getBookingCode(booking) {
  return firstValue(booking, ["booking_code", "code", "id"], "—");
}

function getBookingAmount(booking) {
  return Number(firstValue(booking, ["amount_paid", "paid_amount", "total_amount", "subtotal", "amount"], 0));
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

function displayCategory(category = "") {
  return normalizeAdminServiceCategory(category);
}

function isCustomizable(item) {
  const value = firstValue(item, ["is_customizable", "customizable"], false);
  return value === true || value === 1 || value === "1" || normalize(value) === "true" || normalize(value) === "yes";
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(readStoredTheme(), { persist: false });
  setupAdminSessionExpiryHandling();
  setupNavigation();
  setupSidebar();
  setupProfileMenu();
  setupAdminThemeToggles();
  setupAdminAccount();
  setupAccountManagement();
  setupAdminAuth();
  setupNotificationDropdown();
  setupRequestShortcutDropdown();
  setupRequestActions();
  setupFilters();
  setupDashboardSalesControls();
  setupCalendarControls();
  setupCustomerDrawer();
  setupCustomerMedia();
  setupVideoStudio();
  setupBookingReviewModal();
  setupPackageForm();
  setupManagementActions();
  setupSettingsForm();
  setupBusinessInsightsActions();
  setupAiWorkspace();
  setupBackendActionButtons();
  syncAdminRequiredFields(document);
  initializeAdminAuth().catch((error) => {
    console.error(error);
    clearAdminSession();
    resetAdminAppState();
    resetAdminLoginForm();
    showAdminLoginScreen();
    setAdminAuthError("Please sign in again to access the management console.");
  });
});
