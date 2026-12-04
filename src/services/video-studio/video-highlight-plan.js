const { validateVideoAnalysis, MAX_MOMENTS } = require("./video-gemini-validation");
const { videoProcessingError } = require("./video-processing-errors");

const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

// Internal boundary: callers supply verified analysis, never request-body moments.
function buildVideoHighlightPlan(analysis, originalDuration) {
  if (!["number", "string"].includes(typeof originalDuration) || String(originalDuration).trim() === "") throw videoProcessingError("INVALID_HIGHLIGHT_PLAN");
  let validated;
  try { validated = validateVideoAnalysis(analysis, Number(originalDuration)); }
  catch { throw videoProcessingError("INVALID_HIGHLIGHT_PLAN"); }
  if (!validated.moments.length) throw videoProcessingError("HIGHLIGHT_PLAN_EMPTY");
  const moments = validated.moments.map(({ start_seconds, end_seconds }) => ({
    start_seconds, end_seconds, duration_seconds: end_seconds - start_seconds
  }));
  const target = moments.reduce((sum, moment) => sum + moment.duration_seconds, 0);
  if (!Number.isFinite(target) || target <= 0 || target > Number(originalDuration) + 1e-6) {
    throw videoProcessingError("INVALID_HIGHLIGHT_PLAN");
  }
  return { moments, target_duration_seconds: target };
}

// Recheck the reduced plan at the process boundary; do not interpolate extra fields.
function validateVideoHighlightPlan(plan, originalDuration) {
  if (!exact(plan, ["moments", "target_duration_seconds"]) || !Array.isArray(plan.moments) ||
    plan.moments.length > MAX_MOMENTS || !Number.isFinite(plan.target_duration_seconds) ||
    plan.moments.some(moment => !exact(moment, ["start_seconds", "end_seconds", "duration_seconds"]) ||
      !Number.isFinite(moment.duration_seconds))) throw videoProcessingError("INVALID_HIGHLIGHT_PLAN");
  const normalized = buildVideoHighlightPlan({ summary: "", moments: plan.moments.map(moment => ({
    start_seconds: moment.start_seconds, end_seconds: moment.end_seconds, score: 0, reason: ""
  })) }, originalDuration);
  if (Math.abs(normalized.target_duration_seconds - plan.target_duration_seconds) > 1e-6 ||
    normalized.moments.some((moment, index) => moment.start_seconds !== plan.moments[index].start_seconds ||
      Math.abs(moment.duration_seconds - plan.moments[index].duration_seconds) > 1e-6)) {
    throw videoProcessingError("INVALID_HIGHLIGHT_PLAN");
  }
  return normalized;
}

module.exports = { buildVideoHighlightPlan, validateVideoHighlightPlan };
