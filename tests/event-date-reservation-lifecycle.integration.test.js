require("dotenv").config({ quiet: true });
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const db = require("../db");

const {
  dbQuery,
  transactionQuery
} = require("../src/database/query");

const {
  withDbTransaction
} = require("../src/database/transaction");

const {
  reserveBookingEventDatesInTransaction
} = require(
  "../src/services/booking/event-date-reservations"
);

const {
  finalizeBookingPayment
} = require("../src/services/booking/booking-payments");

const {
  finalizeSalesOrderPaymentInTransaction,
  finalizeSalesOrderPayment
} = require("../src/services/sales/sales-order-payments");

const {
  createCombinedCheckoutPaymentFinalizer
} = require(
  "../src/services/checkout/combined-checkout-payments"
);

const {
  createCheckoutAttemptService
} = require("../src/services/checkout/checkout-attempts");

const {
  createPreparedBookingCheckoutRevalidator
} = require(
  "../src/services/checkout/prepared-booking-checkout"
);

const {
  createStructuredServiceSelectionValidator
} = require(
  "../src/services/services/structured-service-selection-validation"
);

const {
  createTrustedServiceAddonValidator
} = require(
  "../src/services/services/trusted-service-addons"
);

const {
  createTrustedBookingGuestCountResolver
} = require(
  "../src/services/booking/booking-guest-count"
);

const {
  buildTrustedBookingInventoryItems
} = require(
  "../src/services/booking/trusted-booking-inventory"
);

const {
  calculateTrustedNonHostBookingAmount
} = require(
  "../src/services/booking/booking-inventory-subtotal"
);

const {
  validateTrustedSalesItems
} = require("../src/services/sales/trusted-sales-items");

const {
  validateBookingAvailabilityInTransaction
} = require(
  "../src/services/booking/booking-availability"
);

const {
  parseBookingJsonValue
} = require("../src/utils/booking/booking-json");

const {
  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  checkoutAttemptResponse
} = require("../src/utils/checkout/checkout-attempt");

const {
  checkoutAttemptHttpError
} = require("../src/utils/checkout/checkout-http-error");

const {
  checkoutReviewRequired,
  checkoutTotalChanged
} = require("../src/utils/checkout/checkout-errors");

const {
  calculateTrustedCheckoutPayment
} = require("../src/utils/checkout/checkout-payment");

const {
  normalizeBookingPaymentPlan
} = require("../src/utils/booking/booking-payment-plan");

const {
  validateSubmittedBookingSelectionIdentity
} = require("../src/utils/booking/booking-selection-identity");

const {
  normalizeDateOnly,
  normalizeTimeOnly,
  validateEventStartDateTime
} = require("../src/utils/shared/date-time");

const {
  normalizeServiceCategory,
  isCateringCategory
} = require("../src/utils/shared/service-category");

const {
  createCheckoutCode
} = require("../src/utils/checkout/checkout-code");

const {
  logServerError
} = require("../src/utils/shared/logger");

const {
  createCustomPackageBookingIdentity,
  withCustomPackageBookingIdentity
} = require("../src/services/booking/customer-booking-display");

const {
  createBookingCancellationRoutes
} = require("../src/routes/booking/booking-cancellation-routes");

const {
  bookingStatusRoutes
} = require("../src/routes/booking/booking-status-routes");

const {
  createCombinedCheckoutPrepareRoutes
} = require("../src/routes/checkout/combined-checkout-prepare-routes");

const {
  createPayMongoWebhookRoutes
} = require("../src/routes/checkout/paymongo-webhook-routes");

const paymongoCheckoutModule = require(
  "../src/services/checkout/paymongo-checkout"
);

const TEST_PREFIX = `P2I2T-${process.pid}`;
const TEST_ROW_PATTERN = "P2I2T-%";
const TEST_EMAIL_SUFFIX = "@p2i2.lifecycle.invalid";
const TEST_DATE_PREFIX = "2099-10";
let fixtureSequence = 0;

let paymongoBehavior = async () => ({
  checkoutId: `${TEST_PREFIX}-checkout-default`,
  checkoutUrl: "https://checkout.test/default"
});

const paymongoMethodMock = test.mock.method(
  paymongoCheckoutModule,
  "createPayMongoCheckoutSession",
  options => paymongoBehavior(options)
);

/*
 * The booking checkout route captures its PayMongo dependency at require time.
 * Install the external-boundary stub first, then load the real route factory.
 */
delete require.cache[
  require.resolve(
    "../src/routes/booking/booking-paymongo-checkout-routes"
  )
];

const {
  createBookingPayMongoCheckoutRoutes
} = require(
  "../src/routes/booking/booking-paymongo-checkout-routes"
);

const checkoutAttemptService = createCheckoutAttemptService({
  checkoutAttemptStorageReady: Promise.resolve(),
  getCheckoutAttemptStorageError: () => null
});

const structuredValidator =
  createStructuredServiceSelectionValidator({
    dbQuery
  }).validateStructuredServiceSelections;

const trustedServiceAddonValidator =
  createTrustedServiceAddonValidator({
    validateStructuredServiceSelections:
      structuredValidator,
    normalizeServiceCategory
  });

const revalidatePreparedBookingCheckout =
  createPreparedBookingCheckoutRevalidator({
    parseBookingJsonValue,
    validateStructuredServiceSelections:
      structuredValidator,
    validateTrustedServiceAddons:
      trustedServiceAddonValidator
  });

const resolveTrustedBookingGuestCount =
  createTrustedBookingGuestCountResolver({
    isCateringCategory
  });

const cancellationHandlerRouter =
  createBookingCancellationRoutes({
    createNotification: async () => {},
    restoreBookingSaleProducts: async () => {}
  });

const originalWebhookSecret =
  process.env.PAYMONGO_WEBHOOK_SECRET;

if (!process.env.PAYMONGO_WEBHOOK_SECRET) {
  process.env.PAYMONGO_WEBHOOK_SECRET =
    `${TEST_PREFIX}-webhook-secret`;
}

function nextFixtureLabel(label) {
  fixtureSequence += 1;
  return `${TEST_PREFIX}-${label}-${fixtureSequence}`;
}

function routerHandler(router, method, path) {
  const layer = router.stack.find(
    candidate =>
      candidate.route?.path === path &&
      candidate.route?.methods?.[method]
  );

  assert.ok(layer, `${method.toUpperCase()} ${path} route must exist`);
  return layer.route.stack.at(-1).handle;
}

async function invokeHandler(handler, request) {
  let finish;
  let fail;
  let timer;

  const completed = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });

  const response = {
    statusCode: 200,
    headers: {},

    status(code) {
      this.statusCode = code;
      return this;
    },

    set(name, value) {
      this.headers[String(name).toLowerCase()] = value;
      return this;
    },

    json(body) {
      clearTimeout(timer);
      finish({
        statusCode: this.statusCode,
        headers: this.headers,
        body
      });
      return this;
    }
  };

  timer = setTimeout(
    () => fail(new Error("Route handler did not send a response.")),
    5000
  );

  try {
    const returned = handler(request, response);
    if (returned && typeof returned.then === "function") {
      returned.catch(error => {
        clearTimeout(timer);
        fail(error);
      });
    }
  } catch (error) {
    clearTimeout(timer);
    fail(error);
  }

  return completed;
}

async function cleanupTestRows() {
  const bookingRows = await dbQuery(
    "SELECT id FROM bookings WHERE booking_code LIKE ?",
    [TEST_ROW_PATTERN]
  );
  const bookingIds = bookingRows.map(row => Number(row.id));

  const orderRows = await dbQuery(
    "SELECT id FROM sales_orders WHERE order_code LIKE ?",
    [TEST_ROW_PATTERN]
  );
  const orderIds = orderRows.map(row => Number(row.id));

  if (bookingIds.length) {
    await dbQuery(
      "DELETE FROM notifications WHERE type = 'booking' AND ref_id IN (?)",
      [bookingIds]
    );
    await dbQuery(
      "DELETE FROM inventory_movements WHERE source_type = 'booking' AND source_id IN (?)",
      [bookingIds]
    );
    await dbQuery(
      "DELETE FROM transactions WHERE booking_id IN (?)",
      [bookingIds]
    );
    await dbQuery(
      "DELETE FROM event_date_reservations WHERE booking_id IN (?)",
      [bookingIds]
    );
  }

  if (orderIds.length) {
    await dbQuery(
      "DELETE FROM notifications WHERE type IN ('sales', 'sales_order') AND ref_id IN (?)",
      [orderIds]
    );
    await dbQuery(
      "DELETE FROM inventory_movements WHERE source_type = 'sales_order' AND source_id IN (?)",
      [orderIds]
    );
    await dbQuery(
      "DELETE FROM transactions WHERE sales_order_id IN (?)",
      [orderIds]
    );
  }

  await dbQuery(
    "DELETE FROM paymongo_webhook_events WHERE event_key LIKE ? OR payment_id LIKE ? OR checkout_session_id LIKE ?",
    [
      "event:P2I2T-%",
      TEST_ROW_PATTERN,
      TEST_ROW_PATTERN
    ]
  );

  await dbQuery(
    "DELETE FROM checkout_attempts WHERE attempt_key LIKE ?",
    [TEST_ROW_PATTERN]
  );

  if (bookingIds.length) {
    await dbQuery("DELETE FROM booking_items WHERE booking_id IN (?)", [bookingIds]);
    await dbQuery("DELETE FROM bookings WHERE id IN (?)", [bookingIds]);
  }

  if (orderIds.length) {
    await dbQuery("DELETE FROM sales_order_items WHERE order_id IN (?)", [orderIds]);
    await dbQuery("DELETE FROM sales_orders WHERE id IN (?)", [orderIds]);
  }

  await dbQuery(
    "DELETE FROM checkout_groups WHERE checkout_code LIKE ?",
    [TEST_ROW_PATTERN]
  );

  await dbQuery(
    "DELETE FROM inventory_movements WHERE notes LIKE ?",
    ["%P2I2T-%"]
  );

  await dbQuery(
    "DELETE FROM inventory WHERE item_name LIKE ?",
    [TEST_ROW_PATTERN]
  );

  await dbQuery(
    "DELETE FROM users WHERE email LIKE ?",
    [`P2I2T-%${TEST_EMAIL_SUFFIX}`]
  );
}

async function createCustomer() {
  const label = nextFixtureLabel("customer");
  const result = await dbQuery(
    `INSERT INTO users
     (full_name, email, password, role, status)
     VALUES (?, ?, ?, 'customer', 'active')`,
    [
      label,
      `${label}${TEST_EMAIL_SUFFIX}`,
      "integration-test-password-not-used"
    ]
  );

  return {
    id: Number(result.insertId),
    full_name: label
  };
}

async function createInventoryItem({
  itemType,
  price,
  quantity = 100
}) {
  const label = nextFixtureLabel(itemType);
  const result = await dbQuery(
    `INSERT INTO inventory
     (item_name, category, quantity, base_quantity, price, item_type, status, is_visible)
     VALUES (?, 'Lifecycle Test', ?, ?, ?, ?, 'active', 0)`,
    [label, quantity, quantity, price, itemType]
  );

  return {
    id: Number(result.insertId),
    item_name: label,
    item_type: itemType,
    price,
    quantity
  };
}

async function insertBooking({
  customer,
  rentalItem,
  eventDate,
  eventEndDate = eventDate,
  checkoutGroupId = null,
  customPackage = false
}) {
  const bookingCode = nextFixtureLabel("booking");
  const subtotal = Number(rentalItem.price);
  const downpayment = Number((subtotal * 0.5).toFixed(2));

  const customerSelections = customPackage
    ? withCustomPackageBookingIdentity(
        { structured_services: [] },
        createCustomPackageBookingIdentity({
          packageName: "Lifecycle Custom Package",
          trustedCheckout: {
            eventType: "Birthday",
            eventDate,
            guestCount: 20,
            configuredTotal: subtotal,
            salesItems: []
          }
        })
      )
    : { structured_services: [] };

  const result = await dbQuery(
    `INSERT INTO bookings
     (
       booking_code, customer_id, customer_name, event_type,
       event_date, event_end_date, event_start_time, guest_count,
       package_name, subtotal, downpayment_required, amount_paid,
       paid_amount, required_payment, balance, amount,
       payment_option, payment_status, status, stock_deducted,
       agreed_partial_payment, agreed_terms, customer_selections,
       selected_addons, selected_variants, selected_catering_dishes,
       reference_images, service_options, checkout_group_id
     )
     VALUES
     (
       ?, ?, ?, 'Birthday', ?, ?, '18:00:00', 20,
       ?, ?, ?, 0, 0, ?, ?, ?,
       '50_percent', 'unpaid', 'awaiting_payment', 0,
       1, 1, ?, '[]', '{}', '[]', '[]', '{}', ?
     )`,
    [
      bookingCode,
      customer.id,
      customer.full_name,
      eventDate,
      eventEndDate,
      customPackage ? "Custom Package" : rentalItem.item_name,
      subtotal,
      downpayment,
      downpayment,
      subtotal,
      subtotal,
      JSON.stringify(customerSelections),
      checkoutGroupId
    ]
  );

  const bookingId = Number(result.insertId);

  await dbQuery(
    `INSERT INTO booking_items
     (booking_id, inventory_id, qty, item_name)
     VALUES (?, ?, 1, ?)`,
    [bookingId, rentalItem.id, rentalItem.item_name]
  );

  return {
    id: bookingId,
    booking_code: bookingCode,
    customer_id: customer.id,
    subtotal,
    downpayment_required: downpayment,
    event_date: eventDate,
    event_end_date: eventEndDate
  };
}

async function insertCheckoutAttempt({
  customerId,
  bookingId = null,
  salesOrderId = null,
  checkoutGroupId = null,
  checkoutMode = "booking",
  requestHash = "a".repeat(64),
  status = "prepared"
}) {
  const attemptKey = nextFixtureLabel("attempt");
  const result = await dbQuery(
    `INSERT INTO checkout_attempts
     (
       attempt_key, customer_id, checkout_mode, request_hash,
       status, booking_id, sales_order_id, checkout_group_id
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      attemptKey,
      customerId,
      checkoutMode,
      requestHash,
      status,
      bookingId,
      salesOrderId,
      checkoutGroupId
    ]
  );

  return {
    id: Number(result.insertId),
    attempt_key: attemptKey
  };
}

async function prepareNormalBooking(
  eventDate,
  {
    eventEndDate = eventDate,
    rentalItem: suppliedRentalItem = null,
    customPackage = false
  } = {}
) {
  const customer = await createCustomer();
  const rentalItem = suppliedRentalItem ||
    await createInventoryItem({
      itemType: "for_rent",
      price: 1000
    });
  const booking = await insertBooking({
    customer,
    rentalItem,
    eventDate,
    eventEndDate,
    customPackage
  });
  const attempt = await insertCheckoutAttempt({
    customerId: customer.id,
    bookingId: booking.id
  });

  await withDbTransaction(connection =>
    reserveBookingEventDatesInTransaction(connection, {
      startDate: eventDate,
      endDate: eventEndDate,
      bookingId: booking.id,
      customerId: customer.id,
      checkoutAttemptId: attempt.id,
      reservationStatus: "prepared",
      holdExpiresAt: null
    })
  );

  return {
    customer,
    rentalItem,
    booking,
    attempt
  };
}

async function reservationRows(bookingId) {
  return dbQuery(
    `SELECT
       DATE_FORMAT(reserved_date, '%Y-%m-%d') AS reserved_date,
       reservation_status,
       hold_expires_at,
       checkout_attempt_id,
       checkout_group_id
     FROM event_date_reservations
     WHERE booking_id = ?
     ORDER BY reserved_date`,
    [bookingId]
  );
}

function bookingCheckoutHandler({
  failFirstTransactionalPersistence = false
} = {}) {
  let persistenceFailureInjected = false;

  const updateCheckoutAttempt = async (
    attemptId,
    fields,
    connection
  ) => {
    if (
      failFirstTransactionalPersistence &&
      connection &&
      !persistenceFailureInjected
    ) {
      persistenceFailureInjected = true;
      throw new Error(
        "Injected local checkout persistence failure"
      );
    }

    return checkoutAttemptService.updateCheckoutAttempt(
      attemptId,
      fields,
      connection
    );
  };

  const router = createBookingPayMongoCheckoutRoutes({
    readCheckoutAttemptForUpdate:
      checkoutAttemptService.readCheckoutAttemptForUpdate,
    updateCheckoutAttempt,
    markCheckoutAttemptFailed:
      checkoutAttemptService.markCheckoutAttemptFailed,
    revalidatePreparedBookingCheckout
  });

  return routerHandler(
    router,
    "post",
    "/paymongo/checkout"
  );
}

async function startBookingCheckout(
  fixture,
  {
    paymentType = "downpayment",
    failFirstTransactionalPersistence = false
  } = {}
) {
  return invokeHandler(
    bookingCheckoutHandler({
      failFirstTransactionalPersistence
    }),
    {
      body: {
        booking_id: fixture.booking.id,
        payment_type: paymentType,
        checkout_attempt_key:
          fixture.attempt?.attempt_key
      },
      authUser: {
        id: fixture.customer.id
      }
    }
  );
}

function createWebhookHandler({
  salesFinalizer = async () => {
    throw new Error("Unexpected sales payment webhook");
  }
} = {}) {
  const router = createPayMongoWebhookRoutes({
    paymongoWebhookStorageReady: Promise.resolve(),
    getPaymongoWebhookStorageError: () => null,
    finalizeCombinedCheckoutPayment: async () => {
      throw new Error("Unexpected combined payment webhook");
    },
    finalizeSalesOrderPayment: salesFinalizer,
    finalizeBookingPayment
  });

  return routerHandler(router, "post", "/paymongo/webhook");
}

async function sendSalesWebhook({
  salesOrder,
  checkoutId,
  paymentId,
  eventId,
  paidAmount
}) {
  const body = {
    data: {
      id: eventId,
      attributes: {
        type: "checkout_session.payment.paid",
        data: {
          id: checkoutId,
          attributes: {
            payments: [
              {
                id: paymentId,
                attributes: {
                  amount: Math.round(paidAmount * 100),
                  metadata: {
                    payment_for: "sales_order",
                    sales_order_id: String(salesOrder.id)
                  }
                }
              }
            ]
          }
        }
      }
    }
  };

  const rawBody = Buffer.from(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac("sha256", process.env.PAYMONGO_WEBHOOK_SECRET)
    .update(Buffer.concat([
      Buffer.from(`${timestamp}.`, "utf8"),
      rawBody
    ]))
    .digest("hex");

  return invokeHandler(
    createWebhookHandler({
      salesFinalizer: finalizeSalesOrderPayment
    }),
    {
      body,
      rawBody,
      get(name) {
        return String(name).toLowerCase() === "paymongo-signature"
          ? `t=${timestamp},te=${signature}`
          : "";
      }
    }
  );
}

async function sendBookingWebhook({
  booking,
  checkoutId,
  paymentId,
  eventId,
  paidAmount,
  paymentType
}) {
  const body = {
    data: {
      id: eventId,
      attributes: {
        type: "checkout_session.payment.paid",
        data: {
          id: checkoutId,
          attributes: {
            payments: [
              {
                id: paymentId,
                attributes: {
                  amount: Math.round(paidAmount * 100),
                  metadata: {
                    payment_for: "booking",
                    booking_id: String(booking.id),
                    payment_type: paymentType
                  }
                }
              }
            ]
          }
        }
      }
    }
  };

  const rawBody = Buffer.from(JSON.stringify(body));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac(
      "sha256",
      process.env.PAYMONGO_WEBHOOK_SECRET
    )
    .update(Buffer.concat([
      Buffer.from(`${timestamp}.`, "utf8"),
      rawBody
    ]))
    .digest("hex");

  return invokeHandler(createWebhookHandler(), {
    body,
    rawBody,
    get(name) {
      return String(name).toLowerCase() ===
        "paymongo-signature"
        ? `t=${timestamp},te=${signature}`
        : "";
    }
  });
}

async function driveDownpayment(fixture, label) {
  const checkoutId = `${TEST_PREFIX}-${label}-checkout`;
  const paymentId = `${TEST_PREFIX}-${label}-payment`;

  paymongoBehavior = async () => ({
    checkoutId,
    checkoutUrl: `https://checkout.test/${label}`
  });

  const checkoutResponse = await startBookingCheckout(fixture);
  assert.equal(checkoutResponse.statusCode, 200);

  const webhookResponse = await sendBookingWebhook({
    booking: fixture.booking,
    checkoutId,
    paymentId,
    eventId: `${TEST_PREFIX}-${label}-event`,
    paidAmount: fixture.booking.downpayment_required,
    paymentType: "downpayment"
  });

  assert.equal(webhookResponse.statusCode, 200);

  return {
    checkoutId,
    paymentId
  };
}

async function prepareCancellationBooking(eventDate) {
  const fixture = await prepareNormalBooking(eventDate);

  await dbQuery(
    `UPDATE bookings
     SET status = 'confirmed', payment_status = 'partial',
         amount_paid = downpayment_required,
         paid_amount = downpayment_required,
         balance = subtotal - downpayment_required
     WHERE id = ?`,
    [fixture.booking.id]
  );

  await dbQuery(
    `UPDATE event_date_reservations
     SET reservation_status = 'booked', hold_expires_at = NULL
     WHERE booking_id = ?`,
    [fixture.booking.id]
  );

  return fixture;
}

async function requestCancellation(fixture) {
  const handler = routerHandler(
    cancellationHandlerRouter,
    "delete",
    "/bookings/:id"
  );

  return invokeHandler(handler, {
    params: { id: String(fixture.booking.id) },
    body: { reason: "Lifecycle integration test" },
    bookingAccess: { id: fixture.booking.id }
  });
}

async function reviewCancellation(fixture, action) {
  const handler = routerHandler(
    cancellationHandlerRouter,
    "post",
    `/bookings/:id/cancellation/${action}`
  );

  return invokeHandler(handler, {
    params: { id: String(fixture.booking.id) },
    body: {
      rejection_reason: "Lifecycle integration rejection"
    },
    authUser: {
      id: 1,
      full_name: "Lifecycle Test Staff",
      role: "admin"
    }
  });
}

async function insertSalesOrder({
  customer,
  saleItem,
  checkoutGroupId
}) {
  const orderCode = nextFixtureLabel("order");
  const result = await dbQuery(
    `INSERT INTO sales_orders
     (
       order_code, customer_id, customer_name, fulfillment_method,
       pickup_date, pickup_time, total_amount, amount_paid,
       payment_status, status, stock_deducted, checkout_group_id
     )
     VALUES (?, ?, ?, 'pickup', '2099-10-30', '10:00:00', ?, 0,
             'unpaid', 'awaiting_payment', 0, ?)`,
    [
      orderCode,
      customer.id,
      customer.full_name,
      saleItem.price,
      checkoutGroupId
    ]
  );

  const orderId = Number(result.insertId);

  await dbQuery(
    `INSERT INTO sales_order_items
     (order_id, inventory_id, item_name, qty, unit_price)
     VALUES (?, ?, ?, 1, ?)`,
    [orderId, saleItem.id, saleItem.item_name, saleItem.price]
  );

  return {
    id: orderId,
    order_code: orderCode,
    subtotal: Number(saleItem.price)
  };
}

async function prepareCombinedFixture({
  eventDate,
  eventEndDate,
  shopOnly = false
}) {
  const customer = await createCustomer();
  const saleItem = await createInventoryItem({
    itemType: "for_sale",
    price: 200
  });
  const rentalItem = shopOnly
    ? null
    : await createInventoryItem({
        itemType: "for_rent",
        price: 1000
      });

  const checkoutCode = nextFixtureLabel("group");
  const bookingSubtotal = shopOnly ? 0 : 1000;
  const bookingPaymentRequired = shopOnly ? 0 : 500;
  const salesSubtotal = 200;
  const paymentRequiredNow =
    bookingPaymentRequired + salesSubtotal;

  const groupResult = await dbQuery(
    `INSERT INTO checkout_groups
     (
       checkout_code, customer_id, booking_subtotal, sales_subtotal,
       booking_payment_required, sales_payment_required,
       payment_required_now, remaining_booking_balance,
       payment_option, payment_status, status
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', 'pending')`,
    [
      checkoutCode,
      customer.id,
      bookingSubtotal,
      salesSubtotal,
      bookingPaymentRequired,
      salesSubtotal,
      paymentRequiredNow,
      shopOnly ? 0 : 500,
      shopOnly ? "full" : "50_percent"
    ]
  );
  const groupId = Number(groupResult.insertId);

  const booking = shopOnly
    ? null
    : await insertBooking({
        customer,
        rentalItem,
        eventDate,
        eventEndDate,
        checkoutGroupId: groupId,
        customPackage: true
      });

  const salesOrder = await insertSalesOrder({
    customer,
    saleItem,
    checkoutGroupId: groupId
  });

  await dbQuery(
    `UPDATE checkout_groups
     SET booking_id = ?, sales_order_id = ?
     WHERE id = ?`,
    [booking?.id || null, salesOrder.id, groupId]
  );

  const payload = shopOnly
    ? {
        checkout_mode: "sale",
        checkout_attempt_key: nextFixtureLabel("attempt-key"),
        booking: {},
        sale_order: {
          order_items: [
            { inventory_id: saleItem.id, qty: 1 }
          ],
          fulfillment_method: "pickup",
          fulfillment_date: "2099-10-30",
          fulfillment_time: "10:00"
        },
        payment: {
          option: "full",
          agreed_payment: true,
          agreed_terms: true
        }
      }
    : {
        checkout_mode: "combined",
        checkout_attempt_key: nextFixtureLabel("attempt-key"),
        booking: {
          event_type: "Birthday",
          event_date: eventDate,
          event_end_date: eventEndDate,
          event_start_time: "18:00",
          venue_address: "Lifecycle test venue",
          guest_count: 20,
          booking_items: [
            {
              inventory_id: rentalItem.id,
              item_type: "for_rent",
              qty: 1
            }
          ],
          event_addons: [],
          structured_services: [],
          primary_service_ids: []
        },
        sale_order: {
          order_items: [
            { inventory_id: saleItem.id, qty: 1 }
          ],
          fulfillment_method: "pickup",
          fulfillment_date: "2099-10-30",
          fulfillment_time: "10:00"
        },
        payment: {
          option: "50_percent",
          agreed_payment: true,
          agreed_terms: true
        }
      };

  const requestHash = buildCheckoutRequestHash({
    customerId: customer.id,
    checkoutMode: payload.checkout_mode,
    payload
  });

  const attemptResult = await dbQuery(
    `INSERT INTO checkout_attempts
     (
       attempt_key, customer_id, checkout_mode, request_hash,
       status, booking_id, sales_order_id, checkout_group_id
     )
     VALUES (?, ?, ?, ?, 'failed', ?, ?, ?)`,
    [
      payload.checkout_attempt_key,
      customer.id,
      payload.checkout_mode,
      requestHash,
      booking?.id || null,
      salesOrder.id,
      groupId
    ]
  );

  const attempt = {
    id: Number(attemptResult.insertId),
    attempt_key: payload.checkout_attempt_key
  };

  if (booking) {
    await withDbTransaction(connection =>
      reserveBookingEventDatesInTransaction(connection, {
        startDate: eventDate,
        endDate: eventEndDate,
        bookingId: booking.id,
        customerId: customer.id,
        checkoutAttemptId: attempt.id,
        checkoutGroupId: groupId,
        reservationStatus: "prepared",
        holdExpiresAt: null
      })
    );
  }

  return {
    customer,
    rentalItem,
    saleItem,
    booking,
    salesOrder,
    group: {
      id: groupId,
      checkout_code: checkoutCode,
      payment_required_now: paymentRequiredNow
    },
    attempt,
    payload
  };
}

function combinedCheckoutHandler() {
  const router = createCombinedCheckoutPrepareRoutes({
    requireCustomer: (_req, _res, next) => next(),
    handleBookingUpload: (_req, _res, next) => next(),
    bookingRequestUploadPaths: () => [],
    safeDeleteUploadFile: () => {},
    checkoutGroupStorageReady: Promise.resolve(),
    bookingSelectionColumnsReady: Promise.resolve(),
    checkoutAttemptStorageReady: Promise.resolve(),
    getCheckoutGroupStorageError: () => null,
    getBookingSelectionColumnsError: () => null,
    parseBookingJsonValue,
    isAiCheckoutDraftRequest: () => false,
    deriveTrustedAiCheckoutPayload: async () => null,
    normalizeCheckoutAttemptKey,
    buildCheckoutRequestHash,
    claimCheckoutAttempt:
      checkoutAttemptService.claimCheckoutAttempt,
    checkoutAttemptResponse,
    validateSubmittedBookingSelectionIdentity,
    normalizeDateOnly,
    normalizeTimeOnly,
    validateEventStartDateTime,
    resolveTrustedBookingGuestCount,
    buildTrustedBookingInventoryItems,
    validateStructuredServiceSelections: structuredValidator,
    validateTrustedServiceAddons: trustedServiceAddonValidator,
    calculateTrustedNonHostBookingAmount,
    validateTrustedSalesItems,
    normalizeBookingPaymentPlan,
    calculateTrustedCheckoutPayment,
    dbQuery,
    transactionQuery,
    withDbTransaction,
    readCheckoutAttemptForUpdate:
      checkoutAttemptService.readCheckoutAttemptForUpdate,
    revalidatePreparedBookingCheckout,
    checkoutReviewRequired,
    checkoutTotalChanged,
    validateBookingAvailabilityInTransaction,
    createCheckoutCode,
    createBookingInTransaction: async () => {
      throw new Error("Unexpected new booking creation path");
    },
    createSalesOrderInTransaction: async () => {
      throw new Error("Unexpected new sales creation path");
    },
    updateCheckoutAttempt:
      checkoutAttemptService.updateCheckoutAttempt,
    markCheckoutAttemptFailed:
      checkoutAttemptService.markCheckoutAttemptFailed,
    createPayMongoCheckoutSession:
      options => paymongoBehavior(options),
    checkoutAttemptHttpError,
    logServerError
  });

  return routerHandler(
    router,
    "post",
    "/api/combined-checkout/prepare"
  );
}

async function startCombinedCheckout(fixture, label) {
  const checkoutId = `${TEST_PREFIX}-${label}-checkout`;
  paymongoBehavior = async () => ({
    checkoutId,
    checkoutUrl: `https://checkout.test/${label}`
  });

  const response = await invokeHandler(
    combinedCheckoutHandler(),
    {
      body: fixture.payload,
      authUser: { id: fixture.customer.id },
      files: {}
    }
  );

  return {
    response,
    checkoutId
  };
}

test.before(async () => {
  await cleanupTestRows();
});

test.afterEach(async () => {
  paymongoBehavior = async () => ({
    checkoutId: `${TEST_PREFIX}-checkout-default`,
    checkoutUrl: "https://checkout.test/default"
  });
  await cleanupTestRows();
});

test.after(async () => {
  paymongoMethodMock.mock.restore();

  if (originalWebhookSecret === undefined) {
    delete process.env.PAYMONGO_WEBHOOK_SECRET;
  } else {
    process.env.PAYMONGO_WEBHOOK_SECRET = originalWebhookSecret;
  }

  await new Promise((resolve, reject) => {
    db.end(error => error ? reject(error) : resolve());
  });
});

test("A1: newly prepared booking has an expiring prepared event-date reservation", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-01`);
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "prepared");
  assert.ok(rows[0].hold_expires_at);
});

test("A2: successful mocked booking checkout moves the reservation to awaiting_payment without expiry", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-02`);

  paymongoBehavior = async () => ({
    checkoutId: `${TEST_PREFIX}-a2-checkout`,
    checkoutUrl: "https://checkout.test/a2"
  });

  const response = await startBookingCheckout(fixture);
  assert.equal(response.statusCode, 200);

  const rows = await reservationRows(fixture.booking.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "awaiting_payment");
  assert.equal(rows[0].hold_expires_at, null);
});

test("A3: required 50% webhook payment confirms the booking and books the date", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-03`);
  await driveDownpayment(fixture, "a3");

  const bookingRows = await dbQuery(
    `SELECT status, payment_status, amount_paid, downpayment_required
     FROM bookings WHERE id = ?`,
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].status, "confirmed");
  assert.equal(bookingRows[0].payment_status, "partial");
  assert.ok(
    Number(bookingRows[0].amount_paid) >=
      Number(bookingRows[0].downpayment_required)
  );
  assert.equal(rows[0].reservation_status, "booked");
  assert.equal(rows[0].hold_expires_at, null);
});

test("A4: remaining-balance payment makes the booking paid while its booked date stays held", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-04`);
  await driveDownpayment(fixture, "a4-downpayment");

  const balanceCheckoutId = `${TEST_PREFIX}-a4-balance-checkout`;
  paymongoBehavior = async () => ({
    checkoutId: balanceCheckoutId,
    checkoutUrl: "https://checkout.test/a4-balance"
  });

  const checkoutResponse = await startBookingCheckout(fixture, {
    paymentType: "remaining_balance"
  });
  assert.equal(checkoutResponse.statusCode, 200);

  const webhookResponse = await sendBookingWebhook({
    booking: fixture.booking,
    checkoutId: balanceCheckoutId,
    paymentId: `${TEST_PREFIX}-a4-balance-payment`,
    eventId: `${TEST_PREFIX}-a4-balance-event`,
    paidAmount:
      fixture.booking.subtotal -
      fixture.booking.downpayment_required,
    paymentType: "remaining_balance"
  });
  assert.equal(webhookResponse.statusCode, 200);

  const bookingRows = await dbQuery(
    "SELECT status, payment_status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].payment_status, "paid");
  assert.ok(["confirmed", "completed"].includes(bookingRows[0].status));
  assert.equal(rows[0].reservation_status, "booked");
});

test("A5: replaying the same PayMongo webhook has no duplicate payment or reservation effect", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-05`);
  const checkoutId = `${TEST_PREFIX}-a5-checkout`;
  const paymentId = `${TEST_PREFIX}-a5-payment`;
  const eventId = `${TEST_PREFIX}-a5-event`;

  paymongoBehavior = async () => ({
    checkoutId,
    checkoutUrl: "https://checkout.test/a5"
  });
  assert.equal((await startBookingCheckout(fixture)).statusCode, 200);

  const webhook = () => sendBookingWebhook({
    booking: fixture.booking,
    checkoutId,
    paymentId,
    eventId,
    paidAmount: fixture.booking.downpayment_required,
    paymentType: "downpayment"
  });

  assert.equal((await webhook()).statusCode, 200);
  assert.equal((await webhook()).statusCode, 200);

  const bookingRows = await dbQuery(
    "SELECT amount_paid FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const transactionRows = await dbQuery(
    "SELECT id FROM transactions WHERE booking_id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(
    Number(bookingRows[0].amount_paid),
    fixture.booking.downpayment_required
  );
  assert.equal(transactionRows.length, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "booked");
});

test("A6: prepared rental revalidation excludes the Booking itself", async () => {
  const rentalItem = await createInventoryItem({
    itemType: "for_rent",
    price: 1000,
    quantity: 1
  });
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-27`, {
    rentalItem
  });

  await dbQuery(
    "UPDATE bookings SET status = 'confirmed' WHERE id = ?",
    [fixture.booking.id]
  );
  paymongoBehavior = async () => ({
    checkoutId: `${TEST_PREFIX}-self-exclusion-checkout`,
    checkoutUrl: "https://checkout.test/self-exclusion"
  });

  const response = await startBookingCheckout(fixture);
  assert.equal(response.statusCode, 200);
});

test("A7: a genuine rental conflict from another Booking blocks revalidation", async () => {
  const rentalItem = await createInventoryItem({
    itemType: "for_rent",
    price: 1000,
    quantity: 1
  });
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-28`, {
    rentalItem
  });
  const otherCustomer = await createCustomer();
  const otherBooking = await insertBooking({
    customer: otherCustomer,
    rentalItem,
    eventDate: `${TEST_DATE_PREFIX}-28`
  });
  await dbQuery(
    "UPDATE bookings SET status = 'confirmed' WHERE id = ?",
    [otherBooking.id]
  );

  const response = await startBookingCheckout(fixture);
  assert.equal(response.statusCode, 409);
  const rows = await reservationRows(fixture.booking.id);
  assert.equal(rows.length, 0);
});

test("A8: an overlapping range from another Booking blocks revalidation", async () => {
  const rentalItem = await createInventoryItem({
    itemType: "for_rent",
    price: 1000,
    quantity: 1
  });
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-29`, {
    eventEndDate: `${TEST_DATE_PREFIX}-30`,
    rentalItem
  });
  const otherCustomer = await createCustomer();
  const otherBooking = await insertBooking({
    customer: otherCustomer,
    rentalItem,
    eventDate: `${TEST_DATE_PREFIX}-28`,
    eventEndDate: `${TEST_DATE_PREFIX}-29`
  });
  await dbQuery(
    "UPDATE bookings SET status = 'confirmed' WHERE id = ?",
    [otherBooking.id]
  );

  const response = await startBookingCheckout(fixture);
  assert.equal(response.statusCode, 409);
});

test("B6: customer cancellation request alone does not release the event date", async () => {
  const fixture = await prepareCancellationBooking(`${TEST_DATE_PREFIX}-06`);
  const response = await requestCancellation(fixture);

  assert.equal(response.statusCode, 200);

  const bookingRows = await dbQuery(
    "SELECT status, cancellation_status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].status, "confirmed");
  assert.equal(bookingRows[0].cancellation_status, "pending");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "booked");
});

test("B7: cancellation rejection does not release the event date", async () => {
  const fixture = await prepareCancellationBooking(`${TEST_DATE_PREFIX}-07`);
  assert.equal((await requestCancellation(fixture)).statusCode, 200);

  const response = await reviewCancellation(fixture, "reject");
  assert.equal(response.statusCode, 200);

  const bookingRows = await dbQuery(
    "SELECT status, cancellation_status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].status, "confirmed");
  assert.equal(bookingRows[0].cancellation_status, "rejected");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "booked");
});

test("B8: approved cancellation uses the dedicated flow and removes all booking date rows", async () => {
  const fixture = await prepareCancellationBooking(`${TEST_DATE_PREFIX}-08`);
  assert.equal((await requestCancellation(fixture)).statusCode, 200);

  const response = await reviewCancellation(fixture, "approve");
  assert.equal(response.statusCode, 200);

  const bookingRows = await dbQuery(
    "SELECT status, cancellation_status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].status, "cancelled");
  assert.equal(bookingRows[0].cancellation_status, "approved");
  assert.equal(rows.length, 0);
});

test("B9: generic status update cannot cancel or reactivate a released cancelled booking", async () => {
  const fixture = await prepareCancellationBooking(`${TEST_DATE_PREFIX}-09`);
  const statusHandler = routerHandler(
    bookingStatusRoutes,
    "put",
    "/bookings/:id/status"
  );

  const genericCancel = await invokeHandler(statusHandler, {
    params: { id: String(fixture.booking.id) },
    body: { status: "cancelled" }
  });
  assert.equal(genericCancel.statusCode, 409);
  assert.equal((await reservationRows(fixture.booking.id)).length, 1);

  assert.equal((await requestCancellation(fixture)).statusCode, 200);
  assert.equal((await reviewCancellation(fixture, "approve")).statusCode, 200);

  const reactivate = await invokeHandler(statusHandler, {
    params: { id: String(fixture.booking.id) },
    body: { status: "confirmed" }
  });
  assert.equal(reactivate.statusCode, 409);

  const bookingRows = await dbQuery(
    "SELECT status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  assert.equal(bookingRows[0].status, "cancelled");
  assert.equal((await reservationRows(fixture.booking.id)).length, 0);
});

test("C10/C13: prepared multi-day combined Custom Package has one expiring row for every inclusive day", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-10`,
    eventEndDate: `${TEST_DATE_PREFIX}-12`
  });
  const rows = await reservationRows(fixture.booking.id);

  assert.deepEqual(
    rows.map(row => row.reserved_date),
    [
      `${TEST_DATE_PREFIX}-10`,
      `${TEST_DATE_PREFIX}-11`,
      `${TEST_DATE_PREFIX}-12`
    ]
  );
  assert.ok(rows.every(row => row.reservation_status === "prepared"));
  assert.ok(rows.every(row => row.hold_expires_at));
  assert.ok(
    rows.every(row =>
      Number(row.checkout_group_id) === fixture.group.id
    )
  );
});

test("C11: successful mocked combined checkout moves all booking dates to awaiting_payment without expiry", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-13`,
    eventEndDate: `${TEST_DATE_PREFIX}-15`
  });

  const { response } = await startCombinedCheckout(fixture, "c11");
  assert.equal(response.statusCode, 200);

  const rows = await reservationRows(fixture.booking.id);
  assert.equal(rows.length, 3);
  assert.ok(
    rows.every(row => row.reservation_status === "awaiting_payment")
  );
  assert.ok(rows.every(row => row.hold_expires_at === null));
});

test("C12: required combined payment changes every booking date to booked", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-16`,
    eventEndDate: `${TEST_DATE_PREFIX}-18`
  });
  const { response, checkoutId } =
    await startCombinedCheckout(fixture, "c12");
  assert.equal(response.statusCode, 200);

  const finalizeCombinedCheckoutPayment =
    createCombinedCheckoutPaymentFinalizer({
      checkoutGroupStorageReady: Promise.resolve(),
      getCheckoutGroupStorageError: () => null
    });

  await finalizeCombinedCheckoutPayment({
    checkoutGroupId: fixture.group.id,
    checkoutSessionId: checkoutId,
    paymongoPaymentId: `${TEST_PREFIX}-c12-payment`,
    paidAmount: fixture.group.payment_required_now
  });

  const bookingRows = await dbQuery(
    "SELECT status, payment_status FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].status, "confirmed");
  assert.equal(bookingRows[0].payment_status, "partial");
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.reservation_status === "booked"));
  assert.ok(rows.every(row => row.hold_expires_at === null));

  const transactionRows = await dbQuery(
    `SELECT booking_id, sales_order_id, amount
     FROM transactions
     WHERE booking_id = ? OR sales_order_id = ?
     ORDER BY id`,
    [fixture.booking.id, fixture.salesOrder.id]
  );
  assert.equal(transactionRows.length, 2);

  const bookingTransaction = transactionRows.find(row => Number(row.booking_id) === fixture.booking.id);
  const salesTransaction = transactionRows.find(row => Number(row.sales_order_id) === fixture.salesOrder.id);
  assert.equal(Number(bookingTransaction.amount), 500);
  assert.equal(Number(salesTransaction.amount), 200);
  assert.equal(
    transactionRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    fixture.group.payment_required_now
  );

  await finalizeCombinedCheckoutPayment({
    checkoutGroupId: fixture.group.id,
    checkoutSessionId: checkoutId,
    paymongoPaymentId: `${TEST_PREFIX}-c12-payment`,
    paidAmount: fixture.group.payment_required_now
  });

  const replayRows = await dbQuery(
    "SELECT id FROM transactions WHERE booking_id = ? OR sales_order_id = ?",
    [fixture.booking.id, fixture.salesOrder.id]
  );
  assert.equal(replayRows.length, 2);
});

test("C14: standalone Sales Order finalization records one trusted transaction and deducts stock once", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-26`,
    eventEndDate: `${TEST_DATE_PREFIX}-26`,
    shopOnly: true
  });
  const checkoutSessionId = `${TEST_PREFIX}-sales-checkout`;
  const paymentId = `${TEST_PREFIX}-sales-payment`;

  const results = await Promise.allSettled([
    withDbTransaction(connection =>
      finalizeSalesOrderPaymentInTransaction(connection, {
        salesOrderId: fixture.salesOrder.id,
        checkoutSessionId,
        paymongoPaymentId: paymentId,
        paidAmount: fixture.salesOrder.subtotal + 999
      })
    ),
    withDbTransaction(connection =>
      finalizeSalesOrderPaymentInTransaction(connection, {
        salesOrderId: fixture.salesOrder.id,
        checkoutSessionId,
        paymongoPaymentId: paymentId,
        paidAmount: fixture.salesOrder.subtotal
      })
    )
  ]);
  assert.ok(results.every(result => result.status === "fulfilled"));

  const [orderRows, stockRows, movementRows, transactionRows] = await Promise.all([
    dbQuery(
      "SELECT payment_status, amount_paid, stock_deducted FROM sales_orders WHERE id = ?",
      [fixture.salesOrder.id]
    ),
    dbQuery("SELECT quantity FROM inventory WHERE id = ?", [fixture.saleItem.id]),
    dbQuery(
      "SELECT id FROM inventory_movements WHERE source_type = 'sales_order' AND source_id = ?",
      [fixture.salesOrder.id]
    ),
    dbQuery(
      `SELECT booking_id, sales_order_id, customer_id, total_amount, amount,
              amount_paid, balance_after, method, payment_method, status,
              payment_status, paymongo_checkout_id, paymongo_payment_id
       FROM transactions
       WHERE sales_order_id = ?`,
      [fixture.salesOrder.id]
    )
  ]);

  assert.equal(orderRows[0].payment_status, "paid");
  assert.equal(Number(orderRows[0].amount_paid), fixture.salesOrder.subtotal);
  assert.equal(Number(orderRows[0].stock_deducted), 1);
  assert.equal(Number(stockRows[0].quantity), fixture.saleItem.quantity - 1);
  assert.equal(movementRows.length, 1);
  assert.equal(transactionRows.length, 1);
  assert.equal(transactionRows[0].booking_id, null);
  assert.equal(Number(transactionRows[0].sales_order_id), fixture.salesOrder.id);
  assert.equal(Number(transactionRows[0].customer_id), fixture.customer.id);
  assert.equal(Number(transactionRows[0].total_amount), fixture.salesOrder.subtotal);
  assert.equal(Number(transactionRows[0].amount), fixture.salesOrder.subtotal);
  assert.equal(Number(transactionRows[0].amount_paid), fixture.salesOrder.subtotal);
  assert.equal(Number(transactionRows[0].balance_after), 0);
  assert.equal(transactionRows[0].method, "gcash");
  assert.equal(transactionRows[0].payment_method, "gcash");
  assert.equal(transactionRows[0].status, "paid");
  assert.equal(transactionRows[0].payment_status, "paid");
  assert.equal(transactionRows[0].paymongo_checkout_id, checkoutSessionId);
  assert.equal(transactionRows[0].paymongo_payment_id, paymentId);
});

test("C15: an incomplete verified Sales Order amount cannot mark the order paid", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-25`,
    eventEndDate: `${TEST_DATE_PREFIX}-25`,
    shopOnly: true
  });

  await assert.rejects(
    withDbTransaction(connection =>
      finalizeSalesOrderPaymentInTransaction(connection, {
        salesOrderId: fixture.salesOrder.id,
        checkoutSessionId: `${TEST_PREFIX}-underpaid-checkout`,
        paymongoPaymentId: `${TEST_PREFIX}-underpaid-payment`,
        paidAmount: fixture.salesOrder.subtotal - 0.02
      })
    ),
    /payment amount is incomplete/i
  );

  const [orderRows, stockRows, transactionRows] = await Promise.all([
    dbQuery(
      "SELECT payment_status, amount_paid, stock_deducted FROM sales_orders WHERE id = ?",
      [fixture.salesOrder.id]
    ),
    dbQuery("SELECT quantity FROM inventory WHERE id = ?", [fixture.saleItem.id]),
    dbQuery("SELECT id FROM transactions WHERE sales_order_id = ?", [fixture.salesOrder.id])
  ]);
  assert.equal(orderRows[0].payment_status, "unpaid");
  assert.equal(Number(orderRows[0].amount_paid), 0);
  assert.equal(Number(orderRows[0].stock_deducted), 0);
  assert.equal(Number(stockRows[0].quantity), fixture.saleItem.quantity);
  assert.equal(transactionRows.length, 0);
});

test("C16: replaying a signed Sales Order webhook does not duplicate revenue or stock deduction", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-24`,
    eventEndDate: `${TEST_DATE_PREFIX}-24`,
    shopOnly: true
  });
  const webhook = () => sendSalesWebhook({
    salesOrder: fixture.salesOrder,
    checkoutId: `${TEST_PREFIX}-sales-webhook-checkout`,
    paymentId: `${TEST_PREFIX}-sales-webhook-payment`,
    eventId: `${TEST_PREFIX}-sales-webhook-event`,
    paidAmount: fixture.salesOrder.subtotal
  });

  assert.equal((await webhook()).statusCode, 200);
  assert.equal((await webhook()).statusCode, 200);

  const [stockRows, movementRows, transactionRows] = await Promise.all([
    dbQuery("SELECT quantity FROM inventory WHERE id = ?", [fixture.saleItem.id]),
    dbQuery(
      "SELECT id FROM inventory_movements WHERE source_type = 'sales_order' AND source_id = ?",
      [fixture.salesOrder.id]
    ),
    dbQuery("SELECT id, amount FROM transactions WHERE sales_order_id = ?", [fixture.salesOrder.id])
  ]);
  assert.equal(Number(stockRows[0].quantity), fixture.saleItem.quantity - 1);
  assert.equal(movementRows.length, 1);
  assert.equal(transactionRows.length, 1);
  assert.equal(Number(transactionRows[0].amount), fixture.salesOrder.subtotal);
});

test("D14: shop-only combined checkout creates no event-date reservation rows", async () => {
  const fixture = await prepareCombinedFixture({
    eventDate: `${TEST_DATE_PREFIX}-19`,
    eventEndDate: `${TEST_DATE_PREFIX}-19`,
    shopOnly: true
  });

  const beforeRows = await dbQuery(
    `SELECT reserved_date
     FROM event_date_reservations
     WHERE checkout_group_id = ? OR checkout_attempt_id = ?`,
    [fixture.group.id, fixture.attempt.id]
  );
  assert.equal(beforeRows.length, 0);

  const { response } = await startCombinedCheckout(fixture, "d14");
  assert.equal(response.statusCode, 200);

  const afterRows = await dbQuery(
    `SELECT reserved_date
     FROM event_date_reservations
     WHERE checkout_group_id = ? OR checkout_attempt_id = ?`,
    [fixture.group.id, fixture.attempt.id]
  );
  assert.equal(afterRows.length, 0);
});

test("E15: definite PayMongo rejection before session creation releases the prepared date", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-20`);
  let paymongoCalled = false;

  paymongoBehavior = async () => {
    paymongoCalled = true;
    const error = new Error("Definite provider rejection");
    error.response = { status: 400 };
    throw error;
  };

  const response = await startBookingCheckout(fixture);
  assert.ok(response.statusCode >= 400);
  assert.equal(paymongoCalled, true);
  assert.equal((await reservationRows(fixture.booking.id)).length, 0);
});

test("E16: ambiguous PayMongo network failure retains the prepared date until TTL reclaim", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-21`);
  let paymongoCalled = false;

  paymongoBehavior = async () => {
    paymongoCalled = true;
    const error = new Error("Ambiguous connection reset");
    error.code = "ECONNRESET";
    throw error;
  };

  const response = await startBookingCheckout(fixture);
  assert.ok(response.statusCode >= 500);
  assert.equal(paymongoCalled, true);

  const rows = await reservationRows(fixture.booking.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "prepared");
  assert.ok(rows[0].hold_expires_at);
});

test("E17: session-created persistence failure recovery preserves awaiting_payment without expiry", async () => {
  const fixture = await prepareNormalBooking(`${TEST_DATE_PREFIX}-22`);
  const checkoutId = `${TEST_PREFIX}-e17-checkout`;
  let paymongoCalled = false;

  paymongoBehavior = async () => {
    paymongoCalled = true;
    return {
      checkoutId,
      checkoutUrl: "https://checkout.test/e17"
    };
  };

  const response = await startBookingCheckout(fixture, {
    failFirstTransactionalPersistence: true
  });
  assert.ok(response.statusCode >= 500);
  assert.equal(paymongoCalled, true);

  const bookingRows = await dbQuery(
    "SELECT paymongo_checkout_id FROM bookings WHERE id = ?",
    [fixture.booking.id]
  );
  const attemptRows = await dbQuery(
    `SELECT status, paymongo_checkout_id
     FROM checkout_attempts WHERE id = ?`,
    [fixture.attempt.id]
  );
  const rows = await reservationRows(fixture.booking.id);

  assert.equal(bookingRows[0].paymongo_checkout_id, checkoutId);
  assert.equal(attemptRows[0].status, "awaiting_payment");
  assert.equal(attemptRows[0].paymongo_checkout_id, checkoutId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reservation_status, "awaiting_payment");
  assert.equal(rows[0].hold_expires_at, null);
});
