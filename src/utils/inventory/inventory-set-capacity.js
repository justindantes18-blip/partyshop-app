function normalizeInventorySetCapacity(
  value
) {
  /*
   * Recommendation logic may scale
   * pax-based sets by this value.
   *
   * Null sets remain fixed or
   * user-adjustable and must never
   * infer capacity from text.
   */
  if (
    value === undefined ||
    value === null ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const rawValue =
    String(value).trim();

  const normalizedValue =
    Number(rawValue);

  if (
    !/^\d+$/.test(rawValue) ||
    !Number.isInteger(
      normalizedValue
    ) ||
    normalizedValue < 1 ||
    normalizedValue > 100000
  ) {
    throw Object.assign(
      new Error(
        "Guest Capacity per Set must be a positive whole number."
      ),
      {
        statusCode: 400
      }
    );
  }

  return normalizedValue;
}

module.exports = {
  normalizeInventorySetCapacity
};