const crypto = require("crypto");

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
  createQrActionError,
  createBookingQrToken
};
