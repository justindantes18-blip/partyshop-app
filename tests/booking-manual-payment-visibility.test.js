const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

test("QR manual payment appears before delivery and starts hidden", () => {
  const html = read("public/verify-booking.html");
  const paymentIndex = html.indexOf('id="manual-payment-panel"');
  const deliveryIndex = html.indexOf('id="operational-title">Event Delivery</h2>');

  assert.ok(paymentIndex >= 0);
  assert.ok(deliveryIndex > paymentIndex);
  assert.match(html, /id="manual-payment-panel" hidden/);
  assert.match(html, /id="manual-payment-btn" disabled/);
  assert.match(html, />\s*Record Payment\s*<\/button>/);
});

test("QR payment controls follow the trusted rendered balance", () => {
  const client = read("public/js/verify-booking.js");

  assert.match(client, /const reportedBalance = Number\(booking\.balance\)/);
  assert.match(client, /paymentPanel\.hidden = balanceCents === 0/);
  assert.match(client, /control\.disabled = balanceCents === 0/);
  assert.match(client, /paymentPanel\?\.hidden \|\| trustedBalanceCents === 0/);
  assert.match(client, /await loadVerification\(\{ keepMessage: true \}\)/);
});

test("manual payment API retains back-office and authoritative balance guards", () => {
  const route = read("src/routes/booking/booking-manual-payment-routes.js");

  assert.match(route, /requireValidQrToken/);
  assert.match(route, /requireBackOffice/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /remainingCents/);
  assert.match(route, /no remaining balance|already fully paid/i);
  assert.match(route, /exceed the remaining booking balance/i);
  assert.match(route, /idempotency/i);
});
