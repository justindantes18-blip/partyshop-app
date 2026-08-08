// Shared operational Transactions, Sales Orders, collections, receipts, and printing.

function updateTransactionTabs() {
  $all("[data-transaction-tab]").forEach((tab) => {
    tab.classList.toggle("is-active", (tab.dataset.transactionTab || "all") === appState.activeTransactionTab);
  });
}

function transactionQueryString() {
  const params = new URLSearchParams();
  const dateRange = String($("#txnDateFilter")?.value || "").trim();
  const type = $("#txnTypeFilter")?.value || "";
  const source = $("#txnSourceFilter")?.value || "";
  const status = $("#txnStatusFilter")?.value || "";
  const search = String($("#txnSearch")?.value || "").trim().replace(/\s+/g, " ");

  if (dateRange) params.set("date_range", dateRange);
  if (type) params.set("payment_type", type);
  if (source) params.set("source", source);
  if (status) params.set("status", status);
  if (search) params.set("search", search);

  return params.toString();
}

function transactionUrl(baseUrl) {
  const query = transactionQueryString();
  return query ? `${baseUrl}?${query}` : baseUrl;
}

function transactionSummaryUrl() {
  return transactionUrl(API.transactionCollections);
}

let transactionLoadSequence = 0;

async function loadTransactions() {
  const requestSequence = ++transactionLoadSequence;
  const [salesData, collectionsData, orderData] = await Promise.all([
    fetchFirstAvailable([transactionUrl(API.adminSales)], {}),
    fetchFirstAvailable([transactionSummaryUrl()], null),
    fetchFirstAvailable([transactionUrl(API.adminSalesOrders)], {}),
  ]);

  if (requestSequence !== transactionLoadSequence) return appState.data.transactions;

  appState.data.transactions = asArray(salesData?.transactions || salesData);
  appState.data.monthlyCollections = collectionsData;
  appState.data.salesOrders = asArray(orderData?.orders || orderData);

  appState.data.salesMeta = {
    totalRevenue: Number(salesData?.totalRevenue || 0),
    paidRevenue: Number(salesData?.paidRevenue || 0),
    count: Number(salesData?.count || appState.data.transactions.length || 0),
    totalSalesRevenue: Number(orderData?.totalSalesRevenue || 0),
    salesOrderCount: Number(orderData?.count || appState.data.salesOrders.length || 0),
  };

  renderTransactions();
  renderSidebarAlerts();
  return appState.data.transactions;
}

const MONTH_SHORT_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG_LABELS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COLLECTED_STATUSES = new Set(["paid", "partial", "success", "completed"]);
const EXCLUDED_COLLECTION_STATUSES = new Set(["pending", "unpaid", "failed", "cancelled", "canceled", "awaiting_payment", "refunded"]);
const COLLECTION_CATEGORY_OPTIONS = ["Booking / Rental Payments", "Sales Orders / Shop Item Orders", "Sales Orders", "Shop Products", "Packages", "Services", "Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Bookings", "Others"];

function isCollectedRecord(record) {
  const status = normalize(firstValue(record, ["status"]));
  const paymentStatus = normalize(firstValue(record, ["payment_status"]));
  if (EXCLUDED_COLLECTION_STATUSES.has(status) || EXCLUDED_COLLECTION_STATUSES.has(paymentStatus)) return false;
  return COLLECTED_STATUSES.has(status) || COLLECTED_STATUSES.has(paymentStatus);
}

function collectionAmount(record, keys = ["collected_amount", "paid_amount_display", "amount", "amount_paid"]) {
  for (const key of keys) {
    const value = Number(record?.[key] || 0);
    if (value) return value;
  }
  return 0;
}

function getTransactionDate(record) {
  return toDate(firstValue(record, ["paid_at", "transaction_date", "created_at", "date"]));
}

function normalizeTransactionDateRangeInput(value) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  return raw
    .replace(/^(\d{4}-\d{2}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4})\s*(?:to|[-–])\s*(\d{4})$/i, "$1 - $2")
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ");
}

function parseTransactionDateFilter(value) {
  const raw = normalizeTransactionDateRangeInput(value);
  const now = new Date();
  if (!raw) {
    const start = new Date(now.getFullYear(), 0, 1);
    const end = endOfMonth(now.getFullYear(), now.getMonth());
    end.setHours(23, 59, 59, 999);
    return {
      mode: "default",
      start,
      end,
      label: "This Month's Collections",
      subtitle: `Collected in ${MONTH_LONG_LABELS[now.getMonth()]} ${now.getFullYear()}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[now.getMonth()]} ${now.getFullYear()}`,
      titleYear: now.getFullYear(),
    };
  }

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const startRaw = parts[0];
  const endRaw = parts[1] || parts[0];
  const start = parseFlexibleDate(startRaw, false);
  const end = parseFlexibleDate(endRaw, true);
  if (!start || !end) return parseTransactionDateFilter("");
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);

  const isRange = parts.length > 1;
  const isYear = !isRange && /^\d{4}$/.test(startRaw);
  const isMonth = !isRange && /^\d{4}-\d{2}$/.test(startRaw);
  const isExactDate = !isRange && /^\d{4}-\d{2}-\d{2}$/.test(startRaw);
  const sameYear = start.getFullYear() === end.getFullYear();
  const monthRange = isRange && /^\d{4}-\d{2}$/.test(startRaw) && /^\d{4}-\d{2}$/.test(endRaw);

  if (isYear) {
    const year = start.getFullYear();
    const currentYearEnd = year === now.getFullYear() ? now.getMonth() : 11;
    const cappedEnd = endOfMonth(year, currentYearEnd);
    cappedEnd.setHours(23, 59, 59, 999);
    return {
      mode: "year",
      start,
      end: cappedEnd,
      label: "Selected Year Collections",
      subtitle: `Collected in ${year}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[currentYearEnd]} ${year}`,
      titleYear: year,
    };
  }

  if (isMonth) {
    return {
      mode: "month",
      start,
      end,
      label: "Selected Month Collections",
      subtitle: `Collected in ${MONTH_LONG_LABELS[start.getMonth()]} ${start.getFullYear()}`,
      rangeLabel: `${MONTH_LONG_LABELS[start.getMonth()]} ${start.getFullYear()}`,
      titleYear: start.getFullYear(),
    };
  }

  if (isExactDate) {
    const fullDate = start.toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" });
    return {
      mode: "date",
      start,
      end,
      label: "Selected Period Collections",
      subtitle: `Collected on ${fullDate}`,
      rangeLabel: fullDate,
      titleYear: start.getFullYear(),
    };
  }

  const subtitleStart = start.toLocaleDateString("en-PH", { month: "short", day: monthRange ? undefined : "numeric", year: "numeric" });
  const subtitleEnd = end.toLocaleDateString("en-PH", { month: "short", day: monthRange ? undefined : "numeric", year: "numeric" });
  return {
    mode: "range",
    start,
    end,
    label: "Selected Period Collections",
    subtitle: `Collected from ${subtitleStart} to ${subtitleEnd}`,
    rangeLabel: sameYear
      ? `${MONTH_SHORT_LABELS[start.getMonth()]}-${MONTH_SHORT_LABELS[end.getMonth()]} ${start.getFullYear()}`
      : `${MONTH_SHORT_LABELS[start.getMonth()]} ${start.getFullYear()}-${MONTH_SHORT_LABELS[end.getMonth()]} ${end.getFullYear()}`,
    titleYear: sameYear ? start.getFullYear() : `${start.getFullYear()}-${end.getFullYear()}`,
  };
}

function transactionFilterState() {
  return {
    date: parseTransactionDateFilter($("#txnDateFilter")?.value || ""),
    query: $("#txnSearch")?.value || "",
    type: $("#txnTypeFilter")?.value || "",
    source: $("#txnSourceFilter")?.value || "",
    status: $("#txnStatusFilter")?.value || "",
    tab: appState.activeTransactionTab || "all",
  };
}

function transactionMatchesFilters(txn, filters) {
  const txnDate = getTransactionDate(txn);

  if (!txnDate || txnDate < filters.date.start || txnDate > filters.date.end) return false;

  const isSales = normalize(firstValue(txn, ["source_type", "source"], "")) === "sales_order" || Boolean(firstValue(txn, ["sales_order_id"], ""));
  const hasBalance = Number(firstValue(txn, ["balance_after", "balance"], 0)) > 0 || isPartialTransaction(txn) || ["partial", "unpaid"].includes(normalize(firstValue(txn, ["status", "payment_status"], "")));
  if (filters.tab === "booking" && isSales) return false;
  if (filters.tab === "sales" && !isSales) return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  if (!filterValueMatches(firstValue(txn, ["payment_type", "type"]), filters.type)) return false;

  if (
    filters.source &&
    !filterValueMatches(firstValue(txn, ["source_label", "category_label", "source_category", "source_type", "source"]), filters.source)
  ) {
    return false;
  }

  if (
    filters.status &&
    !filterValueMatches(firstValue(txn, ["status", "transaction_payment_status", "payment_status"]), filters.status)
  ) {
    return false;
  }

  return textMatches(txn, filters.query, [
    "receipt_no",
    "receipt_number",
    "transaction_id",
    "reference_code",
    "booking_code",
    "sales_order_code",
    "order_code",
    "customer_name",
    "customer",
    "payment_type",
    "type",
    "payment_method",
    "method",
    "source",
    "source_type",
    "source_label",
    "category_label",
    "source_category",
    "status",
    "transaction_payment_status",
    "payment_status",
    "package_name"
  ]);
}

function salesOrderMatchesFilters(order, filters) {
  const orderDate = toDate(firstValue(order, ["paid_at", "created_at", "date", "pickup_date"]));

  if (!orderDate || orderDate < filters.date.start || orderDate > filters.date.end) return false;

  const hasBalance = Number(firstValue(order, ["balance", "balance_after"], 0)) > 0 || ["partial", "unpaid"].includes(normalize(firstValue(order, ["payment_status", "status"], "")));
  if (filters.tab === "booking") return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  if (filters.type && !filterValueMatches("sales_order", filters.type)) return false;

  if (filters.source && !["Sales Orders", "Sales Orders / Items Sold", "Sales Orders / Shop Item Orders", "Shop Products"].some(value => filterValueMatches(value, filters.source))) return false;

  if (
    filters.status &&
    !filterValueMatches(firstValue(order, ["status", "payment_status"]), filters.status) &&
    !filterValueMatches(firstValue(order, ["payment_status", "status"]), filters.status)
  ) {
    return false;
  }

  return textMatches(order, filters.query, [
    "order_code",
    "sales_order_code",
    "reference_code",
    "receipt_code",
    "booking_code",
    "customer_name",
    "items_text",
    "payment_method",
    "source",
    "category",
    "status",
    "payment_status",
    "fulfillment_method"
  ]);
}

function buildMonthBuckets(filters) {
  const buckets = [];
  const cursor = new Date(filters.date.start.getFullYear(), filters.date.start.getMonth(), 1);
  const end = new Date(filters.date.end.getFullYear(), filters.date.end.getMonth(), 1);
  while (cursor <= end) {
    buckets.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth(),
      label: filters.date.mode === "month" ? `${MONTH_SHORT_LABELS[cursor.getMonth()]} ${cursor.getFullYear()}` : MONTH_SHORT_LABELS[cursor.getMonth()],
      total: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  if (filters.date.mode === "date") {
    return [{
      year: filters.date.start.getFullYear(),
      month: filters.date.start.getMonth(),
      label: filters.date.start.toLocaleDateString("en-PH", { month: "short", day: "numeric" }),
      total: 0,
    }];
  }
  return buckets;
}

function backendTransactionSummary() {
  const summary = appState.data.monthlyCollections;
  if (!summary || !summary.kpis || !Array.isArray(summary.monthly_collections)) return null;
  const context = summary.filter_context || {};
  const kpis = summary.kpis || {};
  return {
    titleYear: String(context.chart_title || "").replace(/^Collections by Month\s*/i, "").replace(/[()]/g, "") || new Date().getFullYear(),
    chartTitle: context.chart_title || "",
    label: context.collection_label || "This Month's Collections",
    subtitle: context.collection_subtitle || "",
    rangeLabel: context.chart_range_label || context.label || "",
    labels: summary.monthly_collections.map((row) => firstValue(row, ["label", "month"], "")),
    totals: summary.monthly_collections.map((row) => Number(firstValue(row, ["total"], 0))),
    total: Number(kpis.selected_period_collections || 0),
    kpiTotal: Number(kpis.current_month_collections ?? kpis.selected_period_collections ?? 0),
    totalTransactions: Number(kpis.total_transactions || 0),
    partialPayments: Number(kpis.partial_payments || 0),
    fullPayments: Number(kpis.full_payments || 0),
    categoryDistribution: asArray(summary.category_distribution),
    categoryOptions: asArray(summary.category_options || summary.category_distribution).map((row) => firstValue(row, ["label"], row)).filter(Boolean),
  };
}

function emptyTransactionSummary(filters) {
  const buckets = buildMonthBuckets(filters);
  return {
    titleYear: filters.date.titleYear,
    chartTitle: "",
    label: filters.date.label || "Selected Period Collections",
    subtitle: filters.date.subtitle || "",
    rangeLabel: filters.date.rangeLabel || "Loading range",
    labels: buckets.map((bucket) => bucket.label),
    totals: buckets.map(() => 0),
    total: 0,
    kpiTotal: 0,
    totalTransactions: 0,
    packageBookingSales: 0,
    shopItemSales: 0,
    remainingBalances: 0,
    partialPayments: 0,
    fullPayments: 0,
    categoryDistribution: [],
    categoryOptions: [],
  };
}

function salesOrderCollectionAmount(order) {
  return Number(firstValue(order, ["total_amount", "total", "amount"], 0)) || 0;
}

function getSalesOrderDate(order) {
  return toDate(firstValue(order, ["paid_at", "created_at", "date", "pickup_date"]));
}

function isPartialTransaction(txn) {
  const paymentType = normalize(firstValue(txn, ["payment_type", "type"]));
  const status = normalize(firstValue(txn, ["status"]));
  const paymentStatus = normalize(firstValue(txn, ["payment_status", "transaction_payment_status"]));

  return (
    paymentType === "partial_payment" ||
    paymentType === "partial" ||
    status === "partial" ||
    paymentStatus === "partial"
  );
}

function isSalesOrderCollected(order) {
  const status = normalize(firstValue(order, ["status"]));
  const paymentStatus = normalize(firstValue(order, ["payment_status"]));

  if (["cancelled", "canceled", "failed", "refunded", "awaiting_payment"].includes(status)) return false;
  if (["cancelled", "canceled", "failed", "refunded", "unpaid", "pending"].includes(paymentStatus)) return false;

  return paymentStatus === "paid" || status === "completed";
}

function buildFilteredTransactionSummary(filteredTxns, filteredOrders, filters) {
  const buckets = buildMonthBuckets(filters);
  const bucketTotals = new Map();

  buckets.forEach((bucket) => {
    bucketTotals.set(`${bucket.year}-${bucket.month + 1}`, 0);
  });

  const categoryTotals = new Map();
  let totalCollections = 0;
  let partialPayments = 0;
  let fullPayments = 0;
  let totalTransactions = 0;
  let packageBookingSales = 0;
  let shopItemSales = 0;
  let remainingBalances = 0;

  filteredTxns.forEach((txn) => {
    if (!isCollectedRecord(txn)) return;

    const date = getTransactionDate(txn);
    if (!date) return;

    const amount = collectionAmount(txn);
    if (!amount) return;

    const key = `${date.getFullYear()}-${date.getMonth() + 1}`;
    bucketTotals.set(key, Number(bucketTotals.get(key) || 0) + amount);

    const category = firstValue(txn, ["category_label", "source_category", "source"], "Others");
    categoryTotals.set(category, Number(categoryTotals.get(category) || 0) + amount);

    totalCollections += amount;
    totalTransactions += 1;
    remainingBalances += Number(firstValue(txn, ["balance_after", "balance"], 0));

    if (isPartialTransaction(txn)) {
      partialPayments += 1;
    } else {
      fullPayments += 1;
    }

    if (normalize(firstValue(txn, ["source_type", "source"], "")) === "sales_order" || firstValue(txn, ["sales_order_id"], "")) {
      shopItemSales += amount;
    } else {
      packageBookingSales += amount;
    }
  });

  filteredOrders.forEach((order) => {
    if (!isSalesOrderCollected(order)) return;

    const date = getSalesOrderDate(order);
    if (!date) return;

    const amount = salesOrderCollectionAmount(order);
    if (!amount) return;

    const key = `${date.getFullYear()}-${date.getMonth() + 1}`;
    bucketTotals.set(key, Number(bucketTotals.get(key) || 0) + amount);

    categoryTotals.set("Sales Orders", Number(categoryTotals.get("Sales Orders") || 0) + amount);

    totalCollections += amount;
    shopItemSales += amount;
    totalTransactions += 1;
    fullPayments += 1;
  });

  return {
    labels: buckets.map((bucket) => bucket.label),
    totals: buckets.map((bucket) => Number(bucketTotals.get(`${bucket.year}-${bucket.month + 1}`) || 0)),
    categoryDistribution: Array.from(categoryTotals.entries()).map(([label, total]) => ({
      label,
      total
    })),
    totalTransactions,
    kpiTotal: totalCollections,
    packageBookingSales,
    shopItemSales,
    remainingBalances,
    partialPayments,
    fullPayments,
    chartTitle: filters.date.titleYear
      ? `Collections by Month (${filters.date.titleYear})`
      : "Collections by Month",
    rangeLabel: filters.date.rangeLabel || "Selected period",
    label: filters.date.label || "Selected Period Collections",
    subtitle: filters.date.subtitle || "Collected payments"
  };
}

function renderTransactions() {
  updateTransactionTabs();
  const txns = appState.data.transactions;
  const orders = appState.data.salesOrders;
  const monthlySummary = backendTransactionSummary() || emptyTransactionSummary(transactionFilterState());

  const categoryOptions = Array.from(
    new Set([
      ...COLLECTION_CATEGORY_OPTIONS,
      ...monthlySummary.categoryOptions,
      "Sales Orders",
      "Shop Products"
    ])
  ).filter(Boolean);

  populateSelect(
    "txnTypeFilter",
    [
      ...txns.map((t) => firstValue(t, ["payment_type", "type"])),
      "sales_order"
    ],
    "All Types"
  );

  populateSelect("txnSourceFilter", categoryOptions, "All Sources / Categories");

  populateSelect(
    "txnStatusFilter",
    [
      ...txns.map((t) => firstValue(t, ["status", "transaction_payment_status", "payment_status"])),
      ...orders.map((o) => firstValue(o, ["status", "payment_status"]))
    ],
    "All Statuses"
  );

  const filters = transactionFilterState();
  const filtered = txns.filter((t) => transactionMatchesFilters(t, filters));
  const filteredOrders = orders.filter((o) => salesOrderMatchesFilters(o, filters));
  const visualSummary = buildFilteredTransactionSummary(filtered, filteredOrders, filters);
  const activeTab = filters.tab || "all";
  const receiptsCard = $("#transactionsReceiptsCard");
  const salesCard = $("#transactionsSalesCard");
  const salesNote = $("#salesOrdersCardNote");

  const hasActiveFilter = Boolean(
    filters.type ||
    filters.source ||
    filters.status ||
    filters.query ||
    filters.tab !== "all" ||
    $("#txnDateFilter")?.value
  );

  setText("txnTotal", formatPeso(visualSummary.kpiTotal));
  setText("txnTotalSub", hasActiveFilter ? "Matching selected filters" : `${formatCount(visualSummary.totalTransactions)} collection records`);

  setText("txnCollectionsLabel", "Package/Booking Sales");
  setText("txnMonthly", formatPeso(visualSummary.packageBookingSales));
  setText("txnMonthlySub", "Package / booking payments");

  setText("txnPartial", formatPeso(visualSummary.shopItemSales));
  setText("txnPartialSub", "Sales orders / shop products sold");

  setText("txnFull", formatCount(visualSummary.partialPayments));
  setText("txnFullSub", hasActiveFilter ? "Matching selected filters" : "Partial payment records");
  setText("txnBalances", formatPeso(visualSummary.remainingBalances));
  setText("txnBalancesSub", "Remaining balances");

  if (receiptsCard) {
    receiptsCard.hidden = false;
    receiptsCard.classList.toggle("is-secondary", activeTab === "sales");
  }

  if (salesCard) {
    salesCard.hidden = activeTab === "booking";
    salesCard.classList.toggle("is-secondary", activeTab === "all" || activeTab === "balances");
  }

  if (salesNote) {
    const salesNoteByTab = {
      all: "Sold item records remain under Transactions.",
      sales: "Sold item records are shown here, with related sales receipts filtered separately above.",
      balances: "Only sales orders with partial or unpaid balances are shown here."
    };
    salesNote.textContent = salesNoteByTab[activeTab] || salesNoteByTab.all;
  }

  const body = $("#transactionsBody");
  if (body) {
    body.innerHTML = filtered.length
      ? filtered.map((t) => {
          const id = firstValue(t, ["id", "transaction_id", "booking_id"], "");

          return `<tr>
            <td class="code">${esc(firstValue(t, ["receipt_no", "receipt_number", "transaction_id"], "—"))}</td>
            <td>${esc(firstValue(t, ["booking_code"], "—"))}</td>
            <td>${esc(firstValue(t, ["customer_name", "customer"], "—"))}</td>
            <td>${esc(firstValue(t, ["payment_type", "type"], "—"))}</td>
            <td>${formatPeso(collectionAmount(t))}</td>
            <td>${formatPeso(firstValue(t, ["balance_after", "balance"], 0))}</td>
            <td>${esc(firstValue(t, ["payment_method", "method"], "Unspecified"))}</td>
            <td>${esc(firstValue(t, ["source_label", "category_label", "source_category", "source_type", "source"], "Others"))}</td>
            <td>${badge(firstValue(t, ["status", "transaction_payment_status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn" type="button" data-view-receipt="${esc(id)}">View</button>
                <button class="table-link-btn" type="button" data-print-receipt="${esc(id)}">Print</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(10, "receipts", hasActiveFilter ? "filtered" : "empty");
  }

  const orderBody = $("#salesOrdersBody");
  if (orderBody) {
    orderBody.innerHTML = filteredOrders.length
      ? filteredOrders.map((o) => {
          const id = firstValue(o, ["id", "order_id", "sales_order_id"], "");

          return `<tr>
            <td class="code">${esc(firstValue(o, ["order_code", "order_no", "sales_order_no", "code", "id"], "—"))}</td>
            <td>${esc(firstValue(o, ["customer_name", "customer"], "—"))}</td>
            <td>${esc(firstValue(o, ["items_text", "items", "item_names", "product_names", "summary"], "—"))}</td>
            <td>${esc(firstValue(o, ["item_count", "quantity", "qty", "total_qty"], "—"))}</td>
            <td>${formatPeso(firstValue(o, ["total_amount", "total", "amount"], 0))}</td>
            <td>${esc(firstValue(o, ["payment_method", "method"], "Unspecified"))}</td>
            <td>${badge(firstValue(o, ["status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn" type="button" data-view-sales-order="${esc(id)}">View</button>
                <button class="table-link-btn" type="button" data-print-sales-order="${esc(id)}">Print</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(8, "orders", hasActiveFilter ? "filtered" : "empty");
  }

renderTransactionCharts(visualSummary);
}

function renderTransactionCharts(summary) {
  const monthlySummary = summary || backendTransactionSummary() || emptyTransactionSummary(transactionFilterState());

  setText(
    "transactionsMonthlyTitle",
    monthlySummary.chartTitle || `Collections by Month (${monthlySummary.titleYear || ""})`
  );

  setText("transactionsMonthlyRange", monthlySummary.rangeLabel || "Selected period");

  createBarChart(
    "transactionsMonthlyChart",
    monthlySummary.labels || [],
    monthlySummary.totals || [],
    { minYAxisWidth: 110 }
  );

  const labels = (monthlySummary.categoryDistribution || []).map((row) => firstValue(row, ["label"], "Others"));
  const values = (monthlySummary.categoryDistribution || []).map((row) => Number(firstValue(row, ["total"], 0)));

  createDoughnutChart("transactionsMethodChart", labels, values, "transactionsMethodLegend", formatPeso);

  if (!labels.length) {
    const legend = $("#transactionsMethodLegend");
    if (legend) {
      legend.innerHTML = `<p class="muted-text">No collection category data for the selected filters.</p>`;
    }
  }
}

function transactionById(id) {
  return appState.data.transactions.find((txn) => String(firstValue(txn, ["id", "transaction_id", "booking_id"], "")) === String(id));
}

function salesOrderById(id) {
  return appState.data.salesOrders.find((order) => String(firstValue(order, ["id", "order_id", "sales_order_id"], "")) === String(id));
}

function transactionDetailHtml(record, type = "transaction") {
  if (!record) return `<p class="muted-text">Record not found.</p>`;
  const rows = type === "sales-order"
    ? [
        ["Order No.", firstValue(record, ["order_no", "sales_order_no", "code", "id"], "—")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Items", firstValue(record, ["items", "item_names", "product_names", "summary"], "—")],
        ["Quantity", firstValue(record, ["quantity", "qty", "total_qty"], "—")],
        ["Total", formatPeso(firstValue(record, ["total_amount", "total", "amount"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "—")],
        ["Status", "", badge(firstValue(record, ["status", "payment_status"], "—"))],
      ]
    : [
        ["Receipt No.", firstValue(record, ["receipt_no", "receipt_number", "transaction_id"], "—")],
        ["Booking Code", firstValue(record, ["booking_code"], "—")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Payment Type", firstValue(record, ["payment_type", "type"], "—")],
        ["Amount Paid", formatPeso(firstValue(record, ["amount_paid", "paid_amount", "amount", "total_amount"], 0))],
        ["Balance After", formatPeso(firstValue(record, ["balance_after", "balance"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "—")],
        ["Source", firstValue(record, ["source"], "—")],
        ["Status", "", badge(firstValue(record, ["status", "payment_status"], "—"))],
      ];
  return detailGrid(rows);
}

function openTransactionRecord(id, type = "transaction") {
  const record = type === "sales-order" ? salesOrderById(id) : transactionById(id);
  openManagementModal(
    type === "sales-order" ? "Sales Order Details" : "Receipt Details",
    "Review payment and transaction information.",
    transactionDetailHtml(record, type)
  );
}

function printTransactionRecord(id, type = "transaction") {
  const record = type === "sales-order" ? salesOrderById(id) : transactionById(id);
  if (!record) return showToast("Record not found.", "error");
  const title = type === "sales-order" ? "Sales Order" : "Receipt";
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>${esc(title)}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #111; }
          h1 { margin: 0 0 16px; }
          table { width: 100%; border-collapse: collapse; }
          td { padding: 9px 0; border-bottom: 1px solid #ddd; vertical-align: top; }
          td:first-child { width: 180px; font-weight: 700; }
        </style>
      </head>
      <body>
        <h1>${esc(title)}</h1>
        ${transactionDetailHtml(record, type).replaceAll("management-detail-grid", "print-detail-grid").replaceAll("status ", "status-")}
        <script>window.print();</script>
      </body>
    </html>`;
  const win = window.open("", "_blank");
  if (!win) return showToast("Popup blocked. Allow popups to print this record.", "error");
  win.document.write(html);
  win.document.close();
}

function setupBackendActionButtons() {
  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-view-receipt], [data-print-receipt], [data-view-sales-order], [data-print-sales-order]");
    if (!target) return;
    if (target.dataset.viewReceipt) return openTransactionRecord(target.dataset.viewReceipt, "transaction");
    if (target.dataset.printReceipt) return printTransactionRecord(target.dataset.printReceipt, "transaction");
    if (target.dataset.viewSalesOrder) return openTransactionRecord(target.dataset.viewSalesOrder, "sales-order");
    if (target.dataset.printSalesOrder) return printTransactionRecord(target.dataset.printSalesOrder, "sales-order");
  });
}
