const express = require("express");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");
const {
  dbQuery,
  transactionQuery
} = require("../../database/query");
const {
  withDbTransaction
} = require("../../database/transaction");
const {
  logAdminActivity
} = require("../../services/admin/admin-activity");
const {
  queueBookingConflictInvalidationAfterCommit
} = require("../../services/realtime/booking-conflict-realtime");
const {
  BUSINESS_SERVICE_TEAM_CODES,
  canManageServiceScheduling,
  loadServiceTeams,
  validateAvailableTeamCount,
  validationError
} = require("../../services/services/service-scheduling-configuration");

function serviceTeamErrorResponse(error, res) {
  const statusCode = Number(error?.statusCode) || 500;
  return res.status(statusCode).json({
    message: statusCode < 500
      ? error.message
      : "Unable to save the Service Team configuration."
  });
}

function createServiceTeamRoutes({
  schedulingSetup,
  authorize = requireBackOffice,
  runTransaction = withDbTransaction,
  queryTransaction = transactionQuery,
  queueConflictInvalidation = queueBookingConflictInvalidationAfterCommit,
  writeAdminActivity = logAdminActivity
}) {
  const router = express.Router();

  async function requireSchedulingSchema(_req, res, next) {
    try {
      await schedulingSetup.ready;
      if (schedulingSetup.error) throw schedulingSetup.error;
      next();
    } catch {
      res.status(503).json({
        message: "Service Team configuration is temporarily unavailable. Please try again."
      });
    }
  }

  router.use("/service-teams", authorize, requireSchedulingSchema);

  router.get("/service-teams", async (_req, res) => {
    try {
      res.json(await loadServiceTeams(dbQuery));
    } catch (error) {
      serviceTeamErrorResponse(error, res);
    }
  });

  router.put("/service-teams/:id", async (req, res) => {
    if (!canManageServiceScheduling(req.authUser)) {
      return res.status(403).json({
        message: "Only an Owner or Admin can change Service Team configuration."
      });
    }

    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw validationError("A valid Service Team ID is required.");
      }
      const availableTeamCount = validateAvailableTeamCount(
        req.body?.available_team_count
      );

      const result = await runTransaction(async connection => {
        const rows = await queryTransaction(
          connection,
          `SELECT id, team_code, team_name, available_team_count, is_active
           FROM service_teams
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [id]
        );
        const current = rows[0];
        if (!current) {
          throw validationError("Service Team not found.", 404);
        }
        if (!BUSINESS_SERVICE_TEAM_CODES.includes(String(current.team_code || "").toUpperCase())) {
          throw validationError("Only a business-defined Service Team may be configured.");
        }

        const changed =
          Number(current.available_team_count) !== availableTeamCount;

        if (changed) {
          await queryTransaction(
            connection,
            `UPDATE service_teams
             SET available_team_count = ?
             WHERE id = ?`,
            [availableTeamCount, id]
          );
        }

        const updated = await queryTransaction(
          connection,
          `SELECT id, team_code, team_name, available_team_count,
                  is_active, created_at, updated_at
           FROM service_teams
           WHERE id = ?
           LIMIT 1`,
          [id]
        );
        if (changed) queueConflictInvalidation(connection);
        return { team: updated[0], changed };
      });
      const team = result.team;

      const actor = getBackOfficeActor(req);
      writeAdminActivity({
        admin_id: actor.id,
        admin_name: actor.name,
        action_type: "edit",
        module: "service_team",
        target_id: team.id,
        target_name: team.team_name,
        details: `Updated ${team.team_name} available team count to ${team.available_team_count}`
      });

      return res.json({
        message: "Service Team configuration saved successfully.",
        team
      });
    } catch (error) {
      return serviceTeamErrorResponse(error, res);
    }
  });

  return router;
}

module.exports = {
  createServiceTeamRoutes,
  serviceTeamErrorResponse
};
