const { dbQuery } = require("../../database/query");
const {
  VIDEO_PROJECT_EDITABLE_FIELDS,
  validateVideoProjectId,
  validateVideoProjectMetadata
} = require("./video-project-validation");

const VIDEO_PROJECT_COLUMNS = `id, project_name, purpose, booking_id,
  status, created_by, created_at, updated_at`;

const VIDEO_PROJECT_PREVIEW = `(SELECT o.id FROM video_assets o
  WHERE o.project_id = video_projects.id AND o.asset_role = 'original'
  ORDER BY o.created_at DESC, o.id DESC LIMIT 1) AS preview_original_asset_id`;
const VIDEO_PROJECT_ACTIVE_PROCESSING = `EXISTS (SELECT 1 FROM video_processing_jobs j
  WHERE j.project_id = video_projects.id AND j.status IN ('queued', 'processing'))
  AS has_active_processing`;

function videoProjectResponse(row) {
  return {
    id: row.id,
    project_name: row.project_name,
    purpose: row.purpose,
    booking_id: row.booking_id,
    status: row.status,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    has_active_processing: Boolean(Number(row.has_active_processing)),
    preview_original_asset_id: row.preview_original_asset_id == null
      ? null
      : Number(row.preview_original_asset_id)
  };
}

// Video Studio private files use a project-only namespace. Never use customer media paths.
// Original, proxy, and edited files must be separate video_assets with
// distinct storage keys; generated files must never overwrite an original.
function videoProjectStoragePrefix(projectId) {
  return `ai-video-studio/projects/${validateVideoProjectId(projectId)}/`;
}

async function verifyVideoProjectBooking(bookingId, query) {
  if (bookingId === null) return;

  const rows = await query(
    "SELECT id FROM bookings WHERE id = ? LIMIT 1",
    [bookingId]
  );
  if (!rows.length) {
    throw Object.assign(new Error("Booking not found."), {
      statusCode: 400
    });
  }
}

async function getVideoProject(projectId, { query = dbQuery } = {}) {
  const id = validateVideoProjectId(projectId);
  const rows = await query(
    `SELECT ${VIDEO_PROJECT_COLUMNS}, ${VIDEO_PROJECT_PREVIEW}, ${VIDEO_PROJECT_ACTIVE_PROCESSING}
     FROM video_projects WHERE id = ? LIMIT 1`,
    [id]
  );

  if (!rows.length) {
    throw Object.assign(new Error("Video Studio project not found."), {
      statusCode: 404
    });
  }

  return videoProjectResponse(rows[0]);
}

async function listVideoProjects({ query = dbQuery } = {}) {
  const rows = await query(
    `SELECT ${VIDEO_PROJECT_COLUMNS}, ${VIDEO_PROJECT_PREVIEW}, ${VIDEO_PROJECT_ACTIVE_PROCESSING}
     FROM video_projects ORDER BY created_at DESC, id DESC`,
    []
  );
  return rows.map(videoProjectResponse);
}

async function createVideoProject(input, { actorId, query = dbQuery } = {}) {
  const metadata = validateVideoProjectMetadata(input);
  const creatorId = validateVideoProjectId(actorId, "creator ID");
  await verifyVideoProjectBooking(metadata.booking_id, query);

  const result = await query(
    `INSERT INTO video_projects
       (project_name, purpose, booking_id, status, created_by)
     VALUES (?, ?, ?, ?, ?)`,
    [metadata.project_name, metadata.purpose, metadata.booking_id, "draft", creatorId]
  );

  return getVideoProject(result.insertId, { query });
}

async function updateVideoProject(projectId, input, { query = dbQuery } = {}) {
  const id = validateVideoProjectId(projectId);
  const metadata = validateVideoProjectMetadata(input, { partial: true });
  await getVideoProject(id, { query });

  if (Object.hasOwn(metadata, "booking_id")) {
    await verifyVideoProjectBooking(metadata.booking_id, query);
  }

  // Column names come exclusively from the server-owned allowlist. Updating
  // only supplied fields also preserves concurrent changes to other metadata.
  const fields = VIDEO_PROJECT_EDITABLE_FIELDS.filter(
    field => Object.hasOwn(metadata, field)
  );
  await query(
    `UPDATE video_projects
     SET ${fields.map(field => `${field} = ?`).join(", ")}
     WHERE id = ?`,
    [...fields.map(field => metadata[field]), id]
  );

  return getVideoProject(id, { query });
}

module.exports = {
  createVideoProject,
  getVideoProject,
  listVideoProjects,
  updateVideoProject,
  videoProjectResponse,
  videoProjectStoragePrefix
};
