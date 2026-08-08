function normalizeDatabaseFlag(
  value,
  defaultValue = 0
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return defaultValue
      ? 1
      : 0;
  }

  return [
    "1",
    "true",
    "yes",
    "on"
  ].includes(
    String(value)
      .trim()
      .toLowerCase()
  )
    ? 1
    : 0;
}

function normalizeStrictDatabaseFlag(
  value,
  defaultValue = 0
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return defaultValue === 1
      ? 1
      : 0;
  }

  return (
    value === 1 ||
    value === "1"
  )
    ? 1
    : 0;
}

module.exports = {
  normalizeDatabaseFlag,
  normalizeStrictDatabaseFlag
};