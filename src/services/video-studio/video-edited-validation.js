const fs = require("node:fs/promises");
const { probeVideoFile } = require("./video-probe");
const { validateVideoHighlightPlan } = require("./video-highlight-plan");
const { videoProcessingError } = require("./video-processing-errors");

const EDITED_MAX_BYTES = 5 * 1024 ** 3;
function validateEditedMetadata(metadata) {
  const positive = value => typeof value === "number" && Number.isFinite(value) && value > 0;
  if (!metadata || !Number.isSafeInteger(metadata.file_size) || metadata.file_size <= 0 || metadata.file_size > EDITED_MAX_BYTES ||
    !positive(metadata.duration_seconds) || !Number.isSafeInteger(metadata.width) || metadata.width < 2 || metadata.width % 2 ||
    !Number.isSafeInteger(metadata.height) || metadata.height < 2 || metadata.height % 2 ||
    (metadata.fps !== null && (!positive(metadata.fps) || metadata.fps > 99999.999)) ||
    metadata.video_codec !== "h264" || ![null, "aac"].includes(metadata.audio_codec)) throw videoProcessingError("INVALID_EDITED_VIDEO");
  return { file_size: metadata.file_size, duration_seconds: metadata.duration_seconds,
    width: metadata.width, height: metadata.height, fps: metadata.fps,
    video_codec: metadata.video_codec, audio_codec: metadata.audio_codec };
}

async function validateEditedVideo(filePath, original, plan, { probe = probeVideoFile, files = fs, ...options } = {}) {
  const trusted = validateVideoHighlightPlan(plan, original.duration_seconds);
  try {
    const stat = await files.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || !Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > EDITED_MAX_BYTES) throw videoProcessingError("INVALID_EDITED_VIDEO");
    const metadata = validateEditedMetadata({ ...await probe(filePath, options), file_size: stat.size });
    const tolerance = Math.max(1, trusted.target_duration_seconds * 0.02);
    if (Math.abs(metadata.duration_seconds - trusted.target_duration_seconds) > tolerance) throw videoProcessingError("HIGHLIGHT_DURATION_MISMATCH");
    if (original.audio_codec ? metadata.audio_codec !== "aac" : metadata.audio_codec !== null) throw videoProcessingError("INVALID_EDITED_VIDEO");
    // FFmpeg autorotation may exchange width/height. Only even-pixel padding is allowed.
    const matches = (width, height) => metadata.width === Math.ceil(Number(width) / 2) * 2 && metadata.height === Math.ceil(Number(height) / 2) * 2;
    if (!matches(original.width, original.height) && !matches(original.height, original.width)) throw videoProcessingError("INVALID_EDITED_VIDEO");
    return metadata;
  } catch (error) {
    if (options.signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    if (["HIGHLIGHT_DURATION_MISMATCH", "FFPROBE_NOT_FOUND", "FFPROBE_TIMEOUT"].includes(error.code)) throw videoProcessingError(error.code);
    throw videoProcessingError("INVALID_EDITED_VIDEO");
  }
}
module.exports = { validateEditedMetadata, validateEditedVideo, EDITED_MAX_BYTES };
