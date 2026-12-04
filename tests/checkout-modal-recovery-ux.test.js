"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
const slice = (source, from, to) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `missing marker ${from}`);
  const end = to ? source.indexOf(to, start) : source.length;
  assert.ok(end > start, `missing marker ${to}`);
  return source.slice(start, end);
};

const recoverySource = read("public/js/customer/features/checkout-recovery.js");
const checkoutSource = read("public/js/customer/features/checkout.js");
const css = read("public/css/style.css").replace(/\r\n/g, "\n");

function storage(map) {
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key)
  };
}

function fakeElement() {
  const listeners = {};
  const nodes = {};
  return {
    innerHTML: "",
    className: "",
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(name, fn) { listeners[name] = fn; },
    querySelector(selector) {
      if (!nodes[selector]) {
        nodes[selector] = {
          disabled: false,
          hidden: false,
          textContent: "",
          focus() {},
          addEventListener(name, fn) { this.handlers = { ...(this.handlers || {}), [name]: fn }; },
          fire(name) { return this.handlers?.[name]?.(); }
        };
      }
      return nodes[selector];
    },
    showModal() {},
    close() {},
    remove() {},
    nodes
  };
}

function createRecoveryContext(overrides = {}) {
  const session = new Map();
  const dialogs = [];
  const fields = overrides.fields || [];
  const toasts = [];
  const context = vm.createContext({
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, Promise, URL,
    encodeURIComponent,
    sessionStorage: storage(session),
    localStorage: storage(new Map()),
    window: { addEventListener() {}, aiCheckoutDraft: null, location: { href: "" } },
    document: {
      activeElement: null,
      body: { append: dialog => dialogs.push(dialog) },
      createElement: () => fakeElement(),
      querySelector: () => null,
      querySelectorAll: selector => (selector.includes("input,") ? fields : []),
      getElementById: id => fields.find(field => field.id === id) || null
    },
    checkoutWizardState: { shopFulfillment: null, currentStep: 1, highestCompletedStep: 0, eventType: "", attemptKey: "" },
    getLoggedInCustomer: () => ({ id: 7 }),
    getSelectedBookingPaymentPlan: () => "50_percent",
    setSelectedBookingPaymentPlan() {},
    getCheckoutWizardFinalStep: () => 4,
    getPendingCustomerCheckout: () => null,
    clearPendingCustomerCheckout: () => { session.delete("yps_checkout_recovery_draft"); },
    clearCheckoutAttemptMetadata() {},
    getOrCreateCheckoutAttemptKey: () => "fresh-key",
    resolveActiveCheckoutSelection: () => ({ items: [] }),
    getCheckoutAttemptCompositionSignature: () => "sig",
    rememberCheckoutAttemptContext() {},
    refreshCheckoutDateControl() {},
    showToast: (type, message) => toasts.push({ type, message }),
    escHtml: value => String(value ?? ""),
    formatPesoHtml: value => `₱${Number(value || 0).toFixed(2)}`,
    isValidTrustedCheckoutUrl: value => /^https:\/\//.test(String(value || "")),
    ...overrides.globals
  });
  vm.runInContext(recoverySource, context);
  return { context, session, dialogs, toasts, fields };
}

function snapshot(partial = {}) {
  return {
    mode: "booking",
    payment_option: "50_percent",
    cart_signature: "svc",
    fingerprint: "fp-current",
    sales_items_sig: "",
    package_id: null,
    event_schedule: { event_date: "2027-05-20", event_end_date: "2027-05-20", event_start_time: "14:00", event_end_time: "18:00" },
    totals: { total_amount: 7500, payment_required_now: 3750, remaining_balance: 3750 },
    ...partial
  };
}

function serverStatus(partial = {}) {
  return {
    status: "awaiting_payment",
    checkout_mode: "booking",
    payment_option: "50_percent",
    booking_id: 1146,
    reference_code: "BK-2026-1007",
    checkout_url: "https://checkout.paymongo.com/cs_existing",
    can_replace: true,
    authoritative_totals: { total_amount: 7500, payment_required_now: 3750, remaining_balance: 3750 },
    event_schedule: { event_date: "2027-05-20", event_end_date: "2027-05-20", event_start_time: "14:00:00", event_end_time: "18:00:00" },
    ...partial
  };
}

const matchingPending = () => ({ checkout_fingerprint: "fp-current", cart_signature: "svc" });

function openDialog(ctx, { pending, status, snap }) {
  const evaluation = ctx.context.evaluateExistingCheckoutMatch(pending, status, snap);
  const promise = ctx.context.showReviewExistingCheckoutDialog({
    pending, serverStatus: status, currentSnapshot: snap, evaluation, onUpdateCheckout: async () => "updated"
  });
  return { evaluation, promise, dialog: ctx.dialogs.at(-1) };
}

// 1. Matching checkout modal
test("matching checkout shows Unchanged banner, only the Previous card, and Back/Continue actions", () => {
  const ctx = createRecoveryContext();
  const { evaluation, dialog } = openDialog(ctx, { pending: matchingPending(), status: serverStatus(), snap: snapshot() });
  assert.equal(evaluation.matches, true);
  const html = dialog.innerHTML;
  assert.match(html, /Review Existing Checkout/);
  assert.match(html, /You have an unfinished checkout\. Review the details before continuing\./);
  assert.match(html, /Checkout Unchanged/);
  assert.match(html, /Your current selections match the existing payment session\. You can continue without creating another checkout\./);
  assert.match(html, /Previous Checkout/);
  assert.match(html, /BK-2026-1007/);
  assert.match(html, /Awaiting payment/);
  assert.match(html, /2027-05-20/);
  assert.match(html, /7500\.00/);
  assert.match(html, /3750\.00/);
  assert.doesNotMatch(html, /Updated Checkout/);
  assert.match(html, /Back to Review/);
  assert.match(html, /Continue Existing Payment/);
  assert.doesNotMatch(html, /data-existing-action="update"/);
  assert.match(html, /class="existing-checkout-banner is-matching"/);
});

// 2. + 4. Amount change
test("changed checkout renders Previous and Updated cards separately and highlights amount changes", () => {
  const ctx = createRecoveryContext();
  const status = serverStatus({ authoritative_totals: { total_amount: 8100, payment_required_now: 4050, remaining_balance: 4050 } });
  const { evaluation, dialog } = openDialog(ctx, { pending: { checkout_fingerprint: "fp-old", cart_signature: "old" }, status, snap: snapshot() });
  assert.equal(evaluation.matches, false);
  assert.equal(evaluation.changes.amountChanged, true);
  assert.equal(evaluation.changes.scheduleChanged, false);
  const html = dialog.innerHTML;
  assert.match(html, /Checkout Changed/);
  assert.match(html, /Your booking or order details have changed\. The previous payment session must be safely resolved before continuing\./);
  const previousIndex = html.indexOf("Previous Checkout");
  const updatedIndex = html.indexOf("Updated Checkout");
  assert.ok(previousIndex > 0 && updatedIndex > previousIndex, "Updated card follows Previous card");
  assert.match(html.slice(previousIndex, updatedIndex), /8100\.00[\s\S]*4050\.00/);
  assert.match(html.slice(updatedIndex), /7500\.00[\s\S]*3750\.00/);
  assert.match(html.slice(updatedIndex), /existing-checkout-row is-changed/);
  assert.match(html, /Payment amount/);
  assert.match(html, /Update Checkout/);
  assert.doesNotMatch(html, /Continue Existing Payment/);
  assert.match(html, /Back to Review/);
});

// 3. Schedule-only change
test("schedule-only change is identified without implying a payment amount mismatch", () => {
  const ctx = createRecoveryContext();
  const changedSnapshot = snapshot({
    fingerprint: "fp-new-schedule",
    event_schedule: { event_date: "2027-06-02", event_end_date: "2027-06-02", event_start_time: "15:00", event_end_time: "19:00" }
  });
  const { evaluation, dialog } = openDialog(ctx, { pending: { checkout_fingerprint: "fp-current", cart_signature: "svc" }, status: serverStatus(), snap: changedSnapshot });
  assert.equal(evaluation.matches, false);
  assert.equal(evaluation.changes.scheduleChanged, true);
  assert.equal(evaluation.changes.amountChanged, false);
  assert.equal(evaluation.changes.selectionsChanged, false, "fingerprint change is explained by the schedule");
  assert.ok(!evaluation.reasons.some(reason => /payment due now|total or payment/i.test(reason)));
  const html = dialog.innerHTML;
  assert.match(html, /Event schedule/);
  assert.match(html, /2027-06-02/);
  assert.match(html, /Your payment amounts are unchanged\./);
  assert.doesNotMatch(html, /existing-checkout-row is-changed"><dt>Amount due/);
});

test("equivalent schedule times with seconds are not reported as a schedule change", () => {
  const ctx = createRecoveryContext();
  const result = ctx.context.evaluateExistingCheckoutMatch(matchingPending(), serverStatus(), snapshot());
  assert.equal(result.changes.scheduleChanged, false);
  assert.equal(result.matches, true);
});

// 5. Desktop and mobile usability (static CSS contract)
test("modal CSS keeps header, scrolling body and visible footer, with a mobile layout and no duplicated selectors", () => {
  assert.doesNotMatch(recoverySource, /existing-checkout-match-banner/, "JS and CSS must use the same banner class");
  assert.match(recoverySource, /class="existing-checkout-banner \$\{statusToneClass\}"/);
  for (const tone of ["is-matching", "is-mismatch", "is-blocked"]) {
    assert.match(css, new RegExp(`\\.existing-checkout-banner\\.${tone}\\b`));
  }
  assert.equal((css.match(/^\.existing-checkout-dialog \{/gm) || []).length, 1, "single base dialog rule");
  assert.equal((css.match(/\.existing-checkout-banner \{/g) || []).length, 1);
  assert.match(css, /\.existing-checkout-dialog\[open\] \{ display: flex; flex-direction: column; \}/);
  assert.match(css, /\.existing-checkout-body \{[^}]*overflow-y: auto/);
  assert.match(css, /\.existing-checkout-body \{[^}]*min-height: 0/);
  assert.match(css, /\.existing-checkout-actions \{[^}]*flex: 0 0 auto/);
  assert.match(css, /\.existing-checkout-dialog \{[^}]*max-height: calc\(100dvh - 24px\)/);
  assert.doesNotMatch(css, /\.existing-checkout-(dialog|body|card|rows) \{[^}]*overflow-x: scroll/);
  const mobile = css.slice(css.indexOf("@media (max-width: 560px) {\n  .existing-checkout-dialog"));
  assert.match(mobile, /\.existing-checkout-rows \{ grid-template-columns: 1fr; \}/);
  assert.match(mobile, /\.existing-checkout-actions button \{ width: 100%/);
  assert.match(css, /\.before-pay-dialog :focus-visible \{ outline: 3px solid/, "focus ring is inherited");
  assert.doesNotMatch(css, /existing-checkout-current-(grid|highlight)/, "obsolete selectors removed");
});

function createDraftHarness({ cart = [], pending = null } = {}) {
  const session = new Map();
  const fieldValues = { "cco-notes": "Keep the entrance clear", "cco-venue-street": "Rizal Ave" };
  const fields = Object.entries(fieldValues).map(([id, value]) => ({ id, name: "", value, type: "text" }));
  const state = { cart: cart.slice(), fetches: 0, toasts: [] };
  const base = createRecoveryContext({
    fields,
    globals: {
      sessionStorage: storage(session),
      DB: { cart: () => state.cart, set: (key, value) => { if (key === "cart") state.cart = value; } },
      DIRECT_PACKAGE_BOOKING_KEY: "pkg",
      PENDING_CUSTOMER_CHECKOUT_KEY: "yps_pending_customer_checkout",
      getDirectPackageBooking: () => null,
      setCheckoutSelectionSource() {},
      getSelectedCheckoutAddons: () => [],
      setSelectedCheckoutAddons() {},
      setCheckoutMode() {},
      fetch: async () => { state.fetches += 1; throw new Error("no network in draft tests"); },
      showToast: (type, message) => state.toasts.push({ type, message })
    }
  });
  const { context } = base;
  vm.runInContext(slice(checkoutSource, "function clearPendingCustomerCheckout", "function removeCompletedCheckoutLines"), context);
  // The real clearPendingCustomerCheckout replaces the harness stub above.
  vm.runInContext(slice(checkoutSource, "function resolveCheckoutServerReviewTarget", "function routeCheckoutToServerReview"), context);
  if (pending) session.set("yps_pending_customer_checkout", JSON.stringify(pending));
  return { ...base, context, session, state, fieldValues };
}

const savedDraft = () => ({
  fields: [
    { id: "cco-notes", name: "", index: 0, value: "Keep the entrance clear", checked: false },
    { id: "cco-venue-street", name: "", index: 1, value: "Rizal Ave", checked: false }
  ],
  paymentPlan: "50_percent",
  shopFulfillment: null,
  eventType: "Birthday",
  ai: null,
  filesNeeded: []
});

const readRestoreDraft = context => vm.runInContext("pendingCheckoutFormRestore", context);

// 6. Return without changes keeps details
test("returning from PayMongo without changes restores form details and attempt key", () => {
  const pending = { customer_id: 7, mode: "booking", created_at: new Date().toISOString(), checkout_attempt_key: "attempt-1", form_draft: savedDraft(), cart_snapshot: [{ id: "svc-1", qty: 1 }], selection_modified_since_save: false, restored_on_return: false };
  const harness = createDraftHarness({ cart: [], pending });
  harness.context.restorePendingCheckoutCart(pending);
  assert.equal(readRestoreDraft(harness.context).fields.length, 2);
  assert.equal(harness.context.checkoutWizardState.attemptKey, "attempt-1");
  assert.equal(harness.state.cart.length, 1, "unchanged selection restores the cart");
});

// 7. Return after changing selections keeps inputs but not the stale cart
test("returning after changing selections preserves entered inputs and never resurrects the stale cart", () => {
  const pending = { customer_id: 7, mode: "booking", created_at: new Date().toISOString(), checkout_attempt_key: "attempt-1", form_draft: { ...savedDraft(), ai: { id: 99 } }, cart_snapshot: [{ id: "shop-600", price: 600, qty: 1 }], selection_modified_since_save: true, restored_on_return: false };
  const harness = createDraftHarness({ cart: [{ id: "svc-7500", price: 7500, qty: 1 }], pending });
  harness.context.restorePendingCheckoutCart(pending);
  const restore = readRestoreDraft(harness.context);
  assert.equal(restore.fields.find(field => field.id === "cco-notes").value, "Keep the entrance clear");
  assert.equal(restore.ai, null, "stale AI draft is not restored for a modified selection");
  assert.deepEqual(harness.state.cart.map(item => item.id), ["svc-7500"]);
  assert.equal(JSON.stringify(restore).includes("checkout_url"), false);
});

// 8. Repeated updates do not clear the form
test("repeat returns and repeated Update Checkout keep non-payment inputs and drop payment state", () => {
  const pending = { customer_id: 7, mode: "booking", created_at: new Date().toISOString(), checkout_attempt_key: "attempt-1", checkout_url: "https://checkout.paymongo.com/cs_stale", form_draft: savedDraft(), trusted_totals: { payment_required_now: 4050 }, cart_snapshot: [], selection_modified_since_save: false, restored_on_return: true };
  const harness = createDraftHarness({ pending });
  harness.context.restorePendingCheckoutCart(pending);
  assert.equal(readRestoreDraft(harness.context).fields.length, 2, "second return still restores inputs");

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    harness.context.getPendingCustomerCheckout = () => pending;
    harness.context.resetPendingAttemptForFreshCheckout({ reason: "Session expired." });
    const stored = harness.session.get("yps_checkout_recovery_draft");
    assert.ok(stored, `recovery draft kept after update #${attempt}`);
    assert.doesNotMatch(stored, /checkout_url|paymongo|payment_required_now|4050|attempt-1/);
    assert.equal(harness.session.has("yps_pending_customer_checkout"), false, "stale pending attempt removed");
  }
  assert.equal(harness.state.fetches, 0, "resetting locally never calls the payment backend");
  assert.ok(harness.state.toasts.some(toast => /expired/i.test(toast.message)));

  harness.fields.forEach(field => { field.value = ""; });
  vm.runInContext("pendingCheckoutFormRestore = null", harness.context);
  harness.context.restoreCheckoutFormDraft({ finish: true });
  assert.equal(harness.fields.find(field => field.id === "cco-notes").value, "Keep the entrance clear");
  assert.equal(harness.fields.find(field => field.id === "cco-venue-street").value, "Rizal Ave");
  assert.equal(harness.session.has("yps_checkout_recovery_draft"), false, "recovery draft is one-shot");
});

test("recovery drafts from another customer or older than two hours are ignored", () => {
  const harness = createDraftHarness();
  harness.session.set("yps_checkout_recovery_draft", JSON.stringify({ customer_id: 8, created_at: new Date().toISOString(), draft: savedDraft() }));
  assert.equal(harness.context.readCheckoutRecoveryDraft(), null);
  harness.session.set("yps_checkout_recovery_draft", JSON.stringify({ customer_id: 7, created_at: new Date(Date.now() - 3 * 3600000).toISOString(), draft: savedDraft() }));
  assert.equal(harness.context.readCheckoutRecoveryDraft(), null);
  assert.equal(harness.session.has("yps_checkout_recovery_draft"), false);
  harness.session.set("yps_checkout_recovery_draft", JSON.stringify({ customer_id: 7, created_at: new Date().toISOString(), draft: savedDraft() }));
  harness.context.clearPendingCustomerCheckout();
  assert.equal(harness.session.has("yps_checkout_recovery_draft"), false, "logout/payment completion clears the draft");
});

// 9. Invalid sessions cannot be reused
test("expired, non-HTTPS, changed or ambiguous sessions are never offered for reuse", () => {
  const ctx = createRecoveryContext();
  const evaluate = (status, snap = snapshot(), pending = matchingPending()) => ctx.context.evaluateExistingCheckoutMatch(pending, status, snap);
  assert.equal(evaluate(serverStatus()).canContinueExisting, true);
  assert.equal(evaluate(serverStatus({ status: "expired" })).canContinueExisting, false);
  // A combined checkout has no server-side resume route, so an unusable URL means it cannot continue.
  assert.equal(evaluate(serverStatus({ checkout_group_id: 88, checkout_url: "http://insecure.example/cs" })).canContinueExisting, false);
  assert.equal(evaluate(serverStatus({ checkout_group_id: 88, checkout_url: "" })).canContinueExisting, false);
  // A standalone record is resumed only through the trusted server revalidator (never the stale URL),
  // and the browser then redirects only to an HTTPS URL with matching trusted totals.
  const redirectContext = vm.createContext({ ...ctx.context, checkoutWizardState: { mode: "booking" } });
  vm.runInContext(slice(read("public/js/customer/features/payments.js"), "function hasRequiredCheckoutRecords", "function getCheckoutPaymentBreakdown"), redirectContext);
  const trusted = { booking_id: 1, trusted_totals: { payment_required_now: 3750 } };
  assert.equal(redirectContext.canRedirectToPreparedCheckout({ ...trusted, checkout_url: "http://insecure.example/cs" }, "booking", { expectedPaymentNow: 3750 }), false);
  assert.equal(redirectContext.canRedirectToPreparedCheckout({ ...trusted, checkout_url: "https://checkout.paymongo.com/cs_new" }, "booking", { expectedPaymentNow: 4050 }), false);
  assert.equal(redirectContext.canRedirectToPreparedCheckout({ ...trusted, checkout_url: "https://checkout.paymongo.com/cs_new" }, "booking", { expectedPaymentNow: 3750 }), true);
  assert.equal(evaluate(serverStatus({ authoritative_totals: { total_amount: 8100, payment_required_now: 4050 } })).canContinueExisting, false);
  const ambiguous = evaluate(serverStatus({ status: "provider_manual_review" }));
  assert.equal(ambiguous.canReplace, false);
  assert.equal(ambiguous.canContinueExisting, false);
});

test("blocked replacement offers Back only and explains why", () => {
  const ctx = createRecoveryContext();
  const status = serverStatus({ status: "provider_manual_review", authoritative_totals: { total_amount: 8100, payment_required_now: 4050 } });
  const { dialog } = openDialog(ctx, { pending: { checkout_fingerprint: "fp-old" }, status, snap: snapshot() });
  assert.match(dialog.innerHTML, /is-blocked/);
  assert.match(dialog.innerHTML, /requires verification/);
  assert.doesNotMatch(dialog.innerHTML, /data-existing-action="update"/);
  assert.doesNotMatch(dialog.innerHTML, /data-existing-action="continue"/);
});

// Server-required review routing
test("server review errors return to the relevant step and flag the field instead of Step 1", () => {
  const { context } = createDraftHarness();
  const target = data => context.resolveCheckoutServerReviewTarget(data);
  assert.deepEqual({ ...target({ code: "CHECKOUT_REVIEW_REQUIRED", message: "The selected event date is closed." }) }, { step: 2, fieldId: "cco-date", kind: "schedule" });
  assert.equal(target({ code: "CHECKOUT_REVIEW_REQUIRED", message: "Bookings need at least four hours notice." }).step, 2);
  assert.equal(target({ code: "CHECKOUT_REVIEW_REQUIRED", message: "The prepared Event Venue could not be verified." }).fieldId, "cco-venue-street");
  assert.equal(target({ code: "CHECKOUT_TOTAL_CHANGED", message: "Booking pricing changed." }).step, 4);
  assert.equal(target({ code: "CHECKOUT_ATTEMPT_MISMATCH" }).step, 1);
  assert.equal(target({ code: "CHECKOUT_REVIEW_REQUIRED", message: "Some items are no longer available." }).step, 2, "availability problems point at the schedule");
});

// 10. Replacement never duplicates records (client side) and backend guard suite still present
test("Update Checkout uses only the existing resolve endpoint and never creates records itself", () => {
  const body = slice(recoverySource, "async function reconcileCheckoutBeforePayment", "window.addEventListener('pageshow'");
  const endpoints = [...body.matchAll(/fetch\(([^,]+)/g)].map(match => match[1].trim());
  assert.ok(endpoints.every(expr => /paymongo|sales-checkout|booking/.test(expr)), "continue path only posts to the existing prepared record");
  assert.match(body, /resolveCustomerCheckoutAttempt\(pending\.checkout_attempt_key\)/);
  assert.ok(fs.existsSync(path.join(ROOT, "tests/repeated-checkout-service-manifest.test.js")), "backend replacement/duplicate guards are covered by the manifest suite");
});
