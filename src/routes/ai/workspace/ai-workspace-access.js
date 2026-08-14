const AI_WORKSPACE_ROLES = new Set(["staff", "owner", "admin"]);

function canAccessAiWorkspace(role) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  return AI_WORKSPACE_ROLES.has(normalizedRole);
}

module.exports = {
  AI_WORKSPACE_ROLES,
  canAccessAiWorkspace
};
