const {
  getTrustedCustomPackageIdentity
} = require("../booking/customer-booking-display");

const OPERATIONAL_SOURCE_CATEGORIES = Object.freeze([
  "Packages",
  "Rentals / Services",
  "Custom Packages",
  "Combined Checkouts",
  "Sales Orders"
]);

const OPERATIONAL_SOURCE = Object.freeze({
  PACKAGES: "Packages",
  RENTALS_SERVICES: "Rentals / Services",
  CUSTOM_PACKAGES: "Custom Packages",
  COMBINED_CHECKOUTS: "Combined Checkouts",
  SALES_ORDERS: "Sales Orders"
});

function numeric(value) {
  const result = Number(value || 0);
  return Number.isFinite(result) ? result : 0;
}

function firstNumber(record = {}, keys = []) {
  for (const key of keys) {
    const value = numeric(record[key]);
    if (value) return value;
  }
  return 0;
}

function bookingIdFor(record = {}) {
  return firstNumber(record, [
    "linked_booking_id",
    "booking_id",
    "booking_record_id",
    ...(record.record_type === "booking" ? ["id"] : [])
  ]);
}

function salesOrderIdFor(record = {}) {
  return firstNumber(record, [
    "linked_sales_order_id",
    "sales_order_id",
    "sales_order_record_id",
    ...(record.record_type === "sales_order" ? ["id"] : [])
  ]);
}

function trustedBookingSelections(record = {}) {
  return record.linked_booking_customer_selections ||
    record.booking_customer_selections ||
    record.customer_selections ||
    "";
}

function hasTrustedCustomPackageOrigin(record = {}) {
  return Boolean(getTrustedCustomPackageIdentity({
    customer_selections: trustedBookingSelections(record)
  }));
}

function hasTrustedCombinedCheckout(record = {}) {
  return Boolean(
    numeric(record.checkout_group_id) &&
    bookingIdFor(record) &&
    salesOrderIdFor(record)
  );
}

function hasTrustedBasePackage(record = {}) {
  return Boolean(firstNumber(record, [
    "linked_booking_package_id",
    "booking_package_id",
    "package_id"
  ]));
}

function classifyOperationalSource(record = {}) {
  if (hasTrustedCustomPackageOrigin(record)) {
    return OPERATIONAL_SOURCE.CUSTOM_PACKAGES;
  }
  if (hasTrustedCombinedCheckout(record)) {
    return OPERATIONAL_SOURCE.COMBINED_CHECKOUTS;
  }
  if (bookingIdFor(record) && hasTrustedBasePackage(record)) {
    return OPERATIONAL_SOURCE.PACKAGES;
  }
  if (bookingIdFor(record)) {
    return OPERATIONAL_SOURCE.RENTALS_SERVICES;
  }
  return OPERATIONAL_SOURCE.SALES_ORDERS;
}

function withOperationalSourceCategory(record = {}) {
  const sourceCategory = classifyOperationalSource(record);
  return {
    ...record,
    source_category: sourceCategory,
    source_label: sourceCategory,
    category_label: sourceCategory
  };
}

function buildOperationalSourceSqlCase({
  bookingId = "NULL",
  salesOrderId = "NULL",
  checkoutGroupId = "NULL",
  linkedBookingId = "NULL",
  linkedSalesOrderId = "NULL",
  bookingPackageId = "NULL",
  bookingSelections = "NULL"
} = {}) {
  const safeSelections = `CASE
    WHEN JSON_VALID(COALESCE(${bookingSelections}, '{}')) THEN COALESCE(${bookingSelections}, '{}')
    ELSE '{}'
  END`;
  const trustedCustomPackage = `(
    JSON_UNQUOTE(JSON_EXTRACT(${safeSelections}, '$._trusted_transaction_identity.booking_origin')) = 'custom_package_builder'
    AND JSON_UNQUOTE(JSON_EXTRACT(${safeSelections}, '$._trusted_transaction_identity.display_title')) = 'Custom Package'
  )`;
  const trustedBookingId = `COALESCE(${linkedBookingId}, ${bookingId})`;
  const trustedSalesOrderId = `COALESCE(${linkedSalesOrderId}, ${salesOrderId})`;

  return `CASE
    WHEN ${trustedCustomPackage} THEN '${OPERATIONAL_SOURCE.CUSTOM_PACKAGES}'
    WHEN ${checkoutGroupId} IS NOT NULL
      AND ${trustedBookingId} IS NOT NULL
      AND ${trustedSalesOrderId} IS NOT NULL
      THEN '${OPERATIONAL_SOURCE.COMBINED_CHECKOUTS}'
    WHEN ${trustedBookingId} IS NOT NULL
      AND COALESCE(${bookingPackageId}, 0) <> 0
      THEN '${OPERATIONAL_SOURCE.PACKAGES}'
    WHEN ${trustedBookingId} IS NOT NULL THEN '${OPERATIONAL_SOURCE.RENTALS_SERVICES}'
    ELSE '${OPERATIONAL_SOURCE.SALES_ORDERS}'
  END`;
}

module.exports = {
  OPERATIONAL_SOURCE,
  OPERATIONAL_SOURCE_CATEGORIES,
  classifyOperationalSource,
  withOperationalSourceCategory,
  hasTrustedCustomPackageOrigin,
  hasTrustedCombinedCheckout,
  buildOperationalSourceSqlCase
};
