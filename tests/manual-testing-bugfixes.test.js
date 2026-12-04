const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const read = relPath => fs.readFileSync(path.join(ROOT, relPath), "utf8");

function sliceFn(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `Expected marker not found: ${startMarker}`);
  const end = endMarker ? source.indexOf(endMarker, start) : source.length;
  assert.ok(end > start, `Expected end marker not found after ${startMarker}: ${endMarker}`);
  return source.slice(start, end);
}

function makeFakeElement(tagName = "div") {
  return {
    tagName: String(tagName).toUpperCase(),
    id: "",
    className: "",
    innerHTML: "",
    textContent: "",
    hidden: false,
    disabled: false,
    checked: false,
    open: false,
    isConnected: true,
    dataset: {},
    attributes: {},
    listeners: {},
    classList: {
      set: new Set(),
      add(...names) { names.forEach(n => this.set.add(n)); },
      remove(...names) { names.forEach(n => this.set.delete(n)); },
      toggle(name, force) {
        const next = force === undefined ? !this.set.has(name) : Boolean(force);
        if (next) this.set.add(name); else this.set.delete(name);
        return next;
      },
      contains(name) { return this.set.has(name); }
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    getAttribute(k) { return this.attributes[k] ?? null; },
    addEventListener(type, fn) {
      this.listeners[type] = this.listeners[type] || [];
      this.listeners[type].push(fn);
    },
    fire(type, event = {}) {
      for (const fn of this.listeners[type] || []) {
        fn({ preventDefault() {}, currentTarget: this, target: this, ...event });
      }
    },
    focus() { this.focused = true; },
    remove() { this.removed = true; this.isConnected = false; },
    showModal() { this.open = true; },
    close() {
      this.open = false;
      this.fire("close");
    },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
}

function createResolutionRouteHarness(options = {}) {
  const queries = [];
  const released = { dates: 0, teams: 0, productHolds: [] };
  const finalized = { combined: 0, sales: 0, booking: 0 };

  const attemptRow = options.attemptRow ? { ...options.attemptRow } : null;
  const providerSession = options.providerSession || null;
  const expireOutcome = options.expireOutcome || { status: "expired" };
  const ambiguousRecoveryOutcome = options.ambiguousRecoveryOutcome || null;

  const mapOwnedAttemptRow = row => ({
    attempt_id: row.id,
    attempt_key: row.attempt_key,
    customer_id: row.customer_id,
    checkout_mode: row.checkout_mode || "combined",
    status: row.status,
    booking_id: row.booking_id || null,
    sales_order_id: row.sales_order_id || null,
    checkout_group_id: row.checkout_group_id || null,
    attempt_paymongo_id: row.paymongo_checkout_id || null,
    checkout_url: row.checkout_url || null,
    trusted_totals_json: row.trusted_totals_json || "{}",
    response_json: row.response_json || "{}",
    booking_paid: row.booking_paid || 0,
    booking_paymongo_id: row.paymongo_checkout_id || null,
    sales_paid: row.sales_paid || 0,
    sales_paymongo_id: row.paymongo_checkout_id || null,
    group_paymongo_id: row.paymongo_checkout_id || null
  });

  const txQuery = async (_conn, sql, params = []) => {
    queries.push({ sql, params });
    if (sql.includes("FROM checkout_attempts ca") && sql.includes("WHERE ca.customer_id = ?")) {
      return attemptRow ? [mapOwnedAttemptRow(attemptRow)] : [];
    }
    if (sql.includes("FROM checkout_attempts") && sql.includes("FOR UPDATE")) {
      return attemptRow ? [{ ...attemptRow }] : [];
    }
    if (/^\s*UPDATE\s+checkout_attempts/i.test(sql)) {
      if (attemptRow) {
        attemptRow.status = "expired";
        attemptRow.paymongo_checkout_id = null;
        attemptRow.checkout_url = null;
      }
      return { affectedRows: 1 };
    }
    if (/^\s*UPDATE\s+(bookings|sales_orders|checkout_groups)/i.test(sql)) {
      return { affectedRows: 1 };
    }
    throw new Error(`Unexpected SQL in resolution harness: ${sql}`);
  };

  const { createCheckoutAttemptResolutionRoutes } = require("../src/routes/checkout/checkout-attempt-resolution-routes");
  const router = createCheckoutAttemptResolutionRoutes({
    requireCustomer: (_req, _res, next) => next && next(),
    dbQuery: (sql, params) => txQuery(null, sql, params),
    transactionQuery: txQuery,
    withDbTransaction: work => work({}),
    retrievePayMongoCheckoutSession: async id => {
      if (typeof providerSession === "function") return providerSession(id);
      return providerSession;
    },
    expirePayMongoCheckoutSession: async id => {
      if (typeof expireOutcome === "function") return expireOutcome(id);
      return { id, attributes: { status: expireOutcome.status } };
    },
    recoverAmbiguousPayMongoCheckoutAttempt: async () => {
      if (ambiguousRecoveryOutcome && attemptRow) {
        Object.assign(attemptRow, ambiguousRecoveryOutcome);
      }
    },
    releaseBookingEventDatesInTransaction: async () => { released.dates += 1; },
    releaseServiceTeamReservationsInTransaction: async () => { released.teams += 1; },
    lockPaymentAttempts: async () => {},
    releaseAttemptProductHold: async (_conn, attempt, nextStatus, reason) => {
      released.productHolds.push({ id: attempt.id, nextStatus, reason });
    },
    finalizeCombinedCheckoutPayment: async () => { finalized.combined += 1; },
    finalizeSalesOrderPayment: async () => { finalized.sales += 1; },
    finalizeBookingPayment: async () => { finalized.booking += 1; },
    logServerError: () => {}
  });

  // Express 5 router stack inspection
  const postLayer = router.stack.find(layer => layer.route && layer.route.methods.post);
  const handler = postLayer.route.stack.at(-1).handle;

  return {
    queries,
    released,
    finalized,
    attemptRow,
    async invoke(key = "checkout-attempt-247") {
      const res = {
        code: 200,
        headers: {},
        data: null,
        set(k, v) { this.headers[k] = v; },
        status(c) { this.code = c; return this; },
        json(d) { this.data = d; return this; }
      };
      await handler({ authUser: { id: 7 }, params: { key } }, res);
      return res;
    }
  };
}

function createCustomerCheckoutFrontendHarness(initialState = {}) {
  const sessionStore = new Map();
  const localStore = new Map();
  const storage = map => ({
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  });

  const state = {
    customerId: 7,
    cart: initialState.cart || [],
    aiDraft: initialState.aiDraft || null,
    directPackage: initialState.directPackage || null,
    addons: initialState.addons || [],
    paymentPlan: initialState.paymentPlan || "50_percent",
    formValues: {
      "cco-date": "2026-12-15",
      "cco-end-date": "2026-12-15",
      "cco-start-time": "14:00",
      "cco-end-time": "18:00",
      "cco-guests": "50",
      "cco-venue": "Emerald Hall",
      "sale-fulfillment-method": "pickup",
      "sale-pickup-date": "2026-12-15",
      "sale-pickup-time": "10:00",
      ...(initialState.formValues || {})
    },
    redirectedUrls: [],
    alerts: [],
    toasts: [],
    dialogs: [],
    fetchHandler: initialState.fetchHandler || (async () => ({ ok: false, status: 404, json: async () => ({}) }))
  };

  const domElements = new Map();
  const getEl = id => {
    if (!domElements.has(id)) {
      const el = makeFakeElement("input");
      el.id = id;
      Object.defineProperty(el, "value", {
        get: () => (id in state.formValues ? state.formValues[id] : ""),
        set: v => { state.formValues[id] = String(v ?? ""); }
      });
      domElements.set(id, el);
    }
    return domElements.get(id);
  };

  const context = vm.createContext({
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    crypto: require("node:crypto"),
    PartyShopPaymentPolicy: require("../public/js/shared/payment-policy"),
    CustomerUiUtils: require("../public/js/customer/features/customer-ui-utils"),
    sessionStorage: storage(sessionStore),
    localStorage: storage(localStore),
    checkoutMode: initialState.checkoutMode || "combined",
    directPackageBooking: state.directPackage,
    selectedCheckoutAddons: state.addons,
    checkoutGroupId: initialState.checkoutGroupId || null,
    customerUnauthorizedHandled: false,
    checkoutWizardState: { step: 4, termsAccepted: false, retryDisabledUntil: 0, mode: initialState.checkoutMode || "combined" },
    hostReferenceFiles: new Map(),
    customizationReferenceFiles: new Map(),
    pendingCheckoutFormRestore: null,
    DB: {
      cart: () => (typeof context.normalizeCustomerCart === "function" ? context.normalizeCustomerCart(state.cart) : state.cart),
      set(key, val) { if (key === "cart") state.cart = val; }
    },
    window: {
      crypto: require("node:crypto"),
      aiCheckoutDraft: state.aiDraft,
      addEventListener: () => {},
      location: {
        origin: "https://partyshop.test",
        pathname: "/",
        search: "",
        assign: url => state.redirectedUrls.push(url),
        set href(url) { state.redirectedUrls.push(url); },
        get href() { return state.redirectedUrls.at(-1) || "https://partyshop.test/"; }
      },
      history: { replaceState() {} }
    },
    document: {
      title: "PartyShop",
      activeElement: makeFakeElement("button"),
      body: { append: dialog => state.dialogs.push(dialog) },
      getElementById: id => {
        if (id in state.formValues) return getEl(id);
        return null;
      },
      querySelector: sel => {
        if (sel === 'input[name="sale-fulfillment-method"]:checked') {
          return { value: state.formValues["sale-fulfillment-method"] || "pickup" };
        }
        return null;
      },
      querySelectorAll: () => []
    },
    fetch: async (...args) => {
      const res = await state.fetchHandler(...args);
      if (res && !res.headers) {
        res.headers = { get: name => (String(name).toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null) };
      }
      if (res && !res.text && typeof res.json === "function") {
        res.text = async () => JSON.stringify(await res.json());
      }
      return res;
    },
    getLoggedInCustomer: () => (state.customerId ? { id: state.customerId } : null),
    escHtml: v => String(v ?? ""),
    formatPesoHtml: v => `₱${Number(v || 0).toFixed(2)}`,
    formatCustomerDate: v => String(v || ""),
    formatCustomerBookingTime: v => String(v || ""),
    dateOnly: v => String(v || "").slice(0, 10),
    normalizeServiceDurationSelection: v => v || null,
    isCateringCatalogItem: () => false,
    checkoutRequiresCateringGuestCount: () => false,
    getTrustedCheckoutCateringPax: () => 0,
    getSelectedCheckoutAddons: () => state.addons,
    setSelectedCheckoutAddons: next => { state.addons = next; },
    getCheckoutAddonsTotal: () => state.addons.reduce((sum, a) => sum + Number(a.price || 0) * Number(a.qty || 1), 0),
    getBookingCartSubtotal: items => items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 1), 0),
    getCheckoutSelectedVariants: items => items.filter(i => Number(i.variant_id) > 0).map(i => ({
      inventory_id: Number(i.inventory_id),
      variant_id: Number(i.variant_id),
      qty: Number(i.qty || 1)
    })),
    collectStructuredCheckoutVenue: () => ({ venue: state.formValues["cco-venue"] || "" }),
    restoreStructuredCheckoutVenue: () => {},
    syncCheckoutScheduleFields: () => {},
    syncSaleFulfillmentFields: () => {},
    syncCustomerRequiredFields: () => {},
    syncCustomerCheckoutPaymentState: () => {},
    renderCheckoutOrderSummary: () => {},
    updateCartUI: async () => {},
    custNav: () => {},
    showCustomAlert: (msg, title) => state.alerts.push({ title, msg }),
    showToast: (type, msg) => state.toasts.push({ type, msg }),
    showCheckoutCompleteConfirmation: () => {},
    handleCustomerUnauthorizedResponse: () => false
  });

  context.document.createElement = tag => {
    const el = makeFakeElement(tag);
    el.subNodes = {};
    el.querySelector = sel => {
      if (sel === "input") sel = "#before-pay-agree";
      if (!el.subNodes[sel]) el.subNodes[sel] = makeFakeElement("button");
      return el.subNodes[sel];
    };
    return el;
  };

  const cartSource = read("public/js/customer/features/cart.js");
  vm.runInContext(
    sliceFn(cartSource, "function positiveCartInteger", "function applyCustomizationDraftToCartLine"),
    context
  );

  const checkoutSource = read("public/js/customer/features/checkout.js");
  vm.runInContext(
    sliceFn(checkoutSource, "const DIRECT_PACKAGE_BOOKING_KEY", "function getCheckoutDurationPreviewValues"),
    context
  );
  vm.runInContext(
    sliceFn(checkoutSource, "const PENDING_CUSTOMER_CHECKOUT_KEY", "function isSaleOnlyCart"),
    context
  );
  vm.runInContext(
    sliceFn(checkoutSource, "function setCheckoutMode", "function goToCheckout"),
    context
  );
  vm.runInContext(
    sliceFn(checkoutSource, "function markCheckoutAttemptForReview", "function renderCheckoutProgress"),
    context
  );

  // Override getSelectedBookingPaymentPlan to read from state.paymentPlan in headless VM
  context.getSelectedBookingPaymentPlan = () => context.normalizeBookingPaymentPlan(state.paymentPlan);

  const salesSource = read("public/js/customer/features/sales-orders.js");
  vm.runInContext(sliceFn(salesSource, "function buildSalesCheckoutItems", ""), context);

  vm.runInContext(read("public/js/customer/features/payments.js"), context);

  vm.runInContext(read("public/js/customer/features/checkout-recovery.js"), context);

  return { context, state, sessionStore };
}

// Scenario 1: Exact ₱600 shop item + ₱7,500 service 50% downpayment mismatch (₱4,050 blocked -> ₱3,750 created)
test("Scenario 1: returning from PayMongo, removing ₱600 shop item, and selecting ₱7,500 service at 50% blocks stale ₱4,050 session and prepares ₱3,750", async () => {
  let resolveEndpointCalled = 0;
  const staleStatusPayload = {
    attempt_id: 247,
    attempt_key: "checkout-attempt-247",
    status: "awaiting_payment",
    payment_status: "awaiting_payment",
    already_paid: false,
    checkout_mode: "combined",
    payment_option: "50_percent",
    booking_id: 1146,
    sales_order_id: 501,
    checkout_group_id: 88,
    booking_code: "BK-2026-1007",
    order_code: "SO-2026-0501",
    checkout_code: "CG-2026-0088",
    reference_code: "BK-2026-1007 / SO-2026-0501",
    checkout_url: "https://checkout.paymongo.com/cs_stale_4050",
    has_active_session: true,
    can_replace: true,
    authoritative_totals: {
      booking_subtotal: 7500,
      sales_subtotal: 600,
      total_amount: 8100,
      payment_required_now: 4050,
      remaining_balance: 4050
    },
    event_schedule: {
      event_date: "2026-12-15",
      event_end_date: "2026-12-15",
      event_start_time: "14:00",
      event_end_time: "18:00"
    },
    authoritative_manifest: {
      package_id: null,
      booking_items_sig: "service:201:0:1",
      sales_items_sig: "301:0:1:600.00"
    }
  };

  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "booking",
    paymentPlan: "50_percent",
    cart: [
      { id: "svc-201", service_id: 201, item_type: "service", name: "Full Event Styling", price: 7500, qty: 1 }
    ],
    fetchHandler: async (url, init = {}) => {
      if (url.endsWith("/status")) {
        return { ok: true, status: 200, json: async () => staleStatusPayload };
      }
      if (url.endsWith("/resolve") && init.method === "POST") {
        resolveEndpointCalled += 1;
        return { ok: true, status: 200, json: async () => ({ resolved: true, status: "expired" }) };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }
  });

  context.savePendingCustomerCheckout({ mode: "booking", checkout_attempt_key: "checkout-attempt-247" });
  const currentSnapshot = context.buildCurrentReviewedCheckoutSnapshot();
  assert.equal(currentSnapshot.totals.total_amount, 7500);
  assert.equal(currentSnapshot.totals.payment_required_now, 3750);
  assert.equal(currentSnapshot.totals.remaining_balance, 3750);
  assert.equal(currentSnapshot.sales_items_sig, "");

  const matchResult = context.evaluateExistingCheckoutMatch(
    context.getPendingCustomerCheckout(),
    staleStatusPayload,
    currentSnapshot
  );
  assert.equal(matchResult.matches, false);
  assert.ok(matchResult.reasons.some(r => /payment due now/i.test(r)));
  assert.ok(matchResult.reasons.some(r => /shop items|checkout type changed/i.test(r)));

  const reconcilePromise = context.reconcileCheckoutBeforePayment();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(state.redirectedUrls.length, 0, "Must never auto-redirect to stale ₱4,050 PayMongo URL");
  assert.equal(state.dialogs.length, 1, "Must open Review Existing Checkout dialog");
  const dialogHtml = state.dialogs[0].innerHTML;
  assert.match(dialogHtml, /BK-2026-1007/);
  assert.match(dialogHtml, /8100\.00/);
  assert.match(dialogHtml, /4050\.00/);
  assert.match(dialogHtml, /3750\.00/);
  assert.doesNotMatch(dialogHtml, /Continue Existing Payment/, "Continue Existing Payment must be hidden on mismatch");
  assert.match(dialogHtml, /Update Checkout/);

  state.dialogs[0].querySelector('[data-existing-action="update"]').fire("click");
  const handledByOldSession = await reconcilePromise;
  assert.equal(handledByOldSession, false, "Must proceed to create fresh revalidated checkout after resolution");
  assert.equal(resolveEndpointCalled, 1);
  assert.notEqual(context.getOrCreateCheckoutAttemptKey(), "checkout-attempt-247");
  assert.equal(state.cart.some(item => Number(item.price) === 600), false, "Removed ₱600 shop item must stay absent");

  assert.equal(
    context.canRedirectToPreparedCheckout(
      { booking_id: 1146, checkout_url: "https://checkout.paymongo.com/cs_stale_4050", trusted_totals: { payment_required_now: 4050 } },
      "booking",
      { expectedPaymentNow: 3750 }
    ),
    false
  );
  assert.equal(
    context.canRedirectToPreparedCheckout(
      { booking_id: 1147, checkout_url: "https://checkout.paymongo.com/cs_new_3750", trusted_totals: { payment_required_now: 3750 } },
      "booking",
      { expectedPaymentNow: 3750 }
    ),
    true
  );
});

// Scenario 2: Removal of an item after returning from PayMongo never resurrects removed items
test("Scenario 2: removing an item after PayMongo return never resurrects the old cart from pending draft", () => {
  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "sale",
    paymentPlan: "full",
    cart: [{ id: "prod-301", inventory_id: 301, item_type: "for_sale", name: "Balloon Pack", price: 600, qty: 1 }]
  });
  context.savePendingCustomerCheckout({ mode: "sale" });

  state.cart = [];
  context.restorePendingCheckoutCart();
  assert.equal(state.cart.length, 1);

  state.cart = [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }];
  context.markPendingCheckoutSelectionModified();

  context.restorePendingCheckoutCart();
  assert.equal(state.cart.length, 1);
  assert.equal(state.cart[0].service_id, 201);
});

// Scenario 3: Changed quantities and variants trigger authoritative mismatch
test("Scenario 3: changing product quantity or variant invalidates existing checkout match", () => {
  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "sale",
    paymentPlan: "full",
    cart: [{ id: "prod-1", inventory_id: 55, variant_id: 10, item_type: "for_sale", name: "Foil Balloon", price: 300, qty: 2 }]
  });
  const baseStatus = {
    checkout_mode: "sale",
    payment_option: "full",
    authoritative_totals: { total_amount: 600, payment_required_now: 600 },
    authoritative_manifest: { sales_items_sig: "55:10:2" }
  };
  assert.equal(context.evaluateExistingCheckoutMatch({}, baseStatus).matches, true);

  state.cart = [{ id: "prod-1", inventory_id: 55, variant_id: 11, item_type: "for_sale", name: "Foil Balloon", price: 300, qty: 2 }];
  const variantMismatch = context.evaluateExistingCheckoutMatch({}, baseStatus);
  assert.equal(variantMismatch.matches, false);
  assert.ok(variantMismatch.reasons.some(r => /variants|quantities/i.test(r)));

  state.cart = [{ id: "prod-1", inventory_id: 55, variant_id: 10, item_type: "for_sale", name: "Foil Balloon", price: 300, qty: 3 }];
  const qtyMismatch = context.evaluateExistingCheckoutMatch({}, baseStatus);
  assert.equal(qtyMismatch.matches, false);
});

// Scenario 4: Changed event schedule triggers authoritative mismatch
test("Scenario 4: changing event date or time invalidates existing checkout match even with identical items and price", () => {
  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "booking",
    paymentPlan: "50_percent",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }]
  });
  const baseStatus = {
    checkout_mode: "booking",
    payment_option: "50_percent",
    authoritative_totals: { total_amount: 7500, payment_required_now: 3750 },
    event_schedule: {
      event_date: "2026-12-15",
      event_end_date: "2026-12-15",
      event_start_time: "14:00",
      event_end_time: "18:00"
    },
    authoritative_manifest: { booking_items_sig: "", sales_items_sig: "" }
  };
  assert.equal(context.evaluateExistingCheckoutMatch({}, baseStatus).matches, true);

  state.formValues["cco-date"] = "2026-12-20";
  state.formValues["cco-end-date"] = "2026-12-20";
  const dateMismatch = context.evaluateExistingCheckoutMatch({}, baseStatus);
  assert.equal(dateMismatch.matches, false);
  assert.ok(dateMismatch.reasons.some(r => /schedule changed/i.test(r)));
});

// Scenario 5: Changed payment option (50_percent vs full) triggers mismatch
test("Scenario 5: switching payment option between 50% downpayment and full payment blocks stale session reuse", () => {
  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "booking",
    paymentPlan: "full",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }]
  });
  const status50 = {
    checkout_mode: "booking",
    payment_option: "50_percent",
    authoritative_totals: { total_amount: 7500, payment_required_now: 3750 },
    event_schedule: {
      event_date: "2026-12-15",
      event_end_date: "2026-12-15",
      event_start_time: "14:00",
      event_end_time: "18:00"
    },
    authoritative_manifest: { booking_items_sig: "", sales_items_sig: "" }
  };
  const result = context.evaluateExistingCheckoutMatch({}, status50);
  assert.equal(result.matches, false);
  assert.ok(result.reasons.some(r => /payment plan changed/i.test(r)));
  assert.equal(state.paymentPlan, "full");
});

// Scenario 6: Unchanged checkout safely offers Continue Existing Payment and reuses matching session
test("Scenario 6: unchanged checkout offers Continue Existing Payment and redirects to the valid PayMongo URL", async () => {
  const matchingStatus = {
    attempt_id: 300,
    attempt_key: "checkout-attempt-300",
    status: "awaiting_payment",
    payment_status: "awaiting_payment",
    already_paid: false,
    checkout_mode: "booking",
    payment_option: "50_percent",
    booking_id: 1200,
    booking_code: "BK-2026-1200",
    reference_code: "BK-2026-1200",
    checkout_url: "https://checkout.paymongo.com/cs_valid_3750",
    has_active_session: true,
    can_replace: true,
    authoritative_totals: {
      booking_subtotal: 7500,
      sales_subtotal: 0,
      total_amount: 7500,
      payment_required_now: 3750,
      remaining_balance: 3750
    },
    event_schedule: {
      event_date: "2026-12-15",
      event_end_date: "2026-12-15",
      event_start_time: "14:00",
      event_end_time: "18:00"
    },
    authoritative_manifest: {
      package_id: null,
      booking_items_sig: "service:201:0:1",
      sales_items_sig: ""
    }
  };

  const { context, state } = createCustomerCheckoutFrontendHarness({
    attemptKey: "checkout-attempt-300",
    checkoutMode: "booking",
    paymentPlan: "50_percent",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }],
    fetchHandler: async () => ({ ok: true, status: 200, json: async () => matchingStatus })
  });
  context.savePendingCustomerCheckout({ mode: "booking", checkout_attempt_key: "checkout-attempt-300" });

  const promise = context.reconcileCheckoutBeforePayment();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(state.dialogs.length, 1);
  assert.match(state.dialogs[0].innerHTML, /Continue Existing Payment/);
  assert.doesNotMatch(state.dialogs[0].innerHTML, /Update Checkout/);

  state.dialogs[0].querySelector('[data-existing-action="continue"]').fire("click");
  const handled = await promise;
  assert.equal(handled, true);
  assert.deepEqual(state.redirectedUrls, ["https://checkout.paymongo.com/cs_valid_3750"]);
});

// Scenario 7: Active previous payment session expires safely or blocks replacement if provider refuses expiry
test("Scenario 7: resolution route expires active PayMongo session before release, and blocks if provider stays active", async () => {
  const okHarness = createResolutionRouteHarness({
    attemptRow: {
      id: 247,
      customer_id: 7,
      attempt_key: "checkout-attempt-247",
      status: "awaiting_payment",
      booking_id: 1146,
      sales_order_id: 501,
      checkout_group_id: 88,
      paymongo_checkout_id: "cs_active_247",
      checkout_url: "https://checkout.paymongo.com/cs_active_247"
    },
    providerSession: { id: "cs_active_247", attributes: { status: "active" } },
    expireOutcome: { status: "expired" }
  });
  const okRes = await okHarness.invoke("checkout-attempt-247");
  assert.equal(okRes.code, 200);
  assert.equal(okRes.data.resolved, true);
  assert.equal(okHarness.attemptRow.status, "expired");
  assert.equal(okHarness.released.dates, 1);
  assert.equal(okHarness.released.teams, 1);
  assert.equal(okHarness.released.productHolds.length, 1);
  assert.equal(
    okHarness.queries.some(q => /UPDATE bookings SET subtotal|UPDATE bookings SET required_payment/i.test(q.sql)),
    false,
    "Must never overwrite historical booking totals"
  );

  const blockedHarness = createResolutionRouteHarness({
    attemptRow: {
      id: 248,
      customer_id: 7,
      attempt_key: "checkout-attempt-248",
      status: "awaiting_payment",
      booking_id: 1147,
      sales_order_id: 502,
      paymongo_checkout_id: "cs_still_active",
      checkout_url: "https://checkout.paymongo.com/cs_still_active"
    },
    providerSession: { id: "cs_still_active", attributes: { status: "active" } },
    expireOutcome: { status: "active" }
  });
  const blockedRes = await blockedHarness.invoke("checkout-attempt-248");
  assert.equal(blockedRes.code, 409);
  assert.equal(Boolean(blockedRes.data.resolved), false);
  assert.equal(blockedHarness.released.productHolds.length, 0, "Must retain stock holds when provider session stays active");
});

// Scenario 8: Ambiguous previous payment status blocks unsafe replacement and retains holds
test("Scenario 8: ambiguous payment attempt blocks unsafe replacement in both backend route and UI dialog", async () => {
  const ambiguousBackend = createResolutionRouteHarness({
    attemptRow: {
      id: 249,
      customer_id: 7,
      attempt_key: "checkout-attempt-249",
      status: "provider_ambiguous",
      booking_id: 1148,
      sales_order_id: 503
    },
    ambiguousRecoveryOutcome: { status: "provider_ambiguous" }
  });
  const res = await ambiguousBackend.invoke("checkout-attempt-249");
  assert.ok([409, 503].includes(res.code));
  assert.equal(Boolean(res.data.resolved), false);
  assert.equal(ambiguousBackend.released.productHolds.length, 0);

  const { context, state } = createCustomerCheckoutFrontendHarness({
    attemptKey: "checkout-attempt-249",
    checkoutMode: "booking",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }],
    fetchHandler: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        attempt_key: "checkout-attempt-249",
        status: "provider_ambiguous",
        payment_status: "provider_ambiguous",
        already_paid: false,
        can_replace: false,
        reference_code: "BK-2026-1148",
        authoritative_totals: { total_amount: 8100, payment_required_now: 4050 }
      })
    })
  });
  context.savePendingCustomerCheckout({ mode: "booking", checkout_attempt_key: "checkout-attempt-249" });
  const uiPromise = context.reconcileCheckoutBeforePayment();
  await new Promise(r => setTimeout(r, 10));
  const html = state.dialogs[0].innerHTML;
  assert.doesNotMatch(html, /Continue Existing Payment/);
  assert.doesNotMatch(html, /Update Checkout/);
  assert.match(html, /Back to Review/);
  state.dialogs[0].querySelector('[data-existing-action="back"]').fire("click");
  assert.equal(await uiPromise, true, "Back to Review must block proceeding to payment");
});

// Scenario 9: Expired session recovery releases holds and allows clean new checkout without restoring stale cart
test("Scenario 9: already-expired checkout attempt reconciles cleanly and renews attempt key for fresh validation", async () => {
  let resolveCalls = 0;
  const { context, state } = createCustomerCheckoutFrontendHarness({
    attemptKey: "checkout-attempt-expired",
    checkoutMode: "booking",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }],
    fetchHandler: async url => {
      if (url.endsWith("/status")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            attempt_key: "checkout-attempt-expired",
            status: "expired",
            payment_status: "expired",
            already_paid: false,
            can_replace: true
          })
        };
      }
      resolveCalls += 1;
      return { ok: true, status: 200, json: async () => ({ resolved: true, status: "expired" }) };
    }
  });
  context.savePendingCustomerCheckout({ mode: "booking", checkout_attempt_key: "checkout-attempt-expired" });
  const handled = await context.reconcileCheckoutBeforePayment();
  assert.equal(handled, false, "Must allow caller to proceed with new revalidated checkout creation");
  assert.equal(resolveCalls, 1);
  assert.notEqual(context.getOrCreateCheckoutAttemptKey(), "checkout-attempt-expired");
  assert.equal(state.dialogs.length, 0);
});

// Scenario 10: Duplicate checkout clicks (single-flight protection)
test("Scenario 10: duplicate checkout clicks share a single in-flight submission and respect cooldown", async () => {
  let releaseConsent;
  let prepareCalls = 0;
  const appSource = read("public/js/customer/app.js");
  const ctx = vm.createContext({
    Date,
    setTimeout,
    customerCheckoutSubmissionPromise: null,
    checkoutWizardState: { step: 4, termsAccepted: false, retryDisabledUntil: 0 },
    validateCheckoutWizardStep: () => true,
    getCheckoutWizardFinalStep: () => 4,
    requestCheckoutPaymentConsent: () => new Promise(resolve => { releaseConsent = resolve; }),
    document: { querySelector: () => null },
    getActiveCheckoutCart: () => [{ inventory_id: 1, item_type: "for_sale", price: 600, qty: 1 }],
    getCheckoutComposition: () => ({ mode: "sale" }),
    setCheckoutMode() {},
    refreshCheckoutAttemptForCurrentSelection() {},
    savePendingCustomerCheckout() {},
    reconcileCheckoutBeforePayment: async () => false,
    completeSalesCheckoutFromCustomerPage: async () => { prepareCalls += 1; }
  });
  vm.runInContext(
    sliceFn(appSource, "function customerCompleteCheckoutFromCustomerPage", "async function completeSalesCheckoutFromCustomerPage"),
    ctx
  );

  const first = ctx.customerCompleteCheckoutFromCustomerPage();
  const second = ctx.customerCompleteCheckoutFromCustomerPage();
  assert.equal(first, second);
  releaseConsent(true);
  await first;
  assert.equal(prepareCalls, 1);
});

// Scenario 11: Product hold release/retention correctness when provider actually captured payment
test("Scenario 11: resolution route never releases product holds when PayMongo reports paid, finalizing payment instead", async () => {
  const paidHarness = createResolutionRouteHarness({
    attemptRow: {
      id: 260,
      customer_id: 7,
      attempt_key: "checkout-attempt-260",
      status: "awaiting_payment",
      booking_id: 1160,
      sales_order_id: 510,
      checkout_group_id: 95,
      paymongo_checkout_id: "cs_paid_now",
      checkout_url: "https://checkout.paymongo.com/cs_paid_now"
    },
    providerSession: {
      id: "cs_paid_now",
      attributes: {
        status: "paid",
        payments: [{ id: "pay_999", attributes: { status: "paid", amount: 405000, paid_at: 1762600000 } }]
      }
    }
  });
  const res = await paidHarness.invoke("checkout-attempt-260");
  assert.equal(res.code, 200);
  assert.equal(res.data.already_paid, true);
  assert.equal(res.data.resolved, false);
  assert.equal(paidHarness.finalized.combined, 1);
  assert.equal(paidHarness.released.productHolds.length, 0, "Paid attempt must never release product holds");
});

// Scenario 12: Checkout review and PayMongo amount equality guard
test("Scenario 12: canRedirectToPreparedCheckout blocks PayMongo redirect when server payment_required_now mismatches reviewed due-now", () => {
  const { context } = createCustomerCheckoutFrontendHarness();
  const payload = {
    booking_id: 1146,
    checkout_url: "https://checkout.paymongo.com/cs_mismatch",
    trusted_totals: { payment_required_now: 4050 }
  };
  const ok = context.canRedirectToPreparedCheckout(payload, "booking", { expectedPaymentNow: 3750 });
  assert.equal(ok, false);
  assert.equal(payload.amountMismatch.reviewed, 3750);
  assert.equal(payload.amountMismatch.provider, 4050);
});

// Scenario 13: Correct 50% combined-checkout calculation vs booking-only 50% calculation
test("Scenario 13: 50% calculation matches server trusted calculation for both combined (₱8,100 -> ₱4,050) and service-only (₱7,500 -> ₱3,750)", () => {
  const { calculateTrustedCheckoutPayment } = require("../src/utils/checkout/checkout-payment");
  const { context } = createCustomerCheckoutFrontendHarness();

  const combinedServer = calculateTrustedCheckoutPayment({ bookingSubtotal: 7500, salesSubtotal: 600, paymentOption: "50_percent" });
  const combinedClient = context.getCheckoutPaymentBreakdown({ bookingSubtotal: 7500, salesSubtotal: 600, paymentPlan: "50_percent" });
  assert.equal(combinedClient.totalOrderValue, 8100);
  assert.equal(combinedServer.paymentRequiredNow, 4050);
  assert.equal(combinedServer.remainingCombinedBalance, 4050);
  assert.equal(combinedClient.requiredPaymentNow, 4050);

  const serviceOnlyServer = calculateTrustedCheckoutPayment({ bookingSubtotal: 7500, salesSubtotal: 0, paymentOption: "50_percent" });
  const serviceOnlyClient = context.getCheckoutPaymentBreakdown({ bookingSubtotal: 7500, salesSubtotal: 0, paymentPlan: "50_percent" });
  assert.equal(serviceOnlyClient.totalOrderValue, 7500);
  assert.equal(serviceOnlyServer.paymentRequiredNow, 3750);
  assert.equal(serviceOnlyServer.remainingCombinedBalance, 3750);
  assert.equal(serviceOnlyClient.requiredPaymentNow, 3750);
  assert.equal(serviceOnlyClient.remainingBookingBalance, 3750);
});

// Scenario 14: Shop-only full payment calculation and terms
test("Scenario 14: shop-only checkout enforces 100% full payment (₱600 -> ₱600 due, ₱0 balance) and shop-specific terms", () => {
  const { calculateTrustedCheckoutPayment } = require("../src/utils/checkout/checkout-payment");
  const { context } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "sale",
    paymentPlan: "50_percent",
    cart: [{ id: "prod-301", inventory_id: 301, item_type: "for_sale", name: "Party Banner", price: 600, qty: 1 }]
  });
  const snapshot = context.buildCurrentReviewedCheckoutSnapshot();
  const server = calculateTrustedCheckoutPayment({ bookingSubtotal: 0, salesSubtotal: 600, paymentOption: "full" });
  assert.equal(snapshot.payment_option, "full");
  assert.equal(snapshot.totals.payment_required_now, 600);
  assert.equal(snapshot.totals.remaining_balance, 0);
  assert.equal(server.paymentRequiredNow, 600);

  const shopTerms = context.renderCheckoutPaymentTerms({ shopOnly: true, includeRefundPolicy: false });
  assert.match(shopTerms, /Full Payment/i);
  assert.doesNotMatch(shopTerms, /Rental/i);
});

// Scenario 15: AI Package Builder checkout participates in canonical comparison and consent
test("Scenario 15: AI Package Builder checkout (aiCheckoutDraft) computes canonical snapshot and detects stale session mismatch", () => {
  const { context } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "booking",
    paymentPlan: "50_percent",
    cart: [],
    aiDraft: {
      id: 77,
      version: 1,
      review: {
        booking: [
          { key: "svc-501", kind: "service", id: 501, name: "AI Suggested Host", unit_price: 4500, quantity: 1 },
          { key: "rent-601", kind: "rental", id: 601, name: "AI Suggested Backdrop", unit_price: 3000, quantity: 1 }
        ],
        sales: []
      }
    }
  });
  const snapshot = context.buildCurrentReviewedCheckoutSnapshot();
  assert.equal(snapshot.totals.total_amount, 7500);
  assert.equal(snapshot.totals.payment_required_now, 3750);
  assert.match(snapshot.cart_signature, /ai-svc-501:0:501/);
  assert.match(snapshot.cart_signature, /ai-rent-601:601:0/);

  const staleCombinedStatus = {
    checkout_mode: "combined",
    payment_option: "50_percent",
    authoritative_totals: { total_amount: 8100, payment_required_now: 4050 },
    authoritative_manifest: { booking_items_sig: "", sales_items_sig: "301:0:1" }
  };
  assert.equal(context.evaluateExistingCheckoutMatch({}, staleCombinedStatus, snapshot).matches, false);
});

// Scenario 16: Consent checkbox default unchecked state & scoped CSS alignment rules
test("Scenario 16: Before You Pay consent checkbox starts unchecked, requires explicit check, and has non-stretched CSS sizing", async () => {
  const styleCss = read("public/css/style.css");
  const ruleMatch = styleCss.match(/\.before-pay-dialog\s+\.before-pay-agreement\s+input\[type="checkbox"\]\s*\{([^}]+)\}/);
  assert.ok(ruleMatch, "Expected scoped checkbox rule inside .before-pay-dialog");
  const declarations = ruleMatch[1];
  assert.match(declarations, /width:\s*18px/);
  assert.match(declarations, /min-height:\s*18px/);
  assert.match(declarations, /padding:\s*0/);
  assert.match(declarations, /flex:\s*0\s+0\s+18px/);

  const { context, state } = createCustomerCheckoutFrontendHarness({
    checkoutMode: "booking",
    cart: [{ id: "svc-201", service_id: 201, item_type: "service", name: "Styling", price: 7500, qty: 1 }]
  });
  vm.runInContext(read("public/js/customer/features/payment-consent.js"), context);

  const consentPromise = context.requestCheckoutPaymentConsent();
  const dialog = state.dialogs.at(-1);
  const checkbox = dialog.querySelector("#before-pay-agree");
  const confirmBtn = dialog.querySelector("[data-consent-confirm]");
  assert.equal(checkbox.checked, false);
  assert.equal(confirmBtn.disabled, true);
  assert.match(dialog.innerHTML, /autocomplete="off"/);

  confirmBtn.fire("click");
  checkbox.checked = true;
  checkbox.fire("change");
  assert.equal(confirmBtn.disabled, false);
  confirmBtn.fire("click");
  assert.equal(await consentPromise, true);
  assert.equal(checkbox.checked, false, "Checkbox must reset to unchecked on close");
});

// Scenario 17: Single refund-policy display with exact approved wording in Before You Pay modal
test("Scenario 17: Before You Pay modal renders the exact 12-hour refund wording once across all checkout modes", () => {
  const expectedText = "Voluntary cancellation refund requests must be submitted within 12 hours after successful payment and are subject to PartyShop staff approval. After 12 hours, payments are generally non-refundable for voluntary cancellations. Applicable consumer rights remain protected.";
  const policy = require("../public/js/shared/payment-policy");
  assert.equal(policy.refundText, expectedText);

  const modes = [
    { name: "booking-only", cart: [{ service_id: 1, item_type: "service", price: 7500, qty: 1 }] },
    { name: "rental-only", cart: [{ inventory_id: 2, item_type: "for_rent", price: 1500, qty: 1 }] },
    { name: "product-only", cart: [{ inventory_id: 3, item_type: "for_sale", price: 600, qty: 1 }] },
    { name: "combined", cart: [{ service_id: 1, item_type: "service", price: 7500, qty: 1 }, { inventory_id: 3, item_type: "for_sale", price: 600, qty: 1 }] }
  ];

  for (const entry of modes) {
    const { context, state } = createCustomerCheckoutFrontendHarness({ cart: entry.cart });
    vm.runInContext(read("public/js/customer/features/payment-consent.js"), context);
    context.requestCheckoutPaymentConsent();
    const html = state.dialogs.at(-1).innerHTML;
    const occurrences = html.split("within 12 hours after successful payment").length - 1;
    assert.equal(occurrences, 1, `Expected exactly 1 refund explanation in ${entry.name} modal, found ${occurrences}`);
    assert.ok(html.includes(expectedText), `Expected exact approved refund wording in ${entry.name}`);
    state.dialogs.at(-1).querySelector("[data-consent-back]").fire("click");
  }
});

// Scenario 18: Redesigned Request Booking Cancellation modal layout, copy, validation, and non-automatic refund behavior
test("Scenario 18: Request Booking Cancellation modal renders required copy, validates reason, and submits request without auto-refund", async () => {
  const alerts = [];
  const toasts = [];
  const fetchCalls = [];
  const elements = new Map();

  const bookingsSource = read("public/js/customer/features/bookings.js");
  const ctx = vm.createContext({
    CSS: { escape: String },
    console,
    PartyShopPaymentPolicy: require("../public/js/shared/payment-policy"),
    customerBookingState: {
      bookings: [{ id: "BK-2026-1007", booking_id: 1146, booking_code: "BK-2026-1007", status: "confirmed", cancellation_status: "none" }]
    },
    escHtml: String,
    formatCustomerDate: v => String(v || ""),
    formatPesoText: n => `PHP ${Number(n || 0).toFixed(2)}`,
    formatPesoHtml: n => `PHP ${Number(n || 0).toFixed(2)}`,
    showCustomAlert: (html, title, allowHtml, extraClass) => alerts.push({ html, title, allowHtml, extraClass }),
    closeCustomAlert: () => { alerts.push({ closed: true }); },
    showToast: (type, message) => toasts.push({ type, message }),
    handleCustomerUnauthorizedResponse: () => false,
    syncCustomerBookingsFromServer: async () => {},
    renderCustomerBookingsSummaryCards: () => {},
    renderCustomerBookingsPaymentReminder: () => {},
    renderCustomerBookingsPage: () => {},
    renderCustomerNextEvent: () => {},
    renderCustomerDashboardRecent: () => {},
    renderCustomerCalendar: () => {},
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      if (String(url).includes("cancellation-preview")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            summary: {
              total_paid: 1500,
              eligible_refund_amount: 1500,
              has_captured_payments: true,
              has_eligible_voluntary_refund: true,
              scenario: "within_window"
            },
            payments: [{ is_eligible: true, deadline_at: "2026-11-13T12:00:00.000Z" }]
          })
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ message: "Submitted" }) };
    },
    document: {
      getElementById: id => elements.get(id) || null,
      querySelector: sel => elements.get(sel) || null
    }
  });

  const reasonEl = makeFakeElement("textarea");
  reasonEl.value = "";
  const errorEl = makeFakeElement("div");
  errorEl.hidden = true;
  const submitBtn = makeFakeElement("button");
  submitBtn.textContent = "Submit Cancellation Request";
  elements.set("cancel-booking-reason", reasonEl);
  elements.set("cancel-booking-error", errorEl);
  elements.set('.js-confirm-cancel-booking[data-booking-id="1146"]', submitBtn);

  vm.runInContext(
    sliceFn(bookingsSource, "async function openCustomerCancelBookingPrompt", "async function openCustomerBookings"),
    ctx
  );

  await ctx.openCustomerCancelBookingPrompt(1146);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, "Request Booking Cancellation");
  assert.equal(alerts[0].extraClass, "customer-cancel-alert");
  assert.match(alerts[0].html, /BK-2026-1007/);
  assert.match(alerts[0].html, /Submitting this form sends a cancellation request for staff review\. Your booking schedule and reserved resources remain active until approved\./);
  assert.match(alerts[0].html, /Within 12-Hour Window/);
  assert.match(alerts[0].html, /In-Person Cash Claiming at YUS Party Favors/);
  assert.match(alerts[0].html, /Cancellation and refund requests are evaluated independently by staff\./);
  assert.match(alerts[0].html, /Reason for cancellation/);
  assert.match(alerts[0].html, /Tell us why you would like to cancel this booking/);
  assert.match(alerts[0].html, /Keep Booking/);
  assert.match(alerts[0].html, /Submit Cancellation Request/);

  fetchCalls.length = 0;
  await ctx.confirmCustomerCancelBooking(1146);
  assert.equal(fetchCalls.length, 0);
  assert.equal(reasonEl.getAttribute("aria-invalid"), "true");
  assert.equal(errorEl.hidden, false);

  reasonEl.value = "Event postponed due to family schedule change";
  reasonEl.fire("input");
  assert.equal(reasonEl.getAttribute("aria-invalid"), null);
  await ctx.confirmCustomerCancelBooking(1146);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/api/bookings/1146");
  assert.equal(fetchCalls[0].init.method, "DELETE");
  assert.equal(fetchCalls.some(c => c.url.includes("refund")), false);
});

// Scenario 19: Refund Requests discoverability across Customer Portal & Management Console + RBAC
test("Scenario 19: Refund Requests entry points, contextual pre-selection, Transactions tab/shortcut, and RBAC are wired", async () => {
  const bookingsSource = read("public/js/customer/features/bookings.js");
  const salesOrdersSource = read("public/js/customer/features/sales-orders.js");
  const refundsSource = read("public/js/customer/features/refunds.js");
  const adminHtml = read("public/admin.html");
  const opsRefundsSource = read("public/js/admin/features/ops-refunds.js");
  const refundRoutesSource = read("src/routes/checkout/refund-routes.js");

  assert.match(bookingsSource, /openCustomerRefundRequests[\s\S]*Refund History/);
  assert.match(bookingsSource, /data-csp-arg-0="booking"/);
  assert.match(salesOrdersSource, /openCustomerRefundRequests[\s\S]*Refund Requests/);
  assert.match(salesOrdersSource, /data-csp-arg-0="order"/);
  assert.doesNotMatch(salesOrdersSource, /Cancel Booking/i, "Sales orders must never mislabel a product purchase as a booking");

  assert.match(adminHtml, /id="txnJumpRefundsBtn"/);
  assert.match(adminHtml, /data-transaction-tab="refunds"/);
  assert.match(adminHtml, /id="txnRefundPendingTabBadge"/);
  assert.match(opsRefundsSource, /txnRefundPendingTabBadge/);
  assert.match(opsRefundsSource, /refund-management-guide/);
  assert.match(opsRefundsSource, /data-refund-filter="pending_review"/);

  assert.match(refundRoutesSource, /refundRoutes\.get\('\/customer\/refunds',\s*requireCustomer/);
  assert.match(refundRoutesSource, /refundRoutes\.post\('\/customer\/refunds',\s*requireCustomer/);
  assert.match(refundRoutesSource, /refundRoutes\.get\('\/admin\/refunds',\s*requireBackOffice/);
  assert.match(refundRoutesSource, /refundRoutes\.post\('\/admin\/refunds\/:id\/decision',\s*requireBackOffice/);

  const dialogs = [];
  const docListeners = {};
  const refundCtx = vm.createContext({
    Promise,
    FormData: class { entries() { return []; } [Symbol.iterator]() { return [][Symbol.iterator](); } },
    Object,
    Number,
    String,
    Date,
    PartyShopPaymentPolicy: require("../public/js/shared/payment-policy"),
    escHtml: String,
    formatPesoHtml: n => `₱${Number(n).toFixed(2)}`,
    fetch: async url => {
      if (url.includes("refund-payments")) {
        return {
          ok: true,
          json: async () => [
            { transaction_id: 11, booking_id: 1146, booking_code: "BK-2026-1007", receipt_no: "OR-11", amount: 3750 },
            { transaction_id: 12, sales_order_id: 501, order_code: "SO-2026-0501", receipt_no: "OR-12", amount: 600 }
          ]
        };
      }
      return { ok: true, json: async () => [] };
    },
    document: {
      activeElement: makeFakeElement("button"),
      getElementById: () => null,
      addEventListener: (k, fn) => { docListeners[k] = fn; },
      removeEventListener: () => {},
      body: { append: d => dialogs.push(d) },
      createElement: () => {
        const contentBox = makeFakeElement("div");
        const feedbackBox = makeFakeElement("div");
        const d = makeFakeElement("dialog");
        d.querySelector = sel => {
          if (sel === "[data-refund-content]") return contentBox;
          if (sel === "[data-refund-feedback]") return feedbackBox;
          return null;
        };
        d.querySelectorAll = () => [];
        d._contentBox = contentBox;
        return d;
      }
    }
  });
  vm.runInContext(refundsSource, refundCtx);
  await refundCtx.openCustomerRefundRequests("order", 501);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0]._contentBox.innerHTML, /value="12"[^>]*selected/);
  assert.match(dialogs[0]._contentBox.innerHTML, /Order SO-2026-0501/);
});

// Scenario 20: Shop Settings Closed Dates dark-mode styling & role-based permissions
test("Scenario 20: Shop Closed Dates uses dark-mode surfaces, distinct active/reopened badges, accessible buttons, and owner/admin RBAC", async () => {
  const adminCss = read("public/css/admin.css");

  const cardRule = adminCss.match(/\.business-closure-card\s*\{([^}]+)\}/);
  assert.ok(cardRule, "Expected .business-closure-card rule in admin.css");
  assert.doesNotMatch(cardRule[1], /#fff5f8/i, "Active closure card must not use pale pink/white #fff5f8 in dark mode");
  assert.match(cardRule[1], /var\(--surface-2/);
  assert.match(cardRule[1], /var\(--text/);

  assert.match(adminCss, /\.business-closure-card\.is-inactive\s*\{[^}]*var\(--surface-2/);
  assert.match(adminCss, /\.closure-status-badge\.is-closed\s*\{/);
  assert.match(adminCss, /\.closure-status-badge\.is-reopened\s*\{/);
  assert.match(adminCss, /\.business-closure-card\s+\.closure-action-btn:hover:not\(:disabled\)/);
  assert.match(adminCss, /\.business-closure-card\s+\.closure-action-btn:focus-visible/);
  assert.match(adminCss, /\.business-closure-card\s+\.closure-action-btn:disabled/);
  assert.match(adminCss, /html\[data-theme="light"\]\s+\.business-closure-card/);

  const configSource = read("public/js/admin/features/ops-config.js");
  const host = { innerHTML: "", isConnected: true };
  let canEdit = true;
  const ctx = vm.createContext({
    Promise,
    Number,
    String,
    Intl,
    Date,
    businessClosureLoadPromise: null,
    businessClosureListVersion: 0,
    configuredBusinessClosures: [],
    $: sel => (sel === "#businessClosureList" ? host : null),
    esc: String,
    closureDateLabel: d => d,
    canEditBusinessSchedulingConfiguration: () => canEdit,
    window: {
      BusinessAvailability: {
        timing: () => ({ today: "2026-11-08" }),
        accept: () => {}
      }
    },
    fetchJson: async () => ({
      closures: [
        { id: 1, start_date: "2026-12-24", end_date: "2026-12-25", reason: "Holiday inventory audit", is_active: true },
        { id: 2, start_date: "2026-12-30", end_date: "2026-12-30", reason: "", is_active: false }
      ]
    })
  });
  vm.runInContext(
    sliceFn(configSource, "function renderBusinessClosureSettings", "function resetBusinessClosureForm"),
    ctx
  );

  await ctx.loadBusinessClosures();
  assert.match(host.innerHTML, /business-closure-card is-active/);
  assert.match(host.innerHTML, /business-closure-card is-inactive/);
  assert.match(host.innerHTML, /closure-status-badge is-closed">Shop Closed/);
  assert.match(host.innerHTML, /closure-status-badge is-reopened">Reopened/);
  assert.match(host.innerHTML, /data-closure-edit="1"/);
  assert.match(host.innerHTML, /data-closure-deactivate="1"/);
  assert.doesNotMatch(host.innerHTML, /data-closure-deactivate="2"/, "Reopened card must not show Reopen Dates button");
  assert.doesNotMatch(host.innerHTML, /\bstyle=|\bonclick=/);

  canEdit = false;
  await ctx.loadBusinessClosures();
  assert.doesNotMatch(host.innerHTML, /data-closure-edit/);
  assert.doesNotMatch(host.innerHTML, /data-closure-deactivate/);
});
