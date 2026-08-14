const test = require("node:test");
const assert = require("node:assert/strict");

const {
  evaluateServiceEventCompatibility,
  serviceSupportsEvent,
  normalizeServiceEventSelection,
  normalizeCheckoutEventTypeKey
} = require("../src/services/services/service-event-compatibility");

test("trusted Service event mappings fail closed and match the requested event", () => {
  const merienda = {
    service_name: "Merienda",
    category: "Catering",
    applies_to_all_events: 0,
    event_types: ["Birthday", "Kids Party"]
  };
  assert.equal(serviceSupportsEvent(merienda, "Debut"), false);
  assert.equal(serviceSupportsEvent(merienda, "Birthday Party"), true);
  assert.equal(serviceSupportsEvent({ ...merienda, event_types: [] }, "Birthday"), false);
});

test("universal Services support every known event type without mapping rows", () => {
  const photography = { category: "Photography & Video", applies_to_all_events: 1, event_types: [] };
  assert.equal(serviceSupportsEvent(photography, "Debut"), true);
  assert.equal(serviceSupportsEvent(photography, "Wedding"), true);
});

test("Service event selection requires a mapping when all-events is off", () => {
  assert.throws(
    () => normalizeServiceEventSelection({ appliesToAllEvents: 0, eventTypes: [] }),
    /Select at least one event type/
  );
  assert.deepEqual(
    normalizeServiceEventSelection({ appliesToAllEvents: 1, eventTypes: ["Debut"] }),
    { appliesToAllEvents: true, eventTypes: [] }
  );
});

test("Host / Emcee uses authoritative Service event availability", () => {
  const host = {
    service_name: "Maria the Host",
    category: "Host / Emcee",
    applies_to_all_events: 0,
    event_types: ["Birthday", "Wedding"]
  };
  assert.equal(evaluateServiceEventCompatibility(host, "Wedding").supported, true);
  assert.equal(evaluateServiceEventCompatibility(host, "Corporate").supported, false);
  assert.match(evaluateServiceEventCompatibility(host, "Corporate").message, /Maria the Host/);
});

test("Clown / Magician also uses authoritative Service event availability", () => {
  const clown = {
    service_name: "Happy Magic Show",
    category: "Clown / Magician",
    applies_to_all_events: 0,
    event_types: ["Birthday"]
  };
  assert.equal(evaluateServiceEventCompatibility(clown, "Birthday").supported, true);
  assert.equal(evaluateServiceEventCompatibility(clown, "Kids Party").supported, false);
  assert.match(evaluateServiceEventCompatibility(clown, "Wedding").message, /Happy Magic Show/);
});

test("Services without authoritative availability fail closed", () => {
  assert.equal(evaluateServiceEventCompatibility({ category: "Photography & Video" }, "Debut").supported, false);
});

test("event normalization matches safe punctuation and spacing variants", () => {
  assert.equal(normalizeCheckoutEventTypeKey("  Kids' Party "), normalizeCheckoutEventTypeKey("Kids Party"));
});
