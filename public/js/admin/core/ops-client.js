

const API = {
  login: "/api/login",
  passkeys: "/api/passkeys",
  passkeyManagementReauth: "/api/passkeys/manage/reauth",
  passkeyRegisterOptions: "/api/passkeys/register/options",
  passkeyRegisterVerify: "/api/passkeys/register/verify",
  passkeyAuthOptions: "/api/passkeys/auth/options",
  passkeyAuthVerify: "/api/passkeys/auth/verify",
  dashboard: "/api/admin-dashboard",
  dashboardRange: (period, anchor) => `/api/admin-dashboard?period=${encodeURIComponent(period)}&anchor=${encodeURIComponent(anchor)}`,
  bookings: "/api/bookings",
  bookingConflicts: "/api/booking-conflicts",
  bookingConflictAnalyze: "/api/booking-conflicts/analyze",
  bookingConflictReview: bookingId =>
    `/api/booking-conflicts/${encodeURIComponent(bookingId)}/review`,
  bookingServiceTeamSchedule: bookingId =>
    `/api/booking-conflicts/${encodeURIComponent(bookingId)}/service-team-schedule`,
  bookingVenueRoutingAnalyze: bookingId =>
    `/api/bookings/${encodeURIComponent(bookingId)}/venue-routing/analyze`,
  bookingServiceTimingAnalyze: id => `/api/bookings/${encodeURIComponent(id)}/service-timing-estimates/analyze`,
  inventory: "/api/inventory",
  services: "/api/services",
  serviceTeams: "/api/service-teams",
  packages: "/api/packages",
  customers: "/api/customers",
  customerBookings: (id) => `/api/customers/${encodeURIComponent(id)}/bookings`,
  customerSalesOrders: (id) => `/api/customers/${encodeURIComponent(id)}/sales-orders`,
  managedAccounts: (role, search = "", status = "") => {
    const params = new URLSearchParams({ role });
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    return `/api/admin/accounts?${params.toString()}`;
  },
  managedAccountCreate: "/api/admin/accounts",
  managedAccount: (id) => `/api/admin/accounts/${encodeURIComponent(id)}`,
  managedAccountStatus: (id) => `/api/admin/accounts/${encodeURIComponent(id)}/status`,
  managedAccountPasswordReset: (id) => `/api/admin/accounts/${encodeURIComponent(id)}/password-reset`,
  adminSales: "/api/admin-sales",
  transactionCollections: "/api/admin-transaction-collections",
  adminSalesOrders: "/api/admin-sales-orders",
  requests: "/api/admin/custom-item-requests",
  insights: "/api/admin-business-insights",
  insightsGenerate: "/api/admin-business-insights/generate",
  insightUsage: "/api/admin-business-insights/usage",
  insightSnapshots: "/api/admin-business-insights/snapshots",
  insightSnapshot: id => `/api/admin-business-insights/snapshots/${encodeURIComponent(id)}`,
  aiWorkspaceQuery: "/api/ai-workspace/query",
  aiWorkspaceContext: "/api/ai-workspace/context",
  aiWorkspaceTranscribe: "/api/ai-workspace/transcribe",
  mediaCaptionStatus: "/api/admin/ai-media-caption/status",
  mediaCaptionGenerate: "/api/admin/ai-media-caption",
  videoStudioProjects: "/api/video-studio/projects",
  videoStudioAIStatus: "/api/video-studio/ai-status",
  videoStudioAnalyze: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(assetId)}/analyze-with-ai`,
  videoStudioAnalysis: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(assetId)}/ai-analysis`,
  videoStudioCreateHighlight: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(assetId)}/create-highlight`,
  videoStudioGenerateAnotherHighlight: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(assetId)}/generate-another-highlight`,
  videoStudioFinalHighlight: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/${encodeURIComponent(assetId)}/final-highlight`,
  videoStudioEditedContent: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(assetId)}/content`,
  videoStudioEditedDownload: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(assetId)}/download`,
  videoStudioApproveHighlight: (id, assetId) => `/api/video-studio/projects/${encodeURIComponent(id)}/edited-assets/${encodeURIComponent(assetId)}/approve`,
  videoStudioProcessingJobs: id => `/api/video-studio/projects/${encodeURIComponent(id)}/processing-jobs`,
  videoStudioProject: id => `/api/video-studio/projects/${encodeURIComponent(id)}`,
  videoStudioOriginalUploadUrl: id => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/upload-url`,
  videoStudioOriginalConfirm: id => `/api/video-studio/projects/${encodeURIComponent(id)}/originals/confirm-upload`,
  videoStudioStartAutoEdit: id => `/api/video-studio/projects/${encodeURIComponent(id)}/start-auto-edit`,
  videoStudioProcessingJob: (projectId, jobId) => `/api/video-studio/projects/${encodeURIComponent(projectId)}/processing-jobs/${encodeURIComponent(jobId)}`,
  videoStudioOriginalContent: (projectId, assetId) => `/api/video-studio/projects/${encodeURIComponent(projectId)}/originals/${encodeURIComponent(assetId)}/content`,
  logs: "/api/admin-activity-logs",
  settings: "/api/shop-settings",
  notifications: "/api/notifications",
  notificationRead: (id) => `/api/notifications/${encodeURIComponent(id)}/read`,
  notificationDelete: (id) => `/api/notifications/${encodeURIComponent(id)}`,
  notificationsReadAll: "/api/notifications/read-all",
  requestStatus: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/status`,
  requestDetails: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}`,
  requestMessages: (id) => `/api/custom-item-requests/${encodeURIComponent(id)}/messages`,
  requestViewed: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/viewed`,
};

class ApiError extends Error {
  constructor(
    message,
    {
      status = 0,
      code = "",
      data = null
    } = {}
  ) {
    super(message);

    this.name = "ApiError";
    this.status = Number(status) || 0;
    this.code = String(code || "");
    this.data = data;
  }
}

class SessionExpiredError extends ApiError {
  constructor() {
    super(
      "Your session has expired. Please log in again.",
      {
        status: 401,
        code: "SESSION_EXPIRED"
      }
    );

    this.name = "SessionExpiredError";
  }
}

let sessionExpiryHandled = false;

function apiRequestPath(url) {
  try {
    return new URL(
      String(url || ""),
      window.location.origin
    ).pathname;
  } catch (error) {
    return String(url || "").split("?")[0];
  }
}

function isSessionAuthenticationRequest(url) {
  return new Set([
    "/api/login",
    "/api/logout",
    "/api/auth/me",
    "/api/passkeys/auth/options",
    "/api/passkeys/auth/verify"
  ]).has(apiRequestPath(url));
}

function isSessionExpiredError(error) {
  return (
    error instanceof SessionExpiredError ||
    (
      Number(error?.status) === 401 &&
      String(error?.code || "") === "SESSION_EXPIRED"
    )
  );
}

function closeSessionExpiredModal() {
  const modal = document.getElementById("sessionExpiredModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  document.body.classList.remove("session-expired");
  document.getElementById("adminShell")?.removeAttribute("inert");

  if (typeof syncAdminModalScrollLock === "function") {
    syncAdminModalScrollLock();
  }
}

function resetAdminSessionExpiryHandling() {
  sessionExpiryHandled = false;
  closeSessionExpiredModal();
}

function handleAdminSessionExpired() {
  if (sessionExpiryHandled) return false;

  sessionExpiryHandled = true;

  if (typeof clearAdminSession === "function") {
    clearAdminSession();
  }

  document
    .querySelectorAll(
      ".admin-modal.is-open:not(#sessionExpiredModal), .customer-drawer.is-open"
    )
    .forEach(element => {
      element.classList.remove("is-open");
      element.setAttribute("aria-hidden", "true");
    });

  document.getElementById("adminShell")?.setAttribute("inert", "");
  document.body.classList.add("session-expired", "modal-open");

  const modal = document.getElementById("sessionExpiredModal");
  modal?.classList.add("is-open");
  modal?.setAttribute("aria-hidden", "false");

  requestAnimationFrame(() => {
    document.getElementById("sessionExpiredLogin")?.focus();
  });

  return true;
}

function returnToAdminLogin() {
  closeSessionExpiredModal();

  if (typeof clearAdminSession === "function") {
    clearAdminSession();
  }

  if (typeof resetAdminAppState === "function") {
    resetAdminAppState();
  }

  if (typeof resetAdminLoginForm === "function") {
    resetAdminLoginForm();
  }

  if (typeof showAdminLoginScreen === "function") {
    showAdminLoginScreen();
  }

  if (typeof setAdminAuthError === "function") {
    setAdminAuthError(
      "Your session has expired. Please log in again."
    );
  }


  window.location.assign("/admin");
}

function setupAdminSessionExpiryHandling() {
  document
    .getElementById("sessionExpiredLogin")
    ?.addEventListener("click", returnToAdminLogin);
}

async function apiFetch(url, options = {}) {
  const {
    headers = {},
    ...fetchOptions
  } = options;

  const isAuthenticationRequest =
    isSessionAuthenticationRequest(url);

  if (
    sessionExpiryHandled &&
    !isAuthenticationRequest
  ) {
    throw new SessionExpiredError();
  }

  const response = await fetch(url, {
    credentials: "same-origin",
    ...fetchOptions,
    headers: {
      "Accept": "application/json",
      ...headers
    }
  });

  if (
    response.status === 401 &&
    !isAuthenticationRequest
  ) {
    const unauthorizedData = await response
      .clone()
      .json()
      .catch(() => null);



    const isCurrentPasswordChallenge =
      apiRequestPath(url) === "/api/passkeys/manage/reauth" &&
      String(unauthorizedData?.code || "") ===
        "CURRENT_PASSWORD_INVALID";

    if (!isCurrentPasswordChallenge) {
      handleAdminSessionExpired();
      throw new SessionExpiredError();
    }
  }

  return response;
}

async function fetchJson(url, options = {}) {
  const response = await apiFetch(url, options);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (error) {
    data = text;
  }
  if (!response.ok) {
    const rawMessage =
      typeof data === "object" && data
        ? (data.message || data.error)
        : "";
    const code =
      typeof data === "object" && data
        ? data.code
        : "";
    const sanitized = window.PartyShopRefundChat?.sanitizeError
      ? window.PartyShopRefundChat.sanitizeError(
          { status: response.status, code, message: rawMessage },
          "admin",
          "general"
        )
      : String(rawMessage || "").trim();

    throw new ApiError(
      sanitized ||
      (
        response.status === 403
          ? "Access denied."
          : response.status === 503
            ? "This service is temporarily unavailable. Please contact technical support."
            : "Unable to complete request. Please try again."
      ),
      {
        status: response.status,
        code,
        data
      }
    );
  }
  return data;
}
