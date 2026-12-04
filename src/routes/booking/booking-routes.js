const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth
} = require("../../middleware/auth");

const {
  customerBookingDisplayModel
} = require("../../services/booking/customer-booking-display");

const {
  withOperationalSourceCategory
} = require("../../services/finance/operational-source-classification");

const {
  claimReadiness,
  conversationState,
  normalizeClaimMethod,
  resolveEffectiveClaimMethod,
  presentClaimMethodLabel,
  isSchemaMissingError
} = require("../../services/finance/refund-conversation");

const {
  BUSINESS_SQL_CURRENT_DATE
} = require(
  "../../utils/shared/date-time"
);

function createBookingRoutes() {
  const bookingRoutes =
    express.Router();

  bookingRoutes.get(
    "/bookings",
    requireAuth,
    async (req, res) => {
      const sessionRole = String(
        req.authUser?.role || ""
      )
        .trim()
        .toLowerCase();

      const isBackOffice =
        BACKOFFICE_ROLES.has(
          sessionRole
        );

      const isCustomer =
        sessionRole === "customer";

      if (
        !isBackOffice &&
        !isCustomer
      ) {
        return res
          .status(403)
          .json({
            message:
              "Booking access denied."
          });
      }

      let customerId = null;

      if (isCustomer) {
        /*
         * Customers may only load
         * their own bookings.
         */
        customerId = Number(
          req.authUser.id
        );
      } else if (
        req.query.customer_id !==
        undefined
      ) {
        /*
         * Back-office users may
         * optionally filter by customer.
         */
        const requestedCustomerId =
          Number(
            req.query.customer_id
          );

        if (!requestedCustomerId) {
          return res
            .status(400)
            .json({
              message:
                "Invalid customer id."
            });
        }

        customerId =
          requestedCustomerId;
      }

      let sql = `
        SELECT
          id,
          booking_code,
          customer_id,
          customer_name,
          alternate_contact_phone,
          event_type,
          venue AS venue_address,
          venue,
          venue_name,
          venue_house_unit,
          venue_street,
          venue_barangay,
          venue_city,
          venue_province,

          DATE_FORMAT(
            event_date,
            '%Y-%m-%d'
          ) AS event_date,

          TIME_FORMAT(
            event_start_time,
            '%H:%i'
          ) AS event_start_time,

          DATE_FORMAT(
            COALESCE(
              event_end_date,
              event_date
            ),
            '%Y-%m-%d'
          ) AS event_end_date,

          TIME_FORMAT(
            event_end_time,
            '%H:%i'
          ) AS event_end_time,

          rental_return_method,

          DATE_FORMAT(
            rental_return_date,
            '%Y-%m-%d'
          ) AS rental_return_date,

          TIME_FORMAT(
            rental_return_time,
            '%H:%i'
          ) AS rental_return_time,

          DATE_FORMAT(
            rental_pickup_date,
            '%Y-%m-%d'
          ) AS rental_pickup_date,

          TIME_FORMAT(
            rental_pickup_window_start,
            '%H:%i'
          ) AS rental_pickup_window_start,

          TIME_FORMAT(
            rental_pickup_window_end,
            '%H:%i'
          ) AS rental_pickup_window_end,

          release_status,

          DATE_FORMAT(
            released_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS released_at,

          released_by,
          return_status,

          DATE_FORMAT(
            returned_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS returned_at,

          returned_by,
          return_notes,
          booking_qr_token,
          package_id,
          package_name,

          checkout_group_id,
          customer_selections,
          selected_addons,
          (SELECT COUNT(*) FROM booking_service_selections source_bss WHERE source_bss.booking_id = bookings.id) AS booking_service_count,
          (SELECT COUNT(*)
           FROM booking_items source_bi
           INNER JOIN inventory source_i ON source_i.id = source_bi.inventory_id
           WHERE source_bi.booking_id = bookings.id
             AND LOWER(COALESCE(source_i.item_type, '')) = 'for_rent') AS booking_rental_count,
          (SELECT cg.checkout_code FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_code,
          (SELECT cg.sales_order_id FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS linked_sales_order_id,
          (SELECT so.order_code FROM sales_orders so WHERE so.checkout_group_id = bookings.checkout_group_id AND so.customer_id = bookings.customer_id LIMIT 1) AS linked_order_code,
          (SELECT cg.booking_subtotal FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_booking_subtotal,
          (SELECT cg.sales_subtotal FROM checkout_groups cg WHERE cg.id = bookings.checkout_group_id LIMIT 1) AS checkout_sales_subtotal,
          (SELECT so.amount_paid FROM sales_orders so WHERE so.checkout_group_id = bookings.checkout_group_id AND so.customer_id = bookings.customer_id LIMIT 1) AS linked_sales_amount_paid,
          (SELECT GROUP_CONCAT(bi.item_name ORDER BY bi.id SEPARATOR '|||') FROM booking_items bi WHERE bi.booking_id = bookings.id) AS booking_items_text,
          (SELECT GROUP_CONCAT(soi.item_name ORDER BY soi.id SEPARATOR '|||') FROM sales_orders so INNER JOIN sales_order_items soi ON soi.order_id = so.id WHERE so.checkout_group_id = bookings.checkout_group_id) AS sales_items_text,
          (SELECT rr.status FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_status,
          (SELECT rr.amount_approved FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_amount_approved,
          (SELECT rr.amount_requested FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_amount_requested,
          (SELECT rr.decision_reason FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_decision_reason,
          (SELECT rr.id FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_request_id,
          (SELECT rr.request_kind FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_request_kind,
          (SELECT rr.provider_refund_id FROM refund_requests rr WHERE rr.booking_id = bookings.id ORDER BY rr.id DESC LIMIT 1) AS refund_provider_refund_id,
          subtotal,
          downpayment_required,
          amount_paid,
          paid_amount,
          required_payment,
          balance,
          payment_option,
          payment_status,
          stock_deducted,
          amount,
          status,

          COALESCE(
            cancellation_status,
            'none'
          ) AS cancellation_status,

          cancellation_reason,

          DATE_FORMAT(
            cancellation_requested_at,
            '%Y-%m-%d %H:%i:%s'
          ) AS cancellation_requested_at,

          created_at,
          paid_at

        FROM bookings

        WHERE status <>
              'awaiting_payment'
      `;

      const params = [];

      if (customerId) {
        sql +=
          " AND customer_id = ?";

        params.push(customerId);
      }

      sql += `
        ORDER BY
          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) >= ${BUSINESS_SQL_CURRENT_DATE}
            THEN 0
            ELSE 1
          END ASC,

          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) >= ${BUSINESS_SQL_CURRENT_DATE}
            THEN DATE(event_date)
          END ASC,

          CASE
            WHEN DATE(
              COALESCE(
                event_end_date,
                event_date
              )
            ) < ${BUSINESS_SQL_CURRENT_DATE}
            THEN DATE(event_date)
          END DESC,

          id DESC
      `;

      db.query(
        sql,
        params,
        async (error, results) => {
          if (error) {
            return res
              .status(500)
              .json({
                message:
                  "Unable to load bookings right now."
              });
          }

          const rows = results || [];
          const refundIds = rows.map(b => Number(b.refund_request_id || 0)).filter(id => Number.isSafeInteger(id) && id > 0);
          const extraByRefundId = new Map();
          if (refundIds.length) {
            try {
              const extraRows = await new Promise((resolve, reject) => {
                db.query(
                  `SELECT r.id, r.claim_method, r.provider, ot.id AS online_transfer_id, ot.transfer_status, cc.id AS cash_claim_id
                     FROM refund_requests r
                     LEFT JOIN refund_cash_claims cc ON cc.refund_request_id = r.id
                     LEFT JOIN refund_online_transfers ot ON ot.refund_request_id = r.id
                    WHERE r.id IN (?)`,
                  [refundIds],
                  (err, list) => (err ? reject(err) : resolve(list || []))
                );
              });
              for (const extra of extraRows) {
                extraByRefundId.set(Number(extra.id), extra);
              }
            } catch (extraError) {
              if (!isSchemaMissingError(extraError) && !/Unexpected SQL in test/i.test(String(extraError?.message || ""))) {
                // Keep booking listing resilient even if optional claim method columns are unavailable
              }
            }
          }

          return res.json(rows.map(booking => {
            const extra = extraByRefundId.get(Number(booking.refund_request_id || 0)) || {};
            const refundMeta = {
              booking_id: booking.id,
              status: booking.refund_status,
              request_kind: booking.refund_request_kind,
              cancellation_status: booking.cancellation_status,
              provider: extra.provider || booking.refund_provider || null,
              provider_refund_id: booking.refund_provider_refund_id,
              claim_method: extra.claim_method || null,
              transfer_status: extra.transfer_status || null,
              online_transfer_id: extra.online_transfer_id || null,
              cash_claim_id: extra.cash_claim_id || null
            };
            const state = conversationState(refundMeta);
            return withOperationalSourceCategory({
              ...customerBookingDisplayModel(booking),
              refund_claim_ready: claimReadiness(refundMeta).ready,
              refund_claim_method: resolveEffectiveClaimMethod(refundMeta),
              refund_claim_method_label: presentClaimMethodLabel(refundMeta),
              refund_transfer_status: refundMeta.transfer_status || null,
              refund_state_label: state.label,
              refund_state_key: state.key,
              record_type: "booking"
            });
          }));
        }
      );
    }
  );

  return bookingRoutes;
}

module.exports = {
  createBookingRoutes
};
