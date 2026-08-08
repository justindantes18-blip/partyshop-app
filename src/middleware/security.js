const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "connect-src 'self'"
].join("; ");

const AUTHENTICATED_WRITE_METHODS = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE"
]);

function applyGlobalSecurityHeaders(
  req,
  res,
  next
) {
  res.setHeader(
    "X-Content-Type-Options",
    "nosniff"
  );

  res.setHeader(
    "X-Frame-Options",
    "DENY"
  );

  res.setHeader(
    "Referrer-Policy",
    "no-referrer"
  );

  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );

  res.setHeader(
    "Cross-Origin-Opener-Policy",
    "same-origin"
  );

  res.setHeader(
    "Content-Security-Policy",
    CONTENT_SECURITY_POLICY
  );

  if (
    process.env.NODE_ENV === "production" &&
    req.secure
  ) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }

  next();
}

function preventAuthenticatedApiCaching(
  req,
  res,
  next
) {
  if (
    (
      req.path === "/api" ||
      req.path.startsWith("/api/")
    ) &&
    req.session?.user
  ) {
    res.setHeader(
      "Cache-Control",
      "no-store"
    );

    res.setHeader(
      "Pragma",
      "no-cache"
    );
  }

  next();
}

function protectAuthenticatedApiWritesByOrigin(
  req,
  res,
  next
) {
  const isProtectedRequest =
    req.path.startsWith("/api/") &&
    AUTHENTICATED_WRITE_METHODS.has(
      req.method
    ) &&
    req.session?.user;

  if (
    !isProtectedRequest ||
    req.path === "/api/paymongo/webhook"
  ) {
    return next();
  }

  const host = req.get("host");

  const expectedOrigin = host
    ? `${req.protocol}://${host}`
    : "";

  const origin = req.get("origin");
  const referer = req.get("referer");

  let refererOrigin = "";

  if (referer) {
    try {
      refererOrigin =
        new URL(referer).origin;
    } catch {
      refererOrigin = "";
    }
  }

  const hasVerifiedOrigin =
    Boolean(expectedOrigin) &&
    (
      origin === expectedOrigin ||
      refererOrigin === expectedOrigin ||
      (
        !origin &&
        !referer &&
        ["same-origin", "none"].includes(
          String(
            req.get("sec-fetch-site") || ""
          )
            .trim()
            .toLowerCase()
        )
      )
    );

  if (!hasVerifiedOrigin) {
    return res.status(403).json({
      message:
        "Request origin could not be verified."
    });
  }

  next();
}

module.exports = {
  applyGlobalSecurityHeaders,
  preventAuthenticatedApiCaching,
  protectAuthenticatedApiWritesByOrigin
};