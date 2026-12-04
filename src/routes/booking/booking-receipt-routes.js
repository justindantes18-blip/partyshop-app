const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireCustomer,
  requireBackOffice
} = require("../../middleware/auth");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  customerBookingDisplayModel
} = require("../../services/booking/customer-booking-display");
const {
  loadTrustedBookingReceipt
} = require("../../services/booking/trusted-booking-receipt");

const bookingReceiptRoutes =
  express.Router();

async function sendBookingReceipt(req, res) {
    const bookingId = Number(
      req.params.id || 0
    );

    const customerId = Number(req.receiptCustomerId || req.authUser.id);

    if (!bookingId) {
      return res.status(400).json({
        message:
          "Booking ID is required."
      });
    }

    try {
      const bookings = await dbQuery(
        `
        SELECT
          b.id,
          b.booking_code,
          b.customer_id,
          COALESCE(NULLIF(TRIM(b.customer_name), ''), NULLIF(TRIM(u.full_name), ''), 'Customer') AS customer_name,
          b.event_type,
          b.venue AS venue_address,
          b.venue,
          b.venue_name,
          b.venue_house_unit,
          b.venue_street,
          b.venue_barangay,
          b.venue_city,
          b.venue_province,

          DATE_FORMAT(
            b.event_date,
            '%Y-%m-%d'
          ) AS event_date,

          TIME_FORMAT(
            b.event_start_time,
            '%H:%i'
          ) AS event_start_time,

          DATE_FORMAT(
            COALESCE(
              b.event_end_date,
              b.event_date
            ),
            '%Y-%m-%d'
          ) AS event_end_date,

          TIME_FORMAT(
            b.event_end_time,
            '%H:%i'
          ) AS event_end_time,

          b.rental_return_method,

          DATE_FORMAT(
            b.rental_return_date,
            '%Y-%m-%d'
          ) AS rental_return_date,

          TIME_FORMAT(
            b.rental_return_time,
            '%H:%i'
          ) AS rental_return_time,

          DATE_FORMAT(
            b.rental_pickup_date,
            '%Y-%m-%d'
          ) AS rental_pickup_date,

          TIME_FORMAT(
            b.rental_pickup_window_start,
            '%H:%i'
          ) AS rental_pickup_window_start,

          TIME_FORMAT(
            b.rental_pickup_window_end,
            '%H:%i'
          ) AS rental_pickup_window_end,

          b.release_status,

          DATE_FORMAT(
            b.released_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS released_at,

          b.released_by,
          b.return_status,

          DATE_FORMAT(
            b.returned_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS returned_at,

          b.returned_by,
          b.return_notes,
          b.booking_qr_token,
          b.package_name,
          b.guest_count,
          b.subtotal,
          b.amount,
          b.downpayment_required,
          b.amount_paid,
          b.paid_amount,
          b.required_payment,
          b.balance,
          b.payment_option,
          b.payment_status,
          b.status,
          b.checkout_group_id,
          b.customer_selections,
          b.selected_addons,
          b.selected_variants,
          b.selected_catering_dishes,
          b.reference_images,
          b.service_options,
          (SELECT cg.checkout_code FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_code,
          (SELECT cg.sales_order_id FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS linked_sales_order_id,
          (SELECT so.order_code FROM sales_orders so WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id LIMIT 1) AS linked_order_code,
          (SELECT cg.payment_required_now FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_payment_required_now,
          (SELECT cg.booking_payment_required FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_booking_payment_required,
          (SELECT cg.sales_payment_required FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_sales_payment_required,
          (SELECT cg.payment_status FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_payment_status,
          (SELECT cg.paymongo_checkout_id FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_paymongo_checkout_id,
          (SELECT cg.paymongo_payment_id FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_paymongo_payment_id,
          (SELECT DATE_FORMAT(cg.paid_at, '%Y-%m-%d %H:%i:%s') FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_paid_at,
          (SELECT cg.booking_subtotal FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_booking_subtotal,
          (SELECT cg.sales_subtotal FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_sales_subtotal,
          (SELECT so.amount_paid FROM sales_orders so WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id LIMIT 1) AS linked_sales_amount_paid,
          (SELECT GROUP_CONCAT(bi2.item_name ORDER BY bi2.id SEPARATOR '|||') FROM booking_items bi2 WHERE bi2.booking_id = b.id) AS booking_items_text,
          (SELECT GROUP_CONCAT(soi.item_name ORDER BY soi.id SEPARATOR '|||') FROM sales_orders so INNER JOIN sales_order_items soi ON soi.order_id = so.id WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id) AS sales_items_text,

          DATE_FORMAT(
            b.created_at,
            '%Y-%m-%d %h:%i %p'
          ) AS created_at,

          DATE_FORMAT(
            b.paid_at,
            '%Y-%m-%d %h:%i %p'
          ) AS paid_at,

          u.email,
          COALESCE(NULLIF(TRIM(b.alternate_contact_phone), ''), NULLIF(TRIM(u.phone), ''), '') AS phone,
          u.address

        FROM bookings b

        LEFT JOIN users u
          ON b.customer_id = u.id

        WHERE b.id = ?
          AND b.customer_id = ?

        LIMIT 1
        `,
        [
          bookingId,
          customerId
        ]
      );

      if (!bookings.length) {
        return res.status(404).json({
          message:
            "Booking receipt not found."
        });
      }

      const receipt = await loadTrustedBookingReceipt({
        bookingRow: bookings[0],
        customerId
      }, dbQuery);
      return res.json(receipt);
    } catch (error) {
      logServerError(
        "load customer booking receipt",
        error
      );

      return res.status(500).json({
        message:
          "Failed to load booking receipt."
      });
    }
}

bookingReceiptRoutes.get(
  "/customer-booking-receipt/:id",
  requireCustomer,
  sendBookingReceipt
);

bookingReceiptRoutes.get(
  "/admin-booking-receipt/:id",
  requireBackOffice,
  async (req, res) => {
    const bookingId = Number(req.params.id || 0);
    if (!bookingId) {
      return res.status(400).json({ message: "Booking ID is required." });
    }

    try {
      const owners = await dbQuery(
        "SELECT customer_id FROM bookings WHERE id = ? LIMIT 1",
        [bookingId]
      );
      if (!owners.length) {
        return res.status(404).json({ message: "Booking receipt not found." });
      }
      req.receiptCustomerId = Number(owners[0].customer_id || 0);
      return sendBookingReceipt(req, res);
    } catch (error) {
      logServerError("authorize admin booking receipt", error);
      return res.status(500).json({ message: "Failed to load booking receipt." });
    }
  }
);

bookingReceiptRoutes.get(
  "/customer/receipts/:bookingId",
  requireCustomer,
  async (req, res) => {
    const bookingId = Number(
      req.params.bookingId || 0
    );

    const customerId = Number(
      req.authUser.id
    );

    if (!bookingId) {
      return res.status(400).json({
        message:
          "Booking ID is required."
      });
    }

    try {
      const receipts = await dbQuery(
        `
        SELECT
          transaction_id,
          receipt_no,
          booking_id,
          booking_code,
          customer_id,
          customer_name,
          event_type,

          DATE_FORMAT(
            event_date,
            '%Y-%m-%d'
          ) AS event_date,

          TIME_FORMAT(
            event_start_time,
            '%H:%i'
          ) AS event_start_time,

          DATE_FORMAT(
            event_end_date,
            '%Y-%m-%d'
          ) AS event_end_date,

          package_name,
          payment_type,

          CASE
            WHEN payment_type = 'refund_adjustment' THEN 'Refund Adjustment'
            WHEN payment_type =
              'partial_payment'
            THEN
              'Partial Payment Receipt'

            WHEN payment_type =
              'final_payment'
            THEN
              'Final Payment Receipt'

            WHEN payment_type =
              'full_payment'
            THEN
              'Full Payment Receipt'

            ELSE
              'Payment Receipt'
          END AS receipt_label,

          total_amount,
          amount_paid,
          balance_after,
          payment_method,
          payment_status,
          paymongo_checkout_id,
          paymongo_payment_id,

          DATE_FORMAT(
            paid_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS paid_at

        FROM v_customer_receipts

        WHERE booking_id = ?
          AND customer_id = ?
          AND COALESCE(payment_type, '') <> 'refund_adjustment'

        ORDER BY transaction_id ASC
        `,
        [
          bookingId,
          customerId
        ]
      );

      const bookingRows = await dbQuery(
        `SELECT
           b.id,
           b.booking_code,
           b.customer_id,
           b.event_type,
           b.venue AS venue_address,
           b.venue,
           b.venue_name,
           b.venue_house_unit,
           b.venue_street,
           b.venue_barangay,
           b.venue_city,
           b.venue_province,
           b.event_date,
           b.package_name,
           b.customer_selections,
           b.subtotal,
           b.amount,
           b.amount_paid,
           b.paid_amount,
           b.balance,
           b.checkout_group_id,
           cg.checkout_code,
           cg.booking_id AS checkout_booking_id,
           cg.sales_order_id AS linked_sales_order_id,
           cg.booking_subtotal AS checkout_booking_subtotal,
           cg.sales_subtotal AS checkout_sales_subtotal,
           cg.booking_payment_required,
           cg.sales_payment_required,
           cg.payment_required_now,
           cg.payment_option AS checkout_payment_option,
           cg.remaining_booking_balance,
           cg.payment_status AS checkout_payment_status,
           cg.paymongo_checkout_id,
           cg.paymongo_payment_id,
           DATE_FORMAT(cg.paid_at, '%Y-%m-%d %H:%i:%s') AS checkout_paid_at,
           so.order_code AS linked_order_code,
           so.amount_paid AS linked_sales_amount_paid,
           (SELECT GROUP_CONCAT(bi.item_name ORDER BY bi.id SEPARATOR '|||') FROM booking_items bi WHERE bi.booking_id = b.id) AS booking_items_text,
           (SELECT GROUP_CONCAT(soi.item_name ORDER BY soi.id SEPARATOR '|||') FROM sales_order_items soi WHERE soi.order_id = so.id) AS sales_items_text
         FROM bookings b
         LEFT JOIN checkout_groups cg ON cg.id = b.checkout_group_id
         LEFT JOIN sales_orders so
           ON so.id = cg.sales_order_id
          AND so.customer_id = b.customer_id
         WHERE b.id = ?
           AND b.customer_id = ?
         LIMIT 1`,
        [bookingId, customerId]
      );

      const bookingDisplay = bookingRows.length
        ? customerBookingDisplayModel(bookingRows[0])
        : null;
      const normalizedReceipts = (receipts || []).map(receipt => ({
        ...receipt,
        venue_address: bookingDisplay?.venue_address || "",
        venue: bookingDisplay?.venue || bookingDisplay?.venue_address || "",
        venue_name: bookingDisplay?.venue_name || null,
        venue_house_unit: bookingDisplay?.venue_house_unit || null,
        venue_street: bookingDisplay?.venue_street || null,
        venue_barangay: bookingDisplay?.venue_barangay || null,
        venue_city: bookingDisplay?.venue_city || null,
        venue_province: bookingDisplay?.venue_province || null,
        total_amount: Number(receipt.total_amount || 0),
        amount_paid: Number(receipt.amount_paid || 0),
        balance_after: Number(receipt.balance_after || 0)
      }));

      if (!bookingDisplay?.is_combined_checkout) {
        return res.json(normalizedReceipts);
      }

      const combinedTotal = Number(bookingDisplay.total || 0);
      const linkedSalesPaid = Number(bookingRows[0].linked_sales_amount_paid || 0);
      const hasPaidCheckout =
        String(bookingRows[0].checkout_payment_status || "").toLowerCase() === "paid";

      if (!normalizedReceipts.length && !hasPaidCheckout) {
        return res.json([]);
      }

      const latestBookingReceipt = normalizedReceipts.at(-1) || {};
      const bookingPaymentsPaid = Number(
        bookingRows[0].amount_paid || bookingRows[0].paid_amount || 0
      );
      const combinedPaid = Number(
        (bookingPaymentsPaid + linkedSalesPaid).toFixed(2)
      );
      const remainingCombinedBalance = Number(
        Math.max(0, combinedTotal - combinedPaid).toFixed(2)
      );
      const isCustomPackage = Boolean(bookingDisplay.is_custom_package);

      return res.json([{
        ...latestBookingReceipt,
        transaction_id: `CG-${bookingRows[0].checkout_group_id}`,
        receipt_no: `RCPT-${bookingRows[0].checkout_code || bookingRows[0].booking_code}`,
        booking_id: bookingRows[0].id,
        booking_code: bookingRows[0].booking_code,
        customer_id: bookingRows[0].customer_id,
        event_type: bookingRows[0].event_type,
        venue_address: bookingDisplay.venue_address || "",
        venue: bookingDisplay.venue || bookingDisplay.venue_address || "",
        venue_name: bookingDisplay.venue_name || null,
        venue_house_unit: bookingDisplay.venue_house_unit || null,
        venue_street: bookingDisplay.venue_street || null,
        venue_barangay: bookingDisplay.venue_barangay || null,
        venue_city: bookingDisplay.venue_city || null,
        venue_province: bookingDisplay.venue_province || null,
        event_date: bookingRows[0].event_date,
        package_name: isCustomPackage ? "Custom Package" : bookingRows[0].package_name,
        payment_type: "combined_checkout",
        receipt_label: "Combined Receipt",
        checkout_group_id: Number(bookingRows[0].checkout_group_id),
        checkout_code: bookingRows[0].checkout_code || "",
        sales_order_id: Number(bookingRows[0].linked_sales_order_id || 0),
        order_code: bookingRows[0].linked_order_code || "",
        booking_subtotal: Number(bookingRows[0].checkout_booking_subtotal || 0),
        shop_items_subtotal: Number(bookingRows[0].checkout_sales_subtotal || 0),
        booking_payment_required: Number(bookingRows[0].booking_payment_required || 0),
        shop_items_payment_required: Number(bookingRows[0].sales_payment_required || 0),
        amount_due_now: Number(bookingRows[0].payment_required_now || 0),
        total_amount: combinedTotal,
        amount_paid: combinedPaid,
        balance_after: remainingCombinedBalance,
        remaining_balance: remainingCombinedBalance,
        remaining_booking_balance: remainingCombinedBalance,
        payment_plan: bookingRows[0].checkout_payment_option || "full",
        payment_method: latestBookingReceipt.payment_method || "paymongo",
        payment_status: remainingCombinedBalance > 0
          ? (combinedPaid > 0 ? "partial" : "unpaid")
          : "paid",
        checkout_payment_status: bookingRows[0].checkout_payment_status || "",
        paymongo_checkout_id: latestBookingReceipt.paymongo_checkout_id || bookingRows[0].paymongo_checkout_id,
        paymongo_payment_id: latestBookingReceipt.paymongo_payment_id || bookingRows[0].paymongo_payment_id,
        paid_at: latestBookingReceipt.paid_at || bookingRows[0].checkout_paid_at
      }]);
    } catch (error) {
      logServerError(
        "load customer receipts",
        error
      );

      return res.status(500).json({
        message:
          "Failed to load customer receipts."
      });
    }
  }
);

module.exports = {
  bookingReceiptRoutes
};
