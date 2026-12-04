const { createWriteStream } = require("node:fs");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { getB2Client, getB2BucketName } = require("../../config/b2");
const { validateProcessingOriginal } = require("./video-processing-jobs");
const { videoProcessingError } = require("./video-processing-errors");

async function downloadVideoOriginal(original, filePath, {
  signal, timeoutMs = 1800000, getClient = getB2Client, getBucket = getB2BucketName
} = {}) {
  const asset = validateProcessingOriginal(original, original.project_id);
  const downloadSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]);
  let body;
  try {
    const object = await getClient().send(new GetObjectCommand({
      Bucket: getBucket(), Key: asset.storage_key
    }), { abortSignal: downloadSignal });
    body = object.Body;
    if (
      !body || typeof body.pipe !== "function" || Number(object.ContentLength) !== asset.file_size ||
      String(object.ContentType || "").split(";")[0].trim().toLowerCase() !== asset.mime_type
    ) throw videoProcessingError("B2_DOWNLOAD_FAILED");
    let received = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        if (received > asset.file_size) return done(videoProcessingError("B2_DOWNLOAD_FAILED"));
        done(null, chunk);
      }
    });
    // Bounded streaming/backpressure; video bytes never accumulate in memory.
    await pipeline(body, limiter, createWriteStream(filePath, { flags: "wx", mode: 0o600 }), { signal: downloadSignal });
    if (received !== asset.file_size) throw videoProcessingError("B2_DOWNLOAD_FAILED");
  } catch (error) {
    body?.destroy?.();
    throw videoProcessingError(signal?.aborted ? "WORKER_STOPPED"
      : error?.code === "ENOSPC" ? "TEMP_STORAGE_INSUFFICIENT"
      : ["ENOSPC", "EACCES", "EPERM", "EROFS", "ENOENT", "EEXIST"].includes(error?.code)
        ? "TEMP_FILE_FAILED" : "B2_DOWNLOAD_FAILED");
  }
}

module.exports = { downloadVideoOriginal };
