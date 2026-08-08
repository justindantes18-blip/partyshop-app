const express = require("express");

const jsonBodyParser = express.json({
  limit: "1mb",
  strict: true,

  verify: (req, res, buffer) => {
    const pathname = String(
      req.originalUrl || ""
    ).split("?")[0];

    if (
      pathname ===
      "/api/paymongo/webhook"
    ) {
      req.rawBody =
        Buffer.from(buffer);
    }
  }
});

function handleJsonBodyParserError(
  error,
  req,
  res,
  next
) {
  if (
    error?.type === "entity.too.large"
  ) {
    return res.status(413).json({
      message:
        "Request body is too large."
    });
  }

  if (
    error?.type ===
      "entity.parse.failed" ||
    (
      error instanceof SyntaxError &&
      error?.status === 400 &&
      Object.prototype.hasOwnProperty.call(
        error,
        "body"
      )
    )
  ) {
    return res.status(400).json({
      message:
        "Invalid JSON request body."
    });
  }

  next(error);
}

module.exports = {
  jsonBodyParser,
  handleJsonBodyParserError
};