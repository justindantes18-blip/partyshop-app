function renderCustomerReceiptItems(items = []) {
  if (!items.length) {
    return `
      <tr>
        <td colspan="4" class="table-empty-cell">No items found.</td>
      </tr>
    `;
  }

  return items.map(item => {
    const variantText = [item.selected_color, item.selected_size]
      .filter(Boolean)
      .join(" / ");

    return `
      <tr>
        <td>
          <span class="receipt-item-name">${escHtml(item.item_name || "-")}</span>
          ${
            variantText
              ? `<span class="receipt-item-variant">${escHtml(variantText)}</span>`
              : ""
          }
        </td>
        <td>${Number(item.qty || 0)}</td>
        <td>${formatPesoHtml(Number(item.unit_price || 0))}</td>
        <td>${formatPesoHtml(Number(item.subtotal || 0))}</td>
      </tr>
    `;
  }).join("");
}

function buildReceiptScanUrl(token = "") {
  const cleanToken = encodeURIComponent(String(token || ""));
  return `${window.location.origin}/staff-scan.html?token=${cleanToken}`;
}

function renderCustomerReceiptQr(token = "") {
  if (!token) {
    return `
      <div class="customer-receipt-qr">
        <div class="customer-receipt-qr-note">
          QR code is not available yet.
        </div>
      </div>
    `;
  }

  const scanUrl = buildReceiptScanUrl(token);

  return `
    <div class="customer-receipt-qr">
      <div class="customer-receipt-qr-box" id="customer-receipt-qr-box" data-qr="${escHtml(scanUrl)}"></div>
      <p class="customer-receipt-qr-note">
        Present this QR code upon pickup or delivery completion.
      </p>
    </div>
  `;
}

async function openCustomerSalesReceipt(orderId) {
  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!loggedInUser?.id) {
    if (customerUnauthorizedHandled) return;
    showCustomAlert("Please log in first.", "Login Required");
    return;
  }

  try {
    const response = await fetch(`/api/customer-sales-orders/${orderId}`);
    const data = await response.json();

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      showCustomAlert(data.message || data.error || "Failed to load receipt.", "Error");
      return;
    }

    const order = data.order || {};
    const items = Array.isArray(data.items) ? data.items : [];
    const paymentStatus = String(order.payment_status || "unpaid").toLowerCase();
    const orderStatus = String(order.status || "pending").toLowerCase();
    const orderBalance = Math.max(0, Number(order.total_amount || 0) - Number(order.amount_paid || 0));

    const itemSubtotal = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
    const receiptBody = `
      <div class="customer-receipt-wrap">
        <article class="customer-receipt-sheet" id="customer-sales-receipt-print-area">
        <header class="customer-receipt-paper-header">
          <div>
            <span class="customer-receipt-brand">Yus Party Shop</span>
            <h2>Digital Order Receipt</h2>
            <p class="customer-receipt-subtitle">Customer Payment Receipt</p>
            <div class="customer-receipt-shop-contact">
              <span>Service area: Philippines</span>
              <span>support@yuspartyshop.local</span>
            </div>
          </div>
          <div class="customer-receipt-paper-status">
            ${renderCustomerOrderChip(paymentStatus)}
            ${renderCustomerOrderChip(orderStatus)}
          </div>
        </header>

          <div class="customer-receipt-hero">
            ${renderCustomerReceiptQr(order.receipt_qr_token)}

            <div class="customer-receipt-brand-note">
              <h3>Order verification</h3>
              <p>
                Keep this receipt and present the QR code when collecting your order or confirming delivery completion.
              </p>
            </div>
          </div>

          <section class="customer-receipt-section">
            <h3>Transaction</h3>
            <div class="customer-receipt-meta">
              <div class="customer-receipt-meta-item">
                <span>Receipt No.</span>
                <strong>${escHtml(order.receipt_code || order.order_code || "-")}</strong>
              </div>
              <div class="customer-receipt-meta-item">
                <span>Order No.</span>
                <strong>${escHtml(order.order_code || "-")}</strong>
              </div>
              <div class="customer-receipt-meta-item">
                <span>Date Paid</span>
                <strong>${escHtml(order.paid_at || "Waiting for payment confirmation")}</strong>
              </div>
              ${order.payment_method ? `
                <div class="customer-receipt-meta-item">
                  <span>Payment Method</span>
                  <strong>${escHtml(order.payment_method)}</strong>
                </div>
              ` : ""}
            </div>
          </section>

          <section class="customer-receipt-section">
            <h3>Customer and Fulfillment</h3>
            <div class="customer-receipt-meta">
              <div class="customer-receipt-meta-item">
                <span>Customer</span>
                <strong>${escHtml(order.customer_name || "-")}</strong>
              </div>
              <div class="customer-receipt-meta-item">
                <span>Fulfillment</span>
                <strong>${escHtml(order.fulfillment_method || "-")}</strong>
              </div>
              <div class="customer-receipt-meta-item">
                <span>Pickup / Delivery Schedule</span>
                <strong>${escHtml(formatCustomerOrderSchedule(order))}</strong>
              </div>
              ${order.delivery_address ? `
                <div class="customer-receipt-meta-item customer-receipt-meta-item--wide">
                  <span>Delivery Address</span>
                  <strong>${escHtml(order.delivery_address)}</strong>
                </div>
              ` : ""}
            </div>
          </section>

          <section class="customer-receipt-section">
          <h3>Items Purchased</h3>
          <div class="customer-receipt-table-wrap customer-inner-scroll">
          <table class="customer-receipt-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>Unit Price</th>
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${renderCustomerReceiptItems(items)}
            </tbody>
          </table>
          </div>
          </section>

          <section class="customer-receipt-section">
          <h3>Payment Summary</h3>
          <div class="customer-receipt-total">
            <span>Subtotal</span>
            <strong>${formatPesoHtml(itemSubtotal)}</strong>
          </div>
          <div class="customer-receipt-total customer-receipt-total--current">
            <span>Amount Paid</span>
            <strong>${formatPesoHtml(Number(order.amount_paid || 0))}</strong>
          </div>
          <div class="customer-receipt-total">
            <span>Remaining Balance</span>
            <strong>${formatPesoHtml(orderBalance)}</strong>
          </div>
          <div class="customer-receipt-total customer-receipt-total--grand">
            <span>Total</span>
            <strong>${formatPesoHtml(Number(order.total_amount || 0))}</strong>
          </div>
          </section>

          ${order.notes ? `
            <section class="customer-receipt-section">
              <h3>Order Notes</h3>
              <p class="customer-receipt-note">${escHtml(order.notes)}</p>
            </section>
          ` : ""}

          <footer class="customer-receipt-paper-footer">
            <strong>Thank you for your order.</strong>
            <span>Keep this receipt for your records.</span>
            <span>Present the QR when required for pickup or completion.</span>
            <span>Customer Copy.</span>
          </footer>
        </article>
      </div>
    `;

    const content = renderCustomerDocumentModal({
      eyebrow: `Order ${escHtml(order.order_code || orderId)}`,
      title: "Digital Order Receipt",
      actions: `<button type="button" class="btn btn-primary btn-sm receipt-print-btn js-print-customer-sales-receipt"><span class="material-symbols-rounded">print</span>Print</button>`,
      body: receiptBody,
      className: "customer-payment-receipt-modal customer-sales-receipt-modal"
    });

    showCustomAlert(content, "Digital Order Receipt", true, "sales-receipt-alert");

    setTimeout(() => {
      const qrBox = document.getElementById("customer-receipt-qr-box");
      const qrData = qrBox?.dataset?.qr || "";

      if (qrBox && qrData && window.QRCode) {
        qrBox.innerHTML = "";
        new QRCode(qrBox, {
          text: qrData,
          width: 120,
          height: 120
        });
      } else if (qrBox && qrData) {
        qrBox.innerHTML = `<small class="table-muted-text">QR library not loaded.</small>`;
      }
    }, 60);
  } catch (error) {
    console.error("Open customer sales receipt error:", error);
    showCustomAlert("Unable to load the receipt right now.", "Error");
  }
}

function printCustomerSalesReceipt() {
  const receiptEl = document.getElementById("customer-sales-receipt-print-area");

  if (!receiptEl) {
    showCustomAlert("No order receipt found to print.", "Error");
    return;
  }

  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) {
    showCustomAlert("Please allow pop-ups to print the receipt.", "Error");
    return;
  }

  const receiptClone = receiptEl.cloneNode(true);
  receiptEl.querySelectorAll("canvas").forEach((canvas, index) => {
    const clonedCanvas = receiptClone.querySelectorAll("canvas")[index];
    if (!clonedCanvas) return;

    const qrImage = document.createElement("img");
    qrImage.src = canvas.toDataURL("image/png");
    qrImage.alt = "Order verification QR code";
    qrImage.width = canvas.width;
    qrImage.height = canvas.height;
    clonedCanvas.replaceWith(qrImage);
  });

  printWindow.document.open();
  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Digital Order Receipt</title>
        <link rel="stylesheet" href="${window.location.origin}/css/style.css">
        <style>
          @page { size: A4; margin: 14mm; }
          html, body { margin: 0; background: #fff; color: #17191d; }
          body { padding: 0; font-family: "DM Sans", Arial, sans-serif; }
          .customer-payment-receipt-modal .customer-receipt-sheet {
            width: 100%; max-width: none; margin: 0; padding: 0;
            border: 0; border-radius: 0; box-shadow: none;
          }
          .customer-receipt-section, .customer-receipt-total,
          .customer-receipt-qr, .customer-receipt-paper-footer {
            break-inside: avoid; page-break-inside: avoid;
          }
        </style>
      </head>
      <body>
        <div class="customer-payment-receipt-modal customer-sales-receipt-modal">
          ${receiptClone.outerHTML}
        </div>
        <script>
          window.onload = function() {
            setTimeout(function() { window.focus(); window.print(); }, 300);
          };
          window.onafterprint = function() { window.close(); };
        <\/script>
      </body>
    </html>
  `);
  printWindow.document.close();
}

document.addEventListener("change", event => {
  const input = event.target.closest(".js-package-catering-dish");
  if (!input) return;
  const group = input.closest("[data-package-catering-service]");
  if (!group) return;
  const max = Number(group.dataset.requiredCount || input.dataset.max || 0);
  const checked = Array.from(group.querySelectorAll(".js-package-catering-dish:checked"));
  const counter = group.querySelector("[data-catering-dish-counter]");
  if (counter) counter.textContent = `Selected ${checked.length} of ${max}`;
  group.querySelectorAll(".js-package-catering-dish").forEach(box => {
    box.disabled = max > 0 && checked.length >= max && !box.checked;
    box.closest(".checkout-dish-card")?.classList.toggle("is-disabled", box.disabled);
  });
});

function getCustomerReceiptTypeLabel(type = "") {
  const value = String(type || "").toLowerCase();

  if (value === "partial_payment") return "Partial Payment";
  if (value === "final_payment") return "Final Payment";
  if (value === "full_payment") return "Full Payment";

  return "Payment";
}

function moneyNum(value) {
  if (value === null || value === undefined || value === "") return 0;

  const cleaned = String(value).replace(/[^\d.-]/g, "");
  const n = Number(cleaned);

  return Number.isFinite(n) ? n : 0;
}

function hasMoneyValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== "";
}

function firstMoneyValue(...values) {
  for (const value of values) {
    if (hasMoneyValue(value)) return moneyNum(value);
  }
  return null;
}

function getReceiptBookingTotal(booking = {}, receipt = {}) {
  return firstMoneyValue(
    booking.subtotal,
    booking.amount,
    booking.total_amount,
    receipt.total_amount
  ) || 0;
}

function getReceiptBalanceAfter(receipt = {}, booking = {}, totalAmount = 0, paidAmount = 0) {
  const receiptBalance = firstMoneyValue(
    receipt.balance_after,
    receipt.remaining_balance,
    receipt.balance
  );

  if (receiptBalance !== null) return receiptBalance;

  const bookingBalance = firstMoneyValue(
    booking.balance_after,
    booking.balance,
    booking.remaining_balance
  );

  if (bookingBalance !== null) return bookingBalance;

  return Math.max(totalAmount - paidAmount, 0);
}

function getReceiptPaidAmount(receipt = {}, booking = {}, receipts = []) {
  const directPaid = firstMoneyValue(
    receipt.amount_paid,
    receipt.paid_amount,
    receipt.amount,
    receipt.payment_amount
  );

  if (directPaid && directPaid > 0) return directPaid;

  const totalAmount = getReceiptBookingTotal(booking, receipt);
  const balanceAfter = getReceiptBalanceAfter(receipt, booking, totalAmount, 0);

  const sortedReceipts = Array.isArray(receipts)
    ? [...receipts].sort((a, b) => {
        const aDate = new Date(a.paid_at || 0).getTime();
        const bDate = new Date(b.paid_at || 0).getTime();

        if (aDate !== bDate) return aDate - bDate;

        return Number(a.transaction_id || 0) - Number(b.transaction_id || 0);
      })
    : [receipt];

  const currentIndex = sortedReceipts.findIndex(r =>
    String(r.transaction_id) === String(receipt.transaction_id)
  );

  let previousBalance = totalAmount;

  if (currentIndex > 0) {
    for (let i = currentIndex - 1; i >= 0; i--) {
      const prevBalance = firstMoneyValue(
        sortedReceipts[i].balance_after,
        sortedReceipts[i].remaining_balance,
        sortedReceipts[i].balance
      );

      if (prevBalance !== null) {
        previousBalance = prevBalance;
        break;
      }
    }
  }

  return Math.max(previousBalance - balanceAfter, 0);
}

function renderCustomerPaymentHistory(receipts = [], booking = {}) {
    if (!Array.isArray(receipts) || !receipts.length) {
    return `
      <div class="customer-receipt-footer-note">
        No separate payment receipts found yet.
      </div>
    `;
  }

  return `
    <div style="margin-top:18px;">
      <div class="customer-receipt-status-line">
        Payment History / Separate Receipts
      </div>

      <table class="customer-receipt-table customer-inner-scroll">
        <thead>
          <tr>
            <th>Receipt No.</th>
            <th>Type</th>
            <th>Paid</th>
            <th>Balance After</th>
          </tr>
        </thead>
        <tbody>
          ${receipts.map(r => `
            <tr>
              <td>
                <span class="receipt-item-name">
                  ${escHtml(r.receipt_no || `TXN-${r.transaction_id || "-"}`)}
                </span>
                <span class="receipt-item-variant">
                  ${escHtml(r.paid_at || "-")}
                </span>
              </td>
              <td>${escHtml(getCustomerReceiptTypeLabel(r.payment_type))}</td>
              <td>${formatPesoHtml(getReceiptPaidAmount(r, booking, receipts))}</td>
              <td>${formatPesoHtml(getReceiptBalanceAfter(r, booking, getReceiptBookingTotal(booking, r), getReceiptPaidAmount(r, booking, receipts)))}</td>

            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function formatCustomerReceiptDate(value = "") {
  if (!value) return "Waiting confirmation";

  return String(value)
    .replace("T", " ")
    .replace(".000Z", "")
    .slice(0, 19);
}

function parseMaybeJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function renderCustomerBookingReceiptAddons(booking = {}) {
  const selection = (() => {
    try {
      return typeof booking.customer_selections === "string"
        ? JSON.parse(booking.customer_selections || "{}")
        : (booking.customer_selections || {});
    } catch {
      return {};
    }
  })();
  const addons = parseMaybeJsonArray(booking.selected_addons).length
    ? parseMaybeJsonArray(booking.selected_addons)
    : parseMaybeJsonArray(selection.selected_addons);

  if (!addons.length) {
    return `
      <div class="customer-receipt-empty-line">
        No event add-ons selected.
      </div>
    `;
  }

  return `
    <table class="customer-receipt-table customer-inner-scroll">
      <thead>
        <tr>
          <th>Add-on</th>
          <th>Qty</th>
          <th>Unit Price</th>
          <th>Subtotal</th>
        </tr>
      </thead>
      <tbody>
        ${addons.map(addon => {
          const qty = Math.max(1, Number(addon.qty || 1));
          const price = Number(addon.price || 0);
          return `
            <tr>
              <td>
                <span class="receipt-item-name">${escHtml(addon.item_name || addon.name || "Event add-on")}</span>
                <span class="receipt-item-variant">${escHtml(addon.category || "Event Add-on")}</span>
              </td>
              <td>${qty}</td>
              <td>${formatPesoHtml(price)}</td>
              <td>${formatPesoHtml(price * qty)}</td>
            </tr>
          `;
        }).join("")}
      </tbody>
    </table>
  `;
}

function parseMaybeJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function renderCustomerBookingCateringSelections(booking = {}) {
  const dishGroups = parseMaybeJsonArray(booking.selected_catering_dishes);
  const serviceOptions = parseMaybeJsonObject(booking.service_options);
  if (!dishGroups.length && !Object.keys(serviceOptions).length) {
    return `<div class="customer-receipt-empty-line">No catering selections recorded.</div>`;
  }
  return `
    <div class="customer-catering-selection-list">
      ${dishGroups.map(group => {
        const option = serviceOptions[`${group.package_id}:${group.service_id}`] || {};
        return `
          <div class="customer-catering-selection">
            <strong>Catering Service: ${escHtml(group.service_name || "Catering")}</strong>
            ${option.serving_style_name ? `<span>Serving Style: ${escHtml(option.serving_style_name)}</span>` : ""}
            <div>
              ${(Array.isArray(group.dishes) ? group.dishes : []).map(dish => `
                <span class="customer-catering-dish">
                  ${dish.image ? `<img src="${escHtml(dish.image)}" alt="">` : ""}
                  ${escHtml(dish.dish_name || "Dish")}${dish.dish_category ? `, ${escHtml(dish.dish_category)}` : ""}
                </span>
              `).join("")}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderCustomerBookingStructuredServices(booking = {}) {
  const customerSelections = parseMaybeJsonObject(booking.customer_selections);
  const services = Array.isArray(customerSelections.structured_services) ? customerSelections.structured_services : [];
  if (!services.length) return "";
  return `<div class="customer-catering-selection-list">${services.map(service => {
    const category = normalizeServiceCategoryName(service.category || "");
    if (category === "Catering") {
      const dishGroups = (service.dish_groups || []).filter(group => Array.isArray(group.dishes) && group.dishes.length);
      return `<div class="customer-catering-selection"><strong>${escHtml(service.service_name || "Catering")}</strong>${service.guest_count ? `<span>Guest count: ${Number(service.guest_count)}</span>` : ""}${service.serving_style_name ? `<span>Serving style: ${escHtml(service.serving_style_name)}</span>` : ""}${dishGroups.map(group => `<span>${escHtml(group.category_name || "Menu")}: ${escHtml(group.dishes.map(dish => dish.dish_name).join(", "))}</span>`).join("")}${service.customer_notes ? `<span>Catering notes: ${escHtml(service.customer_notes)}</span>` : ""}</div>`;
    }
    if (category === "Photography & Video") {
      const included = service.included_deliverables || [];
      const optional = service.optional_deliverables || [];
      return `<div class="customer-catering-selection"><strong>${escHtml(service.service_name || category)}</strong>${service.coverage_name ? `<span>Coverage: ${escHtml(service.coverage_name)}</span>` : ""}${getServiceDurationSummary(service) ? `<span>${escHtml(getServiceDurationSummary(service))}</span>` : ""}${included.length ? `<span>Included deliverables: ${escHtml(included.map(item => item.deliverable_name).join(", "))}</span>` : ""}${optional.length ? `<span>Optional deliverables: ${escHtml(optional.map(item => item.deliverable_name).join(", "))}</span>` : ""}${service.customer_notes ? `<span>Photography notes: ${escHtml(service.customer_notes)}</span>` : ""}${service.additional_charge ? `<span>Additional charges: ${formatPesoHtml(service.additional_charge)}</span>` : ""}</div>`;
    }
    const isClown = category === "Clown / Magician";
    const operatorConfig = operatorCustomerConfig({ category });
    const request = isClown ? service.special_performance_requests : operatorConfig ? service[operatorConfig.requestKey] : service.special_hosting_requests;
    const requestLabel = isClown ? "Clown / Magician Request" : operatorConfig?.requestLabel || "Special Hosting Requests";
    const durationSummary = getServiceDurationSummary(service);
    const operatorRows = operatorConfig ? operatorSummaryEntries(service.service_details || {}, operatorConfig).map(([label, value]) => `<span><strong>${label}:</strong> ${escHtml(value)}</span>`).join("") : "";
    return `<div class="customer-catering-selection"><strong>${escHtml(service.service_name || service.category || "Service")}</strong>${durationSummary ? `<span>${escHtml(durationSummary)}</span>` : ""}${operatorRows}${(isClown || operatorConfig ? [] : (service.groups || [])).filter(group => !["special program requests", "supported event types"].includes(normalize(group.group_name))).map(group => `<span>${escHtml(group.group_name || "Options")}: ${escHtml((group.selected_options || []).map(option => option.option_name).join(", ") || "None")}</span>`).join("")}${!isClown && !operatorConfig && service.custom_preference ? `<span>Custom preference: ${escHtml(service.custom_preference)}</span>` : ""}${!isClown && !operatorConfig && service.additional_charge ? `<span>Additional charges: ${formatPesoHtml(service.additional_charge)}</span>` : ""}<span class="customer-host-special-request"><strong>${requestLabel}</strong>: ${request ? escHtml(request) : `No ${escHtml(requestLabel.toLowerCase())} provided.`}</span></div>`;
  }).join("")}</div>`;
}

function renderCustomerBookingStructuredReferences(booking = {}) {
  const selections = parseMaybeJsonObject(booking.customer_selections);
  const services = Array.isArray(selections.structured_services) ? selections.structured_services : [];
  return services.map(service => {
    const files = (service.reference_images || []).filter(file => file.path || file.name);
    if (!files.length) return "";
    const category = normalizeServiceCategoryName(service.category || "");
    const operatorConfig = operatorCustomerConfig({ category });
    const referenceLabel = category === "Clown / Magician" ? "Clown / Magician Request" : operatorConfig?.requestLabel || "Reference files";
    return `<div class="customer-receipt-empty-line">${referenceLabel}: ${files.map(file => file.path ? `<a href="${escHtml(file.path)}" target="_blank" rel="noopener">${escHtml(file.name || "View reference")}</a>` : escHtml(file.name)).join(", ")}</div>`;
  }).filter(Boolean).join("");
}

function renderCustomerDocumentModal({ eyebrow = "Customer record", title = "Document", actions = "", body = "", footer = "", className = "" } = {}) {
  return `
    <div class="customer-document-modal ${className}">
      <header class="customer-document-modal__header">
        <div>
          <span class="customer-document-modal__eyebrow">${eyebrow}</span>
          <h2>${title}</h2>
        </div>
        ${actions ? `<div class="customer-document-modal__actions">${actions}</div>` : ""}
      </header>
      <div class="customer-document-modal__scroll customer-inner-scroll" tabindex="0" aria-label="${title} content">
        ${body}
      </div>
      ${footer ? `<footer class="customer-document-modal__footer">${footer}</footer>` : ""}
    </div>
  `;
}

async function loadCustomerReceiptBundle(bookingId) {
  const localBooking = findCustomerBookingById(bookingId);

  if (!localBooking) {
    throw new Error("Booking receipt is not available.");
  }

  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!loggedInUser?.id) {
    if (customerUnauthorizedHandled) throw new Error("Authentication required.");
    throw new Error("Please log in first.");
  }

  const realBookingId = localBooking.booking_id || localBooking.id;

  const [bookingRes, receiptRes] = await Promise.all([
    fetch(`/api/customer-booking-receipt/${encodeURIComponent(realBookingId)}`),
    fetch(`/api/customer/receipts/${encodeURIComponent(realBookingId)}`)
  ]);

  const bookingData = await bookingRes.json();
  const receiptData = await receiptRes.json();

  if (!bookingRes.ok) {
    if (handleCustomerUnauthorizedResponse(bookingRes)) throw new Error("Authentication required.");
    throw new Error(bookingData.message || bookingData.error || "Failed to load booking receipt.");
  }

  if (!receiptRes.ok) {
    if (handleCustomerUnauthorizedResponse(receiptRes)) throw new Error("Authentication required.");
    throw new Error(receiptData.message || receiptData.error || "Failed to load payment receipts.");
  }

  const booking = normalizeCustomerBooking({
    ...localBooking,
    ...(bookingData.booking || {})
  });

  return {
    booking,
    items: Array.isArray(bookingData.items) ? bookingData.items : [],
    receipts: Array.isArray(receiptData) ? receiptData : [],
    bookingId: realBookingId
  };
}

async function openCustomerBookingReceipt(bookingId, forceList = false) {
    try {
    const { booking, receipts, bookingId: realBookingId } =
      await loadCustomerReceiptBundle(bookingId);

    if (!receipts.length) {
      showCustomAlert("No payment receipt found for this booking yet.", "Receipt Not Available");
      return;
    }

      if (receipts.length === 1 && !forceList) {
        openCustomerSinglePaymentReceipt(realBookingId, receipts[0].transaction_id);
        return;
      }

        const sortedReceipts = [...receipts].sort((a, b) => {
        const aDate = new Date(a.paid_at || 0).getTime();
        const bDate = new Date(b.paid_at || 0).getTime();

        if (aDate !== bDate) return aDate - bDate;

        return Number(a.transaction_id || 0) - Number(b.transaction_id || 0);
      });

      const bookingTotal = getReceiptBookingTotal
        ? getReceiptBookingTotal(booking, sortedReceipts[0] || {})
        : Number(booking.subtotal || booking.amount || booking.total_amount || 0);

      const totalPaid = sortedReceipts.reduce((sum, receipt) => {
        if (typeof getReceiptPaidAmount === "function") {
          return sum + getReceiptPaidAmount(receipt, booking, sortedReceipts);
        }

        return sum + Number(receipt.amount_paid || receipt.paid_amount || receipt.amount || 0);
      }, 0);

      const latestReceipt = sortedReceipts[sortedReceipts.length - 1] || {};
      const remainingBalance = typeof getReceiptBalanceAfter === "function"
        ? getReceiptBalanceAfter(latestReceipt, booking, bookingTotal, totalPaid)
        : Math.max(bookingTotal - totalPaid, 0);
      window.customerReceiptListState = {
        bookingId: realBookingId,
        receiptCount: sortedReceipts.length
      };

    const receiptListBody = `
  <div class="customer-receipt-wrap">
    <div class="customer-receipt-sheet receipt-list-sheet">

<div class="receipt-list-hero">
  <div>
    <div class="customer-receipt-brand">Yus Party Shop</div>
    <div class="customer-receipt-subtitle">Payment Receipts</div>
    <p>
      This booking has ${sortedReceipts.length} payment receipt${sortedReceipts.length === 1 ? "" : "s"}.
      Open a receipt below to view the exact payment record.
    </p>
  </div>

  <div class="receipt-list-top-actions">
    <span class="receipt-list-status">
      ${escHtml(prettifyCustomerBookingStatus(booking.payment_status || "unpaid"))}
    </span>

  </div>
</div>

      <div class="receipt-list-info-grid">
        <div class="receipt-list-info">
          <span>Booking No.</span>
          <strong>${escHtml(booking.booking_code || "-")}</strong>
        </div>

        <div class="receipt-list-info">
          <span>Customer</span>
          <strong>${escHtml(booking.customer_name || "Customer")}</strong>
        </div>

        <div class="receipt-list-info">
          <span>Event Type</span>
          <strong>${escHtml(booking.event_type || booking.event || "-")}</strong>
        </div>
      </div>

      <div class="receipt-list-summary">
        <div>
          <span>Booking Total</span>
          <strong>${formatPesoHtml(bookingTotal)}</strong>
        </div>

        <div>
          <span>Total Paid</span>
          <strong>${formatPesoHtml(totalPaid)}</strong>
        </div>

        <div>
          <span>Remaining Balance</span>
          <strong>${formatPesoHtml(remainingBalance)}</strong>
        </div>
      </div>

      <div class="receipt-list-note">
        Select the payment receipt you want to view.
      </div>

      <div class="receipt-list-cards">
        ${sortedReceipts.map((receipt, index) => {
          const paidAmount = typeof getReceiptPaidAmount === "function"
            ? getReceiptPaidAmount(receipt, booking, sortedReceipts)
            : Number(receipt.amount_paid || receipt.paid_amount || receipt.amount || 0);

          const balanceAfter = typeof getReceiptBalanceAfter === "function"
            ? getReceiptBalanceAfter(receipt, booking, bookingTotal, paidAmount)
            : Math.max(bookingTotal - paidAmount, 0);

          const receiptLabel = getCustomerReceiptTypeLabel(receipt.payment_type);
          const paidDate = formatCustomerReceiptDate(receipt.paid_at);

          return `
            <button
              type="button"
              class="receipt-list-card"
              onclick="openCustomerSinglePaymentReceipt('${escHtml(String(realBookingId))}', '${escHtml(String(receipt.transaction_id))}')">

              <div class="receipt-list-card-icon">
                <span class="material-symbols-rounded">receipt_long</span>
              </div>

              <div class="receipt-list-card-main">
                <div class="receipt-list-card-top">
                  <strong>Receipt ${index + 1}</strong>
                  <span>${escHtml(receiptLabel)}</span>
                </div>

                <div class="receipt-list-card-date">
                  Paid on: ${escHtml(paidDate)}
                </div>

                <div class="receipt-list-card-money">
                  <div>
                    <span>Amount Paid</span>
                    <strong>${formatPesoHtml(paidAmount)}</strong>
                  </div>

                  <div>
                    <span>Balance After</span>
                    <strong>${formatPesoHtml(balanceAfter)}</strong>
                  </div>
                </div>
              </div>

              <div class="receipt-list-card-action">
                View
                <span class="material-symbols-rounded">chevron_right</span>
              </div>
            </button>
          `;
        }).join("")}
      </div>

    </div>
  </div>
`;

    const content = renderCustomerDocumentModal({
      eyebrow: `Booking ${escHtml(booking.booking_code || realBookingId)}`,
      title: "Payment Receipts",
      body: receiptListBody,
      footer: `<span>${sortedReceipts.length} payment receipt${sortedReceipts.length === 1 ? "" : "s"}</span><span>${formatPesoHtml(remainingBalance)} remaining</span>`,
      className: "customer-receipt-selector-modal"
    });

    showCustomAlert(content, "Select Receipt", true, "customer-receipt-alert");
  } catch (error) {
    if (customerUnauthorizedHandled) return;
    console.error("Open customer receipt selector error:", error);
    showCustomAlert(error.message || "Unable to load receipts right now.", "Error");
  }
}

function backToCustomerReceiptList(fallbackBookingId = "") {
  const bookingId = window.customerReceiptListState?.bookingId || fallbackBookingId;
  if (!bookingId) {
    closeCustomAlert();
    return;
  }
  openCustomerBookingReceipt(bookingId, true);
}

async function openCustomerSinglePaymentReceipt(bookingId, transactionId) {
  try {
    const { booking, items, receipts } = await loadCustomerReceiptBundle(bookingId);

    const receipt = receipts.find(r =>
      String(r.transaction_id) === String(transactionId)
    );

    if (!receipt) {
      showCustomAlert("Selected payment receipt was not found.", "Error");
      return;
    }

    const itemText = getCustomerBookingTextPart(booking, "items");
    const fallbackItemList = parseCustomerBookingItems(itemText);

    const venueLabel =
      getCustomerBookingTextPart(booking, "Venue") ||
      booking.venue_address ||
      booking.address ||
      "Not set";

    const notesLabel =
      booking.notes ||
      getCustomerBookingTextPart(booking, "Notes") ||
      "No special notes provided.";

    const startDate = booking.event_date || booking.date || "";
    const endDate = booking.event_end_date || startDate;

    const eventSchedule =
      endDate && endDate !== startDate
        ? `${formatCustomerDate(startDate, { month: "long", day: "numeric", year: "numeric" })} to ${formatCustomerDate(endDate, { month: "long", day: "numeric", year: "numeric" })}`
        : formatCustomerDate(startDate, { month: "long", day: "numeric", year: "numeric" });

    const eventStartTime = formatCustomerBookingTime(booking.event_start_time);

    const returnSchedule =
      booking.rental_return_date
        ? `${formatCustomerDate(booking.rental_return_date, { month: "long", day: "numeric", year: "numeric" })} • ${formatCustomerBookingTime(booking.rental_return_time)}`
        : "Not set";
const totalAmount = getReceiptBookingTotal(booking, receipt);
const thisPayment = getReceiptPaidAmount(receipt, booking, receipts);
const balanceAfter = getReceiptBalanceAfter(receipt, booking, totalAmount, thisPayment);
    const sortedReceipts = [...receipts].sort((a, b) => {
      const dateDifference = new Date(a.paid_at || 0).getTime() - new Date(b.paid_at || 0).getTime();
      return dateDifference || Number(a.transaction_id || 0) - Number(b.transaction_id || 0);
    });
    const selectedReceiptIndex = sortedReceipts.findIndex(item => String(item.transaction_id) === String(receipt.transaction_id));
    const previousPayments = sortedReceipts
      .slice(0, Math.max(selectedReceiptIndex, 0))
      .reduce((sum, item) => sum + getReceiptPaidAmount(item, booking, sortedReceipts), 0);
    const totalPaid = sortedReceipts.reduce((sum, item) => sum + getReceiptPaidAmount(item, booking, sortedReceipts), 0);
    const transactionReference = receipt.reference_number || receipt.reference || receipt.transaction_reference || receipt.paymongo_payment_id || "";

    const qrData = booking.booking_qr_token
      ? `${window.location.origin}/staff-scan.html?token=${encodeURIComponent(booking.booking_qr_token)}`
      : "";

    const receiptTypeLabel = getCustomerReceiptTypeLabel(receipt.payment_type);

    const receiptBody = `
      <div class="customer-receipt-wrap">
        <div class="customer-receipt-sheet" id="customer-booking-receipt-print-area">
          <div class="customer-receipt-paper-header customer-receipt-hero">
            <div>
              <div class="customer-receipt-brand">Yus Party Shop</div>
              <h2>Booking Payment Receipt</h2>
              <div class="customer-receipt-subtitle">Customer Copy &middot; ${escHtml(receiptTypeLabel)}</div>
              <div class="customer-receipt-shop-contact">
                <span>Service area: Philippines</span>
                <span>support@yuspartyshop.local</span>
                <span>Customer support through Messages</span>
              </div>
            </div>

            <div class="customer-receipt-qr">
              <div
                id="customer-booking-receipt-qr-box"
                data-qr="${escHtml(qrData)}">
              </div>
              <small>Booking QR</small>
            </div>
          </div>

          <div class="customer-receipt-brand-note"><h3>${escHtml(receiptTypeLabel)}</h3><p>This receipt records this specific payment transaction only.</p></div>

          <section class="customer-receipt-section">
          <h3>Booking Information</h3>
          <div class="customer-receipt-meta">
            <div class="customer-receipt-meta-item">
              <span>Receipt No.</span>
              <strong>${escHtml(receipt.receipt_no || `TXN-${receipt.transaction_id}`)}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Date Paid</span>
              <strong>${escHtml(formatCustomerReceiptDate(receipt.paid_at))}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Booking No.</span>
              <strong>${escHtml(booking.booking_code || "-")}</strong>
            </div>

            ${transactionReference ? `<div class="customer-receipt-meta-item"><span>Transaction / Reference</span><strong>${escHtml(transactionReference)}</strong></div>` : ""}

            <div class="customer-receipt-meta-item">
              <span>Customer</span>
              <strong>${escHtml(booking.customer_name || "Customer")}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Event Type</span>
              <strong>${escHtml(booking.event_type || booking.event || "-")}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Event Schedule</span>
              <strong>${escHtml(eventSchedule)} • ${escHtml(eventStartTime)}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Rental Return</span>
              <strong>${escHtml(returnSchedule)}</strong>
            </div>

            <div class="customer-receipt-meta-item">
              <span>Venue / Address</span>
              <strong>${escHtml(venueLabel)}</strong>
            </div>
          </div>
          </section>

          <div class="customer-receipt-status-line">
            <span>Payment Type: ${escHtml(receiptTypeLabel)}</span>
            <span>Payment Status: ${escHtml(prettifyCustomerBookingStatus(receipt.payment_status || booking.payment_status || "paid"))}</span>
            </div>

          <section class="customer-receipt-section">
          <h3>Package / Service / Rental Details</h3>
          <table class="customer-receipt-table customer-inner-scroll">
            <thead>
              <tr>
           <th>Item Ordered</th>
            <th>Quantity</th>
            <th>Price Each</th>
            <th>Item Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${renderCustomerBookingReceiptItems(items, fallbackItemList)}
            </tbody>
          </table>
          </section>

          <section class="customer-receipt-section">
          <h3>Selected Event Add-ons</h3>
          ${renderCustomerBookingReceiptAddons(booking)}
          </section>

          <section class="customer-receipt-section">
          <h3>Service Selections</h3>
          ${renderCustomerBookingStructuredServices(booking)}
          ${renderCustomerBookingStructuredReferences(booking)}
          ${renderCustomerBookingCateringSelections(booking)}
          </section>

          <section class="customer-receipt-section">
          <h3>Payment Summary</h3>
          <div class="customer-receipt-total">
          <span>Booking Total</span>
            <strong>${formatPesoHtml(totalAmount)}</strong>
          </div>

          <div class="customer-receipt-total">
          <span>Previous Payments</span>
            <strong>${formatPesoHtml(previousPayments)}</strong>
          </div>

          <div class="customer-receipt-total customer-receipt-total--current">
          <span>Payment in This Receipt</span>
            <strong>${formatPesoHtml(thisPayment)}</strong>
          </div>

          <div class="customer-receipt-total">
            <span>Total Paid</span>
            <strong>${formatPesoHtml(totalPaid)}</strong>
          </div>

          <div class="customer-receipt-total">
            <span>Remaining Balance</span>
            <strong>${formatPesoHtml(balanceAfter)}</strong>
          </div>
          </section>

          <div class="customer-receipt-footer-note"><strong>Notes</strong><span>${escHtml(notesLabel)}</span></div>
          <footer class="customer-receipt-paper-footer">
            <strong>Thank you for choosing Yus Party Shop.</strong>
            <span>Keep this receipt for your records.</span>
            <span>This receipt records the payment transaction shown above.</span>
            <span>Customer Copy.</span>
          </footer>
        </div>
      </div>
    `;

    const actions = `
      <button type="button" class="btn btn-outline btn-sm" onclick="backToCustomerReceiptList('${escHtml(String(bookingId))}')"><span class="material-symbols-rounded">arrow_back</span>Back to Receipts</button>
      <button type="button" class="btn btn-primary btn-sm receipt-print-btn" onclick="printCustomerBookingReceipt()"><span class="material-symbols-rounded">print</span>Print</button>`;
    const content = renderCustomerDocumentModal({
      eyebrow: `Booking ${escHtml(booking.booking_code || bookingId)}`,
      title: "Booking Payment Receipt",
      actions,
      body: receiptBody,
      footer: `<span>${escHtml(receiptTypeLabel)}</span><span>${formatPesoHtml(balanceAfter)} remaining</span>`,
      className: "customer-payment-receipt-modal"
    });

    showCustomAlert(content, receiptTypeLabel, true, "customer-receipt-alert");

    setTimeout(() => {
      const qrBox = document.getElementById("customer-booking-receipt-qr-box");
      const qrText = qrBox?.dataset?.qr || "";

      if (qrBox && qrText && window.QRCode) {
        qrBox.innerHTML = "";
        new QRCode(qrBox, {
          text: qrText,
          width: 120,
          height: 120
        });
      } else if (qrBox && !qrText) {
        qrBox.innerHTML = `<small class="table-muted-text">QR unavailable</small>`;
      }
    }, 80);
  } catch (error) {
    if (customerUnauthorizedHandled) return;
    console.error("Open single customer payment receipt error:", error);
    showCustomAlert(error.message || "Unable to load the selected receipt.", "Error");
  }
}

function printCustomerBookingReceipt() {
  const receiptEl = document.getElementById("customer-booking-receipt-print-area");

  if (!receiptEl) {
    showCustomAlert("No booking receipt found to print.", "Error");
    return;
  }

  const printWindow = window.open("", "_blank", "width=900,height=700");

  if (!printWindow) {
    showCustomAlert("Please allow pop-ups to print the receipt.", "Error");
    return;
  }

  const receiptHtml = receiptEl.outerHTML;

  printWindow.document.open();
  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>Booking Payment Receipt</title>

      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">

      <style>
        @page {
          size: A4;
          margin: 14mm;
        }

        * {
          box-sizing: border-box;
        }

        body {
          margin: 0;
          padding: 24px;
          background: #ffffff;
          color: #2d1b2e;
          font-family: "DM Sans", Arial, sans-serif;
          font-size: 13px;
          line-height: 1.45;
        }

        .customer-receipt-sheet {
          width: 100%;
          max-width: 760px;
          margin: 0 auto;
          padding: 28px;
          border: 1px solid #f0d6eb;
          border-radius: 4px;
          background: #ffffff;
        }

        .customer-receipt-hero {
          display: grid;
          grid-template-columns: 170px 1fr;
          gap: 22px;
          align-items: center;
          padding-bottom: 18px;
          margin-bottom: 18px;
          border-bottom: 1px solid #f0d6eb;
        }

        .customer-receipt-qr-box {
          width: 128px;
          height: 128px;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0 auto 8px;
        }

        .customer-receipt-qr-note {
          text-align: center;
          color: #7c5d78;
          font-size: 12px;
        }

        .customer-receipt-brand-note h3 {
          margin: 0 0 8px;
          font-family: "Playfair Display", serif;
          font-size: 24px;
        }

        .customer-receipt-brand-note p {
          margin: 0;
          color: #7c5d78;
        }

        .customer-receipt-meta {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
          margin-bottom: 16px;
        }

        .customer-receipt-meta-item {
          padding: 8px 0;
          border-bottom: 1px solid #f0d6eb;
        }

        .customer-receipt-meta-item span {
          display: block;
          margin-bottom: 4px;
          color: #8b6a8c;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: .04em;
        }

        .customer-receipt-meta-item strong {
          color: #2d1b2e;
        }

        .customer-receipt-status-line {
          padding: 12px;
          margin-bottom: 16px;
          border-radius: 12px;
          background: #fff8fc;
          color: #9d174d;
          font-weight: 700;
        }

        .customer-receipt-table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 18px;
        }

        .customer-receipt-table th,
        .customer-receipt-table td {
          padding: 11px 10px;
          border-bottom: 1px solid #f0d6eb;
          text-align: left;
        }

        .customer-receipt-table th {
          color: #8b6a8c;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: .04em;
          background: #fff1f8;
        }

        .customer-receipt-table th:nth-child(2),
        .customer-receipt-table th:nth-child(3),
        .customer-receipt-table th:nth-child(4),
        .customer-receipt-table td:nth-child(2),
        .customer-receipt-table td:nth-child(3),
        .customer-receipt-table td:nth-child(4) {
          text-align: right;
          white-space: nowrap;
        }

        .receipt-item-name {
          display: block;
          font-weight: 700;
        }

        .receipt-item-variant {
          display: block;
          color: #8b6a8c;
          font-size: 12px;
          margin-top: 2px;
        }

        .customer-receipt-total {
          display: flex;
          justify-content: space-between;
          gap: 18px;
          padding: 14px;
          margin-top: 10px;
          border: 1px solid #f0d6eb;
          border-radius: 12px;
          background: #fff8fc;
        }

        .customer-receipt-total strong {
          color: #db2777;
          font-size: 18px;
        }

        .customer-receipt-total--current {
          border-color: #db2777;
          background: #fff1f8;
        }

        .customer-receipt-section,
        .customer-receipt-total,
        .customer-receipt-paper-footer,
        .customer-receipt-qr-wrap {
          break-inside: avoid;
          page-break-inside: avoid;
        }

        .customer-receipt-paper-footer {
          margin-top: 22px;
          padding-top: 14px;
          border-top: 1px solid #f0d6eb;
          color: #7c5d78;
          text-align: center;
          font-size: 12px;
        }

        .customer-receipt-footer-note {
          margin-top: 16px;
          color: #7c5d78;
          text-align: center;
        }

        @media print {
          body {
            padding: 0;
          }

          .customer-receipt-sheet {
            max-width: none;
            border: none;
            border-radius: 0;
            padding: 0;
          }
        }
      </style>
    </head>

    <body>
      ${receiptHtml}

      <script>
        window.onload = function() {
          setTimeout(function() {
            window.focus();
            window.print();
          }, 300);
        };

        window.onafterprint = function() {
          window.close();
        };
      <\/script>
    </body>
    </html>
  `);

  printWindow.document.close();
}
