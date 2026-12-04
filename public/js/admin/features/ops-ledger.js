

function updateTransactionTabs() {
  $all("[data-transaction-tab]").forEach((tab) => {
    tab.classList.toggle("is-active", (tab.dataset.transactionTab || "all") === appState.activeTransactionTab);
  });
}

function resolveActiveTransactionDateState() {
  if (typeof resolveDateRangeControlState === "function") {
    const controlState = resolveDateRangeControlState("txn", { defaultPreset: "this_year" });
    if (controlState?.valid) {
      return parseTransactionDateFilter(
        controlState.preset === "custom"
          ? `${controlState.startKey} - ${controlState.endKey}`
          : controlState.preset
      );
    }
    if (appState?.txnDateRangeState?.valid) {
      const saved = appState.txnDateRangeState;
      return parseTransactionDateFilter(
        saved.preset === "custom"
          ? `${saved.startKey} - ${saved.endKey}`
          : saved.preset
      );
    }
  }
  return parseTransactionDateFilter($("#txnDateFilter")?.value || "this_year");
}

function transactionQueryString() {
  const params = new URLSearchParams();

  const parsedDate = resolveActiveTransactionDateState();
  const type = $("#txnTypeFilter")?.value || "";
  const source = $("#txnSourceFilter")?.value || "";
  const status = $("#txnStatusFilter")?.value || "";
  const search = String($("#txnSearch")?.value || "").trim().replace(/\s+/g, " ");

  if (parsedDate && !parsedDate.invalid) {
    if (parsedDate.mode === "all") {
      params.set("date_range", "all");
    } else if (parsedDate.preset && parsedDate.preset !== "custom") {
      params.set("date_range", parsedDate.preset);
    } else if (parsedDate.startKey && parsedDate.endKey) {
      params.set("date_range", `${parsedDate.startKey} - ${parsedDate.endKey}`);
    }
  }

  if (type) {
    params.set("payment_type", type);
  }

  if (source) {
    params.set("source", source);
  }

  if (status) {
    params.set("status", status);
  }

  if (search) {
    params.set("search", search);
  }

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
let activeAdminReceipt = null;

async function loadTransactions() {
  if (typeof loadRefundRequests === 'function') loadRefundRequests();
  const requestSequence = ++transactionLoadSequence;
  const salesUrl = transactionUrl(API.adminSales);
  const collectionsUrl = transactionSummaryUrl();
  const ordersUrl = transactionUrl(API.adminSalesOrders);
  const [salesData, collectionsData, orderData] = await Promise.all([
    fetchFirstAvailable([salesUrl], {}),
    fetchFirstAvailable([collectionsUrl], null),
    fetchFirstAvailable([ordersUrl], {}),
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

  if (
    !appState.loadErrors[salesUrl] &&
    !appState.loadErrors[collectionsUrl] &&
    !appState.loadErrors[ordersUrl]
  ) {
    globalThis.BackofficeRealtimeInvalidation?.clear("transactions");
  }

  renderTransactions();
  renderSidebarAlerts();
  return appState.data.transactions;
}

async function loadRealtimeCollectionAlertState() {
  try {
    appState.data.monthlyCollections = await fetchJson(API.transactionCollections);
    renderSidebarAlerts();
    return appState.data.monthlyCollections;
  } catch (error) {
    if (DEBUG) console.warn("Realtime collection alert refresh failed:", error);
    return appState.data.monthlyCollections;
  }
}

if (
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function"
) {
  let pendingRealtimePaymentBookingId = 0;
  let pendingRealtimeSalesOrderId = 0;
  let pendingRealtimeCollectionRefresh = false;
  const scheduleBackofficePaymentRealtimeRefresh =
    globalThis.PartyShopRealtime?.createDebouncedTask(
      async () => {
        if (!appState.adminUser) return;
        const openReceipt = activeAdminReceipt
          ? { ...activeAdminReceipt }
          : null;
        const receiptIsOpen = Boolean(
          openReceipt?.recordId &&
          $("#managementModal")?.classList.contains("open")
        );

        if (appState.currentPage === "transactions" || receiptIsOpen) {
          await loadTransactions();
        } else if (pendingRealtimeCollectionRefresh) {
          await loadRealtimeCollectionAlertState();
        }

        if (
          receiptIsOpen &&
          (
            Number(openReceipt.bookingId || 0) === pendingRealtimePaymentBookingId ||
            Number(openReceipt.salesOrderId || 0) === pendingRealtimeSalesOrderId
          ) &&
          $("#managementModal")?.classList.contains("open")
        ) {
          await openTransactionRecord(
            openReceipt.recordId,
            openReceipt.recordType
          );
        }

        pendingRealtimePaymentBookingId = 0;
        pendingRealtimeSalesOrderId = 0;
        pendingRealtimeCollectionRefresh = false;
      },
      220
    ) || (() => {});

  document.addEventListener("partyshop:realtime", event => {
    const type = String(event.detail?.type || "");
    if (type === "payment.updated") {
      pendingRealtimePaymentBookingId = Number(
        event.detail?.payload?.bookingId || 0
      );
      pendingRealtimeCollectionRefresh = true;
    } else if (type.startsWith("sales_order.")) {
      pendingRealtimeSalesOrderId = Number(
        event.detail?.payload?.salesOrderId || 0
      );
      if (type === "sales_order.payment_updated") {
        pendingRealtimeCollectionRefresh = true;
      }
    } else {
      return;
    }
    globalThis.BackofficeRealtimeInvalidation?.mark("transactions");
    if (
      appState.currentPage === "transactions" ||
      $("#managementModal")?.classList.contains("open") ||
      pendingRealtimeCollectionRefresh
    ) {
      scheduleBackofficePaymentRealtimeRefresh();
    }
  });

  document.addEventListener("partyshop:realtime-resync", () => {
    globalThis.BackofficeRealtimeInvalidation?.mark("transactions");
    pendingRealtimePaymentBookingId = Number(activeAdminReceipt?.bookingId || 0);
    pendingRealtimeSalesOrderId = Number(activeAdminReceipt?.salesOrderId || 0);
    pendingRealtimeCollectionRefresh = true;
    scheduleBackofficePaymentRealtimeRefresh();
  });
}

const MONTH_SHORT_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG_LABELS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COLLECTION_CATEGORY_OPTIONS = [
  "Packages",
  "Custom Packages",
  "Services",
  "Rentals",
  "Services + Rentals",
  "Combined Checkouts",
  "Shop Items"
];

function collectionAmount(record, keys = ["collected_amount", "paid_amount_display", "amount", "amount_paid"]) {
  for (const key of keys) {
    const value = Number(record?.[key] || 0);
    if (value) return value;
  }
  return 0;
}

const PAYMENT_STAGE_LABELS = Object.freeze({
  partial_payment: "Partial Payment",
  partial: "Partial Payment",
  downpayment: "Down Payment",
  down_payment: "Down Payment",
  final_payment: "Balance Payment",
  balance_payment: "Balance Payment",
  full_payment: "Full Payment",
  full: "Full Payment"
});

function paymentStageValue(record = {}) {
  const value = firstValue(record, ["payment_stage", "allocation_payment_type", "payment_type", "type"], "");
  return ["combined_checkout", "sales_order", "booking", "manual", "transaction"].includes(normalize(value)) ? "" : String(value || "").trim();
}

function formatPaymentStage(value) {
  const normalized = normalize(value);
  if (!normalized) return "Not recorded";
  return PAYMENT_STAGE_LABELS[normalized] || normalized
    .split("_")
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function populateTransactionStageFilter(transactions = []) {
  const select = $("#txnTypeFilter");
  if (!select) return;
  const current = select.value;
  const stages = Array.from(new Set([...transactions.map(paymentStageValue), current].filter(Boolean))).sort();
  select.innerHTML = `<option value="">All Stages</option>${stages.map(stage => `<option value="${esc(stage)}">${esc(formatPaymentStage(stage))}</option>`).join("")}`;
  if (Array.from(select.options).some(option => option.value === current)) select.value = current;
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

function buildTransactionDateMetadata(mode, preset, startKey, endKey) {
  if (mode === "all") {
    return {
      valid: true,
      invalid: false,
      mode: "all",
      preset: "all",
      start: null,
      end: null,
      startKey: "",
      endKey: "",
      label: "All-Time Collections",
      subtitle: "Collected across all recorded dates",
      rangeLabel: "All Dates",
      titleYear: "All Dates"
    };
  }

  const [startYear, startMonth, startDay] = startKey.split("-").map(Number);
  const [endYear, endMonth, endDay] = endKey.split("-").map(Number);
  const start = isoKeyToLocalCalendarDate(startKey, false);
  const end = isoKeyToLocalCalendarDate(endKey, true);
  const sameYear = startYear === endYear;

  if (mode === "year") {
    const labelMap = {
      this_year: "This Year's Collections",
      last_year: "Last Year's Collections"
    };
    return {
      valid: true,
      invalid: false,
      mode: "year",
      preset,
      start,
      end,
      startKey,
      endKey,
      label: labelMap[preset] || "Selected Year Collections",
      subtitle: `Collected in ${startYear}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[endMonth - 1]} ${startYear}`,
      titleYear: startYear
    };
  }

  if (mode === "month") {
    const labelMap = {
      this_month: "This Month's Collections",
      last_month: "Last Month's Collections"
    };
    return {
      valid: true,
      invalid: false,
      mode: "month",
      preset,
      start,
      end,
      startKey,
      endKey,
      label: labelMap[preset] || "Selected Month Collections",
      subtitle: `Collected in ${MONTH_LONG_LABELS[startMonth - 1]} ${startYear}`,
      rangeLabel: `${MONTH_LONG_LABELS[startMonth - 1]} ${startYear}`,
      titleYear: startYear
    };
  }

  if (mode === "date") {
    const fullDate = formatDisplayDateFromIsoKey(startKey, { month: "long", day: "numeric", year: "numeric" });
    return {
      valid: true,
      invalid: false,
      mode: "date",
      preset,
      start,
      end,
      startKey,
      endKey,
      label: preset === "today" ? "Today's Collections" : "Selected Date Collections",
      subtitle: `Collected on ${fullDate}`,
      rangeLabel: fullDate,
      titleYear: startYear
    };
  }

  const lastDayOfEndMonth = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  const isFullMonths = startDay === 1 && endDay === lastDayOfEndMonth;
  const subtitleStart = isFullMonths
    ? `${MONTH_SHORT_LABELS[startMonth - 1]} ${startYear}`
    : formatDisplayDateFromIsoKey(startKey, { month: "short", day: "numeric", year: "numeric" });
  const subtitleEnd = isFullMonths
    ? `${MONTH_SHORT_LABELS[endMonth - 1]} ${endYear}`
    : formatDisplayDateFromIsoKey(endKey, { month: "short", day: "numeric", year: "numeric" });

  let rangeLabel;
  if (!isFullMonths && sameYear && startMonth === endMonth) {
    rangeLabel = `${MONTH_SHORT_LABELS[startMonth - 1]} ${startDay}-${endDay}, ${startYear}`;
  } else if (!isFullMonths) {
    rangeLabel = `${formatDisplayDateFromIsoKey(startKey, { month: "short", day: "numeric" })} - ${formatDisplayDateFromIsoKey(endKey, { month: "short", day: "numeric", year: "numeric" })}`;
  } else if (sameYear) {
    rangeLabel = `${MONTH_SHORT_LABELS[startMonth - 1]}-${MONTH_SHORT_LABELS[endMonth - 1]} ${startYear}`;
  } else {
    rangeLabel = `${MONTH_SHORT_LABELS[startMonth - 1]} ${startYear}-${MONTH_SHORT_LABELS[endMonth - 1]} ${endYear}`;
  }

  return {
    valid: true,
    invalid: false,
    mode: "range",
    preset,
    start,
    end,
    startKey,
    endKey,
    label: preset === "this_week" ? "This Week's Collections" : "Selected Period Collections",
    subtitle: `Collected from ${subtitleStart} to ${subtitleEnd}`,
    rangeLabel,
    titleYear: sameYear ? startYear : `${startYear}-${endYear}`
  };
}

function parseTransactionDateFilter(value, now = new Date()) {
  const rawInput = normalizeTransactionDateRangeInput(value);
  const todayKey = manilaTodayKey(now);
  const [todayYear, todayMonth] = todayKey.split("-").map(Number);

  if (!rawInput) {
    const pad = (v) => String(v).padStart(2, "0");
    const lastDay = new Date(Date.UTC(todayYear, todayMonth, 0)).getUTCDate();
    const startKey = `${todayYear}-01-01`;
    const endKey = `${todayYear}-${pad(todayMonth)}-${pad(lastDay)}`;
    return {
      valid: true,
      invalid: false,
      mode: "default",
      preset: "",
      start: isoKeyToLocalCalendarDate(startKey, false),
      end: isoKeyToLocalCalendarDate(endKey, true),
      startKey,
      endKey,
      label: "Year-to-Date Collections",
      subtitle: `Collected from January through ${MONTH_LONG_LABELS[todayMonth - 1]} ${todayYear}`,
      rangeLabel: `Jan-${MONTH_SHORT_LABELS[todayMonth - 1]} ${todayYear}`,
      titleYear: todayYear
    };
  }

  const presetResolved = resolveAdminDatePresetRange(rawInput, now);
  if (presetResolved) {
    return buildTransactionDateMetadata(
      presetResolved.mode,
      presetResolved.preset,
      presetResolved.startKey,
      presetResolved.endKey
    );
  }

  const parts = rawInput
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (!parts.length || parts.length > 2) {
    return { valid: false, invalid: true, error: "Choose a valid date range." };
  }

  const startRaw = parts[0];
  const endRaw = parts[1] || parts[0];
  const start = parseFlexibleDate(startRaw, false);
  const end = parseFlexibleDate(endRaw, true);
  if (!start || !end) {
    return { valid: false, invalid: true, error: "Choose a valid date range." };
  }

  const startKey = dateKey(start);
  const endKey = dateKey(end);
  if (!startKey || !endKey || startKey > endKey) {
    return { valid: false, invalid: true, error: "From Date cannot be later than To Date." };
  }

  const isRange = parts.length > 1;
  const isYear = !isRange && /^\d{4}$/.test(startRaw);
  const isMonth = !isRange && /^\d{4}-\d{2}$/.test(startRaw);
  const isExactDate = !isRange && /^\d{4}-\d{2}-\d{2}$/.test(startRaw);

  if (isYear) {
    return buildTransactionDateMetadata("year", "", `${startRaw}-01-01`, `${startRaw}-12-31`);
  }
  if (isMonth) {
    return buildTransactionDateMetadata("month", "", startKey, endKey);
  }
  if (isExactDate || (isRange && startKey === endKey)) {
    return buildTransactionDateMetadata("date", isRange ? "custom" : "", startKey, endKey);
  }
  return buildTransactionDateMetadata("range", isRange ? "custom" : "", startKey, endKey);
}

function transactionFilterState() {
  return {
    date: resolveActiveTransactionDateState(),
    query: $("#txnSearch")?.value || "",
    type: $("#txnTypeFilter")?.value || "",
    source: $("#txnSourceFilter")?.value || "",
    status: $("#txnStatusFilter")?.value || "",
    tab: appState.activeTransactionTab || "all",
  };
}

function recordMatchesBusinessDateRange(value, dateFilter) {
  if (!dateFilter || dateFilter.mode === "all") return true;
  if (!dateFilter.startKey || !dateFilter.endKey) return true;
  const recordKey = dateKey(value);
  return Boolean(recordKey && recordKey >= dateFilter.startKey && recordKey <= dateFilter.endKey);
}

function transactionMatchesFilters(txn, filters) {
  const txnDateValue = firstValue(txn, ["paid_at", "transaction_date", "created_at", "date"]);

  if (!recordMatchesBusinessDateRange(txnDateValue, filters.date)) return false;

  const isCombined = Boolean(txn?.is_combined_checkout);
  const isSales = normalize(firstValue(txn, ["source_type", "source"], "")) === "sales_order" || Boolean(firstValue(txn, ["sales_order_id"], ""));
  const hasBalance = Number(firstValue(txn, ["balance_after", "balance"], 0)) > 0 || isPartialTransaction(txn) || ["partial", "unpaid"].includes(normalize(firstValue(txn, ["status", "payment_status"], "")));
  if (filters.tab === "booking" && isSales && !isCombined) return false;
  if (filters.tab === "sales" && !isSales && !isCombined) return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  if (!filterValueMatches(paymentStageValue(txn), filters.type)) return false;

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
    "receipt_codes",
    "transaction_id",
    "reference_code",
    "booking_code",
    "sales_order_code",
    "order_code",
    "linked_booking_code",
    "linked_order_code",
    "checkout_code",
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
  const orderDateValue = firstValue(order, ["paid_at", "created_at", "date", "pickup_date"]);

  if (!recordMatchesBusinessDateRange(orderDateValue, filters.date)) return false;

  const hasBalance = Number(firstValue(order, ["balance", "balance_after"], 0)) > 0 || ["partial", "unpaid"].includes(normalize(firstValue(order, ["payment_status", "status"], "")));
  if (filters.tab === "booking") return false;
  if (filters.tab === "balances" && !hasBalance) return false;

  const isCombined = Boolean(order?.is_combined_checkout && order?.linked_booking_id);
  if (filters.type && !["sales_order", isCombined ? "combined_checkout" : ""].some(value => filterValueMatches(value, filters.type))) return false;

  if (filters.source && !filterValueMatches(firstValue(order, ["source_category", "source_label", "category_label"], ""), filters.source)) return false;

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
    "linked_booking_code",
    "checkout_code",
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
  const dateFilter = filters?.date;
  if (!dateFilter || dateFilter.mode === "all" || !dateFilter.startKey || !dateFilter.endKey) {
    const [currentYear] = manilaTodayKey().split("-").map(Number);
    return MONTH_SHORT_LABELS.map((label, monthIndex) => ({
      year: currentYear,
      month: monthIndex,
      label,
      total: 0
    }));
  }

  if (dateFilter.mode === "date") {
    const [year, month] = dateFilter.startKey.split("-").map(Number);
    return [{
      year,
      month: month - 1,
      label: formatDisplayDateFromIsoKey(dateFilter.startKey, { month: "short", day: "numeric" }),
      total: 0
    }];
  }

  const [startYear, startMonth] = dateFilter.startKey.split("-").map(Number);
  const [endYear, endMonth] = dateFilter.endKey.split("-").map(Number);
  const buckets = [];
  let cursorYear = startYear;
  let cursorMonth = startMonth;

  while (cursorYear < endYear || (cursorYear === endYear && cursorMonth <= endMonth)) {
    buckets.push({
      year: cursorYear,
      month: cursorMonth - 1,
      label: dateFilter.mode === "month"
        ? `${MONTH_SHORT_LABELS[cursorMonth - 1]} ${cursorYear}`
        : MONTH_SHORT_LABELS[cursorMonth - 1],
      total: 0,
    });
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
  }
  return buckets;
}

function backendTransactionSummary() {
  const summary = appState.data.monthlyCollections;

  if (
    !summary ||
    !summary.kpis ||
    !Array.isArray(summary.monthly_collections)
  ) {
    return null;
  }

  const context = summary.filter_context || {};
  const kpis = summary.kpis || {};
  const categoryDistribution = asArray(summary.category_distribution);




  const selectedPeriodCollections = Number(
    kpis.selected_period_collections || 0
  );

  const categoryTotal = (label) => {
    const target = normalize(label);

    return categoryDistribution.reduce((total, row) => {
      const rowLabel = normalize(
        firstValue(row, ["label"], "")
      );

      if (rowLabel !== target) {
        return total;
      }

      return total + Number(
        firstValue(row, ["total"], 0)
      );
    }, 0);
  };


  const bookingPackageCollections =
    categoryTotal("Packages") +
    categoryTotal("Custom Packages") +
    categoryTotal("Services") +
    categoryTotal("Rentals") +
    categoryTotal("Services + Rentals") +
    categoryTotal("Combined Checkouts");

  const salesOrderCollections =
    categoryTotal("Shop Items");

  return {
    titleYear:
      String(context.chart_title || "")
        .replace(/^Collections by Month\s*/i, "")
        .replace(/[()]/g, "") ||
      new Date().getFullYear(),

    chartTitle: context.chart_title || "",

    label:
      context.collection_label ||
      "Selected Period Collections",

    subtitle:
      context.collection_subtitle || "",

    rangeLabel:
      context.chart_range_label ||
      context.label ||
      "",

    labels: summary.monthly_collections.map((row) =>
      firstValue(row, ["label", "month"], "")
    ),

    totals: summary.monthly_collections.map((row) =>
      Number(firstValue(row, ["total"], 0))
    ),

    total: selectedPeriodCollections,


    kpiTotal: selectedPeriodCollections,

    bookingPackageCollections,
    salesOrderCollections,

    totalTransactions:
      Number(kpis.total_transactions || 0),

    partialPayments:
      Number(kpis.partial_payments || 0),

    fullPayments:
      Number(kpis.full_payments || 0),

    categoryDistribution,

    categoryOptions:
      asArray(
        summary.category_options ||
        summary.category_distribution
      )
        .map((row) =>
          firstValue(row, ["label"], row)
        )
        .filter(Boolean),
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
    bookingPackageCollections: 0,
    salesOrderCollections: 0,
    remainingBalances: 0,
    partialPayments: 0,
    fullPayments: 0,
    categoryDistribution: [],
    categoryOptions: [],
  };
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

function filteredRemainingBalance(filteredTxns) {
  return filteredTxns.reduce((total, txn) => {
    return total + Number(firstValue(txn, ["balance_after", "balance"], 0));
  }, 0);
}

function renderTransactions() {
  updateTransactionTabs();
  const txns = appState.data.transactions;
  const orders = appState.data.salesOrders;
  const monthlySummary = backendTransactionSummary() || emptyTransactionSummary(transactionFilterState());

  const categoryOptions = Array.from(
    new Set([
      ...COLLECTION_CATEGORY_OPTIONS,
      ...monthlySummary.categoryOptions
    ])
  ).filter(Boolean);

  populateTransactionStageFilter(txns);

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
  const remainingBalances = filteredRemainingBalance(filtered);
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
    (filters.date?.mode && filters.date.mode !== "all")
  );

setText(
  "txnTotal",
  formatPeso(monthlySummary.kpiTotal)
);

setText(
  "txnTotalSub",
  `${formatCount(monthlySummary.totalTransactions)} collection records`
);

setText(
  "txnCollectionsLabel",
  "Booking-side Collections"
);

setText(
  "txnMonthly",
  formatPeso(monthlySummary.bookingPackageCollections)
);

setText(
  "txnMonthlySub",
  "All booking-related collections"
);

setText(
  "txnPartial",
  formatPeso(monthlySummary.salesOrderCollections)
);

setText(
  "txnPartialSub",
  "Standalone Shop Item collections"
);

setText(
  "txnFull",
  formatCount(monthlySummary.partialPayments)
);

setText(
  "txnFullSub",
  "Partial payment records"
);

setText(
  "txnBalances",
  formatPeso(remainingBalances)
);

setText(
  "txnBalancesSub",
  "Remaining balances"
);

  const refundsCard = $("#refundRequestsCard");
  const isRefundsTab = activeTab === "refunds";

  if (receiptsCard) {
    receiptsCard.hidden = false;
    receiptsCard.classList.toggle("is-secondary", activeTab === "sales");
    const receiptsFilters = receiptsCard.querySelector(".filters-grid");
    const receiptsTable = receiptsCard.querySelector(".table-wrap");
    if (receiptsFilters) receiptsFilters.hidden = isRefundsTab;
    if (receiptsTable) receiptsTable.hidden = isRefundsTab;
  }

  if (salesCard) {
    salesCard.hidden = activeTab === "booking" || isRefundsTab;
    salesCard.classList.toggle("is-secondary", activeTab === "all" || activeTab === "balances");
  }

  if (refundsCard) {
    refundsCard.classList.toggle("is-highlighted-section", isRefundsTab);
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
          const combined = Boolean(t.is_combined_checkout);
          const referenceLabel = combined
            ? `${esc(t.booking_code || t.reference_code || "—")}<small class="record-relationship">${esc(t.order_code || t.sales_order_code || "—")} · Shop Order</small>`
            : esc(firstValue(t, ["reference_code", "booking_code", "order_code", "sales_order_code"], "—"));

          return `<tr>
            <td class="code">${referenceLabel}${combined ? `<small class="record-relationship">${formatCount(t.internal_allocation_count)} payment allocations</small>` : ""}</td>
            <td>${esc(firstValue(t, ["customer_name", "customer"], "—"))}</td>
            <td>${formatPeso(collectionAmount(t))}</td>
            <td>${formatPeso(firstValue(t, ["balance_after", "balance"], 0))}</td>
            <td>${esc(firstValue(t, ["payment_method", "method"], "Not recorded"))}</td>
            <td>${esc(firstValue(t, ["source_category", "source_label", "category_label"], "—"))}</td>
            <td>${badge(firstValue(t, ["status", "transaction_payment_status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn receipt-action-btn" type="button" data-view-receipt="${esc(id)}"><span class="material-symbols-rounded">receipt_long</span>Receipt</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(8, "receipts", hasActiveFilter ? "filtered" : "empty");
  }

  const orderBody = $("#salesOrdersBody");
  if (orderBody) {
    orderBody.innerHTML = filteredOrders.length
      ? filteredOrders.map((o) => {
          const id = firstValue(o, ["id", "order_id", "sales_order_id"], "");
          const combined = Boolean(o.is_combined_checkout && o.linked_booking_id && o.linked_booking_code);
          const relationship = combined
            ? `<br><span class="status info">Combined Checkout</span><small class="record-relationship">${esc(o.linked_booking_code)} · Booking</small>`
            : "";

          return `<tr>
            <td class="code">${esc(firstValue(o, ["order_code", "order_no", "sales_order_no", "code", "id"], "—"))}${relationship}</td>
            <td>${esc(firstValue(o, ["customer_name", "customer"], "—"))}</td>
            <td>${esc(firstValue(o, ["items_text", "items", "item_names", "product_names", "summary"], "—"))}</td>
            <td>${esc(firstValue(o, ["item_count", "quantity", "qty", "total_qty"], "—"))}</td>
            <td>${formatPeso(firstValue(o, ["total_amount", "total", "amount"], 0))}</td>
            <td>${esc(firstValue(o, ["payment_method", "method"], "Not recorded"))}</td>
            <td>${esc(firstValue(o, ["source_category", "source_label", "category_label"], "—"))}</td>
            <td>${badge(firstValue(o, ["status", "payment_status"], "—"))}</td>
            <td class="actions-cell">
              <div class="table-action-group">
                <button class="table-link-btn receipt-action-btn" type="button" data-view-sales-order="${esc(id)}"><span class="material-symbols-rounded">receipt_long</span>Receipt</button>
              </div>
            </td>
          </tr>`;
        }).join("")
      : emptyRow(9, "orders", hasActiveFilter ? "filtered" : "empty");
  }

renderTransactionCharts(monthlySummary);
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

function salesOrderItemsHtml(items = []) {
  if (!items.length) return `<p class="muted-text">No itemized order details available.</p>`;
  return `<div class="table-wrap receipt-items-table"><table><thead><tr><th>Item</th><th>Variant</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${items.map((item) => {
    const variant = [item.selected_color, item.selected_size].filter(Boolean).join(" / ") || "—";
    return `<tr><td>${esc(item.item_name || "Item")}</td><td>${esc(variant)}</td><td>${esc(item.qty)}</td><td>${formatPeso(item.unit_price)}</td><td>${formatPeso(item.subtotal)}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function bookingReceiptItemsHtml(items = []) {
  if (!items.length) return `<p class="muted-text">No itemized details recorded.</p>`;
  return `<div class="table-wrap receipt-items-table"><table><thead><tr><th>Item</th><th>Variant / Type</th><th>Qty</th><th>Unit Price</th><th>Subtotal</th></tr></thead><tbody>${items.map((item) => {
    const detail = [item.selected_color, item.selected_size, item.category, item.price_unit].filter(Boolean).join(" / ") || "—";
    return `<tr><td>${esc(item.item_name || item.service_name || "Item")}</td><td>${esc(detail)}</td><td>${esc(firstValue(item, ["qty", "quantity"], 0))}</td><td>${formatPeso(firstValue(item, ["unit_price", "base_price"], 0))}</td><td>${formatPeso(firstValue(item, ["subtotal", "total_value"], 0))}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function salesOrderFulfillment(order) {
  const method = firstValue(order, ["fulfillment_method"], "Not recorded");
  const schedule = [firstValue(order, ["pickup_date"], ""), firstValue(order, ["pickup_time"], "")].filter(Boolean).join(" ");
  const address = normalize(method) === "delivery"
    ? firstValue(order, ["delivery_address"], "Not recorded")
    : "Not applicable";
  return { method, schedule: schedule || "Not recorded", address };
}

function receiptDetailGrid(rows) {
  return `<div class="management-detail-grid">${rows.map(([label, value, trustedHtml]) => `<div><small>${esc(label)}</small><strong>${trustedHtml || esc(value || "—")}</strong></div>`).join("")}</div>`;
}

function adminReceiptDocumentHtml({ title, reference, statusHtml = "", content, navigation = "" }) {
  return `<article class="receipt-record-detail admin-receipt-document">
    <header class="admin-receipt-paper-header">
      <div><div class="admin-receipt-brand-lockup"><img class="admin-receipt-logo" src="/images/yus-logo.png" alt="YUS Party Favors" width="500" height="500"><span class="admin-receipt-brand">YUS Party Favors</span></div><h2>${esc(title)}</h2><p>Official back-office payment record</p></div>
      <div class="admin-receipt-reference"><small>Reference</small><strong>${esc(reference || "Receipt")}</strong>${statusHtml}</div>
    </header>
    ${content}
    ${navigation}
    <footer class="admin-receipt-paper-footer"><strong>YUS Party Favors</strong><span>Keep this receipt for your records.</span></footer>
  </article>`;
}

function transactionDetailHtml(record, type = "transaction", items = []) {
  if (!record) return `<p class="muted-text">Record not found.</p>`;
  const fulfillment = salesOrderFulfillment(record);
  const combinedOrderRows = record.is_combined_checkout
    ? [
        ["Type", "", badge("Combined Checkout")],
        ["Linked Booking", record.linked_booking_code || "Not recorded"],
        ["Checkout Code", record.checkout_code || "Not recorded"]
      ]
    : [];
  const rows = type === "sales-order"
    ? [
        ["Order Code", firstValue(record, ["order_code", "sales_order_code", "order_no", "id"], "—")],
        ...combinedOrderRows,
        ["Receipt Code", firstValue(record, ["receipt_code"], "Not recorded")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Contact Phone", firstValue(record, ["contact_phone"], "Not recorded")],
        ["Fulfillment Method", fulfillment.method],
        ["Fulfillment Date / Time", fulfillment.schedule],
        ["Delivery Address", fulfillment.address],
        ["Total", formatPeso(firstValue(record, ["total_amount", "total", "amount"], 0))],
        ["Amount Paid", formatPeso(firstValue(record, ["amount_paid"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "Not recorded")],
        ["Payment Status", "", badge(firstValue(record, ["payment_status"], "—"))],
        ["Order Status", "", badge(firstValue(record, ["status"], "—"))],
        ["Created",formatDateTime(firstValue(record,["created_at"],""),"Not recorded")],
        ["Paid",formatDateTime(firstValue(record,["paid_at"],""),"Not recorded")],
        ["Notes", firstValue(record, ["notes"], "None")],
      ]
    : [
        ["Receipt No.", firstValue(record, ["receipt_no", "receipt_number", "transaction_id"], "—")],
        ["Reference Code", firstValue(record, ["reference_code", "booking_code", "order_code", "sales_order_code"], "—")],
        ["Customer", firstValue(record, ["customer_name", "customer"], "—")],
        ["Payment Stage", formatPaymentStage(paymentStageValue(record))],
        ["Amount Paid", formatPeso(firstValue(record, ["amount_paid", "paid_amount", "amount", "total_amount"], 0))],
        ["Balance After", formatPeso(firstValue(record, ["balance_after", "balance"], 0))],
        ["Payment Method", firstValue(record, ["payment_method", "method"], "Not recorded")],
        ["Source / Category", firstValue(record, ["source_category", "source_label", "category_label"], "—")],
        ["Paid",formatDateTime(firstValue(record,["paid_at","transaction_date","created_at"],""),"Not recorded")],
        ["Status", "", badge(firstValue(record, ["status", "payment_status"], "—"))],
      ];
  return `<div class="receipt-record-detail">${receiptDetailGrid(rows)}${type === "sales-order" ? `<section class="receipt-detail-section"><h4>Items</h4>${salesOrderItemsHtml(items)}</section>` : ""}</div>`;
}

function bookingReceiptDetailHtml(payload, transaction = {}) {
  const booking = payload?.booking || {};
  const total = Number(booking.booking_subtotal ?? booking.subtotal ?? booking.total ?? booking.amount ?? 0);
  const paid = Number(booking.booking_amount_paid ?? booking.amount_paid ?? booking.paid_amount ?? 0);
  const balance = Number(firstValue(transaction, ["balance_after", "balance"], Math.max(0, total - paid)));
  const receiptAmount = collectionAmount(transaction);
  const paymentStatus = firstValue(transaction, ["payment_status", "status", "transaction_payment_status"], booking.payment_status || "Not recorded");
  const paymentMethod = firstValue(transaction, ["payment_method", "method"], "Not recorded");
  const reference = booking.booking_code || firstValue(transaction, ["reference_code", "booking_code"], "Booking");
  const rows = [
    ["Booking Code", reference],
    ["Customer", booking.customer_name || firstValue(transaction, ["customer_name"], "Customer")],
    ["Receipt Number", firstValue(transaction, ["receipt_no", "receipt_number", "transaction_id"], "Not recorded")],
    ["Payment Stage", formatPaymentStage(paymentStageValue(transaction))],
    ["Payment Method", paymentMethod],
    ["Amount Collected", formatPeso(receiptAmount)],
    ["Booking Cumulative Paid", formatPeso(paid)],
    ["Confirmed Refunds (Separate Adjustments)", formatPeso(Number(booking.refund_summary?.total || 0))],
    ["Balance After", formatPeso(balance)],
    ["Payment Status", "", badge(paymentStatus)],
    ["Booking Status", "", badge(booking.status || "—")],
    ["Payment Date",formatDateTime(firstValue(transaction,["paid_at","transaction_date","created_at"],booking.paid_at || ""),"Not recorded")]
  ];
  return adminReceiptDocumentHtml({
    title: "Booking Payment Receipt",
    reference,
    statusHtml: badge(paymentStatus),
    content: `<section class="admin-receipt-section"><h3>Payment Details</h3>${receiptDetailGrid(rows)}</section>`
  });
}

function combinedPaymentDetailHtml(record, { navigation = true } = {}) {
  const reference = record.booking_code || record.reference_code || record.checkout_code || "Combined Checkout";
  const paymentStatus = firstValue(record, ["checkout_payment_status", "payment_status"], "—");
  const paymentStage = paymentStageValue(record);
  const rows = [
    ["Transaction Type", "Combined Checkout"],
    ["Booking Code", reference],
    ["Linked Shop Order", record.order_code || record.sales_order_code || "—"],
    ["Checkout Code", record.checkout_code || "Not recorded"],
    ["Customer", record.customer_name || "Customer"],
    ["Payment Method", firstValue(record, ["payment_method", "method"], "Not recorded")],
    ...(paymentStage ? [["Payment Stage", formatPaymentStage(paymentStage)]] : []),
    ["Booking Portion", formatPeso(record.booking_portion || 0)],
    ["Shop Order Portion", formatPeso(record.shop_order_portion || 0)],
    ["Total Collected", formatPeso(collectionAmount(record))],
    ["Combined Remaining Balance", formatPeso(firstValue(record, ["combined_remaining_balance", "balance_after"], 0))],
    ["Payment Status", "", badge(paymentStatus)],
    ["Transaction Status", "", badge(firstValue(record, ["status", "transaction_payment_status", "payment_status"], "—"))],
    ["Receipt Codes", record.receipt_codes || record.receipt_no || "Not recorded"],
    ["Paid Date",formatDateTime(firstValue(record,["paid_at","transaction_date"],""),"Not recorded")]
  ];
  const actions = navigation
    ? `<div class="payment-record-actions"><button type="button" class="btn-secondary" data-open-payment-booking="${esc(record.booking_id)}"><span class="material-symbols-rounded">event_note</span>View Booking</button><button type="button" class="btn-secondary" data-open-payment-sales-order="${esc(record.sales_order_id)}"><span class="material-symbols-rounded">storefront</span>View Shop Order</button></div>`
    : "";
  return adminReceiptDocumentHtml({
    title: "Combined Payment Receipt",
    reference,
    statusHtml: badge(paymentStatus),
    content: `<section class="admin-receipt-section"><h3>Combined Payment</h3>${receiptDetailGrid(rows)}</section>`,
    navigation: actions
  });
}

function salesOrderReceiptHtml(order = {}, items = []) {
  const fulfillment = salesOrderFulfillment(order);
  const reference = firstValue(order, ["order_code", "sales_order_code", "order_no", "id"], "Sales Order");
  const total = Number(firstValue(order, ["total_amount", "total", "amount"], 0));
  const amountPaid = Number(firstValue(order, ["amount_paid"], 0));
  const balance = Math.max(0, Number((total - amountPaid).toFixed(2)));
  const combinedRows = order.is_combined_checkout
    ? [["Checkout Type", "", badge("Combined Checkout")], ["Linked Booking", order.linked_booking_code || "Not recorded"]]
    : [];
  const rows = [
    ["Order Code", reference],
    ...combinedRows,
    ["Receipt Code", firstValue(order, ["receipt_code"], "Not recorded")],
    ["Customer", firstValue(order, ["customer_name", "customer"], "Customer")],
    ["Contact", firstValue(order, ["contact_phone"], "Not recorded")],
    ["Fulfillment", fulfillment.method],
    ["Fulfillment Date / Time", fulfillment.schedule],
    ["Delivery Address", fulfillment.address],
    ["Total", formatPeso(total)],
    ["Amount Paid", formatPeso(amountPaid)],
    ["Confirmed Refunds (Separate Adjustments)", formatPeso(Number(order.refund_summary?.total || 0))],
    ["Balance", formatPeso(balance)],
    ["Payment Method", firstValue(order, ["payment_method", "method"], "Not recorded")],
    ["Payment Status", "", badge(firstValue(order, ["payment_status"], "—"))],
    ["Order Status", "", badge(firstValue(order, ["status"], "—"))],
    ["Date",formatDateTime(firstValue(order,["paid_at","created_at"],""),"Not recorded")]
  ];
  return adminReceiptDocumentHtml({
    title: "Sales Order Receipt",
    reference,
    statusHtml: badge(firstValue(order, ["payment_status"], "—")),
    content: `<section class="admin-receipt-section"><h3>Order and Payment</h3>${receiptDetailGrid(rows)}</section><section class="admin-receipt-section admin-receipt-items"><h3>Purchased Shop Items</h3>${salesOrderItemsHtml(items)}</section>`
  });
}

function genericPaymentReceiptHtml(record = {}) {
  const reference = firstValue(record, ["reference_code", "receipt_no", "transaction_id"], "Payment");
  const paymentStatus = firstValue(record, ["payment_status", "status"], "—");
  const rows = [
    ["Receipt Number", firstValue(record, ["receipt_no", "receipt_number", "transaction_id"], "Not recorded")],
    ["Reference", reference],
    ["Customer", firstValue(record, ["customer_name", "customer"], "Customer")],
    ["Payment Stage", formatPaymentStage(paymentStageValue(record))],
    ["Payment Method", firstValue(record, ["payment_method", "method"], "Not recorded")],
    ["Amount Collected", formatPeso(collectionAmount(record))],
    ["Balance After", formatPeso(firstValue(record, ["balance_after", "balance"], 0))],
    ["Payment Status", "", badge(paymentStatus)],
    ["Payment Date", formatDateTime(firstValue(record, ["paid_at", "transaction_date", "created_at"],""), "Not recorded")]
  ];
  return adminReceiptDocumentHtml({
    title: "Payment Receipt",
    reference,
    statusHtml: badge(paymentStatus),
    content: `<section class="admin-receipt-section"><h3>Payment Details</h3>${receiptDetailGrid(rows)}</section>`
  });
}

async function loadSalesOrderDetail(id) {
  const payload = await fetchJson(`${API.adminSalesOrders}/${encodeURIComponent(id)}`);
  if (!payload?.order) throw new Error("Sales order details were not returned.");
  return payload;
}

async function openSalesOrderRecordById(id) {
  if (!id) return;
  try {
    const payload = await loadSalesOrderDetail(id);
    openManagementModal(
      "Sales Order Details",
      "Review the authoritative Shop Item order, fulfillment, and payment status.",
      transactionDetailHtml(payload.order, "sales-order", payload.items)
    );
  } catch (error) {
    showToast(error.message || "Unable to load Sales Order details.", "error");
  }
}

async function loadTransactionDetail(record, type) {
  if (type === "sales-order") return { kind: "sales-order", payload: await loadSalesOrderDetail(firstValue(record, ["id", "order_id", "sales_order_id"], "")) };
  if (record?.is_combined_checkout) return { kind: "combined-payment", payload: record };
  const salesOrderId = firstValue(record, ["sales_order_id"], "");
  if (salesOrderId) return { kind: "sales-order-payment", payload: await loadSalesOrderDetail(salesOrderId), transaction: record };
  const bookingId = firstValue(record, ["booking_id"], "");
  if (bookingId) return { kind: "booking-payment", payload: await fetchJson(`/api/admin-booking-receipt/${encodeURIComponent(bookingId)}`), transaction: record };
  return { kind: "transaction", payload: record };
}

function buildAdminReceiptPresentation(detail, record) {
  if (detail.kind === "combined-payment") {
    const reference = detail.payload.booking_code || detail.payload.checkout_code || "Combined Checkout";
    return {
      title: "Combined Payment Receipt",
      reference,
      bodyHtml: combinedPaymentDetailHtml(detail.payload),
      printHtml: combinedPaymentDetailHtml(detail.payload, { navigation: false })
    };
  }
  if (["sales-order", "sales-order-payment"].includes(detail.kind)) {
    const order = detail.payload.order || {};
    const reference = order.order_code || record.reference_code || "Sales Order";
    const bodyHtml = salesOrderReceiptHtml(order, detail.payload.items || []);
    return { title: "Sales Order Receipt", reference, bodyHtml, printHtml: bodyHtml };
  }
  if (detail.kind === "booking-payment") {
    const booking = detail.payload.booking || {};
    const reference = booking.booking_code || record.reference_code || "Booking";
    const bodyHtml = bookingReceiptDetailHtml(detail.payload, detail.transaction);
    return { title: "Booking Payment Receipt", reference, bodyHtml, printHtml: bodyHtml };
  }
  const reference = firstValue(record, ["reference_code", "receipt_no"], "Payment");
  const bodyHtml = genericPaymentReceiptHtml(record);
  return { title: "Payment Receipt", reference, bodyHtml, printHtml: bodyHtml };
}

function clearActiveAdminReceipt() {
  activeAdminReceipt = null;
}

async function openTransactionRecord(id, type = "transaction") {
  const record = type === "sales-order" ? salesOrderById(id) : transactionById(id);
  if (!record) return showToast("Record not found.", "error");
  try {
    const detail = await loadTransactionDetail(record, type);
    activeAdminReceipt = {
      ...buildAdminReceiptPresentation(detail, record),
      recordId: id,
      recordType: type,
      bookingId: Number(firstValue(record, ["booking_id"], 0)) || null,
      salesOrderId: Number(firstValue(record, ["sales_order_id", "order_id"], 0)) ||
        (type === "sales-order" ? Number(firstValue(record, ["id"], 0)) : null)
    };
    openManagementModal(activeAdminReceipt.title, activeAdminReceipt.reference, activeAdminReceipt.bodyHtml);
    const modal = $("#managementModal");
    const headerActions = $("#managementModalHeaderActions");
    modal?.classList.add("receipt-viewer-modal");
    if (headerActions) {
      headerActions.hidden = false;
      headerActions.innerHTML = `<button type="button" class="btn-primary admin-receipt-print-btn" data-print-active-receipt><span class="material-symbols-rounded">print</span>Print</button>`;
    }
  } catch (error) {
    clearActiveAdminReceipt();
    showToast(error.message || "Unable to load receipt details.", "error");
  }
}

function writeReceiptPrintWindow(win, receipt) {
  const html = `
    <!doctype html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${esc(receipt.title)}</title>
        <link rel="stylesheet" href="${window.location.origin}/css/admin-print.css">
      </head>
      <body>
        ${receipt.printHtml.replaceAll("management-detail-grid", "print-detail-grid")}
      </body>
    </html>`;
  win.addEventListener("load", () => {
    setTimeout(() => {
      win.focus();
      win.print();
    }, 250);
  }, { once: true });
  win.addEventListener("afterprint", () => win.close(), { once: true });
  win.document.open();
  win.document.write(html);
  win.document.close();
}

function printActiveAdminReceipt() {
  if (!activeAdminReceipt) return showToast("Open a receipt before printing.", "error");
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) return showToast("Popup blocked. Allow popups to print this record.", "error");
  writeReceiptPrintWindow(win, activeAdminReceipt);
}

function setupBackendActionButtons() {
  document.addEventListener("click", async (event) => {
    const target = event.target.closest("[data-view-receipt], [data-view-sales-order], [data-print-active-receipt], [data-open-payment-booking], [data-open-payment-sales-order]");
    if (!target) return;
    if (target.hasAttribute("data-print-active-receipt")) return printActiveAdminReceipt();
    if (target.dataset.openPaymentBooking) {
      closeManagementModal();
      showPage("bookings");
      if (!findBookingById(target.dataset.openPaymentBooking)) await loadBookings();
      await openBookingReviewModal(target.dataset.openPaymentBooking, "view");
      return;
    }
    if (target.dataset.openPaymentSalesOrder) {
      closeManagementModal();
      showPage("transactions");
      await openSalesOrderRecordById(target.dataset.openPaymentSalesOrder);
      return;
    }
    if (target.dataset.viewReceipt) return openTransactionRecord(target.dataset.viewReceipt, "transaction");
    if (target.dataset.viewSalesOrder) return openTransactionRecord(target.dataset.viewSalesOrder, "sales-order");
  });
}
