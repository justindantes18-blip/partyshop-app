const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  createCustomerAvailabilityRoutes,
  privacySafeServiceScheduleRows
} = require("../src/routes/booking/customer-availability-routes");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function routeHandler(router, method, routePath) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route?.methods?.[method]);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return value; }
  };
}

test("other-customer Service schedule rows expose only a generic label and event times", () => {
  const rows = privacySafeServiceScheduleRows([{
    id: 77,
    customer_id: 202,
    booking_code: "BK-PRIVATE-77",
    customer_name: "Private Customer",
    email: "private@example.test",
    venue: "Private Venue",
    amount_paid: 25000,
    event_date: "2026-08-29",
    event_end_date: "2026-08-29",
    event_start_time: "14:30",
    event_end_time: "18:30"
  }], 101);

  assert.deepEqual(rows, [{
    event_date: "2026-08-29",
    event_end_date: "2026-08-29",
    event_start_time: "14:30",
    event_end_time: "18:30",
    label: "Service Booking",
    is_own: false
  }]);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE|example|Venue|25000/);
});

test("the calendar endpoint selects Service bookings only and keeps own identifiers private to their owner", async () => {
  let capturedSql = "";
  let capturedParams = [];
  const router = createCustomerAvailabilityRoutes({
    requireCustomer: (_req, _res, next) => next(),
    validateSubmittedBookingSelectionIdentity: () => ({ primaryServices: [], addonConfigurations: [] }),
    previewCustomerFlexibleAvailability: async () => ({}),
    query: async (sql, params) => {
      capturedSql = sql;
      capturedParams = params;
      return [
        { id: 1, customer_id: 101, booking_code: "BK-OWN-1", event_date: "2026-08-29", event_end_date: "2026-08-29", event_start_time: "10:00", event_end_time: "12:00" },
        { id: 2, customer_id: 202, booking_code: "BK-OTHER-2", event_date: "2026-08-29", event_end_date: "2026-08-29", event_start_time: "14:30", event_end_time: "18:30" }
      ];
    }
  });
  const response = responseRecorder();

  await routeHandler(router, "get", "/customer-service-schedule")({
    authUser: { id: 101 },
    query: { start_date: "2026-08-01", end_date: "2026-08-31" }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(capturedParams, ["2026-08-31", "2026-08-01"]);
  assert.match(capturedSql, /EXISTS\s*\([\s\S]*booking_service_selections/);
  assert.doesNotMatch(capturedSql, /booking_items|sales_order_items/);
  assert.match(capturedSql, /DATE\(b\.event_date\)/);
  assert.match(capturedSql, /'pending', 'confirmed'/);
  assert.equal(response.body.scheduled_events[0].booking_code, "BK-OWN-1");
  assert.equal(response.body.scheduled_events[1].label, "Service Booking");
  assert.equal("booking_code" in response.body.scheduled_events[1], false);
});

test("calendar semantic color remains independent when a date is selected", () => {
  const dashboard = read("public/js/customer/features/dashboard.js");
  const css = read("public/css/style.css");

  assert.match(dashboard, /function customerCalendarSemanticClass[\s\S]*hasScheduledEvents\) return "has-service-booking"[\s\S]*return isPast \? "past-date" : "available"/);
  assert.match(dashboard, /customerCalendarSemanticClass\(state, \{ isPast \}\)[\s\S]*if \(isSelected\)[\s\S]*cls \+= " selected"/);
  assert.match(css, /\.has-service-booking:is\(\.selected, \.is-selected\)[\s\S]*var\(--purple-600\)/);
  assert.match(css, /\.available:is\(\.selected, \.is-selected\)[\s\S]*var\(--success\)/);
  assert.match(css, /\.selected[\s\S]*outline: 2px solid var\(--pink-500\)/);
});

test("calendar details keep Service schedules informational and rental-free", () => {
  const dashboard = read("public/js/customer/features/dashboard.js");
  assert.match(dashboard, /Other bookings do not necessarily make this time unavailable/);
  assert.match(dashboard, /schedule\.is_own \? "Your Booking" : "Service Booking"/);
  assert.match(dashboard, /schedule\.is_own \? `[\s\S]*View Booking/);
  assert.doesNotMatch(dashboard, /customerBookingState\.serviceSchedule[\s\S]{0,300}Rental Booking/);
});

test("trusted Custom Package preview uses the same injected customer availability service", async () => {
  let previewInput;
  const router = createCustomerAvailabilityRoutes({
    requireCustomer: (_req, _res, next) => next(),
    validateSubmittedBookingSelectionIdentity: () => {
      throw new Error("untrusted composition path should not run");
    },
    isAiCheckoutDraftRequest: body => body?.checkout_source === "ai_checkout_draft",
    deriveTrustedAiCheckoutPayload: async () => ({
      packageId: null,
      eventType: "Wedding",
      eventDate: "2099-09-15",
      eventEndDate: "2099-09-15",
      eventStartTime: "14:00",
      eventEndTime: "19:00",
      structuredServices: [{ service_id: 10, _package_service: false }],
      bookingItems: []
    }),
    previewCustomerFlexibleAvailability: async input => {
      previewInput = input;
      return { can_proceed: true };
    }
  });
  const response = responseRecorder();
  await routeHandler(router, "post", "/booking-availability-preview")({
    authUser: { id: 101 },
    body: {
      checkout_source: "ai_checkout_draft",
      ai_checkout_draft_id: "draft-1",
      ai_checkout_draft_version: 1,
      booking: {}
    }
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.can_proceed, true);
  assert.equal(previewInput.eventDate, "2099-09-15");
  assert.equal(previewInput.eventStartTime, "14:00");
  assert.deepEqual(previewInput.structuredServices.map(row => row.service_id), [10]);
  assert.deepEqual(previewInput.serviceAddons, []);
});
