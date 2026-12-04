const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  completeLinkedSalesOrderInTransaction
} = require("../src/routes/booking/booking-delivery-routes");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

function publicError(statusCode, message) {
  return Object.assign(new Error(message), {
    isPublicQrError: true,
    statusCode
  });
}

test("booking delivery securely completes its paid linked Sales Order", async () => {
  const calls = [];
  const realtime = [];
  const query = async (_connection, sql, params) => {
    calls.push({ sql, params });
    if (/FROM checkout_groups cg/.test(sql)) {
      return [{
        id: 91,
        order_code: "SO-91",
        customer_id: 7,
        payment_status: "paid",
        status: "processing"
      }];
    }
    return { affectedRows: 1 };
  };

  const result = await completeLinkedSalesOrderInTransaction(
    {},
    {
      booking: {
        id: 42,
        checkout_group_id: 17,
        customer_id: 7,
        sales_order_id: 999
      },
      completedBy: "Staff User",
      createActionError: publicError,
      query,
      queueRealtime: (_connection, event) => realtime.push(event)
    }
  );

  assert.equal(result.changed, true);
  assert.equal(result.order.id, 91);
  assert.deepEqual(calls[0].params, [17, 42, 7]);
  assert.match(calls[0].sql, /cg\.id = \?/);
  assert.match(calls[0].sql, /cg\.booking_id = \?/);
  assert.match(calls[0].sql, /so\.customer_id = \?/);
  assert.match(calls[0].sql, /so\.checkout_group_id = cg\.id/);
  assert.doesNotMatch(calls[0].sql, /receipt_qr_token = \?/);
  assert.deepEqual(calls[1].params, ["Staff User", 91, 17]);
  assert.equal(realtime.length, 1);
});

test("linked Sales Order completion is idempotent", async () => {
  let queryCount = 0;
  let realtimeCount = 0;
  const result = await completeLinkedSalesOrderInTransaction(
    {},
    {
      booking: { id: 42, checkout_group_id: 17 },
      completedBy: "Staff User",
      createActionError: publicError,
      query: async () => {
        queryCount += 1;
        return [{
          id: 91,
          payment_status: "paid",
          status: "completed"
        }];
      },
      queueRealtime: () => {
        realtimeCount += 1;
      }
    }
  );

  assert.equal(result.changed, false);
  assert.equal(queryCount, 1);
  assert.equal(realtimeCount, 0);
});

test("booking delivery fails closed when linked Shop Items are unpaid", async () => {
  await assert.rejects(
    completeLinkedSalesOrderInTransaction(
      {},
      {
        booking: { id: 42, checkout_group_id: 17 },
        completedBy: "Staff User",
        createActionError: publicError,
        query: async () => [{
          id: 91,
          payment_status: "unpaid",
          status: "awaiting_payment"
        }],
        queueRealtime: () => {
          throw new Error("must not queue");
        }
      }
    ),
    error =>
      error.statusCode === 400 &&
      /not paid yet/i.test(error.message)
  );
});

test("bookings without a linked checkout group remain unchanged", async () => {
  const result = await completeLinkedSalesOrderInTransaction(
    {},
    {
      booking: { id: 42, checkout_group_id: null },
      completedBy: "Staff User",
      createActionError: publicError,
      query: async () => {
        throw new Error("query should not run");
      }
    }
  );

  assert.deepEqual(result, { order: null, changed: false });
});

test("Booking and standalone Sales Order QR routes remain separate and protected", () => {
  const deliveryRoute = read("src/routes/booking/booking-delivery-routes.js");
  const verificationRoute = read("src/routes/booking/booking-verification-routes.js");
  const bookingUi = read("public/js/customer/features/bookings.js");
  const receiptUi = read("public/js/customer/features/receipts.js");

  assert.match(deliveryRoute, /requireValidQrToken,[\s\S]*?requireBackOffice/);
  assert.doesNotMatch(deliveryRoute, /req\.body\??\.sales_order_id|req\.body\.sales_order_id/);
  assert.match(verificationRoute, /FROM checkout_groups cg[\s\S]*?cg\.booking_id = \?[\s\S]*?so\.customer_id = \?/);
  assert.match(bookingUi, /verify-booking\.html\?token=/);
  assert.match(receiptUi, /staff-scan\.html\?token=/);
});
