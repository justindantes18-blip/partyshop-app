function getInventoryStatus(
  qty
) {
  const n =
    Number(qty || 0);

  if (n <= 0) {
    return "out";
  }

  if (n < 10) {
    return "low";
  }

  return "available";
}

module.exports = {
  getInventoryStatus
};