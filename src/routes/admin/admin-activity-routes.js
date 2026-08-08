const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const adminActivityRoutes =
  express.Router();

adminActivityRoutes.get(
  "/admin-activity-logs",
  requireBackOffice,
  (req, res) => {
    db.query(
      `SELECT
         id,
         admin_id,
         admin_name,
         action_type,
         module,
         target_id,
         target_name,
         details,
         created_at
       FROM admin_activity_logs
       ORDER BY id DESC`,
      (error, rows) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load activity logs right now."
            });
        }

        return res.json(
          rows || []
        );
      }
    );
  }
);

module.exports = {
  adminActivityRoutes
};