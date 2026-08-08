const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth,
  requireCustomRequestAccess
} = require("../../middleware/auth");

const {
  secureSingleImageUpload,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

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
           '%Y-%m-%d %H:%i:%s'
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
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        senderRole,
        senderId,
        senderName,
        message || null,
        image
      ],
      (
        insertError,
        result
      ) => {
        if (insertError) {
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

        return res.json({
          success: true,
          message: "Message sent.",
          id: result.insertId,
          image
        });
      }
    );
  }
);

module.exports = {
  customItemRequestMessageRoutes
};