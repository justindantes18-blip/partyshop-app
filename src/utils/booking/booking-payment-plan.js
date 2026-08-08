function normalizeBookingPaymentPlan(
  value
) {
  return value === "full"
    ? "full"
    : "50_percent";
}

function computeRequiredPayment(
  total,
  option
) {
  const normalizedTotal =
    Number(total) || 0;

  const normalizedOption =
    normalizeBookingPaymentPlan(
      option
    );

  return normalizedOption === "full"
    ? Number(
        normalizedTotal.toFixed(2)
      )
    : Number(
        (
          normalizedTotal * 0.5
        ).toFixed(2)
      );
}

module.exports = {
  normalizeBookingPaymentPlan,
  computeRequiredPayment
};