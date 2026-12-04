const customerMediaState = {
  events: [],
  event: null,
  photos: [],
  videos: [],
  archives: [],
  bookingId: 0,
  photoIndex: 0,
  loadVersion: 0
};

function resetCustomerMediaState() {
  closeCustomerMediaLightbox({ returnFocus: false });
  customerMediaState.events = [];
  customerMediaState.event = null;
  customerMediaState.photos = [];
  customerMediaState.videos = [];
  customerMediaState.archives = [];
  customerMediaState.bookingId = 0;
  customerMediaState.photoIndex = 0;
  customerMediaState.loadVersion += 1;
}

function requestedCustomerPageFromLocation() {
  return window.location.pathname === "/my-media"
    ? "media"
    : "dashboard";
}

function syncCustomerMediaLocation(page) {
  const isMediaRoute = window.location.pathname === "/my-media";

  if (page === "media" && !isMediaRoute) {
    history.pushState(
      { customerPage: "media" },
      "",
      "/my-media"
    );
  } else if (page !== "media" && isMediaRoute) {
    history.pushState(
      { customerPage: page },
      "",
      "/"
    );
  }
}

function custMedia() {
  return `
    <section class="customer-media-page" aria-labelledby="customer-media-title">
      <div class="page-header customer-media-page-header">
        <div>
          <h1 id="customer-media-title">My Photos, Videos &amp; Archives</h1>
          <p>Your event photos, videos, and downloadable archives will appear here when they are available.</p>
        </div>
      </div>

      <div id="customer-media-content" aria-live="polite">
        ${customerMediaLoadingState("Loading your event galleries...")}
      </div>
    </section>

    <div
      class="customer-media-lightbox"
      id="customer-media-lightbox"
      role="dialog"
      aria-modal="true"
      aria-hidden="true"
      aria-labelledby="customer-media-lightbox-name">
      <div class="customer-media-lightbox-actions">
        <button
          type="button"
          class="customer-media-lightbox-download"
          id="customer-media-lightbox-download"
          data-csp-click="downloadCurrentCustomerMediaPhoto"
          data-csp-arg-0=""
          data-csp-arg-0-kind="element">
          <span class="material-symbols-rounded">download</span>
          <span>Download</span>
        </button>
        <button
          type="button"
          class="customer-media-lightbox-close"
          data-csp-click="closeCustomerMediaLightbox"
          aria-label="Close photo viewer">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>
      <button
        type="button"
        class="customer-media-lightbox-nav customer-media-lightbox-prev"
        data-csp-click="stepCustomerMediaPhoto"
        data-csp-arg-0="-1"
        data-csp-arg-0-kind="number"
        aria-label="Previous photo">
        <span class="material-symbols-rounded">chevron_left</span>
      </button>
      <figure class="customer-media-lightbox-figure">
        <img id="customer-media-lightbox-image" alt="">
        <figcaption id="customer-media-lightbox-name"></figcaption>
        <div class="customer-media-lightbox-error" id="customer-media-lightbox-error" hidden>
          <p>This photo link may have expired.</p>
          <button type="button" class="btn btn-primary btn-sm" data-csp-click="refreshCustomerMediaLinks">
            Refresh Gallery
          </button>
        </div>
      </figure>
      <button
        type="button"
        class="customer-media-lightbox-nav customer-media-lightbox-next"
        data-csp-click="stepCustomerMediaPhoto"
        data-csp-arg-0="1"
        data-csp-arg-0-kind="number"
        aria-label="Next photo">
        <span class="material-symbols-rounded">chevron_right</span>
      </button>
    </div>
  `;
}

function customerMediaLoadingState(message) {
  return `
    <div class="customer-media-state customer-media-state--loading" role="status">
      <span class="material-symbols-rounded">progress_activity</span>
      <strong>${escHtml(message)}</strong>
    </div>
  `;
}

function customerMediaErrorState(message, refreshGallery = false) {
  const retryButton = refreshGallery
    ? `<button type="button" class="btn btn-primary" data-csp-click="refreshCustomerMediaLinks">Try Again</button>`
    : `<button type="button" class="btn btn-primary" data-csp-click="loadCustomerMediaPage">Try Again</button>`;

  return `
    <div class="customer-media-state customer-media-state--error" role="alert">
      <span class="material-symbols-rounded">cloud_off</span>
      <h2>We couldn't load your media</h2>
      <p>${escHtml(message)}</p>
      ${retryButton}
    </div>
  `;
}

function customerMediaEmptyState() {
  return `
    <div class="customer-media-state customer-media-state--empty">
      <span class="material-symbols-rounded">photo_library</span>
      <h2>No event media yet</h2>
      <p>Your event media will appear here once it is uploaded by the team.</p>
    </div>
  `;
}

function customerMediaCountLabel(event) {
  const labels = [];
  const photoCount = Number(event.photoCount || 0);
  const videoCount = Number(event.videoCount || 0);
  const archiveCount = Number(event.archiveCount || 0);

  if (photoCount) {
    labels.push(`${photoCount} Photo${photoCount === 1 ? "" : "s"}`);
  }

  if (videoCount) {
    labels.push(`${videoCount} Video${videoCount === 1 ? "" : "s"}`);
  }
  if (archiveCount) {
    labels.push(`${archiveCount} Archive${archiveCount === 1 ? "" : "s"}`);
  }

  return labels.join(" &bull; ");
}

function formatCustomerMediaDate(value) {
  if (!value) return "Date to be confirmed";

  return formatCustomerDate(
    value,
    { month: "long", day: "numeric", year: "numeric" }
  );
}

function formatCustomerMediaFileSize(bytes) {
  const size = Number(bytes || 0);
  if (!Number.isFinite(size) || size <= 0) return "Unknown size";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(size) / Math.log(1024)), units.length - 1);
  return `${Number((size / 1024 ** index).toFixed(index ? 2 : 0))} ${units[index]}`;
}

function renderCustomerMediaEvents() {
  const content = document.getElementById("customer-media-content");
  if (!content) return;

  if (!customerMediaState.events.length) {
    content.innerHTML = customerMediaEmptyState();
    return;
  }

  content.innerHTML = `
    <div class="customer-media-event-grid">
      ${customerMediaState.events.map(event => `
        <article class="customer-media-event-card">
          <div class="customer-media-event-icon" aria-hidden="true">
            <span class="material-symbols-rounded">collections</span>
          </div>
          <div class="customer-media-event-copy">
            <div class="customer-media-event-kicker">Event Gallery</div>
            <h2>${escHtml(event.eventType || "Event")}</h2>
            <p class="customer-media-event-date">
              <span class="material-symbols-rounded">calendar_month</span>
              ${escHtml(formatCustomerMediaDate(event.eventDate))}
            </p>
            <p class="customer-media-event-code">${escHtml(event.bookingCode || `Booking #${event.bookingId}`)}</p>
          </div>
          <div class="customer-media-event-footer">
            <strong>${customerMediaCountLabel(event)}</strong>
            <button
              type="button"
              class="btn btn-primary"
              data-csp-click="openCustomerMediaGallery"
              data-csp-arg-0="${Number(event.bookingId)}"
              data-csp-arg-0-kind="number">
              View Gallery
              <span class="material-symbols-rounded">arrow_forward</span>
            </button>
          </div>
        </article>
      `).join("")}
    </div>
  `;
}

async function loadCustomerMediaPage() {
  const content = document.getElementById("customer-media-content");
  if (!content) return;
  const customerId = Number(getLoggedInCustomer()?.id || 0);
  const loadVersion = ++customerMediaState.loadVersion;

  content.innerHTML = customerMediaLoadingState(
    "Loading your event galleries..."
  );

  try {
    const response = await fetch("/api/customer/media", {
      credentials: "same-origin"
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      throw new Error(
        data.message || "Please check your connection and try again."
      );
    }

    if (
      loadVersion !== customerMediaState.loadVersion ||
      customerId !== Number(getLoggedInCustomer()?.id || 0)
    ) return;

    customerMediaState.events = Array.isArray(data.events)
      ? data.events
      : [];
    customerMediaState.event = null;
    customerMediaState.photos = [];
    customerMediaState.videos = [];
    customerMediaState.archives = [];
    customerMediaState.bookingId = 0;
    renderCustomerMediaEvents();
  } catch (error) {
    if (loadVersion !== customerMediaState.loadVersion) return;
    if (!document.getElementById("customer-media-content")) return;
    content.innerHTML = customerMediaErrorState(
      error?.message || "Please check your connection and try again."
    );
  }
}

function renderCustomerMediaGallery() {
  const content = document.getElementById("customer-media-content");
  const event = customerMediaState.event;
  if (!content || !event) return;

  const photos = customerMediaState.photos;
  const videos = customerMediaState.videos;
  const archives = customerMediaState.archives;

  content.innerHTML = `
    <div class="customer-media-gallery-head">
      <button type="button" class="customer-media-back" data-csp-click="showCustomerMediaEvents">
        <span class="material-symbols-rounded">arrow_back</span>
        All Galleries
      </button>
      <div class="customer-media-gallery-identity">
        <div>
          <div class="customer-media-event-kicker">Event Gallery</div>
          <h2>${escHtml(event.eventType || "Event")}</h2>
        </div>
        <div class="customer-media-gallery-meta">
          <span><span class="material-symbols-rounded">calendar_month</span>${escHtml(formatCustomerMediaDate(event.eventDate))}</span>
          <span><span class="material-symbols-rounded">confirmation_number</span>${escHtml(event.bookingCode || `Booking #${event.bookingId}`)}</span>
        </div>
      </div>
    </div>

    ${photos.length ? `
      <section class="customer-media-section" aria-labelledby="customer-media-photos-title">
        <div class="customer-media-section-head">
          <h3 id="customer-media-photos-title">Photos</h3>
          <span>${photos.length}</span>
        </div>
        <div class="customer-media-photo-grid">
          ${photos.map((photo, index) => `
            <button
              type="button"
              class="customer-media-photo-card"
              data-csp-click="openCustomerMediaPhoto"
              data-csp-arg-0="${index}"
              data-csp-arg-0-kind="number"
              aria-label="Open ${escHtml(photo.name)}">
              <img src="${escHtml(photo.viewUrl)}" alt="${escHtml(photo.name)}" loading="lazy">
              <span>${escHtml(photo.name)}</span>
            </button>
          `).join("")}
        </div>
      </section>
    ` : ""}

    ${videos.length ? `
      <section class="customer-media-section" aria-labelledby="customer-media-videos-title">
        <div class="customer-media-section-head">
          <h3 id="customer-media-videos-title">Videos</h3>
          <span>${videos.length}</span>
        </div>
        <div class="customer-media-video-grid">
          ${videos.map(video => `
            <article class="customer-media-video-card">
              <video controls preload="metadata" playsinline src="${escHtml(video.viewUrl)}" aria-label="${escHtml(video.name)}"></video>
              <div class="customer-media-video-copy">
                <span class="material-symbols-rounded">movie</span>
                <strong>${escHtml(video.name)}</strong>
                <button
                  type="button"
                  class="btn btn-outline btn-sm customer-media-download"
                  data-csp-click="downloadCustomerMediaItem"
                  data-csp-arg-0="${escHtml(video.id)}"
                  data-csp-arg-0-kind="string"
                  data-csp-arg-1=""
                  data-csp-arg-1-kind="element">
                  <span class="material-symbols-rounded">download</span>
                  <span>Download</span>
                </button>
              </div>
              <div class="customer-media-link-error" hidden>
                <p>This video link may have expired.</p>
                <button type="button" class="btn btn-outline btn-sm" data-csp-click="refreshCustomerMediaLinks">Refresh Gallery</button>
              </div>
            </article>
          `).join("")}
        </div>
      </section>
    ` : ""}

    ${archives.length ? `
      <section class="customer-media-section" aria-labelledby="customer-media-archives-title">
        <div class="customer-media-section-head">
          <h3 id="customer-media-archives-title">Archives</h3>
          <span>${archives.length}</span>
        </div>
        <div class="customer-media-archive-grid">
          ${archives.map(archive => `
            <article class="customer-media-archive-card">
              <span class="material-symbols-rounded customer-media-archive-card-icon" aria-hidden="true">inventory_2</span>
              <div class="customer-media-archive-copy">
                <strong>${escHtml(archive.name)}</strong>
                <span>${escHtml(formatCustomerMediaFileSize(archive.size))} · ${escHtml(formatCustomerMediaDate(archive.modifiedAt))}</span>
              </div>
              <button
                type="button"
                class="btn btn-outline btn-sm customer-media-download"
                data-csp-click="downloadCustomerMediaItem"
                data-csp-arg-0="${escHtml(archive.id)}"
                data-csp-arg-0-kind="string"
                data-csp-arg-1=""
                data-csp-arg-1-kind="element">
                <span class="material-symbols-rounded">download</span>
                <span>Download</span>
              </button>
            </article>
          `).join("")}
        </div>
      </section>
    ` : ""}
  `;

  content.querySelectorAll(".customer-media-photo-card img").forEach(image => {
    image.addEventListener("error", () => {
      image.closest(".customer-media-photo-card")?.classList.add("has-error");
    }, { once: true });
  });

  content.querySelectorAll(".customer-media-video-card video").forEach(video => {
    video.addEventListener("error", () => {
      const errorBox = video.closest(".customer-media-video-card")
        ?.querySelector(".customer-media-link-error");
      if (errorBox) errorBox.hidden = false;
    });
  });
}

async function openCustomerMediaGallery(bookingId) {
  const content = document.getElementById("customer-media-content");
  const normalizedBookingId = Number(bookingId);
  if (!content || !Number.isSafeInteger(normalizedBookingId)) return;

  customerMediaState.bookingId = normalizedBookingId;
  const customerId = Number(getLoggedInCustomer()?.id || 0);
  const loadVersion = ++customerMediaState.loadVersion;
  content.innerHTML = customerMediaLoadingState("Opening your gallery...");

  try {
    const response = await fetch(
      `/api/customer/media/${encodeURIComponent(normalizedBookingId)}`,
      { credentials: "same-origin" }
    );
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      throw new Error(
        data.message || "This gallery could not be opened."
      );
    }

    if (
      loadVersion !== customerMediaState.loadVersion ||
      customerId !== Number(getLoggedInCustomer()?.id || 0) ||
      customerMediaState.bookingId !== normalizedBookingId ||
      !document.getElementById("customer-media-content")
    ) return;

    customerMediaState.event = data.event || null;
    customerMediaState.photos = Array.isArray(data.photos) ? data.photos : [];
    customerMediaState.videos = Array.isArray(data.videos) ? data.videos : [];
    customerMediaState.archives = Array.isArray(data.archives) ? data.archives : [];
    renderCustomerMediaGallery();
  } catch (error) {
    if (loadVersion !== customerMediaState.loadVersion) return;
    if (!document.getElementById("customer-media-content")) return;
    content.innerHTML = customerMediaErrorState(
      error?.message || "This gallery could not be opened.",
      true
    );
  }
}

function showCustomerMediaEvents() {
  closeCustomerMediaLightbox({ returnFocus: false });
  customerMediaState.loadVersion += 1;
  customerMediaState.bookingId = 0;
  customerMediaState.event = null;
  customerMediaState.photos = [];
  customerMediaState.videos = [];
  customerMediaState.archives = [];
  renderCustomerMediaEvents();
}

async function refreshCustomerMediaLinks() {
  closeCustomerMediaLightbox({ returnFocus: false });
  if (customerMediaState.bookingId) {
    await openCustomerMediaGallery(customerMediaState.bookingId);
  } else {
    await loadCustomerMediaPage();
  }
}

function startCustomerMediaDownload(downloadUrl, name) {
  const anchor = document.createElement("a");
  anchor.href = downloadUrl;
  anchor.download = String(name || "media-file");
  anchor.rel = "noopener noreferrer";
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function downloadCustomerMediaItem(mediaId, button) {
  const bookingId = Number(customerMediaState.bookingId);
  const normalizedMediaId = String(mediaId || "").trim();
  const targetButton = button instanceof HTMLButtonElement
    ? button
    : null;
  const originalMarkup = targetButton?.innerHTML || "";

  if (!bookingId || !normalizedMediaId) return;

  const archive = customerMediaState.archives.find(
    item => item.id === normalizedMediaId
  );
  if (archive) {
    startCustomerMediaDownload(
      `/api/customer/media/${encodeURIComponent(bookingId)}/${encodeURIComponent(normalizedMediaId)}/archive`,
      archive.name
    );
    return;
  }

  if (targetButton) {
    targetButton.disabled = true;
    targetButton.innerHTML = `
      <span class="material-symbols-rounded customer-media-download-spinner">progress_activity</span>
      <span>Preparing...</span>
    `;
  }

  try {
    const response = await fetch(
      `/api/customer/media/${encodeURIComponent(bookingId)}/${encodeURIComponent(normalizedMediaId)}/download`,
      { credentials: "same-origin" }
    );
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      throw new Error(
        data.message || "This download could not be prepared."
      );
    }

    if (!data.downloadUrl) {
      throw new Error("This download could not be prepared.");
    }

    startCustomerMediaDownload(data.downloadUrl, data.name);
  } catch (error) {
    showCustomAlert(
      error?.message || "Please try again in a moment.",
      "Download Unavailable"
    );
  } finally {
    if (targetButton?.isConnected) {
      targetButton.disabled = false;
      targetButton.innerHTML = originalMarkup;
    }
  }
}

async function downloadCurrentCustomerMediaPhoto(button) {
  const photo = customerMediaState.photos[
    customerMediaState.photoIndex
  ];
  if (!photo) return;
  await downloadCustomerMediaItem(photo.id, button);
}

function syncCustomerMediaLightboxPhoto() {
  const photo = customerMediaState.photos[customerMediaState.photoIndex];
  const image = document.getElementById("customer-media-lightbox-image");
  const name = document.getElementById("customer-media-lightbox-name");
  const errorBox = document.getElementById("customer-media-lightbox-error");
  const previous = document.querySelector(".customer-media-lightbox-prev");
  const next = document.querySelector(".customer-media-lightbox-next");
  const download = document.getElementById(
    "customer-media-lightbox-download"
  );

  if (!photo || !image || !name) return;

  if (errorBox) errorBox.hidden = true;
  image.hidden = false;
  image.src = photo.viewUrl;
  image.alt = photo.name;
  const expectedUrl = photo.viewUrl;
  image.addEventListener("error", () => {
    if (image.src !== expectedUrl) return;
    image.hidden = true;
    if (errorBox) errorBox.hidden = false;
  }, { once: true });
  name.textContent = `${photo.name} (${customerMediaState.photoIndex + 1} of ${customerMediaState.photos.length})`;

  const hasMultiple = customerMediaState.photos.length > 1;
  if (previous) previous.hidden = !hasMultiple;
  if (next) next.hidden = !hasMultiple;
  if (download) {
    download.disabled = false;
    download.innerHTML = `
      <span class="material-symbols-rounded">download</span>
      <span>Download</span>
    `;
  }
}

function openCustomerMediaPhoto(index) {
  const normalizedIndex = Number(index);
  const modal = document.getElementById("customer-media-lightbox");
  if (!modal || !customerMediaState.photos[normalizedIndex]) return;

  customerMediaState.photoIndex = normalizedIndex;
  syncCustomerMediaLightboxPhoto();
  activateCustomerDialog(
    modal,
    modal.querySelector(".customer-media-lightbox-close")
  );
}

function closeCustomerMediaLightbox(options) {
  const modal = document.getElementById("customer-media-lightbox");
  if (!modal?.classList.contains("open")) return;
  const image = document.getElementById("customer-media-lightbox-image");
  if (image) {
    image.src = "";
  }
  deactivateCustomerDialog(modal, options);
}

function stepCustomerMediaPhoto(direction) {
  const count = customerMediaState.photos.length;
  if (count < 2) return;
  customerMediaState.photoIndex =
    (customerMediaState.photoIndex + Number(direction) + count) % count;
  syncCustomerMediaLightboxPhoto();
}

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
) {
  window.addEventListener("popstate", () => {
    if (!getLoggedInCustomer()) return;
    const requestedPage = requestedCustomerPageFromLocation();
    const activeButton = document.querySelector(
      "#view-customer .customer-side-link.active"
    );
    const requestedButton = document.getElementById(
      requestedPage === "media"
        ? "cnav-media"
        : "cnav-dashboard"
    );

    if (activeButton !== requestedButton) {
      custNav(requestedPage, { syncLocation: false });
    }
  });
}
