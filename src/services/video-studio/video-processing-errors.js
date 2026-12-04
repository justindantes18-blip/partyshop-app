const { GEMINI_ERRORS } = require("./video-gemini-errors");
const VIDEO_PROCESSING_ERRORS = Object.freeze({
  ...GEMINI_ERRORS,
  HIGHLIGHT_PLAN_EMPTY: "The analysis contains no moments to render.",
  INVALID_HIGHLIGHT_PLAN: "The highlight plan is invalid for this original video.",
  HIGHLIGHT_ANALYSIS_REQUIRED: "A current valid AI highlight analysis is required before rendering.",
  HIGHLIGHT_RENDER_FAILED: "The event highlight could not be rendered.",
  HIGHLIGHT_RENDER_TIMEOUT: "Event highlight rendering exceeded its time limit.",
  INVALID_EDITED_VIDEO: "The rendered highlight did not pass video validation.",
  HIGHLIGHT_DURATION_MISMATCH: "The rendered highlight duration does not match the selected moments.",
  EDITED_UPLOAD_FAILED: "The private edited highlight could not be uploaded or cleaned up.",
  EDITED_VERIFICATION_FAILED: "The private edited highlight could not be verified.",
  AI_ANALYSIS_STORAGE_FAILED: "The private AI analysis could not be saved or verified. Please try again later.",
  FFMPEG_NOT_FOUND: "FFmpeg is unavailable. Check the worker's FFMPEG_PATH configuration.",
  FFMPEG_FAILED: "FFmpeg could not generate the analysis proxy.",
  FFMPEG_TIMEOUT: "Analysis proxy generation exceeded the worker time limit.",
  INVALID_PROXY: "The generated analysis proxy did not pass video validation.",
  PROXY_DURATION_MISMATCH: "The analysis proxy does not preserve the original video duration.",
  PROXY_UPLOAD_FAILED: "The private analysis proxy could not be uploaded.",
  PROXY_VERIFICATION_FAILED: "The private analysis proxy could not be verified.",
  PROXY_REGISTRATION_FAILED: "The analysis proxy could not be registered.",
  TEMP_STORAGE_INSUFFICIENT: "The worker has insufficient temporary disk space.",
  B2_DOWNLOAD_FAILED: "The private original could not be downloaded. Please try again later.",
  TEMP_FILE_FAILED: "The worker could not prepare or write its temporary video file.",
  FFPROBE_NOT_FOUND: "ffprobe is unavailable. Check the worker's FFPROBE_PATH configuration.",
  FFPROBE_FAILED: "ffprobe could not read this original video.",
  FFPROBE_TIMEOUT: "Video probing exceeded the worker time limit.",
  INVALID_VIDEO: "The original does not contain a usable video stream.",
  INVALID_VIDEO_METADATA: "The original has invalid or incomplete technical video metadata.",
  INVALID_ORIGINAL_ASSET: "The original asset is unavailable or is not valid for this project.",
  DATABASE_UPDATE_FAILED: "The worker could not save the extracted video metadata.",
  WORKER_STOPPED: "The worker stopped before video preparation finished.",
  VIDEO_PROCESSING_FAILED: "Video preparation could not be completed."
});

function videoProcessingError(code) {
  const safeCode = Object.hasOwn(VIDEO_PROCESSING_ERRORS, code) ? code : "VIDEO_PROCESSING_FAILED";
  return Object.assign(new Error(VIDEO_PROCESSING_ERRORS[safeCode]), { code: safeCode });
}

function safeVideoProcessingError(error, fallback = "VIDEO_PROCESSING_FAILED") {
  if (error?.code === "ENOSPC") return videoProcessingError("TEMP_STORAGE_INSUFFICIENT");
  return videoProcessingError(Object.hasOwn(VIDEO_PROCESSING_ERRORS, error?.code) ? error.code : fallback);
}

module.exports = { VIDEO_PROCESSING_ERRORS, videoProcessingError, safeVideoProcessingError };
