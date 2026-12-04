const express = require("express");

const db = require("../../../db");

const {
  requireAuth,
  requireBookingAccess
} = require("../../middleware/auth");

const {
  customerBookingDisplayModel
} = require("../../services/booking/customer-booking-display");

const bookingDetailRoutes =
  express.Router();

bookingDetailRoutes.get(
  "/bookings/:id",
  requireAuth,
  requireBookingAccess,
  (req, res) => {
    const id = Number(
      req.bookingAccess.id
    );

    db.query(
      `SELECT
         b.id,
         b.booking_code,
         b.customer_id,
         COALESCE(NULLIF(TRIM(b.customer_name), ''), NULLIF(TRIM(u.full_name), ''), 'Customer') AS customer_name,
         b.alternate_contact_phone,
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

         DATE_FORMAT(
           b.rental_return_date,
           '%Y-%m-%d'
         ) AS rental_return_date,

         TIME_FORMAT(
           b.rental_return_time,
           '%H:%i'
         ) AS rental_return_time,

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
         b.package_id,
         b.package_name,
         b.guest_count,
         b.checkout_group_id,
         b.subtotal,
         b.downpayment_required,
         b.amount_paid,
         b.paid_amount,
         b.required_payment,
         b.balance,
         b.payment_option,
         b.payment_status,
         b.stock_deducted,
         b.amount,
         b.status,
         b.customer_selections,
         b.selected_addons,
         b.selected_variants,
         b.selected_catering_dishes,
         b.reference_images,
         b.service_options,
         (SELECT cg.checkout_code FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_code,
         (SELECT cg.sales_order_id FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS linked_sales_order_id,
         (SELECT so.order_code FROM sales_orders so WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id LIMIT 1) AS linked_order_code,
         (SELECT cg.booking_subtotal FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_booking_subtotal,
         (SELECT cg.sales_subtotal FROM checkout_groups cg WHERE cg.id = b.checkout_group_id LIMIT 1) AS checkout_sales_subtotal,
         (SELECT so.amount_paid FROM sales_orders so WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id LIMIT 1) AS linked_sales_amount_paid,
         (SELECT GROUP_CONCAT(bi.item_name ORDER BY bi.id SEPARATOR '|||') FROM booking_items bi WHERE bi.booking_id = b.id) AS booking_items_text,
         (SELECT GROUP_CONCAT(soi.item_name ORDER BY soi.id SEPARATOR '|||') FROM sales_orders so INNER JOIN sales_order_items soi ON soi.order_id = so.id WHERE so.checkout_group_id = b.checkout_group_id AND so.customer_id = b.customer_id) AS sales_items_text,

         COALESCE(
           b.cancellation_status,
           'none'
         ) AS cancellation_status,

         b.cancellation_reason,

         DATE_FORMAT(
           b.cancellation_requested_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS cancellation_requested_at,

         u.email,
         COALESCE(NULLIF(TRIM(b.alternate_contact_phone), ''), NULLIF(TRIM(u.phone), ''), '') AS phone,
         u.address

       FROM bookings b

       LEFT JOIN users u
         ON b.customer_id = u.id

       WHERE b.id = ?`,
      [id],
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load the booking right now."
            });
        }

        if (!results.length) {
          return res
            .status(404)
            .json({
              message:
                "Booking not found"
            });
        }

        const booking = customerBookingDisplayModel(results[0]);

        if (!booking.is_combined_checkout || !Number(booking.checkout_group_id || 0)) {
          return res.json(booking);
        }

        db.query(
          `SELECT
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
          [Number(booking.checkout_group_id), Number(booking.customer_id)],
          (shopError, shopItems) => {
            if (shopError) {
              return res.status(500).json({
                message: "Unable to load the linked Shop Items right now."
              });
            }

            const firstShopItem = shopItems?.[0] || {};
            return res.json({
              ...booking,
              shop_items: (shopItems || []).map(item => ({
                item_name: item.item_name || "",
                selected_color: item.selected_color || "",
                selected_size: item.selected_size || "",
                qty: Number(item.qty || 0),
                unit_price: Number(item.unit_price || 0),
                subtotal: Number(item.subtotal || 0),
                category: item.category || "Shop Item",
                item_type: item.item_type || "for_sale",
                price_unit: item.price_unit || "per item",
                pieces_per_pack: Number(item.pieces_per_pack || 0) || null,
                capacity_per_set: Number(item.capacity_per_set || 0) || null
              })),
              shop_fulfillment: shopItems?.length
                ? {
                    method: firstShopItem.fulfillment_method || "",
                    contact_phone: firstShopItem.contact_phone || "",
                    date: firstShopItem.fulfillment_date || "",
                    time: firstShopItem.fulfillment_time || "",
                    address: firstShopItem.delivery_address || ""
                  }
                : null
            });
          }
        );
      }
    );
  }
);

module.exports = {
  bookingDetailRoutes
};
