const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildBookingPreparation,
  buildBookingReadiness,
  loadBookingOperationalState
} = require("../src/services/booking/booking-readiness");
const {
  bookedServiceSourcesFromBooking
} = require("../src/services/booking/booking-fulfillment");
const {
  attachTrustedResultMetadata,
  getBookingPreparation,
  getBookingReadiness,
  getCatalog
} = require("../src/services/ai/workspace/workspace-tools");
const {
  WORKSPACE_TOOL_NAMES,
  validateWorkspacePlan,
  validateWorkspaceToolArguments
} = require("../src/services/ai/workspace/workspace-validation");
const {
  responseMetadata
} = require("../src/services/ai/workspace/workspace-service");

function readyFixture(overrides = {}) {
  const booking = {
    id: 42,
    booking_code: "BK-2026-0042",
    event_date: "2026-08-25",
    event_start_time: "14:00",
    event_end_date: "2026-08-25",
    rental_return_date: "2026-08-26",
    status: "confirmed",
    payment_status: "paid",
    payment_option: "full",
    required_payment: 5000,
    release_status: "reserved",
    return_status: "pending_return",
    customer_selections: JSON.stringify({
      structured_services: [{ service_id: 11, service_name: "Host" }]
    }),
    selected_addons: "[]",
    ...overrides.booking
  };
  const expectedServices = bookedServiceSourcesFromBooking(booking);
  const suppliedServices = overrides.fulfillment?.services?.items || [{ status: "completed", complete: true }];
  const fulfillment = {
    booking_code: booking.booking_code,
    booking_status: booking.status,
    payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
    services: {
      items: suppliedServices.map((service, index) => ({ ...expectedServices[index], ...service }))
    },
    ...overrides.fulfillment,
    services: {
      items: suppliedServices.map((service, index) => ({ ...expectedServices[index], ...service }))
    }
  };
  const bookingItems = overrides.bookingItems || [{
    inventory_id: 7,
    item_name: "White Chair",
    item_type: "for_rent",
    required_quantity: 10,
    release_status: "reserved",
    return_status: "pending_return"
  }];
  const availability = overrides.availability || new Map([[7, {
    physical_quantity: 100,
    usable_physical_quantity: 95,
    damaged_quantity: 3,
    lost_quantity: 2,
    reserved_quantity: 50,
    available_quantity: 45
  }]]);
  return buildBookingReadiness({
    booking,
    fulfillment,
    bookingItems,
    availability,
    linkedSalesOrder: overrides.linkedSalesOrder || null,
    now: overrides.now || new Date("2026-08-20T12:00:00Z")
  });
}

test("Booking readiness produces a deterministic fully ready result", () => {
  const result = readyFixture();
  assert.equal(result.readiness_status, "ready");
  assert.equal(result.payment.ready, true);
  assert.equal(result.rentals.ready, true);
  assert.equal(result.services.ready, true);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.warnings, []);
});

test("Booking readiness blocks unpaid or partial balances", () => {
  const result = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 2500, balance: 2500, status: "partial", complete: false },
      services: { items: [{ service_name: "Host", status: "completed", complete: true }] }
    }
  });
  assert.equal(result.readiness_status, "blocked");
  assert.equal(result.payment.remaining_balance, 2500);
  assert.ok(result.blockers.some(blocker => blocker.type === "payment"));
});

test("Booking readiness blocks a canonical rental availability shortage and preserves damaged/lost impact", () => {
  const result = readyFixture({
    availability: new Map([[7, {
      physical_quantity: 12,
      usable_physical_quantity: 7,
      damaged_quantity: 3,
      lost_quantity: 2,
      reserved_quantity: 2,
      available_quantity: 5
    }]])
  });
  assert.equal(result.readiness_status, "blocked");
  assert.equal(result.rentals.items[0].shortage_quantity, 5);
  assert.equal(result.rentals.items[0].damaged_quantity, 3);
  assert.equal(result.rentals.items[0].lost_quantity, 2);
});

test("Booking readiness treats a canonically scheduled upcoming Service as event-ready", () => {
  const result = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [{ service_name: "Host", status: "scheduled", complete: false }] }
    }
  });
  assert.equal(result.readiness_status, "ready");
  assert.equal(result.services.pending, 1);
  assert.equal(result.services.ready, true);
  assert.deepEqual(result.warnings, []);
});

test("legacy selected Services without fulfillment coverage cannot appear as zero Services or ready", () => {
  const result = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [] }
    }
  });
  assert.equal(result.services.total, 1);
  assert.equal(result.services.fulfillment_tracked_count, 0);
  assert.equal(result.services.missing_fulfillment_count, 1);
  assert.equal(result.services.service_data_complete, false);
  assert.equal(result.readiness_status, "needs_review");
  assert.equal(result.services.items[0].tracking_status, "requires_review");
  assert.match(result.warnings[0].message, /Service fulfillment information requires review/);
});

test("partial legacy Service coverage is detected deterministically", () => {
  const booking = {
    customer_selections: JSON.stringify({
      structured_services: [
        { service_id: 11, service_name: "Host" },
        { service_id: 12, service_name: "Photography" }
      ]
    })
  };
  const result = readyFixture({
    booking,
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [{ status: "scheduled" }] }
    }
  });
  assert.equal(result.services.expected_count, 2);
  assert.equal(result.services.fulfillment_tracked_count, 1);
  assert.equal(result.services.verified_coverage_count, 1);
  assert.equal(result.services.missing_fulfillment_count, 1);
  assert.equal(result.readiness_status, "needs_review");
});

test("a canonically cancelled Service prevents event readiness", () => {
  const result = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [{ status: "cancelled", complete: false }] }
    }
  });
  assert.equal(result.readiness_status, "blocked");
  assert.ok(result.blockers.some(blocker => blocker.type === "service_fulfillment"));
});

test("full and 50 percent payment plans use the canonical current-payment requirement", () => {
  const full = readyFixture();
  assert.equal(full.payment.payment_plan, "full");
  assert.equal(full.payment.required_payment, 5000);
  assert.equal(full.payment.requirement_satisfied, true);

  const downpayment = readyFixture({
    booking: {
      amount: 10000,
      subtotal: 10000,
      payment_option: "downpayment",
      required_payment: 5000,
      payment_status: "partial"
    },
    fulfillment: {
      payment: { total: 10000, amount_paid: 5000, balance: 5000, status: "partial", complete: false },
      services: { items: [{ status: "scheduled", complete: false }] },
      ready_to_complete: false
    }
  });
  assert.equal(downpayment.payment.payment_plan, "50_percent");
  assert.equal(downpayment.payment.required_payment, 5000);
  assert.equal(downpayment.payment.amount_collected, 5000);
  assert.equal(downpayment.payment.remaining_balance, 5000);
  assert.equal(downpayment.payment.requirement_satisfied, true);
  assert.equal(downpayment.readiness_status, "ready");
  assert.equal(downpayment.completion.ready_to_complete, false);

  const insufficient = readyFixture({
    booking: {
      amount: 10000,
      subtotal: 10000,
      payment_option: "downpayment",
      required_payment: 5000,
      payment_status: "partial"
    },
    fulfillment: {
      payment: { total: 10000, amount_paid: 4000, balance: 6000, status: "partial", complete: false },
      services: { items: [{ status: "scheduled", complete: false }] }
    }
  });
  assert.equal(insufficient.payment.requirement_satisfied, false);
  assert.equal(insufficient.readiness_status, "blocked");
  assert.ok(insufficient.blockers.some(blocker => blocker.type === "payment"));
});

test("event readiness remains distinct from canonical completion readiness", () => {
  const result = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [{ status: "scheduled", complete: false }] },
      ready_to_complete: false,
      percentage: 25,
      completed_count: 1,
      total_count: 4
    }
  });
  assert.equal(result.readiness_status, "ready");
  assert.deepEqual(result.completion, {
    ready_to_complete: false,
    progress_percent: 25,
    completed_count: 1,
    total_count: 4
  });
});

test("an upcoming rental is not blocked merely because it has not been returned yet", () => {
  const result = readyFixture({
    booking: {
      event_date: "2026-08-25",
      event_end_date: "2026-08-25",
      rental_return_date: "2026-08-26",
      release_status: "reserved",
      return_status: "pending_return"
    },
    bookingItems: [{
      inventory_id: 7,
      item_name: "White Chair",
      item_type: "for_rent",
      required_quantity: 10,
      release_status: "reserved",
      return_status: "pending_return"
    }]
  });
  assert.equal(result.rentals.items[0].overdue_unreturned, false);
  assert.equal(result.rentals.ready, true);
  assert.equal(result.readiness_status, "ready");
});

test("past unresolved Bookings retain every issue and use review wording instead of upcoming-event wording", () => {
  const readiness = readyFixture({
    booking: {
      event_date: "2026-08-18",
      event_end_date: "2026-08-18",
      rental_return_date: "2026-08-19",
      status: "confirmed"
    },
    bookingItems: [],
    fulfillment: {
      payment: { total: 5000, amount_paid: 3000, balance: 2000, status: "partial", complete: false },
      services: { items: [{ status: "scheduled", complete: false }] }
    }
  });
  const preparation = buildBookingPreparation(readiness, []);
  assert.equal(readiness.event_timing, "past_unresolved");
  assert.match(readiness.event_notice, /event date has passed/i);
  assert.match(readiness.event_notice, /still unresolved/i);
  assert.equal(readiness.readiness_status, "blocked");
  assert.ok(readiness.blockers.some(item => item.type === "payment"));
  assert.match(preparation.preparation_notice, /fulfillment, completion, or review items/i);
  assert.ok(preparation.operational_preparation.blockers.some(item => item.type === "payment"));
  assert.match(preparation.checklist.find(item => item.category === "Service").verified_requirement, /event date has passed/i);
  assert.match(preparation.checklist.find(item => item.category === "Service").verified_requirement, /completion status requires review/i);
  assert.doesNotMatch(preparation.preparation_notice, /upcoming event/i);
});

test("Booking readiness blocks overdue unreturned rentals", () => {
  const result = readyFixture({
    booking: {
      event_date: "2026-08-18",
      event_end_date: "2026-08-18",
      rental_return_date: "2026-08-19",
      release_status: "released",
      return_status: "pending_return"
    },
    bookingItems: [{
      inventory_id: 7, item_name: "White Chair", item_type: "for_rent", required_quantity: 10,
      release_status: "released", return_status: "pending_return"
    }]
  });
  assert.equal(result.readiness_status, "blocked");
  assert.ok(result.blockers.some(blocker => blocker.type === "overdue_rental_return"));
});

test("Booking readiness includes linked Sales Order payment and fulfillment issues", () => {
  const result = readyFixture({
    linkedSalesOrder: {
      order_code: "SO-2026-0010",
      total_amount: 1000,
      amount_paid: 500,
      payment_status: "partial",
      status: "processing",
      fulfillment_method: "delivery",
      fulfillment_date: "2026-08-25",
      fulfillment_time: "12:00"
    }
  });
  assert.equal(result.sales_order.linked, true);
  assert.equal(result.sales_order.ready, false);
  assert.equal(result.readiness_status, "blocked");
  assert.ok(result.blockers.some(blocker => blocker.type === "linked_sales_order"));
});

test("Booking readiness loader uses fulfillment reconciliation false and performs no writes", async () => {
  const queries = [];
  let fulfillmentOptions = null;
  const state = await loadBookingOperationalState("BK-2026-0042", {
    now: new Date("2026-08-20T12:00:00Z"),
    query: async (sql, params) => {
      queries.push({ sql, params });
      assert.match(sql.trim(), /^SELECT/i);
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i);
      if (/FROM bookings b/.test(sql)) return [{
        id: 42, booking_code: "BK-2026-0042", event_date: "2026-08-25", event_start_time: "14:00",
        event_end_date: "2026-08-25", rental_return_date: "2026-08-26", amount: 5000,
        amount_paid: 5000, balance: 0, payment_status: "paid", status: "confirmed",
        payment_option: "full", required_payment: 5000,
        customer_selections: JSON.stringify({ structured_services: [{ service_id: 11, service_name: "Host" }] }),
        selected_addons: "[]", release_status: "reserved", return_status: "pending_return", checkout_group_id: null
      }];
      if (/FROM booking_items bi/.test(sql)) return [{
        inventory_id: 7, item_name: "White Chair", required_quantity: 10, item_type: "for_rent",
        release_status: "reserved", return_status: "pending_return", physical_quantity: 100,
        damaged_quantity: 0, lost_quantity: 0, usable_quantity: 100
      }];
      throw new Error("Unexpected readiness query");
    },
    getFulfillment: async (_bookingId, options) => {
      fulfillmentOptions = options;
      return {
        payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
        services: { items: [] }
      };
    },
    loadAvailability: async (_connection, ids, _start, _end, options) => {
      assert.deepEqual(ids, [7]);
      assert.deepEqual(options, { excludeBookingId: 42 });
      return new Map([[7, { physical_quantity: 100, usable_physical_quantity: 100, available_quantity: 100 }]]);
    }
  });
  assert.deepEqual(fulfillmentOptions, { reconcile: false });
  assert.equal(state.readiness.services.total, 1);
  assert.equal(state.readiness.services.service_data_complete, false);
  assert.equal(state.readiness.readiness_status, "needs_review");
  assert.equal(queries.length, 2);
});

test("Booking readiness loader accepts the trusted numeric Booking ID used by Back Office details", async () => {
  let observed;
  const result = await loadBookingOperationalState(42, {
    query: async (sql, params) => {
      observed = { sql, params };
      return [];
    }
  });
  assert.equal(result, null);
  assert.match(observed.sql, /WHERE b\.id = \?/);
  assert.deepEqual(observed.params, [42]);
});

test("Booking preparation reuses readiness data and returns a bounded non-mutating checklist", async () => {
  const readiness = readyFixture();
  const bookingItems = [{ item_name: "Party Cups", item_type: "for_sale", required_quantity: 20, physical_quantity: 15 }];
  const preparation = buildBookingPreparation(readiness, bookingItems);
  assert.ok(preparation.checklist.some(item => item.category === "Rental"));
  assert.ok(preparation.checklist.some(item => item.category === "Service"));
  assert.ok(preparation.checklist.some(item => item.category === "Shop Item"));
  assert.equal(preparation.for_sale_items[0].shortage_quantity, 5);
  assert.ok(preparation.checklist.length <= 25);

  const frozenState = Object.freeze({ booking: Object.freeze({ id: 42 }), readiness, preparation });
  const readinessResult = await getBookingReadiness({ bookingCode: "BK-2026-0042" }, {
    loadBookingOperationalState: async () => frozenState
  });
  const preparationResult = await getBookingPreparation({ bookingCode: "BK-2026-0042" }, {
    loadBookingOperationalState: async () => frozenState
  });
  assert.equal(readinessResult.rows[0].readiness_status, "ready");
  assert.equal(preparationResult.rows[0].unresolved_items, 1);
  assert.doesNotMatch(JSON.stringify([readinessResult, preparationResult]), /\b(?:INSERT|UPDATE|DELETE)\b/i);
});

test("Booking preparation exposes legacy selected Services as review items without mutation", () => {
  const readiness = readyFixture({
    fulfillment: {
      payment: { total: 5000, amount_paid: 5000, balance: 0, status: "paid", complete: true },
      services: { items: [] }
    }
  });
  const preparation = buildBookingPreparation(readiness, []);
  const service = preparation.services[0];
  const checklistItem = preparation.checklist.find(item => item.category === "Service");
  assert.equal(service.tracking_status, "requires_review");
  assert.equal(checklistItem.status, "needs_review");
  assert.match(checklistItem.verified_requirement, /requires review/);
  assert.equal(preparation.readiness_status, "needs_review");
});

test("readiness and preparation tools require exact or trusted Booking codes", () => {
  assert.ok(WORKSPACE_TOOL_NAMES.has("get_booking_readiness"));
  assert.ok(WORKSPACE_TOOL_NAMES.has("get_booking_preparation"));
  assert.equal(WORKSPACE_TOOL_NAMES.has("get_delivery_recommendation"), false);
  assert.equal(WORKSPACE_TOOL_NAMES.has("get_feedback_analysis"), false);
  assert.deepEqual(validateWorkspaceToolArguments("get_booking_readiness", { bookingCode: "BK-2026-0042" }), {
    bookingCode: "BK-2026-0042"
  });
  assert.throws(() => validateWorkspacePlan({
    intent: "booking_readiness",
    toolRequests: [{ name: "get_booking_readiness", arguments: { bookingCode: "BK-INVENTED" } }],
    presentation: "auto"
  }, { userMessage: "Is my booking ready?", trustedReference: null }), /untrusted Booking code/i);
  assert.equal(validateWorkspacePlan({
    intent: "booking_preparation",
    toolRequests: [{ name: "get_booking_preparation", arguments: { bookingCode: "BK-2026-0042" } }],
    presentation: "auto"
  }, {
    userMessage: "What should we prepare?",
    trustedReference: { type: "booking", code: "BK-2026-0042", id: 42 }
  }).toolRequests[0].name, "get_booking_preparation");
});

test("trusted provenance and freshness use fixed business labels and PartyShop time", () => {
  const live = attachTrustedResultMetadata({ tool: "get_booking_readiness", rows: [] }, new Date("2026-08-20T12:45:00Z"));
  assert.equal(live.freshness, "live");
  assert.equal(live.data_as_of, "2026-08-20T20:45:00+08:00");
  assert.deepEqual(live.sources, ["Bookings", "Transactions", "Rental Assets", "Inventory", "Services", "Sales Orders"]);
  assert.doesNotMatch(JSON.stringify(live.sources), /table|database|route|api|module|booking_items/i);

  const snapshot = attachTrustedResultMetadata({
    tool: "get_business_insights",
    rows: [{ generated_at: "2026-08-20 19:30:00" }]
  }, new Date("2026-08-20T12:45:00Z"));
  assert.equal(snapshot.freshness, "snapshot");
  assert.equal(snapshot.data_as_of, "2026-08-20 19:30:00");
  assert.deepEqual(snapshot.sources, ["AI Business Insights"]);
  assert.equal(responseMetadata(snapshot).freshness, "snapshot");
});

test("Service and Package clarification is bounded and never silently chooses the first match", async () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({
    id: index + 1,
    service_name: `Photo Service ${index + 1}`,
    category: "Entertainment",
    price: 1000,
    price_unit: "event",
    status: "active"
  }));
  const services = await getCatalog({ catalogType: "services", query: "photo", limit: 25 }, async () => rows);
  assert.equal(services.disambiguation, true);
  assert.equal(services.rows.length, 5);
  assert.ok(services.rows.every(row => !Object.hasOwn(row, "price")));

  const packages = await getCatalog({ catalogType: "packages", query: "party", limit: 25 }, async () =>
    rows.map(row => ({ id: row.id, package_name: `Party Package ${row.id}`, price: row.price, status: row.status }))
  );
  assert.equal(packages.disambiguation, true);
  assert.equal(packages.rows.length, 5);
});
