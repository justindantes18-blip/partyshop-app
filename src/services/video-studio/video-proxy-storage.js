const { randomUUID } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { HeadObjectCommand, PutObjectCommand, DeleteObjectCommand, ListObjectVersionsCommand } = require("@aws-sdk/client-s3");
const { dbQuery } = require("../../database/query");
const { getB2Client, getB2BucketName } = require("../../config/b2");
const { videoProjectStoragePrefix } = require("./video-projects");
const { ORIGINAL_UUID_PATTERN } = require("./video-original-intents");
const { validateProxyMetadata } = require("./video-proxy");
const { videoProcessingError } = require("./video-processing-errors");

const PROXY_COLUMNS = `id, project_id, source_asset_id, asset_role, storage_key, mime_type,
  file_size, duration_seconds, width, height, fps, video_codec, audio_codec, version_number`;

function validateProxyKey(key, projectId) {
  const prefix = `${videoProjectStoragePrefix(projectId)}proxies/`;
  const name = typeof key === "string" && key.startsWith(prefix) ? key.slice(prefix.length) : "";
  if (!name.endsWith(".mp4") || !ORIGINAL_UUID_PATTERN.test(name.slice(0, -4))) {
    throw videoProcessingError("INVALID_PROXY");
  }
  return key;
}

function createVideoProxyStorage({ query = dbQuery, getClient = getB2Client, getBucket = getB2BucketName } = {}) {
  const send = (command, signal, timeoutMs = 30000) => getClient().send(command, {
    abortSignal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)])
  });
  async function verify(proxy, { signal } = {}) {
    validateProxyKey(proxy.storage_key, proxy.project_id);
    try {
      const head = await send(new HeadObjectCommand({ Bucket: getBucket(), Key: proxy.storage_key }), signal);
      return Number(head.ContentLength) === Number(proxy.file_size) &&
        String(head.ContentType || "").split(";")[0].trim().toLowerCase() === "video/mp4";
    } catch (error) {
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      if (error?.$metadata?.httpStatusCode === 404 || ["NotFound", "NoSuchKey"].includes(error?.name)) return false;
      throw videoProcessingError("PROXY_VERIFICATION_FAILED");
    }
  }
  async function findValid(original, { query: lookup = query, signal } = {}) {
    const rows = await lookup(`SELECT ${PROXY_COLUMNS} FROM video_assets
      WHERE project_id = ? AND source_asset_id = ? AND asset_role = 'proxy'
      ORDER BY version_number DESC, id DESC`, [original.project_id, original.id]);
    for (const row of rows) {
      try {
        if (row.asset_role !== "proxy" || Number(row.project_id) !== Number(original.project_id) ||
          Number(row.source_asset_id) !== Number(original.id) || row.mime_type !== "video/mp4" ||
          !Number.isSafeInteger(Number(row.file_size)) || Number(row.file_size) <= 0 || Number(row.file_size) > 5 * 1024 ** 3) continue;
        validateProxyKey(row.storage_key, original.project_id);
        validateProxyMetadata(row, original);
      } catch { continue; }
      if (await verify(row, { signal })) return row;
    }
    return null;
  }
  // UUID keys belong exclusively to this attempt. Delete exact versions, never
  // a prefix or an original. Listing also covers a lost successful PUT response.
  async function remove(proxy) {
    validateProxyKey(proxy.storage_key, proxy.project_id);
    let KeyMarker;
    let VersionIdMarker;
    do {
      const page = await send(new ListObjectVersionsCommand({
        Bucket: getBucket(), Prefix: proxy.storage_key, KeyMarker, VersionIdMarker
      }));
      for (const version of [...(page.Versions || []), ...(page.DeleteMarkers || [])]) {
        if (version.Key === proxy.storage_key && version.VersionId) {
          await send(new DeleteObjectCommand({ Bucket: getBucket(), Key: proxy.storage_key, VersionId: version.VersionId }));
        }
      }
      if (!page.IsTruncated) break;
      if (!page.NextKeyMarker || (page.NextKeyMarker === KeyMarker && page.NextVersionIdMarker === VersionIdMarker)) {
        throw videoProcessingError("PROXY_UPLOAD_FAILED");
      }
      KeyMarker = page.NextKeyMarker;
      VersionIdMarker = page.NextVersionIdMarker;
    } while (true);
  }
  function prepare(original, metadata) {
    return { ...metadata, project_id: original.project_id, source_asset_id: original.id,
      storage_key: `${videoProjectStoragePrefix(original.project_id)}proxies/${randomUUID()}.mp4`, mime_type: "video/mp4" };
  }
  async function upload(proxy, filePath, { signal } = {}) {
    validateProxyKey(proxy.storage_key, proxy.project_id);
    const body = createReadStream(filePath);
    body.on("error", () => {});
    try {
      await send(new PutObjectCommand({ Bucket: getBucket(), Key: proxy.storage_key,
        Body: body, ContentLength: proxy.file_size, ContentType: "video/mp4" }), signal, 1800000);
    } catch { throw videoProcessingError(signal?.aborted ? "WORKER_STOPPED" : "PROXY_UPLOAD_FAILED"); }
    finally { body.destroy(); }
  }
  return { findValid, verify, prepare, upload, remove };
}

module.exports = { createVideoProxyStorage, validateProxyKey };
