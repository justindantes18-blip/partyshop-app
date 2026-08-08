const crypto = require("crypto");

const {
  createBoundedRequestLimiter,
  requestIpKey
} = require("./rate-limit");

const QR_ROUTE_WINDOW_MS =
  15 * 60 * 1000;

const INVALID_QR_MESSAGE =
  "Invalid or unavailable QR code.";

const QR_RATE_LIMIT_MESSAGE =
  "Too many verification attempts. Please try again later.";

function normalizeQrToken(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function isValidQrToken(value) {
  return /^[a-f0-9]{64}$/.test(
    normalizeQrToken(value)
  );
}

function preventQrResponseCaching(
  req,
  res,
  next
) {
  res.set(
    "Cache-Control",
    "no-store"
  );

  res.set(
    "Pragma",
    "no-cache"
  );

  next();
}

function requireValidQrToken(
  req,
  res,
  next
) {
  const token =
    normalizeQrToken(
      req.params?.token
    );

  if (!isValidQrToken(token)) {
    return res
      .status(404)
      .json({
        message:
          INVALID_QR_MESSAGE
      });
  }

  req.qrToken = token;

  next();
}

function qrTokenFingerprint(value) {
  return crypto
    .createHash("sha256")
    .update(
      normalizeQrToken(value)
    )
    .digest("hex");
}

const qrLookupIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      QR_ROUTE_WINDOW_MS,

    maxRequests: 60,

    keyForRequest: (req) =>
      `qr-lookup-ip:${requestIpKey(req)}`,

    message:
      QR_RATE_LIMIT_MESSAGE
  });

const qrActionIpLimiter =
  createBoundedRequestLimiter({
    windowMs:
      QR_ROUTE_WINDOW_MS,

    maxRequests: 10,

    keyForRequest: (req) =>
      `qr-action-ip:${requestIpKey(req)}`,

    message:
      QR_RATE_LIMIT_MESSAGE
  });

const qrActionTokenLimiter =
  createBoundedRequestLimiter({
    windowMs:
      QR_ROUTE_WINDOW_MS,

    maxRequests: 5,

    keyForRequest: (req) =>
      (
        `qr-action-token:` +
        `${requestIpKey(req)}:` +
        `${qrTokenFingerprint(
          req.params?.token
        )}`
      ),

    message:
      QR_RATE_LIMIT_MESSAGE
  });

module.exports = {
  INVALID_QR_MESSAGE,
  preventQrResponseCaching,
  requireValidQrToken,
  qrLookupIpLimiter,
  qrActionIpLimiter,
  qrActionTokenLimiter
};