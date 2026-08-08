function parseBookingJsonValue(
  value,
  fallback
) {
  if (
    value == null ||
    value === ""
  ) {
    return fallback;
  }

  if (
    typeof value !== "string"
  ) {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

module.exports = {
  parseBookingJsonValue
};