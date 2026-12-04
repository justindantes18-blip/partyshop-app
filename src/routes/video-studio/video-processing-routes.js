const express = require("express");
const { pipeline } = require("node:stream/promises");
const { requireBackOffice, getBackOfficeActor } = require("../../middleware/auth");
const { logAdminActivity } = require("../../services/admin/admin-activity");
const { createVideoProcessingJobs } = require("../../services/video-studio/video-processing-jobs");
const { isGeminiConfigured } = require("../../services/video-studio/video-gemini");
const { createVideoFinalHighlightService, finalHighlightDownloadName } = require("../../services/video-studio/video-final-highlights");
const { pipeVideoOriginalContent } = require("./video-project-routes");
const { logServerError } = require("../../utils/shared/logger");

function createVideoProcessingRoutes({
  authorize = requireBackOffice, jobs = createVideoProcessingJobs(), recordActivity = logAdminActivity,
  configured = isGeminiConfigured, finalHighlights = createVideoFinalHighlightService(),
  streamPipeline = pipeline, streamLogError = logServerError
} = {}) {
  const router = express.Router();
  router.get("/video-studio/ai-status", authorize, (_req, res) => res.json({ gemini_configured: Boolean(configured()) }));
  router.post("/video-studio/projects/:id/originals/:assetId/analyze-with-ai", authorize, async (req, res) => {
    const result = await jobs.startAI(req.params.id, req.params.assetId, { actorId: req.authUser.id });
    return res.status(result.reused ? 200 : 202).json({ success: true, ...result });
  });
  router.get("/video-studio/projects/:id/originals/:assetId/ai-analysis", authorize, async (req, res) => {
    return res.json(await jobs.getAnalysis(req.params.id, req.params.assetId));
  });
  router.get("/video-studio/projects/:id/originals/:assetId/final-highlight", authorize, async (req, res) => {
    return res.json(await finalHighlights.current(req.params.id, req.params.assetId));
  });
  router.get("/video-studio/projects/:id/edited-assets/:editedAssetId/content", authorize, async (req, res) => {
    let content;
    try { content = await finalHighlights.open(req.params.id, req.params.editedAssetId, req.get("Range")); }
    catch (error) {
      if (error?.statusCode === 416) res.set("Content-Range", error.contentRange);
      throw error;
    }
    res.status(content.range ? 206 : 200);
    res.set("Accept-Ranges", "bytes");
    res.set("Content-Type", content.contentType);
    res.set("Content-Length", String(content.contentLength));
    res.set("Cache-Control", "private, no-store");
    if (content.range) res.set("Content-Range", `bytes ${content.range.start}-${content.range.end}/${content.totalSize}`);
    await pipeVideoOriginalContent(req, res, content.body, {
      pipe: streamPipeline, logError: streamLogError,
      operation: "stream private Video Studio edited highlight"
    });
  });
  router.get("/video-studio/projects/:id/edited-assets/:editedAssetId/download", authorize, async (req, res) => {
    const content = await finalHighlights.open(req.params.id, req.params.editedAssetId);
    res.status(200);
    res.set("Content-Type", content.contentType);
    res.set("Content-Length", String(content.contentLength));
    res.set("Content-Disposition", `attachment; filename="${finalHighlightDownloadName(req.params.id, content.asset.version_number)}"`);
    res.set("Cache-Control", "private, no-store");
    const completed = await pipeVideoOriginalContent(req, res, content.body, {
      pipe: streamPipeline, logError: streamLogError,
      operation: "download private Video Studio edited highlight"
    });
    if (completed) {
      const actor = getBackOfficeActor(req);
      recordActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "view", module: "video_studio",
        target_id: Number(req.params.id), target_name: finalHighlightDownloadName(req.params.id, content.asset.version_number),
        details: `Downloaded private final highlight version ${content.asset.version_number}.` });
    }
  });
  router.post("/video-studio/projects/:id/edited-assets/:editedAssetId/approve", authorize, async (req, res) => {
    const result = await finalHighlights.approve(req.params.id, req.params.editedAssetId, { signal: req.signal });
    const actor = getBackOfficeActor(req);
    if (!result.already_approved) {
      recordActivity({
        admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "video_studio",
        target_id: result.asset.id, target_name: `Approved highlight version ${result.asset.version_number}`,
        details: `Explicitly approved final highlight version ${result.asset.version_number} for Booking ${result.booking.id} Customer Media.`
      });
    }
    return res.status(result.already_approved ? 200 : 201).json({
      success: true,
      asset: result.asset,
      booking: result.booking,
      approval: { available: true, approved: true, customer_media_available: true },
      already_approved: result.already_approved
    });
  });
  router.post("/video-studio/projects/:id/originals/:assetId/create-highlight", authorize, async (req, res) => {
    const result = await jobs.startHighlight(req.params.id, req.params.assetId, { actorId: req.authUser.id });
    if (!result.reused) {
      const actor = getBackOfficeActor(req);
      recordActivity({
        admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "video_studio",
        target_id: result.job.project_id, target_name: `Highlight render job ${result.job.id}`,
        details: "Queued an explicit private highlight render from the current saved AI analysis."
      });
    }
    return res.status(result.reused ? 200 : 202).json({ success: true, ...result });
  });
  router.post("/video-studio/projects/:id/originals/:assetId/generate-another-highlight", authorize, async (req, res) => {
    const result = await jobs.startNewAnalysis(req.params.id, req.params.assetId, { actorId: req.authUser.id });
    if (!result.reused) {
      const actor = getBackOfficeActor(req);
      recordActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "video_studio",
        target_id: result.job.project_id, target_name: `New highlight selection job ${result.job.id}`,
        details: "Requested a new explicit Gemini highlight selection; previous edited versions were preserved." });
    }
    return res.status(result.reused ? 200 : 202).json({ success: true, ...result });
  });
  router.get("/video-studio/projects/:id/processing-jobs", authorize, async (req, res) => {
    return res.json({ jobs: await jobs.latest(req.params.id) });
  });
  router.post("/video-studio/projects/:id/start-auto-edit", authorize, async (req, res) => {
    const result = await jobs.start(req.params.id, req.body, { actorId: req.authUser.id });
    if (!result.reused) {
      const actor = getBackOfficeActor(req);
      recordActivity({
        admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "video_studio",
        target_id: result.job.project_id, target_name: `Video processing job ${result.job.id}`,
        details: "Queued original-video technical probing. Editing has not started."
      });
    }
    return res.status(result.reused ? 200 : 202).json({ success: true, ...result });
  });
  router.get("/video-studio/projects/:id/processing-jobs/:jobId", authorize, async (req, res) => {
    return res.json({ job: await jobs.get(req.params.id, req.params.jobId) });
  });
  return router;
}

module.exports = { createVideoProcessingRoutes };
