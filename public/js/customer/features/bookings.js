let customerBookingNotificationTargetId = 0;

function openCustomerBookingNotification(bookingId) {
  customerBookingNotificationTargetId = Number(bookingId || 0);
  custNav("bookings");
}

function custBookings() {
  return `
    <div class="page-header customer-bookings-page-header">
      <div>
        <h1>My Bookings</h1>
        <p>Track your event bookings, payments, receipts, and schedules in one place.</p>
      </div>
      <div class="customer-page-header-actions">
        <button type="button" class="btn btn-outline btn-sm customer-refund-entry-btn" data-csp-click="openCustomerRefundRequests" data-csp-arg-0="history" data-csp-arg-0-kind="string">
          <span class="material-symbols-rounded">receipt_long</span>
          Refund History
        </button>
      </div>
    </div>

    <div class="customer-bookings-top-grid">
      <div class="customer-bookings-side-card customer-bookings-summary-top-card">
        <div class="customer-kicker">Booking Summary</div>
        <div id="customer-bookings-summary" class="customer-bookings-summary-grid"></div>
      </div>
      <div class="customer-bookings-support-row">
        <div class="customer-bookings-side-card customer-payment-side-card">
          <div class="customer-kicker">Payment Reminder</div>
          <div id="customer-bookings-payment-reminder"></div>
        </div>
        <div class="customer-bookings-side-card customer-ai-side-card">
          <span class="material-symbols-rounded">auto_awesome</span>
          <h3>Need booking help?</h3>
          <p>Use the AI Helper for planning ideas or browse packages if you want to adjust your next booking.</p>
          <div class="customer-bookings-help-actions">
            <button type="button" class="btn btn-primary btn-sm" data-csp-click="custNav" data-csp-arg-0="budget" data-csp-arg-0-kind="string">
              <span class="material-symbols-rounded">auto_awesome</span>
              AI Helper
            </button>
            <button type="button" class="btn btn-outline btn-sm" data-csp-click="custNav" data-csp-arg-0="packages" data-csp-arg-0-kind="string">
              <span class="material-symbols-rounded">redeem</span>
              Browse Packages
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="customer-bookings-page-grid">
      <section class="customer-bookings-main">
        <div class="customer-bookings-shell">
          <div class="customer-bookings-head">
            <div>
              <div class="chart-title customer-dashboard-title">Booking List</div>
              <p class="customer-section-copy">Search by booking code, event type, package, location, or date.</p>
            </div>
          </div>

          <div class="customer-bookings-toolbar">
            <div class="search-wrap customer-bookings-search customer-floating-field customer-floating-search">
              <span class="search-icon material-symbols-rounded">search</span>
              <input
                id="cust-bk-search"
                class="form-input"
                type="search"
                placeholder=" "
                data-csp-input="handleCustomerBookingsSearch" data-csp-arg-0="" data-csp-arg-0-kind="value">
              <label for="cust-bk-search">Search bookings</label>
            </div>

            <div class="customer-bookings-filters customer-inner-scroll">
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter is-active" data-status="all">All Bookings</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="packages">Packages</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="services">Services</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="rentals">Rentals</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="upcoming">Upcoming</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="pending_payment">Partial / Unpaid</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="completed">Completed</button>
              <button type="button" class="customer-bookings-filter js-customer-bookings-filter" data-status="cancelled">Cancelled</button>
            </div>
          </div>

          <div id="cust-bk-list" class="customer-bookings-list"></div>
        </div>
      </section>
    </div>
  `;
}

function renderCustomerBookingsSummaryCards() {
  const el = document.getElementById('customer-bookings-summary');
  if (!el) return;

  const bookings = customerBookingState.bookings || [];
  const counts = getCustomerDashboardCounts(bookings);
  const monthlyCount = getCustomerTrendCount(bookings);

  const nextConfirmed = getNextCustomerBooking(
    bookings.filter(b => String(b.status || '').toLowerCase() === 'confirmed')
  );

  const pendingBalance = getCustomerPendingBalanceBooking(bookings);

  const cards = [
    {
      icon: 'receipt_long',
      value: counts.total,
      label: 'Total Bookings',
      note: 'All saved records',
      status: 'all',
      accent: 'primary'
    },
    {
      icon: 'check_circle',
      value: counts.confirmed,
      label: 'Confirmed',
      note: 'Scheduled events',
      status: 'confirmed',
      accent: 'success'
    },
    {
      icon: 'payments',
      value: counts.pendingPayment,
      label: 'Pending Payment',
      note: 'Needs attention',
      status: 'pending_payment',
      accent: 'warning'
    },
    {
      icon: 'task_alt',
      value: counts.completed,
      label: 'Completed',
      note: 'Finished bookings',
      status: 'completed',
      accent: 'info'
    }
  ];

  el.innerHTML = cards.map(card => `
  <div
    class="customer-bookings-summary-card customer-bookings-summary-card--${card.accent}"
  >
    <div class="customer-bookings-summary-icon">
      <span class="material-symbols-rounded">${card.icon}</span>
    </div>

    <div class="customer-bookings-summary-main">
      <div class="customer-bookings-summary-label">${card.label}</div>
      <div class="customer-bookings-summary-note">${card.note}</div>
    </div>
    <div class="customer-bookings-summary-value">${card.value}</div>
  </div>
`).join('');
}


function renderCustomerBookingsPaymentReminder() {
  const el = document.getElementById('customer-bookings-payment-reminder');
  if (!el) return;

  const bookings = customerBookingState.bookings || [];
  const pending = bookings.filter(booking => {
    const status = String(booking.status || '').toLowerCase();
    const paymentStatus = String(booking.payment_status || '').toLowerCase();
    return status !== 'cancelled' && status !== 'completed' && (Number(booking.balance || 0) > 0 || paymentStatus === 'partial' || paymentStatus === 'unpaid');
  });

  const totalDue = pending.reduce((sum, booking) => sum + Math.max(Number(booking.balance || 0), 0), 0);

  if (!pending.length) {
    el.innerHTML = `
      <div class="payment-reminder-empty">
        <span class="payment-reminder-icon material-symbols-rounded">check_circle</span>
        <div>
          <strong>No pending payments</strong>
          <p>Your booking payments are up to date.</p>
        </div>
      </div>
    `;
    return;
  }

  const first = pending[0];
  const nearestLabel = first ? `${first.booking_code || first.id} • ${formatCustomerDate(first.date || first.event_date, { month: 'short', day: 'numeric' })}` : '';
  el.innerHTML = `
    <div class="payment-reminder-content">
      <span class="payment-reminder-icon material-symbols-rounded">pending_actions</span>
      <div>
        <strong>${pending.length} pending payment${pending.length === 1 ? '' : 's'}</strong>
        <p>${nearestLabel ? `Nearest: ${escHtml(nearestLabel)}` : 'Review unpaid or partial bookings.'}</p>
      </div>
      <div class="payment-reminder-amount">${formatPesoHtml(totalDue)}</div>
      <button type="button" class="btn btn-primary btn-sm js-customer-bookings-filter" data-status="pending_payment">
        View Pending Payments
      </button>
    </div>
  `;
}

async function loadCustomerBookingsPage() {
  const synced = await syncCustomerBookingsFromServer();

  customerBookingState.bookings = (Array.isArray(synced) && synced.length
    ? synced
    : getCustomerBookings()
  ).map(normalizeCustomerBooking);

  const searchEl = document.getElementById('cust-bk-search');
  if (searchEl) searchEl.value = customerBookingsViewState.search || '';

  renderCustomerBookingsSummaryCards();
  renderCustomerBookingsPaymentReminder();
  renderCustomerBookingsPage();

  if (customerBookingNotificationTargetId) {
    const bookingId = customerBookingNotificationTargetId;
    customerBookingNotificationTargetId = 0;
    await openCustomerBookingDetails(bookingId);
  }
}

function handleCustomerBookingsSearch(value = '') {
  customerBookingsViewState.search = String(value || '').trim().toLowerCase();
  renderCustomerBookingsPage();
}

function inferCustomerBookingType(booking = {}) {
  const text = [
    booking.event_type,
    booking.event,
    booking.package_name,
    booking.pkg,
    booking.items_text,
    booking.item_type,
    booking.source_type,
    booking.rental_return_date,
    booking.rental_return_time,
    booking.rental_return_method,
    booking.rental_pickup_date
  ].join(" ").toLowerCase();

  if (text.includes("for_rent") || text.includes("rental") || text.includes("rent") || booking.rental_return_date || booking.rental_pickup_date) {
    return "rentals";
  }

  if (
    text.includes("service") ||
    text.includes("catering") ||
    text.includes("photography") ||
    text.includes("host") ||
    text.includes("emcee") ||
    text.includes("clown") ||
    text.includes("magician") ||
    text.includes("mascot") ||
    text.includes("sound operator") ||
    text.includes("lights operator") ||
    text.includes("styling")
  ) {
    return "services";
  }

  return "packages";
}

function renderCustomerBookingsPage() {
  const listEl = document.getElementById('cust-bk-list');
  if (!listEl) return;

  const search = String(customerBookingsViewState.search || '').trim().toLowerCase();
  const status = String(customerBookingsViewState.status || 'all').toLowerCase();

  document.querySelectorAll('.js-customer-bookings-filter').forEach(btn => {
    btn.classList.toggle('is-active', (btn.dataset.status || 'all') === status);
  });

  const filtered = (customerBookingState.bookings || []).filter(booking => {
    const bookingStatus = String(booking.status || '').toLowerCase();
    const paymentStatus = String(booking.payment_status || '').toLowerCase();
    const remainingBalance = Number(booking.balance || 0);

    let matchesStatus = false;

    if (status === 'all') {
      matchesStatus = true;
    } else if (status === 'packages' || status === 'services' || status === 'rentals') {
      matchesStatus = inferCustomerBookingType(booking) === status;
    } else if (status === 'upcoming') {
      const endDate = dateOnly(booking.event_end_date || booking.date || booking.event_date) || dateOnly(booking.date || booking.event_date);
      matchesStatus = bookingStatus !== 'cancelled' && bookingStatus !== 'completed' && endDate >= getTodayLocalDateString();
    } else if (status === 'pending_payment') {
      matchesStatus =
        bookingStatus !== 'cancelled' &&
        bookingStatus !== 'completed' &&
        (
          paymentStatus === 'partial' ||
          paymentStatus === 'unpaid' ||
          remainingBalance > 0
        );
    } else {
      matchesStatus = bookingStatus === status;
    }

    const bookingDate = dateOnly(booking.date || booking.event_date);

    const formattedDate = formatCustomerDate(bookingDate, {
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    });

    const shortFormattedDate = formatCustomerDate(bookingDate, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    const haystack = [
      booking.booking_code,
      booking.linked_order_code,
      booking.pkg,
      booking.package_name,
      booking.display_title,
      ...(Array.isArray(booking.component_summary) ? booking.component_summary : []),
      booking.event,
      booking.event_type,
      booking.date,
      booking.event_date,
      formattedDate,
      shortFormattedDate,
      booking.venue_address,
      booking.payment_status,
      booking.status
    ].join(' ').toLowerCase();

    const matchesSearch = !search || haystack.includes(search);

    return matchesStatus && matchesSearch;
  });

  const today = getTodayLocalDateString();

  const sortedBookings = [...filtered].sort((a, b) => {
    const aStart = dateOnly(a.date || a.event_date);
    const bStart = dateOnly(b.date || b.event_date);

    const aEnd = dateOnly(a.event_end_date || a.date || a.event_date) || aStart;
    const bEnd = dateOnly(b.event_end_date || b.date || b.event_date) || bStart;

    if (!aStart && !bStart) return 0;
    if (!aStart) return 1;
    if (!bStart) return -1;

    const aUpcoming = aEnd >= today;
    const bUpcoming = bEnd >= today;

    if (aUpcoming && !bUpcoming) return -1;
    if (!aUpcoming && bUpcoming) return 1;

    if (aUpcoming && bUpcoming) {
      const dateCompare = aStart.localeCompare(bStart);
      if (dateCompare !== 0) return dateCompare;
    }

    if (!aUpcoming && !bUpcoming) {
      const dateCompare = bStart.localeCompare(aStart);
      if (dateCompare !== 0) return dateCompare;
    }

    return Number(b.booking_id || b.id || 0) - Number(a.booking_id || a.id || 0);
  });

  if (!sortedBookings.length) {
    listEl.innerHTML = `
      <div class="customer-bookings-empty">
        <div class="empty-icon">
          <span class="material-symbols-rounded">receipt_long</span>
        </div>
        <h3>No bookings found</h3>
        <p class="customer-section-copy">Try changing your filter or search for another booking.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = sortedBookings.map(booking => {
    const remaining = Math.max(Number(booking.balance || 0), 0);
    const bookingId = escHtml(String(booking.booking_id || booking.id));
    const bookingStatus = String(booking.status || '').toLowerCase();
    const bookingPaymentStatus = String(booking.payment_status || 'unpaid').toLowerCase();
    const hasRecordedBookingPayment = Number(booking.amount_paid || booking.paid_amount || 0) > 0
      || ['paid', 'partial', 'partially_paid'].includes(bookingPaymentStatus);
    const cancellationStatus = String(booking.cancellation_status || 'none').toLowerCase();
    const hasPendingCancellation = cancellationStatus === 'pending';

    const bookingDate = dateOnly(booking.date || booking.event_date);
    const bookingName = booking.display_title || booking.pkg || booking.package_name || booking.event || 'Booking';
    const eventName = booking.event || booking.event_type || 'Event';
    const customPackage = booking.booking_origin === "custom_package_builder";
    const combinedCheckout = booking.is_combined_checkout === true;
    const components = Array.isArray(booking.component_summary) ? booking.component_summary : [];
    const componentPreview = components.length
      ? `${components.slice(0, 2).join(" · ")}${components.length > 2 ? ` · +${components.length - 2} more` : ""}`
      : "";
    const selectionCount = Number(booking.selection_count || components.length || 0);
    const compactComponentPreview = componentPreview.replaceAll("\u00c2\u00b7", "·");
    const bookingEndDate = dateOnly(booking.event_end_date || bookingDate) || bookingDate;
    const bookingDateLabel = bookingEndDate && bookingEndDate !== bookingDate
      ? `${formatCustomerDate(bookingDate)} – ${formatCustomerDate(bookingEndDate)}`
      : formatCustomerDate(bookingDate);

    return `
      <div class="customer-booking-card status-${escHtml(bookingStatus || "pending")}">
        <div class="customer-booking-top customer-booking-card-header">
          <div class="customer-booking-identity">
            <div class="customer-booking-code">
              ${escHtml(booking.booking_code || booking.id)}
            </div>

            <div class="customer-booking-name">
              ${escHtml(bookingName)}
            </div>

            ${combinedCheckout ? `<div class="customer-booking-package-context"><span class="material-symbols-rounded">link</span> Combined Booking &middot; Includes Shop Items</div>` : ""}
            ${combinedCheckout && booking.linked_order_code ? `<div class="customer-booking-package-context"><strong>Linked Shop Order:</strong> ${escHtml(booking.linked_order_code)}</div>` : ""}

            ${customPackage ? `<div class="customer-booking-package-context">${booking.base_package_name ? `Based on: ${escHtml(booking.base_package_name)}` : "Standalone selection"}</div>` : ""}
            ${customPackage && selectionCount ? `<div class="customer-booking-package-count">Includes ${selectionCount} selection${selectionCount === 1 ? "" : "s"}</div>` : ""}
            ${customPackage && compactComponentPreview ? `<div class="customer-booking-package-includes"><strong>Includes:</strong> ${escHtml(compactComponentPreview)}</div>` : ""}

            <div class="customer-booking-meta customer-booking-facts">
              <span>
                <span class="material-symbols-rounded">calendar_month</span>
                ${escHtml(bookingDateLabel)}
              </span>

              <span>
                <span class="material-symbols-rounded">schedule</span>
                ${escHtml(formatCustomerBookingTime(booking.event_start_time))} to ${escHtml(formatCustomerBookingTime(booking.event_end_time))}
              </span>

              <span>
                <span class="material-symbols-rounded">celebration</span>
                ${escHtml(eventName)}
              </span>

              ${booking.venue_address
                ? `<span>
                    <span class="material-symbols-rounded">location_on</span>
                    ${escHtml(booking.venue_address)}
                  </span>`
                : ''}
            </div>

            <div class="customer-booking-payment">
              <span class="material-symbols-rounded">payments</span>
              Payment status: ${escHtml(booking.payment_status || 'unpaid')}
            </div>
          </div>

          <div class="customer-booking-amounts customer-booking-financials">
            <span class="customer-booking-status-label">Booking Status</span>
            <span class="badge badge-${escHtml(booking.status || 'pending')}">
              ${escHtml(booking.status || 'pending')}
            </span>
            <span class="customer-booking-status-label">Payment Status</span>
            <span class="badge badge-${escHtml(booking.payment_status || 'unpaid')}">
              ${escHtml(booking.payment_status || 'unpaid')}
            </span>

            <div class="customer-booking-total">
              <small>Total Amount</small>
              ${formatPesoHtml(booking.amount || 0)}
            </div>
            <div class="customer-booking-balance">
              <small>Remaining Balance</small>
              <strong>${formatPesoHtml(remaining)}</strong>
            </div>
          </div>
        </div>

        ${(() => {
          const refundStatus = String(booking.refund_status || '').toLowerCase();
          const refundAmount = formatPesoHtml(Number(booking.refund_amount_approved || booking.refund_amount_requested || 0));
          if (refundStatus === 'approved') {
            const bookingClaimReady = booking.refund_claim_ready != null
              ? Boolean(booking.refund_claim_ready)
              : (!booking.refund_provider_refund_id && (
                  String(booking.refund_request_kind || "voluntary_cancellation").toLowerCase() !== "voluntary_cancellation" ||
                  String(booking.cancellation_status || "").toLowerCase() === "approved"
                ));
            const method = String(booking.refund_claim_method || '').toLowerCase();
            const alertTitle = booking.refund_state_label
              || (!bookingClaimReady
                  ? 'Refund Approved · Awaiting Cancellation Approval'
                  : method === 'online_manual'
                    ? 'Online Refund — Processing'
                    : method === 'in_person_cash'
                      ? 'Ready for In-Person Claim'
                      : 'Approved — Awaiting Claim Method');
            const alertCopy = !bookingClaimReady
              ? `Your refund of <strong>${refundAmount}</strong> is approved. Refund claiming will open once your booking cancellation request is approved.`
              : method === 'online_manual'
                ? `Your refund of <strong>${refundAmount}</strong> is set to <strong>Online Refund (Manual Transfer)</strong>. Share your preferred receiving details or QR screenshot in <strong>Message Shop</strong>; management verifies and finalizes completion.`
                : method === 'in_person_cash'
                  ? `Your refund of <strong>${refundAmount}</strong> is approved for <strong>In-Person Cash Claim</strong>. Please visit <strong>YUS Party Favors</strong> with an accepted valid ID and your refund reference.`
                  : `Your refund of <strong>${refundAmount}</strong> is approved. Click <strong>Claim Refund</strong> below to choose <strong>In-Person Cash Claim</strong> or <strong>Online Refund (Manual Transfer)</strong>.`;
            return `
              <div class="customer-booking-refund-alert is-ready-claim" role="status">
                <span class="material-symbols-rounded">${method === 'online_manual' ? 'account_balance_wallet' : 'storefront'}</span>
                <div>
                  <strong>${escHtml(alertTitle)}</strong>
                  <p>${alertCopy}</p>
                  ${typeof customerRefundActionButtons === "function" ? customerRefundActionButtons({ id: booking.refund_request_id, claim_ready: bookingClaimReady }) : ""}
                </div>
              </div>
            `;
          }
          if (refundStatus === 'completed') {
            const isOnline = String(booking.refund_claim_method || '').toLowerCase() === 'online_manual';
            return `
              <div class="customer-booking-refund-alert is-completed" role="status">
                <span class="material-symbols-rounded">check_circle</span>
                <div>
                  <strong>${isOnline ? 'Online Refund Completed' : 'Cash Refund Claimed'}</strong>
                  <p>${isOnline
                    ? `Manual online refund of <strong>${refundAmount}</strong> has been verified and completed by YUS Party Favors.`
                    : `In-person cash refund of <strong>${refundAmount}</strong> was claimed and completed at YUS Party Favors.`}</p>
                  ${typeof customerRefundActionButtons === "function" ? customerRefundActionButtons({ id: booking.refund_request_id, claim_ready: false }) : ""}
                </div>
              </div>
            `;
          }
          if (refundStatus === 'pending_review' || refundStatus === 'manual_review') {
            return `
              <div class="customer-booking-refund-alert is-pending" role="status">
                <span class="material-symbols-rounded">hourglass_top</span>
                <div>
                  <strong>Refund Request Under Staff Review</strong>
                  <p>Your voluntary refund request for <strong>${formatPesoHtml(Number(booking.refund_amount_requested || 0))}</strong> is waiting for staff review. Cancellation and refund decisions are separate.</p>
                  ${typeof customerRefundActionButtons === "function" ? customerRefundActionButtons({ id: booking.refund_request_id, claim_ready: false }) : ""}
                </div>
              </div>
            `;
          }
          if (refundStatus === 'rejected') {
            return `
              <div class="customer-booking-refund-alert is-rejected" role="status">
                <span class="material-symbols-rounded">cancel</span>
                <div>
                  <strong>Refund Request Declined</strong>
                  <p>${escHtml(booking.refund_decision_reason || 'Refund request was reviewed and declined by staff.')}</p>
                  ${typeof customerRefundActionButtons === "function" ? customerRefundActionButtons({ id: booking.refund_request_id, claim_ready: false }) : ""}
                </div>
              </div>
            `;
          }
          return '';
        })()}

        <div class="customer-booking-actions">
          <button
            type="button"
            class="btn btn-outline btn-sm js-customer-booking-details"
            data-booking-id="${bookingId}">
            <span class="material-symbols-rounded">visibility</span>
            View Details
          </button>

          <button
            type="button"
            class="btn btn-primary btn-sm js-customer-booking-receipt"
            data-booking-id="${bookingId}">
            <span class="material-symbols-rounded">receipt_long</span>
            Receipt
          </button>

          ${(remaining > 0 && bookingStatus !== 'cancelled')
            ? `<button
                 type="button"
                 class="btn btn-primary btn-sm js-customer-pay-balance"
                 data-booking-id="${bookingId}">
                 Pay ${formatPesoHtml(remaining)}
               </button>`
            : ''}

          ${(['pending', 'confirmed'].includes(bookingStatus))
            ? hasPendingCancellation
              ? `<button
                  type="button"
                  class="btn btn-outline btn-sm"
                  disabled
                  title="Cancellation request is waiting for staff review">
                  <span class="material-symbols-rounded">hourglass_top</span>
                  Cancellation Pending
                </button>`
              : `<button
                  type="button"
                  class="btn btn-outline btn-sm js-customer-cancel-booking"
                  data-booking-id="${bookingId}">
                  Cancel Booking
                </button>`
            : ''}
        </div>
      </div>
    `;
  }).join('');
}

function isPastBookingDate(dateString = '') {
  if (!dateString) return false;

  const input = new Date(`${dateString}T00:00:00`);
  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  return input < todayOnly;
}

function validateEventStartTime(dateValue, timeValue) {
  return window.BusinessAvailability?.validate(dateValue, timeValue) || { ok: false, message: "Schedule availability is being refreshed. Please try again." };
}

let rentalAvailabilityRequestId = 0;

async function checkCustomerCheckoutAvailability() {
  const startDate = dateOnly(document.getElementById("cco-date")?.value);
  const selectedEndDate = dateOnly(document.getElementById("cco-end-date")?.value);
  const endDate = selectedEndDate || startDate;
  const msg = document.getElementById("cco-avail-msg");
  const today = getTodayLocalDateString();
  const cart = getActiveCheckoutCart();
  const hasRentals = getCheckoutComposition(cart).hasRentals;
  const requestId = ++rentalAvailabilityRequestId;

  if (!msg) return;

  msg.hidden = false;
  const setAvailabilityResult = (state, messages = []) => {
    if (requestId !== rentalAvailabilityRequestId) return;
    msg.dataset.available = state;
    const messageClass = state === "1" ? "avail-ok" : state === "checking" ? "avail-checking" : "avail-no";
    msg.innerHTML = messages.length
      ? `<span class="${messageClass}">${messages.map(message => escHtml(message)).join("<br>")}</span>`
      : "";
    syncCustomerCheckoutPaymentState();
  };

  if (!startDate) {
    setAvailabilityResult("0", [hasRentals
      ? "Select a rental start date to check availability."
      : "Select an event start date to check availability."]);
    return;
  }

  if (hasRentals && !selectedEndDate) {
    setAvailabilityResult("0", ["Select a rental end date to check availability."]);
    return;
  }

  if (startDate < today) {
    setAvailabilityResult("0", ["Start date cannot be in the past."]);
    return;
  }

  if (endDate < today) {
    setAvailabilityResult("0", ["End date cannot be in the past."]);
    return;
  }

  if (endDate < startDate) {
    setAvailabilityResult("0", ["End date cannot be earlier than start date."]);
    return;
  }

  try {
    await window.BusinessAvailability.load(startDate, endDate, { force: true });
    if (requestId !== rentalAvailabilityRequestId) return;
    const check = window.BusinessAvailability.validate(startDate, document.getElementById("cco-start-time")?.value, endDate);
    if (!check.ok) { setAvailabilityResult("0", [check.message]); return; }
  } catch (error) { setAvailabilityResult("0", [error.message]); return; }

  if (!hasRentals) {
    setAvailabilityResult("1", [startDate === endDate
      ? "Date selected. Complete the event details for the Service Team availability check."
      : `Dates selected from ${startDate} to ${endDate}. Complete the event details for the Service Team availability check.`]);
    return;
  }

  const items = buildRentalAvailabilityItems(cart, getSelectedCheckoutAddons());
  if (!items.length) {
    setAvailabilityResult("0", ["We could not verify rental availability. Please try again."]);
    return;
  }

  setAvailabilityResult("checking", ["Checking rental availability..."]);

  try {
    const response = await fetch("/api/check-availability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event_date: startDate,
        event_end_date: endDate,
        event_start_time: document.getElementById("cco-start-time")?.value,
        items
      })
    });
    const data = await response.json();
    if (requestId !== rentalAvailabilityRequestId) return;

    if (response.ok && data.available === true) {
      setAvailabilityResult("1", [startDate === endDate
        ? "Your selected rental items are available on this date."
        : "Your selected rental items are available for the selected date range."]);
      return;
    }

    const blockedReasons = Array.isArray(data.blocked_items)
      ? data.blocked_items.map(item => String(item?.reason || "").trim()).filter(Boolean)
      : [];
    setAvailabilityResult("0", blockedReasons.length
      ? blockedReasons
      : [data.message || "Some selected rental items are unavailable for the selected dates."]);
  } catch (error) {
    if (requestId !== rentalAvailabilityRequestId) return;
    console.error("Rental availability check failed:", error);
    setAvailabilityResult("0", ["We could not verify rental availability. Please try again."]);
  }
}



function buildBookingCheckoutItems(items = []) {
  return normalizeCustomerCart(items)
    .filter(item =>
      String(item.item_type || "").toLowerCase() === "for_rent" &&
      positiveCartInteger(item.inventory_id) &&
      positiveCartInteger(item.qty)
    )
    .map(item => ({
      inventory_id: positiveCartInteger(item.inventory_id),
      variant_id: positiveCartInteger(item.variant_id) || null,
      qty: positiveCartInteger(item.qty),
      item_type: "for_rent"
    }));
}

const customerBookingState = {
  bookings: [],
  serviceSchedule: [],
  serviceScheduleRange: "",
  calendarDate: new Date(),
  selectedDate: ""
};

const customerBookingsViewState = {
  search: "",
  status: "all"
};

function getCustomerBookingOutstandingBalance(booking = {}) {
  const paymentStatus = String(booking.payment_status || "unpaid").trim().toLowerCase();
  if (paymentStatus === "paid") return 0;

  const amount = Number(booking.amount ?? booking.subtotal ?? booking.total ?? 0);
  const amountPaid = Number(booking.amount_paid ?? booking.paid_amount ?? 0);
  const storedBalance = Number(booking.balance ?? booking.remaining_balance ?? 0);
  const computedBalance = Number.isFinite(amount) && Number.isFinite(amountPaid)
    ? Math.max(0, amount - amountPaid)
    : 0;

  return Math.max(
    Number.isFinite(storedBalance) ? storedBalance : 0,
    computedBalance
  );
}

function normalizeCustomerBooking(raw = {}) {
  const amount = Number(raw.amount ?? raw.subtotal ?? 0) || 0;
  const amountPaid = Number(raw.amount_paid ?? raw.paid_amount ?? 0) || 0;
  const balance = getCustomerBookingOutstandingBalance({
    ...raw,
    amount,
    amount_paid: amountPaid
  });

  const dateStr = String(raw.date || raw.event_date || "").slice(0, 10);
  const endDateStr = String(raw.event_end_date || raw.event_date || raw.date || "").slice(0, 10);

  const bookingStatus = String(raw.status || "pending").toLowerCase();
  const paymentStatus = String(raw.payment_status || "unpaid").toLowerCase();

  return {
    ...raw,

    id: raw.id || raw.booking_code || raw.booking_id || "",
    booking_id: raw.booking_id || raw.id || "",
    booking_code: raw.booking_code || raw.id || raw.booking_id || "",

    pkg: raw.display_title || raw.pkg || raw.package_name || "Booking",
    package_name: raw.package_name || raw.pkg || "Booking",

    event: raw.event || raw.event_type || "",
    event_type: raw.event_type || raw.event || "",

    date: dateStr,
    event_date: dateStr,
    event_end_date: endDateStr,
    event_start_time: raw.event_start_time || "",
    event_end_time: raw.event_end_time || "",

    rental_return_date: raw.rental_return_date || "",
    rental_return_time: raw.rental_return_time || "",
    rental_return_method: raw.rental_return_method || "",
    rental_pickup_date: raw.rental_pickup_date || "",
    rental_pickup_window_start: raw.rental_pickup_window_start || "",
    rental_pickup_window_end: raw.rental_pickup_window_end || "",

    release_status: raw.release_status || "pending_release",
    released_at: raw.released_at || "",
    released_by: raw.released_by || "",

    return_status: raw.return_status || "pending_return",
    returned_at: raw.returned_at || "",
    returned_by: raw.returned_by || "",
    return_notes: raw.return_notes || "",

    booking_qr_token: raw.booking_qr_token || "",

    amount,
    subtotal: amount,
    status: bookingStatus,
    payment_status: paymentStatus,
    amount_paid: amountPaid,
    paid_amount: amountPaid,
    balance: Math.max(balance, 0),

    refund_status: raw.refund_status || "",
    refund_amount_approved: raw.refund_amount_approved != null ? Number(raw.refund_amount_approved) : null,
    refund_amount_requested: raw.refund_amount_requested != null ? Number(raw.refund_amount_requested) : null,
    refund_decision_reason: raw.refund_decision_reason || "",
    refund_request_id: raw.refund_request_id || null,
    refund_request_kind: raw.refund_request_kind || "",
    refund_provider_refund_id: raw.refund_provider_refund_id || "",
    refund_claim_ready: raw.refund_claim_ready == null ? null : Boolean(raw.refund_claim_ready),
    refund_claim_method: raw.refund_claim_method || null,
    refund_claim_method_label: raw.refund_claim_method_label || "",
    refund_transfer_status: raw.refund_transfer_status || null,
    refund_state_label: raw.refund_state_label || "",
    refund_state_key: raw.refund_state_key || "",

    venue_address: raw.venue_address || raw.address || raw.venue || "",
    notes: raw.notes || raw.special_notes || "",

    customer_name: raw.customer_name || "",
    created_at: raw.created_at || "",
    updated_at: raw.updated_at || "",
    paid_at: raw.paid_at || ""
  };
}

function getCustomerBookings() {
  return (DB.bookings ? DB.bookings() : []).map(normalizeCustomerBooking);
}

function formatCustomerDate(dateStr, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!dateStr) return 'No date set';
  const date = CustomerUiUtils.parseLocalDate(String(dateStr).slice(0, 10));
  if (Number.isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-PH', opts);
}

function getCountdownLabel(dateStr) {
  if (!dateStr) return 'No event date yet';
  const target = CustomerUiUtils.parseLocalDate(String(dateStr).slice(0, 10));
  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diffDays = Math.ceil((target - todayOnly) / 86400000);
  if (diffDays < 0) return `${Math.abs(diffDays)} day${Math.abs(diffDays) === 1 ? '' : 's'} ago`;
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  return `In ${diffDays} days`;
}

function findCustomerBookingById(bookingId) {
  return (customerBookingState.bookings || []).find(b => String(b.booking_id || b.id) === String(bookingId) || String(b.booking_code || '') === String(bookingId)) || null;
}

function getCustomerBookingTextPart(booking = {}, label = "") {
  const source = String(booking.package_name || booking.pkg || "");
  const parts = source.split("|").map(part => part.trim()).filter(Boolean);

  if (label === "items") {
    return parts[0] || source || "Booking items";
  }

  const prefix = `${label}:`.toLowerCase();
  const matched = parts.find(part => part.toLowerCase().startsWith(prefix));

  return matched ? matched.slice(label.length + 1).trim() : "";
}

function formatCustomerBookingTime(timeValue = "") {
  if (!timeValue) return "Not set";

  const cleanTime = String(timeValue).slice(0, 5);
  const [hourRaw, minuteRaw] = cleanTime.split(":");

  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);

  if (Number.isNaN(hour) || Number.isNaN(minute)) {
    return cleanTime;
  }

  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;

  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function prettifyCustomerBookingStatus(status = "") {
  return String(status || "not_set")
    .replaceAll("_", " ")
    .replace(/\b\w/g, char => char.toUpperCase());
}

function customerBookingStatusPill(status = "", extraClass = "") {
  const safeStatus = String(status || "not_set").toLowerCase();

  return `
    <span class="customer-booking-detail-pill ${extraClass} status-${escHtml(safeStatus)}">
      ${escHtml(prettifyCustomerBookingStatus(safeStatus))}
    </span>
  `;
}

function getCustomerBookingVerificationUrl(booking = {}) {
  if (!booking.booking_qr_token) return "";

  return `${window.location.origin}/verify-booking.html?token=${encodeURIComponent(booking.booking_qr_token)}`;
}

function parseCustomerBookingItems(rawValue = "") {
  return String(rawValue || "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
}

  function renderCustomerBookingReceiptItems(items = [], fallbackItemList = []) {
  if (Array.isArray(items) && items.length) {
    return items.map(item => {
      const piecesPerPack = Number(item.pieces_per_pack || 0);
      const capacityPerSet = Number(item.capacity_per_set || 0);
      const requestedQuantity = Number(item.requested_quantity || 0);
      const coverageQuantity = Number(item.coverage_quantity || 0);
      const overtimeHours = Math.max(0, Number(item.overtime_hours || 0));
      const overtimeRate = Math.max(0, Number(item.overtime_rate || 0));
      const overtimeCharge = Math.max(0, Number(item.overtime_charge || 0));
      const unitDetails = [
        piecesPerPack > 0 ? `${piecesPerPack} pieces per pack` : "",
        capacityPerSet > 0 ? `${capacityPerSet} capacity per set` : "",
        requestedQuantity > 0 && coverageQuantity > 0 && coverageQuantity !== requestedQuantity
          ? `${coverageQuantity} supplied for requested ${requestedQuantity}`
          : "",
        overtimeHours > 0
          ? `${overtimeHours} overtime hour${overtimeHours === 1 ? "" : "s"} at ${formatPesoText(overtimeRate)} per hour (${formatPesoText(overtimeCharge)})`
          : ""
      ].filter(Boolean);
      return `
      <tr>
        <td>
          <span class="receipt-item-name">${escHtml(item.item_name || "-")}</span>
          ${
            item.category || item.item_type
              ? `<span class="receipt-item-variant">
                  ${escHtml([item.category, String(item.item_type || "").replaceAll("_", " ")].filter(Boolean).join(" / "))}
                </span>`
              : ""
          }
          ${unitDetails.length ? `<span class="receipt-item-variant">${escHtml(unitDetails.join(" / "))}</span>` : ""}
        </td>
        <td>${Number(item.qty || 0)}</td>
        <td>${formatPesoHtml(Number(item.unit_price || 0))}</td>
        <td>${formatPesoHtml(Number(item.subtotal || 0))}</td>
      </tr>
    `;
    }).join("");
  }

  if (fallbackItemList.length) {
    return fallbackItemList.map(item => `
      <tr>
        <td><span class="receipt-item-name">${escHtml(item)}</span></td>
        <td>—</td>
        <td>—</td>
        <td>—</td>
      </tr>
    `).join("");
  }

  return `
    <tr>
      <td colspan="4" class="table-empty-cell">No booking items found.</td>
    </tr>
  `;
}

async function loadCustomerBookingFulfillment(bookingId) {
  const response = await fetch(
    `/api/bookings/${encodeURIComponent(bookingId)}/fulfillment`,
    {
      method: "GET",
      credentials: "same-origin"
    }
  );
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.message ||
      "Booking progress is temporarily unavailable."
    );
  }

  return data.fulfillment || null;
}

async function openCustomerBookingDetails(bookingId) {
  try {
    const { booking, items, shopItems, shopFulfillment, receipts, bookingId: realBookingId } = await loadCustomerReceiptBundle(bookingId);
    let fulfillmentMarkup = window.CustomerBookingFulfillment
      ?.renderCustomerBookingFulfillmentUnavailable?.() || "";

    try {
      const fulfillment = await loadCustomerBookingFulfillment(realBookingId);
      fulfillmentMarkup = window.CustomerBookingFulfillment
        ?.renderCustomerBookingFulfillment?.(
          fulfillment,
          {
            escapeHtml: escHtml,
            formatMoney: formatPesoText
          }
        ) || fulfillmentMarkup;
    } catch (fulfillmentError) {
      console.warn(
        "Customer Booking progress unavailable:",
        fulfillmentError.message
      );
    }

    const fallbackItems = parseCustomerBookingItems(getCustomerBookingTextPart(booking, "items"));
    const bookingTotal = getReceiptBookingTotal(booking, receipts[0] || {});
    const totalPaid = receipts.reduce((sum, receipt) => sum + getReceiptPaidAmount(receipt, booking, receipts), 0);
    const remainingBalance = Math.max(Number(booking.balance ?? booking.remaining_balance ?? (bookingTotal - totalPaid)), 0);
    const startDate = booking.event_date || booking.date || "";
    const endDate = booking.event_end_date || startDate;
    const schedule = endDate && endDate !== startDate
      ? `${formatCustomerDate(startDate, { month: "long", day: "numeric", year: "numeric" })} to ${formatCustomerDate(endDate, { month: "long", day: "numeric", year: "numeric" })}`
      : formatCustomerDate(startDate, { month: "long", day: "numeric", year: "numeric" });
    const venue = getCustomerBookingTextPart(booking, "Venue") || booking.venue_address || booking.address || "Not set";
    const qrData = getCustomerBookingVerificationUrl(booking);
    const staffPickup = booking.rental_return_method === "staff_pickup";
    const rentalScheduleMarkup = staffPickup
      ? `<div class="customer-receipt-meta-item"><span>Return Method</span><strong>Staff Pickup</strong></div><div class="customer-receipt-meta-item"><span>Pickup Date</span><strong>${escHtml(booking.rental_pickup_date ? formatCustomerDate(booking.rental_pickup_date, { month: "long", day: "numeric", year: "numeric" }) : "Not set")}</strong></div><div class="customer-receipt-meta-item"><span>Pickup Window</span><strong>${escHtml(formatCustomerBookingTime(booking.rental_pickup_window_start))}–${escHtml(formatCustomerBookingTime(booking.rental_pickup_window_end))}</strong></div><div class="customer-receipt-meta-item"><span>Pickup Location</span><strong>Event Venue</strong></div>`
      : `<div class="customer-receipt-meta-item"><span>Return Method</span><strong>${booking.rental_return_method === "customer_return" ? "Return to Store" : "Legacy Return Schedule"}</strong></div><div class="customer-receipt-meta-item"><span>Return Date</span><strong>${escHtml(booking.rental_return_date ? formatCustomerDate(booking.rental_return_date, { month: "long", day: "numeric", year: "numeric" }) : "Not set")}</strong></div><div class="customer-receipt-meta-item"><span>Return Time</span><strong>${escHtml(formatCustomerBookingTime(booking.rental_return_time))}</strong></div>`;
    const rentalDetails = booking.rental_return_method || booking.rental_return_date || booking.rental_return_time || booking.rental_pickup_date
      ? `
        <section class="customer-receipt-section">
          <h3>Rental Schedule and Status</h3>
          <div class="customer-receipt-meta">
            ${rentalScheduleMarkup}
            <div class="customer-receipt-meta-item"><span>Release Status</span><strong>${escHtml(prettifyCustomerBookingStatus(booking.rental_release_status || "not set"))}</strong></div>
            <div class="customer-receipt-meta-item"><span>Return Status</span><strong>${escHtml(prettifyCustomerBookingStatus(booking.rental_return_status || "not set"))}</strong></div>
          </div>
        </section>`
      : "";
    const cancellationDetails = booking.cancellation_status && String(booking.cancellation_status).toLowerCase() !== "none"
      ? `
        <section class="customer-receipt-section">
          <h3>Cancellation Information</h3>
          <div class="customer-receipt-meta">
            <div class="customer-receipt-meta-item"><span>Status</span><strong>${escHtml(prettifyCustomerBookingStatus(booking.cancellation_status))}</strong></div>
            <div class="customer-receipt-meta-item"><span>Reason</span><strong>${escHtml(booking.cancellation_reason || "No reason recorded")}</strong></div>
          </div>
        </section>`
      : "";
    const shopFulfillmentDetails = booking.is_combined_checkout && shopFulfillment
      ? `<section class="customer-receipt-section"><h3>Shop Item Fulfillment</h3><div class="customer-receipt-meta"><div class="customer-receipt-meta-item"><span>Method</span><strong>${escHtml(prettifyCustomerBookingStatus(shopFulfillment.method || "not set"))}</strong></div><div class="customer-receipt-meta-item"><span>Date</span><strong>${escHtml(shopFulfillment.date ? formatCustomerDate(shopFulfillment.date, { month: "long", day: "numeric", year: "numeric" }) : "Not set")}</strong></div><div class="customer-receipt-meta-item"><span>Time</span><strong>${escHtml(formatCustomerBookingTime(shopFulfillment.time))}</strong></div>${shopFulfillment.method === "delivery" ? `<div class="customer-receipt-meta-item"><span>Address</span><strong>${escHtml(shopFulfillment.address || "Not set")}</strong></div>` : ""}</div></section>`
      : "";
    const body = `
      <div class="customer-booking-document">
        <section class="customer-booking-document__hero">
          <div>
            <span class="customer-booking-code">${escHtml(booking.booking_code || realBookingId)}</span>
            <h3>${escHtml(booking.display_title || booking.package_name || booking.pkg || booking.event || "Booking")}</h3>
            <p>${escHtml(booking.event_type || booking.event || "Event booking")}</p>
            ${booking.booking_origin === "custom_package_builder" ? `<p><strong>${booking.base_package_name ? `Based on: ${escHtml(booking.base_package_name)}` : "Standalone selection"}</strong></p>` : ""}
          </div>
          <div class="customer-booking-document__statuses">
            ${customerBookingStatusPill(booking.status)}
            ${customerBookingStatusPill(booking.payment_status, "payment-status")}
          </div>
        </section>
        <section class="customer-receipt-section">
          <h3>Event Information</h3>
          <div class="customer-receipt-meta">
            <div class="customer-receipt-meta-item"><span>Event Schedule</span><strong>${escHtml(formatCustomerDate(startDate, { month: "long", day: "numeric", year: "numeric" }))} ${escHtml(formatCustomerBookingTime(booking.event_start_time))} to ${escHtml(formatCustomerDate(endDate, { month: "long", day: "numeric", year: "numeric" }))} ${escHtml(formatCustomerBookingTime(booking.event_end_time))}</strong></div>
            <div class="customer-receipt-meta-item"><span>Venue / Location</span><strong>${escHtml(venue)}</strong></div>
            <div class="customer-receipt-meta-item"><span>Customer</span><strong>${escHtml(booking.customer_name || "Customer")}</strong></div>
            <div class="customer-receipt-meta-item"><span>Booking Code</span><strong>${escHtml(booking.booking_code || realBookingId)}</strong></div>
            ${booking.linked_order_code ? `<div class="customer-receipt-meta-item"><span>Linked Shop Order</span><strong>${escHtml(booking.linked_order_code)}</strong></div>` : ""}
          </div>
        </section>
        ${fulfillmentMarkup}
        <section class="customer-receipt-section">
          <h3>${booking.booking_origin === "custom_package_builder" ? "Base Package and Rentals" : "Selected Items"}</h3>
          <div class="customer-receipt-table-wrap customer-inner-scroll">
            <table class="customer-receipt-table">
              <thead><tr><th>Description</th><th>Quantity</th><th>Unit Price</th><th>Amount</th></tr></thead>
              <tbody>${renderCustomerBookingReceiptItems(items, fallbackItems)}</tbody>
            </table>
          </div>
        </section>
        ${booking.is_combined_checkout && shopItems.length ? `<section class="customer-receipt-section"><h3>Shop Items</h3><div class="customer-receipt-table-wrap customer-inner-scroll"><table class="customer-receipt-table"><thead><tr><th>Description</th><th>Quantity</th><th>Unit Price</th><th>Amount</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(shopItems)}</tbody></table></div></section>` : ""}
        ${shopFulfillmentDetails}
        <section class="customer-receipt-section">
          <h3>Event Add-ons and Service Selections</h3>
          ${renderCustomerBookingReceiptAddons(booking)}
          ${renderCustomerBookingStructuredServices(booking)}
          ${renderCustomerBookingStructuredReferences(booking)}
          ${renderCustomerBookingCateringSelections(booking)}
        </section>
        ${rentalDetails}
        ${cancellationDetails}
        <section class="customer-receipt-section customer-booking-document__payment">
          <h3>Payment Summary</h3>
          <div class="customer-receipt-total"><span>Booking Total</span><strong>${formatPesoHtml(bookingTotal)}</strong></div>
          <div class="customer-receipt-total"><span>Total Paid</span><strong>${formatPesoHtml(totalPaid)}</strong></div>
          <div class="customer-receipt-total"><span>Remaining Balance</span><strong>${formatPesoHtml(remainingBalance)}</strong></div>
        </section>
        ${qrData ? `<section class="customer-receipt-section customer-booking-document__qr"><h3>Booking Verification</h3><div id="customer-booking-detail-qr" class="customer-receipt-qr-box" data-qr="${escHtml(qrData)}"></div><p>Present this QR code to authorized staff when requested.</p></section>` : ""}
      </div>`;
    const actions = [
      receipts.length
        ? `<button type="button" class="btn btn-outline btn-sm" data-csp-click="openCustomerBookingReceipt" data-csp-arg-0="${escHtml(String(realBookingId))}" data-csp-arg-0-kind="string"><span class="material-symbols-rounded">receipt_long</span>Receipt</button>`
        : "",
      totalPaid > 0
        ? `<button type="button" class="btn btn-outline btn-sm" data-csp-click="closeAlertThen:openCustomerRefundRequests" data-csp-arg-0="booking" data-csp-arg-0-kind="string" data-csp-arg-1="${escHtml(String(realBookingId))}" data-csp-arg-1-kind="string"><span class="material-symbols-rounded">receipt_long</span>Refund History</button>`
        : ""
    ].filter(Boolean).join("");
    const content = renderCustomerDocumentModal({
      eyebrow: "Booking details",
      title: escHtml(booking.booking_code || "Booking"),
      actions,
      body,
      footer: `<span>${escHtml(prettifyCustomerBookingStatus(booking.status || "pending"))}</span><span>${formatPesoHtml(remainingBalance)} remaining</span>`,
      className: "customer-booking-document-modal"
    });

    showCustomAlert(content, "Booking Details", true, "customer-booking-detail-alert");
    setTimeout(() => {
      const qrBox = document.getElementById("customer-booking-detail-qr");
      const qrText = qrBox?.dataset?.qr || "";
      if (qrBox && qrText && window.QRCode) {
        qrBox.replaceChildren();
        new QRCode(qrBox, { text: qrText, width: 120, height: 120 });
      }
    }, 80);
  } catch (error) {
    if (customerUnauthorizedHandled) return;
    console.error("Open customer booking details error:", error);
    showCustomAlert(error.message || "Unable to load booking details right now.", "Error");
  }
}

async function openCustomerCancelBookingPrompt(bookingId) {
  const booking = (customerBookingState.bookings || []).find(
    b => String(b.booking_id || b.id) === String(bookingId)
  );

  if (!booking) {
    showCustomAlert('Booking not found.', 'Notice');
    return;
  }

  const bookingCode = escHtml(String(booking.booking_code || booking.id || ''));
  const status = String(booking.status || '').toLowerCase();
  const cancellationStatus = String(booking.cancellation_status || 'none').toLowerCase();

  if (cancellationStatus === 'pending') {
    showCustomAlert('Your cancellation request is already submitted and waiting for staff review.', 'Notice');
    return;
  }

  if (cancellationStatus === 'approved') {
    showCustomAlert('This booking has already been cancelled and approved.', 'Notice');
    return;
  }

  if (!['pending', 'confirmed'].includes(status)) {
    showCustomAlert('Only pending or confirmed bookings can be cancelled.', 'Notice');
    return;
  }

  let preview = null;
  let previewError = '';
  try {
    const res = await fetch(`/api/bookings/${bookingId}/cancellation-preview`, { credentials: 'same-origin' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload?.summary) {
      throw new Error(payload.message || 'Unable to verify your payment and refund eligibility.');
    }
    preview = payload;
  } catch (err) {
    previewError = err.message || 'Unable to verify refund eligibility.';
    console.warn('Could not load cancellation preview:', err);
  }


  const summary = preview?.summary || {
    total_paid: Number(booking.amount_paid || 0),
    eligible_refund_amount: 0,
    has_captured_payments: Number(booking.amount_paid || 0) > 0,
    has_eligible_voluntary_refund: false,
    scenario: 'verification_required'
  };

  const payments = Array.isArray(preview?.payments) ? preview.payments : [];
  const scenario = summary.scenario;

  let financialSectionHtml = '';

  if (scenario === 'unpaid') {
    financialSectionHtml = `
      <section class="customer-cancel-refund-box scenario-unpaid" aria-labelledby="customer-cancel-refund-heading">
        <div class="customer-cancel-box-head">
          <span class="material-symbols-rounded">money_off</span>
          <div>
            <h4 id="customer-cancel-refund-heading" class="customer-cancel-refund-box__title">No Payment Captured</h4>
            <p class="customer-cancel-refund-box__primary">
              No online payments were captured for this booking. Cancellation does not involve a refund.
            </p>
          </div>
        </div>
      </section>
    `;
  } else if (scenario === 'within_window') {
    const eligibleAmountStr = formatPesoText(summary.eligible_refund_amount);
    const eligiblePayment = payments.find(payment => payment.is_eligible && payment.deadline_at);
    const deadlineStr = eligiblePayment?.deadline_at ? new Date(eligiblePayment.deadline_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '12 hours after successful payment';

    financialSectionHtml = `
      <section class="customer-cancel-refund-box scenario-within" aria-labelledby="customer-cancel-refund-heading">
        <div class="customer-cancel-box-head">
          <span class="badge badge-success">Within 12-Hour Window</span>
          <span class="customer-cancel-deadline">Deadline: ${escHtml(deadlineStr)}</span>
        </div>
        <div class="customer-cancel-amounts">
          <div>Total Paid: <strong>${formatPesoHtml(summary.total_paid)}</strong></div>
          <div>Eligible Voluntary Refund: <strong>${formatPesoHtml(summary.eligible_refund_amount)}</strong></div>
        </div>

        <label class="customer-cancel-refund-checkbox">
          <input type="checkbox" id="cancel-booking-request-refund">
          <span><strong>Request voluntary refund of ${escHtml(eligibleAmountStr)}</strong> for this cancellation</span>
        </label>

        <div class="customer-cancel-in-person-disclosure">
          <div class="customer-cancel-disclosure-head">
            <span class="material-symbols-rounded">storefront</span>
            <strong>In-Person Cash Claiming at YUS Party Favors</strong>
          </div>
          <p>
            Approved voluntary refunds are claimed in cash at <strong>YUS Party Favors only</strong>. You must present an accepted valid ID and sign a physical cash acknowledgment receipt upon claim. Automatic electronic transfers are not supported.
          </p>
          <small>Cancellation and refund requests are evaluated independently by staff.</small>
        </div>
      </section>
    `;
  } else if (scenario === 'verification_required') {
    financialSectionHtml = `
      <section class="customer-cancel-refund-box scenario-verification" aria-labelledby="customer-cancel-refund-heading" role="status">
        <div class="customer-cancel-box-head">
          <span class="badge badge-warning" id="customer-cancel-refund-heading">Eligibility Not Yet Verified</span>
        </div>
        <p class="customer-cancel-refund-box__primary">We cannot confirm the 12-hour refund window right now. This does <strong>not</strong> mean your payment has expired.</p>
        <p class="customer-cancel-refund-box__secondary">The 12-hour period starts after a successful payment, not when you create the booking. ${previewError ? escHtml(previewError) : 'A payment timestamp requires staff verification.'}</p>
        <button type="button" class="btn btn-outline btn-sm js-customer-cancel-preview-retry"><span class="material-symbols-rounded">refresh</span> Recheck Refund Eligibility</button>
        <p class="customer-cancel-refund-help">Do not submit cancellation-only if you also intend to request a refund. Recheck eligibility first.</p>
      </section>
    `;
  } else {
    financialSectionHtml = `
      <section class="customer-cancel-refund-box scenario-expired" aria-labelledby="customer-cancel-refund-heading">
        <div class="customer-cancel-box-head">
          <span class="badge badge-warning">12-Hour Voluntary Window Expired</span>
        </div>
        <div class="customer-cancel-amounts">
          <div>Total Paid: <strong>${formatPesoHtml(summary.total_paid)}</strong></div>
          <div>Eligible Voluntary Refund: <strong>PHP 0.00</strong></div>
        </div>

        <p class="customer-cancel-expired-explanation">
          The 12-hour voluntary refund request period has ended. You may still request booking cancellation, subject to staff approval. This period starts at successful payment, not booking creation.
        </p>

        <label class="customer-cancel-refund-checkbox is-disabled">
          <input type="checkbox" id="cancel-booking-request-refund" disabled>
          <span>Voluntary refund unavailable (12-hour window expired)</span>
        </label>
      </section>
    `;
  }

  const html = `
    <div class="customer-cancel-dialog">
      <div class="customer-cancel-booking-ref" aria-label="Booking reference">
        <div>
          <span class="customer-cancel-booking-ref__label">Booking Reference</span>
          <strong class="customer-cancel-booking-ref__code">${bookingCode}</strong>
        </div>
        <div class="customer-cancel-booking-ref__meta">
          <span>${escHtml(booking.event_date ? formatCustomerDate(booking.event_date) : '')}</span>
          <span>Amount Paid: <strong>${formatPesoHtml(summary.total_paid || 0)}</strong></span>
        </div>
      </div>

      <p class="customer-cancel-lead">
        Submitting this form sends a cancellation request for staff review. Your booking schedule and reserved resources remain active until approved.
      </p>

      ${financialSectionHtml}

      <div class="form-group customer-cancel-reason-group">
        <label class="form-label is-required" for="cancel-booking-reason">
          Reason for cancellation <span class="required-marker" aria-hidden="true">*</span>
        </label>
        <textarea
          id="cancel-booking-reason"
          class="form-input"
          rows="3"
          minlength="5"
          maxlength="500"
          required
          aria-required="true"
          placeholder="Tell us why you would like to cancel this booking (minimum 5 characters)."
        ></textarea>
      </div>

      <div id="cancel-booking-error" class="modal-inline-error" role="alert" hidden></div>

      <div class="customer-booking-actions customer-cancel-actions">
        <button
          type="button"
          class="btn btn-outline js-close-custom-alert">
          Keep Booking
        </button>

        <button
          type="button"
          class="btn btn-danger js-confirm-cancel-booking"
          data-booking-id="${escHtml(String(booking.booking_id || booking.id))}">
          Submit Cancellation Request
        </button>
      </div>
    </div>
  `;

  showCustomAlert(html, 'Request Booking Cancellation', true, 'customer-cancel-alert');

  document.querySelector('.js-customer-cancel-preview-retry')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    if (button.disabled) return;
    const oldReason = document.getElementById('cancel-booking-reason')?.value || '';
    button.disabled = true;
    button.textContent = 'Checking...';
    await openCustomerCancelBookingPrompt(bookingId);
    const nextReason = document.getElementById('cancel-booking-reason');
    if (nextReason) nextReason.value = oldReason;
  });

  const reasonEl = document.getElementById('cancel-booking-reason');
  const errorEl = document.getElementById('cancel-booking-error');
  reasonEl?.addEventListener('input', () => {
    reasonEl.removeAttribute('aria-invalid');
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  });
}

async function confirmCustomerCancelBooking(bookingId) {
  const submitButton = document.querySelector(`.js-confirm-cancel-booking[data-booking-id="${CSS.escape(String(bookingId))}"]`);
  if (submitButton?.disabled) return;
  const reasonField = document.getElementById('cancel-booking-reason');
  const reason = reasonField?.value.trim() || '';
  const requestRefundEl = document.getElementById('cancel-booking-request-refund');
  const requestRefund = Boolean(requestRefundEl && requestRefundEl.checked && !requestRefundEl.disabled);

  const errorElement = document.getElementById('cancel-booking-error');
  const showCancellationError = message => {
    if (errorElement) {
      errorElement.textContent = message;
      errorElement.hidden = false;
    }
    showToast('error', message);
  };

  if (!reason || reason.length < 5) {
    if (reasonField) {
      reasonField.setAttribute('aria-invalid', 'true');
      reasonField.focus();
    }
    showCancellationError('Please provide a reason for cancellation (at least 5 characters).');
    return;
  }

  try {
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.dataset.originalLabel = submitButton.textContent;
      submitButton.textContent = 'Submitting...';
    }
    const response = await fetch(`/api/bookings/${bookingId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, request_refund: requestRefund })
    });

    const responseText = await response.text();
    let data = {};
    try { data = responseText ? JSON.parse(responseText) : {}; } catch { data = { message: responseText }; }

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      showCancellationError(data.message || data.error || 'Failed to submit cancellation request.');
      return;
    }

    closeCustomAlert();
    showToast('success', data.message || 'Cancellation request submitted for staff review.');
    await syncCustomerBookingsFromServer();
    renderCustomerBookingsSummaryCards();
    renderCustomerBookingsPaymentReminder();
    renderCustomerBookingsPage();
    renderCustomerNextEvent();
    renderCustomerDashboardRecent();
    renderCustomerCalendar();
  } catch (error) {
    console.error(error);
    showCancellationError('Unable to connect to the server.');
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = submitButton.dataset.originalLabel || 'Submit Cancellation Request';
      delete submitButton.dataset.originalLabel;
    }
  }
}

async function openCustomerBookings() {
  await syncCustomerBookingsFromServer();
  const bks = DB.bookings();
  custNav('bookings');
  return `<div class="page-header">
    <h1>My Bookings</h1><p>Track and manage your rental bookings</p>
  </div>
  <div class="filter-bar">
    ${['','pending','confirmed','completed','cancelled'].map(s=>`<span class="badge badge-${s||'pink'} legacy-booking-filter" data-csp-click="filterCustBookings" data-csp-arg-0="${s}" data-csp-arg-0-kind="string">${s ? s.charAt(0).toUpperCase()+s.slice(1) : 'All'}</span>`).join('')}
  </div>
  <div class="customer-bookings-list legacy-customer-bookings-list" data-customer-booking-list>${renderCustBookingCards(bks)}</div>`;
}


function renderCustBookingCards(bks){
  if(!bks.length)return`<div class="empty-state"><div class="empty-icon"></div><h3>No bookings found</h3><p>Book a package or service to get started.</p><button class="btn btn-primary btn-sm" data-csp-click="custNav" data-csp-arg-0="packages" data-csp-arg-0-kind="string">Browse Packages</button></div>`;
  return bks.map(b=>`<div class="booking-card">
    <div class="booking-card-header">
      <div><div class="fw-600 legacy-booking-package-name">${escHtml(b.pkg)}</div><div class="booking-id">${b.id} · ${b.event}</div></div>
      <span class="badge badge-${b.status}">${b.status.charAt(0).toUpperCase()+b.status.slice(1)}</span>
    </div>
    <div class="booking-date"> ${b.date}</div>
    <div class="booking-total legacy-booking-total">${formatPesoHtml(b.amount)}</div>
    <div class="legacy-booking-actions">
      ${b.status==='pending'?`<button class="btn btn-danger btn-sm" data-csp-click="openCustomerCancelBookingPrompt" data-csp-arg-0="${b.id}" data-csp-arg-0-kind="string">Cancel</button>`:''}
      <button class="btn btn-outline btn-sm" data-csp-click="showToast" data-csp-arg-0="info" data-csp-arg-0-kind="string" data-csp-arg-1="Booking ${b.id}: ${escHtml(b.pkg)} on ${b.date} - ${formatPesoText(b.amount)}" data-csp-arg-1-kind="string">View Details</button>
    </div>
  </div>`).join('');
}
function filterCustBookings(status){
  const bks=status?DB.bookings().filter(b=>b.status===status):DB.bookings();
  const el=document.querySelector('[data-customer-booking-list]') || document.getElementById('cust-bk-list');
  if(el)el.innerHTML=renderCustBookingCards(bks);
}
function dateOnly(value) {
  const s = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

function dateListInclusive(startDate, endDate) {
  const start = dateOnly(startDate);
  const end = dateOnly(endDate) || start;
  if (!start || !end) return [];

  const from = new Date(`${start}T00:00:00`);
  const to = new Date(`${end}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return [];

  const out = [];
  const cur = new Date(from);

  while (cur <= to) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }

  return out;
}

function mapCustomerBookingsFromServer(rawBookings = []) {
  return rawBookings
  .filter(b => String(b.status || "").toLowerCase() !== "awaiting_payment")
  .map(b => ({
    id: b.booking_code || b.id,
    booking_id: b.id,
    booking_code: b.booking_code || b.id,

    pkg: b.display_title || b.package_name || '',
    package_name: b.package_name || '',
    display_title: b.display_title || b.package_name || '',
    booking_origin: b.booking_origin || null,
    is_custom_package: b.is_custom_package === true,
    is_combined_checkout: b.is_combined_checkout === true,
    checkout_group_id: Number(b.checkout_group_id || 0) || null,
    checkout_code: b.checkout_code || '',
    linked_sales_order_id: Number(b.linked_sales_order_id || 0) || null,
    linked_order_code: b.linked_order_code || '',
    base_package_name: b.base_package_name || '',
    selection_mode: b.selection_mode || '',
    component_summary: Array.isArray(b.component_summary) ? b.component_summary : [],
    selection_count: Number(b.selection_count || 0),
    selection_preview: Array.isArray(b.selection_preview) ? b.selection_preview : [],
    booking_subtotal: Number(b.booking_subtotal || 0),
    shop_items_subtotal: Number(b.shop_items_subtotal || 0),

    event: b.event_type || '',
    event_type: b.event_type || '',

    date: b.event_date || '',
    event_date: b.event_date || '',
    event_end_date: b.event_end_date || b.event_date || '',
    event_start_time: b.event_start_time || '',
    event_end_time: b.event_end_time || '',
    rental_return_date: b.rental_return_date || '',
    rental_return_time: b.rental_return_time || '',
    rental_return_method: b.rental_return_method || '',
    rental_pickup_date: b.rental_pickup_date || '',
    rental_pickup_window_start: b.rental_pickup_window_start || '',
    rental_pickup_window_end: b.rental_pickup_window_end || '',

    release_status: b.release_status || 'pending_release',
    released_at: b.released_at || '',
    released_by: b.released_by || '',
    return_status: b.return_status || 'pending_return',
    returned_at: b.returned_at || '',
    returned_by: b.returned_by || '',
    return_notes: b.return_notes || '',
    booking_qr_token: b.booking_qr_token || '',

    amount: Number(b.subtotal || b.amount || 0),
    subtotal: Number(b.subtotal || b.amount || 0),

    status: b.status || 'pending',
    payment_status: b.payment_status || 'unpaid',

    cancellation_status: b.cancellation_status || 'none',
    cancellation_reason: b.cancellation_reason || '',
    cancellation_requested_at: b.cancellation_requested_at || '',

    refund_status: b.refund_status || '',
    refund_amount_approved: b.refund_amount_approved != null ? Number(b.refund_amount_approved) : null,
    refund_amount_requested: b.refund_amount_requested != null ? Number(b.refund_amount_requested) : null,
    refund_decision_reason: b.refund_decision_reason || '',
    refund_request_id: b.refund_request_id || null,
    refund_request_kind: b.refund_request_kind || '',
    refund_provider_refund_id: b.refund_provider_refund_id || '',
    refund_claim_ready: b.refund_claim_ready == null ? null : Boolean(b.refund_claim_ready),
    refund_claim_method: b.refund_claim_method || null,
    refund_claim_method_label: b.refund_claim_method_label || '',
    refund_transfer_status: b.refund_transfer_status || null,
    refund_state_label: b.refund_state_label || '',
    refund_state_key: b.refund_state_key || '',

    amount_paid: Number(b.amount_paid || 0),
    paid_amount: Number(b.paid_amount || 0),
    downpayment_required: Number(b.downpayment_required || 0),
    required_payment: Number(b.required_payment || 0),
    balance: b.balance != null ? Number(b.balance) : 0,

    payment_option: b.payment_option || '',
    venue_address: b.venue_address || b.address || b.venue || '',
    notes: b.special_notes || b.notes || '',
    customer_name: b.customer_name || '',
    created_at: b.created_at || '',
    updated_at: b.updated_at || '',
    paid_at: b.paid_at || ''
  }));
}

async function syncCustomerBookingsFromServer(prefetched = null) {
  if (!customerProtectedRequestsEnabled || !getLoggedInCustomer() || customerUnauthorizedHandled) return [];

  const result = prefetched || await requestCustomerBookingsForCurrentSession();
  if (!result.ok) {
    if (!result.stale && !result.unauthorized) {
      console.error("Unable to sync bookings:", result.error || result.data);
    }
    return Array.isArray(DB.bookings?.())
      ? DB.bookings().map(normalizeCustomerBooking)
      : [];
  }

  if (Number(getLoggedInCustomer()?.id || 0) !== Number(result.customerId || 0)) return [];

  const mapped = mapCustomerBookingsFromServer(result.bookings);
  DB.set("bookings", mapped);
  customerBookingState.bookings = mapped;
  return mapped;
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const scheduleCustomerBookingRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!getLoggedInCustomer() || customerUnauthorizedHandled) return;
        if (!globalThis.CustomerRealtimeInvalidation?.isPageActive("bookings")) return;
        await loadCustomerBookingsPage();
        globalThis.CustomerRealtimeInvalidation?.clear("bookings");
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (type.startsWith("booking.") || type === "payment.updated") {
      globalThis.CustomerRealtimeInvalidation?.mark("bookings", "dashboard");
      if (globalThis.CustomerRealtimeInvalidation?.isPageActive("bookings")) {
        scheduleCustomerBookingRealtimeRefresh();
      }
    }
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    globalThis.CustomerRealtimeInvalidation?.mark("bookings", "dashboard");
    if (globalThis.CustomerRealtimeInvalidation?.isPageActive("bookings")) {
      scheduleCustomerBookingRealtimeRefresh();
    }
  });
}
