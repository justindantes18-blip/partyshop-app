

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

  if (filterName === "payment-follow-ups") {
    resetFilters("booking");
    appState.activeBookingStatus = "payment_follow_up";
    appState.activeRequestGroup = "";
    updateBookingTabs("payment_follow_up");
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

function showPage(pageName) {
  if (!appState.adminUser) return;
  if (
    pageName === "account-management" &&
    normalize(appState.adminUser.role) !== "admin"
  ) return;
  if (
    pageName === "customer-media" &&
    !canManageCustomerMedia()
  ) return;
  if (appState.currentPage === "video-studio" && pageName !== "video-studio") {
    resetVideoStudioState();
  }
  if (
    appState.currentPage === "ai-workspace" &&
    pageName !== "ai-workspace" &&
    typeof cancelAiWorkspaceVoiceInput === "function"
  ) {
    cancelAiWorkspaceVoiceInput();
  }
  appState.currentPage = pageName;
  $all(".page").forEach((page) => page.classList.toggle("is-active", page.id === `page-${pageName}`));
  $all(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.pageTarget === pageName));

  const page = document.getElementById(`page-${pageName}`);
  setText("topbarTitle", page?.dataset.title || "Dashboard");
  setText("topbarCrumb", page?.dataset.crumb || page?.dataset.title || "Dashboard");

  $("#adminShell")?.classList.remove("mobile-sidebar-open");
  $("#profileMenu")?.classList.remove("is-open");
  $("#profileBtn")?.setAttribute("aria-expanded", "false");
  $("#notifDropdown")?.classList.remove("is-open");
  $("#notifBtn")?.setAttribute("aria-expanded", "false");

  if (
    pageName !== "customer-media" &&
    window.location.pathname === "/admin/customer-media"
  ) {
    window.history.replaceState({}, "", "/admin");
  }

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

const pageLoaders = {
  dashboard: () => loadDashboard(),
  bookings: () => {
    if (
      globalThis.BackofficeRealtimeInvalidation?.isDirty("bookings") ||
      globalThis.BackofficeRealtimeInvalidation?.isDirty("bookingConflicts") ||
      !appState.data.bookings.length
    ) loadBookings();
    else renderBookings();
  },
  packages: () => { if (!appState.data.packages.length) loadPackages(); else renderPackages(); },
  services: () => { if (!appState.data.services.length) loadInventoryAndServices(); else renderServices(); },
  inventory: () => {
    if (
      globalThis.BackofficeRealtimeInvalidation?.isDirty("inventory") ||
      !appState.data.inventory.length
    ) loadInventoryAndServices();
    else renderInventory();
  },
  "shop-items": () => {
    if (
      globalThis.BackofficeRealtimeInvalidation?.isDirty("inventory") ||
      !appState.data.inventory.length
    ) loadInventoryAndServices();
    else renderShopItems();
  },
  transactions: () => {
    if (
      globalThis.BackofficeRealtimeInvalidation?.isDirty("transactions") ||
      (!appState.data.transactions.length && !appState.data.salesOrders.length)
    ) loadTransactions();
    else {
      renderTransactions();
      if (typeof loadRefundRequests === 'function') loadRefundRequests();
    }
  },
  customers: () => { if (!appState.data.customers.length) loadCustomers(); else renderCustomers(); },
  "customer-media": () => loadCustomerMediaPage(),
  requests: () => {
    if (
      globalThis.BackofficeRealtimeInvalidation?.isDirty("requests") ||
      !appState.data.requests.length
    ) loadRequests();
    else renderRequests();
  },
  "ai-workspace": () => renderAiWorkspace(),
  "ai-caption": () => loadMediaCaptionPage(),
  "video-studio": () => loadVideoStudioPage(),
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
  "account-management": () => loadManagedAccounts(),
  "account-profile": () => renderAdminAccountPages(),
  "account-settings": () => renderAdminAccountPages(),
  settings: () => renderSettings(),
};
