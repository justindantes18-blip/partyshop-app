const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const databasePath = require.resolve("../db");
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {}
};

const {
  BACKOFFICE_ROLES
} = require("../src/config/roles");

const {
  requireBackOffice
} = require("../src/middleware/auth");

const {
  assertPostEventFulfillmentAvailable,
  buildBookedServiceFulfillmentSources,
  calculateBookingFulfillment,
  calculateEventTiming,
  calculateRentalRequirement,
  validateServiceTransition
} = require("../src/services/booking/booking-fulfillment");

const PAST_EVENT = {
  id: 7001,
  booking_code: "BK-FULFILLMENT-TEST",
  status: "confirmed",
  release_status: "delivered",
  event_date: "2099-01-10",
  event_end_date: "2099-01-10",
  subtotal: 0,
  amount_paid: 0,
  balance: 0,
  payment_status: "unpaid"
};

const TEST_NOW = new Date("2099-06-01T12:00:00");

function service(id, name, status = "scheduled") {
  return {
    id,
    service_id: id + 100,
    service_name: name,
    source_type: "standalone_service",
    source_key: `standalone_service:${id}`,
    sort_order: id,
    status
  };
}

function calculate(overrides = {}) {
  return calculateBookingFulfillment({
    booking: {
      ...PAST_EVENT,
      ...(overrides.booking || {})
    },
    services: overrides.services || [],
    rentalItems: overrides.rentalItems || [],
    now: overrides.now || TEST_NOW
  });
}

test("1. one scheduled service keeps the Booking not ready", () => {
  const result = calculate({
    services: [service(1, "Photography & Video")]
  });

  assert.equal(result.ready_to_complete, false);
  assert.equal(result.services.completed_count, 0);
  assert.equal(result.services.total_count, 1);
  assert.match(result.blockers[0].message, /Photography & Video/);
});

test("2. one completed service satisfies its service requirement", () => {
  const result = calculate({
    services: [service(1, "Photography & Video", "completed")]
  });

  assert.equal(result.services.completed_count, 1);
  assert.equal(result.services.total_count, 1);
  assert.equal(result.ready_to_complete, true);
});

test("3. two of three services produce deterministic progress and one blocker", () => {
  const result = calculate({
    services: [
      service(1, "Catering", "completed"),
      service(2, "Host / Emcee", "completed"),
      service(3, "Photography")
    ]
  });

  assert.equal(result.completed_count, 4);
  assert.equal(result.total_count, 5);
  assert.equal(result.percentage, 80);
  assert.deepEqual(
    result.blockers.map((item) => item.message),
    ["Photography is still scheduled."]
  );
});

test("4. completed services with an outstanding rental stay blocked", () => {
  const result = calculate({
    services: [service(1, "Catering", "completed")],
    rentalItems: [{
      id: 51,
      item_name: "Kiddie Chairs",
      qty: 50,
      qty_released: 50,
      qty_returned: 0,
      qty_damaged: 0,
      qty_lost: 0,
      return_status: "pending_return"
    }]
  });

  assert.equal(result.rentals.completed_count, 0);
  assert.equal(result.ready_to_complete, false);
  assert.match(result.blockers[0].message, /50 Kiddie Chairs/);
});

test("5. a fully returned rental satisfies one line requirement", () => {
  const result = calculate({
    services: [service(1, "Catering", "completed")],
    rentalItems: [{
      id: 51,
      item_name: "Kiddie Chairs",
      qty: 50,
      qty_released: 50,
      qty_returned: 50,
      qty_damaged: 0,
      qty_lost: 0,
      return_status: "returned"
    }]
  });

  assert.equal(result.rentals.completed_count, 1);
  assert.equal(result.rentals.total_count, 1);
  assert.equal(result.ready_to_complete, true);
});

test("6. a remaining balance creates a payment blocker", () => {
  const result = calculate({
    booking: {
      subtotal: 10000,
      amount_paid: 2500,
      balance: 7500,
      payment_status: "partial"
    }
  });

  assert.equal(result.payment.complete, false);
  assert.equal(result.payment.balance, 7500);
  assert.match(
    result.blockers.find((item) => item.type === "payment").message,
    /7,500\.00/
  );
});

test("7. a fully paid Booking satisfies the payment requirement", () => {
  const result = calculate({
    booking: {
      subtotal: 10000,
      amount_paid: 10000,
      balance: 0,
      payment_status: "paid"
    }
  });

  assert.equal(result.payment.required, true);
  assert.equal(result.payment.complete, true);
  assert.equal(result.ready_to_complete, true);
});

test("8. a future event creates an event timing blocker", () => {
  const result = calculate({
    booking: {
      event_date: "2099-12-20",
      event_end_date: "2099-12-21"
    }
  });

  assert.equal(result.event_timing.complete, false);
  assert.equal(result.ready_to_complete, false);
  assert.equal(
    result.blockers.find((item) => item.type === "event_timing").message,
    "The event has not occurred yet."
  );
});

test("9. all counted fulfillment requirements produce 100% Ready to Complete", () => {
  const result = calculate({
    services: [service(1, "Host", "completed")],
    booking: {
      subtotal: 5000,
      amount_paid: 5000,
      balance: 0,
      payment_status: "paid"
    }
  });

  assert.equal(result.percentage, 100);
  assert.equal(result.ready_to_complete, true);
  assert.deepEqual(result.blockers, []);
});

test("10. calculating 100% never mutates the Booking status", () => {
  const booking = { ...PAST_EVENT };
  const result = calculateBookingFulfillment({
    booking,
    now: TEST_NOW
  });

  assert.equal(result.percentage, 100);
  assert.equal(result.booking_status, "confirmed");
  assert.equal(booking.status, "confirmed");

  const bookingListSource = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-routes.js"),
    "utf8"
  );
  const returnSource = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-return-routes.js"),
    "utf8"
  );
  assert.doesNotMatch(bookingListSource, /AutomaticBookingCompletion/);
  assert.doesNotMatch(returnSource, /SET status\s*=\s*'completed'/);
  assert.doesNotMatch(returnSource, /returned and completed/i);
});

test("11. explicit completion recalculates readiness and writes completed", async () => {
  const queryPath = require.resolve("../src/database/query");
  const transactionPath = require.resolve("../src/database/transaction");
  const fulfillmentPath = require.resolve("../src/services/booking/booking-fulfillment");
  const queryModule = require(queryPath);
  const transactionModule = require(transactionPath);
  const originalQuery = queryModule.transactionQuery;
  const originalTransaction = transactionModule.withDbTransaction;
  let updated = false;

  queryModule.transactionQuery = async (_connection, sql) => {
    if (/FROM bookings\s+WHERE id/.test(sql)) {
      return [{
        ...PAST_EVENT,
        event_date: "2020-01-01",
        event_end_date: "2020-01-01",
        customer_selections: "{}",
        selected_addons: "[]"
      }];
    }
    if (/FROM booking_service_fulfillments/.test(sql)) return [];
    if (/FROM booking_items/.test(sql)) return [];
    if (/UPDATE bookings\s+SET status = 'completed'/.test(sql)) {
      updated = true;
      return { affectedRows: 1 };
    }
    throw new Error(`Unexpected SQL in completion test: ${sql}`);
  };
  transactionModule.withDbTransaction = async (work) => work({});
  delete require.cache[fulfillmentPath];

  try {
    const mockedService = require(fulfillmentPath);
    const result = await mockedService.completeBooking({ bookingId: 7001 });
    assert.equal(updated, true);
    assert.equal(result.changed, true);
    assert.equal(result.state.booking_status, "completed");
  } finally {
    queryModule.transactionQuery = originalQuery;
    transactionModule.withDbTransaction = originalTransaction;
    delete require.cache[fulfillmentPath];
  }
});

test("12. Customers are not included in fulfillment mutation roles", () => {
  assert.equal(BACKOFFICE_ROLES.has("customer"), false);
});

test("13. unauthenticated users are rejected and every mutation route requires back-office auth", async () => {
  let responseStatus = 0;
  let responseBody = null;
  await requireBackOffice(
    { session: null },
    {
      status(status) {
        responseStatus = status;
        return this;
      },
      json(body) {
        responseBody = body;
        return this;
      }
    },
    () => assert.fail("Unauthenticated request reached the route handler.")
  );

  assert.equal(responseStatus, 401);
  assert.equal(responseBody.message, "Authentication required.");

  const {
    createBookingFulfillmentRoutes
  } = require("../src/routes/booking/booking-fulfillment-routes");
  const router = createBookingFulfillmentRoutes({
    logAdminActivity() {}
  });
  const mutations = router.stack
    .filter((layer) => layer.route?.methods?.post)
    .map((layer) => layer.route);

  assert.equal(mutations.length, 6);
  mutations.forEach((route) => {
    assert.ok(
      route.stack.some((layer) => layer.handle?.name === "requireBackOffice"),
      `${route.path} must use requireBackOffice`
    );
  });
});

test("14. Owner, Admin, and Staff retain equal operational role eligibility", () => {
  assert.deepEqual(
    ["owner", "admin", "staff"].map((role) => BACKOFFICE_ROLES.has(role)),
    [true, true, true]
  );
});

test("15. AI Custom Package services use the same calculator", () => {
  const result = calculate({
    booking: { package_name: "AI Custom Package" },
    services: [service(1, "Catering", "completed")]
  });

  assert.equal(result.services.total_count, 1);
  assert.equal(result.ready_to_complete, true);
  assert.equal("ai" in result, false);
});

test("16. a regular Package initializes its actual component services", () => {
  const rows = buildBookedServiceFulfillmentSources({
    packageId: 22,
    primaryServices: [
      { service_id: 1, service_name: "Catering", package_id: 22 },
      { service_id: 2, service_name: "Host", package_id: 22 }
    ]
  });

  assert.deepEqual(rows.map((row) => row.service_name), ["Catering", "Host"]);
  assert.ok(rows.every((row) => row.source_type === "package_service"));
});

test("17. Combined Checkout Sales Order fields are not Booking requirements", () => {
  const baseline = calculate({
    services: [service(1, "Catering", "completed")]
  });
  const combined = calculate({
    booking: {
      checkout_group_id: 900,
      checkout_sales_subtotal: 2000,
      linked_sales_status: "pending"
    },
    services: [service(1, "Catering", "completed")]
  });

  assert.equal(combined.total_count, baseline.total_count);
  assert.equal(combined.percentage, baseline.percentage);
  assert.equal(combined.ready_to_complete, baseline.ready_to_complete);
});

test("18. repeated source synchronization produces the same unique keys", () => {
  const input = {
    primaryServices: [
      { service_id: 4, service_name: "Host" },
      { service_id: 4, service_name: "Host" }
    ],
    addonServices: [
      { service_id: 4, service_name: "Host" }
    ]
  };
  const first = buildBookedServiceFulfillmentSources(input);
  const second = buildBookedServiceFulfillmentSources(input);

  assert.deepEqual(first, second);
  assert.equal(new Set(first.map((row) => row.source_key)).size, 3);
});

test("19. reconciliation uses INSERT IGNORE and never resets completed rows", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/services/booking/booking-fulfillment.js"),
    "utf8"
  );
  const insertSection = source.slice(
    source.indexOf("async function insertBookingServiceFulfillmentSourcesInTransaction"),
    source.indexOf("function moneyToCents")
  );

  assert.match(insertSection, /INSERT IGNORE INTO booking_service_fulfillments/);
  assert.doesNotMatch(insertSection, /completed[^\n]*scheduled/i);
  assert.doesNotMatch(insertSection, /ON DUPLICATE KEY UPDATE/i);
});

test("20. reopen is controlled and audit identity comes from the authenticated actor", () => {
  assert.equal(
    validateServiceTransition({
      bookingStatus: "confirmed",
      serviceStatus: "completed",
      action: "reopen"
    }),
    ""
  );
  assert.match(
    validateServiceTransition({
      bookingStatus: "completed",
      serviceStatus: "completed",
      action: "reopen"
    }),
    /cannot be reopened/
  );

  const routeSource = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-fulfillment-routes.js"),
    "utf8"
  );
  assert.match(routeSource, /const actor = getBackOfficeActor\(req\)/);
  assert.match(routeSource, /admin_id: actor\.id/);
  assert.match(routeSource, /admin_name: actor\.name/);
  assert.doesNotMatch(routeSource, /req\.body\.(completed_by|staff_name|user_id|role)/);

  const serviceSource = fs.readFileSync(
    path.join(__dirname, "../src/services/booking/booking-fulfillment.js"),
    "utf8"
  );
  assert.match(serviceSource, /status = 'scheduled',[\s\S]*completed_at = NULL,[\s\S]*completed_by_user_id = NULL,[\s\S]*completed_by_name = NULL/);
  assert.match(routeSource, /action === "complete" \? "Completed" : "Reopened"/);
});

test("21. precise event timing uses the Manila business datetime, including exact end time", async (t) => {
  const cases = [
    {
      name: "later today is incomplete",
      booking: { event_end_date: "2026-09-03", event_end_time: "18:00" },
      now: "2026-09-03T09:00:00.000Z",
      expected: false
    },
    {
      name: "exact end time is complete",
      booking: { event_end_date: "2026-09-03", event_end_time: "18:00" },
      now: "2026-09-03T10:00:00.000Z",
      expected: true
    },
    {
      name: "one minute after end time is complete",
      booking: { event_end_date: "2026-09-03", event_end_time: "18:00" },
      now: "2026-09-03T10:01:00.000Z",
      expected: true
    },
    {
      name: "an earlier end time today is complete",
      booking: { event_end_date: "2026-09-03", event_end_time: "16:00" },
      now: "2026-09-03T09:00:00.000Z",
      expected: true
    },
    {
      name: "tomorrow is incomplete",
      booking: { event_end_date: "2026-09-04", event_end_time: "18:00" },
      now: "2026-09-03T09:00:00.000Z",
      expected: false
    },
    {
      name: "yesterday is complete",
      booking: { event_end_date: "2026-09-02", event_end_time: "18:00" },
      now: "2026-09-03T09:00:00.000Z",
      expected: true
    },
    {
      name: "multi-day event remains incomplete one minute before its end",
      booking: { event_end_date: "2026-09-04", event_end_time: "01:00" },
      now: "2026-09-03T16:59:00.000Z",
      expected: false
    },
    {
      name: "multi-day event is complete after its end",
      booking: { event_end_date: "2026-09-04", event_end_time: "01:00" },
      now: "2026-09-03T17:01:00.000Z",
      expected: true
    }
  ];

  for (const entry of cases) {
    await t.test(entry.name, () => {
      assert.equal(
        calculateEventTiming(entry.booking, new Date(entry.now)).complete,
        entry.expected
      );
    });
  }
});

test("22. legacy date-only events remain fail-closed until the next business date", () => {
  const booking = {
    event_date: "2026-09-03",
    event_end_date: "2026-09-03",
    event_end_time: null
  };

  assert.equal(
    calculateEventTiming(
      booking,
      new Date("2026-09-03T15:59:59.000Z")
    ).complete,
    false
  );
  assert.equal(
    calculateEventTiming(
      booking,
      new Date("2026-09-03T16:00:00.000Z")
    ).complete,
    true
  );
});

test("23. the post-event server guard rejects future events with HTTP 409", () => {
  const futureEvent = {
    event_end_date: "2026-09-03",
    event_end_time: "18:00"
  };
  const endedEvent = {
    event_end_date: "2026-09-03",
    event_end_time: "17:00"
  };
  const now = new Date("2026-09-03T09:30:00.000Z");

  assert.throws(
    () => assertPostEventFulfillmentAvailable(futureEvent, { now }),
    (error) => {
      assert.equal(error.statusCode, 409);
      assert.equal(
        error.message,
        "The event has not ended yet. Post-event fulfillment is not available."
      );
      return true;
    }
  );
  assert.doesNotThrow(
    () => assertPostEventFulfillmentAvailable(endedEvent, { now })
  );
});

test("24. returned, damaged, and lost rental units each count exactly once", () => {
  const cases = [
    { returned: 10, damaged: 0, lost: 0, complete: true },
    { returned: 9, damaged: 1, lost: 0, complete: true },
    { returned: 9, damaged: 0, lost: 1, complete: true },
    { returned: 8, damaged: 1, lost: 1, complete: true },
    { returned: 8, damaged: 0, lost: 0, complete: false }
  ];

  cases.forEach((entry) => {
    const result = calculateRentalRequirement({
      id: 51,
      item_name: "Chairs",
      qty: 10,
      qty_released: 10,
      qty_returned: entry.returned,
      qty_damaged: entry.damaged,
      qty_lost: entry.lost,
      return_status: "returned"
    });

    assert.equal(
      result.complete,
      entry.complete,
      JSON.stringify(entry)
    );
  });
});

test("25. QR service and rental routes both enforce the trusted event-end guard", () => {
  const serviceRoutes = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-fulfillment-routes.js"),
    "utf8"
  );
  const returnRoutes = fs.readFileSync(
    path.join(__dirname, "../src/routes/booking/booking-return-routes.js"),
    "utf8"
  );

  assert.match(
    serviceRoutes,
    /booking-verification\/:token\/service-fulfillments[\s\S]*assertPostEventFulfillmentAvailable\(booking\)/
  );
  assert.match(
    returnRoutes,
    /booking-verification\/:token\/return[\s\S]*assertPostEventFulfillmentAvailable\([\s\S]*booking/
  );
});

test("26. a finalized damaged rental can satisfy Booking completion readiness", () => {
  const result = calculate({
    rentalItems: [{
      id: 51,
      item_name: "Chairs",
      qty: 10,
      qty_released: 10,
      qty_returned: 9,
      qty_damaged: 1,
      qty_lost: 0,
      return_status: "returned"
    }]
  });

  assert.equal(result.rentals.completed_count, 1);
  assert.equal(result.ready_to_complete, true);
  assert.deepEqual(result.blockers, []);
});

test("27. Delivery is required across service and rental fulfillment combinations", () => {
  const completedService = service(1, "Photography", "completed");
  const completedRental = {
    id: 51,
    item_name: "Chairs",
    qty: 10,
    qty_released: 10,
    qty_returned: 9,
    qty_damaged: 1,
    qty_lost: 0,
    return_status: "returned"
  };
  const cases = [
    { services: [completedService], rentalItems: [] },
    { services: [], rentalItems: [completedRental] },
    { services: [completedService], rentalItems: [completedRental] }
  ];

  cases.forEach(({ services, rentalItems }) => {
    const missingDelivery = calculate({
      booking: { release_status: "pending_release" },
      services,
      rentalItems
    });
    const delivered = calculate({
      booking: { release_status: "delivered" },
      services,
      rentalItems
    });

    assert.equal(missingDelivery.delivery.complete, false);
    assert.equal(missingDelivery.ready_to_complete, false);
    assert.equal(
      missingDelivery.blockers.find((item) => item.type === "delivery")?.message,
      "Delivery has not been confirmed."
    );
    assert.equal(delivered.delivery.complete, true);
    assert.equal(delivered.ready_to_complete, true);
  });
});

test("28. completeBooking rejects an active Booking whose Delivery is missing", async () => {
  const queryPath = require.resolve("../src/database/query");
  const transactionPath = require.resolve("../src/database/transaction");
  const fulfillmentPath = require.resolve("../src/services/booking/booking-fulfillment");
  const queryModule = require(queryPath);
  const transactionModule = require(transactionPath);
  const originalQuery = queryModule.transactionQuery;
  const originalTransaction = transactionModule.withDbTransaction;
  let updated = false;

  queryModule.transactionQuery = async (_connection, sql) => {
    if (/FROM bookings\s+WHERE id/.test(sql)) {
      return [{
        ...PAST_EVENT,
        release_status: "pending_release",
        event_date: "2020-01-01",
        event_end_date: "2020-01-01",
        customer_selections: "{}",
        selected_addons: "[]"
      }];
    }
    if (/FROM booking_service_fulfillments/.test(sql)) return [];
    if (/FROM booking_items/.test(sql)) return [];
    if (/UPDATE bookings\s+SET status = 'completed'/.test(sql)) {
      updated = true;
      return { affectedRows: 1 };
    }
    throw new Error(`Unexpected SQL in Delivery completion guard test: ${sql}`);
  };
  transactionModule.withDbTransaction = async (work) => work({});
  delete require.cache[fulfillmentPath];

  try {
    const mockedService = require(fulfillmentPath);
    await assert.rejects(
      mockedService.completeBooking({ bookingId: 7001 }),
      (error) => {
        assert.equal(error.statusCode, 409);
        assert.equal(
          error.fulfillment?.blockers?.find((item) => item.type === "delivery")?.message,
          "Delivery has not been confirmed."
        );
        return true;
      }
    );
    assert.equal(updated, false);
  } finally {
    queryModule.transactionQuery = originalQuery;
    transactionModule.withDbTransaction = originalTransaction;
    delete require.cache[fulfillmentPath];
  }
});

test("29. completed historical Bookings remain readable and never become ready again", () => {
  const result = calculate({
    booking: {
      status: "completed",
      release_status: null
    }
  });

  assert.equal(result.booking_status, "completed");
  assert.equal(result.ready_to_complete, false);
  assert.equal(result.delivery.complete, false);
});
