const test = require("node:test");
const assert = require("node:assert/strict");

const {
  calculateRangeRentalAvailability
} = require("../src/services/booking/booking-availability");
const {
  getCustomerOperationalSummary,
  checkRentalAvailability,
  getServicePerformance,
  getTopServices,
  searchTransactions,
  operationalDateRange,
  getInventoryIssueSummary,
  getOperationalSummary,
  getOperationalPriorities
} = require("../src/services/ai/workspace/workspace-tools");
const {
  WORKSPACE_TOOL_NAMES,
  validateWorkspaceToolArguments,
  validateWorkspacePlan,
  validateChartBlock
} = require("../src/services/ai/workspace/workspace-validation");
const {
  safeSessionContext,
  chooseWorkspaceTool,
  blocksFromToolResult,
  createWorkspaceService,
  WORKSPACE_PLANNER_POLICY,
  WORKSPACE_SYSTEM_POLICY
} = require("../src/services/ai/workspace/workspace-service");

function trustedCustomPackage() {
  return JSON.stringify({
    _trusted_transaction_identity: {
      booking_origin: "custom_package_builder",
      display_title: "Custom Package"
    }
  });
}

function customerQuery({ matches = [], bookings = [], salesOrders = [] } = {}) {
  return async sql => {
    assert.doesNotMatch(sql, /password|hash|reset_token|session|api_key|secret/i);
    if (/FROM users u/.test(sql)) return matches;
    if (/FROM bookings b/.test(sql)) return bookings;
    if (/FROM sales_orders so/.test(sql)) return salesOrders;
    throw new Error(`Unexpected Customer 360 query: ${sql.slice(0, 80)}`);
  };
}

test("Customer 360 resolves one exact customer and returns bounded operational history", async () => {
  const result = await getCustomerOperationalSummary({
    customerId: null,
    query: "Juan Dela Cruz",
    limit: 10
  }, customerQuery({
    matches: [
      { id: 1, full_name: "Juan Dela Cruz", phone: "09170000001", booking_count: 2, sales_order_count: 2 },
      { id: 2, full_name: "Juan Dela Cruz Jr", phone: "09170000002", booking_count: 0, sales_order_count: 0 }
    ],
    bookings: [
      {
        id: 11, booking_code: "BK-11", package_id: 3, package_name: "Birthday Package",
        event_date: "2026-08-20", event_end_date: "2026-08-20", event_type: "Birthday",
        amount: 1000, amount_paid: 600, balance: 400, payment_status: "partial", status: "confirmed",
        release_status: "pending", return_status: "pending", is_upcoming: 1, overdue_return: 0
      },
      {
        id: 12, booking_code: "BK-12", event_date: "2026-07-01", event_end_date: "2026-07-01",
        event_type: "Wedding", customer_selections: trustedCustomPackage(), checkout_group_id: 50,
        linked_booking_id: 12, linked_sales_order_id: 22, amount: 500, amount_paid: 500, balance: 0,
        payment_status: "paid", status: "confirmed", release_status: "released", return_status: "pending",
        is_upcoming: 0, overdue_return: 1
      }
    ],
    salesOrders: [
      {
        id: 21, order_code: "SO-21", total_amount: 300, amount_paid: 100,
        payment_status: "partial", fulfillment_method: "pickup", status: "confirmed",
        fulfillment_date: "2026-08-19", is_upcoming: 1
      },
      {
        id: 22, order_code: "SO-22", total_amount: 200, amount_paid: 200,
        payment_status: "paid", fulfillment_method: "delivery", status: "confirmed",
        fulfillment_date: "2026-07-01", checkout_group_id: 50, linked_booking_id: 12,
        linked_sales_order_id: 22, linked_booking_customer_selections: trustedCustomPackage(), is_upcoming: 0
      }
    ]
  }));

  assert.deepEqual(result.reference, { type: "customer", id: 1 });
  assert.equal(result.rows[0].total_valid_bookings, 2);
  assert.equal(result.rows[0].upcoming_bookings, 1);
  assert.equal(result.rows[0].outstanding_booking_balance, 400);
  assert.equal(result.rows[0].valid_sales_orders, 2);
  assert.equal(result.rows[0].outstanding_sales_order_balance, 200);
  assert.equal(result.rows[0].nearest_upcoming_activity, "Sales Order SO-21 on 2026-08-19");
  assert.equal(result.rows[0].has_overdue_return, true);
  assert.equal(result.sections[0].rows[0].total, 1000);
  assert.equal(result.sections[0].rows[0].amount_collected, 600);
  assert.equal(result.sections[0].rows[0].remaining_balance, 400);
  assert.equal(result.sections[0].rows[0].payment_stage, "Partial Payment");
  assert.equal(result.sections[1].rows[0].total, 300);
  assert.equal(result.sections[1].rows[0].amount_collected, 100);
  assert.equal(result.sections[1].rows[0].remaining_balance, 200);
  assert.deepEqual(result.sections[0].rows.map(row => row.source_category), ["Packages", "Combined Checkouts"]);
  assert.deepEqual(result.sections[1].rows.map(row => row.source_category), ["Shop Items", "Combined Checkouts"]);
  assert.doesNotMatch(JSON.stringify(result), /password_hash|reset_token|session_id|api_key|secret/i);

  const blocks = blocksFromToolResult(result);
  assert.deepEqual(blocks.map(block => block.type), ["card", "table", "table", "navigation", "navigation", "navigation"]);
  assert.deepEqual(blocks.filter(block => block.type === "navigation").map(block => block.destination), ["customers", "bookings", "transactions"]);
});

test("Customer 360 refuses ambiguous identity instead of guessing", async () => {
  const result = await getCustomerOperationalSummary({ customerId: null, query: "Dela", limit: 10 }, customerQuery({
    matches: [
      { id: 1, full_name: "Juan Dela Cruz", phone: "09170000001" },
      { id: 2, full_name: "Maria Dela Cruz", phone: "09170000002" }
    ]
  }));

  assert.equal(result.disambiguation, true);
  assert.equal(result.rows.length, 2);
  assert.equal(result.reference, null);
  assert.match(result.message, /Multiple verified customer records matched/);
  assert.deepEqual(result.columns, ["customer_id", "full_name", "contact_hint", "booking_count", "sales_order_count", "latest_event_date"]);
  assert.ok(result.rows.every(row => /•+\d{4}$/.test(row.contact_hint)));
  assert.ok(result.rows.every(row => !Object.hasOwn(row, "phone")));
});

test("Customer 360 returns a verified zero-activity summary for a customer with no records", async () => {
  const result = await getCustomerOperationalSummary({ customerId: 9, query: "", limit: 10 }, customerQuery({
    matches: [{ id: 9, full_name: "No Activity Customer", phone: "09170000009" }]
  }));

  assert.deepEqual(result.reference, { type: "customer", id: 9 });
  assert.equal(result.rows[0].total_valid_bookings, 0);
  assert.equal(result.rows[0].valid_sales_orders, 0);
  assert.equal(result.rows[0].outstanding_booking_balance, 0);
  assert.equal(result.rows[0].outstanding_sales_order_balance, 0);
  assert.equal(result.rows[0].nearest_upcoming_activity, "None recorded");
  assert.deepEqual(result.sections.map(section => section.rows), [[], []]);
});

test("Customer follow-ups retain only the safe reference and remain planner-routed", () => {
  const context = safeSessionContext({
    aiWorkspace: {
      messages: [],
      reference: { type: "customer", id: 7, full_name: "Must not persist", phone: "09170000007" }
    }
  });

  assert.deepEqual(context.reference, { type: "customer", id: 7 });
  for (const question of ["What bookings does he have?", "Does he still owe anything?", "What is his next event?"]) {
    assert.equal(chooseWorkspaceTool(question, context), null);
  }
  assert.equal(chooseWorkspaceTool("Give me a summary of Juan Dela Cruz."), null);
});

function availabilityLoader({ stock, reservations = [] }) {
  return async (_connection, _ids, startDate, endDate) => calculateRangeRentalAvailability({
    stockRows: [stock],
    reservationRows: reservations,
    startDate,
    endDate
  });
}

test("detailed rental availability reports a fully available item", async () => {
  const result = await checkRentalAvailability({
    inventoryId: 1, query: "", startDate: "2026-08-21", endDate: "2026-08-21", quantity: 10
  }, {
    loadAvailability: availabilityLoader({
      stock: { id: 1, item_name: "White Chair", item_type: "for_rent", quantity: 20, damaged_quantity: 0, lost_quantity: 0 }
    })
  });

  assert.equal(result.rows[0].physical_quantity, 20);
  assert.equal(result.rows[0].usable_physical_quantity, 20);
  assert.equal(result.rows[0].reserved_quantity, 0);
  assert.equal(result.rows[0].available_quantity, 20);
  assert.equal(result.rows[0].is_available, true);
  assert.deepEqual(result.sections, []);
});

test("rental conflict explanation reconciles damaged, lost, reserved, and available quantities", async () => {
  const result = await checkRentalAvailability({
    inventoryId: 1, query: "", startDate: "2026-08-21", endDate: "2026-08-21", quantity: 50
  }, {
    loadAvailability: availabilityLoader({
      stock: { id: 1, item_name: "White Chair", item_type: "for_rent", quantity: 90, damaged_quantity: 5, lost_quantity: 5 },
      reservations: [
        { inventory_id: 1, booking_id: 31, booking_code: "BK-31", booking_status: "confirmed", qty: 40, event_date: "2026-08-20", event_end_date: "2026-08-21", customer_name: "Private One", phone: "secret" },
        { inventory_id: 1, booking_id: 32, booking_code: "BK-32", booking_status: "pending", qty: 30, event_date: "2026-08-21", event_end_date: "2026-08-22", customer_name: "Private Two", phone: "secret" }
      ]
    })
  });

  const row = result.rows[0];
  assert.equal(row.physical_quantity, 90);
  assert.equal(row.damaged_quantity, 5);
  assert.equal(row.lost_quantity, 5);
  assert.equal(row.usable_physical_quantity, 80);
  assert.equal(row.reserved_quantity, 70);
  assert.equal(row.available_quantity, 10);
  assert.equal(row.requested_quantity, 50);
  assert.equal(row.is_available, false);
  assert.equal(row.physical_quantity - row.damaged_quantity - row.lost_quantity, row.usable_physical_quantity);
  assert.equal(row.usable_physical_quantity - row.reserved_quantity, row.available_quantity);
  assert.equal(result.sections[0].rows.reduce((total, conflict) => total + conflict.reserved_quantity, 0), row.reserved_quantity);
  assert.deepEqual(result.sections[0].rows.map(conflict => conflict.booking_code), ["BK-31", "BK-32"]);
  assert.doesNotMatch(JSON.stringify(result.sections), /Private One|Private Two|phone|customer_name|secret/);
});

test("rental conflicts use inclusive multi-day overlap and the production limiting day", () => {
  const result = calculateRangeRentalAvailability({
    stockRows: [{ id: 1, item_name: "White Chair", item_type: "for_rent", quantity: 80 }],
    reservationRows: [
      { inventory_id: 1, booking_id: 41, booking_code: "BK-41", status: "confirmed", qty: 30, event_date: "2026-08-20", event_end_date: "2026-08-21" },
      { inventory_id: 1, booking_id: 42, booking_code: "BK-42", status: "confirmed", qty: 40, event_date: "2026-08-22", event_end_date: "2026-08-23" }
    ],
    startDate: "2026-08-21",
    endDate: "2026-08-22"
  }).get(1);

  assert.equal(result.reserved_quantity, 40);
  assert.equal(result.peak_reserved_date, "2026-08-22");
  assert.deepEqual(result.conflicting_reservations.map(conflict => conflict.booking_code), ["BK-42"]);

  const boundary = calculateRangeRentalAvailability({
    stockRows: [{ id: 1, item_name: "White Chair", item_type: "for_rent", quantity: 80 }],
    reservationRows: [{ inventory_id: 1, booking_id: 41, booking_code: "BK-41", status: "confirmed", qty: 30, event_date: "2026-08-20", event_end_date: "2026-08-21" }],
    startDate: "2026-08-21",
    endDate: "2026-08-21"
  }).get(1);
  assert.equal(boundary.reserved_quantity, 30);
});

test("new operational tools are allowlisted and malformed arguments remain rejected", () => {
  assert.ok(WORKSPACE_TOOL_NAMES.has("get_customer_operational_summary"));
  assert.ok(WORKSPACE_TOOL_NAMES.has("check_rental_availability"));
  assert.throws(() => validateWorkspaceToolArguments("get_customer_operational_summary", {}), /customer ID or customer search/i);
  assert.throws(() => validateWorkspaceToolArguments("get_customer_operational_summary", { customerId: 1, fields: ["password_hash"] }), /unsupported field/i);
  assert.throws(() => validateWorkspaceToolArguments("check_rental_availability", { startDate: "2026-08-21", quantity: 1 }), /inventory ID or rental item/i);
  assert.throws(() => validateWorkspaceToolArguments("check_rental_availability", { inventoryId: 1, startDate: "2026-08-22", endDate: "2026-08-21", quantity: 1 }), /end date/i);
  assert.deepEqual(
    validateWorkspaceToolArguments("get_inventory_issue_summary", { issueScope: "damaged_lost", period: "month", limit: 10 }),
    { issueScope: "damaged_lost", period: "month", limit: 10 }
  );
  assert.throws(
    () => validateWorkspaceToolArguments("get_inventory_issue_summary", { issueScope: "anything" }),
    /valid inventory issue scope/i
  );
  assert.throws(
    () => validateWorkspaceToolArguments("get_inventory_issue_summary", { issueScope: "availability", sql: "SELECT 1" }),
    /unsupported field/i
  );
  assert.throws(() => validateWorkspaceToolArguments("unknown_operational_tool", {}), /Unknown AI Workspace tool/);
});

test("Service performance uses trusted Booking demand, approved periods, and finite server charts", async () => {
  const args = { startDate: "2026-01-01", endDate: "2026-08-20", limit: 10 };
  const query = async (sql, params) => {
    assert.match(sql, /booking_service_selections/);
    assert.match(sql, /NOT IN \([\s\S]*'awaiting_payment'[\s\S]*'cancelled'[\s\S]*'canceled'/);
    assert.match(sql, /DATE\(b\.event_date\) BETWEEN \? AND \?/);
    assert.deepEqual(params.slice(-3), [args.startDate, args.endDate, args.limit]);
    return [
      { service_id: 1, service_name: "Photo Booth", category: "Entertainment", booking_count: "5", total_quantity: "7", attributed_booked_value: "99999" },
      { service_id: 2, service_name: "Host", category: "Program", booking_count: "3", total_quantity: "3", attributed_booked_value: "50000" }
    ];
  };
  const result = await getServicePerformance(args, query);
  assert.deepEqual(result.rows, [
    { service_name: "Photo Booth", category: "Entertainment", booking_count: 5, total_quantity: 7 },
    { service_name: "Host", category: "Program", booking_count: 3, total_quantity: 3 }
  ]);
  assert.deepEqual(result.chart.datasets.map(dataset => dataset.values), [[5, 3], [7, 3]]);
  assert.doesNotMatch(JSON.stringify(result), /revenue|attributed_booked_value/i);
  assert.match(WORKSPACE_SYSTEM_POLICY, /do not prove per-service collected revenue/i);

  const plan = validateWorkspacePlan({
    intent: "service_demand",
    toolRequests: [{ name: "get_service_performance", arguments: args }],
    presentation: "chart"
  }, { allowedPeriods: [args] });
  assert.equal(plan.toolRequests[0].name, "get_service_performance");
  assert.throws(() => validateWorkspacePlan({
    intent: "service_demand",
    toolRequests: [{ name: "get_service_performance", arguments: { ...args, startDate: "2025-01-01" } }],
    presentation: "chart"
  }, { allowedPeriods: [args] }), /unapproved date range/i);

  const allTime = await getTopServices({ limit: 5 }, async (sql, params) => {
    assert.doesNotMatch(sql, /DATE\(b\.event_date\) BETWEEN/);
    assert.equal(params.at(-1), 5);
    return [{ service_id: 1, service_name: "Photo Booth", category: "Entertainment", booking_count: 5, total_quantity: 7 }];
  });
  assert.equal(allTime.rows[0].booking_count, 5);
  assert.deepEqual(allTime.chart.datasets.map(dataset => dataset.values), [[5], [7]]);
});

test("Service charts use one bounded 24-row source when the tool returns 25 rows", async () => {
  const serviceRows = Array.from({ length: 25 }, (_, index) => ({
    service_id: index + 1,
    service_name: `Service ${index + 1}`,
    category: "Service",
    booking_count: index + 1,
    total_quantity: index + 2
  }));
  const query = async () => serviceRows;
  const ranged = await getServicePerformance({
    startDate: "2026-01-01", endDate: "2026-12-31", limit: 25
  }, query);
  const top = await getTopServices({ limit: 25 }, query);

  for (const result of [ranged, top]) {
    assert.equal(result.chart.labels.length, 24);
    assert.ok(result.chart.datasets.every(dataset => dataset.values.length === 24));
    assert.ok(validateChartBlock(result.chart));
  }
});

test("Service chart follow-ups are selected by the planner using bounded lastAnalysis context", async () => {
  const calls = [];
  const service = createWorkspaceService({
    workspaceModel: "workspace-test-model",
    extractJsonObjectFromText: text => text,
    executeTool: async (name, args) => {
      calls.push({ name, args });
      return {
        tool: name,
        rows: [{ service_name: "Photo Booth", booking_count: 5, total_quantity: 7 }],
        columns: ["service_name", "booking_count", "total_quantity"],
        chart: { type: "chart", chartType: "bar", valueFormat: "count", title: "Service demand", labels: ["Photo Booth"], datasets: [{ label: "Bookings", values: [5] }] }
      };
    },
    callOpenAI: async (input, options) => {
      if (options.instructions !== WORKSPACE_PLANNER_POLICY) return '{"answer":"Verified Service demand is shown."}';
      const payload = JSON.parse(input);
      const period = payload.trustedPeriods[0];
      assert.ok(payload.lastAnalysis || /services/i.test(payload.question));
      return JSON.stringify({
        intent: "service_demand",
        toolRequests: [{ name: "get_service_performance", arguments: { startDate: period.startDate, endDate: period.endDate, limit: 10 } }],
        presentation: /chart/i.test(payload.question) ? "chart" : "auto"
      });
    }
  });
  const first = await service.answerWorkspaceQuestion({ message: "Which services were booked most this year?", session: {}, actor: {} });
  const followUp = await service.answerWorkspaceQuestion({ message: "Make that a chart.", session: { aiWorkspace: first.context }, actor: {} });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.name === "get_service_performance"));
  assert.ok(followUp.response.blocks.some(block => block.type === "chart"));
});

test("trusted transaction search reuses the collection ledger and exposes only approved operational fields", async () => {
  const args = {
    bookingCode: "BK-2026-0042", orderCode: "", customer: "Juan", reference: "OR-42",
    startDate: "2026-08-01", endDate: "2026-08-20", paymentMethod: "GCash",
    paymentStage: "partial_payment", status: "partial", limit: 15
  };
  const result = await searchTransactions(args, async (sql, params) => {
    assert.match(sql, /FROM \([\s\S]*trusted_transaction_search/);
    assert.match(sql, /sales_order_fallback/);
    assert.match(sql, /payment_reference/);
    assert.deepEqual(params.slice(0, 2), ["2026-07-31 16:00:00", "2026-08-20 16:00:00"]);
    return [{
      payment_reference: "OR-42", booking_code: "BK-2026-0042", order_code: null,
      customer_name: "Juan Dela Cruz", collected_at: "2026-08-10 04:00:00",
      collected_amount: "600", balance_after: "400", payment_method: "GCash",
      payment_stage: "partial_payment", status: "partial", payment_status: "partial"
    }];
  });
  assert.equal(result.rows[0].collected_amount, 600);
  assert.equal(result.rows[0].balance_after, 400);
  assert.deepEqual(result.columns, [
    "payment_reference", "booking_code", "order_code", "customer_name", "collected_at",
    "collected_amount", "balance_after", "payment_method", "payment_stage", "payment_status"
  ]);
  assert.doesNotMatch(JSON.stringify(result), /gateway|payload|token|secret|credential/i);
  assert.doesNotMatch(JSON.stringify(result), /TX-/);

  const trustedPeriod = { startDate: args.startDate, endDate: args.endDate };
  assert.equal(validateWorkspacePlan({
    intent: "transaction_search",
    toolRequests: [{ name: "search_transactions", arguments: args }],
    presentation: "table"
  }, { allowedPeriods: [trustedPeriod], userMessage: "Show payments for BK-2026-0042" }).toolRequests.length, 1);
  assert.throws(() => validateWorkspacePlan({
    intent: "transaction_search",
    toolRequests: [{ name: "search_transactions", arguments: { ...args, startDate: "2026-07-01" } }],
    presentation: "table"
  }, { allowedPeriods: [trustedPeriod], userMessage: "Show payments for BK-2026-0042" }), /unapproved transaction date range/i);
});

test("operational ranges use PartyShop business dates for today, week, and month", () => {
  const now = new Date("2026-08-20T04:00:00Z");
  assert.deepEqual(operationalDateRange("today", now), {
    label: "Today", startDate: "2026-08-20", endDate: "2026-08-20"
  });
  assert.deepEqual(operationalDateRange("week", now), {
    label: "This week", startDate: "2026-08-17", endDate: "2026-08-23"
  });
  assert.deepEqual(operationalDateRange("month", now), {
    label: "This month", startDate: "2026-08-01", endDate: "2026-08-31"
  });
});

function operationalResult(tool, rows, columns, navigation) {
  return { tool, rows, columns, navigation };
}

test("unified operational summary returns all bounded verified sections from existing loaders", async () => {
  const calls = [];
  const dependencies = {
    now: new Date("2026-08-20T04:00:00Z"),
    getUpcomingBookings: async args => { calls.push(["upcoming", args]); return operationalResult("get_upcoming_bookings", [{ booking_code: "BK-1" }], ["booking_code"], "bookings"); },
    getBookingsNeedingAttention: async args => { calls.push(["attention", args]); return operationalResult("get_bookings_needing_attention", [{ booking_code: "BK-2" }], ["booking_code"], "bookings"); },
    getOutstandingBookingBalances: async args => { calls.push(["balances", args]); return operationalResult("get_outstanding_booking_balances", [{ booking_code: "BK-2", remaining_balance: 500 }], ["booking_code", "remaining_balance"], "transactions"); },
    getOverdueRentalReturns: async args => { calls.push(["overdue", args]); return operationalResult("get_overdue_rental_returns", [{ booking_code: "BK-3" }], ["booking_code"], "bookings"); },
    getSalesOrdersNeedingReview: async args => { calls.push(["sales", args]); return operationalResult("sales", [{ order_code: "SO-1" }], ["order_code"], "sales_orders"); },
    getInventoryIssueSummary: async args => { calls.push(["inventory", args]); return operationalResult("inventory", [{ item_name: "Chair", available_quantity: 0 }], ["item_name", "available_quantity"], "inventory"); }
  };
  const result = await getOperationalSummary({ period: "week", limit: 5 }, dependencies);
  assert.equal(result.sections.length, 6);
  assert.deepEqual(result.rows[0], {
    period: "This week", start_date: "2026-08-17", end_date: "2026-08-23",
    upcoming_bookings: 1, bookings_needing_attention: 1, outstanding_balances: 1,
    overdue_returns: 1, sales_orders_needing_review: 1, inventory_issues: 1
  });
  assert.deepEqual(calls[0][1], { limit: 5, startDate: "2026-08-17", endDate: "2026-08-23" });
  assert.deepEqual(calls.find(call => call[0] === "balances")[1], { limit: 5 });
  assert.deepEqual(calls.find(call => call[0] === "inventory")[1], {
    limit: 5, issueScope: "all", period: "week", startDate: "2026-08-17", endDate: "2026-08-23"
  });
  assert.deepEqual(result.sections.map(section => section.scope), [
    "requested_period", "requested_period", "current_unresolved_snapshot",
    "current_unresolved_snapshot", "requested_period", "current_unresolved_snapshot"
  ]);
  assert.match(result.sections[0].title, /This week/);
  assert.deepEqual(
    { start_date: result.sections[0].start_date, end_date: result.sections[0].end_date },
    { start_date: "2026-08-17", end_date: "2026-08-23" }
  );
  assert.equal(result.sections[2].title, "Current Outstanding Balances");
  assert.equal(result.sections[2].as_of_date, "2026-08-20");
});

test("operational summaries preserve period activity and current snapshot scopes for today, week, and month", async () => {
  const empty = (tool, navigation) => async () => operationalResult(tool, [], [], navigation);
  const dependencies = {
    now: new Date("2026-08-20T04:00:00Z"),
    getUpcomingBookings: empty("upcoming", "bookings"),
    getBookingsNeedingAttention: empty("attention", "bookings"),
    getOutstandingBookingBalances: empty("balances", "transactions"),
    getOverdueRentalReturns: empty("overdue", "bookings"),
    getSalesOrdersNeedingReview: empty("sales", "sales_orders"),
    getInventoryIssueSummary: empty("inventory", "inventory")
  };

  for (const period of ["today", "week", "month"]) {
    const result = await getOperationalSummary({ period, limit: 5 }, dependencies);
    assert.equal(result.sections.filter(section => section.scope === "requested_period").length, 3);
    assert.equal(result.sections.filter(section => section.scope === "current_unresolved_snapshot").length, 3);
    assert.ok(result.sections.filter(section => section.scope === "requested_period").every(section => section.start_date && section.end_date));
    assert.ok(result.sections.filter(section => section.scope === "current_unresolved_snapshot").every(section => section.as_of_date === "2026-08-20"));
  }
});

test("operational priorities are deterministic, evidence-based, bounded, and safely navigable", async () => {
  const summary = {
    rows: [{ start_date: "2026-08-20" }],
    sections: [
      { title: "Overdue Rental Returns", rows: [{ booking_code: "BK-3", return_status: "pending", release_status: "released", rental_return_date: "2026-08-19" }] },
      { title: "Outstanding Balances", rows: [{ booking_code: "BK-2", total: 1000, amount_collected: 600, remaining_balance: 400, event_date: "2026-08-20" }] },
      { title: "Bookings Needing Attention", rows: [{ booking_code: "BK-4", status: "pending", payment_status: "unpaid", event_date: "2026-08-22" }] },
      { title: "Sales Orders Needing Review", rows: [{ order_code: "SO-1", status: "processing", payment_status: "partial", pickup_date: "2026-08-21" }] },
      { title: "Inventory / Availability Issues", rows: [{ item_name: "White Chair", issue: "2 damaged; 0 available", available_quantity: 0, lost_quantity: 0 }] }
    ]
  };
  const result = await getOperationalPriorities({ period: "today", limit: 5 }, {
    summary, now: new Date("2026-08-20T04:00:00Z")
  });
  assert.equal(result.rows.length, 5);
  assert.equal(result.rows[0].severity, "critical");
  assert.ok(result.rows.every(row => ["critical", "high", "medium", "low"].includes(row.severity)));
  assert.ok(result.rows.every(row => row.type && row.reference && row.verified_reason && row.relevant_date && row.review_destination && row.expected_impact));
  const balancePriority = result.rows.find(row => row.reference === "BK-2");
  assert.equal(balancePriority.verified_reason, "This Booking has a verified outstanding balance.");
  assert.deepEqual(
    {
      total_amount: balancePriority.total_amount,
      amount_collected: balancePriority.amount_collected,
      remaining_balance: balancePriority.remaining_balance
    },
    { total_amount: 1000, amount_collected: 600, remaining_balance: 400 }
  );
  assert.doesNotMatch(balancePriority.verified_reason, /\d/);
  const priorityTable = blocksFromToolResult(result).find(block => block.type === "table");
  const balanceDisplay = priorityTable.rows.find(row => row.reference === "BK-2");
  assert.equal(balanceDisplay.total_amount, "₱1,000.00");
  assert.equal(balanceDisplay.amount_collected, "₱600.00");
  assert.equal(balanceDisplay.remaining_balance, "₱400.00");
  assert.doesNotMatch(JSON.stringify(result), /forgot|guaranteed|percent|%/i);
  assert.deepEqual(new Set(result.navigations), new Set(["bookings", "transactions", "sales_orders", "inventory"]));
});

test("AI explanation cannot rewrite deterministic operational priority severity", async () => {
  const service = createWorkspaceService({
    workspaceModel: "workspace-test-model",
    extractJsonObjectFromText: text => text,
    executeTool: async () => ({
      tool: "get_operational_priorities",
      rows: [{
        severity: "critical",
        type: "overdue_rental_return",
        reference: "BK-3",
        verified_reason: "Rental return is overdue.",
        relevant_date: "2026-08-19",
        review_destination: "bookings",
        expected_impact: "Inventory can remain unavailable until reviewed."
      }],
      columns: ["severity", "type", "reference", "verified_reason", "relevant_date", "review_destination", "expected_impact"],
      navigation: "bookings",
      sources: ["Bookings", "Rental Assets"],
      freshness: "live",
      data_as_of: "2026-08-20T12:00:00+08:00"
    }),
    callOpenAI: async (_input, options) => options.instructions === WORKSPACE_PLANNER_POLICY
      ? JSON.stringify({
          intent: "operational_priorities",
          toolRequests: [{ name: "get_operational_priorities", arguments: { period: "today", limit: 5 } }],
          presentation: "auto"
        })
      : '{"answer":"This looks like a low-priority issue."}'
  });
  const result = await service.answerWorkspaceQuestion({
    message: "What should staff work on first?", session: {}, actor: {}
  });
  assert.match(result.response.answer, /low-priority/);
  const card = result.response.blocks.find(block => block.type === "card");
  assert.equal(card.fields.find(field => field.label === "Severity").value, "critical");
});

function inventoryIssueDependencies(stockRows, reservationRows, now = new Date("2026-08-20T04:00:00Z")) {
  return {
    now,
    query: async sql => {
      assert.match(sql, /FROM inventory i/);
      assert.doesNotMatch(sql, /SUM\s*\(|FROM booking_items/i);
      return stockRows;
    },
    loadAvailability: async (_connection, inventoryIds, startDate, endDate) =>
      calculateRangeRentalAvailability({
        stockRows: stockRows
          .filter(row => inventoryIds.includes(row.id))
          .map(row => ({ ...row, quantity: row.physical_quantity })),
        reservationRows,
        startDate,
        endDate
      })
  };
}

test("inventory availability uses the canonical peak instead of summing non-overlapping reservations", async () => {
  const stock = [{
    id: 1, item_name: "Test Chair", category: "Chair", item_type: "for_rent", status: "available",
    physical_quantity: 200, damaged_quantity: 0, lost_quantity: 0, usable_quantity: 200,
    low_stock_threshold: 160
  }];
  const reservations = [
    [48, "2026-08-22", "2026-08-22"],
    [48, "2026-08-25", "2026-08-25"],
    [50, "2026-08-26", "2026-08-26"],
    [48, "2026-08-27", "2026-08-28"],
    [48, "2026-08-31", "2026-08-31"]
  ].map(([qty, event_date, event_end_date], index) => ({
    inventory_id: 1, booking_id: index + 1, booking_code: `BK-TEST-${index + 1}`,
    booking_status: "confirmed", qty, event_date, event_end_date
  }));
  const result = await getInventoryIssueSummary(
    { issueScope: "availability", period: "month", limit: 10 },
    inventoryIssueDependencies(stock, reservations)
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].reserved_quantity, 50);
  assert.equal(result.rows[0].peak_reserved_date, "2026-08-26");
  assert.equal(result.rows[0].available_quantity, 150);
  assert.equal(result.rows[0].shortage_quantity, 0);
  assert.notEqual(result.rows[0].reserved_quantity, 242);
  assert.ok(validateChartBlock(result.chart));
});

test("inventory availability combines only genuinely overlapping reservations and detects a shortage", async () => {
  const stock = [{
    id: 2, item_name: "Overlap Chair", category: "Chair", item_type: "for_rent", status: "available",
    physical_quantity: 80, damaged_quantity: 0, lost_quantity: 0, usable_quantity: 80,
    low_stock_threshold: 10
  }];
  const reservations = [
    { inventory_id: 2, booking_id: 1, booking_code: "BK-A", booking_status: "confirmed", qty: 50, event_date: "2026-08-20", event_end_date: "2026-08-21" },
    { inventory_id: 2, booking_id: 2, booking_code: "BK-B", booking_status: "confirmed", qty: 40, event_date: "2026-08-21", event_end_date: "2026-08-22" }
  ];
  const result = await getInventoryIssueSummary(
    { issueScope: "availability", period: "week", limit: 10 },
    inventoryIssueDependencies(stock, reservations)
  );
  assert.equal(result.rows[0].reserved_quantity, 90);
  assert.equal(result.rows[0].peak_reserved_date, "2026-08-21");
  assert.equal(result.rows[0].available_quantity, 0);
  assert.equal(result.rows[0].shortage_quantity, 10);
});

test("damaged_lost scope excludes clean inventory and never charts unrelated conditions", async () => {
  const stock = [
    { id: 1, item_name: "Clean Chair", item_type: "for_rent", status: "low", physical_quantity: 200, usable_quantity: 200, damaged_quantity: 0, lost_quantity: 0, low_stock_threshold: 10 },
    { id: 2, item_name: "Damaged Table", item_type: "for_rent", status: "available", physical_quantity: 20, usable_quantity: 18, damaged_quantity: 2, lost_quantity: 0, low_stock_threshold: 5 },
    { id: 3, item_name: "Lost Linen", item_type: "for_rent", status: "available", physical_quantity: 20, usable_quantity: 19, damaged_quantity: 0, lost_quantity: 1, low_stock_threshold: 5 }
  ];
  const result = await getInventoryIssueSummary(
    { issueScope: "damaged_lost", period: "today", limit: 10 },
    inventoryIssueDependencies(stock, [])
  );
  assert.deepEqual(result.rows.map(row => row.item_name), ["Lost Linen", "Damaged Table"]);
  assert.ok(result.rows.every(row => row.damaged_quantity > 0 || row.lost_quantity > 0));
  assert.ok(validateChartBlock(result.chart));

  const empty = await getInventoryIssueSummary(
    { issueScope: "damaged_lost", period: "today", limit: 10 },
    inventoryIssueDependencies([stock[0]], [])
  );
  assert.deepEqual(empty.rows, []);
  assert.equal(Object.hasOwn(empty, "chart"), false);
  assert.match(empty.message, /No damaged or lost inventory/i);
});

test("Operational Summary and Priorities preserve canonical date-aware inventory severity", async () => {
  const stock = [{
    id: 1, item_name: "Period Chair", item_type: "for_rent", status: "available",
    physical_quantity: 80, usable_quantity: 80, damaged_quantity: 0, lost_quantity: 0,
    low_stock_threshold: 40
  }];
  const empty = (tool, navigation) => async () => operationalResult(tool, [], [], navigation);
  const buildDependencies = reservations => ({
    now: new Date("2026-08-20T04:00:00Z"),
    getUpcomingBookings: empty("upcoming", "bookings"),
    getBookingsNeedingAttention: empty("attention", "bookings"),
    getOutstandingBookingBalances: empty("balances", "transactions"),
    getOverdueRentalReturns: empty("overdue", "bookings"),
    getSalesOrdersNeedingReview: empty("sales", "sales_orders"),
    getInventoryIssueSummary: args => getInventoryIssueSummary(args, inventoryIssueDependencies(stock, reservations))
  });
  const nonOverlapping = [
    { inventory_id: 1, booking_id: 1, booking_code: "BK-A", qty: 48, event_date: "2026-08-20", event_end_date: "2026-08-20" },
    { inventory_id: 1, booking_id: 2, booking_code: "BK-B", qty: 48, event_date: "2026-08-21", event_end_date: "2026-08-21" }
  ];
  const falseSummary = await getOperationalSummary({ period: "week", limit: 10 }, buildDependencies(nonOverlapping));
  const availabilitySection = falseSummary.sections.find(section => section.key === "period_rental_availability");
  assert.equal(availabilitySection.rows[0].reserved_quantity, 48);
  assert.equal(availabilitySection.rows[0].available_quantity, 32);
  const falsePriority = await getOperationalPriorities(
    { period: "week", limit: 10 },
    { summary: falseSummary, now: new Date("2026-08-20T04:00:00Z") }
  );
  assert.equal(falsePriority.rows.find(row => row.reference === "Period Chair").severity, "medium");

  const overlap = [
    { inventory_id: 1, booking_id: 1, booking_code: "BK-A", qty: 50, event_date: "2026-08-20", event_end_date: "2026-08-21" },
    { inventory_id: 1, booking_id: 2, booking_code: "BK-B", qty: 40, event_date: "2026-08-21", event_end_date: "2026-08-22" }
  ];
  const realSummary = await getOperationalSummary({ period: "week", limit: 10 }, buildDependencies(overlap));
  const realPriority = await getOperationalPriorities(
    { period: "week", limit: 10 },
    { summary: realSummary, now: new Date("2026-08-20T04:00:00Z") }
  );
  const priority = realPriority.rows.find(row => row.reference === "Period Chair");
  assert.equal(priority.severity, "high");
  assert.match(priority.verified_reason, /shortage/i);
});
