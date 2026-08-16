const {
  OPERATIONAL_SOURCE_CATEGORIES
} = require("../../finance/operational-source-classification");

const WORKSPACE_TOOL_NAMES = new Set([
  "get_booking",
  "search_bookings",
  "get_upcoming_bookings",
  "get_bookings_needing_attention",
  "get_outstanding_booking_balances",
  "get_overdue_rental_returns",
  "get_sales_order",
  "get_recent_sales_orders",
  "search_customers",
  "get_customer_operational_summary",
  "get_inventory_status",
  "get_catalog",
  "check_rental_availability",
  "check_booking_rental_availability",
  "get_revenue_comparison",
  "get_collection_source_breakdown",
  "get_revenue_summary_range",
  "get_revenue_series",
  "get_booking_series",
  "get_package_revenue_performance",
  "get_top_packages",
  "get_business_insights"
]);

const WORKSPACE_NAVIGATION = Object.freeze({
  bookings: { label: "Review Bookings", page: "bookings" },
  transactions: { label: "Review Transactions", page: "transactions" },
  inventory: { label: "Open Rental Assets", page: "inventory" },
  sales_orders: { label: "View Sales Orders", page: "transactions" },
  customers: { label: "Open Customers", page: "customers" },
  packages: { label: "Open Packages", page: "packages" },
  services: { label: "Open Services", page: "services" },
  business_insights: { label: "Open AI Business Insights", page: "ai" }
});

const WORKSPACE_CHART_TYPES = new Set(["line", "bar", "pie", "doughnut"]);

const WORKSPACE_REVENUE_CATEGORIES = new Set(OPERATIONAL_SOURCE_CATEGORIES);

const WORKSPACE_PLAN_PRESENTATIONS = new Set(["auto", "chart", "table", "summary"]);
const MAX_WORKSPACE_PLAN_TOOLS = 3;

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype);
}

function boundedText(value, maximum = 200) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maximum);
}

function positiveInteger(value, { required = false, maximum = 2147483647 } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new TypeError("A valid positive integer is required.");
    return null;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > maximum) {
    throw new TypeError("A valid positive integer is required.");
  }
  return number;
}

function limitedResultCount(value, fallback = 10) {
  if (value === undefined || value === null || value === "") return fallback;
  return positiveInteger(value, { required: true, maximum: 25 });
}

function dateOnly(value, { required = false } = {}) {
  const text = boundedText(value, 10);
  if (!text && !required) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new TypeError("A valid date in YYYY-MM-DD format is required.");
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new TypeError("A valid calendar date is required.");
  }
  return text;
}

function businessCode(value, prefix) {
  const text = boundedText(value, 40).toUpperCase();
  const pattern = prefix === "BK" ? /^BK-[A-Z0-9-]{1,36}$/ : /^SO-[A-Z0-9-]{1,36}$/;
  if (!pattern.test(text)) throw new TypeError("A valid business code is required.");
  return text;
}

function assertDateRange(startDate, endDate, bucket = "month") {
  if (endDate < startDate) throw new TypeError("The range end date cannot be before its start date.");
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const days = Math.floor((end - start) / 86400000) + 1;
  if (days > 1096 || (bucket === "day" && days > 62)) {
    throw new TypeError("The requested analytics range is too large.");
  }
}

function historicalRangeArguments(args, { category = false, limit = false } = {}) {
  const startDate = dateOnly(args.startDate, { required: true });
  const endDate = dateOnly(args.endDate, { required: true });
  const bucket = boundedText(args.bucket, 10).toLowerCase();
  if (!["day", "month"].includes(bucket)) {
    throw new TypeError("Workspace analytics require a day or month bucket.");
  }
  assertDateRange(startDate, endDate, bucket);
  const validated = { startDate, endDate, bucket };
  if (category) {
    const value = boundedText(args.category, 40);
    if (value && !WORKSPACE_REVENUE_CATEGORIES.has(value)) {
      throw new TypeError("Unknown trusted revenue category.");
    }
    validated.category = value;
  }
  if (limit) validated.limit = limitedResultCount(args.limit, 10);
  return validated;
}

function validateWorkspaceToolArguments(toolName, rawArguments = {}) {
  if (!WORKSPACE_TOOL_NAMES.has(toolName)) throw new TypeError("Unknown AI Workspace tool.");
  if (!isPlainObject(rawArguments)) throw new TypeError("Workspace tool arguments must be an object.");
  const args = rawArguments;
  switch (toolName) {
    case "get_booking": return { bookingCode: businessCode(args.bookingCode, "BK") };
    case "check_booking_rental_availability": return { bookingCode: businessCode(args.bookingCode, "BK") };
    case "get_sales_order": return { orderCode: businessCode(args.orderCode, "SO") };
    case "search_bookings": return {
      query: boundedText(args.query, 80), status: boundedText(args.status, 24).toLowerCase(),
      startDate: dateOnly(args.startDate), endDate: dateOnly(args.endDate), limit: limitedResultCount(args.limit)
    };
    case "get_upcoming_bookings":
    case "get_bookings_needing_attention":
    case "get_outstanding_booking_balances":
    case "get_overdue_rental_returns":
    case "get_recent_sales_orders":
    case "get_top_packages":
      return { limit: limitedResultCount(args.limit) };
    case "search_customers": return { query: boundedText(args.query, 80), limit: limitedResultCount(args.limit) };
    case "get_customer_operational_summary": {
      assertOnlyKeys(args, new Set(["customerId", "query", "limit"]), "Customer summary arguments");
      const customerId = positiveInteger(args.customerId);
      const query = boundedText(args.query, 80);
      if (!customerId && !query) throw new TypeError("A customer ID or customer search value is required.");
      return { customerId, query, limit: limitedResultCount(args.limit, 10) };
    }
    case "get_inventory_status": return {
      inventoryId: positiveInteger(args.inventoryId),
      query: boundedText(args.query, 80),
      stockState: ["", "low"].includes(boundedText(args.stockState, 10).toLowerCase()) ? boundedText(args.stockState, 10).toLowerCase() : "",
      limit: limitedResultCount(args.limit)
    };
    case "get_catalog": return {
      catalogType: ["packages", "services"].includes(boundedText(args.catalogType, 12).toLowerCase()) ? boundedText(args.catalogType, 12).toLowerCase() : "packages",
      query: boundedText(args.query, 80),
      limit: limitedResultCount(args.limit)
    };
    case "check_rental_availability": {
      assertOnlyKeys(args, new Set(["inventoryId", "query", "startDate", "endDate", "quantity"]), "Rental availability arguments");
      const inventoryId = positiveInteger(args.inventoryId);
      const query = boundedText(args.query, 80);
      if (!inventoryId && !query) throw new TypeError("An inventory ID or rental item search value is required.");
      const startDate = dateOnly(args.startDate, { required: true });
      const endDate = dateOnly(args.endDate || args.startDate, { required: true });
      assertDateRange(startDate, endDate);
      return {
        inventoryId,
        query,
        startDate,
        endDate,
        quantity: positiveInteger(args.quantity || 1, { required: true, maximum: 10000 })
      };
    }
    case "get_revenue_comparison": return { period: ["day", "week", "month"].includes(args.period) ? args.period : "month" };
    case "get_collection_source_breakdown":
      return historicalRangeArguments(args);
    case "get_revenue_summary_range":
    case "get_revenue_series":
      return historicalRangeArguments(args, { category: true });
    case "get_booking_series":
      return historicalRangeArguments(args);
    case "get_package_revenue_performance":
      return historicalRangeArguments(args, { limit: true });
    case "get_business_insights": return {};
    default: throw new TypeError("Unknown AI Workspace tool.");
  }
}

function assertOnlyKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) throw new TypeError(`${label} contains an unsupported field.`);
  }
}

function validateWorkspacePlan(rawPlan, { allowedPeriods = [] } = {}) {
  if (!isPlainObject(rawPlan)) throw new TypeError("Workspace planner output must be an object.");
  assertOnlyKeys(rawPlan, new Set(["intent", "toolRequests", "presentation"]), "Workspace plan");
  if (!["intent", "toolRequests", "presentation"].every(key => Object.prototype.hasOwnProperty.call(rawPlan, key))) {
    throw new TypeError("Workspace planner output is missing a required field.");
  }

  const serialized = JSON.stringify(rawPlan);
  if (/https?:\/\/|javascript:|\/api\/|\b(?:select|insert|update|delete|drop|alter|truncate|exec|execute|powershell|bash|cmd\.exe|shell)\b/i.test(serialized)) {
    throw new TypeError("Workspace planner output contains a forbidden instruction.");
  }

  const intent = boundedText(rawPlan.intent, 60).toLowerCase();
  if (!/^[a-z][a-z0-9_]{0,59}$/.test(intent)) throw new TypeError("Workspace plan intent is invalid.");
  if (!Array.isArray(rawPlan.toolRequests) || !rawPlan.toolRequests.length) {
    throw new TypeError("Workspace plan requires at least one tool request.");
  }
  if (rawPlan.toolRequests.length > MAX_WORKSPACE_PLAN_TOOLS) {
    throw new TypeError("Workspace plans may use at most three tools.");
  }
  if (!Array.isArray(allowedPeriods) || !allowedPeriods.length) {
    throw new TypeError("Workspace plans require server-approved date periods.");
  }

  const argumentKeys = {
    get_revenue_summary_range: new Set(["startDate", "endDate", "bucket", "category"]),
    get_revenue_series: new Set(["startDate", "endDate", "bucket", "category"]),
    get_collection_source_breakdown: new Set(["startDate", "endDate", "bucket"]),
    get_booking_series: new Set(["startDate", "endDate", "bucket"]),
    get_package_revenue_performance: new Set(["startDate", "endDate", "bucket", "limit"])
  };
  const analyticalTools = new Set(Object.keys(argumentKeys));
  const toolRequests = rawPlan.toolRequests.map(request => {
    if (!isPlainObject(request)) throw new TypeError("Workspace tool request must be an object.");
    assertOnlyKeys(request, new Set(["name", "arguments"]), "Workspace tool request");
    const name = boundedText(request.name, 60);
    if (!analyticalTools.has(name)) throw new TypeError("Unknown or unsupported Workspace planner tool.");
    if (!isPlainObject(request.arguments)) throw new TypeError("Workspace planner tool arguments must be an object.");
    assertOnlyKeys(request.arguments, argumentKeys[name], "Workspace planner arguments");
    const validatedArguments = validateWorkspaceToolArguments(name, request.arguments);
    if (!allowedPeriods.some(period =>
      period.startDate === validatedArguments.startDate &&
      period.endDate === validatedArguments.endDate
    )) {
      throw new TypeError("Workspace planner used an unapproved date range.");
    }
    return {
      name,
      arguments: validatedArguments
    };
  });

  const presentation = boundedText(rawPlan.presentation, 12).toLowerCase();
  if (!WORKSPACE_PLAN_PRESENTATIONS.has(presentation)) {
    throw new TypeError("Workspace plan presentation is invalid.");
  }
  return { intent, toolRequests, presentation };
}

function safeNavigationBlock(destination, label = "") {
  const trusted = WORKSPACE_NAVIGATION[destination];
  if (!trusted) return null;
  return { type: "navigation", destination, page: trusted.page, label: boundedText(label, 60) || trusted.label };
}

function validateChartBlock(block) {
  if (!isPlainObject(block) || block.type !== "chart") return null;
  const chartType = boundedText(block.chartType, 20).toLowerCase();
  if (!WORKSPACE_CHART_TYPES.has(chartType)) return null;
  if (!Array.isArray(block.labels) || block.labels.length > 24) return null;
  if (!Array.isArray(block.datasets) || block.datasets.length > 4) return null;
  const labels = Array.isArray(block.labels) ? block.labels.slice(0, 24).map(label => boundedText(label, 60)) : [];
  const datasets = Array.isArray(block.datasets) ? block.datasets.slice(0, 4).map(dataset => {
    if (!isPlainObject(dataset) || !Array.isArray(dataset.values)) return null;
    if (dataset.values.length > 24) return null;
    const values = dataset.values.slice(0, 24).map(Number);
    if (values.length !== labels.length || values.some(value => !Number.isFinite(value))) return null;
    return { label: boundedText(dataset.label, 60), values };
  }).filter(Boolean) : [];
  if (!labels.length || !datasets.length) return null;
  const validated = { type: "chart", chartType, title: boundedText(block.title, 100), labels, datasets };
  const valueFormat = boundedText(block.valueFormat, 12).toLowerCase();
  if (["currency", "count", "number"].includes(valueFormat)) validated.valueFormat = valueFormat;
  return validated;
}

function sanitizeWorkspaceAnswer(value) {
  return boundedText(value, 4000) || "I couldn't verify that from the available PartyShop records.";
}

module.exports = {
  WORKSPACE_TOOL_NAMES, WORKSPACE_NAVIGATION, WORKSPACE_CHART_TYPES,
  WORKSPACE_REVENUE_CATEGORIES, WORKSPACE_PLAN_PRESENTATIONS, MAX_WORKSPACE_PLAN_TOOLS,
  isPlainObject, boundedText, validateWorkspaceToolArguments, validateWorkspacePlan,
  safeNavigationBlock, validateChartBlock, sanitizeWorkspaceAnswer
};
