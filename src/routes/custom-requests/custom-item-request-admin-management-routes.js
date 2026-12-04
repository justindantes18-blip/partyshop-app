const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  transactionQuery
} = require("../../database/query");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  queueCustomRequestRealtimeEventAfterCommit
} = require("../../services/realtime/custom-request-realtime");

const {
  createNotification
} = require("../../services/notifications/notifications");

const CUSTOM_REQUEST_STATUSES = Object.freeze([
  "pending",
  "reviewed",
  "approved",
  "declined"
]);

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
         DATE_FORMAT(reviewed_at, '%Y-%m-%dT%H:%i:%s.000Z') AS reviewed_at,
         DATE_FORMAT(admin_viewed_at, '%Y-%m-%dT%H:%i:%s.000Z') AS admin_viewed_at,
         CASE
           WHEN admin_viewed_at IS NULL THEN 1
           ELSE 0
         END AS is_admin_unread,
         DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS created_at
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
  async (req, res) => {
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

    if (!id) {
      return res.status(400).json({
        message:
          "Invalid request id."
      });
    }

    if (!CUSTOM_REQUEST_STATUSES.includes(status)) {
      return res.status(400).json({
        message:
          "Invalid request status."
      });
    }

    try {
      const result = await withDbTransaction(async connection => {
        const currentRows = await transactionQuery(
          connection,
          `SELECT id, customer_id, status
           FROM custom_item_requests
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [id]
        );

        if (!currentRows.length) {
          const error = new Error("Request not found.");
          error.statusCode = 404;
          throw error;
        }

        const currentStatus = String(currentRows[0].status || "").toLowerCase();
        if (currentStatus === status) {
          return {
            status: currentStatus,
            unchanged: true
          };
        }

        await transactionQuery(
          connection,
          `UPDATE custom_item_requests
           SET status = ?,
               reviewed_by = ?,
               reviewed_at = CASE
                 WHEN ? IN ('reviewed', 'approved', 'declined')
                 THEN NOW()
                 ELSE reviewed_at
               END
           WHERE id = ?`,
          [status, reviewedBy, status, id]
        );

        const persistedRows = await transactionQuery(
          connection,
          `SELECT status
           FROM custom_item_requests
           WHERE id = ?
           LIMIT 1`,
          [id]
        );
        const persistedStatus = String(persistedRows[0]?.status || "").toLowerCase();

        if (persistedStatus !== status) {
          const error = new Error("The selected request status is not supported by the current database.");
          error.statusCode = 409;
          throw error;
        }

        queueCustomRequestRealtimeEventAfterCommit(connection, {
          eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
          requestId: id,
          customerId: Number(currentRows[0].customer_id)
        });

        await createNotification({
          user_role: "customer",
          user_id: Number(currentRows[0].customer_id),
          title: "Custom Request Updated",
          message:
            `Your Custom Request #${id} is now ${persistedStatus}.`,
          type: "custom_request",
          ref_id: id
        }, connection);

        return {
          status: persistedStatus,
          unchanged: false
        };
      });

      if (!result.unchanged) {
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
      }

      return res.json({
        success: true,
        status: result.status,
        unchanged: result.unchanged
      });
    } catch (error) {
      return res.status(Number(error?.statusCode) || 500).json({
        message:
          Number(error?.statusCode) === 404 || Number(error?.statusCode) === 409
            ? error.message
            : "Unable to update the request status right now."
      });
    }
  }
);

module.exports = {
  CUSTOM_REQUEST_STATUSES,
  customItemRequestAdminManagementRoutes
};
