const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const databasePath = require.resolve("../db");

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    query(_sql, params, callback) {
      callback(null, [{
        id: Number(params[0]),
        customer_id: 101
      }]);
    }
  }
};

const {
  requireBookingAccess
} = require("../src/middleware/auth");

const {
  serializeCustomerBookingFulfillment
} = require("../src/services/booking/booking-fulfillment");

const {
  createBookingFulfillmentRoutes
} = require("../src/routes/booking/booking-fulfillment-routes");

const {
  renderCustomerBookingFulfillment,
  renderCustomerBookingFulfillmentUnavailable
} = require("../public/js/customer/features/customer-booking-fulfillment");

const read = (relativePath) =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

function fulfillment(overrides = {}) {
  return {
    booking_status: "confirmed",
    percentage: 50,
    completed_count: 1,
    total_count: 2,
    ready_to_complete: false,
    services: {
      completed_count: 0,
      total_count: 1,
      items: [{
        service_name: "Photography & Video",
        status: "scheduled",
        complete: false
      }]
    },
    rentals: {
      completed_count: 0,
      total_count: 0,
      items: []
    },
    payment: {
      required: false,
      complete: true,
      balance: 0,
      status: "paid"
    },
    event_timing: {
      complete: true,
      label: "Event occurred"
    },
    blockers: [{
      type: "service",
      message: "Photography & Video is still scheduled."
    }],
    ...overrides
  };
}

function render(value) {
  return renderCustomerBookingFulfillment(value, {
    escapeHtml(valueToEscape) {
      return String(valueToEscape ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
    },
    formatMoney(valueToFormat) {
      return `PHP ${Number(valueToFormat || 0).toLocaleString("en-PH")}`;
    }
  });
}

function runBookingAccess(userId) {
  return new Promise((resolve) => {
    const response = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolve({ nextCalled: false, response: this });
        return this;
      }
    };
    const request = {
      params: { id: "7001" },
      authUser: {
        id: userId,
        role: "customer"
      }
    };

    requireBookingAccess(
      request,
      response,
      () => resolve({
        nextCalled: true,
        request,
        response
      })
    );
  });
}

test("1. Customer fulfillment GET uses authenticated ownership middleware", () => {
  const router = createBookingFulfillmentRoutes({
    logAdminActivity() {}
  });
  const route = router.stack
    .find((layer) => layer.route?.path === "/bookings/:id/fulfillment")
    ?.route;
  const middlewareNames = route.stack.map((layer) => layer.handle.name);

  assert.deepEqual(
    middlewareNames.slice(0, 2),
    ["requireAuth", "requireBookingAccess"]
  );
});

test("2. Customer cannot read another customer's private Booking fulfillment", async () => {
  const own = await runBookingAccess(101);
  const other = await runBookingAccess(202);

  assert.equal(own.nextCalled, true);
  assert.equal(own.request.bookingAccess.customer_id, 101);
  assert.equal(other.nextCalled, false);
  assert.equal(other.response.statusCode, 403);
});

test("3. Customer response excludes internal actor IDs and operational metadata", () => {
  const safe = serializeCustomerBookingFulfillment({
    ...fulfillment(),
    booking_id: 7001,
    booking_code: "BK-PRIVATE",
    services: {
      completed_count: 1,
      total_count: 1,
      items: [{
        id: 99,
        service_id: 12,
        service_name: "Catering",
        source_key: "private-key",
        completed_by_user_id: 5,
        completed_by_name: "Internal Staff",
        completed_at: "2099-01-01 10:00:00",
        status: "completed",
        complete: true
      }]
    }
  });
  const json = JSON.stringify(safe);

  assert.doesNotMatch(json, /completed_by|Internal Staff|source_key|booking_code|service_id|completed_at/);
  assert.equal(safe.services.items[0].service_name, "Catering");
});

test("4. Scheduled Service renders with customer-friendly wording", () => {
  const html = render(fulfillment());
  assert.match(html, /Photography &amp; Video/);
  assert.match(html, /Scheduled for your event/);
});

test("5. Completed Service renders correctly", () => {
  const html = render(fulfillment({
    percentage: 100,
    completed_count: 2,
    ready_to_complete: true,
    services: {
      completed_count: 1,
      total_count: 1,
      items: [{
        service_name: "Catering",
        status: "completed",
        complete: true
      }]
    },
    blockers: []
  }));

  assert.match(html, /Catering/);
  assert.match(html, />Completed</);
});

test("6. Outstanding rental renders as Awaiting Return", () => {
  const html = render(fulfillment({
    rentals: {
      completed_count: 0,
      total_count: 1,
      items: [{
        item_name: "Kiddie Chairs",
        quantity: 50,
        release_status: "delivered",
        return_status: "pending_return",
        complete: false
      }]
    }
  }));

  assert.match(html, /50 Kiddie Chairs/);
  assert.match(html, /Awaiting Return/);
});

test("7. Returned rental renders correctly", () => {
  const html = render(fulfillment({
    rentals: {
      completed_count: 1,
      total_count: 1,
      items: [{
        item_name: "Tables",
        quantity: 5,
        release_status: "delivered",
        return_status: "returned",
        complete: true
      }]
    }
  }));

  assert.match(html, /5 Tables/);
  assert.match(html, />Returned</);
});

test("8. Payment blocker renders the authoritative remaining balance", () => {
  const html = render(fulfillment({
    payment: {
      required: true,
      complete: false,
      balance: 7500,
      status: "partial"
    },
    blockers: [{
      type: "payment",
      message: "PHP 7,500 remaining balance must be settled."
    }]
  }));

  assert.match(html, /Remaining balance: PHP 7,500/);
  assert.match(html, /PHP 7,500 remaining balance must be settled/);
});

test("9. Future-event blocker uses customer-friendly wording", () => {
  const html = render(fulfillment({
    blockers: [{
      type: "event_timing",
      message: "The event has not occurred yet."
    }],
    event_timing: {
      complete: false,
      label: "Event has not occurred yet"
    }
  }));

  assert.match(html, /Your event has not occurred yet/);
  assert.match(html, /eligible for final confirmation after the event/);
});

test("10. 100% Ready state never displays a Complete Booking control", () => {
  const html = render(fulfillment({
    percentage: 100,
    completed_count: 2,
    ready_to_complete: true,
    services: {
      completed_count: 1,
      total_count: 1,
      items: [{
        service_name: "Catering",
        status: "completed",
        complete: true
      }]
    },
    blockers: []
  }));

  assert.match(html, /ready for final confirmation by PartyShop staff/);
  assert.doesNotMatch(html, /<button|Complete Booking|Mark Completed|Reopen/);
});

test("11. Completed Booking displays a simple completed message", () => {
  const html = render(fulfillment({
    booking_status: "completed",
    percentage: 100,
    completed_count: 2,
    blockers: []
  }));

  assert.match(html, /Booking Completed/);
  assert.match(html, /100%/);
  assert.doesNotMatch(html, /Still to Complete/);
});

test("12. Cancelled Booking does not show misleading action-needed UI", () => {
  const html = render(fulfillment({
    booking_status: "cancelled"
  }));

  assert.match(html, /Booking Cancelled/);
  assert.match(html, /No further fulfillment action is needed/);
  assert.doesNotMatch(html, /Still to Complete|Complete Booking/);
});

test("13. Package progress renders actual component fulfillment", () => {
  const html = render(fulfillment({
    package_name: "Birthday Package",
    services: {
      completed_count: 1,
      total_count: 2,
      items: [
        { service_name: "Catering", status: "completed", complete: true },
        { service_name: "Host / Emcee", status: "scheduled", complete: false }
      ]
    },
    rentals: {
      completed_count: 1,
      total_count: 1,
      items: [{
        item_name: "Tables",
        quantity: 5,
        return_status: "returned",
        complete: true
      }]
    }
  }));

  assert.match(html, /Catering/);
  assert.match(html, /Host \/ Emcee/);
  assert.match(html, /5 Tables/);
});

test("14. AI Custom Package uses the same renderer and data contract", () => {
  const standard = render(fulfillment());
  const custom = render(fulfillment({
    booking_origin: "custom_package_builder"
  }));

  assert.equal(custom, standard);
  assert.doesNotMatch(custom, /AI Fulfillment|AI Progress/);
});

test("15. Combined Checkout does not include Sales Order progress", () => {
  const base = render(fulfillment());
  const combined = render(fulfillment({
    checkout_group_id: 91,
    sales_order_status: "pending",
    sales_order_progress: 0
  }));

  assert.equal(combined, base);
  assert.doesNotMatch(combined, /Sales Order|SO-/);
});

test("16. Failed fulfillment request has a non-destructive unavailable state", () => {
  const html = renderCustomerBookingFulfillmentUnavailable();
  assert.match(html, /Booking progress is temporarily unavailable/);
  assert.doesNotMatch(html, /0%/);

  const bookingUi = read("public/js/customer/features/bookings.js");
  assert.match(bookingUi, /catch \(fulfillmentError\)/);
  assert.match(bookingUi, /renderCustomerBookingFulfillmentUnavailable/);
});

test("17. Customer fulfillment remains GET-only with no mutation controls", () => {
  const bookingUi = read("public/js/customer/features/bookings.js");
  const renderer = read("public/js/customer/features/customer-booking-fulfillment.js");
  const routes = read("src/routes/booking/booking-fulfillment-routes.js");

  assert.match(bookingUi, /\/fulfillment`[\s\S]*method: "GET"/);
  assert.doesNotMatch(renderer, /<button|Mark Service|Mark Completed|Reopen Service|Complete Booking/);
  assert.match(routes, /"\/bookings\/:id\/fulfillment",[\s\S]*requireAuth,[\s\S]*requireBookingAccess/);
  assert.match(routes, /const isCustomer[\s\S]*reconcile: !isCustomer/);
  assert.doesNotMatch(bookingUi, /localStorage[\s\S]*fulfillment/i);
});
