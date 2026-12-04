const axios = require("axios");

const PAYMONGO_API_BASE_URL =
  "https://api.paymongo.com/v1";

const PAYMONGO_REQUEST_TIMEOUT_MS = 20000;
const PAYMONGO_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

function classifyPayMongoCreationFailure(
  error,
  { requestStarted = false, sessionCreated = false } = {}
) {
  if (sessionCreated) return "session_created";
  if (!requestStarted) return "definitive";

  const status = Number(error?.response?.status || 0);
  // PayMongo can return 409 while the first request for an idempotency key is
  // still being processed. That response does not prove non-creation.
  if ([408, 409, 425, 429].includes(status)) return "ambiguous";
  return status >= 400 && status < 500
    ? "definitive"
    : "ambiguous";
}

function getPayMongoAuthHeader() {
  const secretKey =
    process.env.PAYMONGO_SECRET_KEY;

  return (
    "Basic " +
    Buffer
      .from(secretKey + ":")
      .toString("base64")
  );
}

async function createPayMongoCheckoutSession({
  lineItems,
  description,
  successUrl,
  cancelUrl,
  metadata,
  idempotencyKey
}) {
  const trustedIdempotencyKey = String(idempotencyKey || "").trim();
  if (!trustedIdempotencyKey) {
    throw Object.assign(
      new Error("A stable PayMongo idempotency key is required."),
      { code: "PAYMONGO_IDEMPOTENCY_KEY_REQUIRED" }
    );
  }
  const response = await axios.post(
    `${PAYMONGO_API_BASE_URL}/checkout_sessions`,
    {
      data: {
        attributes: {
          line_items:
            lineItems.filter(
              (item) =>
                Number(
                  item.amount || 0
                ) > 0
            ),

          payment_method_types: [
            "gcash"
          ],

          send_email_receipt:
            false,

          show_description:
            true,

          show_line_items:
            true,

          description,

          success_url:
            successUrl,

          cancel_url:
            cancelUrl,

          metadata
        }
      }
    },
    {
      timeout: PAYMONGO_REQUEST_TIMEOUT_MS,

      headers: {
        accept:
          "application/json",

        "content-type":
          "application/json",

        authorization:
          getPayMongoAuthHeader(),

        "Idempotency-Key":
          trustedIdempotencyKey
      }
    }
  );

  const session =
    response.data?.data;

  if (
    !session?.id ||
    !session?.attributes
      ?.checkout_url
  ) {
    throw new Error(
      "PayMongo did not return a checkout session."
    );
  }

  return {
    checkoutId:
      session.id,

    checkoutUrl:
      session.attributes
        .checkout_url
  };
}

function payMongoRequestConfig() {
  return {
    timeout: PAYMONGO_REQUEST_TIMEOUT_MS,

    headers: {
      accept: "application/json",
      authorization: getPayMongoAuthHeader()
    }
  };
}

async function retrievePayMongoCheckoutSession(
  checkoutSessionId
) {
  const id = String(checkoutSessionId || "").trim();
  if (!id) {
    throw new Error("PayMongo checkout session ID is required.");
  }

  const response = await axios.get(
    `${PAYMONGO_API_BASE_URL}/checkout_sessions/${encodeURIComponent(id)}`,
    payMongoRequestConfig()
  );

  const session = response.data?.data;
  if (!session?.id || !session?.attributes) {
    throw new Error("PayMongo did not return a checkout session.");
  }

  return session;
}

async function expirePayMongoCheckoutSession(
  checkoutSessionId
) {
  const id = String(checkoutSessionId || "").trim();
  if (!id) {
    throw new Error("PayMongo checkout session ID is required.");
  }

  let response;
  try {
    response = await axios.post(
      `${PAYMONGO_API_BASE_URL}/checkout_sessions/${encodeURIComponent(id)}/expire`,
      {},
      {
        ...payMongoRequestConfig(),
        headers: {
          ...payMongoRequestConfig().headers,
          "content-type": "application/json"
        }
      }
    );
  } catch (error) {
    if (Number(error?.response?.status || 0) === 400) {
      const current = await retrievePayMongoCheckoutSession(id);
      if (String(current.attributes?.status || "").toLowerCase() === "expired") {
        return current;
      }
    }
    throw error;
  }

  const session = response.data?.data;
  if (!session?.id || !session?.attributes) {
    throw new Error("PayMongo did not confirm checkout session expiration.");
  }

  return session;
}

module.exports = {
  PAYMONGO_IDEMPOTENCY_WINDOW_MS,
  classifyPayMongoCreationFailure,
  createPayMongoCheckoutSession,
  retrievePayMongoCheckoutSession,
  expirePayMongoCheckoutSession
};
