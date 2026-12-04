const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { getPublicAppUrl } = require("../src/utils/auth/public-url");
const { createPasskeyConfigs } = require("../src/utils/auth/passkey-config");
const { getFaceVerifierConfig, verifySignupIdentity, UNAVAILABLE } = require("../src/services/auth/face-verification-service");
const { validateProductionAuthConfiguration } = require("../src/config/auth-production");
const secret = "ab".repeat(32); // Synthetic test value, never a deployment credential.
const environment = { NODE_ENV: "production", FACE_VERIFIER_URL: "https://verifier.example.test/verify", FACE_VERIFIER_SECRET: secret };
const file = { buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), mimetype: "image/png" };
const input = { government_id: file, selfie: file };

test("public reset URLs fail closed for missing or unsafe production origins", () => {
  assert.equal(getPublicAppUrl({}), "http://localhost:5000");
  assert.equal(getPublicAppUrl({ NODE_ENV: "production", APP_BASE_URL: "https://shop.example.test///" }), "https://shop.example.test");
  for (const APP_BASE_URL of ["", "http://shop.example.test", "https://localhost", "https://user:secret@shop.example.test", "https://shop.example.test/?next=evil", "https://shop.example.test/#hash", "javascript:alert(1)", "https://shop.example.test/path"]) {
    assert.throws(() => getPublicAppUrl({ NODE_ENV: "production", APP_BASE_URL }));
  }
});

test("production passkeys allow only the explicit HTTPS origin and RP, retaining local development", () => {
  const config = { NODE_ENV: "production", PASSKEY_ORIGIN: "https://shop.example.test", PASSKEY_RP_ID: "shop.example.test" };
  assert.deepEqual(createPasskeyConfigs(config), [{ name: "production", rpID: "shop.example.test", origin: "https://shop.example.test" }]);
  assert.equal(createPasskeyConfigs({})[0].origin, "http://localhost:5000");
  for (const override of [{ PASSKEY_ORIGIN: "" }, { PASSKEY_ORIGIN: "http://shop.example.test" }, { PASSKEY_ORIGIN: "https://*.example.test" }, { PASSKEY_RP_ID: "evil.example.test" }, { PASSKEY_ORIGIN: "https://shop.example.test/evil" }, { PASSKEY_ORIGIN: "https://shop.example.test@evil.test" }]) {
    assert.throws(() => createPasskeyConfigs({ ...config, ...override }));
  }
  assert.throws(() => createPasskeyConfigs({ NODE_ENV: "production" }));
  assert.throws(() => createPasskeyConfigs({ ...config, PASSKEY_ORIGIN: "https://*.example.test", PASSKEY_RP_ID: "example.test" }));
  const context = vm.createContext({ process: { env: config }, module: { exports: {} }, URL });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/utils/auth/passkey-config.js"), "utf8"), context);
  const lookup = origin => context.module.exports.getPasskeyConfigForRequest({ get: name => name === "origin" ? origin : "https://shop.example.test" });
  assert.equal(lookup(config.PASSKEY_ORIGIN).rpID, config.PASSKEY_RP_ID);
  for (const origin of [undefined, "https://evil.example.test", "https://shop.example.test.evil.test", "http://localhost:5000", "null", "https://shop.example.test:444"]) assert.equal(lookup(origin), null);
});

test("verifier configuration requires a secret, HTTPS remotely and explicit production endpoint", () => {
  assert.equal(getFaceVerifierConfig({ FACE_VERIFIER_SECRET: secret }).url, "http://127.0.0.1:5001/verify");
  assert.deepEqual(getFaceVerifierConfig(environment), { url: environment.FACE_VERIFIER_URL, secret });
  for (const override of [{ FACE_VERIFIER_URL: "" }, { FACE_VERIFIER_URL: "http://127.0.0.1:5001/verify" }, { FACE_VERIFIER_URL: "http://verifier.example.test/verify" }, { FACE_VERIFIER_URL: "https://user:pass@verifier.example.test/verify" }, { FACE_VERIFIER_URL: "https://verifier.example.test/verify?secret=x" }, { FACE_VERIFIER_SECRET: "1" }, { FACE_VERIFIER_SECRET: "" }]) {
    assert.throws(() => getFaceVerifierConfig({ ...environment, ...override }));
  }
  assert.throws(() => getFaceVerifierConfig({ FACE_VERIFIER_URL: "http://remote.example.test/verify", FACE_VERIFIER_SECRET: secret }));
});

test("verifier sends authenticated multipart requests and rejects auth, network, TLS and timeout failures", async () => {
  const result = await verifySignupIdentity(input, { environment, fetchImpl: async (url, options) => {
    assert.equal(url, environment.FACE_VERIFIER_URL);
    assert.equal(options.headers.Authorization, `Bearer ${secret}`);
    assert.equal(options.redirect, "error");
    assert.deepEqual([...options.body.keys()].sort(), ["government_id", "selfie"]);
    return new Response(JSON.stringify({ success: true, verified: true, result: "MATCH" }));
  } });
  assert.equal(result.verified, true);
  for (const status of [401, 403, 429, 500, 503, 302]) {
    assert.deepEqual(await verifySignupIdentity(input, { environment, fetchImpl: async () => new Response(JSON.stringify({ success: true, verified: true, result: "MATCH", secret }), { status }) }), { success: false, verified: false, code: "SERVICE_UNAVAILABLE", message: UNAVAILABLE });
  }
  for (const message of ["ECONNREFUSED", "CERT_HAS_EXPIRED"]) {
    assert.equal((await verifySignupIdentity(input, { environment, fetchImpl: async () => { throw new Error(message); } })).message, UNAVAILABLE);
  }
  const timeout = await verifySignupIdentity(input, { environment, timeoutMs: 5, fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")))) });
  assert.equal(timeout.verified, false);
  let called = false;
  await verifySignupIdentity(input, { environment: {}, fetchImpl: async () => { called = true; } });
  assert.equal(called, false);
});

test("verifier preserves client-safe image errors and enforces file and response bounds", async () => {
  const call = async response => verifySignupIdentity(input, { environment, fetchImpl: async () => response });
  assert.equal((await call(new Response(JSON.stringify({ success: false, verified: false, code: "FACE_NOT_DETECTED", message: "private diagnostics" }), { status: 422 }))).code, "FACE_NOT_DETECTED");
  for (const response of [new Response("x".repeat(4097)), new Response(JSON.stringify({ success: true, verified: true, result: "MATCH", padding: "\u00e9".repeat(2200) })), new Response("not json"), new Response(JSON.stringify({ success: true, verified: "true", result: "MATCH" }))]) {
    assert.equal((await call(response)).message, UNAVAILABLE);
  }
  for (const invalid of [{ ...file, mimetype: "image/gif" }, { ...file, buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }, { ...file, buffer: Buffer.alloc(0) }]) {
    const result = await verifySignupIdentity({ ...input, selfie: invalid }, { environment, fetchImpl: () => assert.fail("Invalid files must not be sent") });
    assert.equal(result.verified, false);
  }
});

test("production startup rejects incomplete auth configuration and disabled TLS", () => {
  const config = { ...environment, APP_BASE_URL: "https://shop.example.test", SESSION_SECRET: "test-session", EMAIL_USER: "test@example.test", EMAIL_PASS: "test-only" };
  assert.doesNotThrow(() => validateProductionAuthConfiguration(config));
  for (const key of ["APP_BASE_URL", "FACE_VERIFIER_SECRET", "SESSION_SECRET", "EMAIL_USER", "EMAIL_PASS"]) {
    assert.throws(() => validateProductionAuthConfiguration({ ...config, [key]: "" }));
  }
  assert.throws(() => validateProductionAuthConfiguration({ ...config, NODE_TLS_REJECT_UNAUTHORIZED: "0" }));
});
