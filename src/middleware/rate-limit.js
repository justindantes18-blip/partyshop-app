function createBoundedRequestLimiter({
  windowMs,
  maxRequests,
  maxEntries = 2000,
  keyForRequest,
  message
}) {
  const entries = new Map();

  return (req, res, next) => {
    const now = Date.now();

    for (const [key, entry] of entries) {
      if (entry.resetAt <= now) {
        entries.delete(key);
      }
    }

    const key = String(
      keyForRequest(req) || ""
    ).trim();

    if (!key) {
      next();
      return;
    }

    let entry = entries.get(key);

    if (
      !entry ||
      entry.resetAt <= now
    ) {
      entry = {
        count: 0,
        resetAt: now + windowMs
      };
    }

    if (entry.count >= maxRequests) {
      return res.status(429).json({
        message
      });
    }

    entry.count += 1;

    entries.delete(key);
    entries.set(key, entry);

    while (entries.size > maxEntries) {
      const oldestKey =
        entries.keys().next().value;

      entries.delete(oldestKey);
    }

    next();
  };
}

function requestIpKey(req) {
  return String(
    req.ip ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}

function createAiRateLimiters() {
  const AI_RATE_LIMIT_WINDOW_MS =
    15 * 60 * 1000;

  function aiActorRateLimitKey(
    req,
    limiterName
  ) {
    const sessionUserId =
      Number(
        req.session?.user?.id ||
        0
      );

    const actorKey =
      Number.isInteger(
        sessionUserId
      ) &&
      sessionUserId > 0
        ? `user:${sessionUserId}`
        : `ip:${requestIpKey(req)}`;

    return (
      `${limiterName}:${actorKey}`
    );
  }

  const aiChatLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 30,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-chat"
          ),

      message:
        "Too many AI chat requests. Please try again later."
    });

  const aiBudgetEstimateLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 10,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-budget"
          ),

      message:
        "Too many budget estimate requests. Please try again later."
    });

  const aiPackageBuilderLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 6,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-package"
          ),

      message:
        "Too many package recommendation requests. Please try again later."
    });

const aiPackageAvailabilityLimiter =
  createBoundedRequestLimiter({
    windowMs:
      60 * 1000,

    maxRequests: 30,

    keyForRequest:
      req =>
        aiActorRateLimitKey(
          req,
          "ai-package-availability"
        ),

    message:
      "Too many availability checks. Please wait a moment and try again."
  });

  const aiPackageModificationLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 12,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-package-modify"
          ),

      message:
        "Too many package modification requests. Please try again later."
    });

  const aiPackageConfigurationLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 24,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-package-configuration"
          ),

      message:
        "Too many package configuration requests. Please try again later."
    });

  const aiBusinessInsightsLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 3,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-business-insights"
          ),

      message:
        "Too many AI Business Insights generation requests. Please try again later."
    });

  const aiWorkspaceLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 24,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-workspace"
          ),

      message:
        "Too many AI Workspace requests. Please try again later."
    });

  return {
    aiChatLimiter,
    aiBudgetEstimateLimiter,
    aiPackageBuilderLimiter,
    aiPackageAvailabilityLimiter,
    aiPackageModificationLimiter,
    aiPackageConfigurationLimiter,
    aiBusinessInsightsLimiter,
    aiWorkspaceLimiter
  };
}

module.exports = {
  createBoundedRequestLimiter,
  requestIpKey,
  createAiRateLimiters
};
