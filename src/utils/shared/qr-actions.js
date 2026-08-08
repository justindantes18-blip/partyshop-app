const crypto = require("crypto");

function verifyStaffScanPin(
  submittedValue
) {
  const expectedPin = String(
    process.env.STAFF_SCAN_PIN || ""
  ).trim();

  if (!expectedPin) {
    console.error(
      "Staff scan authorization is not configured."
    );

    return {
      ok: false,
      statusCode: 503,

      message:
        "Verification service is temporarily unavailable."
    };
  }

  const submittedPin = String(
    submittedValue || ""
  ).trim();

  if (!submittedPin) {
    return {
      ok: false,
      statusCode: 403,

      message:
        "Unable to authorize this staff action."
    };
  }

  const expectedDigest = crypto
    .createHash("sha256")
    .update(expectedPin)
    .digest();

  const submittedDigest = crypto
    .createHash("sha256")
    .update(submittedPin)
    .digest();

  const ok = crypto.timingSafeEqual(
    expectedDigest,
    submittedDigest
  );

  return ok
    ? {
        ok: true
      }
    : {
        ok: false,
        statusCode: 403,

        message:
          "Unable to authorize this staff action."
      };
}

function normalizeStaffActorName(
  value
) {
  const name = String(
    value || ""
  ).trim();

  if (
    !name ||
    name.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(
      name
    )
  ) {
    return "";
  }

  return name;
}

function createQrActionError(
  statusCode,
  message
) {
  const error =
    new Error(message);

  error.statusCode =
    statusCode;

  error.isPublicQrError =
    true;

  return error;
}

function createBookingQrToken() {
  return crypto.randomBytes(32).toString("hex");
}

module.exports = {
  verifyStaffScanPin,
  normalizeStaffActorName,
  createQrActionError,
  createBookingQrToken
};