const { createHmac, timingSafeEqual } = require("crypto");
const {
  VIDEO_MAX_BYTES,
  sanitizeMediaFileName
} = require("../media/direct-media-upload");

const ORIGINAL_CONFIRMATION_SECONDS = 24 * 60 * 60;
const ORIGINAL_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validateVideoOriginalMetadata(input) {
  if (
    !input || typeof input.fileName !== "string" ||
    !input.fileName.trim() || input.fileName.length > 255 ||
    /[\u0000-\u001f\u007f]/.test(input.fileName)
  ) {
    throw Object.assign(new Error("A valid video filename of at most 255 characters is required."), {
      statusCode: 400
    });
  }
  const contentType = typeof input.contentType === "string"
    ? input.contentType.trim().toLowerCase() : "";
  const extension = contentType === "video/mp4" ? "mp4"
    : contentType === "video/quicktime" ? "mov" : null;
  if (!extension) {
    throw Object.assign(new Error("Only MP4 and QuickTime MOV originals are allowed."), {
      statusCode: 415
    });
  }
  const fileName = sanitizeMediaFileName(input.fileName, new Set([extension]));
  const fileSize = typeof input.fileSize === "number" ? input.fileSize
    : typeof input.fileSize === "string" && /^[0-9]+$/.test(input.fileSize)
      ? Number(input.fileSize) : NaN;
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
    throw Object.assign(new Error("A positive integer video file size is required."), {
      statusCode: 400
    });
  }
  if (fileSize > VIDEO_MAX_BYTES) {
    throw Object.assign(new Error("Videos must not exceed 5 GB."), { statusCode: 413 });
  }
  return { fileName, contentType, fileSize, extension };
}

// This ticket is only a Video Studio confirmation intent, never authentication
// or a B2 credential. Scope its MAC to this purpose and configured bucket.
function originalIntentSignature(payload, bucketName, secret) {
  if (typeof secret !== "string" || !secret) {
    throw new Error("Video Studio confirmation signing is unavailable.");
  }
  return createHmac("sha256", secret)
    .update(`partyshop:video-original:v1\n${bucketName}\n${payload}`)
    .digest();
}

function signVideoOriginalIntent(intent, bucketName, secret) {
  const payload = Buffer.from(JSON.stringify(intent)).toString("base64url");
  return `${payload}.${originalIntentSignature(payload, bucketName, secret).toString("base64url")}`;
}

function readVideoOriginalIntent(token, { projectId, actorId, bucketName, secret, now }) {
  const invalid = () => Object.assign(new Error("Invalid original-video upload confirmation."), {
    statusCode: 400
  });
  if (typeof token !== "string" || token.length > 4096) throw invalid();
  const parts = token.split(".");
  if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw invalid();
  const expected = originalIntentSignature(parts[0], bucketName, secret);
  const actual = Buffer.from(parts[1], "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();

  let intent;
  try { intent = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); }
  catch { throw invalid(); }
  if (
    !intent || intent.version !== 1 || !ORIGINAL_UUID_PATTERN.test(intent.id) ||
    typeof intent.uploadId !== "string" || !intent.uploadId || intent.uploadId.length > 1024 ||
    !Number.isSafeInteger(intent.expiresAt)
  ) throw invalid();
  if (intent.projectId !== projectId || intent.actorId !== actorId) {
    throw Object.assign(new Error("This upload belongs to another account or project."), {
      statusCode: 403
    });
  }
  if (intent.expiresAt <= now) {
    throw Object.assign(new Error("The original-video confirmation has expired."), {
      statusCode: 410
    });
  }
  return { ...intent, ...validateVideoOriginalMetadata(intent) };
}

module.exports = {
  ORIGINAL_CONFIRMATION_SECONDS,
  ORIGINAL_UUID_PATTERN,
  readVideoOriginalIntent,
  signVideoOriginalIntent,
  validateVideoOriginalMetadata
};
