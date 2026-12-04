const express = require("express");

const {
  validateSalesOrderPickupSchedule
} = require("../../utils/shared/date-time");

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

const {
  classifyPayMongoCreationFailure,
  expirePayMongoCheckoutSession
} = require("../../services/checkout/paymongo-checkout");

const {
  assertSalesOrderAcceptsPayment
} = require("../../services/sales/sales-order-payment-eligibility");

const {
  handleBookingUpload,
  bookingRequestUploadPaths,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  parseCustomizationRequests,
  stageCustomizationRequestDraftsInTransaction
} = require("../../services/custom-requests/customization-request-activation");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  PROVIDER_MANUAL_REVIEW_STATUS,
  preparePayMongoCreationAttempt,
  markPayMongoCreationAmbiguous,
  recoverAmbiguousPayMongoCheckoutAttempt,
  manualReviewError
} = require("../../services/checkout/paymongo-creation-recovery");

function createSalesOrderCheckoutRoutes({
  requireCustomer,

  checkoutGroupStorageReady,
  checkoutAttemptStorageReady,
  getCheckoutGroupStorageError,

  isAiCheckoutDraftRequest,
  deriveTrustedAiCheckoutPayload,

  normalizeDateOnly,
  normalizeTimeOnly,

  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  claimCheckoutAttempt,
  checkoutAttemptResponse,

  updateCheckoutAttempt,
  markCheckoutAttemptFailed,
  readCheckoutAttemptForUpdate,

  withDbTransaction,
  transactionQuery,
  dbQuery,

  validateTrustedSalesItems,
  createSalesOrderInTransaction,

  createPayMongoCheckoutSession,
  parseCheckoutAttemptJson,

  checkoutAttemptHttpError,
  logServerError
}) {
  const router = express.Router();

  router.post(
    "/sales-orders",
    requireCustomer,
    handleBookingUpload,
    async (req, res) => {
      let checkoutAttempt = null;
      const uploadedPaths = bookingRequestUploadPaths(req);
      const cleanupUnusedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);
      let uploadsClaimed = false;
      res.once("finish", () => {
        if (!uploadsClaimed) cleanupUnusedUploads();
      });

      try {
        await Promise.all([
          checkoutGroupStorageReady,
          checkoutAttemptStorageReady
        ]);

        const checkoutGroupStorageError =
          getCheckoutGroupStorageError();

        if (checkoutGroupStorageError) {
          throw checkoutGroupStorageError;
        }

        const customerId =
          Number(req.authUser.id);

        const aiCheckout =
          isAiCheckoutDraftRequest(req.body)
            ? await deriveTrustedAiCheckoutPayload(
                req,
                req.body
              )
            : null;

        if (aiCheckout) {
          throw Object.assign(
            new Error(
              "Custom Packages must use the unified checkout."
            ),
            {
              statusCode: 409,
              code:
                "CUSTOM_PACKAGE_UNIFIED_CHECKOUT_REQUIRED"
            }
          );
        }

        const submittedOrderItems = typeof req.body?.order_items === "string"
          ? JSON.parse(req.body.order_items || "[]")
          : req.body?.order_items;
        const submittedCustomizationRequests = parseCustomizationRequests(req.body?.customization_requests);
        const uploadedReferences = (req.files?.host_reference_images || []).map(file => ({
          path: `/uploads/${file.filename}`,
          name: file.originalname
        }));

        const fulfillmentMethod =
          String(
            req.body?.fulfillment_method ||
            ""
          );

        const fulfillmentDate =
          normalizeDateOnly(
            req.body?.pickup_date ||
            req.body?.fulfillment_date
          );

        const fulfillmentTime =
          normalizeTimeOnly(
            req.body?.pickup_time ||
            req.body?.fulfillment_time
          );

        const contactPhone = normalizeOptionalPhone(req.body?.contact_phone);

        if (
          !customerId ||
          !["pickup", "delivery"].includes(
            fulfillmentMethod
          ) ||
          !fulfillmentDate ||
          !fulfillmentTime ||
          !contactPhone
        ) {
          throw Object.assign(
            new Error(
              "Complete the required Shop order details."
            ),
            {
              statusCode: 400
            }
          );
        }

        const deliveryAddress =
          fulfillmentMethod === "delivery"
            ? String(
                req.body?.delivery_address ||
                ""
              ).trim()
            : "";

        if (
          fulfillmentMethod === "delivery" &&
          !deliveryAddress
        ) {
          throw Object.assign(
            new Error(
              "Enter the delivery address."
            ),
            {
              statusCode: 400
            }
          );
        }

        const agreedTerms =
          [true, 1, "1", "true"].includes(
            req.body?.agreed_terms
          );

        if (!agreedTerms) {
          throw Object.assign(
            new Error(
              "You must accept the order, fulfillment, and payment terms."
            ),
            {
              statusCode: 400
            }
          );
        }

        const attemptKey =
          normalizeCheckoutAttemptKey(
            req.body?.checkout_attempt_key
          );

        const requestHash =
          buildCheckoutRequestHash({
            customerId,
            checkoutMode: "sale",
            payload: req.body
          });

        const claim =
          await claimCheckoutAttempt({
            customerId,
            attemptKey,
            checkoutMode: "sale",
            requestHash,
            acknowledged: true
          });

        checkoutAttempt =
          claim.attempt;

        if (
          !claim.isNew &&
          checkoutAttempt.sales_order_id
        ) {
          const existingOrderRows = await dbQuery(
            `SELECT status
             FROM sales_orders
             WHERE id = ? AND customer_id = ?
             LIMIT 1`,
            [Number(checkoutAttempt.sales_order_id), customerId]
          );
          if (!existingOrderRows.length) {
            throw Object.assign(new Error("Sales Order not found."), { statusCode: 404 });
          }
          assertSalesOrderAcceptsPayment(existingOrderRows[0].status);

          const response =
            checkoutAttemptResponse(
              checkoutAttempt
            );

          const reusedStatus =
            String(
              checkoutAttempt.status
            ) === "paid"
              ? "paid"
              : checkoutAttempt.checkout_url
                ? "awaiting_payment"
                : "prepared";

          await updateCheckoutAttempt(
            checkoutAttempt.id,
            {
              status: reusedStatus
            }
          );

          return res.json({
            success: true,
            already_prepared: true,
            already_paid:
              reusedStatus === "paid",
            completed:
              reusedStatus === "paid",
            order_id:
              response.sales_order_id,
            ...response
          });
        }

        if (
          !claim.isNew &&
          ["awaiting_payment", "paid"].includes(
            String(
              checkoutAttempt.status
            )
          )
        ) {
          return res.json({
            success: true,
            already_prepared: true,
            already_paid:
              String(
                checkoutAttempt.status
              ) === "paid",
            ...checkoutAttemptResponse(
              checkoutAttempt
            )
          });
        }

        const result =
          await withDbTransaction(
            async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
              const lockedAttempt =
                await readCheckoutAttemptForUpdate(
                  connection,
                  customerId,
                  attemptKey
                );

              if (
                !lockedAttempt ||
                Number(lockedAttempt.id) !==
                  Number(
                    checkoutAttempt.id
                  )
              ) {
                throw new Error(
                  "Checkout attempt is unavailable."
                );
              }

              if (
                lockedAttempt.sales_order_id
              ) {
                const existingOrderRows = await transactionQuery(
                  connection,
                  `SELECT status
                   FROM sales_orders
                   WHERE id = ? AND customer_id = ?
                   LIMIT 1
                   FOR UPDATE`,
                  [Number(lockedAttempt.sales_order_id), customerId]
                );
                if (!existingOrderRows.length) {
                  throw Object.assign(new Error("Sales Order not found."), { statusCode: 404 });
                }
                assertSalesOrderAcceptsPayment(existingOrderRows[0].status);

                return {
                  existing: true,
                  response:
                    checkoutAttemptResponse(
                      lockedAttempt
                    )
                };
              }

              if (fulfillmentMethod === "pickup") {
                const pickupError = validateSalesOrderPickupSchedule(
                  fulfillmentDate,
                  fulfillmentTime,
                  fulfillmentMethod
                );
                if (pickupError) {
                  throw Object.assign(new Error(pickupError), { statusCode: 400 });
                }
              }

              const customers =
                await transactionQuery(
                  connection,
                  "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1 FOR UPDATE",
                  [customerId]
                );

              if (!customers.length) {
                throw Object.assign(
                  new Error(
                    "Invalid customer account."
                  ),
                  {
                    statusCode: 400
                  }
                );
              }

              const trustedSales =
                await validateTrustedSalesItems(
                  submittedOrderItems,
                  connection,
                  true
                );

              if (
                trustedSales.subtotal <= 0
              ) {
                throw Object.assign(
                  new Error(
                    "The Shop Items total is invalid."
                  ),
                  {
                    statusCode: 400
                  }
                );
              }

              const order =
                await createSalesOrderInTransaction(
                  connection,
                  {
                    customer:
                      customers[0],

                    sale: {
                      fulfillment_method:
                        fulfillmentMethod,

                      fulfillment_date:
                        fulfillmentDate,

                      fulfillment_time:
                        fulfillmentTime,

                      contact_phone:
                        contactPhone,

                      delivery_address:
                        deliveryAddress,

                      notes:
                        String(
                          req.body?.notes ||
                          ""
                        ).trim()
                    },

                    trustedSales
                  }
                );

              const stagedCustomizationDrafts = await stageCustomizationRequestDraftsInTransaction(connection, {
                customerId,
                salesOrderId: order.orderId,
                requests: submittedCustomizationRequests,
                uploadedReferences,
                allowTrustedReferencePaths: Boolean(req.aiTrustedReferences)
              });
              if (uploadedReferences.length !== stagedCustomizationDrafts.filter(draft => draft.referenceImage).length) {
                throw Object.assign(new Error("One or more customization uploads are not attached to an order item."), { statusCode: 400 });
              }
              const trustedTotals = {
                booking_subtotal: 0,
                booking_payment_required: 0,
                sales_subtotal:
                  trustedSales.subtotal,
                sales_payment_required:
                  trustedSales.subtotal,
                payment_required_now:
                  trustedSales.subtotal,
                remaining_booking_balance: 0
              };

              const response = {
                success: true,
                order_id: order.orderId,
                sales_order_id:
                  order.orderId,
                order_code:
                  order.orderCode,
                total_amount:
                  trustedSales.subtotal,
                trusted_totals:
                  trustedTotals
              };

              await updateCheckoutAttempt(
                lockedAttempt.id,
                {
                  status: "prepared",
                  sales_order_id:
                    order.orderId,
                  trusted_totals_json:
                    JSON.stringify(
                      trustedTotals
                    ),
                  response_json:
                    JSON.stringify(
                      response
                    )
                },
                connection
              );

              return {
                ...order,
                total:
                  trustedSales.subtotal,
                trustedTotals,
                customizationUploadsClaimed: uploadedReferences.length > 0
              };
            }
          );

        uploadsClaimed = result.customizationUploadsClaimed === true;

        if (result.existing) {
          return res.json({
            success: true,
            already_prepared: true,
            ...result.response
          });
        }

        return res.json({
          success: true,
          order_id: result.orderId,
          sales_order_id:
            result.orderId,
          order_code:
            result.orderCode,
          total_amount:
            result.total,
          trusted_totals:
            result.trustedTotals
        });
      } catch (error) {
        await markCheckoutAttemptFailed(
          checkoutAttempt?.id,
          error
        );

        return checkoutAttemptHttpError(
          res,
          error
        );
      }
    }
  );

  router.post(
    "/paymongo/sales-checkout",
    requireCustomer,
    async (req, res) => {
      let attempt = null;
      let paymongoCreated = null;
      let paymongoRequestStarted = false;

      try {
        const salesOrderId =
          Number(
            req.body?.sales_order_id ||
            req.body?.order_id ||
            0
          );

        const customerId =
          Number(req.authUser.id);

        if (!salesOrderId) {
          return res.status(400).json({
            message:
              "order_id is required."
          });
        }

        const attemptKey =
          normalizeCheckoutAttemptKey(
            req.body?.checkout_attempt_key
          );

        const rows =
          await dbQuery(
            `SELECT
               id,
               order_code,
               customer_id,
               customer_name,
               total_amount,
               payment_status,
               status
             FROM sales_orders
             WHERE id = ?
               AND customer_id = ?
             LIMIT 1`,
            [
              salesOrderId,
              customerId
            ]
          );

        if (!rows.length) {
          return res.status(404).json({
            message:
              "Sales Order not found."
          });
        }

        const order = rows[0];
        assertSalesOrderAcceptsPayment(order.status);

        attempt =
          await withDbTransaction(
            async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
              const lockedOrderRows = await transactionQuery(
                connection,
                `SELECT status
                 FROM sales_orders
                 WHERE id = ? AND customer_id = ?
                 LIMIT 1
                 FOR UPDATE`,
                [salesOrderId, customerId]
              );
              if (!lockedOrderRows.length) {
                throw Object.assign(new Error("Sales Order not found."), { statusCode: 404 });
              }
              assertSalesOrderAcceptsPayment(lockedOrderRows[0].status);

              const locked =
                await readCheckoutAttemptForUpdate(
                  connection,
                  customerId,
                  attemptKey
                );

              if (
                !locked ||
                Number(
                  locked.sales_order_id ||
                  0
                ) !== salesOrderId ||
                String(
                  locked.checkout_mode
                ) !== "sale"
              ) {
                throw Object.assign(
                  new Error(
                    "Checkout attempt does not match this Sales Order."
                  ),
                  {
                    statusCode: 409,
                    code:
                      "CHECKOUT_ATTEMPT_MISMATCH"
                  }
                );
              }

              if (
                ["paid", "awaiting_payment"].includes(
                  String(
                    locked.status
                  )
                ) &&
                (
                  String(
                    locked.status
                  ) === "paid" ||
                  locked.checkout_url
                )
              ) {
                return locked;
              }

              if (
                String(
                  locked.status
                ) === "processing"
              ) {
                throw Object.assign(
                  new Error(
                    "This checkout is already being processed. Please wait a moment."
                  ),
                  {
                    statusCode: 409,
                    code:
                      "CHECKOUT_PROCESSING"
                  }
                );
              }

              if (String(locked.status) === PROVIDER_MANUAL_REVIEW_STATUS) {
                throw manualReviewError();
              }

              if (String(locked.status) !== PROVIDER_AMBIGUOUS_STATUS) {
                await transactionQuery(
                  connection,
                  "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?",
                  [locked.id]
                );
              }

              return {
                ...locked,
                status: String(locked.status) === PROVIDER_AMBIGUOUS_STATUS
                  ? PROVIDER_AMBIGUOUS_STATUS
                  : "processing"
              };
            }
          );

        if (String(attempt.status) === PROVIDER_AMBIGUOUS_STATUS) {
          const recovery = await recoverAmbiguousPayMongoCheckoutAttempt(attempt.id);
          if (recovery.outcome === "recovered") return res.json(recovery.response);
          if (recovery.outcome === "manual_review") throw manualReviewError();
          throw Object.assign(
            new Error("PayMongo is still reconciling this order checkout. Please try again shortly."),
            { statusCode: 503, code: "PAYMONGO_PROVIDER_AMBIGUOUS" }
          );
        }

        if (
          String(attempt.status) ===
            "paid" ||
          String(
            order.payment_status ||
            ""
          ).toLowerCase() === "paid"
        ) {
          return res.json({
            already_paid: true,
            completed: true,
            ...checkoutAttemptResponse(
              attempt
            )
          });
        }

        if (
          String(attempt.status) ===
            "awaiting_payment" &&
          attempt.checkout_url
        ) {
          return res.json(
            checkoutAttemptResponse(
              attempt
            )
          );
        }

        const orderItems =
          await dbQuery(
            "SELECT inventory_id, variant_id, qty FROM sales_order_items WHERE order_id = ?",
            [order.id]
          );

        const trustedSales =
          await validateTrustedSalesItems(
            orderItems
          );

        if (
          Math.abs(
            Number(
              trustedSales.subtotal
            ) -
            Number(
              order.total_amount || 0
            )
          ) > 0.001
        ) {
          throw Object.assign(
            new Error(
              "Shop Item pricing changed. Please review your order."
            ),
            {
              statusCode: 409,
              code:
                "CHECKOUT_TOTAL_CHANGED"
            }
          );
        }

        const trustedTotals =
          parseCheckoutAttemptJson(
            attempt.trusted_totals_json,
            {
              booking_subtotal: 0,
              booking_payment_required: 0,
              sales_subtotal: Number(order.total_amount || 0),
              sales_payment_required: Number(order.total_amount || 0),
              payment_required_now: Number(order.total_amount || 0),
              remaining_booking_balance: 0
            }
          );
        const providerCreation = await preparePayMongoCreationAttempt({
          attempt,
          purpose: `sales_order:${order.id}:${Math.round(Number(order.total_amount || 0) * 100)}`,
          request: {
            lineItems: [
              {
                currency: "PHP",
                amount:
                  Math.round(
                    Number(
                      order.total_amount ||
                      0
                    ) * 100
                  ),
                name:
                  `Shop Items Payment - ${order.order_code}`,
                quantity: 1
              }
            ],

            description:
              `Shop Items payment for ${order.customer_name}`,

            successUrl:
              `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&sales_order_id=${order.id}`,

            cancelUrl:
              `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&sales_order_id=${order.id}`,

            metadata: {
              payment_for:
                "sales_order",
              sales_order_id:
                String(order.id),
              order_code:
                order.order_code,
              checkout_attempt_key:
                attempt.attempt_key
            }
          },
          target: {
            kind: "sales_order",
            sales_order_id: order.id
          },
          responseTemplate: {
            sales_order_id: order.id,
            order_code: order.order_code,
            trusted_totals: trustedTotals
          },
          updateAttempt: updateCheckoutAttempt
        });
        paymongoRequestStarted = true;
        paymongoCreated = await createPayMongoCheckoutSession({
          ...providerCreation.request,
          idempotencyKey: providerCreation.idempotencyKey
        });

        const response = {
          sales_order_id:
            order.id,
          order_code:
            order.order_code,
          checkout_url:
            paymongoCreated.checkoutUrl,
          checkout_id:
            paymongoCreated.checkoutId,
          trusted_totals:
            trustedTotals
        };

        await withDbTransaction(
          async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
            const lockedOrderRows = await transactionQuery(
              connection,
              `SELECT status
               FROM sales_orders
               WHERE id = ? AND customer_id = ?
               LIMIT 1
               FOR UPDATE`,
              [order.id, customerId]
            );
            if (!lockedOrderRows.length) {
              throw Object.assign(new Error("Sales Order not found."), { statusCode: 404 });
            }
            assertSalesOrderAcceptsPayment(lockedOrderRows[0].status);

            await transactionQuery(
              connection,
              "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?",
              [
                paymongoCreated.checkoutId,
                order.id,
                customerId
              ]
            );

            await updateCheckoutAttempt(
              attempt.id,
              {
                status:
                  "awaiting_payment",
                paymongo_checkout_id:
                  paymongoCreated.checkoutId,
                checkout_url:
                  paymongoCreated.checkoutUrl,
                trusted_totals_json:
                  JSON.stringify(
                    trustedTotals
                  ),
                response_json:
                  JSON.stringify(
                    response
                  )
              },
              connection
            );
          }
        );

        return res.json(response);
      } catch (error) {
        if (
          attempt &&
          !paymongoCreated
        ) {
          const creationFailure = classifyPayMongoCreationFailure(error, {
            requestStarted: paymongoRequestStarted,
            sessionCreated: false
          });
          if (error?.code !== "PAYMONGO_PROVIDER_MANUAL_REVIEW") {
            if (creationFailure === "ambiguous") {
              await markPayMongoCreationAmbiguous(
                attempt.id,
                error,
                updateCheckoutAttempt
              );
            } else {
              await markCheckoutAttemptFailed(
                attempt.id,
                error
              );
            }
          }
        }

        if (paymongoCreated) {
          const recoveryTotals =
            parseCheckoutAttemptJson(
              attempt
                ?.trusted_totals_json,
              {}
            );

          const recoveryResponse = {
            sales_order_id:
              Number(
                req.body
                  ?.sales_order_id ||
                req.body
                  ?.order_id ||
                0
              ),

            checkout_url:
              paymongoCreated.checkoutUrl,

            checkout_id:
              paymongoCreated.checkoutId,

            trusted_totals:
              recoveryTotals
          };

          const recovered = await withDbTransaction(async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
            const lockedOrderRows = await transactionQuery(
              connection,
              `SELECT status
               FROM sales_orders
               WHERE id = ? AND customer_id = ?
               LIMIT 1
               FOR UPDATE`,
              [recoveryResponse.sales_order_id, Number(req.authUser.id)]
            );
            if (!lockedOrderRows.length) {
              throw Object.assign(new Error("Sales Order not found."), { statusCode: 404 });
            }
            assertSalesOrderAcceptsPayment(lockedOrderRows[0].status);

            await transactionQuery(
              connection,
              "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?",
              [
                paymongoCreated.checkoutId,
                recoveryResponse.sales_order_id,
                Number(req.authUser.id)
              ]
            );

            await updateCheckoutAttempt(
              attempt?.id,
              {
                status: "awaiting_payment",
                paymongo_checkout_id: paymongoCreated.checkoutId,
                checkout_url: paymongoCreated.checkoutUrl,
                response_json: JSON.stringify(recoveryResponse),
                last_error: String(error.message || error).slice(0, 2000)
              },
              connection
            );
            return true;
          }).catch(() => false);

          if (!recovered) {
            await expirePayMongoCheckoutSession(paymongoCreated.checkoutId)
              .catch(expirationError =>
                logServerError(
                  "unable to confirm expiration of unpersisted Sales Order PayMongo checkout",
                  expirationError
                )
              );
          }

          logServerError(
            recovered
              ? "initial Sales Order PayMongo persistence recovered"
              : "Sales Order PayMongo checkout created but persistence remains unresolved",
            error
          );
        } else {
          logServerError(
            "create sales PayMongo checkout",
            error
          );
        }

        return checkoutAttemptHttpError(
          res,
          error
        );
      }
    }
  );

  return router;
}

module.exports = {
  createSalesOrderCheckoutRoutes
};
