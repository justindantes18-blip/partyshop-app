(function initializeCustomerDashboardTour() {
  "use strict";

  const STORAGE_PREFIX = "yus_customer_dashboard_tour_";
  const VALID_STATUSES = new Set(["skipped", "completed"]);
  const memoryStatuses = new Map();
  const MOBILE_BREAKPOINT = "(max-width: 860px)";
  const SPOTLIGHT_PADDING = 7;
  const VIEWPORT_MARGIN = 12;

  const customerTourSteps = Object.freeze([
    Object.freeze({
      key: "packages",
      selector: '[data-tour="packages"]',
      title: "Explore event packages",
      description: "Browse available event packages, review their inclusions, and choose an option that fits your celebration.",
      placement: "right",
      sidebar: true
    }),
    Object.freeze({
      key: "services",
      selector: '[data-tour="services"]',
      title: "Browse professional services",
      description: "Explore available catering, hosting, photography, entertainment, and other event services for your celebration.",
      placement: "right",
      sidebar: true
    }),
    Object.freeze({
      key: "rentals-shop",
      selector: '[data-tour="rentals-shop"]',
      title: "Browse rentals and shop items",
      description: "Review Rental and Shop Item details and add eligible selections to checkout. Final dated availability and stock are checked there.",
      placement: "right",
      sidebar: true
    }),
    Object.freeze({
      key: "ai-chatbot",
      selector: '[data-tour="ai-chatbot"]',
      title: "Ask the AI chatbot",
      description: "Ask about products, packages, services, rentals, bookings, payments, and PartyShop procedures. It provides information only and cannot complete bookings or payments.",
      placement: "above",
      sidebar: false
    }),
    Object.freeze({
      key: "ai-budget-estimator",
      selector: '[data-tour="ai-helper"]',
      title: "Estimate your event budget",
      description: "Estimate possible expenses from your budget and event needs, then use supported results in the Custom Package Builder. It is not a confirmed booking.",
      placement: "below",
      sidebar: false
    }),
    Object.freeze({
      key: "ai-custom-package-builder",
      selector: '[data-tour="ai-helper"]',
      title: "Build a custom package with AI",
      description: "Get personalized, editable package suggestions. Review every item before checkout, where current availability, pricing, and reservations are validated.",
      placement: "below",
      sidebar: false
    }),
    Object.freeze({
      key: "service-calendar",
      selector: '[data-tour="service-calendar"]',
      title: "Check the service schedule",
      description: "Review service scheduling, unavailable dates, and booking-related indicators where shown. A visually open date does not guarantee resource availability.",
      placement: "right",
      sidebar: false
    }),
    Object.freeze({
      key: "bookings-orders",
      selector: '[data-tour="bookings-orders"]',
      title: "Review bookings and orders",
      description: "Open My Bookings and My Orders to review your own details, payment status, receipts, cancellations, and refund progress.",
      placement: "right",
      sidebar: true
    }),
    Object.freeze({
      key: "requests-media",
      selector: '[data-tour="requests-media"]',
      title: "Follow custom requests and media",
      description: "Use My Custom Requests for your event conversations and My Media for photos shared from eligible events.",
      placement: "right",
      sidebar: true
    })
  ]);

  const state = {
    phase: "idle",
    index: 0,
    target: null,
    steps: [],
    previousDescribedBy: null,
    autoPromptedKey: "",
    autoPromptTimer: 0,
    resizeTimer: 0,
    positionFrame: 0,
    renderToken: 0,
    manualReplayPending: false,
    initialWindowX: 0,
    initialWindowY: 0,
    initialSidebarScrollTop: 0,
    initialSidebarOpen: false,
    initialFocus: null,
    initialized: false
  };

  function elements() {
    return {
      view: document.getElementById("view-customer"),
      sidebar: document.getElementById("customer-sidebar"),
      welcome: document.getElementById("customer-tour-welcome"),
      welcomeStart: document.getElementById("customer-tour-start"),
      welcomeSkip: document.getElementById("customer-tour-welcome-skip"),
      layer: document.getElementById("customer-tour-layer"),
      ring: document.getElementById("customer-tour-focus-ring"),
      blocker: document.getElementById("customer-tour-target-blocker"),
      tooltip: document.getElementById("customer-tour-tooltip"),
      title: document.getElementById("customer-tour-tooltip-title"),
      description: document.getElementById("customer-tour-tooltip-description"),
      progress: document.getElementById("customer-tour-progress"),
      back: document.getElementById("customer-tour-back"),
      next: document.getElementById("customer-tour-next"),
      skip: document.getElementById("customer-tour-skip"),
      complete: document.getElementById("customer-tour-complete"),
      finish: document.getElementById("customer-tour-finish"),
      replay: document.getElementById("customer-take-tour")
    };
  }

  function loggedInCustomer() {
    return typeof getLoggedInCustomer === "function" ? getLoggedInCustomer() : null;
  }

  function storageKey() {
    const customerId = String(loggedInCustomer()?.id ?? "").trim();
    if (!customerId) return "";
    return `${STORAGE_PREFIX}${customerId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }

  function readStoredStatus() {
    const key = storageKey();
    if (!key) return "";
    let status = "";
    try {
      status = localStorage.getItem(key) || "";
    } catch {
      status = "";
    }
    if (!VALID_STATUSES.has(status)) {
      try {
        status = sessionStorage.getItem(key) || "";
      } catch {
        status = "";
      }
    }
    if (!VALID_STATUSES.has(status)) status = memoryStatuses.get(key) || "";
    if (!VALID_STATUSES.has(status)) return "";
    memoryStatuses.set(key, status);
    return status;
  }

  function storeStatus(status) {
    const key = storageKey();
    if (!key || !VALID_STATUSES.has(status)) return;
    memoryStatuses.set(key, status);
    try {
      localStorage.setItem(key, status);
    } catch {
    }
    try {
      sessionStorage.setItem(key, status);
    } catch {
    }
  }

  function availableSteps() {
    return customerTourSteps.filter(step => {
      const target = document.querySelector(step.selector);
      return Boolean(
        target &&
        !target.hidden &&
        target.getAttribute("aria-hidden") !== "true" &&
        !target.closest?.("[hidden]")
      );
    });
  }

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function isMobileLayout() {
    return window.matchMedia(MOBILE_BREAKPOINT).matches;
  }

  function waitForLayout(duration = 0) {
    const delay = prefersReducedMotion() ? Math.min(duration, 30) : duration;
    return new Promise(resolve => window.setTimeout(() => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
    }, delay));
  }

  function isDashboardVisible() {
    const { view } = elements();
    return Boolean(
      loggedInCustomer()?.id &&
      view?.classList.contains("active") &&
      view.classList.contains("is-home-page") &&
      document.querySelector('[data-tour="service-calendar"]')
    );
  }

  function setRect(element, { left = 0, top = 0, width = 0, height = 0 }) {
    if (!element) return;
    element.style.left = `${Math.max(0, left)}px`;
    element.style.top = `${Math.max(0, top)}px`;
    element.style.width = `${Math.max(0, width)}px`;
    element.style.height = `${Math.max(0, height)}px`;
  }

  function clippedTargetRect(target) {
    const rect = target.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const left = Math.max(VIEWPORT_MARGIN, rect.left);
    const top = Math.max(VIEWPORT_MARGIN, rect.top);
    const right = Math.min(viewportWidth - VIEWPORT_MARGIN, rect.right);
    const bottom = Math.min(viewportHeight - VIEWPORT_MARGIN, rect.bottom);
    return {
      left,
      top,
      right: Math.max(left, right),
      bottom: Math.max(top, bottom),
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top)
    };
  }

  function updateSpotlightGeometry() {
    if (state.phase !== "tour" || !state.target?.isConnected) return;
    const { layer, ring, blocker, tooltip } = elements();
    if (!layer || !ring || !blocker || !tooltip) return;

    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const rect = clippedTargetRect(state.target);
    const left = Math.max(0, rect.left - SPOTLIGHT_PADDING);
    const top = Math.max(0, rect.top - SPOTLIGHT_PADDING);
    const right = Math.min(viewportWidth, rect.right + SPOTLIGHT_PADDING);
    const bottom = Math.min(viewportHeight, rect.bottom + SPOTLIGHT_PADDING);
    const middleHeight = Math.max(0, bottom - top);
    const shades = Object.fromEntries(
      [...layer.querySelectorAll("[data-tour-shade]")]
        .map(shade => [shade.dataset.tourShade, shade])
    );

    setRect(shades.top, { width: viewportWidth, height: top });
    setRect(shades.left, { top, width: left, height: middleHeight });
    setRect(shades.right, { left: right, top, width: viewportWidth - right, height: middleHeight });
    setRect(shades.bottom, { top: bottom, width: viewportWidth, height: viewportHeight - bottom });
    setRect(ring, { left, top, width: right - left, height: middleHeight });
    setRect(blocker, { left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    positionTooltip(rect, tooltip, state.steps[state.index]?.placement || "below");
  }

  function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
  }

  function positionTooltip(targetRect, tooltip, preferredPlacement) {
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const tooltipRect = tooltip.getBoundingClientRect();
    const width = tooltipRect.width;
    const height = tooltipRect.height;
    const gap = 14;
    const centeredTop = targetRect.top + (targetRect.height - height) / 2;
    const centeredLeft = targetRect.left + (targetRect.width - width) / 2;
    const positions = {
      right: { left: targetRect.right + gap, top: centeredTop },
      left: { left: targetRect.left - width - gap, top: centeredTop },
      below: { left: centeredLeft, top: targetRect.bottom + gap },
      above: { left: centeredLeft, top: targetRect.top - height - gap }
    };
    const orderByPreference = {
      right: ["right", "below", "above", "left"],
      below: ["below", "above", "right", "left"],
      above: ["above", "below", "right", "left"]
    };
    const order = orderByPreference[preferredPlacement] || orderByPreference.below;
    const fits = position => (
      position.left >= VIEWPORT_MARGIN &&
      position.top >= VIEWPORT_MARGIN &&
      position.left + width <= viewportWidth - VIEWPORT_MARGIN &&
      position.top + height <= viewportHeight - VIEWPORT_MARGIN
    );
    const selected = order.map(name => positions[name]).find(fits)
      || positions[order[0]];
    tooltip.style.left = `${clamp(selected.left, VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN)}px`;
    tooltip.style.top = `${clamp(selected.top, VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN)}px`;
  }

  function schedulePositionUpdate() {
    if (state.phase !== "tour" || state.positionFrame) return;
    state.positionFrame = window.requestAnimationFrame(() => {
      state.positionFrame = 0;
      updateSpotlightGeometry();
    });
  }

  function clearTarget() {
    if (!state.target) return;
    state.target.classList.remove("customer-tour-active-target");
    if (state.previousDescribedBy === null) {
      state.target.removeAttribute("aria-describedby");
    } else {
      state.target.setAttribute("aria-describedby", state.previousDescribedBy);
    }
    state.target = null;
    state.previousDescribedBy = null;
  }

  function setTarget(target) {
    clearTarget();
    state.target = target;
    state.previousDescribedBy = target.getAttribute("aria-describedby");
    target.setAttribute("aria-describedby", "customer-tour-tooltip-description");
    target.classList.add("customer-tour-active-target");
  }

  function scrollSidebarTargetIntoView(target) {
    const { sidebar } = elements();
    if (!sidebar || !sidebar.contains(target)) return;
    const desiredTop = target.offsetTop - (sidebar.clientHeight - target.offsetHeight) / 2;
    sidebar.scrollTo({
      top: Math.max(0, desiredTop),
      behavior: prefersReducedMotion() ? "auto" : "smooth"
    });
  }

  function scrollPageTargetIntoView(target) {
    const rect = target.getBoundingClientRect();
    const availableHeight = window.innerHeight - 32;
    const fullyVisible = rect.top >= 16 && rect.bottom <= window.innerHeight - 16;
    if (fullyVisible) return;
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: rect.height > availableHeight ? "start" : "center",
      inline: "nearest"
    });
  }

  async function prepareTarget(step, target) {
    if (step.sidebar) {
      if (isMobileLayout()) {
        toggleCustomerSidebar(true, { returnFocus: false });
        await waitForLayout(220);
      }
      scrollSidebarTargetIntoView(target);
      await waitForLayout(240);
      return;
    }

    if (isMobileLayout()) {
      closeCustomerSidebar({ returnFocus: false });
      await waitForLayout(220);
    }
    scrollPageTargetIntoView(target);
    await waitForLayout(280);
  }

  async function showStep(index, { focus = true } = {}) {
    if (state.phase !== "tour") return;
    const renderToken = ++state.renderToken;
    const nextIndex = clamp(index, 0, state.steps.length - 1);
    const step = state.steps[nextIndex];
    if (!step) return;
    const target = document.querySelector(step.selector);
    if (!target) {
      state.steps = availableSteps();
      if (state.steps.length) void showStep(Math.min(nextIndex, state.steps.length - 1), { focus });
      else dismissTour("skipped");
      return;
    }

    state.index = nextIndex;
    const { layer, title, description, progress, back, next, tooltip } = elements();
    if (!layer || !title || !description || !progress || !back || !next || !tooltip) return;
    layer.hidden = false;
    layer.setAttribute("aria-hidden", "false");
    layer.classList.add("is-positioning");

    title.textContent = step.title;
    description.textContent = step.description;
    progress.textContent = `${nextIndex + 1} of ${state.steps.length}`;
    back.classList.toggle("is-hidden", nextIndex === 0);
    back.disabled = nextIndex === 0;
    next.textContent = nextIndex === state.steps.length - 1 ? "Finish" : "Next";

    await prepareTarget(step, target);
    if (state.phase !== "tour" || renderToken !== state.renderToken) return;
    setTarget(target);
    updateSpotlightGeometry();
    layer.classList.remove("is-positioning");
    if (focus) next.focus();
  }

  function rememberInitialViewState(focusTarget = null) {
    const { view, sidebar } = elements();
    state.initialWindowX = window.scrollX;
    state.initialWindowY = window.scrollY;
    state.initialSidebarScrollTop = sidebar?.scrollTop || 0;
    state.initialSidebarOpen = Boolean(view?.classList.contains("customer-nav-open"));
    state.initialFocus = focusTarget instanceof HTMLElement ? focusTarget : null;
  }

  function restoreInitialViewState() {
    const { view, sidebar } = elements();
    if (sidebar) sidebar.scrollTop = state.initialSidebarScrollTop;
    if (isMobileLayout()) {
      toggleCustomerSidebar(state.initialSidebarOpen, { returnFocus: false });
    } else {
      view?.classList.remove("customer-nav-open");
      document.body.classList.remove("customer-nav-lock");
    }
    window.scrollTo({ left: state.initialWindowX, top: state.initialWindowY, behavior: "auto" });
    const fallbackFocus = isMobileLayout()
      ? view?.querySelector(".customer-menu-toggle")
      : document.getElementById("cnav-dashboard");
    const focusTarget = state.initialFocus?.isConnected && state.initialFocus.getClientRects().length
      ? state.initialFocus
      : fallbackFocus;
    state.initialFocus = null;
    window.requestAnimationFrame(() => focusTarget?.focus());
  }

  function teardownSpotlight({ restoreView = true } = {}) {
    const { layer } = elements();
    state.renderToken += 1;
    clearTarget();
    if (state.positionFrame) window.cancelAnimationFrame(state.positionFrame);
    state.positionFrame = 0;
    layer?.classList.remove("is-positioning");
    if (layer) {
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
    }
    document.body.classList.remove("customer-tour-active");
    if (restoreView) restoreInitialViewState();
  }

  function startTour() {
    if (!isDashboardVisible()) return;
    state.steps = availableSteps();
    if (!state.steps.length) return;
    const { welcome, complete } = elements();
    const welcomeWasOpen = Boolean(welcome?.classList.contains("open"));
    const focusReturn = welcomeWasOpen
      ? document.getElementById("cnav-dashboard")
      : state.manualReplayPending
        ? document.querySelector('[aria-controls="profile-drop-c"]')
        : document.activeElement;
    if (welcomeWasOpen) deactivateCustomerDialog(welcome, { returnFocus: false });
    if (complete?.classList.contains("open")) deactivateCustomerDialog(complete, { returnFocus: false });
    rememberInitialViewState(focusReturn);
    state.phase = "tour";
    state.index = 0;
    document.body.classList.add("customer-tour-active");
    void showStep(0);
  }

  function showWelcome() {
    if (!isDashboardVisible() || state.phase !== "idle") return;
    const { welcome, welcomeStart } = elements();
    if (!welcome || !welcomeStart) return;
    state.phase = "welcome";
    activateCustomerDialog(welcome, welcomeStart);
  }

  function showCompletion() {
    const { complete, finish } = elements();
    teardownSpotlight();
    state.phase = "complete";
    activateCustomerDialog(complete, finish);
  }

  function dismissTour(status = "skipped") {
    const { welcome, complete } = elements();
    window.clearTimeout(state.autoPromptTimer);
    state.autoPromptTimer = 0;
    if (state.phase === "tour") teardownSpotlight();
    if (welcome?.classList.contains("open")) deactivateCustomerDialog(welcome);
    if (complete?.classList.contains("open")) deactivateCustomerDialog(complete);
    state.phase = "idle";
    storeStatus(status);
  }

  function nextStep() {
    if (state.phase !== "tour") return;
    if (state.index >= state.steps.length - 1) {
      showCompletion();
      return;
    }
    void showStep(state.index + 1);
  }

  function previousStep() {
    if (state.phase !== "tour" || state.index === 0) return;
    void showStep(state.index - 1);
  }

  function replayTour(event) {
    event?.preventDefault();
    const key = storageKey();
    if (!key) return;
    state.autoPromptedKey = key;
    state.manualReplayPending = true;
    closeAllDrops();
    custNav("dashboard");
    window.setTimeout(() => {
      startTour();
      state.manualReplayPending = false;
    }, prefersReducedMotion() ? 40 : 120);
  }

  function onDashboardRendered() {
    window.clearTimeout(state.autoPromptTimer);
    state.autoPromptTimer = window.setTimeout(() => {
      const key = storageKey();
      if (
        !key ||
        state.manualReplayPending ||
        state.phase !== "idle" ||
        state.autoPromptedKey === key ||
        readStoredStatus()
      ) {
        return;
      }
      state.autoPromptedKey = key;
      showWelcome();
    }, prefersReducedMotion() ? 50 : 260);
  }

  function trapTooltipFocus(event) {
    const { tooltip } = elements();
    if (!tooltip || state.phase !== "tour" || event.key !== "Tab") return;
    const focusable = [...tooltip.querySelectorAll("button:not([disabled]):not([hidden]), [tabindex]:not([tabindex='-1']):not([hidden])")]
      .filter(element => element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleKeydown(event) {
    if (event.key === "Escape" && state.phase !== "idle") {
      event.preventDefault();
      event.stopImmediatePropagation();
      dismissTour("skipped");
      return;
    }
    trapTooltipFocus(event);
  }

  function handleProtectedTargetClick(event) {
    if (state.phase !== "tour" || !event.target.closest?.("[data-tour]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function handleResize() {
    if (state.phase !== "tour") return;
    window.clearTimeout(state.resizeTimer);
    state.resizeTimer = window.setTimeout(() => {
      if (state.phase === "tour") void showStep(state.index, { focus: false });
    }, 140);
  }

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    const { welcomeStart, welcomeSkip, back, next, skip, finish, replay } = elements();
    welcomeStart?.addEventListener("click", startTour);
    welcomeSkip?.addEventListener("click", () => dismissTour("skipped"));
    back?.addEventListener("click", previousStep);
    next?.addEventListener("click", nextStep);
    skip?.addEventListener("click", () => dismissTour("skipped"));
    finish?.addEventListener("click", () => dismissTour("completed"));
    replay?.addEventListener("click", replayTour);
    document.addEventListener("keydown", handleKeydown, true);
    document.addEventListener("click", handleProtectedTargetClick, true);
    window.addEventListener("scroll", schedulePositionUpdate, true);
    window.addEventListener("resize", handleResize);
  }

  globalThis.CustomerDashboardTour = Object.freeze({
    onDashboardRendered,
    replay: replayTour,
    steps: customerTourSteps
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();
