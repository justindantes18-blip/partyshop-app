const crypto = require("crypto");

function normalizeCheckoutAttemptKey(
  value
) {
  const key =
    String(value || "").trim();

  if (
    key.length < 20 ||
    key.length > 100 ||
    !/^[a-zA-Z0-9_-]+$/.test(
      key
    )
  ) {
    throw Object.assign(
      new Error(
        "A valid checkout attempt key is required."
      ),
      {
        statusCode: 400
      }
    );
  }

  return key;
}

function normalizeCheckoutHashValue(
  value,
  key = ""
) {
  const ignored = new Set([
    "price",
    "unit_price",
    "subtotal",
    "amount",
    "total",
    "total_amount",
    "totals",
    "booking_required_now",
    "sales_required_now",
    "required_payment_now",
    "remaining_booking_balance",
    "customer_name",
    "item_name",
    "service_name",
    "category"
  ]);

  if (
    ignored.has(
      String(key).toLowerCase()
    )
  ) {
    return undefined;
  }

  if (Array.isArray(value)) {
    return value
      .map(
        (item) =>
          normalizeCheckoutHashValue(
            item
          )
      )
      .filter(
        (item) =>
          item !== undefined
      )
      .sort(
        (a, b) =>
          JSON.stringify(a)
            .localeCompare(
              JSON.stringify(b)
            )
      );
  }

  if (
    value &&
    typeof value === "object"
  ) {
    return Object.keys(value)
      .sort()
      .reduce(
        (
          result,
          childKey
        ) => {
          const normalized =
            normalizeCheckoutHashValue(
              value[childKey],
              childKey
            );

          if (
            normalized !==
            undefined
          ) {
            result[childKey] =
              normalized;
          }

          return result;
        },
        {}
      );
  }

  if (
    typeof value === "string"
  ) {
    return value.trim();
  }

  return value == null
    ? null
    : value;
}

function buildCheckoutRequestHash({
  customerId,
  checkoutMode,
  payload
}) {
  const normalized =
    normalizeCheckoutHashValue({
      customer_id:
        Number(customerId),

      checkout_mode:
        String(
          checkoutMode || ""
        ).toLowerCase(),

      payload
    });

  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify(normalized)
    )
    .digest("hex");
}

function parseCheckoutAttemptJson(
  value,
  fallback = null
) {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function checkoutAttemptResponse(
  attempt
) {
  const stored =
    parseCheckoutAttemptJson(
      attempt?.response_json,
      {}
    ) || {};

  return {
    ...stored,

    booking_id:
      stored.booking_id ||
      Number(
        attempt?.booking_id || 0
      ) ||
      null,

    sales_order_id:
      stored.sales_order_id ||
      Number(
        attempt?.sales_order_id ||
        0
      ) ||
      null,

    checkout_group_id:
      stored.checkout_group_id ||
      Number(
        attempt
          ?.checkout_group_id ||
        0
      ) ||
      null,

    checkout_url:
      attempt?.checkout_url ||
      stored.checkout_url ||
      null,

    checkout_id:
      attempt
        ?.paymongo_checkout_id ||
      stored.checkout_id ||
      null,

    trusted_totals:
      parseCheckoutAttemptJson(
        attempt
          ?.trusted_totals_json,
        stored.trusted_totals ||
          {}
      ) || {}
  };
}

module.exports = {
  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  parseCheckoutAttemptJson,
  checkoutAttemptResponse
};