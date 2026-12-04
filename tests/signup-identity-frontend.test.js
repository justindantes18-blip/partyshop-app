const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

function runtime() {
  const nodes = new Map();
  const calls = [], alerts = [], revoked = [], tracks = [];
  const events = {};
  let observer;
  function element(id) {
    if (!nodes.has(id)) {
      const attrs = new Map(), classes = new Set();
      nodes.set(id, { id, value: "", textContent: "", hidden: false, disabled: false, checked: false, clicks: 0, dataset: {}, files: [], events: {},
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
          toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
        setAttribute: (key, value) => attrs.set(key, value), getAttribute: key => attrs.get(key), removeAttribute: key => attrs.delete(key),
        addEventListener(name, fn) { this.events[name] = fn; }, focus() {}, scrollIntoView() {}, pause() {}, play: async () => {},
        click() { this.clicks++; this.events.click?.(); },
        videoWidth: 1920, videoHeight: 1080, srcObject: null
      });
    }
    return nodes.get(id);
  }
  const context = vm.createContext({
    console, Blob, FormData, setTimeout, clearTimeout,
    URL: { createObjectURL: () => "blob:memory-preview", revokeObjectURL: url => revoked.push(url) },
    document: { hidden: false, getElementById: element, querySelectorAll: () => [], addEventListener: (name, fn) => { events[name] = fn; },
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: fn => fn(new Blob(["selfie"], { type: "image/jpeg" })) }) },
    window: { isSecureContext: true, addEventListener: (name, fn) => { events[name] = fn; } },
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
    navigator: { mediaDevices: { getUserMedia: async options => {
      calls.push({ camera: options }); const track = { stopped: false, stop() { this.stopped = true; } }; tracks.push(track);
      return { getTracks: () => [track] };
    } } },
    fetch: async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ step: "email", message: "Email code sent." }) }; },
    showCustomAlert: (...args) => alerts.push(args),
    focusFirstInvalidField() {}, showToast() {}
  });
  vm.runInContext(read("public/js/customer/features/auth.js"), context);
  vm.runInContext(read("public/js/customer/features/signup-identity.js"), context);
  // The existing success handler needs other app modules; record its effect here.
  vm.runInContext("clearAuthFields = () => {}; bindLoginEnterKey = () => {};", context);
  element("view-auth").classList.add("active");
  const state = () => vm.runInContext("signupVerification", context);
  const identity = ({ consent = true } = {}) => {
    context.beginSignupEmailVerification(); state().emailVerified = true; context.showSignupVerificationStep("identity");
    if (consent) { element("signup-identity-consent").checked = true; context.changeSignupConsent(); }
  };
  const id = () => { element("signup-government-id").files = [new File(["ID"], "test-id.png", { type: "image/png" })]; context.selectSignupId(); };
  return { context, element, calls, alerts, tracks, revoked, events, state, identity, id, observe: () => observer() };
}

test("existing signup opens and validates before requesting email OTP; no immediate success/login", async () => {
  const r = runtime(); r.context.showAuthSection("signup");
  assert.equal(r.element("auth-signup").hidden, false);
  await r.context.doSignup(); assert.equal(r.calls.length, 0);
  for (const [id, value] of Object.entries({ "su-name": "Test Customer", "su-email": "test@example.test", "su-pass": "password-test", "su-confirm-pass": "password-test" })) r.element(id).value = value;
  await r.context.doSignup();
  assert.equal(r.calls[0].url, "/api/signup");
  assert.equal(r.state().step, "email");
  assert.equal(r.state().emailVerified, false);
  assert.equal(r.element("signup-identity-step").hidden, true);
  assert.equal(r.element("su-pass").value, "");
  assert.equal(r.alerts.length, 0);
});

test("identity appears only after a successful server email response", async () => {
  const r = runtime(); r.context.beginSignupEmailVerification();
  r.element("signup-email-code").value = "123456";
  r.context.fetch = async () => ({ ok: false, json: async () => ({ message: "Incorrect code" }) });
  await r.context.submitSignupEmail(); assert.equal(r.state().step, "email");
  r.context.fetch = async () => ({ ok: true, json: async () => ({ step: "identity", message: "Email verified." }) });
  await r.context.submitSignupEmail(); assert.equal(r.state().step, "identity");
  assert.equal(r.element("signup-verify-identity").disabled, true);
});

test("ID is previewed without upload and verify waits for a camera selfie", async () => {
  const r = runtime(); r.identity(); r.id();
  assert.equal(r.element("signup-id-preview").hidden, false);
  assert.equal(r.calls.length, 0); assert.equal(r.element("signup-verify-identity").disabled, true);
  await r.context.openSignupCamera();
  assert.equal(r.calls[0].camera.audio, false); assert.equal(r.calls[0].camera.video.facingMode, "user");
  await r.context.captureSignupSelfie();
  assert.equal(r.element("signup-selfie-preview").hidden, false);
  assert.equal(r.element("signup-verify-identity").disabled, false);
  assert.equal(r.tracks[0].stopped, true);
  await r.context.openSignupCamera();
  assert.equal(r.state().selfie, null); assert.equal(r.element("signup-verify-identity").disabled, true);
});

test("denied camera permission produces a safe retry message", async () => {
  const r = runtime(); r.identity();
  r.context.navigator.mediaDevices.getUserMedia = async () => { throw Object.assign(new Error("private device internals"), { name: "NotAllowedError" }); };
  await r.context.openSignupCamera();
  assert.match(r.element("signup-verification-status-text").textContent, /Allow camera access/);
  assert.doesNotMatch(r.element("signup-verification-status-text").textContent, /private/);
  assert.equal(r.state().busy, false);
});

test("leaving signup cleans camera, blobs and URLs, including late permission completion", async () => {
  const r = runtime(); r.identity(); r.id(); await r.context.openSignupCamera();
  r.context.showAuthSection("login");
  assert.equal(r.tracks[0].stopped, true); assert.equal(r.state().id, null); assert.ok(r.revoked.length);
  r.identity(); let release; let stopped = false;
  r.context.navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { release = resolve; });
  const opening = r.context.openSignupCamera();
  r.context.resetSignupVerification();
  release({ getTracks: () => [{ stop() { stopped = true; } }] }); await opening;
  assert.equal(stopped, true); assert.equal(r.state().stream, null);
});

test("view exit, pagehide and backgrounding stop camera tracks", async () => {
  for (const event of ["view", "pagehide", "visibilitychange"]) {
    const r = runtime(); r.identity(); await r.context.openSignupCamera();
    if (event === "view") { r.element("view-auth").classList.remove("active"); r.observe(); }
    else if (event === "visibilitychange") { r.context.document.hidden = true; r.events[event](); }
    else r.events[event]();
    assert.equal(r.tracks[0].stopped, true);
  }
});

test("comparison loading prevents double submission; mismatch and no-face allow retry", async () => {
  const r = runtime(); r.identity(); r.id(); await r.context.openSignupCamera(); await r.context.captureSignupSelfie();
  let release, submitted = 0;
  r.context.fetch = () => { submitted++; return new Promise(resolve => { release = resolve; }); };
  const verifying = r.context.submitSignupIdentity();
  await r.context.submitSignupIdentity();
  assert.equal(submitted, 1); assert.equal(r.element("signup-verify-identity").disabled, true);
  assert.match(r.element("signup-verify-identity").textContent, /Verifying/);
  release({ ok: false, status: 422, json: async () => ({ message: "We couldn't verify that the selfie matches the photo on the submitted ID." }) });
  await verifying;
  assert.equal(r.state().step, "identity"); assert.equal(r.element("signup-retake-selfie").hidden, false);
  assert.equal(r.element("signup-verify-identity").disabled, false);
  r.context.fetch = async () => ({ ok: false, status: 422, json: async () => ({ message: "We couldn't detect a clear face." }) });
  await r.context.submitSignupIdentity(); assert.match(r.element("signup-verification-status-text").textContent, /clear face/);
  assert.equal(r.alerts.length, 0);
});

for (const [name, failure] of [
  ["network failure", async () => { throw new TypeError("Failed to fetch"); }],
  ["request timeout", async () => { throw new Error("The operation was aborted"); }],
  ["invalid server response", async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token <"); } })],
  ["verifier unavailable", async () => ({ ok: false, status: 503, json: async () => ({ message: "Identity verification is temporarily unavailable. Please try again." }) })],
  ["raw server failure", async () => ({ ok: false, status: 503, json: async () => ({ message: "Failed to fetch" }) })]
]) test(`identity ${name} shows safe message, retains images and allows successful retry`, async () => {
  const r = runtime(); r.identity(); r.id(); await r.context.openSignupCamera(); await r.context.captureSignupSelfie();
  const { id, selfie, idUrl, selfieUrl } = r.state();
  const revoked = r.revoked.length;
  r.context.fetch = failure;
  await r.context.submitSignupIdentity();
  assert.equal(r.element("signup-verification-status-text").textContent,
    "Identity verification is temporarily unavailable. Please try again.");
  assert.equal(r.state().id, id); assert.equal(r.state().selfie, selfie);
  assert.equal(r.state().idUrl, idUrl); assert.equal(r.state().selfieUrl, selfieUrl);
  assert.equal(r.revoked.length, revoked);
  assert.equal(r.element("signup-id-preview").hidden, false);
  assert.equal(r.element("signup-selfie-preview").hidden, false);
  assert.equal(r.state().step, "identity"); assert.equal(r.state().emailVerified, true);
  assert.equal(r.state().consent, true); assert.equal(r.state().busy, false);
  assert.equal(r.state().submittingIdentity, false);
  assert.equal(r.element("signup-verify-identity").disabled, false);
  assert.equal(r.alerts.length, 0);
  r.context.fetch = async (url, options) => {
    assert.equal(url, "/api/signup/verify-identity");
    assert.deepEqual([...options.body.keys()].sort(), ["government_id", "identity_consent", "selfie"]);
    assert.deepEqual(options.body.getAll("identity_consent"), ["1"]);
    assert.equal(await options.body.get("government_id").text(), await id.text());
    assert.equal(await options.body.get("selfie").text(), await selfie.text());
    return { ok: true, status: 200, json: async () => ({ step: "complete" }) };
  };
  await r.context.submitSignupIdentity();
  assert.equal(r.alerts.length, 1);
  assert.equal(r.element("auth-login").hidden, false);
});

test("MATCH continues existing login success and drops image references", async () => {
  const r = runtime(); r.identity(); r.id(); await r.context.openSignupCamera(); await r.context.captureSignupSelfie();
  r.context.fetch = async () => ({ ok: true, json: async () => ({ step: "complete" }) });
  await r.context.submitSignupIdentity();
  assert.match(r.alerts[0][0], /Identity verified successfully/);
  assert.equal(r.element("auth-login").hidden, false);
  assert.equal(r.state().id, null); assert.equal(r.state().selfie, null);
});

test("new frontend has no gallery selfie, permanent storage, inline scripts or Flask URL", () => {
  const source = read("public/js/customer/features/signup-identity.js");
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|127\.0\.0\.1|5001/);
  const html = read("public/index.html");
  const identity = html.slice(html.indexOf('id="signup-identity-step"'), html.indexOf('id="signup-verification-status"'));
  assert.equal((identity.match(/type="file"/g) || []).length, 1);
  assert.doesNotMatch(identity, /on(?:click|change|load)=/);
  assert.match(read("public/css/signup-identity.css"), /@media \(max-width: 480px\)/);
});

test("identity copy is concise, accurate and uses the plain customer-facing name", () => {
  const html = read("public/index.html");
  const identity = html.slice(html.indexOf('id="signup-identity-step"'), html.indexOf('id="signup-verification-status"'));
  assert.match(identity, /<h3>Identity Verification<\/h3>/);
  assert.doesNotMatch(identity, /AI[- ]assisted|biometric authentication|government authentication/i);
  assert.doesNotMatch(identity, /signup-privacy-notice|signup-secondary-note|not permanently stored|official government database|liveness detection/);
  assert.match(identity, /main portrait is visible and unobstructed/);
  assert.doesNotMatch(identity, /one visible face|exactly one/);
});

test("consent starts unchecked and blocks file selection, camera and verification", async () => {
  const r = runtime(); r.identity({ consent: false });
  assert.equal(r.element("signup-identity-consent").checked, false);
  assert.equal(r.state().consent, false);
  for (const id of ["signup-choose-id", "signup-government-id", "signup-open-camera", "signup-verify-identity"]) assert.equal(r.element(id).disabled, true);
  r.context.chooseSignupId(); r.id(); await r.context.openSignupCamera(); await r.context.submitSignupIdentity();
  assert.equal(r.element("signup-government-id").clicks, 0);
  assert.equal(r.state().id, null); assert.equal(r.calls.length, 0);
  // Even otherwise-ready image state cannot enable submission without consent.
  r.state().id = new Blob(["ID"], { type: "image/png" });
  r.state().selfie = new Blob(["selfie"], { type: "image/jpeg" });
  r.context.updateSignupVerificationControls();
  assert.equal(r.element("signup-verify-identity").disabled, true);
  await r.context.submitSignupIdentity(); assert.equal(r.calls.length, 0);
  r.state().id = r.state().selfie = null;
  const input = read("public/index.html").match(/<input[^>]*id="signup-identity-consent"[^>]*>/)[0];
  assert.doesNotMatch(input, /\bchecked\b/);
  r.element("signup-identity-consent").checked = true;
  r.context.changeSignupConsent();
  assert.equal(r.element("signup-choose-id").disabled, false);
  assert.equal(r.element("signup-verify-identity").disabled, true);
});

test("withdrawing consent clears ID/selfie URLs and active camera while retaining email verification", async () => {
  const r = runtime(); r.identity(); r.id(); await r.context.openSignupCamera(); await r.context.captureSignupSelfie();
  r.element("signup-identity-consent").checked = false; r.context.changeSignupConsent();
  assert.equal(r.state().id, null); assert.equal(r.state().selfie, null);
  assert.equal(r.element("signup-government-id").value, "");
  assert.equal(r.element("signup-id-preview-card").hidden, true);
  assert.equal(r.state().emailVerified, true); assert.equal(r.state().step, "identity");
  assert.equal(r.element("signup-verify-identity").disabled, true);
  assert.equal(r.revoked.length, 2);
  r.element("signup-identity-consent").checked = true; r.context.changeSignupConsent();
  await r.context.openSignupCamera();
  r.element("signup-identity-consent").checked = false; r.context.changeSignupConsent();
  assert.equal(r.tracks.at(-1).stopped, true); assert.equal(r.state().stream, null);
});

test("withdrawing consent discards late camera and canvas results", async () => {
  const r = runtime(); r.identity(); r.id();
  let releaseCamera, stopped = false;
  r.context.navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { releaseCamera = resolve; });
  const opening = r.context.openSignupCamera();
  r.element("signup-identity-consent").checked = false; r.context.changeSignupConsent();
  releaseCamera({ getTracks: () => [{ stop() { stopped = true; } }] }); await opening;
  assert.equal(stopped, true); assert.equal(r.state().stream, null); assert.equal(r.state().busy, false);

  const capture = runtime(); capture.identity(); capture.id(); await capture.context.openSignupCamera();
  let releaseBlob;
  capture.context.document.createElement = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: fn => { releaseBlob = fn; } });
  const capturing = capture.context.captureSignupSelfie();
  capture.element("signup-identity-consent").checked = false; capture.context.changeSignupConsent();
  releaseBlob(new Blob(["late selfie"], { type: "image/jpeg" })); await capturing;
  assert.equal(capture.state().selfie, null); assert.equal(capture.state().id, null);
  assert.equal(capture.state().emailVerified, true);
  assert.equal(capture.element("signup-selfie-preview").hidden, true);
});

test("accessible custom upload button selects and changes JPEG/PNG without uploading", () => {
  const r = runtime(); r.identity();
  const name = '<img src=x onerror="alert(1)">.jpg';
  for (const type of ["image/jpeg", "image/png"]) {
    r.element("signup-choose-id").events.click();
    r.element("signup-government-id").files = [new File(["test"], name, { type })];
    r.element("signup-government-id").events.change();
    assert.equal(r.state().id.type, type);
    assert.equal(r.element("signup-id-filename").textContent, name);
    assert.equal(r.element("signup-id-filename").innerHTML, undefined);
    assert.equal(r.element("signup-choose-id").textContent, "Change ID");
  }
  assert.equal(r.element("signup-government-id").clicks, 2);
  assert.equal(r.revoked.length, 1); assert.equal(r.calls.length, 0);
  const selected = r.state().id;
  r.element("signup-government-id").files = []; r.context.selectSignupId();
  assert.equal(r.state().id, selected);
  const html = read("public/index.html");
  assert.match(html, /<label[^>]*for="signup-government-id"/);
  assert.match(html, /<input[^>]*id="signup-government-id"[^>]*type="file"/);
  const css = read("public/css/signup-identity.css");
  assert.match(css, /object-fit:\s*contain/); assert.match(css, /:focus-within/);
});

test("invalid and oversized ID files are rejected and reset the preview", () => {
  for (const file of [new File(["test"], "bad.gif", { type: "image/gif" }), { type: "image/png", size: 5 * 1024 * 1024 + 1 }]) {
    const r = runtime(); r.identity(); r.id();
    r.element("signup-government-id").files = [file]; r.context.selectSignupId();
    assert.equal(r.state().id, null); assert.equal(r.element("signup-id-preview").hidden, true);
    assert.equal(r.element("signup-id-preview-card").hidden, true);
    assert.equal(r.element("signup-verification-status").getAttribute("role"), "alert");
    assert.match(r.element("signup-verification-status-text").textContent, /JPEG or PNG.*5 MB/);
    assert.equal(r.calls.length, 0);
  }
});

for (const [name, message] of [
  ["NotAllowedError", "Camera permission was denied. Allow camera access for PartyShop in your browser settings, then try again."],
  ["NotFoundError", "No camera was detected on this device."],
  ["NotReadableError", "Your camera could not be started. Close other apps that may be using it and try again."],
  ["SecurityError", "Camera access was blocked by browser security settings. Use HTTPS or localhost and allow camera access for PartyShop, then try again."],
  ["UnexpectedError", "Unable to open the camera. Please check your camera settings and try again."]
]) test(`camera classifies ${name}, preserves ID/email and permits explicit retry`, async () => {
  const r = runtime(); r.identity(); r.id(); const originalId = r.state().id;
  let prompts = 0;
  r.context.navigator.mediaDevices.getUserMedia = async () => { prompts++; throw { name, message: "private internals", stack: "private trace" }; };
  await r.context.openSignupCamera();
  assert.equal(r.element("signup-verification-status-text").textContent, message);
  assert.equal(r.element("signup-verification-status").hidden, false);
  assert.equal(r.element("signup-verification-status").getAttribute("role"), "alert");
  assert.equal(r.state().id, originalId); assert.equal(r.state().emailVerified, true);
  assert.equal(r.element("signup-open-camera").disabled, false);
  assert.equal(r.element("signup-capture-selfie").hidden, true);
  r.context.updateSignupVerificationControls(); assert.equal(prompts, 1);
  await r.context.openSignupCamera(); assert.equal(prompts, 2);
});

test("camera preflight distinguishes insecure context from missing browser support without prompting", async () => {
  for (const condition of ["insecure", "no-media-devices", "no-get-user-media"]) {
    const insecure = condition === "insecure";
    const r = runtime(); r.identity(); r.id();
    r.context.window.isSecureContext = !insecure;
    if (condition === "no-media-devices") r.context.navigator.mediaDevices = undefined;
    if (condition === "no-get-user-media") r.context.navigator.mediaDevices = {};
    await r.context.openSignupCamera();
    assert.equal(r.element("signup-verification-status-text").textContent, insecure
      ? "Camera access requires a secure connection. Open PartyShop using HTTPS or localhost, then try again."
      : "Camera access is not supported in this browser or environment.");
    assert.equal(r.calls.length, 0); assert.equal(r.state().emailVerified, true); assert.ok(r.state().id);
  }
});

test("camera actions show only open, capture or retake for the current state", async () => {
  const r = runtime(); r.identity();
  assert.equal(r.element("signup-open-camera").hidden, false);
  assert.equal(r.element("signup-capture-selfie").hidden, true);
  assert.equal(r.element("signup-retake-selfie").hidden, true);
  await r.context.openSignupCamera();
  assert.equal(r.element("signup-open-camera").hidden, true);
  assert.equal(r.element("signup-capture-selfie").hidden, false);
  await r.context.captureSignupSelfie();
  assert.equal(r.element("signup-capture-selfie").hidden, true);
  assert.equal(r.element("signup-retake-selfie").hidden, false);
  assert.equal(r.element("signup-open-camera").hidden, true);
});
