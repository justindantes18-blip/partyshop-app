const customerOrdersState = {
  orders: [],
  search: "",
  status: "all",
  serverNow: null
};

let customerSalesOrderNotificationTargetId = 0;

function openCustomerSalesOrderNotification(orderId) {
  customerSalesOrderNotificationTargetId = Number(orderId || 0);
  custNav("orders");
}

function custOrders() {
  return `
    <div class="page-header customer-orders-header">
      <div>
        <h1>My Orders</h1>
        <p>Track your shop item purchases, payment status, and receipts.</p>
      </div>
    </div>

    <div class="customer-orders-summary" id="customer-orders-summary"></div>

    <div class="customer-orders-toolbar">
      <div class="customer-orders-search customer-floating-field customer-floating-search">
        <span class="material-symbols-rounded">search</span>
        <input 
          type="text" 
          id="customer-orders-search" 
          placeholder=" "
          data-csp-input="handleCustomerOrdersSearch" data-csp-arg-0="" data-csp-arg-0-kind="value"
        >
        <label for="customer-orders-search">Search by order code or item name</label>
      </div>

      <div class="customer-orders-filters customer-inner-scroll" role="tablist" aria-label="Order filters">
        ${["all", "pending", "partial", "paid", "completed", "cancelled"].map(status => `
          <button
            type="button"
            class="customer-orders-filter ${customerOrdersState.status === status ? "active" : ""}"
            data-order-status="${status}"
            data-csp-click="handleCustomerOrdersStatusFilter" data-csp-arg-0="${status}" data-csp-arg-0-kind="string"
          >
            ${status === "all" ? "All" : status.charAt(0).toUpperCase() + status.slice(1)}
          </button>
        `).join("")}
      </div>

      <div class="customer-orders-toolbar-actions">
        <button type="button" class="btn btn-outline btn-sm customer-refund-entry-btn" data-csp-click="openCustomerRefundRequests">
          <span class="material-symbols-rounded" aria-hidden="true">currency_exchange</span>
          Refund Requests
        </button>
      </div>
    </div>

    <div id="customer-orders-count" class="customer-orders-count"></div>

    <div id="customer-orders-list" class="customer-orders-shell">
      <div class="customer-order-empty">
        <span class="material-symbols-rounded">shopping_bag</span>
        <h3>Loading orders...</h3>
      </div>
    </div>
  `;
}

async function loadCustomerOrdersPage() {
  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!loggedInUser?.id) {
    if (customerUnauthorizedHandled) return;
    showCustomAlert("Please log in first.", "Login Required");
    return;
  }

  const list = document.getElementById("customer-orders-list");
  if (list) {
    list.innerHTML = `
      <div class="customer-order-empty">
        <span class="material-symbols-rounded">hourglass_top</span>
        <h3>Loading orders...</h3>
      </div>
    `;
  }

  try {
    const response = await fetch("/api/customer-sales-orders");
    const data = await response.json();

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      showCustomAlert(data.message || data.error || "Failed to load orders.", "Error");
      return;
    }

    customerOrdersState.orders = Array.isArray(data.orders) ? data.orders : [];
    customerOrdersState.serverNow = data.server_now || null;
    renderCustomerOrders();
    globalThis.CustomerRealtimeInvalidation?.clear("orders");
    if (customerSalesOrderNotificationTargetId) {
      const orderId = customerSalesOrderNotificationTargetId;
      customerSalesOrderNotificationTargetId = 0;
      await openCustomerSalesReceipt(orderId);
    }
  } catch (error) {
    console.error("Customer orders load error:", error);
    showCustomAlert("Unable to connect to the server.", "Error");
  }
}

function customerOrderBadgeClass(status = "") {
  const value = String(status || "").toLowerCase();

  if (value === "paid" || value === "completed") return "success";
  if (value === "partial") return "warning";
  if (value === "processing" || value === "confirmed") return "info";
  if (value === "cancelled" || value === "canceled" || value === "refunded") return "danger";
  return "neutral";
}

function handleCustomerOrdersSearch(value = "") {
  customerOrdersState.search = String(value || "").trim().toLowerCase();
  renderCustomerOrders();
}

function handleCustomerOrdersStatusFilter(value = "all") {
  customerOrdersState.status = String(value || "all").toLowerCase();
  document.querySelectorAll(".customer-orders-filter").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.orderStatus === customerOrdersState.status);
  });
  renderCustomerOrders();
}

function getFilteredCustomerOrders() {
  const search = customerOrdersState.search || "";
  const status = customerOrdersState.status || "all";

  return (customerOrdersState.orders || []).filter(order => {
    const paymentStatus = String(order.payment_status || "").toLowerCase();
    const orderStatus = String(order.status || "").toLowerCase();
    const itemSearchText = getCustomerOrderItems(order).map(item => [
      item.item_name,
      item.selected_color,
      item.selected_size,
      item.selected_design,
      item.qty
    ].filter(Boolean).join(" ")).join(" ");

    const searchableText = [
      order.order_code,
      order.receipt_code,
      order.items_text,
      itemSearchText,
      order.fulfillment_method,
      order.pickup_date,
      order.pickup_time,
      order.fulfillment_time,
      order.total_amount,
      paymentStatus,
      orderStatus
    ].join(" ").toLowerCase();

    const matchesSearch = !search || searchableText.includes(search);

    const matchesStatus =
      status === "all" ||
      paymentStatus === status ||
      orderStatus === status;

    return matchesSearch && matchesStatus;
  });
}

function getCustomerOrderBalance(order = {}) {
  return Math.max(0, Number(order.total_amount || 0) - Number(order.amount_paid || 0));
}

function renderCustomerOrdersSummary() {
  const wrap = document.getElementById("customer-orders-summary");
  if (!wrap) return;

  const orders = customerOrdersState.orders || [];
  const paid = orders.filter(order => String(order.payment_status || "").toLowerCase() === "paid").length;
  const pendingPartial = orders.filter(order => {
    const payment = String(order.payment_status || "").toLowerCase();
    return payment === "pending" || payment === "partial" || payment === "unpaid" || getCustomerOrderBalance(order) > 0;
  }).length;
  const completed = orders.filter(order => String(order.status || "").toLowerCase() === "completed").length;

  const cards = [
    { icon: "receipt_long", label: "Total Orders", note: "All shop purchases", value: orders.length, accent: "primary" },
    { icon: "paid", label: "Paid Orders", note: "Payment complete", value: paid, accent: "success" },
    { icon: "pending_actions", label: "Pending / Partial", note: "Needs attention", value: pendingPartial, accent: "warning" },
    { icon: "task_alt", label: "Completed Orders", note: "Ready or fulfilled", value: completed, accent: "info" }
  ];

  wrap.innerHTML = cards.map(card => `
    <article class="customer-orders-summary-card customer-orders-summary-card--${card.accent}">
      <span class="material-symbols-rounded">${card.icon}</span>
      <div class="customer-orders-summary-copy">
        <small>${escHtml(card.label)}</small>
        <span>${escHtml(card.note)}</span>
      </div>
      <strong>${Number(card.value || 0)}</strong>
    </article>
  `).join("");
}

function getCustomerOrderItems(order = {}) {
  if (Array.isArray(order.items) && order.items.length) return order.items;

  return String(order.items_text || "")
    .split(",")
    .map(text => text.trim())
    .filter(Boolean)
    .map(text => ({ item_name: text, qty: "" }));
}

function customerOrderVariantLines(item = {}) {
  return [
    item.selected_color ? `Color: ${item.selected_color}` : "",
    item.selected_size ? `Size: ${item.selected_size}` : "",
    item.selected_design ? `Design: ${item.selected_design}` : ""
  ].filter(Boolean);
}

function renderCustomerOrderItemSummary(order = {}) {
  const items = getCustomerOrderItems(order);
  const visible = items.slice(0, 2);
  const hiddenCount = Math.max(0, items.length - visible.length);

  if (!visible.length) {
    return `<div class="customer-order-item-summary"><strong>Shop items</strong><small>${Number(order.item_count || 0)} item(s)</small></div>`;
  }

  return `
    <div class="customer-order-item-summary">
      ${visible.map(item => {
        const variants = customerOrderVariantLines(item);
        const qty = item.qty ? ` x${Number(item.qty || 0)}` : "";
        return `
          <div class="customer-order-item-line">
            <strong>${escHtml(item.item_name || "Shop item")}${escHtml(qty)}</strong>
            ${variants.length ? `<small>${variants.map(escHtml).join(" · ")}</small>` : ""}
          </div>
        `;
      }).join("")}
      ${hiddenCount ? `<span class="customer-order-more">+${hiddenCount} more</span>` : ""}
    </div>
  `;
}

function renderCustomerOrderChip(status = "") {
  const value = String(status || "pending").toLowerCase();
  return `<span class="customer-order-chip customer-order-chip--${customerOrderBadgeClass(value)}">${escHtml(value)}</span>`;
}

function renderCustomerOrderMoney(order = {}) {
  const paid = Number(order.amount_paid || 0);
  const balance = getCustomerOrderBalance(order);

  return `
    <div class="customer-order-money">
      <strong>${formatPesoHtml(Number(order.total_amount || 0))}</strong>
      ${paid > 0 ? `<small>Paid: ${formatPesoHtml(paid)}</small>` : ""}
      ${balance > 0 ? `<small>Balance: ${formatPesoHtml(balance)}</small>` : ""}
    </div>
  `;
}

function formatCustomerOrderDate(dateValue = "") {
  if (!dateValue) return "Not set";

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric"
  });
}

function getOrderFulfillmentTime(order = {}) {
  return (
    order.pickup_time ||
    order.fulfillment_time ||
    order.delivery_time ||
    ""
  );
}

function formatCustomerOrderTime(timeValue = "") {
  if (!timeValue) return "";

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

function formatCustomerOrderSchedule(order = {}) {
  const dateLabel = formatCustomerOrderDate(order.pickup_date);
  const timeLabel = formatCustomerOrderTime(getOrderFulfillmentTime(order));

  if (!timeLabel) return dateLabel;

  return `${dateLabel} • ${timeLabel}`;
}

function resolveCustomerOrderRefundUiState(order = {}, serverNowIso = null) {
  const elig = order?.refund_eligibility;
  if (elig && typeof elig === "object") {
    if (elig.has_existing_refund) {
      return {
        mode: "view_refund",
        label: "View Refund",
        refundId: Number(elig.existing_refund_id || 0) || null,
        status: String(elig.existing_refund_status || ""),
        statusLabel: String(elig.existing_refund_label || "Refund Requested")
      };
    }
    if (elig.can_request_refund === true) {
      return {
        mode: "request_refund",
        label: "Refund Request",
        deadlineAt: elig.deadline_at || null
      };
    }
    return {
      mode: "none",
      isExpired: Boolean(elig.is_expired),
      statusLabel: null
    };
  }

  const paymentStatus = String(order?.payment_status || "unpaid").toLowerCase();
  const isPaid = Number(order?.amount_paid || 0) > 0
    || ["paid", "partial", "partially_paid", "completed", "success"].includes(paymentStatus);
  const policy = globalThis.PartyShopPaymentPolicy;
  if (!isPaid || !policy?.orderRefundWindow) {
    return { mode: "none", isExpired: false, statusLabel: null };
  }
  const win = policy.orderRefundWindow({
    paidAt: order?.paid_at || null,
    requestedAt: serverNowIso || undefined,
    isPaid
  });
  if (win.eligible) {
    return { mode: "request_refund", label: "Refund Request", deadlineAt: win.deadline };
  }
  return { mode: "none", isExpired: win.status === "expired", statusLabel: null };
}

function renderCustomerOrders() {
  const list = document.getElementById("customer-orders-list");
  const countEl = document.getElementById("customer-orders-count");
  if (!list) return;

  renderCustomerOrdersSummary();
  const orders = getFilteredCustomerOrders();

  if (countEl) {
    const total = customerOrdersState.orders.length;
    const showing = orders.length;

    countEl.textContent = total
      ? `Showing ${showing} of ${total} order${total > 1 ? "s" : ""}`
      : "";
  }

  if (!customerOrdersState.orders.length) {
    list.innerHTML = `
      <div class="customer-order-empty">
        <span class="material-symbols-rounded">shopping_bag</span>
        <h3>No orders yet</h3>
        <p class="customer-section-copy">Shop party items and your orders will appear here.</p>
        <button type="button" class="btn btn-primary btn-sm" data-csp-click="custNav" data-csp-arg-0="products" data-csp-arg-0-kind="string">
          Browse Shop Items
        </button>
      </div>
    `;
    return;
  }

  if (!orders.length) {
    list.innerHTML = `
      <div class="customer-order-empty">
        <span class="material-symbols-rounded">search_off</span>
        <h3>No matching orders</h3>
        <p class="customer-section-copy">Try a different keyword or status filter.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = `
    <div class="customer-orders-table-card">
      <div class="customer-orders-table-scroll customer-inner-scroll" tabindex="0" aria-label="Customer orders table">
        <table class="customer-orders-table">
          <thead>
            <tr>
              <th>Order No.</th>
              <th>Items</th>
              <th>Date</th>
              <th>Total</th>
              <th>Payment</th>
              <th>Status</th>
              <th class="customer-orders-action-heading">Action</th>
            </tr>
          </thead>

          <tbody>
            ${orders.map(order => {
              const paymentStatus = String(order.payment_status || "unpaid").toLowerCase();
              const orderStatus = String(order.status || "pending").toLowerCase();
              const dateLabel = order.pickup_date || order.date || "";
              const fulfillmentLabel = String(order.fulfillment_method || "pickup").toLowerCase();
              const linkedBookingCode = order.linked_booking_code || "";
              const refundUi = resolveCustomerOrderRefundUiState(order, customerOrdersState?.serverNow || null);

              return `
                <tr tabindex="0">
                  <td data-label="Order No.">
                    <div class="order-code-cell">${escHtml(order.order_code || "-")}</div>
                    <div class="order-item-sub">${linkedBookingCode ? `Linked to Booking ${escHtml(linkedBookingCode)}` : `${escHtml(fulfillmentLabel)} order`}</div>
                  </td>

                  <td data-label="Items">
                    ${renderCustomerOrderItemSummary(order)}
                  </td>

                  <td data-label="Date">
                    <div class="order-date-cell">${escHtml(formatCustomerOrderDate(dateLabel))}</div>
                  </td>

                  <td data-label="Total">
                    ${renderCustomerOrderMoney(order)}
                  </td>

                  <td data-label="Payment">
                    ${renderCustomerOrderChip(paymentStatus)}
                  </td>

                  <td data-label="Status">
                    <div class="customer-order-status-stack">
                      ${renderCustomerOrderChip(orderStatus)}
                      ${refundUi.mode === "view_refund" && refundUi.statusLabel
                        ? `<span class="customer-order-refund-tag">${escHtml(refundUi.statusLabel)}</span>`
                        : ""}
                    </div>
                  </td>

                  <td data-label="Action" class="order-action-cell">
                    <div class="order-action-buttons">
                      <button 
                        type="button" 
                        class="btn btn-primary btn-sm js-view-customer-sales-receipt"
                        data-order-id="${Number(order.id)}"
                      >
                        ${linkedBookingCode ? "View Combined Receipt" : "View Receipt"}
                      </button>
                      ${refundUi.mode === "view_refund"
                        ? `<button
                            type="button"
                            class="btn btn-outline btn-sm"
                            data-csp-click="openCustomerRefundRequests"
                            data-csp-arg-0="order"
                            data-csp-arg-0-kind="string"
                            data-csp-arg-1="${Number(order.id)}"
                            data-csp-arg-1-kind="string"
                          >
                            View Refund
                          </button>`
                        : refundUi.mode === "request_refund"
                          ? `<button
                              type="button"
                              class="btn btn-outline btn-sm"
                              data-csp-click="openCustomerRefundRequests"
                              data-csp-arg-0="order"
                              data-csp-arg-0-kind="string"
                              data-csp-arg-1="${Number(order.id)}"
                              data-csp-arg-1-kind="string"
                            >
                              Refund Request
                            </button>`
                          : ""}
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildSalesCheckoutItems(items = []) {
  return normalizeCustomerCart(items)
    .filter(item =>
      String(item.item_type || "").toLowerCase() === "for_sale" &&
      positiveCartInteger(item.inventory_id) &&
      positiveCartInteger(item.qty)
    )
    .map(item => ({
      inventory_id: positiveCartInteger(item.inventory_id),
      variant_id: positiveCartInteger(item.variant_id) || null,
      qty: positiveCartInteger(item.qty)
    }));
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  const scheduleCustomerSalesOrderRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!getLoggedInCustomer() || customerUnauthorizedHandled) return;
        if (!globalThis.CustomerRealtimeInvalidation?.isPageActive("orders")) return;
        await loadCustomerOrdersPage();
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    if (!String(event.detail?.type || "").startsWith("sales_order.")) return;
    globalThis.CustomerRealtimeInvalidation?.mark("orders");
    if (globalThis.CustomerRealtimeInvalidation?.isPageActive("orders")) {
      scheduleCustomerSalesOrderRealtimeRefresh();
    }
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    globalThis.CustomerRealtimeInvalidation?.mark("orders");
    if (globalThis.CustomerRealtimeInvalidation?.isPageActive("orders")) {
      scheduleCustomerSalesOrderRealtimeRefresh();
    }
  });
}

if (typeof module === "object" && module.exports) {
  module.exports = {
    custOrders,
    resolveCustomerOrderRefundUiState,
    renderCustomerOrders,
    customerOrdersState
  };
}
