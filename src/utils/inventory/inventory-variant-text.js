function normalizeVariantText(
  value,
  maxLength = 100
) {
  return String(value || "")
    .trim()
    .slice(0, maxLength);
}

module.exports = {
  normalizeVariantText
};