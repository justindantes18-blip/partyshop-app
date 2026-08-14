const express = require("express");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  secureSingleImageUpload

} = require("../../middleware/uploads");

const customItemRequestCreateRoutes =
  express.Router();

customItemRequestCreateRoutes.get(
  "/custom-item-requests/mine",
  requireCustomer,
  async (req, res) => {
    const customerId = Number(
      req.authUser.id
    );

    try {
      const rows = await dbQuery(
        `SELECT
           r.id,
           r.customer_name,
           r.inventory_id,
           r.item_name,
           r.message,
           r.reference_image,
           r.status,
           r.request_type,
           r.booking_id,
           r.service_id,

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
             r.created_at,
             '%Y-%m-%dT%H:%i:%s.000Z'
           ) AS created_at,

           COALESCE(
             (
               SELECT m.message
               FROM custom_request_messages m
               WHERE m.request_id = r.id
               ORDER BY m.created_at DESC, m.id DESC
               LIMIT 1
             ),
             r.message
           ) AS last_message,

           COALESCE(
             (
               SELECT m.sender_role
               FROM custom_request_messages m
               WHERE m.request_id = r.id
               ORDER BY m.created_at DESC, m.id DESC
               LIMIT 1
             ),
             'customer'
           ) AS last_sender_role,

           CASE
             WHEN EXISTS (
               SELECT 1
               FROM notifications n
               WHERE n.user_role = 'customer'
                 AND n.user_id = r.customer_id
                 AND n.type = 'custom_request'
                 AND n.ref_id = r.id
                 AND n.is_read = 0
             ) THEN 1
             ELSE 0
           END AS is_customer_unread,

           COALESCE(
             (
               SELECT DATE_FORMAT(
                 m.created_at,
                 '%Y-%m-%dT%H:%i:%s.000Z'
               )
               FROM custom_request_messages m
               WHERE m.request_id = r.id
               ORDER BY m.created_at DESC, m.id DESC
               LIMIT 1
             ),
             DATE_FORMAT(
               r.created_at,
               '%Y-%m-%dT%H:%i:%s.000Z'
             )
           ) AS last_message_at

         FROM custom_item_requests r
         WHERE r.customer_id = ?
         ORDER BY last_message_at DESC, r.id DESC`,
        [customerId]
      );

      return res.json(rows || []);
    } catch (error) {
      console.error(
        "Customer custom request list failed:",
        error
      );

      return res.status(500).json({
        message:
          "Unable to load customization requests right now."
      });
    }
  }
);

customItemRequestCreateRoutes.post(
  "/custom-item-requests",
  requireCustomer,
  secureSingleImageUpload(
    "reference_image"
  ),
  async (req, res) => {
    const customerId = Number(
      req.authUser.id
    );

    const inventoryId = Number(
      req.body.inventory_id || 0
    );

    const message = String(
      req.body.message || ""
    ).trim();

    const referenceImage =
      req.file
        ? `/uploads/${req.file.filename}`
        : null;

    if (
      !customerId ||
      !inventoryId
    ) {


      return res
        .status(400)
        .json({
          message:
            "Customer and item are required."
        });
    }

    if (!message) {


      return res
        .status(400)
        .json({
          message:
            "Please enter a description or instruction for the staff."
        });
    }

    try {
      const result =
        await withDbTransaction(
          async connection => {
            const userRows =
              await transactionQuery(
                connection,
                `SELECT
                   id,
                   full_name
                 FROM users
                 WHERE id = ?
                   AND role = 'customer'
                 LIMIT 1`,
                [customerId]
              );

            if (!userRows.length) {
              const error =
                new Error(
                  "Invalid customer account."
                );

              error.statusCode = 400;
              throw error;
            }

            const customer =
              userRows[0];

            const itemRows =
              await transactionQuery(
                connection,
                `SELECT
                   id,
                   item_name
                 FROM inventory
                 WHERE id = ?
                 LIMIT 1`,
                [inventoryId]
              );

            if (!itemRows.length) {
              const error =
                new Error(
                  "Inventory item not found."
                );

              error.statusCode = 404;
              throw error;
            }

            const item =
              itemRows[0];

            const requestResult =
              await transactionQuery(
                connection,
                `INSERT INTO custom_item_requests
                 (
                   customer_id,
                   customer_name,
                   inventory_id,
                   item_name,
                   message,
                   reference_image,
                   status
                 )
                 VALUES (
                   ?,
                   ?,
                   ?,
                   ?,
                   ?,
                   ?,
                   'pending'
                 )`,
                [
                  customer.id,
                  customer.full_name,
                  item.id,
                  item.item_name,
                  message,
                  referenceImage
                ]
              );

            const requestId =
              Number(
                requestResult.insertId
              );

            if (!requestId) {
              throw new Error(
                "Custom request could not be created."
              );
            }

            await transactionQuery(
              connection,
              `INSERT INTO custom_request_messages
               (
                 request_id,
                 sender_role,
                 sender_id,
                 sender_name,
                 message,
                 image
               )
               VALUES (
                 ?,
                 'customer',
                 ?,
                 ?,
                 ?,
                 ?
               )`,
              [
                requestId,
                customer.id,
                customer.full_name,
                message,
                referenceImage
              ]
            );

            return {
              requestId
            };
          }
        );

      return res.json({
        success: true,

        message:
          "Your customization request was sent to the staff.",

        request_id:
          result.requestId,

        reference_image:
          referenceImage
      });
    } catch (error) {

      console.error(
        "Custom request creation failed:",
        error
      );

      const statusCode =
        Number(error?.statusCode) ||
        500;

      return res
        .status(statusCode)
        .json({
          message:
            statusCode === 400 ||
            statusCode === 404
              ? error.message
              : "Unable to submit the customization request right now."
        });
    }
  }
);

module.exports = {
  customItemRequestCreateRoutes
};
