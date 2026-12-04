const express = require("express");

const { dbQuery } = require("../../database/query");
const { requireCustomer } = require("../../middleware/auth");
const {
  secureSingleImageUpload,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

function createCustomItemRequestCreateRoutes({
  authorizeCustomer = requireCustomer,
  uploadReferenceImage = secureSingleImageUpload("reference_image"),
  queryDatabase = dbQuery,
  deleteUpload = safeDeleteUploadFile
} = {}) {
  const router = express.Router();

  router.get(
    "/custom-item-requests/mine",
    authorizeCustomer,
    async (req, res) => {
      const customerId = Number(req.authUser.id);
      try {
        const rows = await queryDatabase(
          `SELECT
             r.id, r.customer_name, r.inventory_id, r.item_name, r.message,
             r.reference_image, r.status, r.request_type, r.booking_id,
             r.sales_order_id, r.service_id, b.booking_code, so.order_code,
             DATE_FORMAT(r.event_date, '%Y-%m-%d') AS event_date,
             r.event_type, r.staff_reply, r.reviewed_by,
             DATE_FORMAT(r.reviewed_at, '%Y-%m-%dT%H:%i:%s.000Z') AS reviewed_at,
             DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS created_at,
             COALESCE(
               (SELECT m.message FROM custom_request_messages m
                WHERE m.request_id = r.id
                ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
               r.message
             ) AS last_message,
             COALESCE(
               (SELECT m.sender_role FROM custom_request_messages m
                WHERE m.request_id = r.id
                ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
               'customer'
             ) AS last_sender_role,
             CASE WHEN EXISTS (
               SELECT 1 FROM notifications n
               WHERE n.user_role = 'customer'
                 AND n.user_id = r.customer_id
                 AND n.type = 'custom_request'
                 AND n.ref_id = r.id
                 AND n.is_read = 0
             ) THEN 1 ELSE 0 END AS is_customer_unread,
             COALESCE(
               (SELECT DATE_FORMAT(m.created_at, '%Y-%m-%dT%H:%i:%s.000Z')
                FROM custom_request_messages m
                WHERE m.request_id = r.id
                ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
               DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.000Z')
             ) AS last_message_at
           FROM custom_item_requests r
           LEFT JOIN bookings b ON b.id = r.booking_id
           LEFT JOIN sales_orders so ON so.id = r.sales_order_id
           WHERE r.customer_id = ?
           ORDER BY last_message_at DESC, r.id DESC`,
          [customerId]
        );
        return res.json(rows || []);
      } catch (error) {
        console.error("Customer custom request list failed:", error);
        return res.status(500).json({
          message: "Unable to load customization requests right now."
        });
      }
    }
  );

  // Generic requests belong to a cart line and activate through payment.
  // Keep this legacy endpoint non-creating so old clients cannot bypass that lifecycle.
  router.post(
    "/custom-item-requests",
    authorizeCustomer,
    uploadReferenceImage,
    (req, res) => {
      if (req.file) deleteUpload(`/uploads/${req.file.filename}`);
      return res.status(409).json({
        code: "CUSTOMIZATION_CHECKOUT_REQUIRED",
        message: "Save this Customization Request with the item. It will be sent to staff after the booking or order is confirmed."
      });
    }
  );

  return router;
}

const customItemRequestCreateRoutes = createCustomItemRequestCreateRoutes();

module.exports = {
  createCustomItemRequestCreateRoutes,
  customItemRequestCreateRoutes
};
