const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  getTrustedCustomPackageIdentity
} = require("../../services/booking/customer-booking-display");

function createCombinedCheckoutStatusRoutes({
  checkoutGroupStorageReady,
  getCheckoutGroupStorageError
}) {
  const router = express.Router();

  router.get(
    "/api/combined-checkout/:id/status",
    requireCustomer,
    async (req, res) => {
      try {
        await checkoutGroupStorageReady;

        const checkoutGroupStorageError =
          getCheckoutGroupStorageError();

        if (checkoutGroupStorageError) {
          throw checkoutGroupStorageError;
        }

        const checkoutGroupId =
          Number(req.params.id || 0);

        const customerId =
          Number(req.authUser.id);

        if (
          !Number.isInteger(
            checkoutGroupId
          ) ||
          checkoutGroupId <= 0
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid checkout reference."
            });
        }

        const rows = await dbQuery(
          `SELECT cg.id, cg.checkout_code, cg.booking_id, cg.sales_order_id,
                  cg.booking_subtotal, cg.sales_subtotal, cg.booking_payment_required,
                  cg.sales_payment_required, cg.payment_required_now,
                  cg.remaining_booking_balance, cg.payment_status, cg.status,
                  b.booking_code, b.customer_selections, so.order_code,
                  (SELECT COALESCE(SUM(
                    CASE
                      WHEN t.booking_id = cg.booking_id
                        THEN COALESCE(t.amount, t.amount_paid, 0)
                      WHEN t.sales_order_id = cg.sales_order_id
                        THEN COALESCE(t.amount_paid, t.amount, 0)
                      ELSE 0
                    END
                  ), 0)
                   FROM transactions t
                   WHERE t.paymongo_payment_id = cg.paymongo_payment_id
                     AND (t.booking_id = cg.booking_id OR t.sales_order_id = cg.sales_order_id)) AS latest_payment_amount
           FROM checkout_groups AS cg
           LEFT JOIN bookings AS b ON b.id = cg.booking_id
           LEFT JOIN sales_orders AS so ON so.id = cg.sales_order_id
           WHERE cg.id = ? AND cg.customer_id = ?
           LIMIT 1`,
          [
            checkoutGroupId,
            customerId
          ]
        );

        if (!rows.length) {
          return res
            .status(404)
            .json({
              message:
                "Checkout not found."
            });
        }

        const checkout = rows[0];

        const customPackageIdentity =
          getTrustedCustomPackageIdentity(checkout);

        return res.json({
          checkout_group_id:
            checkout.id,

          checkout_code:
            checkout.checkout_code,

          is_custom_package:
          Boolean(customPackageIdentity),

          booking_origin:
          customPackageIdentity
            ? "custom_package_builder"
            : null,

         display_title:
          customPackageIdentity
            ? "Custom Package"
            : null,

          booking_id:
            checkout.booking_id,

          booking_code:
            checkout.booking_code,

          sales_order_id:
            checkout.sales_order_id,

          order_code:
            checkout.order_code,

          payment_status:
            checkout.payment_status,

          status:
            checkout.status,

          paid:
            String(
              checkout.payment_status ||
              ""
            ).toLowerCase() ===
            "paid",

          payment_received:
            ["partial", "paid"].includes(
              String(checkout.status || "").toLowerCase()
            ),

          trusted_totals: {
            booking_subtotal:
              Number(
                checkout
                  .booking_subtotal ||
                0
              ),

            sales_subtotal:
              Number(
                checkout
                  .sales_subtotal ||
                0
              ),

            booking_payment_required:
              Number(
                checkout
                  .booking_payment_required ||
                0
              ),

            sales_payment_required:
              Number(
                checkout
                  .sales_payment_required ||
                0
              ),

            payment_required_now:
              Number(
                checkout.latest_payment_amount ||
                checkout.payment_required_now ||
                0
              ),

            remaining_booking_balance:
              Number(
                checkout
                  .remaining_booking_balance ||
                0
              )
          }
        });
      } catch (error) {
        logServerError(
          "load combined checkout status",
          error
        );

        return res
          .status(500)
          .json({
            message:
              "Unable to verify checkout right now."
          });
      }
    }
  );

  return router;
}

module.exports = {
  createCombinedCheckoutStatusRoutes
};
