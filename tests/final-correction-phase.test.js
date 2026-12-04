const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("account role tabs have scoped theme styling, keyboard support, and one-time setup", () => {
  const html = read("public/admin.html");
  const css = read("public/css/admin.css");
  const script = read("public/js/admin/features/ops-account-management.js");
  assert.match(html, /class="segmented-tabs account-role-tabs"/);
  assert.match(css, /\.account-role-tabs \[data-account-role\]\.is-active/);
  assert.match(css, /var\(--pink\)/);
  assert.match(script, /initialized:\s*false/);
  assert.match(script, /if \(accountManagementState\.initialized\) return/);
  assert.match(script, /ArrowLeft/);
  assert.match(script, /button\.tabIndex = active \? 0 : -1/);
});

test("new refund notifications target request IDs while historical types remain supported", () => {
  const requests = read("src/services/finance/refund-requests.js");
  const claims = read("src/services/finance/refund-claim-methods.js");
  const conversation = read("src/services/finance/refund-conversation.js");
  const admin = read("public/js/admin/features/ops-notices.js");
  const customer = read("public/js/customer/features/notifications.js");
  const refunds = read("public/js/customer/features/refunds.js");

  for (const source of [requests, claims, conversation]) {
    assert.match(source, /refund_request_booking/);
    assert.match(source, /refund_request_sales_order/);
    assert.doesNotMatch(source, /ref_id:\s*(?:row|refund)\.booking_id/);
  }
  assert.match(admin, /openAdminRefundRequest\(refId\)/);
  assert.match(customer, /type === "refund_request_booking"/);
  assert.match(customer, /type === "refund_request_sales_order"/);
  assert.match(customer, /type === "refund_booking"/);
  assert.match(customer, /type === "refund_sales_order"/);
  assert.match(refunds, /does not belong to your account/);
  assert.match(refunds, /data-refund-id/);
});

test("final corrections add no schema mutation or live AI test call", () => {
  const files = [
    "src/services/ai/media-caption/media-caption-generator.js",
    "src/services/admin/account-management.js",
    "src/routes/admin/account-management-routes.js",
    "public/js/admin/features/ops-refunds.js"
  ];
  for (const file of files) {
    assert.doesNotMatch(read(file), /CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE/i);
  }
  assert.doesNotMatch(read("tests/final-correction-phase.test.js"), /api\.openai\.com|generativelanguage\.googleapis\.com/i);
});
