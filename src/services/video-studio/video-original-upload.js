const { randomUUID } = require("crypto");
const {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  ListPartsCommand,
  UploadPartCommand
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { getB2BucketName, getB2Client } = require("../../config/b2");
const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const { logServerError } = require("../../utils/shared/logger");
const { MEDIA_UPLOAD_EXPIRY_SECONDS } = require("../media/direct-media-upload");
const { videoProjectStoragePrefix } = require("./video-projects");
const { validateVideoProjectId } = require("./video-project-validation");
const {
  ORIGINAL_CONFIRMATION_SECONDS,
  ORIGINAL_UUID_PATTERN,
  readVideoOriginalIntent,
  signVideoOriginalIntent,
  validateVideoOriginalMetadata
} = require("./video-original-intents");
const { findVideoOriginalAsset, videoOriginalAssetResponse } = require("./video-original-assets");

function originalKey(intent) {
  return `${videoProjectStoragePrefix(intent.projectId)}originals/${intent.id}.${intent.extension}`;
}

async function headVideoOriginal(client, bucketName, key) {
  try {
    return await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
  } catch (error) {
    if (Number(error?.$metadata?.httpStatusCode) === 404 ||
      ["NotFound", "NoSuchKey"].includes(error?.name)) return null;
    throw error;
  }
}

function verifyVideoOriginalHead(head, intent) {
  if (!head) {
    throw Object.assign(new Error("The uploaded original was not found in B2."), { statusCode: 404 });
  }
  const contentType = String(head.ContentType || "").split(";")[0].trim().toLowerCase();
  const fileSize = Number(head.ContentLength);
  if (
    contentType !== intent.contentType || !Number.isSafeInteger(fileSize) ||
    fileSize !== intent.fileSize || head.Metadata?.["video-studio-intent"] !== intent.id
  ) {
    throw Object.assign(new Error("The uploaded original does not match its authorized type or size."), {
      statusCode: 409
    });
  }
  return { contentType, fileSize };
}

function confirmedAsset(row, intent) {
  if (
    Number(row.project_id) !== intent.projectId || Number(row.created_by) !== intent.actorId ||
    row.asset_role !== "original" || row.source_asset_id !== null ||
    row.mime_type !== intent.contentType || Number(row.file_size) !== intent.fileSize ||
    row.original_name !== intent.fileName || Number(row.version_number) !== 1
  ) {
    throw Object.assign(new Error("This original upload is already registered differently."), { statusCode: 409 });
  }
  return videoOriginalAssetResponse(row);
}

function createVideoOriginalUploadService({
  query = dbQuery,
  runTransaction = withDbTransaction,
  queryTransaction = transactionQuery,
  getClient = getB2Client,
  getBucket = getB2BucketName,
  getSecret = () => process.env.SESSION_SECRET,
  createId = randomUUID,
  presign = getSignedUrl,
  now = Date.now
} = {}) {
  async function requestUpload(projectId, input, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const actor = validateVideoProjectId(actorId, "creator ID");
    const metadata = validateVideoOriginalMetadata(input);
    return runTransaction(async connection => {
      const txQuery = (sql, params) => queryTransaction(connection, sql, params);
      const projects = await txQuery("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) {
        throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      }
      const intentId = createId();
      if (!ORIGINAL_UUID_PATTERN.test(intentId)) throw new Error("Invalid generated original upload ID.");
      const intent = {
        version: 1, id: intentId, projectId: Number(projects[0].id), actorId: actor,
        ...metadata,
        expiresAt: now() + ORIGINAL_CONFIRMATION_SECONDS * 1000
      };
      const bucketName = getBucket();
      const secret = getSecret();
      // Holding the project row prevents deletion from passing storage cleanup
      // while a new multipart upload is being issued.
      signVideoOriginalIntent(intent, bucketName, secret);
      const client = getClient();
      const key = originalKey(intent);
      if (await headVideoOriginal(client, bucketName, key)) {
        throw Object.assign(new Error("Upload destination already exists. Request a new upload."), { statusCode: 409 });
      }
      const started = await client.send(new CreateMultipartUploadCommand({
        Bucket: bucketName, Key: key, ContentType: intent.contentType,
        Metadata: { "video-studio-intent": intent.id }
      }));
      if (typeof started.UploadId !== "string" || !started.UploadId || started.UploadId.length > 1024) {
        throw new Error("B2 did not return an original upload ID.");
      }
      intent.uploadId = started.UploadId;
      try {
      const command = new UploadPartCommand({
        Bucket: bucketName, Key: key, UploadId: intent.uploadId,
        PartNumber: 1, ContentLength: intent.fileSize
      });
      // The SDK otherwise signs an automatic checksum of its empty local body.
      // The actual bytes arrive directly from the browser. Remove only these
      // auto-generated headers on this command, preserving the shared B2 client
      // and the signed content length. B2 verifies the part ETag at completion.
      command.middlewareStack.addRelativeTo(next => async args => {
        for (const header of Object.keys(args.request.headers)) {
          if (header.startsWith("x-amz-checksum-") || header === "x-amz-sdk-checksum-algorithm") {
            delete args.request.headers[header];
          }
        }
        return next(args);
      }, {
        name: "videoOriginalPresignChecksum",
        relation: "after", toMiddleware: "flexibleChecksumsMiddleware"
      });
      const uploadUrl = await presign(client, command, { expiresIn: MEDIA_UPLOAD_EXPIRY_SECONDS });
        return {
        uploadUrl,
        method: "PUT",
        headers: { "Content-Type": intent.contentType },
        confirmationToken: signVideoOriginalIntent(intent, bucketName, secret),
        expiresIn: MEDIA_UPLOAD_EXPIRY_SECONDS,
        confirmationExpiresIn: ORIGINAL_CONFIRMATION_SECONDS
        };
      } catch (error) {
        try {
          await client.send(new AbortMultipartUploadCommand({
            Bucket: bucketName, Key: key, UploadId: intent.uploadId
          }));
        } catch (cleanupError) {
          logServerError("abort unissued Video Studio upload", {
            name: cleanupError?.name, code: cleanupError?.code,
            message: "Pending original upload could not be aborted."
          });
        }
        throw error;
      }
    });
  }

  async function confirmUpload(projectId, input, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const actor = validateVideoProjectId(actorId, "creator ID");
    const bucketName = getBucket();
    const intent = readVideoOriginalIntent(input?.confirmationToken, {
      projectId: id, actorId: actor, bucketName, secret: getSecret(), now: now()
    });
    const key = originalKey(intent);

    // The existing project row serializes retries across processes. B2 upload
    // completion is irreversible, so a retry first checks for a completed object
    // and reuses it after verification if the previous DB transaction failed.
    return runTransaction(async connection => {
      const txQuery = (sql, params) => queryTransaction(connection, sql, params);
      const projects = await txQuery("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) {
        throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      }
      const existing = await findVideoOriginalAsset(key, txQuery);
      if (existing) return { asset: confirmedAsset(existing, intent), alreadyConfirmed: true };

      const client = getClient();
      let head = await headVideoOriginal(client, bucketName, key);
      if (!head) {
        let listed;
        try {
          listed = await client.send(new ListPartsCommand({
            Bucket: bucketName, Key: key, UploadId: intent.uploadId, MaxParts: 2
          }));
        } catch (error) {
          if (error?.name === "NoSuchUpload" || Number(error?.$metadata?.httpStatusCode) === 404) {
            throw Object.assign(new Error("The original upload was not found. Upload the file before confirming."), {
              statusCode: 404
            });
          }
          throw error;
        }
        const part = listed.Parts?.[0];
        if (!part) {
          throw Object.assign(new Error("The original upload has not finished."), { statusCode: 409 });
        }
        if (
          listed.IsTruncated || listed.Parts.length !== 1 || part.PartNumber !== 1 ||
          !Number.isSafeInteger(Number(part.Size)) || Number(part.Size) !== intent.fileSize ||
          typeof part.ETag !== "string" || !part.ETag
        ) {
          throw Object.assign(new Error("The uploaded video part does not match the authorized file size."), {
            statusCode: 409
          });
        }
        await client.send(new CompleteMultipartUploadCommand({
          Bucket: bucketName, Key: key, UploadId: intent.uploadId,
          MultipartUpload: { Parts: [{ PartNumber: 1, ETag: part.ETag }] }
        }));
        head = await headVideoOriginal(client, bucketName, key);
      }
      const verified = verifyVideoOriginalHead(head, intent);
      try {
        await txQuery(
          `INSERT INTO video_assets
           (project_id, asset_role, source_asset_id, storage_key, original_name,
            mime_type, file_size, version_number, created_by)
           VALUES (?, 'original', NULL, ?, ?, ?, ?, 1, ?)`,
          [id, key, intent.fileName, verified.contentType, verified.fileSize, actor]
        );
      } catch (error) {
        if (error?.code !== "ER_DUP_ENTRY") throw error;
        const duplicate = await findVideoOriginalAsset(key, txQuery);
        if (!duplicate) throw error;
        return { asset: confirmedAsset(duplicate, intent), alreadyConfirmed: true };
      }
      const asset = await findVideoOriginalAsset(key, txQuery);
      if (!asset) throw new Error("Original registration could not be read back.");
      return { asset: confirmedAsset(asset, intent), alreadyConfirmed: false };
    });
  }

  return { requestUpload, confirmUpload };
}

module.exports = { createVideoOriginalUploadService };
