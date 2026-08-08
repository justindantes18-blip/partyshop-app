function checkoutAttemptHttpError(
  res,
  error
) {
  const statusCode =
    Number(error.statusCode) ||
    500;

  return res
    .status(statusCode)
    .json({
      code:
        statusCode < 500
          ? (
              error.code ||
              undefined
            )
          : undefined,

      message:
        statusCode < 500
          ? error.message
          : (
              "Checkout could not be prepared. Please try again."
            )
    });
}

module.exports = {
  checkoutAttemptHttpError
};