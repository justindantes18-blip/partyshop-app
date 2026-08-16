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

function bookingNeedsPaymentFollowUp(booking) {
  const paymentStatus = normalize(firstValue(booking, ["payment_status"]));
  if (!["partial", "unpaid"].includes(paymentStatus)) return false;

  const storedBalance = firstValue(booking, ["remaining_balance", "balance", "balance_after"], null);
  if (storedBalance !== null && storedBalance !== "" && Number.isFinite(Number(storedBalance))) {
    return Number(storedBalance) > 0;
  }

  const total = Number(firstValue(booking, ["total_amount", "subtotal", "amount"], 0));
  const paid = Number(firstValue(booking, ["amount_paid", "paid_amount"], 0));
  return total > 0 ? total - paid > 0 : true;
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
    return textMatches(b, query, ["booking_code", "reference_code", "linked_order_code", "checkout_code", "customer_name", "contact_number", "phone", "mobile_number", "event_type", "package_name", "status", "payment_status", "event_date"]);
  });

  const body = $("#bookingsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((b) => {
    const combined = Boolean(b.is_combined_checkout && b.linked_sales_order_id && b.linked_order_code);
    const amountPaid = Number(firstValue(b, combined ? ["booking_amount_paid"] : ["amount_paid", "paid_amount"], 0));
    const total = Number(firstValue(b, combined ? ["booking_subtotal", "subtotal"] : ["total_amount", "subtotal", "amount", "balance_after"], 0));
    const paymentText = total && amountPaid && amountPaid < total ? `${formatPeso(amountPaid)} of ${formatPeso(total)}` : formatPeso(amountPaid || total || 0);
    const time = formatTime(firstValue(b, ["event_start_time", "start_time", "time"]));
    const pendingReason = getBookingPendingReason(b);
    const reasonLine = shouldShowBookingReason(b) ? `<span class="booking-reason ${esc(pendingReason.level)}">${esc(pendingReason.text)}</span>` : "";
    const packageDisplay = splitPackageAndVenue(firstValue(
      b,
      ["display_title", "package_name"],
      ""
      ));
    const relationship = combined
      ? `<br><span class="status info">Combined Checkout</span><small class="record-relationship">${esc(b.linked_order_code)} · Shop Order</small>`
      : "";
       return `
      <tr>
        <td class="code">${esc(getBookingCode(b))}${relationship}</td>
        <td>${esc(getBookingCustomer(b))}<br><small>${esc(firstValue(b, ["contact_number", "phone", "mobile_number"], ""))}</small></td>
        <td>${esc(firstValue(b, ["event_type", "type"], "—"))}<br><small>${esc(firstValue(b, ["event_name", "notes", "event_theme"], ""))}</small></td>
        <td>${esc(formatDate(firstValue(b, ["event_date", "date"])))}<br><small>${esc(time)}</small></td>
        <td>${esc(packageDisplay.packageName)}<br><small>${esc(firstValue(b, ["service_count", "items_count", "included_services"], ""))}</small></td>
        <td>${esc(firstValue(b, ["source_category", "source_label", "category_label"], ""))}</td>
        <td>${badge(firstValue(b, ["payment_status"], "—"))}<br>${paymentText}</td>
        <td>${badge(firstValue(b, ["status", "booking_status"], "—"))}${hasPendingCancellation(b) ? `<br><span class="status pending">Cancellation Requested</span>` : ""}${reasonLine}</td>
        <td>${bookingActions(b)}</td>
      </tr>`;
  }).join("") : emptyRow(9, "bookings", bookings.length ? "filtered" : "empty");
}

function bookingMatchesRentalTab(booking, active, bookingStatus = normalize(firstValue(booking, ["status", "booking_status"]))) {
  const releaseStatus = normalize(firstValue(booking, ["release_status"], ""));
  const returnStatus = normalize(firstValue(booking, ["return_status"], ""));
  const returnDate = dateKey(firstValue(booking, ["rental_return_date", "event_end_date", "event_date"], ""));
  const today = dateKey(new Date());
  const cancelled = ["cancelled", "canceled"].includes(bookingStatus);

  if (active === "upcoming") return isUpcomingBooking(booking);
  if (active === "payment_follow_up") return bookingNeedsPaymentFollowUp(booking);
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
  const bookingId = String(
    firstValue(
      booking,
      ["id", "booking_id"],
      ""
    )
  );

  if (!bookingId) {
    return null;
  }

  return appState.data.requests.find(
    (request) =>
      String(
        firstValue(
          request,
          ["booking_id"],
          ""
        )
      ) === bookingId
  ) || null;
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

function renderBookingOrderTable(title, items, type = "item") {
  const rows = asArray(items);
  if (!rows.length) return "";
  return `<section class="booking-order-group"><h5>${esc(title)}</h5><div class="table-wrap booking-order-table"><table><thead><tr><th>Description</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr></thead><tbody>${rows.map(rawItem => {
    const item = rawItem && typeof rawItem === "object" ? rawItem : { item_name: rawItem };
    const unitPrice = firstValue(item, ["unit_price", "base_price", "price"], null);
    const subtotal = firstValue(item, ["subtotal", "total_value", "amount"], null);
    const variant = [
      firstValue(item, ["selected_color", "color"], ""),
      firstValue(item, ["selected_size", "size"], "")
    ].filter(Boolean).join(" / ");
    const unitDetails = type === "shop"
      ? [
          firstValue(item, ["price_unit"], ""),
          Number(item.pieces_per_pack || 0) > 0 ? `${Number(item.pieces_per_pack)} pieces per pack` : "",
          Number(item.capacity_per_set || 0) > 0 ? `${Number(item.capacity_per_set)} capacity per set` : ""
        ].filter(Boolean).join(" · ")
      : firstValue(item, ["category", "price_unit"], "");
    return `<tr><td><strong>${esc(firstValue(item, ["item_name", "service_name", "name"], "Item"))}</strong>${variant ? `<small>${esc(variant)}</small>` : ""}${unitDetails ? `<small>${esc(unitDetails)}</small>` : ""}</td><td>${esc(firstValue(item, ["qty", "quantity"], 1))}</td><td>${unitPrice === null ? "—" : formatPeso(unitPrice)}</td><td>${subtotal === null ? "—" : formatPeso(subtotal)}</td></tr>`;
  }).join("")}</tbody></table></div></section>`;
}

function renderWhatTheyOrdered(booking, receiptData, packageName) {
  const bookingItems = getReceiptItems(receiptData);
  const services = asArray(receiptData?.services);
  const eventAddons = asArray(receiptData?.event_addons);
  const hasPackage = packageName && packageName !== "Not provided";
  const combined = Boolean(booking.is_combined_checkout || receiptData?.combined_receipt?.is_combined);
  const identity = combined
    ? `<div class="booking-order-identity">${detailList([
        ["Booking Code", getBookingCode(booking)],
        ["Linked Shop Order", booking.linked_order_code || receiptData?.combined_receipt?.order_code || "Not recorded"],
        ["Type", "Combined Checkout"]
      ])}</div>`
    : "";
  const packageSection = hasPackage
    ? `<section class="booking-order-group booking-order-package"><h5>Package</h5><strong>${esc(packageName)}</strong></section>`
    : "";
  const sections = [
    packageSection,
    renderBookingOrderTable("Selected / Rental Items", bookingItems),
    renderBookingOrderTable("Services", services, "service"),
    renderBookingOrderTable("Event Add-ons", eventAddons, "addon")
  ].filter(Boolean);
  if (!sections.length) return `${identity}<p class="muted-text">No itemized Booking contents were recorded.</p>`;
  return `${identity}<div class="booking-order-sections">${sections.join("")}</div>`;
}

function renderLinkedShopOrder(receiptData) {
  const combined = receiptData?.combined_receipt;
  if (!combined?.is_combined || !Number(combined.sales_order_id || 0)) return "";
  const fulfillment = receiptData?.shop_fulfillment || {};
  const itemCount = Number(combined.shop_item_count ?? asArray(receiptData?.shop_items).length);
  const itemLabel = `${formatCount(itemCount)} Shop Item${itemCount === 1 ? "" : "s"}`;
  return `<section class="booking-modal-section wide linked-record-card"><div class="linked-record-card__head"><div><span class="eyebrow">Combined Checkout</span><h4 class="booking-modal-title">Linked Shop Order</h4></div>${badge(combined.shop_items_payment_status || "Not recorded")}</div>${detailList([
    ["Sales Order Code", combined.order_code || "Not recorded"],
    ["Items", itemLabel],
    ["Sales Order Total", "", formatPeso(combined.shop_items_subtotal || 0)],
    ["Fulfillment Method", formatPaymentOption(fulfillment.method || "Not recorded")]
  ])}<div class="linked-record-card__actions"><button type="button" class="btn-secondary small" data-open-linked-sales-order="${esc(combined.sales_order_id)}"><span class="material-symbols-rounded">open_in_new</span>View Shop Order</button></div></section>`;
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
  const cancellationStatus = normalize(firstValue(booking, ["cancellation_status"], "none"));
  if (!canReview && ["", "none"].includes(cancellationStatus)) return "";
  if (!canReview) return `<section class="booking-modal-section cancellation-review-card" id="cancellationReviewSection"><h4 class="booking-modal-title">Cancellation Information</h4>${detailList([
    ["Status", "", badge(cancellationStatus)],
    ["Reason", firstValue(booking, ["cancellation_reason", "cancel_reason"], "Not recorded")]
  ])}</section>`;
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

function parseBookingObject(value) {
  if (!value) return {};

  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    return value;
  }

  if (typeof value !== "string") {
    return {};
  }

  const text = value.trim();

  if (!text) {
    return {};
  }

  try {
    const parsed = JSON.parse(text);

    return (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    )
      ? parsed
      : {};
  } catch {
    return {};
  }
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

function renderBookingCustomerSelections(
  booking,
  receiptData = null
) {
  const selectionObject =
    parseBookingObject(
      firstValue(
        booking,
        ["customer_selections"],
        ""
      )
    );

  const structuredServices =
    asArray(
      selectionObject.structured_services
    );

  const structuredHtml =
    structuredServices
      .map(
        renderAdminStructuredServiceSelection
      )
      .join("");

  const cateringHtml =
    renderCateringSelectionList(booking);

  const hiddenSelectionKeys =
    new Set([
      "_trusted_transaction_identity",
      "structured_services",
      "primary_service_ids",
      "guest_count",
      "venue_address",
      "booking_notes"
    ]);

  const visibleSelectionObject =
    Object.fromEntries(
      Object.entries(
        selectionObject
      ).filter(
        ([key]) =>
          !hiddenSelectionKeys.has(key)
      )
    );

  const selections = [
    ...parseBookingPayload(
      visibleSelectionObject
    ),

    ...parseBookingPayload(
      firstValue(
        booking,
        ["selected_variants"],
        ""
      )
    ),

    ...parseBookingPayload(
      firstValue(
        booking,
        ["selected_addons"],
        ""
      )
    ),

    ...parseBookingPayload(
      firstValue(
        receiptData || {},
        [
          "customer_selections",
          "selected_options"
        ],
        ""
      )
    )
  ];

  return `
    ${structuredHtml}
    ${cateringHtml}
    ${
      renderPayloadList(
        selections,
        cateringHtml || structuredHtml
          ? "No other selections recorded."
          : "No variant, dish, or setup selections recorded."
      )
    }
  `;
}

function renderBookingReferenceImages(booking, receiptData = null) {
  const selectionObject =
  parseBookingObject(
    firstValue(
      booking,
      ["customer_selections"],
      ""
    )
  );

const structuredImages =
  asArray(
    selectionObject.structured_services
  ).flatMap(
    service =>
      asArray(
        service.reference_images
      )
  );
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

function renderBookingFulfillment(fulfillment = null) {
  if (!fulfillment) {
    return `<p class="muted-text">Fulfillment details are unavailable.</p>`;
  }

  const services = asArray(fulfillment.services?.items);
  const rentals = asArray(fulfillment.rentals?.items);
  const blockers = asArray(fulfillment.blockers);
  const percentage = Math.max(0, Math.min(100, Number(fulfillment.percentage || 0)));
  const bookingCompleted = normalize(fulfillment.booking_status) === "completed";

  const serviceRows = services.length
    ? services.map((service) => {
        const complete = Boolean(service.complete);
        const action = complete ? "reopen" : "complete";
        const actionText = complete ? "Reopen" : "Mark Completed";
        return `<li class="booking-fulfillment-item ${complete ? "is-complete" : "is-pending"}">
          <span class="material-symbols-rounded" aria-hidden="true">${complete ? "check_circle" : "radio_button_unchecked"}</span>
          <div><strong>${esc(service.service_name || "Booked service")}</strong><small>${complete ? "Completed" : "Scheduled"}</small></div>
          ${bookingCompleted ? "" : `<button type="button" class="btn-secondary small" data-fulfillment-action="${action}" data-fulfillment-id="${esc(service.id)}">${actionText}</button>`}
        </li>`;
      }).join("")
    : `<li class="booking-fulfillment-empty">No booked services.</li>`;

  const rentalRows = rentals.length
    ? rentals.map((item) => `<li class="booking-fulfillment-item ${item.complete ? "is-complete" : "is-pending"}">
        <span class="material-symbols-rounded" aria-hidden="true">${item.complete ? "check_circle" : "assignment_return"}</span>
        <div><strong>${esc(`${Number(item.quantity || 0)} ${item.item_name || "Rental item"}`)}</strong><small>${item.complete ? "Returned" : item.qty_released > 0 ? "Awaiting full return" : "Awaiting release and return"}</small></div>
      </li>`).join("")
    : `<li class="booking-fulfillment-empty">No rental requirements.</li>`;

  const blockerRows = blockers.length
    ? `<ul class="booking-fulfillment-blockers">${blockers.map((blocker) => `<li>${esc(blocker.message || "Requirement incomplete.")}</li>`).join("")}</ul>`
    : `<p class="booking-fulfillment-ready">All required fulfillment is complete.</p>`;

  const completionAction = fulfillment.ready_to_complete
    ? `<div class="booking-fulfillment-complete"><strong>Ready to Complete</strong><button type="button" class="btn-primary" data-complete-booking>Complete Booking</button></div>`
    : bookingCompleted
      ? `<p class="booking-fulfillment-ready">This Booking is completed.</p>`
      : `<p class="muted-text">Booking remains Confirmed until every requirement is complete.</p>`;

  return `<div class="booking-fulfillment" data-booking-fulfillment>
    <div class="booking-fulfillment-summary">
      <div><strong>${percentage}%</strong><span>${Number(fulfillment.completed_count || 0)} of ${Number(fulfillment.total_count || 0)} requirements complete</span></div>
      <progress class="booking-fulfillment-progress" aria-label="Booking fulfillment progress" value="${percentage}" max="100">${percentage}%</progress>
    </div>
    <div class="booking-fulfillment-columns">
      <section><h5>Services <span>${Number(fulfillment.services?.completed_count || 0)} / ${Number(fulfillment.services?.total_count || 0)}</span></h5><ul>${serviceRows}</ul></section>
      <section><h5>Rentals <span>${Number(fulfillment.rentals?.completed_count || 0)} / ${Number(fulfillment.rentals?.total_count || 0)}</span></h5><ul>${rentalRows}</ul></section>
    </div>
    <div class="booking-fulfillment-meta">
      <span><strong>Payment:</strong> ${esc(fulfillment.payment?.required ? (fulfillment.payment.complete ? "Fully settled" : `${formatPeso(fulfillment.payment.balance)} remaining`) : "No amount due")}</span>
      <span><strong>Event:</strong> ${esc(fulfillment.event_timing?.label || "Schedule unavailable")}</span>
    </div>
    <div class="booking-fulfillment-left"><h5>What's Left?</h5>${blockerRows}</div>
    ${completionAction}
  </div>`;
}

function renderBookingModal(booking, receiptData = null, fulfillment = null) {
  const reason = getBookingPendingReason(booking);
  const packageDisplay = splitPackageAndVenue(firstValue(booking, ["display_title", "package_name"], ""));
  const venue = firstValue(booking, ["venue_address", "event_venue", "event_location"], "") || packageDisplay.extractedVenue || "Not provided";
  const notes = firstValue(booking, ["notes", "booking_notes", "special_notes", "event_notes"], "") || "None";
  const combined = receiptData?.combined_receipt?.is_combined ? receiptData.combined_receipt : null;
  const total = Number(combined?.booking_subtotal ?? firstValue(booking, ["total_amount", "amount", "subtotal"], 0));
  const paid = Number(combined?.booking_amount_paid ?? firstValue(booking, ["booking_amount_paid", "amount_paid", "paid_amount"], 0));
  const balance = Number(combined ? Math.max(0, total - paid) : firstValue(booking, ["balance", "balance_after"], Math.max(total - paid, 0)));
  const customerDetails = [
    ["Customer Name", getBookingCustomer(booking)],
    ["Contact Number", firstValue(booking, ["phone", "contact_number", "mobile_number"], "—")],
    ...(String(booking.alternate_contact_phone || "").trim() ? [["Alternate Contact Number", booking.alternate_contact_phone]] : []),
    ["Email", firstValue(booking, ["email", "email_address"], "—")],
    ["Customer Address", firstValue(booking, ["address", "customer_address"], "—")]
  ];
  const cancellation = renderCancellationReview(booking);
  const relatedRequest = findRelatedCustomRequest(booking);
  return `<div class="booking-modal-grid booking-detail-layout">
    <section class="booking-modal-section wide booking-summary-card"><h4 class="booking-modal-title">Booking Summary</h4>${detailList([
      ["Booking Code", getBookingCode(booking)], ...(combined ? [["Type", "", badge("Combined Checkout")]] : []), ["Booking Status", "", badge(firstValue(booking, ["status", "booking_status"], "—"))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))], ["Event Type", firstValue(booking, ["event_type", "type"], "—")], ["Event Date", formatDate(firstValue(booking, ["event_date", "date"]))], ["Event End Date", formatDate(firstValue(booking, ["event_end_date"], ""))], ["Event Start Time", formatTime(firstValue(booking, ["event_start_time", "start_time", "time"], "")) || "—"], ["Rental Return Date", formatDate(firstValue(booking, ["rental_return_date"], ""))], ["Rental Return Time", formatTime(firstValue(booking, ["rental_return_time"], "")) || "—"], ["Package", packageDisplay.packageName], ["Booking Total", "", formatPeso(total)], ["Booking Amount Paid", "", formatPeso(paid)], ["Booking Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))]
    ])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Customer Details</h4>${detailList(customerDetails)}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Event Details</h4>${detailList([["Venue / Event Location", venue], ["Notes / Special Instructions", notes], ["Guest Count", firstValue(booking, ["guest_count"], "Not recorded")]])}</section>
    <section class="booking-modal-section wide booking-order-card"><h4 class="booking-modal-title">What They Ordered</h4>${renderWhatTheyOrdered(booking, receiptData, packageDisplay.packageName)}</section>
    ${renderLinkedShopOrder(receiptData)}
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Rental Timeline</h4>${renderRentalTimeline(booking)}<span class="booking-reason ${esc(reason.level)}">${esc(reason.text)}</span></section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Payment Summary</h4>${detailList([["Booking Total", "", formatPeso(total)], ["Booking Amount Paid", "", formatPeso(paid)], ["Booking Balance", "", formatPeso(balance)], ["Payment Option", formatPaymentOption(firstValue(booking, ["payment_option", "payment_type"], ""))], ["Payment Status", "", badge(firstValue(booking, ["payment_status"], "—"))]])}</section>
    <section class="booking-modal-section"><h4 class="booking-modal-title">Preparation Checklist</h4>${renderBookingPrepChecklist(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Fulfillment / Preparation</h4>${renderBookingFulfillment(fulfillment)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Customer Selections</h4>${renderBookingCustomerSelections(booking, receiptData)}</section>
    <section class="booking-modal-section wide"><h4 class="booking-modal-title">Reference Images</h4>${renderBookingReferenceImages(booking, receiptData)}</section>
    ${relatedRequest ? `<section class="booking-modal-section wide"><h4 class="booking-modal-title">Custom Request Details</h4>${renderRelatedCustomRequest(booking)}</section>` : ""}
    ${cancellation ? `<div class="wide">${cancellation}</div>` : ""}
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
  let fulfillment = null;
  try {
    const detail = await fetchJson(`/api/bookings/${encodeURIComponent(bookingId)}`);
    booking = { ...baseBooking, ...(detail?.booking || detail || {}) };
  } catch (error) {
    if (DEBUG) console.warn("Booking detail unavailable:", error.message);
  }

  try {
    receiptData = await fetchJson(`/api/admin-booking-receipt/${encodeURIComponent(bookingId)}`);
    booking = { ...booking, ...(receiptData?.booking || {}) };
  } catch (error) {
    if (DEBUG) console.warn("Booking receipt unavailable:", error.message);
  }

  try {
    const response = await fetchJson(`/api/bookings/${encodeURIComponent(bookingId)}/fulfillment`);
    fulfillment = response?.fulfillment || null;
  } catch (error) {
    if (DEBUG) console.warn("Booking fulfillment unavailable:", error.message);
  }

  content.innerHTML = renderBookingModal(booking, receiptData, fulfillment);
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

async function submitBookingFulfillmentAction(action, fulfillmentId = "") {
  const bookingId = appState.reviewBookingId;
  if (!bookingId) return;

  const endpoint = action === "complete-booking"
    ? `/api/bookings/${encodeURIComponent(bookingId)}/complete`
    : `/api/bookings/${encodeURIComponent(bookingId)}/service-fulfillments/${encodeURIComponent(fulfillmentId)}/${action}`;

  const result = await fetchJson(endpoint, { method: "POST" });
  await Promise.allSettled([loadBookings(), loadNotifications()]);
  renderDashboard();
  renderSidebarAlerts();
  await openBookingReviewModal(bookingId, "view");
  showToast(result?.message || "Booking fulfillment updated.", "success");
}

function confirmBookingFulfillmentAction(action, fulfillmentId = "") {
  const completingBooking = action === "complete-booking";
  const reopening = action === "reopen";

  openConfirmModal({
    title: completingBooking
      ? "Complete Booking"
      : reopening
        ? "Reopen Service"
        : "Complete Service",
    message: completingBooking
      ? "The server will verify every fulfillment requirement before completing this Booking."
      : reopening
        ? "Reopen this service and clear its completion record?"
        : "Mark this booked service as completed?",
    actionText: completingBooking
      ? "Complete Booking"
      : reopening
        ? "Reopen Service"
        : "Mark Completed",
    onConfirm: () => submitBookingFulfillmentAction(action, fulfillmentId)
  });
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

  document.addEventListener("click", async (event) => {
    const linkedSalesOrder = event.target.closest("[data-open-linked-sales-order]");
    if (linkedSalesOrder) {
      closeBookingReviewModal();
      showPage("transactions");
      if (typeof openSalesOrderRecordById === "function") {
        await openSalesOrderRecordById(linkedSalesOrder.dataset.openLinkedSalesOrder);
      }
      return;
    }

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
    const fulfillmentAction = event.target.closest("[data-fulfillment-action]");
    if (fulfillmentAction) {
      confirmBookingFulfillmentAction(
        fulfillmentAction.dataset.fulfillmentAction,
        fulfillmentAction.dataset.fulfillmentId
      );
    }
    if (event.target.closest("[data-complete-booking]")) {
      confirmBookingFulfillmentAction("complete-booking");
    }
  });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeBookingReviewModal(); });
}
