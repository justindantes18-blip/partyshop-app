const crypto = require("crypto");
const { logServerError } = require("../utils/shared/logger");

const TECHNICAL_ERROR_PATTERN = /(\.sql\b|\b202\d{5}_|\bER_[A-Z0-9_]+\b|\bmysql\b|\bmariadb\b|\bselect\s+.+\s+from\b|\binsert\s+into\b|\bupdate\s+[a-z0-9_`]+\s+set\b|\bdelete\s+from\b|\balter\s+table\b|\bcreate\s+table\b|\bdrop\s+table\b|\bunknown column\b|\bdoesn't exist\b|\bsql syntax\b|\bdatabase migration\b|\brefund_requests\b|\brefund_online_transfers\b|\brefund_cash_claims\b|\brefund_messages\b|\bclaim_method_\w+\b|\bstack trace\b|\bat\s+[a-z0-9_$.]+\s+\([^)]+:\d+:\d+\)|[a-z]:\\(?:users|inetpub|var|app|srv)\\|\/(?:var|home|srv|usr)\/|ECONNREFUSED|ETIMEDOUT|PROTOCOL_CONNECTION_LOST)/i;

const RAW_DB_CODES = new Set([
  "ER_BAD_FIELD_ERROR",
  "ER_NO_SUCH_TABLE",
  "ER_PARSE_ERROR",
  "ER_DUP_ENTRY",
  "ER_NO_REFERENCED_ROW",
  "ER_NO_REFERENCED_ROW_2",
  "ER_ROW_IS_REFERENCED_2",
  "ER_LOCK_WAIT_TIMEOUT",
  "ER_LOCK_DEADLOCK",
  "ER_ACCESS_DENIED_ERROR",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "PROTOCOL_CONNECTION_LOST",
  "ENOENT",
  "EACCES"
]);

const UNAVAILABLE_CODES = new Set([
  "REFUND_SERVICE_UNAVAILABLE",
  "REFUND_CLAIM_METHOD_NOT_MIGRATED",
  "REFUND_CHAT_NOT_MIGRATED"
]);

function generateCorrelationId(req) {
  const existing = String(req?.correlationId || req?.headers?.["x-correlation-id"] || "").trim();
  if (/^[A-Za-z0-9_-]{6,40}$/.test(existing)) return existing;
  return `ERR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function containsTechnicalLeak(value) {
  return TECHNICAL_ERROR_PATTERN.test(String(value || ""));
}

function isDatabaseOrInternalError(error) {
  if (!error) return false;
  if (error.sqlMessage || error.sqlState || error.sql) return true;
  if (Number.isInteger(error.errno) && error.errno >= 1000) return true;
  const code = String(error.code || "").trim();
  if (RAW_DB_CODES.has(code) || /^ER_/.test(code)) return true;
  return false;
}

function apiNotFoundHandler(req, res) {
  return res.status(404).json({
    success: false,
    code: "API_NOT_FOUND",
    message: "API endpoint not found."
  });
}

function safeUnhandledErrorSummary(req, error) {
  const routePath = typeof req?.route?.path === "string" ? req.route.path : "unmatched";
  const errorName = String(error?.name || "Error").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80) || "Error";
  const rawCode = String(error?.code || "");
  const errorCode = /^[A-Z0-9_]{1,80}$/.test(rawCode) ? rawCode : undefined;
  return {
    method: req?.method,
    route: routePath,
    errorName,
    ...(errorCode ? { errorCode } : {})
  };
}

function expectedClientError(error) {
  const statusCode = Number(error?.statusCode);
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 499) {
    return null;
  }
  const message = String(error?.message || "").trim();
  if (!message || isDatabaseOrInternalError(error) || containsTechnicalLeak(message)) {
    return null;
  }
  const rawCode = String(error?.code || "").trim();
  const safeCode = (/^[A-Z0-9_]{2,64}$/.test(rawCode) && !RAW_DB_CODES.has(rawCode) && !/^ER_/.test(rawCode))
    ? (UNAVAILABLE_CODES.has(rawCode) ? "REFUND_SERVICE_UNAVAILABLE" : rawCode)
    : undefined;
  return {
    statusCode,
    ...(safeCode ? { code: safeCode } : {}),
    message: message.slice(0, 500)
  };
}

function sanitizeApiError(error, req = null, fallbackMessage = "", operation = "api request") {
  const correlationId = generateCorrelationId(req);
  const statusNum = Number(error?.statusCode);
  const rawCode = String(error?.code || "").trim();
  const isAdminRoute = /^\/(?:api\/)?admin(?:\/|$)/i.test(String(req?.originalUrl || req?.path || ""));
  const isRefundRoute = /\/(?:api\/)?(?:admin\/|customer\/)?refunds?(?:\/|$)/i.test(
    String(req?.originalUrl || req?.path || "")
  );

  if (UNAVAILABLE_CODES.has(rawCode)) {
    logServerError(operation, error, {
      correlationId,
      method: req?.method,
      route: req?.originalUrl || req?.path
    });
    return {
      statusCode: 503,
      body: {
        success: false,
        code: "REFUND_SERVICE_UNAVAILABLE",
        message: isAdminRoute
          ? "This refund function is temporarily unavailable. Please contact technical support."
          : "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.",
        correlationId
      }
    };
  }

  const known = expectedClientError(error);
  if (known) {
    return {
      statusCode: known.statusCode,
      body: isRefundRoute
        ? {
            success: false,
            ...(known.code ? { code: known.code } : {}),
            message: known.message
          }
        : { message: known.message }
    };
  }

  logServerError(operation, error, {
    correlationId,
    method: req?.method,
    route: req?.originalUrl || req?.path
  });

  const safeStatus = (Number.isInteger(statusNum) && statusNum >= 500 && statusNum < 600)
    ? statusNum
    : (isRefundRoute && isDatabaseOrInternalError(error) ? 503 : 500);
  const safeCode = safeStatus === 503 ? "REFUND_SERVICE_UNAVAILABLE" : "INTERNAL_SERVER_ERROR";
  const defaultMsg = safeStatus === 503
    ? (isAdminRoute
      ? "This refund function is temporarily unavailable. Please contact technical support."
      : "Refund processing is temporarily unavailable. Please try again shortly or contact YUS Party Favors.")
    : (fallbackMessage || (isAdminRoute
      ? "Unable to process this request. Please try again or contact technical support."
      : "We couldn't complete your request right now. Please try again shortly."));

  return isRefundRoute
    ? {
        statusCode: safeStatus,
        body: {
          success: false,
          code: safeCode,
          message: defaultMsg,
          correlationId
        }
      }
    : {
        statusCode: safeStatus,
        body: {
          message: fallbackMessage || "An unexpected server error occurred."
        }
      };
}

function sendSafeApiError(res, error, { req = null, fallbackMessage = "", operation = "api request" } = {}) {
  const { statusCode, body } = sanitizeApiError(error, req, fallbackMessage, operation);
  return res.status(statusCode).json(body);
}

function globalErrorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const isApiRequest = req.path === "/api" || req.path.startsWith("/api/");
  const { statusCode, body } = sanitizeApiError(error, req, "An unexpected server error occurred.", "unhandled express error");

  if (isApiRequest) {
    return res.status(statusCode).json(body);
  }

  return res
    .status(statusCode)
    .type("text/plain")
    .send(body.message);
}

module.exports = {
  apiNotFoundHandler,
  globalErrorHandler,
  sanitizeApiError,
  sendSafeApiError,
  containsTechnicalLeak,
  safeUnhandledErrorSummary
};
