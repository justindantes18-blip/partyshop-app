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
  let currentFulfillment = null;
  let releaseSubmitting = false;
  let returnSubmitting = false;
  let paymentSubmitting = false;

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
delivered: "Released",
not_delivered: "Not Yet Released",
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

function renderQrFulfillment(fulfillment = {}) {
const container = document.getElementById("booking-fulfillment");
if (!container) return;

currentFulfillment = fulfillment;
const percentage = Math.max(0, Math.min(100, Number(fulfillment.percentage || 0)));
const services = Array.isArray(fulfillment.services?.items) ? fulfillment.services.items : [];
const rentals = Array.isArray(fulfillment.rentals?.items) ? fulfillment.rentals.items : [];
const blockers = Array.isArray(fulfillment.blockers) ? fulfillment.blockers : [];
const bookingCompleted = normalizeStatusKey(fulfillment.booking_status) === "completed";

const serviceRows = services.length
  ? services.map(service => `<li class="booking-fulfillment-item ${service.complete ? "is-complete" : "is-pending"}">
      <span class="material-symbols-outlined" aria-hidden="true">${service.complete ? "check_circle" : "radio_button_unchecked"}</span>
      <div><strong>${escHtml(service.service_name || "Booked service")}</strong><small>${service.complete ? "Completed" : "Scheduled"}</small></div>
      ${bookingCompleted ? "" : `<button type="button" class="btn btn-outline" data-qr-service-action="${service.complete ? "reopen" : "complete"}" data-qr-fulfillment-id="${escHtml(service.id)}">${service.complete ? "Reopen" : "Mark Completed"}</button>`}
    </li>`).join("")
  : `<li class="booking-fulfillment-empty">No booked services.</li>`;

const rentalRows = rentals.length
  ? rentals.map(item => `<li class="booking-fulfillment-item ${item.complete ? "is-complete" : "is-pending"}">
      <span class="material-symbols-outlined" aria-hidden="true">${item.complete ? "check_circle" : "assignment_return"}</span>
      <div><strong>${escHtml(`${Number(item.quantity || 0)} ${item.item_name || "Rental item"}`)}</strong><small>${item.complete ? "Returned" : item.qty_released > 0 ? "Awaiting full return" : "Awaiting release and return"}</small></div>
    </li>`).join("")
  : `<li class="booking-fulfillment-empty">No rental requirements.</li>`;

const blockersHtml = blockers.length
  ? `<ul class="booking-fulfillment-blockers">${blockers.map(blocker => `<li>${escHtml(blocker.message || "Requirement incomplete.")}</li>`).join("")}</ul>`
  : `<p class="booking-fulfillment-ready">All required fulfillment is complete.</p>`;

const completionHtml = fulfillment.ready_to_complete
  ? `<div class="booking-fulfillment-complete"><strong>Ready to Complete</strong><button type="button" class="btn btn-primary" data-qr-complete-booking>Complete Booking</button></div>`
  : bookingCompleted
    ? `<p class="booking-fulfillment-ready">This Booking is completed.</p>`
    : `<p class="booking-fulfillment-empty">Booking remains Confirmed until every requirement is complete.</p>`;

container.innerHTML = `<div class="booking-fulfillment">
  <div class="booking-fulfillment-summary">
    <div><strong>${percentage}%</strong><span>${Number(fulfillment.completed_count || 0)} of ${Number(fulfillment.total_count || 0)} requirements complete</span></div>
    <progress class="booking-fulfillment-progress" aria-label="Booking fulfillment progress" value="${percentage}" max="100">${percentage}%</progress>
  </div>
  <div class="booking-fulfillment-columns">
    <section><h5>Services <span>${Number(fulfillment.services?.completed_count || 0)} / ${Number(fulfillment.services?.total_count || 0)}</span></h5><ul>${serviceRows}</ul></section>
    <section><h5>Rentals <span>${Number(fulfillment.rentals?.completed_count || 0)} / ${Number(fulfillment.rentals?.total_count || 0)}</span></h5><ul>${rentalRows}</ul></section>
  </div>
  <div class="booking-fulfillment-meta">
    <span><strong>Payment:</strong> ${escHtml(fulfillment.payment?.required ? (fulfillment.payment.complete ? "Fully settled" : `${formatMoney(fulfillment.payment.balance)} remaining`) : "No amount due")}</span>
    <span><strong>Event:</strong> ${escHtml(fulfillment.event_timing?.label || "Schedule unavailable")}</span>
  </div>
  <div class="booking-fulfillment-left"><h5>What's Left?</h5>${blockersHtml}</div>
  ${completionHtml}
</div>`;
}

function setActionButton(button, icon, label, disabled = false) {
if (!button) return;

button.disabled = disabled;
button.innerHTML = `
  <span class="material-symbols-outlined">${escHtml(icon)}</span>
  ${escHtml(label)}
`;
}

  function allItemsChecked() {
    const checks = Array.from(document.querySelectorAll(".item-check"));
    return checks.length > 0 && checks.every(check => check.checked);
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
        errorMessage = `Damaged and lost cannot exceed the ${releasedQty} released.`;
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
  function renderVerification(data) {
    currentBooking = data.booking || {};
    currentItems = (Array.isArray(data.items) ? data.items : [])
      .filter(item => normalizeStatusKey(item.item_type) !== "for_sale");

    const booking = currentBooking;
    const flow = getVerificationFlow(booking);

    renderQrFulfillment(data.fulfillment || {});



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
          ${booking.event_end_date && booking.event_end_date !== booking.event_date ? ` to ${escHtml(formatDate(booking.event_end_date))}` : ""}
          • ${escHtml(formatTime(booking.event_start_time))}
        </strong>
      </div>

      <div class="info-box">
        <span>Return Schedule</span>
        <strong>${escHtml(formatDate(booking.rental_return_date))} • ${escHtml(formatTime(booking.rental_return_time))}</strong>
      </div>

      <div class="info-box">
        <span>Event Type</span>
        <strong>${escHtml(booking.event_type || "Not set")}</strong>
      </div>

    `;

    document.getElementById("release-status").innerHTML = statusBadge(flow.releaseStatus);
    document.getElementById("return-status").innerHTML = statusBadge(flow.returnStatus);

    const totalAmount = Number(booking.subtotal || booking.amount || 0);
    const amountPaid = Number(booking.amount_paid || 0);
    const balance = Number(booking.balance ?? Math.max(0, totalAmount - amountPaid));
    const paymentSummary = document.getElementById("manual-payment-summary");
    if (paymentSummary) {
      paymentSummary.innerHTML = `
        <div><span>Total</span><strong>${formatMoney(totalAmount)}</strong></div>
        <div><span>Paid</span><strong>${formatMoney(amountPaid)}</strong></div>
        <div><span>Balance</span><strong>${formatMoney(balance)}</strong></div>
      `;
    }

    const itemsList = document.getElementById("items-list");

    if (!currentItems.length) {
      itemsList.innerHTML = `<div class="empty">No rental items found for this booking.</div>`;
    } else {
      itemsList.innerHTML = currentItems.map(item => {
        const releasedQty = Number(item.qty_released || 0);
        const qtyDamaged = Math.max(0, Number(item.qty_damaged || 0));
        const qtyLost = Math.max(0, Number(item.qty_lost || 0));
        const goodReturned = Math.max(0, releasedQty - qtyDamaged - qtyLost);
        const returnInputsDisabled = !flow.isReleased || flow.isReturned;

        return `
        <div
          class="item-row return-item-row"
          data-booking-item-id="${Number(item.booking_item_id)}"
          data-released-qty="${releasedQty}"
        >
        <input type="checkbox" class="item-check" aria-label="Accounted: ${escHtml(item.item_name || "Unnamed item")}" ${flow.isReturned ? "checked disabled" : ""}>
          <div>
            <div class="item-name">${escHtml(item.item_name || "Unnamed item")}</div>
            <div class="item-meta">${escHtml(item.category || "Rental item")} ${item.item_type ? `• ${escHtml(item.item_type.replaceAll("_", " "))}` : ""}</div>
            ${flow.isReleased ? `
              <div class="return-accounting">
                <label>
                  <span>Damaged</span>
                  <input type="number" class="form-input return-quantity-input return-damaged-input" min="0" max="${releasedQty}" step="1" inputmode="numeric" value="${qtyDamaged}" ${returnInputsDisabled ? "disabled" : ""}>
                </label>
                <label>
                  <span>Lost / Missing</span>
                  <input type="number" class="form-input return-quantity-input return-lost-input" min="0" max="${releasedQty}" step="1" inputmode="numeric" value="${qtyLost}" ${returnInputsDisabled ? "disabled" : ""}>
                </label>
                <div class="return-good-summary">
                  <span>Good Returned</span>
                  <strong class="return-good-value">${goodReturned}</strong>
                </div>
                <small class="return-item-error" role="alert" hidden></small>
              </div>
            ` : ""}
          </div>
          <div class="item-qty">${flow.isReleased ? `Released: ${releasedQty}` : `Qty: ${Number(item.qty || 0)}`}</div>
        </div>
      `;
      }).join("");
    }

        const deliverBtn = document.getElementById("deliver-btn");
        const returnBtn = document.getElementById("return-btn");
        const returnNotes = document.getElementById("return-notes");

        if (flow.isReleased) {
          setActionButton(deliverBtn, "check_circle", "Already Released", true);
        } else {
          setActionButton(deliverBtn, "local_shipping", "Confirm Release", false);
        }

        if (!flow.isReleased) {
          setActionButton(returnBtn, "lock", "Available After Release", true);
        } else if (flow.isReturned) {
          setActionButton(returnBtn, "task_alt", "Already Returned", true);
        } else {
          setActionButton(returnBtn, "assignment_return", "Confirm Return", false);
        }

        if (returnNotes) {
          returnNotes.disabled = !flow.isReleased || flow.isReturned;
          returnNotes.placeholder = !flow.isReleased
            ? "Return notes will be Available After Release."
            : flow.isReturned
              ? "This booking has already been returned."
              : "Optional notes for returned items";
        }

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

    if (flow.isReleased) {
      showMessage("success", "This booking is already release confirmed.");
      return;
    }

    if (!allItemsChecked()) {
      showMessage("error", "Please check all rental items before confirming this booking release.");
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
          safeResponseMessage(response, data, "Unable to confirm the release.")
        );
        setActionButton(btn, "local_shipping", "Confirm Release", false);
        return;
      }

      showMessage("success", data.message || "Booking release confirmed. Return tracking is now available.");
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      setActionButton(btn, "local_shipping", "Confirm Release", false);
    } finally {
      releaseSubmitting = false;
    }
  }

  async function markReturned() {
    if (returnSubmitting) return;
    clearMessage();

    if (!allItemsChecked()) {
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

    const paymentMethod = document.getElementById("manual-payment-method")?.value || "";
    const amountReceived = Number(document.getElementById("manual-payment-amount")?.value || 0);
    const referenceNumber = document.getElementById("manual-payment-reference")?.value.trim() || "";
    const paymentNotes = document.getElementById("manual-payment-notes")?.value.trim() || "";

    if (!Number.isFinite(amountReceived) || amountReceived <= 0) {
      showMessage("error", "Please enter a valid amount received.");
      return;
    }

    const btn = document.getElementById("manual-payment-btn");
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
          payment_notes: paymentNotes
        })
      });

      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to record the manual payment.")
        );
        setActionButton(btn, "receipt_long", "Record Manual Payment", false);
        return;
      }

      showMessage("success", data.message || "Manual payment recorded successfully.");
      document.getElementById("manual-payment-amount").value = "";
      document.getElementById("manual-payment-reference").value = "";
      document.getElementById("manual-payment-notes").value = "";
      await loadVerification({ keepMessage: true });
      setActionButton(btn, "receipt_long", "Record Manual Payment", false);
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
      setActionButton(btn, "receipt_long", "Record Manual Payment", false);
    } finally {
      paymentSubmitting = false;
    }
  }

  async function updateQrFulfillment(action, fulfillmentId = "") {
    clearMessage();
    const completingBooking = action === "complete-booking";
    const endpoint = completingBooking
      ? `/api/booking-verification/${encodeURIComponent(token)}/complete`
      : `/api/booking-verification/${encodeURIComponent(token)}/service-fulfillments/${encodeURIComponent(fulfillmentId)}/${action}`;

    try {
      const response = await fetch(endpoint, { method: "POST" });
      const data = await readJsonResponse(response);

      if (!response.ok) {
        showMessage(
          "error",
          safeResponseMessage(response, data, "Unable to update Booking fulfillment.")
        );
        if (data.fulfillment) renderQrFulfillment(data.fulfillment);
        return;
      }

      showMessage("success", data.message || "Booking fulfillment updated.");
      await loadVerification({ keepMessage: true });
    } catch (error) {
      console.error(error);
      showMessage("error", "Unable to connect to the server.");
    }
  }

  document.getElementById("booking-fulfillment")?.addEventListener("click", event => {
    const serviceAction = event.target.closest("[data-qr-service-action]");
    if (serviceAction) {
      const action = serviceAction.dataset.qrServiceAction;
      const prompt = action === "reopen"
        ? "Reopen this service and clear its completion record?"
        : "Mark this booked service as completed?";
      if (window.confirm(prompt)) {
        updateQrFulfillment(action, serviceAction.dataset.qrFulfillmentId);
      }
      return;
    }

    if (event.target.closest("[data-qr-complete-booking]") && window.confirm("Complete this Booking after the server verifies all requirements?")) {
      updateQrFulfillment("complete-booking");
    }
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
