const {
  customerBookingDisplayModel
} = require("./customer-booking-display");

function parseStoredArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function loadTrustedBookingReceipt({
  bookingRow,
  customerId
}, query = null) {
  if (!bookingRow?.id || !Number(customerId)) {
    throw new TypeError("A persisted Booking and customer are required.");
  }
  const trustedQuery = query || require("../../database/query").dbQuery;

  const booking = customerBookingDisplayModel(bookingRow);
  const refundSummary = await require('../finance/refund-receipts').loadConfirmedRefundSummary({
    bookingId: booking.id, checkoutGroupId: booking.checkout_group_id
  }, trustedQuery);
  const items = await trustedQuery(
    `SELECT
       bi.id,
       bi.inventory_id,
       bi.item_name,
       bi.qty,
       bi.qty_released,
       bi.qty_returned,
       bi.qty_damaged,
       bi.qty_lost,
       bi.release_status,
       bi.return_status,
       bi.release_notes,
       bi.return_notes,
       DATE_FORMAT(bi.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
       DATE_FORMAT(bi.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
       COALESCE(i.price, 0) AS unit_price,
       bi.qty * COALESCE(i.price, 0) AS subtotal,
       i.category,
       i.item_type,
       i.description
     FROM booking_items bi
     LEFT JOIN inventory i ON bi.inventory_id = i.id
     WHERE bi.booking_id = ?
     ORDER BY bi.id ASC`,
    [booking.id]
  );

  const shopItems = booking.is_combined_checkout && Number(booking.checkout_group_id || 0) > 0
    ? await trustedQuery(
        `SELECT
           soi.id,
           soi.inventory_id,
           soi.item_name,
           soi.selected_color,
           soi.selected_size,
           soi.qty,
           soi.unit_price,
           soi.qty * soi.unit_price AS subtotal,
           i.category,
           i.item_type,
           i.price_unit,
           i.pieces_per_pack,
           i.capacity_per_set,
           so.fulfillment_method,
           so.contact_phone,
           so.delivery_address,
           DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS fulfillment_date,
           TIME_FORMAT(so.pickup_time, '%H:%i') AS fulfillment_time
         FROM sales_orders so
         INNER JOIN sales_order_items soi ON soi.order_id = so.id
         LEFT JOIN inventory i ON i.id = soi.inventory_id
         WHERE so.checkout_group_id = ?
           AND so.customer_id = ?
         ORDER BY soi.id ASC`,
        [Number(booking.checkout_group_id), Number(customerId)]
      )
    : [];

  const services = await trustedQuery(
    `SELECT
       service_id,
       service_name_snapshot AS service_name,
       category_snapshot AS category,
       price_unit_snapshot AS price_unit,
       quantity AS qty,
       base_price_snapshot AS unit_price,
       additional_charge,
       total_value AS subtotal,
       source_type,
       selection_json
     FROM booking_service_selections
     WHERE booking_id = ?
     ORDER BY id ASC`,
    [booking.id]
  );

  const normalizedItems = (items || []).map(item => ({
    id: item.id,
    inventory_id: item.inventory_id,
    item_name: item.item_name || "",
    qty: Number(item.qty || 0),
    qty_released: Number(item.qty_released || 0),
    qty_returned: Number(item.qty_returned || 0),
    qty_damaged: Number(item.qty_damaged || 0),
    qty_lost: Number(item.qty_lost || 0),
    release_status: item.release_status || "",
    return_status: item.return_status || "",
    release_notes: item.release_notes || "",
    return_notes: item.return_notes || "",
    released_at: item.released_at || "",
    returned_at: item.returned_at || "",
    unit_price: Number(item.unit_price || 0),
    subtotal: Number(item.subtotal || 0),
    category: item.category || "",
    item_type: item.item_type || ""
  }));

  const normalizedShopItems = (shopItems || []).map(item => {
    const snapshotItem = booking.custom_package_snapshot?.shop_items?.find(
      candidate => Number(candidate.inventory_id || 0) === Number(item.inventory_id || 0)
    ) || {};
    return {
      id: item.id,
      inventory_id: item.inventory_id,
      item_name: item.item_name || "",
      selected_color: item.selected_color || "",
      selected_size: item.selected_size || "",
      qty: Number(item.qty || 0),
      unit_price: Number(item.unit_price || 0),
      subtotal: Number(item.subtotal || 0),
      category: item.category || "Shop Item",
      item_type: item.item_type || "for_sale",
      price_unit: snapshotItem.price_unit || item.price_unit || "per item",
      pieces_per_pack: Number(snapshotItem.pieces_per_pack || item.pieces_per_pack || 0) || null,
      capacity_per_set: Number(snapshotItem.capacity_per_set || item.capacity_per_set || 0) || null,
      requested_quantity: Number(snapshotItem.requested_quantity || item.qty || 0),
      coverage_quantity: Number(snapshotItem.coverage_quantity || item.qty || 0),
      billing_unit_label: snapshotItem.billing_unit_label || "items"
    };
  });

  const normalizedServices = (services || []).map(service => {
    let selection = {};
    try {
      selection = typeof service.selection_json === "string"
        ? JSON.parse(service.selection_json || "{}")
        : service.selection_json || {};
    } catch (_error) {
      selection = {};
    }
    return {
      service_id: Number(service.service_id || 0),
      service_name: service.service_name || "Service",
      category: service.category || "Service",
      price_unit: service.price_unit || "per service",
      qty: Number(service.qty || 1),
      unit_price: Number(service.unit_price || 0),
      additional_charge: Number(service.additional_charge || 0),
      subtotal: Number(service.subtotal || 0),
      source_type: selection.source_type || service.source_type || "standalone",
      included_service_duration_hours: Number(
        selection.included_service_duration_hours ?? selection.overtime?.included_service_duration_hours ?? 0
      ) || null,
      actual_event_duration_minutes: Number(
        selection.actual_event_duration_minutes ?? selection.overtime?.actual_event_duration_minutes ?? 0
      ) || null,
      overtime_hours: Math.max(0, Number(
        selection.overtime_hours ?? selection.overtime?.overtime_hours ?? 0
      )),
      overtime_rate: Math.max(0, Number(
        selection.overtime_rate ?? selection.overtime?.overtime_rate ?? 0
      )),
      overtime_charge: Math.max(0, Number(
        selection.overtime_charge ?? selection.overtime?.overtime_charge ?? 0
      ))
    };
  });

  const sourceBookingPaid = Number(bookingRow.amount_paid || bookingRow.paid_amount || 0);
  const linkedSalesPaid = Number(bookingRow.linked_sales_amount_paid || 0);
  const combinedAmountPaid = Number((sourceBookingPaid + linkedSalesPaid).toFixed(2));
  const combinedTotal = Number(booking.total || booking.amount || 0);
  const remainingCombinedBalance = Number(Math.max(0, combinedTotal - combinedAmountPaid).toFixed(2));
  const combinedPaymentStatus = remainingCombinedBalance > 0
    ? (combinedAmountPaid > 0 ? "partial" : "unpaid")
    : "paid";
  const shopItemsSubtotal = Number(booking.shop_items_subtotal || 0);
  const shopItemsPaymentStatus = linkedSalesPaid + 0.01 >= shopItemsSubtotal
    ? "paid"
    : linkedSalesPaid > 0
      ? "partial"
      : "unpaid";

  return {
    booking: {
      ...booking,
      refund_summary: refundSummary,
      subtotal: Number(booking.subtotal || booking.amount || 0),
      amount: Number(booking.amount || booking.subtotal || 0),
      amount_paid: Number(booking.amount_paid || booking.paid_amount || 0),
      paid_amount: Number(booking.paid_amount || booking.amount_paid || 0),
      balance: Number(booking.balance || 0)
    },
    items: normalizedItems,
    booking_items: normalizedItems,
    services: normalizedServices,
    event_addons: parseStoredArray(booking.selected_addons),
    shop_items: normalizedShopItems,
    shop_fulfillment: normalizedShopItems.length
      ? {
          method: shopItems[0].fulfillment_method || "",
          date: shopItems[0].fulfillment_date || "",
          time: shopItems[0].fulfillment_time || "",
          address: shopItems[0].delivery_address || "",
          contact_number: shopItems[0].contact_phone || ""
        }
      : null,
    combined_receipt: booking.is_combined_checkout
      ? {
          is_combined: true,
          receipt_no: `RCPT-${booking.checkout_code || booking.booking_code}`,
          checkout_group_id: Number(booking.checkout_group_id),
          checkout_code: booking.checkout_code || "",
          booking_id: Number(booking.id),
          booking_code: booking.booking_code || "",
          sales_order_id: Number(booking.linked_sales_order_id || 0),
          order_code: booking.linked_order_code || "",
          shop_item_count: normalizedShopItems.length,
          booking_subtotal: Number(booking.booking_subtotal || 0),
          shop_items_subtotal: shopItemsSubtotal,
          total: Number(booking.total || booking.amount || 0),
          booking_amount_paid: sourceBookingPaid,
          shop_items_amount_paid: linkedSalesPaid,
          shop_items_payment_status: shopItemsPaymentStatus,
          amount_paid: combinedAmountPaid,
          amount_due_now: Number(bookingRow.checkout_payment_required_now || 0),
          remaining_balance: remainingCombinedBalance,
          remaining_booking_balance: remainingCombinedBalance,
          payment_plan: bookingRow.payment_option || "full",
          payment_status: combinedPaymentStatus,
          checkout_payment_status: bookingRow.checkout_payment_status || "",
          payment_method: bookingRow.payment_method || "paymongo",
          paymongo_checkout_id: bookingRow.checkout_paymongo_checkout_id || "",
          paymongo_payment_id: bookingRow.checkout_paymongo_payment_id || "",
          paid_at: bookingRow.checkout_paid_at || bookingRow.paid_at || ""
        }
      : null
  };
}

module.exports = {
  loadTrustedBookingReceipt
};
