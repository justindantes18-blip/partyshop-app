const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function load(relative, dependencies, environment = {}) {
  const logs = [];
  const context = vm.createContext({
    require: name => { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; },
    process: { env: environment }, module: { exports: {} },
    console: { log: (...args) => logs.push(args), error: (...args) => logs.push(args) }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", relative), "utf8"), context);
  return { exported: context.module.exports, logs };
}

test("MySQL startup promise resolves after probe and releases the connection with pool settings intact", async () => {
  let options;
  let released = 0;
  const handlers = {};
  const pool = { on: (event, callback) => { handlers[event] = callback; }, getConnection: callback => callback(null, { query: (_sql, done) => done(null, [{ session_time_zone: "+00:00" }]), release: () => released++ }) };
  const { exported } = load("db.js", { mysql2: { createPool: value => { options = value; return pool; } } });
  await exported.ready;
  assert.equal(released, 1);
  assert.equal(options.timezone, "Z");
  assert.equal(options.connectionLimit, 10);
  assert.equal(options.connectTimeout, 10000);
  assert.equal(options.queueLimit, 0);
  handlers.connection({ query: (sql, callback) => { assert.equal(sql, "SET time_zone = '+00:00'"); callback(null); } });
});

test("MySQL initialization failure is observable without logging connection details", async () => {
  const error = Object.assign(new Error("private-db-user private-password private-host"), { code: "ECONNREFUSED" });
  const pool = { on() {}, getConnection: callback => callback(error) };
  const { exported, logs } = load("db.js", { mysql2: { createPool: () => pool } });
  await assert.rejects(exported.ready, { code: "ECONNREFUSED" });
  assert.match(JSON.stringify(logs), /ECONNREFUSED/);
  assert.doesNotMatch(JSON.stringify(logs), /private-/);
  let destroyed = false;
  const wrongTimezonePool = { on() {}, getConnection: callback => callback(null, {
    query: (_sql, done) => done(null, [{ session_time_zone: "SYSTEM" }]),
    destroy: () => { destroyed = true; },
    release: () => assert.fail("An invalid startup connection must not be reused")
  }) };
  const wrongTimezone = load("db.js", { mysql2: { createPool: () => wrongTimezonePool } });
  await assert.rejects(wrongTimezone.exported.ready, { code: "DB_TIMEZONE_MISMATCH" });
  assert.equal(destroyed, true);
});

test("session store exposes the original rejected readiness promise for server startup", async () => {
  const error = Object.assign(new Error("private database details"), { code: "ER_TABLEACCESS_DENIED_ERROR" });
  let options;
  class Store { constructor(value) { options = value; } onReady() { return Promise.reject(error); } }
  const { exported, logs } = load("src/config/session-store.js", { "express-session": {}, "express-mysql-session": () => Store, "./session": { SESSION_MAX_AGE: 12345 } });
  await assert.rejects(exported.sessionStoreReady, { code: "ER_TABLEACCESS_DENIED_ERROR" });
  assert.equal(options.schema.tableName, "user_sessions");
  assert.equal(options.expiration, 12345);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(JSON.stringify(logs), /ER_TABLEACCESS_DENIED_ERROR/);
  assert.doesNotMatch(JSON.stringify(logs), /private database details/);
});
