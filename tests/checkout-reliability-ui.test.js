const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const read = name => fs.readFileSync(name, 'utf8');
function fn(source, name, end) { return source.slice(source.indexOf(`function ${name}`), source.indexOf(end, source.indexOf(`function ${name}`))); }
function node() {
  return { checked: false, disabled: false, isConnected: true, listeners: {},
    addEventListener(type, callback) { this.listeners[type] = callback; },
    setAttribute() {}, focus() { this.focused = true; }, remove() { this.removed = true; }, close() {}, showModal() { this.open = true; },
    fire(type, event = {}) { this.listeners[type]?.({ preventDefault() {}, ...event }); } };
}
function modalContext(composition) {
  const checkbox = node(), confirm = node(), back = node(), dialog = node(), focus = node();
  confirm.disabled = true;
  dialog.querySelector = selector => selector === 'input' ? checkbox : selector.includes('confirm') ? confirm : back;
  const context = vm.createContext({ PartyShopPaymentPolicy: require("../public/js/shared/payment-policy"), document: { activeElement: focus, createElement: () => dialog, body: { append() {} } },
    getCheckoutComposition: () => composition, getActiveCheckoutCart: () => [],
    getBookingCartSubtotal: items => items.reduce((total, item) => total + item.price, 0),
    getCheckoutAddonsTotal: () => 0, getSelectedCheckoutAddons: () => [], getActiveDirectPackageBooking: () => null,
    getSelectedBookingPaymentPlan: () => '50_percent', normalizeBookingPaymentPlan: value => value === 'full' ? 'full' : '50_percent',
    renderCheckoutPaymentTerms: options => options.shopOnly ? '<p>Order fulfillment</p>' : '<p>Booking confirmation</p>',
    escHtml: String, formatPesoHtml: String });
  const payments = read('public/js/customer/features/payments.js');
  vm.runInContext(fn(payments, 'getCheckoutPaymentBreakdown', 'let remainingBalanceSubmissionPromise'), context);
  vm.runInContext(read('public/js/customer/features/payment-consent.js'), context);
  return { context, checkbox, confirm, back, dialog, focus };
}
for (const kind of ['package', 'service', 'rental', 'sale', 'package+sale', 'rental+sale', 'ai+sale']) {
  test(`Before You Pay gates ${kind}, starts unchecked and requires one explicit acknowledgment`, async () => {
    const sale = kind === 'sale', combined = kind.includes('+');
    const { context, dialog, checkbox, confirm, focus } = modalContext({ mode: sale ? 'sale' : combined ? 'combined' : 'booking',
      hasRentals: kind.includes('rental'), bookingItems: sale ? [] : [{ price: 1500 }], saleItems: sale || combined ? [{ price: 500 }] : [] });
    const promise = context.requestCheckoutPaymentConsent();
    assert.equal(context.requestCheckoutPaymentConsent(), promise);
    assert.match(dialog.innerHTML, /Before You Pay/);
    assert.match(dialog.innerHTML, /within 12 hours after successful payment/);
    assert.match(dialog.innerHTML, /subject to PartyShop staff approval/);
    assert.equal(checkbox.checked, false);
    assert.equal(confirm.disabled, true);
    if (!kind.includes('rental')) assert.doesNotMatch(dialog.innerHTML, /rental dates/);
    let resolved = false;
    promise.then(() => { resolved = true; });
    confirm.fire('click');
    await Promise.resolve();
    assert.equal(resolved, false);
    checkbox.checked = true; checkbox.fire('change'); confirm.fire('click'); confirm.fire('click');
    assert.equal(await promise, true);
    assert.equal(checkbox.checked, false);
    assert.equal(focus.focused, true);
    assert.equal(dialog.removed, true);
  });
}
test('Back and Escape cancel acknowledgment; reopening is unchecked', async () => {
  const { context, checkbox, back, dialog } = modalContext({ mode: 'sale', bookingItems: [], saleItems: [{ price: 500 }] });
  let promise = context.requestCheckoutPaymentConsent();
  checkbox.checked = true; back.fire('click');
  assert.equal(await promise, false);
  promise = context.requestCheckoutPaymentConsent();
  assert.equal(checkbox.checked, false);
  dialog.fire('cancel');
  assert.equal(await promise, false);
});
test('actual submit dispatcher performs no checkout work before consent and ignores double clicks', async () => {
  let accept, prepared = 0, reconciled = 0;
  const context = vm.createContext({ customerCheckoutSubmissionPromise: null,
    validateCheckoutWizardStep: () => true, getCheckoutWizardFinalStep: () => 4,
    checkoutWizardState: { retryDisabledUntil: 0 }, requestCheckoutPaymentConsent: () => new Promise(resolve => { accept = resolve; }),
    document: { querySelector: () => null }, getActiveCheckoutCart: () => [], getCheckoutComposition: () => ({ mode: 'combined' }),
    setCheckoutMode() {}, refreshCheckoutAttemptForCurrentSelection() {}, savePendingCustomerCheckout() {},
    reconcileCheckoutBeforePayment: async () => { reconciled++; return false; },
    prepareCombinedCheckoutFromCustomerPage: async () => { prepared++; }, setTimeout });
  vm.runInContext(fn(read('public/js/customer/app.js'), 'customerCompleteCheckoutFromCustomerPage', 'async function completeSalesCheckoutFromCustomerPage'), context);
  const promise = context.customerCompleteCheckoutFromCustomerPage();
  assert.equal(context.customerCompleteCheckoutFromCustomerPage(), promise);
  assert.equal(prepared, 0); assert.equal(reconciled, 0);
  accept(true); await promise;
  assert.equal(prepared, 1); assert.equal(reconciled, 1);
  assert.equal(context.checkoutWizardState.termsAccepted, false);
  const cancelled = context.customerCompleteCheckoutFromCustomerPage(); accept(false); await cancelled;
  assert.equal(prepared, 1);
});
test('browser and server allocations agree at cent boundaries for combined and full totals', () => {
  const { calculateTrustedCheckoutPayment } = require('../src/utils/checkout/checkout-payment');
  const { context } = modalContext({});
  for (const bookingSubtotal of [0.01, 1.01, 999.99, 1500]) for (const salesSubtotal of [0.01, 7.02, 500]) for (const paymentPlan of ['full', '50_percent']) {
    const client = context.getCheckoutPaymentBreakdown({ bookingSubtotal, salesSubtotal, paymentPlan });
    const server = calculateTrustedCheckoutPayment({ bookingSubtotal, salesSubtotal, paymentOption: paymentPlan });
    assert.equal(client.requiredPaymentNow, server.paymentRequiredNow);
    assert.equal(client.bookingRequiredNow, server.bookingPaymentRequired);
    assert.equal(client.salesRequiredNow, server.salesPaymentRequired);
    assert.equal(client.remainingBalance, server.remainingCombinedBalance);
  }
});
test('customer-bound recovery rejects stale and other-account drafts and deletes legacy local storage', () => {
  const local = new Map([['pending', 'legacy']]), session = new Map();
  const storage = map => ({ getItem: key => map.get(key), removeItem: key => map.delete(key) });
  const context = vm.createContext({ localStorage: storage(local), sessionStorage: storage(session), PENDING_CUSTOMER_CHECKOUT_KEY: 'pending', getLoggedInCustomer: () => ({ id: 7 }) });
  vm.runInContext(fn(read('public/js/customer/features/checkout.js'), 'getPendingCustomerCheckout', 'function getCheckoutLineSignature'), context);
  const draft = { customer_id: 7, mode: 'combined', created_at: new Date().toISOString(), form_draft: { date: '2099-01-01' } };
  session.set('pending', JSON.stringify(draft));
  assert.equal(context.getPendingCustomerCheckout().form_draft.date, '2099-01-01');
  assert.equal(local.size, 0);
  session.set('pending', JSON.stringify({ ...draft, customer_id: 8 }));
  assert.equal(context.getPendingCustomerCheckout(), null);
  session.set('pending', JSON.stringify({ ...draft, created_at: new Date(Date.now() - 3 * 3600000).toISOString() }));
  assert.equal(context.getPendingCustomerCheckout(), null);
  assert.equal(session.size, 0);
});
test('shared calendar handles leap days and month alignment without time-of-day cutoff', () => {
  const { monthDays } = require('../public/js/shared/calendar-days');
  assert.equal(monthDays(2028, 1).filter(Boolean).length, 29);
  assert.equal(monthDays(2027, 1).filter(Boolean).length, 28);
  assert.equal(monthDays(2026, 10)[0].value, '2026-11-01');
});

for (const [navigation, paid, unavailable] of [['cancel', true, false], ['cancel', false, false], ['success', false, false], ['success', false, true], ['', false, false]]) {
  test(`return ${navigation || 'browser refresh'} reconciles paid=${paid} unavailable=${unavailable} before restoring or completing`, async () => {
    const actions = [];
    const pending = { checkout_attempt_key: 'test-key', mode: 'booking', booking_id: 9 };
    const context = vm.createContext({ URLSearchParams,
      window: { location: { search: navigation ? `?view=checkout&payreturn=${navigation}` : '', origin: 'https://party.test', pathname: '/' }, history: { replaceState() {} } },
      document: { title: 'PartyShop' }, getPendingCustomerCheckout: () => pending,
      getLoggedInCustomer: () => ({ id: 7 }),
      readCustomerCheckoutAttempt: async () => { actions.push('verify'); if (unavailable) throw new Error('offline'); return { already_paid: paid }; },
      verifyStandaloneCheckoutPayment: async () => null,
      removeCompletedCheckoutLines: () => actions.push('remove'), hostReferenceFiles: { clear() {} },
      clearPendingCustomerCheckout: () => actions.push('clear'), clearCheckoutAttemptMetadata() {}, updateCartUI: async () => {},
      custNav: page => actions.push(page), showCheckoutCompleteConfirmation: () => actions.push('success'),
      restorePendingCheckoutCart: () => actions.push('restore'), showCustomAlert: (_message, title) => actions.push(title) });
    const source = read('public/js/customer/features/payments.js');
    vm.runInContext(source.slice(source.indexOf('let paymentReturnPromise')), context);
    await context.handlePaymongoReturn();
    assert.equal(actions[0], 'verify');
    if (paid) { assert.ok(actions.includes('success')); assert.ok(!actions.includes('restore')); }
    else { assert.ok(actions.includes('restore')); assert.ok(actions.includes('Payment Not Completed')); assert.ok(!actions.includes('clear')); }
  });
}

test('login promotion loops, pauses when hidden or reduced motion is enabled, and owns one timer', () => {
  const timers = new Map(), events = {}, motionEvents = {}, nodes = {};
  let sequence = 0, observer;
  for (const id of ['auth-promo-title', 'auth-promo-copy', 'auth-promo-pause']) nodes[id] = node();
  nodes['auth-promo-pause'].querySelector = () => (nodes.icon ||= {});
  const motion = { matches: false, addEventListener: (name, callback) => { motionEvents[name] = callback; } };
  const panel = { querySelector: () => ({ animate() {} }) };
  const document = { hidden: false, querySelector: () => panel, getElementById: id => nodes[id], addEventListener: (name, callback) => { events[name] = callback; } };
  const context = vm.createContext({ document, window: { matchMedia: () => motion, addEventListener: (name, callback) => { events[name] = callback; } },
    setInterval: callback => { timers.set(++sequence, callback); return sequence; }, clearInterval: id => timers.delete(id),
    IntersectionObserver: class { constructor(callback) { observer = callback; } observe() {} } });
  vm.runInContext(read('public/js/customer/features/login-promotion.js'), context);
  observer([{ isIntersecting: true }]); observer([{ isIntersecting: true }]);
  assert.equal(timers.size, 1);
  for (let count = 0; count < 5; count++) [...timers.values()][0]();
  assert.equal(nodes['auth-promo-title'].textContent, 'Make every celebration memorable.');
  document.hidden = true; events.visibilitychange(); assert.equal(timers.size, 0);
  document.hidden = false; events.visibilitychange(); assert.equal(timers.size, 1);
  motion.matches = true; motionEvents.change(); assert.equal(timers.size, 0);
  motion.matches = false; motionEvents.change(); events.pagehide(); assert.equal(timers.size, 0);
});

test('closure calendar selects today as one closed day and permits inspecting existing closed dates', () => {
  const dialog = node(), trigger = node();
  dialog.querySelector = () => trigger;
  const form = { elements: { start_date: { value: '' }, end_date: { value: '' } } };
  const context = vm.createContext({ document: { getElementById: id => id === 'businessClosureForm' ? form : null,
    createElement: () => dialog, querySelector: () => trigger, body: { append() {} } },
    window: { BusinessAvailability: { timing: () => ({ today: '2026-11-08', date: '2026-11-09' }) } },
    configuredBusinessClosures: [{ start_date: '2026-11-08', end_date: '2026-11-08', is_active: true }],
    PartyCalendar: require('../public/js/shared/calendar-days'), syncClosureDateLabels() {} });
  vm.runInContext(read('public/js/admin/features/closure-calendar.js'), context);
  context.openClosureCalendar('start_date');
  assert.match(dialog.innerHTML, /data-day="2026-11-08"[^>]*aria-label="2026-11-08, already closed"/);
  assert.doesNotMatch(dialog.innerHTML.match(/<button[^>]*data-day="2026-11-08"[^>]*>/)[0], /disabled/);
  dialog.fire('click', { target: { closest: () => ({ dataset: { day: '2026-11-08' }, hasAttribute: () => false }) } });
  assert.equal(form.elements.start_date.value, '2026-11-08');
  assert.equal(form.elements.end_date.value, '2026-11-08');
  assert.equal(trigger.focused, true);
});

test('recovery captures and restores venue codes, schedule, notes and fulfillment without storing files or credentials', () => {
  const fields = [
    { id: 'cco-date', name: '', value: '2099-01-02', type: 'date' },
    { id: 'cco-venue-city-code', name: '', value: '123456789', type: 'hidden' },
    { id: 'cco-notes', name: '', value: 'Keep the entrance clear', type: 'textarea' },
    { id: 'reference', name: '', value: 'C:/fakepath/private.jpg', type: 'file', files: [{}] },
    { id: 'credential', name: '', value: 'must-never-store', type: 'password' }
  ];
  const context = vm.createContext({ document: {
    querySelectorAll: selector => selector.includes('input,') ? fields : selector.includes('type="file"') ? [fields[3]] : [],
    getElementById: id => fields.find(field => field.id === id)
  }, window: { addEventListener() {}, aiCheckoutDraft: { id: 11, version: 2, review: { event_date: '2099-01-02' } } },
  checkoutWizardState: { shopFulfillment: { method: 'delivery', date: '2099-01-02', address: 'Event Hall', contactPhone: '09123456789' } },
  getSelectedBookingPaymentPlan: () => 'full', setSelectedBookingPaymentPlan() {}, getCheckoutWizardFinalStep: () => 4,
  refreshCheckoutDateControl() {}, getPendingCustomerCheckout: () => ({ booking_id: 1 }) });
  vm.runInContext(read('public/js/customer/features/checkout-recovery.js'), context);
  const draft = context.captureCheckoutFormDraft();
  assert.equal(draft.fields.length, 3);
  assert.doesNotMatch(JSON.stringify(draft), /must-never-store|fakepath/);
  context.savedDraft = draft;
  vm.runInContext('pendingCheckoutFormRestore = savedDraft', context);
  fields[0].value = ''; fields[1].value = ''; fields[2].value = '';
  context.restoreCheckoutFormDraft({ finish: true });
  assert.equal(fields[0].value, '2099-01-02'); assert.equal(fields[1].value, '123456789');
  assert.equal(fields[2].value, 'Keep the entrance clear');
  assert.equal(context.checkoutWizardState.shopFulfillment.address, 'Event Hall');
  assert.equal(context.checkoutWizardState.currentStep, 4);
  assert.equal(context.checkoutWizardState.termsAccepted, false);
});
