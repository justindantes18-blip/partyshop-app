const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishCustomRequestRealtimeEvent
} = require("../../services/realtime/custom-request-realtime");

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
      "declined"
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
         item_name,
         status,
         staff_reply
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

        const request = rows[0];
        const unchanged =
          String(request.status || "").toLowerCase() === status &&
          String(request.staff_reply || "").trim() === staffReply;

        if (unchanged) {
          return res.json({
            success: true,
            unchanged: true,
            message: "Customization request is already up to date."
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

            publishCustomRequestRealtimeEvent({
              eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
              requestId: Number(request.id),
              customerId: Number(request.customer_id)
            });

            return res.json({
              success: true,
              unchanged: false,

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
