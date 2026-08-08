function parseJsonArrayField(
  value,
  fieldName
) {
  if (Array.isArray(value)) {
    return value;
  }

  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return [];
  }

  let parsed;

  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(
      `${fieldName} must be valid JSON.`
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error(
      `${fieldName} must be an array.`
    );
  }

  return parsed;
}

module.exports = {
  parseJsonArrayField
};