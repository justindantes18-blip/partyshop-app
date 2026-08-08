const express = require("express");

const {
  requireBackOffice,
  getBackOfficeActor
} = require("../../middleware/auth");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  DEBUG
} = require("../../utils/shared/logger");

function createPackageDeleteRoutes({
  packageSetup,
  cateringSetup
}) {
  const router = express.Router();

  router.delete(
    "/packages/:id",
    requireBackOffice,
    async (req, res) => {
      const { id } = req.params;
      const actor = getBackOfficeActor(req);

      try {
        await packageSetup.ready;
        await cateringSetup.ready;

        if (packageSetup.error) {
          throw packageSetup.error;
        }

        if (cateringSetup.error) {
          throw cateringSetup.error;
        }

        const result = await withDbTransaction(
          async connection => {
            const rows = await transactionQuery(
              connection,
              "SELECT name, image FROM packages WHERE id = ? FOR UPDATE",
              [id]
            );

            if (!rows.length) {
              throw Object.assign(
                new Error("Package not found"),
                { statusCode: 404 }
              );
            }

            const packageName =
              rows[0].name ||
              "Unknown Package";

            const usageRows = await transactionQuery(
              connection,
              "SELECT COUNT(*) AS total FROM bookings WHERE package_id = ? OR LOWER(TRIM(package_name)) = LOWER(TRIM(?)) OR LOWER(TRIM(SUBSTRING_INDEX(package_name, ' x', 1))) = LOWER(TRIM(?))",
              [
                id,
                packageName,
                packageName
              ]
            );

            if (
              Number(
                usageRows[0]?.total || 0
              ) > 0
            ) {
              throw Object.assign(
                new Error(
                  "This package cannot be deleted because it is already used in bookings."
                ),
                { statusCode: 409 }
              );
            }

            const imageRows = await transactionQuery(
              connection,
              "SELECT COALESCE(NULLIF(image_path, ''), image_url) AS image_path FROM package_images WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_service_serving_styles WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_service_coverage_types WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_service_deliverables WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_items WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_services WHERE package_id = ?",
              [id]
            );

            await transactionQuery(
              connection,
              "DELETE FROM package_images WHERE package_id = ?",
              [id]
            );

            const deleteResult =
              await transactionQuery(
                connection,
                "DELETE FROM packages WHERE id = ?",
                [id]
              );

            if (!deleteResult.affectedRows) {
              throw Object.assign(
                new Error("Package not found"),
                { statusCode: 404 }
              );
            }

            return {
              packageName,
              imagePaths: [
                rows[0].image,
                ...imageRows.map(
                  row => row.image_path
                )
              ].filter(Boolean)
            };
          }
        );

        result.imagePaths.forEach(
          safeDeleteUploadFile
        );

        logAdminActivity({
          admin_id: actor.id,
          admin_name: actor.name,
          action_type: "delete",
          module: "package",
          target_id: id,
          target_name: result.packageName,
          details:
            "Deleted package \"" +
            result.packageName +
            "\""
        });

        return res.json({
          message:
            "Package deleted successfully."
        });
      } catch (error) {
        if (
          error.code ===
          "SCHEMA_NOT_READY"
        ) {
          return res.status(503).json({
            message:
              "Package configuration is temporarily unavailable."
          });
        }

        if (DEBUG) {
          console.error(
            "Package deletion failed:",
            {
              code: error?.code,
              message: error?.message
            }
          );
        }

        const statusCode =
          Number(error.statusCode) ||
          500;

        return res
          .status(statusCode)
          .json({
            message:
              statusCode < 500
                ? error.message
                : "Unable to delete the package."
          });
      }
    }
  );

  return router;
}

module.exports = {
  createPackageDeleteRoutes
};