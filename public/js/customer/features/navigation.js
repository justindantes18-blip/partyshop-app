
const CUSTOMER_NAVIGATION = Object.freeze({
  dashboard: { buttonId: 'cnav-dashboard', title: 'Dashboard' },
  packages: { buttonId: 'cnav-packages', title: 'Packages' },
  services: { buttonId: 'cnav-services', title: 'Services' },
  rentals: { buttonId: 'cnav-rentals', title: 'Rentals' },
  products: { buttonId: 'cnav-products', title: 'Shop Items' },
  bookings: { buttonId: 'cnav-bookings', title: 'My Bookings' },
  media: { buttonId: 'cnav-media', title: 'My Photos & Videos' },
  orders: { buttonId: 'cnav-orders', title: 'My Orders' },
  requests: { buttonId: 'cnav-requests', title: 'My Custom Requests' },
  budget: { buttonId: 'cnav-budget', title: 'AI Helper' },
  profile: { buttonId: 'cnav-profile', title: 'My Profile' },
  'account-settings': { buttonId: 'cnav-account-settings', title: 'Account Settings' },
  checkout: { buttonId: '', title: 'Checkout' }
});

function syncCustomerNavigationState(page) {
  const view = document.getElementById('view-customer');
  const navigation = CUSTOMER_NAVIGATION[page] || null;
  view?.classList.toggle('is-home-page', page === 'dashboard');

  view?.querySelectorAll('.customer-side-link').forEach(link => {
    link.classList.remove('active');
    link.removeAttribute('aria-current');
  });

  const activeLink = navigation?.buttonId ? document.getElementById(navigation.buttonId) : null;
  if (activeLink) {
    activeLink.classList.add('active');
    activeLink.setAttribute('aria-current', 'page');
  }

  const topbarTitle = document.getElementById('customer-topbar-title');
  if (topbarTitle) topbarTitle.textContent = navigation?.title || 'Customer Portal';
}

function custNav(page, { syncLocation = true } = {}){
  if (typeof closeCustomerMediaLightbox === "function") {
    closeCustomerMediaLightbox({ returnFocus: false });
  }
  if (syncLocation && typeof syncCustomerMediaLocation === "function") {
    syncCustomerMediaLocation(page);
  }
  if (page !== "dashboard") invalidateCustomerDashboardLoads();
  globalThis.CustomerRealtimeInvalidation?.setCurrentPage(page);
  syncCustomerNavigationState(page);

  const main = document.getElementById('customer-content');
  closeAllDrops();

  const pages = {
    dashboard: custDashboard,
  products: custProducts,
  rentals: custRentals,
  services: custServices,
  packages: custPackages,
  budget: custBudget,
  bookings: custBookings,
  media: custMedia,
  orders: custOrders,
  requests: custRequests,
  profile: custProfile,
  'account-settings': custAccountSettings,
  checkout: custCheckout
  };

  closeCustomerSidebar({ returnFocus: false });

  if (main && pages[page]) main.innerHTML = pages[page]();
  if (main && typeof syncCustomerRequiredFields === "function") syncCustomerRequiredFields(main);
  if (page === "budget") {
    window.initializeBudgetEstimatorUX?.("cbe");
    window.initializeCustomPackageBuilderUX?.();
  }
  if (page === "checkout") {
    setSelectedBookingPaymentPlan(getSelectedBookingPaymentPlan());
    updateCheckoutProgressState();
  }

  if (page === 'dashboard') {
    setTimeout(loadCustomerDashboard, 0);
    setTimeout(() => globalThis.CustomerDashboardTour?.onDashboardRendered(), 0);
  }

  if (page === 'bookings') {
    setTimeout(loadCustomerBookingsPage, 0);
  }

  if (page === 'media') {
    setTimeout(loadCustomerMediaPage, 0);
  }

  if (page === "orders") {
  setTimeout(loadCustomerOrdersPage, 0);
  }

  if (page === "requests") {
    setTimeout(loadCustomerRequestsPage, 0);
  }

  if (page === 'profile') {
    setTimeout(loadCustomerProfile, 0);
  }

if (page === 'account-settings') {
  setTimeout(() => {
    bindCustomerPasswordChangeUx();

    if (typeof loadCustomerPasskeys === "function") {
      loadCustomerPasskeys();
    }
  }, 0);
}

  if (page === 'products') {
    setTimeout(loadCustomerProducts, 0);
  }

  if (page === 'rentals') {
    setTimeout(loadCustomerRentals, 0);
  }

  if (page === 'services') {
    setTimeout(loadCustomerServices, 0);
  }

  if (page === 'packages') {
    setTimeout(loadCustomerPackages, 0);
  }

  if (page === 'checkout') {
    window.customerCheckoutRenderPromise = renderCustomerCheckout();
  }

  main?.scrollTo({ top: 0, left: 0 });
  window.scrollTo(0,0);
  void refreshCustomerNotificationUI();
  syncTransactionalChatbotVisibility();
}

let customerSidebarFocusReturn = null;

function toggleCustomerSidebar(forceOpen, { returnFocus = true } = {}) {
  const view = document.getElementById('view-customer');
  const toggle = view?.querySelector('.customer-menu-toggle');
  if (!view || !toggle) return;
  const wasOpen = view.classList.contains('customer-nav-open');
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !view.classList.contains('customer-nav-open');

  if (shouldOpen && !wasOpen) {
    customerSidebarFocusReturn = document.activeElement instanceof HTMLElement ? document.activeElement : toggle;
    closeAllDrops();
    if (chatOpen) minimizeChatbot();
  }

  view.classList.toggle('customer-nav-open', shouldOpen);
  toggle.setAttribute('aria-expanded', String(shouldOpen));
  document.body.classList.toggle('customer-nav-lock', shouldOpen && window.matchMedia('(max-width: 860px)').matches);

  if (shouldOpen) {
    requestAnimationFrame(() => {
      (view.querySelector('.customer-side-link.active') || view.querySelector('.customer-side-link'))?.focus();
    });
  } else if (wasOpen && returnFocus) {
    const focusTarget = customerSidebarFocusReturn && document.contains(customerSidebarFocusReturn)
      ? customerSidebarFocusReturn
      : toggle;
    customerSidebarFocusReturn = null;
    requestAnimationFrame(() => focusTarget.focus());
  } else if (!shouldOpen) {
    customerSidebarFocusReturn = null;
  }
}

function closeCustomerSidebar(options) {
  toggleCustomerSidebar(false, options);
}
