function cleanJsonResponse(
  text = ""
) {
  return String(text || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

function safeJsonParse(
  text,
  fallback = null
) {
  try {
    return JSON.parse(
      cleanJsonResponse(text)
    );
  } catch (error) {
    return fallback;
  }
}

module.exports = {
  cleanJsonResponse,
  safeJsonParse
};