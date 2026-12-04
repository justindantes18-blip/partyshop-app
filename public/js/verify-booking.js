function consumeQrTokenFromUrl() {
    const url = new URL(window.location.href);
    const token = String(url.searchParams.get("token") || "").trim().toLowerCase();
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      const query = url.searchParams.toString();
      history.replaceState(
        {},
        document.title,
        `${url.pathname}${query ? `?${query}` : ""}${url.hash}`
      );
    }
    return /^[a-f0-9]{64}$/.test(token) ? token : "";
  }

  const token = consumeQrTokenFromUrl();

  let currentBooking = null;
  let currentItems = [];
  let currentLinkedSalesOrder = null;
  let releaseSubmitting = false;
  let returnSubmitting = false;
  let paymentSubmitting = false;
  const serviceMutationsInFlight = new Set();
  let pendingServiceConfirmation = null;
  let serviceConfirmationReturnFocus = null;
  let manualPaymentAttemptKey = "";

  function createManualPaymentAttemptKey() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `manual-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function escHtml(value = "") {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function showMessage(type, text) {
    const message = document.getElementById("message");
    message.className = `message ${type}`;
    message.textContent = text;
    message.hidden = false;
  }

  function clearMessage() {
    const message = document.getElementById("message");
    message.className = "message";
    message.textContent = "";
    message.hidden = true;
  }

  async function readJsonResponse(response) {
    return response.json().catch(() => ({}));
  }

  function safeResponseMessage(response, data, fallback) {
    if (response.status === 401) {
      return "Management login required. Sign in as Owner, Admin, or Staff in this browser, then try again.";
    }

    if (response.status === 403) {
      return "This account does not have back-office access.";
    }

    if (response.status === 429) {
      return "Too many verification attempts. Please try again later.";
    }

    return typeof data?.message === "string" && data.message.trim()
      ? data.message
      : fallback;
  }

  function formatDate(dateValue = "") {
    if (!dateValue) return "Not set";

    const date = new Date(`${String(dateValue).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return String(dateValue);

    return date.toLocaleDateString("en-PH", {
      month: "short",
      day: "2-digit",
      year: "numeric"
    });
  }

  function formatTime(timeValue = "") {
    if (!timeValue) return "Not set";

    const cleanTime = String(timeValue).slice(0, 5);
    const [hourRaw, minuteRaw] = cleanTime.split(":");
    const hour = Number(hourRaw);
    const minute = Number(minuteRaw);

    if (Number.isNaN(hour) || Number.isNaN(minute)) return cleanTime;

    const suffix = hour >= 12 ? "PM" : "AM";
    const hour12 = hour % 12 || 12;

    return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
  }

  const STATUS_LABELS = {
pending: "Pending",
pending_release: "Waiting for Delivery",
delivered: "Delivered",
not_delivered: "Waiting for Delivery",
awaiting_return: "Awaiting Return",
pending_return: "Awaiting Return",
due_today: "Return Due Today",
overdue: "Overdue",
returned: "Returned",
completed: "Completed",
not_set: "Not Set"
};

const STATUS_ICONS = {
pending: "schedule",
pending_release: "local_shipping",
delivered: "check_circle",
not_delivered: "lock",
awaiting_return: "assignment_return",
pending_return: "assignment_return",
due_today: "event_available",
overdue: "warning",
returned: "task_alt",
completed: "verified",
not_set: "help"
};

function normalizeStatusKey(status = "") {
return String(status || "not_set")
  .trim()
  .toLowerCase()
  .replace(/\s+/g, "_");
}

function prettifyStatus(status = "") {
const key = normalizeStatusKey(status);
return STATUS_LABELS[key] || key.replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase());
}

function statusBadge(status = "") {
const key = normalizeStatusKey(status);
const icon = STATUS_ICONS[key] || "circle";

return `
  <span class="badge ${escHtml(key)}">
    <span class="material-symbols-outlined">${escHtml(icon)}</span>
    ${escHtml(prettifyStatus(key))}
  </span>
`;
}

function formatMoney(value = 0) {
return `₱${Number(value || 0).toLocaleString("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})}`;
}

function getVerificationFlow(booking = {}) {
const releaseRaw = normalizeStatusKey(booking.release_status || "pending_release");
const returnRaw = normalizeStatusKey(booking.return_status || "");
const computedReturnRaw = normalizeStatusKey(booking.computed_return_status || returnRaw);

const releaseStatus = releaseRaw === "delivered" ? "delivered" : "pending_release";

let returnStatus = "not_delivered";

if (returnRaw === "returned" || computedReturnRaw === "returned") {
  returnStatus = "returned";
} else if (releaseStatus !== "delivered") {
  returnStatus = "not_delivered";
} else if (computedReturnRaw === "due_today") {
  returnStatus = "due_today";
} else if (computedReturnRaw === "overdue") {
  returnStatus = "overdue";
} else {
  returnStatus = "awaiting_return";
}

return {
  releaseStatus,
  returnStatus,
  isReleased: releaseStatus === "delivered",
  isReturned: returnStatus === "returned"
};
}

function renderOperationalServices(
  fulfillment = {},
  {
    deliveryComplete = false,
    eventComplete = false,
    bookingCompleted = false
  } = {}
) {
  const services = Array.isArray(fulfillment.services?.items)
    ? fulfillment.services.items
    : [];
  const section = document.getElementById("service-items-section");
  const list = document.getElementById("service-items-list");

  if (!section || !list) return;

  section.hidden = services.length === 0;
  list.innerHTML = services.map(service => {
    const complete = Boolean(service.complete);
    const canUpdate = deliveryComplete && eventComplete && !bookingCompleted;
    const action = complete ? "reopen" : "complete";
    const actionLabel = complete ? "Reopen" : "Mark Completed";

    return `
      <div class="item-row service-item-row ${complete ? "is-complete" : "is-scheduled"}">
        <span class="service-item-status" aria-hidden="true">
          <span class="material-symbols-outlined">${complete ? "check_circle" : "schedule"}</span>
        </span>
        <div>
          <div class="item-name">${escHtml(service.service_name || "Booked service")}</div>
          <div class="item-meta">${complete ? "Completed" : "Scheduled"}</div>
        </div>
        ${canUpdate
          ? `<button type="button" class="btn ${complete ? "btn-outline" : "btn-primary"} service-action-btn" data-qr-service-action="${action}" data-qr-fulfillment-id="${escHtml(service.id)}">${actionLabel}</button>`
          : `<div class="item-qty">${complete ? "Completed" : "Scheduled"}</div>`}
      </div>
    `;
  }).join("");
}

function setActionButton(button, icon, label, disabled = false) {
if (!button) return;

button.disabled = disabled;
button.innerHTML = `
  <span class="material-symbols-outlined">${escHtml(icon)}</span>
  ${escHtml(label)}
`;
}

function openServiceActionConfirmation(button) {
  const dialog = document.getElementById("service-confirm-dialog");
  const title = document.getElementById("service-confirm-title");
  const message = document.getElementById("service-confirm-message");
  const cancelButton = document.getElementById("service-confirm-cancel");
  const confirmButton = document.getElementById("service-confirm-submit");
  const action = button?.dataset.qrServiceAction;
  const fulfillmentId = button?.dataset.qrFulfillmentId;
  const serviceName = button
    ?.closest(".service-item-row")
    ?.querySelector(".item-name")
    ?.textContent.trim() || "this booked service";

  if (
    !dialog ||
    typeof dialog.showModal !== "function" ||
    !["complete", "reopen"].includes(action) ||
    !fulfillmentId ||
    dialog.open ||
    serviceMutationsInFlight.has(`${action}:${fulfillmentId}`)
  ) return;

  const isReopen = action === "reopen";
  pendingServiceConfirmation = {
    action,
    fulfillmentId,
    button
  };
  serviceConfirmationReturnFocus = button;
  title.textContent = isReopen
    ? "Reopen Service?"
    : "Mark Service Completed?";
  message.textContent = isReopen
    ? `Reopen "${serviceName}" and clear its completion status?`
    : `Confirm that "${serviceName}" has been completed.`;
  setActionButton(
    confirmButton,
    isReopen ? "restart_alt" : "task_alt",
    isReopen ? "Reopen Service" : "Mark Completed",
    false
  );
  cancelButton.disabled = false;
  document.body.classList.add("qr-modal-open");
  dialog.showModal();
  cancelButton.focus();
}

  function allRentalItemsChecked() {
    const checks = Array.from(document.querySelectorAll(".item-check"));
    return checks.length > 0 && checks.every(check => check.checked);
  }

  function allDeliveryItemsChecked() {
    const checks = Array.from(
      document.querySelectorAll(".delivery-item-check")
    );
    return checks.every(check => check.checked);
  }

  function readReturnQuantity(input) {
    const raw = String(input?.value ?? "").trim();

    if (!/^\d+$/.test(raw)) return null;

    const quantity = Number(raw);
    return Number.isSafeInteger(quantity) ? quantity : null;
  }

  function validateReturnAccounting({ showErrors = true } = {}) {
    const rows = Array.from(
      document.querySelectorAll(".return-item-row[data-booking-item-id]")
    );
    const items = [];
    let valid = rows.length > 0;

    rows.forEach((row) => {
      const releasedQty = Number(row.dataset.releasedQty);
      const damagedInput = row.querySelector(".return-damaged-input");
      const lostInput = row.querySelector(".return-lost-input");
      const goodOutput = row.querySelector(".return-good-value");
      const errorOutput = row.querySelector(".return-item-error");
      const qtyDamaged = readReturnQuantity(damagedInput);
      const qtyLost = readReturnQuantity(lostInput);
      let errorMessage = "";

      if (qtyDamaged === null || qtyLost === null) {
        errorMessage = "Damaged and lost must be non-negative whole numbers.";
      } else if (qtyDamaged + qtyLost > releasedQty) {
        errorMessage = `Damaged and lost cannot exceed the ${releasedQty} delivered.`;
      }

      const goodReturned = errorMessage
        ? Math.max(0, releasedQty - (qtyDamaged || 0) - (qtyLost || 0))
        : releasedQty - qtyDamaged - qtyLost;

      if (goodOutput) goodOutput.textContent = String(goodReturned);
      [damagedInput, lostInput].forEach((input) => {
        if (input) input.setAttribute("aria-invalid", errorMessage ? "true" : "false");
      });
      row.classList.toggle("has-return-error", Boolean(errorMessage));

      if (errorOutput && showErrors) {
        errorOutput.textContent = errorMessage;
        errorOutput.hidden = !errorMessage;
      }

      if (errorMessage) {
        valid = false;
        return;
      }

      items.push({
        bookingItemId: Number(row.dataset.bookingItemId),
        qty_damaged: qtyDamaged,
        qty_lost: qtyLost
      });
    });

    return { valid, items };
  }

  function getReturnNotes() {
    return (
      document
        .getElementById("return-notes")
        ?.value.trim() || ""
    );
  }

  function clearReturnNotes() {
    const returnNotes =
      document.getElementById("return-notes");

    if (returnNotes) {
      returnNotes.value = "";
    }
  }
  function renderRentalRecoveryInfo(booking = {}, items = []) {
    const method = String(booking.rental_return_method || "").toLowerCase();
    const hasLegacySchedule = !method && Boolean(booking.rental_return_date || booking.rental_return_time);
    if (!["customer_return", "staff_pickup"].includes(method) && !hasLegacySchedule) return "";
    const schedule = method === "staff_pickup"
      ? `Staff Pickup: ${escHtml(formatDate(booking.rental_pickup_date))}, ${escHtml(formatTime(booking.rental_pickup_window_start))}–${escHtml(formatTime(booking.rental_pickup_window_end))} at Event Venue`
      : `${method === "customer_return" ? "Return to Store: " : "Legacy Return Schedule: "}${escHtml(formatDate(booking.rental_return_date))} • ${escHtml(formatTime(booking.rental_return_time))}`;
    return `<div class="info-box"><span>Return Schedule</span><strong>${schedule}</strong></div>`;
  }

  function renderVerification(data) {
    currentBooking = data.booking || {};
    currentItems = (Array.isArray(data.items) ? data.items : [])
      .filter(item => normalizeStatusKey(item.item_type) !== "for_sale");
    currentLinkedSalesOrder = data.linked_sales_order || null;

    const booking = currentBooking;
    const fulfillment = data.fulfillment || {};
    const flow = getVerificationFlow(booking);
    const shopItems = Array.isArray(currentLinkedSalesOrder?.items)
      ? currentLinkedSalesOrder.items
      : [];
    const hasRentals = currentItems.length > 0;
    const hasShopItems = shopItems.length > 0;
    const linkedShopItemsDelivered = !currentLinkedSalesOrder ||
      normalizeStatusKey(currentLinkedSalesOrder.status) === "completed";
    const deliveryComplete = flow.isReleased && linkedShopItemsDelivered;
    const bookingCompleted = normalizeStatusKey(booking.status) === "completed";
    const eventComplete = Boolean(fulfillment.event_timing?.complete);
    const totalAmount = Number(booking.subtotal || booking.amount || 0);
    const amountPaid = Number(booking.amount_paid || 0);
    const hasReportedBalance = booking.balance !== null &&
      booking.balance !== undefined && booking.balance !== "";
    const reportedBalance = Number(booking.balance);
    const balance = Math.max(
      0,
      hasReportedBalance && Number.isFinite(reportedBalance)
        ? reportedBalance
        : totalAmount - amountPaid
    );
    const balanceCents = Math.max(0, Math.round(balance * 100));
    const paymentStatus = String(
      booking.payment_status ||
      (balanceCents === 0 ? "paid" : amountPaid > 0 ? "partially paid" : "unpaid")
    ).replaceAll("_", " ");

    currentBooking.balance = balance;

    renderOperationalServices(fulfillment, {
      deliveryComplete,
      eventComplete,
      bookingCompleted
    });

    document.getElementById("booking-info").innerHTML = `
      <div class="info-box">
        <span>Booking Code</span>
        <strong>${escHtml(booking.booking_code || "Not set")}</strong>
      </div>

      <div class="info-box">
        <span>Customer</span>
        <strong>${escHtml(booking.customer_name || "Customer")}</strong>
      </div>

      <div class="info-box">
        <span>Event Schedule</span>
        <strong>
          ${escHtml(formatDate(booking.event_date))}
          ${escHtml(formatTime(booking.event_start_time))}
          to ${escHtml(formatDate(booking.event_end_date || booking.event_date))}
          ${escHtml(formatTime(booking.event_end_time))}
        </strong>
      </div>

      <div class="info-box" ${renderRentalRecoveryInfo(booking, currentItems) ? "" : "hidden"}>
        <span>Return Schedule</span>
        <strong>${booking.rental_return_method === "staff_pickup"
          ? `Staff Pickup: ${escHtml(formatDate(booking.rental_pickup_date))}, ${escHtml(formatTime(booking.rental_pickup_window_start))}–${escHtml(formatTime(booking.rental_pickup_window_end))} at Event Venue`
          : `${booking.rental_return_method === "customer_return" ? "Return to Store: " : "Legacy Return Schedule: "}${escHtml(formatDate(booking.rental_return_date))} • ${escHtml(formatTime(booking.rental_return_time))}`}</strong>
      </div>

      <div class="info-box">
        <span>Event Type</span>
        <strong>${escHtml(booking.event_type || "Not set")}</strong>
      </div>

      <div class="info-box">
        <span>Total</span>
        <strong>${formatMoney(totalAmount)}</strong>
      </div>

      <div class="info-box">
        <span>Paid</span>
        <strong>${formatMoney(amountPaid)}</strong>
      </div>

      <div class="info-box">
        <span>Balance</span>
        <strong>${formatMoney(balance)}</strong>
      </div>

      <div class="info-box">
        <span>Payment Status</span>
        <strong>${escHtml(paymentStatus)}</strong>
      </div>

    `;

    document.getElementById("release-status").innerHTML = statusBadge(
      deliveryComplete ? "delivered" : "pending_release"
    );
    document.getElementById("operational-delivery-status").innerHTML = statusBadge(
      deliveryComplete ? "delivered" : "pending_release"
    );
    document.getElementById("return-status").innerHTML = statusBadge(flow.returnStatus);
    document.getElementById("return-status-box").hidden = !hasRentals;
    document.getElementById("rental-items-section").hidden = !hasRentals;

    const operationalTitle = document.getElementById("operational-title");
    const operationalDescription = document.getElementById("operational-description");
    const operationalGuidance = document.getElementById("operational-guidance");
    const rentalSectionTitle = document.querySelector("#rental-items-section .panel-section-title");

    if (bookingCompleted) {
      operationalTitle.textContent = "Booking Completed";
      operationalDescription.textContent = "All required event fulfillment has been completed.";
    } else if (deliveryComplete) {
      operationalTitle.textContent = "Post-Event Fulfillment";
      operationalDescription.textContent = "Complete only the services and rental return steps that apply to this booking.";
    } else {
      operationalTitle.textContent = "Event Delivery";
      operationalDescription.textContent = "Confirm the applicable Rental and Shop Items for delivery. Services remain scheduled until completed after the event.";
    }

    if (rentalSectionTitle) {
      rentalSectionTitle.textContent = deliveryComplete ? "Rental Return" : "Rental Items";
    }

    const waitingForEvent = deliveryComplete &&
      !bookingCompleted &&
      !eventComplete;

    operationalGuidance.hidden = !waitingForEvent;
    operationalGuidance.textContent = waitingForEvent
      ? booking.event_end_date && booking.event_end_time
        ? `Available after the event ends on ${formatDate(booking.event_end_date)} at ${formatTime(booking.event_end_time)}.`
        : "Available after the event end date has fully passed."
      : "";

    const paymentPanel = document.getElementById("manual-payment-panel");
    const paymentSummary = document.getElementById("manual-payment-summary");
    const paymentControls = paymentPanel?.querySelectorAll("select, input, textarea, button") || [];

    if (paymentPanel) {
      paymentPanel.hidden = balanceCents === 0 || bookingCompleted;
    }
    paymentControls.forEach(control => {
      control.disabled = balanceCents === 0 || bookingCompleted;
    });

    if (paymentSummary) {
      paymentSummary.innerHTML = `
        <div><span>Total</span><strong>${formatMoney(totalAmount)}</strong></div>
        <div><span>Paid</span><strong>${formatMoney(amountPaid)}</strong></div>
        <div><span>Balance</span><strong>${formatMoney(balance)}</strong></div>
      `;
    }
    const paymentAmountInput = document.getElementById("manual-payment-amount");
    if (paymentAmountInput) {
      paymentAmountInput.max = (balanceCents / 100).toFixed(2);
    }
    if (balanceCents > 0 && !bookingCompleted) {
      setActionButton(
        document.getElementById("manual-payment-btn"),
        "receipt_long",
        "Record Payment",
        false
      );
    }

    const itemsList = document.getElementById("items-list");

    if (hasRentals) {
      itemsList.innerHTML = currentItems.map(item => {
        const releasedQty = Number(item.qty_released || 0);
        const qtyDamaged = Math.max(0, Number(item.qty_damaged || 0));
        const qtyLost = Math.max(0, Number(item.qty_lost || 0));
        const goodReturned = Math.max(0, releasedQty - qtyDamaged - qtyLost);
        const returnClosed = flow.isReturned || bookingCompleted;
        const returnAvailable = deliveryComplete && eventComplete;

        if (returnClosed) {
          return `
            <div class="item-row return-item-row is-complete">
              <span class="service-item-status" aria-hidden="true">
                <span class="material-symbols-outlined">task_alt</span>
              </span>
              <div>
                <div class="item-name">${escHtml(item.item_name || "Unnamed item")}</div>
                <div class="item-meta">Rental return completed.</div>
              </div>
              <div class="item-qty">Returned</div>
            </div>
          `;
        }

        if (deliveryComplete && !eventComplete) {
          return `
            <div class="item-row return-item-row">
              <span class="service-item-status" aria-hidden="true">
                <span class="material-symbols-outlined">schedule</span>
              </span>
              <div>
                <div class="item-name">${escHtml(item.item_name || "Unnamed item")}</div>
                <div class="item-meta">Available for return after the event ends.</div>
              </div>
              <div class="item-qty">Delivered: ${releasedQty}</div>
            </div>
          `;
        }

        return `
        <div
          class="item-row return-item-row"
          data-booking-item-id="${Number(item.booking_item_id)}"
          data-released-qty="${releasedQty}"
        >
        <input type="checkbox" class="item-check${returnAvailable ? "" : " delivery-item-check"}" aria-label="Confirm rental item: ${escHtml(item.item_name || "Unnamed item")}">
          <div>
            <div class="item-name">${escHtml(item.item_name || "Unnamed item")}</div>
            <div class="item-meta">${escHtml(item.category || "Rental item")} ${item.item_type ? `• ${escHtml(item.item_type.replaceAll("_", " "))}` : ""}</div>
            ${returnAvailable ? `
              <div class="return-accounting">
                <label>
                  <span>Damaged</span>
                  <input type="number" class="form-input return-quantity-input return-damaged-input" min="0" max="${releasedQty}" step="1" inputmode="numeric" value="${qtyDamaged}">
                </label>
                <label>
                  <span>Lost / Missing</span>
                  <input type="number" class="form-input return-quantity-input return-lost-input" min="0" max="${releasedQty}" step="1" inputmode="numeric" value="${qtyLost}">
                </label>
                <div class="return-good-summary">
                  <span>Good Returned</span>
                  <strong class="return-good-value">${goodReturned}</strong>
                </div>
                <small class="return-item-error" role="alert" hidden></small>
              </div>
            ` : ""}
          </div>
          <div class="item-qty">${returnAvailable ? `Delivered: ${releasedQty}` : `Qty: ${Number(item.qty || 0)}`}</div>
        </div>
      `;
      }).join("");
    } else {
      itemsList.innerHTML = "";
    }

    const shopItemsSection = document.getElementById("shop-items-section");
    const shopItemsList = document.getElementById("shop-items-list");
    shopItemsSection.hidden = !hasShopItems;
    shopItemsList.innerHTML = hasShopItems
      ? shopItems.map(item => {
          const variant = [item.selected_color, item.selected_size]
            .filter(Boolean)
            .join(" / ");
          const delivered = linkedShopItemsDelivered;

          return `
            <div class="item-row">
              ${delivered
                ? `<span class="shop-item-status" aria-label="Delivered"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span></span>`
                : `<input type="checkbox" class="delivery-item-check" aria-label="Confirm shop item: ${escHtml(item.item_name || "Shop item")}">`}
              <div>
                <div class="item-name">${escHtml(item.item_name || "Shop item")}</div>
                <div class="item-meta">${variant ? `${escHtml(variant)} &bull; ` : ""}No return required.</div>
              </div>
              <div class="item-qty">${delivered ? "Delivered" : `Qty: ${Number(item.qty || 0)}`}</div>
            </div>
          `;
        }).join("")
      : "";

        const deliverBtn = document.getElementById("deliver-btn");
        const returnBtn = document.getElementById("return-btn");
        const returnNotes = document.getElementById("return-notes");

        deliverBtn.hidden = deliveryComplete || bookingCompleted;
        if (!deliverBtn.hidden) {
          setActionButton(deliverBtn, "local_shipping", "Confirm Delivery", false);
        }

        returnBtn.hidden = !hasRentals || !deliveryComplete || !eventComplete || flow.isReturned || bookingCompleted;
        if (!returnBtn.hidden) {
          setActionButton(returnBtn, "assignment_return", "Confirm Return", false);
        }

        if (returnNotes) {
          returnNotes.disabled = returnBtn.hidden;
          returnNotes.placeholder = "Optional notes for returned items";
        }

        document.getElementById("return-notes-group").hidden = returnBtn.hidden;
        document.getElementById("staff-authorization-group").hidden = bookingCompleted;
        document.getElementById("operational-form-spacer").hidden = bookingCompleted;
        document.getElementById("operational-actions").hidden =
          deliverBtn.hidden && returnBtn.hidden;

    document.getElementById("loading").hidden = true;
    document.getElementById("verify-content").hidden = false;
  }

  async function loadVerification(options = {}) {
    const keepMessage = Boolean(options.keepMessage);

    if (!keepMessage) {
      clearMessage();
    }

    if (!token) {
      document.getElementById("loading").hidden = true;
      document.getElementById("verify-content").hidden = true;
      showMessage("error", "Invalid or missing QR code.");
      return;
    }

    try {
      const response = await fetch(`/api/booking-verification/${encodeURIComponent(token)}`);
      const data = await readJsonResponse(response);

      if (!response.ok) {
        document.getElementById("loading").hidden = true;
        document.getElementById("verify-content").hidden = true;
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to load verification details.")
        );
        return;
      }

      renderVerification(data);
    } catch (error) {
      console.error(error);
      document.getElementById("loading").hidden = true;
      showMessage("error", "Unable to connect to the server.");
    }
  }

  async function markReleased() {
    if (releaseSubmitting) return;
    clearMessage();

    const flow = getVerificationFlow(currentBooking || {});
    const linkedShopItemsDelivered = !currentLinkedSalesOrder ||
      normalizeStatusKey(currentLinkedSalesOrder.status) === "completed";

    if (flow.isReleased && linkedShopItemsDelivered) {
      showMessage("success", "This event delivery is already confirmed.");
      return;
    }

    if (!allDeliveryItemsChecked()) {
      showMessage("error", "Please check all applicable Rental and Shop Items before confirming Delivery.");
      return;
    }

    const btn = document.getElementById("deliver-btn");
    releaseSubmitting = true;
    setActionButton(btn, "hourglass_top", "Updating...", true);

    try {
      const response = await fetch(`/api/booking-verification/${encodeURIComponent(token)}/deliver`, {
        method: "POST"
      });

      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to confirm Delivery.")
        );
        setActionButton(btn, "local_shipping", "Confirm Delivery", false);
        return;
      }

      showMessage("success", data.message || "Event delivery confirmed. Post-event fulfillment is now available.");
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      setActionButton(btn, "local_shipping", "Confirm Delivery", false);
    } finally {
      releaseSubmitting = false;
    }
  }

  async function markReturned() {
    if (returnSubmitting) return;
    clearMessage();

    if (!allRentalItemsChecked()) {
      showMessage("error", "Please check all rental items before confirming return.");
      return;
    }

    const returnAccounting = validateReturnAccounting();

    if (!returnAccounting.valid) {
      showMessage(
        "error",
        "Correct the damaged or lost quantities before confirming return."
      );
      return;
    }

    const returnNotes = getReturnNotes();

    const btn = document.getElementById("return-btn");
    returnSubmitting = true;
    btn.disabled = true;
    btn.innerHTML = `<span class="material-symbols-outlined">hourglass_top</span> Updating...`;

    try {
      const response = await fetch(`/api/booking-verification/${encodeURIComponent(token)}/return`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          return_notes: returnNotes,
          return_items: returnAccounting.items
        })
      });

      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to confirm the return.")
        );
        btn.disabled = false;
        btn.innerHTML = `<span class="material-symbols-outlined">assignment_return</span> Confirm Return`;
        return;
      }

      showMessage("success", data.message || "Booking return confirmed successfully.");
      clearReturnNotes();
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      btn.disabled = false;
      btn.innerHTML = `<span class="material-symbols-outlined">assignment_return</span> Confirm Return`;
    } finally {
      returnSubmitting = false;
    }
  }

  async function recordManualPayment() {
    if (paymentSubmitting) return;
    clearMessage();

    const paymentPanel = document.getElementById("manual-payment-panel");
    const trustedBalanceCents = Math.max(
      0,
      Math.round(Number(currentBooking?.balance || 0) * 100)
    );

    if (paymentPanel?.hidden || trustedBalanceCents === 0) {
      showMessage("error", "This booking has no outstanding balance.");
      return;
    }

    const paymentMethod = document.getElementById("manual-payment-method")?.value || "";
    const amountReceived = Number(document.getElementById("manual-payment-amount")?.value || 0);
    const referenceNumber = document.getElementById("manual-payment-reference")?.value.trim() || "";
    const paymentNotes = document.getElementById("manual-payment-notes")?.value.trim() || "";

    if (!Number.isFinite(amountReceived) || amountReceived <= 0) {
      showMessage("error", "Please enter a valid amount received.");
      return;
    }

    const btn = document.getElementById("manual-payment-btn");
    if (!manualPaymentAttemptKey) {
      manualPaymentAttemptKey = createManualPaymentAttemptKey();
    }
    paymentSubmitting = true;
    setActionButton(btn, "hourglass_top", "Recording...", true);

    try {
      const response = await fetch(`/api/booking-verification/${encodeURIComponent(token)}/manual-payment`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          payment_method: paymentMethod,
          amount_received: amountReceived,
          reference_number: referenceNumber,
          payment_notes: paymentNotes,
          idempotency_key: manualPaymentAttemptKey
        })
      });

      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to record the manual payment.")
        );
        setActionButton(btn, "receipt_long", "Record Payment", false);
        return;
      }

      showMessage("success", data.message || "Manual payment recorded successfully.");
      document.getElementById("manual-payment-amount").value = "";
      document.getElementById("manual-payment-reference").value = "";
      document.getElementById("manual-payment-notes").value = "";
      manualPaymentAttemptKey = "";
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      setActionButton(btn, "receipt_long", "Record Payment", false);
    } finally {
      paymentSubmitting = false;
    }
  }

  async function updateQrServiceFulfillment(action, fulfillmentId, button) {
    const requestKey = `${action}:${fulfillmentId}`;
    if (serviceMutationsInFlight.has(requestKey)) return;

    clearMessage();
    serviceMutationsInFlight.add(requestKey);
    const originalLabel = action === "reopen" ? "Reopen" : "Mark Completed";
    setActionButton(button, "hourglass_top", "Updating...", true);

    const endpoint =
      `/api/booking-verification/${encodeURIComponent(token)}` +
      `/service-fulfillments/${encodeURIComponent(fulfillmentId)}/${action}`;

    try {
      const response = await fetch(endpoint, { method: "POST" });
      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to update service fulfillment.")
        );
        setActionButton(button, action === "reopen" ? "restart_alt" : "task_alt", originalLabel, false);
        return;
      }

      showMessage("success", data.message || "Service fulfillment updated.");
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      setActionButton(button, action === "reopen" ? "restart_alt" : "task_alt", originalLabel, false);
    } finally {
      serviceMutationsInFlight.delete(requestKey);
    }
  }

  document.getElementById("service-items-list")?.addEventListener("click", event => {
    const serviceAction = event.target.closest("[data-qr-service-action]");
    if (serviceAction) {
      openServiceActionConfirmation(serviceAction);
    }
  });

  const serviceConfirmDialog = document.getElementById("service-confirm-dialog");
  const serviceConfirmCancel = document.getElementById("service-confirm-cancel");
  const serviceConfirmSubmit = document.getElementById("service-confirm-submit");

  serviceConfirmCancel?.addEventListener("click", () => {
    if (serviceConfirmDialog?.open) serviceConfirmDialog.close("cancel");
  });

  serviceConfirmSubmit?.addEventListener("click", () => {
    const confirmation = pendingServiceConfirmation;
    if (!confirmation || !serviceConfirmDialog?.open) return;

    pendingServiceConfirmation = null;
    serviceConfirmSubmit.disabled = true;
    serviceConfirmDialog.close("confirm");
    updateQrServiceFulfillment(
      confirmation.action,
      confirmation.fulfillmentId,
      confirmation.button
    );
  });

  serviceConfirmDialog?.addEventListener("close", () => {
    const returnFocus = serviceConfirmationReturnFocus;
    pendingServiceConfirmation = null;
    serviceConfirmationReturnFocus = null;
    document.body.classList.remove("qr-modal-open");
    if (serviceConfirmCancel) serviceConfirmCancel.disabled = false;
    if (serviceConfirmSubmit) serviceConfirmSubmit.disabled = false;
    if (returnFocus?.isConnected) returnFocus.focus();
  });

  document.getElementById("deliver-btn")?.addEventListener("click", markReleased);
  document.getElementById("return-btn")?.addEventListener("click", markReturned);
  document.getElementById("manual-payment-btn")?.addEventListener("click", recordManualPayment);
  document.getElementById("items-list")?.addEventListener("input", event => {
    if (event.target.matches(".return-quantity-input")) {
      validateReturnAccounting();
    }
  });

  loadVerification();
