const { verifiedPaymentFacts } = require("../../services/checkout/provider-payment-facts");
const express = require("express");
const crypto = require("crypto");

const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

function timingSafeHexEqual(expectedHex, receivedHex) {
  const expected = String(expectedHex || "").trim().toLowerCase();
  const received = String(receivedHex || "").trim().toLowerCase();

  if (
    !/^[a-f0-9]+$/.test(expected) ||
    !/^[a-f0-9]+$/.test(received)
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected, "hex");
  const receivedBuffer = Buffer.from(received, "hex");

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    receivedBuffer
  );
}

function verifyPayMongoWebhookSignature(req) {
  const webhookSecret = String(
    process.env.PAYMONGO_WEBHOOK_SECRET || ""
  ).trim();

  const signatureHeader = String(
    req.get("Paymongo-Signature") || ""
  ).trim();

  if (
    !webhookSecret ||
    !signatureHeader ||
    !Buffer.isBuffer(req.rawBody)
  ) {
    return false;
  }

  const signatureParts = {};

  for (const part of signatureHeader.split(",")) {
    const separatorIndex = part.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = part
      .slice(0, separatorIndex)
      .trim();

    const value = part
      .slice(separatorIndex + 1)
      .trim();

    signatureParts[key] = value;
  }

  const timestamp = String(
    signatureParts.t || ""
  ).trim();

  const testSignature = String(
    signatureParts.te || ""
  ).trim();

  const liveSignature = String(
    signatureParts.li || ""
  ).trim();

  if (
    !timestamp ||
    (!testSignature && !liveSignature)
  ) {
    return false;
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, "utf8"),
    req.rawBody
  ]);

  const expectedSignature = crypto
    .createHmac("sha256", webhookSecret)
    .update(signedPayload)
    .digest("hex");

  return (
    timingSafeHexEqual(
      expectedSignature,
      testSignature
    ) ||
    timingSafeHexEqual(
      expectedSignature,
      liveSignature
    )
  );
}

function getPayMongoWebhookEventKey({
  event,
  eventType,
  paymentId,
  checkoutSessionId,
  rawBody
} = {}) {
  const eventId = String(event?.id || "").trim();

  if (eventId) {
    return `event:${eventId}`;
  }

  const normalizedEventType =
    String(eventType || "").trim();

  const normalizedPaymentId =
    String(paymentId || "").trim();

  if (
    normalizedEventType &&
    normalizedPaymentId
  ) {
    return `payment:${normalizedEventType}:${normalizedPaymentId}`;
  }

  const normalizedCheckoutSessionId =
    String(checkoutSessionId || "").trim();

  if (
    normalizedEventType &&
    normalizedCheckoutSessionId
  ) {
    return `checkout:${normalizedEventType}:${normalizedCheckoutSessionId}`;
  }

  if (
    Buffer.isBuffer(rawBody) ||
    typeof rawBody === "string"
  ) {
    const hash = crypto
      .createHash("sha256")
      .update(rawBody)
      .digest("hex");

    return `body:${hash}`;
  }

  return null;
}

function createPayMongoWebhookRoutes({
  paymongoWebhookStorageReady,
  getPaymongoWebhookStorageError,
  finalizeCombinedCheckoutPayment,
  finalizeSalesOrderPayment,
  finalizeBookingPayment
}) {
  const router = express.Router();

  async function claimPayMongoWebhookEvent({
    eventKey,
    eventType,
    paymentId = null,
    checkoutSessionId = null
  }) {
    await paymongoWebhookStorageReady;

    const paymongoWebhookStorageError =
      getPaymongoWebhookStorageError();

    if (paymongoWebhookStorageError) {
      throw paymongoWebhookStorageError;
    }

    try {
      await dbQuery(
        `INSERT INTO paymongo_webhook_events
         (event_key, event_type, payment_id, checkout_session_id, status)
         VALUES (?, ?, ?, ?, 'processing')`,
        [
          eventKey,
          eventType,
          paymentId,
          checkoutSessionId
        ]
      );

      return {
        claimed: true,
        state: "new"
      };
    } catch (error) {
      if (error?.code !== "ER_DUP_ENTRY") {
        throw error;
      }

      const rows = await dbQuery(
        `SELECT status
         FROM paymongo_webhook_events
         WHERE event_key = ?
         LIMIT 1`,
        [eventKey]
      );

      if (!rows.length) {
        throw new Error(
          "Duplicate webhook event claim could not be found."
        );
      }

      const status = String(
        rows[0].status || ""
      ).trim().toLowerCase();

      if (status === "processed") {
        return {
          claimed: false,
          state: "processed"
        };
      }

      if (status === "processing") {
        return {
          claimed: false,
          state: "processing"
        };
      }

      throw new Error(
        "Webhook event has an unsupported processing status."
      );
    }
  }

  async function markPayMongoWebhookProcessed(eventKey) {
    const result = await dbQuery(
      `UPDATE paymongo_webhook_events
       SET status = 'processed', processed_at = NOW()
       WHERE event_key = ? AND status = 'processing'`,
      [eventKey]
    );

    if (Number(result?.affectedRows || 0) !== 1) {
      throw new Error(
        "Webhook event could not be marked as processed."
      );
    }
  }

  async function releasePayMongoWebhookEvent(eventKey) {
    await dbQuery(
      `DELETE FROM paymongo_webhook_events
       WHERE event_key = ? AND status = 'processing'`,
      [eventKey]
    );
  }

  router.post("/paymongo/webhook", async (req, res) => {
    if (!process.env.PAYMONGO_WEBHOOK_SECRET) {
      console.error(
        "PAYMONGO_WEBHOOK_SECRET is missing from .env"
      );

      return res.status(500).json({
        message:
          "Webhook verification is not configured."
      });
    }

    if (!verifyPayMongoWebhookSignature(req)) {
      return res.status(401).json({
        message:
          "Invalid PayMongo webhook signature."
      });
    }

    let claimedEventKey = null;

    try {
      const event = req.body?.data;
      const eventType = event?.attributes?.type;

      if (!eventType) {
        return res.status(400).json({
          message:
            "Invalid PayMongo webhook payload"
        });
      }

      if (eventType === 'payment.refund.updated') {
        await require('../../services/finance/refund-requests').handleRefundWebhook(event.attributes.data || {});
        return res.json({ message: 'Refund event reconciled' });
      }

      if (
        eventType !==
        "checkout_session.payment.paid"
      ) {
        return res.status(200).json({
          message: "ignored"
        });
      }

      const paymentData =
        event?.attributes?.data || {};

      const sessionAttributes =
        paymentData?.attributes || {};

      const payments =
        Array.isArray(
          sessionAttributes?.payments
        )
          ? sessionAttributes.payments
          : [];

      const firstPayment = payments.find(payment => String(payment?.attributes?.status || "").toLowerCase() === "paid") || payments[0] || {};
      const providerFacts = verifiedPaymentFacts(firstPayment);

      const firstPaymentAttrs =
        firstPayment?.attributes || {};

      const paymentMetadata =
        firstPaymentAttrs?.metadata ||
        sessionAttributes?.metadata ||
        {};

      const checkoutSessionId =
        paymentData?.id || null;

      const bookingIdFromMetadata =
        paymentMetadata?.booking_id
          ? Number(
              paymentMetadata.booking_id
            )
          : null;

      const salesOrderIdFromMetadata =
        paymentMetadata?.sales_order_id
          ? Number(
              paymentMetadata.sales_order_id
            )
          : null;

      const checkoutGroupIdFromMetadata =
        paymentMetadata?.checkout_group_id
          ? Number(
              paymentMetadata.checkout_group_id
            )
          : null;

      const paymongoPaymentId =
        firstPayment?.id || null;

      const paidAmount =
        Number(
          firstPaymentAttrs?.amount || 0
        ) / 100;

      const eventKey =
        getPayMongoWebhookEventKey({
          event,
          eventType,
          paymentId:
            paymongoPaymentId,
          checkoutSessionId,
          rawBody:
            req.rawBody
        });

      if (!eventKey) {
        return res.status(400).json({
          message:
            "Unable to identify PayMongo webhook event."
        });
      }

      const claim =
        await claimPayMongoWebhookEvent({
          eventKey,
          eventType,
          paymentId:
            paymongoPaymentId,
          checkoutSessionId
        });

      if (
        !claim.claimed &&
        claim.state === "processed"
      ) {
        return res.status(200).json({
          message:
            "Webhook event already processed."
        });
      }

      if (
        !claim.claimed &&
        claim.state === "processing"
      ) {
        res.set(
          "Retry-After",
          "5"
        );

        return res.status(503).json({
          message:
            "Webhook event is already processing."
        });
      }

      claimedEventKey =
        eventKey;

      if (
        paymentMetadata?.payment_for ===
        "combined_checkout"
      ) {
        await finalizeCombinedCheckoutPayment({
          checkoutGroupId:
            checkoutGroupIdFromMetadata,
          checkoutSessionId,
          paymongoPaymentId,
          paidAmount,
          ...providerFacts
        });

        await markPayMongoWebhookProcessed(
          claimedEventKey
        );

        return res.status(200).json({
          message:
            "Combined checkout payment processed."
        });
      }

      if (
        paymentMetadata?.payment_for ===
          "sales_order" ||
        salesOrderIdFromMetadata
      ) {
        await finalizeSalesOrderPayment({
          salesOrderId:
            salesOrderIdFromMetadata,
          checkoutSessionId,
          paymongoPaymentId,
          paidAmount,
          ...providerFacts
        });

        await markPayMongoWebhookProcessed(
          claimedEventKey
        );

        return res.status(200).json({
          message:
            "Sales order payment processed."
        });
      }

      await finalizeBookingPayment({
        bookingId:
          bookingIdFromMetadata,
        checkoutSessionId,
        paymongoPaymentId,
        paidAmount,
        ...providerFacts,
        paymentType:
          paymentMetadata?.payment_type ||
          "downpayment"
      });

      await markPayMongoWebhookProcessed(
        claimedEventKey
      );

      return res.status(200).json({
        message:
          "Booking payment processed."
      });
    } catch (error) {
      if (claimedEventKey) {
        try {
          await releasePayMongoWebhookEvent(
            claimedEventKey
          );
        } catch (cleanupError) {
          logServerError(
            "release PayMongo webhook claim",
            cleanupError
          );
        }
      }

      logServerError(
        "process PayMongo webhook",
        error
      );

      return res.status(500).json({
        message:
          "Webhook processing failed."
      });
    }
  });

  return router;
}

module.exports = {
  createPayMongoWebhookRoutes
};
