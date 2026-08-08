function normalizeInventoryItemType(
  value
) {
  const type =
    String(value || "").trim();

  if (
    [
      "for_sale",
      "for_rent",
      "event_addon",
      "service",
      "event_service"
    ].includes(type)
  ) {
    return type;
  }

  return "for_sale";
}

module.exports = {
  normalizeInventoryItemType
};