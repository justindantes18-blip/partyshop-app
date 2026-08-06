const DEBUG =
  process.env.NODE_ENV !== "production";

function logServerError(operation, error) {
  const details = {
    operation: String(
      operation || "server operation"
    ).slice(0, 120),

    errorName: String(
      error?.name || "Error"
    ).slice(0, 80),

    errorCode: error?.code
      ? String(error.code).slice(0, 80)
      : undefined
  };

  if (DEBUG) {
    details.message = String(
      error?.message ||
      error ||
      "Unknown error"
    ).slice(0, 1000);
  }

  console.error(
    "Server operation failed:",
    details
  );
}

module.exports = {
  DEBUG,
  logServerError
};