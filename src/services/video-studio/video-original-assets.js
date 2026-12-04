const { dbQuery } = require("../../database/query");
const { validateVideoProjectId } = require("./video-project-validation");

const ORIGINAL_ASSET_COLUMNS = `id, project_id, asset_role, source_asset_id,
  original_name, mime_type, file_size, duration_seconds, width, height, fps,
  video_codec, audio_codec, version_number, created_by, created_at`;

function videoOriginalAssetResponse(row) {
  return {
    id: row.id,
    project_id: row.project_id,
    asset_role: row.asset_role,
    source_asset_id: row.source_asset_id,
    original_name: row.original_name,
    mime_type: row.mime_type,
    file_size: Number(row.file_size),
    duration_seconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    width: row.width ?? null,
    height: row.height ?? null,
    fps: row.fps == null ? null : Number(row.fps),
    video_codec: row.video_codec ?? null,
    audio_codec: row.audio_codec ?? null,
    version_number: row.version_number,
    created_by: row.created_by,
    created_at: row.created_at
  };
}

async function listVideoOriginalAssets(projectId, { query = dbQuery } = {}) {
  const rows = await query(
    `SELECT ${ORIGINAL_ASSET_COLUMNS} FROM video_assets
     WHERE project_id = ? AND asset_role = 'original'
     ORDER BY created_at DESC, id DESC`,
    [validateVideoProjectId(projectId)]
  );
  return rows.map(videoOriginalAssetResponse);
}

async function findVideoOriginalAsset(key, query) {
  const rows = await query(
    `SELECT ${ORIGINAL_ASSET_COLUMNS} FROM video_assets
     WHERE storage_key = ? LIMIT 1 FOR UPDATE`,
    [key]
  );
  return rows[0] || null;
}

module.exports = {
  findVideoOriginalAsset,
  listVideoOriginalAssets,
  videoOriginalAssetResponse
};
