function apiNotFoundHandler(req, res) {
  return res.status(404).json({
    message: "API endpoint not found."
  });
}

function safeUnhandledErrorSummary(
  req,
  error
) {
  const routePath =
    typeof req.route?.path === "string"
      ? req.route.path
      : "unmatched";

  const errorName =
    String(error?.name || "Error")
      .replace(
        /[^a-zA-Z0-9_.-]/g,
        ""
      )
      .slice(0, 80) || "Error";

  const rawCode = String(
    error?.code || ""
  );

  const errorCode =
    /^[A-Z0-9_]{1,80}$/.test(rawCode)
      ? rawCode
      : undefined;

  return {
    method: req.method,
    route: routePath,
    errorName,

    ...(errorCode
      ? {
          errorCode
        }
      : {})
  };
}

function globalErrorHandler(
  error,
  req,
  res,
  next
) {
  if (res.headersSent) {
    return next(error);
  }

  console.error(
    "Unhandled server error:",
    safeUnhandledErrorSummary(
      req,
      error
    )
  );

  if (
    req.path === "/api" ||
    req.path.startsWith("/api/")
  ) {
    return res.status(500).json({
      message:
        "An unexpected server error occurred."
    });
  }

  return res
    .status(500)
    .type("text/plain")
    .send(
      "An unexpected server error occurred."
    );
}

module.exports = {
  apiNotFoundHandler,
  globalErrorHandler
};