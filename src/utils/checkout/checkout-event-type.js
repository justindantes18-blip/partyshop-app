function normalizeCheckoutEventTypeKey(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\b(party|event)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

module.exports = {
  normalizeCheckoutEventTypeKey
};