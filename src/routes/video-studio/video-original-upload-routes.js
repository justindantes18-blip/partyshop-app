const express = require("express");
const { requireBackOffice, getBackOfficeActor } = require("../../middleware/auth");
const { logAdminActivity } = require("../../services/admin/admin-activity");
const { createVideoOriginalUploadService } = require("../../services/video-studio/video-original-upload");

function createVideoOriginalUploadRoutes({
  authorize = requireBackOffice,
  uploads = createVideoOriginalUploadService(),
  recordActivity = logAdminActivity
} = {}) {
  const router = express.Router();

  router.post("/video-studio/projects/:id/originals/upload-url", authorize, async (req, res) => {
    const upload = await uploads.requestUpload(req.params.id, req.body, { actorId: req.authUser.id });
    return res.json({ success: true, ...upload });
  });

  router.post("/video-studio/projects/:id/originals/confirm-upload", authorize, async (req, res) => {
    const result = await uploads.confirmUpload(req.params.id, req.body, { actorId: req.authUser.id });
    if (!result.alreadyConfirmed) {
      const actor = getBackOfficeActor(req);
      recordActivity({
        admin_id: actor.id, admin_name: actor.name, action_type: "add",
        module: "video_studio", target_id: result.asset.project_id,
        target_name: result.asset.original_name,
        details: "Registered a verified private Video Studio original."
      });
    }
    return res.status(result.alreadyConfirmed ? 200 : 201).json({ success: true, ...result });
  });

  return router;
}

module.exports = { createVideoOriginalUploadRoutes };
