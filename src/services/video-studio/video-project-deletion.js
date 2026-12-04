const {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectVersionsCommand
} = require("@aws-sdk/client-s3");
const { getB2BucketName, getB2Client } = require("../../config/b2");
const { transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const { logServerError } = require("../../utils/shared/logger");
const { validateVideoProjectId } = require("./video-project-validation");
const { videoProjectResponse, videoProjectStoragePrefix } = require("./video-projects");

function deletionError(code, message, statusCode = 502) {
  return Object.assign(new Error(message), { code, statusCode });
}

function isTransientB2Error(error) {
  const status = Number(error?.$metadata?.httpStatusCode);
  return status >= 500 || ["SlowDown", "Throttling", "RequestTimeout"].includes(error?.name);
}

async function sendWithRetry(client, command) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await client.send(command); }
    catch (error) {
      lastError = error;
      if (!isTransientB2Error(error)) break;
    }
  }
  throw lastError;
}

async function listProjectVersions(client, bucketName, prefix) {
  const entries = [];
  const seen = new Set();
  let keyMarker;
  let versionIdMarker;
  do {
    const page = await sendWithRetry(client, new ListObjectVersionsCommand({
      Bucket: bucketName, Prefix: prefix, MaxKeys: 1000,
      ...(keyMarker ? { KeyMarker: keyMarker } : {}),
      ...(versionIdMarker ? { VersionIdMarker: versionIdMarker } : {})
    }));
    entries.push(...(page.Versions || []), ...(page.DeleteMarkers || []));
    if (!page.IsTruncated) break;
    const nextKey = String(page.NextKeyMarker || "");
    const nextVersion = String(page.NextVersionIdMarker || "");
    const marker = `${nextKey}\u0000${nextVersion}`;
    if (!nextKey || seen.has(marker)) throw deletionError(
      "B2_PROJECT_VERSION_LIST_INCOMPLETE", "Unable to verify private project file deletion. Please try again."
    );
    seen.add(marker);
    keyMarker = nextKey;
    versionIdMarker = nextVersion || undefined;
  } while (keyMarker);
  return entries.filter(entry => String(entry?.Key || "").startsWith(prefix));
}

async function listProjectMultipartUploads(client, bucketName, prefix) {
  const uploads = [];
  const seen = new Set();
  let keyMarker;
  let uploadIdMarker;
  do {
    const page = await sendWithRetry(client, new ListMultipartUploadsCommand({
      Bucket: bucketName, Prefix: prefix, MaxUploads: 1000,
      ...(keyMarker ? { KeyMarker: keyMarker } : {}),
      ...(uploadIdMarker ? { UploadIdMarker: uploadIdMarker } : {})
    }));
    uploads.push(...(page.Uploads || []));
    if (!page.IsTruncated) break;
    const nextKey = String(page.NextKeyMarker || "");
    const nextUpload = String(page.NextUploadIdMarker || "");
    const marker = `${nextKey}\u0000${nextUpload}`;
    if (!nextKey || !nextUpload || seen.has(marker)) throw deletionError(
      "B2_PROJECT_UPLOAD_LIST_INCOMPLETE", "Unable to verify pending private uploads. Please try again."
    );
    seen.add(marker);
    keyMarker = nextKey;
    uploadIdMarker = nextUpload;
  } while (keyMarker);
  return uploads.filter(upload => String(upload?.Key || "").startsWith(prefix));
}

async function permanentlyDeleteVideoProjectStorage(projectId, {
  client = getB2Client(), bucketName = getB2BucketName()
} = {}) {
  const prefix = videoProjectStoragePrefix(projectId);
  if (!/^ai-video-studio\/projects\/[1-9]\d*\/$/.test(prefix)) {
    throw deletionError("B2_PROJECT_PREFIX_INVALID", "Private project storage could not be validated.");
  }
  try {
    const uploads = await listProjectMultipartUploads(client, bucketName, prefix);
    for (const upload of uploads) {
      if (!upload.UploadId || !String(upload.Key).startsWith(prefix)) {
        throw deletionError("B2_PROJECT_UPLOAD_INVALID", "Unable to verify pending private uploads. Please try again.");
      }
      await sendWithRetry(client, new AbortMultipartUploadCommand({
        Bucket: bucketName, Key: upload.Key, UploadId: upload.UploadId
      }));
    }
    const entries = await listProjectVersions(client, bucketName, prefix);
    for (const entry of entries) {
      if (!entry.VersionId || !String(entry.Key).startsWith(prefix)) {
        throw deletionError("B2_PROJECT_VERSION_INVALID", "Unable to verify private project file deletion. Please try again.");
      }
      await sendWithRetry(client, new DeleteObjectCommand({
        Bucket: bucketName, Key: entry.Key, VersionId: entry.VersionId
      }));
    }
    const [remainingUploads, remainingVersions] = await Promise.all([
      listProjectMultipartUploads(client, bucketName, prefix),
      listProjectVersions(client, bucketName, prefix)
    ]);
    if (remainingUploads.length || remainingVersions.length) throw deletionError(
      "B2_PROJECT_DELETE_VERIFICATION_FAILED", "Unable to verify private project file deletion. Please try again."
    );
    return { prefix, abortedUploads: uploads.length, deletedVersions: entries.length };
  } catch (error) {
    if (String(error?.code || "").startsWith("B2_PROJECT_")) throw error;
    throw deletionError(
      "B2_PROJECT_DELETE_FAILED",
      Number(error?.$metadata?.httpStatusCode) === 403 || error?.name === "AccessDenied"
        ? "Private storage deletion is not permitted by the configured B2 application key."
        : "Private project files could not be permanently removed. Please try again."
    );
  }
}

function createVideoProjectDeletionService({
  runTransaction = withDbTransaction,
  queryTransaction = transactionQuery,
  cleanupStorage = permanentlyDeleteVideoProjectStorage,
  logError = logServerError
} = {}) {
  async function remove(projectId) {
    const id = validateVideoProjectId(projectId);
    let storageRemoved = false;
    try {
      return await runTransaction(async connection => {
        const tx = (sql, params) => queryTransaction(connection, sql, params);
        const rows = await tx(
          `SELECT id, project_name, purpose, booking_id, status, created_by, created_at, updated_at
           FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE`, [id]
        );
        if (!rows.length) throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
        const active = await tx(
          `SELECT id FROM video_processing_jobs
           WHERE project_id = ? AND status IN ('queued', 'processing') LIMIT 1 FOR UPDATE`, [id]
        );
        if (active.length) throw Object.assign(new Error(
          "This project has active video processing. Wait for processing to finish before deleting it."
        ), { statusCode: 409 });
        const storage = await cleanupStorage(id);
        storageRemoved = true;
        await tx("DELETE FROM video_processing_jobs WHERE project_id = ?", [id]);
        await tx("DELETE FROM video_assets WHERE project_id = ?", [id]);
        const deleted = await tx("DELETE FROM video_projects WHERE id = ?", [id]);
        if (Number(deleted?.affectedRows) !== 1) throw new Error("Video project deletion was not persisted.");
        return { project: videoProjectResponse(rows[0]), storage };
      });
    } catch (error) {
      if (storageRemoved) logError("delete Video Studio project after private storage cleanup", {
        name: error?.name, code: error?.code, message: "Database cleanup failed after verified private storage deletion."
      });
      throw error;
    }
  }
  return { remove };
}

module.exports = {
  createVideoProjectDeletionService,
  listProjectMultipartUploads,
  listProjectVersions,
  permanentlyDeleteVideoProjectStorage
};
