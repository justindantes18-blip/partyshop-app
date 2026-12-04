const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const {
  validateEventStartDateTime, strictDateOnly, bookingNoticeMetadata,
  businessDateString, businessTimeString, addDaysToDateOnly
} = require("../src/utils/shared/date-time");
const {
  createBusinessClosureService, withBookingScheduleTransaction, BOOKING_SCHEDULE_LOCK,
  validateScheduleRange
} = require("../src/services/booking/business-closures");
const { createBusinessClosureRoutes } = require("../src/routes/system/business-closure-routes");
const { createCustomerAvailabilityRoutes } = require("../src/routes/booking/customer-availability-routes");
const { createCustomerFlexibleAvailabilityService } = require("../src/services/booking/customer-flexible-availability");
const { createPreparedBookingCheckoutRevalidator } = require("../src/services/checkout/prepared-booking-checkout");
const { createBookingInTransactionFactory } = require("../src/services/booking/booking-creation");
const { createBookingConflictEvidenceService } = require("../src/services/booking/booking-conflict-evidence");
const { createEvidenceHash, buildCompactConflictInput, createBookingConflictAi } = require("../src/services/ai/booking-conflicts/booking-conflict-ai");

const now = new Date("2099-11-08T05:00:00Z"); // 13:00 Manila
for (const [time, allowed] of [["14:00", false], ["16:59", false], ["17:00", true], ["18:00", true]]) {
  test(`Manila 13:00 server time: ${time} is ${allowed ? "allowed" : "rejected"}`, () => {
    assert.equal(validateEventStartDateTime("2099-11-08", time, now) === "", allowed);
  });
}
for (const [instant, date, time, allowed] of [
  ["2099-11-08T13:00:00Z", "2099-11-09", "01:00", true],
  ["2099-11-08T13:00:00Z", "2099-11-09", "00:59", false],
  ["2099-12-31T14:00:00Z", "2100-01-01", "02:00", true],
  ["2099-11-30T14:00:00Z", "2099-12-01", "02:00", true],
  ["2099-11-08T05:00:00.001Z", "2099-11-08", "17:00", false]
]) test(`advance notice crosses boundaries: ${instant} / ${date} ${time}`, () => {
  assert.equal(validateEventStartDateTime(date, time, new Date(instant)) === "", allowed);
});
for (const [date, time] of [["2099-02-29", "12:00"], ["2100-02-29", "12:00"], ["2099-04-31", "12:00"], ["2099-11-08Z", "17:00"], ["2099-11-08", "24:00"], ["2099-11-08", "17:00Z"], ["2099-11-08", "17:00:99"]]) {
  test(`invalid schedule rejected: ${date} ${time}`, () => assert.notEqual(validateEventStartDateTime(date, time, now), ""));
}
test("real leap day and rounded server cutoff metadata", () => {
  assert.equal(strictDateOnly("2104-02-29"), "2104-02-29");
  assert.deepEqual(bookingNoticeMetadata(new Date("2099-11-08T15:59:01Z")), {
    server_now: "2099-11-08T15:59:01.000Z", business_timezone: "Asia/Manila", minimum_notice_minutes: 240,
    earliest_start_date: "2099-11-09", earliest_start_time: "04:00"
  });
});

// In-memory transactional adapter: no production records or schema are touched.
function fixture() {
  const state = { closures: [], bookings: [], locks: [], sql: [] };
  let tail = Promise.resolve();
  let clock = now;
  async function query(sql, params) {
    state.sql.push({ sql, params });
    if (sql.includes("FROM business_closures")) {
      if (sql.includes("WHERE id = ?")) return state.closures.filter(row => row.id === params[0]);
      const rows = state.closures.filter(row => row.start_date <= params[0] && row.end_date >= params[1] && (!sql.includes("AND is_active = 1") || row.is_active));
      return rows.map(row => sql.includes(", id, reason, is_active") ? { ...row } : { start_date: row.start_date, end_date: row.end_date });
    }
    if (sql.includes("FROM bookings b")) return state.bookings.filter(row => row.event_date <= params[0] && row.event_end_date >= params[1]);
    if (sql.startsWith("INSERT INTO business_closures")) {
      const id = state.closures.length + 1;
      state.closures.push({ id, start_date: params[0], end_date: params[1], reason: params[2], is_active: params[3], created_by: params[4] });
      return { insertId: id };
    }
    if (sql.startsWith("UPDATE business_closures")) {
      Object.assign(state.closures.find(row => row.id === params[4]), { start_date: params[0], end_date: params[1], reason: params[2], is_active: params[3] });
      return { affectedRows: 1 };
    }
    throw new Error(`Unexpected test query: ${sql}`);
  }
  function transaction(work, options) {
    assert.deepEqual(options.advisoryLocks, [BOOKING_SCHEDULE_LOCK]);
    state.locks.push(options.advisoryLocks);
    const run = tail.then(async () => {
      const snapshot = structuredClone({ closures: state.closures, bookings: state.bookings });
      try { return await work({}); } catch (error) { Object.assign(state, snapshot); throw error; }
    });
    tail = run.catch(() => {});
    return run;
  }
  const service = createBusinessClosureService({ query, txQuery: (_conn, sql, params) => query(sql, params), transaction, now: () => clock });
  return { state, service, query, transaction, setNow: value => { clock = value; } };
}
const owner = { id: 7, role: "owner" };
const closure = (start = "2099-11-20", end = start) => ({ start_date: start, end_date: end, reason: "Private operations note", is_active: true });

test("single/range closures reject duplicate and intersecting activation, allow adjacent ranges", async () => {
  const { service } = fixture();
  await service.save(closure("2099-11-20", "2099-11-22"), owner);
  await assert.rejects(service.save(closure("2099-11-20"), owner), { code: "CLOSURE_OVERLAP" });
  await assert.rejects(service.save(closure("2099-11-22", "2099-11-24"), owner), { code: "CLOSURE_OVERLAP" });
  await service.save(closure("2099-11-23"), { id: 8, role: "admin" });
});
test("editing, deactivation, and reactivation preserve the original creator", async () => {
  const { service, state } = fixture();
  const saved = await service.save(closure(), owner);
  await service.save({ ...closure(), is_active: false }, { id: 8, role: "admin" }, saved.id);
  assert.deepEqual((await service.availability("2099-11-20", "2099-11-20")).closures, []);
  await service.assertNewBooking({ startDate: "2099-11-20", startTime: "17:00" });
  await service.save(closure("2099-11-21"), owner, saved.id);
  assert.equal(state.closures[0].created_by, owner.id);
  assert.equal(state.closures[0].start_date, "2099-11-21");
});
test("strict dates, bounded ranges, historical changes and malformed status are rejected", async () => {
  const { service, state } = fixture();
  for (const input of [closure("2099-02-30"), closure("2099-11-22", "2099-11-20"), closure("2099-11-20", "2101-01-01"), closure("2099-11-07"), { ...closure(), is_active: "false" }, { ...closure(), reason: "x".repeat(256) }]) {
    await assert.rejects(service.save(input, owner), error => error.statusCode === 400);
  }
  assert.equal(state.closures.length, 0);
  assert.throws(() => validateScheduleRange("2099-11-20T00:00:00Z", "2099-11-20"));
});
test("existing booking conflicts block closure activation without changing bookings", async () => {
  const { service, state } = fixture();
  state.bookings.push({ id: 3, event_date: "2099-11-19", event_end_date: "2099-11-21", private_name: "Do not disclose" });
  await assert.rejects(service.save(closure(), owner), error => error.code === "CLOSURE_BOOKING_CONFLICT" && !error.message.includes("Do not disclose"));
  assert.equal(state.closures.length, 0);
  assert.equal(state.bookings.length, 1);
});
test("closed day and interior multi-day overlap block new bookings, open dates remain bookable", async () => {
  const { service } = fixture();
  await service.save(closure(), owner);
  for (const [startDate, endDate] of [["2099-11-20", "2099-11-20"], ["2099-11-19", "2099-11-21"]]) {
    await assert.rejects(service.assertNewBooking({ startDate, startTime: "17:00", endDate }), { code: "BUSINESS_CLOSED", statusCode: 409 });
  }
  await service.assertNewBooking({ startDate: "2099-11-21", startTime: "17:00" });
});
test("server time and closure changes invalidate a stale, uncommitted checkout", async () => {
  const { service, setNow } = fixture();
  const request = { startDate: "2099-11-08", startTime: "17:00" };
  await service.assertNewBooking(request);
  setNow(new Date(now.getTime() + 1));
  await assert.rejects(service.assertNewBooking(request), { code: "BOOKING_ADVANCE_NOTICE" });
  await service.save(closure(), owner);
  await assert.rejects(service.assertNewBooking({ startDate: "2099-11-20", startTime: "17:00" }), { code: "BUSINESS_CLOSED" });
});
for (const first of ["booking", "closure"]) test(`simultaneous closure and booking: ${first} wins, the other rolls back`, async () => {
  const { service, state, transaction } = fixture();
  const booking = () => withBookingScheduleTransaction(async connection => {
    await service.assertNewBooking({ startDate: "2099-11-20", startTime: "17:00" }, { connection });
    state.bookings.push({ id: 1, event_date: "2099-11-20", event_end_date: "2099-11-20" });
  }, transaction);
  const close = () => service.save(closure(), owner);
  const results = await Promise.allSettled(first === "booking" ? [booking(), close()] : [close(), booking()]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[1].status, "rejected");
  assert.equal(state.bookings.length + state.closures.length, 1);
  assert.equal(state.locks.length, 2);
});
test("simultaneous duplicate closure requests commit once", async () => {
  const { service, state } = fixture();
  const result = await Promise.allSettled([service.save(closure(), owner), service.save(closure(), owner)]);
  assert.equal(result.filter(row => row.status === "fulfilled").length, 1);
  assert.equal(state.closures.length, 1);
});

async function serve(t, router) {
  const app = express(); app.use(express.json()); app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
test("HTTP closure authorization, public privacy, and owner/admin writes", async t => {
  const { service } = fixture();
  const base = await serve(t, createBusinessClosureRoutes({ service, authorize(req, res, next) {
    const role = req.headers["x-test-role"];
    if (!role) return res.status(401).end();
    if (role === "customer") return res.status(403).end();
    req.authUser = { id: 7, role }; next();
  } }));
  const send = (role, method = "POST", path = "", body = closure()) => fetch(`${base}/shop-settings/closures${path}`, { method, headers: { "Content-Type": "application/json", ...(role ? { "x-test-role": role } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
  for (const [role, code] of [[null, 401], ["customer", 403], ["staff", 403], ["owner", 201]]) assert.equal((await send(role)).status, code);
  assert.equal((await send("admin", "PUT", "/1", { ...closure(), is_active: false })).status, 200);
  assert.equal((await send("owner", "PUT", "/1")).status, 200);
  const range = "?start_date=2099-11-20&end_date=2099-11-21";
  const staff = await (await send("staff", "GET", range)).json();
  assert.equal(staff.closures[0].reason, closure().reason);
  const publicResponse = await fetch(`${base}/shop-settings/availability${range}`);
  assert.equal(publicResponse.headers.get("cache-control"), "no-store");
  const publicData = await publicResponse.json();
  assert.deepEqual(Object.keys(publicData.closures[0]).sort(), ["end_date", "start_date"]);
  assert.equal(publicData.minimum_notice_minutes, 240);
  assert.equal((await fetch(`${base}/shop-settings/availability?start_date=2099-02-30&end_date=2099-03-01`)).status, 400);
});
test("actual HTTP preview rejects manipulated regular and AI schedules before resource checks", async t => {
  const preview = createCustomerFlexibleAvailabilityService({ now: () => now, query: async () => [],
    resolveTrustedBookingManifest: async () => { throw new Error("Must reject before catalogue checks"); },
    serviceTeamReservations: { checkRequiredTeamsReadOnly: async () => assert.fail("Must not reach teams") }
  });
  const base = await serve(t, createCustomerAvailabilityRoutes({ requireCustomer: (req, _res, next) => { req.authUser = { id: 7 }; next(); },
    validateSubmittedBookingSelectionIdentity: () => ({ primaryServices: [], addonConfigurations: [] }),
    previewCustomerFlexibleAvailability: preview,
    isAiCheckoutDraftRequest: body => Boolean(body.ai),
    deriveTrustedAiCheckoutPayload: async () => ({ eventDate: "2099-11-08", eventStartTime: "14:00", eventEndDate: "2099-11-08", eventEndTime: "18:00", structuredServices: [], bookingItems: [] }),
    logServerError: () => {}
  }));
  for (const body of [{ event_date: "2099-11-08", event_start_time: "14:00", event_end_date: "2099-11-08", event_end_time: "18:00", server_now: "2098-01-01", minimum_notice_minutes: 0 }, { ai: true }]) {
    const response = await fetch(`${base}/booking-availability-preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /at least 4 hours/);
  }
});
test("actual creation factory and prepared-checkout revalidator reject near starts", async () => {
  const near = new Date(Date.now() + 3600000);
  const booking = { id: 1, customer_id: 7, status: "awaiting_payment", payment_status: "unpaid", amount_paid: 0, venue: "Existing venue", event_date: businessDateString(near), event_end_date: addDaysToDateOnly(businessDateString(near), 1), event_start_time: businessTimeString(near), event_end_time: "23:59" };
  const connection = { query() { assert.fail("Too-close bookings must fail before writes or capacity changes"); } };
  const create = createBookingInTransactionFactory({});
  await assert.rejects(create(connection, { booking, trustedStructuredSelections: { services: [] }, trustedServiceAddons: [] }), { code: "BOOKING_ADVANCE_NOTICE" });
  const revalidate = createPreparedBookingCheckoutRevalidator({ parseBookingJsonValue: JSON.parse });
  await assert.rejects(revalidate(connection, { bookingId: 1, customerId: 7, lockedBooking: booking }), { code: "BOOKING_ADVANCE_NOTICE" });
});
test("confirmed historical AI conflict evidence includes closures without lead-time revalidation", async () => {
  const target = { id: 1, status: "confirmed", event_date: "2020-01-01", event_end_date: "2020-01-01", event_start_time: "17:00", event_end_time: "18:00" };
  const load = createBookingConflictEvidenceService({ query: async sql => sql.includes("FROM business_closures") ? [{ start_date: "2020-01-01", end_date: "2020-01-01" }] : sql.includes("LIMIT 100") ? [target] : [], loadTiming: async () => ({ status: "not_applicable" }) });
  const evidence = await load({ booking_id: 1 });
  assert.equal(evidence.evaluated_count, 1);
  assert.equal(evidence.not_applicable_count, 1);
  assert.equal(evidence.business_availability[0].status, "closed");
  const closed = { affected_booking: target, business_availability: { ...evidence.business_availability[0], reason: "private" } };
  const open = { ...closed, business_availability: { status: "open", closures: [] } };
  assert.notEqual(createEvidenceHash(closed), createEvidenceHash(open));
  assert.equal(JSON.stringify(buildCompactConflictInput(closed)).includes("private"), false);
  const ai = createBookingConflictAi({ aiEnabled: false, callOpenAI: () => assert.fail("AI must remain optional") });
  assert.equal((await ai.analyzeOneConflict(closed)).status, "disabled");
});

for (const state of [{ status: "confirmed" }, { status: "pending" }, { status: "awaiting_payment", paymongo_checkout_id: "active-provider-session" }]) test(`prepared validator preserves ${state.paymongo_checkout_id || state.status} payment lifecycle near start`, async () => {
  const revalidate = createPreparedBookingCheckoutRevalidator({ parseBookingJsonValue: JSON.parse });
  const booking = { id: 1, customer_id: 7, payment_status: "unpaid", amount_paid: 0, venue: "Existing venue", event_date: "2020-01-01", event_start_time: "10:00", event_end_date: "2020-01-01", event_end_time: "12:00", ...state };
  const connection = { query(sql, _params, callback) { assert.match(sql, /FROM booking_items/); callback(new Error("Existing resource revalidation reached")); } };
  await assert.rejects(revalidate(connection, { bookingId: 1, customerId: 7, lockedBooking: booking }), /Existing resource revalidation reached/);
});


test("closure reasons stay parameterized and an old closure cannot be edited", async () => {
  const { service, state, setNow } = fixture();
  const reason = "Owner's note <script>private</script>";
  const saved = await service.save({ ...closure(), reason }, owner);
  const insert = state.sql.find(row => row.sql.startsWith("INSERT INTO business_closures"));
  assert.equal(insert.sql.includes(reason), false);
  assert.equal(insert.params[2], reason);
  setNow(new Date("2099-11-21T00:00:00Z"));
  await assert.rejects(service.save({ ...closure("2099-11-22"), is_active: false }, owner, saved.id), { code: "HISTORICAL_CLOSURE" });
});

test("missing closure data fails closed for new bookings and public errors hide SQL details", async t => {
  const service = createBusinessClosureService({ now: () => now, query: async () => { throw new Error("SQL private connection details"); } });
  await assert.rejects(service.assertNewBooking({ startDate: "2099-11-20", startTime: "17:00" }), /SQL private/);
  const base = await serve(t, createBusinessClosureRoutes({ service }));
  const response = await fetch(`${base}/shop-settings/availability?start_date=2099-11-20&end_date=2099-11-20`);
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /SQL private/);
});


test("simultaneous duplicate inactive closure requests also commit once", async () => {
  const { service, state } = fixture();
  const input = { ...closure(), is_active: false };
  const result = await Promise.allSettled([service.save(input, owner), service.save(input, owner)]);
  assert.equal(result.filter(row => row.status === "fulfilled").length, 1);
  assert.equal(result.find(row => row.status === "rejected").reason.code, "CLOSURE_DUPLICATE");
  assert.equal(state.closures.length, 1);
});
