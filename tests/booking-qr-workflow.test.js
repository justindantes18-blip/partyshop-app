const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  autoCompleteBookingFromQr
} = require("../src/services/booking/booking-qr-auto-completion");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

test("QR auto-completion requires delivery and trusted fulfillment readiness", async () => {
  let fulfillmentChecks = 0;
  let completionCalls = 0;

  const beforeDelivery = await autoCompleteBookingFromQr({
    bookingId: 41,
    query: async () => [{
      id: 41,
      booking_code: "BK-41",
      customer_id: 9,
      release_status: "pending"
    }],
    getFulfillment: async () => {
      fulfillmentChecks += 1;
      return { ready_to_complete: true };
    },
    complete: async () => {
      completionCalls += 1;
    }
  });

  assert.equal(beforeDelivery.completed, false);
  assert.equal(fulfillmentChecks, 0);
  assert.equal(completionCalls, 0);

  const blockedByTrustedRules = await autoCompleteBookingFromQr({
    bookingId: 41,
    query: async () => [{
      id: 41,
      booking_code: "BK-41",
      customer_id: 9,
      release_status: "delivered"
    }],
    getFulfillment: async () => {
      fulfillmentChecks += 1;
      return {
        ready_to_complete: false,
        payment: { complete: false },
        event_timing: { complete: false }
      };
    },
    complete: async () => {
      completionCalls += 1;
    }
  });

  assert.equal(blockedByTrustedRules.completed, false);
  assert.equal(fulfillmentChecks, 1);
  assert.equal(completionCalls, 0);
});

test("QR auto-completion delegates the final decision to completeBooking", async () => {
  const publications = [];
  const activities = [];
  let completionCalls = 0;

  const result = await autoCompleteBookingFromQr({
    bookingId: 42,
    actor: { id: 7, name: "QR Staff" },
    logAdminActivity: activity => activities.push(activity),
    query: async () => [{
      id: 42,
      booking_code: "BK-42",
      customer_id: 10,
      release_status: "delivered",
      status: "confirmed"
    }],
    getFulfillment: async () => ({ ready_to_complete: true }),
    complete: async ({ bookingId }) => {
      completionCalls += 1;
      assert.equal(bookingId, 42);
      return {
        changed: true,
        state: { booking_status: "completed" }
      };
    },
    publish: event => publications.push(event)
  });

  assert.equal(completionCalls, 1);
  assert.equal(result.completed, true);
  assert.equal(publications.length, 1);
  assert.equal(activities.length, 1);
  assert.match(activities[0].details, /QR action satisfied every trusted fulfillment requirement/);
});

test("QR completion orchestration is limited to QR mutation paths", () => {
  const fulfillmentRoutes = read("src/routes/booking/booking-fulfillment-routes.js");
  const deliveryRoutes = read("src/routes/booking/booking-delivery-routes.js");
  const returnRoutes = read("src/routes/booking/booking-return-routes.js");
  const paymentRoutes = read("src/routes/booking/booking-manual-payment-routes.js");

  assert.match(fulfillmentRoutes, /qrWorkflow && action === "complete"/);
  assert.match(fulfillmentRoutes, /Event Delivery must be confirmed before a service can be marked completed/);
  assert.match(fulfillmentRoutes, /"complete",\s*\{ qrWorkflow: true \}/);
  assert.doesNotMatch(
    fulfillmentRoutes.match(/routes\.post\(\s*"\/bookings\/:id\/service-fulfillments[\s\S]*?\n  \);/)?.[0] || "",
    /qrWorkflow: true/
  );
  for (const source of [deliveryRoutes, returnRoutes, paymentRoutes]) {
    assert.match(source, /tryAutoCompleteBookingFromQr/);
  }
});

test("QR page replaces progress diagnostics with content-aware operational sections", () => {
  const html = read("public/verify-booking.html");
  const client = read("public/js/verify-booking.js");

  assert.doesNotMatch(html, /<h2>Booking Fulfillment<\/h2>|booking-fulfillment\.css/);
  assert.doesNotMatch(client, /booking-fulfillment-progress|What's Left\?|data-qr-complete-booking/);
  assert.match(html, /id="service-items-section" hidden/);
  assert.match(html, /id="rental-items-section"/);
  assert.match(html, /id="shop-items-section"[^>]*hidden/);
  assert.match(client, /section\.hidden = services\.length === 0/);
  assert.match(client, /shopItemsSection\.hidden = !hasShopItems/);
  assert.match(client, /returnBtn\.hidden = !hasRentals \|\| !deliveryComplete/);
  assert.match(client, /deliveryComplete && eventComplete && !bookingCompleted/);
  assert.match(client, /returnBtn\.hidden = !hasRentals \|\| !deliveryComplete \|\| !eventComplete/);
  assert.match(client, /Available after the event ends on/);
  assert.match(client, /Available for return after the event ends/);
  assert.match(client, /Booking Completed/);
  assert.match(client, /Post-Event Fulfillment/);
  assert.match(client, /Mark Completed/);
  assert.doesNotMatch(client, /qty_returned:/);
});

test("QR page retains one Booking QR and standalone Sales Order QR separation", () => {
  const verification = read("src/routes/booking/booking-verification-routes.js");
  const bookingUi = read("public/js/customer/features/bookings.js");
  const receiptUi = read("public/js/customer/features/receipts.js");

  assert.match(verification, /WHERE booking_qr_token = \?/);
  assert.match(verification, /booking\.checkout_group_id/);
  assert.match(verification, /cg\.booking_id = \?/);
  assert.doesNotMatch(verification, /req\.body\??\.sales_order_id/);
  assert.match(bookingUi, /verify-booking\.html\?token=/);
  assert.match(receiptUi, /staff-scan\.html\?token=/);
});

test("QR operational controls remain touch-friendly at narrow widths", () => {
  const css = read("public/css/verify-booking.css");
  const mobile = css.slice(css.indexOf("@media (max-width: 520px)"));

  assert.match(css, /\.btn \{[\s\S]*?min-height: 48px/);
  assert.match(css, /\.item-name \{[\s\S]*?overflow-wrap: anywhere/);
  assert.match(mobile, /\.verify-page \{[\s\S]*?width: min\(100% - 24px, 1120px\)/);
  assert.match(mobile, /\.item-row \{[\s\S]*?grid-template-columns: auto minmax\(0, 1fr\)/);
  assert.match(mobile, /\.service-action-btn \{[\s\S]*?width: 100%/);
  assert.match(mobile, /\.payment-summary \{\s*grid-template-columns: 1fr/);
});

test("QR hidden states suppress delivered and non-applicable rental actions", () => {
  const client = read("public/js/verify-booking.js");
  const css = read("public/css/verify-booking.css");

  assert.match(css, /\[hidden\]\s*\{\s*display: none !important;/);
  assert.match(client, /document\.getElementById\("rental-items-section"\)\.hidden = !hasRentals/);
  assert.match(client, /document\.getElementById\("return-status-box"\)\.hidden = !hasRentals/);
  assert.match(client, /returnBtn\.hidden = !hasRentals \|\| !deliveryComplete \|\| !eventComplete/);
  assert.match(client, /deliverBtn\.hidden = deliveryComplete \|\| bookingCompleted/);
  assert.match(client, /document\.getElementById\("return-notes-group"\)\.hidden = returnBtn\.hidden/);
  assert.match(client, /deliverBtn\.hidden && returnBtn\.hidden/);
});

test("QR service actions use the accessible in-page confirmation dialog", () => {
  const html = read("public/verify-booking.html");
  const client = read("public/js/verify-booking.js");
  const css = read("public/css/verify-booking.css");
  const cancelHandler = client.slice(
    client.indexOf('serviceConfirmCancel?.addEventListener("click"'),
    client.indexOf('serviceConfirmSubmit?.addEventListener("click"')
  );
  const submitHandler = client.slice(
    client.indexOf('serviceConfirmSubmit?.addEventListener("click"'),
    client.indexOf('serviceConfirmDialog?.addEventListener("close"')
  );

  assert.match(html, /<dialog[\s\S]*id="service-confirm-dialog"/);
  assert.match(html, /aria-labelledby="service-confirm-title"/);
  assert.match(html, /aria-describedby="service-confirm-message"/);
  assert.match(client, /dialog\.showModal\(\)/);
  assert.match(client, /cancelButton\.focus\(\)/);
  assert.match(client, /returnFocus\?\.isConnected/);
  assert.match(client, /Confirm that \"\$\{serviceName\}\" has been completed/);
  assert.doesNotMatch(client, /window\.confirm|window\.alert|\bconfirm\s*\(|\balert\s*\(|\bprompt\s*\(/);
  assert.doesNotMatch(cancelHandler, /updateQrServiceFulfillment|fetch\s*\(/);
  assert.equal((submitHandler.match(/updateQrServiceFulfillment\s*\(/g) || []).length, 1);
  assert.match(client, /serviceMutationsInFlight\.has\(requestKey\)/);
  assert.match(css, /width: min\(440px, calc\(100vw - 32px\)\)/);
  assert.match(css, /\.qr-confirm-dialog__actions[\s\S]*grid-template-columns: repeat\(2/);
  assert.match(css.slice(css.indexOf("@media (max-width: 520px)")), /\.qr-confirm-dialog__actions \{\s*grid-template-columns: 1fr/);
});
