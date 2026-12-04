








let chartInstances={};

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

 if (view === 'customer') {
  if (!getLoggedInCustomer()) {
    switchView("auth", "login");
    return;
  }
  custNav(section || 'dashboard');
  showChatbotFab();
  return;
}

 if (view === 'guest') {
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
    home.hidden ||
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

function initGuestEventShowcase() {
  const showcase = document.querySelector(".lp-use-case-grid");
  if (!showcase || showcase.dataset.eventShowcaseReady === "true") return;
  showcase.dataset.eventShowcaseReady = "true";

  let expandedCard = null;

  const setCardExpanded = (card, isExpanded) => {
    if (!card) return;
    const title = card.querySelector("h3")?.textContent?.trim() || "event";
    const control = card.querySelector(".lp-use-case-expand");
    card.classList.toggle("is-expanded", isExpanded);
    control?.setAttribute("aria-expanded", String(isExpanded));
    control?.setAttribute(
      "aria-label",
      `${isExpanded ? "Collapse" : "Show full"} description for ${title}`
    );
  };

  const collapseExpandedCard = () => {
    setCardExpanded(expandedCard, false);
    expandedCard = null;
    showcase.classList.remove("has-expanded-card");
  };

  showcase.addEventListener("click", event => {
    const card = event.target.closest("[data-event-card]");
    if (!card || !showcase.contains(card)) return;

    if (card === expandedCard) {
      collapseExpandedCard();
      return;
    }

    setCardExpanded(expandedCard, false);
    expandedCard = card;
    setCardExpanded(expandedCard, true);
    showcase.classList.add("has-expanded-card");
  });

  document.addEventListener("click", event => {
    if (expandedCard && !showcase.contains(event.target)) collapseExpandedCard();
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && expandedCard) collapseExpandedCard();
  });
}

function showSection(view, sec) {
  if (view !== 'guest') return;

  ['home', 'products', 'rentals', 'services', 'budget', 'packages', 'checkout'].forEach(s => {
    const el = document.getElementById('guest-' + s);
    if (el) el.hidden = s !== sec;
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
  msg.hidden=false;
  msg.innerHTML=d ? `<span class="avail-checking"><span class="material-symbols-rounded">schedule</span> Availability will be checked after you choose your event start and end time.</span>` : '';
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
    additionalStructuredServices = [],
    selectedVariants = {}
  } = {}
) {
  const bookingItems = Array.isArray(composition?.bookingItems) ? composition.bookingItems : [];
  const saleItems = Array.isArray(composition?.saleItems) ? composition.saleItems : [];
  const addons = Array.isArray(selectedAddons) ? selectedAddons : [];
  const bookingInventoryItems = normalizeCustomerCart([...bookingItems, ...addons])
    .filter(item =>
      String(item.item_type || "").toLowerCase() === "for_rent" &&
      positiveCartInteger(item.inventory_id) &&
      positiveCartInteger(item.qty)
    )
    .map(item => ({
      inventory_id: positiveCartInteger(item.inventory_id),
      variant_id: positiveCartInteger(
        item.variant_id || selectedVariants?.[item.inventory_id]?.variant_id
      ) || null,
      package_id: positiveCartInteger(item.source_package_id || item.package_id) || null,
      package_item_id: positiveCartInteger(item.package_item_id) || null,
      qty: positiveCartInteger(item.qty),
      item_type: "for_rent"
    }));
  const bookingPhysicalAddons = [
    ...(Array.isArray(composition?.eventAddonItems) ? composition.eventAddonItems : []),
    ...addons
  ]
    .filter(item =>
      (
        String(item.item_type || "").toLowerCase() === "event_addon" ||
        (
          String(item.item_type || "").toLowerCase() === "for_sale" &&
          positiveCartInteger(item.package_item_id)
        )
      ) &&
      positiveCartInteger(item.inventory_id) &&
      positiveCartInteger(item.qty)
    )
    .map(item => ({
      inventory_id: positiveCartInteger(item.inventory_id),
      variant_id: positiveCartInteger(
        item.variant_id || selectedVariants?.[item.inventory_id]?.variant_id
      ) || null,
      package_id: positiveCartInteger(item.source_package_id || item.package_id) || null,
      package_item_id: positiveCartInteger(item.package_item_id) || null,
      qty: positiveCartInteger(item.qty),
      item_type: String(item.item_type || "").toLowerCase()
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
    salesOrderItems: buildSalesCheckoutItems(
      saleItems.filter(item => !positiveCartInteger(item.package_item_id))
    )
  };
}

let customerAvailabilityPreviewIdleMessage =
  "Choose your event start and end time to check availability.";

function buildCustomerAvailabilityPreviewRequest() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  const hasAiCheckoutDraft = Boolean(window.aiCheckoutDraft?.id);
  if (
    !composition.hasBookingItems ||
    (isRentalOnlyCart(cart) && !hasAiCheckoutDraft)
  ) return null;

  const eventDate = dateOnly(document.getElementById("cco-date")?.value);
  const eventEndDate = dateOnly(document.getElementById("cco-end-date")?.value) || eventDate;
  const eventStartTime = document.getElementById("cco-start-time")?.value || "";
  const eventEndTime = document.getElementById("cco-end-time")?.value || "";
  const eventType = document.getElementById("cco-event-type")?.value || "";
  const venueValidation = validateCheckoutStructuredVenue();
  if (!eventDate || !eventEndDate) {
    customerAvailabilityPreviewIdleMessage =
      "Choose your event start and end date to continue the availability check.";
    return null;
  }
  if (!eventStartTime || !eventEndTime) {
    customerAvailabilityPreviewIdleMessage =
      "Choose your event start and end time to check availability.";
    return null;
  }
  const scheduleCheck = CustomerUiUtils.validateEventDateTimeRange({
    startDate: eventDate,
    startTime: eventStartTime,
    endDate: eventEndDate,
    endTime: eventEndTime
  });
  if (!scheduleCheck.ok) {
    customerAvailabilityPreviewIdleMessage =
      scheduleCheck.message;
    return null;
  }

  const packageConfig = getActiveDirectPackageBooking()
    ? collectCheckoutPackageConfiguration()
    : emptyCheckoutPackageConfiguration();
  if (packageConfig.missing?.length) {
    customerAvailabilityPreviewIdleMessage =
      "Complete your Package choices to continue the availability check.";
    return null;
  }

  const referenceEvidence = [];
  const packageStructuredServices = (packageConfig.structuredServices || []).map(service => {
    const trustedEntry = { ...service };
    const file = packageConfig.structuredFiles[Number(service.reference_image_index)];
    if (file) {
      trustedEntry.reference_image_index = referenceEvidence.length;
      referenceEvidence.push({ name: file.name });
    }
    return trustedEntry;
  });
  const physicalReferenceSelections = (packageConfig.referenceImages || []).map(reference => {
    const trustedEntry = { ...reference };
    const file = packageConfig.structuredFiles[Number(reference.reference_image_index)];
    if (file) {
      trustedEntry.reference_image_index = referenceEvidence.length;
      referenceEvidence.push({ name: file.name });
    }
    return trustedEntry;
  });
  const selectedAddons = getSelectedCheckoutAddons();
  const submissionLines = buildTrustedCheckoutSubmissionLines(composition, {
    selectedAddons,
    additionalStructuredServices: packageStructuredServices,
    selectedVariants: packageConfig.selectedVariants
  });
  const packageServiceIds = new Set(
    packageStructuredServices.map(service => positiveCartInteger(service.service_id)).filter(Boolean)
  );
  submissionLines.structuredServices.forEach(service => {
    if (packageServiceIds.has(positiveCartInteger(service.service_id))) return;
    const file = hostReferenceFiles.get(Number(service.service_id));
    if (!file) return;
    service.reference_image_index = referenceEvidence.length;
    referenceEvidence.push({ name: file.name });
  });
  const catering = validateCheckoutCateringGuests();
  if (!catering.ok) {
    customerAvailabilityPreviewIdleMessage =
      "Complete the required service choices to continue the availability check.";
    return null;
  }
  const packageCartItem = cart.find(item => item.type === "package" || Number(item.package_id || 0));
  customerAvailabilityPreviewIdleMessage =
    "Choose your event start and end time to check availability.";

  return {
    ...(window.aiCheckoutDraft ? {
      checkout_source: "ai_checkout_draft",
      ai_checkout_draft_id: window.aiCheckoutDraft.id,
      ai_checkout_draft_version: window.aiCheckoutDraft.version
    } : {}),
    booking: {
      package_id: packageCartItem?.package_id || null,
      event_type: eventType,
      event_date: eventDate,
      event_end_date: eventEndDate,
      event_start_time: eventStartTime,
      event_end_time: eventEndTime,
      guest_count: catering.value,
      ...(venueValidation.ok ? venueValidation.venue : {}),
      booking_items: submissionLines.bookingInventoryItems,
      event_addons: [
        ...submissionLines.bookingPhysicalAddons,
        ...submissionLines.bookingServiceAddons
      ],
      primary_service_ids: submissionLines.primaryServiceIds,
      structured_services: submissionLines.structuredServices,
      selected_variants: packageConfig.selectedVariants,
      reference_images: physicalReferenceSelections,
      reference_evidence: referenceEvidence
    }
  };
}

let customerAvailabilityPreviewTimer = null;
let customerAvailabilityPreviewController = null;
let customerAvailabilityPreviewSequence = 0;

function customerAvailabilityPreviewTitle() {
  return window.aiCheckoutDraft ? "Custom Package Availability" : "Service Availability";
}

function renderCustomerAvailabilityPreview(result = null, state = "idle") {
  const panel = document.getElementById("cco-schedule-preview");
  if (!panel) return;
  const title = customerAvailabilityPreviewTitle();
  if (state === "idle") {
    panel.dataset.status = "idle";
    panel.innerHTML = `<strong>${escHtml(title)}</strong><span>${escHtml(customerAvailabilityPreviewIdleMessage)}</span>`;
    return;
  }
  if (state === "checking") {
    panel.dataset.status = "checking";
    panel.innerHTML = `<strong>Checking ${escHtml(title)}...</strong><span>Service schedule and rental items are checked separately.</span>`;
    return;
  }
  const service = result?.service_schedule || {};
  const rentals = result?.rental_items || {};
  const status = String(result?.status || "UNABLE_TO_VERIFY");
  panel.dataset.status = status.toLowerCase();
  const serviceClass = service.can_proceed ? "is-clear" : "is-blocked";
  const rentalClass = rentals.available ? "is-clear" : "is-blocked";
  panel.innerHTML = `
    <div class="checkout-availability-preview-head"><strong>${escHtml(title)}: ${result?.can_proceed ? "Available" : result?.retryable || ["SYSTEM_UNAVAILABLE", "UNABLE_TO_VERIFY"].includes(status) ? "Schedule needs attention" : "Unavailable"}</strong><small>We'll check availability again when you continue.</small></div>
    <div class="checkout-availability-dimensions">
      <div class="${serviceClass}"><span>Service Availability</span><strong>${escHtml(service.required ? (service.status === "PREPARATION_REQUIRED" ? "Available with preparation" : service.can_proceed ? "Available" : "Unavailable") : "Not required")}</strong><small>${escHtml(service.message || "")}</small></div>
      <div class="${rentalClass}"><span>Rental Items</span><strong>${escHtml(rentals.required ? rentals.available ? "Available" : "Unavailable" : "Not required")}</strong><small>${escHtml(rentals.message || "")}</small></div>
    </div>${result?.retryable || ["SYSTEM_UNAVAILABLE", "UNABLE_TO_VERIFY"].includes(status) ? '<button type="button" class="btn btn-outline btn-sm" data-csp-click="retryCustomerFlexibleAvailabilityPreview">Check again</button>' : ""}`;
}

async function runCustomerFlexibleAvailabilityPreview({ immediate = false } = {}) {
  if (customerAvailabilityPreviewTimer) {
    clearTimeout(customerAvailabilityPreviewTimer);
    customerAvailabilityPreviewTimer = null;
  }
  const request = buildCustomerAvailabilityPreviewRequest();
  if (!request) {
    renderCustomerAvailabilityPreview(null, "idle");
    return null;
  }
  customerAvailabilityPreviewController?.abort();
  const controller = new AbortController();
  customerAvailabilityPreviewController = controller;
  const sequence = ++customerAvailabilityPreviewSequence;
  renderCustomerAvailabilityPreview(null, "checking");
  try {
    const response = await fetch("/api/booking-availability-preview", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    if (sequence !== customerAvailabilityPreviewSequence) return null;
    if (!response.ok && !result.status) throw new Error("Schedule check is temporarily unavailable.");
    renderCustomerAvailabilityPreview(result, "complete");
    return result;
  } catch (error) {
    if (error?.name === "AbortError") return null;
    if (sequence !== customerAvailabilityPreviewSequence) return null;
    const result = {
      status: "SYSTEM_UNAVAILABLE",
      can_proceed: false,
      service_schedule: { required: true, status: "SYSTEM_UNAVAILABLE", can_proceed: false, message: "Schedule check is temporarily unavailable. Please try again." },
      rental_items: { required: false, available: true, message: "No rental items selected." }
    };
    renderCustomerAvailabilityPreview(result, "complete");
    return result;
  } finally {
    if (customerAvailabilityPreviewController === controller) customerAvailabilityPreviewController = null;
  }
}

function aiCheckoutRentalPreviewAllowsCheckout(schedulingPreview) {
  return Boolean(window.aiCheckoutDraft?.id) &&
    schedulingPreview?.can_proceed === true &&
    (
      schedulingPreview?.rental_items?.required !== true ||
      schedulingPreview?.rental_items?.available === true
    );
}

function queueCustomerFlexibleAvailabilityPreview() {
  if (customerAvailabilityPreviewTimer) {
    clearTimeout(customerAvailabilityPreviewTimer);
    customerAvailabilityPreviewTimer = null;
  }
  customerAvailabilityPreviewController?.abort();
  customerAvailabilityPreviewSequence += 1;
  if (!buildCustomerAvailabilityPreviewRequest()) {
    renderCustomerAvailabilityPreview(null, "idle");
    return;
  }
  renderCustomerAvailabilityPreview(null, "checking");
  customerAvailabilityPreviewTimer = setTimeout(() => {
    customerAvailabilityPreviewTimer = null;
    runCustomerFlexibleAvailabilityPreview();
  }, 750);
}

window.retryCustomerFlexibleAvailabilityPreview = () =>
  runCustomerFlexibleAvailabilityPreview({ immediate: true });

function customerAvailabilityInputNeedsPreview(input) {
  if (!input?.closest?.(".party-checkout-page")) return false;
  return [
    "cco-date", "cco-end-date", "cco-start-time", "cco-end-time",
    "cco-event-type", "cco-venue-name", "cco-venue-house-unit",
    "cco-venue-street", "cco-venue-barangay", "cco-venue-city",
    "cco-venue-province"
  ].includes(input.id) || Boolean(input.closest(
    ".js-package-structured-service, #cco-addon-panel, #cco-catering-guests-group, #checkout-package-config"
  ));
}

document.addEventListener("input", event => {
  if (customerAvailabilityInputNeedsPreview(event.target)) {
    queueCustomerFlexibleAvailabilityPreview();
  }
});
document.addEventListener("change", event => {
  if (customerAvailabilityInputNeedsPreview(event.target)) {
    queueCustomerFlexibleAvailabilityPreview();
  }
});

async function completeBookingCheckoutFromCustomerPage() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  const rentalOnly = isRentalOnlyCart(cart);
  const hasAiCheckoutDraft = Boolean(window.aiCheckoutDraft?.id);

  const date = dateOnly(document.getElementById("cco-date")?.value);
  const selectedEndDate = dateOnly(document.getElementById("cco-end-date")?.value);
  const endDate = selectedEndDate || date;
  const eventStartTime = document.getElementById("cco-start-time")?.value || "";
  const eventEndTime = document.getElementById("cco-end-time")?.value || "";
  const rentalReturnMethod = getSelectedRentalReturnMethod();
  const eventType = document.getElementById("cco-event-type")?.value || "";
  const cateringGuestsValidation = validateCheckoutCateringGuests();
  const guestCount = cateringGuestsValidation.value;
  const venueDetails = getCheckoutStructuredVenueValues();
  const venueAddress = venueDetails.venue_address;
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

  if (!selectedEndDate) {
    showCheckoutValidationError("Please select an event end date.", "cco-end-date");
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
  const scheduleCheck = CustomerUiUtils.validateEventDateTimeRange({
    startDate: date,
    startTime: eventStartTime,
    endDate,
    endTime: eventEndTime
  });
  if (!scheduleCheck.ok) {
    showCheckoutValidationError(scheduleCheck.message, "cco-end-time");
    return;
  }
  if (composition.hasRentals && !rentalReturnMethod) {
    showCheckoutValidationError("Choose Return to Store or Staff Pickup.", "rental-return-options");
    return;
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

  if (
    rentalOnly &&
    !hasAiCheckoutDraft &&
    document.getElementById("cco-avail-msg")?.dataset.available !== "1"
  ) {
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
  const packagePhysicalReferences = (packageConfig.referenceImages || []).map(reference => {
    const trustedEntry = { ...reference };
    const file = packageConfig.structuredFiles[Number(reference.reference_image_index)];
    if (file) {
      trustedEntry.reference_image_index = hostFiles.length;
      hostFiles.push(file);
    }
    return trustedEntry;
  });
  const packageBookingCustomizationRequests = remapPackageCustomizationRequestsForSubmission(
    packageConfig.bookingCustomizationRequests,
    packageConfig.structuredFiles,
    hostFiles
  );
  const submissionLines = buildTrustedCheckoutSubmissionLines(composition, {
    selectedAddons,
    additionalStructuredServices: packageStructuredServices,
    selectedVariants: packageConfig.selectedVariants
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
  const customizationDrafts = collectCustomizationRequestsForCheckout(
    [...composition.bookingItems, ...selectedAddons.filter(item => String(item.item_type || "").toLowerCase() !== "for_sale")],
    hostFiles
  );
  if (!customizationDrafts.ok) {
    showCustomAlert(customizationDrafts.message, "Check Customization Request");
    return;
  }
  if (!cateringGuestsValidation.ok) {
    showCustomAlert(cateringGuestsValidation.message, "Check Catering Pax");
    return;
  }

  const venueValidation = validateCheckoutStructuredVenue();
  if (!venueValidation.ok) {
    showCheckoutValidationError(venueValidation.message, venueValidation.fieldId);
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

  const agreedTerms = checkoutWizardState.termsAccepted === true;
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
    hasAiCheckoutDraft ||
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
  let schedulingPreview = null;
  if (!rentalOnly || hasAiCheckoutDraft) {
    schedulingPreview = await runCustomerFlexibleAvailabilityPreview({ immediate: true });
    if (!schedulingPreview?.can_proceed) {
      showCustomAlert(
        schedulingPreview?.service_schedule?.message || "The selected schedule cannot be verified. Please review the availability check and try again.",
        "Schedule Needs Attention"
      );
      return;
    }
  }
  const aiRentalAvailabilityVerified =
    aiCheckoutRentalPreviewAllowsCheckout(schedulingPreview);
  if (hasAiCheckoutDraft && !aiRentalAvailabilityVerified) {
    showCustomAlert(
      schedulingPreview?.rental_items?.message || "We could not verify rental availability. Please try again.",
      "Availability Check Failed"
    );
    return;
  }
  const finalAvailabilityItems = rentalOnly
    ? buildRentalAvailabilityItems(cart, submissionLines.bookingPhysicalAddons)
    : [...bookingItems, ...submissionLines.bookingPhysicalAddons];


  if (!aiRentalAvailabilityVerified && finalAvailabilityItems.length) {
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
          event_start_time: document.getElementById("cco-start-time")?.value,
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
  } else if (!aiRentalAvailabilityVerified && rentalOnly) {
    showCustomAlert("We could not verify rental availability. Please try again.", "Availability Check Failed");
    return;
  }

  try {
    const bookingPayload = {
      checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
      ai_checkout_draft_id: window.aiCheckoutDraft?.id || "",
      ai_checkout_draft_version: window.aiCheckoutDraft?.version || "",
      checkout_attempt_key: checkoutWizardState.attemptKey,
      event_type: eventType,
      event_date: date,
      event_end_date: endDate,
      event_start_time: eventStartTime,
      event_end_time: eventEndTime,
      rental_return_method: rentalReturnMethod,
      alternate_contact_phone: document.getElementById("cco-alternate-contact-phone")?.value.trim() || "",
      guest_count: guestCount,
      package_id: packageCartItem?.package_id || null,
      package_name: finalPackageName,
      ...venueDetails,
      notes,
      amount: total,
      payment_option: getSelectedBookingPaymentPlan(),
      agreed_partial_payment: agreedPartial,
      agreed_terms: agreedTerms,
      booking_items: bookingItems,
      event_addons: submittedEventAddons,
      primary_service_ids: submissionLines.primaryServiceIds,
      customer_selections: { package_id: cart.find(item => item.type === "package")?.package_id || null, selected_addons: submittedEventAddons, selected_variants: packageConfig.selectedVariants, selected_catering_dishes: checkoutCateringDishes, reference_images: packagePhysicalReferences, service_options: checkoutServiceOptions, structured_services: structuredServices, primary_service_ids: submissionLines.primaryServiceIds },
      selected_variants: packageConfig.selectedVariants,
      selected_catering_dishes: checkoutCateringDishes,
      reference_images: packagePhysicalReferences,
      service_options: checkoutServiceOptions,
      structured_services: structuredServices,
      customization_requests: [...packageBookingCustomizationRequests, ...customizationDrafts.requests]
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
      handleCheckoutApiFailure(response, data, "booking");
      if (rentalOnly) syncCustomerCheckoutPaymentState();
      return;
    }
    if (data.already_paid || data.completed) {
      handleAlreadyPaidCheckout(data);
      return;
    }
    const expectedBookingPaymentNow = getCheckoutPaymentBreakdown({
      bookingSubtotal: total,
      salesSubtotal: 0,
      paymentPlan: getSelectedBookingPaymentPlan()
    }).requiredPaymentNow;
    if (canRedirectToPreparedCheckout(data, "booking", { expectedPaymentNow: expectedBookingPaymentNow })) {
      savePendingCustomerCheckout({ mode: "booking", booking_id: data.booking_id, booking_code: data.booking_code, checkout_url: data.checkout_url, checkout_attempt_key: checkoutWizardState.attemptKey, trusted_totals: data.trusted_totals });
      window.location.href = data.checkout_url;
      return;
    }
    if (data.amountMismatch) {
      showCustomAlert("The payment amount returned by the server differs from your reviewed booking summary. Redirection to PayMongo was blocked so you can review the updated total safely.", "Review Payment Amount");
      return;
    }

    savePendingCustomerCheckout({ mode: "booking", booking_id: data.booking_id, booking_code: data.booking_code, trusted_totals: data.trusted_totals });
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
      handleCheckoutApiFailure(payRes, payData, "payment_provider");
      return;
    }
    if (payData.already_paid || payData.completed) {
      handleAlreadyPaidCheckout({ ...data, ...payData });
      return;
    }
    const prepared = { ...data, ...payData, booking_id: payData.booking_id || data.booking_id, booking_code: payData.booking_code || data.booking_code };
    if (!canRedirectToPreparedCheckout(prepared, "booking", { expectedPaymentNow: expectedBookingPaymentNow })) {
      showCustomAlert(
        prepared.amountMismatch
          ? "The payment amount returned by the server differs from your reviewed booking summary. Redirection to PayMongo was blocked so you can review the updated total safely."
          : "The payment provider did not return a complete checkout session. Please try again.",
        prepared.amountMismatch ? "Review Payment Amount" : "Checkout unavailable"
      );
      return;
    }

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
  const rentalOnly =
  isRentalOnlyCart(cart);
  const hasAiCheckoutDraft = Boolean(window.aiCheckoutDraft?.id);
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
  const eventEndTime = document.getElementById("cco-end-time")?.value || "";
  const rentalReturnMethod = getSelectedRentalReturnMethod();
  const eventType = document.getElementById("cco-event-type")?.value || "";
  const cateringGuestsValidation = validateCheckoutCateringGuests();
  const guestCount = cateringGuestsValidation.value;
  const venueDetails = getCheckoutStructuredVenueValues();
  const venueAddress = venueDetails.venue_address;
  const bookingNotes = document.getElementById("cco-notes")?.value.trim() || "";

  if (!eventDate) {
    showCheckoutValidationError("Please select an event start date.", "cco-date");
    return;
  }
  if (!selectedEndDate) {
    showCheckoutValidationError("Please select an event end date.", "cco-end-date");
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
  const scheduleCheck = CustomerUiUtils.validateEventDateTimeRange({
    startDate: eventDate,
    startTime: eventStartTime,
    endDate: eventEndDate,
    endTime: eventEndTime
  });
  if (!scheduleCheck.ok) {
    showCheckoutValidationError(scheduleCheck.message, "cco-end-time");
    return;
  }
  if (composition.hasRentals && !rentalReturnMethod) {
    showCheckoutValidationError("Choose Return to Store or Staff Pickup.", "rental-return-options");
    return;
  }
  const eventTypeValidation = validateCheckoutSupportedEventTypeSelection(eventType);
  if (!eventTypeValidation.ok) {
    showCheckoutValidationError(eventTypeValidation.message, "cco-event-type");
    showCustomAlert(eventTypeValidation.message, "Check Event Type");
    return;
  }
  const venueValidation = validateCheckoutStructuredVenue();
  if (!venueValidation.ok) {
    showCheckoutValidationError(venueValidation.message, venueValidation.fieldId);
    return;
  }

  const selectedAddons = getSelectedCheckoutAddons();
  if (!cateringGuestsValidation.ok) {
    showCustomAlert(cateringGuestsValidation.message, "Check Catering Pax");
    return;
  }

  const linkedFulfillmentValidation = validateLinkedCombinedShopFulfillment();
  if (!linkedFulfillmentValidation.ok) {
    showCheckoutValidationError(linkedFulfillmentValidation.message, "cco-date");
    return;
  }
  const shopFulfillment = getCheckoutShopFulfillmentValues();
  const fulfillmentMethod = shopFulfillment.method;
  const fulfillmentDate = shopFulfillment.date;
  const fulfillmentTime = shopFulfillment.time;
  const contactPhone = shopFulfillment.contactPhone;
  const deliveryAddress = shopFulfillment.address;
  const orderNotes = shopFulfillment.notes;

  if (!fulfillmentDate) {
    showCheckoutValidationError(`Please select a ${fulfillmentMethod === "delivery" ? "delivery" : "pickup"} date.`, "sale-pickup-date");
    return;
  }
  if (!fulfillmentTime) {
    showCheckoutValidationError(`Please select a ${fulfillmentMethod === "delivery" ? "delivery" : "pickup"} time.`, getCheckoutShopFulfillmentTimeFieldId());
    return;
  }
  if (!contactPhone) {
    showCheckoutValidationError("Please enter a contact phone number.", "sale-contact-phone");
    return;
  }
  const contactPhoneError = getCustomerProfilePhoneValidationMessage(contactPhone);
  if (contactPhoneError) {
    showCheckoutValidationError(contactPhoneError, "sale-contact-phone");
    return;
  }
  if (fulfillmentMethod === "delivery" && !deliveryAddress) {
    showCheckoutValidationError("Please enter a delivery address.", "sale-address");
    return;
  }

  const agreedTerms = checkoutWizardState.termsAccepted === true;
  if (!agreedTerms) {
    showCheckoutValidationError(`Please confirm: ${getCheckoutAgreementCopy("combined")}`, "cco-agree-terms");
    return;
  }

  if (
    composition.hasRentals &&
    !hasAiCheckoutDraft &&
    document.getElementById("cco-avail-msg")?.dataset.available !== "1"
  ) {
    showCheckoutValidationError("Please choose an available rental date range.", "cco-date");
    return;
  }
  const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const salesSubtotal = getBookingCartSubtotal(composition.saleItems);
  const additionalCharges = getCheckoutAddonsTotal(selectedAddons);
  const payment = getCheckoutPaymentBreakdown({ bookingSubtotal, salesSubtotal, additionalCharges });
  const packageConfigValidation = getActiveDirectPackageBooking()
    ? validateCheckoutPackageConfiguration()
    : { ok: true, config: emptyCheckoutPackageConfiguration() };
  if (!packageConfigValidation.ok) return;
  const packageConfig = packageConfigValidation.config;
  const combinedReferenceFiles = [];
  const packageStructuredServices = (packageConfig.structuredServices || []).map(service => {
    const trustedEntry = { ...service };
    const file = packageConfig.structuredFiles[Number(service.reference_image_index)];
    if (file) {
      trustedEntry.reference_image_index = combinedReferenceFiles.length;
      combinedReferenceFiles.push(file);
    }
    return trustedEntry;
  });
  const packagePhysicalReferences = (packageConfig.referenceImages || []).map(reference => {
    const trustedEntry = { ...reference };
    const file = packageConfig.structuredFiles[Number(reference.reference_image_index)];
    if (file) {
      trustedEntry.reference_image_index = combinedReferenceFiles.length;
      combinedReferenceFiles.push(file);
    }
    return trustedEntry;
  });
  const packageBookingCustomizationRequests = remapPackageCustomizationRequestsForSubmission(
    packageConfig.bookingCustomizationRequests,
    packageConfig.structuredFiles,
    combinedReferenceFiles
  );
  const packageSalesCustomizationRequests = remapPackageCustomizationRequestsForSubmission(
    packageConfig.salesCustomizationRequests,
    packageConfig.structuredFiles,
    combinedReferenceFiles
  );
  const submissionLines = buildTrustedCheckoutSubmissionLines(composition, {
    selectedAddons,
    additionalStructuredServices: packageStructuredServices,
    selectedVariants: packageConfig.selectedVariants
  });
  const bookingItems = submissionLines.bookingInventoryItems;
  const submittedEventAddons = [
    ...submissionLines.bookingPhysicalAddons,
    ...submissionLines.bookingServiceAddons
  ];
  const structuredServices = submissionLines.structuredServices;
  const packageServiceIds = new Set(packageStructuredServices.map(service => positiveCartInteger(service.service_id)).filter(Boolean));
  structuredServices.forEach(service => {
    if (packageServiceIds.has(positiveCartInteger(service.service_id))) return;
    const file = hostReferenceFiles.get(Number(service.service_id));
    if (!file) return;
    service.reference_image_index = combinedReferenceFiles.length;
    combinedReferenceFiles.push(file);
  });
  const bookingCustomizationDrafts = collectCustomizationRequestsForCheckout(
    [...composition.bookingItems, ...getSelectedCheckoutAddons().filter(item => String(item.item_type || "").toLowerCase() !== "for_sale")],
    combinedReferenceFiles
  );
  if (!bookingCustomizationDrafts.ok) {
    showCustomAlert(bookingCustomizationDrafts.message, "Check Customization Request");
    return;
  }
  const salesCustomizationDrafts = collectCustomizationRequestsForCheckout(
    composition.saleItems,
    combinedReferenceFiles
  );
  if (!salesCustomizationDrafts.ok) {
    showCustomAlert(salesCustomizationDrafts.message, "Check Customization Request");
    return;
  }
  const orderItems = submissionLines.salesOrderItems;
  const hasPreparedBookingLines = Boolean(
    window.aiCheckoutDraft?.id ||
    bookingItems.length ||
    submittedEventAddons.length ||
    structuredServices.length
  );
  const rentalsPrepared = hasAiCheckoutDraft ||
    !composition.hasRentals ||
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


  let schedulingPreview = null;
  if (!rentalOnly || hasAiCheckoutDraft) {
    schedulingPreview = await runCustomerFlexibleAvailabilityPreview({ immediate: true });
    if (!schedulingPreview?.can_proceed) {
      showCustomAlert(
        schedulingPreview?.service_schedule?.message || "The selected schedule cannot be verified. Please review the availability check and try again.",
        "Schedule Needs Attention"
      );
      return;
    }
  }
  const aiRentalAvailabilityVerified =
    aiCheckoutRentalPreviewAllowsCheckout(schedulingPreview);
  if (hasAiCheckoutDraft && !aiRentalAvailabilityVerified) {
    showCustomAlert(
      schedulingPreview?.rental_items?.message || "We could not verify rental availability. Please try again.",
      "Availability Check Failed"
    );
    return;
  }

  if (composition.hasRentals && !aiRentalAvailabilityVerified) {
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
        body: JSON.stringify({ event_date: eventDate, event_start_time: document.getElementById("cco-start-time")?.value, event_end_date: eventEndDate, items: availabilityItems })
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
    booking: {
      event_date: eventDate,
      event_end_date: eventEndDate,
      event_start_time: eventStartTime,
      event_end_time: eventEndTime,
      rental_return_method: rentalReturnMethod,
      alternate_contact_phone: document.getElementById("cco-alternate-contact-phone")?.value.trim() || "",
      event_type: eventType,
      package_id: getActiveDirectPackageBooking()?.package_id || null,
      guest_count: guestCount,
      ...venueDetails,
      notes: bookingNotes,
      booking_items: bookingItems,
      event_addons: submittedEventAddons,
      primary_service_ids: submissionLines.primaryServiceIds,
      structured_services: structuredServices,
      selected_variants: packageConfig.selectedVariants,
      reference_images: packagePhysicalReferences,
      customization_requests: [...packageBookingCustomizationRequests, ...bookingCustomizationDrafts.requests]
    },
    sale_order: {
      fulfillment_method: fulfillmentMethod,
      fulfillment_date: fulfillmentDate,
      fulfillment_time: fulfillmentTime,
      contact_phone: contactPhone,
      delivery_address: deliveryAddress,
      notes: orderNotes,
      order_items: orderItems,
      customization_requests: [...packageSalesCustomizationRequests, ...salesCustomizationDrafts.requests]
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
      handleCheckoutApiFailure(response, data, "combined");
      syncCustomerCheckoutPaymentState();
      return;
    }
    if (data.already_paid || data.completed) {
      handleAlreadyPaidCheckout(data);
      return;
    }
    if (canRedirectToPreparedCheckout(data, "combined", { expectedPaymentNow: payment.requiredPaymentNow })) {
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
    showCustomAlert(
      data.amountMismatch
        ? "The payment amount returned by the server differs from your reviewed checkout summary. Redirection to PayMongo was blocked so you can review the updated total safely."
        : "The payment provider did not return a complete checkout session. Please try again.",
      data.amountMismatch ? "Review Payment Amount" : "Checkout unavailable"
    );
  } catch (error) {
    console.error("Combined checkout preparation failed:", error);
    showCustomAlert("Combined checkout is not available right now. Please try again later.", "Checkout Unavailable");
    syncCustomerCheckoutPaymentState();
  }
}

let customerCheckoutSubmissionPromise = null;

function customerCompleteCheckoutFromCustomerPage() {
  if (customerCheckoutSubmissionPromise) return customerCheckoutSubmissionPromise;
  if (!validateCheckoutWizardStep(getCheckoutWizardFinalStep())) return;
  customerCheckoutSubmissionPromise = (async () => {
    checkoutWizardState.termsAccepted = false;
    if (!await requestCheckoutPaymentConsent()) return;
    checkoutWizardState.termsAccepted = true;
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
      if (await reconcileCheckoutBeforePayment()) return;
      savePendingCustomerCheckout();
      if (composition.mode === "combined") await prepareCombinedCheckoutFromCustomerPage();
      else if (composition.mode === "sale") await completeSalesCheckoutFromCustomerPage();
      else await completeBookingCheckoutFromCustomerPage();
    } finally {
      checkoutWizardState.isSubmitting = false;
      checkoutWizardState.termsAccepted = false;
      const restoreSubmissionButton = () => {
        if (submitButton && document.contains(submitButton)) submitButton.disabled = false;
        if (submitLabel && document.contains(submitLabel)) submitLabel.textContent = "Continue to Payment";
      };
      const retryDelay = Math.max(0, checkoutWizardState.retryDisabledUntil - Date.now());
      if (retryDelay) setTimeout(restoreSubmissionButton, retryDelay);
      else restoreSubmissionButton();
    }
  })().finally(() => {
    customerCheckoutSubmissionPromise = null;
  });
  return customerCheckoutSubmissionPromise;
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

  const shopFulfillment = getCheckoutShopFulfillmentValues();
  const fulfillmentMethod = shopFulfillment.method;
  const deliveryAddress = shopFulfillment.address;
  const fulfillmentDate = shopFulfillment.date;
  const fulfillmentTime = shopFulfillment.time;
  const contactPhone = shopFulfillment.contactPhone;
  const notes = shopFulfillment.notes;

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
    showCheckoutValidationError(fulfillmentMethod === "delivery" ? "Please select a delivery time." : "Please select a pickup time.", getCheckoutShopFulfillmentTimeFieldId());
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

  const agreedTerms = checkoutWizardState.termsAccepted === true;
  if (!agreedTerms) {
    showCheckoutValidationError(`Please confirm: ${getCheckoutAgreementCopy("sale")}`, "cco-agree-terms");
    return;
  }

  const orderItems = buildSalesCheckoutItems(composition.saleItems);
  const customizationFiles = [];
  const customizationDrafts = collectCustomizationRequestsForCheckout(composition.saleItems, customizationFiles);
  if (!customizationDrafts.ok) {
    showCustomAlert(customizationDrafts.message, "Check Customization Request");
    return;
  }

  try {
    const salePayload = {
        checkout_source: window.aiCheckoutDraft ? "ai_checkout_draft" : resolveActiveCheckoutSelection().source,
        ai_checkout_draft_id: window.aiCheckoutDraft?.id || null,
        ai_checkout_draft_version: window.aiCheckoutDraft?.version || null,
        checkout_attempt_key: checkoutWizardState.attemptKey,
        fulfillment_method: fulfillmentMethod,
        delivery_address: deliveryAddress,
        pickup_date: fulfillmentDate,
        pickup_time: fulfillmentTime,
        fulfillment_time: fulfillmentTime,
        contact_phone: contactPhone,
        agreed_terms: true,
        notes,
        order_items: orderItems,
        customization_requests: customizationDrafts.requests
      };
    const saleForm = new FormData();
    Object.entries(salePayload).forEach(([key, value]) => saleForm.append(key, typeof value === "object" ? JSON.stringify(value) : String(value ?? "")));
    customizationFiles.forEach(file => saleForm.append("host_reference_images", file, file.name));
    const orderRes = await fetch("/api/sales-orders", {
      method: "POST",
      body: saleForm
    });

    const orderData = await parseCheckoutApiResponse(orderRes);

    if (!orderRes.ok || orderData.invalidResponse) {
      handleCheckoutApiFailure(orderRes, orderData, "sales_order");
      return;
    }
    if (orderData.already_paid || orderData.completed) {
      handleAlreadyPaidCheckout(orderData);
      return;
    }
    const expectedSalePaymentNow = getCheckoutPaymentBreakdown({
      bookingSubtotal: 0,
      salesSubtotal: getBookingCartSubtotal(composition.saleItems),
      paymentPlan: "full"
    }).requiredPaymentNow;
    if (canRedirectToPreparedCheckout(orderData, "sale", { expectedPaymentNow: expectedSalePaymentNow })) {
      savePendingCustomerCheckout({ mode: "sale", sales_order_id: orderData.sales_order_id || orderData.order_id, order_code: orderData.order_code, checkout_url: orderData.checkout_url, checkout_attempt_key: checkoutWizardState.attemptKey, trusted_totals: orderData.trusted_totals });
      window.location.href = orderData.checkout_url;
      return;
    }
    if (orderData.amountMismatch) {
      showCustomAlert("The payment amount returned by the server differs from your reviewed order summary. Redirection to PayMongo was blocked so you can review the updated total safely.", "Review Payment Amount");
      return;
    }

    savePendingCustomerCheckout({ mode: "sale", sales_order_id: orderData.sales_order_id || orderData.order_id, order_code: orderData.order_code, trusted_totals: orderData.trusted_totals });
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
      handleCheckoutApiFailure(payRes, payData, "payment_provider");
      return;
    }
    if (payData.already_paid || payData.completed) {
      handleAlreadyPaidCheckout({ ...orderData, ...payData });
      return;
    }
    const prepared = { ...orderData, ...payData, sales_order_id: payData.sales_order_id || orderData.sales_order_id || orderData.order_id, order_code: payData.order_code || orderData.order_code };
    if (!canRedirectToPreparedCheckout(prepared, "sale", { expectedPaymentNow: expectedSalePaymentNow })) {
      showCustomAlert(
        prepared.amountMismatch
          ? "The payment amount returned by the server differs from your reviewed order summary. Redirection to PayMongo was blocked so you can review the updated total safely."
          : "The payment provider did not return a complete checkout session. Please try again.",
        prepared.amountMismatch ? "Review Payment Amount" : "Checkout unavailable"
      );
      return;
    }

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
  return `<div class="customer-ai-empty-state"><span class="material-symbols-rounded">${isBuilder ? "inventory_2" : "insights"}</span><strong>${isBuilder ? "Your Custom Package will appear here" : "Your estimate will appear here"}</strong><p>${isBuilder ? "Complete the guided choices, then build your Custom Package." : "Complete the guided fields, then select Estimate Budget."}</p></div>`;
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
      <button class="btn btn-outline" type="button" data-csp-click="custNav" data-csp-arg-0="packages" data-csp-arg-0-kind="string"><span class="material-symbols-rounded">redeem</span>Choose Package Manually</button>
    </div>

    <div class="customer-ai-tabs" role="tablist" aria-label="AI planning tools">
      <button type="button" role="tab" id="customer-ai-tab-budget" class="customer-ai-tab is-active" data-ai-tab="budget" aria-selected="true" aria-controls="customer-budget-estimator" data-csp-click="switchCustomerAiTab" data-csp-arg-0="budget" data-csp-arg-0-kind="string">
        <span class="customer-ai-tab-icon material-symbols-rounded">calculate</span>
        <span><strong>Budget Estimator</strong><small>Plan costs from your event basics and services</small></span>
      </button>
      <button type="button" role="tab" id="customer-ai-tab-builder" class="customer-ai-tab" data-ai-tab="builder" aria-selected="false" aria-controls="customer-package-builder" data-csp-click="switchCustomerAiTab" data-csp-arg-0="builder" data-csp-arg-0-kind="string">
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
              <option value="">Select event type</option><option value="Birthday">Birthday</option><option value="Wedding">Wedding</option><option value="Debut">Debut</option><option value="Corporate">Corporate</option><option value="Christening / Baptism">Christening / Baptism</option><option value="Kids Party">Kids Party</option><option value="Graduation">Graduation</option><option value="Anniversary">Anniversary</option><option value="Others">Others</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label is-required" for="cbe-event-date">Event Date</label><input id="cbe-event-date" type="date" class="form-input" required aria-required="true">
          </div>
          <div class="form-group budget-estimator-persistent-field">
            <label class="form-label is-required" for="cbe-guest-count">Guest Count</label><input id="cbe-guest-count" type="number" class="form-input" min="1" max="100" step="1" required aria-required="true">
          </div>
          <div class="form-group budget-estimator-persistent-field">
            <label class="form-label" for="cbe-budget-goal">Budget (PHP)</label><div class="budget-estimator-currency-input"><span aria-hidden="true">₱</span><input id="cbe-budget-goal" type="number" class="form-input" min="1" max="10000000" step="0.01" inputmode="decimal"></div><small class="budget-estimator-field-help">Optional numeric planning target.</small>
          </div>
          <div class="form-group ai-other-event-field budget-estimator-persistent-field is-hidden" id="cbe-event-type-other-wrap">
            <label class="form-label" for="cbe-event-type-other">Specify event type</label><input id="cbe-event-type-other" class="form-input" placeholder="Type your event type">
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
          <button class="btn btn-primary" id="cbe-estimate-btn" type="button" data-csp-click="runBudgetEstimator" data-csp-arg-0="cbe" data-csp-arg-0-kind="string"><span class="material-symbols-rounded">calculate</span>Estimate Budget</button>
          <button class="btn btn-outline" type="button" data-csp-click="clearBudgetEstimator" data-csp-arg-0="cbe" data-csp-arg-0-kind="string">Clear</button>
        </div>
      </div>

      <div id="cbe-budget-estimator-result" class="budget-estimator-result" role="status" aria-live="polite" aria-atomic="false" tabindex="-1">${renderCustomerAiEmptyState("budget")}</div>
    </section>

    <section id="customer-package-builder" class="custom-builder-shell customer-ai-section is-hidden" data-ai-section="builder" role="tabpanel" aria-labelledby="customer-ai-tab-builder">
      <div class="custom-builder-intro customer-ai-tool-intro">
        <div class="custom-builder-icon"><span class="material-symbols-rounded">auto_awesome</span></div>
        <div>
          <h2>Build Your Custom Package</h2>
          <p>Choose your priorities and budget, and the builder will select suitable available services, rentals, and shop items for your event.</p>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>1</span><div><h3>Event Basics</h3><p>Define the event, schedule, audience, and target budget.</p></div></div>
        <div class="custom-builder-grid">
          <div class="form-group"><label class="form-label is-required" for="cpb-event-type">Event Type<span class="sr-only"> required</span></label><select id="cpb-event-type" class="form-input js-event-type-select" data-other-input="cpb-event-type-other" required aria-required="true" aria-describedby="cpb-planning-input-error"><option value="">Select event type</option><option value="Birthday">Birthday</option><option value="Wedding">Wedding</option><option value="Debut">Debut</option><option value="Corporate">Corporate</option><option value="Christening / Baptism">Christening / Baptism</option><option value="Kids Party">Kids Party</option><option value="Graduation">Graduation</option><option value="Anniversary">Anniversary</option><option value="Others">Others</option></select></div>
          <div class="form-group"><label class="form-label" for="cpb-guest-count">Guest Count (Optional)</label><input id="cpb-guest-count" type="number" min="1" max="10000" class="form-input" inputmode="numeric" aria-describedby="cpb-guest-count-error"><small id="cpb-guest-count-error" class="cpb-inline-error" role="alert" hidden></small></div>
          <div class="form-group ai-other-event-field customer-floating-field is-hidden party-form-full" id="cpb-event-type-other-wrap"><input id="cpb-event-type-other" class="form-input" placeholder=" "><label for="cpb-event-type-other">Specify event type</label></div>
          <div class="form-group"><label class="form-label is-required" for="cpb-event-date-trigger">Start Date<span class="sr-only"> required</span></label>${renderCheckoutDateControl("cpb-event-date", "", { required: true, minDate: getTodayLocalDateString() })}<small class="checkout-date-help">Choose today or a future local calendar date.</small></div>
          <div class="form-group"><label class="form-label is-required" for="cpb-event-end-date-trigger">End Date<span class="sr-only"> required</span></label>${renderCheckoutDateControl("cpb-event-end-date", "", { required: true, minDate: getTodayLocalDateString() })}<small class="checkout-date-help">Use the same date for a same-day event.</small></div>
          <div class="form-group"><label class="form-label is-required" for="cpb-event-start-time-trigger">Event Start Time<span class="sr-only"> required</span></label>${renderCustomerTimeControl({ inputId: "cpb-event-start-time", slotId: "cpb-event-start-time-slot", customId: "cpb-event-start-time-custom" })}</div>
          <div class="form-group"><label class="form-label is-required" for="cpb-event-end-time-trigger">Event End Time<span class="sr-only"> required</span></label>${renderCustomerTimeControl({ inputId: "cpb-event-end-time", slotId: "cpb-event-end-time-slot", customId: "cpb-event-end-time-custom" })}</div>
          <div class="form-group customer-floating-field"><input id="cpb-budget" type="number" min="1" max="10000000" step="0.01" class="form-input" placeholder=" " required aria-required="true" aria-describedby="cpb-budget-error"><label for="cpb-budget">Target Budget (PHP)<span class="required-marker" aria-hidden="true">*</span><span class="sr-only">required</span></label><small id="cpb-budget-error" class="cpb-inline-error" role="alert" hidden></small></div>
          <small id="cpb-schedule-error" class="cpb-inline-error party-form-full" role="alert" hidden></small>
        </div>
      </div>

      <div class="customer-ai-guided-section">
        <div class="customer-ai-section-heading"><span>2</span><div><h3>Event Look &amp; Style</h3><p>Choose the overall look you want for your event. This helps the Custom Package Builder suggest more suitable visual options when they are available.</p></div></div>
        <fieldset class="cpb-style-selector">
          <legend class="sr-only">Event Look and Style preference</legend>
          <div class="cpb-style-grid">
            ${[
              ["Simple", "Simple &amp; Practical", "Clean and practical with fewer visual extras. A good choice for a neat, budget-conscious setup."],
              ["Elegant", "Elegant &amp; Refined", "Classy and polished with a more refined event look."],
              ["Fun", "Fun &amp; Playful", "Lively and playful for energetic, family-friendly celebrations."],
              ["Colorful", "Bright &amp; Colorful", "Cheerful and festive with brighter colors and lively decorative choices."],
              ["Luxury", "Luxury &amp; Premium", "More detailed and upscale, using premium-looking choices when your budget allows."],
              ["", "Let the builder suggest", "No fixed style. The builder can choose a suitable direction from your event, budget, priorities, and notes."]
            ].map(([value, label, description]) => `<label class="cpb-style-card"><input type="radio" name="cpb-style-preference" data-cpb-style value="${value}" ${value === "" ? "checked" : ""}><span><strong>${label}</strong><small>${description}</small></span></label>`).join("")}
          </div>
        </fieldset>
        <div class="form-group cpb-theme-details"><label class="form-label" for="cpb-customer-request">Theme or Extra Details (Optional)</label><textarea id="cpb-customer-request" class="form-input custom-builder-textarea" rows="3" maxlength="2000" placeholder="Sage green and gold, floral backdrop, keep the setup simple."></textarea></div>
      </div>

      <div class="customer-ai-guided-section">
        <label class="cpb-base-package-choice"><input type="checkbox" id="cpb-use-base-package" data-key="use_base_package" data-kind="preference" value="Use an existing Package or Set as a starting point when suitable" checked><span><strong>Use an existing Package or Set as a starting point when suitable</strong><small>The builder may use one eligible base Package when it provides useful coverage.</small></span></label>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="service">
        <div class="customer-ai-section-heading"><span>3</span><div><h3>Services</h3><p>Select each professional service the event may require. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-catering"><input type="checkbox" id="cpb-service-catering" data-cpb-requirement data-key="catering" data-kind="service" value="Catering"><span class="material-symbols-rounded">room_service</span><span class="customer-ai-option-label">Catering</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Catering" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label></div><div id="cpb-catering-pax-wrap" class="cpb-conditional-field is-hidden"><label for="cpb-catering-pax">Catering Pax <span class="required-marker" aria-hidden="true">*</span><span class="sr-only">required</span></label><input type="number" id="cpb-catering-pax" min="1" max="10000" step="1" inputmode="numeric" disabled aria-required="false" aria-describedby="cpb-catering-pax-help cpb-catering-pax-error"><small id="cpb-catering-pax-help">Enter how many people will be served by the Catering service.</small><small id="cpb-catering-pax-error" class="cpb-inline-error" role="alert" hidden></small></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-photography"><input type="checkbox" id="cpb-service-photography" data-cpb-requirement data-key="photography_video" data-kind="service" value="Photography & Video"><span class="material-symbols-rounded">photo_camera</span><span class="customer-ai-option-label">Photography & Video</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Photography and Video" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-host"><input type="checkbox" id="cpb-service-host" data-cpb-requirement data-key="host_emcee" data-kind="service" value="Host / Emcee"><span class="material-symbols-rounded">mic_external_on</span><span class="customer-ai-option-label">Host / Emcee</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Host or Emcee" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label></div></div>
          <div class="custom-builder-check-item" data-cpb-card><label for="cpb-service-clown"><input type="checkbox" id="cpb-service-clown" data-cpb-requirement data-key="clown_magician" data-kind="service" value="Clown / Magician"><span class="material-symbols-rounded">theater_comedy</span><span class="customer-ai-option-label">Clown / Magician</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for Clown or Magician" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label></div></div>
        </div>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="rental">
        <div class="customer-ai-section-heading"><span>4</span><div><h3>Rentals</h3><p>Choose event-use items. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          ${[["chairs","Chairs","chair"],["tables","Tables","table_restaurant"],["tents","Tents","camping"],["backdrops","Backdrops","panorama"],["speakers","Speakers","speaker"],["lights","Lights","light_mode"],["photo_booth_props","Photo booth props","photo_camera"]].map(([key,label,icon]) => `<div class="custom-builder-check-item" data-cpb-card><label for="cpb-rental-${key}"><input type="checkbox" id="cpb-rental-${key}" data-cpb-requirement data-key="${key}" data-kind="rental" value="${label}"><span class="material-symbols-rounded">${icon}</span><span class="customer-ai-option-label">${label}</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for ${label}" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label><label>Qty<input type="number" data-cpb-quantity aria-label="Quantity for ${label}" min="1" max="10000" step="1" inputmode="numeric" value="1" disabled tabindex="-1"></label><small class="cpb-inline-error" data-cpb-quantity-error role="alert" hidden></small></div></div>`).join("")}
        </div>
      </div>

      <div class="customer-ai-guided-section" data-cpb-group="shop_item">
        <div class="customer-ai-section-heading"><span>5</span><div><h3>Shop Items</h3><p>Choose products to purchase for the event. <strong data-cpb-selected-count>0 selected</strong></p></div></div>
        <div class="custom-builder-check-grid">
          ${[{key:"balloons",label:"Balloons",icon:"celebration",usesQuantity:true},{key:"decorations",label:"Decorations",icon:"local_florist",usesQuantity:false},{key:"souvenirs",label:"Souvenirs",icon:"redeem",usesQuantity:true},{key:"party_favors",label:"Party favors",icon:"featured_seasonal_and_gifts",usesQuantity:true},{key:"invitations",label:"Invitations",icon:"mail",usesQuantity:true},{key:"tableware",label:"Tableware",icon:"flatware",usesQuantity:true},{key:"personalized_items",label:"Personalized items",icon:"edit",usesQuantity:true}].map(({key,label,icon,usesQuantity}) => `<div class="custom-builder-check-item" data-cpb-card><label for="cpb-shop-${key}"><input type="checkbox" id="cpb-shop-${key}" data-cpb-requirement data-key="${key}" data-kind="shop_item" value="${label}"><span class="material-symbols-rounded">${icon}</span><span class="customer-ai-option-label">${label}</span></label><div class="cpb-requirement-controls"><label>Priority<select data-cpb-priority aria-label="Priority for ${label}" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></label>${usesQuantity ? `<label>Qty<input type="number" data-cpb-quantity aria-label="Quantity for ${label}" min="1" max="10000" step="1" inputmode="numeric" value="1" disabled tabindex="-1"></label><small class="cpb-inline-error" data-cpb-quantity-error role="alert" hidden></small>` : ""}</div></div>`).join("")}
        </div>
        <div class="cpb-planning-preference"><label><input type="checkbox" id="cpb-prefer-included" data-cpb-requirement data-key="prefer_included_options" data-kind="preference" value="Prefer included options when available"><span>Prefer included options when available</span></label><select data-cpb-priority aria-label="Priority for included-options preference" disabled tabindex="-1"><option value="must_have">Essential</option><option value="preferred" selected>Important</option><option value="optional">Nice to have</option></select></div>
      </div>

      <div class="customer-ai-action-region">
        <div><strong>Build Your Package</strong><p>Get one practical package with current quantities, pricing, and clear budget adjustments.</p></div>
        <div class="custom-builder-actions">
          <button class="btn btn-primary" id="cpb-generate-btn" type="button" data-csp-click="buildCustomPackageFromAI"><span class="material-symbols-rounded">auto_awesome</span>Build My Package</button>
          <button class="btn btn-outline" type="button" data-csp-click="clearCustomPackageBuilder">Clear</button>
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


function getTodayLocalDateString() {
  if (window.BusinessAvailability?.timing()) return window.BusinessAvailability.timing().today;
  return globalThis
    .PartyShopBusinessTime
    ?.dateKey?.(new Date()) ||
    "";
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

  if (typeof syncCheckoutDerivedEventEnd === "function") {
    syncCheckoutDerivedEventEnd();
  }

  if (typeof refreshCheckoutDateControl === "function") {
    refreshCheckoutDateControl(startInput);
    refreshCheckoutDateControl(endInput);
  }

  checkCustomerCheckoutAvailability();
}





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
  const titles = {
  success: "Success",
  error: "Error",
  warning: "Please check",
  info: "Notice"
  };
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
    progress.classList.add("is-paused");
  };
  const resume = () => {
    if (dismissed || timer) return;
    startedAt = Date.now();
    progress.classList.remove("is-paused");
    timer = setTimeout(dismiss, remaining);
  };
  close.addEventListener("click", dismiss);
  el.addEventListener("mouseenter", pause);
  el.addEventListener("mouseleave", resume);
  el.addEventListener("focusin", pause);
  el.addEventListener("focusout", event => { if (!el.contains(event.relatedTarget)) resume(); });
  resume();
}
function showFieldError(id,msg){
  const el=document.getElementById(id);
  if(!el){showToast('error',msg);return;}
  el.classList.add('field-attention');
  showToast('error',msg);el.focus();
  setTimeout(()=>el.classList.remove('field-attention'),2000);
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

  if (event.target.closest(".js-clear-customization-reference")) {
    clearCustomizationDraftReference();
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

  if (getLoggedInCustomer()) {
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
    void continueCheckoutWizard();
    return;
  }

  if (event.target.closest(".js-checkout-back")) {
    goToCheckoutWizardStep(checkoutWizardState.currentStep - 1);
    return;
  }

  if (event.target.closest(".js-checkout-edit-profile")) {
    custNav("profile");
    return;
  }

  if (event.target.closest(".js-change-shop-fulfillment")) {
    setCombinedShopFulfillmentLinked(false);
    document.getElementById("sale-independent-fulfillment")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }

  if (event.target.closest(".js-use-event-date")) {
    useEventDateForShopFulfillment();
    return;
  }

  const checkoutDateTrigger = event.target.closest(".js-checkout-date-trigger");
  if (checkoutDateTrigger) {
    openCheckoutDatePopover(checkoutDateTrigger.dataset.dateInput || "");
    return;
  }

  if (event.target.closest(".js-checkout-calendar-prev")) { changeCheckoutDatePopoverMonth(-1); return; }
  if (event.target.closest(".js-checkout-calendar-next")) { changeCheckoutDatePopoverMonth(1); return; }
  if (event.target.closest(".js-checkout-calendar-today")) {
    selectCheckoutDatePopoverValue(typeof getTodayLocalDateString === "function" ? getTodayLocalDateString() : "");
    return;
  }
  if (event.target.closest(".js-checkout-calendar-clear")) { selectCheckoutDatePopoverValue(""); return; }
  const checkoutCalendarDay = event.target.closest(".checkout-calendar-day[data-date-value]");
  if (checkoutCalendarDay) { selectCheckoutDatePopoverValue(checkoutCalendarDay.dataset.dateValue || ""); return; }
  if (event.target.id === "checkout-date-popover-layer") { closeCheckoutDatePopover(); return; }

  const customerTimeTrigger = event.target.closest(".js-customer-time-trigger");
  if (customerTimeTrigger) { openCustomerTimePopover(customerTimeTrigger); return; }
  const customerTimeOption = event.target.closest(".customer-time-option[data-time-value]");
  if (customerTimeOption) { selectCustomerTimeValue(customerTimeOption.dataset.timeValue || ""); return; }
  if (event.target.id === "customer-time-popover-layer") { closeCustomerTimePopover(); return; }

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

  const packageCustomizationEdit = event.target.closest(".js-edit-package-customization");
  if (packageCustomizationEdit) {
    const key = packageCustomizationEdit.dataset.packageCustomizationKey || "";
    const section = document.querySelector(`[data-package-customization="${CSS.escape(key)}"]`);
    section?.scrollIntoView({ behavior: "smooth", block: "center" });
    section?.querySelector("[data-package-customization-message]")?.focus({ preventScroll: true });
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

document.addEventListener("keydown", event => {
  const calendarLayer = document.getElementById("checkout-date-popover-layer");
  const timeLayer = document.getElementById("customer-time-popover-layer");
  if (event.key === "Escape" && calendarLayer) {
    closeCheckoutDatePopover();
    return;
  }
  if (event.key === "Escape" && timeLayer) { closeCustomerTimePopover(); return; }
  const activeDay = event.target.closest?.(".checkout-calendar-day");
  const dayOffset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
  if (calendarLayer && activeDay && dayOffset) {
    const days = Array.from(calendarLayer.querySelectorAll(".checkout-calendar-day"));
    let nextIndex = days.indexOf(activeDay) + dayOffset;
    while (days[nextIndex]?.disabled) nextIndex += Math.sign(dayOffset);
    const next = days[nextIndex];
    if (next) { event.preventDefault(); next.focus(); }
  }
  const activeTime = event.target.closest?.(".customer-time-option");
  if (timeLayer && activeTime && ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
    const options = Array.from(timeLayer.querySelectorAll(".customer-time-option"));
    const index = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : options.indexOf(activeTime) + (event.key === "ArrowUp" ? -1 : 1);
    const next = options[index]; if (next) { event.preventDefault(); next.focus(); next.scrollIntoView({ block: "nearest" }); }
  }
});

const CHECKOUT_ATTEMPT_FIELD_SELECTOR = [
  "#cco-date",
  "#cco-end-date",
  "#cco-start-time",
  "#cco-start-time-slot",
  "#cco-start-time-custom",
  "#cco-end-time",
  "#cco-end-time-slot",
  "#cco-end-time-custom",
  "input[name='rental-return-method']",
  "#cco-event-type",
  "#cco-venue-name",
  "#cco-venue-house-unit",
  "#cco-venue-street",
  "#cco-venue-province",
  "#cco-venue-province-code",
  "#cco-venue-city",
  "#cco-venue-city-code",
  "#cco-venue-barangay",
  "#cco-venue-barangay-code",
  "#cco-catering-guests-group",
  "#cco-notes",
  "#sale-fulfillment",
  "#sale-pickup-date",
  "#sale-pickup-time",
  "#sale-pickup-time-slot",
  "#sale-pickup-time-custom",
  "#sale-link-event-fulfillment",
  'input[name="sale-fulfillment-method"]',
  "#sale-contact-phone",
  "#cco-phone",
  "#cco-alternate-contact-phone",
  "#sale-address",
  "#sale-notes",
  "#cco-agree-terms",
  'input[name="checkout-booking-payment-plan"]',
  "#checkout-package-config input",
  "#checkout-package-config select",
  "#checkout-package-config textarea"
].join(", ");

document.addEventListener("input", (event) => {
  if (event.target?.id === "custom-chat-input") {
    setCustomerCustomRequestMessageError("");
  }

  const packageCustomization = event.target.closest("[data-package-customization]");
  if (packageCustomization && event.target.matches("[data-package-customization-message]")) {
    const key = packageCustomization.dataset.packageCustomization || "";
    const previous = getPackageCustomizationDrafts()[key] || {};
    savePackageCustomizationDraft(key, {
      message: event.target.value,
      reference_name: customizationReferenceFiles.get(key)?.name || previous.reference_name || ""
    });
  }

  const productQtyInput = event.target.closest(
    ".js-product-detail-qty-input"
  );

  if (productQtyInput) {
    const item = productDetailState.item;
    const variant = getSelectedProductVariant();

    if (!item) return;

    const stock = getProductDetailStock(
      item,
      variant
    );

    productDetailState.qty =
      normalizeProductDetailQty(
        productQtyInput.value,
        stock
      );

    return;
  }

  if (event.target.closest(".party-checkout-page")) {
    captureCheckoutEventTimeInput(event.target);
    captureCheckoutVenueInput(event.target);
    captureCheckoutShopFulfillmentInput(event.target);
    clearCheckoutFieldError(event.target);

    if (event.target.id === "cco-event-type") {
      checkoutWizardState.eventType =
        event.target.value;
    }

    if (
      event.target.matches(
        CHECKOUT_ATTEMPT_FIELD_SELECTOR
      )
    ) {
      markCheckoutAttemptForReview();
    }

    syncCustomerCheckoutPaymentState();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("#cco-date, #cco-end-date, #cco-start-time, #cco-start-time-slot, #cco-start-time-custom, #cco-end-time, #cco-end-time-slot, #cco-end-time-custom, [id^='cco-venue-']")) {
    captureCheckoutEventTimeInput(event.target);
    captureCheckoutVenueInput(event.target);
    captureCheckoutShopFulfillmentInput(event.target);
  }

  if (event.target.id === "cco-end-date" && isRentalOnlyCart()) {
    const startDate = document.getElementById("cco-date")?.value || "";
    const endDate = event.target.value || "";
    const startTime = document.getElementById("cco-start-time")?.value || "";
    const endTime = document.getElementById("cco-end-time")?.value || "";
    if (startDate && endDate > startDate && startTime && !endTime) {
      setCheckoutEventTimeControlValue("cco-end-time", startTime);
    }
  }

  if (event.target.matches('input[name="checkout-booking-payment-plan"]')) {
    setSelectedBookingPaymentPlan(event.target.value);
    syncCustomerCheckoutPaymentState();
    return;
  }

  if (event.target.matches('input[name="sale-fulfillment-method"]')) {
    const state = getCheckoutShopFulfillmentState();
    state.method = event.target.value === "delivery" ? "delivery" : "pickup";
    state.addressTouched = false;
    updateSaleFulfillmentFields();
  }

  if (event.target.id === "sale-link-event-fulfillment") {
    setCombinedShopFulfillmentLinked(event.target.checked);
  }

  if (event.target.matches("#sale-pickup-date, #sale-pickup-time-slot, #sale-pickup-time-custom, #sale-contact-phone, #sale-address, #sale-notes")) {
    captureCheckoutShopFulfillmentInput(event.target);
  }

  if (event.target.closest("#sale-fulfillment")) {
    updateSaleFulfillmentFields();
  }

  if (event.target.matches(CHECKOUT_ATTEMPT_FIELD_SELECTOR)) {
    if (event.target.id === "cco-event-type") checkoutWizardState.eventType = event.target.value;
    markCheckoutAttemptForReview();
    clearCheckoutFieldError(event.target);
    if (event.target.matches('input[name="rental-return-method"]')) {
      clearCheckoutFieldError(document.getElementById("rental-return-options"));
    }
    syncCustomerCheckoutPaymentState();
  }

  if (event.target.closest("#checkout-package-config [data-addon-price]")) {
    updateCustomerCheckoutSummaryTotals();
  }
});

document.addEventListener("change", async (event) => {
  if (event.target.matches("[data-package-customization-reference]")) {
    const section = event.target.closest("[data-package-customization]");
    const key = section?.dataset.packageCustomization || "";
    const file = event.target.files?.[0] || null;
    const error = hostReferenceFileError(file);
    if (error) {
      event.target.value = "";
      showToast("error", error);
      return;
    }
    if (file) customizationReferenceFiles.set(key, file);
    const previous = getPackageCustomizationDrafts()[key] || {};
    savePackageCustomizationDraft(key, {
      message: section?.querySelector("[data-package-customization-message]")?.value || previous.message || "",
      reference_name: file?.name || previous.reference_name || ""
    });
    const label = section?.querySelector("[data-package-customization-file-name]");
    if (label) label.textContent = file?.name || "";
    markCheckoutAttemptForReview();
    renderCheckoutFinalReview();
    return;
  }

  if (event.target.id === "custom-item-image") {
    const file = event.target.files?.[0] || null;
    const error = hostReferenceFileError(file);
    if (error) {
      event.target.value = "";
      showToast("error", error);
      return;
    }
    productDetailState.customizationReferenceCleared = false;
    const reference = document.querySelector("[data-customization-reference]");
    if (reference && file) {
      reference.hidden = false;
      const name = reference.querySelector("span:not(.material-symbols-rounded)");
      if (name) name.textContent = file.name;
    }
    return;
  }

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


document.addEventListener('keypress',function(e){
  if(['mb-amt','mi-qty','mi-price','mpkg-price','rs-amt'].includes(e.target.id)&&!/[\d.]/.test(e.key))e.preventDefault();
  if(['mc-phone','cs-phone'].includes(e.target.id)&&!/[\d+\-\s]/.test(e.key))e.preventDefault();
});


function getCustomAlertType(title = "") {
  const value = String(title || "").toLowerCase();

  if (value.includes("success")) return "success";
  if (value.includes("error") || value.includes("failed")) return "error";
  if (value.includes("warning") || value.includes("cancel")) return "warning";
  return "info";
}

let customAlertAfterClose = null;

function showCustomAlert(message, title = "Notice", allowHtml = false, extraClass = "", onClose = null) {
  const alertEl = document.getElementById("custom-alert");
  const titleEl = document.getElementById("custom-alert-title");
  const msgEl = document.getElementById("custom-alert-message");
  const actionsEl = document.getElementById("custom-alert-actions");
  const okBtn = document.getElementById("custom-alert-ok-btn");
  const iconEl = document.getElementById("custom-alert-icon");

  if (!alertEl || !titleEl || !msgEl) return;
  customAlertAfterClose = typeof onClose === "function" ? onClose : null;

  alertEl.classList.remove(
    "customer-receipt-alert",
    "sales-receipt-alert",
    "customer-booking-detail-alert",
    "customer-cancel-alert"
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

  const isCancelBookingPrompt = allowHtml && (
    title === "Request Booking Cancellation"
    || title === "Cancel Booking"
    || extraClass === "customer-cancel-alert"
  );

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

  const cancelReasonField = isCancelBookingPrompt ? msgEl.querySelector("#cancel-booking-reason") : null;
  const documentScroll = msgEl.querySelector(".customer-document-modal__scroll");
  activateCustomerDialog(
    alertEl,
    cancelReasonField || documentScroll || okBtn || document.getElementById("custom-alert-close-btn")
  );
  syncTransactionalChatbotVisibility();
}

function closeCustomAlert() {
  const alertEl = document.getElementById("custom-alert");
  const actionsEl = document.getElementById("custom-alert-actions");

  if (!alertEl) return;

  deactivateCustomerDialog(alertEl);
  alertEl.classList.remove("customer-receipt-alert", "sales-receipt-alert", "customer-booking-detail-alert", "customer-cancel-alert");

  if (actionsEl) {
    actionsEl.classList.remove("is-hidden");
  }

  delete alertEl.dataset.alertType;
  syncTransactionalChatbotVisibility();
  const afterClose = customAlertAfterClose;
  customAlertAfterClose = null;
  if (afterClose) requestAnimationFrame(afterClose);
}

document.addEventListener("keydown", event => {
  const imageViewer = document.getElementById("service-image-viewer");
  const productDetailModal = document.getElementById("product-detail-modal");
  const alertEl = document.getElementById("custom-alert");
  const confirmEl = document.getElementById("confirm-modal");
  const cartEl = document.getElementById("cart-sidebar");
  const packageDetailModal = document.getElementById("customer-package-detail-modal");
  const customerMediaLightbox = document.getElementById("customer-media-lightbox");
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
  if (modal === customerMediaLightbox && event.key === "ArrowLeft") { event.preventDefault(); stepCustomerMediaPhoto(-1); return; }
  if (modal === customerMediaLightbox && event.key === "ArrowRight") { event.preventDefault(); stepCustomerMediaPhoto(1); return; }
  if (modal === productDetailModal && productDetailState.serviceStage === "overview" && event.key === "ArrowLeft") { event.preventDefault(); moveProductDetailGallery(-1); return; }
  if (modal === productDetailModal && productDetailState.serviceStage === "overview" && event.key === "ArrowRight") { event.preventDefault(); moveProductDetailGallery(1); return; }
  if (event.key === "Escape") {
    event.preventDefault();
    if (modal === imageViewer) closeServiceImageViewer();
    else if (modal === productDetailModal) closeProductDetailModal();
    else if (modal === packageDetailModal) closeCustomerPackageDetail();
    else if (modal === customerMediaLightbox) closeCustomerMediaLightbox();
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

let customMessageState = {
  customer: [],
  activeRequest: null,
  activeRole: "customer"
};

let customerCustomRequestTargetId = 0;
let customRequestMessageSendPromise = null;
let customerCustomRequestPreviewUrl = "";
let customerCustomRequestLastFetchSucceeded = false;

const CUSTOMER_CUSTOM_REQUEST_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif";

function resetCustomerCustomRequestState() {
  cleanupCustomerCustomRequestAttachment();
  customMessageState = {
    customer: [],
    activeRequest: null,
    activeRole: "customer"
  };
  customerCustomRequestTargetId = 0;
  customerCustomRequestLastFetchSucceeded = false;
  updateCustomerMessageBadge([]);
}

function getRequestStatusClass(status = "") {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved") return "approved";
  if (s === "declined") return "declined";
  if (s === "reviewed") return "reviewed";
  return "pending";
}

function parseCustomRequestDate(value) {
  return PartyShopBusinessTime.parseInstant(value);
}

function customRequestDateKey(value) {
  return PartyShopBusinessTime.dateKey(value);
}

function formatCustomRequestShortTime(value) {
  return PartyShopBusinessTime.formatShortTime(value);
}

function formatCustomRequestDateSeparator(value) {
  return PartyShopBusinessTime.formatDateSeparator(value);
}

function safeCustomerUploadUrl(value) {
  try {
    const url = new URL(String(value || ""), window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/uploads/")) return "";
    return `${url.pathname}${url.search}`;
  } catch (error) {
    return "";
  }
}

function customerPartyShopSenderLabel(value) {
  const name = String(value || "").trim();
  const unusable = !name || name.includes("@") || /^(admin(istrator)?( user)?|owner|staff|system administrator|user|partyshop team)$/i.test(name);
  return unusable ? "PartyShop Team" : `${name} — PartyShop Team`;
}

function cleanupCustomerCustomRequestAttachment() {
  if (customerCustomRequestPreviewUrl) URL.revokeObjectURL(customerCustomRequestPreviewUrl);
  customerCustomRequestPreviewUrl = "";
  const input = document.getElementById("custom-chat-image");
  if (input) input.value = "";
  const preview = document.getElementById("customer-custom-request-attachment-preview");
  if (preview) {
    preview.hidden = true;
    preview.innerHTML = "";
  }
}

function previewCustomerCustomRequestAttachment(input) {
  const file = input?.files?.[0];
  if (customerCustomRequestPreviewUrl) URL.revokeObjectURL(customerCustomRequestPreviewUrl);
  customerCustomRequestPreviewUrl = "";
  if (!file) {
    const emptyPreview = document.getElementById("customer-custom-request-attachment-preview");
    if (emptyPreview) {
      emptyPreview.hidden = true;
      emptyPreview.innerHTML = "";
    }
    return;
  }
  customerCustomRequestPreviewUrl = URL.createObjectURL(file);
  const preview = document.getElementById("customer-custom-request-attachment-preview");
  if (!preview) return;
  preview.hidden = false;
  preview.innerHTML = `<img src="${escHtml(customerCustomRequestPreviewUrl)}" alt="Selected image preview"><span><strong>${escHtml(file.name || "Selected image")}</strong><small>Ready to send</small></span><button type="button" class="customer-custom-request-preview-remove" data-csp-click="removeCustomerCustomRequestAttachment" aria-label="Remove selected image"><span class="material-symbols-rounded">close</span></button>`;
}

function removeCustomerCustomRequestAttachment() {
  cleanupCustomerCustomRequestAttachment();
}

function customerCustomRequestCode(request = {}) {
  return `CR-${Number(request.id || 0)}`;
}

function custRequests() {
  cleanupCustomerCustomRequestAttachment();
  return `
    <div class="customer-custom-requests-page" id="customer-custom-requests-page">
      <div class="page-header customer-custom-requests-header">
        <h1>My Custom Requests</h1>
        <p>Review request details and continue your conversation with the PartyShop team.</p>
      </div>
      <div class="customer-custom-requests-layout">
        <section class="customer-custom-request-list-card">
          <div class="customer-section-heading"><div><h3>Requests</h3><p>Your latest activity appears first.</p></div></div>
          <div id="customer-custom-request-list"><div class="custom-message-note">Loading requests...</div></div>
        </section>
        <section class="customer-custom-request-workspace" id="customer-custom-request-workspace">
          <div class="customer-custom-request-placeholder"><span class="material-symbols-rounded">forum</span><strong>Select a Custom Request</strong><p>Open a request to review details and messages.</p></div>
        </section>
      </div>
    </div>`;
}

function renderCustomerCustomRequestList() {
  const list = document.getElementById("customer-custom-request-list");
  if (!list) return;
  const requests = customMessageState.customer || [];
  if (!requests.length) {
    list.innerHTML = `<div class="customer-custom-request-placeholder"><span class="material-symbols-rounded">inbox</span><strong>No Custom Requests yet</strong><p>Requests you send from the catalog will appear here.</p></div>`;
    return;
  }
  list.innerHTML = requests.map(request => {
    const id = Number(request.id || 0);
    const active = id === Number(customerCustomRequestTargetId || 0);
    return `<button type="button" class="customer-custom-request-list-item${active ? " is-active" : ""}" data-csp-click="openCustomRequestPanel" data-csp-arg-0="${id}" data-csp-arg-0-kind="number">
      <span><strong>${escHtml(customerCustomRequestCode(request))}</strong><small>${escHtml(formatCustomRequestShortTime(request.last_message_at || request.created_at))}</small></span>
      <b>${escHtml(request.item_name || request.request_type || "Custom Request")}</b>
      <span><small>${escHtml(request.last_message || request.message || (request.reference_image ? "Sent an image" : "Open request"))}</small><em class="request-status request-status-${getRequestStatusClass(request.status)}">${escHtml(String(request.status || "pending").toLowerCase() === "reviewed" ? "In Review" : request.status || "pending")}</em></span>
    </button>`;
  }).join("");
}

function customerCustomRequestDetailItems(request = {}) {
  return [
    ["Request ID", customerCustomRequestCode(request)],
    ["Requested Item / Service", request.item_name],
    ["Description", request.message],
    ["Request Type", request.request_type],
    ["Event Type", request.event_type],
    ["Event Date", request.event_date ? formatCustomerDate(request.event_date, { month: "long", day: "numeric", year: "numeric" }) : ""],
    ["Status", String(request.status || "pending").toLowerCase() === "reviewed" ? "In Review" : request.status || "Pending"],
    ["Staff Reply", request.staff_reply],
    ["Created", request.created_at ? `${PartyShopBusinessTime.formatDate(request.created_at)} ${formatCustomRequestShortTime(request.created_at)}` : ""]
  ].filter(([, value]) => String(value || "").trim());
}

function renderCustomerCustomRequestWorkspace(request = {}) {
  const workspace = document.getElementById("customer-custom-request-workspace");
  if (!workspace) return;
  const details = customerCustomRequestDetailItems(request);
  const item = request.item_name || request.request_type || request.event_type || "Custom Request";
  const referenceImage = safeCustomerUploadUrl(request.reference_image);
  workspace.innerHTML = `
    <header class="customer-custom-request-workspace__header">
      <div class="customer-custom-request-identity"><h2>PartyShop Team</h2><p>${escHtml(item)} · Custom Request ${escHtml(customerCustomRequestCode(request))}</p></div>
      <div class="customer-custom-request-header-actions"><span class="request-status request-status-${getRequestStatusClass(request.status)}">${escHtml(String(request.status || "pending").toLowerCase() === "reviewed" ? "In Review" : request.status || "pending")}</span><button type="button" class="customer-custom-request-info-button" data-csp-click="openCustomerCustomRequestInfo" aria-controls="customer-custom-request-info" aria-expanded="false" aria-label="View request details"><span class="material-symbols-rounded">info</span></button></div>
    </header>
    <section class="customer-custom-request-section customer-custom-request-conversation">
      <div class="custom-message-body" id="custom-message-body"><div class="custom-message-note">Loading conversation...</div></div>
      <div id="customer-custom-request-attachment-preview" class="customer-custom-request-attachment-preview" hidden></div>
      <div class="custom-message-actions customer-custom-request-composer">
        <label class="chat-image-btn" title="Attach image">
          <span class="material-symbols-rounded">image</span>
          <span class="sr-only">Attach image</span>

          <input
            type="file"
            id="custom-chat-image"
            accept="${CUSTOMER_CUSTOM_REQUEST_IMAGE_ACCEPT}"
            data-csp-change="previewCustomerCustomRequestAttachment"
            data-csp-arg-0=""
            data-csp-arg-0-kind="element"
            hidden
          >
        </label>

        <textarea
          id="custom-chat-input"
          class="form-input"
          rows="1"
          maxlength="2000"
          placeholder="Message PartyShop..."
          aria-label="Message PartyShop"
        ></textarea>

        <button
          type="button"
          class="custom-send-btn"
          id="customer-custom-request-send"
          data-csp-click="sendCustomChatMessage"
          aria-label="Send message"
        >
          <span class="material-symbols-rounded">send</span>
        </button>

        <div
          id="customer-custom-request-message-error"
          class="custom-request-message-error"
          role="alert"
          aria-live="assertive"
          hidden
        ></div>
      </div>
    </section>
    <aside class="customer-custom-request-info" id="customer-custom-request-info" aria-hidden="true" aria-label="Request information"><div class="customer-custom-request-info__head"><div><span>Request Information</span><h3>${escHtml(customerCustomRequestCode(request))}</h3></div><button type="button" data-csp-click="closeCustomerCustomRequestInfo" aria-label="Close request information"><span class="material-symbols-rounded">close</span></button></div><div class="customer-custom-request-info__body">${details.map(([label, value]) => `<div><small>${escHtml(label)}</small><strong>${escHtml(value)}</strong></div>`).join("")}${referenceImage ? `<section><small>Reference Image</small><button type="button" class="customer-custom-request-info-image" data-csp-click="openReferenceImageViewer" data-csp-arg-0="${escHtml(referenceImage)}" data-csp-arg-0-kind="string"><img src="${escHtml(referenceImage)}" alt="Request reference image" loading="lazy"></button></section>` : ""}</div></aside>`;
}

function setCustomerCustomRequestInfo(open) {
  const drawer = document.getElementById("customer-custom-request-info");
  const trigger = document.querySelector(".customer-custom-request-info-button");
  if (!drawer) return;
  drawer.classList.toggle("is-open", open);
  drawer.setAttribute("aria-hidden", String(!open));
  trigger?.setAttribute("aria-expanded", String(open));
  if (open) drawer.querySelector("button")?.focus();
  else trigger?.focus();
}

function openCustomerCustomRequestInfo() {
  setCustomerCustomRequestInfo(true);
}

function closeCustomerCustomRequestInfo() {
  setCustomerCustomRequestInfo(false);
}

async function loadCustomerRequestsPage() {
  await fetchCustomRequests();
  renderCustomerCustomRequestList();
  updateCustomerMessageBadge();
  if (customerCustomRequestLastFetchSucceeded) {
    globalThis.CustomerRealtimeInvalidation?.clear("requests");
  }
  if (customerCustomRequestTargetId) {
    await openCustomRequestPanel(customerCustomRequestTargetId);
  }
}

async function fetchCustomRequests() {
  try {
    customerCustomRequestLastFetchSucceeded = false;
    if (!getLoggedInCustomer()) return [];

    const res = await fetch("/api/custom-item-requests/mine", {
      credentials: "same-origin"
    });
    const data = await res.json();

    if (!res.ok) {
      if (handleCustomerUnauthorizedResponse(res)) return [];
      console.error("Custom request fetch failed:", data);
      return customMessageState.customer || [];
    }

    customMessageState.customer =
      Array.isArray(data) ? data : [];
    customerCustomRequestLastFetchSucceeded = true;

    return customMessageState.customer;
  } catch (error) {
    customerCustomRequestLastFetchSucceeded = false;
    console.error("Custom request fetch error:", error);
    return customMessageState.customer || [];
  }
}

async function updateMessageBadges() {
  if (!getLoggedInCustomer()) return;

  const requests = await fetchCustomRequests();

  updateCustomerMessageBadge(requests);
}

function updateCustomerMessageBadge(requests = customMessageState.customer || []) {
  const count = requests.filter(req =>
    Number(req.is_customer_unread || 0) === 1
  ).length;

  const badge = document.getElementById("message-badge-c");

  if (badge) {
    badge.textContent = count ? String(count) : "";
    badge.hidden = !count;
  }
}

async function renderMessageDropdown() {
  const el = document.getElementById("message-c");
  if (!el) return;

  const requests = await fetchCustomRequests();
  updateCustomerMessageBadge(requests);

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
    </div>

    <div class="message-drop-list customer-inner-scroll">
      ${requests.map(req => {
        const hasNew = Number(req.is_customer_unread || 0) === 1;

        return `
          <button
            type="button"
            class="message-drop-item ${hasNew ? "has-new" : ""}"
            data-csp-click="openCustomRequestPanel" data-csp-arg-0="${Number(req.id)}" data-csp-arg-0-kind="string">

            <div class="message-drop-top">
              <strong>${escHtml(req.item_name || "Custom Request")}</strong>
              ${hasNew ? `<span class="message-unread-dot"></span>` : ""}
            </div>

            <div class="message-drop-sub">
              Staff conversation
            </div>

            <p>${escHtml(
              req.last_message ||
              req.message ||
              "Open conversation"
            )}</p>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

async function toggleMessageDrop(key) {
  if (key !== "c") return;

  const el = document.getElementById("message-c");
  if (!el) return;

  const shouldOpen = !el.classList.contains("open");

  closeAllDrops();
  if (!shouldOpen) return;

  if (chatOpen) minimizeChatbot();

  if (
    document
      .getElementById("cart-sidebar")
      ?.classList.contains("open")
  ) {
    closeCartPanel();
  }

  const requestSequence = topbarPopoverSequence;

  await renderMessageDropdown();

  if (requestSequence === topbarPopoverSequence) {
    setTopbarPopoverState(el, true);
  }
}

function openReferenceImageViewer(imageUrl) {
  const safeImageUrl = safeCustomerUploadUrl(imageUrl);
  if (!safeImageUrl) {
    showToast("error", "This image is unavailable.");
    return;
  }

  document.getElementById("reference-image-viewer")?.remove();

  const viewer = document.createElement("div");
  viewer.id = "reference-image-viewer";
  viewer.className = "reference-image-viewer";
  viewer.setAttribute("role", "dialog");
  viewer.setAttribute("aria-modal", "true");
  viewer.setAttribute("aria-label", "Image attachment preview");

  viewer.innerHTML = `
    <div class="reference-image-box">
      <div class="reference-image-top">
        <strong>Reference Image</strong>

        <div class="reference-image-actions">
          <a href="${escHtml(safeImageUrl)}" download class="btn btn-outline btn-sm">
            Download
          </a>

          <button type="button" class="btn btn-ghost btn-sm" data-csp-click="closeReferenceImageViewer">
            <span class="material-symbols-rounded">close</span>
          </button>
        </div>
      </div>

      <img src="${escHtml(safeImageUrl)}" alt="Custom request image attachment">
    </div>
  `;

  document.body.appendChild(viewer);
  viewer.querySelector("button")?.focus();
}

function closeReferenceImageViewer() {
  document.getElementById("reference-image-viewer")?.remove();
}

document.addEventListener("keydown", (event) => {
  if (
    event.target?.id === "custom-chat-input" &&
    PartyShopMessageComposer.shouldSendOnEnter(event)
  ) {
    event.preventDefault();
    void sendCustomChatMessage();
    return;
  }
  if (event.key !== "Escape") return;
  if (document.getElementById("reference-image-viewer")) {
    event.preventDefault();
    closeReferenceImageViewer();
  } else if (document.getElementById("customer-custom-request-info")?.classList.contains("is-open")) {
    event.preventDefault();
    closeCustomerCustomRequestInfo();
  }
});

async function openCustomRequestPanel(requestId) {
  const numericId = Number(requestId || 0);
  if (!numericId) return;
  cleanupCustomerCustomRequestAttachment();
  customerCustomRequestTargetId = numericId;
  closeAllDrops();
  if (!document.getElementById("customer-custom-requests-page")) {
    custNav("requests");
    return;
  }
  let req = (customMessageState.customer || []).find(request => Number(request.id) === numericId);
  if (!req) {
    await fetchCustomRequests();
    req = (customMessageState.customer || []).find(request => Number(request.id) === numericId);
  }
  if (!req) {
    showToast("error", "Custom Request not found or unavailable.");
    return;
  }
  customMessageState.activeRequest = req;
  customMessageState.activeRole = "customer";
  const markedViewed = await markCustomerCustomRequestViewed(req.id);
  if (markedViewed) req.is_customer_unread = 0;
  renderCustomerCustomRequestList();
  updateCustomerMessageBadge();
  renderCustomerCustomRequestWorkspace(req);
  await loadCustomChatMessages();
}

async function markCustomerCustomRequestViewed(requestId) {
  try {
    const response = await fetch(
      `/api/custom-item-requests/${encodeURIComponent(requestId)}/viewed`,
      {
        method: "PATCH",
        credentials: "same-origin"
      }
    );

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return false;
      console.error("Custom Request could not be marked as viewed.");
      return false;
    }

    return true;
  } catch (error) {
    console.error("Custom Request viewed update failed:", error);
    return false;
  }
}

function closeCustomRequestPanel() {
  cleanupCustomerCustomRequestAttachment();
  customerCustomRequestTargetId = 0;
  customMessageState.activeRequest = null;
}

function minimizeCustomRequestPanel() {
  document.getElementById("customer-custom-request-workspace")?.scrollIntoView({ behavior: "smooth" });
}



async function loadCustomChatMessages({ preserveScroll = false } = {}) {
  const req = customMessageState.activeRequest;
  const role = customMessageState.activeRole;
  if (!req) return;

  const body = document.getElementById("custom-message-body");
  if (!body) return;
  const scrollState = preserveScroll
    ? {
        nearBottom:
          body.scrollHeight - body.clientHeight - body.scrollTop <= 96,
        scrollTop: body.scrollTop
      }
    : null;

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

    let previousDateKey = "";
    body.innerHTML = messages.map(msg => {
      const mine = String(msg.sender_role || "").toLowerCase() === "customer";
      const senderLabel = mine ? "" : customerPartyShopSenderLabel(msg.sender_name);
      const imageUrl = safeCustomerUploadUrl(msg.image);
      const messageDateKey = customRequestDateKey(msg.created_at);
      const separator = messageDateKey && messageDateKey !== previousDateKey
        ? `<div class="custom-message-date-separator"><span>${escHtml(formatCustomRequestDateSeparator(msg.created_at))}</span></div>`
        : "";
      previousDateKey = messageDateKey || previousDateKey;
      return `${separator}
        <div class="custom-message-row ${mine ? "mine" : "theirs"}">
          <div class="custom-message-bubble ${mine ? "customer" : "staff"}">
            ${senderLabel ? `<strong>${escHtml(senderLabel)}</strong>` : ""}

            ${msg.message ? `<p>${escHtml(msg.message)}</p>` : ""}

            ${
              imageUrl
                ? `
                  <button
                    type="button"
                    class="custom-message-image-link"
                    data-csp-click="openReferenceImageViewer" data-csp-arg-0="${escHtml(imageUrl)}" data-csp-arg-0-kind="string">
                    <img src="${escHtml(imageUrl)}" alt="${mine ? "Your image attachment" : "PartyShop image attachment"}" loading="lazy">
                  </button>
                `
                : ""
            }

            <small>${escHtml(formatCustomRequestShortTime(msg.created_at))}</small>
          </div>
        </div>
      `;
    }).join("");

    restoreCustomerCustomRequestHistoryScroll(body, scrollState);
  } catch (error) {
    console.error("Load custom messages error:", error);
    body.innerHTML = `<div class="custom-message-note">Unable to connect to server.</div>`;
  }
}

function scrollCustomerCustomRequestHistoryToBottom(history) {
  if (!history) return;
  const scrollHistory = () => {
    history.scrollTop = history.scrollHeight;
  };
  requestAnimationFrame(scrollHistory);
  history.querySelectorAll("img").forEach((image) => {
    if (!image.complete) image.addEventListener("load", scrollHistory, { once: true });
  });
}

function restoreCustomerCustomRequestHistoryScroll(history, state = null) {
  if (!state || state.nearBottom) {
    scrollCustomerCustomRequestHistoryToBottom(history);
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

function syncCustomerCustomRequestStatus(request = {}) {
  const status = String(request.status || "pending");
  const statusElement = document.querySelector(
    "#customer-custom-request-workspace .customer-custom-request-workspace__header .request-status"
  );
  if (!statusElement) return;
  statusElement.className =
    `request-status request-status-${getRequestStatusClass(status)}`;
  statusElement.textContent =
    status.toLowerCase() === "reviewed" ? "In Review" : status;

  const identity = document.querySelector(
    "#customer-custom-request-workspace .customer-custom-request-identity p"
  );
  if (identity) {
    const item = request.item_name || request.request_type || request.event_type || "Custom Request";
    identity.textContent = `${item} · Custom Request ${customerCustomRequestCode(request)}`;
  }

  const infoBody = document.querySelector(
    "#customer-custom-request-workspace .customer-custom-request-info__body"
  );
  if (infoBody) {
    const details = customerCustomRequestDetailItems(request);
    const referenceImage = safeCustomerUploadUrl(request.reference_image);
    infoBody.innerHTML = `${details.map(([label, value]) =>
      `<div><small>${escHtml(label)}</small><strong>${escHtml(value)}</strong></div>`
    ).join("")}${referenceImage ? `<section><small>Reference Image</small><button type="button" class="customer-custom-request-info-image" data-csp-click="openReferenceImageViewer" data-csp-arg-0="${escHtml(referenceImage)}" data-csp-arg-0-kind="string"><img src="${escHtml(referenceImage)}" alt="Request reference image" loading="lazy"></button></section>` : ""}`;
  }
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const pendingCustomRequestIds = new Set();
  let customRequestResyncRequested = false;

  const scheduleCustomerCustomRequestRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!getLoggedInCustomer() || customerUnauthorizedHandled) return;

        const activeId = Number(customerCustomRequestTargetId || 0);
        const refreshActive = Boolean(
          activeId &&
          (customRequestResyncRequested || pendingCustomRequestIds.has(activeId))
        );
        pendingCustomRequestIds.clear();
        customRequestResyncRequested = false;

        const requests = await fetchCustomRequests();
        const requestsPageActive =
          globalThis.CustomerRealtimeInvalidation?.isPageActive("requests");
        if (requestsPageActive) {
          renderCustomerCustomRequestList();
          if (customerCustomRequestLastFetchSucceeded) {
            globalThis.CustomerRealtimeInvalidation?.clear("requests");
          }
        }
        updateCustomerMessageBadge(requests);

        if (!requestsPageActive || !refreshActive) return;
        const request = requests.find(item => Number(item.id) === activeId);
        if (!request || Number(customerCustomRequestTargetId || 0) !== activeId) return;

        customMessageState.activeRequest = request;
        syncCustomerCustomRequestStatus(request);
        await loadCustomChatMessages({ preserveScroll: true });
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (!type.startsWith("custom_request.")) return;
    const requestId = Number(event.detail?.payload?.requestId || 0);
    if (requestId) pendingCustomRequestIds.add(requestId);
    globalThis.CustomerRealtimeInvalidation?.mark("requests");
    scheduleCustomerCustomRequestRealtimeRefresh();
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    customRequestResyncRequested = true;
    globalThis.CustomerRealtimeInvalidation?.mark("requests");
    scheduleCustomerCustomRequestRealtimeRefresh();
  });
}

function setCustomerCustomRequestMessageError(message = "") {
  const errorBox = document.getElementById(
    "customer-custom-request-message-error"
  );

  if (!errorBox) return;

  const text = String(message || "").trim();

  errorBox.textContent = text;
  errorBox.hidden = !text;
}



async function sendCustomChatMessage() {
  if (customRequestMessageSendPromise) return customRequestMessageSendPromise;

  const req = customMessageState.activeRequest;

  if (!req) return;

  const input =
    document.getElementById("custom-chat-input");

  const imageInput =
    document.getElementById("custom-chat-image");

  const message =
    input?.value.trim() || "";

  const imageFile =
    imageInput?.files?.[0] || null;

  if (!message && !imageFile) {
    setCustomerCustomRequestMessageError(
      "Please type a message or attach an image."
    );

    input?.focus();
    return;
  }

  if (!getLoggedInCustomer()) {
    setCustomerCustomRequestMessageError(
      "Please log in before sending a message."
    );

    return;
  }

  setCustomerCustomRequestMessageError("");

  const formData = new FormData();

  formData.append("message", message);

  if (imageFile) {
    formData.append("image", imageFile);
  }

  const sendButton =
    document.getElementById(
      "customer-custom-request-send"
    );

  if (sendButton) {
    sendButton.disabled = true;
  }

  customRequestMessageSendPromise =
    (async () => {
      let sent = false;

      try {
        const res = await fetch(
          `/api/custom-item-requests/${encodeURIComponent(req.id)}/messages`,
          {
            method: "POST",
            body: formData
          }
        );

        const data =
          await res.json().catch(() => ({}));

        if (!res.ok) {
          if (
            handleCustomerUnauthorizedResponse(res)
          ) {
            return;
          }

          setCustomerCustomRequestMessageError(
            data.message ||
            data.error ||
            "Unable to send message. Please try again."
          );

          return;
        }




        sent = true;

        if (input) {
          input.value = "";
        }

        cleanupCustomerCustomRequestAttachment();

        setCustomerCustomRequestMessageError("");


        try {
          await loadCustomChatMessages();
          await fetchCustomRequests();

          renderCustomerCustomRequestList();
          updateCustomerMessageBadge();
        } catch (refreshError) {
          console.error(
            "Refresh custom chat after send failed:",
            refreshError
          );
        }
      } catch (error) {
        console.error(
          "Send custom chat error:",
          error
        );

        if (!sent) {
          setCustomerCustomRequestMessageError(
            "Unable to send message. Check your connection and try again."
          );
        }
      } finally {
        customRequestMessageSendPromise = null;

        if (
          sendButton &&
          document.contains(sendButton)
        ) {
          sendButton.disabled = false;
        }
      }
    })();

  return customRequestMessageSendPromise;
}

function normalizeTimeValue(value = "") {
  const time = String(value || "").slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "";
}

function makeLocalDateTime(dateValue = "", timeValue = "") {
  const date = dateOnly(dateValue);
  const time = normalizeTimeValue(timeValue);

  if (!date || !time) return null;

  const result =
  new Date(
    `${date}T${time}:00+08:00`
  );
  return Number.isNaN(result.getTime()) ? null : result;
}

function getNextAllowedHourDateTime() {
  const next = new Date();

  next.setUTCMinutes(
    0,
    0,
    0
  );

  next.setUTCHours(
    next.getUTCHours() + 1
  );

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
  const label = document.querySelector(`label[for="${CSS.escape(otherId)}"]`);
  const show = select.value === "Others";

  if (wrap) wrap.classList.toggle("is-hidden", !show);
  label?.classList.toggle("is-required", show);
  if (otherInput) {
    otherInput.setAttribute("aria-required", String(show));
    if (!show) otherInput.value = "";
  }
  syncCustomerRequiredFields(wrap || label?.parentElement || document);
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
      wrap.hidden = false;
    } else {
      img.src = "";
      wrap.hidden = true;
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
    wrap.hidden = true;
    return;
  }

  img.src = URL.createObjectURL(file);
  wrap.hidden = false;

  if (removeCheck) removeCheck.checked = false;
  if (currentWrap) currentWrap.hidden = true;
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
  if (previewWrap) previewWrap.hidden = true;

  if (currentWrap && currentImg && currentImg.src) {
    currentWrap.hidden = false;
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
  root.querySelectorAll("label.is-required, legend.is-required").forEach(label => {
    const field = label.htmlFor
      ? document.getElementById(label.htmlFor)
      : label.parentElement?.querySelector("input, select, textarea");
    if (field && label.tagName === "LABEL") {
      field.required = true;
      field.setAttribute("aria-required", "true");
    }
    if (!label.querySelector(".required-marker")) {
      const markerHtml = `<span class="required-marker" data-auto-required-marker aria-hidden="true">*</span><span class="sr-only" data-auto-required-marker> required</span>`;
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
  root.querySelectorAll("label:not(.is-required) [data-auto-required-marker], legend:not(.is-required) [data-auto-required-marker]").forEach(marker => marker.remove());
}


(function init(){
  DB.init();
  renderHomeProducts();
  initGuestScrollReveal();
  initGuestCategoryCarousel();
  initGuestEventShowcase();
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
