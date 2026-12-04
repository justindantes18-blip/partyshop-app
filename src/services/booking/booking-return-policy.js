const {
  addDaysToDateOnly,
  normalizeDateOnly
} = require("../../utils/shared/date-time");

const RENTAL_RETURN_METHODS = Object.freeze([
  "customer_return",
  "staff_pickup"
]);

const RENTAL_ITEM_TYPES = new Set([
  "for_rent",
  "event_addon"
]);

function normalizeRentalReturnMethod(value) {
  const method = String(value || "").trim().toLowerCase();

  return RENTAL_RETURN_METHODS.includes(method)
    ? method
    : "";
}

function trustedBookingHasRentals(...itemGroups) {
  return itemGroups
    .flatMap(items => Array.isArray(items) ? items : [])
    .some(item => RENTAL_ITEM_TYPES.has(
      String(item?.item_type || "").trim().toLowerCase()
    ));
}

function rentalReturnPolicyError(message) {
  return Object.assign(new Error(message), {
    statusCode: 400,
    code: "INVALID_RENTAL_RETURN_METHOD"
  });
}

function deriveTrustedRentalReturnSchedule({
  eventEndDate,
  rentalReturnMethod,
  trustedBookingItems = [],
  trustedEventAddons = []
} = {}) {
  const hasRentals = trustedBookingHasRentals(
    trustedBookingItems,
    trustedEventAddons
  );

  if (!hasRentals) {
    return {
      hasRentals: false,
      rentalReturnMethod: null,
      rentalReturnDate: null,
      rentalReturnTime: null,
      rentalPickupDate: null,
      rentalPickupWindowStart: null,
      rentalPickupWindowEnd: null
    };
  }

  const endDate = normalizeDateOnly(eventEndDate);
  if (!endDate) {
    throw rentalReturnPolicyError(
      "A valid event end date is required for rental recovery."
    );
  }

  const method = normalizeRentalReturnMethod(rentalReturnMethod);
  if (!method) {
    throw rentalReturnPolicyError(
      "Choose Return to Store or Staff Pickup for the rental items."
    );
  }

  const recoveryDate = addDaysToDateOnly(endDate, 1);

  if (method === "staff_pickup") {
    return {
      hasRentals: true,
      rentalReturnMethod: method,
      rentalReturnDate: null,
      rentalReturnTime: null,
      rentalPickupDate: recoveryDate,
      rentalPickupWindowStart: "08:30:00",
      rentalPickupWindowEnd: "09:00:00"
    };
  }

  return {
    hasRentals: true,
    rentalReturnMethod: method,
    rentalReturnDate: recoveryDate,
    rentalReturnTime: "09:00:00",
    rentalPickupDate: null,
    rentalPickupWindowStart: null,
    rentalPickupWindowEnd: null
  };
}

function getTrustedRentalRecoverySchedule(booking = {}) {
  const method = normalizeRentalReturnMethod(
    booking.rental_return_method
  );

  if (method === "staff_pickup") {
    return {
      method,
      date: normalizeDateOnly(booking.rental_pickup_date),
      time: "",
      windowStart: String(booking.rental_pickup_window_start || "").slice(0, 8),
      windowEnd: String(booking.rental_pickup_window_end || "").slice(0, 8)
    };
  }

  return {
    method: method || null,
    date: normalizeDateOnly(booking.rental_return_date),
    time: String(booking.rental_return_time || "").slice(0, 8),
    windowStart: "",
    windowEnd: ""
  };
}

module.exports = {
  RENTAL_RETURN_METHODS,
  normalizeRentalReturnMethod,
  trustedBookingHasRentals,
  deriveTrustedRentalReturnSchedule,
  getTrustedRentalRecoverySchedule
};
