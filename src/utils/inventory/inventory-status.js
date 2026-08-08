function isAvailableInventoryStatus(
  status
) {
  return [
    "active",
    "available",
    "low"
  ].includes(
    String(status || "")
      .toLowerCase()
  );
}

module.exports = {
  isAvailableInventoryStatus
};