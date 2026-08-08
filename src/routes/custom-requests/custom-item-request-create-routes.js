const express = require("express");

const db = require("../../../db");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  secureSingleImageUpload
} = require("../../middleware/uploads");

const customItemRequestCreateRoutes =
  express.Router();

customItemRequestCreateRoutes.post(
  "/custom-item-requests",
  requireCustomer,
  secureSingleImageUpload(
    "reference_image"
  ),
  (req, res) => {
    const customerId = Number(
      req.authUser.id
    );

    const inventoryId = Number(
      req.body.inventory_id || 0
    );

    const message = String(
      req.body.message || ""
    ).trim();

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

    const referenceImage =
      req.file
        ? (
            `/uploads/` +
            `${req.file.filename}`
          )
        : null;

    db.query(
      `SELECT
         id,
         full_name
       FROM users
       WHERE id = ?
         AND role = 'customer'
       LIMIT 1`,
      [customerId],
      (userError, userRows) => {
        if (userError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to submit the customization request right now."
            });
        }

        if (!userRows.length) {
          return res
            .status(400)
            .json({
              message:
                "Invalid customer account."
            });
        }

        const customer =
          userRows[0];

        db.query(
          `SELECT
             id,
             item_name
           FROM inventory
           WHERE id = ?
           LIMIT 1`,
          [inventoryId],
          (
            itemError,
            itemRows
          ) => {
            if (itemError) {
              return res
                .status(500)
                .json({
                  message:
                    "Unable to submit the customization request right now."
                });
            }

            if (!itemRows.length) {
              return res
                .status(404)
                .json({
                  message:
                    "Inventory item not found."
                });
            }

            const item =
              itemRows[0];

            db.query(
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
              ],
              (
                insertError,
                result
              ) => {
                if (insertError) {
                  return res
                    .status(500)
                    .json({
                      message:
                        "Unable to submit the customization request right now."
                    });
                }

                const requestId =
                  result.insertId;

                db.query(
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
                  ],
                  (
                    messageError
                  ) => {
                    if (
                      messageError
                    ) {
                      return res
                        .status(500)
                        .json({
                          message:
                            "Unable to submit the customization request right now."
                        });
                    }

                    return res.json({
                      success: true,

                      message:
                        "Your customization request was sent to the staff.",

                      request_id:
                        requestId,

                      reference_image:
                        referenceImage
                    });
                  }
                );
              }
            );
          }
        );
      }
    );
  }
);

module.exports = {
  customItemRequestCreateRoutes
};