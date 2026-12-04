async function loadConfirmedRefundSummary({ bookingId, salesOrderId, checkoutGroupId } = {}, query = null) {
  const execute = query || require('../../database/query').dbQuery;
  const rows = await execute(`SELECT t.receipt_no, t.amount, t.paid_at, t.transaction_date
    FROM transactions t WHERE t.payment_type = 'refund_adjustment'
      AND (t.booking_id = ? OR t.sales_order_id = ? OR EXISTS (
        SELECT 1 FROM checkout_groups cg WHERE cg.id = ?
          AND (cg.booking_id = t.booking_id OR cg.sales_order_id = t.sales_order_id)))
    ORDER BY t.id`, [bookingId || null, salesOrderId || null, checkoutGroupId || null]);
  const refunds = rows.map(row => ({ receipt_no: row.receipt_no, amount: Math.abs(Number(row.amount)),
    confirmed_at: row.paid_at || null, recorded_at: row.transaction_date }));
  return { total: Number(refunds.reduce((total, row) => total + row.amount, 0).toFixed(2)), refunds };
}
module.exports = { loadConfirmedRefundSummary };
