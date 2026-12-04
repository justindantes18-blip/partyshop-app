const {
  randomUUID
} = require("crypto");

const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand
} = require("@aws-sdk/client-s3");

const {
  getSignedUrl
} = require("@aws-sdk/s3-request-presigner");

const {
  getB2BucketName,
  getB2Client
} = require("../../config/b2");

const MEDIA_UPLOAD_EXPIRY_SECONDS = 15 * 60;
const PHOTO_MAX_BYTES = 25 * 1024 * 1024;
const VIDEO_MAX_BYTES = 5 * 1024 * 1024 * 1024;
const ARCHIVE_MAX_BYTES = VIDEO_MAX_BYTES;

const MEDIA_TYPE_RULES = new Map([
  ["image/jpeg", {
    folder: "photos",
    extensions: new Set(["jpg", "jpeg"]),
    maxBytes: PHOTO_MAX_BYTES
  }],
  ["image/png", {
    folder: "photos",
    extensions: new Set(["png"]),
    maxBytes: PHOTO_MAX_BYTES
  }],
  ["image/webp", {
    folder: "photos",
    extensions: new Set(["webp"]),
    maxBytes: PHOTO_MAX_BYTES
  }],
  ["video/mp4", {
    folder: "videos",
    extensions: new Set(["mp4"]),
    maxBytes: VIDEO_MAX_BYTES
  }],
  ["video/quicktime", {
    folder: "videos",
    extensions: new Set(["mov"]),
    maxBytes: VIDEO_MAX_BYTES
  }]
]);

const ZIP_BROWSER_TYPES = new Set([
  "",
  "application/zip",
  "application/x-zip-compressed"
]);
const ZIP_RULE = Object.freeze({
  folder: "archives",
  extensions: new Set(["zip"]),
  maxBytes: ARCHIVE_MAX_BYTES,
  contentType: "application/zip"
});

const pendingMediaUploads = new Map();

function mediaUploadError(
  message,
  statusCode,
  code
) {
  return Object.assign(
    new Error(message),
    { statusCode, code }
  );
}

function normalizeBookingId(value) {
  const bookingId = Number(value);

  if (
    !Number.isSafeInteger(bookingId) ||
    bookingId <= 0
  ) {
    throw mediaUploadError(
      "A valid Booking ID is required.",
      400,
      "MEDIA_BOOKING_ID_INVALID"
    );
  }

  return bookingId;
}

function normalizeCustomerId(value) {
  const customerId = Number(value);

  if (
    !Number.isSafeInteger(customerId) ||
    customerId <= 0
  ) {
    throw mediaUploadError(
      "A valid Customer ID is required.",
      400,
      "MEDIA_CUSTOMER_ID_INVALID"
    );
  }

  return customerId;
}

function sanitizeMediaFileName(
  fileName,
  allowedExtensions
) {
  const submittedName = String(fileName || "")
    .trim()
    .slice(0, 255);

  if (!submittedName) {
    throw mediaUploadError(
      "A file name is required.",
      400,
      "MEDIA_FILE_NAME_REQUIRED"
    );
  }

  const baseName = submittedName
    .replace(/\\/g, "/")
    .split("/")
    .pop();

  const extensionIndex = baseName.lastIndexOf(".");
  const extension = extensionIndex > 0
    ? baseName.slice(extensionIndex + 1).toLowerCase()
    : "";

  if (!allowedExtensions.has(extension)) {
    throw mediaUploadError(
      "The file extension does not match the selected media type.",
      415,
      "MEDIA_FILE_EXTENSION_INVALID"
    );
  }

  const rawStem = baseName.slice(0, extensionIndex);
  const safeStem = rawStem
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 100) || "media";

  return `${safeStem}.${extension}`;
}

function validateMediaUploadRequest({
  customerId,
  bookingId,
  fileName,
  contentType,
  fileSize
} = {}) {
  const normalizedCustomerId =
    normalizeCustomerId(customerId);

  const normalizedBookingId =
    normalizeBookingId(bookingId);

  const normalizedContentType = String(
    contentType || ""
  ).trim().toLowerCase();
  const submittedName = String(fileName || "").trim();
  const extension = submittedName.includes(".")
    ? submittedName.split(".").pop().toLowerCase()
    : "";
  const rule = extension === "zip" && ZIP_BROWSER_TYPES.has(normalizedContentType)
    ? ZIP_RULE
    : MEDIA_TYPE_RULES.get(normalizedContentType);

  if (!rule) {
    throw mediaUploadError(
      "Only JPEG, PNG, WebP, MP4, QuickTime MOV, and ZIP files are allowed.",
      415,
      "MEDIA_CONTENT_TYPE_INVALID"
    );
  }

  const normalizedFileSize = Number(fileSize);

  if (
    !Number.isSafeInteger(normalizedFileSize) ||
    normalizedFileSize <= 0
  ) {
    throw mediaUploadError(
      "A valid file size is required.",
      400,
      "MEDIA_FILE_SIZE_INVALID"
    );
  }

  if (normalizedFileSize > rule.maxBytes) {
    throw mediaUploadError(
      rule.folder === "photos"
        ? "Photos must not exceed 25 MB."
        : `${rule.folder === "archives" ? "ZIP archives" : "Videos"} must not exceed 5 GB.`,
      413,
      "MEDIA_FILE_TOO_LARGE"
    );
  }

  return {
    customerId: normalizedCustomerId,
    bookingId: normalizedBookingId,
    contentType: rule.contentType || normalizedContentType,
    fileSize: normalizedFileSize,
    folder: rule.folder,
    safeFileName: sanitizeMediaFileName(
      fileName,
      rule.extensions
    )
  };
}

function removeExpiredUploadIntents(
  now = Date.now()
) {
  for (const [key, intent] of pendingMediaUploads) {
    if (Number(intent.expiresAt) <= now) {
      pendingMediaUploads.delete(key);
    }
  }
}

async function createPresignedMediaUpload(
  request,
  {
    actorId,
    client = getB2Client(),
    bucketName = getB2BucketName(),
    createId = randomUUID,
    createToken = randomUUID,
    presign = getSignedUrl,
    now = Date.now()
  } = {}
) {
  removeExpiredUploadIntents(now);

  const validated =
    validateMediaUploadRequest(request);

  const normalizedActorId = Number(actorId);
  if (
    !Number.isSafeInteger(normalizedActorId) ||
    normalizedActorId <= 0
  ) {
    throw mediaUploadError(
      "Authenticated staff or owner access is required.",
      403,
      "MEDIA_ACTOR_INVALID"
    );
  }

  const key = [
    "customers",
    validated.customerId,
    "events",
    validated.bookingId,
    validated.folder,
    `${createId()}-${validated.safeFileName}`
  ].join("/");

  const uploadUrl = await presign(
    client,
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: validated.contentType
    }),
    {
      expiresIn: MEDIA_UPLOAD_EXPIRY_SECONDS
    }
  );

  const confirmationToken = createToken();
  pendingMediaUploads.set(confirmationToken, {
    key,
    actorId: normalizedActorId,
    customerId: validated.customerId,
    bookingId: validated.bookingId,
    contentType: validated.contentType,
    fileSize: validated.fileSize,
    expiresAt:
      now + MEDIA_UPLOAD_EXPIRY_SECONDS * 1000
  });

  return {
    uploadUrl,
    confirmationToken,
    contentType: validated.contentType,
    expiresIn: MEDIA_UPLOAD_EXPIRY_SECONDS
  };
}

function validateConfirmationToken(
  customerId,
  bookingId,
  confirmationToken
) {
  const normalizedCustomerId =
    normalizeCustomerId(customerId);

  const normalizedBookingId =
    normalizeBookingId(bookingId);

  const token = String(confirmationToken || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) {
    throw mediaUploadError(
      "The upload confirmation is invalid or has expired.",
      400,
      "MEDIA_UPLOAD_INTENT_UNKNOWN"
    );
  }
  return {
    customerId: normalizedCustomerId,
    bookingId: normalizedBookingId,
    confirmationToken: token
  };
}

async function readB2Prefix(body, maximum = 4) {
  const output = Buffer.alloc(maximum);
  let length = 0;
  if (body && typeof body[Symbol.asyncIterator] === "function") {
    for await (const chunk of body) {
      const bytes = Buffer.from(chunk);
      const count = Math.min(bytes.length, maximum - length);
      bytes.copy(output, length, 0, count);
      length += count;
      if (length >= maximum) break;
    }
  } else if (body instanceof Uint8Array) {
    const count = Math.min(body.length, maximum);
    Buffer.from(body).copy(output, 0, 0, count);
    length = count;
  }
  body?.destroy?.();
  return output.subarray(0, length);
}

function hasSupportedZipSignature(bytes) {
  return bytes?.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

async function confirmMediaUpload(
  request,
  {
    actorId,
    client = getB2Client(),
    bucketName = getB2BucketName(),
    now = Date.now()
  } = {}
) {
  const validated = validateConfirmationToken(
    request?.customerId,
    request?.bookingId,
    request?.confirmationToken
  );

  const intent = pendingMediaUploads.get(
    validated.confirmationToken
  );

  if (!intent) {
    removeExpiredUploadIntents(now);
    throw mediaUploadError(
      "This upload confirmation was not issued by the current server or has expired.",
      400,
      "MEDIA_UPLOAD_INTENT_UNKNOWN"
    );
  }

  if (Number(intent.expiresAt) <= now) {
    pendingMediaUploads.delete(validated.confirmationToken);
    throw mediaUploadError(
      "The upload permission has expired. Request a new upload URL.",
      410,
      "MEDIA_UPLOAD_INTENT_EXPIRED"
    );
  }

  if (
    Number(intent.actorId) !== Number(actorId) ||
    Number(intent.customerId) !== validated.customerId ||
    Number(intent.bookingId) !== validated.bookingId
  ) {
    throw mediaUploadError(
      "This upload cannot be confirmed by this account, customer, or event.",
      403,
      "MEDIA_UPLOAD_INTENT_FORBIDDEN"
    );
  }

  const expectedPrefix = `customers/${validated.customerId}/events/${validated.bookingId}/`;
  const expectedKeyPattern = new RegExp(
    `^customers/${validated.customerId}/events/${validated.bookingId}/(?:photos|videos|archives)/` +
    "[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-" +
    "[a-zA-Z0-9_-]+\\.(?:jpg|jpeg|png|webp|mp4|mov|zip)$",
    "i"
  );
  if (!intent.key.startsWith(expectedPrefix) || !expectedKeyPattern.test(intent.key)) {
    pendingMediaUploads.delete(validated.confirmationToken);
    throw mediaUploadError("The upload confirmation is invalid.", 400, "MEDIA_UPLOAD_KEY_INVALID");
  }

  let objectMetadata;
  try {
    objectMetadata = await client.send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: intent.key
      })
    );
  } catch (error) {
    if (
      Number(error?.$metadata?.httpStatusCode) === 404 ||
      ["NotFound", "NoSuchKey"].includes(error?.name)
    ) {
      const notFoundError = mediaUploadError(
        "The uploaded object was not found in Backblaze B2.",
        404,
        "MEDIA_OBJECT_NOT_FOUND"
      );
      notFoundError.cause = error;
      throw notFoundError;
    }
    throw error;
  }

  const storedContentType = String(
    objectMetadata.ContentType || ""
  ).split(";")[0].trim().toLowerCase();
  const storedSize = Number(
    objectMetadata.ContentLength
  );

  if (
    storedContentType !== intent.contentType ||
    storedSize !== intent.fileSize
  ) {
    throw mediaUploadError(
      "The uploaded object does not match the authorized file type or size.",
      409,
      "MEDIA_OBJECT_MISMATCH"
    );
  }


  if (intent.contentType === "application/zip") {
    let prefixObject;
    try {
      prefixObject = await client.send(new GetObjectCommand({
        Bucket: bucketName,
        Key: intent.key,
        Range: "bytes=0-3"
      }));
      const signature = await readB2Prefix(prefixObject.Body, 4);
      if (!hasSupportedZipSignature(signature)) {
        throw mediaUploadError(
          "The uploaded file is not a supported ZIP archive.",
          415,
          "MEDIA_ZIP_SIGNATURE_INVALID"
        );
      }
    } catch (error) {
      prefixObject?.Body?.destroy?.();
      pendingMediaUploads.delete(validated.confirmationToken);
      try {
        await client.send(new DeleteObjectCommand({
          Bucket: bucketName,
          Key: intent.key,
          ...(objectMetadata.VersionId ? { VersionId: objectMetadata.VersionId } : {})
        }));
      } catch { /* The UUID object remains unregistered and is excluded after a delete marker. */ }
      if (error?.code === "MEDIA_ZIP_SIGNATURE_INVALID") throw error;
      throw mediaUploadError(
        "The ZIP archive could not be verified.",
        422,
        "MEDIA_ZIP_VERIFICATION_FAILED"
      );
    }
  }

  pendingMediaUploads.delete(validated.confirmationToken);

  return {
    contentType: storedContentType,
    size: storedSize
  };
}

module.exports = {
  ARCHIVE_MAX_BYTES,
  MEDIA_UPLOAD_EXPIRY_SECONDS,
  PHOTO_MAX_BYTES,
  VIDEO_MAX_BYTES,
  confirmMediaUpload,
  createPresignedMediaUpload,
  normalizeCustomerId,
  sanitizeMediaFileName,
  hasSupportedZipSignature,
  readB2Prefix,
  validateConfirmationToken,
  validateMediaUploadRequest
};
