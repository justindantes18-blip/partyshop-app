const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = path => fs.readFileSync(require("node:path").join(__dirname, "..", path), "utf8");
function frontendFixture() {
  let tick = 0;
  const events = new Map();
  const context = vm.createContext({ Date, Set, Map, Object, String, Number, Math,
    window: { performance: { now: () => tick }, addEventListener() {} },
    document: { addEventListener: (name, fn) => events.set(name, fn), dispatchEvent: () => {} },
    CustomEvent: class { constructor(type) { this.type = type; } }, fetch: async () => { throw new Error("No implicit browser clock or network fallback"); }
  });
  vm.runInContext(read("public/js/shared/business-availability.js"), context);
  const availability = context.window.BusinessAvailability;
  const accept = (closures = [], instant = "2099-11-08T05:00:00Z") => availability.accept({ server_now: instant, start_date: "2099-11-01", end_date: "2099-11-30", closures });
  return { context, availability, accept, events, advance: amount => { tick += amount; } };
}
test("customer times use server Manila cutoff, never the browser's wall clock", () => {
  const { availability, accept, advance } = frontendFixture();
  accept();
  assert.equal(availability.validate("2099-11-08", "16:59").ok, false);
  assert.equal(availability.validate("2099-11-08", "17:00").ok, true);
  assert.equal(availability.validate("2099-11-09", "00:00").ok, true);
  advance(1);
  assert.equal(availability.validate("2099-11-08", "17:00").ok, false);
  assert.equal(availability.timing().time, "17:01");
});
test("today becomes unavailable when the server cutoff crosses midnight", () => {
  const { availability, accept } = frontendFixture();
  accept([], "2099-11-08T12:00:01Z");
  assert.equal(availability.timing().date, "2099-11-09");
  assert.equal(availability.validate("2099-11-08", "23:59").ok, false);
  assert.equal(availability.validate("2099-11-09", "00:01").ok, true);
});
test("disabled dates include whole ranges, and deactivation clears cached dates", () => {
  const { availability, accept } = frontendFixture();
  accept([{ start_date: "2099-11-20", end_date: "2099-11-22" }]);
  assert.deepEqual(Array.from(availability.disabledDates()), ["2099-11-20", "2099-11-21", "2099-11-22"]);
  assert.equal(availability.validate("2099-11-19", "18:00", "2099-11-23").ok, false);
  accept([]);
  assert.equal(availability.disabledDates().length, 0);
  assert.equal(availability.validate("2099-11-20", "18:00").ok, true);
});
test("realtime invalidates cached restrictions without clearing a customer's cart", () => {
  const { availability, accept, context, events } = frontendFixture();
  context.window.cart = [{ service_id: 1, qty: 1 }];
  accept();
  events.get("partyshop:realtime")({ detail: { type: "business_closures.changed" } });
  assert.equal(availability.covering("2099-11-20"), undefined);
  assert.equal(context.window.cart.length, 1);
  assert.equal(availability.validate("2099-11-20", "18:00").ok, false);
});
test("customer calendar retains own bookings on closed days and does not mark all bookings unavailable", () => {
  const source = read("public/js/customer/features/dashboard.js");
  const start = source.indexOf("function serviceScheduleTouchesDate");
  const end = source.indexOf("function renderCustomerCalendarDetails", start);
  const context = vm.createContext({ dateOnly: x => x, customerBookingState: {
    serviceSchedule: [{ event_date: "2099-11-20", event_end_date: "2099-11-20", is_own: true }],
    closures: [{ start_date: "2099-11-20", end_date: "2099-11-20" }]
  } });
  vm.runInContext(source.slice(start, end), context);
  let state = context.getCustomerCalendarDateState("2099-11-20");
  assert.equal(state.hasOwnEvent, true);
  assert.equal(state.eventOpen, false);
  assert.equal(context.customerCalendarSemanticClass(state), "shop-closed");
  assert.ok(context.getCustomerCalendarDateLabels(state).some(label => label.text === "Your Booking"));
  assert.ok(context.getCustomerCalendarDateLabels(state).some(label => label.text === "Shop Closed"));
  context.customerBookingState.closures = [];
  state = context.getCustomerCalendarDateState("2099-11-20");
  assert.equal(state.eventOpen, true);
  assert.equal(context.customerCalendarSemanticClass(state), "has-service-booking");
});
test("checkout picker reuses disabled dates, min times and event-only restrictions", () => {
  const { context, availability, accept } = frontendFixture();
  accept([{ start_date: "2099-11-20", end_date: "2099-11-20" }]);
  const source = read("public/js/customer/features/checkout.js");
  vm.runInContext(source.slice(source.indexOf("function isEventScheduleDateInput"), source.indexOf("async function loadCheckoutCalendarMonth")), context);
  const event = context.getCheckoutDateConstraints({ id: "cco-date", min: "2000-01-01" });
  assert.equal(event.minDate, availability.timing().date);
  assert.deepEqual(Array.from(event.disabledDates), ["2099-11-20"]);
  const sale = context.getCheckoutDateConstraints({ id: "sale-pickup-date", min: "2099-11-08" });
  assert.equal(sale.disabledDates.length, 0);
  assert.equal(sale.minDate, "2099-11-08");
});
test("Shop Settings closure form renders role-aware controls and internal-note labeling", () => {
  const source = read("public/js/admin/features/ops-config.js");
  const snippet = source.slice(source.indexOf("function renderBusinessClosureSettings"), source.indexOf("function loadBusinessClosures"));
  const context = vm.createContext({ canEditBusinessSchedulingConfiguration: () => false });
  vm.runInContext(snippet, context);
  assert.doesNotMatch(context.renderBusinessClosureSettings(), /id="businessClosureForm"/);
  context.canEditBusinessSchedulingConfiguration = () => true;
  assert.match(context.renderBusinessClosureSettings(), /id="businessClosureForm"/);
  assert.match(context.renderBusinessClosureSettings(), /Reason for closing \(optional\)/);
  assert.doesNotMatch(context.renderBusinessClosureSettings(), /\bstyle=|\bonclick=/);
});
test("admin calendar displays closure and booking counts separately", async () => {
  const source = read("public/js/admin/features/ops-booking-desk.js");
  const snippet = source.slice(source.indexOf("let bookingCalendarRenderVersion"), source.indexOf("function setupCalendarControls"));
  const nodes = { "#bookingCalendar": {}, "#calendarMonthLabel": {} };
  const context = vm.createContext({ $: id => nodes[id], window: { BusinessAvailability: { load: async () => ({ closures: [{ start_date: "2099-11-20", end_date: "2099-11-20" }] }) } },
    appState: { calendarDate: new Date(2099, 10, 1), data: { bookings: [{ event_date: "2099-11-20", event_end_date: "2099-11-20", status: "confirmed" }] } },
    normalize: value => value, firstValue: (row, keys, fallback) => keys.map(key => row[key]).find(Boolean) || fallback,
    toDate: value => value ? new Date(`${value}T00:00:00`) : null,
    dateKey: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  });
  vm.runInContext(snippet, context);
  await context.renderBookingCalendar();
  assert.match(nodes["#bookingCalendar"].innerHTML, /shop-closed[^]*data-date="2099-11-20"[^]*Shop Closed<\/small><small>1 booking/);
});
