const {
  normalizeBookingPaymentPlan,
  computeRequiredPayment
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

  const bookingPaymentRequired =
    computeRequiredPayment(
      bookingTotal,
      normalizedPaymentOption
    );

  return {
    bookingPaymentRequired,

    salesPaymentRequired:
      Number(
        salesTotal.toFixed(2)
      ),

    paymentRequiredNow:
      Number(
        (
          bookingPaymentRequired +
          salesTotal
        ).toFixed(2)
      ),

    remainingBookingBalance:
      Number(
        Math.max(
          0,
          bookingTotal -
            bookingPaymentRequired
        ).toFixed(2)
      )
  };
}

module.exports = {
  calculateTrustedCheckoutPayment
};