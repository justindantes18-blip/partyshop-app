const crypto = require("crypto");

const {
  transactionQuery
} = require("../../database/query");

const {
  withDbTransaction
} = require("../../database/transaction");

const {
  businessDateString,
  businessLocalDateTime,
  normalizeDateOnly,
  normalizeTimeOnly
} = require("../../utils/shared/date-time");

const ACTIVE_BOOKING_STATUSES = new Set([
  "pending",
  "confirmed"
]);

function normalizeStatus(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function positiveInteger(value) {
  const number = Number(value || 0);

  return Number.isInteger(number) && number > 0
    ? number
    : null;
}

function parseJsonObject(value) {
  if (value && typeof value === "object") {
    return value;
  }

  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object"
      ? parsed
      : {};
  } catch (_error) {
    return {};
  }
}

function parseJsonArray(value) {
  const parsed = parseJsonObject(value);
  return Array.isArray(parsed) ? parsed : [];
}

function bookedServiceName(service = {}) {
  return String(
    service.service_name ||
    service.service_name_snapshot ||
    service.name ||
    "Booked service"
  ).trim().slice(0, 255) || "Booked service";
}

function serviceIdentitySignature(service = {}) {
  const serviceId = positiveInteger(
    service.service_id || service.id
  ) || 0;

  const packageId = positiveInteger(
    service.package_id
  ) || 0;

  const snapshotKey = [
    serviceId,
    packageId,
    bookedServiceName(service).toLowerCase(),
    String(service.category || "").trim().toLowerCase(),
    String(service.serving_style_id || ""),
    String(service.duration_hours || ""),
    String(service.catering_pax || service.guest_count || "")
  ].join("|");

  return crypto
    .createHash("sha256")
    .update(snapshotKey)
    .digest("hex")
    .slice(0, 16);
}

function buildBookedServiceFulfillmentSources({
  primaryServices = [],
  addonServices = []
} = {}) {
  const rows = [];
  const occurrences = new Map();

  const append = (service, sourceType) => {
    if (!service || typeof service !== "object") {
      return;
    }

    const serviceId = positiveInteger(
      service.service_id || service.id
    );

    const signature = serviceIdentitySignature(service);
    const occurrenceKey = `${sourceType}:${signature}`;
    const occurrence = (occurrences.get(occurrenceKey) || 0) + 1;
    occurrences.set(occurrenceKey, occurrence);

    rows.push({
      service_id: serviceId,
      service_name: bookedServiceName(service),
      source_type: sourceType,
      source_key:
        `${sourceType}:${serviceId || 0}:${signature}:${occurrence}`,
      sort_order: rows.length + 1,
      status: "scheduled"
    });
  };

  (Array.isArray(primaryServices) ? primaryServices : [])
    .forEach((service) => {
      append(
        service,
        positiveInteger(service?.package_id)
          ? "package_service"
          : "standalone_service"
      );
    });

  (Array.isArray(addonServices) ? addonServices : [])
    .forEach((service) => append(service, "addon_service"));

  return rows;
}

function bookedServiceSourcesFromBooking(booking = {}) {
  const selections = parseJsonObject(
    booking.customer_selections
  );

  const structuredServices = Array.isArray(
    selections.structured_services
  )
    ? selections.structured_services.filter(Boolean)
    : [];

  const selectedAddons = parseJsonArray(
    booking.selected_addons
  );

  const addonServices = selectedAddons.filter(
    (item) =>
      positiveInteger(item?.service_id) ||
      String(item?.service_name || "").trim()
  );

  const primaryCount = Math.max(
    0,
    structuredServices.length - addonServices.length
  );

  return buildBookedServiceFulfillmentSources({
    primaryServices: structuredServices.slice(0, primaryCount),
    addonServices: structuredServices.slice(primaryCount)
  });
}

async function initializeBookingServiceFulfillmentsInTransaction(
  connection,
  {
    bookingId,
    primaryServices = [],
    addonServices = []
  } = {}
) {
  const normalizedBookingId = positiveInteger(bookingId);

  if (!normalizedBookingId) {
    throw new Error(
      "A valid booking ID is required when initializing service fulfillment."
    );
  }

  const sources = buildBookedServiceFulfillmentSources({
    primaryServices,
    addonServices
  });

  if (!sources.length) {
    return 0;
  }

  return insertBookingServiceFulfillmentSourcesInTransaction(
    connection,
    normalizedBookingId,
    sources
  );
}

async function insertBookingServiceFulfillmentSourcesInTransaction(
  connection,
  bookingId,
  sources
) {
  if (!sources.length) {
    return 0;
  }

  const result = await transactionQuery(
    connection,
    `INSERT IGNORE INTO booking_service_fulfillments
     (
       booking_id,
       service_id,
       service_name,
       source_type,
       source_key,
       sort_order,
       status
     )
     VALUES ?`,
    [
      sources.map((source) => [
        bookingId,
        source.service_id,
        source.service_name,
        source.source_type,
        source.source_key,
        source.sort_order,
        "scheduled"
      ])
    ]
  );

  return Number(result?.affectedRows || 0);
}

async function reconcileBookingServiceFulfillmentsInTransaction(
  connection,
  booking
) {
  if (
    !booking ||
    !ACTIVE_BOOKING_STATUSES.has(normalizeStatus(booking.status))
  ) {
    return 0;
  }

  const sources = bookedServiceSourcesFromBooking(booking);

  if (!sources.length) {
    return 0;
  }

  return insertBookingServiceFulfillmentSourcesInTransaction(
    connection,
    booking.id,
    sources
  );
}

function moneyToCents(value) {
  const number = Number(value || 0);
  return Number.isFinite(number)
    ? Math.round(number * 100)
    : 0;
}

function peso(value) {
  return `₱${Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function calculateRentalRequirement(item = {}) {
  const quantity = Math.max(0, Number(item.qty || 0));
  const released = Math.max(
    0,
    Number(item.qty_released || 0)
  );
  const target = released > 0 ? released : quantity;
  const returned = Math.max(0, Number(item.qty_returned || 0));
  const damaged = Math.max(0, Number(item.qty_damaged || 0));
  const lost = Math.max(0, Number(item.qty_lost || 0));
  const accounted = returned + damaged + lost;
  const returnStatus = normalizeStatus(item.return_status);
  const complete =
    returnStatus === "returned" &&
    target > 0 &&
    accounted >= target;

  return {
    id: positiveInteger(item.id),
    item_name: String(item.item_name || "Rental item").trim(),
    quantity,
    qty_released: released,
    qty_returned: returned,
    qty_damaged: damaged,
    qty_lost: lost,
    release_status: normalizeStatus(item.release_status) || "reserved",
    return_status: returnStatus || "pending_return",
    complete
  };
}

function calculateEventTiming(booking = {}, now = new Date()) {
  const currentTime = now instanceof Date
    ? now
    : new Date(now);
  const endDate = normalizeDateOnly(
    booking.event_end_date || booking.event_date
  );
  const endTime = normalizeTimeOnly(booking.event_end_time);
  const today = businessDateString(currentTime);
  const preciseEnd = endDate && endTime
    ? businessLocalDateTime(endDate, endTime)
    : null;

  // Legacy date-only rows keep the prior fail-closed behavior: the event is
  // complete only after its end date has fully passed in the business timezone.
  const complete = preciseEnd
    ? currentTime.getTime() >= preciseEnd.getTime()
    : Boolean(endDate && endDate < today);

  return {
    required: true,
    complete,
    event_date: normalizeDateOnly(booking.event_date),
    event_end_date: endDate,
    event_end_time: endTime,
    label: complete
      ? "Event occurred"
      : endDate
        ? "Event has not occurred yet"
        : "Event schedule is unavailable"
  };
}

function assertPostEventFulfillmentAvailable(
  booking = {},
  {
    now = new Date(),
    createError = (message) => {
      const error = new Error(message);
      error.statusCode = 409;
      return error;
    }
  } = {}
) {
  const eventTiming = calculateEventTiming(booking, now);

  if (!eventTiming.complete) {
    throw createError(
      "The event has not ended yet. Post-event fulfillment is not available."
    );
  }

  return eventTiming;
}

function calculateBookingFulfillment({
  booking = {},
  services = [],
  rentalItems = [],
  now = new Date()
} = {}) {
  const serviceRequirements = (Array.isArray(services) ? services : [])
    .filter((service) => normalizeStatus(service.status) !== "cancelled")
    .map((service) => ({
      id: positiveInteger(service.id),
      service_id: positiveInteger(service.service_id),
      service_name: bookedServiceName(service),
      source_type: String(service.source_type || "standalone_service"),
      source_key: String(service.source_key || ""),
      sort_order: Number(service.sort_order || 0),
      status:
        normalizeStatus(service.status) === "completed"
          ? "completed"
          : "scheduled",
      complete: normalizeStatus(service.status) === "completed",
      completed_at: service.completed_at || null
    }));

  const rentals = (Array.isArray(rentalItems) ? rentalItems : [])
    .map(calculateRentalRequirement)
    .filter((item) => item.quantity > 0);

  const bookingStatus = normalizeStatus(booking.status);
  const deliveryStatus = normalizeStatus(booking.release_status);
  const deliveryComplete = deliveryStatus === "delivered";
  const delivery = {
    required: true,
    complete: deliveryComplete,
    status: deliveryStatus || "pending_release"
  };

  const totalCents = Math.max(
    0,
    moneyToCents(booking.subtotal || booking.amount)
  );
  const paidCents = Math.max(
    0,
    moneyToCents(booking.amount_paid ?? booking.paid_amount)
  );
  const hasStoredBalance =
    booking.balance !== null &&
    booking.balance !== undefined &&
    booking.balance !== "";
  const balanceCents = Math.max(
    0,
    hasStoredBalance
      ? moneyToCents(booking.balance)
      : totalCents - paidCents
  );
  const paymentRequired = totalCents > 0;
  const paymentComplete =
    !paymentRequired ||
    (
      balanceCents <= 0 &&
      (
        normalizeStatus(booking.payment_status) === "paid" ||
        paidCents >= totalCents
      )
    );

  const payment = {
    required: paymentRequired,
    complete: paymentComplete,
    total: totalCents / 100,
    amount_paid: paidCents / 100,
    balance: balanceCents / 100,
    status: normalizeStatus(booking.payment_status) || "unpaid"
  };

  const eventTiming = calculateEventTiming(booking, now);
  const serviceCompleted = serviceRequirements.filter((item) => item.complete).length;
  const rentalCompleted = rentals.filter((item) => item.complete).length;
  const totalCount =
    1 +
    serviceRequirements.length +
    rentals.length +
    (paymentRequired ? 1 : 0) +
    1;
  const completedCount =
    (deliveryComplete ? 1 : 0) +
    serviceCompleted +
    rentalCompleted +
    (paymentRequired && paymentComplete ? 1 : 0) +
    (eventTiming.complete ? 1 : 0);

  const blockers = [];

  if (!deliveryComplete) {
    blockers.push({
      type: "delivery",
      key: "delivery",
      message: "Delivery has not been confirmed."
    });
  }

  serviceRequirements
    .filter((service) => !service.complete)
    .forEach((service) => {
      blockers.push({
        type: "service",
        key: service.source_key,
        message: `${service.service_name} is still scheduled.`
      });
    });

  rentals
    .filter((item) => !item.complete)
    .forEach((item) => {
      const prefix = item.qty_released > 0
        ? `${item.quantity} ${item.item_name} were delivered but have not been fully returned.`
        : `${item.quantity} ${item.item_name} have not completed the delivery and return lifecycle.`;

      blockers.push({
        type: "rental",
        key: String(item.id || item.item_name),
        message: prefix
      });
    });

  if (paymentRequired && !paymentComplete) {
    blockers.push({
      type: "payment",
      key: "payment",
      message: `${peso(payment.balance)} remaining balance must be settled.`
    });
  }

  if (!eventTiming.complete) {
    blockers.push({
      type: "event_timing",
      key: "event_timing",
      message: eventTiming.event_end_date
        ? "The event has not occurred yet."
        : "The event schedule is unavailable."
    });
  }

  const ready =
    completedCount === totalCount &&
    ACTIVE_BOOKING_STATUSES.has(bookingStatus);

  return {
    booking_id: positiveInteger(booking.id),
    booking_code: String(booking.booking_code || ""),
    booking_status: bookingStatus,
    percentage: totalCount > 0
      ? Math.round((completedCount / totalCount) * 100)
      : 0,
    completed_count: completedCount,
    total_count: totalCount,
    ready_to_complete: ready,
    delivery,
    services: {
      completed_count: serviceCompleted,
      total_count: serviceRequirements.length,
      items: serviceRequirements
    },
    rentals: {
      completed_count: rentalCompleted,
      total_count: rentals.length,
      items: rentals
    },
    payment,
    event_timing: eventTiming,
    blockers
  };
}

async function loadBookingRow(connection, bookingId, lock = false) {
  const rows = await transactionQuery(
    connection,
    `SELECT
       id,
       booking_code,
       customer_id,
       package_id,
       package_name,
       customer_selections,
       selected_addons,
       subtotal,
       amount,
       amount_paid,
       paid_amount,
       balance,
       payment_status,
       status,
       release_status,
       DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
       DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date,
       TIME_FORMAT(event_end_time, '%H:%i') AS event_end_time
     FROM bookings
     WHERE id = ?
     LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [bookingId]
  );

  return rows[0] || null;
}

async function calculateBookingFulfillmentInTransaction(
  connection,
  bookingId,
  { lock = false, reconcile = true } = {}
) {
  const booking = await loadBookingRow(connection, bookingId, lock);

  if (!booking) {
    const error = new Error("Booking not found.");
    error.statusCode = 404;
    throw error;
  }

  if (reconcile) {
    await reconcileBookingServiceFulfillmentsInTransaction(
      connection,
      booking
    );
  }

  const lockSql = lock ? " FOR UPDATE" : "";
  const services = await transactionQuery(
    connection,
    `SELECT
       id,
       service_id,
       service_name,
       source_type,
       source_key,
       sort_order,
       status,
       completed_at
     FROM booking_service_fulfillments
     WHERE booking_id = ?
     ORDER BY sort_order ASC, id ASC${lockSql}`,
    [booking.id]
  );

  const rentalItems = await transactionQuery(
    connection,
    `SELECT
       bi.id,
       bi.item_name,
       bi.qty,
       bi.qty_released,
       bi.qty_returned,
       bi.qty_damaged,
       bi.qty_lost,
       bi.release_status,
       bi.return_status
     FROM booking_items bi
     INNER JOIN inventory i
       ON i.id = bi.inventory_id
     WHERE bi.booking_id = ?
       AND LOWER(i.item_type) <> 'for_sale'
     ORDER BY bi.id ASC${lockSql}`,
    [booking.id]
  );

  return calculateBookingFulfillment({
    booking,
    services,
    rentalItems
  });
}

async function getBookingFulfillment(
  bookingId,
  { reconcile = true } = {}
) {
  const normalizedBookingId = positiveInteger(bookingId);

  if (!normalizedBookingId) {
    const error = new Error("Invalid booking id.");
    error.statusCode = 400;
    throw error;
  }

  return withDbTransaction((connection) =>
    calculateBookingFulfillmentInTransaction(
      connection,
      normalizedBookingId,
      { reconcile }
    )
  );
}

function serializeCustomerBookingFulfillment(fulfillment = {}) {
  const services = Array.isArray(fulfillment.services?.items)
    ? fulfillment.services.items
    : [];
  const rentals = Array.isArray(fulfillment.rentals?.items)
    ? fulfillment.rentals.items
    : [];
  const blockers = Array.isArray(fulfillment.blockers)
    ? fulfillment.blockers
    : [];

  return {
    booking_status: String(fulfillment.booking_status || ""),
    percentage: Number(fulfillment.percentage || 0),
    completed_count: Number(fulfillment.completed_count || 0),
    total_count: Number(fulfillment.total_count || 0),
    ready_to_complete: Boolean(fulfillment.ready_to_complete),
    delivery: {
      required: true,
      complete: Boolean(fulfillment.delivery?.complete),
      status: String(fulfillment.delivery?.status || "pending_release")
    },
    services: {
      completed_count: Number(fulfillment.services?.completed_count || 0),
      total_count: Number(fulfillment.services?.total_count || 0),
      items: services.map((service) => ({
        service_name: String(service.service_name || "Booked service"),
        status: String(service.status || "scheduled"),
        complete: Boolean(service.complete)
      }))
    },
    rentals: {
      completed_count: Number(fulfillment.rentals?.completed_count || 0),
      total_count: Number(fulfillment.rentals?.total_count || 0),
      items: rentals.map((item) => ({
        item_name: String(item.item_name || "Rental item"),
        quantity: Number(item.quantity || 0),
        release_status: String(item.release_status || "reserved"),
        return_status: String(item.return_status || "pending_return"),
        complete: Boolean(item.complete)
      }))
    },
    payment: {
      required: Boolean(fulfillment.payment?.required),
      complete: Boolean(fulfillment.payment?.complete),
      balance: Number(fulfillment.payment?.balance || 0),
      status: String(fulfillment.payment?.status || "unpaid")
    },
    event_timing: {
      complete: Boolean(fulfillment.event_timing?.complete),
      label: String(fulfillment.event_timing?.label || "")
    },
    blockers: blockers.map((blocker) => ({
      type: String(blocker.type || "requirement"),
      message: String(blocker.message || "Requirement incomplete.")
    }))
  };
}

function validateServiceTransition({
  bookingStatus,
  serviceStatus,
  action
}) {
  const normalizedBookingStatus = normalizeStatus(bookingStatus);
  const normalizedServiceStatus = normalizeStatus(serviceStatus);

  if (normalizedBookingStatus === "completed" && action === "reopen") {
    return "A service cannot be reopened after the Booking is completed.";
  }

  if (!ACTIVE_BOOKING_STATUSES.has(normalizedBookingStatus)) {
    return "Service fulfillment can only be updated for an active Booking.";
  }

  if (action === "complete" && normalizedServiceStatus === "cancelled") {
    return "A cancelled service fulfillment cannot be completed.";
  }

  return "";
}

async function updateServiceFulfillment({
  bookingId,
  fulfillmentId,
  action,
  actor
}) {
  const normalizedBookingId = positiveInteger(bookingId);
  const normalizedFulfillmentId = positiveInteger(fulfillmentId);

  if (!normalizedBookingId || !normalizedFulfillmentId) {
    const error = new Error("Invalid service fulfillment reference.");
    error.statusCode = 400;
    throw error;
  }

  if (!["complete", "reopen"].includes(action)) {
    throw new Error("Invalid service fulfillment action.");
  }

  return withDbTransaction(async (connection) => {
    const booking = await loadBookingRow(connection, normalizedBookingId, true);

    if (!booking) {
      const error = new Error("Booking not found.");
      error.statusCode = 404;
      throw error;
    }

    await reconcileBookingServiceFulfillmentsInTransaction(connection, booking);

    const rows = await transactionQuery(
      connection,
      `SELECT
         id,
         service_name,
         status
       FROM booking_service_fulfillments
       WHERE id = ?
         AND booking_id = ?
       LIMIT 1
       FOR UPDATE`,
      [normalizedFulfillmentId, normalizedBookingId]
    );

    if (!rows.length) {
      const error = new Error("Service fulfillment not found.");
      error.statusCode = 404;
      throw error;
    }

    const fulfillment = rows[0];
    const transitionError = validateServiceTransition({
      bookingStatus: booking.status,
      serviceStatus: fulfillment.status,
      action
    });

    if (transitionError) {
      const error = new Error(transitionError);
      error.statusCode = 409;
      throw error;
    }

    const targetStatus = action === "complete" ? "completed" : "scheduled";
    const alreadyApplied = normalizeStatus(fulfillment.status) === targetStatus;

    if (!alreadyApplied) {
      if (action === "complete") {
        await transactionQuery(
          connection,
          `UPDATE booking_service_fulfillments
           SET
             status = 'completed',
             completed_at = NOW(),
             completed_by_user_id = ?,
             completed_by_name = ?
           WHERE id = ?
             AND booking_id = ?
             AND status = 'scheduled'`,
          [actor.id, actor.name, normalizedFulfillmentId, normalizedBookingId]
        );
      } else {
        await transactionQuery(
          connection,
          `UPDATE booking_service_fulfillments
           SET
             status = 'scheduled',
             completed_at = NULL,
             completed_by_user_id = NULL,
             completed_by_name = NULL
           WHERE id = ?
             AND booking_id = ?
             AND status = 'completed'`,
          [normalizedFulfillmentId, normalizedBookingId]
        );
      }
    }

    const fulfillmentState = await calculateBookingFulfillmentInTransaction(
      connection,
      normalizedBookingId,
      { lock: false, reconcile: false }
    );

    return {
      booking,
      fulfillment: {
        id: normalizedFulfillmentId,
        service_name: fulfillment.service_name,
        status: targetStatus
      },
      changed: !alreadyApplied,
      state: fulfillmentState
    };
  });
}

async function completeBooking({ bookingId }) {
  const normalizedBookingId = positiveInteger(bookingId);

  if (!normalizedBookingId) {
    const error = new Error("Invalid booking id.");
    error.statusCode = 400;
    throw error;
  }

  return withDbTransaction(async (connection) => {
    const booking = await loadBookingRow(connection, normalizedBookingId, true);

    if (!booking) {
      const error = new Error("Booking not found.");
      error.statusCode = 404;
      throw error;
    }

    if (normalizeStatus(booking.status) === "completed") {
      return {
        booking,
        changed: false,
        state: await calculateBookingFulfillmentInTransaction(
          connection,
          normalizedBookingId,
          { reconcile: false }
        )
      };
    }

    if (!ACTIVE_BOOKING_STATUSES.has(normalizeStatus(booking.status))) {
      const error = new Error(
        "Only an active Booking can be completed."
      );
      error.statusCode = 409;
      throw error;
    }

    const state = await calculateBookingFulfillmentInTransaction(
      connection,
      normalizedBookingId,
      { lock: true, reconcile: true }
    );

    if (!state.ready_to_complete) {
      const error = new Error(
        "This Booking still has fulfillment requirements to complete."
      );
      error.statusCode = 409;
      error.fulfillment = state;
      throw error;
    }

    await transactionQuery(
      connection,
      `UPDATE bookings
       SET status = 'completed'
       WHERE id = ?
         AND status IN ('pending', 'confirmed')`,
      [normalizedBookingId]
    );

    return {
      booking,
      changed: true,
      state: {
        ...state,
        booking_status: "completed",
        ready_to_complete: false
      }
    };
  });
}

module.exports = {
  assertPostEventFulfillmentAvailable,
  buildBookedServiceFulfillmentSources,
  bookedServiceSourcesFromBooking,
  calculateBookingFulfillment,
  calculateEventTiming,
  calculateRentalRequirement,
  completeBooking,
  getBookingFulfillment,
  initializeBookingServiceFulfillmentsInTransaction,
  reconcileBookingServiceFulfillmentsInTransaction,
  serializeCustomerBookingFulfillment,
  updateServiceFulfillment,
  validateServiceTransition
};
