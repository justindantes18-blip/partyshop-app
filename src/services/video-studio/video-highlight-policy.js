const HIGHLIGHT_POLICY_VERSION = 1;
const SHORT_SOURCE_SECONDS = 30;
const MEDIUM_SOURCE_SECONDS = 120;
const MIN_CLIP_SECONDS = 2;
const ADJACENCY_THRESHOLD_SECONDS = 0.75;
const MAX_MEDIUM_LONG_COVERAGE_RATIO = 0.8;
const DURATION_TOLERANCE_RATIO = 0.2;

function selectionError() {
  return Object.assign(new Error("The AI highlight selection did not meet the editing policy."), {
    code: "AI_HIGHLIGHT_SELECTION_INVALID"
  });
}

function validateSourceDuration(sourceDuration) {
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) throw selectionError();
  return sourceDuration;
}

function minimumClipDuration(sourceDuration) {
  return Math.min(MIN_CLIP_SECONDS, validateSourceDuration(sourceDuration));
}

function defaultHighlightTarget(sourceDuration) {
  const source = validateSourceDuration(sourceDuration);
  const minimum = minimumClipDuration(source);
  let target;
  if (source <= SHORT_SOURCE_SECONDS) target = Math.round(source * 0.7);
  else if (source <= MEDIUM_SOURCE_SECONDS) target = Math.max(20, Math.min(30, Math.round(source * 0.35)));
  else target = Math.max(30, Math.min(60, Math.round(source * 0.2)));
  return Math.min(source, Math.max(minimum, target));
}

function resolveHighlightTarget(sourceDuration, trustedTarget) {
  const source = validateSourceDuration(sourceDuration);
  if (trustedTarget === undefined || trustedTarget === null) return defaultHighlightTarget(source);
  if (typeof trustedTarget !== "number" || !Number.isFinite(trustedTarget) ||
    trustedTarget < minimumClipDuration(source) || trustedTarget > source) throw selectionError();
  return trustedTarget;
}

function highlightSelectionLimits(sourceDuration, trustedTarget) {
  const source = validateSourceDuration(sourceDuration);
  const target = resolveHighlightTarget(source, trustedTarget);
  const minimumClipSeconds = minimumClipDuration(source);
  const minimumSelectedSeconds = Math.max(minimumClipSeconds, target * (1 - DURATION_TOLERANCE_RATIO));
  const shortUpperBound = Math.max(target * (1 + DURATION_TOLERANCE_RATIO), source * 0.9);
  const maximumSelectedSeconds = Math.min(source, source <= SHORT_SOURCE_SECONDS
    ? shortUpperBound : target * (1 + DURATION_TOLERANCE_RATIO));
  const maximumClipSeconds = Math.min(source, Math.max(12, target * 0.75));
  return {
    sourceDuration: source,
    targetDuration: target,
    minimumSelectedSeconds,
    maximumSelectedSeconds,
    minimumClipSeconds,
    maximumClipSeconds,
    adjacencyThresholdSeconds: ADJACENCY_THRESHOLD_SECONDS,
    maximumCoverageRatio: MAX_MEDIUM_LONG_COVERAGE_RATIO
  };
}

module.exports = {
  HIGHLIGHT_POLICY_VERSION,
  SHORT_SOURCE_SECONDS,
  MEDIUM_SOURCE_SECONDS,
  MIN_CLIP_SECONDS,
  ADJACENCY_THRESHOLD_SECONDS,
  MAX_MEDIUM_LONG_COVERAGE_RATIO,
  DURATION_TOLERANCE_RATIO,
  defaultHighlightTarget,
  resolveHighlightTarget,
  highlightSelectionLimits
};
