(function (root, factory) {
  const policy = factory();
  if (typeof module === 'object' && module.exports) module.exports = policy;
  else root.PartyShopPaymentPolicy = policy;
})(globalThis, function () {
  const version = 'checkout-conditions-v2-12h-refund';
  const refundText = 'Voluntary cancellation refund requests must be submitted within 12 hours after successful payment and are subject to PartyShop staff approval. After 12 hours, payments are generally non-refundable for voluntary cancellations. Applicable consumer rights remain protected.';


  function isoTime(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return NaN;
    const canonical = value.includes('.') ? value : value.replace('Z', '.000Z');
    return new Date(time).toISOString() === canonical ? time : NaN;
  }
  function refundWindow({ paidAt, requestedAt, reason = 'voluntary_cancellation' } = {}) {
    const payment = isoTime(paidAt);
    const requested = isoTime(requestedAt);
    if (!Number.isFinite(payment) || !Number.isFinite(requested) || requested < payment) {
      return { eligibility: 'manual_review', deadline: null };
    }
    const deadline = payment + 12 * 60 * 60 * 1000;
    return { eligibility: reason === 'voluntary_cancellation'
      ? requested <= deadline ? 'within_window' : 'outside_window'
      : 'manual_review', deadline: new Date(deadline).toISOString() };
  }
  function withinRefundWindow(paidAtOrOptions, requestedAt, reason = 'voluntary_cancellation') {
    const opts = typeof paidAtOrOptions === 'object' && paidAtOrOptions !== null
      ? paidAtOrOptions
      : { paidAt: paidAtOrOptions, requestedAt, reason };
    const win = refundWindow(opts);
    if (win.eligibility === 'within_window') return true;
    if (win.eligibility === 'outside_window') return false;
    return null;
  }
  function orderUtcTime(value) {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : NaN;
    if (typeof value !== 'string') return NaN;
    const raw = value.trim();
    if (!raw) return NaN;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)) {
      const parsed = Date.parse(`${raw.replace(' ', 'T')}Z`);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) {
      const parsed = Date.parse(raw);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  }
  function orderRefundWindow({ paidAt, requestedAt, isPaid = true } = {}) {
    if (!isPaid) {
      return { eligible: false, status: 'unpaid', paidAt: null, deadline: null, remainingMs: 0 };
    }
    const payment = orderUtcTime(paidAt);
    const requested = requestedAt === undefined ? Date.now() : orderUtcTime(requestedAt);
    if (!Number.isFinite(payment) || !Number.isFinite(requested)) {
      return { eligible: false, status: 'missing_paid_at', paidAt: null, deadline: null, remainingMs: 0 };
    }
    const deadlineMs = payment + 12 * 60 * 60 * 1000;
    const remainingMs = deadlineMs - requested;
    if (requested < payment || remainingMs < 0) {
      return {
        eligible: false,
        status: requested < payment ? 'missing_paid_at' : 'expired',
        paidAt: new Date(payment).toISOString(),
        deadline: new Date(deadlineMs).toISOString(),
        remainingMs: 0
      };
    }
    return {
      eligible: true,
      status: 'eligible',
      paidAt: new Date(payment).toISOString(),
      deadline: new Date(deadlineMs).toISOString(),
      remainingMs
    };
  }
  return Object.freeze({ version, refundText, refundWindow, withinRefundWindow, orderRefundWindow });
});
