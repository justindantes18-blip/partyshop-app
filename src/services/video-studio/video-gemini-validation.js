const { SHORT_SOURCE_SECONDS, highlightSelectionLimits } = require("./video-highlight-policy");

const MAX_MOMENTS = 30;
const ANALYSIS_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "moments"],
  properties: {
    summary: { type: "string", maxLength: 1000 },
    moments: { type: "array", minItems: 1, maxItems: MAX_MOMENTS, items: {
      type: "object", additionalProperties: false,
      required: ["start_seconds", "end_seconds", "score", "reason"],
      properties: {
        start_seconds: { type: "number", minimum: 0 }, end_seconds: { type: "number", minimum: 0 },
        score: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string", maxLength: 500 }
      }
    } }
  }
};

function validateVideoAnalysis(value, duration, trustedTarget) {
  const invalid = () => { throw Object.assign(new Error("The video analysis response was invalid."), { code: "GEMINI_INVALID_RESULT" }); };
  const invalidSelection = () => { throw Object.assign(new Error("The AI highlight selection was invalid."), { code: "AI_HIGHLIGHT_SELECTION_INVALID" }); };
  const exact = (item, keys) => item && typeof item === "object" && !Array.isArray(item) &&
    Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));
  const enforceSelection = trustedTarget !== undefined && trustedTarget !== null;
  let limits;
  if (!Number.isFinite(duration) || duration <= 0) invalid();
  if (enforceSelection) {
    try { limits = highlightSelectionLimits(duration, trustedTarget); }
    catch { invalidSelection(); }
  }
  if (typeof value === "string") {
    if (value.length > 32768) invalid();
    try { value = JSON.parse(value); } catch { invalid(); }
  }
  if (!exact(value, ["summary", "moments"]) || typeof value.summary !== "string" ||
    value.summary.length > 1000 || !Array.isArray(value.moments) || value.moments.length > MAX_MOMENTS) invalid();
  if (enforceSelection && (!value.summary.trim() || value.moments.length < 1)) invalidSelection();
  const moments = value.moments.map(moment => {
    if (!exact(moment, ["start_seconds", "end_seconds", "score", "reason"]) ||
      ![moment.start_seconds, moment.end_seconds, moment.score].every(Number.isFinite) ||
      moment.start_seconds < 0 || moment.end_seconds <= moment.start_seconds || moment.end_seconds > duration ||
      moment.score < 0 || moment.score > 1 || typeof moment.reason !== "string" || moment.reason.length > 500) invalid();
    const clipDuration = moment.end_seconds - moment.start_seconds;
    if (enforceSelection && (!moment.reason.trim() || clipDuration < limits.minimumClipSeconds ||
      clipDuration > limits.maximumClipSeconds)) invalidSelection();
    return { start_seconds: moment.start_seconds, end_seconds: moment.end_seconds, score: moment.score, reason: moment.reason };
  }).sort((a, b) => a.start_seconds - b.start_seconds);
  if (moments.some((moment, index) => index > 0 && moment.start_seconds < moments[index - 1].end_seconds)) invalid();
  if (enforceSelection) {
    const selected = moments.reduce((total, moment) => total + moment.end_seconds - moment.start_seconds, 0);
    if (selected < limits.minimumSelectedSeconds - 1e-6 || selected > limits.maximumSelectedSeconds + 1e-6 ||
      (duration > SHORT_SOURCE_SECONDS && selected / duration >= limits.maximumCoverageRatio)) invalidSelection();
    let adjacentChain = 1;
    for (let index = 1; index < moments.length; index++) {
      const gap = moments[index].start_seconds - moments[index - 1].end_seconds;
      adjacentChain = gap <= limits.adjacencyThresholdSeconds ? adjacentChain + 1 : 1;
      if (adjacentChain >= 3) invalidSelection();
    }
  }
  return { summary: value.summary, moments };
}

module.exports = { ANALYSIS_SCHEMA, MAX_MOMENTS, validateVideoAnalysis };
