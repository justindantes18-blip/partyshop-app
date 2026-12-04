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

  let currentReceipt = null;
  let completionSubmitting = false;

  function escHtml(value = "") {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function num(value = 0) {
    return Number(value || 0).toLocaleString("en-PH", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
  }

  function badgeClass(status = "") {
    const value = String(status || "").toLowerCase();

    if (value === "paid") return "badge-paid";
    if (value === "completed") return "badge-completed";
    if (value === "cancelled") return "badge-cancelled";
    if (value === "unpaid") return "badge-unpaid";

    return "badge-pending";
  }

  function renderItems(items = []) {
    if (!items.length) {
      return `
        <tr>
          <td colspan="4">No items found.</td>
        </tr>
      `;
    }

    return items.map(item => {
      const variant = [item.selected_color, item.selected_size]
        .filter(Boolean)
        .join(" / ");

      return `
        <tr>
          <td>
            <strong>${escHtml(item.item_name || "-")}</strong>
            ${variant ? `<span class="muted">Variant: ${escHtml(variant)}</span>` : ""}
          </td>
          <td>${Number(item.qty || 0)}</td>
          <td>₱${num(item.unit_price)}</td>
          <td>₱${num(item.subtotal)}</td>
        </tr>
      `;
    }).join("");
  }

  function showMessage(type, text) {
    const msg = document.getElementById("scan-message");
    if (!msg) return;

    msg.className = `message show ${type}`;
    msg.textContent = text;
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

  function renderReceipt(data) {
    const order = data.order || {};
    const items = Array.isArray(data.items) ? data.items : [];

    const isPaid = String(order.payment_status || "").toLowerCase() === "paid";
    const isCompleted = String(order.status || "").toLowerCase() === "completed";
    const canComplete = isPaid && !isCompleted;

    const content = document.getElementById("scan-content");

    content.innerHTML = `
      <div class="receipt-top">
        <div class="receipt-title">
          <h2>Sales Receipt</h2>
          <p>Verify the order details before marking it as completed.</p>
        </div>

        <div class="receipt-code">
          <span>Receipt Code</span>
          <strong>${escHtml(order.receipt_code || order.order_code || "-")}</strong>
        </div>
      </div>

      <div class="info-grid">
        <div class="info-card">
          <span>Order Code</span>
          <strong>${escHtml(order.order_code || "-")}</strong>
        </div>

        <div class="info-card">
          <span>Customer</span>
          <strong>${escHtml(order.customer_name || "-")}</strong>
        </div>

        <div class="info-card">
          <span>Fulfillment</span>
          <strong>${escHtml(order.fulfillment_method || "-")}</strong>
        </div>

        <div class="info-card">
          <span>Pickup / Delivery Date</span>
          <strong>${escHtml(order.pickup_date || "Not set")}</strong>
        </div>

        <div class="info-card">
          <span>Payment Status</span>
          <strong class="badge ${badgeClass(order.payment_status)}">
            ${escHtml(order.payment_status || "unpaid")}
          </strong>
        </div>

        <div class="info-card">
          <span>Order Status</span>
          <strong class="badge ${badgeClass(order.status)}">
            ${escHtml(order.status || "pending")}
          </strong>
        </div>

        <div class="info-card">
          <span>Paid At</span>
          <strong>${escHtml(
          formatBusinessTimestamp(
            order.paid_at
          )
        )}</strong>
        </div>

        <div class="info-card">
          <span>Completed At</span>
          <strong>${escHtml(
            formatBusinessTimestamp(
              order.completed_at,
              "Not completed yet"
            )
          )}</strong>
        </div>

        <div class="info-card">
          <span>Completed By</span>
          <strong>${escHtml(order.completed_by || "Not assigned")}</strong>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Qty</th>
              <th>Unit Price</th>
              <th>Subtotal</th>
            </tr>
          </thead>
          <tbody>
            ${renderItems(items)}
          </tbody>
        </table>
      </div>

      <div class="total-box">
        <div class="total-card">
          <span>Total Amount</span>
          <strong>₱${num(order.total_amount)}</strong>
        </div>
      </div>

      <div class="message" id="scan-message"></div>

      <div class="complete-panel">
        <div class="field">
          <label>Staff Authorization</label>
          <span>
            This action uses the currently signed-in Owner,
            Admin, or Staff account.
          </span>
        </div>

        <button
          type="button"
          class="btn btn-primary"
          id="complete-order-btn"
          ${canComplete ? "" : "disabled"}
        >
          <span class="material-symbols-outlined">task_alt</span>
          ${isCompleted ? "Already Completed" : "Mark as Completed"}
        </button>

        
      </div>
    `;

    document.getElementById("complete-order-btn")?.addEventListener("click", completeOrder);
    document.getElementById("reload-btn")?.addEventListener("click", loadReceipt);

    if (!isPaid) {
      showMessage("error", "This order is not paid yet. It cannot be completed.");
    }

    if (isCompleted) {
      showMessage("success", "This order has already been completed.");
    }
  }

  function renderError(message) {
    const content = document.getElementById("scan-content");

    content.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-outlined">error</span>
        <h2>Unable to verify receipt</h2>
        <p>${escHtml(message || "Invalid or expired QR code.")}</p>
      </div>
    `;
  }

  async function loadReceipt() {
    if (!token) {
      renderError("Invalid or missing QR code.");
      return;
    }

    const content = document.getElementById("scan-content");
    content.innerHTML = `
      <div class="loading">
        <span class="material-symbols-outlined">hourglass_top</span>
        <h2>Loading receipt...</h2>
        <p>Please wait while the QR receipt is being verified.</p>
      </div>
    `;

    try {
      const response = await fetch(`/api/sales-orders/receipt/${encodeURIComponent(token)}`);
      const data = await readJsonResponse(response);

      if (!response.ok) {
        renderError(
          safeResponseMessage(response, data, "Unable to load receipt verification.")
        );
        return;
      }

      currentReceipt = data;
      renderReceipt(data);
    } catch (error) {
      console.error("Load receipt error:", error);
      renderError("Unable to connect to the server.");
    }
  }

  function formatBusinessTimestamp(
  value,
  fallback = "Not recorded"
) {
  if (!value) {
    return fallback;
  }

  return globalThis
    .PartyShopBusinessTime
    ?.formatDateTime?.(value) ||
    fallback;
}

 async function completeOrder() {
if (completionSubmitting) return;
if (!token) return;

const btn = document.getElementById("complete-order-btn");

if (!btn) return;

completionSubmitting = true;
btn.disabled = true;
btn.innerHTML = `
  <span class="material-symbols-outlined">hourglass_top</span>
  Completing...
`;

try {
  const response = await fetch(`/api/sales-orders/complete/${encodeURIComponent(token)}`, {
    method: "POST"
  });

  const data = await readJsonResponse(response);

  if (!response.ok) {
    showMessage(
      "error",
      safeResponseMessage(response, data, "Unable to complete the order.")
    );

    btn.disabled = false;
    btn.innerHTML = `
      <span class="material-symbols-outlined">task_alt</span>
      Mark as Completed
    `;

    return;
  }

  showMessage("success", data.message || "Order completed successfully.");

  setTimeout(loadReceipt, 700);
} catch (error) {
  console.error("Complete order error:", error);
  showMessage("error", "Unable to connect to the server.");

  btn.disabled = false;
  btn.innerHTML = `
    <span class="material-symbols-outlined">task_alt</span>
    Mark as Completed
  `;
} finally {
  completionSubmitting = false;
}
}

  loadReceipt();
