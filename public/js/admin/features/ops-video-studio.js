
const VIDEO_STUDIO_MAX_BYTES = 5 * 1024 ** 3;
const VIDEO_STUDIO_REFRESH_MS = 10000;
const VIDEO_STUDIO_PURPOSES = Object.freeze({
  customer_event: "Customer Event", advertisement: "Advertisement", other: "Other"
});
const videoStudioState = {
  projects: [], project: null, projectId: null, originals: [],
  file: null, uploading: false, uploadProgress: 0, uploadMessage: "",
  loading: false, creating: false, error: "", generation: 0,
  controller: null, xhr: null, jobs: new Map(), jobErrors: new Map(), timers: new Map(),
  polling: new Set(), starting: new Set(), refreshedJobs: new Set(), detailSequence: 0,
  refreshTimer: null, refreshing: false, refreshPending: false, deletingProjectId: null,
  viewerTrigger: null, geminiConfigured: false, aiStatusLoaded: false, aiStatusLoading: false,
  jobsLoaded: false, analyses: new Map(), analysisLoading: new Set(), analysisErrors: new Map(),
  finalHighlights: new Map(), finalLoading: new Set(), finalErrors: new Map(), approving: new Set()
};

function videoStudioActive(generation = videoStudioState.generation) {
  return generation === videoStudioState.generation &&
    appState.currentPage === "video-studio" && !!appState.adminUser;
}

function resetVideoStudioState({ preserveAIStatus = false } = {}) {
  const aiStatus = { geminiConfigured: videoStudioState.geminiConfigured, aiStatusLoaded: videoStudioState.aiStatusLoaded };
  closeVideoStudioViewer({ returnFocus: false });
  releaseVideoStudioFinalPlayers($("#videoStudioOriginals"));
  videoStudioState.generation += 1;
  videoStudioState.controller?.abort();
  videoStudioState.xhr?.abort();
  clearTimeout(videoStudioState.refreshTimer);
  videoStudioState.timers.forEach(timer => clearTimeout(timer));
  Object.assign(videoStudioState, {
    projects: [], project: null, projectId: null, originals: [],
    file: null, uploading: false, uploadProgress: 0, uploadMessage: "",
    loading: false, creating: false, error: "", controller: null, xhr: null,
    jobs: new Map(), jobErrors: new Map(), timers: new Map(), polling: new Set(),
    starting: new Set(), refreshedJobs: new Set(), detailSequence: 0,
    refreshTimer: null, refreshing: false, refreshPending: false, deletingProjectId: null,
    viewerTrigger: null, geminiConfigured: false, aiStatusLoaded: false, aiStatusLoading: false,
    jobsLoaded: false, analyses: new Map(), analysisLoading: new Set(), analysisErrors: new Map(),
    finalHighlights: new Map(), finalLoading: new Set(), finalErrors: new Map(), approving: new Set()
  });
  if (preserveAIStatus) Object.assign(videoStudioState, aiStatus);
  $("#videoStudioCreateForm")?.reset();
  if ($("#videoStudioCreateForm")) $("#videoStudioCreateForm").hidden = true;
  if ($("#videoStudioFile")) $("#videoStudioFile").value = "";
  if ($("#videoStudioProject")) $("#videoStudioProject").innerHTML = "";
  if ($("#videoStudioOriginals")) $("#videoStudioOriginals").innerHTML = "";
  $("#videoStudioDropZone")?.classList.remove("is-dragging");
  renderVideoStudioPage();
}

function videoStudioRequest(url, body) {
  videoStudioState.controller ||= new AbortController();
  return fetchJson(url, {
    signal: videoStudioState.controller.signal,
    ...(body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
  });
}

function videoStudioErrorMessage(error, fallback) {
  if (error instanceof ApiError) {
    if (error.status === 403) return "You do not have permission to access this Video Studio resource.";
    if (error.status === 404) return "This project or original is no longer available.";

    if ([400, 409, 413, 415, 422, 429].includes(error.status)) return error.message;
  }
  if (error && error.stage && error.message) {
    return error.message;
  }
  return fallback;
}

function videoStudioReportError(error, fallback, generation, { toast = true } = {}) {
  if (!videoStudioActive(generation) || isSessionExpiredError(error) || error?.name === "AbortError") return;
  videoStudioState.error = videoStudioErrorMessage(error, fallback);
  renderVideoStudioError();
  if (toast) showToast(videoStudioState.error, "error");
}

function renderVideoStudioError() {
  const node = $("#videoStudioError");
  if (!node) return;
  node.textContent = videoStudioState.error;
  node.hidden = !videoStudioState.error;
}

function videoStudioFileSize(bytes) {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) return "Unknown size";
  const unit = Math.min(Math.floor(Math.log(size) / Math.log(1024)), 3);
  return `${Number((size / 1024 ** unit).toFixed(2))} ${["B", "KB", "MB", "GB"][unit]}`;
}

function validateVideoStudioFile(file) {
  if (!file) return "Choose an MP4 or MOV video first.";
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return "Choose a video that is not empty.";
  if (file.size > VIDEO_STUDIO_MAX_BYTES) return "The video exceeds the 5 GB limit.";
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  const expected = { mp4: "video/mp4", mov: "video/quicktime" }[extension];
  if (!expected) return "Only .mp4 and .mov videos are supported.";
  if (file.type !== expected) return "The video type must match its extension: MP4 (video/mp4) or MOV (video/quicktime).";
  return "";
}

function videoStudioDuration(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value)) || Number(value) < 0) return "Not analyzed";
  const seconds = Math.floor(Number(value));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, "0")).join(":");
}

function videoStudioMetadata(asset) {
  const analyzed = asset.duration_seconds != null && !!asset.video_codec;
  const fields = {
    Duration: videoStudioDuration(asset.duration_seconds),
    Resolution: Number(asset.width) > 0 && Number(asset.height) > 0 ? `${asset.width} × ${asset.height}` : "Not analyzed",
    "Frame Rate": Number.isFinite(Number(asset.fps)) && Number(asset.fps) > 0 ? `${Number(Number(asset.fps).toFixed(2))} FPS` : "Not analyzed",
    "Video Codec": asset.video_codec || "Not analyzed",
    "Audio Codec": asset.audio_codec || (analyzed ? "No audio" : "Not analyzed")
  };
  return `<dl class="vs-metadata">${Object.entries(fields).map(([label, value]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

function videoStudioProjectInfo(project) {
  return `<div class="vs-actions"><span class="pill">${esc(VIDEO_STUDIO_PURPOSES[project.purpose] || "Other")}</span>
    <span class="pill">${esc(String(project.status || "draft").replaceAll("_", " "))}</span>
    ${project.booking_id ? `<span>Booking #${esc(project.booking_id)}</span>` : ""}</div>
    <p class="muted-text">Created ${esc(formatDateTime(project.created_at))}</p>`;
}

function videoStudioPreview(projectId, originalAssetId, name = "", keyPrefix = "project", captionHtml = "") {
  if (!originalAssetId) return `<div class="vs-media-card"><div class="vs-video" aria-label="No original footage yet">
    <div class="vs-video-placeholder"><span class="material-symbols-rounded" aria-hidden="true">movie</span><span>No original footage yet</span></div>
  </div></div>`;
  return `<div class="vs-media-card"><div class="vs-video"><video controls preload="metadata" playsinline
      data-video-key="${esc(`${keyPrefix}-${projectId}-${originalAssetId}`)}"
      src="${esc(API.videoStudioOriginalContent(projectId, originalAssetId))}"
      aria-label="Video preview for ${esc(name || "original footage")}"></video></div>
    ${captionHtml}
    <button type="button" class="btn-ghost vs-view-action" data-video-action="view"
      data-project-id="${esc(projectId)}" data-asset-id="${esc(originalAssetId)}" data-video-name="${esc(name || "Original footage")}" aria-label="View ${esc(name || "original footage")}">
      <span class="material-symbols-rounded" aria-hidden="true">open_in_new</span>View
    </button></div>`;
}

function videoStudioHasActiveProcessing(project) {
  if (!project) return false;
  if (project.has_active_processing) return true;
  if (String(videoStudioState.projectId) !== String(project.id)) return false;
  return [...videoStudioState.jobs.values()].some(job => ["queued", "processing"].includes(job?.status));
}

function markVideoStudioProjectProcessing(projectId) {
  if (String(videoStudioState.project?.id) === String(projectId)) {
    videoStudioState.project = { ...videoStudioState.project, has_active_processing: true };
  }
  videoStudioState.projects = videoStudioState.projects.map(project =>
    String(project.id) === String(projectId)
      ? { ...project, has_active_processing: true }
      : project);
}

function openVideoStudioViewer(projectId, assetId, name, trigger) {
  const modal = $("#videoStudioViewer");
  const video = $("#videoStudioViewerVideo");
  if (!modal || !video || !projectId || !assetId) return;
  const knownOriginal = videoStudioState.originals.some(asset =>
    String(asset.id) === String(assetId) && String(asset.project_id) === String(projectId));
  const knownProjectPreview = videoStudioState.projects.some(project =>
    String(project.id) === String(projectId) && String(project.preview_original_asset_id) === String(assetId));
  if (!knownOriginal && !knownProjectPreview) return;

  const source = API.videoStudioOriginalContent(projectId, assetId);
  document.querySelectorAll?.("#page-video-studio video[data-video-key]").forEach(player => {
    if (player.getAttribute("src") === source) player.pause?.();
  });
  video.pause?.();
  video.setAttribute("src", source);
  $("#videoStudioViewerTitle").textContent = String(name || "Video Preview");
  video.setAttribute("aria-label", `Video preview for ${String(name || "original footage")}`);
  videoStudioState.viewerTrigger = trigger || document.activeElement || null;
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  if (typeof syncAdminModalScrollLock === "function") syncAdminModalScrollLock();
  requestAnimationFrame(() => modal.querySelector?.("[data-video-viewer-close]")?.focus?.());
}

function closeVideoStudioViewer({ returnFocus = true } = {}) {
  const modal = $("#videoStudioViewer");
  if (!modal?.classList.contains?.("is-open")) return;
  const video = $("#videoStudioViewerVideo");
  video?.pause?.();
  video?.removeAttribute?.("src");
  video?.load?.();
  modal.classList.remove("is-open");
  modal.setAttribute("aria-hidden", "true");
  if (typeof syncAdminModalScrollLock === "function") syncAdminModalScrollLock();
  const trigger = videoStudioState.viewerTrigger;
  videoStudioState.viewerTrigger = null;
  if (returnFocus && trigger?.isConnected !== false) trigger?.focus?.();
}

function releaseVideoStudioFinalPlayers(root) {
  root?.querySelectorAll?.('video[data-video-final="true"]').forEach(player => {
    player.pause?.();
    player.removeAttribute?.("src");
    player.load?.();
  });
}

function syncVideoStudioFinalSection(existing, replacement) {
  const existingVideo = existing.querySelector?.('video[data-video-final="true"]');
  const replacementVideo = replacement.querySelector?.('video[data-video-final="true"]');
  if (!existingVideo || !replacementVideo ||
      existingVideo.dataset.videoKey !== replacementVideo.dataset.videoKey ||
      existingVideo.getAttribute("src") !== replacementVideo.getAttribute("src")) return false;

  existing.className = replacement.className;
  const existingDetails = existing.querySelector?.("[data-video-final-details]");
  const replacementDetails = replacement.querySelector?.("[data-video-final-details]");
  if (existingDetails && replacementDetails) existingDetails.replaceWith(replacementDetails);
  const existingActions = existing.querySelector?.("[data-video-final-actions]");
  const replacementActions = replacement.querySelector?.("[data-video-final-actions]");
  if (existingActions && replacementActions) existingActions.replaceWith(replacementActions);
  return true;
}

function syncVideoStudioOriginalCard(existing, replacement) {
  const existingPreview = existing.querySelector?.(":scope > .vs-original-preview");
  const replacementPreview = replacement.querySelector?.(":scope > .vs-original-preview");
  const existingProcessing = existing.querySelector?.(":scope > .vs-original-processing");
  const replacementProcessing = replacement.querySelector?.(":scope > .vs-original-processing");
  const existingVideo = existingPreview?.querySelector?.("video[data-video-key]");
  const replacementVideo = replacementPreview?.querySelector?.("video[data-video-key]");
  if (!existingPreview || !replacementPreview || !existingProcessing || !replacementProcessing ||
      !existingVideo || !replacementVideo || existingVideo.dataset.videoKey !== replacementVideo.dataset.videoKey ||
      existingVideo.getAttribute("src") !== replacementVideo.getAttribute("src")) return false;

  const existingFinal = existingProcessing.querySelector?.(":scope > [data-video-final-key]");
  const replacementFinal = replacementProcessing.querySelector?.(":scope > [data-video-final-key]");
  const preserveFinal = existingFinal && replacementFinal &&
    existingFinal.dataset.videoFinalKey === replacementFinal.dataset.videoFinalKey &&
    syncVideoStudioFinalSection(existingFinal, replacementFinal);
  existing.className = replacement.className;
  const retained = new Set();
  let cursor = existingProcessing.firstElementChild;
  for (const replacementChild of Array.from(replacementProcessing.children)) {
    const target = preserveFinal && replacementChild === replacementFinal ? existingFinal : replacementChild;
    if (target === cursor) cursor = cursor.nextElementSibling;
    else existingProcessing.insertBefore(target, cursor);
    retained.add(target);
  }
  Array.from(existingProcessing.children).forEach(child => {
    if (retained.has(child)) return;
    releaseVideoStudioFinalPlayers(child);
    child.remove();
  });
  return true;
}

function syncVideoStudioCard(existing, replacement) {
  if (existing.classList?.contains("vs-original-card") && replacement.classList?.contains("vs-original-card")) {
    return syncVideoStudioOriginalCard(existing, replacement);
  }
  const existingFrame = existing.querySelector?.(":scope > .vs-media-card");
  const replacementFrame = replacement.querySelector?.(":scope > .vs-media-card");
  const existingVideo = existingFrame?.querySelector?.("video[data-video-key]");
  const replacementVideo = replacementFrame?.querySelector?.("video[data-video-key]");
  if (!existingVideo || !replacementVideo ||
      existingVideo.dataset.videoKey !== replacementVideo.dataset.videoKey ||
      existingVideo.getAttribute("src") !== replacementVideo.getAttribute("src")) return false;

  existing.className = replacement.className;
  while (existing.firstChild && existing.firstChild !== existingFrame) {
    existing.removeChild(existing.firstChild);
  }
  while (existingFrame.nextSibling) existing.removeChild(existingFrame.nextSibling);
  while (replacementFrame.nextSibling) existing.appendChild(replacementFrame.nextSibling);
  return true;
}

function replaceVideoStudioMarkup(container, markup) {
  if (!container) return;
  if (container.innerHTML === markup) return;

  const ownerDocument = container.ownerDocument;
  if (ownerDocument?.createElement && container.children) {
    const template = ownerDocument.createElement("template");
    template.innerHTML = markup;
    const currentCards = new Map(Array.from(container.children)
      .filter(child => child.dataset?.videoCardKey)
      .map(child => [child.dataset.videoCardKey, child]));
    const retained = new Set();
    let cursor = container.firstElementChild;
    for (const replacement of Array.from(template.content.children)) {
      const existing = replacement.dataset?.videoCardKey
        ? currentCards.get(replacement.dataset.videoCardKey)
        : null;
      const target = existing && syncVideoStudioCard(existing, replacement)
        ? existing
        : replacement;
      if (target === cursor) cursor = cursor.nextElementSibling;
      else container.insertBefore(target, cursor);
      retained.add(target);
    }
    Array.from(container.children).forEach(child => {
      if (!retained.has(child)) {
        releaseVideoStudioFinalPlayers(child);
        child.remove();
      }
    });
    return;
  }


  const players = new Map();
  container.querySelectorAll?.("video[data-video-key]").forEach(video => {
    players.set(video.dataset.videoKey, video);
  });
  container.innerHTML = markup;
  container.querySelectorAll?.("video[data-video-key]").forEach(replacement => {
    const existing = players.get(replacement.dataset.videoKey);
    if (existing && existing.getAttribute("src") === replacement.getAttribute("src")) {
      replacement.replaceWith(existing);
    }
  });
}

function videoStudioRenderFocus() {
  const active = document.activeElement?.closest?.("[data-video-action]");
  if (!active || !$("#page-video-studio")?.contains?.(active)) return () => {};
  const action = active.dataset.videoAction;
  const projectId = active.dataset.projectId;
  const assetId = active.dataset.assetId;
  return () => {
    const selector = `[data-video-action="${action}"]${projectId ? `[data-project-id="${projectId}"]` : ""}${assetId ? `[data-asset-id="${assetId}"]` : ""}`;
    $("#page-video-studio")?.querySelector?.(selector)?.focus();
  };
}

function renderVideoStudioPage() {
  if (!$("#videoStudioDirectory")) return;
  const state = videoStudioState;
  const selected = state.projectId !== null;
  $("#videoStudioDirectory").hidden = selected;
  $("#videoStudioWorkspace").hidden = !selected;
  $("#videoStudioCreate").disabled = state.creating;
  $("#videoStudioCreate").textContent = state.creating ? "Creating…" : "Create Project";
  renderVideoStudioError();
  if (!selected) {
    const projectMarkup = state.loading ? '<p role="status">Loading projects…</p>' :
      state.projects.length ? state.projects.map(project => `<article class="glass-card vs-card" data-video-card-key="project-${esc(project.id)}">
        ${videoStudioPreview(project.id, project.preview_original_asset_id, project.project_name)}
        <h3>${esc(project.project_name)}</h3>${videoStudioProjectInfo(project)}
        <div class="vs-card-actions"><button type="button" class="btn-primary" data-video-action="open" data-project-id="${esc(project.id)}" aria-label="Open Project: ${esc(project.project_name)}">Open Project</button>
        <button type="button" class="btn-ghost vs-delete-secondary" data-video-action="delete" data-project-id="${esc(project.id)}"
          title="${esc(videoStudioHasActiveProcessing(project) ? "Wait for processing to finish before deleting this project." : "Delete Project")}" ${String(state.deletingProjectId) === String(project.id) || videoStudioHasActiveProcessing(project) ? "disabled" : ""}>${String(state.deletingProjectId) === String(project.id) ? "Deleting…" : "Delete Project"}</button></div>
      </article>`).join("") : `<p class="vs-empty">${state.error ? "Projects are temporarily unavailable. Retrying automatically." : "No Video Studio projects yet. Select New Project to get started."}</p>`;
    replaceVideoStudioMarkup($("#videoStudioProjects"), projectMarkup);
  } else {
    $("#videoStudioProject").innerHTML = state.project ? `<h3>${esc(state.project.project_name)}</h3>${videoStudioProjectInfo(state.project)}
      <div class="vs-card-actions"><button type="button" class="btn-ghost vs-delete-secondary" data-video-action="delete" data-project-id="${esc(state.project.id)}"
      title="${esc(videoStudioHasActiveProcessing(state.project) ? "Wait for processing to finish before deleting this project." : "Delete Project")}" ${state.uploading || videoStudioHasActiveProcessing(state.project) || String(state.deletingProjectId) === String(state.project.id) ? "disabled" : ""}>${String(state.deletingProjectId) === String(state.project.id) ? "Deleting…" : "Delete Project"}</button></div>`
      : `<p role="status">${state.loading ? "Loading project…" : "Project is temporarily unavailable. Retrying automatically."}</p>`;
    renderVideoStudioOriginals();
  }
  renderVideoStudioUpload();
}

function videoStudioIsAIJob(job) {
  return ["queued_ai_analysis", "preparing_ai_analysis", "downloading_ai_proxy", "uploading_to_gemini",
    "waiting_for_gemini", "analyzing_with_gemini", "saving_ai_analysis", "ai_analysis_ready",
    "queued_ai_reanalysis", "preparing_ai_reanalysis", "downloading_ai_proxy_for_reanalysis",
    "uploading_to_gemini_for_reanalysis", "waiting_for_gemini_reanalysis",
    "analyzing_with_gemini_reanalysis", "saving_ai_reanalysis"].includes(job?.current_stage);
}

function videoStudioIsReanalysisJob(job) {
  return ["queued_ai_reanalysis", "preparing_ai_reanalysis", "downloading_ai_proxy_for_reanalysis",
    "uploading_to_gemini_for_reanalysis", "waiting_for_gemini_reanalysis",
    "analyzing_with_gemini_reanalysis", "saving_ai_reanalysis"].includes(job?.current_stage);
}

function videoStudioIsRenderJob(job) {
  return ["queued_highlight_render", "preparing_highlight_render", "downloading_original_for_render",
    "rendering_highlight", "validating_highlight", "uploading_edited_video", "registering_edited_video",
    "edited_video_ready"].includes(job?.current_stage);
}

function videoStudioFinalMetadata(asset) {
  const fields = {
    Duration: videoStudioDuration(asset.duration_seconds),
    Resolution: Number(asset.width) > 0 && Number(asset.height) > 0 ? `${asset.width} × ${asset.height}` : "Unavailable",
    "Frame Rate": Number(asset.fps) > 0 ? `${Number(Number(asset.fps).toFixed(2))} FPS` : "Unavailable",
    "Video Codec": asset.video_codec || "Unavailable",
    "Audio Codec": asset.audio_codec || "No audio",
    "File Size": videoStudioFileSize(asset.file_size),
    Version: `Version ${asset.version_number}`
  };
  return `<dl class="vs-metadata vs-final-metadata">${Object.entries(fields).map(([label, value]) =>
    `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
}

function videoStudioFinalMarkup(projectId, key, job) {
  const state = videoStudioState;
  const result = state.finalHighlights.get(key);
  const error = state.finalErrors.get(key);
  if (error) return `<section class="vs-final-highlight vs-final-unavailable" data-video-final-key="final-error-${esc(key)}" aria-label="Final Highlight">
    <h5>Final Highlight</h5><p class="vs-error">${esc(error)}</p>
    <button type="button" class="btn-ghost" data-video-action="final-highlight" data-asset-id="${esc(key)}">Check Final Highlight Again</button>
  </section>`;
  if (!result?.ready) {
    if (state.finalLoading.has(key)) return `<section class="vs-final-highlight" data-video-final-key="final-loading-${esc(key)}" aria-label="Final Highlight">
      <h5>Final Highlight</h5><p role="status">Loading final highlight…</p>
    </section>`;
    if (result?.unavailable) return `<section class="vs-final-highlight vs-final-unavailable" data-video-final-key="final-unavailable-${esc(key)}" aria-label="Final Highlight">
      <h5>Final Highlight</h5><p class="vs-error">${esc(result.message || "The final highlight file is unavailable.")}</p>
      <button type="button" class="btn-ghost" data-video-action="final-highlight" data-asset-id="${esc(key)}">Check Final Highlight Again</button>
    </section>`;
    return "";
  }
  const asset = result.asset;
  const booking = result.booking;
  const approval = result.approval || { available: false, approved: false };
  const finalKey = `edited-${projectId}-${asset.id}`;
  const canGenerate = job?.status === "probe_completed" && job?.current_stage === "edited_video_ready";
  const canRetryGeneration = job?.status === "failed" && videoStudioIsReanalysisJob(job);
  const approving = state.approving.has(String(asset.id));
  const bookingLabel = booking
    ? `${booking.booking_code || `Booking #${booking.id}`} · ${booking.event_type || "Event"}${booking.event_date ? ` · ${booking.event_date}` : ""}`
    : "";
  return `<section class="vs-final-highlight" data-video-final-key="${esc(finalKey)}" aria-label="Final Highlight">
    <h5>Final Highlight</h5>
    ${booking ? `<p class="vs-linked-booking"><strong>Linked Booking:</strong> ${esc(bookingLabel)}</p>` : ""}
    <div class="vs-final-layout">
      <div class="vs-final-player" data-video-final-player="${esc(finalKey)}"><video controls preload="metadata" playsinline
        data-video-final="true" data-video-key="${esc(finalKey)}"
        src="${esc(API.videoStudioEditedContent(projectId, asset.id))}"
        aria-label="Final highlight version ${esc(asset.version_number)}"></video></div>
      <div data-video-final-details><p class="muted-text">Created ${esc(formatDateTime(asset.created_at))}</p>${videoStudioFinalMetadata(asset)}</div>
    </div>
    <div class="vs-final-actions" data-video-final-actions>
      <a class="btn-primary" href="${esc(API.videoStudioEditedDownload(projectId, asset.id))}" download>Download Highlight</a>
      ${canGenerate || canRetryGeneration ? `<button type="button" class="btn-ghost" data-video-action="generate-another-highlight" data-asset-id="${esc(key)}">${canRetryGeneration ? "Try New AI Selection Again" : "Generate Another Highlight"}</button>` : ""}
      ${approval.available && !approval.approved ? `<button type="button" class="btn-primary" data-video-action="approve-highlight"
        data-asset-id="${esc(key)}" data-edited-asset-id="${esc(asset.id)}" ${approving || approval.conflict ? "disabled" : ""}>${approving ? "Approving…" : "Approve Highlight"}</button>` : ""}
    </div>
    ${approval.approved ? `<p class="vs-approval-status" role="status"><span class="material-symbols-rounded" aria-hidden="true">verified</span>Version ${esc(asset.version_number)} is approved and available in this Booking's Customer Media.</p>` : ""}
    ${approval.status_unavailable ? '<p class="muted-text">Approval status is temporarily unavailable. Preview, download, and Generate Another remain available.</p>' : ""}
    ${approval.conflict ? '<p class="vs-error">Approval is unavailable because Customer Media contains a conflicting file for this version.</p>' : ""}
  </section>`;
}

async function loadVideoStudioFinalHighlight(key, generation, force = false) {
  const state = videoStudioState;
  if (!videoStudioActive(generation) || state.finalLoading.has(key) || (!force && state.finalHighlights.has(key))) return;
  state.finalLoading.add(key);
  state.finalErrors.delete(key);
  try {
    const result = await videoStudioRequest(API.videoStudioFinalHighlight(state.projectId, key));
    if (videoStudioActive(generation)) state.finalHighlights.set(key, result);
  } catch (error) {
    if (videoStudioActive(generation) && !isSessionExpiredError(error) && error?.name !== "AbortError") {
      state.finalHighlights.delete(key);
      state.finalErrors.set(key, "The final highlight is temporarily unavailable. Please try again.");
    }
  } finally {
    if (videoStudioActive(generation)) {
      state.finalLoading.delete(key);
      renderVideoStudioOriginals();
    }
  }
}

async function loadVideoStudioAIStatus() {
  const state = videoStudioState;
  if (!videoStudioActive() || state.aiStatusLoaded || state.aiStatusLoading) return;
  const generation = state.generation;
  state.aiStatusLoading = true;
  try {
    const data = await videoStudioRequest(API.videoStudioAIStatus);
    if (!videoStudioActive(generation)) return;
    state.geminiConfigured = data.gemini_configured === true;
    state.aiStatusLoaded = true;
  } catch (error) {
    if (videoStudioActive(generation) && !isSessionExpiredError(error)) state.aiStatusLoaded = true;
  } finally {
    if (videoStudioActive(generation)) { state.aiStatusLoading = false; renderVideoStudioOriginals(); }
  }
}

function videoStudioAIControls(key, job, busy, active) {
  const state = videoStudioState;
  const result = state.analyses.get(key);
  const aiReady = job.current_stage === "ai_analysis_ready" && job.status === "probe_completed";
  const renderJob = videoStudioIsRenderJob(job);
  const renderFailed = renderJob && job.status === "failed";
  const reanalysisJob = videoStudioIsReanalysisJob(job);
  const activeAIJob = videoStudioIsAIJob(job) && ["queued", "processing"].includes(job.status);
  const analysisStage = aiReady || renderJob || reanalysisJob || activeAIJob;
  const resultError = state.analysisErrors.get(key);
  const showAnalysisAction = !analysisStage || result?.ready === false;
  const showHighlightAction = result?.ready && (aiReady || renderFailed);
  return `${showAnalysisAction ? `<button type="button" class="btn-primary" data-video-action="analyze" data-asset-id="${esc(key)}"
    ${busy || active || !state.geminiConfigured ? "disabled" : ""}>${busy ? "Queuing AI Analysis…" : job.status === "failed" ? "Try AI Analysis Again" : "Analyze with AI"}</button>
    ${state.aiStatusLoaded && !state.geminiConfigured ? '<p class="muted-text">Gemini is not configured on the server.</p>' : ""}` : ""}
    ${showHighlightAction ? `<button type="button" class="btn-primary" data-video-action="create-highlight" data-asset-id="${esc(key)}"
      ${busy || active ? "disabled" : ""}>${busy ? "Queuing Highlight…" : renderFailed ? "Try Highlight Render Again" : "Create Highlight Video"}</button>` : ""}
    ${reanalysisJob && ["queued", "processing"].includes(job.status) ? '<p class="muted-text">A new Gemini highlight selection is being generated. The current final highlight remains available.</p>' : ""}
    ${analysisStage && result?.ready ? `<section class="vs-ai-analysis" aria-label="AI analysis"><h5>Video Summary</h5><p>${esc(result.summary)}</p>
      <details><summary>Suggested moments (${Math.min(30, result.moments?.length || 0)})</summary>
      <ol>${(result.moments || []).slice(0, 30).map(moment => `<li><strong>${esc(moment.start_seconds)}–${esc(moment.end_seconds)} seconds</strong>
        · Score ${esc(moment.score)}<p>${esc(moment.reason)}</p></li>`).join("")}</ol></details></section>` : ""}
    ${analysisStage && result?.ready === false ? '<p class="muted-text">No saved analysis matches the current video and model. Analyze with AI to create one.</p>' : ""}
    ${resultError ? `<p class="muted-text">${esc(resultError)}</p><button type="button" class="btn-ghost" data-video-action="analysis-result" data-asset-id="${esc(key)}">Load Analysis Again</button>` : ""}`;
}

async function loadVideoStudioAnalysis(key, generation, retry = false) {
  const state = videoStudioState;
  if (!videoStudioActive(generation) || state.analysisLoading.has(key) || (!retry && (state.analyses.has(key) || state.analysisErrors.has(key)))) return;
  state.analysisLoading.add(key);
  state.analysisErrors.delete(key);
  try {
    const result = await videoStudioRequest(API.videoStudioAnalysis(state.projectId, key));
    if (videoStudioActive(generation)) state.analyses.set(key, result);
  } catch (error) {
    if (videoStudioActive(generation) && !isSessionExpiredError(error)) state.analysisErrors.set(key, "Saved analysis could not be loaded. Please try again.");
  } finally {
    if (videoStudioActive(generation)) { state.analysisLoading.delete(key); renderVideoStudioOriginals(); }
  }
}

async function startVideoStudioAI(assetId) {
  const state = videoStudioState, key = String(assetId), job = state.jobs.get(key);
  if (!videoStudioActive() || !state.project || !state.geminiConfigured || state.starting.has(key) ||
    ["queued", "processing"].includes(job?.status) || !(job?.current_stage === "proxy_ready" || videoStudioIsAIJob(job)) ||
    !state.originals.some(asset => String(asset.id) === key)) return;
  const generation = state.generation;
  state.starting.add(key);
  state.error = "";
  renderVideoStudioError();
  renderVideoStudioOriginals();
  try {
    const result = await videoStudioRequest(API.videoStudioAnalyze(state.projectId, key), {});
    if (!videoStudioActive(generation)) return;
    state.analyses.delete(key);
    state.analysisErrors.delete(key);
    acceptVideoStudioJob(key, result.job, generation);
  } catch (error) {
    videoStudioReportError(error, "Unable to queue AI analysis. Please try again.", generation);
  } finally {
    if (videoStudioActive(generation)) { state.starting.delete(key); renderVideoStudioOriginals(); }
  }
}

async function startVideoStudioHighlight(assetId) {
  const state = videoStudioState, key = String(assetId), job = state.jobs.get(key);
  const canStart = job?.current_stage === "ai_analysis_ready" && job.status === "probe_completed";
  const canRetry = videoStudioIsRenderJob(job) && job.status === "failed";
  if (!videoStudioActive() || !state.project || !state.analyses.get(key)?.ready || state.starting.has(key) ||
    ["queued", "processing"].includes(job?.status) || (!canStart && !canRetry) ||
    !state.originals.some(asset => String(asset.id) === key)) return;
  const generation = state.generation;
  state.starting.add(key);
  state.error = "";
  renderVideoStudioError();
  renderVideoStudioOriginals();
  try {
    const result = await videoStudioRequest(API.videoStudioCreateHighlight(state.projectId, key), {});
    if (!videoStudioActive(generation)) return;
    showToast(result.reused ? "Existing highlight render opened." : "Highlight render queued.", "success");
    acceptVideoStudioJob(key, result.job, generation);
  } catch (error) {
    videoStudioReportError(error, "Unable to queue the highlight render. Please try again.", generation);
  } finally {
    if (videoStudioActive(generation)) { state.starting.delete(key); renderVideoStudioOriginals(); }
  }
}

function confirmVideoStudioGenerateAnother(assetId) {
  const state = videoStudioState;
  const key = String(assetId);
  const job = state.jobs.get(key);
  const final = state.finalHighlights.get(key);
  const canGenerate = job?.status === "probe_completed" && job?.current_stage === "edited_video_ready";
  const canRetry = job?.status === "failed" && videoStudioIsReanalysisJob(job);
  if (!videoStudioActive() || !final?.ready || state.starting.has(key) || (!canGenerate && !canRetry)) return;
  openConfirmModal({
    title: "Generate Another Highlight",
    message: "Generate a new AI highlight selection? This makes a new Gemini request and may use API credits. Your current final highlight will remain available until a new version is rendered.",
    actionText: "Generate New Selection",
    onConfirm: async () => startVideoStudioGenerateAnother(key)
  });
}

async function startVideoStudioGenerateAnother(assetId) {
  const state = videoStudioState;
  const key = String(assetId);
  if (!videoStudioActive() || !state.project || state.starting.has(key) ||
      !state.finalHighlights.get(key)?.ready || !state.originals.some(asset => String(asset.id) === key)) return;
  const generation = state.generation;
  state.starting.add(key);
  state.error = "";
  renderVideoStudioError();
  renderVideoStudioOriginals();
  try {
    const result = await videoStudioRequest(API.videoStudioGenerateAnotherHighlight(state.projectId, key), {});
    if (!videoStudioActive(generation)) return;
    state.analyses.delete(key);
    state.analysisErrors.delete(key);
    showToast(result.reused ? "Existing AI selection request opened." : "New AI highlight selection queued.", "success");
    acceptVideoStudioJob(key, result.job, generation);
  } catch (error) {
    videoStudioReportError(error, "Unable to request a new AI selection. Please try again.", generation);
    throw error;
  } finally {
    if (videoStudioActive(generation)) {
      state.starting.delete(key);
      renderVideoStudioOriginals();
    }
  }
}

function confirmVideoStudioApproval(originalAssetId, editedAssetId) {
  const state = videoStudioState;
  const key = String(originalAssetId);
  const editedKey = String(editedAssetId);
  const final = state.finalHighlights.get(key);
  const asset = final?.asset;
  const booking = final?.booking;
  const approval = final?.approval;
  if (!videoStudioActive() || !final?.ready || String(asset?.id) !== editedKey ||
      !booking || !approval?.available || approval.approved ||
      approval.conflict || state.approving.has(editedKey)) return;
  openConfirmModal({
    title: "Approve Highlight",
    message: `Approve Version ${asset.version_number} and add this exact version to ${booking.booking_code || `Booking #${booking.id}`} Customer Media? The customer will be able to view it. This does not approve future generated versions.`,
    actionText: "Approve Exact Version",
    onConfirm: async () => approveVideoStudioHighlight(key, editedKey)
  });
}

async function approveVideoStudioHighlight(originalAssetId, editedAssetId) {
  const state = videoStudioState;
  const key = String(originalAssetId);
  const editedKey = String(editedAssetId);
  const current = state.finalHighlights.get(key);
  if (!videoStudioActive() || !state.project || !current?.ready ||
      String(current.asset?.id) !== editedKey || !current.approval?.available ||
      current.approval.approved || state.approving.has(editedKey)) return;
  const generation = state.generation;
  state.approving.add(editedKey);
  renderVideoStudioOriginals();
  try {
    const result = await videoStudioRequest(API.videoStudioApproveHighlight(state.projectId, editedKey), {});
    if (!videoStudioActive(generation)) return;
    state.finalHighlights.set(key, {
      ready: true,
      asset: result.asset,
      booking: result.booking,
      approval: result.approval
    });
    showToast(result.already_approved
      ? "This exact highlight version was already approved."
      : "Highlight approved and added to Customer Media.", "success");
  } catch (error) {
    videoStudioReportError(error, "Unable to approve this highlight for Customer Media. Please try again.", generation);
    throw error;
  } finally {
    if (videoStudioActive(generation)) {
      state.approving.delete(editedKey);
      renderVideoStudioOriginals();
    }
  }
}

function videoStudioJobMarkup(job) {
  const ready = job.current_stage === "proxy_ready" && job.status === "probe_completed";
  const aiReady = job.current_stage === "ai_analysis_ready" && job.status === "probe_completed";
  const editedReady = job.current_stage === "edited_video_ready" && job.status === "probe_completed";
  const renderJob = videoStudioIsRenderJob(job);
  const status = editedReady ? "Final Highlight Ready" : aiReady ? "AI Analysis Ready" : ready ? "Analysis Proxy Ready" : { queued: "Queued", processing: "Processing", probe_completed: "Technical Analysis Complete", failed: "Processing Failed" }[job.status] || "Awaiting status";
  const stage = { queued_highlight_render: "Highlight Render Queued", preparing_highlight_render: "Preparing Highlight", downloading_original_for_render: "Downloading Original", rendering_highlight: "Rendering Highlight", validating_highlight: "Validating Highlight", uploading_edited_video: "Uploading Final Video", registering_edited_video: "Registering Final Video", edited_video_ready: "Final Highlight Ready", queued_ai_analysis: "AI Analysis Queued", preparing_ai_analysis: "Preparing AI Analysis", downloading_ai_proxy: "Downloading Analysis Proxy", uploading_to_gemini: "Uploading to Gemini", waiting_for_gemini: "Preparing Gemini Video", analyzing_with_gemini: "Analyzing Video", saving_ai_analysis: "Saving AI Analysis", queued_ai_reanalysis: "New AI Selection Queued", preparing_ai_reanalysis: "Preparing New AI Selection", downloading_ai_proxy_for_reanalysis: "Downloading Analysis Proxy", uploading_to_gemini_for_reanalysis: "Uploading to Gemini", waiting_for_gemini_reanalysis: "Preparing Gemini Video", analyzing_with_gemini_reanalysis: "Creating New AI Selection", saving_ai_reanalysis: "Saving New AI Selection", ai_analysis_ready: "AI Analysis Ready", queued: "Waiting for processing worker", preparing: "Preparing", downloading: "Downloading original", probing: "Technical Video Analysis", saving_metadata: "Saving metadata", probe_completed: "Technical Analysis Complete", generating_proxy: "Generating Analysis Proxy", validating_proxy: "Validating Analysis Proxy", uploading_proxy: "Uploading Analysis Proxy", proxy_ready: "Analysis Proxy Ready" }[job.current_stage] || "Awaiting update";
  const cap = renderJob ? 99 : videoStudioIsAIJob(job) ? 85 : 75;
  const progress = editedReady ? 100 : aiReady ? 85 : ready ? 75 : Math.max(0, Math.min(cap, Number(job.progress_percent) || 0));
  return `<div class="vs-job" role="status" aria-live="polite" aria-atomic="true">
    <strong>${esc(status)}</strong>${stage !== status ? `<p>${esc(stage)}</p>` : ""}
    <progress max="100" value="${progress}" aria-label="Video processing job progress"></progress>
    <p>${progress}%${job.status === "probe_completed" && !ready && !aiReady && !editedReady ? " of full AI Video Studio pipeline. Editing has not started yet." : ""}</p>
    ${ready ? `<p>Video is prepared for AI analysis. AI analysis has not started yet.</p>` : ""}
    ${aiReady ? "<p>AI analysis is complete. Create the final highlight when you are ready.</p>" : ""}
    ${editedReady ? "<p>The final highlight video has been rendered, validated, and saved privately.</p>" : ""}
    <p class="muted-text">Attempt ${esc(job.attempt_count ?? 0)}</p>
    ${job.status === "failed" ? `<p class="vs-error">${esc(job.error_code || "PROCESSING_FAILED")}: ${esc(job.error_message || "Technical analysis failed. Try again.")}</p>` : ""}
  </div>`;
}

function videoStudioJobRegion(key, job) {
  const error = videoStudioState.jobErrors.get(key);
  return videoStudioJobMarkup(job) + (error ? `<p class="vs-error" role="status">${esc(error)}</p>
    <button type="button" class="btn-ghost" data-video-action="check-status" data-asset-id="${esc(key)}">Check Status Again</button>` : "");
}

function renderVideoStudioOriginals() {
  const state = videoStudioState;
  const container = $("#videoStudioOriginals");
  if (!container) return;
  const originalsMarkup = state.originals.length ? state.originals.map(asset => {
    const job = state.jobs.get(String(asset.id));
    const busy = state.starting.has(String(asset.id));
    const active = job && ["queued", "processing"].includes(job.status);
    const prepared = job?.current_stage === "proxy_ready" || videoStudioIsAIJob(job) || videoStudioIsRenderJob(job);
    return `<article class="glass-card vs-card vs-original-card" data-video-card-key="original-${esc(asset.project_id)}-${esc(asset.id)}">
      <div class="vs-original-preview">${videoStudioPreview(asset.project_id, asset.id, asset.original_name, "original", `<h4>${esc(asset.original_name)}</h4><p class="muted-text">${esc(videoStudioFileSize(asset.file_size))} · Uploaded ${esc(formatDateTime(asset.created_at))} · Version ${esc(asset.version_number ?? 1)}</p>`)}</div>
      <div class="vs-original-processing">
      <section class="vs-technical-info" aria-label="Technical Information"><h5>Technical Information</h5>${videoStudioMetadata(asset)}</section>
      ${videoStudioFinalMarkup(asset.project_id, String(asset.id), job)}
      ${prepared ? videoStudioAIControls(String(asset.id), job, busy, active) : `<button type="button" class="btn-primary" data-video-action="start" data-asset-id="${esc(asset.id)}" ${busy || active ? "disabled" : ""}>${busy ? "Starting…" : job?.status === "failed" ? "Try Again" : "Start Auto Edit"}</button>`}
      <div id="videoStudioJob-${esc(asset.id)}">${job ? videoStudioJobRegion(String(asset.id), job) : '<p class="muted-text">Ready for technical video analysis.</p>'}</div>
      </div>
    </article>`;
  }).join("") : `<p class="vs-empty">${state.loading ? "Loading originals…" : "No original footage yet. Upload an MP4 or MOV to begin."}</p>`;
  replaceVideoStudioMarkup(container, originalsMarkup);
}

function scheduleVideoStudioRefresh(generation = videoStudioState.generation) {
  if (!videoStudioActive(generation) || videoStudioState.refreshTimer || document.visibilityState === "hidden") return;
  videoStudioState.refreshTimer = setTimeout(async () => {
    videoStudioState.refreshTimer = null;
    if (!videoStudioActive(generation) || document.visibilityState === "hidden") return;
    if (videoStudioState.deletingProjectId !== null) {
      scheduleVideoStudioRefresh(generation);
      return;
    }
    try {
      if (videoStudioState.projectId === null) await loadVideoStudioPage({ silent: true });
      else await refreshVideoStudioProject({ silent: true });
    } finally {
      scheduleVideoStudioRefresh(generation);
    }
  }, VIDEO_STUDIO_REFRESH_MS);
}

async function loadVideoStudioPage({ silent = false } = {}) {
  if (!videoStudioActive() || videoStudioState.loading || videoStudioState.refreshing) return;
  void loadVideoStudioAIStatus();
  if (videoStudioState.projectId !== null) return refreshVideoStudioProject({ silent });
  const generation = videoStudioState.generation;
  if (silent) videoStudioState.refreshing = true;
  else {
    videoStudioState.loading = true;
    videoStudioState.error = "";
    renderVideoStudioPage();
  }
  try {
    const data = await videoStudioRequest(API.videoStudioProjects);
    if (videoStudioActive(generation)) {
      const projects = data.projects || [];
      const changed = JSON.stringify(projects) !== JSON.stringify(videoStudioState.projects);
      const restoreFocus = changed && silent ? videoStudioRenderFocus() : () => {};
      videoStudioState.projects = projects;
      videoStudioState.error = "";
      if (changed || !silent) {
        renderVideoStudioPage();
        restoreFocus();
      } else renderVideoStudioError();
    }
  } catch (error) {
    videoStudioReportError(error, "Projects are temporarily unavailable. Retrying automatically.", generation, { toast: !silent });
  } finally {
    if (videoStudioActive(generation)) {
      videoStudioState.loading = false;
      videoStudioState.refreshing = false;
      if (!silent) renderVideoStudioPage();
      scheduleVideoStudioRefresh(generation);
    }
  }
}

async function openVideoStudioProject(id) {
  resetVideoStudioState({ preserveAIStatus: true });
  void loadVideoStudioAIStatus();
  videoStudioState.projectId = String(id);
  videoStudioState.loading = true;
  const generation = videoStudioState.generation;
  renderVideoStudioPage();
  await refreshVideoStudioProject();
  if (videoStudioActive(generation)) $("#videoStudioProject")?.focus();
}

async function refreshVideoStudioProject({ silent = false } = {}) {
  if (!videoStudioActive() || videoStudioState.projectId === null) return;
  if (videoStudioState.refreshing) {
    if (!silent) videoStudioState.refreshPending = true;
    return;
  }
  const generation = videoStudioState.generation;
  const sequence = ++videoStudioState.detailSequence;
  if (silent) videoStudioState.refreshing = true;
  else {
    videoStudioState.loading = true;
    videoStudioState.error = "";
    renderVideoStudioError();
  }
  try {
    const [data, restored] = await Promise.all([
      videoStudioRequest(API.videoStudioProject(videoStudioState.projectId)),
      videoStudioState.jobsLoaded ? null : videoStudioRequest(API.videoStudioProcessingJobs(videoStudioState.projectId))
    ]);
    if (!videoStudioActive(generation) || sequence !== videoStudioState.detailSequence) return;
    const changed = JSON.stringify([data.project, data.original_assets || []]) !==
      JSON.stringify([videoStudioState.project, videoStudioState.originals]);
    const restoreFocus = changed && silent ? videoStudioRenderFocus() : () => {};
    videoStudioState.project = data.project;
    videoStudioState.originals = data.original_assets || [];
    if (restored) {
      videoStudioState.jobsLoaded = true;
      for (const job of restored.jobs || []) {
        const key = String(job.original_asset_id);
        if (!videoStudioState.jobs.has(key) && videoStudioState.originals.some(asset => String(asset.id) === key)) {
          videoStudioState.refreshedJobs.add(String(job.id));
          acceptVideoStudioJob(key, job, generation);
        }
      }
    }
    videoStudioState.error = "";
    if (changed || !silent) {
      renderVideoStudioPage();
      restoreFocus();
    } else renderVideoStudioError();
    for (const asset of videoStudioState.originals) {
      const key = String(asset.id);
      const job = videoStudioState.jobs.get(key);
      if (videoStudioState.finalHighlights.has(key) || videoStudioState.finalErrors.has(key) ||
          videoStudioIsRenderJob(job) || videoStudioIsReanalysisJob(job) ||
          (job?.status === "probe_completed" && job?.current_stage === "ai_analysis_ready")) {
        void loadVideoStudioFinalHighlight(key, generation);
      }
    }
  } catch (error) {
    if (sequence === videoStudioState.detailSequence && error instanceof ApiError && error.status === 404) {
      closeConfirmModal();
      showToast("This Video Studio project was removed.", "warning");
      resetVideoStudioState();
      if (appState.currentPage === "video-studio") await loadVideoStudioPage();
      return;
    }
    if (sequence === videoStudioState.detailSequence) {
      videoStudioReportError(error, "Project details are temporarily unavailable. Retrying automatically.", generation, { toast: !silent });
    }
  } finally {
    if (videoStudioActive(generation) && sequence === videoStudioState.detailSequence) {
      videoStudioState.loading = false;
      videoStudioState.refreshing = false;
      if (!silent) renderVideoStudioPage();
      scheduleVideoStudioRefresh(generation);
      if (videoStudioState.refreshPending) {
        videoStudioState.refreshPending = false;
        void refreshVideoStudioProject({ silent: true });
      }
    }
  }
}

async function createVideoStudioProject(event) {
  event.preventDefault();
  if (!videoStudioActive() || videoStudioState.creating) return;
  const projectName = $("#videoStudioName").value.trim();
  const purpose = $("#videoStudioPurpose").value;
  const bookingText = $("#videoStudioBooking").value.trim();
  const bookingId = bookingText ? Number(bookingText) : null;
  const generation = videoStudioState.generation;
  if (!projectName || projectName.length > 255 || !Object.hasOwn(VIDEO_STUDIO_PURPOSES, purpose) ||
    (bookingId !== null && (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647))) {
    videoStudioReportError(new ApiError("Enter a project name, a listed purpose, and a valid booking ID or leave it blank.", { status: 400 }), "", generation);
    return;
  }
  videoStudioState.creating = true;
  videoStudioState.error = "";
  renderVideoStudioPage();
  try {
    const data = await videoStudioRequest(API.videoStudioProjects, { project_name: projectName, purpose, booking_id: bookingId });
    if (!videoStudioActive(generation)) return;
    showToast("Video Studio project created.", "success");
    await loadVideoStudioPage();
    if (videoStudioActive(generation)) await openVideoStudioProject(data.project.id);
  } catch (error) {
    videoStudioReportError(error, "Unable to create the project. Check your connection and try again.", generation);
  } finally {
    if (videoStudioActive(generation)) {
      videoStudioState.creating = false;
      renderVideoStudioPage();
    }
  }
}

function selectVideoStudioFile(files) {
  if (videoStudioState.uploading) return;
  const file = files?.[0];
  videoStudioState.error = files?.length > 1 ? "Choose one video at a time." : validateVideoStudioFile(file);
  videoStudioState.file = videoStudioState.error ? null : file;
  videoStudioState.uploadProgress = 0;
  videoStudioState.uploadMessage = "";
  if (videoStudioState.error) $("#videoStudioFile").value = "";
  renderVideoStudioError();
  renderVideoStudioUpload();
}

function renderVideoStudioUpload() {
  if (!$("#videoStudioFile")) return;
  const state = videoStudioState;
  $("#videoStudioFile").disabled = state.uploading || !state.project;
  $("#videoStudioUpload").disabled = state.uploading || !state.file || !state.project;
  $("#videoStudioUpload").textContent = state.uploading ? "Uploading…" : "Upload Original";
  $("#videoStudioSelectedFile").textContent = state.file ? `${state.file.name} (${videoStudioFileSize(state.file.size)})` : "No video selected.";
  $("#videoStudioUploadProgress").hidden = !state.uploading;
  $("#videoStudioUploadProgress").value = state.uploadProgress;
  $("#videoStudioUploadStatus").textContent = state.uploadMessage;
}

function putVideoStudioOriginal(permission, file, generation) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    videoStudioState.xhr = request;
    request.open(permission.method, permission.uploadUrl);
    request.withCredentials = false;
    Object.entries(permission.headers || {}).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.upload.addEventListener("progress", event => {
      if (!event.lengthComputable || !videoStudioActive(generation)) return;
      videoStudioState.uploadProgress = Math.max(0, Math.min(100, Math.round(event.loaded / event.total * 100)));
      videoStudioState.uploadMessage = `Uploading… ${videoStudioState.uploadProgress}%`;
      renderVideoStudioUpload();
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        const responseText = String(request.responseText || "");
        let code = "B2_UPLOAD_REJECTED";
        let message = `Direct B2 upload failed: Storage upload was rejected by Backblaze B2 (HTTP ${request.status}).`;

        if (request.status === 403) {
          if (/expired/i.test(responseText)) {
            code = "B2_UPLOAD_EXPIRED";
            message = "Direct B2 upload failed: The signed upload authorization has expired. Please re-select the video to start a new upload.";
          } else {
            code = "B2_UPLOAD_UNAUTHORIZED";
            message = "Direct B2 upload failed: Backblaze B2 rejected the upload authorization. Please verify storage permissions.";
          }
        } else if (request.status === 400) {
          code = "B2_UPLOAD_BAD_REQUEST";
          message = "Direct B2 upload failed: Backblaze B2 rejected the upload request parameters. Please select the video again.";
        } else if (request.status >= 500) {
          code = "B2_SERVICE_UNAVAILABLE";
          message = "Direct B2 upload failed: Backblaze B2 storage service is temporarily unavailable. Please try again shortly.";
        }

        console.error("[AI Video Studio] Direct B2 upload HTTP error:", {
          status: request.status,
          code,
          response: responseText.slice(0, 500)
        });

        const error = new Error(message);
        error.code = code;
        error.status = request.status;
        error.stage = "direct_upload";
        reject(error);
      }
    });
    request.addEventListener("error", () => {
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      let code = "B2_CORS_PREFLIGHT_FAILURE";
      let message = "Direct B2 upload failed due to browser CORS restrictions. Please ensure the Backblaze B2 bucket allows uploads from https://ypf1.acynxd.com.";

      if (isOffline) {
        code = "NETWORK_INTERRUPTED";
        message = "Direct B2 upload failed: Network connection interrupted. Please check your internet connection and try again.";
      }

      console.error("[AI Video Studio] Direct B2 upload network/CORS error:", {
        code,
        online: typeof navigator !== "undefined" ? navigator.onLine : null,
        status: request.status
      });

      const error = new Error(message);
      error.code = code;
      error.status = 0;
      error.stage = "direct_upload";
      reject(error);
    });
    request.addEventListener("abort", () => {
      const error = new DOMException("Upload cancelled", "AbortError");
      error.stage = "direct_upload";
      reject(error);
    });
    request.send(file);
  });
}

async function uploadVideoStudioOriginal(event) {
  event.preventDefault();
  const state = videoStudioState;
  if (!videoStudioActive() || state.uploading || !state.project) return;
  const validation = validateVideoStudioFile(state.file);
  if (validation) { state.error = validation; renderVideoStudioError(); return; }
  const generation = state.generation;
  const projectId = state.projectId;
  const file = state.file;
  state.uploading = true;
  state.error = "";
  state.uploadMessage = "Authorizing private upload…";
  renderVideoStudioError();
  renderVideoStudioUpload();

  try {

    let permission;
    try {
      permission = await videoStudioRequest(API.videoStudioOriginalUploadUrl(projectId), {
        fileName: file.name, contentType: file.type, fileSize: file.size
      });
    } catch (authError) {
      console.error("[AI Video Studio] Upload session authorization failed:", authError);
      const authMessage = authError instanceof ApiError && authError.message
        ? `Upload session could not be created: ${authError.message}`
        : "Unable to authorize the video upload session with the server. Please check your connection and try again.";
      const err = new Error(authMessage);
      err.stage = "authorization";
      err.originalError = authError;
      throw err;
    }

    if (!videoStudioActive(generation)) return;
    if (permission.method !== "PUT" || new URL(permission.uploadUrl).protocol !== "https:" || !permission.confirmationToken) {
      throw Object.assign(new Error("Invalid upload authorization received from server."), { stage: "authorization" });
    }


    state.uploadMessage = "Uploading… 0%";
    renderVideoStudioUpload();
    await putVideoStudioOriginal(permission, file, generation);
    if (!videoStudioActive(generation)) return;


    state.xhr = null;
    state.uploadMessage = "Upload transferred. Verifying original…";
    renderVideoStudioUpload();

    try {
      await videoStudioRequest(API.videoStudioOriginalConfirm(projectId), {
        confirmationToken: permission.confirmationToken
      });
    } catch (confirmError) {
      console.error("[AI Video Studio] Multipart upload confirmation failed:", confirmError);
      let confirmMessage = "The video transferred to Backblaze B2, but confirmation failed. Project details will retry automatically.";
      if (confirmError instanceof ApiError) {
        if (confirmError.status === 404) {
          confirmMessage = "The uploaded video was not found in storage. Please upload the video again.";
        } else if (confirmError.status === 409) {
          confirmMessage = `Video verification failed: ${confirmError.message}. Please select the video again.`;
        }
      }
      const err = new Error(confirmMessage);
      err.stage = "confirmation";
      err.originalError = confirmError;
      throw err;
    }

    if (!videoStudioActive(generation)) return;
    showToast("Original footage uploaded.", "success");
    await refreshVideoStudioProject();
  } catch (error) {
    if (error?.name === "AbortError") return;
    const fallbackMessage = error.message || "An unexpected error occurred during video upload.";
    videoStudioReportError(error, fallbackMessage, generation);
  } finally {
    if (videoStudioActive(generation)) {
      state.file = null;
      state.xhr = null;
      state.uploading = false;
      state.uploadProgress = 0;
      state.uploadMessage = "";
      $("#videoStudioFile").value = "";
      renderVideoStudioUpload();
    }
  }
}

async function startVideoStudioJob(assetId) {
  const state = videoStudioState;
  const key = String(assetId);
  if (!videoStudioActive() || !state.project || state.starting.has(key) ||
    ["queued", "processing"].includes(state.jobs.get(key)?.status) ||
    state.jobs.get(key)?.current_stage === "proxy_ready" || videoStudioIsAIJob(state.jobs.get(key)) ||
    videoStudioIsRenderJob(state.jobs.get(key))) return;
  const asset = state.originals.find(item => String(item.id) === key);
  if (!asset) return;
  const generation = state.generation;
  state.starting.add(key);
  state.error = "";
  renderVideoStudioError();
  renderVideoStudioOriginals();
  try {
    const data = await videoStudioRequest(API.videoStudioStartAutoEdit(state.projectId), { original_asset_id: asset.id });
    if (!videoStudioActive(generation)) return;
    showToast(data.reused ? "Existing processing job opened." : "Technical analysis queued.", "success");
    acceptVideoStudioJob(key, data.job, generation);
  } catch (error) {
    videoStudioReportError(error, "Unable to start analysis. Check your connection and try again.", generation);
  } finally {
    if (videoStudioActive(generation)) {
      state.starting.delete(key);
      renderVideoStudioOriginals();
    }
  }
}

function acceptVideoStudioJob(key, job, generation) {
  if (!videoStudioActive(generation)) return;
  videoStudioState.jobs.set(key, job);
  if ((job.current_stage === "ai_analysis_ready" && job.status === "probe_completed") || videoStudioIsRenderJob(job)) {
    void loadVideoStudioAnalysis(key, generation);
  }
  if (job.current_stage === "edited_video_ready" && job.status === "probe_completed") {
    void loadVideoStudioFinalHighlight(key, generation, true);
  }
  if (["queued", "processing"].includes(job.status)) {
    markVideoStudioProjectProcessing(videoStudioState.projectId);
  }
  videoStudioState.jobErrors.delete(key);
  clearTimeout(videoStudioState.timers.get(key));
  videoStudioState.timers.delete(key);

  const region = document.getElementById(`videoStudioJob-${key}`);
  if (region) region.innerHTML = videoStudioJobRegion(key, job);
  if (["queued", "processing"].includes(job.status)) {
    renderVideoStudioPage();
    scheduleVideoStudioPoll(key, job.id, generation);
  } else {
    renderVideoStudioOriginals();
    if (job.status === "probe_completed" && !videoStudioState.refreshedJobs.has(String(job.id))) {
      videoStudioState.refreshedJobs.add(String(job.id));
      void refreshVideoStudioProject();
    }
  }
}

function scheduleVideoStudioPoll(key, jobId, generation) {
  if (!videoStudioActive(generation) || videoStudioState.timers.has(key)) return;
  const timer = setTimeout(async () => {
    if (!videoStudioActive(generation)) return;
    videoStudioState.timers.delete(key);
    if (videoStudioState.polling.has(key)) return;
    videoStudioState.polling.add(key);
    try {
      const data = await videoStudioRequest(API.videoStudioProcessingJob(videoStudioState.projectId, jobId));
      if (videoStudioActive(generation)) acceptVideoStudioJob(key, data.job, generation);
    } catch (error) {
      if (!videoStudioActive(generation) || isSessionExpiredError(error) || error?.name === "AbortError") return;
      const region = document.getElementById(`videoStudioJob-${key}`);
      const message = videoStudioErrorMessage(error, "Status update interrupted. Retrying in 3 seconds…");
      videoStudioState.jobErrors.set(key, message);
      if (region) region.innerHTML = videoStudioJobRegion(key, videoStudioState.jobs.get(key));

      if (![403, 404].includes(error.status)) scheduleVideoStudioPoll(key, jobId, generation);
    } finally {
      if (videoStudioActive(generation)) videoStudioState.polling.delete(key);
    }
  }, 3000);
  videoStudioState.timers.set(key, timer);
}

function confirmVideoStudioDelete(projectId) {
  const state = videoStudioState;
  const project = state.projects.find(item => String(item.id) === String(projectId)) ||
    (String(state.project?.id) === String(projectId) ? state.project : null);
  if (!project || state.deletingProjectId !== null) return;
  if (videoStudioHasActiveProcessing(project)) {
    state.error = "This project has active video processing. Wait for processing to finish before deleting it.";
    renderVideoStudioError();
    showToast(state.error, "warning");
    return;
  }
  if (state.uploading && String(state.projectId) === String(projectId)) {
    state.error = "Wait for the active original upload to finish before deleting this project.";
    renderVideoStudioError();
    showToast(state.error, "warning");
    return;
  }
  openConfirmModal({
    title: "Delete Video Project",
    message: `Delete "${project.project_name}" and all private Video Studio files for this project? This action cannot be undone.`,
    actionText: "Delete Project",
    onConfirm: async () => {
      if (state.deletingProjectId !== null) return;
      const generation = state.generation;
      state.deletingProjectId = String(project.id);
      renderVideoStudioPage();
      try {
        const result = await fetchJson(API.videoStudioProject(project.id), {
          method: "DELETE",
          signal: state.controller?.signal
        });
        if (!videoStudioActive(generation)) return;
        showToast(result.message || "Video Studio project deleted successfully.", "success");
        resetVideoStudioState();
        if (appState.currentPage === "video-studio") await loadVideoStudioPage();
      } catch (error) {
        if (!videoStudioActive(generation) || isSessionExpiredError(error) || error?.name === "AbortError") return;
        state.error = videoStudioErrorMessage(error, "Unable to delete this project. Please try again.");
        if (Number(error?.status) === 409) {
          markVideoStudioProjectProcessing(project.id);
          showToast(state.error, "warning");
        }
        renderVideoStudioError();
        throw new Error(state.error);
      } finally {
        if (videoStudioActive(generation)) {
          state.deletingProjectId = null;
          renderVideoStudioPage();
        }
      }
    }
  });
}

function setupVideoStudio() {
  const panel = $("#page-video-studio");
  if (!panel || panel.dataset.videoReady) return;
  panel.dataset.videoReady = "true";
  panel.addEventListener("click", event => {
    const button = event.target.closest("[data-video-action]");
    if (!button || button.disabled) return;
    switch (button.dataset.videoAction) {
      case "new": $("#videoStudioCreateForm").hidden = false; $("#videoStudioName").focus(); break;
      case "cancel-create": $("#videoStudioCreateForm").hidden = true; break;
      case "open": void openVideoStudioProject(button.dataset.projectId); break;
      case "back": resetVideoStudioState({ preserveAIStatus: true }); void loadVideoStudioPage(); panel.querySelector('[data-video-action="new"]').focus(); break;
      case "view": openVideoStudioViewer(button.dataset.projectId, button.dataset.assetId, button.dataset.videoName, button); break;
      case "delete": confirmVideoStudioDelete(button.dataset.projectId); break;
      case "analyze": void startVideoStudioAI(button.dataset.assetId); break;
      case "create-highlight": void startVideoStudioHighlight(button.dataset.assetId); break;
      case "generate-another-highlight": confirmVideoStudioGenerateAnother(button.dataset.assetId); break;
      case "approve-highlight": confirmVideoStudioApproval(button.dataset.assetId, button.dataset.editedAssetId); break;
      case "final-highlight": void loadVideoStudioFinalHighlight(button.dataset.assetId, videoStudioState.generation, true); break;
      case "analysis-result": void loadVideoStudioAnalysis(button.dataset.assetId, videoStudioState.generation, true); break;
      case "start": void startVideoStudioJob(button.dataset.assetId); break;
      case "check-status": {
        const key = button.dataset.assetId;
        const job = videoStudioState.jobs.get(key);
        if (job && ["queued", "processing"].includes(job.status)) {
          scheduleVideoStudioPoll(key, job.id, videoStudioState.generation);
          button.disabled = true;
          button.textContent = "Checking…";
        }
        break;
      }
    }
  });
  $("#videoStudioCreateForm").addEventListener("submit", createVideoStudioProject);
  $("#videoStudioUploadForm").addEventListener("submit", uploadVideoStudioOriginal);
  $("#videoStudioFile").addEventListener("change", event => selectVideoStudioFile(event.target.files));
  const dropZone = $("#videoStudioDropZone");
  dropZone.addEventListener("dragover", event => { event.preventDefault(); if (!videoStudioState.uploading) dropZone.classList.add("is-dragging"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("is-dragging"));
  dropZone.addEventListener("drop", event => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");
    if (videoStudioState.project && !videoStudioState.uploading) {
      $("#videoStudioFile").value = "";
      selectVideoStudioFile(event.dataTransfer.files);
    }
  });
  $("#videoStudioViewer")?.addEventListener("click", event => {
    if (event.target.id === "videoStudioViewer" || event.target.closest?.("[data-video-viewer-close]")) {
      closeVideoStudioViewer();
    }
  });
  document.addEventListener?.("keydown", event => {
    const modal = $("#videoStudioViewer");
    if (!modal?.classList.contains?.("is-open")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeVideoStudioViewer();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll("button:not([disabled]), video[controls]")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  window.addEventListener("pagehide", resetVideoStudioState);
  document.addEventListener?.("visibilitychange", () => {
    clearTimeout(videoStudioState.refreshTimer);
    videoStudioState.refreshTimer = null;
    if (document.visibilityState === "visible" && videoStudioActive()) {
      if (videoStudioState.projectId === null) void loadVideoStudioPage({ silent: true });
      else void refreshVideoStudioProject({ silent: true });
    }
  });
}
