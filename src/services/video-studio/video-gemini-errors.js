const ERRORS = Object.freeze({
  GEMINI_ACTION_REQUIRED: "Video analysis requires an explicit authorized processing action.",
  GEMINI_NOT_CONFIGURED: "Video AI analysis is not configured.",
  GEMINI_PROXY_UNAVAILABLE: "A valid analysis proxy is required for this project and original.",
  GEMINI_PROXY_TOO_LARGE: "The analysis proxy exceeds the Gemini file upload limit.",
  GEMINI_DOWNLOAD_FAILED: "The private analysis proxy could not be downloaded.",
  GEMINI_UPLOAD_FAILED: "The analysis proxy could not be uploaded for AI analysis.",
  GEMINI_FILE_FAILED: "Gemini could not prepare the uploaded analysis proxy.",
  GEMINI_TIMEOUT: "Video AI analysis exceeded its time limit. Please try again later.",
  GEMINI_CANCELLED: "Video AI analysis was interrupted.",
  GEMINI_AUTH_FAILED: "Gemini authentication failed. Check the server configuration.",
  GEMINI_RATE_LIMITED: "Gemini quota or rate limits prevented analysis. Please try again later.",
  GEMINI_INVALID_RESULT: "The video analysis response was invalid.",
  AI_HIGHLIGHT_SELECTION_INVALID: "The AI response did not contain a valid concise highlight selection.",
  GEMINI_ANALYSIS_FAILED: "Video AI analysis could not be completed. Please try again later.",
  GEMINI_CLEANUP_FAILED: "An analysis temporary file could not be removed."
});

module.exports = { GEMINI_ERRORS: ERRORS };
