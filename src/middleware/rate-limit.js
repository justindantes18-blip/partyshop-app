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
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((entry.resetAt - now) / 1000)
      );
      if (typeof res.set === "function") {
        res.set("Retry-After", String(retryAfterSeconds));
      } else if (typeof res.setHeader === "function") {
        res.setHeader("Retry-After", String(retryAfterSeconds));
      }
      return res.status(429).json({
        message,
        retry_after_seconds: retryAfterSeconds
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

  const aiTranscriptionLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 12,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-transcription"
          ),

      message:
        "Too many voice transcription requests. Please try again later."
    });

  const aiTranscriptionBurstLimiter =
    createBoundedRequestLimiter({
      windowMs: 60 * 1000,

      maxRequests: 3,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-transcription-burst"
          ),

      message:
        "Too many voice transcription requests. Please wait a moment and try again."
    });

  const aiBookingConflictLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 12,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-booking-conflicts"
          ),

      message:
        "Too many AI Booking Conflict requests. Please try again later."
    });

  const routingAnalysisLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 12,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "booking-venue-routing"
          ),

      message:
        "Too many route analysis requests. Please try again later."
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
        "Too many AI Agent requests. Please try again later."
    });

  const aiMediaCaptionLimiter =
    createBoundedRequestLimiter({
      windowMs:
        AI_RATE_LIMIT_WINDOW_MS,

      maxRequests: 8,

      keyForRequest:
        req =>
          aiActorRateLimitKey(
            req,
            "ai-media-caption"
          ),

      message:
        "Too many caption generation requests. Please try again later."
    });

  return {
    aiChatLimiter,
    aiTranscriptionLimiter,
    aiTranscriptionBurstLimiter,
    aiBudgetEstimateLimiter,
    aiPackageBuilderLimiter,
    aiPackageAvailabilityLimiter,
    aiPackageModificationLimiter,
    aiPackageConfigurationLimiter,
    aiBusinessInsightsLimiter,
    aiBookingConflictLimiter,
    routingAnalysisLimiter,
    aiWorkspaceLimiter,
    aiMediaCaptionLimiter
  };
}

function createCustomerAvailabilityLimiter() {
  return createBoundedRequestLimiter({
    windowMs: 60 * 1000,
    maxRequests: 30,
    keyForRequest: req => {
      const customerId = Number(req.authUser?.id || req.session?.user?.id || 0);
      return customerId > 0
        ? `customer-availability:user:${customerId}`
        : `customer-availability:ip:${requestIpKey(req)}`;
    },
    message: "Too many schedule checks. Please wait a moment and try again."
  });
}

function createRealtimeConnectionLimiters() {
  const ipLimiter = createBoundedRequestLimiter({
    windowMs: 60 * 1000,
    maxRequests: 60,
    maxEntries: 4000,
    keyForRequest: req =>
      `realtime-connect:ip:${requestIpKey(req)}`,
    message:
      "Too many realtime connection attempts. Please wait before reconnecting."
  });

  const userLimiter = createBoundedRequestLimiter({
    windowMs: 60 * 1000,
    maxRequests: 20,
    maxEntries: 4000,
    keyForRequest: req => {
      const userId = Number(req.authUser?.id || 0);
      return userId > 0
        ? `realtime-connect:user:${userId}`
        : "";
    },
    message:
      "Too many realtime reconnection attempts. Please wait before reconnecting."
  });

  return {
    ipLimiter,
    userLimiter
  };
}

module.exports = {
  createBoundedRequestLimiter,
  requestIpKey,
  createCustomerAvailabilityLimiter,
  createRealtimeConnectionLimiters,
  createAiRateLimiters
};
