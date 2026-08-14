const express = require("express");

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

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
    async (req, res) => {
      let checkoutAttempt = null;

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

        const submittedOrderItems =
          req.body?.order_items;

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
            requestHash
          });

        checkoutAttempt =
          claim.attempt;

        if (
          !claim.isNew &&
          checkoutAttempt.sales_order_id
        ) {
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
                return {
                  existing: true,
                  response:
                    checkoutAttemptResponse(
                      lockedAttempt
                    )
                };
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
                trustedTotals
              };
            }
          );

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

        attempt =
          await withDbTransaction(
            async connection => {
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

              await transactionQuery(
                connection,
                "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?",
                [locked.id]
              );

              return {
                ...locked,
                status: "processing"
              };
            }
          );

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

        paymongoCreated =
          await createPayMongoCheckoutSession({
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
          });

        const trustedTotals =
          parseCheckoutAttemptJson(
            attempt.trusted_totals_json,
            {
              booking_subtotal: 0,
              booking_payment_required: 0,
              sales_subtotal:
                Number(
                  order.total_amount ||
                  0
                ),
              sales_payment_required:
                Number(
                  order.total_amount ||
                  0
                ),
              payment_required_now:
                Number(
                  order.total_amount ||
                  0
                ),
              remaining_booking_balance:
                0
            }
          );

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
          await markCheckoutAttemptFailed(
            attempt.id,
            error
          );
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

          await dbQuery(
            "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?",
            [
              paymongoCreated.checkoutId,
              recoveryResponse
                .sales_order_id,
              Number(
                req.authUser.id
              )
            ]
          ).catch(() => {});

          await updateCheckoutAttempt(
            attempt?.id,
            {
              status:
                "awaiting_payment",
              paymongo_checkout_id:
                paymongoCreated.checkoutId,
              checkout_url:
                paymongoCreated.checkoutUrl,
              response_json:
                JSON.stringify(
                  recoveryResponse
                ),
              last_error:
                String(
                  error.message ||
                  error
                ).slice(
                  0,
                  2000
                )
            }
          ).catch(() => {});

          logServerError(
            "persist sales PayMongo checkout",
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
