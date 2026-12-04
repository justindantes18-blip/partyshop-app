const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  ACCOUNT_ADMINISTRATION_MODULE
} = require("../../services/admin/account-management");

function buildActivityVisibility(
  user,
  query = {}
) {
  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  const requestedScope = String(
    query.scope || "all"
  )
    .trim()
    .toLowerCase();

  if (
    ![
      "all",
      "operational",
      "administrative"
    ].includes(requestedScope)
  ) {
    return {
      error:
        "Choose all, operational, or administrative activity."
    };
  }

  if (
    role !== "admin" &&
    requestedScope === "administrative"
  ) {
    return {
      forbidden: true
    };
  }

  if (
    requestedScope === "administrative"
  ) {
    return {
      clause: "LOWER(COALESCE(module, '')) = ?",
      params: [ACCOUNT_ADMINISTRATION_MODULE]
    };
  }

  if (
    role !== "admin" ||
    requestedScope === "operational"
  ) {
    return {
      clause: "LOWER(COALESCE(module, '')) <> ?",
      params: [ACCOUNT_ADMINISTRATION_MODULE]
    };
  }

  return {
    clause: "1 = 1",
    params: []
  };
}

const adminActivityRoutes =
  express.Router();

adminActivityRoutes.get(
  "/admin-activity-logs",
  requireBackOffice,
  (req, res) => {
    const visibility =
      buildActivityVisibility(
        req.authUser,
        req.query
      );

    if (visibility.error) {
      return res.status(400).json({
        message: visibility.error
      });
    }

    if (visibility.forbidden) {
      return res.status(403).json({
        message:
          "Administrative activity is restricted to administrators."
      });
    }

    const where = [visibility.clause];
    const params = [...visibility.params];

    const moduleFilter = String(
      req.query.module || ""
    )
      .trim()
      .toLowerCase()
      .slice(0, 80);

    const actionFilter = String(
      req.query.action || ""
    )
      .trim()
      .toLowerCase()
      .slice(0, 80);

    const search = String(
      req.query.search || ""
    )
      .trim()
      .toLowerCase()
      .slice(0, 150);

    if (
      moduleFilter ===
        ACCOUNT_ADMINISTRATION_MODULE &&
      String(req.authUser?.role || "")
        .toLowerCase() !== "admin"
    ) {
      return res.status(403).json({
        message:
          "Administrative activity is restricted to administrators."
      });
    }

    if (moduleFilter) {
      where.push(
        "LOWER(COALESCE(module, '')) = ?"
      );
      params.push(moduleFilter);
    }

    if (actionFilter) {
      where.push(
        "LOWER(COALESCE(action_type, '')) = ?"
      );
      params.push(actionFilter);
    }

    if (search) {
      where.push(
        `LOWER(CONCAT_WS(
          ' ',
          admin_name,
          action_type,
          module,
          target_name,
          details
        )) LIKE ?`
      );
      params.push(`%${search}%`);
    }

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
         DATE_FORMAT(
          created_at,
          '%Y-%m-%dT%H:%i:%s.000Z'
        ) AS created_at
       FROM admin_activity_logs
       WHERE ${where.join(" AND ")}
       ORDER BY id DESC
       LIMIT 1000`,
      params,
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
  buildActivityVisibility,
  adminActivityRoutes
};
