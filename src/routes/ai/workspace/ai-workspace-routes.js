const express = require("express");
const {
  requireBackOffice,
  saveCurrentSession
} = require("../../../middleware/auth");
const {
  resolveAiRequestActor
} = require("../../../services/ai/runtime/ai-request-attribution");
const {
  boundedText
} = require("../../../services/ai/workspace/workspace-validation");
const {
  logServerError
} = require("../../../utils/shared/logger");
const {
  AI_WORKSPACE_ROLES,
  canAccessAiWorkspace
} = require("./ai-workspace-access");
const {
  handleAudioTranscriptionUpload,
  createAudioTranscriptionHandler
} = require(
  "../transcription/audio-transcription-core"
);

function requireAiWorkspaceAccess(req, res, next) {
  return requireBackOffice(req, res, () => {
    if (!canAccessAiWorkspace(req.authUser?.role)) {
      return res.status(403).json({
        message: "AI Agent is not available for this account."
      });
    }
    return next();
  });
}

function createAiWorkspaceRoutes({
  aiEnabled,
  aiWorkspaceLimiter,
  aiTranscriptionLimiter,
  aiTranscriptionBurstLimiter,
  answerWorkspaceQuestion,
  transcribeAudio,
  transcriptionModel
}) {
  const router = express.Router();

  router.post(
    "/ai-workspace/query",
    requireAiWorkspaceAccess,
    aiWorkspaceLimiter,
    async (req, res) => {
      if (!aiEnabled) {
        return res.status(503).json({
          message: "AI Agent is currently unavailable because AI is disabled."
        });
      }

      const message = boundedText(req.body?.message, 1000);
      if (!message) {
        return res.status(400).json({
          message: "Please enter an AI Agent question."
        });
      }

      try {
        const result = await answerWorkspaceQuestion({
          message,
          session: req.session,
          actor: resolveAiRequestActor(req)
        });
        req.session.aiWorkspace = result.context;
        await saveCurrentSession(req);
        return res.json(result.response);
      } catch (error) {
        if (error instanceof TypeError) {
          return res.status(400).json({
            message: "AI Agent could not validate that request."
          });
        }
        logServerError("answer AI Agent request", error);
        return res.status(500).json({
          message: "AI Agent couldn't complete that request right now."
        });
      }
    }
  );

  if (
    typeof aiTranscriptionBurstLimiter ===
      "function" &&
    typeof aiTranscriptionLimiter ===
      "function"
  ) {
    router.post(
      "/ai-workspace/transcribe",
      requireAiWorkspaceAccess,
      aiTranscriptionBurstLimiter,
      aiTranscriptionLimiter,
      handleAudioTranscriptionUpload,
      createAudioTranscriptionHandler({
        aiEnabled,
        transcribeAudio,
        transcriptionModel,
        usageFeature:
          "ai_workspace_transcription",
        logContext:
          "transcribe AI Agent audio"
      })
    );
  }

  router.delete(
    "/ai-workspace/context",
    requireAiWorkspaceAccess,
    async (req, res) => {
      try {
        delete req.session.aiWorkspace;
        await saveCurrentSession(req);
        return res.json({ message: "AI Agent conversation cleared." });
      } catch (error) {
        logServerError("clear AI Agent context", error);
        return res.status(500).json({
          message: "AI Agent couldn't clear the conversation right now."
        });
      }
    }
  );

  return router;
}

module.exports = {
  AI_WORKSPACE_ROLES,
  canAccessAiWorkspace,
  requireAiWorkspaceAccess,
  createAiWorkspaceRoutes
};
