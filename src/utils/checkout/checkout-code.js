const crypto = require("crypto");

function createCheckoutCode(
  prefix = "CHK"
) {
  return (
    `${prefix}-` +
    `${Date.now()
      .toString(36)
      .toUpperCase()}-` +
    `${crypto
      .randomBytes(4)
      .toString("hex")
      .toUpperCase()}`
  );
}

module.exports = {
  createCheckoutCode
};