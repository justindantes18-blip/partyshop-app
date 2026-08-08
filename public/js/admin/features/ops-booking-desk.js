// Shared operational Booking loading, filtering, review, calendar, and cancellation handling.

function bookingOverlapsDateRange(booking, range) {
  if (!range) return true;

  const bookingStart = parseFlexibleDate(firstValue(booking, ["event_date", "date"]), false);
  const bookingEnd = parseFlexibleDate(firstValue(booking, ["event_end_date", "event_date", "date"]), true);

  if (!bookingStart) return false;

  const effectiveEnd = bookingEnd || bookingStart;

  return bookingStart <= range.end && effectiveEnd >= range.start;
}

function updateBookingTabs(activeStatus) {
  $all("[data-booking-status]").forEach((tab) => {
    tab.classList.toggle("is-active", (tab.dataset.bookingStatus || "") === activeStatus);
  });
}

async function loadBookings() {
  const data = await fetchFirstAvailable([API.bookings], []);
  appState.data.bookings = asArray(data);
  renderBookings();
  renderBookingCalendar();
  return appState.data.bookings;
}

function isUpcomingBooking(booking) {
  const d = toDate(firstValue(booking, ["event_date", "date"]));
  const status = normalize(firstValue(booking, ["status", "booking_status"]));

  if (!d || ["awaiting_payment", "cancelled", "canceled", "completed"].includes(status)) {
    return false;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const eventDate = new Date(d);
  eventDate.setHours(0, 0, 0, 0);

  const threeDaysFromNow = new Date(today);
  threeDaysFromNow.setDate(today.getDate() + 3);

  return eventDate >= today && eventDate <= threeDaysFromNow;
}

function renderBookings() {
  const bookings = appState.data.bookings;
  populateSelect("bookingEventFilter", bookings.map((b) => firstValue(b, ["event_type", "type"])), "All Types");
  populateSelect("bookingPaymentFilter", bookings.map((b) => firstValue(b, ["payment_status"])), "All Statuses");

  const now = new Date();
  setText("bookTotalBookings", formatCount(bookings.length));
  setText("bookUpcomingEvents", formatCount(bookings.filter(isUpcomingBooking).length));
  setText("bookConfirmedBookings", formatCount(bookings.filter((b) => normalize(firstValue(b, ["status", "booking_status"])) === "confirmed").length));
  setText("bookCompletedEvents", formatCount(bookings.filter((b) => normalize(firstValue(b, ["status", "booking_status"])) === "completed").length));
  setText("bookCancelledBookings", formatCount(bookings.filter((b) => ["cancelled", "canceled"].includes(normalize(firstValue(b, ["status", "booking_status"])))).length));

  const eventFilter = $("#bookingEventFilter")?.value || "";
  const paymentFilter = $("#bookingPaymentFilter")?.value || "";
  const dateFilter = $("#bookingDateFilter")?.value || "";
  const dateRange = parseBookingDateRange(dateFilter);
  const query = $("#bookingSearch")?.value || "";
  const active = appState.activeBookingStatus;

  const filtered = bookings.filter((b) => {
    const bookingStatus = normalize(firstValue(b, ["status", "booking_status"]));
    if (active && !bookingMatchesRentalTab(b, active, bookingStatus)) return false;
    if (!bookingOverlapsDateRange(b, dateRange)) return false;
    if (!filterValueMatches(firstValue(b, ["event_type", "type"]), eventFilter)) return false;
    if (!filterValueMatches(firstValue(b, ["payment_status"]), paymentFilter)) return false;
    return textMatches(b, query, ["booking_code", "reference_code", "customer_name", "contact_number", "phone", "mobile_number", "event_type", "package_name", "status", "payment_status", "event_date"]);
  });

  const body = $("#bookingsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((b) => {
    const amountPaid = Number(firstValue(b, ["amount_paid", "paid_amount"], 0));
    const total = Number(firstValue(b, ["total_amount", "subtotal", "amount", "balance_after"], 0));
    const paymentText = total && amountPaid && amountPaid < total ? `${formatPeso(amountPaid)} of ${formatPeso(total)}` : formatPeso(amountPaid || total || 0);
    const time = formatTime(firstValue(b, ["event_start_time", "start_time", "time"]));
    const pendingReason = getBookingPendingReason(b);
    const reasonLine = shouldShowBookingReason(b) ? `<span class="booking-reason ${esc(pendingReason.level)}">${esc(pendingReason.text)}</span>` : "";
    const packageDisplay = splitPackageAndVenue(firstValue(b, ["package_name"], ""));
    return `
      <tr>
        <td class="code">${esc(getBookingCode(b))}</td>
        <td>${esc(getBookingCustomer(b))}<br><small>${esc(firstValue(b, ["contact_number", "phone", "mobile_number"], ""))}</small></td>
        <td>${esc(firstValue(b, ["event_type", "type"], "—"))}<br><small>${esc(firstValue(b, ["event_name", "notes", "event_theme"], ""))}</small></td>
        <td>${esc(formatDate(firstValue(b, ["event_date", "date"])))}<br><small>${esc(time)}</small></td>
        <td>${esc(packageDisplay.packageName)}<br><small>${esc(firstValue(b, ["service_count", "items_count", "included_services"], ""))}</small></td>
        <td>${badge(firstValue(b, ["payment_status"], "—"))}<br>${paymentText}</td>
        <td>${badge(firstValue(b, ["status", "booking_status"], "—"))}${hasPendingCancellation(b) ? `<br><span class="status pending">Cancellation Requested</span>` : ""}${reasonLine}</td>
        <td>${bookingActions(b)}</td>
      </tr>`;
  }).join("") : emptyRow(8, "bookings", bookings.length ? "filtered" : "empty");
}

function bookingMatchesRentalTab(booking, active, bookingStatus = normalize(firstValue(booking, ["status", "booking_status"]))) {
  const releaseStatus = normalize(firstValue(booking, ["release_status"], ""));
  const returnStatus = normalize(firstValue(booking, ["return_status"], ""));
  const returnDate = dateKey(firstValue(booking, ["rental_return_date", "event_end_date", "event_date"], ""));
  const today = dateKey(new Date());
  const cancelled = ["cancelled", "canceled"].includes(bookingStatus);

  if (active === "upcoming") return isUpcomingBooking(booking);
  if (active === "for_release") return !cancelled && ["confirmed", "partial", "paid"].includes(normalize(firstValue(booking, ["payment_status"], ""))) && !["delivered", "released"].includes(releaseStatus);
  if (active === "active_rentals") return !cancelled && ["delivered", "released"].includes(releaseStatus) && !["returned", "completed"].includes(returnStatus);
  if (active === "due_today") return !cancelled && returnDate === today && !["returned", "completed"].includes(returnStatus);
  if (active === "overdue_returns") return !cancelled && returnDate && returnDate < today && !["returned", "completed"].includes(returnStatus);
  if (active === "returned") return ["returned", "completed"].includes(returnStatus);
  if (active === "cancelled") return cancelled;
  return bookingStatus === active;
}

function bookingActions(booking) {
  const id = firstValue(booking, ["id", "booking_id"], "");
  const review = hasPendingCancellation(booking)
    ? `<button type="button" class="row-action danger" data-review-cancellation="${esc(id)}">Review Cancellation</button>`
    : "";
  return `<div class="row-actions"><button type="button" class="row-action" data-open-booking="${esc(id)}">View</button>${review}</div>`;
}

function hasPendingCancellation(booking) {
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"], ""));
  const reason = firstValue(booking, ["cancellation_reason", "cancel_reason", "customer_cancellation_reason"], "");
  return cancellationStatus === "pending" && Boolean(String(reason || "").trim());
}

function formatPaymentOption(value) {
  const raw = String(value || "").trim().toLowerCase();

  if (raw === "20_percent") return "20% Down Payment";
  if (raw === "50_percent") return "50% Down Payment";
  if (raw === "full") return "Full Payment";

  return String(value || "Not provided")
    .replaceAll("_", " ")
    .replace(/\b\w/g, char => char.toUpperCase());
}

function splitPackageAndVenue(value) {
  const raw = String(value || "").trim();

  if (!raw) {
    return {
      packageName: "Not provided",
      extractedVenue: ""
    };
  }

  const venueMatch = raw.match(/\bVenue\s*:\s*/i);

  if (!venueMatch) {
    return {
      packageName: raw,
      extractedVenue: ""
    };
  }

  const index = venueMatch.index;
  const labelLength = venueMatch[0].length;

  return {
    packageName: raw.slice(0, index).trim() || "Not provided",
    extractedVenue: raw.slice(index + labelLength).trim()
  };
}

function getBookingPendingReason(booking) {
  const status = normalize(firstValue(booking, ["status", "booking_status"]));
  const paymentStatus = normalize(firstValue(booking, ["payment_status"]));
  const releaseStatus = normalize(firstValue(booking, ["release_status"]));
  const returnStatus = normalize(firstValue(booking, ["return_status"]));
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"]));
  const eventDate = parseFlexibleDate(firstValue(booking, ["event_date", "date"]), false);
  const eventEndDate = parseFlexibleDate(firstValue(booking, ["event_end_date", "event_date", "date"]), true);
  const rentalReturnDate = parseFlexibleDate(firstValue(booking, ["rental_return_date"]), false);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (cancellationStatus === "pending") return { text: "Cancellation request is pending staff review.", level: "warning" };
  if (status === "cancelled" || status === "canceled") return { text: "Booking was cancelled.", level: "danger" };
  if (status === "completed") return { text: "Event completed and required return process is done.", level: "success" };
  if (paymentStatus === "unpaid") return { text: "Waiting for customer payment.", level: "warning" };
  if (paymentStatus === "partial") return { text: "Partial payment received. Remaining balance is not yet fully paid.", level: "warning" };
  if (status === "pending") return { text: "Booking is pending confirmation.", level: "warning" };
  if (eventDate && eventDate > today) return { text: "Event is upcoming.", level: "info" };
  if (eventEndDate && eventEndDate > today) return { text: "Event is in progress or spans multiple days.", level: "info" };
  if (!["delivered", "released"].includes(releaseStatus)) return { text: "Waiting for staff release/delivery scan.", level: "warning" };
  if (["delivered", "released"].includes(releaseStatus) && returnStatus !== "returned") {
    if (rentalReturnDate) {
      if (rentalReturnDate < today) return { text: "Items were delivered, but rental items are overdue for return.", level: "danger" };
      if (rentalReturnDate.getTime() === today.getTime()) return { text: "Items were delivered. Rental return is due today.", level: "warning" };
    }
    return { text: "Items were delivered, but rental items are not yet returned.", level: "warning" };
  }
  if (returnStatus === "returned") return { text: "Rental items returned. Waiting for system completion if needed.", level: "info" };
  return { text: "Booking is still in progress.", level: "info" };
}

function shouldShowBookingReason(booking) {
  const status = normalize(firstValue(booking, ["status", "booking_status"]));
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"]));
  const releaseStatus = normalize(firstValue(booking, ["release_status"]));
  const returnStatus = normalize(firstValue(booking, ["return_status"]));
  return status !== "completed" || cancellationStatus === "pending" || returnStatus !== "returned" || !["delivered", "released"].includes(releaseStatus);
}

function findBookingById(id) {
  return appState.data.bookings.find((booking) => {
    return String(firstValue(booking, ["id", "booking_id"], "")) === String(id);
  });
}

function detailItem(label, value, valueHtml = "") {
  return `<div><small>${esc(label)}</small><strong>${valueHtml || esc(value || "—")}</strong></div>`;
}

function detailList(items) {
  return `<div class="booking-detail-list">${items.map(([label, value, html]) => detailItem(label, value, html)).join("")}</div>`;
}

function getReceiptItems(receiptData) {
  return asArray(receiptData?.items || receiptData?.booking_items || receiptData?.receipt?.items || receiptData?.data?.items);
}

function findRelatedCustomRequest(booking) {
  const bookingCustomerId = String(firstValue(booking, ["customer_id", "user_id"], ""));
  const bookingCustomer = normalize(getBookingCustomer(booking));
  const bookingEvent = normalize(firstValue(booking, ["event_type", "type"], ""));
  const bookingDate = dateKey(firstValue(booking, ["event_date", "date"]));
  return appState.data.requests.find((request) => {
    const requestCustomerId = String(firstValue(request, ["customer_id", "user_id"], ""));
    const requestCustomer = normalize(firstValue(request, ["customer_name", "customer", "name"], ""));
  const requestEvent = normalize(firstValue(request, ["event_type"], ""));
    const requestDate = dateKey(firstValue(request, ["event_date", "requested_date", "date"]));
    const customerMatch = bookingCustomerId && requestCustomerId ? bookingCustomerId === requestCustomerId : bookingCustomer && requestCustomer && bookingCustomer === requestCustomer;
    const eventMatch = !bookingEvent || !requestEvent || bookingEvent === requestEvent;
    const bookingMatch = String(firstValue(request, ["booking_id"], "")) === String(firstValue(booking, ["id", "booking_id"], ""));
    const dateMatch = !bookingDate || !requestDate || bookingDate === requestDate;
    return bookingMatch || (customerMatch && eventMatch && dateMatch);
  });
}

function renderBookingItems(receiptData) {
  const items = getReceiptItems(receiptData);
  if (!items.length) return `<p class="muted-text">No itemized order details available.</p>`;
  return `<div class="table-wrap booking-items-table"><table><thead><tr><th>Item</th><th>Qty</th><th>Released</th><th>Returned</th><th>Damaged</th><th>Lost</th><th>Release</th><th>Return</th></tr></thead><tbody>${items.map((item) => {
    const isProduct = normalize(firstValue(item, ["item_type"], "")) === "for_sale";
    return `
    <tr>
      <td>${esc(firstValue(item, ["item_name", "name", "package_name", "service_name"], "—"))}</td>
      <td>${esc(firstValue(item, ["qty", "quantity"], "—"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_released"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_returned"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_damaged"], "0"))}</td>
      <td>${isProduct ? "-" : esc(firstValue(item, ["qty_lost"], "0"))}</td>
      <td>${isProduct ? badge("Included Product") : `${badge(firstValue(item, ["release_status"], "reserved"))}<br><small>${esc(firstValue(item, ["release_notes"], ""))}</small>`}</td>
      <td>${isProduct ? "Not returnable" : `${badge(firstValue(item, ["return_status"], "pending_return"))}<br><small>${esc(firstValue(item, ["return_notes"], ""))}</small>`}</td>
    </tr>`;
  }).join("")}</tbody></table></div>`;
}

function renderRentalTimeline(booking) {
  const paymentStatus = normalize(firstValue(booking, ["payment_status"], ""));
  const releaseStatus = normalize(firstValue(booking, ["release_status"], ""));
  const returnStatus = normalize(firstValue(booking, ["return_status"], ""));
  const bookingStatus = normalize(firstValue(booking, ["status", "booking_status"], ""));
  const steps = [
    ["Reserved", Boolean(firstValue(booking, ["id", "booking_id"], ""))],
    ["Paid/Partial", ["paid", "partial"].includes(paymentStatus)],
    ["Released/Delivered", ["released", "delivered"].includes(releaseStatus)],
    ["Returned", ["returned", "completed"].includes(returnStatus)],
    ["Completed", bookingStatus === "completed"]
  ];
  return `<div class="rental-timeline">${steps.map(([label, done], index) => `<span class="${done ? "is-done" : ""}"><i>${index + 1}</i>${esc(label)}</span>`).join("")}</div>`;
}

function renderRelatedCustomRequest(booking) {
  const request = findRelatedCustomRequest(booking);
  if (!request) return `<p class="muted-text">No related custom request.</p>`;
  return detailList([
    ["Request Code / ID", firstValue(request, ["request_code", "id", "custom_request_id"], "—")],
    ["Event Type", firstValue(request, ["event_type", "request_type"], "—")],
    ["Requested Services / Requirements", firstValue(request, ["requested_items", "requested_services", "requirements"], "—")],
    ["Budget", "", formatPeso(firstValue(request, ["budget", "estimated_budget", "amount"], 0))],
    ["Status", "", badge(firstValue(request, ["status"], "—"))],
    ["Message / Notes", firstValue(request, ["message", "notes", "description"], "—")],
  ]);
}

function renderCancellationReview(booking) {
  const canReview = hasPendingCancellation(booking);
  if (!canReview) return `<section class="booking-modal-section cancellation-review-card" id="cancellationReviewSection"><h4 class="booking-modal-title">Cancellation Review</h4><p class="muted-text">No cancellation request for this booking.</p><div class="cancellation-actions"><button type="button" class="btn-primary danger" disabled>Accept Cancellation</button><button type="button" class="btn-secondary" disabled>Reject Request</button></div></section>`;
  return `<section class="booking-modal-section cancellation-review-card" id="cancellationReviewSection">
    <h4 class="booking-modal-title">Cancellation Review</h4>
    ${detailList([
      ["Cancellation Status", "", badge(firstValue(booking, ["cancellation_status"], "pending"))],
      ["Cancellation Requested At", formatDate(firstValue(booking, ["cancellation_requested_at", "cancel_requested_at", "updated_at"], ""))],
    ])}
    <div class="note-box">${esc(firstValue(booking, ["cancellation_reason", "cancel_reason", "customer_cancellation_reason"], "—"))}</div>
    <label class="admin-modal-field">Rejection Reason
      <textarea id="reviewRejectionReason" rows="3" placeholder="Type the reason for rejecting this cancellation request."></textarea>
    </label>
    <div class="cancellation-actions">
      <button type="button" class="btn-primary danger" id="acceptCancellationBtn">Accept Cancellation</button>
      <button type="button" class="btn-secondary" id="rejectCancellationBtn">Reject Request</button>
    </div>
  </section>`;
}

function parseBookingPayload(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === "object") return Object.entries(value).map(([label, detail]) => ({ label, detail }));
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    if ((text.startsWith("[") && text.endsWith("]")) || (text.startsWith("{") && text.endsWith("}"))) {
      try {
        return parseBookingPayload(JSON.parse(text));
      } catch (error) {
        return [text];
      }
    }
    return text.split(/\r?\n|;/).map(part => part.trim()).filter(Boolean);
  }
  return [String(value)];
}

function renderPayloadList(items, emptyText = "No customer selections recorded.") {
  const rows = parseBookingPayload(items);
  if (!rows.length) return `<p class="muted-text">${esc(emptyText)}</p>`;
  return `<div class="management-list">${rows.map((entry) => {
    if (entry && typeof entry === "object") {
      const label = firstValue(entry, ["label", "name", "item_name", "service_name", "option", "type"], "Selection");
      const rawDetail = firstValue(entry, ["detail", "value", "selected_value", "selection", "variant", "dishes", "notes", "description"], "");
      const detail = Array.isArray(rawDetail)
        ? rawDetail.join(", ")
        : rawDetail && typeof rawDetail === "object"
          ? Object.entries(rawDetail).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`).join(", ")
          : rawDetail;
      const extra = [
        firstValue(entry, ["color", "selected_color"], ""),
        firstValue(entry, ["size", "selected_size"], ""),
        firstValue(entry, ["design", "selected_design"], ""),
        firstValue(entry, ["qty", "quantity"], "")
      ].filter(Boolean).join(" / ");
      return `<div><strong>${esc(label)}</strong><small>${esc([detail, extra].filter(Boolean).join(" - ") || "Recorded")}</small></div>`;
    }
    return `<div><strong>${esc(entry)}</strong><small>Recorded</small></div>`;
  }).join("")}</div>`;
}

function renderCateringSelectionList(booking) {
  const dishGroups = parseBookingPayload(firstValue(booking, ["selected_catering_dishes"], ""));
  const styleOptions = parseBookingPayload(firstValue(booking, ["service_options"], ""));
  const stylesByService = {};
  styleOptions.forEach(entry => {
    if (!entry || typeof entry !== "object") return;
    const key = `${firstValue(entry, ["package_id"], "")}:${firstValue(entry, ["service_id"], "")}`;
    stylesByService[key] = firstValue(entry, ["serving_style_name", "style_name", "detail"], "");
  });
  const groups = dishGroups.filter(entry => entry && typeof entry === "object" && Array.isArray(entry.dishes));
  if (!groups.length && !styleOptions.length) return "";
  return `<div class="management-list catering-selection-list">${groups.map(group => {
    const key = `${firstValue(group, ["package_id"], "")}:${firstValue(group, ["service_id"], "")}`;
    const style = stylesByService[key] || "";
    const dishes = asArray(group.dishes);
    return `<div>
      <strong>Catering Service: ${esc(firstValue(group, ["service_name"], "Catering"))}</strong>
      ${style ? `<small>Serving Style: ${esc(style)}</small>` : ""}
      ${dishes.length ? `<ul>${dishes.map(dish => `<li>${firstValue(dish, ["image"], "") ? `<img src="${esc(firstValue(dish, ["image"], ""))}" alt="">` : ""}<span>${esc(firstValue(dish, ["dish_name", "name"], "Dish"))}${firstValue(dish, ["dish_category"], "") ? `, ${esc(firstValue(dish, ["dish_category"], ""))}` : ""}</span></li>`).join("")}</ul>` : ""}
    </div>`;
  }).join("")}</div>`;
}

function renderAdminStructuredServiceSelection(service = {}) {
  const category = normalizeAdminServiceCategory(firstValue(service, ["category"], ""));
  if (category === "Catering") {
    const dishGroups = asArray(service.dish_groups).filter(group => asArray(group.dishes).length);
    return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], "Catering"))}</strong>${firstValue(service, ["guest_count"], "") ? `<small>Guest count: ${esc(firstValue(service, ["guest_count"], ""))}</small>` : ""}${firstValue(service, ["serving_style_name"], "") ? `<small>Serving style: ${esc(firstValue(service, ["serving_style_name"], ""))}</small>` : ""}${dishGroups.map(group => `<small>${esc(firstValue(group, ["category_name"], "Menu"))}: ${asArray(group.dishes).map(dish => esc(firstValue(dish, ["dish_name"], "Dish"))).join(", ")}</small>`).join("")}${firstValue(service, ["customer_notes"], "") ? `<small>Catering notes: ${esc(firstValue(service, ["customer_notes"], ""))}</small>` : ""}</div>`;
  }
  if (category === "Photography & Video") {
    const included = asArray(service.included_deliverables);
    const optional = asArray(service.optional_deliverables);
    return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], category))}</strong>${firstValue(service, ["coverage_name"], "") ? `<small>Coverage: ${esc(firstValue(service, ["coverage_name"], ""))}</small>` : ""}${firstValue(service, ["duration_hours"], "") ? `<small>Coverage duration: ${esc(firstValue(service, ["duration_hours"], ""))} hours</small>` : ""}${included.length ? `<small>Included deliverables: ${included.map(item => esc(firstValue(item, ["deliverable_name"], "Deliverable"))).join(", ")}</small>` : ""}${optional.length ? `<small>Optional deliverables: ${optional.map(item => esc(firstValue(item, ["deliverable_name"], "Deliverable"))).join(", ")}</small>` : ""}${firstValue(service, ["customer_notes"], "") ? `<small>Photography notes: ${esc(firstValue(service, ["customer_notes"], ""))}</small>` : ""}${Number(firstValue(service, ["additional_charge"], 0)) > 0 ? `<small>Additional charges: ${formatPeso(firstValue(service, ["additional_charge"], 0))}</small>` : ""}</div>`;
  }
  const isClown = category === "Clown / Magician";
  const isSoundOperator = category === "Sound Operator";
  const isLightOperator = category === "Light Operator";
  const isOperator = isSoundOperator || isLightOperator;
  const requestField = isClown ? "special_performance_requests" : isSoundOperator ? "special_sound_requests" : isLightOperator ? "special_lighting_requests" : "special_hosting_requests";
  const request = firstValue(service, [requestField], firstValue(service, ["customer_notes"], ""));
  const requestLabel = isClown ? "Clown / Magician Request" : isSoundOperator ? "Sound Operator Request" : isLightOperator ? "Light Operator Request" : "Special Hosting Requests";
  const durationLabel = isClown ? "Performance" : isOperator ? "Service" : "Hosting";
  return `<div class="management-list"><strong>${esc(firstValue(service, ["service_name"], firstValue(service, ["category"], "Service")))}</strong><small>${durationLabel} duration: ${esc(firstValue(service, ["duration_hours"], "—"))} hours</small>${(isClown || isOperator ? [] : asArray(service.groups)).filter(group => !["special program requests", "supported event types"].includes(normalize(firstValue(group, ["group_name"], "")))).map(group => `<small>${esc(firstValue(group, ["group_name"], "Options"))}: ${asArray(group.selected_options).map(option => esc(firstValue(option, ["option_name"], "Option"))).join(", ") || "None"}</small>`).join("")}${!isClown && !isOperator && firstValue(service, ["custom_preference"], "") ? `<small>Custom preference: ${esc(firstValue(service, ["custom_preference"], ""))}</small>` : ""}${isOperator && firstValue(service.service_details || {}, ["service_scope"], "") ? `<small>Service scope: ${esc(firstValue(service.service_details, ["service_scope"], ""))}</small>` : ""}${!isClown && !isOperator ? `<small>Additional charges: ${formatPeso(firstValue(service, ["additional_charge"], 0))}</small>` : ""}<small class="booking-special-hosting-requests"><strong>${requestLabel}:</strong> ${esc(request) || `No ${esc(requestLabel.toLowerCase())} provided.`}</small></div>`;
}

function renderBookingCustomerSelections(booking, receiptData = null) {
  const bookingCustomerSelections = parseBookingPayload(firstValue(booking, ["customer_selections"], ""));
  const structuredServices = Array.isArray(bookingCustomerSelections) ? [] : asArray(bookingCustomerSelections.structured_services);
  const structuredHtml = structuredServices.map(renderAdminStructuredServiceSelection).join("");
  const cateringHtml = renderCateringSelectionList(booking);
  const selections = [
    ...parseBookingPayload(firstValue(booking, ["customer_selections", "selected_options", "package_selections"], "")),
    ...parseBookingPayload(firstValue(booking, ["selected_variants"], "")),
    ...parseBookingPayload(firstValue(booking, ["selected_addons"], "")),
    ...parseBookingPayload(firstValue(receiptData || {}, ["customer_selections", "selected_options", "items"], ""))
  ];
  return `${structuredHtml}${cateringHtml}${renderPayloadList(selections, cateringHtml || structuredHtml ? "No other selections recorded." : "No variant, dish, or setup selections recorded.")}`;
}

function renderBookingReferenceImages(booking, receiptData = null) {
  const selectionObject = parseBookingPayload(firstValue(booking, ["customer_selections"], ""));
  const structuredImages = Array.isArray(selectionObject) ? [] : asArray(selectionObject.structured_services).flatMap(service => asArray(service.reference_images));
  const images = [
    ...parseBookingPayload(firstValue(booking, ["reference_images", "reference_image", "customer_reference_images"], "")),
    ...parseBookingPayload(firstValue(receiptData || {}, ["reference_images", "reference_image"], "")),
    ...structuredImages
  ].map((entry) => (entry && typeof entry === "object" ? firstValue(entry, ["url", "path", "image", "reference_image"], "") : entry)).filter(Boolean);
  if (!images.length) return `<p class="muted-text">No reference images uploaded.</p>`;
  return `<div class="package-image-grid">${images.map((src) => `<a href="${esc(src)}" target="_blank" rel="noopener"><img src="${esc(src)}" alt="Customer reference image"></a>`).join("")}</div>`;
}

function renderBookingPrepChecklist(booking, receiptData = null) {
  const items = [
    ["Payment received", Number(firstValue(booking, ["amount_paid", "paid_amount"], 0)) > 0],
    ["Package/services confirmed", Boolean(firstValue(booking, ["package_name", "services", "service_names"], ""))],
    ["Customer selections reviewed", parseBookingPayload(firstValue(booking, ["customer_selections", "selected_options"], "")).length > 0],
    ["Reference images checked", parseBookingPayload(firstValue(booking, ["reference_images", "reference_image"], "")).length > 0],
    ["Rental released", normalize(firstValue(booking, ["release_status"], "")) === "released"],
    ["Rental returned", normalize(firstValue(booking, ["return_status"], "")) === "returned"]
  ];
  return `<div class="management-list">${items.map(([label, done]) => `<div><strong>${esc(label)}</strong><small>${done ? "Done" : "Needs review"}</small></div>`).join("")}</div>`;
}

function renderBookingModal(booking, receiptData = null) {
  const reason = getBookingPendingReason(booking);
  const packageDisplay = splitPackageAndVenue(firstValue(booking, ["package_name"], ""));
  const venue = firstValue(booking, ["venue", "venue_address", "event_venue", "event_location", "location"], "") || packageDisplay.extractedVenue || "Not provided";
  const notes = firstValue(booking, ["notes", "special_notes", "remarks", "message", "event_notes", "return_notes"], "None");
  const total = Number(firstValue(booking, ["total_amount", "amount", "subtotal"], 0));
  const paid = Number(firstValue(booking, ["amount_paid", "paid_amount"], 0));
  const balance = Number(firstValue(booking, ["balance", "balance_after"], Math.max(total - paid, 0)));
  return `<div class="booking-modal-grid">
    <section class="booking-modal-section"><h4 class="booking-modal-title">Booking Summary</h4>${detailList([
      ["Booking Code", getBookingCode(booking)], ["Booking Status", "", badge(firstValue(booking, ["status", "booking_status"], "—"))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))], ["Event Type", firstValue(booking, ["event_type", "type"], "—")], ["Event Date", formatDate(firstValue(booking, ["event_date", "date"]))], ["Event End Date", formatDate(firstValue(booking, ["event_end_date"], ""))], ["Event Start Time", formatTime(firstValue(booking, ["event_start_time", "start_time", "time"], "")) || "—"], ["Rental Return Date", formatDate(firstValue(booking, ["rental_return_date"], ""))], ["Rental Return Time", formatTime(firstValue(booking, ["rental_return_time"], "")) || "—"], ["Package Name", packageDisplay.packageName], ["Total Amount", "", formatPeso(total)], ["Amount Paid", "", formatPeso(paid)], ["Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))]
    ])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Customer Details</h4>${detailList([["Customer Name", getBookingCustomer(booking)], ["Contact Number", firstValue(booking, ["phone", "contact_number", "mobile_number"], "—")], ["Email", firstValue(booking, ["email", "email_address"], "—")], ["Address", firstValue(booking, ["address", "customer_address"], "—")]])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Venue / Event Location</h4><p class="note-box">${esc(venue)}</p></section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Notes / Special Instructions</h4><p class="note-box">${esc(notes)}</p></section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Rental Timeline</h4>${renderRentalTimeline(booking)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">What They Ordered</h4>${detailList([["Package Ordered", packageDisplay.packageName], ["Included Package Items", firstValue(booking, ["package_items", "included_items", "items"], "—")], ["Services", firstValue(booking, ["services", "included_services", "service_names"], "—")], ["Event Add-ons", firstValue(booking, ["addons", "add_ons", "event_addons"], "—")]])}${renderBookingItems(receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Customer Selections</h4>${renderBookingCustomerSelections(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Reference Images</h4>${renderBookingReferenceImages(booking, receiptData)}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Payment Summary</h4>${detailList([["Total Collections", "", formatPeso(paid)], ["Remaining Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))], ["Receipt Status", "", badge(firstValue(receiptData || {}, ["payment_status", "status"], firstValue(booking, ["payment_status"], "—"))) ]])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Preparation Checklist</h4>${renderBookingPrepChecklist(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Custom Request Details</h4>${renderRelatedCustomRequest(booking)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Booking Progress / Pending Reason</h4>${detailList([["Main Booking Status", "", badge(firstValue(booking, ["status", "booking_status"], "—"))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))], ["Release Status", "", badge(firstValue(booking, ["release_status"], "—"))], ["Return Status", "", badge(firstValue(booking, ["return_status"], "—"))], ["Rental Return Date / Time", `${formatDate(firstValue(booking, ["rental_return_date"], ""))} ${formatTime(firstValue(booking, ["rental_return_time"], ""))}`.trim()]])}<span class="booking-reason ${esc(reason.level)}">${esc(reason.text)}</span></section>
    <div class="wide">${renderCancellationReview(booking)}</div>
  </div>`;
}

async function openBookingReviewModal(bookingId, mode = "view") {
  if (!bookingId) return;
  const baseBooking = findBookingById(bookingId);
  const modal = $("#bookingReviewModal");
  const content = $("#bookingModalContent");
  if (!baseBooking || !modal || !content) return;

  appState.reviewBookingId = String(bookingId);

  setText("bookingReviewTitle", mode === "review" ? "Review Cancellation Request" : "Booking Details");
  content.innerHTML = `<p class="muted-text">Loading booking details...</p>`;
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();

  let booking = baseBooking;
  let receiptData = null;
  try {
    const detail = await fetchJson(`/api/bookings/${encodeURIComponent(bookingId)}`);
    booking = { ...baseBooking, ...(detail?.booking || detail || {}) };
  } catch (error) {
    if (DEBUG) console.warn("Booking detail unavailable:", error.message);
  }

  const customerId = firstValue(booking, ["customer_id", "user_id"], "");
  if (customerId) {
    try {
      receiptData = await fetchJson(`/api/customer-booking-receipt/${encodeURIComponent(bookingId)}?customer_id=${encodeURIComponent(customerId)}`);
    } catch (error) {
      if (DEBUG) console.warn("Booking receipt unavailable:", error.message);
    }
  }

  content.innerHTML = renderBookingModal(booking, receiptData);
  if (mode === "review") {
    $("#cancellationReviewSection")?.scrollIntoView({ block: "start" });
    $("#reviewRejectionReason")?.focus();
  }
}

function closeBookingReviewModal() {
  const modal = $("#bookingReviewModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  appState.reviewBookingId = "";
  syncAdminModalScrollLock();
}

async function refreshBookingsAfterCancellation() {
  await Promise.allSettled([loadBookings(), loadNotifications()]);
  renderDashboard();
  renderSidebarAlerts();
}

async function submitCancellationDecision(action) {
  const bookingId = appState.reviewBookingId;
  if (!bookingId) return;

  const isReject = action === "reject";
  const reason = $("#reviewRejectionReason")?.value.trim() || "";
  if (isReject && !reason) {
    showToast("Please type a rejection reason before rejecting this request.", "error");
    return;
  }

  const endpoint = `/api/bookings/${encodeURIComponent(bookingId)}/cancellation/${isReject ? "reject" : "approve"}`;
  const body = isReject
    ? { rejection_reason: reason }
    : {};

  try {
    await fetchJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await refreshBookingsAfterCancellation();
    closeBookingReviewModal();
    showToast(isReject ? "Cancellation request rejected." : "Cancellation request accepted.", "success");
  } catch (error) {
    showToast(error.message || "Unable to update cancellation request.", "error");
  }
}

function renderBookingCalendar() {
  const calendar = $("#bookingCalendar");
  const label = $("#calendarMonthLabel");
  if (!calendar || !label) return;
  const date = appState.calendarDate;
  const year = date.getFullYear();
  const month = date.getMonth();
  label.textContent = date.toLocaleDateString("en-PH", { month: "long", year: "numeric" });

  const first = new Date(year, month, 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const counts = new Map();
  appState.data.bookings.forEach((b) => {
    const status = normalize(firstValue(b, ["status", "booking_status"], ""));
    if (status === "cancelled" || status === "canceled") return;
    const startDate = toDate(firstValue(b, ["event_date", "date"]));
    if (!startDate) return;
    const endDate = toDate(firstValue(b, ["event_end_date", "rental_return_date"], "")) || startDate;
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const finalDate = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const guardDate = new Date(cur);
    guardDate.setDate(guardDate.getDate() + 90);
    const cappedFinal = finalDate > guardDate ? guardDate : finalDate;
    while (cur <= cappedFinal) {
      const key = dateKey(cur);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
      cur.setDate(cur.getDate() + 1);
    }
  });

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    const key = dateKey(cur);
    const count = counts.get(key) || 0;
    const density = count >= 5 ? "high" : count >= 2 ? "moderate" : count === 1 ? "low" : "";
    const outside = cur.getMonth() !== month ? "outside" : "";
    const selected = appState.selectedCalendarDate === key ? "selected" : "";
    cells.push(`<button type="button" class="calendar-day ${density} ${outside} ${selected}" data-date="${key}"><span>${cur.getDate()}</span>${count ? `<small>${count}</small>` : ""}</button>`);
  }
  calendar.innerHTML = cells.join("");
}

function setupCalendarControls() {
  $("#calPrev")?.addEventListener("click", () => {
    const date = appState.calendarDate;
    appState.calendarDate = new Date(date.getFullYear(), date.getMonth() - 1, 1);
    renderBookingCalendar();
  });
  $("#calNext")?.addEventListener("click", () => {
    const date = appState.calendarDate;
    appState.calendarDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    renderBookingCalendar();
  });
  $("#calToday")?.addEventListener("click", () => {
    const today = new Date();
    appState.calendarDate = new Date(today.getFullYear(), today.getMonth(), 1);
    appState.selectedCalendarDate = dateKey(today);
    const dateFilter = $("#bookingDateFilter");
    if (dateFilter) dateFilter.value = appState.selectedCalendarDate;
    renderBookingCalendar();
    renderBookings();
  });
  $("#bookingCalendar")?.addEventListener("click", (event) => {
    const day = event.target.closest("[data-date]");
    if (!day) return;
    appState.selectedCalendarDate = day.dataset.date;
    $("#bookingDateFilter").value = appState.selectedCalendarDate;
    renderBookingCalendar();
    renderBookings();
  });
}

function setupBookingReviewModal() {
  const modal = $("#bookingReviewModal");

  document.addEventListener("click", (event) => {
    const view = event.target.closest("[data-open-booking]");
    if (view) {
      openBookingReviewModal(view.dataset.openBooking, "view");
      return;
    }

    const review = event.target.closest("[data-review-cancellation]");
    if (review) {
      openBookingReviewModal(review.dataset.reviewCancellation, "review");
    }
  });

  modal?.addEventListener("click", (event) => {
    if (event.target === modal) closeBookingReviewModal();
    if (event.target.closest("#bookingReviewClose, #bookingReviewCloseBottom")) closeBookingReviewModal();
    if (event.target.closest("#acceptCancellationBtn")) submitCancellationDecision("approve");
    if (event.target.closest("#rejectCancellationBtn")) submitCancellationDecision("reject");
  });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeBookingReviewModal(); });
}
