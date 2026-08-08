const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const customItemRequestReplyRoutes =
  express.Router();

customItemRequestReplyRoutes.put(
  "/custom-item-requests/:id/reply",
  requireBackOffice,
  (req, res) => {
    const { id } = req.params;

    const status = String(
      req.body.status || "reviewed"
    ).toLowerCase();

    const staffReply = String(
      req.body.staff_reply || ""
    ).trim();

    const reviewedBy =
      getBackOfficeActor(req).name;

    const allowedStatuses = [
      "pending",
      "reviewed",
      "approved",
      "declined",
      "completed"
    ];

    if (
      !allowedStatuses.includes(
        status
      )
    ) {
      return res
        .status(400)
        .json({
          message:
            "Invalid request status."
        });
    }

    if (!staffReply) {
      return res
        .status(400)
        .json({
          message:
            "Staff reply is required."
        });
    }

    db.query(
      `SELECT
         id,
         customer_id,
         item_name
       FROM custom_item_requests
       WHERE id = ?
       LIMIT 1`,
      [id],
      (
        findError,
        rows
      ) => {
        if (findError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to update the customization request right now."
            });
        }

        if (!rows.length) {
          return res
            .status(404)
            .json({
              message:
                "Customization request not found."
            });
        }

        db.query(
          `UPDATE custom_item_requests
           SET
             status = ?,
             staff_reply = ?,
             reviewed_by = ?,
             reviewed_at = NOW()
           WHERE id = ?`,
          [
            status,
            staffReply,
            reviewedBy,
            id
          ],
          (updateError) => {
            if (updateError) {
              return res
                .status(500)
                .json({
                  message:
                    "Unable to update the customization request right now."
                });
            }

            return res.json({
              success: true,

              message:
                "Customization request updated successfully."
            });
          }
        );
      }
    );
  }
);

module.exports = {
  customItemRequestReplyRoutes
};