function workerMilliseconds(value, fallback, minimum, maximum) {
  if (value === undefined || value === "") return fallback;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum || result > maximum) {
    throw new Error("Video worker timing configuration is outside its supported range.");
  }
  return result;
}

function getVideoWorkerConfiguration(environment = process.env) {
  return {
    ffprobePath: String(environment.FFPROBE_PATH || "ffprobe").trim() || "ffprobe",
    ffmpegPath: String(environment.FFMPEG_PATH || "ffmpeg").trim() || "ffmpeg",
    proxyTimeoutMs: workerMilliseconds(environment.VIDEO_WORKER_PROXY_TIMEOUT_MS, 21600000, 1000, 86400000),
    pollIntervalMs: workerMilliseconds(environment.VIDEO_WORKER_POLL_INTERVAL_MS, 5000, 1000, 60000),
    probeTimeoutMs: workerMilliseconds(environment.VIDEO_WORKER_PROBE_TIMEOUT_MS, 120000, 1000, 900000),
    downloadTimeoutMs: workerMilliseconds(environment.VIDEO_WORKER_DOWNLOAD_TIMEOUT_MS, 1800000, 1000, 21600000)
  };
}

module.exports = { getVideoWorkerConfiguration };
