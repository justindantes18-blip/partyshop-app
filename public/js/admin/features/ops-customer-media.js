

const CUSTOMER_MEDIA_ROLES = new Set([
  "staff",
  "owner",
  "admin"
]);

const CUSTOMER_MEDIA_BATCH_LIMIT = 50;
const CUSTOMER_MEDIA_PHOTO_MAX_BYTES = 25 * 1024 * 1024;
const CUSTOMER_MEDIA_VIDEO_MAX_BYTES = 5 * 1024 * 1024 * 1024;
const CUSTOMER_MEDIA_ARCHIVE_MAX_BYTES = CUSTOMER_MEDIA_VIDEO_MAX_BYTES;

const CUSTOMER_MEDIA_FILE_RULES = new Map([
  ["image/jpeg", {
    kind: "image",
    extensions: new Set(["jpg", "jpeg"]),
    maxBytes: CUSTOMER_MEDIA_PHOTO_MAX_BYTES
  }],
  ["image/png", {
    kind: "image",
    extensions: new Set(["png"]),
    maxBytes: CUSTOMER_MEDIA_PHOTO_MAX_BYTES
  }],
  ["image/webp", {
    kind: "image",
    extensions: new Set(["webp"]),
    maxBytes: CUSTOMER_MEDIA_PHOTO_MAX_BYTES
  }],
  ["video/mp4", {
    kind: "video",
    extensions: new Set(["mp4"]),
    maxBytes: CUSTOMER_MEDIA_VIDEO_MAX_BYTES
  }],
  ["video/quicktime", {
    kind: "video",
    extensions: new Set(["mov"]),
    maxBytes: CUSTOMER_MEDIA_VIDEO_MAX_BYTES
  }]
]);
const CUSTOMER_MEDIA_ZIP_TYPES = new Set(["", "application/zip", "application/x-zip-compressed"]);
const CUSTOMER_MEDIA_ZIP_RULE = Object.freeze({
  kind: "archive",
  extensions: new Set(["zip"]),
  maxBytes: CUSTOMER_MEDIA_ARCHIVE_MAX_BYTES,
  contentType: "application/zip"
});

const customerMediaState = {
  customer: null,
  bookings: [],
  selectedBookingId: null,
  files: [],
  uploading: false,
  fileSequence: 0,
  dragDepth: 0,
  uploadedMedia: [],
  uploadedMediaLoading: false,
  uploadedMediaError: "",
  uploadedMediaLoadVersion: 0,
  deletingMediaId: null
};

function canManageCustomerMedia(
  user = appState.adminUser
) {
  return CUSTOMER_MEDIA_ROLES.has(
    normalize(firstValue(user, ["role"], ""))
  );
}

function syncCustomerMediaRoleVisibility(
  user = appState.adminUser
) {
  const allowed = canManageCustomerMedia(user);
  $all("[data-customer-media-role-only]")
    .forEach(element => {
      element.hidden = !allowed;
    });
  return allowed;
}

function customerMediaId(customer = {}) {
  return Number(firstValue(
    customer,
    ["id", "customer_id", "user_id"],
    0
  ));
}

function customerMediaName(customer = {}) {
  return String(firstValue(
    customer,
    ["name", "full_name", "customer_name"],
    "Customer"
  ));
}

function customerMediaEmail(customer = {}) {
  return String(firstValue(
    customer,
    ["email", "email_address"],
    "No email available"
  ));
}

function customerMediaCode(customer = {}) {
  const id = customerMediaId(customer);
  return String(firstValue(
    customer,
    ["customer_code"],
    `CUS-${id}`
  ));
}

function customerMediaBookingId(booking = {}) {
  return Number(firstValue(
    booking,
    ["id", "booking_id"],
    0
  ));
}

function customerMediaBookingCustomerId(booking = {}) {
  return Number(firstValue(
    booking,
    ["customer_id", "user_id"],
    0
  ));
}

function isCustomerMediaServiceBooking(booking = {}) {
  return Number(booking.booking_service_count || 0) > 0;
}

function customerMediaServiceBookings(customerId) {
  const id = Number(customerId);
  return asArray(appState.data.bookings).filter(booking => (
    customerMediaBookingCustomerId(booking) === id &&
    isCustomerMediaServiceBooking(booking)
  ));
}

function customerMediaFileSize(bytes) {
  const size = Number(bytes || 0);
  if (!Number.isFinite(size) || size <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(
    Math.floor(Math.log(size) / Math.log(1024)),
    units.length - 1
  );
  return `${(size / (1024 ** index)).toFixed(index ? 2 : 0)} ${units[index]}`;
}

function customerMediaFileExtension(fileName) {
  const name = String(fileName || "").trim();
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex > 0
    ? name.slice(extensionIndex + 1).toLowerCase()
    : "";
}

function customerMediaFileIdentity(file = {}) {
  return [
    String(file.name || ""),
    Number(file.size || 0),
    Number(file.lastModified || 0)
  ].join("::");
}

function validateCustomerMediaFile(file = {}) {
  const contentType = String(file.type || "")
    .trim()
    .toLowerCase();
  const extension = customerMediaFileExtension(file.name);
  const rule = extension === "zip" && CUSTOMER_MEDIA_ZIP_TYPES.has(contentType)
    ? CUSTOMER_MEDIA_ZIP_RULE
    : CUSTOMER_MEDIA_FILE_RULES.get(contentType);

  if (!rule || !rule.extensions.has(extension)) {
    return {
      valid: false,
      message:
        "Only JPG, JPEG, PNG, WEBP, MP4, MOV, and ZIP files are allowed."
    };
  }

  const size = Number(file.size || 0);
  if (!Number.isSafeInteger(size) || size <= 0) {
    return {
      valid: false,
      message: "The file is empty or has an invalid size."
    };
  }

  if (size > rule.maxBytes) {
    return {
      valid: false,
      message: rule.kind === "image"
        ? "Photos must not exceed 25 MB per file."
        : `${rule.kind === "archive" ? "ZIP archives" : "Videos"} must not exceed 5 GB per file.`
    };
  }

  return {
    valid: true,
    contentType: rule.contentType || contentType,
    extension,
    kind: rule.kind
  };
}

function customerMediaCreatePreview(file, kind) {
  if (
    kind !== "image" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) return "";
  return URL.createObjectURL(file);
}

function customerMediaRevokePreview(item = {}) {
  if (
    item.previewUrl &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    URL.revokeObjectURL(item.previewUrl);
  }
}

function setCustomerMediaUrl(customerId = null) {
  const url = new URL(
    "/admin/customer-media",
    window.location.origin
  );
  if (Number(customerId) > 0) {
    url.searchParams.set("customerId", customerId);
  }
  window.history.replaceState(
    {},
    "",
    `${url.pathname}${url.search}`
  );
}

function customerMediaLatestServiceDate(bookings = []) {
  return bookings.reduce((latest, booking) => {
    const value = String(firstValue(
      booking,
      ["event_date", "created_at"],
      ""
    ));
    return value > latest ? value : latest;
  }, "");
}

function renderCustomerMediaDirectory() {
  const directory = $("#customerMediaDirectory");
  if (!directory) return;

  const qualifyingCustomers = asArray(appState.data.customers)
    .map(customer => ({
      customer,
      serviceBookings: customerMediaServiceBookings(
        customerMediaId(customer)
      )
    }))
    .filter(entry => entry.serviceBookings.length > 0);

  const query = normalize(
    $("#customerMediaSearch")?.value || ""
  );
  const matches = qualifyingCustomers.filter(({ customer }) => (
    !query || textMatches(
      customer,
      query,
      [
        "name",
        "full_name",
        "customer_name",
        "email",
        "email_address",
        "customer_code",
        "id"
      ]
    )
  ));

  setText(
    "customerMediaQualifiedCount",
    `${formatCount(qualifyingCustomers.length)} service ${qualifyingCustomers.length === 1 ? "customer" : "customers"}`
  );

  directory.innerHTML = matches.length
    ? matches.map(({ customer, serviceBookings }) => {
        const id = customerMediaId(customer);
        const name = customerMediaName(customer);
        const latestDate = customerMediaLatestServiceDate(
          serviceBookings
        );
        return `<article class="customer-media-customer-card">
          <div class="customer-media-customer-head">
            <span class="avatar">${esc(name.charAt(0).toUpperCase())}</span>
            <div><strong>${esc(name)}</strong><small>${esc(customerMediaEmail(customer))}</small></div>
          </div>
          <div class="customer-media-customer-meta">
            <span><small>Customer code</small><strong>${esc(customerMediaCode(customer))}</strong></span>
            <span><small>Service bookings</small><strong>${formatCount(serviceBookings.length)}</strong></span>
            <span><small>Latest service date</small><strong>${latestDate ? esc(formatDate(latestDate)) : "—"}</strong></span>
          </div>
          <button type="button" class="btn-primary" data-customer-media-manage="${esc(id)}">Manage Media</button>
        </article>`;
      }).join("")
    : `<div class="customer-media-empty">${qualifyingCustomers.length ? "No service customers match this search." : "No customers with service Bookings are available."}</div>`;
}

function renderCustomerMediaEvents() {
  const eventList = $("#customerMediaEventList");
  if (!eventList) return;

  eventList.innerHTML = customerMediaState.bookings.length
    ? customerMediaState.bookings.map(booking => {
        const id = customerMediaBookingId(booking);
        const checked = id === customerMediaState.selectedBookingId;
        const status = String(firstValue(
          booking,
          ["status"],
          "Status unavailable"
        ));
        return `<label class="customer-media-event-card${checked ? " is-selected" : ""}">
          <input class="customer-media-event-input" type="radio" name="customerMediaEvent" value="${esc(id)}"${checked ? " checked" : ""}${customerMediaState.uploading ? " disabled" : ""}>
          <span class="customer-media-event-copy">
            <strong>${esc(firstValue(booking, ["event_type"], "Customer Event"))}</strong>
            <span>${esc(firstValue(booking, ["booking_code"], `Booking #${id}`))}</span>
            <small>${esc(formatDate(firstValue(booking, ["event_date"], "")))}</small>
          </span>
          <span class="customer-media-event-state">
            <span class="customer-media-status-chip">${esc(status)}</span>
            <span class="customer-media-event-check material-symbols-rounded" aria-hidden="true">check_circle</span>
          </span>
        </label>`;
      }).join("")
    : `<div class="customer-media-empty">This customer has no service-related Booking available for media uploads.</div>`;

  renderCustomerMediaSelectedEvent();
}

function renderCustomerMediaSelectedEvent() {
  const selected = customerMediaState.bookings.find(
    booking => customerMediaBookingId(booking) ===
      customerMediaState.selectedBookingId
  );
  const summary = $("#customerMediaSelectedEvent");
  if (summary) {
    summary.innerHTML = selected
      ? `<strong>${esc(firstValue(selected, ["event_type"], "Customer Event"))}</strong>
        <span>${esc(firstValue(selected, ["booking_code"], `Booking #${customerMediaState.selectedBookingId}`))}</span>
        <small>${esc(formatDate(firstValue(selected, ["event_date"], "")))} · ${esc(firstValue(selected, ["status"], ""))}</small>`
      : "Select one of this customer's service events before uploading.";
  }
  syncCustomerMediaUploadControls();
}

function renderCustomerMediaUploaded() {
  const container = $("#customerMediaUploaded");
  const count = $("#customerMediaUploadedCounts");
  if (!container || !count) return;

  const media = customerMediaState.uploadedMedia;
  const photos = media.filter(item => item.type === "photo");
  const videos = media.filter(item => item.type === "video");
  const archives = media.filter(item => item.type === "archive");
  count.textContent = `${formatCount(photos.length)} ${photos.length === 1 ? "photo" : "photos"} · ${formatCount(videos.length)} ${videos.length === 1 ? "video" : "videos"} · ${formatCount(archives.length)} ${archives.length === 1 ? "archive" : "archives"}`;

  if (!customerMediaState.selectedBookingId) {
    container.innerHTML = `<div class="customer-media-empty">Select a service event to view its uploaded media.</div>`;
    return;
  }

  if (customerMediaState.uploadedMediaLoading) {
    container.innerHTML = `<div class="customer-media-empty customer-media-uploaded-loading"><span class="material-symbols-rounded">progress_activity</span>Loading uploaded media…</div>`;
    return;
  }

  if (customerMediaState.uploadedMediaError) {
    container.innerHTML = `<div class="customer-media-empty customer-media-uploaded-error">${esc(customerMediaState.uploadedMediaError)}<button type="button" class="btn-secondary" data-customer-media-retry-list>Try Again</button></div>`;
    return;
  }

  if (!media.length) {
    container.innerHTML = `<div class="customer-media-empty">No uploaded media is stored for this event yet.</div>`;
    return;
  }

  const renderGroup = (title, items, type) => items.length
    ? `<section class="customer-media-stored-group" aria-label="${esc(title)}">
        <div class="customer-media-stored-group-heading"><h4>${esc(title)}</h4><span>${formatCount(items.length)}</span></div>
        <div class="customer-media-stored-grid">
          ${items.map(item => `<article class="customer-media-stored-card">
            <div class="customer-media-stored-preview${type === "archive" ? " is-archive" : ""}">
              ${type === "photo"
                ? `<img src="${esc(item.viewUrl)}" alt="${esc(item.name)}" loading="lazy">`
                : type === "video"
                  ? `<video src="${esc(item.viewUrl)}" controls preload="metadata" playsinline aria-label="${esc(item.name)}"></video>`
                  : `<span class="material-symbols-rounded customer-media-archive-icon" aria-hidden="true">inventory_2</span>`}
            </div>
            <div class="customer-media-stored-copy">
              <strong title="${esc(item.name)}">${esc(item.name)}</strong>
              <small>${esc(customerMediaFileSize(item.size))} · ${esc(formatDateTime(item.modifiedAt, "Date unavailable"))}</small>
            </div>
            <div class="customer-media-stored-actions${type === "archive" ? " is-archive" : ""}">
              ${type === "archive" ? "" : `<button type="button" class="btn-ghost" data-customer-media-view="${esc(item.id)}">
                <span class="material-symbols-rounded">open_in_new</span>View
              </button>`}
              <button type="button" class="btn-ghost customer-media-delete" data-customer-media-delete="${esc(item.id)}"${customerMediaState.deletingMediaId === item.id ? " disabled" : ""}>
                <span class="material-symbols-rounded">delete</span>${customerMediaState.deletingMediaId === item.id ? "Deleting…" : "Delete"}
              </button>
            </div>
          </article>`).join("")}
        </div>
      </section>`
    : "";

  container.innerHTML = [
    renderGroup("Photos", photos, "photo"),
    renderGroup("Videos", videos, "video"),
    renderGroup("Archives", archives, "archive")
  ].join("");
}

async function loadCustomerMediaUploaded() {
  const customerId = customerMediaId(
    customerMediaState.customer || {}
  );
  const bookingId = Number(customerMediaState.selectedBookingId);
  const loadVersion = ++customerMediaState.uploadedMediaLoadVersion;

  customerMediaState.uploadedMedia = [];
  customerMediaState.uploadedMediaError = "";
  customerMediaState.uploadedMediaLoading = Boolean(
    customerId && bookingId
  );
  renderCustomerMediaUploaded();

  if (!customerId || !bookingId) return;

  try {
    const data = await fetchJson(
      `/api/media/${encodeURIComponent(customerId)}/${encodeURIComponent(bookingId)}`
    );

    if (
      loadVersion !== customerMediaState.uploadedMediaLoadVersion ||
      customerId !== customerMediaId(customerMediaState.customer || {}) ||
      bookingId !== Number(customerMediaState.selectedBookingId)
    ) return;

    customerMediaState.uploadedMedia = [
      ...asArray(data.photos),
      ...asArray(data.videos),
      ...asArray(data.archives)
    ];
  } catch (error) {
    if (loadVersion !== customerMediaState.uploadedMediaLoadVersion) return;
    customerMediaState.uploadedMediaError =
      error?.message || "Unable to load uploaded media right now.";
  } finally {
    if (loadVersion === customerMediaState.uploadedMediaLoadVersion) {
      customerMediaState.uploadedMediaLoading = false;
      renderCustomerMediaUploaded();
    }
  }
}

function viewCustomerMediaObject(mediaId) {
  const media = customerMediaState.uploadedMedia.find(
    item => item.id === String(mediaId || "")
  );
  if (!media?.viewUrl) return;
  window.open(media.viewUrl, "_blank", "noopener,noreferrer");
}

function confirmCustomerMediaDelete(mediaId) {
  const media = customerMediaState.uploadedMedia.find(
    item => item.id === String(mediaId || "")
  );
  const customerId = customerMediaId(
    customerMediaState.customer || {}
  );
  const bookingId = Number(customerMediaState.selectedBookingId);
  if (!media || !customerId || !bookingId) return;

  openConfirmModal({
    title: "Delete Uploaded Media",
    message: `Delete "${media.name}" from this event? This permanently removes the private B2 object and the customer will no longer be able to view or download it. This action cannot be undone.`,
    actionText: "Delete Media",
    onConfirm: async () => {
      customerMediaState.deletingMediaId = media.id;
      renderCustomerMediaUploaded();

      try {
        const result = await fetchJson(
          `/api/media/${encodeURIComponent(customerId)}/${encodeURIComponent(bookingId)}/${encodeURIComponent(media.id)}`,
          { method: "DELETE" }
        );
        customerMediaState.uploadedMedia =
          customerMediaState.uploadedMedia.filter(
            item => item.id !== media.id
          );
        renderCustomerMediaUploaded();
        await loadCustomerMediaUploaded();
        showToast(
          result.message || "Media file deleted successfully.",
          result.alreadyMissing ? "warning" : "success"
        );
      } finally {
        customerMediaState.deletingMediaId = null;
        renderCustomerMediaUploaded();
      }
    }
  });
}

function customerMediaStatusLabel(item) {
  if (item.status === "uploading") {
    return `Uploading · ${item.progress}%`;
  }
  if (item.status === "verifying") return "Verifying";
  if (item.status === "uploaded") return "Uploaded";
  if (item.status === "failed") return "Failed";
  return "Ready";
}

function renderCustomerMediaQueue() {
  const section = $("#customerMediaQueueSection");
  const queue = $("#customerMediaFileQueue");
  if (!section || !queue) return;

  const files = customerMediaState.files;
  section.hidden = files.length === 0;
  setText(
    "customerMediaQueueCount",
    `${formatCount(files.length)} ${files.length === 1 ? "file" : "files"}`
  );

  queue.innerHTML = files.map(item => {
    const mediaPreview = item.previewUrl
      ? `<img src="${esc(item.previewUrl)}" alt="" class="customer-media-file-thumbnail">`
      : `<span class="customer-media-file-video material-symbols-rounded" aria-hidden="true">${item.kind === "archive" ? "inventory_2" : "movie"}</span>`;
    const showProgress = [
      "uploading",
      "verifying",
      "uploaded"
    ].includes(item.status);
    return `<article class="customer-media-file-item is-${esc(item.status)}">
      <div class="customer-media-file-preview">${mediaPreview}</div>
      <div class="customer-media-file-details">
        <strong title="${esc(item.file.name)}">${esc(item.file.name)}</strong>
        <span>${esc(item.extension.toUpperCase())} · ${esc(customerMediaFileSize(item.file.size))}</span>
        <span class="customer-media-file-status">${esc(customerMediaStatusLabel(item))}</span>
        ${item.error ? `<small class="customer-media-file-error">${esc(item.error)}</small>` : ""}
        ${showProgress ? `<progress max="100" value="${esc(item.progress)}">${esc(item.progress)}%</progress>` : ""}
      </div>
      <button type="button" class="btn-ghost customer-media-remove" data-customer-media-remove="${esc(item.id)}"${customerMediaState.uploading ? " disabled" : ""}>Remove</button>
    </article>`;
  }).join("");

  syncCustomerMediaUploadControls();
}

function customerMediaUploadCandidates() {
  return customerMediaState.files.filter(item => (
    item.status === "ready" || item.status === "failed"
  ));
}

function syncCustomerMediaUploadControls() {
  const button = $("#customerMediaUploadButton");
  const buttonText = $("#customerMediaUploadButtonText");
  const browseButton = $("#customerMediaBrowse");
  const clearButton = $("#customerMediaClearAll");
  const dropZone = $("#customerMediaDropZone");
  const candidates = customerMediaUploadCandidates();
  const count = candidates.length;

  if (buttonText) {
    buttonText.textContent = customerMediaState.uploading
      ? `Uploading ${count} ${count === 1 ? "File" : "Files"}…`
      : count
        ? `Upload ${count} ${count === 1 ? "File" : "Files"}`
        : customerMediaState.files.length
          ? "All Files Uploaded"
          : "Upload Files";
  }
  if (button) {
    button.disabled = Boolean(
      customerMediaState.uploading ||
      !customerMediaState.customer ||
      !customerMediaState.selectedBookingId ||
      !count
    );
  }
  if (browseButton) browseButton.disabled = customerMediaState.uploading;
  if (clearButton) clearButton.disabled = customerMediaState.uploading;
  if (dropZone) {
    dropZone.setAttribute(
      "aria-disabled",
      String(customerMediaState.uploading)
    );
  }
}

function setCustomerMediaStatus(message = "", type = "") {
  const status = $("#customerMediaUploadStatus");
  if (!status) return;
  status.textContent = message;
  status.className = [
    "customer-media-upload-status",
    type ? `is-${type}` : ""
  ].filter(Boolean).join(" ");
}

function addCustomerMediaFiles(fileList) {
  if (customerMediaState.uploading) return;

  const incoming = Array.from(fileList || []);
  const existing = new Set(
    customerMediaState.files.map(item => item.identity)
  );
  const rejected = [];
  let added = 0;

  for (const file of incoming) {
    if (customerMediaState.files.length >= CUSTOMER_MEDIA_BATCH_LIMIT) {
      rejected.push(`${file.name}: the 50-file queue limit was reached.`);
      continue;
    }

    const identity = customerMediaFileIdentity(file);
    if (existing.has(identity)) {
      rejected.push(`${file.name}: already selected.`);
      continue;
    }

    const validation = validateCustomerMediaFile(file);
    if (!validation.valid) {
      rejected.push(`${file.name}: ${validation.message}`);
      continue;
    }

    customerMediaState.fileSequence += 1;
    customerMediaState.files.push({
      id: `media-${Date.now()}-${customerMediaState.fileSequence}`,
      identity,
      file,
      kind: validation.kind,
      contentType: validation.contentType,
      extension: validation.extension,
      previewUrl: customerMediaCreatePreview(
        file,
        validation.kind
      ),
      status: "ready",
      progress: 0,
      error: ""
    });
    existing.add(identity);
    added += 1;
  }

  const input = $("#customerMediaFile");
  if (input) input.value = "";
  renderCustomerMediaQueue();

  if (rejected.length) {
    const visibleReasons = rejected.slice(0, 4).join(" ");
    const remaining = rejected.length - 4;
    setCustomerMediaStatus(
      `${added ? `${added} valid ${added === 1 ? "file was" : "files were"} added. ` : ""}${visibleReasons}${remaining > 0 ? ` ${remaining} more files were rejected.` : ""}`,
      "error"
    );
  } else if (added) {
    setCustomerMediaStatus(
      `${added} ${added === 1 ? "file" : "files"} added to the upload queue.`,
      "success"
    );
  }
}

function removeCustomerMediaFile(fileId) {
  if (customerMediaState.uploading) return;
  const index = customerMediaState.files.findIndex(
    item => item.id === fileId
  );
  if (index < 0) return;
  const [removed] = customerMediaState.files.splice(index, 1);
  customerMediaRevokePreview(removed);
  renderCustomerMediaQueue();
  setCustomerMediaStatus(
    `${removed.file.name} was removed from the local queue.`
  );
}

function clearCustomerMediaFiles({ announce = true } = {}) {
  if (customerMediaState.uploading) return;
  customerMediaState.files.forEach(customerMediaRevokePreview);
  customerMediaState.files = [];
  const input = $("#customerMediaFile");
  if (input) input.value = "";
  renderCustomerMediaQueue();
  if (announce) {
    setCustomerMediaStatus(
      "The local media queue was cleared. No stored B2 objects were deleted."
    );
  }
}

async function openCustomerMediaManager(customerId) {
  const normalizedCustomerId = Number(customerId);
  const customer = asArray(appState.data.customers).find(
    item => customerMediaId(item) === normalizedCustomerId
  );
  const serviceBookings = customerMediaServiceBookings(
    normalizedCustomerId
  );
  if (!customer || !serviceBookings.length) {
    showToast(
      "Only customers with a service Booking can use Customer Media.",
      "error"
    );
    return;
  }

  clearCustomerMediaFiles({ announce: false });
  customerMediaState.customer = customer;
  customerMediaState.bookings = [];
  customerMediaState.selectedBookingId = null;
  customerMediaState.uploadedMedia = [];
  customerMediaState.uploadedMediaError = "";
  customerMediaState.uploadedMediaLoading = false;
  customerMediaState.uploadedMediaLoadVersion += 1;
  setText("customerMediaCustomerName", customerMediaName(customer));
  setText("customerMediaCustomerEmail", customerMediaEmail(customer));
  setText("customerMediaCustomerCode", customerMediaCode(customer));
  $("#customerMediaDirectoryView").hidden = true;
  $("#customerMediaManagerView").hidden = false;
  $("#customerMediaEventList").innerHTML =
    `<div class="customer-media-empty">Loading service events…</div>`;
  renderCustomerMediaUploaded();
  setCustomerMediaUrl(normalizedCustomerId);

  try {
    const customerBookings = asArray(
      await fetchFirstAvailable([
        API.customerBookings(normalizedCustomerId)
      ], [])
    );
    const serviceBookingById = new Map(
      serviceBookings.map(booking => [
        customerMediaBookingId(booking),
        booking
      ])
    );
    customerMediaState.bookings = customerBookings
      .filter(booking => serviceBookingById.has(
        customerMediaBookingId(booking)
      ))
      .map(booking => ({
        ...booking,
        ...serviceBookingById.get(customerMediaBookingId(booking))
      }));
    renderCustomerMediaEvents();
  } catch (error) {
    $("#customerMediaEventList").innerHTML =
      `<div class="customer-media-empty">Unable to load this customer's service events.</div>`;
  }
}

function closeCustomerMediaManager() {
  if (customerMediaState.uploading) {
    showToast("Wait for the current upload batch to finish.", "warning");
    return;
  }
  clearCustomerMediaFiles({ announce: false });
  customerMediaState.customer = null;
  customerMediaState.bookings = [];
  customerMediaState.selectedBookingId = null;
  customerMediaState.uploadedMedia = [];
  customerMediaState.uploadedMediaError = "";
  customerMediaState.uploadedMediaLoading = false;
  customerMediaState.uploadedMediaLoadVersion += 1;
  $("#customerMediaManagerView").hidden = true;
  $("#customerMediaDirectoryView").hidden = false;
  setCustomerMediaUrl();
  setCustomerMediaStatus();
  renderCustomerMediaUploaded();
}

function uploadCustomerMediaFile(
  uploadUrl,
  file,
  contentType,
  onProgress = () => {}
) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.addEventListener("progress", event => {
      if (!event.lengthComputable) return;
      onProgress(Math.round(event.loaded / event.total * 100));
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(
        `Backblaze B2 rejected the upload with HTTP ${request.status}.`
      ));
    });
    request.addEventListener("error", () => reject(new Error(
      "The browser could not upload directly to Backblaze B2. Check the private bucket CORS rule and network connection."
    )));
    request.addEventListener("abort", () => reject(new Error(
      "The upload was cancelled."
    )));
    request.send(file);
  });
}

async function uploadCustomerMediaQueueItem(
  item,
  customerId,
  bookingId
) {
  item.status = "uploading";
  item.progress = 0;
  item.error = "";
  renderCustomerMediaQueue();

  try {
    const permission = await fetchJson("/api/media/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId,
        bookingId,
        fileName: item.file.name,
        contentType: item.contentType,
        fileSize: item.file.size
      })
    });

    await uploadCustomerMediaFile(
      permission.uploadUrl,
      item.file,
      permission.contentType || item.contentType,
      progress => {
        item.progress = progress;
        renderCustomerMediaQueue();
      }
    );

    item.status = "verifying";
    item.progress = 100;
    renderCustomerMediaQueue();
    await fetchJson("/api/media/confirm-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId,
        bookingId,
        confirmationToken: permission.confirmationToken
      })
    });
    item.status = "uploaded";
    item.progress = 100;
    renderCustomerMediaQueue();
    return true;
  } catch (error) {
    item.status = "failed";
    item.error = error.message || "Unable to upload this file.";
    renderCustomerMediaQueue();
    return false;
  }
}

async function submitCustomerMediaUpload(event) {
  event.preventDefault();
  const customerId = customerMediaId(
    customerMediaState.customer || {}
  );
  const bookingId = Number(customerMediaState.selectedBookingId);
  const candidates = customerMediaUploadCandidates();
  if (
    !customerId ||
    !bookingId ||
    !candidates.length ||
    customerMediaState.uploading
  ) return;

  customerMediaState.uploading = true;
  renderCustomerMediaEvents();
  renderCustomerMediaQueue();
  setCustomerMediaStatus(
    `Uploading ${candidates.length} ${candidates.length === 1 ? "file" : "files"} directly to the private media bucket…`
  );

  let uploaded = 0;
  let failed = 0;
  for (const item of candidates) {
    const succeeded = await uploadCustomerMediaQueueItem(
      item,
      customerId,
      bookingId
    );
    if (succeeded) uploaded += 1;
    else failed += 1;
  }

  customerMediaState.uploading = false;
  renderCustomerMediaEvents();
  renderCustomerMediaQueue();
  if (failed) {
    setCustomerMediaStatus(
      `${uploaded} ${uploaded === 1 ? "file was" : "files were"} verified. ${failed} ${failed === 1 ? "file failed" : "files failed"} and can be retried.`,
      "error"
    );
  } else {
    setCustomerMediaStatus(
      `${uploaded} ${uploaded === 1 ? "file was" : "files were"} uploaded and verified successfully.`,
      "success"
    );
  }
  if (uploaded) await loadCustomerMediaUploaded();
}

async function loadCustomerMediaPage() {
  if (!syncCustomerMediaRoleVisibility()) {
    showPage("dashboard");
    return;
  }

  if (!appState.data.customers.length) await loadCustomers();
  if (
    !appState.data.bookings.length &&
    appState.loadErrors[API.bookings]
  ) await loadBookings();
  renderCustomerMediaDirectory();

  const requestedCustomerId = Number(
    new URLSearchParams(window.location.search)
      .get("customerId")
  );
  if (requestedCustomerId > 0) {
    await openCustomerMediaManager(requestedCustomerId);
  } else {
    closeCustomerMediaManager();
  }
}

function setupCustomerMediaDropZone() {
  const dropZone = $("#customerMediaDropZone");
  const input = $("#customerMediaFile");
  const browse = $("#customerMediaBrowse");
  if (!dropZone || !input || !browse) return;

  const openPicker = () => {
    if (!customerMediaState.uploading) input.click();
  };
  browse.addEventListener("click", event => {
    event.stopPropagation();
    openPicker();
  });
  dropZone.addEventListener("click", event => {
    if (!event.target.closest("button")) openPicker();
  });
  input.addEventListener("change", () => {
    addCustomerMediaFiles(input.files);
  });

  ["dragenter", "dragover", "dragleave", "drop"]
    .forEach(eventName => {
      dropZone.addEventListener(eventName, event => {
        event.preventDefault();
        event.stopPropagation();
      });
    });
  dropZone.addEventListener("dragenter", () => {
    customerMediaState.dragDepth += 1;
    dropZone.classList.add("is-dragging");
  });
  dropZone.addEventListener("dragleave", () => {
    customerMediaState.dragDepth = Math.max(
      0,
      customerMediaState.dragDepth - 1
    );
    if (!customerMediaState.dragDepth) {
      dropZone.classList.remove("is-dragging");
    }
  });
  dropZone.addEventListener("drop", event => {
    customerMediaState.dragDepth = 0;
    dropZone.classList.remove("is-dragging");
    if (!customerMediaState.uploading) {
      addCustomerMediaFiles(event.dataTransfer?.files);
    }
  });

  window.addEventListener("dragover", event => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) {
      event.preventDefault();
    }
  });
  window.addEventListener("drop", event => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) {
      event.preventDefault();
    }
  });
}

function setupCustomerMedia() {
  $("#customerMediaSearch")?.addEventListener(
    "input",
    renderCustomerMediaDirectory
  );
  $("#customerMediaDirectory")?.addEventListener("click", event => {
    const button = event.target.closest("[data-customer-media-manage]");
    if (button) {
      openCustomerMediaManager(
        button.dataset.customerMediaManage
      );
    }
  });
  $("#customerMediaBack")?.addEventListener(
    "click",
    closeCustomerMediaManager
  );
  $("#customerMediaEventList")?.addEventListener("change", event => {
    const eventInput = event.target.closest(
      'input[name="customerMediaEvent"]'
    );
    if (!eventInput || customerMediaState.uploading) return;
    customerMediaState.selectedBookingId = Number(eventInput.value);
    renderCustomerMediaEvents();
    loadCustomerMediaUploaded();
  });
  $("#customerMediaFileQueue")?.addEventListener("click", event => {
    const button = event.target.closest("[data-customer-media-remove]");
    if (button) {
      removeCustomerMediaFile(
        button.dataset.customerMediaRemove
      );
    }
  });
  $("#customerMediaClearAll")?.addEventListener(
    "click",
    () => clearCustomerMediaFiles()
  );
  $("#customerMediaUploadForm")?.addEventListener(
    "submit",
    submitCustomerMediaUpload
  );
  $("#customerMediaUploaded")?.addEventListener("click", event => {
    const retry = event.target.closest(
      "[data-customer-media-retry-list]"
    );
    if (retry) {
      loadCustomerMediaUploaded();
      return;
    }

    const view = event.target.closest("[data-customer-media-view]");
    if (view) {
      viewCustomerMediaObject(view.dataset.customerMediaView);
      return;
    }

    const remove = event.target.closest("[data-customer-media-delete]");
    if (remove) {
      confirmCustomerMediaDelete(remove.dataset.customerMediaDelete);
    }
  });
  setupCustomerMediaDropZone();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CUSTOMER_MEDIA_BATCH_LIMIT,
    CUSTOMER_MEDIA_PHOTO_MAX_BYTES,
    CUSTOMER_MEDIA_VIDEO_MAX_BYTES,
    addCustomerMediaFiles,
    clearCustomerMediaFiles,
    customerMediaFileExtension,
    customerMediaFileIdentity,
    customerMediaState,
    isCustomerMediaServiceBooking,
    loadCustomerMediaUploaded,
    removeCustomerMediaFile,
    renderCustomerMediaUploaded,
    submitCustomerMediaUpload,
    validateCustomerMediaFile
  };
}
