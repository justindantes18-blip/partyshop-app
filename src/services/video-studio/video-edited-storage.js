const { randomUUID } = require("node:crypto");
const { createReadStream } = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { HeadObjectCommand, PutObjectCommand, ListObjectVersionsCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const { getB2Client, getB2BucketName } = require("../../config/b2");
const { validateVideoProjectId } = require("./video-project-validation");
const { ORIGINAL_UUID_PATTERN } = require("./video-original-intents");
const { validateEditedMetadata } = require("./video-edited-validation");
const { videoProcessingError } = require("./video-processing-errors");

function validateEditedKey(key, projectId) {
  const id = validateVideoProjectId(projectId);
  const prefix = `ai-video-studio/projects/${id}/edited/`;
  const name = typeof key === "string" && key.startsWith(prefix) ? key.slice(prefix.length) : "";
  if (!name.endsWith(".mp4") || !ORIGINAL_UUID_PATTERN.test(name.slice(0, -4))) throw videoProcessingError("INVALID_EDITED_VIDEO");
  return key;
}

function createVideoEditedStorage({ getClient = getB2Client, getBucket = getB2BucketName, files = fs } = {}) {
  // Only objects allocated by this service instance may be uploaded/removed.
  const attempts = new WeakMap();
  const send = (command, signal, timeoutMs = 30000) => getClient().send(command, {
    abortSignal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)])
  });
  function prepare(original, metadata) {
    if (original?.asset_role !== "original") throw videoProcessingError("INVALID_ORIGINAL_ASSET");
    const project = validateVideoProjectId(original.project_id);
    const source = validateVideoProjectId(original.id, "original asset ID");
    const asset = { ...validateEditedMetadata(metadata), project_id: project, source_asset_id: source, asset_role: "edited",
      storage_key: `ai-video-studio/projects/${project}/edited/${randomUUID()}.mp4`, mime_type: "video/mp4" };
    Object.freeze(asset);
    attempts.set(asset, { started: false, attempted: false, removed: false });
    return asset;
  }
  function validate(asset) {
    validateEditedKey(asset?.storage_key, asset?.project_id);
    validateVideoProjectId(asset.source_asset_id, "original asset ID");
    validateEditedMetadata(asset);
    if (asset.asset_role !== "edited" || asset.mime_type !== "video/mp4") throw videoProcessingError("INVALID_EDITED_VIDEO");
  }
  async function verify(asset, { signal } = {}) {
    validate(asset);
    try {
      const head = await send(new HeadObjectCommand({ Bucket: getBucket(), Key: asset.storage_key }), signal);
      return Number(head.ContentLength) === asset.file_size && String(head.ContentType || "").split(";")[0].trim().toLowerCase() === "video/mp4";
    } catch (error) {
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      if (error?.$metadata?.httpStatusCode === 404 || ["NoSuchKey", "NotFound"].includes(error?.name)) return false;
      throw videoProcessingError("EDITED_VERIFICATION_FAILED");
    }
  }
  async function remove(asset) {
    validate(asset);
    const attempt = attempts.get(asset);
    if (!attempt) throw videoProcessingError("EDITED_UPLOAD_FAILED");
    if (!attempt.attempted || attempt.removed) return;
    try {
      let KeyMarker, VersionIdMarker;
      const seen = new Set();
      do {
        const page = await send(new ListObjectVersionsCommand({ Bucket: getBucket(), Prefix: asset.storage_key, KeyMarker, VersionIdMarker }));
        for (const version of [...(page.Versions || []), ...(page.DeleteMarkers || [])]) {
          if (version.Key === asset.storage_key && version.VersionId) await send(new DeleteObjectCommand({ Bucket: getBucket(), Key: asset.storage_key, VersionId: version.VersionId }));
        }
        if (!page.IsTruncated) break;
        const marker = JSON.stringify([page.NextKeyMarker, page.NextVersionIdMarker]);
        if (!page.NextKeyMarker || seen.has(marker)) throw new Error("Invalid version pagination.");
        seen.add(marker); KeyMarker = page.NextKeyMarker; VersionIdMarker = page.NextVersionIdMarker;
      } while (true);
      attempt.removed = true;
    } catch { throw videoProcessingError("EDITED_UPLOAD_FAILED"); }
  }
  async function upload(asset, filePath, { signal } = {}) {
    validate(asset);
    const attempt = attempts.get(asset);
    if (!attempt || attempt.started || attempt.removed) throw videoProcessingError("EDITED_UPLOAD_FAILED");
    attempt.started = true;
    let body;
    try {
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      if (typeof filePath !== "string" || !path.isAbsolute(filePath) || filePath !== path.resolve(filePath) ||
        path.basename(filePath) !== "highlight.mp4" || path.dirname(path.dirname(filePath)) !== path.resolve(os.tmpdir()) ||
        !/^partyshop-video-highlight-[a-zA-Z0-9_-]+$/.test(path.basename(path.dirname(filePath))) ||
        await files.realpath(path.dirname(filePath)) !== path.join(await files.realpath(os.tmpdir()), path.basename(path.dirname(filePath)))) {
        throw videoProcessingError("INVALID_EDITED_VIDEO");
      }
      const stat = await files.lstat(filePath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== asset.file_size) throw videoProcessingError("INVALID_EDITED_VIDEO");
      body = createReadStream(filePath); body.on("error", () => {});
      attempt.attempted = true; // Includes ambiguous PUT responses requiring cleanup.
      await send(new PutObjectCommand({ Bucket: getBucket(), Key: asset.storage_key, Body: body,
        ContentLength: asset.file_size, ContentType: "video/mp4" }), signal, 1800000);
      if (!await verify(asset, { signal })) throw videoProcessingError("EDITED_VERIFICATION_FAILED");
      if (signal?.aborted) throw videoProcessingError("WORKER_STOPPED");
      return asset;
    } catch (error) {
      body?.destroy();
      await remove(asset);
      const code = signal?.aborted ? "WORKER_STOPPED" : ["INVALID_EDITED_VIDEO", "EDITED_VERIFICATION_FAILED"].includes(error.code) ? error.code : "EDITED_UPLOAD_FAILED";
      throw videoProcessingError(code);
    } finally { body?.destroy(); }
  }
  return { prepare, upload, verify, remove };
}
module.exports = { createVideoEditedStorage, validateEditedKey };
