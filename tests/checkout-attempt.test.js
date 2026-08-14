const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildCheckoutRequestHash,
  checkoutAttemptResponse
} = require("../src/utils/checkout/checkout-attempt");

test("the same checkout attempt payload produces one stable request hash", () => {
  const input = { customerId: 7, checkoutMode: "booking", payload: { event_date: "2026-09-01", booking_items: [{ inventory_id: 2, qty: 3, price: 999 }] } };
  const first = buildCheckoutRequestHash(input);
  const retry = buildCheckoutRequestHash({ ...input, payload: { ...input.payload, booking_items: [{ inventory_id: 2, qty: 3, price: 1000 }] } });
  assert.equal(first, retry, "untrusted submitted price changes do not create a new checkout identity");
});

test("a reused checkout attempt returns its existing Booking and Sales Order IDs", () => {
  const response = checkoutAttemptResponse({
    booking_id: 41,
    sales_order_id: 52,
    checkout_group_id: 63,
    checkout_url: "https://checkout.example/session",
    response_json: JSON.stringify({ booking_code: "BK-41", order_code: "SO-52" })
  });
  assert.equal(response.booking_id, 41);
  assert.equal(response.sales_order_id, 52);
  assert.equal(response.checkout_group_id, 63);
});
