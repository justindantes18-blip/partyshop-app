const express = require("express");

const db = require("../../../db");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  requireAuth
} = require("../../middleware/auth");

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  realtimeService
} = require("../../services/realtime/realtime-service");

const {
  ADMINISTRATIVE_NOTIFICATION_TYPE
} = require("../../services/notifications/notifications");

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
      kind: "backoffice",
      role,
      userId: Number(user.id)
    };
  }

  if (role === "customer") {
    return {
      kind: "customer",
      role,
      userId: Number(user.id)
    };
  }

  return null;
}

function notificationVisibilityClause(
  scope,
  params,
  { includeCustomRequests = false } = {}
) {
  if (scope?.kind === "customer") {
    params.push("customer", scope.userId);

    return (
      "user_role = ? " +
      "AND user_id = ?" +
      (includeCustomRequests
        ? ""
        : " AND COALESCE(type, '') <> 'custom_request'")
    );
  }

  if (scope?.kind !== "backoffice") {
    return "1 = 0";
  }

  let clause =
    "user_role IN ('admin', 'backoffice')";

  if (scope.role !== "admin") {
    clause +=
      " AND COALESCE(type, '') <> ?";

    params.push(
      ADMINISTRATIVE_NOTIFICATION_TYPE
    );
  }

  if (!includeCustomRequests) {
    clause +=
      " AND COALESCE(type, '') <> 'custom_request'";
  }

  return clause;
}

function publishNotificationUpdated(
  scope,
  notificationId = null,
  notificationType = ""
) {
  if (!scope) return 0;
  const payload = notificationId
    ? { notificationId: Number(notificationId) }
    : {};

  if (scope.kind === "customer") {
    return realtimeService.publishToCustomer(
      scope.userId,
      REALTIME_EVENTS.NOTIFICATION_UPDATED,
      payload
    );
  }

  if (
    notificationType ===
      ADMINISTRATIVE_NOTIFICATION_TYPE &&
    scope.role === "admin"
  ) {
    return realtimeService.publishToAdmin(
      REALTIME_EVENTS.NOTIFICATION_UPDATED,
      payload
    );
  }

  return realtimeService.publishToBackoffice(
    REALTIME_EVENTS.NOTIFICATION_UPDATED,
    payload
  );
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

    const params = [];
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
      '%Y-%m-%dT%H:%i:%s.000Z'
    ) AS created_at

      FROM notifications

      WHERE ${notificationVisibilityClause(
        scope,
        params
      )}
    `;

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

    const selectParams = [notificationId];
    const visibility =
      notificationVisibilityClause(
        scope,
        selectParams
      );

    db.query(
      `SELECT id, type
       FROM notifications
       WHERE id = ?
         AND ${visibility}
       LIMIT 1`,
      selectParams,
      (selectError, rows) => {
        if (selectError) {
          return res.status(500).json({
            message:
              "Unable to update notification."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message:
              "Notification not found."
          });
        }

        db.query(
          `UPDATE notifications
           SET is_read = 1
           WHERE id = ?`,
          [notificationId],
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

        publishNotificationUpdated(
          scope,
          notificationId,
          String(rows[0].type || "")
            .trim()
            .toLowerCase()
        );

        return res.json({
          success: true
        });
          }
        );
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

    const params = [];
    let sql = `
      UPDATE notifications

      SET is_read = 1

      WHERE ${notificationVisibilityClause(
        scope,
        params
      )}
    `;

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

        if (Number(result.affectedRows || 0) > 0) {
          publishNotificationUpdated(scope);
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

    const selectParams = [notificationId];
    const visibility =
      notificationVisibilityClause(
        scope,
        selectParams
      );

    db.query(
      `SELECT id, type
       FROM notifications
       WHERE id = ?
         AND ${visibility}
       LIMIT 1`,
      selectParams,
      (selectError, rows) => {
        if (selectError) {
          return res.status(500).json({
            message:
              "Unable to delete notification."
          });
        }

        if (!rows.length) {
          return res.status(404).json({
            message:
              "Notification not found."
          });
        }

        db.query(
          "DELETE FROM notifications WHERE id = ?",
          [notificationId],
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

        publishNotificationUpdated(
          scope,
          notificationId,
          String(rows[0].type || "")
            .trim()
            .toLowerCase()
        );

        return res.json({
          success: true
        });
          }
        );
      }
    );
  }
);

module.exports = {
  getNotificationScope,
  notificationVisibilityClause,
  publishNotificationUpdated,
  notificationReadRoutes,
  notificationDeleteRoutes
};
