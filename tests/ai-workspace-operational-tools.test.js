const test = require("node:test");
const assert = require("node:assert/strict");

const {
  calculateRangeRentalAvailability
} = require("../src/services/booking/booking-availability");
const {
  getCustomerOperationalSummary,
  checkRentalAvailability
} = require("../src/services/ai/workspace/workspace-tools");
const {
  WORKSPACE_TOOL_NAMES,
  validateWorkspaceToolArguments
} = require("../src/services/ai/workspace/workspace-validation");
const {
  safeSessionContext,
  chooseWorkspaceTool,
  blocksFromToolResult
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
  assert.deepEqual(result.sections[0].rows.map(row => row.source_category), ["Packages", "Custom Packages"]);
  assert.deepEqual(result.sections[1].rows.map(row => row.source_category), ["Sales Orders", "Custom Packages"]);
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

test("Customer follow-ups retain only the safe customer reference", () => {
  const context = safeSessionContext({
    aiWorkspace: {
      messages: [],
      reference: { type: "customer", id: 7, full_name: "Must not persist", phone: "09170000007" }
    }
  });

  assert.deepEqual(context.reference, { type: "customer", id: 7 });
  for (const question of ["What bookings does he have?", "Does he still owe anything?", "What is his next event?"]) {
    assert.deepEqual(chooseWorkspaceTool(question, context), {
      name: "get_customer_operational_summary",
      arguments: { customerId: 7, limit: 10 }
    });
  }
  assert.deepEqual(chooseWorkspaceTool("Give me a summary of Juan Dela Cruz.", { messages: [], reference: null, analysis: null }), {
    name: "get_customer_operational_summary",
    arguments: { query: "Juan Dela Cruz", limit: 10 }
  });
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
  assert.throws(() => validateWorkspaceToolArguments("unknown_operational_tool", {}), /Unknown AI Workspace tool/);
});
