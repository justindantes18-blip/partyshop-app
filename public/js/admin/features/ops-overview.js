

const DASHBOARD_SALES_TITLES = {
  week: "Weekly Sales Overview",
  month: "Monthly Sales Overview",
  year: "Yearly Sales Overview"
};

let dashboardSalesPeriod = "month";
let dashboardSalesAnchor = new Date();
let dashboardSalesRequestSequence = 0;
let dashboardRealtimeInvalidationVersion = 0;

function formatDashboardSalesAnchor(date = dashboardSalesAnchor) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function setDashboardSalesLoading(loading) {
  $all("[data-dashboard-sales-period]").forEach(button => {
    button.disabled = loading;
  });
  if ($("#dashSalesPrev")) $("#dashSalesPrev").disabled = loading;
  if ($("#dashSalesNext")) $("#dashSalesNext").disabled = loading;
}

async function loadDashboard({ quiet = false } = {}) {
  const requestSequence = ++dashboardSalesRequestSequence;
  const invalidationVersion = dashboardRealtimeInvalidationVersion;
  const requestedPeriod = dashboardSalesPeriod;
  const requestedAnchor = formatDashboardSalesAnchor(dashboardSalesAnchor);
  globalThis.BackofficeRealtimeInvalidation?.mark("dashboard");

  if (!quiet) setDashboardSalesLoading(true);
  try {
    const data = await fetchJson(API.dashboardRange(requestedPeriod, requestedAnchor));
    if (
      requestSequence !== dashboardSalesRequestSequence ||
      invalidationVersion !== dashboardRealtimeInvalidationVersion
    ) {
      return appState.data.dashboard;
    }
    appState.data.dashboard = data || null;
    globalThis.BackofficeRealtimeInvalidation?.clear("dashboard");
    if (appState.currentPage === "dashboard") renderDashboard();
    return appState.data.dashboard;
  } catch (error) {
    if (requestSequence === dashboardSalesRequestSequence && !quiet) {
      showToast(error.message || "Unable to load the selected sales range.", "error");
    }
    return appState.data.dashboard;
  } finally {
    if (requestSequence === dashboardSalesRequestSequence) setDashboardSalesLoading(false);
  }
}

function loadDashboardSalesRange() {
  return loadDashboard();
}

function shiftDashboardSalesRange(direction) {
  const next = new Date(dashboardSalesAnchor.getFullYear(), dashboardSalesAnchor.getMonth(), dashboardSalesAnchor.getDate());
  if (dashboardSalesPeriod === "week") next.setDate(next.getDate() + (direction * 7));
  else if (dashboardSalesPeriod === "year") next.setFullYear(next.getFullYear() + direction);
  else {
    next.setDate(1);
    next.setMonth(next.getMonth() + direction);
  }
  dashboardSalesAnchor = next;
  loadDashboardSalesRange();
}

function setupDashboardSalesControls() {
  $all("[data-dashboard-sales-period]").forEach(button => {
    button.addEventListener("click", () => {
      const nextPeriod = button.dataset.dashboardSalesPeriod;
      if (!DASHBOARD_SALES_TITLES[nextPeriod] || nextPeriod === dashboardSalesPeriod) return;
      dashboardSalesPeriod = nextPeriod;
      loadDashboardSalesRange();
    });
  });
  $("#dashSalesPrev")?.addEventListener("click", () => shiftDashboardSalesRange(-1));
  $("#dashSalesNext")?.addEventListener("click", () => shiftDashboardSalesRange(1));
}

function renderDashboard() {
  const dashboard = appState.data.dashboard || {};
  const bookings = appState.data.bookings;
  const pendingRequests = Number(dashboard.pendingRequests || 0);

  setText("dashTotalBookings", formatCount(dashboard.totalBookings ?? 0));
  setText("dashUpcomingEvents", formatCount(dashboard.upcomingEvents ?? 0));
  setText("dashTotalBookingsSub", `Events in ${dashboard.eventMonthLabel || currentMonthYearLabel()}`);
  setText("dashUpcomingEventsSub", `Upcoming in ${dashboard.eventMonthLabel || currentMonthYearLabel()}`);
  setText("dashMonthlyRevenue", formatPeso(dashboard.monthlyRevenue ?? 0));
  setText("dashMonthlyRevenueSub", dashboard.monthlyRevenueRangeLabel || currentMonthYearLabel());
  setText("dashPendingRequests", formatCount(pendingRequests));
  setText("dashBookingDistributionSub", `Events in ${dashboard.eventMonthLabel || currentMonthYearLabel()}, grouped by event type.`);
  setText("dashBookingStatusTitle", `Bookings in ${dashboard.eventMonthLabel || currentMonthYearLabel()}`);

  const body = $("#dashboardBookingsBody");
  if (body) {
    const recentBookings = asArray(dashboard.recentBookings);
    const rows = recentBookings.slice(0, 6).map((b) => `
      <tr>
        <td>${esc(getBookingCustomer(b))}</td>
        <td>${esc(firstValue(b, ["event_type", "type"], "—"))}</td>
        <td>${esc(formatDate(firstValue(b, ["event_date", "date"])))}</td>
        <td>${badge(firstValue(b, ["payment_status", "paymentStatus"], "—"))}</td>
        <td>${badge(firstValue(b, ["status", "booking_status"], "—"))}</td>
      </tr>`).join("");
    body.innerHTML = rows || emptyRow(5, "bookings", "empty");
  }

  const ops = $("#dashboardOpsBody");
  if (ops) {
    const operations = asArray(dashboard.operationalTracking).length ? asArray(dashboard.operationalTracking) : asArray(appState.data.requests).slice(0, 6);
    const rows = operations.slice(0, 6).map((r) => `
      <tr>
        <td>${esc(firstValue(r, ["customer_name", "customer", "name"], "Customer"))}</td>
        <td>${esc(firstValue(r, ["request_type", "item_name", "event_type", "message"], "Custom Request"))}</td>
        <td>${esc(formatDate(firstValue(r, ["event_date", "created_at", "date"])))}</td>
        <td>${badge(firstValue(r, ["status"], "pending"))}</td>
      </tr>`).join("");
    ops.innerHTML = rows || emptyRow(4, "custom requests", "empty");
  }

  renderDashboardCharts();
}

function sumCurrentMonth(items, amountKeys) {
  const now = new Date();
  return asArray(items).reduce((sum, item) => {
    const d = toDate(firstValue(item, ["paid_at", "transaction_date", "date", "created_at"]));
    if (!d || d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) return sum;
    return sum + Number(firstValue(item, amountKeys, 0));
  }, 0);
}

function renderDashboardCharts() {
  const dashboard = appState.data.dashboard || {};
  dashboardSalesPeriod = DASHBOARD_SALES_TITLES[dashboard.salesPeriod]
    ? dashboard.salesPeriod
    : dashboardSalesPeriod;
  setText("dashSalesTitle", DASHBOARD_SALES_TITLES[dashboardSalesPeriod]);
  setText("dashSalesRange", dashboard.salesRangeLabel || currentMonthYearLabel());
  $all("[data-dashboard-sales-period]").forEach(button => {
    const active = button.dataset.dashboardSalesPeriod === dashboardSalesPeriod;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  if (!window.Chart) return;
  Chart.defaults.color = "#9ca8bd";
  Chart.defaults.borderColor = "rgba(151, 174, 209, 0.13)";
  Chart.defaults.font.family = "'DM Sans', system-ui, sans-serif";

  const dailySales = asArray(dashboard.dailySales);
  const days = dailySales.length ? dailySales.map((row) => firstValue(row, ["label", "day"], "")) : Array.from({ length: 31 }, (_, i) => String(i + 1));
  const partial = dailySales.length ? dailySales.map((row) => Number(firstValue(row, ["partial_total"], 0))) : Array(31).fill(0);
  const full = dailySales.length ? dailySales.map((row) => Number(firstValue(row, ["full_total"], 0))) : Array(31).fill(0);
  createLineChart("dashboardSalesChart", days, [
    { label: "Partial Payments", data: partial, borderColor: "#ff65bb", backgroundColor: "rgba(255, 47, 146, .16)", pointBackgroundColor: "#ff65bb", pointBorderColor: "#fff", pointRadius: 3, pointHoverRadius: 5, borderWidth: 3, tension: .38, fill: true },
    { label: "Full / Final Payments", data: full, borderColor: "#168cff", backgroundColor: "rgba(22, 140, 255, .14)", pointBackgroundColor: "#168cff", pointBorderColor: "#fff", pointRadius: 3, pointHoverRadius: 5, borderWidth: 3, tension: .38, fill: true },
  ], {
    tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${formatPeso(c.raw)}` } },
    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: (v) => `₱${Number(v).toLocaleString("en-PH")}` }, grid: { color: "rgba(151,174,209,.13)" } } },
  });

  const backendDistribution = asArray(dashboard.bookingDistribution);
  const grouped = {
    labels: backendDistribution.map((row) => firstValue(row, ["label"], "Others")),
    values: backendDistribution.map((row) => Number(firstValue(row, ["count"], 0))),
  };
  createDoughnutChart("dashboardBookingChart", grouped.labels, grouped.values, "dashboardBookingLegend");
}

function renderSidebarAlerts() {
  const box = $("#sidebarAlerts");
  if (!box) return;
  const low = appState.data.inventory.filter((i) => stockStatus(i) === "Low Stock").length;
  const backendPartial = appState.data.monthlyCollections?.kpis?.partial_payments;
  const pending = backendPartial !== undefined
    ? Number(backendPartial || 0)
    : countOpenPartialPayments(appState.data.transactions);
  const alerts = [];
  if (low) alerts.push(["warning", "Low Stock Alert", `${low} item${low === 1 ? "" : "s"} below threshold.`, ""]);
  if (pending) alerts.push(["receipt_long", "Payment Follow-ups", `${pending} partial payment${pending === 1 ? "" : "s"} need follow-up.`, "payment-follow-ups"]);
  box.innerHTML = alerts.map(([icon, title, body, shortcut]) => shortcut
    ? `<button type="button" class="mini-alert mini-alert-action" data-page-target="bookings" data-shortcut-filter="${shortcut}"><span class="material-symbols-rounded">${icon}</span><div><strong>${esc(title)}</strong><small>${esc(body)}</small></div><span class="material-symbols-rounded mini-alert-arrow" aria-hidden="true">arrow_forward</span></button>`
    : `<article class="mini-alert"><span class="material-symbols-rounded">${icon}</span><div><strong>${esc(title)}</strong><small>${esc(body)}</small></div></article>`
  ).join("");
}

function countOpenPartialPayments(transactions) {
  const bookingIds = new Set();
  let count = 0;
  asArray(transactions).forEach((txn) => {
    const statusText = normalize([
      firstValue(txn, ["payment_type"], ""),
      firstValue(txn, ["payment_status"], ""),
      firstValue(txn, ["status"], ""),
    ].join(" "));
    if (!statusText.includes("partial_payment") && !statusText.includes("partial")) return;
    const balance = Number(firstValue(txn, ["balance_after", "balance"], 0));
    if (balance <= 0) return;
    const bookingId = firstValue(txn, ["booking_id"], "");
    if (bookingId) {
      if (bookingIds.has(String(bookingId))) return;
      bookingIds.add(String(bookingId));
    }
    count += 1;
  });
  return count;
}

const ADMIN_DASHBOARD_REALTIME_EVENTS = new Set([
  "booking.created",
  "booking.updated",
  "booking.status_changed",
  "booking.cancellation_requested",
  "booking.cancellation_updated",
  "payment.updated",
  "custom_request.created",
  "custom_request.updated",
  "custom_request.message_created",
  "sales_order.created",
  "sales_order.updated",
  "sales_order.payment_updated"
]);

function invalidateAdminDashboardRealtime() {
  dashboardRealtimeInvalidationVersion += 1;
  globalThis.BackofficeRealtimeInvalidation?.mark("dashboard");
  if (appState.currentPage === "dashboard") {
    scheduleAdminDashboardRealtimeRefresh();
  }
}

const scheduleAdminDashboardRealtimeRefresh =
  globalThis.PartyShopRealtime?.createDebouncedTask(
    async () => {
      if (!appState.adminUser || appState.currentPage !== "dashboard") return;
      await loadDashboard({ quiet: true });
    },
    280
  ) || (() => {});

const scheduleRealtimeInventoryRefresh =
  globalThis.PartyShopRealtime?.createDebouncedTask(
    async () => {
      if (!appState.adminUser) return;
      await loadRealtimeInventoryState();
    },
    280
  ) || (() => {});

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (!ADMIN_DASHBOARD_REALTIME_EVENTS.has(type)) return;

    invalidateAdminDashboardRealtime();

    if (type === "payment.updated" || type === "sales_order.payment_updated") {
      globalThis.BackofficeRealtimeInvalidation?.mark("inventory");
      scheduleRealtimeInventoryRefresh();
    }
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    invalidateAdminDashboardRealtime();
    globalThis.BackofficeRealtimeInvalidation?.mark("inventory");
    scheduleRealtimeInventoryRefresh();
  });
}
