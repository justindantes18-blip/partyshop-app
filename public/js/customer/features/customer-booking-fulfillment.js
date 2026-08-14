(function (root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.CustomerBookingFulfillment = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  function defaultEscapeHtml(value = "") {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function defaultFormatMoney(value = 0) {
    return `₱${Number(value || 0).toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  function normalizeStatus(value = "") {
    return String(value || "")
      .trim()
      .toLowerCase();
  }

  function customerRentalState(item = {}) {
    if (item.complete) {
      return "Returned";
    }

    const returnStatus = normalizeStatus(item.return_status);
    const releaseStatus = normalizeStatus(item.release_status);

    if (
      ["partial_return", "pending_return", "awaiting_return"].includes(returnStatus) ||
      ["released", "delivered"].includes(releaseStatus)
    ) {
      return "Awaiting Return";
    }

    return "Reserved";
  }

  function customerBlockerMessage(blocker = {}) {
    const message = String(blocker.message || "").trim();

    if (normalizeStatus(blocker.type) === "event_timing") {
      return "Your event has not occurred yet.";
    }

    if (
      normalizeStatus(blocker.type) === "rental" &&
      /rental return lifecycle/i.test(message)
    ) {
      return message.replace(
        /have not completed the rental return lifecycle\.?/i,
        "have not yet been returned."
      );
    }

    return message || "A booking requirement is still incomplete.";
  }

  function renderCustomerBookingFulfillmentUnavailable() {
    return `
      <section class="customer-receipt-section customer-booking-progress customer-booking-progress--unavailable" aria-labelledby="customer-booking-progress-title">
        <h3 id="customer-booking-progress-title">Booking Progress</h3>
        <p>Booking progress is temporarily unavailable.</p>
      </section>
    `;
  }

  function renderCustomerBookingFulfillment(
    fulfillment,
    {
      escapeHtml = defaultEscapeHtml,
      formatMoney = defaultFormatMoney
    } = {}
  ) {
    if (!fulfillment || typeof fulfillment !== "object") {
      return renderCustomerBookingFulfillmentUnavailable();
    }

    const bookingStatus = normalizeStatus(fulfillment.booking_status);
    const isCompleted = bookingStatus === "completed";
    const isCancelled = ["cancelled", "canceled"].includes(bookingStatus);
    const percentage = Math.max(
      0,
      Math.min(100, Number(fulfillment.percentage || 0))
    );
    const completedCount = Math.max(
      0,
      Number(fulfillment.completed_count || 0)
    );
    const totalCount = Math.max(
      0,
      Number(fulfillment.total_count || 0)
    );
    const services = Array.isArray(fulfillment.services?.items)
      ? fulfillment.services.items
      : [];
    const rentals = Array.isArray(fulfillment.rentals?.items)
      ? fulfillment.rentals.items
      : [];
    const blockers = Array.isArray(fulfillment.blockers)
      ? fulfillment.blockers
      : [];

    const servicesMarkup = services.length
      ? `<div class="customer-booking-progress__group">
          <h4>Services <span>${Number(fulfillment.services?.completed_count || 0)} / ${Number(fulfillment.services?.total_count || 0)}</span></h4>
          <ul>${services.map((service) => {
            const complete = Boolean(service.complete);
            return `<li class="${complete ? "is-complete" : "is-pending"}">
              <span class="material-symbols-rounded" aria-hidden="true">${complete ? "check_circle" : "schedule"}</span>
              <div><strong>${escapeHtml(service.service_name || "Booked service")}</strong><small>${complete ? "Completed" : "Scheduled for your event"}</small></div>
            </li>`;
          }).join("")}</ul>
        </div>`
      : "";

    const rentalsMarkup = rentals.length
      ? `<div class="customer-booking-progress__group">
          <h4>Rentals <span>${Number(fulfillment.rentals?.completed_count || 0)} / ${Number(fulfillment.rentals?.total_count || 0)}</span></h4>
          <ul>${rentals.map((item) => {
            const state = customerRentalState(item);
            return `<li class="${item.complete ? "is-complete" : "is-pending"}">
              <span class="material-symbols-rounded" aria-hidden="true">${item.complete ? "check_circle" : "inventory_2"}</span>
              <div><strong>${escapeHtml(`${Number(item.quantity || 0)} ${item.item_name || "Rental item"}`)}</strong><small>${escapeHtml(state)}</small></div>
            </li>`;
          }).join("")}</ul>
        </div>`
      : "";

    const payment = fulfillment.payment || {};
    const paymentLabel = !payment.required
      ? "No payment due"
      : payment.complete
        ? "Fully Paid"
        : normalizeStatus(payment.status) === "unpaid"
          ? `Pending Payment · ${formatMoney(payment.balance)} remaining`
          : `Remaining balance: ${formatMoney(payment.balance)}`;

    let statusMessage = "";

    if (isCancelled) {
      statusMessage = `
        <div class="customer-booking-progress__notice is-cancelled">
          <span class="material-symbols-rounded" aria-hidden="true">cancel</span>
          <div><strong>Booking Cancelled</strong><p>No further fulfillment action is needed for this Booking.</p></div>
        </div>`;
    } else if (isCompleted) {
      statusMessage = `
        <div class="customer-booking-progress__notice is-complete">
          <span class="material-symbols-rounded" aria-hidden="true">verified</span>
          <div><strong>Booking Completed</strong><p>This Booking has been formally completed by PartyShop staff.</p></div>
        </div>`;
    } else if (fulfillment.ready_to_complete) {
      statusMessage = `
        <div class="customer-booking-progress__notice is-complete">
          <span class="material-symbols-rounded" aria-hidden="true">task_alt</span>
          <div><strong>All requirements completed</strong><p>Your Booking is ready for final confirmation by PartyShop staff.</p></div>
        </div>`;
    }

    const blockersMarkup = !isCancelled && !isCompleted && blockers.length
      ? `<div class="customer-booking-progress__remaining">
          <h4>Still to Complete</h4>
          <ul>${blockers.map((blocker) => `<li>${escapeHtml(customerBlockerMessage(blocker))}</li>`).join("")}</ul>
          ${blockers.length === 1 && normalizeStatus(blockers[0].type) === "event_timing"
            ? "<p>Your Booking will be eligible for final confirmation after the event and all fulfillment requirements are finished.</p>"
            : ""}
        </div>`
      : "";

    return `
      <section class="customer-receipt-section customer-booking-progress ${isCancelled ? "is-cancelled" : ""}" aria-labelledby="customer-booking-progress-title">
        <div class="customer-booking-progress__heading">
          <div><h3 id="customer-booking-progress-title">Booking Progress</h3><p>Booking Status: <strong>${escapeHtml(bookingStatus || "pending")}</strong></p></div>
          <strong class="customer-booking-progress__percentage">${percentage}%</strong>
        </div>
        <progress class="customer-booking-progress__bar" value="${percentage}" max="100" aria-label="Booking progress">${percentage}%</progress>
        <p class="customer-booking-progress__count">${completedCount} of ${totalCount} requirements complete</p>
        ${statusMessage}
        <div class="customer-booking-progress__groups">
          ${servicesMarkup}
          ${rentalsMarkup}
        </div>
        <div class="customer-booking-progress__payment">
          <span class="material-symbols-rounded" aria-hidden="true">payments</span>
          <div><strong>Payment</strong><span>${escapeHtml(paymentLabel)}</span></div>
        </div>
        ${blockersMarkup}
      </section>
    `;
  }

  return {
    customerBlockerMessage,
    customerRentalState,
    renderCustomerBookingFulfillment,
    renderCustomerBookingFulfillmentUnavailable
  };
});
