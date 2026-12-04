const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const bcrypt = require("bcrypt");

let state;
function mock(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
async function query(sql, params = []) {
  if (/DELETE FROM password_resets/.test(sql)) {
    if (/expires_at <=/.test(sql)) state.resets = state.resets.filter(row => row.expires_at > Date.now());
    else state.resets = state.resets.filter(row => !(row.email === params[0] && (params.length < 2 || row.token === params[1])));
    return { affectedRows: 1 };
  }
  if (/SELECT[\s\S]*FROM users/.test(sql)) return params[0] === state.user.email ? [state.user] : [];
  if (/INSERT INTO password_resets/.test(sql)) {
    assert.match(sql, /UTC_TIMESTAMP\(\)[\s\S]*INTERVAL 15 MINUTE/);
    state.resets.push({ id: 1, email: params[0], token: params[1], expires_at: new Date(Date.now() + 15 * 60 * 1000) });
    return { affectedRows: 1 };
  }
  if (/SELECT[\s\S]*FROM password_resets/.test(sql)) {
    assert.match(sql, /expires_at > UTC_TIMESTAMP\(\)/);
    return state.resets.filter(row => row.token === params[0] && row.expires_at > Date.now());
  }
  if (/UPDATE users/.test(sql)) { state.user.password = params[0]; return { affectedRows: 1 }; }
  if (/DELETE FROM user_sessions/.test(sql)) { state.revoked = params[0]; return { affectedRows: 1 }; }
  assert.fail(`Unexpected SQL: ${sql}`);
}
mock("../src/database/query", { dbQuery: query, transactionQuery: (_connection, sql, params) => query(sql, params) });
mock("../src/database/transaction", { withDbTransaction: work => work({}) });
mock("../src/middleware/auth", { destroyCurrentSession: async () => { state.destroyed = true; } });
mock("../src/services/auth/auth-mail-service", { transporter: { sendMail: async message => { if (state.mailFails) throw Object.assign(new Error("delivery failed"), { code: "TEST_SMTP_FAILURE" }); state.emails.push(message); } } });
const { passwordResetRoutes } = require("../src/routes/auth/password-reset-routes");

let ip = 0;
async function fixture(t) {
  state = { user: { id: 7, email: "reset@example.test", role: "customer", status: "active", password: "old-hash" }, resets: [], emails: [] };
  process.env.APP_BASE_URL = "https://shop.example.test";
  const app = express();
  app.set("trust proxy", true); // Test-only: unique client IP per fixture for real limiters.
  app.use(express.json());
  app.use("/api", passwordResetRoutes);
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const clientIp = `192.0.2.${++ip}`;
  return async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": clientIp }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
}

test("reset request keeps enumeration protection, hashes token, sends both formats and consumes link once", async t => {
  const post = await fixture(t);
  const unknown = await post("forgot-password", { email: "unknown@example.test" });
  const known = await post("forgot-password", { email: state.user.email });
  assert.deepEqual(known, unknown);
  assert.equal(state.emails.length, 1);
  const email = state.emails[0];
  const url = email.text.match(/https:\/\/[^\s]+/)[0];
  const token = new URL(url).searchParams.get("token");
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(state.resets[0].token, crypto.createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(state.resets).includes(token));
  assert.match(email.html, /Reset Your Password/);
  assert.match(email.text, /15 minutes/);
  assert.equal((await post("reset-password/validate", { token })).body.valid, true);
  const reset = await post("reset-password", { token, newPassword: "replacement-password" });
  assert.deepEqual(reset, { status: 200, body: { message: "Password reset successful." } });
  assert.equal(await bcrypt.compare("replacement-password", state.user.password), true);
  assert.equal(state.resets.length, 0);
  assert.equal(state.revoked, 7);
  assert.equal(state.destroyed, true);
  assert.equal((await post("reset-password", { token, newPassword: "another-password" })).status, 400);
});

test("expired reset links cannot validate or update passwords", async t => {
  const post = await fixture(t);
  await post("forgot-password", { email: state.user.email });
  const token = new URL(state.emails[0].text.match(/https:\/\/[^\s]+/)[0]).searchParams.get("token");
  state.resets[0].expires_at = new Date(Date.now() - 1);
  assert.equal((await post("reset-password/validate", { token })).body.valid, false);
  assert.equal((await post("reset-password", { token, newPassword: "replacement-password" })).status, 400);
  assert.equal(state.user.password, "old-hash");
});

test("mail failure invalidates only its reset token and preserves the public response", async t => {
  const post = await fixture(t);
  state.mailFails = true;
  const known = await post("forgot-password", { email: state.user.email });
  const unknown = await post("forgot-password", { email: "unknown@example.test" });
  assert.deepEqual(known, unknown);
  assert.equal(state.resets.length, 0);
});

test("reset request IP limiter still blocks the sixth request", async t => {
  const post = await fixture(t);
  for (let i = 0; i < 5; i++) assert.equal((await post("forgot-password", { email: `unknown${i}@example.test` })).status, 200);
  assert.equal((await post("forgot-password", { email: "unknown6@example.test" })).status, 429);
});
