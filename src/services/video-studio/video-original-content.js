const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { getB2BucketName, getB2Client } = require("../../config/b2");
const { dbQuery } = require("../../database/query");
const { VIDEO_MAX_BYTES } = require("../media/direct-media-upload");
const { ORIGINAL_UUID_PATTERN } = require("./video-original-intents");
const { getVideoProject, videoProjectStoragePrefix } = require("./video-projects");
const { validateVideoProjectId } = require("./video-project-validation");

function videoRangeError(size) {
  return Object.assign(new Error("The requested video range is invalid."), {
    statusCode: 416,
    code: "VIDEO_RANGE_INVALID",
    contentRange: `bytes */${size}`
  });
}

function parseVideoRange(rangeHeader, size) {
  if (rangeHeader === undefined || rangeHeader === null || rangeHeader === "") return null;
  const value = String(rangeHeader).trim();
  const match = value.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) throw videoRangeError(size);

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) throw videoRangeError(size);
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
      throw videoRangeError(size);
    }
    end = Math.min(end, size - 1);
  }
  return { start, end, length: end - start + 1, header: `bytes=${start}-${end}` };
}

function validateOriginalContentAsset(row, projectId) {
  const id = Number(projectId);
  const size = Number(row?.file_size);
  const prefix = `${videoProjectStoragePrefix(id)}originals/`;
  const key = typeof row?.storage_key === "string" ? row.storage_key : "";
  const storedName = key.startsWith(prefix) ? key.slice(prefix.length) : "";
  const match = storedName.match(/^(.+)\.(mp4|mov)$/);
  const expectedType = match?.[2] === "mp4" ? "video/mp4" : "video/quicktime";
  if (!row || Number(row.project_id) !== id || row.asset_role !== "original" ||
      !match || !ORIGINAL_UUID_PATTERN.test(match[1]) || row.mime_type !== expectedType ||
      !Number.isSafeInteger(size) || size <= 0 || size > VIDEO_MAX_BYTES) {
    throw Object.assign(new Error("Original video not found."), { statusCode: 404 });
  }
  return { ...row, file_size: size };
}

async function openPrivateVideoObject(asset, rangeHeader, {
  getClient = getB2Client,
  getBucket = getB2BucketName,
  missingMessage = "Private video not found.",
  unavailableMessage = "Private video is temporarily unavailable."
} = {}) {
  const range = parseVideoRange(rangeHeader, asset.file_size);
  let object;
  try {
    object = await getClient().send(new GetObjectCommand({
      Bucket: getBucket(),
      Key: asset.storage_key,
      ...(range ? { Range: range.header } : {})
    }));
  } catch (error) {
    if (["NotFound", "NoSuchKey"].includes(error?.name) || Number(error?.$metadata?.httpStatusCode) === 404) {
      throw Object.assign(new Error(missingMessage), { statusCode: 404 });
    }
    throw error;
  }
  const expectedLength = range?.length ?? asset.file_size;
  const objectType = String(object.ContentType || asset.mime_type).split(";")[0].trim().toLowerCase();
  if (!object.Body || typeof object.Body.pipe !== "function" ||
      Number(object.ContentLength) !== expectedLength || objectType !== asset.mime_type) {
    object.Body?.destroy?.();
    throw Object.assign(new Error(unavailableMessage), { statusCode: 502 });
  }
  return {
    body: object.Body,
    contentType: asset.mime_type,
    contentLength: expectedLength,
    totalSize: asset.file_size,
    range
  };
}

function createVideoOriginalContentService({
  query = dbQuery,
  getClient = getB2Client,
  getBucket = getB2BucketName
} = {}) {
  async function open(projectId, assetId, rangeHeader) {
    const project = validateVideoProjectId(projectId);
    const originalId = validateVideoProjectId(assetId, "original asset ID");
    await getVideoProject(project, { query });
    const rows = await query(
      `SELECT id, project_id, asset_role, storage_key, mime_type, file_size
       FROM video_assets
       WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1`,
      [originalId, project]
    );
    const asset = validateOriginalContentAsset(rows[0], project);
    return openPrivateVideoObject(asset, rangeHeader, {
      getClient, getBucket,
      missingMessage: "Original video not found.",
      unavailableMessage: "Original video is temporarily unavailable."
    });
  }

  return { open };
}

module.exports = {
  createVideoOriginalContentService,
  openPrivateVideoObject,
  parseVideoRange,
  validateOriginalContentAsset
};
