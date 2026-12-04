const { dbQuery } = require("../../database/query");

const {
  createBookingAvailabilitySnapshotLoader
} = require("./booking-availability");

const {
  bookedServiceSourcesFromBooking,
  getBookingFulfillment
} = require("./booking-fulfillment");

const {
  computeRequiredPayment,
  normalizeBookingPaymentPlan
} = require("../../utils/booking/booking-payment-plan");

const {
  businessDateString
} = require("../../utils/shared/date-time");

const {
  getTrustedRentalRecoverySchedule
} = require("./booking-return-policy");

const loadReadOnlyAvailability = createBookingAvailabilitySnapshotLoader({
  query: (_connection, sql, params) => dbQuery(sql, params),
  lockRows: false
});

const ACTIVE_BOOKING_STATUSES = new Set(["pending", "confirmed"]);
const READY_SALES_ORDER_STATUSES = new Set(["ready", "completed"]);

function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function status(value) {
  return String(value || "").trim().toLowerCase();
}

function amountRequirementSatisfied(collected, required) {
  return Math.round(number(collected) * 100) >= Math.round(number(required) * 100);
}

function serviceIdentity(service = {}) {
  return [
    number(service.service_id),
    status(service.source_type),
    String(service.service_name || "").trim().toLowerCase()
  ].join("|");
}

function eventServiceReadiness(booking, fulfillment) {
  const expected = bookedServiceSourcesFromBooking(booking).slice(0, 25);
  const tracked = (Array.isArray(fulfillment.services?.items) ? fulfillment.services.items : []).slice(0, 25);
  const unusedTracked = new Set(tracked.map((_service, index) => index));

  const items = expected.map(expectedService => {
    let matchIndex = tracked.findIndex((service, index) =>
      unusedTracked.has(index) && expectedService.source_key && service.source_key === expectedService.source_key
    );
    if (matchIndex < 0) {
      matchIndex = tracked.findIndex((service, index) =>
        unusedTracked.has(index) && serviceIdentity(service) === serviceIdentity(expectedService)
      );
    }
    const trackedService = matchIndex >= 0 ? tracked[matchIndex] : null;
    if (matchIndex >= 0) unusedTracked.delete(matchIndex);
    const serviceStatus = trackedService ? status(trackedService.status) || "scheduled" : "requires_review";
    const blocking = serviceStatus === "cancelled";
    const eventReady = Boolean(trackedService) && ["scheduled", "completed"].includes(serviceStatus);

    return {
      service_name: String(expectedService.service_name || trackedService?.service_name || "Booked service"),
      status: serviceStatus,
      tracking_status: trackedService ? "verified" : "requires_review",
      event_ready: eventReady,
      completion_status: serviceStatus === "completed" ? "completed" : "not_completed",
      ready: eventReady,
      blocking
    };
  });
  const matchedCount = items.filter(item => item.tracking_status === "verified").length;
  const serviceDataComplete = matchedCount === expected.length && tracked.length === expected.length;

  return {
    total: expected.length,
    expected_count: expected.length,
    fulfillment_tracked_count: tracked.length,
    verified_coverage_count: matchedCount,
    missing_fulfillment_count: Math.max(0, expected.length - matchedCount),
    completed: items.filter(item => item.status === "completed").length,
    pending: items.filter(item => item.status !== "completed").length,
    service_data_complete: serviceDataComplete,
    ready: serviceDataComplete && items.every(item => item.event_ready),
    items
  };
}

function salesOrderReadiness(order) {
  if (!order) {
    return {
      linked: false,
      order_code: "",
      status: "not_linked",
      payment_status: "not_applicable",
      fulfillment_status: "not_applicable",
      ready: true
    };
  }

  const total = number(order.total_amount);
  const collected = number(order.amount_paid);
  const remaining = Math.max(0, total - collected);
  const orderStatus = status(order.status);
  const orderPaymentStatus = status(order.payment_status);

  return {
    linked: true,
    order_code: String(order.order_code || ""),
    status: orderStatus,
    payment_status: orderPaymentStatus,
    fulfillment_status: orderStatus,
    total_amount: total,
    amount_collected: collected,
    remaining_balance: remaining,
    fulfillment_method: status(order.fulfillment_method),
    fulfillment_date: order.fulfillment_date || null,
    fulfillment_time: order.fulfillment_time || null,
    ready: READY_SALES_ORDER_STATUSES.has(orderStatus) && remaining <= 0 && orderPaymentStatus === "paid"
  };
}

function buildBookingReadiness({
  booking = {},
  fulfillment = {},
  bookingItems = [],
  availability = new Map(),
  linkedSalesOrder = null,
  now = new Date()
} = {}) {
  const today = businessDateString(now);
  const eventDate = String(booking.event_date || "").slice(0, 10);
  const recoverySchedule = getTrustedRentalRecoverySchedule(booking);
  const returnDate = String(
    recoverySchedule.date ||
    (!recoverySchedule.method
      ? booking.event_end_date || eventDate
      : "")
  ).slice(0, 10);
  const bookingStatus = status(booking.status || fulfillment.booking_status);
  const fulfillmentPayment = fulfillment.payment || {};
  const totalAmount = number(fulfillmentPayment.total || booking.amount || booking.subtotal);
  const amountCollected = number(fulfillmentPayment.amount_paid ?? booking.amount_paid ?? booking.paid_amount);
  const remainingBalance = Number.isFinite(Number(fulfillmentPayment.balance))
    ? Math.max(0, number(fulfillmentPayment.balance))
    : Math.max(0, totalAmount - amountCollected);
  const paymentPlan = normalizeBookingPaymentPlan(booking.payment_option);
  const storedRequiredPayment = Number(booking.required_payment ?? booking.downpayment_required);
  const requiredPayment = Number.isFinite(storedRequiredPayment) && storedRequiredPayment > 0
    ? Number(storedRequiredPayment.toFixed(2))
    : computeRequiredPayment(totalAmount, paymentPlan);
  const requirementSatisfied = amountRequirementSatisfied(amountCollected, requiredPayment);
  const payment = {
    total_amount: totalAmount,
    required_payment: requiredPayment,
    amount_collected: amountCollected,
    remaining_balance: remainingBalance,
    payment_status: status(fulfillmentPayment.status || booking.payment_status) || "unpaid",
    payment_plan: paymentPlan,
    requirement_satisfied: requirementSatisfied,
    ready: requirementSatisfied
  };

  const rentalItems = (Array.isArray(bookingItems) ? bookingItems : [])
    .filter(item => ["for_rent", "event_addon"].includes(status(item.item_type)))
    .slice(0, 25)
    .map(item => {
      const inventoryId = number(item.inventory_id);
      const snapshot = availability instanceof Map ? availability.get(inventoryId) : null;
      const requiredQuantity = Math.max(0, number(item.required_quantity ?? item.qty));
      const availableQuantity = Math.max(0, number(snapshot?.available_quantity));
      const shortageQuantity = Math.max(0, requiredQuantity - availableQuantity);
      const releaseStatus = status(item.release_status || booking.release_status) || "reserved";
      const returnStatus = status(item.return_status || booking.return_status) || "pending_return";
      const overdueUnreturned = Boolean(
        returnDate && today && returnDate < today &&
        ["released", "delivered"].includes(releaseStatus) &&
        returnStatus !== "returned"
      );

      return {
        inventory_id: inventoryId,
        item_name: String(item.item_name || snapshot?.item_name || "Rental item"),
        required_quantity: requiredQuantity,
        physical_quantity: number(snapshot?.physical_quantity ?? item.physical_quantity),
        usable_quantity: number(snapshot?.usable_physical_quantity ?? item.usable_quantity),
        reserved_quantity: number(snapshot?.reserved_quantity),
        available_quantity: availableQuantity,
        shortage_quantity: shortageQuantity,
        damaged_quantity: number(snapshot?.damaged_quantity ?? item.damaged_quantity),
        lost_quantity: number(snapshot?.lost_quantity ?? item.lost_quantity),
        release_status: releaseStatus,
        return_status: returnStatus,
        overdue_unreturned: overdueUnreturned,
        ready: shortageQuantity === 0 && !overdueUnreturned
      };
    });

  const services = eventServiceReadiness(booking, fulfillment);
  const salesOrder = salesOrderReadiness(linkedSalesOrder);
  const blockers = [];
  const warnings = [];
  const eventHasPassed = Boolean(
    eventDate && today && eventDate < today &&
    !["completed", "cancelled", "canceled"].includes(bookingStatus)
  );
  const eventNotice = eventHasPassed
    ? "The event date has passed, but this Booking is still unresolved. The listed verified fulfillment, completion, or review items remain outstanding."
    : "";

  if (!ACTIVE_BOOKING_STATUSES.has(bookingStatus)) {
    blockers.push({ type: "booking_status", message: `Booking status is ${bookingStatus || "not recorded"}.` });
  }
  if (!payment.ready) {
    blockers.push({ type: "payment", message: "The required current Booking payment has not been fully collected." });
  }
  rentalItems.filter(item => item.shortage_quantity > 0).forEach(item => {
    blockers.push({
      type: "rental_shortage",
      item_name: item.item_name,
      shortage_quantity: item.shortage_quantity,
      message: `${item.item_name} has a verified availability shortage.`
    });
  });
  rentalItems.filter(item => item.overdue_unreturned).forEach(item => {
    blockers.push({
      type: "overdue_rental_return",
      item_name: item.item_name,
      message: `${item.item_name} is overdue and is not recorded as returned.`
    });
  });
  if (!services.service_data_complete) {
    warnings.push({
      type: "service_information",
      message: "Service fulfillment information requires review."
    });
  }
  services.items.filter(service => service.blocking).forEach(service => {
    blockers.push({
      type: "service_fulfillment",
      service_name: service.service_name,
      message: `${service.service_name} is cancelled and cannot fulfill the event.`
    });
  });
  services.items
    .filter(service => !service.event_ready && !service.blocking && service.tracking_status === "verified")
    .forEach(service => {
      warnings.push({
        type: "service_fulfillment",
        service_name: service.service_name,
        message: `${service.service_name} requires fulfillment review.`
      });
    });
  if (bookingStatus === "pending") {
    warnings.push({ type: "booking_confirmation", message: "The Booking is still pending confirmation." });
  }
  if (
    rentalItems.length && eventDate && today && eventDate <= today &&
    !["released", "delivered"].includes(status(booking.release_status))
  ) {
    warnings.push({ type: "rental_release", message: "Rental release is not recorded for the event date." });
  }
  if (salesOrder.linked && !salesOrder.ready) {
    blockers.push({
      type: "linked_sales_order",
      order_code: salesOrder.order_code,
      message: "The linked Sales Order is not fully paid and completed."
    });
  }

  const deliveryApplicable = salesOrder.linked && salesOrder.fulfillment_method === "delivery";
  const deliveryWarnings = [];
  if (deliveryApplicable && (!salesOrder.fulfillment_date || !salesOrder.fulfillment_time)) {
    deliveryWarnings.push("The linked delivery schedule is incomplete.");
    warnings.push({ type: "delivery_schedule", message: "The linked delivery schedule is incomplete." });
  }

  return {
    booking_code: String(booking.booking_code || fulfillment.booking_code || ""),
    event_date: eventDate || null,
    event_start_time: booking.event_start_time || null,
    event_end_date: booking.event_end_date || eventDate || null,
    event_end_time: booking.event_end_time || null,
    booking_status: bookingStatus,
    event_timing: eventHasPassed ? "past_unresolved" : "current_or_upcoming",
    event_notice: eventNotice,
    payment,
    rentals: {
      required: rentalItems.length > 0,
      available: rentalItems.every(item => item.shortage_quantity === 0),
      shortages: rentalItems.filter(item => item.shortage_quantity > 0).map(item => ({
        item_name: item.item_name,
        shortage_quantity: item.shortage_quantity
      })),
      release_status: status(booking.release_status) || "not_recorded",
      return_status: status(booking.return_status) || "not_recorded",
      return_method: recoverySchedule.method,
      recovery_date: returnDate || null,
      recovery_time: recoverySchedule.time || null,
      pickup_window_start: recoverySchedule.windowStart || null,
      pickup_window_end: recoverySchedule.windowEnd || null,
      ready: rentalItems.every(item => item.ready),
      items: rentalItems
    },
    services,
    completion: {
      ready_to_complete: Boolean(fulfillment.ready_to_complete),
      progress_percent: number(fulfillment.percentage),
      completed_count: number(fulfillment.completed_count),
      total_count: number(fulfillment.total_count)
    },
    sales_order: salesOrder,
    delivery_or_setup: {
      applicable: deliveryApplicable,
      status: deliveryApplicable
        ? (deliveryWarnings.length ? "needs_review" : "recorded")
        : "not_applicable",
      verified_constraints: deliveryWarnings
    },
    blockers: blockers.slice(0, 25),
    warnings: warnings.slice(0, 25),
    readiness_status: blockers.length ? "blocked" : warnings.length ? "needs_review" : "ready"
  };
}

function buildBookingPreparation(readiness = {}, bookingItems = [], { stockDeducted = false } = {}) {
  const forSaleItems = (Array.isArray(bookingItems) ? bookingItems : [])
    .filter(item => status(item.item_type) === "for_sale")
    .slice(0, 25)
    .map(item => {
      const requiredQuantity = Math.max(0, number(item.required_quantity ?? item.qty));
      const stockQuantity = Math.max(0, number(item.physical_quantity));
      const allocated = Boolean(stockDeducted);
      return {
        item_name: String(item.item_name || "Shop item"),
        required_quantity: requiredQuantity,
        stock_quantity: stockQuantity,
        stock_state: allocated ? "allocated_to_booking" : stockQuantity >= requiredQuantity ? "in_stock" : "insufficient_stock",
        shortage_quantity: allocated ? 0 : Math.max(0, requiredQuantity - stockQuantity),
        ready: allocated || stockQuantity >= requiredQuantity
      };
    });

  const checklist = [
    ...(readiness.rentals?.items || []).map(item => ({
      category: "Rental",
      item: item.item_name,
      status: item.ready ? "ready" : "needs_review",
      verified_requirement: `${item.required_quantity} required; ${item.available_quantity} available excluding this Booking.`
    })),
    ...(readiness.services?.items || []).map(service => ({
      category: "Service",
      item: service.service_name,
      status: service.ready ? "ready" : "needs_review",
      verified_requirement: service.tracking_status !== "verified"
        ? "Service fulfillment information requires review."
        : service.status === "completed"
          ? "Service fulfillment is completed."
          : service.status === "scheduled"
            ? readiness.event_timing === "past_unresolved"
              ? "The event date has passed; this Service remains recorded as scheduled and its completion status requires review."
              : "Service is scheduled for the event."
            : "Service fulfillment requires review."
    })),
    ...forSaleItems.map(item => ({
      category: "Shop Item",
      item: item.item_name,
      status: item.ready ? "ready" : "needs_review",
      verified_requirement: `${item.required_quantity} required; ${item.stock_quantity} currently recorded in stock.`
    }))
  ].slice(0, 25);

  return {
    booking: {
      booking_code: readiness.booking_code,
      event_date: readiness.event_date,
      event_start_time: readiness.event_start_time,
      event_end_date: readiness.event_end_date,
      event_end_time: readiness.event_end_time,
      event_timing: readiness.event_timing,
      event_notice: readiness.event_notice
    },
    rental_preparation: readiness.rentals?.items || [],
    services: readiness.services?.items || [],
    for_sale_items: forSaleItems,
    operational_preparation: {
      release_status: readiness.rentals?.release_status || "not_recorded",
      delivery_or_setup: readiness.delivery_or_setup || { applicable: false, status: "not_applicable", verified_constraints: [] },
      blockers: readiness.blockers || [],
      warnings: readiness.warnings || []
    },
    checklist,
    preparation_notice: readiness.event_notice || "",
    readiness_status: readiness.readiness_status
  };
}

async function loadBookingOperationalState(bookingReference, dependencies = {}) {
  const query = dependencies.query || dbQuery;
  const getFulfillment = dependencies.getFulfillment || getBookingFulfillment;
  const loadAvailability = dependencies.loadAvailability || loadReadOnlyAvailability;
  const now = dependencies.now || new Date();
  const bookingId = Number(bookingReference);
  const useBookingId = Number.isInteger(bookingId) && bookingId > 0;
  const bookingCode = String(bookingReference || "").trim().toUpperCase();
  if (!useBookingId && !/^BK-[A-Z0-9-]{1,36}$/.test(bookingCode)) {
    throw Object.assign(new TypeError("A valid Booking reference is required."), { statusCode: 400 });
  }
  const bookings = await query(
    `SELECT b.id, b.booking_code,
       DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
       TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
       DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
       TIME_FORMAT(b.event_end_time, '%H:%i') AS event_end_time,
       b.rental_return_method,
       DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
       TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
       DATE_FORMAT(b.rental_pickup_date, '%Y-%m-%d') AS rental_pickup_date,
       TIME_FORMAT(b.rental_pickup_window_start, '%H:%i') AS rental_pickup_window_start,
       TIME_FORMAT(b.rental_pickup_window_end, '%H:%i') AS rental_pickup_window_end,
       b.subtotal, b.amount, b.amount_paid, b.paid_amount, b.balance,
       b.downpayment_required, b.required_payment, b.payment_option,
       b.payment_status, b.status, b.release_status, b.return_status, b.stock_deducted, b.checkout_group_id,
       b.customer_selections, b.selected_addons
     FROM bookings b
     WHERE ${useBookingId ? "b.id" : "UPPER(b.booking_code)"} = ? AND b.status <> 'awaiting_payment'
     LIMIT 1`,
    [useBookingId ? bookingId : bookingCode]
  );
  const booking = bookings[0];
  if (!booking) return null;

  const [fulfillment, bookingItems, salesOrders] = await Promise.all([
    getFulfillment(booking.id, { reconcile: false }),
    query(
      `SELECT bi.inventory_id, bi.item_name, bi.qty AS required_quantity,
         bi.release_status, bi.return_status,
         i.item_type, i.quantity AS physical_quantity,
         COALESCE(i.damaged_quantity, 0) AS damaged_quantity,
         COALESCE(i.lost_quantity, 0) AS lost_quantity,
         GREATEST(0, i.quantity - COALESCE(i.damaged_quantity, 0) - COALESCE(i.lost_quantity, 0)) AS usable_quantity
       FROM booking_items bi
       INNER JOIN inventory i ON i.id = bi.inventory_id
       WHERE bi.booking_id = ?
       ORDER BY bi.id ASC
       LIMIT 25`,
      [booking.id]
    ),
    booking.checkout_group_id
      ? query(
          `SELECT so.id, so.order_code, so.fulfillment_method,
             DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS fulfillment_date,
             TIME_FORMAT(so.pickup_time, '%H:%i') AS fulfillment_time,
             so.total_amount, so.amount_paid, so.payment_status, so.status
           FROM sales_orders so
           WHERE so.checkout_group_id = ?
           ORDER BY so.id ASC
           LIMIT 1`,
          [booking.checkout_group_id]
        )
      : Promise.resolve([])
  ]);

  const rentalItems = bookingItems.filter(item => ["for_rent", "event_addon"].includes(status(item.item_type)));
  const availability = rentalItems.length
    ? await loadAvailability(
        null,
        rentalItems.map(item => item.inventory_id),
        booking.event_date,
        booking.event_end_date,
        { excludeBookingId: booking.id }
      )
    : new Map();
  const readiness = buildBookingReadiness({
    booking,
    fulfillment,
    bookingItems,
    availability,
    linkedSalesOrder: salesOrders[0] || null,
    now
  });

  return {
    booking,
    bookingItems,
    fulfillment,
    readiness,
    preparation: buildBookingPreparation(readiness, bookingItems, {
      stockDeducted: Boolean(number(booking.stock_deducted))
    })
  };
}

module.exports = {
  buildBookingPreparation,
  buildBookingReadiness,
  loadBookingOperationalState
};
