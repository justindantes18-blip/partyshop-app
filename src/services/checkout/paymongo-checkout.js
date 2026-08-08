const axios = require("axios");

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
  metadata
}) {
  const response = await axios.post(
    "https://api.paymongo.com/v1/checkout_sessions",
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
      headers: {
        accept:
          "application/json",

        "content-type":
          "application/json",

        authorization:
          getPayMongoAuthHeader()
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

module.exports = {
  createPayMongoCheckoutSession
};