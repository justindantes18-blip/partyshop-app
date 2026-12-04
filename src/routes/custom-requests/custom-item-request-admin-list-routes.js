const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const customItemRequestAdminListRoutes =
  express.Router();

customItemRequestAdminListRoutes.get(
  "/admin/custom-item-requests",
  requireBackOffice,
  (req, res) => {
    db.query(
      `SELECT
         r.id,
         r.customer_id,
         r.customer_name,
         r.inventory_id,
         r.item_name,
         r.message,
         r.reference_image,
         r.status,
         r.request_type,
         r.booking_id,
         r.sales_order_id,
         r.service_id,
         b.booking_code,
         so.order_code,

         DATE_FORMAT(
           r.event_date,
           '%Y-%m-%d'
         ) AS event_date,

         r.event_type,
         r.staff_reply,
         r.reviewed_by,

         DATE_FORMAT(
           r.reviewed_at,
           '%Y-%m-%dT%H:%i:%s.000Z'
         ) AS reviewed_at,

         DATE_FORMAT(
           r.admin_viewed_at,
           '%Y-%m-%dT%H:%i:%s.000Z'
         ) AS admin_viewed_at,

         CASE
           WHEN r.admin_viewed_at IS NULL
             THEN 1
           ELSE 0
         END AS is_admin_unread,

         DATE_FORMAT(
           r.created_at,
           '%Y-%m-%dT%H:%i:%s.000Z'
         ) AS created_at,

         COALESCE(
           (
             SELECT CASE
               WHEN NULLIF(TRIM(m.message), '') IS NOT NULL
                 THEN m.message
               WHEN m.image IS NOT NULL
                 THEN 'Sent an image'
               ELSE 'New message'
             END
             FROM custom_request_messages m
             WHERE m.request_id = r.id
             ORDER BY
               m.created_at DESC,
               m.id DESC
             LIMIT 1
           ),
           r.message
         ) AS last_message,

         COALESCE(
           (
             SELECT m.sender_role
             FROM custom_request_messages m
             WHERE m.request_id = r.id
             ORDER BY
               m.created_at DESC,
               m.id DESC
             LIMIT 1
           ),
           'customer'
         ) AS last_sender_role,

         COALESCE(
           (
             SELECT DATE_FORMAT(
               m.created_at,
               '%Y-%m-%dT%H:%i:%s.000Z'
             )
             FROM custom_request_messages m
             WHERE m.request_id = r.id
             ORDER BY
               m.created_at DESC,
               m.id DESC
             LIMIT 1
           ),
           DATE_FORMAT(
             r.created_at,
             '%Y-%m-%dT%H:%i:%s.000Z'
           )
         ) AS last_message_at

       FROM custom_item_requests r
       LEFT JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN sales_orders so ON so.id = r.sales_order_id

       ORDER BY
         last_message_at DESC,
         r.id DESC`,
      (error, rows) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load customization requests right now."
            });
        }

        return res.json(
          rows || []
        );
      }
    );
  }
);

module.exports = {
  customItemRequestAdminListRoutes
};
