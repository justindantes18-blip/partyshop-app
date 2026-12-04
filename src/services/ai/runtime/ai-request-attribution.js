const AI_FEATURE_LABELS = Object.freeze({
  customer_chatbot_intent_classification:
    "Customer Chatbot — Intent Classification",
  customer_chatbot_intent_repair:
    "Customer Chatbot — Classification Repair",
  customer_chatbot_response:
    "Customer Chatbot — Response Generation",
  customer_chatbot_transcription:
    "Customer Chatbot — Speech Transcription",
  ai_budget_estimator:
    "AI Budget Estimator — Recommendation",
  ai_budget_estimator_repair:
    "AI Budget Estimator — Response Repair",
  ai_package_builder_requested_plan:
    "AI Package Builder — Requested Plan",
  ai_package_builder_best_fit_plan:
    "AI Package Builder — Best-Fit Plan",
  ai_package_builder_modification:
    "AI Package Builder — Plan Modification",
  ai_business_insights:
    "AI Business Insights",
  ai_booking_conflict_analysis:
    "AI Booking Conflict Analysis",
  ai_booking_service_timing_estimate:
    "AI Booking Service Timing Estimate",
  ai_workspace:
    "AI Agent",
  ai_workspace_transcription:
    "AI Agent — Speech Transcription",
  ai_media_caption_image:
    "AI Media Caption Generator — Image",
  unclassified_openai_request:
    "Unclassified AI Request"
});

const AI_FEATURE_KEYS = Object.freeze(
  Object.keys(AI_FEATURE_LABELS).reduce(
    (result, key) => ({ ...result, [key.toUpperCase()]: key }),
    {}
  )
);

const TRUSTED_ACTOR_TYPES = new Set([
  "admin",
  "owner",
  "staff",
  "customer",
  "guest",
  "system"
]);

function boundText(value, maximum) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maximum);
}

function resolveAiFeatureKey(value) {
  const candidate = boundText(value, 80);
  if (Object.prototype.hasOwnProperty.call(AI_FEATURE_LABELS, candidate)) {
    return candidate;
  }

  if (process.env.NODE_ENV !== "production") {
    console.warn("[AI usage] Unclassified OpenAI feature key was used.");
  }

  return AI_FEATURE_KEYS.UNCLASSIFIED_OPENAI_REQUEST;
}

function getAiFeatureLabel(value) {
  const key = boundText(value, 80);
  if (key === "openai_request") {
    return "Unclassified AI Request (legacy)";
  }

  return AI_FEATURE_LABELS[key] ||
    "Unclassified AI Request (legacy)";
}

function normalizeAiRequestActor(actor = {}) {
  const actorType = TRUSTED_ACTOR_TYPES.has(
    boundText(actor.actorType, 30).toLowerCase()
  )
    ? boundText(actor.actorType, 30).toLowerCase()
    : "system";

  const authenticated = [
    "admin",
    "owner",
    "staff",
    "customer"
  ].includes(actorType);

  return {
    actorUserId: authenticated
      ? Number(actor.actorUserId) || null
      : null,
    actorType,
    actorName: boundText(
      actor.actorName ||
        (actorType === "guest" ? "Guest" : actorType === "system" ? "System" : "Authenticated User"),
      150
    ),
    actorRole: authenticated
      ? boundText(actor.actorRole || actorType, 30).toLowerCase()
      : ""
  };
}

function resolveAiRequestActor(req, { systemInitiated = false } = {}) {
  if (systemInitiated) {
    return normalizeAiRequestActor({
      actorType: "system",
      actorName: "System"
    });
  }

  const user = req?.authUser;
  const userId = Number(user?.id || 0);
  const role = boundText(user?.role, 30).toLowerCase();

  if (
    userId > 0 &&
    ["admin", "owner", "staff", "customer"].includes(role)
  ) {
    return normalizeAiRequestActor({
      actorUserId: userId,
      actorType: role,
      actorName: user.full_name,
      actorRole: role
    });
  }

  return normalizeAiRequestActor({
    actorType: "guest",
    actorName: "Guest"
  });
}

function resolveStoredAiActor(row = {}) {
  const actorType = boundText(row.actor_type, 30).toLowerCase();
  const actorNameSnapshot = boundText(row.actor_name_snapshot, 150);
  const actorUserId = Number(row.actor_user_id || 0) || null;
  const joinedName = boundText(row.actor_name, 150);
  const joinedRole = boundText(row.actor_role, 30).toLowerCase();

  if (TRUSTED_ACTOR_TYPES.has(actorType) && actorNameSnapshot) {
    return {
      id: actorUserId,
      type: actorType,
      name: actorNameSnapshot,
      role: ["admin", "owner", "staff", "customer"].includes(actorType)
        ? joinedRole || actorType
        : ""
    };
  }

  if (actorNameSnapshot) {
    return {
      id: actorUserId,
      type: "legacy",
      name: actorNameSnapshot,
      role: joinedRole
    };
  }

  if (actorUserId && joinedName) {
    return {
      id: actorUserId,
      type: joinedRole || "legacy",
      name: joinedName,
      role: joinedRole
    };
  }

  return {
    id: null,
    type: "legacy",
    name: "Unknown (legacy)",
    role: ""
  };
}

module.exports = {
  AI_FEATURE_KEYS,
  AI_FEATURE_LABELS,
  resolveAiFeatureKey,
  getAiFeatureLabel,
  normalizeAiRequestActor,
  resolveAiRequestActor,
  resolveStoredAiActor
};
