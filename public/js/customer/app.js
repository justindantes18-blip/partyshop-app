



// ============================================================
// YU'S PARTY SHOP v3 — FULL SIMULATION + CHATBOT + CONFIRM
// ============================================================

// -- VIEW STATE ----------------------------------------------
let currentUser=null;
let chartInstances={};
// -- VIEW SWITCHING ------------------------------------------
function switchView(view, section){
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

  const viewEl = document.getElementById('view-' + view);
  if (viewEl) viewEl.classList.add('active');

if (view === 'auth') {
  resetAuthForms();
  hideChatbot();
  showAuthSection(section || 'login');
  return;
}

  if (view === 'admin') {
    currentUser = 'admin';
    adminNav(section || 'dashboard');
    hideChatbot();
    return;
  }

 if (view === 'customer') {
  if (!getLoggedInCustomer()) {
    switchView("auth", "login");
    return;
  }
  currentUser = 'customer';
  custNav(section || 'dashboard');
  showChatbotFab();
  return;
}

 if (view === 'guest') {
  currentUser = null;
  showChatbotFab();
  showSection('guest', section || 'home');
}
}

function goBackToHome(){
  clearAuthFields();
  switchView('guest');
  showSection('guest','home');
}




function setGuestExploreOpen(isOpen) {
  const explore = document.querySelector("#view-guest .guest-explore");
  const trigger = document.getElementById("guest-explore-trigger");
  const menu = document.getElementById("guest-explore-menu");
  if (!explore || !trigger || !menu) return;

  explore.classList.toggle("is-open", isOpen);
  trigger.setAttribute("aria-expanded", String(isOpen));
  menu.setAttribute("aria-hidden", String(!isOpen));
}

function toggleGuestExplore() {
  const trigger = document.getElementById("guest-explore-trigger");
  setGuestExploreOpen(trigger?.getAttribute("aria-expanded") !== "true");
}

function setGuestMobileNavOpen(isOpen) {
  const nav = document.querySelector("#view-guest .guest-nav");
  const trigger = document.getElementById("guest-mobile-nav-toggle");
  const menu = document.getElementById("guest-nav-menu");
  if (!nav || !trigger || !menu) return;

  nav.classList.toggle("is-mobile-open", isOpen);
  menu.classList.toggle("is-open", isOpen);
  trigger.setAttribute("aria-expanded", String(isOpen));
  trigger.setAttribute("aria-label", isOpen ? "Close public navigation" : "Open public navigation");
  trigger.querySelector(".material-symbols-rounded").textContent = isOpen ? "close" : "menu";

  if (!isOpen) setGuestExploreOpen(false);
}

function toggleGuestMobileNav() {
  const trigger = document.getElementById("guest-mobile-nav-toggle");
  setGuestMobileNavOpen(trigger?.getAttribute("aria-expanded") !== "true");
}

function closeGuestNavigation({ restoreFocus = false } = {}) {
  const exploreTrigger = document.getElementById("guest-explore-trigger");
  const mobileTrigger = document.getElementById("guest-mobile-nav-toggle");
  const focusTarget = mobileTrigger?.getAttribute("aria-expanded") === "true"
    ? mobileTrigger
    : exploreTrigger?.getAttribute("aria-expanded") === "true" ? exploreTrigger : null;

  setGuestMobileNavOpen(false);
  setGuestExploreOpen(false);
  if (restoreFocus) focusTarget?.focus();
}

const GUEST_CATEGORY_CAROUSEL_DELAY = 3100;

function initGuestScrollReveal() {
  const home =
    document.getElementById("guest-home");

  if (
    !home ||
    home.dataset.scrollRevealReady === "true"
  ) {
    return;
  }

  home.dataset.scrollRevealReady = "true";

  const revealItems = [
    ...home.querySelectorAll(
      ".lp-reveal, " +
      ".lp-reveal-left, " +
      ".lp-reveal-right"
    )
  ];

  if (!revealItems.length) {
    return;
  }

  const reducedMotion =
    window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

  if (
    reducedMotion ||
    !("IntersectionObserver" in window)
  ) {
    revealItems.forEach(item => {
      item.classList.add("is-visible");
    });

    return;
  }

  home.classList.add("motion-ready");

  const revealObserver =
    new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) {
            return;
          }

          entry.target.classList.add(
            "is-visible"
          );

          revealObserver.unobserve(
            entry.target
          );
        });
      },
      {
        threshold: 0.14,
        rootMargin: "0px 0px -8% 0px"
      }
    );

  revealItems.forEach(item => {
    revealObserver.observe(item);
  });
}

const guestCategoryCarouselState = {
  index: 0,
  timer: null,
  touchStartX: null,
  touchStartY: null,
  touchMoved: false,
  suppressClickUntil: 0,
  isHovered: false,
  isControlPressed: false,
  initialized: false
};

function stopGuestCategoryCarouselAutoplay() {
  window.clearTimeout(guestCategoryCarouselState.timer);
  guestCategoryCarouselState.timer = null;
}

function startGuestCategoryCarouselAutoplay() {
  stopGuestCategoryCarouselAutoplay();

  const carousel = document.getElementById("guest-category-carousel");
  const home = document.getElementById("guest-home");
  const guestView = document.getElementById("view-guest");
  const reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

  if (
    !carousel ||
    !home ||
    !guestView?.classList.contains("active") ||
    home.style.display === "none" ||
    document.hidden ||
    reducedMotion
  ) {
    return;
  }

  if (
    guestCategoryCarouselState.isHovered ||
    guestCategoryCarouselState.isControlPressed ||
    guestCategoryCarouselState.touchStartX !== null
  ) {
    return;
  }

  guestCategoryCarouselState.timer = window.setTimeout(() => {
    guestCategoryCarouselState.timer = null;

    if (
      guestCategoryCarouselState.isHovered ||
      guestCategoryCarouselState.isControlPressed ||
      document.hidden ||
      !document
        .getElementById("view-guest")
        ?.classList.contains("active")
    ) {
      return;
    }

    moveGuestCategoryCarousel(1, { announce: false });
  }, GUEST_CATEGORY_CAROUSEL_DELAY);
}

function restartGuestCategoryCarouselAutoplay() {
  stopGuestCategoryCarouselAutoplay();
  startGuestCategoryCarouselAutoplay();
}

function syncGuestCategoryCarouselHeight() {
  const carousel = document.getElementById("guest-category-carousel");
  const viewport = carousel?.querySelector(".lp-category-carousel-viewport");
  const activeSlide = carousel?.querySelector("[data-category-slide].is-active");
  if (!viewport || !activeSlide) return;

  window.requestAnimationFrame(() => {
    viewport.style.height = `${Math.ceil(activeSlide.offsetHeight) + 56}px`;
  });
}

function updateGuestCategoryCarousel({ announce = true } = {}) {
  const carousel = document.getElementById("guest-category-carousel");
  if (!carousel) return;

  const slides = [...carousel.querySelectorAll("[data-category-slide]")];
  const dots = [...carousel.querySelectorAll(".lp-carousel-dots button")];
  const track = carousel.querySelector(".lp-category-carousel-track");
  if (!slides.length || !track) return;

  const index = ((guestCategoryCarouselState.index % slides.length) + slides.length) % slides.length;
  guestCategoryCarouselState.index = index;

  slides.forEach((slide, slideIndex) => {
    const isActive = slideIndex === index;
    const forwardDistance = (slideIndex - index + slides.length) % slides.length;
    const position = isActive
      ? "active"
      : forwardDistance === 1
        ? "next"
        : forwardDistance === slides.length - 1
          ? "previous"
          : "rear";
    const isVisible = position !== "rear";
    const title = slide.querySelector("h3")?.textContent?.trim() || "Category";

    slide.classList.toggle("is-active", isActive);
    slide.classList.toggle("is-previous", position === "previous");
    slide.classList.toggle("is-next", position === "next");
    slide.classList.toggle("is-rear", position === "rear");
    slide.dataset.carouselPosition = position;
    slide.tabIndex = isVisible ? 0 : -1;
    slide.setAttribute("aria-hidden", String(!isVisible));
    slide.setAttribute("aria-current", String(isActive));
    slide.setAttribute(
      "aria-label",
      `${title}, category ${slideIndex + 1} of ${slides.length}. ${isActive ? `Select to explore ${title.toLowerCase()}.` : `Select to bring ${title.toLowerCase()} to the front.`}`
    );
    slide.querySelectorAll("button, a").forEach(control => {
      control.tabIndex = isActive ? 0 : -1;
    });
  });

  dots.forEach((dot, dotIndex) => {
    const isActive = dotIndex === index;
    dot.classList.toggle("is-active", isActive);
    dot.setAttribute("aria-current", String(isActive));
  });

  if (announce) {
    const title = slides[index].querySelector("h3")?.textContent?.trim() || "Category";
    const status = document.getElementById("guest-category-carousel-status");
    if (status) status.textContent = `${title}, slide ${index + 1} of ${slides.length}`;
  }

  syncGuestCategoryCarouselHeight();
}

function setGuestCategoryCarouselSlide(index, options = {}) {
  guestCategoryCarouselState.index = Number(index) || 0;
  updateGuestCategoryCarousel(options);
  restartGuestCategoryCarouselAutoplay();
}

function moveGuestCategoryCarousel(direction, options = {}) {
  setGuestCategoryCarouselSlide(guestCategoryCarouselState.index + Number(direction || 0), options);
}

function activateGuestCategorySlide(slide) {
  const carousel = document.getElementById("guest-category-carousel");
  if (!carousel || !slide) return;

  const slides = [...carousel.querySelectorAll("[data-category-slide]")];
  const slideIndex = slides.indexOf(slide);
  if (slideIndex < 0) return;
  if (slideIndex !== guestCategoryCarouselState.index) {
    setGuestCategoryCarouselSlide(slideIndex);
    return;
  }

  const route = slide.dataset.categoryRoute;
  if (route) showSection("guest", route);
}

function initGuestCategoryCarousel() {
  const carousel = document.getElementById("guest-category-carousel");
  if (!carousel || guestCategoryCarouselState.initialized) return;
  guestCategoryCarouselState.initialized = true;
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  carousel.addEventListener("keydown", event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      moveGuestCategoryCarousel(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }

    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("button, a")) return;
    const slide = event.target.closest("[data-category-slide]");
    if (!slide || slide.getAttribute("aria-hidden") === "true") return;
    event.preventDefault();
    activateGuestCategorySlide(slide);
  });
  carousel.addEventListener("click", event => {
    const moveControl = event.target.closest("[data-carousel-move]");
    if (moveControl && carousel.contains(moveControl)) {
      event.stopPropagation();
      moveGuestCategoryCarousel(Number(moveControl.dataset.carouselMove));
      if (event.detail > 0) window.setTimeout(() => moveControl.blur(), 0);
      return;
    }

    const dotControl = event.target.closest("[data-carousel-slide]");
    if (dotControl && carousel.contains(dotControl)) {
      event.stopPropagation();
      setGuestCategoryCarouselSlide(Number(dotControl.dataset.carouselSlide));
      if (event.detail > 0) window.setTimeout(() => dotControl.blur(), 0);
      return;
    }

    const slide = event.target.closest("[data-category-slide]");
    if (!slide || slide.getAttribute("aria-hidden") === "true") return;
    if (Date.now() < guestCategoryCarouselState.suppressClickUntil) {
      event.preventDefault();
      return;
    }

    if (event.target.closest("[data-category-cta]")) {
      event.stopPropagation();
    }
    activateGuestCategorySlide(slide);
  });
    carousel.addEventListener("mouseenter", () => {
      guestCategoryCarouselState.isHovered = true;
      stopGuestCategoryCarouselAutoplay();
    });

    carousel.addEventListener("mouseleave", () => {
      guestCategoryCarouselState.isHovered = false;
      restartGuestCategoryCarouselAutoplay();
});
  carousel.addEventListener("touchstart", event => {
    guestCategoryCarouselState.touchStartX = event.changedTouches[0]?.clientX ?? null;
    guestCategoryCarouselState.touchStartY = event.changedTouches[0]?.clientY ?? null;
    guestCategoryCarouselState.touchMoved = false;
    stopGuestCategoryCarouselAutoplay();
  }, { passive: true });
  carousel.addEventListener("touchmove", event => {
    const touch = event.changedTouches[0];
    if (!touch || guestCategoryCarouselState.touchStartX === null || guestCategoryCarouselState.touchStartY === null) return;
    const distanceX = touch.clientX - guestCategoryCarouselState.touchStartX;
    const distanceY = touch.clientY - guestCategoryCarouselState.touchStartY;
    if (Math.abs(distanceX) > 12 && Math.abs(distanceX) > Math.abs(distanceY)) {
      guestCategoryCarouselState.touchMoved = true;
    }
  }, { passive: true });
  carousel.addEventListener("touchend", event => {
    const startX = guestCategoryCarouselState.touchStartX;
    const startY = guestCategoryCarouselState.touchStartY;
    guestCategoryCarouselState.touchStartX = null;
    guestCategoryCarouselState.touchStartY = null;
    if (startX === null || startY === null) {
      startGuestCategoryCarouselAutoplay();
      return;
    }
    const touch = event.changedTouches[0];
    const distanceX = (touch?.clientX ?? startX) - startX;
    const distanceY = (touch?.clientY ?? startY) - startY;
    const wasHorizontalDrag = guestCategoryCarouselState.touchMoved;
    if (Math.abs(distanceX) >= 45 && Math.abs(distanceX) > Math.abs(distanceY)) {
      guestCategoryCarouselState.suppressClickUntil = Date.now() + 400;
      moveGuestCategoryCarousel(distanceX > 0 ? -1 : 1);
    } else {
      if (wasHorizontalDrag) guestCategoryCarouselState.suppressClickUntil = Date.now() + 400;
      startGuestCategoryCarouselAutoplay();
    }
    guestCategoryCarouselState.touchMoved = false;
  }, { passive: true });
  carousel.addEventListener("touchcancel", () => {
    guestCategoryCarouselState.touchStartX = null;
    guestCategoryCarouselState.touchStartY = null;
    guestCategoryCarouselState.touchMoved = false;
    startGuestCategoryCarouselAutoplay();
  }, { passive: true });
carousel.querySelectorAll("[data-carousel-move]").forEach(control => {
  const pressControl = event => {
    event.stopPropagation();
    guestCategoryCarouselState.isControlPressed = true;
    stopGuestCategoryCarouselAutoplay();
  };

  const releaseControl = event => {
    event?.stopPropagation();
    guestCategoryCarouselState.isControlPressed = false;

    if (!guestCategoryCarouselState.isHovered) {
      restartGuestCategoryCarouselAutoplay();
    }
  };

  control.addEventListener("pointerdown", pressControl);
  control.addEventListener("pointerup", releaseControl);
  control.addEventListener("pointercancel", releaseControl);

  control.addEventListener("keydown", event => {
    if (
      (event.key === "Enter" || event.key === " ") &&
      !event.repeat
    ) {
      guestCategoryCarouselState.isControlPressed = true;
      stopGuestCategoryCarouselAutoplay();
    }
  });

  control.addEventListener("keyup", event => {
    if (event.key === "Enter" || event.key === " ") {
      guestCategoryCarouselState.isControlPressed = false;

      if (!guestCategoryCarouselState.isHovered) {
        restartGuestCategoryCarouselAutoplay();
      }
    }
  });
});
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopGuestCategoryCarouselAutoplay();
    else startGuestCategoryCarouselAutoplay();
  });
  reducedMotionQuery.addEventListener?.("change", event => {
    if (event.matches) stopGuestCategoryCarouselAutoplay();
    else startGuestCategoryCarouselAutoplay();
  });
  carousel.querySelectorAll("img").forEach(image => {
    if (!image.complete) image.addEventListener("load", syncGuestCategoryCarouselHeight, { once: true });
  });
  window.addEventListener("resize", syncGuestCategoryCarouselHeight);

  updateGuestCategoryCarousel({ announce: false });
  startGuestCategoryCarouselAutoplay();
}

function showSection(view, sec) {
  if (view !== 'guest') return;

  ['home', 'products', 'rentals', 'services', 'budget', 'packages', 'checkout'].forEach(s => {
    const el = document.getElementById('guest-' + s);
    if (el) el.style.display = (s === sec) ? 'block' : 'none';
  });

  ['home', 'products', 'rentals', 'services', 'budget', 'packages'].forEach(s => {
    const el = document.getElementById('gnav-' + s);
    if (el) el.classList.toggle('active', s === sec);
  });

  const catalogueSections = ['products', 'rentals', 'services', 'packages'];
  document.getElementById('guest-explore-trigger')?.classList.toggle('active', catalogueSections.includes(sec));
  closeGuestNavigation();

  if (!guestCatalogLoaded) {
    loadGuestCatalog();
  }

  if (sec === 'products') renderGuestProducts();
  if (sec === 'rentals') renderGuestRentals();
  if (sec === 'services') renderGuestServices();
  if (sec === 'packages') renderGuestPackages();
  if (sec === 'checkout') renderCheckout();
  if (sec === 'home') {
    startGuestCategoryCarouselAutoplay();
  } else {
    stopGuestCategoryCarouselAutoplay();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function escHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

function checkAvailability(){
  const d=document.getElementById('co-date')?.value;
  const msg=document.getElementById('avail-msg');
  if(!msg)return;
  msg.style.display='block';
  const booked=DB.bookings().map(b=>b.date);
  msg.innerHTML=booked.includes(d)? `<span class="avail-no"><span class="material-symbols-rounded">event_busy</span> Fully Booked on this date. Please choose another.</span>`
: d ? `<span class="avail-ok"><span class="material-symbols-rounded">check_circle</span> Date is available!</span>` : '';
}

function buildCheckoutServiceLine(item = {}) {
  const serviceId = positiveCartInteger(item.service_id);
  if (!serviceId) return null;
  return {
    item_type: "event_service",
    service_id: serviceId,
    qty: 1
  };
}

function buildTrustedCheckoutSubmissionLines(
  composition,
  {
    selectedAddons = getSelectedCheckoutAddons(),
    additionalStructuredServices = []
  } = {}
) {
  const bookingItems = Array.isArray(composition?.bookingItems) ? composition.bookingItems : [];
  const saleItems = Array.isArray(composition?.saleItems) ? composition.saleItems : [];
  const addons = Array.isArray(selectedAddons) ? selectedAddons : [];
  const bookingInventoryItems = buildBookingCheckoutItems([...bookingItems, ...addons]);
  const bookingPhysicalAddons = [
    ...(Array.isArray(composition?.eventAddonItems) ? composition.eventAddonItems : []),
    ...addons
  ]
    .filter(item =>
      String(item.item_type || "").toLowerCase() === "event_addon" &&
      positiveCartInteger(item.inventory_id) &&
      positiveCartInteger(item.qty)
    )
    .map(item => ({
      inventory_id: positiveCartInteger(item.inventory_id),
      variant_id: positiveCartInteger(item.variant_id) || null,
      qty: positiveCartInteger(item.qty),
      item_type: "event_addon"
    }));
  const serviceCandidates = [
    ...(Array.isArray(composition?.serviceItems) ? composition.serviceItems : []),
    ...addons.filter(item => String(item.item_type || "").toLowerCase() === "event_service")
  ];
  const serviceAddonLinesById = new Map();
  const structuredById = new Map();
  const primaryServiceIds = new Set(
    (Array.isArray(composition?.serviceItems) ? composition.serviceItems : [])
      .map(getCheckoutServiceId)
      .filter(Boolean)
  );

  serviceCandidates.forEach(item => {
    const line = buildCheckoutServiceLine(item);
    if (!line) return;
    if (String(item.item_type || "").toLowerCase() === "event_service" && addons.includes(item)) {
      serviceAddonLinesById.set(line.service_id, line);
    }
    const configured = item.host_selection && typeof item.host_selection === "object"
      ? { ...normalizeServiceDurationSelection(item.host_selection, item), service_id: line.service_id }
      : {
          service_id: line.service_id,
          category: normalizeServiceCategoryName(item.category || "")
        };
    structuredById.set(line.service_id, configured);
  });

  (Array.isArray(additionalStructuredServices) ? additionalStructuredServices : []).forEach(service => {
    const serviceId = positiveCartInteger(service?.service_id);
    if (serviceId) {
      primaryServiceIds.add(serviceId);
      structuredById.set(serviceId, { ...normalizeServiceDurationSelection(service, service), service_id: serviceId });
    }
  });

  primaryServiceIds.forEach(serviceId => serviceAddonLinesById.delete(serviceId));

  return {
    bookingInventoryItems,
    bookingPhysicalAddons,
    bookingServiceAddons: [...serviceAddonLinesById.values()],
    primaryServiceIds: [...primaryServiceIds],
    structuredServices: [...structuredById.values()],
    salesOrderItems: buildSalesCheckoutItems(saleItems)
  };
}

async function completeBookingCheckoutFromCustomerPage() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  const rentalOnly = isRentalOnlyCart(cart);

  const date = dateOnly(document.getElementById("cco-date")?.value);
  const selectedEndDate = dateOnly(document.getElementById("cco-end-date")?.value);
  const endDate = selectedEndDate || date;
  const eventStartTime = document.getElementById("cco-start-time")?.value || "";
  const eventType = document.getElementById("cco-event-type")?.value || "";
  const cateringGuestsValidation = validateCheckoutCateringGuests();
  const guestCount = cateringGuestsValidation.value;
  const venueAddress = document.getElementById("cco-venue-address")?.value?.trim() || "";
  const notes = document.getElementById("cco-notes")?.value?.trim() || "";

  if (!cart.length) {
    showToast("error", "No booking selection yet.");
    return;
  }

  if (composition.mode === "sale") {
    showToast("error", "Shop items must use Order Payment.");
    setCheckoutMode("sale");
    custNav("checkout");
    return;
  }

  for (const [fieldId, message] of [
    ["cco-name", "Your customer name is required."],
    ["cco-email", "Your email address is required."],
    ["cco-phone", "Your phone number is required."]
  ]) {
    if (!document.getElementById(fieldId)?.value.trim()) {
      showCheckoutValidationError(message, fieldId);
      return;
    }
  }

  if (!date) {
    showCheckoutValidationError(rentalOnly ? "Please select a rental start date." : "Please select an event start date.", "cco-date");
    return;
  }

  if (rentalOnly && !selectedEndDate) {
    showCheckoutValidationError("Please select a rental end date.", "cco-end-date");
    return;
  }

  if (endDate < date) {
    showCheckoutValidationError("End date cannot be earlier than start date.", "cco-end-date");
    return;
  }

  if (!eventStartTime) {
    showCheckoutValidationError("Please select the event start time.", "cco-start-time");
    return;
  }
  const eventTimeCheck = validateEventStartTime(date, eventStartTime);
  if (!eventTimeCheck.ok) {
    showCheckoutValidationError(eventTimeCheck.message, "cco-start-time");
    return;
  }

  if (!rentalOnly) {
    const bookedSet = buildBookedDateSet(DB.bookings());
    const requestedDates = dateListInclusive(date, endDate);
    const blockedDates = requestedDates.filter(d => bookedSet.has(d));

    if (blockedDates.length) {
      showToast("error", `Some selected dates are unavailable: ${blockedDates.join(", ")}`);
      return;
    }
  }

  if (isPastBookingDate(date)) {
    showToast("error", "Past dates are not allowed. Please choose today or a future date.");
    return;
  }

  const eventTypeValidation = validateCheckoutSupportedEventTypeSelection(eventType);
  if (!eventTypeValidation.ok) {
    showCheckoutValidationError(eventTypeValidation.message, "cco-event-type");
    showCustomAlert(eventTypeValidation.message, "Check Event Type");
    return;
  }

  if (rentalOnly && document.getElementById("cco-avail-msg")?.dataset.available !== "1") {
    showCheckoutValidationError("Please choose an available rental date range.", "cco-date");
    return;
  }

  const packageConfigValidation = getActiveDirectPackageBooking()
    ? validateCheckoutPackageConfiguration()
    : { ok: true, config: emptyCheckoutPackageConfiguration() };
  if (!packageConfigValidation.ok) return;
  const packageConfig = packageConfigValidation.config;
  const selectedAddons = getSelectedCheckoutAddons();
  const hostFiles = [];
  const packageStructuredServices = (packageConfig.structuredServices || []).map(service => {
    const trustedEntry = { ...service };
    if (Number.isInteger(Number(trustedEntry.reference_image_index)) && packageConfig.structuredFiles[Number(trustedEntry.reference_image_index)]) {
      trustedEntry.reference_image_index = hostFiles.length;
      hostFiles.push(packageConfig.structuredFiles[Number(service.reference_image_index)]);
    }
    return trustedEntry;
  });
  const submissionLines = buildTrustedCheckoutSubmissionLines(composition, {
    selectedAddons,
    additionalStructuredServices: packageStructuredServices
  });
  const packageServiceIds = new Set(packageStructuredServices.map(service => positiveCartInteger(service.service_id)).filter(Boolean));
  const structuredServices = submissionLines.structuredServices;
  const standaloneCateringDishes = structuredServices
    .filter(service => normalizeServiceCategoryName(service.category || "") === "Catering")
    .map(service => ({
      package_id: null,
      service_id: positiveCartInteger(service.service_id),
      service_name: service.service_name || "Catering service",
      dish_groups: Array.isArray(service.dish_groups) ? service.dish_groups : [],
      dishes: (Array.isArray(service.dish_groups) ? service.dish_groups : []).flatMap(group => group.dishes || [])
    }));
  const standaloneServiceOptions = Object.fromEntries(structuredServices
    .filter(service => normalizeServiceCategoryName(service.category || "") === "Catering")
    .map(service => [`service:${positiveCartInteger(service.service_id)}`, {
      service_id: positiveCartInteger(service.service_id),
      service_name: service.service_name || "Catering service",
      serving_style_id: positiveCartInteger(service.serving_style_id) || null,
      serving_style_name: service.serving_style_name || ""
    }]));
  const checkoutCateringDishes = [...packageConfig.selectedDishes, ...standaloneCateringDishes];
  const checkoutServiceOptions = { ...packageConfig.serviceOptions, ...standaloneServiceOptions };
  structuredServices.forEach(service => {
    if (packageServiceIds.has(positiveCartInteger(service.service_id))) return;
    const file = hostReferenceFiles.get(Number(service.service_id));
    if (!file) return;
    service.reference_image_index = hostFiles.length;
    hostFiles.push(file);
  });
  if (!cateringGuestsValidation.ok) {
    showCustomAlert(cateringGuestsValidation.message, "Check Catering Guest Count");
    return;
  }

  if (!venueAddress) {
    showCheckoutValidationError("Please enter the event venue/address.", "cco-venue-address");
    return;
  }

  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!loggedInUser || loggedInUser.role !== "customer") {
    if (customerUnauthorizedHandled) return;
    showToast("error", "Please log in first.");
    return;
  }

  const cartSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const addonsTotal = getCheckoutAddonsTotal(selectedAddons);
  const packageAdditionalTotal = Number(packageConfig.additionalTotal || 0);
  const total = cartSubtotal + addonsTotal + packageAdditionalTotal;

  if (total <= 0) {
    showToast("error", "Invalid booking total.");
    return;
  }

  const itemNames = cart.map(c => `${c.name} x${c.qty}`).join(", ");
  const packageCartItem = cart.find(c => c.type === "package" || Number(c.package_id || 0));
  const finalPackageName = notes
    ? `${itemNames} | Venue: ${venueAddress} | Notes: ${notes}`.substring(0, 255)
    : `${itemNames} | Venue: ${venueAddress}`.substring(0, 255);

  const agreedTerms = Boolean(document.getElementById("cco-agree-terms")?.checked);
  const agreedPartial = agreedTerms;
  if (!agreedTerms) {
    showCheckoutValidationError(`Please confirm: ${getCheckoutAgreementCopy("booking")}`, "cco-agree-terms");
    return;
  }

  const bookingItems = submissionLines.bookingInventoryItems;
  const submittedEventAddons = [
    ...submissionLines.bookingPhysicalAddons,
    ...submissionLines.bookingServiceAddons
  ];
  const hasPreparedBookingLines = Boolean(
    packageCartItem ||
    bookingItems.length ||
    submittedEventAddons.length ||
    structuredServices.length
  );
  if (composition.hasBookingItems && !hasPreparedBookingLines) {
    showCustomAlert(
      "We could not prepare one of your booking items. Refresh the cart and try again.",
      "Review Booking Items"
    );
    return;
  }
  const finalAvailabilityItems = rentalOnly
    ? buildRentalAvailabilityItems(cart, submissionLines.bookingPhysicalAddons)
    : [...bookingItems, ...submissionLines.bookingPhysicalAddons];

  // Pre-flight availability check before creating the booking
  if (finalAvailabilityItems.length) {
    const availabilityMessage = document.getElementById("cco-avail-msg");
    if (rentalOnly && availabilityMessage) {
      rentalAvailabilityRequestId += 1;
      availabilityMessage.dataset.available = "checking";
      availabilityMessage.innerHTML = '<span class="avail-checking">Checking rental availability...</span>';
      syncCustomerCheckoutPaymentState();
    }
    try {
      const availRes = await fetch("/api/check-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_date: date,
          event_end_date: endDate,
          items: finalAvailabilityItems
        })
      });
      const availData = await availRes.json();
      if (!availRes.ok || !availData.available) {
        const blockedReasons = Array.isArray(availData.blocked_items)
          ? availData.blocked_items.map(item => String(item?.reason || "").trim()).filter(Boolean)
          : [];
        if (rentalOnly && availabilityMessage) {
          availabilityMessage.dataset.available = "0";
          availabilityMessage.innerHTML = `<span class="avail-no">${(blockedReasons.length
            ? blockedReasons
            : ["Some selected rental items are unavailable for the selected dates."])
            .map(message => escHtml(message)).join("<br>")}</span>`;
          syncCustomerCheckoutPaymentState();
        }
        const blockedList = blockedReasons.map(reason => `- ${reason}`).join("\n");
        showCustomAlert(
          (rentalOnly ? "Some selected rental items are unavailable." : (availData.message || "Some items are unavailable.")) + (blockedList ? "\n\n" + blockedList : ""),
          "Availability Check Failed"
        );
        return;
      }
      if (rentalOnly && availabilityMessage) {
        availabilityMessage.dataset.available = "1";
        availabilityMessage.innerHTML = `<span class="avail-ok">${date === endDate
          ? "Your selected rental items are available on this date."
          : "Your selected rental items are available for the selected date range."}</span>`;
      }
    } catch (availErr) {
      if (rentalOnly && availabilityMessage) {
        availabilityMessage.dataset.available = "0";
        availabilityMessage.innerHTML = '<span class="avail-no">We could not verify rental availability. Please try again.</span>';
        syncCustomerCheckoutPaymentState();
      }
      showCustomAlert("Could not verify item availability. Please try again.", "Availability Check Failed");
      return;
    }
  } else if (rentalOnly) {
    showCustomAlert("We could not verify rental availability. Please try again.", "Availability Check Failed");
    return;
  }

  try {
    const bookingPayload = {
      checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
      ai_checkout_draft_id: window.aiCheckoutDraft?.id || "",
      ai_checkout_draft_version: window.aiCheckoutDraft?.version || "",
      checkout_attempt_key: checkoutWizardState.attemptKey,
      customer_id: loggedInUser.id,
      customer_name: loggedInUser.full_name,
      event_type: eventType,
      event_date: date,
      event_end_date: endDate,
      event_start_time: eventStartTime,
      guest_count: guestCount,
      package_id: packageCartItem?.package_id || null,
      package_name: finalPackageName,
      venue_address: venueAddress,
      notes,
      amount: total,
      payment_option: getSelectedBookingPaymentPlan(),
      agreed_partial_payment: agreedPartial,
      agreed_terms: agreedTerms,
      booking_items: bookingItems,
      event_addons: submittedEventAddons,
      primary_service_ids: submissionLines.primaryServiceIds,
      customer_selections: { package_id: cart.find(item => item.type === "package")?.package_id || null, selected_addons: submittedEventAddons, selected_variants: packageConfig.selectedVariants, selected_catering_dishes: checkoutCateringDishes, reference_images: packageConfig.referenceImages, service_options: checkoutServiceOptions, structured_services: structuredServices, primary_service_ids: submissionLines.primaryServiceIds },
      selected_variants: packageConfig.selectedVariants,
      selected_catering_dishes: checkoutCateringDishes,
      reference_images: packageConfig.referenceImages,
      service_options: checkoutServiceOptions,
      structured_services: structuredServices
    };
    const bookingForm = new FormData();
    Object.entries(bookingPayload).forEach(([key, value]) => bookingForm.append(key, typeof value === "object" ? JSON.stringify(value) : String(value ?? "")));
    hostFiles.forEach(file => bookingForm.append("host_reference_images", file, file.name));
    const response = await fetch("/api/bookings", {
      method: "POST",
      body: bookingForm
    });

    const data = await parseCheckoutApiResponse(response);

    if (!response.ok || data.invalidResponse) {
      handleCheckoutApiFailure(response, data);
      if (rentalOnly) syncCustomerCheckoutPaymentState();
      return;
    }
    if (data.already_paid || data.completed) {
      handleAlreadyPaidCheckout(data);
      return;
    }
    if (canRedirectToPreparedCheckout(data, "booking")) {
      savePendingCustomerCheckout({ mode: "booking", booking_id: data.booking_id, booking_code: data.booking_code, checkout_url: data.checkout_url, checkout_attempt_key: checkoutWizardState.attemptKey, trusted_totals: data.trusted_totals });
      window.location.href = data.checkout_url;
      return;
    }

    const payRes = await fetch("/api/paymongo/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
        ai_checkout_draft_id: window.aiCheckoutDraft?.id || null,
        ai_checkout_draft_version: window.aiCheckoutDraft?.version || null,
        booking_id: data.booking_id,
        checkout_attempt_key: checkoutWizardState.attemptKey
      })
    });

    const payData = await parseCheckoutApiResponse(payRes);

    if (!payRes.ok || payData.invalidResponse) {
      handleCheckoutApiFailure(payRes, payData);
      return;
    }
    if (payData.already_paid || payData.completed) {
      handleAlreadyPaidCheckout({ ...data, ...payData });
      return;
    }
    const prepared = { ...data, ...payData, booking_id: payData.booking_id || data.booking_id, booking_code: payData.booking_code || data.booking_code };
    if (!canRedirectToPreparedCheckout(prepared, "booking")) {
      showCustomAlert("The payment provider did not return a complete checkout session. Please try again.", "Checkout unavailable");
      return;
    }

    localStorage.setItem("lastBookingId", prepared.booking_id);
    localStorage.setItem("lastBookingCode", prepared.booking_code || "");

    addActivity(`Customer booking placed - ${prepared.booking_code || prepared.booking_id}`);

    savePendingCustomerCheckout({
      mode: "booking",
      booking_id: prepared.booking_id,
      booking_code: prepared.booking_code,
      checkout_url: prepared.checkout_url,
      checkout_attempt_key: checkoutWizardState.attemptKey,
      trusted_totals: prepared.trusted_totals
    });

    window.location.href = prepared.checkout_url;
  } catch (error) {
    console.error(error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

async function prepareCombinedCheckoutFromCustomerPage() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  if (composition.mode !== "combined") {
    showToast("error", "This checkout no longer contains both booking and shop items.");
    return;
  }

  const loggedInUser = await getCheckoutAuthenticatedCustomer();
  if (!loggedInUser?.id) {
    if (customerUnauthorizedHandled) return;
    showToast("error", "Please log in first.");
    return;
  }

  for (const [fieldId, message] of [
    ["cco-name", "Your customer name is required."],
    ["cco-email", "Your email address is required."],
    ["cco-phone", "Your phone number is required."]
  ]) {
    if (!document.getElementById(fieldId)?.value.trim()) {
      showCheckoutValidationError(message, fieldId);
      return;
    }
  }

  const eventDate = dateOnly(document.getElementById("cco-date")?.value);
  const selectedEndDate = dateOnly(document.getElementById("cco-end-date")?.value);
  const eventEndDate = selectedEndDate || eventDate;
  const eventStartTime = document.getElementById("cco-start-time")?.value || "";
  const eventType = document.getElementById("cco-event-type")?.value || "";
  const cateringGuestsValidation = validateCheckoutCateringGuests();
  const guestCount = cateringGuestsValidation.value;
  const venueAddress = document.getElementById("cco-venue-address")?.value.trim() || "";
  const bookingNotes = document.getElementById("cco-notes")?.value.trim() || "";

  if (!eventDate) {
    showCheckoutValidationError("Please select an event start date.", "cco-date");
    return;
  }
  if (composition.hasRentals && !selectedEndDate) {
    showCheckoutValidationError("Please select a rental end date.", "cco-end-date");
    return;
  }
  if (isPastBookingDate(eventDate)) {
    showCheckoutValidationError("Past dates are not allowed. Please choose today or a future date.", "cco-date");
    return;
  }
  if (eventEndDate < eventDate) {
    showCheckoutValidationError("End date cannot be earlier than start date.", "cco-end-date");
    return;
  }
  if (!eventStartTime) {
    showCheckoutValidationError("Please select the event start time.", "cco-start-time");
    return;
  }
  const eventTimeCheck = validateEventStartTime(eventDate, eventStartTime);
  if (!eventTimeCheck.ok) {
    showCheckoutValidationError(eventTimeCheck.message, "cco-start-time");
    return;
  }
  const eventTypeValidation = validateCheckoutSupportedEventTypeSelection(eventType);
  if (!eventTypeValidation.ok) {
    showCheckoutValidationError(eventTypeValidation.message, "cco-event-type");
    showCustomAlert(eventTypeValidation.message, "Check Event Type");
    return;
  }
  if (!venueAddress) {
    showCheckoutValidationError("Please enter the event venue/address.", "cco-venue-address");
    return;
  }

  const selectedAddons = getSelectedCheckoutAddons();
  if (!cateringGuestsValidation.ok) {
    showCustomAlert(cateringGuestsValidation.message, "Check Catering Guest Count");
    return;
  }

  const fulfillmentMethod = document.getElementById("sale-fulfillment")?.value || "pickup";
  const fulfillmentDate = document.getElementById("sale-pickup-date")?.value || "";
  const fulfillmentTime = document.getElementById("sale-pickup-time")?.value || "";
  const contactPhone = document.getElementById("sale-contact-phone")?.value.trim() || "";
  const deliveryAddress = fulfillmentMethod === "delivery"
    ? document.getElementById("sale-address")?.value.trim() || ""
    : "";
  const orderNotes = document.getElementById("sale-notes")?.value.trim() || "";

  if (!fulfillmentDate) {
    showCheckoutValidationError(`Please select a ${fulfillmentMethod === "delivery" ? "delivery" : "pickup"} date.`, "sale-pickup-date");
    return;
  }
  if (!fulfillmentTime) {
    showCheckoutValidationError(`Please select a ${fulfillmentMethod === "delivery" ? "delivery" : "pickup"} time.`, "sale-pickup-time");
    return;
  }
  if (!contactPhone) {
    showCheckoutValidationError("Please enter a contact phone number.", "sale-contact-phone");
    return;
  }
  if (fulfillmentMethod === "delivery" && !deliveryAddress) {
    showCheckoutValidationError("Please enter a delivery address.", "sale-address");
    return;
  }

  const agreedTerms = document.getElementById("cco-agree-terms")?.checked || false;
  if (!agreedTerms) {
    showCheckoutValidationError(`Please confirm: ${getCheckoutAgreementCopy("combined")}`, "cco-agree-terms");
    return;
  }

  if (composition.hasRentals && document.getElementById("cco-avail-msg")?.dataset.available !== "1") {
    showCheckoutValidationError("Please choose an available rental date range.", "cco-date");
    return;
  }
  if (!composition.hasRentals) {
    const bookedDates = buildBookedDateSet(DB.bookings());
    const blockedDates = dateListInclusive(eventDate, eventEndDate).filter(date => bookedDates.has(date));
    if (blockedDates.length) {
      showToast("error", `Some selected dates are unavailable: ${blockedDates.join(", ")}`);
      return;
    }
  }

  const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const salesSubtotal = getBookingCartSubtotal(composition.saleItems);
  const additionalCharges = getCheckoutAddonsTotal(selectedAddons);
  const payment = getCheckoutPaymentBreakdown({ bookingSubtotal, salesSubtotal, additionalCharges });
  const submissionLines = buildTrustedCheckoutSubmissionLines(composition, { selectedAddons });
  const bookingItems = submissionLines.bookingInventoryItems;
  const submittedEventAddons = [
    ...submissionLines.bookingPhysicalAddons,
    ...submissionLines.bookingServiceAddons
  ];
  const structuredServices = submissionLines.structuredServices;
  const combinedReferenceFiles = [];
  structuredServices.forEach(service => {
    const file = hostReferenceFiles.get(Number(service.service_id));
    if (!file) return;
    service.reference_image_index = combinedReferenceFiles.length;
    combinedReferenceFiles.push(file);
  });
  const orderItems = submissionLines.salesOrderItems;
  const hasPreparedBookingLines = Boolean(
    bookingItems.length ||
    submittedEventAddons.length ||
    structuredServices.length
  );
  const rentalsPrepared = !composition.hasRentals ||
    bookingItems.length >= composition.rentalItems.length;
  const preparedServiceIds = new Set([
    ...submissionLines.bookingServiceAddons.map(item => positiveCartInteger(item.service_id)),
    ...structuredServices.map(item => positiveCartInteger(item.service_id))
  ]);
  const servicesPrepared = composition.serviceItems
    .filter(item => String(item.item_type || "").toLowerCase() === "event_service" || item.type === "service")
    .every(item => preparedServiceIds.has(positiveCartInteger(item.service_id)));
  if (!hasPreparedBookingLines || !rentalsPrepared || !servicesPrepared) {
    showCustomAlert(
      "We could not prepare one of your booking items. Refresh the cart and try again.",
      "Review Booking Items"
    );
    return;
  }

  if (composition.hasRentals) {
    const availabilityMessage = document.getElementById("cco-avail-msg");
    const availabilityItems = [...bookingItems, ...submissionLines.bookingPhysicalAddons];
    if (!availabilityItems.length) {
      showCustomAlert("We could not verify rental availability. Please try again.", "Availability Check Failed");
      return;
    }
    if (availabilityMessage) {
      rentalAvailabilityRequestId += 1;
      availabilityMessage.dataset.available = "checking";
      availabilityMessage.innerHTML = '<span class="avail-checking">Checking rental availability...</span>';
      syncCustomerCheckoutPaymentState();
    }
    try {
      const availabilityResponse = await fetch("/api/check-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_date: eventDate, event_end_date: eventEndDate, items: availabilityItems })
      });
      const availabilityData = await availabilityResponse.json();
      if (!availabilityResponse.ok || availabilityData.available !== true) {
        const reasons = Array.isArray(availabilityData.blocked_items)
          ? availabilityData.blocked_items.map(item => String(item?.reason || "").trim()).filter(Boolean)
          : [];
        if (availabilityMessage) {
          availabilityMessage.dataset.available = "0";
          availabilityMessage.innerHTML = `<span class="avail-no">${(reasons.length ? reasons : ["Some selected rental items are unavailable for the selected dates."]).map(escHtml).join("<br>")}</span>`;
        }
        showCustomAlert(reasons.join("\n") || "Some selected rental items are unavailable.", "Availability Check Failed");
        return;
      }
      if (availabilityMessage) {
        availabilityMessage.dataset.available = "1";
        availabilityMessage.innerHTML = `<span class="avail-ok">${eventDate === eventEndDate ? "Your selected rental items are available on this date." : "Your selected rental items are available for the selected date range."}</span>`;
      }
    } catch (error) {
      console.error("Combined checkout availability check failed:", error);
      if (availabilityMessage) {
        availabilityMessage.dataset.available = "0";
        availabilityMessage.innerHTML = '<span class="avail-no">We could not verify rental availability. Please try again.</span>';
      }
      showCustomAlert("We could not verify rental availability. Please try again.", "Availability Check Failed");
      return;
    }
  }

  const submitButton = document.querySelector(".js-place-customer-booking");
  if (submitButton) submitButton.disabled = true;
  const payload = {
    checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
    ai_checkout_draft_id: window.aiCheckoutDraft?.id || null,
    ai_checkout_draft_version: window.aiCheckoutDraft?.version || null,
    checkout_mode: "combined",
    checkout_attempt_key: checkoutWizardState.attemptKey,
    customer_id: loggedInUser.id,
    customer_name: loggedInUser.full_name || loggedInUser.name || "Customer",
    booking: {
      event_date: eventDate,
      event_end_date: eventEndDate,
      event_start_time: eventStartTime,
      event_type: eventType,
      guest_count: guestCount,
      venue_address: venueAddress,
      notes: bookingNotes,
      booking_items: bookingItems,
      event_addons: submittedEventAddons,
      primary_service_ids: submissionLines.primaryServiceIds,
      structured_services: structuredServices
    },
    sale_order: {
      fulfillment_method: fulfillmentMethod,
      fulfillment_date: fulfillmentDate,
      fulfillment_time: fulfillmentTime,
      contact_phone: contactPhone,
      delivery_address: deliveryAddress,
      notes: orderNotes,
      order_items: orderItems
    },
    payment: {
      option: getSelectedBookingPaymentPlan(),
      agreed_payment: agreedTerms,
      agreed_terms: agreedTerms,
      booking_required_now: payment.bookingRequiredNow,
      sales_required_now: payment.salesRequiredNow,
      required_payment_now: payment.requiredPaymentNow,
      remaining_booking_balance: payment.remainingBookingBalance
    },
    totals: {
      booking_subtotal: bookingSubtotal,
      shop_subtotal: salesSubtotal,
      additional_charges: additionalCharges,
      total_order_value: payment.totalOrderValue
    }
  };
  const combinedForm = new FormData();
  combinedForm.append("payload", JSON.stringify(payload));
  combinedReferenceFiles.forEach(file => combinedForm.append("host_reference_images", file, file.name));

  try {
    const response = await fetch("/api/combined-checkout/prepare", {
      method: "POST",
      body: combinedForm
    });
    const data = await parseCheckoutApiResponse(response);
    if (!response.ok || data.invalidResponse) {
      handleCheckoutApiFailure(response, data);
      syncCustomerCheckoutPaymentState();
      return;
    }
    if (data.already_paid || data.completed) {
      handleAlreadyPaidCheckout(data);
      return;
    }
    if (canRedirectToPreparedCheckout(data, "combined")) {
      savePendingCustomerCheckout({
        mode: "combined",
        checkout_group_id: data.checkout_group_id,
        checkout_code: data.checkout_code,
        booking_id: data.booking_id,
        booking_code: data.booking_code,
        sales_order_id: data.sales_order_id,
        order_code: data.order_code,
        checkout_url: data.checkout_url,
        checkout_attempt_key: checkoutWizardState.attemptKey,
        trusted_totals: data.trusted_totals || {}
      });
      window.location.href = data.checkout_url;
      return;
    }
    showCustomAlert("The payment provider did not return a complete checkout session. Please try again.", "Checkout unavailable");
  } catch (error) {
    console.error("Combined checkout preparation failed:", error);
    showCustomAlert("Combined checkout is not available right now. Please try again later.", "Checkout Unavailable");
    syncCustomerCheckoutPaymentState();
  }
}

async function customerCompleteCheckoutFromCustomerPage() {
  if (checkoutWizardState.isSubmitting) return;
  if (!validateCheckoutWizardStep(getCheckoutWizardFinalStep())) return;
  checkoutWizardState.isSubmitting = true;
  const submitButton = document.querySelector(".js-place-customer-booking");
  const submitLabel = submitButton?.querySelector(".checkout-submit-label");
  if (submitButton) submitButton.disabled = true;
  if (submitLabel) submitLabel.textContent = "Preparing secure payment...";
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  setCheckoutMode(composition.mode);

  try {
    refreshCheckoutAttemptForCurrentSelection();
    if (offerPendingCheckoutResume(composition.mode, cart)) return;
    if (composition.mode === "combined") await prepareCombinedCheckoutFromCustomerPage();
    else if (composition.mode === "sale") await completeSalesCheckoutFromCustomerPage();
    else await completeBookingCheckoutFromCustomerPage();
  } finally {
    checkoutWizardState.isSubmitting = false;
    const restoreSubmissionButton = () => {
      if (submitButton && document.contains(submitButton)) submitButton.disabled = false;
      if (submitLabel && document.contains(submitLabel)) submitLabel.textContent = "Continue to Payment";
    };
    const retryDelay = Math.max(0, checkoutWizardState.retryDisabledUntil - Date.now());
    if (retryDelay) setTimeout(restoreSubmissionButton, retryDelay);
    else restoreSubmissionButton();
  }
}

async function completeSalesCheckoutFromCustomerPage() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);

  if (!cart.length) {
    showToast("error", "No shop items selected.");
    return;
  }

  if (!isSaleOnlyCart(cart)) {
    showToast("error", "Your cart changed. Please review it before continuing.");
    setCheckoutMode(composition.mode);
    custNav("checkout");
    return;
  }

  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!loggedInUser?.id) {
    if (customerUnauthorizedHandled) return;
    showToast("error", "Please log in first.");
    switchView("auth", "login");
    return;
  }

  const fulfillmentMethod = document.getElementById("sale-fulfillment")?.value || "pickup";
  const rawDeliveryAddress = document.getElementById("sale-address")?.value.trim() || "";
  const deliveryAddress = fulfillmentMethod === "delivery" ? rawDeliveryAddress : "";
  const fulfillmentDate = document.getElementById("sale-pickup-date")?.value || "";
  const fulfillmentTime = document.getElementById("sale-pickup-time")?.value || "";
  const contactPhone = document.getElementById("sale-contact-phone")?.value.trim() || "";
  const notes = document.getElementById("sale-notes")?.value.trim() || "";

  if (!fulfillmentDate) {
    showToast(
      "error",
      fulfillmentMethod === "delivery"
        ? "Please select a delivery date."
        : "Please select a pickup date."
    );
    return;
  }

  if (!fulfillmentTime) {
    showToast(
      "error",
      fulfillmentMethod === "delivery"
        ? "Please select a delivery time."
        : "Please select a pickup time."
    );
    return;
  }

  if (fulfillmentMethod === "delivery" && !deliveryAddress) {
    showCheckoutValidationError("Please enter a delivery address.", "sale-address");
    return;
  }
  if (!contactPhone) {
    showCheckoutValidationError("Please enter a contact phone number.", "sale-contact-phone");
    return;
  }

  const agreedTerms = document.getElementById("cco-agree-terms")?.checked || false;
  if (!agreedTerms) {
    showCheckoutValidationError(`Please confirm: ${getCheckoutAgreementCopy("sale")}`, "cco-agree-terms");
    return;
  }

  const orderItems = buildSalesCheckoutItems(composition.saleItems);

  try {
    const orderRes = await fetch("/api/sales-orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
        ai_checkout_draft_id: window.aiCheckoutDraft?.id || null,
        ai_checkout_draft_version: window.aiCheckoutDraft?.version || null,
        checkout_attempt_key: checkoutWizardState.attemptKey,
        customer_id: loggedInUser.id,
        customer_name: loggedInUser.full_name || loggedInUser.name || "Customer",
        fulfillment_method: fulfillmentMethod,
        delivery_address: deliveryAddress,
        pickup_date: fulfillmentDate,
        pickup_time: fulfillmentTime,
        fulfillment_time: fulfillmentTime,
        contact_phone: contactPhone,
        agreed_terms: true,
        notes,
        order_items: orderItems
      })
    });

    const orderData = await parseCheckoutApiResponse(orderRes);

    if (!orderRes.ok || orderData.invalidResponse) {
      handleCheckoutApiFailure(orderRes, orderData);
      return;
    }
    if (orderData.already_paid || orderData.completed) {
      handleAlreadyPaidCheckout(orderData);
      return;
    }
    if (canRedirectToPreparedCheckout(orderData, "sale")) {
      savePendingCustomerCheckout({ mode: "sale", sales_order_id: orderData.sales_order_id || orderData.order_id, order_code: orderData.order_code, checkout_url: orderData.checkout_url, checkout_attempt_key: checkoutWizardState.attemptKey, trusted_totals: orderData.trusted_totals });
      window.location.href = orderData.checkout_url;
      return;
    }

    const payRes = await fetch("/api/paymongo/sales-checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        order_id: orderData.order_id,
        checkout_attempt_key: checkoutWizardState.attemptKey
      })
    });

    const payData = await parseCheckoutApiResponse(payRes);

    if (!payRes.ok || payData.invalidResponse) {
      handleCheckoutApiFailure(payRes, payData);
      return;
    }
    if (payData.already_paid || payData.completed) {
      handleAlreadyPaidCheckout({ ...orderData, ...payData });
      return;
    }
    const prepared = { ...orderData, ...payData, sales_order_id: payData.sales_order_id || orderData.sales_order_id || orderData.order_id, order_code: payData.order_code || orderData.order_code };
    if (!canRedirectToPreparedCheckout(prepared, "sale")) {
      showCustomAlert("The payment provider did not return a complete checkout session. Please try again.", "Checkout unavailable");
      return;
    }

    localStorage.setItem("lastSalesOrderId", prepared.sales_order_id);
    localStorage.setItem("lastSalesOrderCode", prepared.order_code || "");

    savePendingCustomerCheckout({
      mode: "sale",
      sales_order_id: prepared.sales_order_id,
      order_code: prepared.order_code,
      checkout_url: prepared.checkout_url,
      checkout_attempt_key: checkoutWizardState.attemptKey,
      trusted_totals: prepared.trusted_totals
    });

    window.location.href = prepared.checkout_url;
  } catch (error) {
    console.error(error);
    showToast("error", "Unable to connect to the server.");
  }
}

window.addEventListener("resize", syncCateringMenuPreviewControls);

function renderCustomerAiEmptyState(type = "budget") {
  const isBuilder = type === "builder";
  return `<div class="customer-ai-empty-state"><span class="material-symbols-rounded">${isBuilder ? "inventory_2" : "insights"}</span><strong>${isBuilder ? "Your recommendation will appear here" : "Your estimate will appear here"}</strong><p>${isBuilder ? "Complete the guided choices, then generate a recommendation." : "Complete the guided fields, then select Estimate Budget."}</p></div>`;
}

function custBudget() {
  return `
    <div class="customer-ai-page">
    <div class="page-header budget-page-header customer-ai-helper-header">
      <div class="customer-ai-helper-copy">
        <span class="customer-catalog-eyebrow"><span class="material-symbols-rounded">auto_awesome</span>Guided event planning</span>
        <h1>AI Helper</h1>
        <p>Estimate your event budget or build recommendations from the services and items you need.</p>
        <small><span class="material-symbols-rounded">verified_user</span>Results are planning estimates and recommendations. Final availability and pricing are confirmed by staff.</small>
      </div>
      <button class="btn btn-outline" type="button" onclick="custNav('packages')"><span class="material-symbols-rounded">redeem</span>Choose Package Manually</button>
    </div>

    <div class="customer-ai-tabs" role="tablist" aria-label="AI planning tools">
      <button type="button" role="tab" id="customer-ai-tab-budget" class="customer-ai-tab is-active" data-ai-tab="budget" aria-selected="true" aria-controls="customer-budget-estimator" onclick="switchCustomerAiTab('budget')">
        <span class="customer-ai-tab-icon material-symbols-rounded">calculate</span>
        <span><strong>Budget Estimator</strong><small>Plan costs from your event basics and services</small></span>
      </button>
      <button type="button" role="tab" id="customer-ai-tab-builder" class="customer-ai-tab" data-ai-tab="builder" aria-selected="false" aria-controls="customer-package-builder" onclick="switchCustomerAiTab('builder')">
        <span class="customer-ai-tab-icon material-symbols-rounded">auto_awesome</span>
        <span><strong>Custom Package Builder</strong><small>Match available packages, services, and items</small></span>
      </button>
    </div>

    <section id="customer-budget-estimator" class="budget-estimator-card customer-ai-section" data-ai-section="budget" role="tabpanel" aria-labelledby="customer-ai-tab-budget">
      <div class="customer-ai-tool-intro">
        <span class="material-symbols-rounded">calculate</span>
        <div><h2>Plan Your Estimate</h2><p>Provide the essentials and choose the services you may need. Your planning estimate will appear below.</p></div>
      </div>
      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>1</span><div><h3>Event Basics</h3><p>Set the event, date, guest count, and working budget.</p></div></div>
        <div class="budget-estimator-grid">
          <div class="form-group">
            <label class="form-label is-required" for="cbe-event-type">Event Type</label>
            <select id="cbe-event-type" class="form-input js-event-type-select" data-other-input="cbe-event-type-other" required aria-required="true">
              <option value="">Select event type</option><option value="Birthday">Birthday</option><option value="Wedding">Wedding</option><option value="Debut">Debut</option><option value="Corporate">Corporate</option><option value="Baptism">Baptism</option><option value="Kids Party">Kids Party</option><option value="Graduation">Graduation</option><option value="Anniversary">Anniversary</option><option value="Others">Others</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label is-required" for="cbe-event-date">Event Date</label><input id="cbe-event-date" type="date" class="form-input" required aria-required="true">
          </div>
          <div class="form-group customer-floating-field">
            <input id="cbe-guest-count" type="number" class="form-input" min="1" max="100" step="1" placeholder=" " required aria-required="true"><label class="is-required" for="cbe-guest-count">Guest Count</label>
          </div>
          <div class="form-group customer-floating-field">
            <input id="cbe-budget-goal" type="number" class="form-input" min="1" max="10000000" step="0.01" placeholder=" " required aria-required="true"><label class="is-required" for="cbe-budget-goal">Budget (PHP)</label>
          </div>
          <div class="form-group ai-other-event-field customer-floating-field is-hidden" id="cbe-event-type-other-wrap">
            <input id="cbe-event-type-other" class="form-input" placeholder=" "><label for="cbe-event-type-other">Specify event type</label>
          </div>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>2</span><div><h3>Style and Preferences</h3><p>Choose the overall feel and add any useful planning context.</p></div></div>
        <div class="budget-estimator-grid">
          <div class="form-group">
            <label class="form-label" for="cbe-style">Preferred Style / Theme</label>
            <select id="cbe-style" class="form-input"><option value="">Select style</option><option value="Simple">Simple</option><option value="Elegant">Elegant</option><option value="Fun">Fun</option><option value="Colorful">Colorful</option><option value="Luxury">Luxury</option></select>
          </div>
          <div class="form-group customer-floating-field customer-ai-notes-field">
            <textarea id="cbe-notes" class="form-input" rows="3" maxlength="1000" placeholder=" "></textarea><label for="cbe-notes">Optional Notes</label>
          </div>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>3</span><div><h3>Needed Services</h3><p>Select the event support you want included in the estimate.</p></div></div>
        <div class="budget-check-grid">
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-catering" data-needed-service data-prefix="cbe" value="Catering" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">room_service</span><span>Catering</span></label><div id="cbe-catering-pax-wrap" class="budget-estimator-card-controls estimator-catering-field is-hidden" aria-live="polite"><label for="cbe-catering-pax">Catering Pax <span class="required-marker" aria-hidden="true">*</span></label><input id="cbe-catering-pax" type="number" min="1" max="100" step="1" inputmode="numeric" disabled aria-required="false"><small>Enter how many people will be served by the Catering service.</small></div></div>
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-photography" data-needed-service data-prefix="cbe" value="Photography & Video" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">photo_camera</span><span>Photography & Video</span></label></div>
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-host" data-needed-service data-prefix="cbe" value="Host / Emcee" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">mic_external_on</span><span>Host / Emcee</span></label></div>
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-entertainment" data-needed-service data-prefix="cbe" value="Clown / Magician" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">theater_comedy</span><span>Clown / Magician</span></label></div>
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-sound" data-needed-service data-prefix="cbe" value="Sound Operator" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">graphic_eq</span><span>Sound Operator</span></label></div>
          <div class="budget-estimator-option-card" data-estimator-service-card><label class="budget-estimator-option-header"><input id="cbe-service-light" data-needed-service data-prefix="cbe" value="Light Operator" type="checkbox"><span class="material-symbols-rounded" aria-hidden="true">light_mode</span><span>Light Operator</span></label></div>        </div>
      </div>

      <div class="customer-ai-guided-section"><div class="customer-ai-section-heading"><span>4</span><div><h3>Rentals</h3><p>Select event-use items and quantities.</p></div></div><div class="budget-check-grid estimator-physical-grid">
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="chairs" data-label="Chairs"><span class="material-symbols-rounded" aria-hidden="true">chair</span><span>Chairs</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Chairs" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="tables" data-label="Tables"><span class="material-symbols-rounded" aria-hidden="true">table_restaurant</span><span>Tables</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Tables" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="tents" data-label="Tents"><span class="material-symbols-rounded" aria-hidden="true">camping</span><span>Tents</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Tents" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="backdrops" data-label="Backdrops"><span class="material-symbols-rounded" aria-hidden="true">panorama</span><span>Backdrops</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Backdrops" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="sound_equipment" data-label="Sound Equipment"><span class="material-symbols-rounded" aria-hidden="true">speaker</span><span>Sound Equipment</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Sound Equipment" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="lighting_equipment" data-label="Lighting Equipment"><span class="material-symbols-rounded" aria-hidden="true">light_mode</span><span>Lighting Equipment</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Lighting Equipment" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="rental" data-key="photo_booth_props" data-label="Photo Booth Props"><span class="material-symbols-rounded" aria-hidden="true">photo_camera</span><span>Photo Booth Props</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Photo Booth Props" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
      </div></div>
      <div class="customer-ai-guided-section"><div class="customer-ai-section-heading"><span>5</span><div><h3>Shop Items</h3><p>Select products to include in the estimate.</p></div></div><div class="budget-check-grid estimator-physical-grid">
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="balloons" data-label="Balloons"><span class="material-symbols-rounded" aria-hidden="true">celebration</span><span>Balloons</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Balloons" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="decorations" data-label="Decorations"><span class="material-symbols-rounded" aria-hidden="true">local_florist</span><span>Decorations</span></label><div class="budget-estimator-card-controls"><span class="estimator-fixed-quantity">Quantity: 1</span></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="souvenirs" data-label="Souvenirs"><span class="material-symbols-rounded" aria-hidden="true">redeem</span><span>Souvenirs</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Souvenirs" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="party_favors" data-label="Party Favors"><span class="material-symbols-rounded" aria-hidden="true">featured_seasonal_and_gifts</span><span>Party Favors</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Party Favors" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="invitations" data-label="Invitations"><span class="material-symbols-rounded" aria-hidden="true">mail</span><span>Invitations</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Invitations" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="tableware" data-label="Tableware"><span class="material-symbols-rounded" aria-hidden="true">flatware</span><span>Tableware</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Tableware" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
        <div class="budget-estimator-option-card estimator-need-card" data-estimator-card><label class="budget-estimator-option-header estimator-need-selection"><input type="checkbox" data-estimator-need data-prefix="cbe" data-kind="shop_item" data-key="personalized_items" data-label="Personalized Items"><span class="material-symbols-rounded" aria-hidden="true">edit</span><span>Personalized Items</span></label><div class="budget-estimator-card-controls"><label class="budget-estimator-quantity-control"><span>Qty</span><input type="number" min="1" max="10000" step="1" value="1" data-estimator-quantity aria-label="Quantity for Personalized Items" disabled tabindex="-1"></label><button type="button" data-estimator-suggested hidden>Use Suggested Quantity</button><small role="alert" data-estimator-quantity-error hidden></small></div></div>
      </div></div>

      <div class="customer-ai-action-region">
        <div><strong>Generate Estimate</strong><p>Receive a planning total, recommendation, and possible adjustments.</p></div>
        <div class="budget-estimator-actions">
          <button class="btn btn-primary" id="cbe-estimate-btn" type="button" onclick="runBudgetEstimator('cbe')"><span class="material-symbols-rounded">calculate</span>Estimate Budget</button>
          <button class="btn btn-outline" type="button" onclick="clearBudgetEstimator('cbe')">Clear</button>
        </div>
      </div>

      <div id="cbe-budget-estimator-result" class="budget-estimator-result" role="status" aria-live="polite" aria-atomic="false" tabindex="-1">${renderCustomerAiEmptyState("budget")}</div>
    </section>

    <section id="customer-package-builder" class="custom-builder-shell customer-ai-section is-hidden" data-ai-section="builder" role="tabpanel" aria-labelledby="customer-ai-tab-builder">
      <div class="custom-builder-intro customer-ai-tool-intro">
        <div class="custom-builder-icon"><span class="material-symbols-rounded">auto_awesome</span></div>
        <div>
          <h2>Build Your Recommendation</h2>
          <p>Describe your event and select what you need. The recommendation will use currently available packages and add-ons.</p>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>1</span><div><h3>Event Basics</h3><p>Define the event, schedule, audience, and target budget.</p></div></div>
        <div class="custom-builder-grid">
          <div class="form-group"><label class="form-label is-required" for="cpb-event-type">Event Type<span class="sr-only"> required</span></label><select id="cpb-event-type" class="form-input js-event-type-select" data-other-input="cpb-event-type-other" required aria-required="true" aria-describedby="cpb-planning-input-error"><option value="">Select event type</option><option value="Birthday">Birthday</option><option value="Wedding">Wedding</option><option value="Debut">Debut</option><option value="Corporate">Corporate</option><option value="Baptism">Baptism</option><option value="Kids Party">Kids Party</option><option value="Graduation">Graduation</option><option value="Anniversary">Anniversary</option><option value="Others">Others</option></select></div>
          <div class="form-group ai-other-event-field customer-floating-field is-hidden" id="cpb-event-type-other-wrap"><input id="cpb-event-type-other" class="form-input" placeholder=" "><label for="cpb-event-type-other">Specify event type</label></div>
          <div class="form-group"><label class="form-label is-required" for="cpb-event-date">Event Date<span class="sr-only"> required</span></label><input id="cpb-event-date" type="date" class="form-input" required aria-required="true" aria-describedby="cpb-planning-input-error"></div>
          <div class="form-group customer-floating-field"><input id="cpb-guest-count" type="number" min="1" max="10000" class="form-input" placeholder=" " aria-describedby="cpb-guest-count-error"><label for="cpb-guest-count">Guest Count (Optional)</label><small id="cpb-guest-count-error" class="cpb-inline-error" role="alert" hidden></small></div>
          <div class="form-group customer-floating-field"><input id="cpb-budget" type="number" min="1" max="10000000" step="0.01" class="form-input" placeholder=" " required aria-required="true" aria-describedby="cpb-budget-error"><label for="cpb-budget">Target Budget (PHP)<span class="required-marker" aria-hidden="true">*</span><span class="sr-only">required</span></label><small id="cpb-budget-error" class="cpb-inline-error" role="alert" hidden></small></div>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>2</span><div><h3>Style and Preferences</h3><p>Choose an event style and share any details the recommendation should consider.</p></div></div>
        <div class="custom-builder-grid">
          <div class="form-group"><label class="form-label" for="cpb-style">Preferred Style / Theme</label><select id="cpb-style" class="form-input"><option value="">Select style</option><option value="Simple">Simple</option><option value="Elegant">Elegant</option><option value="Fun">Fun</option><option value="Colorful">Colorful</option><option value="Luxury">Luxury</option></select></div>
          <div class="form-group customer-floating-field custom-builder-description customer-ai-notes-field"><textarea id="cpb-customer-request" class="form-input custom-builder-textarea" rows="4" placeholder=" "></textarea><label for="cpb-customer-request">Optional Notes</label></div>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <label class="cpb-base-package-choice"><input type="checkbox" id="cpb-use-base-package" data-key="use_base_package" data-kind="preference" value="Use an existing Package or Set as a starting point when suitable" checked><span><strong>Use an existing Package or Set as a starting point when suitable</strong><small>OpenAI may select one eligible base Package, but it is not required.</small></span></label>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="service">
        <div class="customer-ai-section-heading"><span>3</span><div><h3>Services</h3><p>Select each professional service the event may require. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-catering"><input type="checkbox" id="cpb-service-catering" data-cpb-requirement data-key="catering" data-kind="service" value="Catering"><span class="material-symbols-rounded">room_service</span><span class="customer-ai-option-label">Catering</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Catering" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label></div><div id="cpb-catering-pax-wrap" class="cpb-conditional-field is-hidden"><label for="cpb-catering-pax">Catering Pax <span class="required-marker" aria-hidden="true">*</span><span class="sr-only">required</span></label><input type="number" id="cpb-catering-pax" min="1" max="10000" step="1" inputmode="numeric" disabled aria-required="false" aria-describedby="cpb-catering-pax-help cpb-catering-pax-error"><small id="cpb-catering-pax-help">Enter how many people will be served by the Catering service.</small><small id="cpb-catering-pax-error" class="cpb-inline-error" role="alert" hidden></small></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-photography"><input type="checkbox" id="cpb-service-photography" data-cpb-requirement data-key="photography_video" data-kind="service" value="Photography & Video"><span class="material-symbols-rounded">photo_camera</span><span class="customer-ai-option-label">Photography & Video</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Photography and Video" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-host"><input type="checkbox" id="cpb-service-host" data-cpb-requirement data-key="host_emcee" data-kind="service" value="Host / Emcee"><span class="material-symbols-rounded">mic_external_on</span><span class="customer-ai-option-label">Host / Emcee</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Host or Emcee" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-clown"><input type="checkbox" id="cpb-service-clown" data-cpb-requirement data-key="clown_magician" data-kind="service" value="Clown / Magician"><span class="material-symbols-rounded">theater_comedy</span><span class="customer-ai-option-label">Clown / Magician</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Clown or Magician" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label></div></div>
        </div>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="rental">
        <div class="customer-ai-section-heading"><span>4</span><div><h3>Rentals</h3><p>Choose event-use items. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          ${[["chairs","Chairs","chair"],["tables","Tables","table_restaurant"],["tents","Tents","camping"],["backdrops","Backdrops","panorama"],["speakers","Speakers","speaker"],["lights","Lights","light_mode"],["photo_booth_props","Photo booth props","photo_camera"]].map(([key,label,icon]) => `<div class="custom-builder-check-item" data-cpb-card><label for="cpb-rental-${key}"><input type="checkbox" id="cpb-rental-${key}" data-cpb-requirement data-key="${key}" data-kind="rental" value="${label}"><span class="material-symbols-rounded">${icon}</span><span class="customer-ai-option-label">${label}</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for ${label}" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label><label>Qty<input type="number" data-cpb-quantity aria-label="Quantity for ${label}" min="1" max="10000" step="1" inputmode="numeric" value="1" disabled tabindex="-1"></label><small class="cpb-inline-error" data-cpb-quantity-error role="alert" hidden></small></div></div>`).join("")}
        </div>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="shop_item">
        <div class="customer-ai-section-heading"><span>5</span><div><h3>Shop Items</h3><p>Choose products to purchase for the event. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          ${[{key:"balloons",label:"Balloons",icon:"celebration",usesQuantity:true},{key:"decorations",label:"Decorations",icon:"local_florist",usesQuantity:false},{key:"souvenirs",label:"Souvenirs",icon:"redeem",usesQuantity:true},{key:"party_favors",label:"Party favors",icon:"featured_seasonal_and_gifts",usesQuantity:true},{key:"invitations",label:"Invitations",icon:"mail",usesQuantity:true},{key:"tableware",label:"Tableware",icon:"flatware",usesQuantity:true},{key:"personalized_items",label:"Personalized items",icon:"edit",usesQuantity:true}].map(({key,label,icon,usesQuantity}) => `<div class="custom-builder-check-item" data-cpb-card><label for="cpb-shop-${key}"><input type="checkbox" id="cpb-shop-${key}" data-cpb-requirement data-key="${key}" data-kind="shop_item" value="${label}"><span class="material-symbols-rounded">${icon}</span><span class="customer-ai-option-label">${label}</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for ${label}" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></label>${usesQuantity ? `<label>Qty<input type="number" data-cpb-quantity aria-label="Quantity for ${label}" min="1" max="10000" step="1" inputmode="numeric" value="1" disabled tabindex="-1"></label><small class="cpb-inline-error" data-cpb-quantity-error role="alert" hidden></small>` : ""}</div></div>`).join("")}
        </div>
        <div class="cpb-planning-preference"><label><input type="checkbox" id="cpb-prefer-included" data-cpb-requirement data-key="prefer_included_options" data-kind="preference" value="Prefer included options when available"><span>Prefer included options when available</span></label><select data-cpb-priority aria-label="Priority for included-options preference" disabled tabindex="-1"><option value="must_have">Must-have</option><option value="preferred" selected>Preferred</option><option value="optional">Optional</option></select></div>
      </div>

      <div class="customer-ai-action-region">
        <div><strong>Generate Recommendation</strong><p>Receive a package suggestion, item breakdown, total estimate, and modification controls.</p></div>
        <div class="custom-builder-actions">
          <button class="btn btn-primary" id="cpb-generate-btn" type="button" onclick="buildCustomPackageFromAI()"><span class="material-symbols-rounded">auto_awesome</span>Generate Recommendation</button>
          <button class="btn btn-outline" type="button" onclick="clearCustomPackageBuilder()">Clear</button>
        </div>
      </div>
      <small id="cpb-planning-input-error" class="cpb-inline-error" role="alert" hidden></small>

      <div id="cpb-result" class="custom-builder-result" role="status" aria-live="polite" aria-atomic="false">${renderCustomerAiEmptyState("builder")}</div>
    </section>
    </div>
  `;
}



function switchCustomerAiTab(tab = "budget") {
  document.querySelectorAll(".customer-ai-tab").forEach(btn => {
    const isSelected = btn.dataset.aiTab === tab;
    btn.classList.toggle("is-active", isSelected);
    btn.setAttribute("aria-selected", String(isSelected));
  });
  document.querySelectorAll(".customer-ai-section").forEach(section => {
    section.classList.toggle("is-hidden", section.dataset.aiSection !== tab);
  });
}

async function beginPackageBooking(id) {
  if (!getLoggedInCustomer()) {
    requestGuestCatalogueLogin({ section: "packages", itemId: id, action: "book this package" });
    return;
  }

  const selection = await addPackageToCart(id);
  if (!selection) return;
  closeCustomerPackageDetail();
  await startCheckoutFlow();
}

function adminNav(page){
  document.querySelectorAll('[id^="asnav-"]').forEach(el => el.classList.remove('active'));
  const nav = document.getElementById('asnav-' + page);
  if (nav) nav.classList.add('active');

  const main = document.getElementById('admin-content');
  closeAllDrops();

  const pages = {
  dashboard: adminDashboard,
  bookings: adminBookings,
  inventory: adminInventory,
  packages: adminPackagesPage,
  customers: adminCustomers,
  sales: adminSales,
  ai: adminAI,
  settings: adminSettings,
  activity: adminActivityLog
};

  if (main && pages[page]) {
    if (page === 'sales') {
      main.innerHTML = `<div class="card" style="padding:24px">Loading sales data...</div>`;

      Promise.resolve(pages[page]())
        .then(html => {
          main.innerHTML = html;
          window.scrollTo(0, 0);
          setTimeout(() => renderAdminCharts(page), 60);
          renderNotifDropdowns();
          updateNotifBadges();
        })
        .catch(err => {
          console.error('adminNav sales render error:', err);
          main.innerHTML = `<div class="card" style="padding:24px;color:#b91c1c">Failed to load Sales / Transactions.</div>`;
        });

      return;
    } else {
      main.innerHTML = pages[page]();
    }
  }

  if (page === "dashboard") {
    setTimeout(loadAdminDashboard, 0);
  }

  if (page === "bookings") {
    setTimeout(loadAdminBookings, 0);
  }

  if (page === "inventory") {
    setTimeout(loadAdminInventory, 0);
  }

  if (page === "packages") {
    setTimeout(loadAdminPackages, 0);
  }

  if (page === "customers") {
    setTimeout(loadAdminCustomers, 0);
  }

if (page === "settings") {
  setTimeout(() => {
    loadAdminShopSettings();
  }, 0);
}

if (page === "activity") {
  setTimeout(() => {
    loadAdminLogs();
  }, 0);
}

  window.scrollTo(0, 0);
  setTimeout(() => renderAdminCharts(page), 60);
  renderNotifDropdowns();
  updateNotifBadges();
}

// -- ADMIN PAGES ----------------------------------------------


function goToPendingBookings() {
  adminNav('bookings');
  setTimeout(() => {
    const statusFilter = document.getElementById('bk-status-filter');
    if (statusFilter) {
      statusFilter.value = 'pending';
      if (typeof filterBookings === 'function') {
        const searchInput = document.getElementById('bk-search');
        filterBookings(searchInput ? searchInput.value : '');
      }
    }
  }, 100);
}

const adminBookingState = {
  bookings: [],
  filtered: [],
  calendarDate: new Date(),
  selectedDate: "",
  selectedMonth: ""
};

function getTodayLocalDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function syncCheckoutDateRange() {
  const startInput = document.getElementById("cco-date");
  const endInput = document.getElementById("cco-end-date");

  if (!startInput || !endInput) return;

  const today = getTodayLocalDateString();
  let start = dateOnly(startInput.value);
  let end = dateOnly(endInput.value);

  startInput.min = today;

  if (start && start < today) {
    startInput.value = today;
    start = today;
  }

  endInput.min = start || today;

  if (start && !end) {
    endInput.value = start;
    end = start;
  }

  if (end && start && end < start) {
    endInput.value = start;
  }

  checkCustomerCheckoutAvailability();
}

function parseLocalDate(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function renderBookingCalendar() {
  const titleEl = document.getElementById("booking-calendar-title");
  const gridEl = document.getElementById("booking-calendar-grid");
  if (!titleEl || !gridEl) return;

  const current = adminBookingState.calendarDate;
  const year = current.getFullYear();
  const month = current.getMonth();

  titleEl.textContent = current.toLocaleDateString("en-PH", {
    month: "long",
    year: "numeric"
  });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = new Date().toISOString().slice(0, 10);

  const bookingsByDate = {};

(adminBookingState.bookings || []).forEach(b => {
  const status = String(b.status || "").toLowerCase();
  if (status === "cancelled" || status === "awaiting_payment") return;

  const start = dateOnly(b.event_date);
  const end = dateOnly(b.event_end_date) || start;
  const dates = dateListInclusive(start, end);

  dates.forEach(dateStr => {
    if (!bookingsByDate[dateStr]) bookingsByDate[dateStr] = [];
    bookingsByDate[dateStr].push(b);
  });
});

  let html = "";

  for (let i = 0; i < firstDay; i++) {
    html += `<div class="cal-day empty"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const fullDateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const hasBookings = !!bookingsByDate[fullDateStr]?.length;
    const isToday = fullDateStr === todayStr;
    const isSelected = adminBookingState.selectedDate === fullDateStr;

    let cls = "cal-day";
    if (hasBookings) cls += " has-booking";
    if (isToday) cls += " today";
    if (isSelected) cls += " selected";

    html += `
      <div class="${cls}" onclick="selectBookingCalendarDate('${fullDateStr}')">
        ${day}
      </div>
    `;
  }

  gridEl.innerHTML = html;
}

function selectBookingCalendarDate(fullDateStr) {
  adminBookingState.selectedDate = fullDateStr;
  adminBookingState.selectedMonth = "";
  filterBookings(document.getElementById("bk-search")?.value || "");
  renderBookingCalendar();
  showBookingsForSelectedDate(fullDateStr);
}

function changeBookingCalendarMonth(step) {
  adminBookingState.calendarDate.setMonth(adminBookingState.calendarDate.getMonth() + step);
  renderBookingCalendar();
}

async function handleCalendarDateClick(dateStr) {
  adminBookingState.selectedDate = dateStr;
  renderBookingCalendar();
  await openBookingsByDate(dateStr);
}

function openBookingsWithFilters({
  status = "",
  date = "",
  month = "",
  search = ""
} = {}) {
  adminBookingState.selectedDate = date || "";
  adminBookingState.selectedMonth = month || "";

  adminNav("bookings");

  setTimeout(() => {
    const searchInput = document.getElementById("bk-search");
    const statusFilter = document.getElementById("bk-status-filter");
    const eventFilter = document.getElementById("bk-event-filter");

    if (searchInput) searchInput.value = search || "";
    if (statusFilter) statusFilter.value = status || "";
    if (eventFilter) eventFilter.value = "";

    filterBookings(search || "");
    renderBookingCalendar();

    if (date) {
      showBookingsForSelectedDate(date);
    } else {
      const wrap = document.getElementById("calendar-booking-details");
      const content = document.getElementById("selected-date-content");
      if (wrap) wrap.style.display = "none";
      if (content) content.innerHTML = "";
    }
  }, 120);
}

function filterBookings(q) {
  const search = (q || "").trim().toLowerCase();
  const status = (document.getElementById("bk-status-filter")?.value || "").toLowerCase();
  const eventType = (document.getElementById("bk-event-filter")?.value || "").toLowerCase();

  const filtered = adminBookingState.bookings.filter(b => {
    const bookingCode = String(b.booking_code || b.id || "").toLowerCase();
    const customerName = String(b.customer_name || "").toLowerCase();
    const packageName = String(b.package_name || "").toLowerCase();
    const event = String(b.event_type || "").toLowerCase();
    const eventDate = bookingTouchesDate(b, fullDateStr).toLowerCase();
    const bookingStatus = String(b.status || "").toLowerCase();

    const matchesSearch =
      !search ||
      bookingCode.includes(search) ||
      customerName.includes(search) ||
      packageName.includes(search) ||
      event.includes(search) ||
      eventDate.includes(search);

    const matchesStatus = !status || bookingStatus === status;
    const matchesEvent = !eventType || event === eventType;

    const matchesMonth =
      !adminBookingState.selectedMonth ||
      eventDate.startsWith(adminBookingState.selectedMonth);

    const matchesDate =
      !adminBookingState.selectedDate ||
      eventDate === adminBookingState.selectedDate;

    return matchesSearch && matchesStatus && matchesEvent && matchesMonth && matchesDate;
  });

  adminBookingState.filtered = filtered;
  renderAdminBookingsTable(filtered);
}

function showBookingsForSelectedDate(dateStr) {
  const wrap = document.getElementById("calendar-booking-details");
  const content = document.getElementById("selected-date-content");
  if (!wrap || !content) return;

  const matches = adminBookingState.bookings.filter(
    b =>bookingTouchesDate(b, fullDateStr)
  );

  wrap.style.display = "block";

  if (!matches.length) {
    content.innerHTML = `
      <div style="font-size:13px;color:var(--text-muted)">
        No bookings found for ${dateStr}.
      </div>
    `;
    return;
  }

  content.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px">
      ${matches.map(b => `
        <div class="card card-sm" style="padding:12px">
          <div style="font-weight:700">${b.booking_code || `BK-${b.id}`}</div>
          <div style="font-size:13px">${b.customer_name || "-"}</div>
          <div style="font-size:13px">${b.event_type || "-"}</div>
          <div style="font-size:13px">${formatPesoHtml(Number(b.amount || 0))}</div>
          <div style="margin-top:6px">
            <span class="badge badge-${String(b.status || "").toLowerCase()}">
              ${b.status || "-"}
            </span>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

function formatDateLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
 
function renderBookingRows(data) {
  const validRows = (Array.isArray(data) ? data : []).filter(b => {
    return (
      (b.customer_name || "").trim() &&
      (b.event_type || "").trim() &&
      (b.event_date || "").trim() &&
      (b.package_name || "").trim()
    );
  });

  if (!validRows.length) {
    return `
      <tr>
        <td colspan="8">
          <div class="empty-state">
            <div class="empty-icon"><span class="material-symbols-rounded">receipt_long</span></div>
            <h3>No bookings yet</h3>
            <p class="text-muted">No complete booking records were found.</p>
          </div>
        </td>
      </tr>
    `;
  }

  return validRows.map(b => `
    <tr class="booking-${escHtml((b.status || "pending").toLowerCase())}">
      <td class="fw-600">${escHtml(b.booking_code || String(b.id || "—"))}</td>
      <td>${escHtml(b.customer_name || "—")}</td>
      <td><span class="badge badge-pink">${escHtml(b.event_type || "—")}</span></td>
      <td>${escHtml((b.event_date || "").split("T")[0] || "—")}</td>
      <td>${escHtml(b.package_name || "—")}</td>
      <td class="fw-600 text-pink">${formatPesoHtml(b.amount || 0)}</td>
      <td>
        <span class="badge badge-${escHtml((b.status || "pending").toLowerCase())}">
          ${escHtml(b.status || "pending")}
        </span>
      </td>
      <td>
        <div style="display:flex;gap:4px">
          <button class="btn btn-ghost btn-sm" onclick="openBookingDetails(${Number(b.id)})" aria-label="View booking details"><span class="material-symbols-rounded">visibility</span></button>
          
          <button class="btn btn-danger btn-sm" onclick="confirmDelete('booking','${Number(b.id)}')" aria-label="Delete booking"><span class="material-symbols-rounded">close</span></button>
        </div>
      </td>
    </tr>
  `).join("");
}
async function openBookingDetails(id) {
  try {
    const response = await fetch(`/api/bookings/${id}`);
    const booking = await response.json();

    if (!response.ok) {
      showCustomAlert(booking.message || booking.error || "Failed to load booking details.", "Error");
      return;
    }

    const content = `
      <div style="display:grid;gap:10px;text-align:left">
        <div><strong>Booking Code:</strong> ${escHtml(booking.booking_code || "—")}</div>
        <div><strong>Customer:</strong> ${escHtml(booking.customer_name || "—")}</div>
        <div><strong>Event:</strong> ${escHtml(booking.event_type || "—")}</div>
        <div><strong>Date:</strong> ${escHtml((booking.event_date || "").split("T")[0] || "—")}</div>
        <div><strong>Package:</strong> ${escHtml(booking.package_name || "—")}</div>
        <div><strong>Amount:</strong> ${formatPesoHtml(booking.amount || 0)}</div>
        <div><strong>Amount Paid:</strong> ${formatPesoHtml(booking.amount_paid || 0)}</div>
        <div><strong>Payment Status:</strong> ${escHtml(booking.payment_status || "—")}</div>
        <div><strong>Booking Status:</strong> ${escHtml(booking.status || "—")}</div>
        <div><strong>Email:</strong> ${escHtml(booking.email || "—")}</div>
        <div><strong>Phone:</strong> ${escHtml(booking.phone || "—")}</div>
        <div><strong>Address:</strong> ${escHtml(booking.address || "—")}</div>
      </div>
    `;

    showCustomAlert(content, "Booking Details", true);
  } catch (error) {
    console.error(error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

async function openBookingsByDate(dateStr){
  try{
    const response = await fetch(`/api/bookings-by-date/${dateStr}`);
    const data = await response.json();

    if(!response.ok){
      showCustomAlert(data.message || data.error || 'Failed to load bookings for date.','Error');
      return;
    }

    if(!data.length){
      showCustomAlert(`No bookings found for ${dateStr}.`, 'Calendar');
      return;
    }

    const content = data.map(b => `
      <div style="padding:10px 0;border-bottom:1px solid var(--border)">
        <div><strong>${escHtml(b.customer_name)}</strong> • ${escHtml(b.booking_code)}</div>
        <div class="text-sm text-muted">Event: ${escHtml(b.event_type)}</div>
        <div class="text-sm text-muted">Package/Items: ${escHtml(b.package_name)}</div>
        <div class="text-sm text-muted">Email: ${escHtml(b.email || '—')} | Phone: ${escHtml(b.phone || '—')}</div>
        <div class="text-sm text-muted">Amount: ${formatPesoHtml(b.amount)} | Status: ${escHtml(b.status)}</div>
      </div>
    `).join('');

    const box = document.getElementById('calendar-booking-details');
    if(box){
      box.innerHTML = `<div class="card"><h3 style="margin-bottom:10px">Bookings for ${dateStr}</h3>${content}</div>`;
      box.scrollIntoView({ behavior:'smooth', block:'nearest' });
    }else{
      showCustomAlert(`Bookings found for ${dateStr}. Add a details container below the calendar.`, 'Calendar');
    }
  }catch(error){
    console.error(error);
    showCustomAlert('Unable to connect to the server.','Error');
  }
}




let adminInventoryState = {
  items: [],
  filtered: []
};

function adminInventory(){
  return `
    <div class="inventory-page">
      <div class="page-header">
        <div class="page-header-row">
          <div>
            <h1>Inventory</h1>
            <p>Manage rental items and stock levels</p>
          </div>
          <button class="btn btn-primary" onclick="openModal('modal-add-item')">+ Add Item</button>
        </div>
      </div>

      <div class="filter-bar">
        <div class="search-wrap">
          <span class="search-icon material-symbols-rounded">search</span>
          <input
            class="form-input"
            placeholder="Search by name or category"
            oninput="filterInventory(this.value)"
            id="inv-search"
          >
        </div>

        <select class="form-input" id="inv-status-f" onchange="filterInventory(document.getElementById('inv-search').value)">
          <option value="">All Status</option>
          <option value="available">Available</option>
          <option value="low">Low Stock</option>
          <option value="out">Out of Stock</option>
        </select>

        <select class="form-input" id="inv-cat-f" onchange="filterInventory(document.getElementById('inv-search').value)">
          <option value="">All Categories</option>
          <option value="Decoration">Decoration</option>
          <option value="Furniture">Furniture</option>
          <option value="Lighting">Lighting</option>
          <option value="Catering">Catering</option>
          <option value="Entertainment">Entertainment</option>
        </select>

        <span class="text-muted">
          Total: <strong id="inv-total-count">0 items</strong>
        </span>
      </div>

      <div id="inv-grid">
        <div class="loading-state">
          <div class="empty-icon">Generating</div>
          <h3>Loading inventory...</h3>
        </div>
      </div>
    </div>
  `;
}

async function loadAdminInventory() {
  try {
    const response = await fetch("/api/inventory");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || data.error || "Failed to load inventory.", "Error");
      return;
    }

    adminInventoryState.items = Array.isArray(data) ? data : [];
    adminInventoryState.filtered = [...adminInventoryState.items];

    renderInventoryCardsFromApi(adminInventoryState.filtered);
    updateInventoryTotal(adminInventoryState.filtered.length);
  } catch (error) {
    console.error(error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

function updateInventoryTotal(count = adminInventoryState.filtered.length) {
  const el = document.getElementById("inv-total-count");
  if (el) el.textContent = `${count} items`;
}

function renderInventoryCards(data){
  if(!data.length)return`<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon"><span class="material-symbols-rounded">inventory_2</span></div><h3>No items found</h3><button class="btn btn-primary btn-sm" onclick="openModal('modal-add-item')">+ Add Item</button></div>`;
  const sm={available:'status-available',low:'status-low',out:'status-out'};
  const sl={available:'Available',low:'Low Stock',out:'Out of Stock'};
  return data.map(item=>`<div class="inv-card">
    <div class="inv-card-header">
      <div><div class="inv-card-title">${escHtml(item.name)}</div><div class="inv-card-sku">${item.sku} · ${item.cat}</div></div>
      <span class="badge ${sm[item.status]||'status-available'}">${sl[item.status]||item.status}</span>
    </div>
    <div><span class="inv-card-price">${formatPesoHtml(item.price)}</span> <span class="text-muted text-sm">/rental</span></div>
    <div class="inv-card-footer">
      <span class="text-sm">Stock: <strong>${item.qty}</strong></span>
      <div style="display:flex;gap:5px">
        <button class="btn btn-outline btn-sm" onclick="editInventoryItem(${item.id})">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="confirmDelete('inv',${item.id})" aria-label="Delete item"><span class="material-symbols-rounded">close</span></button>
      </div>
    </div>
  </div>`).join('');
}


function filterInventory(q){
  const search = (q || "").trim().toLowerCase();
  const status = (document.getElementById("inv-status-f")?.value || "").toLowerCase();
  const category = (document.getElementById("inv-cat-f")?.value || "").toLowerCase();

  adminInventoryState.filtered = adminInventoryState.items.filter(i => {
    const itemName = String(i.item_name || "").toLowerCase();
    const itemCategory = String(i.category || "").toLowerCase();
    const itemStatus = String(i.status || "").toLowerCase();
    const priceUnit = String(i.price_unit || "").toLowerCase();

    const matchesSearch =
      !search ||
      itemName.includes(search) ||
      itemCategory.includes(search) ||
      priceUnit.includes(search);

    const matchesStatus = !status || itemStatus === status;
    const matchesCategory = !category || itemCategory === category;

    return matchesSearch && matchesStatus && matchesCategory;
  });

  renderInventoryCardsFromApi(adminInventoryState.filtered);
  updateInventoryTotal(adminInventoryState.filtered.length);
}

const adminPackageState = {
  items: []
};

async function loadAdminPackages() {
  try {
    const response = await fetch("/api/packages");
    const data = await response.json();

    if (!response.ok) {
      showToast("error", data.message || data.error || "Failed to load packages.");
      return;
    }

    adminPackageState.items = Array.isArray(data) ? data : [];

    const wrap = document.getElementById("admin-package-grid");
    if (!wrap) return;

   wrap.innerHTML = adminPackageState.items.map(p => {
  const imageHtml = p.image
    ? `<img src="${p.image}" alt="${escHtml(p.name || '')}" class="package-media-el">`
    : `
      <div class="package-media-placeholder">
        <div class="package-media-icon"></div>
        <div class="package-media-text">No Image</div>
      </div>
    `;

  return `
    <div class="package-card">
      <div class="package-media">
        ${imageHtml}
      </div>

      <div style="padding:16px 16px 0;display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div class="pkg-name">${escHtml(p.name)}</div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-outline btn-sm" onclick="editPkg(${p.id})">Edit</button>
        </div>
      </div>

      <div class="pkg-price" style="padding:0 16px">${formatPesoHtml(p.price)}</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px;padding:0 16px">${escHtml(p.desc || "")}</div>
      <ul class="pkg-items" style="padding:0 16px">${(p.items || []).map(i => `<li>${escHtml(i)}</li>`).join("")}</ul>

      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:8px;padding:0 16px 16px">
        <span class="badge badge-pink">Available: ${p.avail}</span>
        <span style="font-size:13px;color:var(--text-muted)">${(p.items || []).length} items</span>
      </div>
    </div>
  `;
}).join("");
  } catch (error) {
    console.error(error);
    showToast("error", "Unable to connect to the server.");
  }
}

let inventoryOptions = [];

async function loadInventoryOptions() {
  try {
    const response = await fetch("/api/inventory");
    const data = await response.json();

    if (!response.ok) {
      showToast("error", data.message || data.error || "Failed to load inventory items.");
      return [];
    }

    inventoryOptions = Array.isArray(data) ? data : [];
    renderInventoryDatalist();
    return inventoryOptions;
  } catch (error) {
    console.error(error);
    showToast("error", "Unable to connect to the server.");
    return [];
  }
}

function renderInventoryDatalist() {
  let list = document.getElementById("inventory-options-list");
  if (!list) return;

  list.innerHTML = inventoryOptions.map(item => `
    <option value="${escHtml(item.item_name)}" data-id="${Number(item.id)}">
  `).join("");
}

function findInventoryByName(name) {
  const clean = (name || "").trim().toLowerCase();
  return inventoryOptions.find(item => (item.item_name || "").trim().toLowerCase() === clean) || null;
}

function adminPackagesPage(){
  return `<div class="page-header">
    <div class="page-header-row">
      <div><h1>Party Packages</h1><p>Manage package offerings for customers</p></div>
      <button class="btn btn-primary" onclick="openAddPackageModal()">+ Add Package</button>
    </div>
  </div>
  <div class="product-grid" id="admin-package-grid"></div>`;
}
function adminPackageCard(p){
  return `<div class="package-card">
    <div style="display:flex;justify-content:space-between;align-items:start;margin-bottom:6px">
      <div class="pkg-name">${escHtml(p.name)}</div>
      <div style="display:flex;gap:5px;flex-shrink:0">
        <button class="btn btn-outline btn-sm" onclick="editPkg(${p.id})">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="confirmDelete('pkg',${p.id})" aria-label="Delete package"><span class="material-symbols-rounded">close</span></button>
      </div>
    </div>
    <div class="pkg-price">${formatPesoHtml(p.price)}</div>
    <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px">${escHtml(p.desc)}</div>
    <ul class="pkg-items">${p.items.map(i=>`<li>${escHtml(i)}</li>`).join('')}</ul>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
      <span class="badge badge-pink">Available: ${p.avail}</span>
      <span class="text-sm text-muted">${p.items.length} items</span>
    </div>
  </div>`;
}

const adminCustomerState = {
  items: [],
  filtered: []
};

function adminCustomers(){
  return `<div class="page-header">
    <div class="page-header-row">
      <div><h1>Customers</h1><p>Customer database and booking history</p></div>
    </div>
  </div>
  <div class="filter-bar">
    <div class="search-wrap">
      <span class="search-icon material-symbols-rounded">search</span>
<input class="form-input" placeholder="Search customers..." oninput="filterCustomers(this.value)" id="cust-search">    </div>
  </div>
  <div class="table-wrap"><table class="data-table">
    <thead>
      <tr>
        <th>ID</th>
        <th>Name</th>
        <th>Email</th>
        <th>Phone</th>
        <th>Bookings</th>
        <th>Total Spent</th>
        <th>Joined</th>
        <th>Actions</th>
      </tr>
    </thead>
    <tbody id="customers-tbody">${renderCustomerRows([])}</tbody>
  </table></div>`;
}

function renderCustomerRows(data){
  if(!data.length){
    return `<tr>
      <td colspan="8">
        <div class="empty-state">
          <div class="empty-icon"><span class="material-symbols-rounded">groups</span></div>
          <h3>No customers yet</h3>
          <p class="text-muted">Customers will appear automatically when accounts are created.</p>
        </div>
      </td>
    </tr>`;
  }

  return data.map(c => `<tr>
    <td class="fw-600">${escHtml(c.customer_code || String(c.id || "—"))}</td>
    <td>
      <div style="display:flex;align-items:center;gap:8px">
        <div class="avatar" style="width:28px;height:28px;font-size:11px">${escHtml((c.name || "?")[0])}</div>
        ${escHtml(c.name || "—")}
      </div>
    </td>
    <td class="text-muted">${escHtml(c.email || "—")}</td>
    <td class="text-muted">${escHtml(c.phone || "—")}</td>
    <td><span class="badge badge-pink">${Number(c.bookings || 0)}</span></td>
    <td class="fw-600 text-pink">${formatPesoHtml(c.total_spent || 0)}</td>
    <td class="text-muted">${escHtml(c.joined || "—")}</td>
    <td>
      <div style="display:flex;gap:5px">
        <button class="btn btn-outline btn-sm" onclick="viewCustomer(${Number(c.id)})">View</button>
      </div>
    </td>
  </tr>`).join("");
}

async function loadAdminCustomers() {
  try {
    const response = await fetch("/api/customers");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || data.error || "Failed to load customers.", "Error");
      return;
    }

    adminCustomerState.items = Array.isArray(data) ? data : [];
    adminCustomerState.filtered = [...adminCustomerState.items];
    renderAdminCustomersTable(adminCustomerState.filtered);
  } catch (error) {
    console.error(error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

function filterCustomers(q) {
  const search = (q || "").trim().toLowerCase();

  adminCustomerState.filtered = adminCustomerState.items.filter(c => {
    const code = String(c.customer_code || "").toLowerCase();
    const name = String(c.name || "").toLowerCase();
    const email = String(c.email || "").toLowerCase();
    const phone = String(c.phone || "").toLowerCase();

    return (
      !search ||
      code.includes(search) ||
      name.includes(search) ||
      email.includes(search) ||
      phone.includes(search)
    );
  });

  renderAdminCustomersTable(adminCustomerState.filtered);
}

function renderAdminCustomersTable(data) {
  const tbody = document.getElementById("customers-tbody");
  if (tbody) tbody.innerHTML = renderCustomerRows(data);
}


async function viewCustomer(id){
  try {
    const response = await fetch(`/api/customers/${id}/bookings`);
    const bookings = await response.json();

    if (!response.ok) {
      showCustomAlert(bookings.message || bookings.error || "Failed to load customer bookings.", "Error");
      return;
    }

    const customer = adminCustomerState.items.find(c => Number(c.id) === Number(id));

    const bookingRows = bookings.length
      ? bookings.map(b => `
          <div style="padding:10px 0;border-bottom:1px solid var(--border)">
            <div><strong>${escHtml(b.package_name || "—")}</strong></div>
            <div class="text-sm text-muted">Date: ${escHtml((b.event_date || "").split("T")[0] || "—")}</div>
            <div class="text-sm text-muted">Event: ${escHtml(b.event_type || "—")}</div>
            <div class="text-sm text-muted">Booking Code: ${escHtml(b.booking_code || "—")}</div>
            <div class="text-sm text-muted">Booking Status: ${escHtml(b.status || "—")}</div>
            <div class="text-sm text-muted">Payment Status: ${escHtml(b.payment_status || "—")}</div>
          </div>
        `).join("")
      : `<p class="text-muted">No bookings found for this customer.</p>`;

    const content = `
      <div style="display:grid;gap:12px;text-align:left">
        <div><strong>Name:</strong> ${escHtml(customer?.name || "—")}</div>
        <div><strong>Email:</strong> ${escHtml(customer?.email || "—")}</div>
        <div><strong>Phone:</strong> ${escHtml(customer?.phone || "—")}</div>
        <div><strong>Total Spent:</strong> ${formatPesoHtml(customer?.total_spent || 0)}</div>
        <div><strong>Total Bookings:</strong> ${Number(customer?.bookings || 0)}</div>
        <div>
          <strong>Booking History:</strong>
          <div style="margin-top:8px">${bookingRows}</div>
        </div>
      </div>
    `;

    showCustomAlert(content, "Customer Details", true);
  } catch (error) {
    console.error(error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

let adminSalesCache = {
  transactions: [],
  totalRevenue: 0,
  paidRevenue: 0,
  count: 0,
  avgPerBooking: 0
};

async function loadAdminSales(){
  try{
    const res = await fetch('/api/admin-sales');
    const data = await res.json();

    if(!res.ok){
      throw new Error(data.error || data.message || 'Failed to load sales data');
    }

    adminSalesCache = {
      transactions: Array.isArray(data.transactions) ? data.transactions : [],
      totalRevenue: Number(data.totalRevenue || 0),
      paidRevenue: Number(data.paidRevenue || 0),
      count: Number(data.count || 0),
      avgPerBooking: Number(data.avgPerBooking || 0)
    };

    return adminSalesCache;
  }catch(err){
    console.error('loadAdminSales error:', err);
    adminSalesCache = {
      transactions: [],
      totalRevenue: 0,
      paidRevenue: 0,
      count: 0,
      avgPerBooking: 0
    };
    return adminSalesCache;
  }
}

async function adminSales(){
  await loadAdminSales();

  const txns = adminSalesCache.transactions || [];
  const totalRev = Number(adminSalesCache.totalRevenue || 0);
  const paidRev = Number(adminSalesCache.paidRevenue || 0);
  const count = Number(adminSalesCache.count || 0);
  const avg = Number(adminSalesCache.avgPerBooking || 0);

 return `<div class="sales-page-compact">
  <div class="page-header">
    <div><h1>Sales / Transactions</h1><p>Revenue and transaction records</p></div>
  </div>

  <div class="filter-bar">
    <input type="date" class="form-input" style="width:155px" id="sales-from">
    <span style="color:var(--text-muted)">to</span>
    <input type="date" class="form-input" style="width:155px" id="sales-to">
    <button class="btn btn-outline btn-sm" onclick="filterSales()">Filter</button>
    <button class="btn btn-ghost btn-sm" onclick="clearSalesFilter()">Clear</button>
  </div>

  <div class="sales-stats">
    <div class="stat-card" style="cursor:default"><div class="stat-icon"><span class="material-symbols-rounded">payments</span></div><div class="stat-value" id="ss-total">&#8369;${shortNum(totalRev)}</div><div class="stat-label">Booked Revenue</div></div>
    <div class="stat-card" style="cursor:default"><div class="stat-icon"><span class="material-symbols-rounded">task_alt</span></div><div class="stat-value" id="ss-paid">&#8369;${shortNum(paidRev)}</div><div class="stat-label">Collected Revenue</div></div>
    <div class="stat-card" style="cursor:default"><div class="stat-icon"><span class="material-symbols-rounded">receipt_long</span></div><div class="stat-value" id="ss-count">${count}</div><div class="stat-label">Transactions</div></div>
    <div class="stat-card" style="cursor:default"><div class="stat-icon"><span class="material-symbols-rounded">query_stats</span></div><div class="stat-value" id="ss-avg">&#8369;${shortNum(Math.round(avg || 0))}</div><div class="stat-label">Avg. per Booking</div></div>
  </div>

  <div class="charts-grid">
    <div class="chart-card"><div class="chart-title">Revenue Trend</div><div class="chart-wrap"><canvas id="chart-sales-trend"></canvas></div></div>
    <div class="chart-card"><div class="chart-title">Sales by Package</div><div class="chart-wrap"><canvas id="chart-sales-pkg"></canvas></div></div>
  </div>

  <div class="card">
    <div class="chart-title" style="margin-bottom:14px">Transaction Records</div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr>
        <th>TXN ID</th>
        <th>BOOKING ID</th>
        <th>CUSTOMER</th>
        <th>ITEM / PACKAGE</th>
        <th>PAID AMOUNT</th>
        <th>BOOKING TOTAL</th>
        <th>DATE</th>
        <th>STATUS</th>
      </tr></thead>
      <tbody id="txn-tbody">${renderTxnRows(txns)}</tbody>
    </table></div>
  </div>
</div>`;
}

function renderTxnRows(data) {
  if (!data || !data.length) {
    return `
      <tr>
        <td colspan="8">
          <div class="empty-state">
            <div class="empty-icon"><span class="material-symbols-rounded">payments</span></div>
            <h3>No transactions yet</h3>
            <p style="color:var(--text-muted)">Transactions will appear here after successful paid bookings.</p>
          </div>
        </td>
      </tr>
    `;
  }

  return data.map(t => {
    const paidAmount = Number(t.paid_amount ?? t.amount_paid ?? t.amount ?? 0);
    const bookingTotal = Number(t.booking_total ?? t.total_amount ?? t.total ?? 0);

    const rawStatus = String(t.status || "").toLowerCase();
    const badgeClass =
      rawStatus === "paid" ? "confirmed" :
      rawStatus === "partial" ? "pending" :
      rawStatus === "cancelled" ? "cancelled" :
      "pending";

    return `
      <tr onclick="openTxnDetails(${Number(t.id)})" style="cursor:pointer" title="View transaction details">
        <td class="fw-600">${escHtml(String(t.id ?? "-"))}</td>
        <td>${escHtml(String(t.booking_id ?? "-"))}</td>
        <td>${escHtml(String(t.customer_name ?? t.customer ?? "-"))}</td>
        <td>${escHtml(String(t.package_name ?? t.pkg ?? "-"))}</td>
        <td class="fw-600 text-pink">${formatPesoHtml(paidAmount)}</td>
        <td class="fw-600">${formatPesoHtml(bookingTotal)}</td>
        <td>${escHtml(String(t.date || t.created_at || "-").slice(0, 10))}</td>
        <td>
          <span class="badge badge-${badgeClass}">
            ${escHtml(String(t.status || "-"))}
          </span>
        </td>
      </tr>
    `;
  }).join("");
}

function openTxnDetails(txnId) {
  const txns = adminSalesCache.transactions || [];
  const t = txns.find(x => Number(x.id) === Number(txnId));

  if (!t) {
    showToast("error", "Transaction not found.");
    return;
  }

  const paidAmount = Number(t.paid_amount ?? t.amount_paid ?? t.amount ?? 0);
  const bookingTotal = Number(t.booking_total ?? t.total_amount ?? t.total ?? 0);
  const balance = Math.max(0, bookingTotal - paidAmount);

  const rawStatus = String(t.status || "").toLowerCase();
  const badgeClass =
    rawStatus === "paid" ? "confirmed" :
    rawStatus === "partial" ? "pending" :
    rawStatus === "cancelled" ? "cancelled" :
    "pending";

  const row = (label, value) => `
    <div style="display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-bottom:1px solid var(--border)">
      <div style="font-size:13px;color:var(--text-muted);min-width:140px">${label}</div>
      <div style="font-weight:600;text-align:right;flex:1">${value}</div>
    </div>
  `;

  const content = `
    <div style="display:flex;flex-direction:column;gap:16px;max-width:100%">
      <div class="card card-sm" style="padding:18px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">Transaction ID</div>
            <div style="font-size:22px;font-weight:700">#${escHtml(String(t.id ?? "-"))}</div>
          </div>
          <span class="badge badge-${badgeClass}" style="font-size:12px;padding:6px 12px">
            ${escHtml(String(t.status || "-"))}
          </span>
        </div>
      </div>

      <div class="card card-sm" style="padding:18px">
        <div style="font-size:15px;font-weight:700;margin-bottom:10px">Transaction Summary</div>
        ${row("Booking ID", escHtml(String(t.booking_id ?? "-")))}
        ${row("Customer", escHtml(String(t.customer_name ?? t.customer ?? "-")))}
        ${row("Item / Package", escHtml(String(t.package_name ?? t.pkg ?? "-")))}
        ${row("Paid Amount", `${formatPesoHtml(paidAmount)}`)}
        ${row("Booking Total", `${formatPesoHtml(bookingTotal)}`)}
        ${row("Remaining Balance", `${formatPesoHtml(balance)}`)}
        ${row("Date", escHtml(String(t.date || t.created_at || "-").slice(0, 10)))}
      </div>


    </div>
  `;

  showCustomAlert(content, "Transaction Details", true);
}

function filterSales() {
  const from = document.getElementById('sales-from')?.value || '';
  const to = document.getElementById('sales-to')?.value || '';

  let data = [...(adminSalesCache.transactions || [])];

  if (from) data = data.filter(t => (t.date || '') >= from);
  if (to) data = data.filter(t => (t.date || '') <= to);

  const bookingMap = new Map();
  data.forEach(t => {
    const bookingId = Number(t.booking_id || 0);
    const bookingTotal = Number(t.booking_total || t.booking_amount || 0);
    const bookingStatus = String(t.booking_status || '').toLowerCase();

    if (
      bookingId &&
      bookingTotal > 0 &&
      (bookingStatus === 'confirmed' || bookingStatus === 'completed')
    ) {
      bookingMap.set(bookingId, bookingTotal);
    }
  });

  const totalRev = [...bookingMap.values()].reduce((a, v) => a + v, 0);
  const paidRev = data.reduce((a, t) => a + Number(t.paid_amount || t.amount || 0), 0);

  const tbody = document.getElementById('txn-tbody');
  if (tbody) tbody.innerHTML = renderTxnRows(data);

  const totalEl = document.getElementById('ss-total');
  const paidEl = document.getElementById('ss-paid');
  const countEl = document.getElementById('ss-count');
  const avgEl = document.getElementById('ss-avg');

  if (totalEl) totalEl.textContent = `\u20B1${shortNum(totalRev)}`;
  if (paidEl) paidEl.textContent = `\u20B1${shortNum(paidRev)}`;
  if (countEl) countEl.textContent = data.length;
  if (avgEl) avgEl.textContent = `\u20B1${shortNum(bookingMap.size ? Math.round(totalRev / bookingMap.size) : 0)}`;
}

function clearSalesFilter(){
  const from = document.getElementById('sales-from');
  const to = document.getElementById('sales-to');

  if(from) from.value = '';
  if(to) to.value = '';

  filterSales();
}
function adminAI(){
  const bks=DB.bookings();const rev=DB.transactions().filter(t=>t.status==='paid').reduce((a,t)=>a+t.amount,0);
  const topEvent=mostCommon(bks.map(b=>b.event))||'Birthday';
  const score=Math.min(99,75+Math.floor(bks.length*1.5));
  return `<div class="page-header">
    <div class="page-header-row">
      <div><h1>AI Insights</h1><p>Smart analytics powered by data analysis</p></div>
    </div>
  </div>
  <div class="card" style="margin-bottom:20px;border-left:4px solid var(--pink-400)">
    <div class="flex-between" style="margin-bottom:12px">
      <div style="display:flex;align-items:center;gap:10px"><span style="font-size:22px"><span class="material-symbols-rounded">smart_toy</span></span><h3 style="font-size:17px">AI Analysis Summary</h3></div>
      <span class="badge badge-pink">Updated just now</span>
    </div>
    <p style="font-size:14px;color:var(--text-muted);line-height:1.7">Based on current booking data, <strong style="color:var(--text)">${topEvent} events</strong> lead with ${bks.filter(b=>b.event===topEvent).length} bookings. Total paid revenue is <strong style="color:var(--text)">${formatPesoHtml(rev)}</strong>. ${DB.inventory().filter(i=>i.status==='out').length} inventory item(s) need restocking. Business health score: <strong style="color:var(--pink-600)">${score}/100 — ${score>=85?'Excellent':score>=70?'Good':'Fair'}</strong>.</p>
  </div>
  <div class="insights-grid">
    <div class="insight-card"><div class="insight-header"><span class="insight-icon"><span class="material-symbols-rounded">query_stats</span></span><div class="insight-title">Rental Analytics</div></div><div class="insight-body">${topEvent} packages lead demand. Wedding packages generate the highest revenue per event. Consider seasonal bundling to increase conversion rates.</div></div>
    <div class="insight-card" style="border-left-color:var(--gold)"><div class="insight-header"><span class="insight-icon"><span class="material-symbols-rounded">trending_up</span></span><div class="insight-title">Demand Prediction</div></div><div class="insight-body">Expect 35–45% increase in bookings during March–May. Debut Royale availability should increase. Valentine's and graduation season spikes detected in the data.</div></div>
    <div class="insight-card" style="border-left-color:#22c55e"><div class="insight-header"><span class="insight-icon"><span class="material-symbols-rounded">inventory_2</span></span><div class="insight-title">Inventory Optimization</div></div><div class="insight-body">${DB.inventory().filter(i=>i.status==='out').length>0?DB.inventory().filter(i=>i.status==='out').map(i=>i.name).join(', ')+' need restocking.':'All inventory adequately stocked.'} Low-stock: ${DB.inventory().filter(i=>i.status==='low').map(i=>i.name).join(', ')||'None'}.</div></div>
    <div class="insight-card" style="border-left-color:#3b82f6"><div class="insight-header"><span class="insight-icon"><span class="material-symbols-rounded">payments</span></span><div class="insight-title">Revenue Trends</div></div><div class="insight-body">Revenue grew 8% MoM. Confirmed bookings represent ${formatPesoHtml(rev)} paid. Consider dynamic pricing for peak weekends to maximize yield.</div></div>
  </div>
  <div class="charts-grid">
    <div class="chart-card"><div class="chart-title">Booking Forecast (Next 6 Months)</div><div class="chart-wrap"><canvas id="chart-forecast"></canvas></div></div>
    <div class="chart-card"><div class="chart-title">Top Rented Items</div><div class="chart-wrap"><canvas id="chart-top-rent"></canvas></div></div>
  </div>`;
}

function adminInsightsRedirect(){
  return adminNav('ai');
}
function generateReport(name,format){showToast('success',`Generating ${name} as ${format}...`);setTimeout(()=>showToast('success',`${name} (${format}) ready for download!`),1500);addActivity('description',`${name} exported as ${format}`);}

function adminSettings(){
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

  return `<div class="page-header">
    <h1>Settings</h1>
    <p>System configuration and preferences</p>
  </div>

  <div class="settings-section">
    <h3><span class="material-symbols-rounded">storefront</span> Shop Information</h3>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
      <div class="form-group">
        <label class="form-label">Shop Name</label>
        <input class="form-input" id="as-name" type="text" placeholder="Name">
      </div>

      <div class="form-group">
        <label class="form-label">Contact Email</label>
        <input class="form-input" id="as-email" type="email" placeholder="Contact email">
      </div>

      <div class="form-group">
        <label class="form-label">Phone</label>
        <input
          class="form-input"
          id="as-phone"
          type="text"
          placeholder="09"
          inputmode="numeric"
          maxlength="11"
          oninput="this.value=this.value.replace(/[^0-9]/g,'').slice(0,11)"
        >
      </div>

      <div class="form-group">
        <label class="form-label">Address</label>
        <input class="form-input" placeholder="Shop address" id="as-address">
      </div>
    </div>

    <button class="btn btn-primary btn-sm" onclick="saveAdminShopSettings()">Save Changes</button>
  </div>

  <div class="settings-section">
    <h3>Appearance / Theme</h3>
    <p style="font-size:13px;color:var(--text-muted);margin-bottom:14px">Choose your preferred display mode</p>
    <div style="display:flex;gap:14px;max-width:340px">
      <div class="theme-option ${!isDark ? 'active' : ''}" data-theme-option="light" onclick="setTheme('light')">
        <div class="theme-preview theme-preview-light"></div>
        <span style="font-size:13px;font-weight:500">Light Mode</span>
      </div>

      <div class="theme-option ${isDark ? 'active' : ''}" data-theme-option="dark" onclick="setTheme('dark')">
        <div class="theme-preview theme-preview-dark"></div>
        <span style="font-size:13px;font-weight:500">Dark Mode</span>
      </div>
    </div>
  </div>

  <div class="settings-section">
    <h3><span class="material-symbols-rounded">shield_lock</span> Security</h3>
    <div style="max-width:100%">
      <div style="max-width:360px">
        <div class="form-group">
          <label class="form-label">Current Password</label>
          <div class="password-wrap">
            <input class="form-input" type="password" id="as-oldpw" placeholder="••••••••">
            <button type="button" class="eye-btn" onclick="togglePassword('as-oldpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">New Password</label>
          <div class="password-wrap">
            <input class="form-input" type="password" id="as-newpw" placeholder="••••••••">
            <button type="button" class="eye-btn" onclick="togglePassword('as-newpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Confirm New Password</label>
          <div class="password-wrap">
            <input class="form-input" type="password" id="as-conpw" placeholder="••••••••">
            <button type="button" class="eye-btn" onclick="togglePassword('as-conpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
          </div>
        </div>

        <button class="btn btn-primary btn-sm" onclick="changeAdminPassword()">Update Password</button>
      </div>

      <div class="card" style="margin-top:20px;">
        <div class="section-header">
          <h3>Activity Log</h3>
          <button class="btn btn-outline btn-sm" onclick="loadAdminLogs()">Refresh</button>
        </div>

        <div style="overflow:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Admin</th>
                <th>Module</th>
                <th>Action</th>
                <th>Target</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody id="admin-logs-tbody">
              <tr><td colspan="6">Loading activity logs...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>`;
}


  
          
// -- UI HELPERS ------------------------------------------------
const customerDialogFocusReturn = new WeakMap();
const customerDialogStack = [];

function getCustomerDialogFocusable(dialog) {
  if (!dialog) return [];
  return [...dialog.querySelectorAll("button:not([disabled]):not([hidden]), [href]:not([hidden]), input:not([disabled]):not([type='hidden']):not([hidden]), textarea:not([disabled]):not([hidden]), select:not([disabled]):not([hidden]), [tabindex]:not([tabindex='-1']):not([hidden])")]
    .filter(element => element.getClientRects().length > 0);
}

function activateCustomerDialog(dialog, preferredFocus) {
  if (!dialog) return;
  if (!dialog.classList.contains("open")) {
    let returnTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const owningPopover = returnTarget?.closest?.(".notif-dropdown, .profile-dropdown, .message-dropdown");
    if (owningPopover) {
      returnTarget = document.querySelector(`[aria-controls="${owningPopover.id}"]`) || returnTarget;
    }
    customerDialogFocusReturn.set(dialog, returnTarget);
  }
  closeAllDrops();
  closeCustomerSidebar({ returnFocus: false });
  dialog.classList.add("open");
  dialog.setAttribute("aria-hidden", "false");
  const existingStackIndex = customerDialogStack.indexOf(dialog);
  if (existingStackIndex >= 0) customerDialogStack.splice(existingStackIndex, 1);
  customerDialogStack.push(dialog);
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => (preferredFocus || getCustomerDialogFocusable(dialog)[0] || dialog).focus?.());
  syncTransactionalChatbotVisibility();
}

function deactivateCustomerDialog(dialog, { returnFocus = true } = {}) {
  if (!dialog) return;
  dialog.classList.remove("open");
  dialog.setAttribute("aria-hidden", "true");
  const stackIndex = customerDialogStack.indexOf(dialog);
  if (stackIndex >= 0) customerDialogStack.splice(stackIndex, 1);
  const otherDialogOpen = document.querySelector(".modal-overlay.open, .custom-alert-overlay.open, .confirm-modal.open, .service-image-viewer.open, #cart-sidebar.open");
  if (!otherDialogOpen) document.body.classList.remove("modal-open");
  const trigger = customerDialogFocusReturn.get(dialog);
  customerDialogFocusReturn.delete(dialog);
  if (returnFocus && trigger && document.contains(trigger)) trigger.focus();
  syncTransactionalChatbotVisibility();
}

function openModal(id){const m=document.getElementById(id);activateCustomerDialog(m);}
function closeModal(id){const m=document.getElementById(id);deactivateCustomerDialog(m);}
function clearModal(ids){ids.forEach(id=>{const el=document.getElementById(id);if(el)el.value='';});}
document.querySelectorAll('.modal-overlay').forEach(modal => {
  modal.addEventListener('click', event => {
    if (event.target !== modal) return;
    if (modal.id === "product-detail-modal") closeProductDetailModal();
    else deactivateCustomerDialog(modal);
  });
});


function showToast(type, msg){
  const container = document.getElementById("toast");
  if (!container) return;
  const normalizedType = ["success", "error", "warning", "info"].includes(String(type).toLowerCase()) ? String(type).toLowerCase() : "info";
  const message = String(msg ?? "");
  const signature = `${normalizedType}:${message}`;
  if ([...container.children].some(toast => toast.dataset.signature === signature)) return;
  const icons = { success: "check_circle", error: "error", warning: "warning", info: "info" };
  const titles = { success: "Success", error: "Something went wrong", warning: "Please check", info: "Notice" };
  const duration = normalizedType === "warning" || normalizedType === "error" ? 6000 : 4500;
  const el = document.createElement("div");
  el.className = `toast-item ${normalizedType} is-entering`;
  el.dataset.signature = signature;
  el.tabIndex = 0;
  el.setAttribute("role", normalizedType === "warning" || normalizedType === "error" ? "alert" : "status");
  el.setAttribute("aria-live", normalizedType === "warning" || normalizedType === "error" ? "assertive" : "polite");
  const icon = document.createElement("span");
  icon.className = "toast-icon material-symbols-rounded";
  icon.textContent = icons[normalizedType];
  const content = document.createElement("div");
  content.className = "toast-content";
  const title = document.createElement("strong");
  title.textContent = titles[normalizedType];
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;
  content.append(title, text);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";
  const progress = document.createElement("span");
  progress.className = "toast-progress";
  el.append(icon, content, close, progress);
  container.prepend(el);
  requestAnimationFrame(() => el.classList.remove("is-entering"));
  while (container.children.length > 4) container.lastElementChild?.remove();

  let remaining = duration;
  let startedAt = Date.now();
  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (timer) clearTimeout(timer);
    el.classList.add("is-leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 350);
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
  el.addEventListener("mouseenter", pause);
  el.addEventListener("mouseleave", resume);
  el.addEventListener("focusin", pause);
  el.addEventListener("focusout", event => { if (!el.contains(event.relatedTarget)) resume(); });
  progress.style.animationDuration = `${duration}ms`;
  resume();
}
function showFieldError(id,msg){
  const el=document.getElementById(id);
  if(!el){showToast('error',msg);return;}
  el.style.borderColor='#ef4444';el.style.boxShadow='0 0 0 3px rgba(239,68,68,.12)';
  showToast('error',msg);el.focus();
  setTimeout(()=>{el.style.borderColor='';el.style.boxShadow='';},2000);
}
let topbarPopoverSequence = 0;

function setTopbarPopoverState(popover, isOpen) {
  if (!popover) return;
  popover.classList.toggle("open", isOpen);
  const trigger = document.querySelector(`[aria-controls="${popover.id}"]`);
  trigger?.setAttribute("aria-expanded", String(isOpen));
}

function toggleTopbarPopover(id) {
  const popover = document.getElementById(id);
  if (!popover) return;
  const shouldOpen = !popover.classList.contains("open");
  closeAllDrops();
  if (shouldOpen) {
    if (chatOpen) minimizeChatbot();
    setTopbarPopoverState(popover, true);
  }
}

function toggleNotif(key) {
  const popover = document.getElementById(`notif-${key}`);
  const shouldOpen = Boolean(popover && !popover.classList.contains("open"));
  toggleTopbarPopover(`notif-${key}`);
  if (key === "c" && shouldOpen) {
    renderCustomerNotificationDropdown(notificationCache.customer);
    updateCustomerNotificationBadge(notificationCache.customer);
    void refreshCustomerNotificationUI();
  }
}

function toggleProfileDrop(key) {
  toggleTopbarPopover(`profile-drop-${key}`);
}

function closeAllDrops() {
  topbarPopoverSequence += 1;
  document
    .querySelectorAll(".notif-dropdown, .profile-dropdown, .message-dropdown")
    .forEach(el => setTopbarPopoverState(el, false));
}
document.addEventListener("click", function(e) {
  if (!e.target.closest(".header-pop-wrap")) closeAllDrops();
  if (!e.target.closest("#view-guest .guest-nav")) closeGuestNavigation();

  if (
    !e.target.closest(".chatbot-fab") &&
    !e.target.closest(".chatbot-panel") &&
    typeof chatOpen !== "undefined" &&
    chatOpen
  ) {
    minimizeChatbot();
  }
});

document.addEventListener("click", (event) => {
  const rentalCategoryChip = event.target.closest("[data-rental-category][data-rental-scope]");
  if (rentalCategoryChip) {
    setRentalCategory(rentalCategoryChip.dataset.rentalScope, rentalCategoryChip.dataset.rentalCategory || "");
    return;
  }

  const rentalDetailBtn = event.target.closest(".js-view-rental-detail");
  if (rentalDetailBtn) {
    openProductDetailModal(rentalDetailBtn.dataset.inventoryId);
    return;
  }

  const rentalAddBtn = event.target.closest(".js-add-rental-card");
  if (rentalAddBtn) {
    addRentalFromCatalog(rentalAddBtn.dataset.inventoryId);
    return;
  }

  const openBtn = event.target.closest(".js-view-product-detail");
  if (openBtn) {
    event.preventDefault();
    event.stopPropagation();
    openProductDetailModal(openBtn.dataset.inventoryId);
    return;
  }

  const card = event.target.closest(".js-open-product-detail");
  if (card && !event.target.closest("button")) {
    openProductDetailModal(card.dataset.inventoryId);
    return;
  }

  const closeBtn = event.target.closest(".js-close-product-detail");
  if (closeBtn) {
    closeProductDetailModal();
    return;
  }

  const bookingStepBtn = event.target.closest(".js-open-service-booking");
  if (bookingStepBtn) {
    if (productDetailState.catalogueScope === "guest" && requestGuestCatalogueLogin({
      section: "services",
      itemId: productDetailState.item?.id,
      action: "book this service"
    })) return;
    productDetailState.serviceStage = "booking";
    renderProductDetailModal();
    document.querySelector(".service-detail-body")?.scrollTo({ top: 0 });
    return;
  }

  const servicePreviewBtn = event.target.closest(".js-open-service-image-preview");
  if (servicePreviewBtn) {
    openServiceImageViewer(getCustomerServiceGalleryItems(productDetailState.item || {}), Number(servicePreviewBtn.dataset.imageIndex || 0));
    return;
  }

  const dishPreviewBtn = event.target.closest(".js-open-dish-image-preview");
  if (dishPreviewBtn) {
    const dishes = getAvailableCateringDishes(productDetailState.item || {}).filter(dish => String(dish.image || "").trim());
    openServiceImageViewer(dishes.map(dish => ({ src: dish.image, title: dish.dish_name || "Dish", meta: dish.dish_category || "Menu dish" })), Number(dishPreviewBtn.dataset.dishImageIndex || 0));
    return;
  }

  if (event.target.closest(".js-close-service-image-viewer") || event.target.id === "service-image-viewer") {
    closeServiceImageViewer();
    return;
  }
  if (event.target.closest(".js-service-image-viewer-prev")) { moveServiceImageViewer(-1); return; }
  if (event.target.closest(".js-service-image-viewer-next")) { moveServiceImageViewer(1); return; }

  const menuTrack = document.querySelector("[data-service-menu-track]");
  if (event.target.closest(".js-service-menu-prev")) { menuTrack?.scrollBy({ left: -Math.max(240, menuTrack.clientWidth * .8), behavior: "smooth" }); return; }
  if (event.target.closest(".js-service-menu-next")) { menuTrack?.scrollBy({ left: Math.max(240, menuTrack.clientWidth * .8), behavior: "smooth" }); return; }

  const thumbBtn = event.target.closest(".js-product-variant-thumb");
  if (thumbBtn) {
    productDetailState.selectedVariantId = Number(thumbBtn.dataset.variantId || 0);
    productDetailState.qty = 1;
    productDetailState.galleryIndex = 0;
    renderProductDetailModal();
    return;
  }

  const galleryPrev = event.target.closest(".js-product-gallery-prev");
  if (galleryPrev) {
    moveProductDetailGallery(-1);
    return;
  }

  const galleryNext = event.target.closest(".js-product-gallery-next");
  if (galleryNext) {
    moveProductDetailGallery(1);
    return;
  }

  const galleryDot = event.target.closest(".js-product-gallery-dot");
  if (galleryDot) {
    moveProductDetailGallery(Number(galleryDot.dataset.imageIndex || 0), true);
    return;
  }

  const colorBtn = event.target.closest(".js-product-option-color");
  if (colorBtn) {
    selectProductVariantByFields({ color: colorBtn.dataset.color || "" });
    return;
  }

  const sizeBtn = event.target.closest(".js-product-option-size");
  if (sizeBtn) {
    selectProductVariantByFields({ size: sizeBtn.dataset.size || "" });
    return;
  }

  const qtyMinus = event.target.closest(".js-product-detail-qty-minus");
  if (qtyMinus) {
    changeProductDetailQty(-1);
    return;
  }

  const qtyPlus = event.target.closest(".js-product-detail-qty-plus");
  if (qtyPlus) {
    changeProductDetailQty(1);
    return;
  }

  const customRequestBtn = event.target.closest(".js-send-custom-item-request");
if (customRequestBtn) {
  sendCustomItemRequest();
  return;
}

  const addSelectedBtn = event.target.closest(".js-add-selected-product-to-cart");
  if (addSelectedBtn) {
    addSelectedProductToCart();
  }
});

let productGalleryTouchStartX = 0;
let serviceViewerTouchStartX = 0;
document.addEventListener("touchstart", (event) => {
  if (event.target.closest("#service-image-viewer")) {
    serviceViewerTouchStartX = event.touches?.[0]?.clientX || 0;
    return;
  }
  if (!event.target.closest(".product-detail-media-main")) return;
  productGalleryTouchStartX = event.touches?.[0]?.clientX || 0;
}, { passive: true });

document.addEventListener("touchend", (event) => {
  if (event.target.closest("#service-image-viewer")) {
    const delta = (event.changedTouches?.[0]?.clientX || 0) - serviceViewerTouchStartX;
    if (Math.abs(delta) >= 45) moveServiceImageViewer(delta > 0 ? -1 : 1);
    return;
  }
  if (!event.target.closest(".product-detail-media-main")) return;
  const endX = event.changedTouches?.[0]?.clientX || 0;
  const delta = endX - productGalleryTouchStartX;
  if (Math.abs(delta) < 45) return;
  moveProductDetailGallery(delta > 0 ? -1 : 1);
}, { passive: true });

document.addEventListener("input", event => {
  const quantity = event.target.closest("[data-estimator-quantity]");
  if (quantity && event.isTrusted) { quantity.dataset.quantityMode = "manual"; const button = quantity.closest("[data-estimator-card]")?.querySelector("[data-estimator-suggested]"); if (button) button.hidden = false; }
  const attendance = event.target.closest("#be-guest-count, #be-catering-pax, #cbe-guest-count, #cbe-catering-pax");
  if (attendance) applyEstimatorQuantitySuggestions(attendance.id.startsWith("cbe-") ? "cbe" : "be");
});

document.addEventListener("change", (event) => {
  const eventTypeSelect = event.target.closest(".js-event-type-select");
  if (eventTypeSelect) {
    toggleOtherEventInput(eventTypeSelect);
  }

  const otherService = event.target.closest(".js-needed-service-other");
  if (otherService) {
    toggleOtherFieldFromCheckbox(otherService);
  }

  const estimatorService = event.target.closest("[data-needed-service][data-prefix]");
  if (estimatorService) { const prefix = estimatorService.dataset.prefix || "be"; syncBudgetEstimatorCateringPax(prefix); applyEstimatorQuantitySuggestions(prefix); }

  const estimatorNeed = event.target.closest("[data-estimator-need]");
  if (estimatorNeed) syncEstimatorNeedCard(estimatorNeed.closest("[data-estimator-card]"), estimatorNeed.checked);

  const otherItem = event.target.closest(".js-needed-item-other");
  if (otherItem) {
    toggleOtherFieldFromCheckbox(otherItem);
  }
});

document.addEventListener("click", (event) => {
  const useSuggested = event.target.closest("[data-estimator-suggested]");
  if (useSuggested) { event.preventDefault(); syncEstimatorNeedCard(useSuggested.closest("[data-estimator-card]"), true); return; }
  const estimatorOptionCard = event.target.closest(".budget-estimator-option-card");
  if (estimatorOptionCard && !event.target.closest("input, button, label, select, textarea, .budget-estimator-card-controls")) {
    const checkbox = estimatorOptionCard.querySelector('input[type="checkbox"]');
    if (checkbox && !checkbox.disabled) {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return;
  }
  const serviceDetailBtn = event.target.closest(".js-view-service-detail");
  if (serviceDetailBtn) {
    event.preventDefault();
    event.stopPropagation();
    openServiceDetailModal(Number(serviceDetailBtn.dataset.serviceId || 0), {
      stage: "overview",
      scope: serviceDetailBtn.dataset.catalogueScope || "customer"
    });
    return;
  }

  const serviceBookBtn = event.target.closest(".js-book-service");
  if (serviceBookBtn) {
    event.preventDefault();
    event.stopPropagation();
    const serviceId = Number(serviceBookBtn.dataset.serviceId || 0);
    const scope = serviceBookBtn.dataset.catalogueScope || "customer";
    if (scope === "guest" && requestGuestCatalogueLogin({ section: "services", itemId: serviceId, action: "book this service" })) return;
    openServiceDetailModal(serviceId, { stage: "booking", scope });
    return;
  }

  const addInventoryBtn = event.target.closest(".js-add-inventory-to-cart");
  if (!addInventoryBtn) return;

  const id = Number(addInventoryBtn.dataset.inventoryId || 0);
  const cardEl = addInventoryBtn.closest("[data-inventory-card]");

  if (currentUser === "customer") {
    addInventoryItemToCart(id, cardEl);
  } else {
    addGuestInventoryToCart(id, cardEl);
  }
});

document.addEventListener("click", (event) => {
  const emptyCartProducts = event.target.closest(".js-empty-cart-products");
  if (emptyCartProducts) {
    closeCartPanel();
    custNav("products");
    return;
  }

  const emptyCartRentals = event.target.closest(".js-empty-cart-rentals");
  if (emptyCartRentals) {
    closeCartPanel();
    custNav("rentals");
    return;
  }

  const packageDetailBtn = event.target.closest(".js-customer-package-detail");
  if (packageDetailBtn) {
    event.preventDefault();
    event.stopPropagation();
    openCustomerPackageDetail(packageDetailBtn.dataset.packageId || 0);
    return;
  }

  const bookPackageBtn = event.target.closest(".js-book-package-now");
  if (bookPackageBtn) {
    event.preventDefault();
    event.stopPropagation();
    beginPackageBooking(bookPackageBtn.dataset.packageId || 0);
    return;
  }

  const packageGalleryPrev = event.target.closest(".js-package-gallery-prev");
  if (packageGalleryPrev) {
    event.preventDefault();
    updatePackageGallery(-1);
    return;
  }

  const packageGalleryNext = event.target.closest(".js-package-gallery-next");
  if (packageGalleryNext) {
    event.preventDefault();
    updatePackageGallery(1);
    return;
  }

  const packageGalleryThumb = event.target.closest(".js-package-gallery-thumb");
  if (packageGalleryThumb) {
    event.preventDefault();
    updatePackageGallery(Number(packageGalleryThumb.dataset.imageIndex || 0), true);
    return;
  }

  const checkoutButton = event.target.closest("#cart-checkout-btn");
  if (checkoutButton) {
    event.preventDefault();
    const pending = getPendingCustomerCheckout();
    if (pending?.direct_package) clearPendingCustomerCheckout();
    clearDirectCheckoutSelection();
    setCheckoutSelectionSource("cart");
    setCheckoutMode(getCheckoutComposition(getCartDisplayItems(DB.cart())).mode);
    startCheckoutFlow();
    return;
  }

  const checkoutStepButton = event.target.closest(".js-checkout-step");
  if (checkoutStepButton) {
    goToCheckoutWizardStep(checkoutStepButton.dataset.step);
    return;
  }

  if (event.target.closest(".js-checkout-continue")) {
    continueCheckoutWizard();
    return;
  }

  if (event.target.closest(".js-checkout-back")) {
    goToCheckoutWizardStep(checkoutWizardState.currentStep - 1);
    return;
  }

  if (event.target.closest(".js-checkout-edit-profile")) {
    custNav("settings");
    return;
  }

  const prevBtn = event.target.closest(".js-customer-calendar-prev");
  if (prevBtn) {
    changeCustomerCalendarMonth(-1);
    return;
  }

  const nextBtn = event.target.closest(".js-customer-calendar-next");
  if (nextBtn) {
    changeCustomerCalendarMonth(1);
    return;
  }

  const todayBtn = event.target.closest(".js-customer-calendar-today");
  if (todayBtn) {
    goCustomerCalendarToday();
    return;
  }

  const dayBtn = event.target.closest(".js-customer-calendar-day");
  if (dayBtn) {
    selectCustomerCalendarDate(dayBtn.dataset.date || "");
    return;
  }

  const navBookingsBtn = event.target.closest(".js-customer-nav-bookings");
  if (navBookingsBtn) {
    customerBookingsViewState.status = navBookingsBtn.dataset.filter || "all";
    custNav("bookings");
    return;
  }

  const navPackagesBtn = event.target.closest(".js-customer-nav-packages");
  if (navPackagesBtn) {
    custNav("packages");
    return;
  }

  const backProductsBtn = event.target.closest(".js-customer-back-products");
  if (backProductsBtn) {
    const mode = getCheckoutMode();
    if (mode === "combined") {
      openCartPanel();
      return;
    }
    const cart = DB.cart();
    const hasRental = cart.some(item => String(item.item_type || "").toLowerCase() === "for_rent");
    custNav(mode === "sale" ? "products" : hasRental ? "rentals" : "packages");
    return;
  }

  const summaryEditBtn = event.target.closest(".js-summary-edit-item");
  if (summaryEditBtn) {
    const item = resolveActiveCheckoutSelection().items.find(c => String(c.id) === String(summaryEditBtn.dataset.cartId || ""));
    const inventoryId = Number(item?.service_id || item?.inventory_id || item?.package_id || item?.id || 0);
    if (item?.type === "package" && inventoryId) {
      openCustomerPackageDetail(inventoryId);
    } else if (inventoryId) {
      const isService = String(item?.item_type || "").toLowerCase() === "event_service" || item?.type === "service";
      if (isService) openServiceDetailModal(inventoryId, { stage: "booking", scope: "customer", cartItem: item });
      else openProductDetailModal(inventoryId, { serviceStage: "overview", cartItem: item });
    }
    return;
  }

  const configureCheckoutAddonBtn = event.target.closest(".js-configure-checkout-addon, .js-edit-checkout-addon");
  if (configureCheckoutAddonBtn) {
    const serviceId = positiveCartInteger(configureCheckoutAddonBtn.dataset.serviceId);
    const selectedAddon = getSelectedCheckoutAddons().find(item => getCheckoutAddonKey(item) === `service:${serviceId}`) || null;
    if (serviceId) {
      openServiceDetailModal(serviceId, {
        stage: "booking",
        scope: "customer",
        cartItem: selectedAddon,
        selectionTarget: "checkout-addon"
      });
    }
    return;
  }

  const removeCheckoutAddonBtn = event.target.closest(".js-remove-checkout-addon");
  if (removeCheckoutAddonBtn) {
    removeCheckoutAddon(removeCheckoutAddonBtn.dataset.addonKey || "");
    return;
  }

  const restrictedServiceEditBtn = event.target.closest(".js-checkout-edit-restricted-service");
  if (restrictedServiceEditBtn) {
    const serviceId = Number(restrictedServiceEditBtn.dataset.serviceId || 0);
    const cartItem = getActiveCheckoutCart().find(item => getCheckoutServiceId(item) === serviceId)
      || getSelectedCheckoutAddons().find(item => getCheckoutServiceId(item) === serviceId)
      || null;
    if (serviceId) openServiceDetailModal(serviceId, { stage: "booking", scope: "customer", cartItem });
    return;
  }

  const placeBookingBtn = event.target.closest(".js-place-customer-booking");
  if (placeBookingBtn) {
    customerCompleteCheckoutFromCustomerPage();
    return;
  }

  const statCard = event.target.closest(".js-customer-stat-card");
  if (statCard) {
    customerBookingsViewState.status = statCard.dataset.filter || "all";
    custNav("bookings");
    return;
  }

  const bookingReceiptBtn = event.target.closest(".js-customer-booking-receipt");
    if (bookingReceiptBtn) {
      openCustomerBookingReceipt(bookingReceiptBtn.dataset.bookingId || "");
      return;
    }

  const bookingDetailsBtn = event.target.closest(".js-customer-booking-details");
  if (bookingDetailsBtn) {
    openCustomerBookingDetails(bookingDetailsBtn.dataset.bookingId || "");
    return;
  }

  const payBtn = event.target.closest(".js-customer-pay-balance");
  if (payBtn) {
    startCustomerRemainingBalancePayment(payBtn.dataset.bookingId || "");
    return;
  }

  const cancelBtn = event.target.closest(".js-customer-cancel-booking");
  if (cancelBtn) {
    openCustomerCancelBookingPrompt(cancelBtn.dataset.bookingId || "");
    return;
  }

  const confirmCancelBtn = event.target.closest(".js-confirm-cancel-booking");
  if (confirmCancelBtn) {
    confirmCustomerCancelBooking(confirmCancelBtn.dataset.bookingId || "");
    return;
  }

  const filterBtn = event.target.closest(".js-customer-bookings-filter");
  if (filterBtn) {
    customerBookingsViewState.status = filterBtn.dataset.status || "all";
    renderCustomerBookingsPage();
    return;
  }

  const refreshBtn = event.target.closest(".js-customer-refresh-bookings");
  if (refreshBtn) {
    loadCustomerBookingsPage();
    return;
  }

  const refreshOrdersBtn = event.target.closest(".js-refresh-customer-orders");
  if (refreshOrdersBtn) {
    loadCustomerOrdersPage();
    return;
  }

  const viewCustomerReceiptBtn = event.target.closest(".js-view-customer-sales-receipt");
  if (viewCustomerReceiptBtn) {
    openCustomerSalesReceipt(viewCustomerReceiptBtn.dataset.orderId || "");
    return;
  }

  const printCustomerReceiptBtn = event.target.closest(".js-print-customer-sales-receipt");
  if (printCustomerReceiptBtn) {
    printCustomerSalesReceipt();
    return;
  }

  const closeAlertBtn = event.target.closest(".js-close-custom-alert");
  if (closeAlertBtn) {
    closeCustomAlert();
    return;
  }
});

const CHECKOUT_ATTEMPT_FIELD_SELECTOR = [
  "#cco-date",
  "#cco-end-date",
  "#cco-start-time",
  "#cco-event-type",
  "#cco-venue-address",
  "#cco-catering-guests",
  "#cco-notes",
  "#sale-fulfillment",
  "#sale-pickup-date",
  "#sale-pickup-time",
  "#sale-contact-phone",
  "#sale-address",
  "#sale-notes",
  "#cco-agree-terms",
  'input[name="checkout-booking-payment-plan"]',
  "#checkout-package-config input",
  "#checkout-package-config select",
  "#checkout-package-config textarea"
].join(", ");

document.addEventListener("input", (event) => {
  const productQtyInput = event.target.closest(".js-product-detail-qty-input");

  if (productQtyInput) {
    const item = productDetailState.item;
    const variant = getSelectedProductVariant();

    if (!item) return;

    const stock = getProductDetailStock(item, variant);
    productDetailState.qty = normalizeProductDetailQty(productQtyInput.value, stock);
    return;
  }

  if (event.target.closest(".party-checkout-page")) {
    clearCheckoutFieldError(event.target);
    if (event.target.id === "cco-event-type") checkoutWizardState.eventType = event.target.value;
    if (event.target.matches(CHECKOUT_ATTEMPT_FIELD_SELECTOR)) markCheckoutAttemptForReview();
    syncCustomerCheckoutPaymentState();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches('input[name="checkout-booking-payment-plan"]')) {
    setSelectedBookingPaymentPlan(event.target.value);
    syncCustomerCheckoutPaymentState();
    return;
  }

  if (event.target.closest("#sale-fulfillment")) {
    updateSaleFulfillmentFields();
  }

  if (event.target.matches(CHECKOUT_ATTEMPT_FIELD_SELECTOR)) {
    if (event.target.id === "cco-event-type") checkoutWizardState.eventType = event.target.value;
    markCheckoutAttemptForReview();
    clearCheckoutFieldError(event.target);
    syncCustomerCheckoutPaymentState();
  }

  if (event.target.closest("#checkout-package-config [data-addon-price]")) {
    updateCustomerCheckoutSummaryTotals();
  }
});

document.addEventListener("change", async (event) => {
  const productQtyInput = event.target.closest(".js-product-detail-qty-input");

  if (productQtyInput) {
    const item = productDetailState.item;
    const stock = item ? getProductDetailStock(item, getSelectedProductVariant()) : 0;
    if (item && isRentalCatalogItem(item) && Number(productQtyInput.value) > stock) {
      showToast("warning", "Maximum inventory reached.");
    }
    syncProductDetailQtyFromInput();
    return;
  }

  const cartQtyInput = event.target.closest(".js-cart-qty-input");

  if (cartQtyInput) {
    await setCartQty(cartQtyInput.dataset.cartId, cartQtyInput.value);
  }
});

// -- NUMERIC INPUT GUARD ---------------------------------------
document.addEventListener('keypress',function(e){
  if(['mb-amt','mi-qty','mi-price','mpkg-price','rs-amt'].includes(e.target.id)&&!/[\d.]/.test(e.key))e.preventDefault();
  if(['mc-phone','cs-phone'].includes(e.target.id)&&!/[\d+\-\s]/.test(e.key))e.preventDefault();
});

// -- AUTH: SIGN UP ---------------------------------------------
function getCustomAlertType(title = "") {
  const value = String(title || "").toLowerCase();

  if (value.includes("success")) return "success";
  if (value.includes("error") || value.includes("failed")) return "error";
  if (value.includes("warning") || value.includes("cancel")) return "warning";
  return "info";
}

function showCustomAlert(message, title = "Notice", allowHtml = false, extraClass = "") {
  const alertEl = document.getElementById("custom-alert");
  const titleEl = document.getElementById("custom-alert-title");
  const msgEl = document.getElementById("custom-alert-message");
  const actionsEl = document.getElementById("custom-alert-actions");
  const okBtn = document.getElementById("custom-alert-ok-btn");
  const iconEl = document.getElementById("custom-alert-icon");

  if (!alertEl || !titleEl || !msgEl) return;

  alertEl.classList.remove(
    "customer-receipt-alert",
    "sales-receipt-alert",
    "customer-booking-detail-alert"
  );

  if (actionsEl) {
    actionsEl.classList.remove("is-hidden");
  }

  titleEl.textContent = title;
  const alertType = getCustomAlertType(title);
  if (iconEl) {
    const iconMap = { success: "check_circle", error: "error", warning: "warning", info: "info" };
    const icon = document.createElement("span");
    icon.className = "material-symbols-rounded";
    icon.textContent = iconMap[alertType] || "info";
    iconEl.replaceChildren(icon);
  }

  if (allowHtml) {
    msgEl.innerHTML = message;
  } else {
    msgEl.textContent = message;
  }

  const isCancelBookingPrompt = allowHtml && title === "Cancel Booking";

  if (actionsEl && isCancelBookingPrompt) {
    actionsEl.classList.add("is-hidden");
  }

  if (okBtn) {
    okBtn.textContent = "OK";
  }

  alertEl.dataset.alertType = alertType;

  if (extraClass) {
    alertEl.classList.add(extraClass);
  }

  const documentScroll = msgEl.querySelector(".customer-document-modal__scroll");
  activateCustomerDialog(alertEl, documentScroll || okBtn || document.getElementById("custom-alert-close-btn"));
  syncTransactionalChatbotVisibility();
}

function closeCustomAlert() {
  const alertEl = document.getElementById("custom-alert");
  const actionsEl = document.getElementById("custom-alert-actions");

  if (!alertEl) return;

  deactivateCustomerDialog(alertEl);
  alertEl.classList.remove("customer-receipt-alert", "sales-receipt-alert", "customer-booking-detail-alert");

  if (actionsEl) {
    actionsEl.classList.remove("is-hidden");
  }

  delete alertEl.dataset.alertType;
  syncTransactionalChatbotVisibility();
}

document.addEventListener("keydown", event => {
  const imageViewer = document.getElementById("service-image-viewer");
  const productDetailModal = document.getElementById("product-detail-modal");
  const alertEl = document.getElementById("custom-alert");
  const confirmEl = document.getElementById("confirm-modal");
  const cartEl = document.getElementById("cart-sidebar");
  const packageDetailModal = document.getElementById("customer-package-detail-modal");
  const stackedModal = [...customerDialogStack].reverse().find(dialog => dialog?.classList.contains("open"));
  const modal = stackedModal || (imageViewer?.classList.contains("open") ? imageViewer
    : productDetailModal?.classList.contains("open") ? productDetailModal
    : packageDetailModal?.classList.contains("open") ? packageDetailModal
    : alertEl?.classList.contains("open") ? alertEl
    : confirmEl?.classList.contains("open") ? confirmEl
    : cartEl?.classList.contains("open") ? cartEl : null);
  if (!modal) {
    if (event.key === "Escape") {
      const guestNavigationOpen = document.getElementById("guest-explore-trigger")?.getAttribute("aria-expanded") === "true"
        || document.getElementById("guest-mobile-nav-toggle")?.getAttribute("aria-expanded") === "true";
      const openPopover = document.querySelector(".notif-dropdown.open, .profile-dropdown.open, .message-dropdown.open");
      if (guestNavigationOpen) {
        event.preventDefault();
        closeGuestNavigation({ restoreFocus: true });
      } else if (openPopover) {
        event.preventDefault();
        const trigger = document.querySelector(`[aria-controls="${openPopover.id}"]`);
        closeAllDrops();
        trigger?.focus();
      } else if (chatOpen) {
        event.preventDefault();
        minimizeChatbot();
        document.getElementById("chatbot-fab")?.focus();
      } else if (document.getElementById("view-customer")?.classList.contains("customer-nav-open")) {
        event.preventDefault();
        closeCustomerSidebar();
      }
    }
    return;
  }
  if (modal === imageViewer && event.key === "ArrowLeft") { event.preventDefault(); moveServiceImageViewer(-1); return; }
  if (modal === imageViewer && event.key === "ArrowRight") { event.preventDefault(); moveServiceImageViewer(1); return; }
  if (modal === productDetailModal && productDetailState.serviceStage === "overview" && event.key === "ArrowLeft") { event.preventDefault(); moveProductDetailGallery(-1); return; }
  if (modal === productDetailModal && productDetailState.serviceStage === "overview" && event.key === "ArrowRight") { event.preventDefault(); moveProductDetailGallery(1); return; }
  if (event.key === "Escape") {
    event.preventDefault();
    if (modal === imageViewer) closeServiceImageViewer();
    else if (modal === productDetailModal) closeProductDetailModal();
    else if (modal === packageDetailModal) closeCustomerPackageDetail();
    else if (modal === confirmEl) closeConfirm();
    else if (modal === cartEl) closeCartPanel();
    else closeCustomAlert();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = getCustomerDialogFocusable(modal);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

async function loadAdminShopSettings() {
  try {
    const response = await fetch("/api/shop-settings");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || "Failed to load shop settings.", "Error");
      return;
    }

    document.getElementById("as-name").value = data.shop_name || "";
    document.getElementById("as-email").value = data.contact_email || "";
    document.getElementById("as-phone").value = data.phone || "";
    document.getElementById("as-address").value = data.address || "";
  } catch (error) {
    console.error("Load admin settings error:", error);
    showCustomAlert("Something went wrong while loading shop settings.", "Error");
  }
}

async function saveAdminShopSettings() {
  const shop_name = document.getElementById("as-name")?.value.trim();
  const contact_email = document.getElementById("as-email")?.value.trim();
  const phone = document.getElementById("as-phone")?.value.trim();
  const address = document.getElementById("as-address")?.value.trim();

  if (!shop_name || !contact_email) {
    showCustomAlert("Shop name and contact email are required.", "Missing Fields");
    return;
  }

  try {
    const response = await fetch("/api/shop-settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        shop_name,
        contact_email,
        phone,
        address
      })
    });

    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || "Failed to update shop settings.", "Error");
      return;
    }

    showCustomAlert("Shop settings updated successfully.", "Success");
    loadAdminShopSettings();
  } catch (error) {
    console.error("Admin settings error:", error);
    showCustomAlert("Something went wrong while updating shop settings.", "Error");
  }
}

let dashboardRevenueChartInstance = null;

function renderDashboardRevenueChart(monthlyRevenue){
  const ctx = document.getElementById("chart-dashboard-revenue");
  if (!ctx) return;

  if (dashboardRevenueChartInstance) {
    dashboardRevenueChartInstance.destroy();
    dashboardRevenueChartInstance = null;
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-based

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const monthlyMap = {};
  (Array.isArray(monthlyRevenue) ? monthlyRevenue : []).forEach(row => {
    const label = String(row.month_label || '').trim();
    monthlyMap[label] = Number(row.revenue || 0);
  });

  const labels = [];
  const values = [];

  for (let m = 0; m <= currentMonth; m++) {
    const label = `${monthNames[m]} ${currentYear}`;
    labels.push(label);
    values.push(monthlyMap[label] || 0);
  }

  dashboardRevenueChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Revenue (\u20B1)",
        data: values,
        borderColor: PINK,
        backgroundColor: PINK_A,
        tension: 0.4,
        fill: true,
        pointBackgroundColor: PINK,
        pointRadius: 5,
        pointHoverRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: v => "\u20B1" + Number(v).toLocaleString()
          },
          grid: { color: "rgba(0,0,0,.04)" }
        },
        x: {
          grid: { display: false }
        }
      }
    }
  });
}

let bookingStatusChartInstance = null;

async function loadAdminDashboard() {
  try {
    const [dashboardRes, bookingsRes, inventoryRes] = await Promise.all([
      fetch("/api/admin-dashboard"),
      fetch("/api/bookings"),
      fetch("/api/inventory")
    ]);

    const dashboardData = await dashboardRes.json();
    const bookingsData = await bookingsRes.json();
    const inventoryData = await inventoryRes.json();

    if (!dashboardRes.ok) {
      showCustomAlert(dashboardData.message || dashboardData.error || "Failed to load dashboard.", "Error");
      return;
    }

    if (!bookingsRes.ok) {
      showCustomAlert(bookingsData.message || bookingsData.error || "Failed to load bookings.", "Error");
      return;
    }

    if (!inventoryRes.ok) {
      showCustomAlert(inventoryData.message || inventoryData.error || "Failed to load inventory.", "Error");
      return;
    }

    const bookings = Array.isArray(bookingsData) ? bookingsData : [];
    const inventory = Array.isArray(inventoryData) ? inventoryData : [];

    const lowStockCount = inventory.filter(item => {
      const qty = Number(item.quantity ?? item.qty ?? 0);
      return qty > 0 && qty < 10;
    }).length;

   const dsBookings = document.getElementById("ds-bookings");
const dsRevenue = document.getElementById("ds-revenue");
const dsBookingsMonth = document.getElementById("ds-month-bookings");
const dsInventory = document.getElementById("ds-inventory");
const dsCompleted = document.getElementById("ds-completed");
const dsInventoryNote = document.getElementById("ds-inventory-note");

const now = new Date();

const bookingsThisMonth = bookings.filter(b => {
  const d = new Date(b.event_date || b.date || b.created_at);
  return !isNaN(d) &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
}).length;

const completedCount = bookings.filter(
  b => String(b.status || "").toLowerCase() === "completed"
).length;

if (dsBookings) dsBookings.textContent = dashboardData.totalBookings ?? 0;
if (dsRevenue) dsRevenue.textContent = formatPesoText(Number(dashboardData.totalRevenue || 0));
if (dsBookingsMonth) dsBookingsMonth.textContent = bookingsThisMonth;
if (dsInventory) dsInventory.textContent = dashboardData.totalInventory ?? 0;
if (dsCompleted) dsCompleted.textContent = completedCount;

       if (dsInventoryNote) {
      dsInventoryNote.textContent = lowStockCount > 0 ? `${lowStockCount} low stock` : `No low stock`;
      dsInventoryNote.style.color = lowStockCount > 0 ? "#dc2626" : "#16a34a";
    }

    const recentBody = document.getElementById("ds-recent-bookings");
    if (recentBody) {
      const recentBookings = (dashboardData.recentBookings || []).slice(0, 5);

      if (!recentBookings.length) {
        recentBody.innerHTML = `
          <tr>
            <td colspan="6" style="text-align:center;color:var(--muted);padding:24px">
              No bookings yet
            </td>
          </tr>
        `;
      } else {
        recentBody.innerHTML = recentBookings.map(b => {
          const rawStatus = String(b.status || "").toLowerCase();
          const statusClass =
            rawStatus === "confirmed" ? "success" :
            rawStatus === "pending" ? "warning" :
            rawStatus === "completed" ? "info" :
            rawStatus === "cancelled" ? "danger" : "";

         const bookingId = b.booking_code || `BK-${b.id}`;

return `
  <tr class="dashboard-row-clickable" onclick="openBookingFromDashboard('${bookingId}')" title="Open booking">
    <td>${bookingId}</td>
              <td>${bookingId}</td>
              <td>${escHtml(b.customer_name || "-")}</td>
              <td><span class="status-pill" style="background:#fce7f3;color:#db2777">${escHtml(b.event_type || "-")}</span></td>
              <td>${formatDashboardDate(b.event_date)}</td>
              <td style="font-weight:700;color:#db2777">${formatPesoHtml(Number(b.amount || 0))}</td>
              <td><span class="status ${statusClass}">${escHtml(rawStatus || "-")}</span></td>
            </tr>
          `;
        }).join("");
      }
    }

    renderDashboardRevenueChart(dashboardData.monthlyRevenue || []);
    renderBookingStatusChart(bookings);

  } catch (error) {
    console.error("Admin dashboard load error:", error);
    showCustomAlert("Something went wrong while loading the dashboard.", "Error");
  }
}

function resetBookingFilters() {
  adminBookingState.selectedDate = "";
  adminBookingState.selectedMonth = "";

  const searchInput = document.getElementById("bk-search");
  const statusFilter = document.getElementById("bk-status-filter");
  const eventFilter = document.getElementById("bk-event-filter");

  if (searchInput) searchInput.value = "";
  if (statusFilter) statusFilter.value = "";
  if (eventFilter) eventFilter.value = "";

  filterBookings("");

  const wrap = document.getElementById("calendar-booking-details");
  const content = document.getElementById("selected-date-content");
  if (wrap) wrap.style.display = "none";
  if (content) content.innerHTML = "";

  renderBookingCalendar();
}

function formatDashboardDate(dateStr) {
  if (!dateStr) return "-";
  const d = parseLocalDate(dateStr);
  if (!(d instanceof Date) || isNaN(d)) return dateStr;
  return d.toLocaleDateString("en-CA");
}

function openBookingFromDashboard(bookingId) {
  adminNav('bookings');
  setTimeout(() => {
    const searchInput = document.getElementById('bk-search');
    if (searchInput) {
      searchInput.value = bookingId;
      if (typeof filterBookings === 'function') {
        filterBookings(String(bookingId));
      }
    }
  }, 100);
}

function renderBookingStatusChart(bookings) {
  const canvas = document.getElementById("bookingStatusChart");
  if (!canvas || typeof Chart === "undefined") return;

  const counts = {
    confirmed: 0,
    pending: 0,
    completed: 0,
    cancelled: 0
  };

  bookings.forEach(b => {
    const s = String(b.status || "").toLowerCase();
    if (counts[s] !== undefined) counts[s]++;
  });

  if (bookingStatusChartInstance) {
    bookingStatusChartInstance.destroy();
  }

  bookingStatusChartInstance = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: ["Confirmed", "Pending", "Completed", "Cancelled"],
      datasets: [{
        data: [
          counts.confirmed,
          counts.pending,
          counts.completed,
          counts.cancelled
        ],
        backgroundColor: [
          "#22c55e",
          "#f59e0b",
          "#3b82f6",
          "#ef4444"
        ],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "58%",
      onClick: function(evt, elements) {
        if (!elements.length) return;

        const index = elements[0].index;
        const label = this.data.labels[index]?.toLowerCase();

        adminNav('bookings');

        setTimeout(() => {
          const statusFilter = document.getElementById('bk-status-filter');
          if (statusFilter) {
            statusFilter.value = label;
            if (typeof filterBookings === 'function') {
              const searchInput = document.getElementById('bk-search');
              filterBookings(searchInput ? searchInput.value : '');
            }
          }
        }, 100);
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            boxWidth: 18,
            padding: 16
          }
        }
      }
    }
  });
}


let currentEditInventoryId = null;

function editInventoryItem(id) {
  const item = adminInventoryState.items.find(i => Number(i.id) === Number(id));
  if (!item) return;

  currentEditInventoryId = Number(id);

  document.getElementById("es-item-name").value = item.item_name || "";
  document.getElementById("es-qty").value = Number(item.quantity || 0);
  document.getElementById("es-price").value = Number(item.price || 0);
  document.getElementById("es-price-unit").value = item.price_unit || "per rental";
  if (document.getElementById("es-category")) {
    document.getElementById("es-category").value = item.category || "Decoration";
  }
  if (document.getElementById("es-image")) {
    document.getElementById("es-image").value = "";
  }

  const previewWrap = document.getElementById("es-image-preview-wrap");
  const previewImg = document.getElementById("es-image-preview");
  if (previewWrap) previewWrap.style.display = "none";
  if (previewImg) previewImg.src = "";

  setImageBox({
    currentWrapId: "es-current-image-wrap",
    currentImgId: "es-current-image",
    removeCheckId: "es-remove-image",
    imageUrl: item.image || ""
  });

  openModal("modal-edit-stock");
}

async function saveInventoryStock() {
  if (currentEditInventoryId === null) return;

  const item_name = document.getElementById("es-item-name")?.value.trim();
  const quantity = parseInt(document.getElementById("es-qty")?.value, 10);
  const price = parseFloat(document.getElementById("es-price")?.value);
  const price_unit = document.getElementById("es-price-unit")?.value || "per rental";
  const category = document.getElementById("es-category")?.value || "Decoration";
  const imageFile = document.getElementById("es-image")?.files?.[0];
  const removeImage = document.getElementById("es-remove-image")?.checked ? "1" : "0";

  if (!item_name) {
    showToast("error", "Item name is required.");
    return;
  }

  if (Number.isNaN(quantity) || quantity < 0) {
    showToast("error", "Enter a valid quantity.");
    return;
  }

  if (Number.isNaN(price) || price < 0) {
    showToast("error", "Enter a valid price.");
    return;
  }

  try {
    const loggedInUser = getLoggedInUser();

    const formData = new FormData();
    formData.append("item_name", item_name);
    formData.append("category", category);
    formData.append("quantity", quantity);
    formData.append("price", price);
    formData.append("price_unit", price_unit);
    formData.append("remove_image", removeImage);
    formData.append("admin_id", loggedInUser?.id || "");
    formData.append("admin_name", loggedInUser?.full_name || "Admin");

    if (imageFile) {
      formData.append("image", imageFile);
    }

    const response = await fetch(`/api/inventory/${currentEditInventoryId}`, {
      method: "PUT",
      body: formData
    });

    const data = await response.json();

    if (!response.ok) {
      showToast("error", data.message || data.error || "Failed to update item.");
      return;
    }

    closeModal("modal-edit-stock");
    currentEditInventoryId = null;
    await loadAdminInventory();
    showToast("success", `${item_name} updated successfully.`);
  } catch (error) {
    console.error("Edit inventory error:", error);
    showToast("error", "Unable to connect to the server.");
  }
}

function changeEditQty(change) {
  const input = document.getElementById("es-qty");
  if (!input) return;

  const current = parseInt(input.value, 10) || 0;
  const next = Math.max(0, current + change);
  input.value = next;
}

let currentDeleteInventoryId = null;

function deleteInventoryItem(id) {
  const item = adminInventoryState.items.find(i => Number(i.id) === Number(id));
  if (!item) return;

  currentDeleteInventoryId = Number(id);

  const text = document.getElementById("delete-inv-text");
  if (text) {
    text.textContent = `Are you sure you want to delete "${item.item_name}"?`;
  }

  openModal("modal-delete-inventory");
}

async function confirmDeleteInventory() {
  if (currentDeleteInventoryId === null) return;

  try {
    const loggedInUser = getLoggedInUser();

    const response = await fetch(`/api/inventory/${currentDeleteInventoryId}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        admin_id: loggedInUser?.id || "",
        admin_name: loggedInUser?.full_name || "Admin"
      })
    });

    const data = await response.json();

    if (!response.ok) {
      showToast("error", data.message || data.error || "Failed to delete item.");
      return;
    }

    closeModal("modal-delete-inventory");
    closeModal("modal-edit-stock");
    currentDeleteInventoryId = null;
    currentEditInventoryId = null;

    await loadAdminInventory();
    showToast("success", "Item deleted successfully.");
  } catch (error) {
    console.error("Delete inventory error:", error);
    showToast("error", "Unable to connect to the server.");
  }
}

let customMessageState = {
  admin: [],
  customer: [],
  activeRequest: null,
  activeRole: ""
};

function getRequestStatusClass(status = "") {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved") return "approved";
  if (s === "declined") return "declined";
  if (s === "completed") return "completed";
  if (s === "reviewed") return "reviewed";
  return "pending";
}

function formatRequestTime(value) {
  if (!value) return "";
  const d = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

async function fetchCustomRequests(role) {
  try {
    let url = "";

    if (role === "admin") {
      url = "/api/admin/custom-item-requests";
    } else {
      const user = getLoggedInUser();
      if (!user?.id) return [];
      url = `/api/custom-item-requests?customer_id=${encodeURIComponent(user.id)}`;
    }

    const res = await fetch(url);
    const data = await res.json();

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return [];
      console.error("Custom request fetch failed:", data);
      return [];
    }

    customMessageState[role] = Array.isArray(data) ? data : [];
    return customMessageState[role];
  } catch (error) {
    console.error("Custom request fetch error:", error);
    return [];
  }
}

async function updateMessageBadges() {
  const role = currentUser === "admin" ? "admin" : currentUser === "customer" ? "customer" : "";
  if (!role) return;

  const key = role === "admin" ? "a" : "c";
  const requests = await fetchCustomRequests(role);

  const count = requests.filter(req => {
    const lastSender = String(req.last_sender_role || "").toLowerCase();

    if (role === "admin") {
      return lastSender === "customer";
    }

    return lastSender === "staff";
  }).length;

  const badge = document.getElementById(`message-badge-${key}`);
  if (badge) {
    badge.textContent = count;
    badge.style.display = count ? "block" : "none";
  }
}

async function renderMessageDropdown(role) {
  const key = role === "admin" ? "a" : "c";
  const el = document.getElementById(`message-${key}`);
  if (!el) return;

  const requests = await fetchCustomRequests(role);

  if (!requests.length) {
    el.innerHTML = `
      <div class="message-drop-head">
        <strong>Messages</strong>
      </div>
      <div class="message-empty">
        <span class="material-symbols-rounded">forum</span>
        <strong>No conversations yet</strong>
        <p>Your conversations with the Party Shop team will appear here.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = `
    <div class="message-drop-head">
      <strong>Messages</strong>
      <button type="button" class="btn btn-ghost btn-sm" onclick="event.stopPropagation(); renderMessageDropdown('${role}')">Refresh</button>
    </div>

    <div class="message-drop-list customer-inner-scroll">
      ${requests.map(req => {
        const lastSender = String(req.last_sender_role || "").toLowerCase();
        const hasNew =
          (role === "admin" && lastSender === "customer") ||
          (role === "customer" && lastSender === "staff");

        return `
          <button
            type="button"
            class="message-drop-item ${hasNew ? "has-new" : ""}"
            onclick="openCustomRequestPanel('${role}', ${Number(req.id)})">

            <div class="message-drop-top">
              <strong>${escHtml(req.item_name || "Custom Request")}</strong>
              ${hasNew ? `<span class="message-unread-dot"></span>` : ""}
            </div>

            <div class="message-drop-sub">
              ${role === "admin" ? escHtml(req.customer_name || "Customer") : "Staff conversation"}
            </div>

            <p>${escHtml(req.last_message || req.message || "Open conversation")}</p>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

async function toggleMessageDrop(key) {
  const el = document.getElementById(`message-${key}`);
  if (!el) return;
  const shouldOpen = !el.classList.contains("open");
  closeAllDrops();
  if (!shouldOpen) return;
  if (chatOpen) minimizeChatbot();

  if (key === "c" && document.getElementById("cart-sidebar")?.classList.contains("open")) {
    closeCartPanel();
  }
  const requestSequence = topbarPopoverSequence;

  const role = key === "a" ? "admin" : "customer";
  await renderMessageDropdown(role);

  if (requestSequence === topbarPopoverSequence) setTopbarPopoverState(el, true);
}

function openReferenceImageViewer(imageUrl) {
  if (!imageUrl) return;

  document.getElementById("reference-image-viewer")?.remove();

  const viewer = document.createElement("div");
  viewer.id = "reference-image-viewer";
  viewer.className = "reference-image-viewer";

  viewer.innerHTML = `
    <div class="reference-image-box">
      <div class="reference-image-top">
        <strong>Reference Image</strong>

        <div class="reference-image-actions">
          <a href="${escHtml(imageUrl)}" download class="btn btn-outline btn-sm">
            Download
          </a>

          <button type="button" class="btn btn-ghost btn-sm" onclick="closeReferenceImageViewer()">
            <span class="material-symbols-rounded">close</span>
          </button>
        </div>
      </div>

      <img src="${escHtml(imageUrl)}" alt="Reference image">
    </div>
  `;

  document.body.appendChild(viewer);
}

function closeReferenceImageViewer() {
  document.getElementById("reference-image-viewer")?.remove();
}

async function openCustomRequestPanel(role, requestId) {
  const requests = customMessageState[role] || [];
  const req = requests.find(r => Number(r.id) === Number(requestId));
  if (!req) return;

  closeAllDrops();

  customMessageState.activeRequest = req;
  customMessageState.activeRole = role;

  document.querySelectorAll(".custom-message-panel").forEach(el => el.remove());

  const panel = document.createElement("div");
  panel.className = "custom-message-panel";
  panel.id = "custom-message-panel";

  panel.innerHTML = `
    <div class="custom-message-head">
      <div>
        <strong>${escHtml(req.item_name || "Custom Request")}</strong>
        <small>${role === "admin" ? escHtml(req.customer_name || "Customer") : "Staff conversation"}</small>
      </div>

      <button
        type="button"
        class="custom-message-close"
        onclick="minimizeCustomRequestPanel()"
        aria-label="Minimize conversation">
        <span class="material-symbols-rounded">remove</span>
      </button>

      <button
        type="button"
        class="custom-message-close"
        onclick="closeCustomRequestPanel()"
        aria-label="Close conversation">
        <span class="material-symbols-rounded">close</span>
      </button>
    </div>

    <div class="custom-message-body" id="custom-message-body">
      <div class="custom-message-note">Loading conversation...</div>
    </div>

    <div class="custom-message-actions chat-compose-row">
      <label class="chat-image-btn" title="Attach image">
        <span class="material-symbols-rounded">image</span>
        <input type="file" id="custom-chat-image" accept="image/*" hidden>
      </label>

      <textarea
        id="custom-chat-input"
        class="form-input"
        rows="2"
        placeholder="Type a message..."></textarea>

      <button type="button" class="btn btn-primary custom-send-btn" onclick="sendCustomChatMessage()">
        Send
      </button>
    </div>
  `;

  document.body.appendChild(panel);
  await loadCustomChatMessages();
}

function closeCustomRequestPanel() {
  document.getElementById("custom-message-panel")?.remove();
}

function minimizeCustomRequestPanel() {
  document.getElementById("custom-message-panel")?.classList.toggle("is-minimized");
}

async function sendCustomRequestReply() {
  const req = customMessageState.activeRequest;
  if (!req) return;

  const status = document.getElementById("custom-message-status")?.value || "reviewed";
  const staffReply = document.getElementById("custom-message-reply")?.value.trim() || "";

  if (!staffReply) {
    showToast("error", "Please type a reply first.");
    return;
  }

  const admin = getLoggedInUser();

  try {
    const res = await fetch(`/api/custom-item-requests/${encodeURIComponent(req.id)}/reply`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status,
        staff_reply: staffReply,
        reviewed_by: admin?.full_name || "Admin"
      })
    });

    const data = await res.json();

    if (!res.ok) {
      showToast("error", data.message || data.error || "Failed to send reply.");
      return;
    }

    showToast("success", "Reply sent to customer.");
    closeCustomRequestPanel();

    await renderMessageDropdown("admin");
    await updateMessageBadges();
  } catch (error) {
    console.error("Reply error:", error);
    showToast("error", "Unable to connect to the server.");
  }
}

async function loadCustomChatMessages() {
  const req = customMessageState.activeRequest;
  const role = customMessageState.activeRole;
  if (!req) return;

  const body = document.getElementById("custom-message-body");
  if (!body) return;

  try {
    const res = await fetch(`/api/custom-item-requests/${encodeURIComponent(req.id)}/messages`);
    let messages = await res.json();

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return;
      body.innerHTML = `<div class="custom-message-note">Failed to load messages.</div>`;
      return;
    }

    if (!Array.isArray(messages)) {
      messages = [];
    }

    if (!messages.length && (req.message || req.reference_image)) {
      messages = [
        {
          sender_role: "customer",
          sender_name: req.customer_name || "Customer",
          message: req.message || "",
          image: req.reference_image || "",
          created_at: req.created_at || ""
        }
      ];
    }

    if (!messages.length) {
      body.innerHTML = `<div class="custom-message-note">No messages yet.</div>`;
      return;
    }

    body.innerHTML = messages.map(msg => {
      const mine =
        (role === "admin" && msg.sender_role === "staff") ||
        (role === "customer" && msg.sender_role === "customer");

      return `
        <div class="custom-message-row ${mine ? "mine" : "theirs"}">
          <div class="custom-message-bubble ${mine ? "staff" : "customer"}">
            <strong>${mine ? "You" : escHtml(msg.sender_name || msg.sender_role)}</strong>

            ${msg.message ? `<p>${escHtml(msg.message)}</p>` : ""}

            ${
              msg.image
                ? `
                  <button
                    type="button"
                    class="custom-message-image-link"
                    onclick="openReferenceImageViewer('${escHtml(msg.image)}')">
                    View reference image
                  </button>
                `
                : ""
            }

            <small>${formatRequestTime(msg.created_at)}</small>
          </div>
        </div>
      `;
    }).join("");

    body.scrollTop = body.scrollHeight;
  } catch (error) {
    console.error("Load custom messages error:", error);
    body.innerHTML = `<div class="custom-message-note">Unable to connect to server.</div>`;
  }
}

async function sendCustomChatMessage() {
  const req = customMessageState.activeRequest;
  const role = customMessageState.activeRole;

  if (!req || !role) return;

  const input = document.getElementById("custom-chat-input");
  const imageInput = document.getElementById("custom-chat-image");

  const message = input?.value.trim() || "";
  const imageFile = imageInput?.files?.[0] || null;

  if (!message && !imageFile) {
    showToast("error", "Please type a message or attach an image.");
    return;
  }

  const user = getLoggedInUser();

  const formData = new FormData();
  formData.append("sender_role", role === "admin" ? "staff" : "customer");
  formData.append("sender_id", user?.id || "");
  formData.append("sender_name", user?.full_name || (role === "admin" ? "Staff" : "Customer"));
  formData.append("message", message);

  if (imageFile) {
    formData.append("image", imageFile);
  }

  try {
    const res = await fetch(`/api/custom-item-requests/${encodeURIComponent(req.id)}/messages`, {
      method: "POST",
      body: formData
    });

    const data = await res.json();

    if (!res.ok) {
      if (role === "customer" && handleCustomerUnauthorizedResponse(res)) return;
      showToast("error", data.message || data.error || "Failed to send message.");
      return;
    }

    if (input) input.value = "";
    if (imageInput) imageInput.value = "";

    await loadCustomChatMessages();
    await updateMessageBadges();
  } catch (error) {
    console.error("Send custom chat error:", error);
    showToast("error", "Unable to connect to server.");
  }
}

function normalizeTimeValue(value = "") {
  const time = String(value || "").slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "";
}

function makeLocalDateTime(dateValue = "", timeValue = "") {
  const date = dateOnly(dateValue);
  const time = normalizeTimeValue(timeValue);

  if (!date || !time) return null;

  const result = new Date(`${date}T${time}:00`);
  return Number.isNaN(result.getTime()) ? null : result;
}

function getNextAllowedHourDateTime() {
  const now = new Date();
  const next = new Date(now);

  next.setHours(now.getHours() + 1, 0, 0, 0);
  return next;
}

function validateBusinessHourSchedule(dateValue, timeValue, label = "Schedule") {
  const date = dateOnly(dateValue);
  const time = normalizeTimeValue(timeValue);
  const scheduleDateTime = makeLocalDateTime(date, time);

  if (!date) {
    return {
      ok: false,
      message: `${label} date is required.`
    };
  }

  if (!time) {
    return {
      ok: false,
      message: `${label} time is required.`
    };
  }

  const [hour, minute] = time.split(":").map(Number);
  const totalMinutes = hour * 60 + minute;

  const openMinutes = 8 * 60;
  const closeMinutes = 18 * 60;

  if (totalMinutes < openMinutes || totalMinutes > closeMinutes) {
    return {
      ok: false,
      message: `${label} time must be between 8:00 AM and 6:00 PM.`
    };
  }

  const today = getTodayLocalDateString();

  if (date === today && scheduleDateTime < getNextAllowedHourDateTime()) {
    return {
      ok: false,
      message: `${label} time cannot be the current hour or a past time. Please choose the next available hour or later.`
    };
  }

  return {
    ok: true,
    message: ""
  };
}

function validateBookingDeliverySetupSchedule({
  eventDate,
  eventTime,
  deliveryDate,
  deliveryTime
}) {
  const eventDateTime = makeLocalDateTime(eventDate, eventTime);
  const deliveryDateTime = makeLocalDateTime(deliveryDate, deliveryTime);

  if (!eventDateTime) {
    return {
      ok: false,
      message: "Please select a valid event date and event start time."
    };
  }

  if (!deliveryDateTime) {
    return {
      ok: false,
      message: "Please select a valid delivery/setup date and time."
    };
  }

  const businessCheck = validateBusinessHourSchedule(
    deliveryDate,
    deliveryTime,
    "Delivery/setup"
  );

  if (!businessCheck.ok) {
    return businessCheck;
  }

  const minimumGapMs = 3 * 60 * 60 * 1000;

  if (eventDateTime.getTime() - deliveryDateTime.getTime() < minimumGapMs) {
    return {
      ok: false,
      message: "Delivery/setup must be scheduled at least 3 hours before the event start time."
    };
  }

  return {
    ok: true,
    message: ""
  };
}


function formatPeso(amount) {
  return "\u20B1" + Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatPesoHtml(amount, options = {}) {
  const minimumFractionDigits = Number.isFinite(options.minimumFractionDigits) ? options.minimumFractionDigits : 0;
  const maximumFractionDigits = Number.isFinite(options.maximumFractionDigits) ? options.maximumFractionDigits : 0;
  return `&#8369;${Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits,
    maximumFractionDigits
  })}`;
}

function formatPesoText(amount, options = {}) {
  const minimumFractionDigits = Number.isFinite(options.minimumFractionDigits) ? options.minimumFractionDigits : 0;
  const maximumFractionDigits = Number.isFinite(options.maximumFractionDigits) ? options.maximumFractionDigits : 0;
  return `\u20B1${Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits,
    maximumFractionDigits
  })}`;
}

function getEventTypeWithOther(prefix = "be") {
  const select = document.getElementById(`${prefix}-event-type`);
  const otherInput = document.getElementById(`${prefix}-event-type-other`);
  const selected = select?.value || "";

  if (selected === "Others") {
    return (otherInput?.value || "").trim();
  }

  return selected;
}

function toggleOtherEventInput(selectOrPrefix) {
  const select = typeof selectOrPrefix === "string"
    ? document.getElementById(`${selectOrPrefix}-event-type`)
    : selectOrPrefix;
  if (!select) return;

  const otherId = select.dataset.otherInput || `${select.id}-other`;
  const otherInput = document.getElementById(otherId);
  const wrap = document.getElementById(`${otherId}-wrap`) || otherInput?.closest(".ai-other-event-field");
  const show = select.value === "Others";

  if (wrap) wrap.classList.toggle("is-hidden", !show);
  if (otherInput && !show) otherInput.value = "";
}

function setCustomerAiActionBusy(buttonId, isBusy, busyLabel = "Working...") {
  const button = document.getElementById(buttonId);
  if (!button) return;

  if (isBusy) {
    button.dataset.idleHtml = button.innerHTML;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.innerHTML = `<span class="material-symbols-rounded">progress_activity</span>${escHtml(busyLabel)}`;
    return;
  }

  button.disabled = false;
  button.removeAttribute("aria-busy");
  if (button.dataset.idleHtml) button.innerHTML = button.dataset.idleHtml;
  delete button.dataset.idleHtml;
}

function getActionBadgeClass(action){
  const value = String(action || "").toLowerCase();
  if (value === "add") return "activity-action-add";
  if (value === "delete") return "activity-action-delete";
  return "activity-action-edit";
}




function setImageBox({ currentWrapId, currentImgId, removeCheckId, imageUrl }) {
  const wrap = document.getElementById(currentWrapId);
  const img = document.getElementById(currentImgId);
  const removeCheck = document.getElementById(removeCheckId);

  if (removeCheck) removeCheck.checked = false;

  if (wrap && img) {
    if (imageUrl) {
      img.src = imageUrl;
      wrap.style.display = "block";
    } else {
      img.src = "";
      wrap.style.display = "none";
    }
  }
}

function previewSelectedImage(input, previewWrapId, previewImgId, removeCheckId, currentWrapId) {
  const file = input?.files?.[0];
  const wrap = document.getElementById(previewWrapId);
  const img = document.getElementById(previewImgId);
  const removeCheck = document.getElementById(removeCheckId);
  const currentWrap = document.getElementById(currentWrapId);

  if (!wrap || !img) return;

  if (!file) {
    img.src = "";
    wrap.style.display = "none";
    return;
  }

  img.src = URL.createObjectURL(file);
  wrap.style.display = "block";

  if (removeCheck) removeCheck.checked = false;
  if (currentWrap) currentWrap.style.display = "none";
}

function clearSelectedImage(inputId, previewWrapId, previewImgId, currentWrapId, currentImgId, removeCheckId) {
  const input = document.getElementById(inputId);
  const previewWrap = document.getElementById(previewWrapId);
  const previewImg = document.getElementById(previewImgId);
  const currentWrap = document.getElementById(currentWrapId);
  const currentImg = document.getElementById(currentImgId);
  const removeCheck = document.getElementById(removeCheckId);

  if (input) input.value = "";
  if (previewImg) previewImg.src = "";
  if (previewWrap) previewWrap.style.display = "none";

  if (currentWrap && currentImg && currentImg.src) {
    currentWrap.style.display = "block";
  }

  if (removeCheck) removeCheck.checked = false;
}

function previewPackageEditImage(input) {
  previewSelectedImage(input, "epkg-image-preview-wrap", "epkg-image-preview", "epkg-remove-image", "epkg-current-image-wrap");
}

function clearPackageImageSelection() {
  clearSelectedImage("epkg-image", "epkg-image-preview-wrap", "epkg-image-preview", "epkg-current-image-wrap", "epkg-current-image", "epkg-remove-image");
}

function previewAddPackageImage(input) {
  previewSelectedImage(input, "mpkg-image-preview-wrap", "mpkg-image-preview");
}

function clearAddPackageImageSelection() {
  clearSelectedImage("mpkg-image", "mpkg-image-preview-wrap", "mpkg-image-preview");
}

function previewInventoryEditImage(input) {
  previewSelectedImage(input, "es-image-preview-wrap", "es-image-preview", "es-remove-image", "es-current-image-wrap");
}

function clearInventoryImageSelection() {
  clearSelectedImage("es-image", "es-image-preview-wrap", "es-image-preview", "es-current-image-wrap", "es-current-image", "es-remove-image");
}

function previewAddInventoryImage(input) {
  previewSelectedImage(input, "mi-image-preview-wrap", "mi-image-preview");
}

function clearAddInventoryImageSelection() {
  clearSelectedImage("mi-image", "mi-image-preview-wrap", "mi-image-preview");
}


function syncCustomerRequiredFields(root = document) {
  root.querySelectorAll(".form-label.is-required").forEach(label => {
    const field = label.htmlFor
      ? document.getElementById(label.htmlFor)
      : label.parentElement?.querySelector("input, select, textarea");
    if (!field) return;
    field.required = true;
    field.setAttribute("aria-required", "true");
    if (!label.querySelector(".required-marker")) {
      const markerHtml = `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>`;
      let labelText = label.querySelector(".field-label-text, .field-label");
      if (labelText) {
        labelText.classList.add("field-label-text");
        labelText.insertAdjacentHTML("beforeend", markerHtml);
        return;
      }
      const textNode = [...label.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.nodeValue.trim());
      if (textNode) {
        labelText = document.createElement("span");
        labelText.className = "field-label-text";
        labelText.textContent = textNode.nodeValue.trim();
        textNode.replaceWith(labelText);
        labelText.insertAdjacentHTML("beforeend", markerHtml);
      } else {
        label.insertAdjacentHTML("beforeend", markerHtml);
      }
    }
  });
}

// -- INIT ------------------------------------------------------
(function init(){
  DB.init();
  renderHomeProducts();
  initGuestScrollReveal();
  initGuestCategoryCarousel();
  if (!openRequestedAuthViewFromUrl()) {
    switchView("guest", "home");
  }
  renderNotifDropdowns();
  updateNotifBadges();
  updateCartUI();
  updateCustomerHeaderUI();
  bindLoginEnterKey();
  bindSignupValidation();
  syncCustomerRequiredFields();
})();

document.addEventListener("DOMContentLoaded", () => {
  const guestView = document.getElementById("view-guest");

  if (guestView && guestView.classList.contains("active")) {
    showChatbotFab();
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  loadSavedTheme();
  await loadGuestCatalog();
  const customerAuthenticated = await restoreSessionOnLoad();
  if (customerAuthenticated) handlePaymongoReturn();
});
