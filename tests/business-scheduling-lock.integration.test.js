const test = require("node:test");
const assert = require("node:assert/strict");

test("read-only MySQL integration: scheduling lock waits, rolls back, and releases safely", {
  skip: process.env.PARTYSHOP_READ_ONLY_LOCK_TEST !== "1"
}, async () => {
  // Opt-in only. No fixture rows, migrations, DDL, inserts, updates or deletes.
  require("dotenv").config({ quiet: true });
  const db = require("../db");
  const { withDbTransaction } = require("../src/database/transaction");
  const { transactionQuery } = require("../src/database/query");
  await db.ready;
  const { businessClosures } = require("../src/services/booking/business-closures");
  const { businessDateString, addDaysToDateOnly } = require("../src/utils/shared/date-time");
  const today = businessDateString();
  const availability = await businessClosures.availability(today, addDaysToDateOnly(today, 30));
  assert.equal(availability.minimum_notice_minutes, 240);
  for (const row of availability.closures) assert.deepEqual(Object.keys(row).sort(), ["end_date", "start_date"]);
  const name = `partyshop:schedule-test:${process.pid}`;
  let releaseFirst;
  let firstLocked;
  const gate = new Promise(resolve => { releaseFirst = resolve; });
  const acquired = new Promise(resolve => { firstLocked = resolve; });
  const order = [];
  const first = withDbTransaction(async connection => {
    order.push("first"); firstLocked();
    const rows = await transactionQuery(connection, "SELECT @@session.time_zone AS zone");
    assert.equal(rows[0].zone, "+00:00");
    await gate;
  }, { advisoryLocks: [name] });
  await acquired;
  let secondEntered = false;
  const second = withDbTransaction(async () => { secondEntered = true; order.push("second"); }, { advisoryLocks: [name] });
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(secondEntered, false);
  } finally { releaseFirst(); }
  await Promise.all([first, second]);
  assert.deepEqual(order, ["first", "second"]);
  await assert.rejects(withDbTransaction(async () => { throw new Error("Intentional rollback"); }, { advisoryLocks: [name] }), /Intentional rollback/);
  await withDbTransaction(async connection => {
    const rows = await transactionQuery(connection, "SELECT IS_USED_LOCK(?) AS holder, CONNECTION_ID() AS current_connection", [name]);
    assert.equal(Number(rows[0].holder), Number(rows[0].current_connection));
  }, { advisoryLocks: [name] });
  await new Promise((resolve, reject) => db.end(error => error ? reject(error) : resolve()));
});
