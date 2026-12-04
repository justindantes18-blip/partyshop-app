const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const {
  cleanCustomizationRequests,
  stageCustomizationRequestDraftsInTransaction,
  activateConfirmedCustomizationRequestsInTransaction
} = require("../src/services/custom-requests/customization-request-activation");

function fakeBookingConnection({ customizable = true, status = "awaiting_payment" } = {}) {
  const state = {
    status,
    drafts: [],
    activeRequests: [],
    messages: []
  };

  return {
    state,
    query(sql, params, callback) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      let result = [];

      if (/FROM bookings b INNER JOIN booking_items/i.test(normalized)) {
        result = [{ customer_id: 25, inventory_id: 9, quantity: 2, item_name: "Balloons", is_customizable: customizable ? 1 : 0 }];
      } else if (/SELECT id, booking_code AS transaction_code/i.test(normalized)) {
        result = [{ id: 44, transaction_code: "BK-44", customer_id: 25, customer_name: "Customer A", status: state.status, event_type: "Birthday", event_date: "2026-10-01" }];
      } else if (/SELECT \* FROM customization_request_drafts/i.test(normalized)) {
        result = state.drafts.filter(row => !row.custom_request_id);
      } else if (/INSERT INTO customization_request_drafts/i.test(normalized)) {
        state.drafts.push({
          id: state.drafts.length + 1,
          customer_id: params[0],
          booking_id: params[1],
          sales_order_id: params[2],
          inventory_id: params[3],
          service_id: params[4],
          variant_id: params[5],
          item_name: params[7],
          quantity: params[8],
          message: params[9],
          reference_image: params[10],
          custom_request_id: null
        });
        result = { insertId: state.drafts.length, affectedRows: 1 };
      } else if (/INSERT INTO custom_item_requests/i.test(normalized)) {
        const insertId = 500 + state.activeRequests.length + 1;
        state.activeRequests.push({ insertId, params });
        result = { insertId, affectedRows: 1 };
      } else if (/INSERT INTO custom_request_messages/i.test(normalized)) {
        state.messages.push(params);
        result = { insertId: 700 + state.messages.length, affectedRows: 1 };
      } else if (/UPDATE customization_request_drafts SET custom_request_id/i.test(normalized)) {
        const draft = state.drafts.find(row => Number(row.id) === Number(params[1]));
        if (draft && !draft.custom_request_id) draft.custom_request_id = Number(params[0]);
        result = { affectedRows: draft ? 1 : 0 };
      } else if (/FROM booking_service_selections/i.test(normalized)) {
        result = [];
      }

      callback(null, result);
    }
  };
}

test("draft validation keeps item identity server-authoritative and rejects non-customizable targets", async () => {
  const connection = fakeBookingConnection({ customizable: false });
  await assert.rejects(
    stageCustomizationRequestDraftsInTransaction(connection, {
      customerId: 25,
      bookingId: 44,
      requests: [{ inventory_id: 9, message: "Pink lettering" }]
    }),
    error => error.statusCode === 409 && /not customizable/i.test(error.message)
  );
  assert.equal(connection.state.drafts.length, 0);
});

test("customer payloads cannot promote an arbitrary existing upload path to a trusted reference", async () => {
  const connection = fakeBookingConnection();
  const staged = await stageCustomizationRequestDraftsInTransaction(connection, {
    customerId: 25,
    bookingId: 44,
    requests: [{ inventory_id: 9, _trusted_reference_image: "/uploads/not-owned.png" }]
  });
  assert.deepEqual(staged, []);
  assert.equal(connection.state.drafts.length, 0);
});

test("booking drafts stay private before confirmation and activate exactly once after confirmation", async () => {
  const connection = fakeBookingConnection();
  await stageCustomizationRequestDraftsInTransaction(connection, {
    customerId: 25,
    bookingId: 44,
    requests: [{ inventory_id: 9, message: "Pink lettering", reference_image_index: 0 }],
    uploadedReferences: [{ path: "/uploads/owned.png", name: "owned.png" }]
  });

  assert.equal(connection.state.drafts.length, 1);
  assert.equal(connection.state.activeRequests.length, 0);
  assert.deepEqual(await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId: 44 }), []);

  connection.state.status = "confirmed";
  const first = await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId: 44 });
  const retry = await activateConfirmedCustomizationRequestsInTransaction(connection, { bookingId: 44 });
  assert.equal(first.length, 1);
  assert.deepEqual(retry, []);
  assert.equal(connection.state.activeRequests.length, 1);
  assert.equal(connection.state.messages.length, 1);
});

test("all checkout modes stage drafts and only payment finalizers call activation", () => {
  const bookingCreate = read("src/routes/booking/booking-create-routes.js");
  const salesCreate = read("src/routes/checkout/sales-order-checkout-routes.js");
  const combinedCreate = read("src/routes/checkout/combined-checkout-prepare-routes.js");
  const bookingPayments = read("src/services/booking/booking-payments.js");
  const salesPayments = read("src/services/sales/sales-order-payments.js");

  assert.match(bookingCreate, /stageCustomizationRequestDraftsInTransaction/);
  assert.match(salesCreate, /stageCustomizationRequestDraftsInTransaction/);
  assert.equal((combinedCreate.match(/stageCustomizationRequestDraftsInTransaction/g) || []).length >= 3, true);
  assert.doesNotMatch(bookingCreate, /await createStructuredServiceBookingRequests/);
  assert.match(bookingPayments, /activateConfirmedCustomizationRequestsInTransaction/);
  assert.match(salesPayments, /activateConfirmedCustomizationRequestsInTransaction/);
});

test("catalog, cart, checkout, and package components preserve separate optional drafts", () => {
  const catalog = read("public/js/customer/features/catalog.js");
  const cart = read("public/js/customer/features/cart.js");
  const checkout = read("public/js/customer/features/checkout.js");
  const app = read("public/js/customer/app.js");

  assert.match(catalog, /Number\(service\.is_customizable \|\| 0\) !== 1/);
  assert.match(catalog, /Customization Request/);
  assert.match(catalog, /data-service-custom-preference/);
  assert.doesNotMatch(catalog, /sendCustomItemRequest/);
  assert.match(cart, /existing\.customization_request = item\.customization_request/);
  assert.match(cart, /customizationReferenceFiles\.delete\(String\(selectedItem\?\.id \|\| id\)\)/);
  assert.match(checkout, /renderCheckoutCustomizationRequests/);
  assert.match(checkout, /packageCustomizationDraftKey/);
  assert.match(checkout, /filter\(item => Number\(item\.is_customizable \|\| 0\) === 1\)/);
  assert.match(app, /packageBookingCustomizationRequests/);
  assert.match(app, /packageSalesCustomizationRequests/);
});

test("cancellation preserves conversations and moves active requests to the closest supported state", () => {
  const activation = read("src/services/custom-requests/customization-request-activation.js");
  const bookingCancellation = read("src/routes/booking/booking-cancellation-routes.js");
  const salesStatus = read("src/routes/admin/admin-sales-order-routes.js");
  assert.match(activation, /SET status = 'declined'/);
  assert.doesNotMatch(activation, /DELETE FROM custom_item_requests/);
  assert.match(bookingCancellation, /declineCustomizationRequestsForCancelledTransactionInTransaction/);
  assert.match(salesStatus, /declineCustomizationRequestsForCancelledTransactionInTransaction/);
});

test("draft parser preserves both transaction targets but enforces exactly one catalog target", () => {
  const rows = cleanCustomizationRequests([
    { inventory_id: 9, variant_id: 3, message: "A" },
    { service_id: 14, message: "B" }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].inventoryId, 9);
  assert.equal(rows[1].serviceId, 14);
  assert.throws(
    () => cleanCustomizationRequests([{ inventory_id: 9, service_id: 14, message: "Invalid" }]),
    /exactly one item or service/i
  );
});
