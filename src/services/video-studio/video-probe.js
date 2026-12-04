const { execFile } = require("node:child_process");
const { videoProcessingError } = require("./video-processing-errors");

function positiveNumber(value) {
  if (!["string", "number"].includes(typeof value) || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function parseVideoFrameRate(value) {
  if (typeof value === "string" && value.includes("/")) {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const numerator = positiveNumber(match[1]);
    const denominator = positiveNumber(match[2]);
    return numerator && denominator ? positiveNumber(numerator / denominator) : null;
  }
  return positiveNumber(value);
}

function parseVideoProbeOutput(output, { includeStreamSelection = false } = {}) {
  let parsed;
  try { parsed = JSON.parse(output); }
  catch { throw videoProcessingError("INVALID_VIDEO_METADATA"); }
  const streams = Array.isArray(parsed?.streams) ? parsed.streams.filter(Boolean) : [];
  const videos = streams.filter(stream => stream.codec_type === "video" && !Number(stream.disposition?.attached_pic));
  videos.sort((left, right) => Number(right.disposition?.default || 0) - Number(left.disposition?.default || 0));
  const video = videos[0];
  if (!video) throw videoProcessingError("INVALID_VIDEO");
  const audioStreams = streams.filter(stream => stream.codec_type === "audio");
  const audio = audioStreams.find(stream => Number(stream.disposition?.default) === 1) || audioStreams[0];
  const duration = positiveNumber(parsed.format?.duration) || positiveNumber(video.duration);
  const width = positiveNumber(video.width);
  const height = positiveNumber(video.height);
  const codecValid = value => typeof value === "string" && /^[a-zA-Z0-9_]{1,50}$/.test(value);
  if (
    !duration || duration > 999999999.999 || Number(duration.toFixed(3)) <= 0 ||
    !Number.isInteger(width) || width > 2147483647 ||
    !Number.isInteger(height) || height > 2147483647 ||
    !codecValid(video.codec_name) || (audio && !codecValid(audio.codec_name))
  ) throw videoProcessingError("INVALID_VIDEO_METADATA");
  // Average rate represents variable-frame-rate clips better; fall back to the
  // nominal rate. Unknown rates remain NULL rather than storing 0/0 or NaN.
  const rate = parseVideoFrameRate(video.avg_frame_rate) || parseVideoFrameRate(video.r_frame_rate);
  const fps = rate && rate <= 99999.999 && Number(rate.toFixed(3)) > 0 ? Number(rate.toFixed(3)) : null;
  return {
    duration_seconds: Number(duration.toFixed(3)), width, height, fps,
    video_codec: video.codec_name, audio_codec: audio?.codec_name || null,
    ...(includeStreamSelection ? { video_stream_index: video.index, audio_stream_index: audio?.index } : {})
  };
}

function probeVideoFile(filePath, { ffprobePath = "ffprobe", timeoutMs = 120000, signal, execute = execFile, includeStreamSelection = false } = {}) {
  return new Promise((resolve, reject) => {
    execute(ffprobePath, [
      "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov",
      "-enable_drefs", "0", "-use_absolute_path", "0", "-max_streams", "64",
      "-print_format", "json", "-show_entries",
      "format=duration:stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration:stream_disposition=default,attached_pic",
      filePath
    ], {
      shell: false, windowsHide: true, encoding: "utf8", timeout: timeoutMs,
      maxBuffer: 1024 * 1024, signal
    }, (error, stdout) => {
      if (error) {
        return reject(videoProcessingError(signal?.aborted ? "WORKER_STOPPED"
          : error.code === "ENOENT" ? "FFPROBE_NOT_FOUND"
            : error.killed ? "FFPROBE_TIMEOUT" : "FFPROBE_FAILED"));
      }
      try { resolve(parseVideoProbeOutput(stdout, { includeStreamSelection })); }
      catch (parseError) { reject(parseError); }
    });
  });
}

module.exports = { parseVideoFrameRate, parseVideoProbeOutput, probeVideoFile };
