const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

const clientSource = read("public/js/admin/core/ops-client.js");
const appSource = read("public/js/admin/ops-app.js");
const accountSource = read("public/js/admin/features/ops-account.js");
const serviceSource = read("public/js/admin/features/ops-service-manager.js");
const conflictSource = read(
  "public/js/admin/features/ops-booking-conflicts.js"
);
const adminHtml = read("public/admin.html");
const adminCss = read("public/css/admin.css");

function createClassList() {
  const values = new Set();
  return {
    add(...names) {
      names.forEach(name => values.add(name));
    },
    remove(...names) {
      names.forEach(name => values.delete(name));
    },
    contains(name) {
      return values.has(name);
    }
  };
}

function createElement(id) {
  const attributes = new Map();
  const listeners = new Map();
  return {
    id,
    classList: createClassList(),
    focusCount: 0,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    getAttribute(name) {
      return attributes.get(name);
    },
    addEventListener(name, listener) {
      listeners.set(name, listener);
    },
    click() {
      listeners.get("click")?.({ currentTarget: this });
    },
    focus() {
      this.focusCount += 1;
    }
  };
}

function jsonResponse(status, data) {
  const payload = JSON.stringify(data);
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => payload,
    clone: () => ({
      json: async () => data
    })
  };
}

function createClientContext(fetchImplementation) {
  const elements = new Map([
    ["sessionExpiredModal", createElement("sessionExpiredModal")],
    ["sessionExpiredLogin", createElement("sessionExpiredLogin")],
    ["adminShell", createElement("adminShell")],
    ["adminLoginEmail", createElement("adminLoginEmail")]
  ]);
  const otherModal = createElement("otherModal");
  otherModal.classList.add("is-open");
  const body = { classList: createClassList() };
  const calls = {
    clear: 0,
    resetState: 0,
    resetLogin: 0,
    showLogin: 0,
    authError: "",
    assignedUrl: ""
  };

  const context = {
    URL,
    console,
    fetch: fetchImplementation,
    requestAnimationFrame: callback => callback(),
    document: {
      body,
      getElementById: id => elements.get(id) || null,
      querySelectorAll: () => [otherModal]
    },
    window: {
      location: {
        origin: "https://partyshop.test",
        assign(url) {
          calls.assignedUrl = url;
        }
      }
    },
    clearAdminSession() {
      calls.clear += 1;
    },
    resetAdminAppState() {
      calls.resetState += 1;
    },
    resetAdminLoginForm() {
      calls.resetLogin += 1;
    },
    showAdminLoginScreen() {
      calls.showLogin += 1;
    },
    setAdminAuthError(message) {
      calls.authError = message;
    },
    syncAdminModalScrollLock() {}
  };

  vm.createContext(context);
  vm.runInContext(clientSource, context, {
    filename: "ops-client.js"
  });

  return { context, elements, otherModal, body, calls };
}

test("successful authenticated JSON response renders normally without expiry UI", async () => {
  const fixture = createClientContext(async () =>
    jsonResponse(200, { total: 0 })
  );

  const result = await fixture.context.fetchJson(
    "/api/admin-dashboard"
  );
  assert.equal(result.total, 0);
  assert.equal(
    fixture.elements.get("sessionExpiredModal").classList.contains("is-open"),
    false
  );
  assert.equal(fixture.calls.clear, 0);
});

test("one protected 401 invalidates auth state and opens one accessible expiry dialog", async () => {
  const fixture = createClientContext(async () =>
    jsonResponse(401, { message: "Authentication required." })
  );

  await assert.rejects(
    fixture.context.fetchJson("/api/admin-transaction-collections"),
    error => fixture.context.isSessionExpiredError(error)
  );

  const modal = fixture.elements.get("sessionExpiredModal");
  assert.equal(modal.classList.contains("is-open"), true);
  assert.equal(modal.getAttribute("aria-hidden"), "false");
  assert.equal(fixture.elements.get("adminShell").getAttribute("inert"), "");
  assert.equal(fixture.elements.get("sessionExpiredLogin").focusCount, 1);
  assert.equal(fixture.calls.clear, 1);
  assert.equal(fixture.otherModal.classList.contains("is-open"), false);
});

test("five concurrent protected 401 responses produce only one expiry transition", async () => {
  const fixture = createClientContext(async () =>
    jsonResponse(401, { message: "Authentication required." })
  );

  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      fixture.context.fetchJson("/api/notifications")
    )
  );

  assert.equal(results.every(result => result.status === "rejected"), true);
  assert.equal(fixture.calls.clear, 1);
  assert.equal(fixture.elements.get("sessionExpiredLogin").focusCount, 1);
});

test("403 remains access denied and never opens the expiry dialog", async () => {
  const fixture = createClientContext(async () =>
    jsonResponse(403, {})
  );

  await assert.rejects(
    fixture.context.fetchJson("/api/admin-activity-logs"),
    error => error.status === 403 && error.message === "Access denied."
  );
  assert.equal(
    fixture.elements.get("sessionExpiredModal").classList.contains("is-open"),
    false
  );
  assert.equal(fixture.calls.clear, 0);
});

test("login and session-bootstrap 401 responses do not masquerade as expired sessions", async () => {
  for (const url of ["/api/login", "/api/auth/me"]) {
    const fixture = createClientContext(async () =>
      jsonResponse(401, { message: "Invalid email or password" })
    );

    await assert.rejects(
      fixture.context.fetchJson(url),
      error => error.status === 401 && !fixture.context.isSessionExpiredError(error)
    );
    assert.equal(fixture.calls.clear, 0);
  }
});

test("Log In Again uses the existing /admin login route", async () => {
  const fixture = createClientContext(async () =>
    jsonResponse(401, { message: "Authentication required." })
  );
  fixture.context.setupAdminSessionExpiryHandling();

  await assert.rejects(
    fixture.context.fetchJson("/api/customers")
  );
  fixture.elements.get("sessionExpiredLogin").click();

  assert.equal(fixture.calls.assignedUrl, "/admin");
  assert.equal(fixture.calls.resetState, 1);
  assert.equal(fixture.calls.resetLogin, 1);
  assert.equal(fixture.calls.showLogin, 1);
  assert.match(fixture.calls.authError, /session has expired/i);
});

test("all admin network requests use the shared session-aware API wrapper", () => {
  assert.equal(
    /\bfetch\s*\(/.test(
      [accountSource, serviceSource].join("\n")
    ),
    false
  );
  assert.match(clientSource, /const response = await apiFetch\(url, options\)/);
  assert.match(
    appSource,
    /isSessionExpiredError\(error\) \|\|\s*Number\(error\?\.status\) === 403[\s\S]*?throw error;/s
  );
  assert.match(
    appSource,
    /await Promise\.allSettled\([\s\S]*?if \(!appState\.adminUser\) return;[\s\S]*?renderDashboard\(\);/s
  );
});

test("responsive Operational Review stacks card fields and modal evidence", () => {
  assert.match(
    conflictSource,
    /class="booking-conflict-row__timing"\s+data-mobile-label="Detail"/s
  );
  assert.match(
    adminCss,
    /@media \(max-width: 768px\)[\s\S]*?\.booking-conflict-table td \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/s
  );
  assert.match(
    adminCss,
    /#bookingReviewModal \.booking-modal-content \{[\s\S]*?overflow-x: hidden/s
  );
  assert.match(
    adminCss,
    /#bookingReviewModal \.booking-conflict-review-layout,[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/s
  );
  assert.match(
    adminCss,
    /@media \(max-width: 480px\)[\s\S]*?#bookingReviewModal \.booking-modal-panel \{[\s\S]*?width: calc\(100vw - 16px\)/s
  );
  assert.match(
    adminCss,
    /#bookingReviewModal \.cancellation-actions > button \{[\s\S]*?min-height: 44px/s
  );
});

test("session-expired UI is a single accessible alert dialog above admin content", () => {
  assert.equal((adminHtml.match(/id="sessionExpiredModal"/g) || []).length, 1);
  assert.match(
    adminHtml,
    /id="sessionExpiredModal"[\s\S]*?role="alertdialog"[\s\S]*?aria-modal="true"/s
  );
  assert.match(adminHtml, /id="sessionExpiredLogin"[\s\S]*?Log In Again/s);
  assert.match(adminCss, /\.session-expired-modal \{\s*z-index: 1000;/s);
});
