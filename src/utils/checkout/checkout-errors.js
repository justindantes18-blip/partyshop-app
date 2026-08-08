function checkoutReviewRequired(
  message =
    "Some booking items or services are no longer available. Please review your checkout."
) {
  return Object.assign(
    new Error(message),
    {
      statusCode: 409,
      code: "CHECKOUT_REVIEW_REQUIRED"
    }
  );
}

function checkoutTotalChanged(
  message =
    "Booking pricing changed. Please review your checkout before paying."
) {
  return Object.assign(
    new Error(message),
    {
      statusCode: 409,
      code: "CHECKOUT_TOTAL_CHANGED"
    }
  );
}

module.exports = {
  checkoutReviewRequired,
  checkoutTotalChanged
};