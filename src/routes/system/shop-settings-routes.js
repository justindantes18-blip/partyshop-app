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
  parseMinimumTurnaroundMinutes
} = require("../../services/services/service-scheduling-configuration");

const {
  publishBookingConflictInvalidation
} = require("../../services/realtime/booking-conflict-realtime");

const shopSettingsRoutes =
  express.Router();
shopSettingsRoutes.use(require("./business-closure-routes").createBusinessClosureRoutes());

const SHOP_SETTINGS_SCHEDULING_EDITOR_ROLES = new Set([
  "owner",
  "admin"
]);

function canEditServiceBookingInterval(user) {
  return SHOP_SETTINGS_SCHEDULING_EDITOR_ROLES.has(
    String(user?.role || "").trim().toLowerCase()
  );
}

function publishConflictInvalidationSafely() {
  try {
    publishBookingConflictInvalidation();
  } catch {
    // The committed settings change remains authoritative if SSE is unavailable.
  }
}

shopSettingsRoutes.get(
  "/shop-settings",
  (req, res) => {
    db.query(
      `SELECT
         shop_name,
         contact_email,
         phone,
         address,
         minimum_turnaround_minutes,
         updated_at
       FROM shop_settings
       ORDER BY id ASC
       LIMIT 1`,
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load shop settings right now."
            });
        }

        if (
          results.length === 0
        ) {
          return res
            .status(404)
            .json({
              message:
                "Shop settings not found"
            });
        }

        return res.json(
          results[0]
        );
      }
    );
  }
);

shopSettingsRoutes.put(
  "/shop-settings",
  requireBackOffice,
  (req, res) => {
    const {
      shop_name,
      contact_email,
      phone,
      address,
      minimum_turnaround_minutes
    } = req.body;

    if (
      !shop_name ||
      !contact_email
    ) {
      return res
        .status(400)
        .json({
          message:
            "Shop name and contact email are required"
        });
    }

    const turnaroundProvided = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "minimum_turnaround_minutes"
    );

    if (
      turnaroundProvided &&
      !canEditServiceBookingInterval(req.authUser)
    ) {
      return res.status(403).json({
        message:
          "Only an Owner or Admin can change Time Between Service Bookings."
      });
    }

    let parsedTurnaround = null;
    try {
      if (turnaroundProvided) {
        parsedTurnaround = parseMinimumTurnaroundMinutes(minimum_turnaround_minutes);
      }
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }

    db.query(
      `SELECT id, minimum_turnaround_minutes
       FROM shop_settings
       ORDER BY id ASC
       LIMIT 1`,
      (findError, rows) => {
        if (findError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to save the settings right now."
            });
        }

        const baseValues = [
          shop_name,
          contact_email,
          phone || null,
          address || null
        ];
        const turnaroundChanged = turnaroundProvided && (
          !rows.length ||
          Number(rows[0]?.minimum_turnaround_minutes) !== parsedTurnaround
        );

        const finish = () => {
          db.query(
            `SELECT *
             FROM shop_settings
             ORDER BY id ASC
             LIMIT 1`,
            (
              fetchError,
              results
            ) => {
              if (fetchError) {
                return res
                  .status(500)
                  .json({
                    message:
                      "Unable to save the settings right now."
                  });
              }

              const actor = getBackOfficeActor(req);
              logAdminActivity({
                admin_id: actor.id,
                admin_name:
                  `${actor.name} (${actor.role})`,
                action_type:
                  "shop_settings_updated",
                module: "shop_settings",
                target_id: results[0]?.id || null,
                target_name: shop_name,
                details: turnaroundChanged
                  ? "Shop contact settings and service-booking turnaround policy were updated."
                  : "Shop contact settings were updated."
              });

              return res.json({
                message:
                  "Shop settings saved successfully",

                settings:
                  results[0]
              });
            }
          );
        };

        if (!rows.length) {
          const schedulingColumn = turnaroundProvided
            ? ", minimum_turnaround_minutes"
            : "";
          const schedulingPlaceholder = turnaroundProvided
            ? ", ?"
            : "";
          db.query(
            `INSERT INTO shop_settings
             (
               shop_name,
               contact_email,
               phone,
               address${schedulingColumn}
             )
             VALUES (?, ?, ?, ?${schedulingPlaceholder})`,
            turnaroundProvided
              ? [...baseValues, parsedTurnaround]
              : baseValues,
            (insertError) => {
              if (insertError) {
                return res
                  .status(500)
                  .json({
                    message:
                      "Unable to save the settings right now."
                  });
              }

              if (turnaroundChanged) publishConflictInvalidationSafely();
              finish();
            }
          );

          return;
        }

        const schedulingAssignment = turnaroundProvided
          ? ",\n             minimum_turnaround_minutes = ?"
          : "";
        db.query(
          `UPDATE shop_settings
           SET
             shop_name = ?,
             contact_email = ?,
             phone = ?,
             address = ?${schedulingAssignment}
           WHERE id = ?`,
          [
            ...baseValues,
            ...(turnaroundProvided ? [parsedTurnaround] : []),
            rows[0].id
          ],
          (updateError) => {
            if (updateError) {
              return res
                .status(500)
                .json({
                  message:
                    "Unable to save the settings right now."
                });
            }

            if (turnaroundChanged) publishConflictInvalidationSafely();
            finish();
          }
        );
      }
    );
  }
);

module.exports = {
  shopSettingsRoutes,
  canEditServiceBookingInterval
};
