const { createHash } = require("node:crypto");
const { validateVideoHighlightPlan } = require("./video-highlight-plan");
const { HIGHLIGHT_POLICY_VERSION } = require("./video-highlight-policy");
const { videoProcessingError } = require("./video-processing-errors");

const HIGHLIGHT_RENDER_SETTINGS_VERSION = 1;

function createHighlightRenderIdentity(context, saved, plan) {
  if (!context || !saved || saved.highlight_policy_version !== HIGHLIGHT_POLICY_VERSION ||
    saved.project_id !== context.project_id || saved.original_asset_id !== context.original_asset_id ||
    saved.proxy_asset_id !== context.proxy_asset_id || saved.model !== context.model ||
    saved.target_duration_seconds !== context.target_duration_seconds) {
    throw videoProcessingError("HIGHLIGHT_ANALYSIS_REQUIRED");
  }
  const trusted = validateVideoHighlightPlan(plan, context.duration);
  return createHash("sha256").update(JSON.stringify({
    render_settings_version: HIGHLIGHT_RENDER_SETTINGS_VERSION,
    project_id: context.project_id,
    original_asset_id: context.original_asset_id,
    proxy_asset_id: context.proxy_asset_id,
    model: context.model,
    highlight_policy_version: saved.highlight_policy_version,
    requested_target_duration_seconds: context.target_duration_seconds,
    rendered_duration_seconds: trusted.target_duration_seconds,
    moments: trusted.moments.map(({ start_seconds, end_seconds }) => ({ start_seconds, end_seconds }))
  })).digest("hex");
}

function highlightRenderName(identity) {
  if (typeof identity !== "string" || !/^[a-f0-9]{64}$/.test(identity)) {
    throw videoProcessingError("INVALID_HIGHLIGHT_PLAN");
  }
  return `highlight-${identity}.mp4`;
}

module.exports = {
  HIGHLIGHT_RENDER_SETTINGS_VERSION,
  createHighlightRenderIdentity,
  highlightRenderName
};
