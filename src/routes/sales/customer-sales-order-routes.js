const express = require("express");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

const { orderRefundWindow } = require("../../../public/js/shared/payment-policy");
const { utc } = require("../../services/finance/refund-requests");

const PAID_ORDER_STATUSES = new Set(["paid", "partial", "partially_paid", "completed", "success"]);
const REFUND_STATUS_LABELS = Object.freeze({
  pending_review: "Refund Pending Review",
  manual_review: "Refund Under Review",
  approved: "Refund Approved",
  processing: "Refund Processing",
  completed: "Refund Completed",
  rejected: "Refund Rejected",
  failed: "Refund Failed"
});

function formatRefundStatusLabel(status) {
  const key = String(status || "").trim().toLowerCase();
  return REFUND_STATUS_LABELS[key] || (key ? `Refund ${key.replace(/_/g, " ")}` : "Refund Requested");
}

function evaluateSalesOrderRefundEligibility(order, paidTxs = [], refundRequests = [], nowIso = new Date().toISOString()) {
  const orderId = Number(order?.id || 0);
  const checkoutGroupId = Number(order?.checkout_group_id || 0) || null;
  const orderTxs = (Array.isArray(paidTxs) ? paidTxs : []).filter(tx => Number(tx?.sales_order_id || 0) === orderId);
  const txIds = new Set(orderTxs.map(tx => Number(tx.id || 0)).filter(Boolean));

  // Captured payment timestamp: strictly verified transaction paid_at or confirmed order.paid_at (never created_at/pickup_date)
  let paidAtIso = null;
  for (const tx of orderTxs) {
    const parsed = utc(tx?.paid_at);
    if (parsed && (!paidAtIso || parsed > paidAtIso)) {
      paidAtIso = parsed;
    }
  }
  if (!paidAtIso) {
    paidAtIso = utc(order?.paid_at);
  }

  const orderPayStatus = String(order?.payment_status || "").trim().toLowerCase();
  const isPaid = Number(order?.amount_paid || 0) > 0
    || PAID_ORDER_STATUSES.has(orderPayStatus)
    || orderTxs.length > 0;

  const existingRequest = (Array.isArray(refundRequests) ? refundRequests : []).find(reqRow => {
    if (!reqRow) return false;
    if (orderId && Number(reqRow.sales_order_id || 0) === orderId) return true;
    if (checkoutGroupId && Number(reqRow.checkout_group_id || 0) === checkoutGroupId) return true;
    if (txIds.size && txIds.has(Number(reqRow.source_transaction_id || 0))) return true;
    return false;
  }) || null;

  const win = orderRefundWindow({ paidAt: paidAtIso, requestedAt: nowIso, isPaid });
  const hasExistingRefund = Boolean(existingRequest);
  const existingStatus = existingRequest ? String(existingRequest.status || "").toLowerCase() : null;

  return {
    can_request_refund: Boolean(!hasExistingRefund && win.eligible),
    has_existing_refund: hasExistingRefund,
    existing_refund_id: existingRequest ? Number(existingRequest.id) : null,
    existing_refund_status: existingStatus,
    existing_refund_label: existingRequest ? formatRefundStatusLabel(existingStatus) : null,
    is_paid: isPaid,
    is_expired: Boolean(!hasExistingRefund && win.status === "expired"),
    window_status: hasExistingRefund ? "existing_refund" : win.status,
    paid_at: win.paidAt || paidAtIso || null,
    deadline_at: win.deadline || null,
    server_now: nowIso
  };
}

function attachSalesOrderRefundEligibility(orders = [], paidTxs = [], refundRequests = [], nowIso = new Date().toISOString()) {
  const txList = Array.isArray(paidTxs) ? paidTxs : [];
  const reqList = Array.isArray(refundRequests) ? refundRequests : [];
  return (Array.isArray(orders) ? orders : []).map(order => ({
    ...order,
    refund_eligibility: evaluateSalesOrderRefundEligibility(order, txList, reqList, nowIso)
  }));
}

async function loadCustomerOrderRefundContext(customerId, orders = []) {
  const orderIds = (orders || []).map(order => Number(order.id || 0)).filter(Boolean);
  if (!orderIds.length) {
    return { paidTxs: [], refundRequests: [] };
  }
  const checkoutGroupIds = [...new Set((orders || []).map(order => Number(order.checkout_group_id || 0)).filter(Boolean))];
  const paidTxs = await dbQuery(
    `SELECT id, sales_order_id, DATE_FORMAT(paid_at, '%Y-%m-%dT%H:%i:%s.000Z') AS paid_at,
      amount, amount_paid, status, payment_status, payment_type, paymongo_payment_id
     FROM transactions
     WHERE sales_order_id IN (?)
       AND COALESCE(NULLIF(amount, 0), amount_paid, 0) > 0
       AND COALESCE(payment_type, '') <> 'refund_adjustment'
       AND (status IN ('paid','partial','success','completed') OR payment_status IN ('paid','partial','success','completed'))
     ORDER BY id DESC`,
    [orderIds]
  );
  const txIds = [...new Set((paidTxs || []).map(tx => Number(tx.id || 0)).filter(Boolean))];
  const refundClauses = ["sales_order_id IN (?)"];
  const refundParams = [customerId, orderIds];
  if (checkoutGroupIds.length) {
    refundClauses.push("checkout_group_id IN (?)");
    refundParams.push(checkoutGroupIds);
  }
  if (txIds.length) {
    refundClauses.push("source_transaction_id IN (?)");
    refundParams.push(txIds);
  }
  const refundRequests = await dbQuery(
    `SELECT id, status, sales_order_id, checkout_group_id, source_transaction_id
     FROM refund_requests
     WHERE customer_id = ? AND (${refundClauses.join(" OR ")})
     ORDER BY id DESC`,
    refundParams
  );
  return { paidTxs: paidTxs || [], refundRequests: refundRequests || [] };
}

const customerSalesOrderRoutes = express.Router();

customerSalesOrderRoutes.get("/customer-sales-orders", requireCustomer, async (req, res) => {
  const customerId = Number(req.authUser.id);

  try {
    const orders = await dbQuery(
      `
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        so.receipt_code,
        so.receipt_qr_token,
        DATE_FORMAT(
          CONVERT_TZ(
            so.created_at,
            '+00:00',
            '+08:00'
          ),
          '%Y-%m-%d'
        ) AS date,

        DATE_FORMAT(
          so.created_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS created_at,

        DATE_FORMAT(
          so.paid_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS paid_at,

        DATE_FORMAT(
          so.completed_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS completed_at,
        cg.id AS checkout_group_id,
        cg.checkout_code,
        b.id AS linked_booking_id,
        b.booking_code AS linked_booking_code,
        COALESCE(item_summary.item_count, 0) AS item_count,
        COALESCE(item_summary.items_text, '') AS items_text
      FROM sales_orders so
      LEFT JOIN (
        SELECT
          order_id,
          COUNT(*) AS item_count,
          GROUP_CONCAT(
            CONCAT(
              item_name,
              CASE
                WHEN COALESCE(selected_color, '') <> '' OR COALESCE(selected_size, '') <> ''
                THEN CONCAT(
                  ' (',
                  COALESCE(selected_color, ''),
                  CASE
                    WHEN COALESCE(selected_color, '') <> '' AND COALESCE(selected_size, '') <> ''
                    THEN ' / '
                    ELSE ''
                  END,
                  COALESCE(selected_size, ''),
                  ')'
                )
                ELSE ''
              END,
              ' x',
              qty
            )
            SEPARATOR ', '
          ) AS items_text
        FROM sales_order_items
        GROUP BY order_id
      ) item_summary ON item_summary.order_id = so.id
      LEFT JOIN checkout_groups cg
        ON cg.sales_order_id = so.id
       AND cg.customer_id = so.customer_id
      LEFT JOIN bookings b
        ON b.id = cg.booking_id
       AND b.customer_id = so.customer_id
      WHERE so.customer_id = ?
        AND so.status <> 'awaiting_payment'
        AND b.id IS NULL
      ORDER BY so.id DESC
      `,
      [customerId]
    );

    const orderIds = (orders || []).map(order => Number(order.id)).filter(Boolean);
    let itemsByOrder = new Map();

    if (orderIds.length) {
      const items = await dbQuery(
        `
        SELECT
          order_id,
          inventory_id,
          variant_id,
          item_name,
          selected_color,
          selected_size,
          qty,
          unit_price,
          image,
          qty * unit_price AS subtotal
        FROM sales_order_items
        WHERE order_id IN (?)
        ORDER BY id ASC
        `,
        [orderIds]
      );

      itemsByOrder = (items || []).reduce((map, item) => {
        const orderId = Number(item.order_id || 0);
        if (!map.has(orderId)) map.set(orderId, []);
        map.get(orderId).push({
          ...item,
          qty: Number(item.qty || 0),
          unit_price: Number(item.unit_price || 0),
          subtotal: Number(item.subtotal || 0)
        });
        return map;
      }, new Map());
    }

    const nowIso = new Date().toISOString();
    const { paidTxs, refundRequests } = await loadCustomerOrderRefundContext(customerId, orders);
    const enrichedOrders = attachSalesOrderRefundEligibility(
      (orders || []).map(order => ({
        ...order,
        total_amount: Number(order.total_amount || 0),
        amount_paid: Number(order.amount_paid || 0),
        item_count: Number(order.item_count || 0),
        items: itemsByOrder.get(Number(order.id)) || []
      })),
      paidTxs,
      refundRequests,
      nowIso
    );

    res.json({
      orders: enrichedOrders,
      server_now: nowIso
    });
  } catch (error) {
    logServerError("load customer sales orders", error);
    res.status(500).json({
      message: "Failed to load customer sales orders."
    });
  }
});

customerSalesOrderRoutes.get("/customer-sales-orders/:id", requireCustomer, async (req, res) => {
  const orderId = Number(req.params.id || 0);
  const customerId = Number(req.authUser.id);

  if (!orderId) {
    return res.status(400).json({
      message: "Valid sales order id is required."
    });
  }

  try {
    const orders = await dbQuery(
      `
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        so.receipt_code,
        so.receipt_qr_token,
        DATE_FORMAT(
          so.created_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS created_at,

        DATE_FORMAT(
          so.paid_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS paid_at,

        DATE_FORMAT(
          so.completed_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS completed_at,
        cg.id AS checkout_group_id,
        cg.checkout_code,
        b.id AS linked_booking_id,
        b.booking_code AS linked_booking_code
      FROM sales_orders so
      LEFT JOIN checkout_groups cg
        ON cg.sales_order_id = so.id
       AND cg.customer_id = so.customer_id
      LEFT JOIN bookings b
        ON b.id = cg.booking_id
       AND b.customer_id = so.customer_id
      WHERE so.id = ?
        AND so.customer_id = ?
        AND so.status <> 'awaiting_payment'
        AND b.id IS NULL
      LIMIT 1
      `,
      [orderId, customerId]
    );

    if (!orders.length) {
      return res.status(404).json({ message: "Sales order not found." });
    }

    const items = await dbQuery(
      `
      SELECT
        id,
        order_id,
        inventory_id,
        variant_id,
        item_name,
        selected_color,
        selected_size,
        qty,
        unit_price,
        image,
        qty * unit_price AS subtotal
      FROM sales_order_items
      WHERE order_id = ?
      ORDER BY id ASC
      `,
      [orderId]
    );

    const nowIso = new Date().toISOString();
    const { paidTxs, refundRequests } = await loadCustomerOrderRefundContext(customerId, orders);
    const [enrichedOrder] = attachSalesOrderRefundEligibility([orders[0]], paidTxs, refundRequests, nowIso);

    res.json({
      order: {
        ...enrichedOrder,
        refund_summary: await require('../../services/finance/refund-receipts').loadConfirmedRefundSummary({ salesOrderId: orderId }),
        total_amount: Number(orders[0].total_amount || 0),
        amount_paid: Number(orders[0].amount_paid || 0)
      },
      server_now: nowIso,
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    logServerError("load customer sales order details", error);
    res.status(500).json({
      message: "Failed to load sales order receipt."
    });
  }
});


module.exports = {
  customerSalesOrderRoutes,
  evaluateSalesOrderRefundEligibility,
  attachSalesOrderRefundEligibility
};
