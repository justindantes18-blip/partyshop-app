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
  parseBookingJsonValue
} = require("../../utils/booking/booking-json");

const {
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  DEBUG
} = require("../../utils/shared/logger");

function createServiceDeleteRoutes({
  servicesSetup,
  cateringSetup
}) {
  const router = express.Router();

  
router.delete("/services/:id", requireBackOffice, async (req, res) => {
  try {
        await servicesSetup.ready;
        await cateringSetup.ready;

        if (servicesSetup.error) {
        throw servicesSetup.error;
        }

        if (cateringSetup.error) {
        throw cateringSetup.error;
        }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid service id." });
    }
    const actor = getBackOfficeActor(req);
    const result = await withDbTransaction(async connection => {
      const rows = await transactionQuery(connection, "SELECT service_name, image FROM services WHERE id = ? FOR UPDATE", [id]);
      if (!rows.length) throw Object.assign(new Error("Service not found."), { statusCode: 404 });

      const packageUsageRows = await transactionQuery(connection, `
        SELECT
          (SELECT COUNT(*) FROM package_services WHERE service_id = ?) AS package_services,
          (SELECT COUNT(*) FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?) AS package_dishes,
          (SELECT COUNT(*) FROM package_service_serving_styles WHERE service_id = ?) AS package_styles,
          (SELECT COUNT(*) FROM package_service_coverage_types WHERE service_id = ?) AS package_coverage,
          (SELECT COUNT(*) FROM package_service_deliverables WHERE service_id = ?) AS package_deliverables
      `, [id, id, id, id, id]);
      const packageUsage = Object.values(packageUsageRows[0] || {}).reduce((total, value) => total + Number(value || 0), 0);
      if (packageUsage > 0) {
        throw Object.assign(new Error("This service is included in a package. Remove it from the package first."), { statusCode: 409 });
      }

      const bookingRows = await transactionQuery(connection, "SELECT id, customer_selections FROM bookings WHERE customer_selections IS NOT NULL AND customer_selections <> ''");
      const hasBookingReference = bookingRows.some(booking => {
        const selections = parseBookingJsonValue(booking.customer_selections, {});
        return Array.isArray(selections?.structured_services) && selections.structured_services.some(service => Number(service?.service_id) === id);
      });
      if (hasBookingReference) {
        throw Object.assign(new Error("This service has existing records. Set it to Inactive instead."), { statusCode: 409 });
      }
      const transactionBookingRows = await transactionQuery(connection, `
        SELECT b.customer_selections
        FROM transactions t
        INNER JOIN bookings b ON b.id = t.booking_id
        WHERE b.customer_selections IS NOT NULL AND b.customer_selections <> ''
      `);
      const hasHistoricalTransactionReference = transactionBookingRows.some(booking => {
        const selections = parseBookingJsonValue(booking.customer_selections, {});
        return Array.isArray(selections?.structured_services) && selections.structured_services.some(service => Number(service?.service_id) === id);
      });
      if (hasHistoricalTransactionReference) {
        throw Object.assign(new Error("This service has existing records. Set it to Inactive instead."), { statusCode: 409 });
      }

      const dishRows = await transactionQuery(connection, "SELECT image FROM service_dishes WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_serving_styles WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_coverage_types WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_deliverables WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_dishes WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_dish_category_rules WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_serving_styles WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_coverage_types WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_deliverables WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_options WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_option_groups WHERE service_id = ?", [id]);
      const deleteResult = await transactionQuery(connection, "DELETE FROM services WHERE id = ?", [id]);
      if (!deleteResult.affectedRows) throw Object.assign(new Error("Service not found."), { statusCode: 404 });

      return {
        serviceName: rows[0].service_name || "Unknown Service",
        imagePaths: [rows[0].image, ...dishRows.map(dish => dish.image)].filter(Boolean)
      };
    });

    result.imagePaths.forEach(safeDeleteUploadFile);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "delete",
      module: "service",
      target_id: id,
      target_name: result.serviceName,
      details: "Deleted service \"" + result.serviceName + "\""
    });
    return res.json({ message: "Service deleted successfully." });
  } catch (error) {
    if (error.code === "SCHEMA_NOT_READY") {
      return res.status(503).json({
        message: "Services are temporarily unavailable."
      });
    }
    if (DEBUG) {
      console.error("DELETE service failed:", {
        serviceId: req.params.id,
        code: error.code,
        sqlMessage: error.sqlMessage,
        message: error.message
      });
    } else {
      console.error("DELETE service failed.");
    }
    const statusCode = Number(error.statusCode) || 500;
    return res.status(statusCode).json({
      message: statusCode < 500 ? error.message : "Unable to delete the service."
    });
  }
});

  return router;
}

module.exports = {
  createServiceDeleteRoutes
};