const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const {
  createCustomerFlexibleAvailabilityService,
  serviceStatusMessage,
  customerConflictMessage
} = require("../src/services/booking/customer-flexible-availability");
const {
  SERVICE_TEAM_SCHEDULING_STATUS
} = require("../src/services/booking/service-team-scheduler");
const {
  createTrustedManifestConsistencyEnvelope
} = require("../src/services/booking/trusted-booking-manifest-consistency");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

test("customer preview waits for both event times and invalidates stale requests before debounce", () => {
  const client = read("public/js/customer/app.js");
  assert.match(client, /if \(!eventStartTime \|\| !eventEndTime\)[\s\S]*Choose your event start and end time to check availability/);
  assert.match(client, /customerAvailabilityPreviewController\?\.abort\(\);[\s\S]*customerAvailabilityPreviewSequence \+= 1/);
  assert.match(client, /if \(sequence !== customerAvailabilityPreviewSequence\) return null/);
  assert.match(client, /setTimeout\([\s\S]*750/);
  assert.doesNotMatch(client, /function checkAvailability\(\)\s*\{[^}]*DB\.bookings\(\)/);
});

test("customer schedule messages distinguish known conflicts from technical uncertainty", () => {
  assert.equal(
    serviceStatusMessage(SERVICE_TEAM_SCHEDULING_STATUS.CLEAR),
    "The selected service is available for this schedule."
  );
  assert.match(customerConflictMessage({
    status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
    actionable_transitions: [{ transition: { reason: "direct_event_overlap" } }]
  }), /already scheduled during the selected time/);
  assert.match(customerConflictMessage({
    status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
    actionable_transitions: [{ transition: { reason: "required_arrival_deadline_not_met" } }]
  }), /needs more time between bookings/);
  assert.match(
    serviceStatusMessage(SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY),
    /couldn't confirm this service's availability right now/
  );
});

test("cart, Package configuration, Custom Package output, and rental changes converge on the checkout preview", () => {
  const app = read("public/js/customer/app.js");
  const checkout = read("public/js/customer/features/checkout.js");
  const packageBuilder = read("public/js/customer/features/package-builder.js");
  assert.match(app, /buildTrustedCheckoutSubmissionLines/);
  assert.match(checkout, /queueCustomerFlexibleAvailabilityPreview\(\)/);
  assert.match(packageBuilder, /prepareCustomPackageCheckout[\s\S]*renderCustomerCheckout/);
  assert.match(app, /getSelectedCheckoutAddons/);
  assert.match(app, /selected_variants: packageConfig\.selectedVariants/);
});

test("rental-only checkout keeps its quantity/date-range path and does not require Service Team preview", () => {
  const app = read("public/js/customer/app.js");
  const checkout = read("public/js/customer/features/checkout.js");
  const start = app.indexOf("function buildCustomerAvailabilityPreviewRequest()");
  const end = app.indexOf("\nfunction ", start + 1);
  const context = vm.createContext({
    window: {}, getActiveCheckoutCart: () => [{ inventory_id: 9 }],
    getCheckoutComposition: () => ({ hasBookingItems: true }), isRentalOnlyCart: () => true,
    document: { getElementById() { assert.fail("A plain rental cart must not require service schedule inputs"); } }
  });
  vm.runInContext(app.slice(start, end), context);
  assert.equal(context.buildCustomerAvailabilityPreviewRequest(), null);
  context.window.aiCheckoutDraft = { id: "draft-test" };
  context.document.getElementById = () => ({ value: "" });
  context.dateOnly = value => value;
  let checkedVenue = false;
  context.validateCheckoutStructuredVenue = () => { checkedVenue = true; return {}; };
  assert.equal(context.buildCustomerAvailabilityPreviewRequest(), null);
  assert.equal(checkedVenue, true, "An AI draft still enters service scheduling validation");
  assert.match(checkout, /\$\{!rentalOnly \? `<div id="cco-schedule-preview"/);
  assert.match(app, /if \(!rentalOnly \|\| hasAiCheckoutDraft\) \{[\s\S]*runCustomerFlexibleAvailabilityPreview/);
  assert.match(app, /fetch\("\/api\/check-availability"/);
});

test("one unavailable trusted Package component makes the shared preview unavailable", async () => {
  let manifestRequest;
  const preview = createCustomerFlexibleAvailabilityService({
    now: () => new Date("2026-08-01T00:00:00Z"),
    resolveTrustedBookingManifest: async input => {
      manifestRequest = input;
      return {
        services: [{ service_id: 10 }, { service_id: 20 }],
        rental_items: [{ inventory_id: 30, qty: 50, item_name: "Chair" }],
        physical_items: [],
        trustedStructuredSelections: { services: [] },
        trustedServiceAddons: { items: [] },
        consistency: createTrustedManifestConsistencyEnvelope()
      };
    },
    serviceTeamReservations: {
      checkRequiredTeamsReadOnly: async () => ({
        scheduler_covered: true,
        overall_status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
        teams: [{ team_name: "Photo & Video Team", status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT }]
      })
    },
    query: async sql => sql.includes("FROM inventory")
      ? [{ id: 30, item_name: "Chair", quantity: 100, damaged_quantity: 0, lost_quantity: 0 }]
      : []
  });

  const result = await preview({
    packageId: 7,
    eventType: "Birthday",
    eventDate: "2026-08-29",
    eventStartTime: "13:00",
    eventEndDate: "2026-08-29",
    eventEndTime: "19:00"
  });

  assert.equal(manifestRequest.packageId, 7);
  assert.equal(result.can_proceed, false);
  assert.equal(result.service_schedule.can_proceed, false);
});

test("different Service Teams remain separately visible while any conflict blocks the whole selection", async () => {
  const preview = createCustomerFlexibleAvailabilityService({
    now: () => new Date("2026-08-01T00:00:00Z"),
    resolveTrustedBookingManifest: async () => ({
      services: [{ service_id: 10 }, { service_id: 20 }],
      rental_items: [],
      physical_items: [],
      trustedStructuredSelections: { services: [] },
      trustedServiceAddons: { items: [] },
      consistency: createTrustedManifestConsistencyEnvelope()
    }),
    serviceTeamReservations: {
      checkRequiredTeamsReadOnly: async () => ({
        scheduler_covered: true,
        overall_status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT,
        teams: [
          { team_name: "Photo & Video Team", status: SERVICE_TEAM_SCHEDULING_STATUS.CONFLICT, actionable_transitions: [{ transition: { reason: "direct_event_overlap" } }] },
          { team_name: "Catering Team", status: SERVICE_TEAM_SCHEDULING_STATUS.CLEAR }
        ]
      })
    },
    query: async () => []
  });

  const result = await preview({
    eventDate: "2099-08-29",
    eventStartTime: "13:00",
    eventEndDate: "2099-08-29",
    eventEndTime: "19:00"
  });
  assert.equal(result.can_proceed, false);
  assert.deepEqual(result.service_schedule.teams.map(team => team.team_name), [
    "Photo & Video Team",
    "Catering Team"
  ]);
  assert.equal(result.service_schedule.teams[1].status, SERVICE_TEAM_SCHEDULING_STATUS.CLEAR);
  assert.match(result.service_schedule.message, /already scheduled during the selected time/);
});

test("ORS remains advisory and absent from the authoritative Service Team formula", () => {
  const scheduler = read("src/services/booking/service-team-scheduler.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(scheduler, /team_ready_at/);
  assert.match(scheduler, /preparation_deadline_at/);
  assert.doesNotMatch(`${scheduler}\n${reservations}`, /travel_minutes|required_route|openrouteservice/i);
});
