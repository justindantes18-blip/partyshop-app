const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth,
  requireCustomer,
  requireCustomRequestAccess
} = require("../../middleware/auth");

const {
  secureSingleImageUpload,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  createNotification
} = require("../../services/notifications/notifications");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishCustomRequestRealtimeEvent
} = require("../../services/realtime/custom-request-realtime");

const customItemRequestMessageRoutes =
  express.Router();

customItemRequestMessageRoutes.get(
  "/custom-item-requests/:id/messages",
  requireAuth,
  requireCustomRequestAccess,
  (req, res) => {
    const { id } = req.params;

    db.query(
      `SELECT
         id,
         request_id,
         sender_role,
         sender_id,
         sender_name,
         message,
         image,

         DATE_FORMAT(
           created_at,
           '%Y-%m-%dT%H:%i:%s.000Z'
         ) AS created_at

       FROM custom_request_messages

       WHERE request_id = ?

       ORDER BY
         created_at ASC,
         id ASC`,
      [id],
      (error, rows) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load request messages right now."
            });
        }

        return res.json(
          rows || []
        );
      }
    );
  }
);

customItemRequestMessageRoutes.post(
  "/custom-item-requests/:id/messages",
  requireAuth,
  requireCustomRequestAccess,
  secureSingleImageUpload("image"),
  (req, res) => {
    const requestId = Number(
      req.customRequest?.id ||
      req.params.id
    );

    const sessionRole = String(
      req.authUser.role || ""
    )
      .trim()
      .toLowerCase();

    const senderRole =
      BACKOFFICE_ROLES.has(
        sessionRole
      )
        ? "staff"
        : "customer";

    const senderId = Number(
      req.authUser.id
    );

    const senderName = String(
      req.authUser.full_name ||
      req.authUser.name ||
      req.authUser.email ||
      "User"
    ).trim();

    const message = String(
      req.body.message || ""
    ).trim();

    const image = req.file
      ? `/uploads/${req.file.filename}`
      : null;

    if (!message && !image) {
      return res
        .status(400)
        .json({
          message:
            "Message or image is required."
        });
    }

    const insertMessage = () => db.query(
      `INSERT INTO custom_request_messages
       (
         request_id,
         sender_role,
         sender_id,
         sender_name,
         message,
         image
       )
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        senderRole,
        senderId,
        senderName,
        message,
        image
      ],
      (
        insertError,
        result
      ) => {
        if (insertError) {
          logServerError(
            "send Custom Request message",
            insertError
          );

          if (image) {
            safeDeleteUploadFile(
              image
            );
          }

          return res
            .status(500)
            .json({
              message:
                "Unable to send message."
            });
        }

        const updateUnreadState = senderRole === "staff"
          ? createNotification({
              user_role: "customer",
              user_id: Number(req.customRequest.customer_id),
              title: `PartyShop sent a message about Custom Request CR-${requestId}`,
              message: "Open your Custom Request to read the latest reply.",
              type: "custom_request",
              ref_id: requestId
            })
          : new Promise((resolve, reject) => {
              db.query(
                `UPDATE custom_item_requests
                 SET admin_viewed_at = NULL
                 WHERE id = ?`,
                [requestId],
                (unreadError, unreadResult) => {
                  if (unreadError) reject(unreadError);
                  else resolve(unreadResult);
                }
              );
            });

        updateUnreadState
          .catch(notificationError => {
            logServerError(
              "update Custom Request unread state",
              notificationError
            );
          })
          .finally(() => {
            publishCustomRequestRealtimeEvent({
              eventName: REALTIME_EVENTS.CUSTOM_REQUEST_MESSAGE_CREATED,
              requestId,
              customerId: Number(req.customRequest.customer_id)
            });

            res.json({
              success: true,
              message: "Message sent.",
              id: result.insertId,
              image
            });
          });
      }
    );

    if (image) {
      insertMessage();
      return;
    }

    db.query(
      `SELECT id
       FROM custom_request_messages
       WHERE request_id = ?
         AND sender_role = ?
         AND sender_id = ?
         AND COALESCE(message, '') = ?
         AND image IS NULL
         AND created_at >= DATE_SUB(NOW(), INTERVAL 8 SECOND)
       ORDER BY id DESC
       LIMIT 1`,
      [requestId, senderRole, senderId, message],
      (dedupeError, rows) => {
        if (dedupeError) {
          return res.status(500).json({
            message: "Unable to send message."
          });
        }

        if (rows.length) {
          return res.json({
            success: true,
            message: "Message already sent.",
            id: rows[0].id,
            duplicate: true,
            image: null
          });
        }

        insertMessage();
      }
    );
  }
);

customItemRequestMessageRoutes.patch(
  "/custom-item-requests/:id/viewed",
  requireCustomer,
  requireCustomRequestAccess,
  (req, res) => {
    const requestId = Number(req.customRequest?.id || req.params.id);
    const customerId = Number(req.authUser.id);

    db.query(
      `UPDATE notifications
       SET is_read = 1
       WHERE user_role = 'customer'
         AND user_id = ?
         AND type = 'custom_request'
         AND ref_id = ?`,
      [customerId, requestId],
      (error, result) => {
        if (error) {
          return res.status(500).json({
            message: "Unable to update the conversation right now."
          });
        }

        return res.json({
          success: true,
          updated: Number(result.affectedRows || 0)
        });
      }
    );
  }
);

module.exports = {
  customItemRequestMessageRoutes
};
