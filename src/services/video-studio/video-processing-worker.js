const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { getVideoWorkerConfiguration } = require("../../config/video-worker");
const { logServerError } = require("../../utils/shared/logger");
const { createVideoProcessingJobs } = require("./video-processing-jobs");
const { downloadVideoOriginal } = require("./video-original-download");
const { probeVideoFile } = require("./video-probe");
const { generateVideoProxy, validateVideoProxy } = require("./video-proxy");
const { createVideoProxyStorage } = require("./video-proxy-storage");
const { safeVideoProcessingError, videoProcessingError } = require("./video-processing-errors");
const { createVideoGeminiService } = require("./video-gemini");
const { createVideoAIAnalysisStorage } = require("./video-ai-analysis-storage");
const { renderVideoHighlight } = require("./video-highlight-renderer");
const { createVideoEditedStorage } = require("./video-edited-storage");

function mapHighlightRenderProgress(value) {
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return value >= 100 ? 97 : Math.min(96, 90 + Math.floor(value * 7 / 100));
}

function createVideoProcessingWorker({
  jobs = createVideoProcessingJobs(), configuration = getVideoWorkerConfiguration(),
  download = downloadVideoOriginal, probe = probeVideoFile,
  generateProxy = generateVideoProxy, validateProxy = validateVideoProxy, proxies = createVideoProxyStorage(),
  gemini = createVideoGeminiService(), analyses = createVideoAIAnalysisStorage(),
  renderHighlight = renderVideoHighlight, editedStorage = createVideoEditedStorage(),
  files = fs, tempRoot = os.tmpdir(), logError = logServerError,
  logInfo = message => console.log(message), wait = delay
} = {}) {
  let busy = false;

  async function runOnce({ signal } = {}) {
    if (busy || signal?.aborted) return false;
    busy = true;
    let job;
    let directory;
    let uploadedProxy;
    let uploadedEdited;
    let stage = "preparing";
    let fallback = "VIDEO_PROCESSING_FAILED";
    try {
      job = await jobs.claim();
      if (!job) return false;
      stage = job.work_kind === "ai_reanalysis" ? "preparing_ai_reanalysis"
        : job.work_kind === "ai_analysis" ? "preparing_ai_analysis"
        : job.work_kind === "highlight_render" ? "preparing_highlight_render" : "preparing";
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      if (job.work_kind === "highlight_render") {
        fallback = "HIGHLIGHT_RENDER_FAILED";
        const original = await jobs.loadOriginal(job);
        if (original.asset_role !== "original") throw videoProcessingError("INVALID_ORIGINAL_ASSET");
        const trusted = await jobs.highlightContext(original, { signal, targetDurationSeconds: job.target_duration_seconds });
        if (trusted.context.target_duration_seconds !== Number(job.target_duration_seconds)) {
          throw videoProcessingError("HIGHLIGHT_ANALYSIS_REQUIRED");
        }
        directory = await files.mkdtemp(path.join(path.resolve(tempRoot), "partyshop-video-highlight-"));
        if (files.statfs) {
          const disk = await files.statfs(directory);
          if (Number(disk.bavail) * Number(disk.bsize) < original.file_size * 2 + 256 * 1024 ** 2) {
            throw videoProcessingError("TEMP_STORAGE_INSUFFICIENT");
          }
        }
        const originalPath = path.join(directory, `original.${original.extension}`);
        const outputPath = path.join(directory, "highlight.mp4");
        stage = "downloading_original_for_render";
        fallback = "B2_DOWNLOAD_FAILED";
        await jobs.stage(job, stage, 87);
        await download(original, originalPath, { signal, timeoutMs: configuration.downloadTimeoutMs });
        stage = "rendering_highlight";
        fallback = "HIGHLIGHT_RENDER_FAILED";
        await jobs.stage(job, stage, 90);
        let renderProgress = 90;
        const metadata = await renderHighlight(originalPath, outputPath, original, trusted.plan, {
          signal, ffmpegPath: configuration.ffmpegPath, ffprobePath: configuration.ffprobePath,
          onProgress: async value => {
            const mapped = mapHighlightRenderProgress(value);
            if (mapped === null || mapped <= renderProgress) return;
            renderProgress = mapped;
            stage = mapped === 97 ? "validating_highlight" : "rendering_highlight";
            await jobs.stage(job, stage, mapped);
          }
        });
        if (renderProgress < 97) {
          stage = "validating_highlight";
          await jobs.stage(job, stage, 97);
        }
        if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
        stage = "uploading_edited_video";
        fallback = "EDITED_UPLOAD_FAILED";
        await jobs.stage(job, stage, 98);
        uploadedEdited = editedStorage.prepare(original, metadata);
        await editedStorage.upload(uploadedEdited, outputPath, { signal });
        stage = "registering_edited_video";
        fallback = "DATABASE_UPDATE_FAILED";
        await jobs.stage(job, stage, 99);
        await jobs.finishHighlight(job, original, uploadedEdited, {
          renderIdentity: trusted.render_identity,
          targetDurationSeconds: trusted.context.target_duration_seconds
        });
        uploadedEdited = null;
        logInfo(`Video Studio job ${job.id}: final highlight ready (100%); ${metadata.duration_seconds}s validated.`);
        return true;
      }
      const reanalysis = job.work_kind === "ai_reanalysis";
      if (reanalysis) job = { ...job, work_kind: "ai_analysis" };
      if (job.work_kind === "ai_analysis") {
        stage = reanalysis ? "preparing_ai_reanalysis" : "preparing_ai_analysis";
        fallback = "GEMINI_ANALYSIS_FAILED";
        if (!gemini.configurationStatus().gemini_configured) throw videoProcessingError("GEMINI_NOT_CONFIGURED");
        const original = await jobs.loadOriginal(job);
        const context = await jobs.analysisContext(original, { signal, targetDurationSeconds: job.target_duration_seconds });
        const saved = reanalysis ? null : await analyses.read(context, { signal });
        if (!saved) {
          const progress = { downloading_ai_proxy: 78, uploading_to_gemini: 80,
            waiting_for_gemini: 82, analyzing_with_gemini: 84, saving_ai_analysis: 84 };
          const reanalysisStages = { downloading_ai_proxy: "downloading_ai_proxy_for_reanalysis",
            uploading_to_gemini: "uploading_to_gemini_for_reanalysis",
            waiting_for_gemini: "waiting_for_gemini_reanalysis",
            analyzing_with_gemini: "analyzing_with_gemini_reanalysis",
            saving_ai_analysis: "saving_ai_reanalysis" };
          const result = await gemini.analyzeVideoProxy({ projectId: job.project_id, originalAssetId: job.original_asset_id,
            targetDurationSeconds: context.target_duration_seconds }, {
            explicitAction: true, signal, onStage: async name => {
              if (!Object.hasOwn(progress, name)) throw videoProcessingError("GEMINI_ANALYSIS_FAILED");
              stage = reanalysis ? reanalysisStages[name] : name;
              await jobs.stage(job, stage, progress[name]);
            }
          });
          if (signal?.aborted) throw videoProcessingError("GEMINI_CANCELLED");
          if (result.skipped || !result.gemini_configured) throw videoProcessingError("GEMINI_NOT_CONFIGURED");
          if (result.model !== context.model || Number(result.proxy_asset_id) !== context.proxy_asset_id ||
            Number(result.target_duration_seconds) !== context.target_duration_seconds) {
            throw videoProcessingError("GEMINI_PROXY_UNAVAILABLE");
          }
          stage = reanalysis ? "saving_ai_reanalysis" : "saving_ai_analysis";
          await jobs.stage(job, stage, 84);
          await analyses.save(context, result.analysis, { signal });
        }
        if (signal?.aborted) throw videoProcessingError("GEMINI_CANCELLED");
        await jobs.finishAnalysis(job, { continueAutoEdit: true });
        if (reanalysis) logInfo(`Video Studio job ${job.id}: new AI highlight selection ready (85%); final rendering queued automatically.`);
        else logInfo(`Video Studio job ${job.id}: AI analysis ready (85%); final rendering queued automatically.`);
        return true;
      }
      const original = await jobs.loadOriginal(job);
      fallback = "PROXY_VERIFICATION_FAILED";
      const existing = await proxies.findValid(original, { signal });
      if (existing) {
        if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
        await jobs.finishProxy(job, original, existing, { continueAutoEdit: true });
        logInfo(`Video Studio job ${job.id}: existing analysis proxy ready (75%); Gemini analysis queued automatically.`);
        return true;
      }
      fallback = "TEMP_FILE_FAILED";
      directory = await files.mkdtemp(path.join(path.resolve(tempRoot), "partyshop-video-probe-"));
      if (files.statfs) {
        const disk = await files.statfs(directory);
        // Reserve room for both files and encoding/container overhead.
        if (Number(disk.bavail) * Number(disk.bsize) < original.file_size * 2 + 256 * 1024 ** 2) {
          throw videoProcessingError("TEMP_STORAGE_INSUFFICIENT");
        }
      }
      const filePath = path.join(directory, `original.${original.extension}`);
      const proxyPath = path.join(directory, "analysis-proxy.mp4");
      stage = "downloading";
      fallback = "DATABASE_UPDATE_FAILED";
      await jobs.stage(job, stage, 15);
      fallback = "B2_DOWNLOAD_FAILED";
      await download(original, filePath, { signal, timeoutMs: configuration.downloadTimeoutMs });
      stage = "probing";
      fallback = "DATABASE_UPDATE_FAILED";
      await jobs.stage(job, stage, 30);
      fallback = "FFPROBE_FAILED";
      const metadata = await probe(filePath, {
        signal, ffprobePath: configuration.ffprobePath, timeoutMs: configuration.probeTimeoutMs, includeStreamSelection: true
      });
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      stage = "saving_metadata";
      fallback = "DATABASE_UPDATE_FAILED";
      await jobs.stage(job, stage, 40);
      await jobs.saveMetadata(job, original, metadata);
      Object.assign(original, metadata);
      stage = "generating_proxy";
      await jobs.stage(job, stage, 55);
      fallback = "FFMPEG_FAILED";
      await generateProxy(filePath, proxyPath, metadata, {
        signal, ffmpegPath: configuration.ffmpegPath, timeoutMs: configuration.proxyTimeoutMs,
        onProgress: progress => jobs.stage(job, "generating_proxy", progress)
      });
      stage = "validating_proxy";
      fallback = "DATABASE_UPDATE_FAILED";
      await jobs.stage(job, stage, 70);
      fallback = "INVALID_PROXY";
      const proxyMetadata = await validateProxy(proxyPath, metadata, {
        probe, files, signal, ffprobePath: configuration.ffprobePath, timeoutMs: configuration.probeTimeoutMs
      });
      await jobs.stage(job, stage, 72);
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      stage = "uploading_proxy";
      await jobs.stage(job, stage, 73);
      uploadedProxy = proxies.prepare(original, proxyMetadata);
      fallback = "PROXY_UPLOAD_FAILED";
      await proxies.upload(uploadedProxy, proxyPath, { signal });
      await jobs.stage(job, stage, 74);
      if (!await proxies.verify(uploadedProxy, { signal })) throw videoProcessingError("PROXY_VERIFICATION_FAILED");
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      fallback = "PROXY_REGISTRATION_FAILED";
      await jobs.finishProxy(job, original, uploadedProxy, { continueAutoEdit: true });
      uploadedProxy = null;
      logInfo(`Video Studio job ${job.id}: proxy ready (75%); Gemini analysis queued automatically.`);
      return true;
    } catch (error) {
      const safe = safeVideoProcessingError(error, fallback);
      logError(job ? `Video Studio job ${job.id} ${stage}` : "claim Video Studio job", safe);
      if (job) {
        try { await jobs.fail(job, stage, safe); }
        catch { logError(`record Video Studio job ${job.id} failure`, videoProcessingError("DATABASE_UPDATE_FAILED")); }
      }
      return Boolean(job);
    } finally {
      if (uploadedEdited) {
        try { await editedStorage.remove(uploadedEdited); }
        catch { logError("clean unregistered Video Studio edited video", videoProcessingError("EDITED_UPLOAD_FAILED")); }
      }
      if (uploadedProxy) {
        try { await proxies.remove(uploadedProxy); }
        catch { logError("clean unregistered Video Studio proxy", videoProcessingError("PROXY_UPLOAD_FAILED")); }
      }
      if (directory) {
        try {
          // Delete only the directory just created within this worker's temp root.
          const resolved = path.resolve(directory);
          if (path.dirname(resolved) !== path.resolve(tempRoot) || !/^partyshop-video-(?:probe|highlight)-/.test(path.basename(resolved))) {
            throw new Error("Unexpected temporary directory.");
          }
          await files.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
          if (job) logInfo(`Video Studio job ${job.id}: temporary files removed.`);
        } catch { logError("clean Video Studio temporary files", videoProcessingError("TEMP_FILE_FAILED")); }
      }
      busy = false;
    }
  }

  async function run({ signal } = {}) {
    while (!signal?.aborted) {
      await runOnce({ signal });
      if (signal?.aborted) break;
      try { await wait(configuration.pollIntervalMs, undefined, { signal }); }
      catch (error) { if (!signal?.aborted) throw error; }
    }
  }

  return { run, runOnce };
}

module.exports = { createVideoProcessingWorker, mapHighlightRenderProgress };
