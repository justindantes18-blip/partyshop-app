const express = require("express");

const {
  loadOptionalSessionUser
} = require("../../middleware/auth");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  dbQuery
} = require("../../database/query");

const {
  attachServiceChildren,
  filterPublicServiceChildren
} = require("../../services/services/service-catalog-enrichment");

const {
  attachServiceEventTypes,
  serviceSupportsEvent
} = require("../../services/services/service-event-compatibility");

const {
  DEBUG
} = require("../../utils/shared/logger");

const {
  attachServiceSchedulingConfiguration
} = require("../../services/services/service-scheduling-configuration");

function createServiceCatalogRoutes({
  servicesSetup,
  cateringSetup,
  schedulingSetup
}) {
  const router = express.Router();

  router.get(
    "/services",
    loadOptionalSessionUser,
    async (req, res) => {
      const hasBackOfficeAccess =
        BACKOFFICE_ROLES.has(
          req.authUser?.role
        );

      try {
        await servicesSetup.ready;
        await cateringSetup.ready;
        if (hasBackOfficeAccess) {
          await schedulingSetup.ready;
        }

        if (servicesSetup.error) {
          throw servicesSetup.error;
        }

        if (cateringSetup.error) {
          throw cateringSetup.error;
        }

        if (hasBackOfficeAccess && schedulingSetup.error) {
          throw schedulingSetup.error;
        }
      } catch (setupErr) {
        return res.status(503).json({
          message:
            "Services are temporarily unavailable."
        });
      }

      try {
        const rows = await dbQuery(
          `SELECT *
           FROM services
           ORDER BY id DESC`
        );

        const servicesWithEvents = await attachServiceEventTypes(rows || [], dbQuery);
        const services = await attachServiceChildren(servicesWithEvents);

        if (hasBackOfficeAccess) {
          return res.json(
            await attachServiceSchedulingConfiguration(services, dbQuery)
          );
        }

        const requestedEventType = String(req.query.event_type || "").trim();
        return res.json(
          services
            .filter(
              service =>
                String(
                  service.status || ""
                ).toLowerCase() ===
                "active" &&
                (!requestedEventType || serviceSupportsEvent(service, requestedEventType))
            )
            .map(
              filterPublicServiceChildren
            )
        );
      } catch (err) {
        if (DEBUG) {
          console.error(
            "GET /api/services failed:",
            err
          );
        }

        res.status(500).json({
          message:
            "Unable to load services right now. Please try again."
        });
      }
    }
  );

  return router;
}

module.exports = {
  createServiceCatalogRoutes
};
