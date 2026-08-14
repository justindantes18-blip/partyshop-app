const { dbQuery } = require("../../../database/query");
const { safeJsonParse } = require("../../../utils/shared/json");
const {
  createBookingAvailabilitySnapshotLoader
} = require("../../booking/booking-availability");
const {
  loadBusinessInsightSettings
} = require("../business-insights/business-insight-settings");
const {
  validateWorkspaceToolArguments
} = require("./workspace-validation");
const {
  buildTrustedCollectionLedgerQuery,
  loadTrustedCollectionSummary,
  loadTrustedCollectionBuckets,
  loadTrustedCollectionComparison
} = require("../../finance/trusted-collection-ledger");
const {
  loadTrustedBookingSeries
} = require("../../booking/trusted-booking-analytics");

const loadReadOnlyAvailability = createBookingAvailabilitySnapshotLoader({
  query: (_connection, sql, params) => dbQuery(sql, params),
  lockRows: false
});

function number(value) {
  const result = Number(value || 0);
  return Number.isFinite(result) ? result : 0;
}

function normalizeMoneyRows(rows, keys) {
  return (rows || []).map(row => {
    const normalized = { ...row };
    keys.forEach(key => { normalized[key] = number(row[key]); });
    return normalized;
  });
}

const BOOKING_COLUMNS = [
  "booking_code", "customer_name", "event_type", "event_date", "event_end_date",
  "package_name", "amount", "amount_paid", "balance", "payment_status", "status",
  "release_status", "return_status", "rental_return_date"
];

const BOOKING_SELECT = `
  SELECT b.id, b.booking_code, b.customer_id, b.customer_name, b.event_type,
    DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
    DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
    DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
    TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
    b.package_id, b.package_name, b.subtotal, b.amount, b.amount_paid, b.balance,
    b.payment_status, b.status, b.release_status, b.return_status,
    COALESCE(items.item_count, 0) AS rental_item_count,
    COALESCE(items.items_text, '') AS rental_items,
    COALESCE(services.service_count, 0) AS service_count,
    COALESCE(services.completed_count, 0) AS completed_service_count
  FROM bookings b
  LEFT JOIN (
    SELECT booking_id, COUNT(*) AS item_count,
      GROUP_CONCAT(CONCAT(item_name, ' x', qty) ORDER BY id SEPARATOR ', ') AS items_text
    FROM booking_items GROUP BY booking_id
  ) items ON items.booking_id = b.id
  LEFT JOIN (
    SELECT booking_id, COUNT(*) AS service_count,
      SUM(CASE WHEN LOWER(COALESCE(status, '')) = 'completed' THEN 1 ELSE 0 END) AS completed_count
    FROM booking_service_fulfillments GROUP BY booking_id
  ) services ON services.booking_id = b.id`;

function normalizeBookings(rows) {
  return normalizeMoneyRows(rows, ["subtotal", "amount", "amount_paid", "balance"]).map(row => ({
    ...row,
    rental_item_count: number(row.rental_item_count),
    service_count: number(row.service_count),
    completed_service_count: number(row.completed_service_count)
  }));
}

async function getBooking(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT} WHERE UPPER(b.booking_code) = ? AND b.status <> 'awaiting_payment' LIMIT 1`,
    [args.bookingCode]
  ));
  return {
    tool: "get_booking", rows, columns: BOOKING_COLUMNS,
    navigation: "bookings",
    reference: rows[0] ? { type: "booking", code: rows[0].booking_code, id: rows[0].id } : null
  };
}

async function searchBookings(args) {
  const where = ["b.status <> 'awaiting_payment'"];
  const params = [];
  if (args.query) {
    where.push("LOWER(CONCAT_WS(' ', b.booking_code, b.customer_name, b.event_type, b.package_name)) LIKE ?");
    params.push(`%${args.query.toLowerCase()}%`);
  }
  if (args.status) { where.push("LOWER(b.status) = ?"); params.push(args.status); }
  if (args.startDate) { where.push("DATE(b.event_date) >= ?"); params.push(args.startDate); }
  if (args.endDate) { where.push("DATE(COALESCE(b.event_end_date, b.event_date)) <= ?"); params.push(args.endDate); }
  params.push(args.limit);
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT} WHERE ${where.join(" AND ")} ORDER BY b.event_date DESC, b.id DESC LIMIT ?`, params
  ));
  return { tool: "search_bookings", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getUpcomingBookings(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled', 'completed')
       AND DATE(COALESCE(b.event_end_date, b.event_date)) >= CURDATE()
     ORDER BY b.event_date ASC, b.id ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_upcoming_bookings", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getBookingsNeedingAttention(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled', 'completed')
       AND (
         LOWER(COALESCE(b.status, '')) = 'pending'
         OR LOWER(COALESCE(b.payment_status, '')) IN ('unpaid', 'partial', 'pending')
         OR (LOWER(COALESCE(b.release_status, '')) = 'released'
             AND LOWER(COALESCE(b.return_status, '')) <> 'returned'
             AND DATE(COALESCE(b.rental_return_date, b.event_end_date, b.event_date)) < CURDATE())
         OR COALESCE(services.completed_count, 0) < COALESCE(services.service_count, 0)
       )
     ORDER BY b.event_date ASC, b.id ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_bookings_needing_attention", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

async function getOutstandingBookingBalances(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND (COALESCE(b.balance, 0) > 0 OR LOWER(COALESCE(b.payment_status, '')) IN ('unpaid', 'partial', 'pending'))
     ORDER BY COALESCE(b.balance, 0) DESC, b.event_date ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_outstanding_booking_balances", rows, columns: BOOKING_COLUMNS, navigation: "transactions" };
}

async function getOverdueRentalReturns(args) {
  const rows = normalizeBookings(await dbQuery(
    `${BOOKING_SELECT}
     WHERE b.status <> 'awaiting_payment'
       AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND LOWER(COALESCE(b.release_status, '')) = 'released'
       AND LOWER(COALESCE(b.return_status, '')) <> 'returned'
       AND DATE(COALESCE(b.rental_return_date, b.event_end_date, b.event_date)) < CURDATE()
     ORDER BY COALESCE(b.rental_return_date, b.event_end_date, b.event_date) ASC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_overdue_rental_returns", rows, columns: BOOKING_COLUMNS, navigation: "bookings" };
}

const SALES_SELECT = `
  SELECT so.id, so.order_code, so.customer_id, so.customer_name, so.fulfillment_method,
    DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
    TIME_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
    so.total_amount, so.amount_paid, so.payment_status, so.status,
    DATE_FORMAT(so.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
    COALESCE(items.item_count, 0) AS item_count, COALESCE(items.items_text, '') AS items
  FROM sales_orders so
  LEFT JOIN (
    SELECT order_id, COUNT(*) AS item_count,
      GROUP_CONCAT(CONCAT(item_name, ' x', qty) ORDER BY id SEPARATOR ', ') AS items_text
    FROM sales_order_items GROUP BY order_id
  ) items ON items.order_id = so.id`;

function normalizeSalesOrders(rows) {
  return normalizeMoneyRows(rows, ["total_amount", "amount_paid"]).map(row => ({ ...row, item_count: number(row.item_count) }));
}

async function getSalesOrder(args) {
  const rows = normalizeSalesOrders(await dbQuery(
    `${SALES_SELECT} WHERE UPPER(so.order_code) = ? AND so.status <> 'awaiting_payment' LIMIT 1`, [args.orderCode]
  ));
  return {
    tool: "get_sales_order", rows,
    columns: ["order_code", "customer_name", "fulfillment_method", "pickup_date", "total_amount", "amount_paid", "payment_status", "status", "items"],
    navigation: "sales_orders",
    reference: rows[0] ? { type: "sales_order", code: rows[0].order_code, id: rows[0].id } : null
  };
}

async function getRecentSalesOrders(args) {
  const rows = normalizeSalesOrders(await dbQuery(
    `${SALES_SELECT} WHERE so.status <> 'awaiting_payment' ORDER BY so.created_at DESC, so.id DESC LIMIT ?`, [args.limit]
  ));
  return { tool: "get_recent_sales_orders", rows, columns: ["order_code", "customer_name", "total_amount", "amount_paid", "payment_status", "status", "created_at"], navigation: "sales_orders" };
}

async function searchCustomers(args) {
  const query = args.query.toLowerCase();
  const rows = await dbQuery(
    `SELECT u.id, u.full_name, u.phone,
       COUNT(DISTINCT b.id) AS booking_count, COUNT(DISTINCT so.id) AS sales_order_count,
       MAX(DATE(b.event_date)) AS latest_event_date
     FROM users u
     LEFT JOIN bookings b ON b.customer_id = u.id AND b.status <> 'awaiting_payment'
     LEFT JOIN sales_orders so ON so.customer_id = u.id AND so.status <> 'awaiting_payment'
     WHERE LOWER(u.role) = 'customer' AND LOWER(CONCAT_WS(' ', u.full_name, u.phone)) LIKE ?
     GROUP BY u.id, u.full_name, u.phone ORDER BY u.full_name ASC LIMIT ?`,
    [`%${query}%`, args.limit]
  );
  return {
    tool: "search_customers",
    rows: rows.map(row => ({ ...row, booking_count: number(row.booking_count), sales_order_count: number(row.sales_order_count) })),
    columns: ["full_name", "phone", "booking_count", "sales_order_count", "latest_event_date"], navigation: "customers"
  };
}

async function getInventoryStatus(args) {
  const where = ["LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon', 'for_sale')"];
  const params = [];
  if (args.inventoryId) { where.push("i.id = ?"); params.push(args.inventoryId); }
  if (args.query) {
    where.push("LOWER(CONCAT_WS(' ', i.item_name, i.category, i.item_type, i.status)) LIKE ?");
    params.push(`%${args.query.toLowerCase()}%`);
  }
  if (args.stockState === "low") {
    const settings = await loadBusinessInsightSettings();
    where.push("GREATEST(0, i.quantity - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) <= ?");
    params.push(Math.max(0, Number(settings.defaultLowStockThreshold || 5)));
  }
  params.push(args.limit);
  const rows = await dbQuery(
    `SELECT i.id, i.item_name, i.category, i.item_type, i.price, i.quantity,
       COALESCE(i.damaged_quantity, 0) AS damaged_quantity,
       COALESCE(i.lost_quantity, 0) AS lost_quantity, i.status,
       GREATEST(0, i.quantity - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) AS usable_quantity,
       (SELECT COUNT(*) FROM inventory_variants iv WHERE iv.inventory_id = i.id) AS variant_count,
       (SELECT GROUP_CONCAT(CONCAT_WS(' / ', NULLIF(iv.color, ''), NULLIF(iv.size, ''), CONCAT('qty ', iv.quantity)) ORDER BY iv.id SEPARATOR ', ')
          FROM inventory_variants iv WHERE iv.inventory_id = i.id) AS variants
     FROM inventory i WHERE ${where.join(" AND ")} ORDER BY i.item_name ASC LIMIT ?`, params
  );
  return {
    tool: "get_inventory_status",
    rows: normalizeMoneyRows(rows, ["price", "quantity", "damaged_quantity", "lost_quantity", "usable_quantity"]),
    columns: ["item_name", "item_type", "price", "quantity", "damaged_quantity", "lost_quantity", "usable_quantity", "variant_count", "variants", "status"],
    navigation: "inventory",
    reference: rows.length === 1 ? { type: "inventory", id: rows[0].id, name: rows[0].item_name } : null
  };
}

async function getCatalog(args) {
  const search = args.query ? `%${args.query.toLowerCase()}%` : "%";
  if (args.catalogType === "services") {
    const rows = await dbQuery(
      `SELECT id, service_name, category, price, price_unit, status
       FROM services
       WHERE LOWER(CONCAT_WS(' ', service_name, category, status)) LIKE ?
       ORDER BY service_name ASC LIMIT ?`,
      [search, args.limit]
    );
    return {
      tool: "get_catalog",
      rows: normalizeMoneyRows(rows, ["price"]),
      columns: ["service_name", "category", "price", "price_unit", "status"],
      navigation: "services"
    };
  }
  const rows = await dbQuery(
    `SELECT id, name AS package_name, price, status
     FROM packages
     WHERE LOWER(CONCAT_WS(' ', name, status)) LIKE ?
     ORDER BY name ASC LIMIT ?`,
    [search, args.limit]
  );
  return {
    tool: "get_catalog",
    rows: normalizeMoneyRows(rows, ["price"]),
    columns: ["package_name", "price", "status"],
    navigation: "packages"
  };
}

async function checkRentalAvailability(args) {
  if (args.endDate < args.startDate) throw new TypeError("The availability end date cannot be before the start date.");
  const snapshot = await loadReadOnlyAvailability(null, [args.inventoryId], args.startDate, args.endDate);
  const item = snapshot.get(args.inventoryId);
  const rows = item ? [{
    inventory_id: args.inventoryId,
    item_name: item.item_name,
    start_date: args.startDate,
    end_date: args.endDate,
    requested_quantity: args.quantity,
    physical_quantity: number(item.physical_quantity),
    usable_physical_quantity: number(item.usable_physical_quantity),
    damaged_quantity: number(item.damaged_quantity),
    lost_quantity: number(item.lost_quantity),
    reserved_quantity: number(item.reserved_quantity),
    available_quantity: number(item.available_quantity),
    is_available: number(item.available_quantity) >= args.quantity
  }] : [];
  return {
    tool: "check_rental_availability", rows,
    columns: ["item_name", "start_date", "end_date", "requested_quantity", "usable_physical_quantity", "reserved_quantity", "available_quantity", "is_available"],
    navigation: "inventory",
    reference: item ? { type: "inventory", id: args.inventoryId, name: item.item_name, startDate: args.startDate, endDate: args.endDate } : null
  };
}

async function checkBookingRentalAvailability(args) {
  const bookings = await dbQuery(
    `SELECT id, booking_code,
       DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
       DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date
     FROM bookings
     WHERE UPPER(booking_code) = ? AND status <> 'awaiting_payment'
     LIMIT 1`,
    [args.bookingCode]
  );
  if (!bookings.length) {
    return { tool: "check_booking_rental_availability", rows: [], columns: [], navigation: "bookings" };
  }
  const booking = bookings[0];
  const items = await dbQuery(
    `SELECT bi.inventory_id, bi.item_name, SUM(bi.qty) AS requested_quantity
     FROM booking_items bi
     INNER JOIN inventory i ON i.id = bi.inventory_id
     WHERE bi.booking_id = ? AND LOWER(COALESCE(i.item_type, '')) IN ('for_rent', 'event_addon')
     GROUP BY bi.inventory_id, bi.item_name
     ORDER BY bi.item_name ASC
     LIMIT 25`,
    [booking.id]
  );
  if (!items.length) {
    return {
      tool: "check_booking_rental_availability", rows: [], columns: [], navigation: "bookings",
      reference: { type: "booking", code: booking.booking_code, id: booking.id }
    };
  }
  const snapshot = await loadReadOnlyAvailability(
    null,
    items.map(item => item.inventory_id),
    booking.event_date,
    booking.event_end_date,
    { excludeBookingId: booking.id }
  );
  const rows = items.map(item => {
    const availability = snapshot.get(Number(item.inventory_id));
    const requested = number(item.requested_quantity);
    const available = number(availability?.available_quantity);
    return {
      booking_code: booking.booking_code,
      item_name: item.item_name,
      event_date: booking.event_date,
      event_end_date: booking.event_end_date,
      requested_quantity: requested,
      available_excluding_this_booking: available,
      is_available_for_booking: Boolean(availability && available >= requested)
    };
  });
  return {
    tool: "check_booking_rental_availability", rows,
    columns: ["booking_code", "item_name", "requested_quantity", "available_excluding_this_booking", "is_available_for_booking"],
    navigation: "inventory",
    reference: { type: "booking", code: booking.booking_code, id: booking.id }
  };
}

async function getRevenueComparison(args) {
  const normalized =
    await loadTrustedCollectionComparison(args.period);
  return {
    tool: "get_revenue_comparison", rows: normalized,
    columns: ["period_label", "collected_revenue"], navigation: "transactions",
    chart: { type: "chart", chartType: "bar", valueFormat: "currency", title: `Collected revenue: current vs previous ${args.period}`, labels: normalized.map(row => row.period_label), datasets: [{ label: "Collected revenue", values: normalized.map(row => row.collected_revenue) }] }
  };
}

function collectionRange(args) {
  return {
    startBound: `${args.startDate} 00:00:00`,
    endBound: `${args.endDate} 23:59:59`,
    source: args.category || ""
  };
}

async function getRevenueSummaryRange(args, query = dbQuery) {
  const summary = await loadTrustedCollectionSummary(collectionRange(args), query);
  const row = {
    start_date: args.startDate,
    end_date: args.endDate,
    category: args.category || "All collected revenue",
    payment_count: summary.total_transactions,
    collected_revenue: summary.total
  };
  return {
    tool: "get_revenue_summary_range",
    rows: [row],
    columns: ["start_date", "end_date", "category", "payment_count", "collected_revenue"],
    navigation: "transactions"
  };
}

async function getRevenueSeries(args, query = dbQuery) {
  const buckets = await loadTrustedCollectionBuckets({
    bucket: args.bucket,
    ...collectionRange(args)
  }, query);
  const rows = buckets.map(row => ({
    period: String(row.bucket_key || ""),
    partial_revenue: number(row.partial_total),
    full_revenue: number(row.full_total),
    collected_revenue: number(row.total)
  }));
  return {
    tool: "get_revenue_series",
    rows,
    columns: ["period", "partial_revenue", "full_revenue", "collected_revenue"],
    navigation: "transactions",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "currency",
      title: `${args.category || "Collected revenue"}: ${args.startDate} to ${args.endDate}`,
      labels: rows.map(row => row.period),
      datasets: [{
        label: args.category || "Collected revenue",
        values: rows.map(row => row.collected_revenue)
      }]
    }
  };
}

async function getBookingSeries(args, query = dbQuery) {
  const rows = await loadTrustedBookingSeries(args, query);
  return {
    tool: "get_booking_series",
    rows,
    columns: ["period", "booking_count"],
    navigation: "bookings",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "count",
      title: `Bookings: ${args.startDate} to ${args.endDate}`,
      labels: rows.map(row => row.period),
      datasets: [{ label: "Bookings", values: rows.map(row => row.booking_count) }]
    }
  };
}

async function getPackageRevenuePerformance(args, query = dbQuery) {
  const { sql, params } = buildTrustedCollectionLedgerQuery({
    ...collectionRange(args),
    source: "Packages"
  });
  const rows = await query(
    `SELECT
       COALESCE(NULLIF(TRIM(package_name), ''), 'Custom booking') AS package_name,
       COUNT(*) AS payment_count,
       COALESCE(SUM(collected_amount), 0) AS collected_revenue
     FROM (${sql}) trusted_package_collections
     GROUP BY COALESCE(NULLIF(TRIM(package_name), ''), 'Custom booking')
     ORDER BY collected_revenue DESC, package_name ASC
     LIMIT ?`,
    [...params, args.limit]
  );
  const normalized = normalizeMoneyRows(rows, ["payment_count", "collected_revenue"]);
  return {
    tool: "get_package_revenue_performance",
    rows: normalized,
    columns: ["package_name", "payment_count", "collected_revenue"],
    navigation: "transactions",
    chart: {
      type: "chart",
      chartType: "bar",
      valueFormat: "currency",
      title: `Collected package revenue: ${args.startDate} to ${args.endDate}`,
      labels: normalized.map(row => row.package_name),
      datasets: [{ label: "Collected revenue", values: normalized.map(row => row.collected_revenue) }]
    }
  };
}

async function getTopPackages(args) {
  const rows = await dbQuery(
    `SELECT b.package_id, COALESCE(NULLIF(TRIM(b.package_name), ''), 'Custom booking') AS package_name,
       COUNT(*) AS booking_count, COALESCE(SUM(COALESCE(b.amount, b.subtotal, 0)), 0) AS booked_value
     FROM bookings b
     WHERE b.status <> 'awaiting_payment' AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
       AND NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
     GROUP BY b.package_id, b.package_name ORDER BY booking_count DESC, booked_value DESC LIMIT ?`, [args.limit]
  );
  const normalized = normalizeMoneyRows(rows, ["booking_count", "booked_value"]);
  return {
    tool: "get_top_packages", rows: normalized,
    columns: ["package_name", "booking_count", "booked_value"], navigation: "packages",
    chart: { type: "chart", chartType: "bar", title: "Top packages by bookings", labels: normalized.map(row => row.package_name), datasets: [{ label: "Bookings", values: normalized.map(row => row.booking_count) }] }
  };
}

async function getBusinessInsights() {
  const rows = await dbQuery(
    `SELECT id, metrics_json, risks_json, ai_summary, ai_findings_json, ai_recommendations_json,
       generation_mode, model, DATE_FORMAT(generated_at, '%Y-%m-%d %H:%i:%s') AS generated_at
     FROM business_insight_snapshots WHERE status = 'success' ORDER BY generated_at DESC, id DESC LIMIT 1`
  );
  if (!rows.length) return { tool: "get_business_insights", rows: [], columns: [], navigation: "business_insights" };
  const row = rows[0];
  const metrics = safeJsonParse(row.metrics_json, {}) || {};
  const insight = {
    generated_at: row.generated_at,
    generation_mode: row.generation_mode,
    summary: metrics.summary || {},
    business_health: metrics.businessHealth || null,
    current_month_to_date: metrics.currentMonthToDate || null,
    top_packages: Array.isArray(metrics.topPackages) ? metrics.topPackages.slice(0, 5) : [],
    revenue_forecast: metrics.revenueForecast || metrics.salesForecast || null,
    booking_forecast: metrics.bookingDemandForecast || metrics.packageDemandForecast || null,
    verified_risks: (safeJsonParse(row.risks_json, []) || []).slice(0, 10),
    ai_summary: String(row.ai_summary || "").slice(0, 2000),
    ai_findings: (safeJsonParse(row.ai_findings_json, []) || []).slice(0, 10),
    ai_recommendations: (safeJsonParse(row.ai_recommendations_json, []) || []).slice(0, 10)
  };
  return { tool: "get_business_insights", rows: [insight], columns: ["generated_at", "generation_mode", "summary", "business_health", "ai_summary"], navigation: "business_insights" };
}

const TOOL_HANDLERS = Object.freeze({
  get_booking: getBooking,
  search_bookings: searchBookings,
  get_upcoming_bookings: getUpcomingBookings,
  get_bookings_needing_attention: getBookingsNeedingAttention,
  get_outstanding_booking_balances: getOutstandingBookingBalances,
  get_overdue_rental_returns: getOverdueRentalReturns,
  get_sales_order: getSalesOrder,
  get_recent_sales_orders: getRecentSalesOrders,
  search_customers: searchCustomers,
  get_inventory_status: getInventoryStatus,
  get_catalog: getCatalog,
  check_rental_availability: checkRentalAvailability,
  check_booking_rental_availability: checkBookingRentalAvailability,
  get_revenue_comparison: getRevenueComparison,
  get_revenue_summary_range: getRevenueSummaryRange,
  get_revenue_series: getRevenueSeries,
  get_booking_series: getBookingSeries,
  get_package_revenue_performance: getPackageRevenuePerformance,
  get_top_packages: getTopPackages,
  get_business_insights: getBusinessInsights
});

async function executeTrustedWorkspaceTool(toolName, rawArguments = {}) {
  const args = validateWorkspaceToolArguments(toolName, rawArguments);
  const handler = TOOL_HANDLERS[toolName];
  if (!handler) throw new TypeError("Unknown AI Workspace tool.");
  return handler(args);
}

module.exports = {
  TOOL_HANDLERS,
  executeTrustedWorkspaceTool,
  getRevenueSummaryRange,
  getRevenueSeries,
  getBookingSeries,
  getPackageRevenuePerformance
};
