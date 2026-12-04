const DEBUG =
  process.env.NODE_ENV !== "production";

function redactSensitiveLogText(value) {
  return String(value ?? "")
    .replace(/([a-z]+:\/\/[^:\s/@]+:)[^@\s/]+@/gi, "$1[REDACTED]@")
    .replace(/\b(bearer|basic)\s+[a-z0-9._~+/-]+=*/gi, "$1 [REDACTED]")
    .replace(/\b(sk|pk)_(?:test|live)_[a-z0-9]{8,}/gi, "$1_[REDACTED]")
    .replace(/\b(password|passwd|secret|api[_-]?key|token|paymongo[_a-z]*key|qr[_a-z]*payload)\s*[:=]\s*(['"]?)[^\s,;'"}\]]+\2/gi, "$1=[REDACTED]")
    .replace(/\bdata:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi, "[REDACTED_DATA_URI]")
    .replace(/\b\d{10,20}\b/g, "[REDACTED_NUM]")
    .slice(0, 1000);
}

function logServerError(operation, error, meta = {}) {
  const details = {
    operation: String(
      operation || "server operation"
    ).slice(0, 120),

    ...(meta && meta.correlationId
      ? { correlationId: String(meta.correlationId).slice(0, 40) }
      : {}),

    ...(meta && meta.method
      ? { method: String(meta.method).slice(0, 16) }
      : {}),

    ...(meta && meta.route
      ? { route: String(meta.route).slice(0, 160) }
      : {}),

    errorName: String(
      error?.name || "Error"
    ).slice(0, 80),

    errorCode: error?.code
      ? String(error.code).slice(0, 80)
      : undefined,

    ...(Number.isInteger(error?.errno)
      ? { errno: error.errno }
      : {})
  };

  const rawMsg = error?.sqlMessage || error?.message || error || "Unknown error";
  details.diagnostic = redactSensitiveLogText(rawMsg);

  if (DEBUG && error?.stack) {
    details.stackTop = redactSensitiveLogText(String(error.stack).split("\n").slice(0, 3).join(" | "));
  }

  console.error(
    "Server operation failed:",
    details
  );
}

module.exports = {
  DEBUG,
  redactSensitiveLogText,
  logServerError
};