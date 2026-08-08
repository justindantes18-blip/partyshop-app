const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const customItemRequestAdminManagementRoutes =
  express.Router();

customItemRequestAdminManagementRoutes.patch(
  "/admin/custom-item-requests/:id/viewed",
  requireBackOffice,
  (req, res) => {
    const id = Number(req.params.id);
    const actor = getBackOfficeActor(req);
    const viewedBy = actor.name;

    if (!id) {
      return res.status(400).json({
        message:
          "Invalid request id."
      });
    }

    db.query(
      `UPDATE custom_item_requests
       SET admin_viewed_at = COALESCE(admin_viewed_at, NOW())
       WHERE id = ?`,
      [id],
      err => {
        if (err) {
          return res.status(500).json({
            message:
              "Unable to update the request right now."
          });
        }

        logAdminActivity({
          admin_id: actor.id,
          admin_name: viewedBy,
          action_type: "view",
          module: "custom_requests",
          target_id: id,
          target_name:
            `Custom Request ${id}`,
          details:
            `Viewed custom request ${id}.`
        });

        res.json({
          success: true
        });
      }
    );
  }
);

customItemRequestAdminManagementRoutes.get(
  "/admin/custom-item-requests/:id",
  requireBackOffice,
  (req, res) => {
    const id =
      Number(req.params.id);

    if (!id) {
      return res.status(400).json({
        message:
          "Invalid request id."
      });
    }

    db.query(
      `SELECT
         id,
         customer_id,
         customer_name,
         inventory_id,
         item_name,
         message,
         reference_image,
         status,
         request_type,
         booking_id,
         service_id,
         DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
         event_type,
         staff_reply,
         reviewed_by,
         DATE_FORMAT(reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at,
         DATE_FORMAT(admin_viewed_at, '%Y-%m-%d %H:%i:%s') AS admin_viewed_at,
         CASE
           WHEN admin_viewed_at IS NULL THEN 1
           ELSE 0
         END AS is_admin_unread,
         DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM custom_item_requests
       WHERE id = ?
       LIMIT 1`,
      [id],
      (err, rows) => {
        if (err) {
          return res.status(500).json({
            message:
              "Unable to load the request right now."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message:
              "Request not found."
          });
        }

        res.json(rows[0]);
      }
    );
  }
);

customItemRequestAdminManagementRoutes.patch(
  "/admin/custom-item-requests/:id/status",
  requireBackOffice,
  (req, res) => {
    const id =
      Number(req.params.id);

    const status =
      String(
        req.body.status || ""
      ).toLowerCase();

    const actor =
      getBackOfficeActor(req);

    const reviewedBy =
      actor.name;

    const allowed = [
      "pending",
      "reviewed",
      "approved",
      "rejected",
      "declined",
      "completed"
    ];

    if (!id) {
      return res.status(400).json({
        message:
          "Invalid request id."
      });
    }

    if (!allowed.includes(status)) {
      return res.status(400).json({
        message:
          "Invalid request status."
      });
    }

    db.query(
      `UPDATE custom_item_requests
       SET status = ?,
           reviewed_by = ?,
           reviewed_at = CASE
             WHEN ? IN ('reviewed', 'approved', 'rejected', 'declined', 'completed')
             THEN NOW()
             ELSE reviewed_at
           END
       WHERE id = ?`,
      [
        status,
        reviewedBy,
        status,
        id
      ],
      err => {
        if (err) {
          return res.status(500).json({
            message:
              "Unable to update the request status right now."
          });
        }

        logAdminActivity({
          admin_id: actor.id,
          admin_name: reviewedBy,
          action_type:
            `custom_request_${status}`,
          module:
            "custom_requests",
          target_id: id,
          target_name:
            `Custom Request ${id}`,
          details:
            `Marked custom request ${id} as ${status}.`
        });

        res.json({
          success: true,
          status
        });
      }
    );
  }
);

module.exports = {
  customItemRequestAdminManagementRoutes
};