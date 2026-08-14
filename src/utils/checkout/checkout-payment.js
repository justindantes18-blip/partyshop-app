const {
  normalizeBookingPaymentPlan
} = require(
  "../booking/booking-payment-plan"
);

function calculateTrustedCheckoutPayment({
  bookingSubtotal = 0,
  salesSubtotal = 0,
  paymentOption = ""
} = {}) {
  const bookingTotal = Number(
    bookingSubtotal || 0
  );

  const salesTotal = Number(
    salesSubtotal || 0
  );

  const normalizedPaymentOption =
    normalizeBookingPaymentPlan(
      paymentOption
    );

  const combinedTotal = Number(
    (bookingTotal + salesTotal).toFixed(2)
  );

  const paymentRequiredNow =
    normalizedPaymentOption === "full"
      ? combinedTotal
      : Number((combinedTotal * 0.5).toFixed(2));

  // A combined checkout has one payment plan. Allocate the single amount due
  // proportionally so both linked records reflect the same payment stage.
  const bookingPaymentRequired =
    combinedTotal > 0
      ? Number(
          (
            paymentRequiredNow *
            (bookingTotal / combinedTotal)
          ).toFixed(2)
        )
      : 0;

  const salesPaymentRequired = Number(
    Math.max(
      0,
      paymentRequiredNow - bookingPaymentRequired
    ).toFixed(2)
  );

  return {
    bookingPaymentRequired,

    salesPaymentRequired,

    paymentRequiredNow,

    remainingBookingBalance:
      Number(
        Math.max(
          0,
          combinedTotal -
            paymentRequiredNow
        ).toFixed(2)
      ),

    remainingCombinedBalance:
      Number(
        Math.max(
          0,
          combinedTotal - paymentRequiredNow
        ).toFixed(2)
      )
  };
}

module.exports = {
  calculateTrustedCheckoutPayment
};
