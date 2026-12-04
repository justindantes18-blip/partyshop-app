const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { validateVideoHighlightPlan } = require("./video-highlight-plan");
const { validateEditedVideo } = require("./video-edited-validation");
const { videoProcessingError, safeVideoProcessingError } = require("./video-processing-errors");

function validateHighlightPaths(originalPath, outputPath) {
  if (typeof originalPath !== "string" || typeof outputPath !== "string" ||
    !path.isAbsolute(originalPath) || !path.isAbsolute(outputPath) || originalPath !== path.resolve(originalPath) ||
    outputPath !== path.resolve(outputPath) || path.dirname(originalPath) !== path.dirname(outputPath) ||
    path.dirname(path.dirname(outputPath)) !== path.resolve(os.tmpdir()) ||
    !/^partyshop-video-highlight-[a-zA-Z0-9_-]+$/.test(path.basename(path.dirname(outputPath))) ||
    !/^original\.(mp4|mov)$/.test(path.basename(originalPath)) || path.basename(outputPath) !== "highlight.mp4") {
    throw videoProcessingError("INVALID_EDITED_VIDEO");
  }
}

function highlightArguments(originalPath, outputPath, original, plan) {
  validateHighlightPaths(originalPath, outputPath);
  if (original?.asset_role !== "original" || ![original.width, original.height].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0) ||
    typeof original.video_codec !== "string" || !/^[a-zA-Z0-9_]{1,50}$/.test(original.video_codec) ||
    (original.audio_codec !== null && (typeof original.audio_codec !== "string" || !/^[a-zA-Z0-9_]{1,50}$/.test(original.audio_codec)))) {
    throw videoProcessingError("INVALID_ORIGINAL_ASSET");
  }
  const trusted = validateVideoHighlightPlan(plan, original.duration_seconds);
  const stream = (index, fallback) => {
    if (index === undefined) return fallback;
    if (!Number.isInteger(index) || index < 0 || index >= 64) throw videoProcessingError("INVALID_ORIGINAL_ASSET");
    return `0:${index}`;
  };
  const audio = Boolean(original.audio_codec), count = trusted.moments.length;
  const filters = [`[${stream(original.video_stream_index, "0:V:0")}]setpts=PTS-STARTPTS,split=${count}${trusted.moments.map((_, i) => `[vs${i}]`).join("")}`];
  if (audio) filters.push(`[${stream(original.audio_stream_index, "0:a:0")}]asetpts=PTS-STARTPTS,asplit=${count}${trusted.moments.map((_, i) => `[as${i}]`).join("")}`);
  // Padding by at most one pixel supports odd sources without cropping/scaling.
  trusted.moments.forEach((moment, i) => {
    const start = moment.start_seconds.toFixed(9), end = moment.end_seconds.toFixed(9);
    filters.push(`[vs${i}]trim=start=${start}:end=${end},setpts=PTS-STARTPTS,pad=ceil(iw/2)*2:ceil(ih/2)*2[v${i}]`);
    if (audio) filters.push(`[as${i}]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,apad=whole_dur=${moment.duration_seconds.toFixed(9)},atrim=duration=${moment.duration_seconds.toFixed(9)}[a${i}]`);
  });
  filters.push(`${trusted.moments.map((_, i) => `[v${i}]${audio ? `[a${i}]` : ""}`).join("")}concat=n=${count}:v=1:a=${audio ? 1 : 0}[video]${audio ? "[audio]" : ""}`);
  return ["-hide_banner", "-nostdin", "-n", "-loglevel", "warning", "-progress", "pipe:1", "-nostats",
    "-protocol_whitelist", "file", "-format_whitelist", "mov", "-enable_drefs", "0", "-use_absolute_path", "0",
    "-max_streams", "64", "-i", originalPath, "-filter_complex", filters.join(";"), "-map", "[video]",
    ...(audio ? ["-map", "[audio]"] : ["-an"]), "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-c:v", "libx264", "-crf", "20", "-preset", "fast", "-pix_fmt", "yuv420p",
    ...(audio ? ["-c:a", "aac", "-b:a", "192k"] : []), "-movflags", "+faststart", "-f", "mp4", outputPath];
}

function highlightProgress(line, duration) {
  const match = typeof line === "string" && /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
  if (!match || !Number.isFinite(duration) || duration <= 0) return null;
  // Both historical out_time_ms and out_time_us are expressed in microseconds.
  const time = Number(match[1]) / 1000000;
  return Number.isFinite(time) ? Math.min(100, Math.max(0, Math.floor(time / duration * 100))) : null;
}

async function renderVideoHighlight(originalPath, outputPath, original, plan, {
  ffmpegPath = "ffmpeg", timeoutMs = 21600000, signal, onProgress = async () => {},
  launch = spawn, files = fs, probe, ffprobePath = "ffprobe", now = Date.now
} = {}) {
  const args = highlightArguments(originalPath, outputPath, original, plan);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) throw videoProcessingError("HIGHLIGHT_RENDER_FAILED");
  let ownsOutput = false;
  try {
    if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    const directory = path.dirname(outputPath);
    const source = await files.lstat(originalPath);
    if (!source.isFile() || source.isSymbolicLink() ||
      await files.realpath(directory) !== path.join(await files.realpath(os.tmpdir()), path.basename(directory))) throw videoProcessingError("INVALID_ORIGINAL_ASSET");
    try { await files.lstat(outputPath); throw videoProcessingError("INVALID_EDITED_VIDEO"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    ownsOutput = true;
    await onProgress(0);
    if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    await new Promise((resolve, reject) => {
      let child, failure, timer, forceKill, closed = false, stderr = "", pending = "";
      let lastProgress = 0, lastUpdate = -Infinity, nextProgress = null, updates = null;
      const stop = code => {
        failure ||= videoProcessingError(code);
        if (closed) return;
        child?.kill("SIGTERM");
        forceKill ||= setTimeout(() => child?.kill("SIGKILL"), 3000);
        forceKill.unref?.();
      };
      const abort = () => stop("WORKER_STOPPED");
      const notify = progress => {
        nextProgress = progress;
        if (updates) return;
        updates = (async () => {
          while (nextProgress !== null && !failure) {
            const value = nextProgress; nextProgress = null;
            try { await onProgress(value); } catch { stop("HIGHLIGHT_RENDER_FAILED"); }
          }
        })().finally(() => { updates = null; });
      };
      try { child = launch(ffmpegPath, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
      catch (error) { reject(videoProcessingError(error.code === "ENOENT" ? "FFMPEG_NOT_FOUND" : "HIGHLIGHT_RENDER_FAILED")); return; }
      timer = setTimeout(() => stop("HIGHLIGHT_RENDER_TIMEOUT"), timeoutMs);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      child.stdout.on("data", chunk => {
        const lines = (pending + chunk.toString().slice(-65536)).split(/\r?\n/);
        pending = lines.pop().slice(-4096);
        for (const line of lines) {
          const progress = highlightProgress(line, plan.target_duration_seconds);
          // 100 is delivered only after ffprobe validation, not encoder completion.
          if (progress === null || progress >= 100 || progress <= lastProgress || now() - lastUpdate < 500 || failure) continue;
          lastProgress = progress; lastUpdate = now(); notify(progress);
        }
      });
      child.stderr.on("data", chunk => {
        stderr = (stderr + chunk.toString().slice(-16384)).slice(-16384);
        if (/No space left on device/i.test(stderr)) stop("TEMP_STORAGE_INSUFFICIENT");
      });
      child.once("error", error => { failure ||= videoProcessingError(error.code === "ENOENT" ? "FFMPEG_NOT_FOUND" : "HIGHLIGHT_RENDER_FAILED"); });
      child.once("close", async (code, exitSignal) => {
        closed = true; clearTimeout(timer); clearTimeout(forceKill);
        signal?.removeEventListener("abort", abort);
        await updates;
        if (failure) reject(failure);
        else if (code !== 0 || exitSignal) reject(videoProcessingError("HIGHLIGHT_RENDER_FAILED"));
        else resolve();
      });
    });
    if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    const metadata = await validateEditedVideo(outputPath, original, plan, { files, probe, ffprobePath, signal });
    if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    await onProgress(100);
    if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
    return metadata;
  } catch (error) {
    if (ownsOutput) {
      // Exact fixed-name output in this private temp directory; never the source.
      try { await files.rm(outputPath, { force: true, maxRetries: 3, retryDelay: 100 }); }
      catch { throw videoProcessingError("TEMP_FILE_FAILED"); }
    }
    throw safeVideoProcessingError(error, signal?.aborted ? "WORKER_STOPPED" : "HIGHLIGHT_RENDER_FAILED");
  }
}

module.exports = { renderVideoHighlight, highlightArguments, highlightProgress, validateHighlightPaths };
