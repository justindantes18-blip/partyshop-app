const express = require("express");
const { pipeline } = require("node:stream/promises");

const {
  getBackOfficeActor,
  requireBackOffice
} = require("../../middleware/auth");
const {
  logAdminActivity
} = require("../../services/admin/admin-activity");
const {
  createVideoProject,
  getVideoProject,
  listVideoProjects,
  updateVideoProject
} = require("../../services/video-studio/video-projects");
const {
  listVideoOriginalAssets
} = require("../../services/video-studio/video-original-assets");
const {
  createVideoProjectDeletionService
} = require("../../services/video-studio/video-project-deletion");
const {
  createVideoOriginalContentService
} = require("../../services/video-studio/video-original-content");
const { logServerError } = require("../../utils/shared/logger");

const EXPECTED_VIDEO_DISCONNECT_CODES = new Set([
  "ERR_STREAM_PREMATURE_CLOSE",
  "ERR_STREAM_UNABLE_TO_PIPE",
  "ECONNABORTED",
  "ECONNRESET"
]);

function isExpectedVideoClientDisconnect(error, {
  clientClosed = false,
  upstreamFailed = false,
  req,
  res
} = {}) {
  if (upstreamFailed) return false;
  const connectionClosed = clientClosed || req?.aborted ||
    (req?.destroyed && res?.destroyed);
  return Boolean(connectionClosed && (
    clientClosed || EXPECTED_VIDEO_DISCONNECT_CODES.has(String(error?.code || ""))
  ));
}

async function pipeVideoOriginalContent(req, res, body, {
  pipe = pipeline,
  logError = logServerError,
  operation = "stream private Video Studio original"
} = {}) {
  let clientClosed = false;
  let upstreamFailed = false;

  const closeUpstreamForClient = () => {
    if (clientClosed || upstreamFailed || res.writableEnded) return;
    clientClosed = true;
    body.destroy?.();
  };
  const noteUpstreamFailure = () => {
    if (!clientClosed) upstreamFailed = true;
  };

  req.once?.("aborted", closeUpstreamForClient);
  res.once("close", closeUpstreamForClient);
  body.once?.("error", noteUpstreamFailure);
  try {
    await pipe(body, res);
    return true;
  } catch (error) {
    if (isExpectedVideoClientDisconnect(error, {
      clientClosed, upstreamFailed, req, res
    })) return false;

    body.destroy?.();
    if (res.destroyed || res.writableEnded || res.headersSent) {
      logError(operation, {
        name: error?.name,
        code: error?.code,
        message: "Private Video Studio streaming failed after the response started."
      });
      if (!res.destroyed && !res.writableEnded) res.destroy?.();
      return false;
    }
    throw error;
  } finally {
    req.off?.("aborted", closeUpstreamForClient);
    res.off("close", closeUpstreamForClient);
    body.off?.("error", noteUpstreamFailure);
  }
}

function createVideoProjectRoutes({
  authorize = requireBackOffice,
  createProject = createVideoProject,
  getProject = getVideoProject,
  listOriginals = listVideoOriginalAssets,
  listProjects = listVideoProjects,
  updateProject = updateVideoProject,
  deletion = createVideoProjectDeletionService(),
  originalContent = createVideoOriginalContentService(),
  streamPipeline = pipeline,
  streamLogError = logServerError,
  getActor = getBackOfficeActor,
  recordActivity = logAdminActivity
} = {}) {
  const router = express.Router();

  // requireBackOffice authenticates and reloads the current account itself.
  // Express forwards async failures to the existing globalErrorHandler.
  router.post("/video-studio/projects", authorize, async (req, res) => {
    const project = await createProject(req.body, {
      actorId: req.authUser.id
    });
    const actor = getActor(req);
    recordActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "add",
      module: "video_studio",
      target_id: project.id,
      target_name: project.project_name,
      details: "Created a Video Studio project."
    });

    return res.status(201).json({
      message: "Video Studio project created successfully.",
      project
    });
  });

  router.get("/video-studio/projects", authorize, async (_req, res) => {
    return res.json({ projects: await listProjects() });
  });

  router.get("/video-studio/projects/:id", authorize, async (req, res) => {
    const project = await getProject(req.params.id);
    return res.json({
      project,
      original_assets: await listOriginals(project.id)
    });
  });

  router.get("/video-studio/projects/:id/originals/:assetId/content", authorize, async (req, res) => {
    let content;
    try {
      content = await originalContent.open(req.params.id, req.params.assetId, req.get("Range"));
    } catch (error) {
      if (error?.statusCode === 416) res.set("Content-Range", error.contentRange);
      throw error;
    }
    res.status(content.range ? 206 : 200);
    res.set("Accept-Ranges", "bytes");
    res.set("Content-Type", content.contentType);
    res.set("Content-Length", String(content.contentLength));
    res.set("Cache-Control", "private, no-store");
    if (content.range) {
      res.set("Content-Range", `bytes ${content.range.start}-${content.range.end}/${content.totalSize}`);
    }
    await pipeVideoOriginalContent(req, res, content.body, {
      pipe: streamPipeline,
      logError: streamLogError
    });
  });

  router.patch("/video-studio/projects/:id", authorize, async (req, res) => {
    const project = await updateProject(req.params.id, req.body);
    const actor = getActor(req);
    recordActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "edit",
      module: "video_studio",
      target_id: project.id,
      target_name: project.project_name,
      details: "Updated Video Studio project information."
    });

    return res.json({
      message: "Video Studio project updated successfully.",
      project
    });
  });

  router.delete("/video-studio/projects/:id", authorize, async (req, res) => {
    let result;
    try {
      result = await deletion.remove(req.params.id);
    } catch (error) {
      if (String(error?.code || "").startsWith("B2_PROJECT_")) {
        logServerError("permanently delete Video Studio project storage", {
          name: error?.name,
          code: error?.code,
          message: "Private project storage cleanup failed."
        });
        return res.status(502).json({ message: error.message });
      }
      throw error;
    }
    const actor = getActor(req);
    recordActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "delete",
      module: "video_studio",
      target_id: result.project.id,
      target_name: result.project.project_name,
      details: "Deleted Video Studio project and its private project assets."
    });
    return res.json({
      success: true,
      message: "Video Studio project deleted successfully.",
      project_id: result.project.id
    });
  });

  return router;
}

module.exports = {
  createVideoProjectRoutes,
  isExpectedVideoClientDisconnect,
  pipeVideoOriginalContent
};
