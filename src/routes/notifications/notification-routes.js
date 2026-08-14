const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth
} = require("../../middleware/auth");

function getNotificationScope(req) {
  const user = req.authUser;

  const role = String(
    user?.role || ""
  )
    .trim()
    .toLowerCase();

  if (
    BACKOFFICE_ROLES.has(role)
  ) {
    return {
      userRole: "admin",
      userId: null
    };
  }

  if (role === "customer") {
    return {
      userRole: "customer",
      userId: Number(user.id)
    };
  }

  return null;
}

const notificationReadRoutes =
  express.Router();

notificationReadRoutes.get(
  "/notifications",
  requireAuth,
  (req, res) => {
    const scope =
      getNotificationScope(req);

    if (!scope) {
      return res
        .status(403)
        .json({
          message:
            "Notification access denied."
        });
    }

    let sql = `
      SELECT
        id,
        user_role,
        user_id,
        title,
        message,
        type,
        ref_id,
        is_read,

        DATE_FORMAT(
          created_at,
          '%Y-%m-%d %H:%i:%s'
        ) AS created_at

      FROM notifications

      WHERE user_role = ?
    `;

    const params = [
      scope.userRole
    ];

    if (
      scope.userRole ===
      "customer"
    ) {
      sql += " AND user_id = ?";

      params.push(
        scope.userId
      );
    }

    sql += " AND COALESCE(type, '') <> 'custom_request'";

    sql +=
      " ORDER BY id DESC LIMIT 20";

    db.query(
      sql,
      params,
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load notifications right now."
            });
        }

        return res.json(results);
      }
    );
  }
);

notificationReadRoutes.post(
  "/notifications/:id/read",
  requireAuth,
  (req, res) => {
    const notificationId =
      Number(
        req.params.id || 0
      );

    const scope =
      getNotificationScope(req);

    if (!notificationId) {
      return res
        .status(400)
        .json({
          message:
            "Invalid notification id."
        });
    }

    if (!scope) {
      return res
        .status(403)
        .json({
          message:
            "Notification access denied."
        });
    }

    let sql = `
      UPDATE notifications

      SET is_read = 1

      WHERE id = ?
        AND user_role = ?
    `;

    const params = [
      notificationId,
      scope.userRole
    ];

    if (
      scope.userRole ===
      "customer"
    ) {
      sql += " AND user_id = ?";

      params.push(
        scope.userId
      );
    }

    db.query(
      sql,
      params,
      (error, result) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to update notification."
            });
        }

        if (
          !result.affectedRows
        ) {
          return res
            .status(404)
            .json({
              message:
                "Notification not found."
            });
        }

        return res.json({
          success: true
        });
      }
    );
  }
);

notificationReadRoutes.post(
  "/notifications/read-all",
  requireAuth,
  (req, res) => {
    const scope =
      getNotificationScope(req);

    if (!scope) {
      return res
        .status(403)
        .json({
          message:
            "Notification access denied."
        });
    }

    let sql = `
      UPDATE notifications

      SET is_read = 1

      WHERE user_role = ?
    `;

    const params = [
      scope.userRole
    ];

    if (
      scope.userRole ===
      "customer"
    ) {
      sql += " AND user_id = ?";

      params.push(
        scope.userId
      );
    }

    sql += " AND COALESCE(type, '') <> 'custom_request'";

    db.query(
      sql,
      params,
      (error, result) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to update notifications."
            });
        }

        return res.json({
          success: true,

          updated: Number(
            result.affectedRows || 0
          )
        });
      }
    );
  }
);

const notificationDeleteRoutes =
  express.Router();

notificationDeleteRoutes.delete(
  "/notifications/:id",
  requireAuth,
  (req, res) => {
    const notificationId =
      Number(
        req.params.id || 0
      );

    const scope =
      getNotificationScope(req);

    if (!notificationId) {
      return res
        .status(400)
        .json({
          message:
            "Invalid notification id."
        });
    }

    if (!scope) {
      return res
        .status(403)
        .json({
          message:
            "Notification access denied."
        });
    }

    let sql = `
      DELETE FROM notifications

      WHERE id = ?
        AND user_role = ?
    `;

    const params = [
      notificationId,
      scope.userRole
    ];

    if (
      scope.userRole ===
      "customer"
    ) {
      sql += " AND user_id = ?";

      params.push(
        scope.userId
      );
    }

    db.query(
      sql,
      params,
      (error, result) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to delete notification."
            });
        }

        if (
          !result.affectedRows
        ) {
          return res
            .status(404)
            .json({
              message:
                "Notification not found."
            });
        }

        return res.json({
          success: true
        });
      }
    );
  }
);

module.exports = {
  notificationReadRoutes,
  notificationDeleteRoutes
};
