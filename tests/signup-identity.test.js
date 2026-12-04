const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcrypt");
const fs = require("node:fs");
const path = require("node:path");

// Never connect to the real database or send email in automated tests.
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
process.env.SESSION_SECRET = "signup-automated-test-secret-only";
const { createSignupRoutes, MAX_IMAGE_BYTES } = require("../src/routes/auth/signup-routes");
const { verifySignupIdentity, UNAVAILABLE } = require("../src/services/auth/face-verification-service");
const { applyGlobalSecurityHeaders, protectAuthenticatedApiWritesByOrigin } = require("../src/middleware/security");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

async function fixture(t, overrides = {}) {
  const accounts = [];
  const sql = [];
  const emails = [];
  const store = new session.MemoryStore();
  let clock = Date.now();
  const state = { result: { success: true, verified: true, result: "MATCH" }, comparisons: 0 };
  const app = express();
  app.use(applyGlobalSecurityHeaders);
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, store, resave: false, saveUninitialized: false }));
  app.use(protectAuthenticatedApiWritesByOrigin);
  app.use((req, res, next) => {
    res.once("finish", () => { state.lastRequest = req; });
    next();
  });
  app.use("/api", createSignupRoutes({
    now: () => clock,
    dbQuery: async (query, params) => { sql.push(query); return accounts.filter(row => row.email === params[0]); },
    transactionQuery: async (connection, query, params) => {
      sql.push(query);
      if (query.startsWith("SELECT")) return accounts.filter(row => row.email === params[0]);
      assert.match(query, /^INSERT INTO users/);
      accounts.push({ id: accounts.length + 1, full_name: params[0], email: params[1], password: params[2] });
      return { insertId: accounts.length };
    },
    withDbTransaction: async (work, options) => {
      assert.match(options.advisoryLocks[0], /^signup:/);
      if (state.beforeInsert) state.beforeInsert();
      return work({});
    },
    transporter: { async sendMail(message) { emails.push(message); } },
    verifySignupIdentity: async images => {
      state.comparisons++; state.images = images;
      state.buffers = Object.values(images).map(file => file.buffer);
      return state.result;
    },
    ...overrides
  }));
  const server = await new Promise(resolve => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = "";
  async function request(route, body, options = {}) {
    const headers = { Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...options.headers };
    if (!(body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(base + "/api" + route, { method: "POST", headers, body: body instanceof FormData ? body : JSON.stringify(body || {}) });
    if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  async function pending() {
    const sessions = await new Promise((resolve, reject) => store.all((error, data) => error ? reject(error) : resolve(data)));
    return Object.values(sessions).find(value => value.pendingSignup)?.pendingSignup;
  }
  const details = { full_name: "Signup Test", email: "signup@example.test", password: "test-password-123" };
  const start = () => request("/signup", details);
  const code = () => emails.at(-1).text.match(/code is (\d{6})/)[1];
  const email = () => request("/signup/verify-email", { code: code() });
  return { accounts, sql, state, request, pending, start, email, code, emails, details, advance: ms => { clock += ms; } };
}

function images({ missing, extra, size, mime = "image/png", invalid = false, consent = "1" } = {}) {
  const data = invalid ? Buffer.from("invalid") : Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(size || 20)]);
  const form = new FormData();
  if (consent !== null) form.append("identity_consent", consent);
  for (const name of ["government_id", "selfie"]) if (name !== missing) form.append(name, new Blob([data], { type: mime }), name + ".png");
  if (extra) form.append("verified", "true");
  return form;
}

test("signup validates details, hashes password, sends protected email OTP and creates no account", async t => {
  const f = await fixture(t);
  assert.equal((await f.request("/signup", { ...f.details, password: "short" })).status, 400);
  assert.equal((await f.start()).body.step, "email");
  const state = await f.pending();
  assert.equal(state.emailVerified, false);
  assert.equal(await bcrypt.compare(f.details.password, state.passwordHash), true);
  assert.equal(state.passwordHash.split("$")[2], "10");
  assert.ok(!JSON.stringify(state).includes(f.details.password));
  assert.ok(!JSON.stringify(state).includes(f.code()));
  assert.equal(f.accounts.length, 0);
  assert.equal(f.sql.some(query => /INSERT/.test(query)), false);
});

test("identity rejects absent/expired pending signup and browser-forged email verification", async t => {
  const f = await fixture(t);
  assert.equal((await f.request("/signup/verify-identity", images())).status, 400);
  await f.start();
  assert.equal((await f.request("/signup/verify-identity", { emailVerified: true, verified: true })).status, 403);
  f.advance(30 * 60 * 1000);
  assert.equal((await f.request("/signup/verify-identity", images())).status, 400);
  assert.equal(f.state.comparisons, 0);
  assert.equal(f.accounts.length, 0);
});

test("OTP incorrect, expiry, resend cooldown and one-time completion", async t => {
  const f = await fixture(t);
  await f.start();
  assert.equal((await f.request("/signup/verify-email", { code: "wrong" })).status, 400);
  assert.equal((await f.request("/signup/resend-email")).status, 429);
  f.advance(10 * 60 * 1000);
  assert.equal((await f.email()).status, 400);
  assert.equal((await f.request("/signup/resend-email")).status, 200);
  assert.equal((await f.email()).body.step, "identity");
  const state = await f.pending();
  assert.equal(state.emailVerified, true);
  assert.equal(state.otpHash, undefined);
  assert.equal(f.accounts.length, 0);
});

test("five incorrect OTPs stop further guesses", async t => {
  const f = await fixture(t); await f.start();
  for (let i = 0; i < 5; i++) assert.equal((await f.request("/signup/verify-email", { code: "000000" })).status, 400);
  assert.equal((await f.email()).status, 429);
  assert.equal((await f.pending()).emailVerified, false);
});

for (const [name, options, status] of [
  ["missing ID", { missing: "government_id" }, 400], ["missing selfie", { missing: "selfie" }, 400],
  ["oversized", { size: MAX_IMAGE_BYTES + 1 }, 413], ["unsupported MIME", { mime: "text/plain" }, 400],
  ["bad content", { invalid: true }, 400], ["extra browser verification field", { extra: true }, 400]
]) test(`identity rejects ${name} without comparison or INSERT`, async t => {
  const f = await fixture(t); await f.start(); await f.email();
  assert.equal((await f.request("/signup/verify-identity", images(options))).status, status);
  assert.equal(f.state.comparisons, 0); assert.equal(f.accounts.length, 0);
});

for (const [name, alter] of [
  ["missing", form => form.delete("identity_consent")],
  ["false", form => form.set("identity_consent", "false")],
  ["zero", form => form.set("identity_consent", "0")],
  ["empty", form => form.set("identity_consent", "")],
  ["true", form => form.set("identity_consent", "true")],
  ["whitespace", form => form.set("identity_consent", "1 ")],
  ["oversized", form => form.set("identity_consent", "1".repeat(100))],
  ["duplicate", form => form.append("identity_consent", "1")],
  ["array", form => { form.delete("identity_consent"); form.append("identity_consent[]", "1"); }],
  ["object", form => { form.delete("identity_consent"); form.append("identity_consent[value]", "1"); }],
  ["unexpected name", form => { form.delete("identity_consent"); form.append("consent", "1"); }],
  ["additional text", form => form.append("verified", "1")]
]) test(`${name} consent is rejected before verification and INSERT`, async t => {
  const f = await fixture(t); await f.start(); await f.email();
  const form = images(); alter(form);
  const response = await f.request("/signup/verify-identity", form);
  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Consent is required to continue Identity Verification.");
  assert.equal(f.state.comparisons, 0); assert.equal(f.accounts.length, 0);
  assert.equal(f.sql.some(query => /^INSERT/.test(query)), false);
  assert.equal((await f.pending()).emailVerified, true);
  assert.doesNotMatch(JSON.stringify(await f.pending()), /consent/);
});

for (const [name, result, status] of [
  ["NOT MATCH", { success: true, verified: false, result: "NOT_MATCH" }, 422],
  ["no face", { success: false, verified: false, code: "FACE_NOT_DETECTED", message: "Please retake the photo." }, 422],
  ["multiple selfie faces", { success: false, verified: false, code: "MULTIPLE_SELFIE_FACES", message: "Only one person should appear in the selfie." }, 422],
  ["offline", { success: false, verified: false, code: "SERVICE_UNAVAILABLE", message: UNAVAILABLE }, 503]
]) test(`${name} fails closed and permits retry`, async t => {
  const f = await fixture(t); await f.start(); await f.email(); f.state.result = result;
  const response = await f.request("/signup/verify-identity", images());
  assert.equal(response.status, status); assert.equal(f.accounts.length, 0);
  assert.equal((await f.pending()).emailVerified, true);
  assert.equal(f.state.images.selfie.buffer, undefined);
  assert.equal(f.state.images.government_id.buffer, undefined);
  assert.ok(f.state.buffers.every(buffer => buffer.every(byte => byte === 0)));
  assert.doesNotMatch(JSON.stringify(await f.pending()), /consent/);
});

for (const [name, fetchImpl] of [
  ["timeout", (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("private timeout")));
  })],
  ["invalid payload", async () => new Response("not JSON")],
  ["oversized payload", async () => new Response("x".repeat(4097))],
  ["untrusted result", async () => new Response(JSON.stringify({ success: true, verified: true, result: "NOT_MATCH" }))]
]) test(`Python ${name} fails closed with safe retry and buffer cleanup`, async t => {
  let uploaded;
  let buffers;
  const f = await fixture(t, { verifySignupIdentity: input => {
    uploaded = input; buffers = Object.values(input).map(file => file.buffer);
    return verifySignupIdentity(input, { fetchImpl, timeoutMs: 20 });
  } });
  await f.start(); await f.email();
  const response = await f.request("/signup/verify-identity", images());
  assert.equal(response.status, 503); assert.equal(response.body.message, UNAVAILABLE);
  assert.equal(f.accounts.length, 0); assert.equal(f.sql.some(query => /^INSERT/.test(query)), false);
  assert.equal((await f.pending()).emailVerified, true);
  assert.ok(Object.values(uploaded).every(file => file.buffer === undefined));
  assert.ok(buffers.every(buffer => buffer.every(byte => byte === 0)));
});

test("Python connection failure creates no account and recovery permits retry", async t => {
  let available = false;
  const f = await fixture(t, {
    verifySignupIdentity: input => verifySignupIdentity(input, { environment: { FACE_VERIFIER_SECRET: "ab".repeat(32) }, fetchImpl: async () => {
      if (!available) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ success: true, verified: true, result: "MATCH" }));
    } })
  });
  await f.start(); await f.email();
  const response = await f.request("/signup/verify-identity", images());
  assert.equal(response.status, 503);
  assert.equal(response.body.message, UNAVAILABLE);
  assert.equal(f.accounts.length, 0);
  assert.equal(f.sql.some(query => /^INSERT/.test(query)), false);
  assert.equal((await f.pending()).emailVerified, true);
  available = true;
  assert.equal((await f.request("/signup/verify-identity", images())).body.step, "complete");
  assert.equal(f.accounts.length, 1);
  assert.equal(await f.pending(), undefined);
});

for (const [name, status] of [["invalid image", 400], ["missing consent", 400], ["internal failure", 503], ["duplicate email", 409]]) {
  test(`${name} clears parsed image buffers and request consent`, async t => {
    const memoryStorage = require("multer").memoryStorage();
    const prototype = Object.getPrototypeOf(memoryStorage);
    const original = prototype._handleFile;
    const buffers = [];
    t.mock.method(prototype, "_handleFile", function(req, file, callback) {
      return original.call(this, req, file, (error, info) => {
        if (info?.buffer) buffers.push(info.buffer);
        callback(error, info);
      });
    });
    const f = await fixture(t, name === "internal failure" ? {
      verifySignupIdentity: async () => { throw new Error("private verifier details"); }
    } : {});
    await f.start(); await f.email();
    if (name === "duplicate email") f.state.beforeInsert = () => f.accounts.push({ email: f.details.email });
    const response = await f.request("/signup/verify-identity", images({
      invalid: name === "invalid image", consent: name === "missing consent" ? null : "1"
    }));
    assert.equal(response.status, status);
    assert.equal(buffers.length, 2);
    assert.ok(buffers.every(buffer => buffer.every(byte => byte === 0)));
    assert.equal(f.state.lastRequest.files, undefined);
    assert.equal(f.state.lastRequest.body.identity_consent, undefined);
    assert.doesNotMatch(JSON.stringify(f.state.lastRequest.session), /identity_consent|consent_at/);
    assert.equal(f.sql.some(query => /^INSERT/.test(query)), false);
    assert.doesNotMatch(JSON.stringify(response.body), /private verifier details/);
  });
}

test("MATCH rechecks duplicate email, creates exactly one account and clears pending state", async t => {
  const f = await fixture(t); await f.start(); await f.email();
  assert.equal((await f.request("/signup/verify-identity", images())).body.step, "complete");
  assert.equal(f.accounts.length, 1); assert.equal(await f.pending(), undefined);
  assert.deepEqual(Object.keys(f.state.images).sort(), ["government_id", "selfie"]);
  assert.ok(Object.values(f.state.images).every(file => file.buffer === undefined));
  assert.ok(f.state.buffers.every(buffer => buffer.every(byte => byte === 0)));
  assert.match(f.sql.at(-2), /SELECT.*FOR UPDATE/); assert.match(f.sql.at(-1), /^INSERT/);
  assert.equal((await f.request("/signup/verify-identity", images())).status, 400);
  assert.equal(f.accounts.length, 1);
});

test("duplicate or unexpected image files are rejected before inference", async t => {
  const f = await fixture(t); await f.start(); await f.email();
  for (const extra of ["selfie", "unexpected_image"]) {
    const form = images();
    form.append(extra, new Blob(["extra"], { type: "image/png" }), "extra.png");
    assert.equal((await f.request("/signup/verify-identity", form)).status, 400);
  }
  assert.equal(f.state.comparisons, 0); assert.equal(f.accounts.length, 0);
});

test("email registered during inference is rejected immediately before INSERT", async t => {
  const f = await fixture(t); await f.start(); await f.email();
  f.state.beforeInsert = () => f.accounts.push({ id: 99, email: f.details.email });
  assert.equal((await f.request("/signup/verify-identity", images())).status, 409);
  assert.equal(f.sql.some(query => /^INSERT/.test(query)), false);
});

test("simultaneous submissions run only one comparison and create one customer", { timeout: 5000 }, async t => {
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  let calls = 0;
  const f = await fixture(t, { verifySignupIdentity: async () => {
    calls++; entered(); await new Promise(resolve => { release = resolve; });
    return { success: true, verified: true, result: "MATCH" };
  } });
  await f.start(); await f.email();
  const first = f.request("/signup/verify-identity", images());
  await ready;
  assert.equal((await f.request("/signup/verify-identity", images())).status, 409);
  release(); assert.equal((await first).status, 200);
  assert.equal(calls, 1); assert.equal(f.accounts.length, 1);
});

test("identity retries have a temporary session limit", async t => {
  const f = await fixture(t); await f.start(); await f.email();
  f.state.result = { success: true, verified: false, result: "NOT_MATCH" };
  for (let i = 0; i < 5; i++) assert.equal((await f.request("/signup/verify-identity", images())).status, 422);
  assert.equal((await f.request("/signup/verify-identity", images())).status, 429);
  f.advance(1); // Limiter deliberately uses real wall time, independent of pending TTL test clock.
  assert.equal(f.accounts.length, 0);
});

test("identity IP limit spans sessions and rejects the sixteenth comparison attempt", async t => {
  const f = await fixture(t);
  f.state.result = { success: true, verified: false, result: "NOT_MATCH" };
  for (let sessionNumber = 0; sessionNumber < 4; sessionNumber++) {
    assert.equal((await f.request("/signup", f.details, { headers: { Cookie: "" } })).status, 200);
    await f.email();
    const allowed = sessionNumber === 3 ? 3 : 4;
    for (let attempt = 0; attempt < allowed; attempt++) {
      assert.equal((await f.request("/signup/verify-identity", images())).status, 422);
    }
  }
  assert.equal((await f.request("/signup/verify-identity", images())).status, 429);
  assert.equal(f.state.comparisons, 15); assert.equal(f.accounts.length, 0);
});

test("signup origin protection rejects foreign origins before creating pending state", async t => {
  const f = await fixture(t);
  assert.equal((await f.request("/signup", f.details, { headers: { Origin: "https://foreign.invalid" } })).status, 403);
  assert.equal(f.emails.length, 0);
});

test("camera permission remains signup-scoped while microphone permission is same-origin only", () => {
  for (const route of ["/", "/index.html", "/admin", "/api/signup/verify-identity"]) {
    const headers = {};
    applyGlobalSecurityHeaders({ path: route }, { setHeader: (name, value) => { headers[name] = value; } }, () => {});
    assert.equal(headers["Permissions-Policy"], ["/", "/index.html"].includes(route)
      ? "camera=(self), microphone=(self), geolocation=()" : "camera=(), microphone=(self), geolocation=()");
    assert.doesNotMatch(headers["Permissions-Policy"], /microphone=(?:\(\)|\*)/);
    assert.doesNotMatch(headers["Content-Security-Policy"], /127\.0\.0\.1|5001/);
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["X-Frame-Options"], "DENY");
    assert.equal(headers["Referrer-Policy"], "no-referrer");
    assert.equal(headers["Cross-Origin-Opener-Policy"], "same-origin");
  }
});

test("existing customer, staff and owner login/logout still use the original session flow", async t => {
  const db = require("../db");
  const hashed = await bcrypt.hash("existing-password", 10);
  db.query = (sql, params, callback) => {
    if (sql.includes("FROM users")) {
      const role = params[0].split("@")[0];
      callback(null, [{ id: 123, full_name: "Existing Account", email: params[0], role, status: "active", password: hashed }]);
    } else callback(null, []);
  };
  const { authEntryRoutes } = require("../src/routes/auth/auth-routes");
  const app = express();
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false }));
  app.use("/api", authEntryRoutes);
  const server = await new Promise(resolve => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const role of ["customer", "staff", "owner"]) {
    const response = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${role}@example.test`, password: "existing-password" }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.user.role, role); assert.equal(result.user.password, undefined);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const logout = await fetch(`${base}/api/logout`, { method: "POST", headers: { Cookie: cookie } });
    assert.equal(logout.status, 200);
  }
});

test("Node client validates responses, strips diagnostics and refuses redirects/errors", async () => {
  const environment = { FACE_VERIFIER_SECRET: "ab".repeat(32) };
  const file = { buffer: Buffer.from("test"), mimetype: "image/png" };
  const input = { selfie: file, government_id: file };
  const call = data => verifySignupIdentity(input, { environment, fetchImpl: async (url, options) => {
    assert.equal(url, "http://127.0.0.1:5001/verify"); assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, `Bearer ${environment.FACE_VERIFIER_SECRET}`);
    assert.deepEqual([...options.body.keys()].sort(), ["government_id", "selfie"]);
    return new Response(JSON.stringify(data));
  } });
  assert.deepEqual(await call({ success: true, verified: true, result: "MATCH", embedding: [1], similarity: .9 }), { success: true, verified: true, result: "MATCH" });
  for (const data of [{ verified: true }, { success: true, verified: "true", result: "MATCH" }, { success: true, verified: true, result: "NOT_MATCH" }]) {
    assert.equal((await call(data)).verified, false);
  }
  for (const fetchImpl of [async () => { throw new Error("ECONNREFUSED private path"); }, async () => new Response("invalid"), async () => new Response("x".repeat(5000))]) {
    assert.equal((await verifySignupIdentity(input, { environment, fetchImpl })).message, UNAVAILABLE);
  }
  const timeout = await verifySignupIdentity(input, { environment, timeoutMs: 10, fetchImpl: (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("Timeout")));
  }) });
  assert.equal(timeout.verified, false); assert.equal(timeout.message, UNAVAILABLE);
});

test("only gated signup owns public customer INSERT and sensitive code has no persistence calls", () => {
  const auth = read("src/routes/auth/auth-routes.js");
  assert.ok(auth.includes('authEntryRoutes.use(require("./signup-routes").createSignupRoutes())'));
  assert.doesNotMatch(auth, /INSERT INTO users/);
  for (const name of ["src/routes/auth/signup-routes.js", "src/services/auth/face-verification-service.js", "face-verifier/service.py"]) {
    assert.doesNotMatch(read(name), /diskStorage|writeFile|imwrite|\.save\(|INSERT INTO.*(?:embedding|selfie)|ALTER TABLE|CREATE TABLE/);
    assert.doesNotMatch(read(name), /PutObjectCommand|uploadToB2|uploadToS3|console\.(?:log|error)|logging\./);
  }
  assert.match(read("src/routes/auth/signup-routes.js"), /storage: multer\.memoryStorage\(\)/);
  const insert = read("src/routes/auth/signup-routes.js").match(/INSERT INTO users \(([^)]+)\)/)[1];
  assert.equal(insert, "full_name, email, password, role, status");
});

test("live Node-to-Flask verification rejects a generated blank image without creating an account", {
  skip: process.env.PARTYSHOP_TEST_REAL_FACE_SERVICE !== "1"
}, async t => {
  const f = await fixture(t, { verifySignupIdentity });
  await f.start(); await f.email();
  // Generated 240 x 180 black PNG; no person or ID data in this fixture.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAPAAAAC0CAIAAAAl/ja/AAABwUlEQVR4Ae3BAQ0AAACCMOlf2h6MnyUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0RYIsISEZaIsESEJSIsEWGJCEtEWCLCEhGWiLBEhCUiLBFhiQhLRFgiwhIRloiwRIQlIiwRYYkIS0QOPNEAtdLGwwkAAAAASUVORK5CYII=", "base64");
  const form = new FormData();
  form.append("identity_consent", "1");
  for (const name of ["government_id", "selfie"]) form.append(name, new Blob([png], { type: "image/png" }), name + ".png");
  const response = await f.request("/signup/verify-identity", form);
  assert.equal(response.status, 422);
  assert.match(response.body.message, /couldn't detect a clear face/);
  assert.equal(f.accounts.length, 0);
  assert.equal((await f.pending()).emailVerified, true);
});
