const {
  OPERATIONAL_SOURCE_CATEGORIES
} = require("../../finance/operational-source-classification");

const WORKSPACE_TOOL_NAMES = new Set([
  "get_booking",
  "get_booking_readiness",
  "get_booking_preparation",
  "get_booking_conflicts",
  "get_conflict_details",
  "get_operational_risk_summary",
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
  "get_service_performance",
  "get_top_packages",
  "get_top_services",
  "search_transactions",
  "get_operational_summary",
  "get_operational_priorities",
  "get_inventory_issue_summary",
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
const WORKSPACE_CONFLICT_SEVERITIES = new Set(["critical", "high", "medium", "low", "needs_review"]);
const MAX_WORKSPACE_PLAN_TOOLS = 3;
const WORKSPACE_ZERO_TOOL_INTENTS = new Set([
  "greeting",
  "capabilities",
  "operational_concepts",
  "booking_conflict_concept",
  "preparation_required_concept",
  "tight_transition_concept",
  "clear_operational_advisory_concept",
  "travel_advisory_concept",
  "service_team_status_concepts",
  "cancellation_refund_policy",
  "refund_processing_procedure",
  "unsupported_request",
  "clarification_needed"
]);

const WORKSPACE_PERIOD_PLANNER_TOOLS =
  new Set([
    "get_collection_source_breakdown",
    "get_revenue_summary_range",
    "get_revenue_series",
    "get_booking_series",
    "get_package_revenue_performance",
    "get_service_performance"
  ]);

const WORKSPACE_PLANNER_ARGUMENT_KEYS = Object.freeze({
  get_booking: new Set([
    "bookingCode"
  ]),

  get_booking_readiness: new Set([
    "bookingCode"
  ]),

  get_booking_preparation: new Set([
    "bookingCode"
  ]),

  get_booking_conflicts: new Set([
    "bookingCode",
    "startDate",
    "endDate",
    "severity",
    "limit"
  ]),

  get_conflict_details: new Set([
    "bookingCode"
  ]),

  get_operational_risk_summary: new Set([
    "period",
    "severity",
    "limit"
  ]),

  search_bookings: new Set([
    "query",
    "status",
    "startDate",
    "endDate",
    "limit"
  ]),

  get_upcoming_bookings: new Set([
    "limit"
  ]),

  get_bookings_needing_attention: new Set([
    "limit"
  ]),

  get_outstanding_booking_balances: new Set([
    "limit"
  ]),

  get_overdue_rental_returns: new Set([
    "limit"
  ]),

  get_sales_order: new Set([
    "orderCode"
  ]),

  get_recent_sales_orders: new Set([
    "limit"
  ]),

  search_customers: new Set([
    "query",
    "limit"
  ]),

  get_customer_operational_summary: new Set([
    "customerId",
    "query",
    "limit"
  ]),

  get_inventory_status: new Set([
    "inventoryId",
    "query",
    "stockState",
    "limit"
  ]),

  get_catalog: new Set([
    "catalogType",
    "query",
    "limit"
  ]),

  check_rental_availability: new Set([
    "inventoryId",
    "query",
    "startDate",
    "endDate",
    "quantity"
  ]),

  check_booking_rental_availability: new Set([
    "bookingCode"
  ]),

  get_revenue_comparison: new Set([
    "period"
  ]),

  get_collection_source_breakdown: new Set([
    "startDate",
    "endDate",
    "bucket"
  ]),

  get_revenue_summary_range: new Set([
    "startDate",
    "endDate",
    "bucket",
    "category"
  ]),

  get_revenue_series: new Set([
    "startDate",
    "endDate",
    "bucket",
    "category"
  ]),

  get_booking_series: new Set([
    "startDate",
    "endDate",
    "bucket"
  ]),

  get_package_revenue_performance: new Set([
    "startDate",
    "endDate",
    "bucket",
    "limit"
  ]),

  get_service_performance:
  new Set([
    "startDate",
    "endDate",
    "limit"
  ]),

  get_top_packages: new Set([
    "limit"
  ]),

  get_top_services:
  new Set([
    "limit"
  ]),

  search_transactions: new Set([
    "bookingCode",
    "orderCode",
    "customer",
    "reference",
    "startDate",
    "endDate",
    "paymentMethod",
    "paymentStage",
    "status",
    "limit"
  ]),

  get_operational_summary: new Set([
    "period",
    "limit"
  ]),

  get_operational_priorities: new Set([
    "period",
    "limit"
  ]),

  get_inventory_issue_summary: new Set([
    "issueScope",
    "period",
    "limit"
  ]),

  get_business_insights: new Set([])
});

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

function operationalPeriod(value) {
  const period = boundedText(value || "today", 10).toLowerCase();
  if (!["today", "week", "month"].includes(period)) {
    throw new TypeError("A valid operational period is required.");
  }
  return period;
}

function bookingConflictSeverity(value) {
  const severity = boundedText(value, 20).toLowerCase();
  if (severity && !WORKSPACE_CONFLICT_SEVERITIES.has(severity)) {
    throw new TypeError("A valid Booking Conflict severity is required.");
  }
  return severity;
}

function bookingConflictRange(args) {
  const startDate = dateOnly(args.startDate);
  const endDate = dateOnly(args.endDate);
  if (Boolean(startDate) !== Boolean(endDate)) {
    throw new TypeError("Booking Conflict filters require both start and end dates.");
  }
  if (startDate) {
    if (endDate < startDate) throw new TypeError("The range end date cannot be before its start date.");
    const days = Math.floor((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    if (days > 90) throw new TypeError("Booking Conflict ranges may not exceed 90 days.");
  }
  return { startDate, endDate };
}

function validateWorkspaceToolArguments(toolName, rawArguments = {}) {
  if (!WORKSPACE_TOOL_NAMES.has(toolName)) throw new TypeError("Unknown AI Workspace tool.");
  if (!isPlainObject(rawArguments)) throw new TypeError("Workspace tool arguments must be an object.");
  const args = rawArguments;
  switch (toolName) {
    case "get_booking":
    case "get_booking_readiness":
    case "get_booking_preparation":
      return { bookingCode: businessCode(args.bookingCode, "BK") };
    case "get_conflict_details":
      assertOnlyKeys(args, WORKSPACE_PLANNER_ARGUMENT_KEYS.get_conflict_details, "Booking Conflict detail arguments");
      return { bookingCode: businessCode(args.bookingCode, "BK") };
    case "get_booking_conflicts": {
      assertOnlyKeys(args, WORKSPACE_PLANNER_ARGUMENT_KEYS.get_booking_conflicts, "Booking Conflict list arguments");
      const range = bookingConflictRange(args);
      return {
        bookingCode: args.bookingCode ? businessCode(args.bookingCode, "BK") : "",
        ...range,
        severity: bookingConflictSeverity(args.severity),
        limit: limitedResultCount(args.limit, 10)
      };
    }
    case "get_operational_risk_summary":
      assertOnlyKeys(args, WORKSPACE_PLANNER_ARGUMENT_KEYS.get_operational_risk_summary, "Booking Conflict risk summary arguments");
      return {
        period: operationalPeriod(args.period),
        severity: bookingConflictSeverity(args.severity),
        limit: limitedResultCount(args.limit, 10)
      };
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
    case "get_top_services":
      return {
        limit:
          limitedResultCount(
            args.limit
          )
      };
    case "search_customers": {
      const query =
        boundedText(
          args.query,
          80
        );

      if (!query) {
        throw new TypeError(
          "A customer search value is required."
        );
      }

      return {
        query,
        limit:
          limitedResultCount(
            args.limit
          )
      };
    }
      case "get_customer_operational_summary": {
      assertOnlyKeys(args, new Set(["customerId", "query", "limit"]), "Customer summary arguments");
      const customerId = positiveInteger(args.customerId);
      const query = boundedText(args.query, 80);
      if (!customerId && !query) throw new TypeError("A customer ID or customer search value is required.");
      return { customerId, query, limit: limitedResultCount(args.limit, 10) };
    }
    case "get_inventory_status": {
      const inventoryId =
        positiveInteger(
          args.inventoryId
        );

      const query =
        boundedText(
          args.query,
          80
        );

      const stockState =
        boundedText(
          args.stockState,
          10
        ).toLowerCase();

      if (
        stockState &&
        stockState !== "low"
      ) {
        throw new TypeError(
          "Unknown inventory stock state."
        );
      }

      return {
        inventoryId,
        query,
        stockState,
        limit:
          limitedResultCount(
            args.limit
          )
      };
    }
      case "get_catalog": {
        const catalogType =
          boundedText(
            args.catalogType,
            12
          ).toLowerCase();

        if (
          ![
            "packages",
            "services"
          ].includes(catalogType)
        ) {
          throw new TypeError(
            "A valid catalog type is required."
          );
        }

        return {
          catalogType,

          query:
            boundedText(
              args.query,
              80
            ),

          limit:
            limitedResultCount(
              args.limit
            )
        };
      }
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
    case "get_revenue_comparison": {
      const period =
        boundedText(
          args.period,
          10
        ).toLowerCase();

      if (
        ![
          "day",
          "week",
          "month"
        ].includes(period)
      ) {
        throw new TypeError(
          "A valid revenue comparison period is required."
        );
      }

      return {
        period
      };
    }
    case "get_collection_source_breakdown":
      return historicalRangeArguments(args);
    case "get_revenue_summary_range":
    case "get_revenue_series":
      return historicalRangeArguments(args, { category: true });
    case "get_booking_series":
      return historicalRangeArguments(args);
    case "get_package_revenue_performance":
      return historicalRangeArguments(args, { limit: true });
    case "get_service_performance": {
      const startDate =
        dateOnly(
          args.startDate,
          {
            required: true
          }
        );

      const endDate =
        dateOnly(
          args.endDate,
          {
            required: true
          }
        );

      assertDateRange(
        startDate,
        endDate
      );

      return {
        startDate,
        endDate,

        limit:
          limitedResultCount(
            args.limit,
            10
          )
      };
    }
    case "search_transactions": {
      const startDate = dateOnly(args.startDate);
      const endDate = dateOnly(args.endDate);
      if (Boolean(startDate) !== Boolean(endDate)) {
        throw new TypeError("Transaction search requires both start and end dates.");
      }
      if (startDate) assertDateRange(startDate, endDate);
      const bookingCode = args.bookingCode ? businessCode(args.bookingCode, "BK") : "";
      const orderCode = args.orderCode ? businessCode(args.orderCode, "SO") : "";
      return {
        bookingCode,
        orderCode,
        customer: boundedText(args.customer, 80),
        reference: boundedText(args.reference, 80),
        startDate,
        endDate,
        paymentMethod: boundedText(args.paymentMethod, 40),
        paymentStage: boundedText(args.paymentStage, 40).toLowerCase(),
        status: boundedText(args.status, 40).toLowerCase(),
        limit: limitedResultCount(args.limit, 15)
      };
    }
    case "get_operational_summary":
    case "get_operational_priorities":
      return {
        period: operationalPeriod(args.period),
        limit: limitedResultCount(args.limit, 10)
      };
    case "get_inventory_issue_summary": {
      assertOnlyKeys(
        args,
        new Set(["issueScope", "period", "limit"]),
        "Inventory issue summary arguments"
      );
      const issueScope = boundedText(args.issueScope || "all", 20).toLowerCase();
      if (!new Set(["all", "damaged_lost", "condition", "availability"]).has(issueScope)) {
        throw new TypeError("A valid inventory issue scope is required.");
      }
      return {
        issueScope,
        period: operationalPeriod(args.period),
        limit: limitedResultCount(args.limit, 15)
      };
    }
    case "get_business_insights": return {};
    default: throw new TypeError("Unknown AI Workspace tool.");
  }
}

function assertOnlyKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) throw new TypeError(`${label} contains an unsupported field.`);
  }
}

function validateWorkspacePlan(
  rawPlan,
  {
    allowedPeriods = [],
    trustedReference = null,
    userMessage = ""
  } = {}
) {
  if (!isPlainObject(rawPlan)) {
    throw new TypeError(
      "Workspace planner output must be an object."
    );
  }

  assertOnlyKeys(
    rawPlan,
    new Set([
      "intent",
      "toolRequests",
      "presentation"
    ]),
    "Workspace plan"
  );

  if (
    ![
      "intent",
      "toolRequests",
      "presentation"
    ].every(key =>
      Object.prototype.hasOwnProperty.call(
        rawPlan,
        key
      )
    )
  ) {
    throw new TypeError(
      "Workspace planner output is missing a required field."
    );
  }

  const serialized = JSON.stringify(rawPlan);

  if (
    /https?:\/\/|javascript:|\/api\/|\b(?:select|insert|update|delete|drop|alter|truncate|exec|execute|powershell|bash|cmd\.exe|shell)\b/i
      .test(serialized)
  ) {
    throw new TypeError(
      "Workspace planner output contains a forbidden instruction."
    );
  }

  const intent = boundedText(
    rawPlan.intent,
    60
  ).toLowerCase();

  if (
    !/^[a-z][a-z0-9_]{0,59}$/.test(intent)
  ) {
    throw new TypeError(
      "Workspace plan intent is invalid."
    );
  }

  if (!Array.isArray(rawPlan.toolRequests)) {
    throw new TypeError(
      "Workspace plan toolRequests must be an array."
    );
  }

  if (
    rawPlan.toolRequests.length >
    MAX_WORKSPACE_PLAN_TOOLS
  ) {
    throw new TypeError(
      "Workspace plans may use at most three tools."
    );
  }

  if (!rawPlan.toolRequests.length && !WORKSPACE_ZERO_TOOL_INTENTS.has(intent)) {
    throw new TypeError(
      "Workspace plans may use zero tools only for greeting, capabilities, trusted operational concepts, unsupported requests, or clarification."
    );
  }

  const trustedPeriods =
    Array.isArray(allowedPeriods)
      ? allowedPeriods
      : [];

  const toolRequests =
    rawPlan.toolRequests.map(request => {
      if (!isPlainObject(request)) {
        throw new TypeError(
          "Workspace tool request must be an object."
        );
      }

      assertOnlyKeys(
        request,
        new Set([
          "name",
          "arguments"
        ]),
        "Workspace tool request"
      );

      const name = boundedText(
        request.name,
        60
      );

      if (
        !WORKSPACE_TOOL_NAMES.has(name) ||
        !WORKSPACE_PLANNER_ARGUMENT_KEYS[name]
      ) {
        throw new TypeError(
          "Unknown or unsupported Workspace planner tool."
        );
      }

      if (
        !isPlainObject(request.arguments)
      ) {
        throw new TypeError(
          "Workspace planner tool arguments must be an object."
        );
      }

      assertOnlyKeys(
        request.arguments,
        WORKSPACE_PLANNER_ARGUMENT_KEYS[name],
        "Workspace planner arguments"
      );

      const validatedArguments =
        validateWorkspaceToolArguments(
          name,
          request.arguments
        );
        /*
        * Planner-generated record identifiers must
        * originate from trusted conversation state
        * or be explicitly present in the user's message.
        *
        * The model must never invent a customer,
        * inventory, Booking, or Sales Order identifier.
        */
        if (
          name ===
            "get_customer_operational_summary" &&
          validatedArguments.customerId
        ) {
          const trustedCustomerId =
            trustedReference?.type === "customer"
              ? Number(trustedReference.id)
              : null;

          if (
            trustedCustomerId !==
            validatedArguments.customerId
          ) {
            throw new TypeError(
              "Workspace planner used an untrusted customer ID."
            );
          }
        }

        if (
          (
            name === "get_inventory_status" ||
            name === "check_rental_availability"
          ) &&
          validatedArguments.inventoryId
        ) {
          const trustedInventoryId =
            trustedReference?.type === "inventory"
              ? Number(trustedReference.id)
              : null;

          if (
            trustedInventoryId !==
            validatedArguments.inventoryId
          ) {
            throw new TypeError(
              "Workspace planner used an untrusted inventory ID."
            );
          }
        }

        if (
          (
            name === "get_booking" ||
            name === "get_booking_readiness" ||
            name === "get_booking_preparation" ||
            name === "get_booking_conflicts" ||
            name === "get_conflict_details" ||
            name ===
              "check_booking_rental_availability"
          ) &&
          validatedArguments.bookingCode
        ) {
          const bookingCode =
            validatedArguments.bookingCode;

          const trustedCode =
            trustedReference?.type === "booking"
              ? String(
                  trustedReference.code ||
                  ""
                ).toUpperCase()
              : "";

          const userIncludedCode =
            String(userMessage || "")
              .toUpperCase()
              .includes(bookingCode);

          if (
            !userIncludedCode &&
            trustedCode !== bookingCode
          ) {
            throw new TypeError(
              "Workspace planner used an untrusted Booking code."
            );
          }
        }

        if (
          name === "get_sales_order" &&
          validatedArguments.orderCode
        ) {
          const orderCode =
            validatedArguments.orderCode;

          const trustedCode =
            trustedReference?.type ===
              "sales_order"
              ? String(
                  trustedReference.code ||
                  ""
                ).toUpperCase()
              : "";

          const userIncludedCode =
            String(userMessage || "")
              .toUpperCase()
              .includes(orderCode);

          if (
            !userIncludedCode &&
            trustedCode !== orderCode
          ) {
            throw new TypeError(
              "Workspace planner used an untrusted Sales Order code."
            );
          }
        }

        if (name === "search_transactions") {
          const userText = String(userMessage || "").toUpperCase();
          const trustedCode = String(trustedReference?.code || "").toUpperCase();
          if (
            validatedArguments.bookingCode &&
            !userText.includes(validatedArguments.bookingCode) &&
            !(trustedReference?.type === "booking" && trustedCode === validatedArguments.bookingCode)
          ) {
            throw new TypeError("Workspace planner used an untrusted Booking code for transaction search.");
          }
          if (
            validatedArguments.orderCode &&
            !userText.includes(validatedArguments.orderCode) &&
            !(trustedReference?.type === "sales_order" && trustedCode === validatedArguments.orderCode)
          ) {
            throw new TypeError("Workspace planner used an untrusted Sales Order code for transaction search.");
          }
        }

        if (
          name === "check_rental_availability" &&
          validatedArguments.startDate &&
          validatedArguments.endDate
        ) {
          const userText = String(userMessage || "");
          const referenceDates = trustedReference?.type === "inventory"
            ? [trustedReference.startDate, trustedReference.endDate].filter(Boolean)
            : [];
          for (const requestedDate of [validatedArguments.startDate, validatedArguments.endDate]) {
            if (!userText.includes(requestedDate) && !referenceDates.includes(requestedDate)) {
              throw new TypeError("Workspace planner used an untrusted rental-availability date.");
            }
          }
        }
      if (
        WORKSPACE_PERIOD_PLANNER_TOOLS.has(name)
      ) {
        if (!trustedPeriods.length) {
          throw new TypeError(
            "Historical Workspace tools require server-approved date periods."
          );
        }

        const approved =
          trustedPeriods.some(period =>
            period.startDate ===
              validatedArguments.startDate &&
            period.endDate ===
              validatedArguments.endDate
          );

        if (!approved) {
          throw new TypeError(
            "Workspace planner used an unapproved date range."
          );
        }
      }


      if (
        name === "search_transactions" &&
        validatedArguments.startDate
      ) {
        const approved = trustedPeriods.some(period =>
          period.startDate === validatedArguments.startDate &&
          period.endDate === validatedArguments.endDate
        );
        if (!approved) {
          throw new TypeError(
            "Workspace planner used an unapproved transaction date range."
          );
        }
      }


      if (
        name === "search_bookings" &&
        (validatedArguments.startDate || validatedArguments.endDate)
      ) {
        if (!validatedArguments.startDate || !validatedArguments.endDate) {
          throw new TypeError("Planner-routed Booking date searches require a complete approved range.");
        }
        const approved = trustedPeriods.some(period =>
          period.startDate === validatedArguments.startDate &&
          period.endDate === validatedArguments.endDate
        );
        if (!approved) {
          throw new TypeError("Workspace planner used an unapproved Booking search date range.");
        }
      }

      if (
        name === "get_booking_conflicts" &&
        (validatedArguments.startDate || validatedArguments.endDate)
      ) {
        const approved = trustedPeriods.some(period =>
          period.startDate === validatedArguments.startDate &&
          period.endDate === validatedArguments.endDate
        );
        if (!approved) {
          throw new TypeError("Workspace planner used an unapproved Booking Conflict date range.");
        }
      }

      return {
        name,
        arguments: validatedArguments
      };
    });

  const presentation = boundedText(
    rawPlan.presentation,
    12
  ).toLowerCase();

  if (
    !WORKSPACE_PLAN_PRESENTATIONS.has(
      presentation
    )
  ) {
    throw new TypeError(
      "Workspace plan presentation is invalid."
    );
  }

  return {
    intent,
    toolRequests,
    presentation
  };
}

function safeNavigationBlock(destination, label = "", reference = null) {
  const trusted = WORKSPACE_NAVIGATION[destination];
  if (!trusted) return null;
  const navigation = { type: "navigation", destination, page: trusted.page, label: boundedText(label, 60) || trusted.label };
  const referenceCode = boundedText(reference?.code, 40).toUpperCase();
  const referenceId = positiveInteger(reference?.id);
  if (
    destination === "bookings" &&
    reference?.type === "booking" &&
    /^BK-[A-Z0-9-]{1,36}$/.test(referenceCode) &&
    referenceId
  ) {
    navigation.evidence = { bookingId: referenceId, bookingCode: referenceCode };
  }
  return navigation;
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
  WORKSPACE_TOOL_NAMES,
  WORKSPACE_NAVIGATION,
  WORKSPACE_CHART_TYPES,
  WORKSPACE_REVENUE_CATEGORIES,
  WORKSPACE_CONFLICT_SEVERITIES,
  WORKSPACE_PLAN_PRESENTATIONS,
  MAX_WORKSPACE_PLAN_TOOLS,
  WORKSPACE_ZERO_TOOL_INTENTS,

  WORKSPACE_PERIOD_PLANNER_TOOLS,
  WORKSPACE_PLANNER_ARGUMENT_KEYS,

  isPlainObject,
  boundedText,
  validateWorkspaceToolArguments,
  validateWorkspacePlan,
  safeNavigationBlock,
  validateChartBlock,
  sanitizeWorkspaceAnswer
};
