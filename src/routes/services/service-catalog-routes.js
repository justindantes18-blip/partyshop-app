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
  DEBUG
} = require("../../utils/shared/logger");

function createServiceCatalogRoutes({
  servicesSetup,
  cateringSetup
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

        if (servicesSetup.error) {
          throw servicesSetup.error;
        }

        if (cateringSetup.error) {
          throw cateringSetup.error;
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

        const services =
          await attachServiceChildren(
            rows || []
          );

        if (hasBackOfficeAccess) {
          return res.json(services);
        }

        return res.json(
          services
            .filter(
              service =>
                String(
                  service.status || ""
                ).toLowerCase() ===
                "active"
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