function clean(value) {
  return String(value ?? "").trim();
}

const {
  classifyOperationalSource
} = require("./operational-source-classification");

function lower(value) {
  return clean(value).toLowerCase();
}

function money(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Number(number.toFixed(2)) : 0;
}

function collectedAmount(row) {
  for (const key of ["collected_amount", "paid_amount_display", "amount", "amount_paid"]) {
    const value = money(row?.[key]);
    if (value) return value;
  }
  return 0;
}

function combinedPaymentEventKey(row) {
  const checkoutGroupId = Number(row?.checkout_group_id || 0);
  const bookingId = Number(row?.linked_booking_id || 0);
  const salesOrderId = Number(row?.linked_sales_order_id || 0);
  if (!checkoutGroupId || !bookingId || !salesOrderId) return "";

  const rowBookingId = Number(row?.booking_id || 0);
  const rowSalesOrderId = Number(row?.sales_order_id || 0);
  const trustedChild = (rowBookingId === bookingId && !rowSalesOrderId) ||
    (rowSalesOrderId === salesOrderId && !rowBookingId);
  if (!trustedChild) return "";

  const paymentId = clean(row?.paymongo_payment_id);
  if (paymentId) return `${checkoutGroupId}:payment:${paymentId}`;
  const checkoutId = clean(row?.paymongo_checkout_id);
  if (checkoutId) return `${checkoutGroupId}:checkout:${checkoutId}`;
  return "";
}

function groupCombinedCheckoutTransactions(rows = []) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const candidates = new Map();

  sourceRows.forEach((row, index) => {
    const key = combinedPaymentEventKey(row);
    if (!key) return;
    if (!candidates.has(key)) candidates.set(key, { rows: [], firstIndex: index });
    candidates.get(key).rows.push(row);
  });

  const verifiedGroups = new Map();
  candidates.forEach((candidate, key) => {
    const bookingId = Number(candidate.rows[0]?.linked_booking_id || 0);
    const salesOrderId = Number(candidate.rows[0]?.linked_sales_order_id || 0);
    const bookingRows = candidate.rows.filter(row => Number(row.booking_id || 0) === bookingId && !Number(row.sales_order_id || 0));
    const salesRows = candidate.rows.filter(row => Number(row.sales_order_id || 0) === salesOrderId && !Number(row.booking_id || 0));
    if (!bookingRows.length || !salesRows.length) return;

    const first = candidate.rows[0];
    const bookingPortion = money(bookingRows.reduce((sum, row) => sum + collectedAmount(row), 0));
    const shopOrderPortion = money(salesRows.reduce((sum, row) => sum + collectedAmount(row), 0));
    const totalCollected = money(bookingPortion + shopOrderPortion);
    const hasAllocationBalances = candidate.rows.every(row => row.balance_after !== null && row.balance_after !== undefined && row.balance_after !== "");
    const remainingBalance = hasAllocationBalances
      ? money(candidate.rows.reduce((sum, row) => sum + money(row.balance_after), 0))
      : money(first.combined_remaining_balance);
    const status = remainingBalance > 0 ? (totalCollected > 0 ? "partial" : "unpaid") : "paid";
    const receiptCodes = [...new Set(candidate.rows.map(row => clean(row.receipt_no)).filter(Boolean))];

    const sourceCategory = classifyOperationalSource({
      ...first,
      checkout_group_id: first.checkout_group_id,
      linked_booking_id: bookingId,
      linked_sales_order_id: salesOrderId
    });

    verifiedGroups.set(key, {
      ...first,
      id: `combined:${key}`,
      is_combined_checkout: true,
      booking_id: bookingId,
      sales_order_id: salesOrderId,
      booking_code: clean(first.linked_booking_code || first.booking_code),
      order_code: clean(first.linked_order_code || first.order_code),
      sales_order_code: clean(first.linked_order_code || first.sales_order_code || first.order_code),
      reference_code: clean(first.linked_booking_code || first.booking_code),
      receipt_no: receiptCodes[0] || clean(first.checkout_code) || `Combined ${first.checkout_group_id}`,
      receipt_codes: receiptCodes.join(" · "),
      payment_type: "combined_checkout",
      source: "combined_checkout",
      source_type: "combined_checkout",
      source_category: sourceCategory,
      source_label: sourceCategory,
      category_label: sourceCategory,
      booking_portion: bookingPortion,
      shop_order_portion: shopOrderPortion,
      collected_amount: totalCollected,
      paid_amount_display: totalCollected,
      amount: totalCollected,
      amount_paid: totalCollected,
      combined_remaining_balance: remainingBalance,
      balance_after: remainingBalance,
      checkout_payment_status: status,
      status,
      payment_status: status,
      internal_allocation_count: candidate.rows.length,
      underlying_transactions: candidate.rows.map(row => ({ ...row }))
    });
  });

  const emitted = new Set();
  const result = [];
  sourceRows.forEach(row => {
    const key = combinedPaymentEventKey(row);
    const grouped = key ? verifiedGroups.get(key) : null;
    if (!grouped) {
      result.push(row);
      return;
    }
    if (emitted.has(key)) return;
    emitted.add(key);
    result.push(grouped);
  });
  return result;
}

function matchesExact(value, expected) {
  return !expected || lower(value) === lower(expected);
}

function filterAdminTransactionPresentations(rows = [], {
  paymentType = "",
  source = "",
  status = "",
  search = ""
} = {}) {
  const query = lower(search);
  return (Array.isArray(rows) ? rows : []).filter(row => {
    if (paymentType && ![row.payment_type, row.payment_stage, row.allocation_payment_type].some(value => matchesExact(value, paymentType))) return false;
    if (source && ![row.category_label, row.source_label, row.source_type, row.source].some(value => matchesExact(value, source))) return false;
    if (status && ![row.status, row.payment_status, row.booking_payment_status, row.checkout_payment_status].some(value => matchesExact(value, status))) return false;
    if (!query) return true;
    const searchable = [
      row.receipt_no,
      row.receipt_codes,
      row.reference_code,
      row.booking_code,
      row.linked_booking_code,
      row.order_code,
      row.sales_order_code,
      row.linked_order_code,
      row.checkout_code,
      row.customer_name,
      row.payment_type,
      row.method,
      row.payment_method,
      row.source,
      row.source_type,
      row.source_label,
      row.category_label,
      row.status,
      row.payment_status,
      row.package_name
    ].map(clean).join(" ").toLowerCase();
    return searchable.includes(query);
  });
}

module.exports = {
  collectedAmount,
  combinedPaymentEventKey,
  groupCombinedCheckoutTransactions,
  filterAdminTransactionPresentations
};
