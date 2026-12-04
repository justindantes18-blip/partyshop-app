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

  // Recovery reads are customer scoped and never create records or contact the
  // provider. The creation/reconciliation services remain authoritative.
  router.get("/api/checkout-attempts/:key/status", requireCustomer, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(String(req.params.key || ""))) {
      return res.status(400).json({ message: "Invalid checkout reference." });
    }
    try {
      const rows = await dbQuery(`SELECT
          ca.id AS attempt_id,
          ca.attempt_key,
          ca.checkout_mode,
          ca.request_hash,
          ca.status,
          ca.booking_id,
          ca.sales_order_id,
          ca.checkout_group_id,
          ca.paymongo_checkout_id,
          ca.checkout_url,
          ca.trusted_totals_json,
          b.booking_code,
          b.status AS booking_status,
          b.payment_status AS booking_payment_status,
          b.payment_option AS booking_payment_option,
          b.subtotal AS booking_subtotal_db,
          b.downpayment_required AS booking_downpayment_db,
          b.required_payment AS booking_required_payment_db,
          b.balance AS booking_balance_db,
          b.amount_paid AS booking_paid,
          b.package_id AS booking_package_id,
          b.event_type,
          b.guest_count,
          b.rental_return_method,
          b.venue,
          DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
          DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
          TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
          TIME_FORMAT(b.event_end_time, '%H:%i') AS event_end_time,
          b.selected_variants,
          b.selected_addons,
          b.selected_catering_dishes,
          b.service_options,
          b.customer_selections,
          (SELECT GROUP_CONCAT(CONCAT(bi.inventory_id, ':', bi.qty) ORDER BY bi.inventory_id ASC, bi.qty ASC SEPARATOR ',')
             FROM booking_items bi WHERE bi.booking_id = b.id) AS booking_items_sig,
          so.order_code,
          so.status AS sales_order_status,
          so.payment_status AS sales_payment_status,
          so.fulfillment_method,
          so.delivery_address,
          DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
          TIME_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
          so.total_amount AS sales_total_db,
          so.amount_paid AS sales_paid,
          (SELECT GROUP_CONCAT(CONCAT(si.inventory_id, ':', COALESCE(si.variant_id, 0), ':', si.qty)
             ORDER BY si.inventory_id ASC, COALESCE(si.variant_id, 0) ASC, si.qty ASC SEPARATOR ',')
             FROM sales_order_items si WHERE si.order_id = so.id) AS sales_items_sig,
          cg.checkout_code,
          cg.status AS group_status,
          cg.payment_status AS group_payment_status,
          cg.payment_option AS group_payment_option,
          cg.booking_subtotal AS group_booking_subtotal,
          cg.sales_subtotal AS group_sales_subtotal,
          cg.payment_required_now AS group_payment_required_now,
          cg.remaining_booking_balance AS group_remaining_booking_balance
        FROM checkout_attempts ca
        LEFT JOIN bookings b ON b.id = ca.booking_id AND b.customer_id = ca.customer_id
        LEFT JOIN sales_orders so ON so.id = ca.sales_order_id AND so.customer_id = ca.customer_id
        LEFT JOIN checkout_groups cg ON cg.id = ca.checkout_group_id AND cg.customer_id = ca.customer_id
        WHERE ca.customer_id = ? AND ca.attempt_key = ? LIMIT 1`,
      [Number(req.authUser.id), req.params.key]);
      const row = rows[0];
      if (!row) return res.status(404).json({ message: "Checkout not found." });
      const paid = row.status === "paid" || Number(row.booking_paid || 0) > 0 || Number(row.sales_paid || 0) > 0;
      let totals = {};
      try { totals = typeof row.trusted_totals_json === "string" ? JSON.parse(row.trusted_totals_json) : row.trusted_totals_json || {}; } catch {}

      const parseMaybeJson = (value, fallback = null) => {
        if (value == null || value === "") return fallback;
        if (typeof value === "object") return value;
        try { return JSON.parse(value); } catch { return fallback; }
      };
      const pickNumber = (...candidates) => {
        for (const candidate of candidates) {
          if (candidate !== null && candidate !== undefined && candidate !== "" && Number.isFinite(Number(candidate))) {
            return Math.round(Number(candidate) * 100) / 100;
          }
        }
        return 0;
      };

      const hasGroup = Number(row.checkout_group_id || 0) > 0;
      const hasBooking = Number(row.booking_id || 0) > 0;
      const hasSalesOrder = Number(row.sales_order_id || 0) > 0;

      const bookingSubtotal = pickNumber(
        hasGroup ? row.group_booking_subtotal : null,
        hasBooking ? row.booking_subtotal_db : null,
        totals.booking_subtotal
      );
      const salesSubtotal = pickNumber(
        hasGroup ? row.group_sales_subtotal : null,
        hasSalesOrder ? row.sales_total_db : null,
        totals.sales_subtotal
      );
      const hasSubtotalBreakdown = (
        row.group_booking_subtotal != null ||
        row.group_sales_subtotal != null ||
        row.booking_subtotal_db != null ||
        row.sales_total_db != null ||
        totals.booking_subtotal != null ||
        totals.sales_subtotal != null
      );
      const computedCombinedTotal = Math.round((bookingSubtotal + salesSubtotal) * 100) / 100;
      const totalAmount = hasGroup
        ? pickNumber(hasSubtotalBreakdown ? computedCombinedTotal : null, totals.total_amount, totals.payment_required_now)
        : hasBooking && !hasSalesOrder
          ? pickNumber(row.booking_subtotal_db, totals.total_amount, totals.booking_subtotal, totals.payment_required_now)
          : hasSalesOrder && !hasBooking
            ? pickNumber(row.sales_total_db, totals.total_amount, totals.sales_subtotal, totals.payment_required_now)
            : pickNumber(hasSubtotalBreakdown ? computedCombinedTotal : null, totals.total_amount, totals.payment_required_now);

      const paymentRequiredNow = pickNumber(
        hasGroup ? row.group_payment_required_now : null,
        totals.payment_required_now,
        hasBooking ? row.booking_required_payment_db : null,
        hasBooking ? row.booking_downpayment_db : null,
        hasSalesOrder && !hasBooking ? row.sales_total_db : null
      );
      const remainingBalance = pickNumber(
        hasGroup ? row.group_remaining_booking_balance : null,
        totals.remaining_booking_balance,
        hasBooking ? row.booking_balance_db : null,
        Math.max(0, totalAmount - paymentRequiredNow)
      );

      const checkoutMode = String(
        row.checkout_mode ||
        (hasGroup ? "combined" : hasBooking ? "booking" : hasSalesOrder ? "sale" : "")
      ).trim().toLowerCase() || null;

      const paymentOption = String(
        row.group_payment_option ||
        row.booking_payment_option ||
        (checkoutMode === "sale" ? "full" : "")
      ).trim().toLowerCase() || null;

      const referenceParts = [
        row.checkout_code,
        row.booking_code,
        row.order_code
      ].filter(Boolean);
      const referenceCode = referenceParts.length
        ? [...new Set(referenceParts)].join(" / ")
        : (hasBooking ? `Booking #${row.booking_id}` : hasSalesOrder ? `Order #${row.sales_order_id}` : null);

      const normalizedStatus = String(row.status || "").trim().toLowerCase();
      const paymentStatus = paid
        ? "paid"
        : String(
            row.group_payment_status ||
            row.booking_payment_status ||
            row.sales_payment_status ||
            row.status ||
            ""
          ).trim().toLowerCase() || null;

      return res.json({
        attempt_id: row.attempt_id ? Number(row.attempt_id) : null,
        attempt_key: row.attempt_key || req.params.key,
        checkout_mode: checkoutMode,
        request_hash: row.request_hash || null,
        status: row.status,
        payment_status: paymentStatus,
        payment_option: paymentOption,
        already_paid: paid,
        booking_id: row.booking_id,
        booking_code: row.booking_code || null,
        sales_order_id: row.sales_order_id,
        order_code: row.order_code || null,
        checkout_group_id: row.checkout_group_id,
        checkout_code: row.checkout_code || null,
        reference_code: referenceCode,
        trusted_totals: totals,
        authoritative_totals: {
          booking_subtotal: bookingSubtotal,
          sales_subtotal: salesSubtotal,
          total_amount: totalAmount,
          payment_required_now: paymentRequiredNow,
          remaining_balance: remainingBalance
        },
        event_schedule: hasBooking
          ? {
              event_date: row.event_date || null,
              event_end_date: row.event_end_date || row.event_date || null,
              event_start_time: row.event_start_time || null,
              event_end_time: row.event_end_time || null,
              event_type: row.event_type || null,
              rental_return_method: row.rental_return_method || null,
              venue: row.venue || null
            }
          : null,
        fulfillment: hasSalesOrder
          ? {
              fulfillment_method: row.fulfillment_method || null,
              pickup_date: row.pickup_date || null,
              pickup_time: row.pickup_time || null,
              delivery_address: row.delivery_address || null
            }
          : null,
        authoritative_manifest: {
          package_id: row.booking_package_id ? Number(row.booking_package_id) : null,
          guest_count: row.guest_count != null ? Number(row.guest_count) : null,
          booking_items_sig: row.booking_items_sig || "",
          sales_items_sig: row.sales_items_sig || "",
          selected_variants: parseMaybeJson(row.selected_variants, null),
          selected_addons: parseMaybeJson(row.selected_addons, null),
          selected_catering_dishes: parseMaybeJson(row.selected_catering_dishes, null),
          service_options: parseMaybeJson(row.service_options, null),
          customer_selections: parseMaybeJson(row.customer_selections, null)
        },
        has_active_session: Boolean(!paid && normalizedStatus === "awaiting_payment" && (row.paymongo_checkout_id || row.checkout_url)),
        can_replace: !paid && !["provider_manual_review", "processing"].includes(normalizedStatus),
        checkout_url: !paid && row.status === "awaiting_payment" ? row.checkout_url : null
      });
    } catch (error) {
      logServerError("read customer checkout recovery", error);
      return res.status(503).json({ message: "Unable to verify this checkout. Please try again." });
    }
  });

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
