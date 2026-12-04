const {
  createHash
} = require("crypto");

const {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand
} = require("@aws-sdk/client-s3");

const {
  getSignedUrl
} = require("@aws-sdk/s3-request-presigner");

const {
  getB2BucketName,
  getB2Client
} = require("../../config/b2");

const CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS = 10 * 60;
const CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS = 5 * 60;
const CUSTOMER_MEDIA_PAGE_SIZE = 1000;
const SAFE_CUSTOMER_MEDIA_ID_PATTERN = /^[a-zA-Z0-9_-]{24}$/;

const MEDIA_EXTENSIONS = Object.freeze({
  photos: new Set(["jpg", "jpeg", "png", "webp"]),
  videos: new Set(["mp4", "mov"]),
  archives: new Set(["zip"])
});

const MEDIA_CONTENT_TYPES = Object.freeze({
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  zip: "application/zip"
});

const STORED_MEDIA_NAME_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})-(.+)$/i;

function normalizePositiveId(value, label) {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw Object.assign(
      new Error(`A valid ${label} is required.`),
      {
        statusCode: 400,
        code: "CUSTOMER_MEDIA_ID_INVALID"
      }
    );
  }

  return id;
}

function customerMediaPrefix(
  customerId,
  bookingId = null
) {
  const normalizedCustomerId =
    normalizePositiveId(customerId, "customer ID");

  if (bookingId === null || bookingId === undefined) {
    return `customers/${normalizedCustomerId}/events/`;
  }

  const normalizedBookingId =
    normalizePositiveId(bookingId, "Booking ID");

  return `customers/${normalizedCustomerId}/events/${normalizedBookingId}/`;
}

function safeCustomerMediaId(key) {
  return createHash("sha256")
    .update(String(key || ""), "utf8")
    .digest("base64url")
    .slice(0, 24);
}

function normalizeCustomerMediaId(value) {
  const mediaId = String(value || "").trim();

  if (!SAFE_CUSTOMER_MEDIA_ID_PATTERN.test(mediaId)) {
    throw Object.assign(
      new Error("Media file not found."),
      {
        statusCode: 404,
        code: "CUSTOMER_MEDIA_NOT_FOUND"
      }
    );
  }

  return mediaId;
}

function customerMediaContentDisposition(
  name,
  disposition = "inline"
) {
  const safeDisposition = disposition === "attachment"
    ? "attachment"
    : "inline";
  const safeName = String(name || "media-file")
    .replace(/[^a-zA-Z0-9_.-]/g, "-")
    .replace(/^-+|-+$/g, "") || "media-file";

  return `${safeDisposition}; filename="${safeName}"`;
}

function parseCustomerMediaObject(
  object = {},
  {
    customerId,
    bookingId = null
  } = {}
) {
  const normalizedCustomerId =
    normalizePositiveId(customerId, "customer ID");

  const expectedBookingId = bookingId === null || bookingId === undefined
    ? null
    : normalizePositiveId(bookingId, "Booking ID");

  const key = String(object.Key || "");
  const keyPattern = new RegExp(
    `^customers/${normalizedCustomerId}/events/(\\d+)/(photos|videos|archives)/([^/]+)$`,
    "i"
  );
  const match = key.match(keyPattern);

  if (!match) return null;

  const parsedBookingId = Number(match[1]);
  const folder = String(match[2]).toLowerCase();
  const storedName = String(match[3]);
  const extensionIndex = storedName.lastIndexOf(".");
  const extension = extensionIndex > 0
    ? storedName.slice(extensionIndex + 1).toLowerCase()
    : "";
  const storedNameMatch = storedName.match(
    STORED_MEDIA_NAME_PATTERN
  );
  const displayName = storedNameMatch?.[2] || "";

  if (
    !Number.isSafeInteger(parsedBookingId) ||
    parsedBookingId <= 0 ||
    (
      expectedBookingId !== null &&
      parsedBookingId !== expectedBookingId
    ) ||
    !MEDIA_EXTENSIONS[folder]?.has(extension) ||
    !storedNameMatch ||
    !/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/i.test(displayName) ||
    Number(object.Size || 0) <= 0
  ) {
    return null;
  }

  const modifiedDate = object.LastModified instanceof Date
    ? object.LastModified
    : new Date(object.LastModified || 0);
  const modifiedAt = Number.isNaN(modifiedDate.getTime())
    ? new Date(0).toISOString()
    : modifiedDate.toISOString();

  return {
    id: safeCustomerMediaId(key),
    bookingId: parsedBookingId,
    name: displayName,
    type: folder === "photos" ? "photo" : folder === "videos" ? "video" : "archive",
    contentType: MEDIA_CONTENT_TYPES[extension],
    size: Number(object.Size || 0),
    modifiedAt,
    key
  };
}

function parseCustomerMediaKey(
  key,
  {
    customerId,
    bookingId
  } = {}
) {
  return parseCustomerMediaObject(
    {
      Key: String(key || ""),
      Size: 1,
      LastModified: new Date(0)
    },
    { customerId, bookingId }
  );
}

async function listCustomerMediaObjects(
  {
    customerId,
    bookingId = null
  } = {},
  {
    client = getB2Client(),
    bucketName = getB2BucketName()
  } = {}
) {
  const prefix = customerMediaPrefix(
    customerId,
    bookingId
  );
  const media = [];
  const seenTokens = new Set();
  let continuationToken;

  do {
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: prefix,
        MaxKeys: CUSTOMER_MEDIA_PAGE_SIZE,
        ...(continuationToken
          ? { ContinuationToken: continuationToken }
          : {})
      })
    );

    for (const object of response.Contents || []) {
      const parsed = parseCustomerMediaObject(
        object,
        { customerId, bookingId }
      );

      if (parsed) media.push(parsed);
    }

    const nextToken = response.IsTruncated
      ? String(response.NextContinuationToken || "")
      : "";

    if (!nextToken || seenTokens.has(nextToken)) {
      continuationToken = undefined;
    } else {
      seenTokens.add(nextToken);
      continuationToken = nextToken;
    }
  } while (continuationToken);

  return media.sort((left, right) =>
    String(right.modifiedAt).localeCompare(
      String(left.modifiedAt)
    )
  );
}

async function signCustomerMediaObject(
  media,
  options = {}
) {
  if (media?.type === "archive") {
    return {
      id: media.id,
      name: media.name,
      type: "archive",
      size: media.size,
      modifiedAt: media.modifiedAt
    };
  }
  const {
    client = getB2Client(),
    bucketName = getB2BucketName(),
    presign = getSignedUrl,
    expiresIn = CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS
  } = options;
  const safeExpiry = Math.min(
    15 * 60,
    Math.max(5 * 60, Number(expiresIn) || 0)
  );
  const viewUrl = await presign(
    client,
    new GetObjectCommand({
      Bucket: bucketName,
      Key: media.key,
      ResponseContentType: media.contentType,
      ResponseContentDisposition:
        customerMediaContentDisposition(media.name)
    }),
    { expiresIn: safeExpiry }
  );

  return {
    id: media.id,
    name: media.name,
    type: media.type,
    size: media.size,
    modifiedAt: media.modifiedAt,
    viewUrl
  };
}

async function findCustomerMediaObject(
  {
    customerId,
    bookingId,
    mediaId
  } = {},
  {
    listMedia = listCustomerMediaObjects,
    ...listOptions
  } = {}
) {
  const normalizedMediaId = normalizeCustomerMediaId(mediaId);
  const media = await listMedia(
    { customerId, bookingId },
    listOptions
  );

  return media.find(item => item.id === normalizedMediaId) || null;
}

async function signCustomerMediaDownload(
  media,
  {
    client = getB2Client(),
    bucketName = getB2BucketName(),
    presign = getSignedUrl,
    expiresIn = CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS
  } = {}
) {
  if (!media?.key || media.type === "archive") {
    throw Object.assign(
      new Error("Media file not found."),
      {
        statusCode: 404,
        code: "CUSTOMER_MEDIA_NOT_FOUND"
      }
    );
  }

  const safeExpiry = Math.min(
    5 * 60,
    Math.max(60, Number(expiresIn) || 0)
  );
  const downloadUrl = await presign(
    client,
    new GetObjectCommand({
      Bucket: bucketName,
      Key: media.key,
      ResponseContentType: media.contentType,
      ResponseContentDisposition:
        customerMediaContentDisposition(
          media.name,
          "attachment"
        )
    }),
    { expiresIn: safeExpiry }
  );

  return {
    id: media.id,
    name: media.name,
    type: media.type,
    downloadUrl,
    expiresIn: safeExpiry
  };
}

async function openCustomerMediaArchive(
  media,
  {
    client = getB2Client(),
    bucketName = getB2BucketName()
  } = {}
) {
  if (!media?.key || media.type !== "archive" || media.contentType !== "application/zip") {
    throw Object.assign(new Error("Archive not found."), {
      statusCode: 404,
      code: "CUSTOMER_MEDIA_NOT_FOUND"
    });
  }
  let object;
  try {
    object = await client.send(new GetObjectCommand({
      Bucket: bucketName,
      Key: media.key
    }));
  } catch (error) {
    if (isMissingB2ObjectError(error)) {
      throw Object.assign(new Error("Archive not found."), {
        statusCode: 404,
        code: "CUSTOMER_MEDIA_NOT_FOUND"
      });
    }
    throw error;
  }
  const size = Number(media.size);
  const contentType = String(object.ContentType || "").split(";")[0].trim().toLowerCase();
  if (!object.Body || typeof object.Body.pipe !== "function" ||
      Number(object.ContentLength) !== size || contentType !== "application/zip") {
    object.Body?.destroy?.();
    throw Object.assign(new Error("Archive is temporarily unavailable."), {
      statusCode: 502,
      code: "CUSTOMER_MEDIA_ARCHIVE_INVALID"
    });
  }
  return {
    body: object.Body,
    name: media.name,
    size
  };
}

function isMissingB2ObjectError(error) {
  return [
    "NoSuchKey",
    "NoSuchVersion",
    "NotFound"
  ].includes(String(error?.name || error?.Code || "")) ||
    Number(error?.$metadata?.httpStatusCode) === 404;
}

function isB2PermanentDeleteCapabilityError(error) {
  const name = String(
    error?.name || error?.Code || error?.code || ""
  ).toLowerCase();
  const statusCode = Number(error?.$metadata?.httpStatusCode);

  return [
    "accessdenied",
    "forbidden",
    "unauthorized",
    "invalidaccesskeyid"
  ].includes(name) || [401, 403].includes(statusCode);
}

function permanentDeleteCapabilityError(error) {
  return Object.assign(
    new Error(
      "Backblaze B2 rejected permanent file-version deletion. The configured application key must include permission to delete files and file versions."
    ),
    {
      statusCode: 502,
      code: "B2_PERMANENT_DELETE_CAPABILITY_REQUIRED",
      safeClientMessage:
        "Backblaze B2 application key does not allow permanent media deletion. Update its file-deletion capability and try again.",
      cause: error
    }
  );
}

async function listObjectVersionsByPrefix(
  prefix,
  {
    client = getB2Client(),
    bucketName = getB2BucketName()
  } = {}
) {
  const versions = [];
  const deleteMarkers = [];
  const seenMarkers = new Set();
  let keyMarker;
  let versionIdMarker;

  do {
    const response = await client.send(
      new ListObjectVersionsCommand({
        Bucket: bucketName,
        Prefix: prefix,
        MaxKeys: CUSTOMER_MEDIA_PAGE_SIZE,
        ...(keyMarker ? { KeyMarker: keyMarker } : {}),
        ...(versionIdMarker
          ? { VersionIdMarker: versionIdMarker }
          : {})
      })
    );

    versions.push(...(response.Versions || []));
    deleteMarkers.push(...(response.DeleteMarkers || []));

    if (!response.IsTruncated) break;

    const nextKeyMarker = String(
      response.NextKeyMarker || ""
    );
    const nextVersionIdMarker = String(
      response.NextVersionIdMarker || ""
    );
    const paginationMarker =
      `${nextKeyMarker}\u0000${nextVersionIdMarker}`;

    if (
      !nextKeyMarker ||
      seenMarkers.has(paginationMarker)
    ) {
      throw Object.assign(
        new Error(
          "Backblaze B2 returned an incomplete object-version listing."
        ),
        { code: "B2_VERSION_LIST_INCOMPLETE" }
      );
    }

    seenMarkers.add(paginationMarker);
    keyMarker = nextKeyMarker;
    versionIdMarker = nextVersionIdMarker || undefined;
  } while (keyMarker);

  return { versions, deleteMarkers };
}

async function listExactCustomerMediaVersions(
  {
    customerId,
    bookingId,
    key
  } = {},
  options = {}
) {
  const trusted = parseCustomerMediaKey(
    key,
    { customerId, bookingId }
  );

  if (!trusted) {
    throw Object.assign(
      new Error("Media file not found."),
      {
        statusCode: 404,
        code: "CUSTOMER_MEDIA_NOT_FOUND"
      }
    );
  }

  const listed = await listObjectVersionsByPrefix(
    trusted.key,
    options
  );
  const exact = entries => entries.filter(entry =>
    String(entry?.Key || "") === trusted.key
  );

  return {
    media: trusted,
    versions: exact(listed.versions),
    deleteMarkers: exact(listed.deleteMarkers)
  };
}

async function listCustomerMediaEventVersions(
  {
    customerId,
    bookingId
  } = {},
  options = {}
) {
  const prefix = customerMediaPrefix(customerId, bookingId);
  const listed = await listObjectVersionsByPrefix(
    prefix,
    options
  );
  const allowed = entry => Boolean(parseCustomerMediaKey(
    entry?.Key,
    { customerId, bookingId }
  ));

  return {
    versions: listed.versions.filter(allowed),
    deleteMarkers: listed.deleteMarkers.filter(allowed)
  };
}

async function permanentlyDeleteCustomerMediaKey(
  {
    customerId,
    bookingId,
    key
  } = {},
  {
    client = getB2Client(),
    bucketName = getB2BucketName()
  } = {}
) {
  const request = { customerId, bookingId, key };
  const options = { client, bucketName };
  const listExact = async () => {
    try {
      return await listExactCustomerMediaVersions(
        request,
        options
      );
    } catch (error) {
      if (isB2PermanentDeleteCapabilityError(error)) {
        throw permanentDeleteCapabilityError(error);
      }
      throw error;
    }
  };
  const existing = await listExact();

  if (
    !existing.versions.length &&
    !existing.deleteMarkers.length
  ) {
    return {
      deleted: false,
      alreadyMissing: true,
      deletedVersions: 0,
      deletedMarkers: 0,
      media: existing.media
    };
  }

  const deleteEntries = async entries => {
    let deleted = 0;

    for (const entry of entries) {
      const versionId = String(entry?.VersionId || "");

      if (!versionId) {
        throw Object.assign(
          new Error(
            "Backblaze B2 returned a media version without a VersionId."
          ),
          { code: "B2_MEDIA_VERSION_ID_MISSING" }
        );
      }

      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: bucketName,
            Key: existing.media.key,
            VersionId: versionId
          })
        );
        deleted += 1;
      } catch (error) {
        if (isMissingB2ObjectError(error)) continue;
        if (isB2PermanentDeleteCapabilityError(error)) {
          throw permanentDeleteCapabilityError(error);
        }
        throw error;
      }
    }

    return deleted;
  };

  const deletedVersions = await deleteEntries(
    existing.versions
  );
  const deletedMarkers = await deleteEntries(
    existing.deleteMarkers
  );
  const remaining = await listExact();

  if (
    remaining.versions.length ||
    remaining.deleteMarkers.length
  ) {
    throw Object.assign(
      new Error(
        "Backblaze B2 permanent deletion verification failed because object versions still remain."
      ),
      {
        statusCode: 502,
        code: "B2_PERMANENT_DELETE_VERIFICATION_FAILED",
        safeClientMessage:
          "Unable to verify permanent media deletion. Please try again."
      }
    );
  }

  return {
    deleted: true,
    alreadyMissing: false,
    deletedVersions,
    deletedMarkers,
    media: existing.media
  };
}

async function deleteCustomerMediaObject(
  {
    customerId,
    bookingId,
    mediaId
  } = {},
  {
    client = getB2Client(),
    bucketName = getB2BucketName(),
    listMedia = listCustomerMediaObjects
  } = {}
) {
  const media = await findCustomerMediaObject(
    { customerId, bookingId, mediaId },
    { listMedia, client, bucketName }
  );

  if (!media) {
    return {
      deleted: false,
      alreadyMissing: true,
      deletedVersions: 0,
      deletedMarkers: 0
    };
  }

  const deleted = await permanentlyDeleteCustomerMediaKey(
    {
      customerId,
      bookingId,
      key: media.key
    },
    { client, bucketName }
  );

  return {
    ...deleted,
    media: {
      id: media.id,
      name: media.name,
      type: media.type
    }
  };
}

async function signCustomerMediaObjects(
  media = [],
  options = {}
) {
  const signed = [];

  for (let index = 0; index < media.length; index += 20) {
    const batch = media.slice(index, index + 20);
    signed.push(...await Promise.all(
      batch.map(item =>
        signCustomerMediaObject(item, options)
      )
    ));
  }

  return signed;
}

module.exports = {
  CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS,
  CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS,
  customerMediaContentDisposition,
  customerMediaPrefix,
  deleteCustomerMediaObject,
  findCustomerMediaObject,
  isB2PermanentDeleteCapabilityError,
  listCustomerMediaEventVersions,
  listCustomerMediaObjects,
  listExactCustomerMediaVersions,
  normalizeCustomerMediaId,
  openCustomerMediaArchive,
  parseCustomerMediaObject,
  parseCustomerMediaKey,
  permanentlyDeleteCustomerMediaKey,
  safeCustomerMediaId,
  signCustomerMediaDownload,
  signCustomerMediaObject,
  signCustomerMediaObjects
};
