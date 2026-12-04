const db = require("../../../db");

const {
  runAfterTransactionCommit
} = require("../../database/transaction");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  realtimeService
} = require("../realtime/realtime-service");

const ADMINISTRATIVE_NOTIFICATION_TYPE =
  "account_administration";

function normalizeNotificationRecipient(
  notification = {}
) {
  const type = String(
    notification.type || "system"
  )
    .trim()
    .toLowerCase();

  const requestedRole = String(
    notification.user_role || ""
  )
    .trim()
    .toLowerCase();

  if (
    type ===
    ADMINISTRATIVE_NOTIFICATION_TYPE
  ) {
    return {
      ...notification,
      user_role: "admin",
      user_id: null,
      type
    };
  }

  if (
    [
      "admin",
      "backoffice",
      "owner",
      "staff"
    ].includes(requestedRole)
  ) {
    return {
      ...notification,
      user_role: "backoffice",
      user_id: null,
      type
    };
  }

  return {
    ...notification,
    user_role: requestedRole,
    type
  };
}

function publishNotificationCreated(
  publisher,
  notification,
  notificationId
) {
  const role = String(notification.user_role || "")
    .trim()
    .toLowerCase();
  const payload = { notificationId: Number(notificationId) };

  if (
    notification.type ===
    ADMINISTRATIVE_NOTIFICATION_TYPE
  ) {
    return typeof publisher.publishToAdmin === "function"
      ? publisher.publishToAdmin(
          REALTIME_EVENTS.NOTIFICATION_CREATED,
          payload
        )
      : 0;
  }

  if (role === "customer") {
    return publisher.publishToCustomer(
      notification.user_id,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      payload
    );
  }

  if (["admin", "staff", "owner", "backoffice"].includes(role)) {
    return publisher.publishToBackoffice(
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      payload
    );
  }

  return 0;
}

function createNotificationService({
  database = db,
  publisher = realtimeService,
  queueAfterCommit = runAfterTransactionCommit
} = {}) {
  return function createNotification(
    {
      user_role,
      user_id = null,
      title,
      message = null,
      type = "system",
      ref_id = null
    },
    connection = null
  ) {
    const notification = normalizeNotificationRecipient({
      user_role,
      user_id,
      title,
      message,
      type,
      ref_id
    });

    return new Promise((resolve, reject) => {
      (connection || database).query(
        `INSERT INTO notifications
         (
           user_role,
           user_id,
           title,
           message,
           type,
           ref_id,
           is_read
         )
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        [
          notification.user_role,
          notification.user_id,
          notification.title,
          notification.message,
          notification.type,
          notification.ref_id
        ],
        (error, result) => {
          if (error) {
            reject(error);
            return;
          }

          const publish = () => publishNotificationCreated(
            publisher,
            notification,
            result.insertId
          );

          if (!connection || !queueAfterCommit(connection, publish)) {
            publish();
          }

          resolve(result);
        }
      );
    });
  };
}

const createNotification = createNotificationService();

module.exports = {
  ADMINISTRATIVE_NOTIFICATION_TYPE,
  normalizeNotificationRecipient,
  publishNotificationCreated,
  createNotificationService,
  createNotification
};
