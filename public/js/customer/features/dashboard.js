function getNextCustomerBooking(bookings = []) {
  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return [...bookings]
    .filter(b => b.date && b.status !== 'cancelled')
    .map(b => ({ ...b, _date: parseLocalDate(b.date) }))
    .filter(b => !Number.isNaN(b._date.getTime()) && b._date >= todayOnly)
    .sort((a, b) => a._date - b._date)[0] || null;
}

function getCustomerPendingBalanceBooking(bookings = []) {
  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const candidates = (bookings || [])
    .filter(b => {
      const status = String(b.status || '').toLowerCase();
      const paymentStatus = String(b.payment_status || '').toLowerCase();
      const balance = Number(b.balance || 0);

      return (
        status !== 'cancelled' &&
        status !== 'completed' &&
        (balance > 0 || paymentStatus === 'partial' || paymentStatus === 'unpaid') &&
        b.date
      );
    })
    .map(b => ({
      ...b,
      _date: parseLocalDate(String(b.date).slice(0, 10))
    }))
    .filter(b => !Number.isNaN(b._date.getTime()));

  const upcoming = candidates
    .filter(b => b._date >= todayOnly)
    .sort((a, b) => a._date - b._date);

  if (upcoming.length) return upcoming[0];

  const past = candidates
    .filter(b => b._date < todayOnly)
    .sort((a, b) => b._date - a._date);

  return past[0] || null;
}

function getCustomerTrendCount(bookings = []) {
  const today = new Date();
  const month = today.getMonth();
  const year = today.getFullYear();
  return bookings.filter(b => {
    if (!b.date) return false;
    const d = parseLocalDate(b.date);
    return d.getMonth() === month && d.getFullYear() === year;
  }).length;
}

function getCustomerDashboardCounts(bookings = []) {
  const list = (bookings || []).filter(
    b => String(b.status || '').toLowerCase() !== 'awaiting_payment'
  );

  return {
    total: list.length,
    confirmed: list.filter(
      b => String(b.status || '').toLowerCase() === 'confirmed'
    ).length,
    pendingPayment: list.filter(b => {
      const status = String(b.status || '').toLowerCase();
      const paymentStatus = String(b.payment_status || '').toLowerCase();

      return (
        status !== 'cancelled' &&
        status !== 'completed' &&
        (paymentStatus === 'partial' || paymentStatus === 'unpaid')
      );
    }).length,
    completed: list.filter(
      b => String(b.status || '').toLowerCase() === 'completed'
    ).length
  };
}

function custDashboard() {
  const userName = getUserDisplayName();

  return `
    <div class="customer-home-page">
      <header class="customer-page-heading">
        <div>
          <h1>Dashboard</h1>
          <p>Your bookings, payments, schedule, and planning tools at a glance.</p>
        </div>
      </header>
      <section class="cust-hero-banner customer-welcome-banner">
        <div class="cust-hero-content">
          <div class="customer-welcome-labels">
            <span class="customer-portal-label"><span class="material-symbols-rounded">celebration</span>Customer Portal</span>
            <span class="cust-hero-greeting">Welcome back</span>
          </div>
          <h2 class="cust-hero-name">${escHtml(userName)}!</h2>
          <p class="cust-hero-sub">Check your event calendar, upcoming booking, payment reminder, and AI planning tools.</p>
          <div class="customer-quick-pills" aria-label="Customer quick actions">
            <button type="button" class="customer-quick-pill" onclick="custNav('packages')">
              <span class="material-symbols-rounded">redeem</span>
              Browse Packages
            </button>
            <button type="button" class="customer-quick-pill" onclick="custNav('rentals')">
              <span class="material-symbols-rounded">event_seat</span>
              Browse Rentals
            </button>
            <button type="button" class="customer-quick-pill" onclick="custNav('products')">
              <span class="material-symbols-rounded">shopping_bag</span>
              Shop Items
            </button>
            <button type="button" class="customer-quick-pill customer-quick-pill--featured" onclick="custNav('budget')">
              <span class="material-symbols-rounded">auto_awesome</span>
              AI Helper
            </button>
          </div>
        </div>
      </section>

      <div id="customer-payment-alert"></div>
      <section id="customer-stats-grid" class="customer-dashboard-stats" aria-label="Booking overview"></section>

      <div class="cust-dash-grid customer-home-grid">
        <div class="cust-dash-main">
          <section class="cust-dash-card cust-cal-card customer-calendar-card">
            <div class="cust-cal-header">
              <div>
                <h3 class="cust-card-title">Event Availability Calendar</h3>
                <p class="cust-card-sub">Check booked and available dates before planning your event.</p>
              </div>
              <div class="customer-calendar-legend">
                <span><i class="legend-dot legend-dot--available"></i>Available</span>
                <span><i class="legend-dot legend-dot--booked"></i>Booked</span>
                <span><i class="legend-dot legend-dot--own"></i>Your Booking</span>
                <span><i class="legend-dot legend-dot--past"></i>Past Date</span>
              </div>
            </div>

            <div class="cal-nav">
              <button type="button" class="cust-cal-nav-btn js-customer-calendar-prev" aria-label="Previous month">
                <span class="material-symbols-rounded">chevron_left</span>
              </button>
              <h4 id="customer-calendar-title" class="cust-cal-month"></h4>
              <button type="button" class="cust-cal-today-btn js-customer-calendar-today">Today</button>
              <button type="button" class="cust-cal-nav-btn js-customer-calendar-next" aria-label="Next month">
                <span class="material-symbols-rounded">chevron_right</span>
              </button>
            </div>

            <div class="cal-grid customer-calendar-weekdays cust-cal-weekdays">
              <div class="cal-day-name">Sun</div>
              <div class="cal-day-name">Mon</div>
              <div class="cal-day-name">Tue</div>
              <div class="cal-day-name">Wed</div>
              <div class="cal-day-name">Thu</div>
              <div class="cal-day-name">Fri</div>
              <div class="cal-day-name">Sat</div>
            </div>

            <div class="cal-grid customer-calendar-grid cust-cal-grid" id="customer-calendar-grid"></div>

            <div class="customer-calendar-details">
              <div class="customer-calendar-details-head">
                <div class="customer-calendar-date-label" id="customer-calendar-selected-label">Select a date</div>
                <span class="customer-stat-chip"><span class="material-symbols-rounded">event</span>Date status</span>
              </div>
              <div id="customer-calendar-details-content"></div>
            </div>
          </section>

          <section class="cust-dash-card customer-recent-card">
            <div class="customer-section-heading">
              <div>
                <h3>Recent Activity</h3>
                <p>Review your latest bookings and payment activity.</p>
              </div>
              <button type="button" class="btn btn-outline btn-sm" onclick="custNav('bookings')">View all</button>
            </div>
            <div id="customer-dashboard-recent" class="customer-dashboard-recent"></div>
          </section>

        </div>

        <aside class="cust-dash-side">
          <section class="cust-dash-card cust-side-card">
            <div class="cust-side-label"><span class="material-symbols-rounded">event_available</span>Upcoming Booking</div>
            <div id="customer-dashboard-next-event"></div>
          </section>

          <section class="cust-dash-card cust-side-card" id="customer-payment-side-panel">
            <div class="cust-side-label"><span class="material-symbols-rounded">payments</span>Payment Reminder</div>
            <div id="customer-dashboard-side-insights"></div>
          </section>

          <section class="cust-ai-promo-card">
            <div class="cust-ai-promo-header">
              <div class="cust-ai-promo-icon"><span class="material-symbols-rounded">auto_awesome</span></div>
              <div>
                <h3 class="cust-ai-promo-title">AI Helper</h3>
                <span class="cust-ai-promo-badge">Smart event planning</span>
              </div>
            </div>
            <p class="cust-ai-promo-copy">Open the AI Helper for package ideas, service suggestions, and event planning guidance.</p>
            <div class="cust-ai-promo-actions">
              <button type="button" class="btn btn-primary btn-sm cust-ai-promo-cta" onclick="custNav('budget')">
                <span class="material-symbols-rounded">auto_awesome</span>
                Open AI Helper
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  `;
}


async function requestCustomerBookingsForCurrentSession() {
  const customer = getLoggedInCustomer();
  if (!customer?.id || !customerProtectedRequestsEnabled || customerUnauthorizedHandled) {
    return { ok: false, stale: true, bookings: [], customerId: null };
  }

  const customerId = Number(customer.id);
  try {
    const response = await fetch("/api/bookings", { credentials: "same-origin" });
    const data = await response.json().catch(() => ([]));

    if (!response.ok) {
      const unauthorized = response.status === 403
        ? handleCustomerUnauthorized()
        : handleCustomerUnauthorizedResponse(response);
      return {
        ok: false,
        unauthorized,
        stale: unauthorized,
        status: response.status,
        data,
        bookings: [],
        customerId
      };
    }

    const activeCustomerId = Number(getLoggedInCustomer()?.id || 0);
    if (activeCustomerId !== customerId || customerUnauthorizedHandled) {
      return { ok: false, stale: true, bookings: [], customerId };
    }

    return {
      ok: true,
      stale: false,
      bookings: Array.isArray(data) ? data : [],
      customerId
    };
  } catch (error) {
    return { ok: false, stale: false, error, bookings: [], customerId };
  }
}

function mapCustomerAvailabilityBookings(rawBookings = []) {
  return rawBookings
    .filter(b => {
      const status = String(b.status || "").toLowerCase();
      return status !== "awaiting_payment" && status !== "cancelled" && status !== "canceled";
    })
    .map(b => normalizeCustomerBooking({
        id: b.booking_code || b.id,
        booking_id: b.id,
        booking_code: b.booking_code || b.id,

        pkg: b.package_name || "Booking",
        package_name: b.package_name || "Booking",

        event: b.event_type || "Booking",
        event_type: b.event_type || "Booking",

        date: String(b.event_date || "").slice(0, 10),
        event_date: String(b.event_date || "").slice(0, 10),
        event_end_date: String(b.event_end_date || b.event_date || "").slice(0, 10),
        event_start_time: b.event_start_time || "",

        rental_return_date: String(b.rental_return_date || "").slice(0, 10),
        rental_return_time: b.rental_return_time || "",

        release_status: b.release_status || "pending_release",
        released_at: b.released_at || "",
        released_by: b.released_by || "",

        return_status: b.return_status || "pending_return",
        returned_at: b.returned_at || "",
        returned_by: b.returned_by || "",
        return_notes: b.return_notes || "",

        booking_qr_token: b.booking_qr_token || "",
        customer_id: b.customer_id || b.user_id || b.customerId || "",

        amount: Number(b.subtotal || b.amount || 0),
        subtotal: Number(b.subtotal || b.amount || 0),

        status: b.status || "pending",
        payment_status: b.payment_status || "unpaid",

        amount_paid: Number(b.amount_paid || 0),
        paid_amount: Number(b.paid_amount || 0),
        downpayment_required: Number(b.downpayment_required || 0),
        required_payment: Number(b.required_payment || 0),
        balance: b.balance != null ? Number(b.balance) : undefined,

        payment_option: b.payment_option || "",
        venue_address: b.venue_address || b.address || b.venue || "",
        notes: b.special_notes || b.notes || "",

        customer_name: b.customer_name || "",
        created_at: b.created_at || "",
        updated_at: b.updated_at || "",
        paid_at: b.paid_at || ""
      }));
}

async function syncCustomerAvailabilityBookings(prefetched = null) {
  const result = prefetched || await requestCustomerBookingsForCurrentSession();
  if (!result.ok) {
    if (!result.stale && !result.unauthorized) {
      console.error("Unable to sync availability bookings:", result.error || result.data);
    }
    return [];
  }
  if (Number(getLoggedInCustomer()?.id || 0) !== Number(result.customerId || 0)) return [];
  return mapCustomerAvailabilityBookings(result.bookings);
}

async function loadCustomerDashboard() {
  const loadVersion = ++customerDashboardLoadVersion;
  const customerId = Number(getLoggedInCustomer()?.id || 0);
  if (!customerId) return;

  const bookingResponse = await requestCustomerBookingsForCurrentSession();
  const isCurrentLoad = loadVersion === customerDashboardLoadVersion
    && customerId === Number(getLoggedInCustomer()?.id || 0)
    && !customerUnauthorizedHandled;
  if (!isCurrentLoad || bookingResponse.stale) return;

  const synced = await syncCustomerBookingsFromServer(bookingResponse);
  const myBookings = (Array.isArray(synced) && synced.length ? synced : getCustomerBookings()).map(normalizeCustomerBooking);
  customerBookingState.bookings = myBookings;

  const allBookings = await syncCustomerAvailabilityBookings(bookingResponse);
  if (loadVersion !== customerDashboardLoadVersion || customerId !== Number(getLoggedInCustomer()?.id || 0)) return;
  customerBookingState.availabilityBookings = allBookings;

  const nextBooking = getNextCustomerBooking(myBookings);
  if (customerBookingState.selectedDate) {
    customerBookingState.calendarDate = parseLocalDate(customerBookingState.selectedDate);
  }

  renderCustomerPaymentAlert();
  renderCustomerDashboardStats();
  renderCustomerNextEvent();
  renderCustomerDashboardRecent();
  renderCustomerCalendar();
}


async function renderCustomerHomeCatalogPreviews() {
  const packageEl = document.getElementById("customer-home-featured-packages");
  const serviceEl = document.getElementById("customer-home-featured-services");

  try {
    if (packageEl) {
      if (!customerPackagesCache.length) {
        const pkgRes = await fetch("/api/packages");
        const pkgData = await pkgRes.json();
        customerPackagesCache = Array.isArray(pkgData) ? pkgData : [];
      }

      packageEl.innerHTML = customerPackagesCache.length
        ? customerPackagesCache.slice(0, 3).map(pkg => customerHomePackageMiniCard(pkg)).join("")
        : `<div class="customer-home-empty"><span class="material-symbols-rounded">redeem</span><strong>No packages available</strong></div>`;
    }

    if (serviceEl) {
      if (!customerServicesCache.length) {
        const svcRes = await fetch("/api/services");
        const svcData = await svcRes.json();
        if (!svcRes.ok) throw new Error(svcData.message || svcData.error || "Failed to load services.");
        customerServicesCache = (Array.isArray(svcData) ? svcData : [])
          .filter(item => normalize(item.status) === "active")
          .map(normalizeServiceCatalogItem);
      }

      serviceEl.innerHTML = customerServicesCache.length
        ? customerServicesCache.slice(0, 4).map(item => customerHomeServiceMiniCard(item)).join("")
        : `<div class="customer-home-empty"><span class="material-symbols-rounded">design_services</span><strong>No services available</strong></div>`;
    }
  } catch (error) {
    console.error("Home catalog preview error:", error);
  }
}

function customerHomePackageMiniCard(pkg = {}) {
  const image = pkg.image || pkg.package_image || "";
  return `
    <article class="customer-home-package-card">
      <div class="customer-home-package-img">
        ${image ? `<img src="${escHtml(image)}" alt="${escHtml(pkg.name || 'Package')}">` : `<span class="material-symbols-rounded">redeem</span>`}
      </div>
      <div>
        <h3>${escHtml(pkg.name || 'Package')}</h3>
        <strong>${formatPesoHtml(Number(pkg.price || 0))}</strong>
        <p>${escHtml(pkg.desc || pkg.description || 'Event package')}</p>
        <button type="button" class="btn btn-outline btn-sm" onclick="openCustomerPackageDetail(${Number(pkg.id)})">View Details</button>
      </div>
    </article>
  `;
}

function customerHomeServiceMiniCard(item = {}) {
  return `
    <article class="customer-home-service-card">
      <span class="material-symbols-rounded">${getServiceCategoryIcon(item.category || item.item_name)}</span>
      <strong>${escHtml(item.item_name || item.name || 'Service')}</strong>
      <small>${escHtml(item.category || 'Event Service')}</small>
    </article>
  `;
}

function renderCustomerDashboardStats() {
  const el = document.getElementById('customer-stats-grid');
  if (!el) return;

  const bookings = customerBookingState.bookings || [];
  const counts = getCustomerDashboardCounts(bookings);
  const nextBooking = getNextCustomerBooking(bookings);
  const pendingBalance = getCustomerPendingBalanceBooking(bookings);
  const recentBooking = [...bookings]
    .sort((a, b) => parseLocalDate(b.date || "1900-01-01") - parseLocalDate(a.date || "1900-01-01"))[0];
  const remainingBalance = pendingBalance ? Number(pendingBalance.balance || 0) : 0;

  const cards = [
    {
      icon: 'event_available',
      value: nextBooking ? formatCustomerDate(nextBooking.date, { month: 'short', day: 'numeric' }) : 'None',
      label: 'Upcoming Booking',
      note: nextBooking
        ? escHtml(nextBooking.event || nextBooking.pkg || 'Upcoming event')
        : 'Your next confirmed schedule will appear here.',
      filter: 'upcoming',
      link: nextBooking ? 'View booking' : 'Browse packages'
    },
    {
      icon: 'payments',
      value: remainingBalance > 0 ? `${formatPesoHtml(remainingBalance)}` : 'Clear',
      label: 'Pending Balance',
      note: pendingBalance
        ? `Balance due for ${escHtml(pendingBalance.booking_code || pendingBalance.id)}`
        : 'No payment reminder right now.',
      filter: 'pending_payment',
      link: pendingBalance ? 'Pay pending balance' : 'Check payments'
    },
    {
      icon: 'history',
      value: recentBooking ? formatCustomerDate(recentBooking.date, { month: 'short', day: 'numeric' }) : 'None',
      label: 'Recent Activity',
      note: recentBooking
        ? escHtml(recentBooking.pkg || recentBooking.event || 'Latest booking')
        : 'Book a package to start your activity history.',
      filter: 'all',
      link: 'Open bookings'
    },
    {
      icon: 'task_alt',
      value: counts.completed,
      label: 'Completed',
      note: counts.completed
        ? 'Finished bookings are saved in My Bookings'
        : 'No completed booking yet',
      filter: 'completed',
      link: 'View history'
    }
  ];

  el.innerHTML = cards.map(card => `
    <button type="button" class="stat-card js-customer-stat-card" data-filter="${card.filter}">
      <div class="stat-icon"><span class="material-symbols-rounded">${card.icon}</span></div>
      <div class="stat-value">${card.value}</div>
      <div class="stat-label">${card.label}</div>
      <div class="customer-stat-note">${card.note}</div>
      <div class="customer-stat-link">${card.link} <span class="material-symbols-rounded">arrow_forward</span></div>
    </button>
  `).join('');
}

function renderCustomerPaymentAlert() {
  const el = document.getElementById('customer-payment-alert');
  if (!el) return;

  const booking = getCustomerPendingBalanceBooking(customerBookingState.bookings || []);
  if (!booking) {
    el.innerHTML = '';
    return;
  }

  const remaining = Number(booking.balance || 0);
  const amountLabel = remaining > 0 ? `${formatPesoHtml(remaining)}` : 'an unpaid balance';

  el.innerHTML = `
    <div class="customer-alert-banner">
      <div class="customer-alert-copy">
        <span class="customer-alert-icon"><span class="material-symbols-rounded">warning</span></span>
        <div>
          <div class="customer-alert-title">Pending payment reminder</div>
          <div class="customer-alert-text">
            You still have ${amountLabel} pending for booking ${escHtml(booking.booking_code || booking.id)}
            scheduled on ${formatCustomerDate(booking.date, { month: 'long', day: 'numeric', year: 'numeric' })}.
            Complete your payment to keep your reservation on track.
          </div>
        </div>
      </div>
      <button type="button" class="btn btn-primary js-customer-pay-balance" data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">
        Pay Now
        <span class="material-symbols-rounded">payments</span>
      </button>
    </div>
  `;
}

function renderCustomerNextEvent() {
  const nextEventEl = document.getElementById('customer-dashboard-next-event');
  const sideEl = document.getElementById('customer-dashboard-side-insights');
  if (!nextEventEl || !sideEl) return;

  const bookings = customerBookingState.bookings || [];
  const nextBooking = getNextCustomerBooking(bookings);
  const pendingBalance = getCustomerPendingBalanceBooking(bookings);
  if (!nextBooking) {
    nextEventEl.innerHTML = `
      <div class="customer-side-block customer-dashboard-empty customer-side-empty">
        <div class="customer-side-empty-icon" aria-hidden="true"><span class="material-symbols-rounded">event_available</span></div>
        <div>
          <div class="customer-side-title">Your calendar is open</div>
          <p class="customer-side-copy">No upcoming event yet. Once you complete a booking, your next event details will appear here.</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm js-customer-nav-packages">
          Browse Packages
          <span class="material-symbols-rounded">arrow_forward</span>
        </button>
      </div>
    `;
  } else {
    nextEventEl.innerHTML = `
      <div class="customer-side-block">
        <div class="customer-side-title">Next Event</div>
        <div class="customer-side-value">${escHtml(nextBooking.event || nextBooking.pkg || 'Upcoming Event')}</div>
        <p class="customer-side-copy customer-next-event-meta"><span class="material-symbols-rounded">calendar_month</span>${formatCustomerDate(nextBooking.date, { month: 'long', day: 'numeric', year: 'numeric' })}${nextBooking.venue_address ? ` &middot; ${escHtml(nextBooking.venue_address)}` : ''}</p>
        <div class="customer-side-actions">
          <span class="customer-side-chip"><span class="material-symbols-rounded">schedule</span> ${getCountdownLabel(nextBooking.date)}</span>
          <span class="badge badge-${nextBooking.status}">${escHtml(nextBooking.status)}</span>
        </div>
        <div class="customer-side-actions customer-side-main-actions">
        <button type="button" class="btn btn-primary btn-sm js-customer-nav-bookings">
          View Details
          <span class="material-symbols-rounded">arrow_forward</span>
        </button>

        <button type="button" class="btn btn-outline btn-sm js-customer-nav-packages">
          Browse Packages
          <span class="material-symbols-rounded">redeem</span>
        </button>
        </div>
      </div>
    `;
  }

  if (pendingBalance) {
    const paymentPanel = document.getElementById("customer-payment-side-panel");
    if (paymentPanel) paymentPanel.classList.remove("is-hidden");
    sideEl.innerHTML = `
      <div class="customer-side-block">
        <div class="customer-side-title">Balance Due</div>
        <div class="customer-side-value">${formatPesoHtml(Number(pendingBalance.balance || 0))}</div>
        <p class="customer-side-copy">
          Booking ${escHtml(pendingBalance.booking_code || pendingBalance.id)} has a remaining balance.
        </p>
        <button type="button" class="btn btn-primary btn-sm js-customer-pay-balance" data-booking-id="${escHtml(String(pendingBalance.booking_id || pendingBalance.id))}">
          Pay Balance
          <span class="material-symbols-rounded">payments</span>
        </button>
      </div>
    `;
    return;
  }

  const paymentPanel = document.getElementById("customer-payment-side-panel");
  if (paymentPanel) paymentPanel.classList.add("is-hidden");
  sideEl.innerHTML = "";
}

function renderCustomerDashboardRecent() {
  const el = document.getElementById('customer-dashboard-recent');
  if (!el) return;

  const bookings = [...(customerBookingState.bookings || [])]
    .sort((a, b) => parseLocalDate(b.date || '1900-01-01') - parseLocalDate(a.date || '1900-01-01'))
    .slice(0, 4);

  if (!bookings.length) {
    el.innerHTML = `
      <div class="customer-dashboard-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">receipt_long</span></div>
        <h3>No recent bookings</h3>
        <p class="customer-section-copy">Your latest reservations will appear here after you book a package or product.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = bookings.map(booking => `
    <div class="customer-recent-item">
      <div class="customer-recent-marker" aria-hidden="true"><span class="material-symbols-rounded">event_note</span></div>
      <div class="customer-recent-content">
        <div class="customer-recent-title">${escHtml(booking.pkg || booking.event || 'Booking')}</div>
        <div class="customer-recent-meta">
          <span><span class="material-symbols-rounded">calendar_month</span>${formatCustomerDate(booking.date)}</span>
          <span><span class="material-symbols-rounded">celebration</span>${escHtml(booking.event || 'Event')}</span>
          ${booking.venue_address ? `<span><span class="material-symbols-rounded">location_on</span>${escHtml(booking.venue_address)}</span>` : ''}
        </div>
        <div class="customer-recent-actions">
          <button type="button" class="btn btn-outline btn-sm js-customer-booking-receipt" data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">View Details</button>
          ${(booking.balance > 0 && booking.status !== 'cancelled') ? `<button type="button" class="btn btn-primary btn-sm js-customer-pay-balance" data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">Pay ${formatPesoHtml(booking.balance)}</button>` : ''}
        </div>
      </div>
      <div class="customer-recent-status">
        <span class="badge badge-${booking.status}">${escHtml(booking.status)}</span>
      </div>
    </div>
  `).join('');
}

function bookingTouchesDate(booking, fullDateStr) {
  const start = dateOnly(booking.event_date || booking.date);
  const end = dateOnly(booking.event_end_date || booking.event_date || booking.date) || start;
  return dateListInclusive(start, end).includes(fullDateStr);
}

function renderCustomerCalendar() {
  const titleEl = document.getElementById('customer-calendar-title');
  const gridEl = document.getElementById('customer-calendar-grid');
  const loggedInUser = getLoggedInUser();
  if (!titleEl || !gridEl) return;

  const current = customerBookingState.calendarDate || new Date();
  const year = current.getFullYear();
  const month = current.getMonth();

  titleEl.textContent = current.toLocaleDateString('en-PH', {
    month: 'long',
    year: 'numeric'
  });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayStr = typeof getTodayLocalDateString === "function"
    ? getTodayLocalDateString()
    : new Date().toISOString().slice(0, 10);
  const bookingsByDate = {};

  (customerBookingState.availabilityBookings || []).forEach(booking => {
    const status = String(booking.status || '').toLowerCase();
    if (status === 'cancelled' || status === 'canceled' || status === 'awaiting_payment') return;

    const start = dateOnly(booking.event_date || booking.date);
    const end = dateOnly(booking.event_end_date || booking.event_date || booking.date) || start;
    const dates = dateListInclusive(start, end);

    dates.forEach(dateStr => {
      if (!bookingsByDate[dateStr]) bookingsByDate[dateStr] = [];
      bookingsByDate[dateStr].push(booking);
    });
  });

  let html = '';

  for (let i = 0; i < firstDay; i++) {
    html += '<div class="cal-day empty"></div>';
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const fullDateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayBookings = bookingsByDate[fullDateStr] || [];
    const hasBookings = dayBookings.length > 0;
    const hasOwnBooking = dayBookings.some(booking => String(booking.customer_id || '') === String(loggedInUser?.id || ''));
    const isToday = fullDateStr === todayStr;
    const isPast = fullDateStr < todayStr;
    const isSelected = customerBookingState.selectedDate === fullDateStr;

    let cls = 'cal-day';
    if (!hasBookings && !isPast) cls += ' available';
    if (hasBookings) cls += ' has-booking';
    if (hasOwnBooking) cls += ' has-own-booking';
    if (isPast) cls += ' past-date';
    if (isToday) cls += ' today';
    if (isSelected) cls += ' selected';

    const statusLabel = isPast ? 'Past' : hasOwnBooking ? 'Your Booking' : hasBookings ? 'Booked' : 'Available';
    const accessibleDayLabel = `${current.toLocaleDateString('en-PH', { month: 'long' })} ${day}, ${year}: ${statusLabel}${isToday ? ', Today' : ''}`;
    const visibleLabels = `<span class="customer-cal-booking-label" title="${escHtml(statusLabel)}">${escHtml(statusLabel)}</span>`;

    html += `
      <button type="button" class="${cls} js-customer-calendar-day" data-date="${fullDateStr}" aria-label="${escHtml(accessibleDayLabel)}" aria-pressed="${isSelected ? 'true' : 'false'}">
        <span class="customer-cal-date">${day}</span>
        <span class="customer-cal-labels">${visibleLabels}</span>
      </button>
    `;
  }

  gridEl.innerHTML = html;
  renderCustomerCalendarDetails(customerBookingState.selectedDate || '');
}

function renderCustomerCalendarDetails(fullDateStr) {
  const labelEl = document.getElementById('customer-calendar-selected-label');
  const contentEl = document.getElementById('customer-calendar-details-content');
  const loggedInUser = getLoggedInUser();
  if (!labelEl || !contentEl) return;

  if (!fullDateStr) {
    labelEl.textContent = 'Select a date';
    contentEl.innerHTML = `
      <div class="customer-calendar-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">calendar_month</span></div>
        <h3>No date selected</h3>
        <p class="customer-section-copy">Click a date on the calendar to view availability.</p>
      </div>
    `;
    return;
  }

  const bookings = (customerBookingState.availabilityBookings || []).filter(
    b => bookingTouchesDate(b, fullDateStr)
  );
  const ownBookings = bookings.filter(booking => String(booking.customer_id || '') === String(loggedInUser?.id || ''));
  const dateLabel = formatCustomerDate(fullDateStr, { month: 'long', day: 'numeric', year: 'numeric' });
  const todayStr = typeof getTodayLocalDateString === "function"
    ? getTodayLocalDateString()
    : new Date().toISOString().slice(0, 10);

  if (fullDateStr < todayStr) {
    labelEl.textContent = `${dateLabel} - Past`;
    contentEl.innerHTML = `
      <div class="customer-calendar-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">event_busy</span></div>
        <h3>Past dates cannot be booked.</h3>
      </div>
    `;
    return;
  }

  if (!bookings.length) {
    labelEl.textContent = `${dateLabel} - Available`;
    contentEl.innerHTML = `
      <div class="customer-calendar-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">event_available</span></div>
        <h3>This date is available.</h3>
        <p class="customer-section-copy">There are no active bookings scheduled on this date.</p>
        <div class="customer-calendar-action-row">
          <button type="button" class="btn btn-outline btn-sm" onclick="custNav('packages')">Browse Packages</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="custNav('rentals')">Browse Rentals</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="custNav('services')">Book a Service</button>
        </div>
      </div>
    `;
    return;
  }

  if (!ownBookings.length) {
    labelEl.textContent = `${dateLabel} - Booked`;
    contentEl.innerHTML = `
      <div class="customer-calendar-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">event_busy</span></div>
        <h3>This date already has a booking.</h3>
        <p class="customer-section-copy">Private customer details are hidden. Please choose another date.</p>
      </div>
    `;
    return;
  }

  labelEl.textContent = `${dateLabel} - Your Booking`;

  contentEl.innerHTML = `
    <div class="customer-calendar-detail-list">
      ${ownBookings.map(booking => `
        <div class="customer-calendar-detail-card">
          <div class="customer-booking-top">
            <div>
              <div class="customer-booking-code">${escHtml(booking.booking_code || booking.id)}</div>
              <div class="customer-booking-name">${escHtml(booking.event || booking.pkg || 'Booking')}</div>
              <div class="customer-calendar-meta">
                <span><span class="material-symbols-rounded">category</span>${escHtml(booking.pkg || booking.package_name || 'Booking')}</span>
                ${booking.venue_address ? `<span><span class="material-symbols-rounded">location_on</span>${escHtml(booking.venue_address)}</span>` : ''}
                <span><span class="material-symbols-rounded">payments</span>${escHtml(booking.payment_status || 'unpaid')}</span>
                <span><span class="material-symbols-rounded">task_alt</span>${escHtml(booking.status || 'pending')}</span>
              </div>
            </div>
            <span class="badge badge-${booking.status}">${escHtml(booking.status)}</span>
          </div>
          <div class="customer-calendar-action-row">
            <button type="button" class="btn btn-outline btn-sm js-customer-nav-bookings" data-filter="all">View Booking</button>
            ${Number(booking.balance || 0) > 0 ? `<button type="button" class="btn btn-primary btn-sm js-customer-pay-balance" data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">Pay Balance</button>` : ""}
            ${booking.booking_qr_token ? `<button type="button" class="btn btn-outline btn-sm js-customer-booking-receipt" data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">View Receipt</button>` : ""}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function changeCustomerCalendarMonth(step) {
  customerBookingState.calendarDate.setMonth(customerBookingState.calendarDate.getMonth() + step);
  renderCustomerCalendar();
}

function goCustomerCalendarToday() {
  const todayStr = typeof getTodayLocalDateString === "function"
    ? getTodayLocalDateString()
    : new Date().toISOString().slice(0, 10);
  customerBookingState.calendarDate = parseLocalDate(todayStr);
  customerBookingState.selectedDate = todayStr;
  renderCustomerCalendar();
}

function selectCustomerCalendarDate(fullDateStr) {
  customerBookingState.selectedDate = fullDateStr;
  renderCustomerCalendar();
}
