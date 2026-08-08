function cleanInventoryText(
  value,
  maxLength = 1000
) {
  return String(value || "")
    .trim()
    .slice(0, maxLength);
}

function normalizeOptionText(
  value
) {
  return String(value || "")
    .split(",")
    .map(
      (option) =>
        option.trim()
    )
    .filter(Boolean)
    .join(", ");
}

module.exports = {
  cleanInventoryText,
  normalizeOptionText
};