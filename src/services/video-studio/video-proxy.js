const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { videoProcessingError } = require("./video-processing-errors");

const PROXY_WIDTH = 1280;
const PROXY_HEIGHT = 720;

function proxyProgress(line, duration) {
  const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
  const seconds = Number(duration);
  if (!match || !Number.isFinite(seconds) || seconds <= 0) return null;
  // FFmpeg's historical out_time_ms field also contains microseconds.
  const elapsed = Number(match[1]) / 1000000;
  if (!Number.isFinite(elapsed)) return null;
  return Math.max(55, Math.min(68, 55 + Math.floor(13 * elapsed / seconds)));
}

function proxyArguments(originalPath, proxyPath, metadata) {
  if (!path.isAbsolute(originalPath) || !path.isAbsolute(proxyPath) ||
    path.dirname(originalPath) !== path.dirname(proxyPath) || originalPath === proxyPath ||
    !/^original\.(mp4|mov)$/.test(path.basename(originalPath)) || path.basename(proxyPath) !== "analysis-proxy.mp4") {
    throw videoProcessingError("INVALID_PROXY");
  }
  const stream = index => Number.isInteger(index) && index >= 0 && index < 64;
  return [
    "-hide_banner", "-nostdin", "-n", "-loglevel", "warning", "-progress", "pipe:1", "-nostats",
    "-protocol_whitelist", "file", "-format_whitelist", "mov", "-enable_drefs", "0", "-use_absolute_path", "0",
    "-max_streams", "64", "-i", originalPath,
    "-map", stream(metadata.video_stream_index) ? `0:${metadata.video_stream_index}` : "0:V:0",
    "-map", stream(metadata.audio_stream_index) ? `0:${metadata.audio_stream_index}?` : "0:a:0?",
    "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", `scale=w='min(iw,${PROXY_WIDTH})':h='min(ih,${PROXY_HEIGHT})':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-f", "mp4", proxyPath
  ];
}

async function generateVideoProxy(originalPath, proxyPath, metadata, {
  ffmpegPath = "ffmpeg", timeoutMs = 21600000, signal, onProgress = async () => {},
  launch = spawn, now = Date.now
} = {}) {
  if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
  const args = proxyArguments(originalPath, proxyPath, metadata);
  await new Promise((resolve, reject) => {
    let child;
    let failure;
    let stderr = "";
    let pending = "";
    let lastProgress = 55;
    let lastUpdate = now();
    let updates = Promise.resolve();
    let forceKill;
    let timer;
    let closed = false;
    const stop = code => {
      failure ||= videoProcessingError(code);
      if (closed) return;
      child?.kill("SIGTERM");
      forceKill ||= setTimeout(() => child?.kill("SIGKILL"), 3000);
      forceKill.unref?.();
    };
    const abort = () => stop("WORKER_STOPPED");
    try { child = launch(ffmpegPath, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (error) { reject(videoProcessingError(error.code === "ENOENT" ? "FFMPEG_NOT_FOUND" : "FFMPEG_FAILED")); return; }
    timer = setTimeout(() => stop("FFMPEG_TIMEOUT"), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on("data", chunk => {
      pending += chunk.toString();
      const lines = pending.split(/\r?\n/);
      pending = lines.pop().slice(-4096);
      for (const line of lines) {
        const progress = proxyProgress(line, metadata.duration_seconds);
        if (progress === null || progress <= lastProgress || now() - lastUpdate < 3000 || failure) continue;
        lastProgress = progress;
        lastUpdate = now();
        updates = updates.then(() => onProgress(progress)).catch(() => stop("DATABASE_UPDATE_FAILED"));
      }
    });
    child.stderr.on("data", chunk => {
      stderr = (stderr + chunk.toString()).slice(-16384);
      if (/No space left on device/i.test(stderr)) failure = videoProcessingError("TEMP_STORAGE_INSUFFICIENT");
    });
    child.once("error", error => { failure ||= videoProcessingError(error.code === "ENOENT" ? "FFMPEG_NOT_FOUND" : "FFMPEG_FAILED"); });
    // Wait for actual child termination before the worker removes its directory.
    child.once("close", async (code, exitSignal) => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(forceKill);
      signal?.removeEventListener("abort", abort);
      await updates;
      if (failure) reject(failure);
      else if (code !== 0 || exitSignal) reject(videoProcessingError("FFMPEG_FAILED"));
      else resolve();
    });
  });
}

function validateProxyMetadata(metadata, original) {
  const number = value => Number.isFinite(Number(value)) && Number(value) > 0;
  if (!metadata || !number(metadata.duration_seconds) || !number(original.duration_seconds) ||
    !number(metadata.fps) || Number(metadata.fps) > 240 ||
    !Number.isInteger(Number(metadata.width)) || !Number.isInteger(Number(metadata.height)) ||
    metadata.width < 2 || metadata.height < 2 || metadata.width > PROXY_WIDTH || metadata.height > PROXY_HEIGHT ||
    metadata.width % 2 || metadata.height % 2 || metadata.video_codec !== "h264" ||
    (original.audio_codec ? metadata.audio_codec !== "aac" : metadata.audio_codec !== null)) {
    throw videoProcessingError("INVALID_PROXY");
  }
  const tolerance = Math.max(0.25, Math.min(1, Number(original.duration_seconds) * 0.01));
  if (Math.abs(Number(metadata.duration_seconds) - Number(original.duration_seconds)) > tolerance) {
    throw videoProcessingError("PROXY_DURATION_MISMATCH");
  }
  return metadata;
}

async function validateVideoProxy(filePath, original, { probe, files = fs, ...options }) {
  let stat;
  try { stat = await files.stat(filePath); }
  catch (error) { throw videoProcessingError(error.code === "ENOSPC" ? "TEMP_STORAGE_INSUFFICIENT" : "INVALID_PROXY"); }
  if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > 5 * 1024 ** 3) {
    throw videoProcessingError("INVALID_PROXY");
  }
  let metadata;
  try { metadata = await probe(filePath, options); }
  catch (error) { throw videoProcessingError(options.signal?.aborted ? "WORKER_STOPPED" : "INVALID_PROXY"); }
  return { ...validateProxyMetadata(metadata, original), file_size: stat.size };
}

module.exports = { generateVideoProxy, proxyArguments, proxyProgress, validateProxyMetadata, validateVideoProxy };
