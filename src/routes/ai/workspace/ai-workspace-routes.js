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

function requireAiWorkspaceAccess(req, res, next) {
  return requireBackOffice(req, res, () => {
    if (!canAccessAiWorkspace(req.authUser?.role)) {
      return res.status(403).json({
        message: "AI Workspace is not available for this account."
      });
    }
    return next();
  });
}

function createAiWorkspaceRoutes({
  aiEnabled,
  aiWorkspaceLimiter,
  answerWorkspaceQuestion
}) {
  const router = express.Router();

  router.post(
    "/ai-workspace/query",
    requireAiWorkspaceAccess,
    aiWorkspaceLimiter,
    async (req, res) => {
      if (!aiEnabled) {
        return res.status(503).json({
          message: "AI Workspace is currently unavailable because AI is disabled."
        });
      }

      const message = boundedText(req.body?.message, 1000);
      if (!message) {
        return res.status(400).json({
          message: "Please enter a Workspace question."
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
            message: "AI Workspace could not validate that request."
          });
        }
        logServerError("answer AI Workspace request", error);
        return res.status(500).json({
          message: "AI Workspace couldn't complete that request right now."
        });
      }
    }
  );

  router.delete(
    "/ai-workspace/context",
    requireAiWorkspaceAccess,
    async (req, res) => {
      try {
        delete req.session.aiWorkspace;
        await saveCurrentSession(req);
        return res.json({ message: "AI Workspace conversation cleared." });
      } catch (error) {
        logServerError("clear AI Workspace context", error);
        return res.status(500).json({
          message: "AI Workspace couldn't clear the conversation right now."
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
