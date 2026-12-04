const METHODS = new Set(['card', 'gcash', 'paymaya', 'maya', 'grab_pay', 'grabpay',
  'qrph', 'qr_ph', 'dob', 'dob_ub', 'dob_bpi', 'billease', 'shopeepay', 'brankas']);

function normalizeProviderPaymentMethod(value) {
  const method = String(value || '').trim().toLowerCase();
  return METHODS.has(method) ? method : 'paymongo';
}

// Input must come from a signature-verified webhook or authenticated provider
// retrieval. Payment/session creation time is never a payment-completion time.
function verifiedPaymentFacts(payment, now = Date.now()) {
  const attributes = payment?.attributes || {};
  const paid = String(attributes.status || '').toLowerCase() === 'paid';
  const seconds = Number(attributes.paid_at);
  const completed = paid && Number.isSafeInteger(seconds) && seconds > 0 && seconds * 1000 <= now + 300000;
  const method = [attributes.source?.type, attributes.payment_method?.attributes?.type,
    attributes.payment_method?.type].map(normalizeProviderPaymentMethod).find(value => value !== 'paymongo');
  return {
    paymentMethod: paid ? normalizeProviderPaymentMethod(method) : 'paymongo',
    paidAt: completed ? new Date(seconds * 1000).toISOString() : null
  };
}

function providerPaidAtSql(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { normalizeProviderPaymentMethod, verifiedPaymentFacts, providerPaidAtSql };
