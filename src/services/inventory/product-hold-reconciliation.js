const { dbQuery, transactionQuery } = require('../../database/query');
const { withDbTransaction } = require('../../database/transaction');
const { releaseAttemptProductHold } = require('./product-stock-holds');
const { retrievePayMongoCheckoutSession, expirePayMongoCheckoutSession } = require('../checkout/paymongo-checkout');
const { recoverAmbiguousPayMongoCheckoutAttempt } = require('../checkout/paymongo-creation-recovery');
const { checkoutSessionDisposition, paidCheckoutSessionFacts } = require('../booking/rental-checkout-holds');
let finalizers = {};
let running = false;
function configureProductHoldReconciliation(callbacks) { finalizers = callbacks; }

async function reconcileProductHolds({ holdId = null } = {}) {
  if (running) return { outcome: 'busy' };
  running = true;
  try {
    const candidates = await dbQuery(`SELECT ca.*, h.id AS hold_id FROM product_stock_hold_batches h
      JOIN checkout_attempts ca ON ca.id = h.checkout_attempt_id
      WHERE h.status NOT IN ('consumed', 'released', 'expired', 'captured_review')
        AND ${holdId ? 'h.id = ?' : 'h.expires_at <= NOW(6)'}
      ORDER BY h.expires_at, h.id LIMIT 20`, holdId ? [holdId] : []);
    for (const candidate of candidates) {
      try {
        let context;
        try { context = JSON.parse(candidate.response_json || '{}').provider_creation; } catch { context = true; }
        const sessionId = candidate.paymongo_checkout_id;
        if (!sessionId && context) {
          if (candidate.status === 'provider_ambiguous') await recoverAmbiguousPayMongoCheckoutAttempt(candidate.id);
          continue;
        }
        let disposition = 'never_created';
        if (sessionId) {
          let session = await retrievePayMongoCheckoutSession(sessionId);
          disposition = checkoutSessionDisposition(session);
          if (disposition === 'active') {
            try { session = await expirePayMongoCheckoutSession(sessionId); }
            catch { session = await retrievePayMongoCheckoutSession(sessionId); }
            disposition = checkoutSessionDisposition(session);
          }
          if (disposition === 'paid') {
            const facts = paidCheckoutSessionFacts(session);
            const fn = candidate.checkout_group_id ? finalizers.finalizeCombinedCheckoutPayment :
              candidate.sales_order_id ? finalizers.finalizeSalesOrderPayment : finalizers.finalizeBookingPayment;
            if (typeof fn !== 'function') throw new Error('Payment reconciler unavailable');
            await fn({ ...facts, checkoutGroupId: candidate.checkout_group_id,
              salesOrderId: candidate.sales_order_id, bookingId: candidate.booking_id,
              paymentType: facts.metadata?.payment_type || 'downpayment' });
            continue;
          }
          if (disposition !== 'expired') continue;
        }
        await withDbTransaction(async connection => {
          const rows = await transactionQuery(connection, 'SELECT * FROM checkout_attempts WHERE id = ? FOR UPDATE', [candidate.id]);
          const locked = rows[0];
          if (!locked || locked.status === 'paid' || String(locked.paymongo_checkout_id || '') !== String(sessionId || '')) return;
          if (!sessionId) {
            let response;
            try { response = JSON.parse(locked.response_json || '{}'); } catch { return; }
            if (response.provider_creation || !['prepared', 'processing', 'failed', 'expired', 'cancelled'].includes(locked.status)) return;
          }
          await releaseAttemptProductHold(connection, candidate.id, 'expired',
            disposition === 'expired' ? 'Provider confirmed session is unpayable' : 'Prepared checkout expired before provider creation');
          if (locked.booking_id) {
            await require('../booking/event-date-reservations').releaseBookingEventDatesInTransaction(connection, { bookingId: locked.booking_id });
            await require('../booking/service-team-reservations').releaseServiceTeamReservationsInTransaction(connection, locked.booking_id);
          }
          await transactionQuery(connection,
            `UPDATE checkout_attempts SET status = 'expired', checkout_url = NULL,
             last_error = 'The product reservation expired. Review availability before starting another checkout.' WHERE id = ?`, [candidate.id]);
        });
      } catch (error) {
        // Keep quantities protected and leave a staff-visible reconciliation reason.
        await dbQuery(`UPDATE product_stock_hold_batches SET release_reason = ? WHERE id = ?
          AND status NOT IN ('consumed', 'released', 'expired')`,
          [`Reconciliation required: ${String(error.code || error.message).slice(0, 150)}`, candidate.hold_id]);
      }
    }
    return { outcome: 'checked', checked: candidates.length };
  } finally { running = false; }
}
module.exports = { configureProductHoldReconciliation, reconcileProductHolds };
