const mediaCaptionState = {
  file: null,
  previewUrl: "",
  status: null,
  statusLoading: false,
  generating: false,
  initialized: false
};

const MEDIA_CAPTION_IMAGE_LIMIT = 10 * 1024 * 1024;
const MEDIA_CAPTION_VIDEO_LIMIT = 50 * 1024 * 1024;
const MEDIA_CAPTION_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4"
]);

function formatMediaCaptionBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function setMediaCaptionStatus(message = "", type = "") {
  const target = $("#mediaCaptionStatus");
  if (!target) return;
  target.textContent = message;
  target.className = `media-caption-status${type ? ` is-${type}` : ""}`;
}

function releaseMediaCaptionPreview() {
  if (mediaCaptionState.previewUrl) {
    URL.revokeObjectURL(mediaCaptionState.previewUrl);
    mediaCaptionState.previewUrl = "";
  }
}

function mediaCaptionProviderAvailable(file = mediaCaptionState.file) {
  if (!file || !mediaCaptionState.status?.enabled) return false;
  const source = file.type === "video/mp4"
    ? mediaCaptionState.status.video
    : mediaCaptionState.status.image;
  return source?.available === true;
}

function updateMediaCaptionGenerateButton() {
  const button = $("#mediaCaptionGenerate");
  if (!button) return;
  button.disabled = mediaCaptionState.generating || !mediaCaptionProviderAvailable();
}

function renderMediaCaptionPreview() {
  const preview = $("#mediaCaptionPreview");
  const summary = $("#mediaCaptionFileSummary");
  const file = mediaCaptionState.file;
  if (!preview || !summary) return;

  releaseMediaCaptionPreview();

  if (!file) {
    summary.hidden = true;
    preview.innerHTML = `<span class="material-symbols-rounded" aria-hidden="true">image_search</span><p>Your selected photo or video will appear here.</p>`;
    updateMediaCaptionGenerateButton();
    return;
  }

  mediaCaptionState.previewUrl = URL.createObjectURL(file);
  setText("mediaCaptionFileName", file.name || "Selected media");
  setText(
    "mediaCaptionFileMeta",
    `${file.type === "video/mp4" ? "MP4 video" : "Photo"} · ${formatMediaCaptionBytes(file.size)}`
  );
  summary.hidden = false;

  if (file.type === "video/mp4") {
    preview.innerHTML = `<video controls playsinline preload="metadata" src="${esc(mediaCaptionState.previewUrl)}" aria-label="Selected video preview"></video>`;
  } else {
    preview.innerHTML = `<img src="${esc(mediaCaptionState.previewUrl)}" alt="Selected event media preview">`;
  }

  updateMediaCaptionGenerateButton();
}

function validateMediaCaptionFile(file) {
  if (!file || !MEDIA_CAPTION_TYPES.has(file.type)) {
    return "Choose a JPEG, PNG, WebP, or MP4 file.";
  }

  const limit = file.type === "video/mp4"
    ? MEDIA_CAPTION_VIDEO_LIMIT
    : MEDIA_CAPTION_IMAGE_LIMIT;

  if (file.size <= 0) return "The selected file is empty.";
  if (file.size > limit) {
    return file.type === "video/mp4"
      ? "Videos must be 50 MB or smaller."
      : "Photos must be 10 MB or smaller.";
  }

  return "";
}

function selectMediaCaptionFile(file) {
  const error = validateMediaCaptionFile(file);
  if (error) {
    setMediaCaptionStatus(error, "error");
    const input = $("#mediaCaptionFile");
    if (input) input.value = "";
    return false;
  }

  mediaCaptionState.file = file;
  renderMediaCaptionPreview();

  if (!mediaCaptionProviderAvailable(file)) {
    const type = file.type === "video/mp4" ? "video" : "image";
    setMediaCaptionStatus(
      mediaCaptionState.status
        ? `${type === "video" ? "Video" : "Image"} caption generation is not configured on this server.`
        : "Checking AI availability…",
      mediaCaptionState.status ? "warning" : ""
    );
  } else {
    setMediaCaptionStatus("Ready to generate a caption.", "success");
  }

  return true;
}

function removeMediaCaptionFile() {
  mediaCaptionState.file = null;
  const input = $("#mediaCaptionFile");
  if (input) input.value = "";
  renderMediaCaptionPreview();
  setMediaCaptionStatus("Choose a photo or MP4 video to continue.");
}

function resetMediaCaptionState() {
  mediaCaptionState.file = null;
  mediaCaptionState.generating = false;
  releaseMediaCaptionPreview();
  $("#mediaCaptionForm")?.reset();
  setText("mediaCaptionStyleHelp", "Celebrate the most memorable details visible in the event media.");
  const result = $("#mediaCaptionResult");
  if (result) result.value = "";
  const scope = $("#mediaCaptionScope");
  if (scope) {
    scope.hidden = true;
    scope.textContent = "";
  }
  const input = $("#mediaCaptionFile");
  if (input) input.value = "";
  setText("mediaCaptionGenerateText", "Generate Caption");
  renderMediaCaptionPreview();
  setMediaCaptionStatus("");
}

async function loadMediaCaptionPage() {
  setupMediaCaptionGenerator();

  if (mediaCaptionState.status || mediaCaptionState.statusLoading) {
    updateMediaCaptionGenerateButton();
    return;
  }

  mediaCaptionState.statusLoading = true;
  setMediaCaptionStatus("Checking AI availability…");

  try {
    mediaCaptionState.status = await fetchJson(API.mediaCaptionStatus);

    if (!mediaCaptionState.status?.enabled) {
      setMediaCaptionStatus("AI features are currently disabled on this server.", "warning");
    } else if (!mediaCaptionState.status.image?.available && !mediaCaptionState.status.video?.available) {
      setMediaCaptionStatus("Image and video caption providers are not configured.", "warning");
    } else if (mediaCaptionState.file) {
      selectMediaCaptionFile(mediaCaptionState.file);
    } else {
      setMediaCaptionStatus("Choose a photo or MP4 video to begin.");
    }
  } catch (error) {
    setMediaCaptionStatus(
      error.message || "Unable to check caption service availability.",
      "error"
    );
  } finally {
    mediaCaptionState.statusLoading = false;
    updateMediaCaptionGenerateButton();
  }
}

async function generateMediaCaption(event) {
  event.preventDefault();
  if (mediaCaptionState.generating) return;

  const file = mediaCaptionState.file;
  const fileError = validateMediaCaptionFile(file);
  if (fileError) {
    setMediaCaptionStatus(fileError, "error");
    return;
  }

  if (!mediaCaptionProviderAvailable(file)) {
    setMediaCaptionStatus("The required AI provider is not configured for this media type.", "error");
    return;
  }

  mediaCaptionState.generating = true;
  updateMediaCaptionGenerateButton();
  setText("mediaCaptionGenerateText", "Analyzing Media…");
  setMediaCaptionStatus(
    file.type === "video/mp4"
      ? "Uploading and analyzing the video. This can take a few minutes…"
      : "Analyzing the photo and writing a caption…"
  );

  try {
    const body = new FormData();
    body.append("media", file, file.name);
    body.append("style", $("#mediaCaptionStyle")?.value || "Event Highlights");
    body.append("event_details", $("#mediaCaptionDetails")?.value || "");

    const response = await fetchJson(API.mediaCaptionGenerate, {
      method: "POST",
      body
    });

    const result = $("#mediaCaptionResult");
    if (result) {
      result.value = String(response?.caption || "");
      result.focus();
      result.setSelectionRange(result.value.length, result.value.length);
    }

    const scope = $("#mediaCaptionScope");
    if (scope) {
      scope.textContent = response?.analysis_scope || "";
      scope.hidden = !scope.textContent;
    }

    setText("mediaCaptionGenerateText", "Regenerate Caption");
    setMediaCaptionStatus("Caption generated. You can edit and copy it normally.", "success");
  } catch (error) {
    setMediaCaptionStatus(
      error.message || "Caption generation failed. Please try again.",
      "error"
    );
  } finally {
    mediaCaptionState.generating = false;
    updateMediaCaptionGenerateButton();
    if (!$("#mediaCaptionResult")?.value) {
      setText("mediaCaptionGenerateText", "Generate Caption");
    }
  }
}

function setupMediaCaptionGenerator() {
  if (mediaCaptionState.initialized) return;
  const form = $("#mediaCaptionForm");
  if (!form) return;

  mediaCaptionState.initialized = true;
  form.addEventListener("submit", generateMediaCaption);

  $("#mediaCaptionBrowse")?.addEventListener("click", () => {
    $("#mediaCaptionFile")?.click();
  });

  $("#mediaCaptionFile")?.addEventListener("change", event => {
    const file = event.target.files?.[0] || null;
    if (file) selectMediaCaptionFile(file);
  });

  $("#mediaCaptionRemove")?.addEventListener("click", removeMediaCaptionFile);
  $("#mediaCaptionClear")?.addEventListener("click", resetMediaCaptionState);

  const purposeDescriptions = {
    "Event Highlights": "Celebrate the most memorable details visible in the event media.",
    "Promote Our Services": "Encourage inquiries without making unsupported claims about what YUS provided.",
    "Fun & Playful": "Use upbeat language and a few fitting emojis.",
    "Elegant & Classy": "Use polished, refined wording with restrained emojis.",
    "Short & Catchy": "Create one or two quick, social-ready sentences.",
    "Thank You / Event Recap": "Write a warm recap and general thank-you without inventing names or roles."
  };
  const style = $("#mediaCaptionStyle");
  const updatePurposeHelp = () => setText(
    "mediaCaptionStyleHelp",
    purposeDescriptions[style?.value] || purposeDescriptions["Event Highlights"]
  );
  style?.addEventListener("change", updatePurposeHelp);
  updatePurposeHelp();

  const dropzone = $("#mediaCaptionDropzone");
  ["dragenter", "dragover"].forEach(type => {
    dropzone?.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.add("is-dragging");
    });
  });

  ["dragleave", "drop"].forEach(type => {
    dropzone?.addEventListener(type, event => {
      event.preventDefault();
      dropzone.classList.remove("is-dragging");
    });
  });

  dropzone?.addEventListener("drop", event => {
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length !== 1) {
      setMediaCaptionStatus("Choose exactly one photo or video.", "error");
      return;
    }
    selectMediaCaptionFile(files[0]);
  });
}

globalThis.loadMediaCaptionPage = loadMediaCaptionPage;
globalThis.resetMediaCaptionState = resetMediaCaptionState;

setupMediaCaptionGenerator();
