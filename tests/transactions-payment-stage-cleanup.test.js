const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const html = read("public/admin.html");
const ledger = read("public/js/admin/features/ops-ledger.js");
const css = read("public/css/admin.css");

test("main Transactions table has the exact eight requested business columns", () => {
  const card = html.slice(html.indexOf('id="transactionsReceiptsCard"'), html.indexOf('id="transactionsSalesCard"'));
  const header = card.slice(card.indexOf("<thead>"), card.indexOf("</thead>"));
  const headings = [...header.matchAll(/<th>([^<]+)<\/th>/g)].map(match => match[1]);
  assert.deepEqual(headings, ["Reference Code", "Customer", "Amount Paid", "Balance After", "Payment Method", "Source / Category", "Status", "Actions"]);
  assert.doesNotMatch(header, /Receipt No\.|Payment Type/);
  assert.match(card, /<td colspan="8" class="table-empty">Loading transactions/);
  assert.match(ledger, /emptyRow\(8, "receipts"/);
});

test("main row renderer omits receipt number and payment type cells without changing trusted values", () => {
  const rows = ledger.slice(ledger.indexOf('const body = $("#transactionsBody")'), ledger.indexOf('const orderBody = $("#salesOrdersBody")'));
  assert.doesNotMatch(rows, /receiptLabel|payment_type|Payment Type|badge\("Combined Checkout"\)/);
  assert.match(rows, /collectionAmount\(t\)/);
  assert.match(rows, /\["balance_after", "balance"\]/);
  assert.match(rows, /source_label/);
  assert.match(rows, /data-view-receipt/);
});

test("payment stages stay filterable but are always presented with business wording", () => {
  assert.match(html, /<label>Payment Stage<select id="txnTypeFilter"><option value="">All Stages<\/option>/);
  for (const [raw, label] of [["partial_payment", "Partial Payment"], ["downpayment", "Down Payment"], ["final_payment", "Balance Payment"], ["full_payment", "Full Payment"]]) {
    assert.match(ledger, new RegExp(`${raw}: "${label}"`));
  }
  assert.match(ledger, /populateTransactionStageFilter\(txns\)/);
  assert.match(ledger, /\["Payment Stage", formatPaymentStage\(paymentStageValue\(transaction\)\)\]/);
  assert.match(ledger, /\["Transaction Type", "Combined Checkout"\]/);
  assert.doesNotMatch(ledger, /\["Payment Stage", "Combined Checkout"\]/);
});

test("reduced width preserves readable spacing and local horizontal scrolling", () => {
  assert.match(css, /#transactionsReceiptsCard table\s*\{\s*min-width:\s*1120px/);
  assert.match(css, /#transactionsReceiptsCard \.table-wrap,[\s\S]*?overflow-x:\s*auto/);
  assert.match(css, /#transactionsReceiptsCard th,[\s\S]*?padding:\s*15px 17px/);
  assert.doesNotMatch(css, /#transactionsReceiptsCard[\s\S]{0,200}(?:zoom\s*:|transform\s*:\s*scale)/i);
});
