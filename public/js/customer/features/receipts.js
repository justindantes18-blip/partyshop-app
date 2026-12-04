function finishCustomerReceiptPrintWindow(printWindow) {
  printWindow.addEventListener("load", () => {
    setTimeout(() => {
      printWindow.focus();
      printWindow.print();
    }, 300);
  }, { once: true });
  printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  printWindow.document.close();
}

let customerRealtimeReceiptState = null;
let pendingCustomerRealtimeReceiptBookingId = 0;
let customerRealtimeSalesReceiptOrderId = 0;

function renderCustomerRefundSummary(summary) {
  if (!(Number(summary?.total) > 0)) return '';
  return `<section class="customer-receipt-section"><h3>Confirmed refunds</h3>
    <div class="customer-receipt-total"><span>Refunded amount</span><strong>${formatPesoHtml(Number(summary.total))}</strong></div>
    <p>Original payment amounts above remain unchanged. These refunds are separate adjustments.</p>
    ${(summary.refunds || []).map(row => `<p>${escHtml(row.receipt_no)}: ${formatPesoHtml(Number(row.amount))}</p>`).join('')}</section>`;
}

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
    if (Number(order.linked_booking_id || 0) > 0) {
      customerRealtimeSalesReceiptOrderId = Number(order.id || orderId || 0);
      await openCustomerBookingReceipt(
        Number(order.linked_booking_id),
        false,
        customerRealtimeSalesReceiptOrderId
      );
      return;
    }
    customerRealtimeSalesReceiptOrderId = Number(order.id || orderId || 0);
    const paymentStatus = String(order.payment_status || "unpaid").toLowerCase();
    const orderStatus = String(order.status || "pending").toLowerCase();
    const orderBalance = Math.max(0, Number(order.total_amount || 0) - Number(order.amount_paid || 0));

    const itemSubtotal = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
    const receiptBody = `
      <div class="customer-receipt-wrap">
        <article class="customer-receipt-sheet" id="customer-sales-receipt-print-area">
        <header class="customer-receipt-paper-header">
          <div>
            <div class="customer-receipt-brand-lockup">
              <img class="receipt-brand-logo" src="/images/yus-logo.png" alt="YUS Party Favors" width="500" height="500">
              <span class="customer-receipt-brand">YUS Party Favors</span>
            </div>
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
                <strong>${escHtml(formatCustomerReceiptDate(order.paid_at))}</strong>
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

          ${renderCustomerRefundSummary(order.refund_summary)}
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
        <link rel="stylesheet" href="${window.location.origin}/css/sales-receipt-print.css">
      </head>
      <body>
        <div class="customer-payment-receipt-modal customer-sales-receipt-modal">
          ${receiptClone.outerHTML}
        </div>
      </body>
    </html>
  `);
  finishCustomerReceiptPrintWindow(printWindow);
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
  if (value === "combined_checkout") return "Combined Checkout";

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
        const aDate =
          customerReceiptTimestampMillis(
            a.paid_at
          );

        const bDate =
          customerReceiptTimestampMillis(
            b.paid_at
          );

        if (aDate !== bDate) {
          return aDate - bDate;
        }

        return (
          Number(a.transaction_id || 0) -
          Number(b.transaction_id || 0)
        );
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
    <div class="customer-receipt-spaced-block">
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
                  ${escHtml(
                  r.paid_at
                    ? formatCustomerReceiptDate(r.paid_at)
                    : "-"
                )}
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
  if (!value) {
    return "Waiting confirmation";
  }

  return globalThis
    .PartyShopBusinessTime
    ?.formatDateTime?.(value) ||
    "Waiting confirmation";
}

function customerReceiptTimestampMillis(
  value = ""
) {
  const parsed =
    globalThis
      .PartyShopBusinessTime
      ?.parseInstant?.(value);

  return parsed
    ? parsed.getTime()
    : 0;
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
  const renderService = service => {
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
  };
  if (booking.booking_origin === "custom_package_builder" && booking.base_package_name) {
    const included = services.filter(service => Number(service.package_id || 0) > 0);
    const additional = services.filter(service => Number(service.package_id || 0) <= 0);
    return `<div class="customer-catering-selection-list">
      ${included.length ? `<div class="customer-receipt-empty-line"><strong>Included through ${escHtml(booking.base_package_name)}</strong></div>${included.map(renderService).join("")}` : ""}
      ${additional.length ? `<div class="customer-receipt-empty-line"><strong>Additional Services</strong></div>${additional.map(renderService).join("")}` : ""}
    </div>`;
  }
  return `<div class="customer-catering-selection-list">${services.map(renderService).join("")}</div>`;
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

function renderCustomerCombinedReceiptSections(booking = {}, items = [], services = [], shopItems = []) {
  const rentals = (items || []).filter(item =>
    String(item.item_type || "").toLowerCase() === "for_rent"
  );
  const bookingItems = (items || []).filter(item =>
    !["for_rent", "event_addon"].includes(String(item.item_type || "").toLowerCase())
  );
  const bookingAddons = (items || []).filter(item =>
    String(item.item_type || "").toLowerCase() === "event_addon"
  );
  const packageName = booking.display_title || booking.package_name || "Event Booking";
  const packageContext = booking.booking_origin === "custom_package_builder" && booking.base_package_name
    ? `Based on ${booking.base_package_name}`
    : (booking.package_name || "Server-confirmed booking portion");
  const structuredSelections = parseMaybeJsonObject(booking.customer_selections);
  const structuredServices = Array.isArray(structuredSelections.structured_services)
    ? structuredSelections.structured_services
    : [];
  const hasServices = services.length > 0 || structuredServices.length > 0;
  const detailHeading = booking.booking_origin === "custom_package_builder"
    ? "Custom Package Details"
    : "Booking Details";

  return `
    <section class="customer-receipt-section customer-receipt-section--combined">
      <h3>${detailHeading}</h3>
      <div class="customer-receipt-meta">
        <div class="customer-receipt-meta-item customer-receipt-meta-item--wide">
          <span>Booking</span>
          <strong>${escHtml(packageName)}</strong>
          <small class="receipt-item-variant">${escHtml(packageContext)}</small>
        </div>
      </div>
      ${bookingItems.length ? `<div class="customer-receipt-table-wrap customer-inner-scroll"><table class="customer-receipt-table"><thead><tr><th>Booking Item</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(bookingItems)}</tbody></table></div>` : ""}
    </section>

    ${hasServices ? `<section class="customer-receipt-section customer-receipt-section--combined">
      <h3>Services</h3>
      ${services.length ? `<div class="customer-receipt-table-wrap customer-inner-scroll"><table class="customer-receipt-table"><thead><tr><th>Service</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(services.map(service => ({ ...service, item_name: service.service_name, item_type: service.category })))}</tbody></table></div>` : ""}
      ${renderCustomerBookingStructuredServices(booking)}
    </section>` : ""}

    ${rentals.length ? `<section class="customer-receipt-section customer-receipt-section--combined">
      <h3>Rentals</h3>
      <div class="customer-receipt-table-wrap customer-inner-scroll"><table class="customer-receipt-table"><thead><tr><th>Rental</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(rentals)}</tbody></table></div>
    </section>` : ""}

    ${bookingAddons.length ? `<section class="customer-receipt-section customer-receipt-section--combined">
      <h3>Booking Add-ons</h3>
      <div class="customer-receipt-table-wrap customer-inner-scroll"><table class="customer-receipt-table"><thead><tr><th>Add-on</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(bookingAddons)}</tbody></table></div>
    </section>` : ""}

    ${shopItems.length ? `<section class="customer-receipt-section customer-receipt-section--combined">
      <h3>Shop Items</h3>
      <div class="customer-receipt-table-wrap customer-inner-scroll">
        <table class="customer-receipt-table">
          <thead><tr><th>Shop Item</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead>
          <tbody>${renderCustomerBookingReceiptItems(shopItems)}</tbody>
        </table>
      </div>
    </section>` : ""}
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
    shopItems: Array.isArray(bookingData.shop_items) ? bookingData.shop_items : [],
    shopFulfillment: bookingData.shop_fulfillment || null,
    services: Array.isArray(bookingData.services) ? bookingData.services : [],
    combinedReceipt: bookingData.combined_receipt || null,
    receipts: Array.isArray(receiptData) ? receiptData : [],
    bookingId: realBookingId
  };
}

async function openCustomerBookingReceipt(
  bookingId,
  forceList = false,
  linkedSalesOrderId = 0
) {
    customerRealtimeSalesReceiptOrderId = Number(linkedSalesOrderId || 0);
    try {
    const { booking, receipts, combinedReceipt, bookingId: realBookingId } =
      await loadCustomerReceiptBundle(bookingId);

    if (!receipts.length) {
      showCustomAlert("No payment receipt found for this booking yet.", "Receipt Not Available");
      return;
    }

      if (combinedReceipt?.is_combined || (receipts.length === 1 && !forceList)) {
        openCustomerSinglePaymentReceipt(realBookingId, receipts[0].transaction_id);
        return;
      }

      const sortedReceipts =
        [...receipts].sort((a, b) => {
          const aDate =
            customerReceiptTimestampMillis(
              a.paid_at
            );

          const bDate =
            customerReceiptTimestampMillis(
              b.paid_at
            );

          if (aDate !== bDate) {
            return aDate - bDate;
          }

          return (
            Number(a.transaction_id || 0) -
            Number(b.transaction_id || 0)
          );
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
    <div class="customer-receipt-brand">YUS Party Favors</div>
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
              data-csp-click="openCustomerSinglePaymentReceipt" data-csp-arg-0="${escHtml(String(realBookingId))}" data-csp-arg-0-kind="string" data-csp-arg-1="${escHtml(String(receipt.transaction_id))}" data-csp-arg-1-kind="string">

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
    customerRealtimeReceiptState = {
      mode: "list",
      bookingId: Number(realBookingId || 0),
      transactionId: null,
      salesOrderId: customerRealtimeSalesReceiptOrderId
    };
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
    const { booking, items, shopItems, services, combinedReceipt, receipts } = await loadCustomerReceiptBundle(bookingId);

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

    const legacyReturnSchedule =
      booking.rental_return_date
        ? `${formatCustomerDate(booking.rental_return_date, { month: "long", day: "numeric", year: "numeric" })} • ${formatCustomerBookingTime(booking.rental_return_time)}`
        : "";
    const rentalReturnMethod = String(booking.rental_return_method || "").toLowerCase();
    const hasRentalLifecycle = ["customer_return", "staff_pickup"].includes(rentalReturnMethod)
      || Boolean(booking.rental_return_date || booking.rental_return_time || booking.rental_pickup_date);
    const returnSchedule = rentalReturnMethod === "staff_pickup"
      ? `Staff Pickup: ${formatCustomerDate(booking.rental_pickup_date, { month: "long", day: "numeric", year: "numeric" })}, ${formatCustomerBookingTime(booking.rental_pickup_window_start)}–${formatCustomerBookingTime(booking.rental_pickup_window_end)} at Event Venue`
      : `${rentalReturnMethod === "customer_return" ? "Return to Store: " : legacyReturnSchedule ? "Legacy Return Schedule: " : ""}${legacyReturnSchedule}`;
    const rentalReturnMarkup = hasRentalLifecycle
      ? `<div class="customer-receipt-meta-item"><span>Rental Return</span><strong>${escHtml(returnSchedule)}</strong></div>`
      : "";
    const isCombinedReceipt = Boolean(combinedReceipt?.is_combined);
const totalAmount = isCombinedReceipt ? Number(combinedReceipt.total || 0) : getReceiptBookingTotal(booking, receipt);
const thisPayment = isCombinedReceipt ? Number(combinedReceipt.amount_paid || 0) : getReceiptPaidAmount(receipt, booking, receipts);
const balanceAfter = isCombinedReceipt ? Number(combinedReceipt.remaining_balance ?? combinedReceipt.remaining_booking_balance ?? 0) : getReceiptBalanceAfter(receipt, booking, totalAmount, thisPayment);
    const sortedReceipts = [...receipts].sort((a, b) => {
      const dateDifference = customerReceiptTimestampMillis(
  a.paid_at) - customerReceiptTimestampMillis(
      b.paid_at)
      return dateDifference || Number(a.transaction_id || 0) - Number(b.transaction_id || 0);
    });
    const selectedReceiptIndex = sortedReceipts.findIndex(item => String(item.transaction_id) === String(receipt.transaction_id));
    const previousPayments = isCombinedReceipt ? 0 : sortedReceipts
      .slice(0, Math.max(selectedReceiptIndex, 0))
      .reduce((sum, item) => sum + getReceiptPaidAmount(item, booking, sortedReceipts), 0);
    const totalPaid = isCombinedReceipt
      ? Number(combinedReceipt.amount_paid || 0)
      : sortedReceipts.reduce((sum, item) => sum + getReceiptPaidAmount(item, booking, sortedReceipts), 0);
    const transactionReference = receipt.reference_number || receipt.reference || receipt.transaction_reference || receipt.paymongo_payment_id || "";

    const qrData =
      getCustomerBookingVerificationUrl(
        booking
      );

    const receiptTypeLabel = getCustomerReceiptTypeLabel(receipt.payment_type);
    const bookingDisplayTitle = booking.display_title || booking.package_name || booking.pkg || "Booking";
    const customPackageContext = booking.booking_origin === "custom_package_builder"
      ? (booking.base_package_name ? `Based on: ${booking.base_package_name}` : "Standalone selection")
      : "";
    const isCustomPackage = booking.booking_origin === "custom_package_builder";

    const receiptBody = `
      <div class="customer-receipt-wrap">
        <div class="customer-receipt-sheet" id="customer-booking-receipt-print-area">
          <div class="customer-receipt-paper-header customer-receipt-hero">
            <div>
              <div class="customer-receipt-brand-lockup">
                <img class="receipt-brand-logo" src="/images/yus-logo.png" alt="YUS Party Favors" width="500" height="500">
                <div class="customer-receipt-brand">YUS Party Favors</div>
              </div>
              <h2>${escHtml(isCombinedReceipt ? "Combined Receipt" : (isCustomPackage ? "Custom Package Receipt" : bookingDisplayTitle))}</h2>
              <div class="customer-receipt-subtitle">Customer Copy &middot; ${escHtml(isCombinedReceipt ? "One Combined Checkout" : receiptTypeLabel)}</div>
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

          <div class="customer-receipt-brand-note"><h3>${escHtml(isCombinedReceipt ? "Combined Checkout" : receiptTypeLabel)}</h3><p>${customPackageContext ? `${escHtml(customPackageContext)}. ` : ""}${isCombinedReceipt ? "Your Booking and linked Shop Items are presented together as one customer transaction." : "This receipt records this specific payment transaction only."}</p></div>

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

            ${isCombinedReceipt ? `<div class="customer-receipt-meta-item"><span>Checkout No.</span><strong>${escHtml(combinedReceipt.checkout_code || "-")}</strong></div><div class="customer-receipt-meta-item"><span>Order No.</span><strong>${escHtml(combinedReceipt.order_code || "-")}</strong></div>` : ""}

            <div class="customer-receipt-meta-item">
              <span>Booking</span>
              <strong>${escHtml(bookingDisplayTitle)}</strong>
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

            ${rentalReturnMarkup}

            <div class="customer-receipt-meta-item">
              <span>Venue / Address</span>
              <strong>${escHtml(venueLabel)}</strong>
            </div>
          </div>
          </section>

          ${renderCustomerRefundSummary(booking.refund_summary)}
          <div class="customer-receipt-status-line">
            <span>Payment Type: ${escHtml(receiptTypeLabel)}</span>
            <span>Payment Status: ${escHtml(prettifyCustomerBookingStatus(isCombinedReceipt ? combinedReceipt.payment_status : (receipt.payment_status || booking.payment_status || "paid")))}</span>
            </div>

          ${isCombinedReceipt ? renderCustomerCombinedReceiptSections(booking, items, services, shopItems) : `<section class="customer-receipt-section">
          <h3>${booking.booking_origin === "custom_package_builder" ? "Custom Package Details" : "Booking Details"}</h3>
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

          ${isCustomPackage && shopItems.length ? `<section class="customer-receipt-section"><h3>Shop Items</h3><table class="customer-receipt-table customer-inner-scroll"><thead><tr><th>Shop Item</th><th>Quantity</th><th>Price Each</th><th>Item Subtotal</th></tr></thead><tbody>${renderCustomerBookingReceiptItems(shopItems)}</tbody></table></section>` : ""}

          <section class="customer-receipt-section">
          <h3>Selected Event Add-ons</h3>
          ${renderCustomerBookingReceiptAddons(booking)}
          </section>

          <section class="customer-receipt-section">
          <h3>${booking.booking_origin === "custom_package_builder" ? "Custom Package Services" : "Service Selections"}</h3>
          ${renderCustomerBookingStructuredServices(booking)}
          ${renderCustomerBookingStructuredReferences(booking)}
          ${renderCustomerBookingCateringSelections(booking)}
          </section>
          `}

          <section class="customer-receipt-section">
          <h3>Payment Summary</h3>
          <div class="customer-receipt-total">
          <span>${isCombinedReceipt ? "Booking Subtotal" : "Booking Total"}</span>
            <strong>${formatPesoHtml(isCombinedReceipt ? combinedReceipt.booking_subtotal : totalAmount)}</strong>
          </div>

          ${isCombinedReceipt ? `<div class="customer-receipt-total"><span>Shop Items Subtotal</span><strong>${formatPesoHtml(combinedReceipt.shop_items_subtotal)}</strong></div><div class="customer-receipt-total customer-receipt-total--grand"><span>Combined Total</span><strong>${formatPesoHtml(totalAmount)}</strong></div><div class="customer-receipt-total"><span>Payment Plan</span><strong>${String(combinedReceipt.payment_plan || "").toLowerCase() === "full" ? "Pay in Full" : "50% Downpayment"}</strong></div>` : ""}

          ${!isCombinedReceipt ? `<div class="customer-receipt-total">
          <span>Previous Payments</span>
            <strong>${formatPesoHtml(previousPayments)}</strong>
          </div>` : ""}

          <div class="customer-receipt-total customer-receipt-total--current">
          <span>${isCombinedReceipt ? "Total Paid" : "Payment in This Receipt"}</span>
            <strong>${formatPesoHtml(thisPayment)}</strong>
          </div>

          ${!isCombinedReceipt ? `<div class="customer-receipt-total">
            <span>Total Paid</span>
            <strong>${formatPesoHtml(totalPaid)}</strong>
          </div>` : ""}

          <div class="customer-receipt-total">
            <span>Remaining Balance</span>
            <strong>${formatPesoHtml(balanceAfter)}</strong>
          </div>
          </section>

          <div class="customer-receipt-footer-note"><strong>Notes</strong><span>${escHtml(notesLabel)}</span></div>
          <footer class="customer-receipt-paper-footer">
            <strong>Thank you for choosing YUS Party Favors.</strong>
            <span>Keep this receipt for your records.</span>
            <span>${isCombinedReceipt ? "This is the customer receipt for the linked Booking and Shop Items checkout." : "This receipt records the payment transaction shown above."}</span>
            <span>Customer Copy.</span>
          </footer>
        </div>
      </div>
    `;

    const actions = `
      ${isCombinedReceipt ? "" : `<button type="button" class="btn btn-outline btn-sm" data-csp-click="backToCustomerReceiptList" data-csp-arg-0="${escHtml(String(bookingId))}" data-csp-arg-0-kind="string"><span class="material-symbols-rounded">arrow_back</span>Back to Receipts</button>`}
      <button type="button" class="btn btn-primary btn-sm receipt-print-btn" data-csp-click="printCustomerBookingReceipt"><span class="material-symbols-rounded">print</span>Print</button>`;
    const content = renderCustomerDocumentModal({
      eyebrow: `Booking ${escHtml(booking.booking_code || bookingId)}`,
      title: isCombinedReceipt ? "Combined Receipt" : "Booking Payment Receipt",
      actions,
      body: receiptBody,
      footer: `<span>${escHtml(isCombinedReceipt ? "Combined Checkout" : receiptTypeLabel)}</span><span>${formatPesoHtml(balanceAfter)} remaining</span>`,
      className: `customer-payment-receipt-modal${isCombinedReceipt ? " customer-combined-receipt-modal" : ""}`
    });

    showCustomAlert(content, isCombinedReceipt ? "Combined Receipt" : receiptTypeLabel, true, "customer-receipt-alert");
    customerRealtimeReceiptState = {
      mode: "single",
      bookingId: Number(bookingId || 0),
      transactionId: String(transactionId || ""),
      salesOrderId: customerRealtimeSalesReceiptOrderId
    };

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
  const printTitle = receiptEl.closest(".customer-combined-receipt-modal")
    ? "Combined Receipt"
    : "Booking Payment Receipt";

  printWindow.document.open();
  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>${printTitle}</title>

      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
        <link rel="stylesheet" href="${window.location.origin}/css/booking-receipt-print.css">
    </head>

    <body>
      ${receiptHtml}

    </body>
    </html>
  `);

  finishCustomerReceiptPrintWindow(printWindow);
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const scheduleCustomerReceiptRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        const state = customerRealtimeReceiptState;
        const alert = document.getElementById("custom-alert");
        const receiptIsOpen =
          alert?.classList.contains("open") &&
          Boolean(alert.querySelector(".customer-payment-receipt-modal, .customer-receipt-selector-modal"));

        if (
          !state ||
          !receiptIsOpen ||
          Number(state.bookingId || 0) !== pendingCustomerRealtimeReceiptBookingId
        ) {
          return;
        }

        if (state.mode === "list") {
          await openCustomerBookingReceipt(
            state.bookingId,
            true,
            state.salesOrderId
          );
          return;
        }

        await openCustomerSinglePaymentReceipt(
          state.bookingId,
          state.transactionId
        );
      },
      220
    ) || (() => {});

  let pendingCustomerRealtimeSalesReceiptOrderId = 0;
  const scheduleCustomerSalesReceiptRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (
          pendingCustomerRealtimeSalesReceiptOrderId <= 0 ||
          pendingCustomerRealtimeSalesReceiptOrderId !== customerRealtimeSalesReceiptOrderId ||
          !document.getElementById("custom-alert")?.classList.contains("open") ||
          !document.querySelector(
            "#custom-alert .customer-sales-receipt-modal, " +
            "#custom-alert .customer-combined-receipt-modal"
          )
        ) {
          return;
        }
        await openCustomerSalesReceipt(pendingCustomerRealtimeSalesReceiptOrderId);
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (type === "payment.updated") {
      pendingCustomerRealtimeReceiptBookingId = Number(
        event.detail?.payload?.bookingId || 0
      );
      if (pendingCustomerRealtimeReceiptBookingId > 0) {
        scheduleCustomerReceiptRealtimeRefresh();
      }
      return;
    }

    if (
      type.startsWith("sales_order.") &&
      Number(event.detail?.payload?.salesOrderId || 0) ===
        customerRealtimeSalesReceiptOrderId &&
      document.getElementById("custom-alert")?.classList.contains("open") &&
      document.querySelector(
        "#custom-alert .customer-sales-receipt-modal, " +
        "#custom-alert .customer-combined-receipt-modal"
      )
    ) {
      pendingCustomerRealtimeSalesReceiptOrderId = Number(
        event.detail?.payload?.salesOrderId || 0
      );
      scheduleCustomerSalesReceiptRealtimeRefresh();
    }
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    pendingCustomerRealtimeReceiptBookingId = Number(
      customerRealtimeReceiptState?.bookingId || 0
    );
    if (pendingCustomerRealtimeReceiptBookingId > 0) {
      scheduleCustomerReceiptRealtimeRefresh();
    }

    if (
      customerRealtimeSalesReceiptOrderId > 0 &&
      document.getElementById("custom-alert")?.classList.contains("open") &&
      document.querySelector(
        "#custom-alert .customer-sales-receipt-modal, " +
        "#custom-alert .customer-combined-receipt-modal"
      )
    ) {
      pendingCustomerRealtimeSalesReceiptOrderId = customerRealtimeSalesReceiptOrderId;
      scheduleCustomerSalesReceiptRealtimeRefresh();
    }
  });
}
