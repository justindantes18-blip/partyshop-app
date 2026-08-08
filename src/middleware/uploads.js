const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");

const {
  UPLOADS_DIR,
  UPLOAD_STAGING_DIR
} = require("../config/paths");

const {
  DEBUG
} = require("../utils/shared/logger");

const uploadsDir = UPLOADS_DIR;
const uploadStagingDir = UPLOAD_STAGING_DIR;

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, {
    recursive: true
  });
}

if (!fs.existsSync(uploadStagingDir)) {
  fs.mkdirSync(uploadStagingDir, {
    recursive: true
  });
}

const storage = multer.diskStorage({
  destination: (req, file, callback) => {
    callback(null, uploadStagingDir);
  },

  filename: (req, file, callback) => {
    const randomFilename =
      crypto.randomBytes(16).toString("hex");

    callback(
      null,
      `${randomFilename}.upload`
    );
  }
});

const SUPPORTED_IMAGE_TYPES = new Map([
  [
    "image/jpeg",
    {
      mime: "image/jpeg",
      extension: ".jpg"
    }
  ],
  [
    "image/png",
    {
      mime: "image/png",
      extension: ".png"
    }
  ],
  [
    "image/webp",
    {
      mime: "image/webp",
      extension: ".webp"
    }
  ],
  [
    "image/gif",
    {
      mime: "image/gif",
      extension: ".gif"
    }
  ]
]);

const CLAIMED_IMAGE_MIME_TYPES = new Set([
  ...SUPPORTED_IMAGE_TYPES.keys(),
  "image/jpg"
]);

const UPLOAD_ERROR_CODES = Object.freeze({
  UNSUPPORTED_MIME:
    "UNSUPPORTED_IMAGE_MIME",

  INVALID_SIGNATURE:
    "INVALID_IMAGE_SIGNATURE",

  INTERNAL_PROCESSING:
    "UPLOAD_PROCESSING_FAILED"
});

function normalizeClaimedImageMime(value) {
  const mime = String(value || "")
    .trim()
    .toLowerCase();

  return mime === "image/jpg"
    ? "image/jpeg"
    : mime;
}

function createUploadProcessingError(code) {
  const error = new Error(code);

  error.name = "UploadProcessingError";
  error.code = code;

  return error;
}

function filterClaimedImageMime(
  req,
  file,
  callback
) {
  const claimedMime = String(
    file.mimetype || ""
  )
    .trim()
    .toLowerCase();

  if (
    !CLAIMED_IMAGE_MIME_TYPES.has(
      claimedMime
    )
  ) {
    return callback(
      createUploadProcessingError(
        UPLOAD_ERROR_CODES.UNSUPPORTED_MIME
      )
    );
  }

  file.mimetype =
    normalizeClaimedImageMime(claimedMime);

  callback(null, true);
}

const upload = multer({
  storage,

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 60,
    fields: 250,
    parts: 320,
    fieldSize: 1024 * 1024
  },

  fileFilter: filterClaimedImageMime
});

function normalizeUploadOriginalName(value) {
  const withoutNullBytes = String(
    value || ""
  ).replace(/\0/g, "");

  const basename = path.basename(
    withoutNullBytes.replace(
      /[\\/]+/g,
      path.sep
    )
  );

  const normalized = basename
    .replace(
      /[\u0000-\u001f\u007f-\u009f]/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  return normalized || "image";
}

function detectSupportedImageType(header) {
  if (
    header.length >= 3 &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff
  ) {
    return SUPPORTED_IMAGE_TYPES.get(
      "image/jpeg"
    );
  }

  const pngSignature = Buffer.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a
  ]);

  if (
    header.length >=
      pngSignature.length &&
    header
      .subarray(
        0,
        pngSignature.length
      )
      .equals(pngSignature)
  ) {
    return SUPPORTED_IMAGE_TYPES.get(
      "image/png"
    );
  }

  if (header.length >= 6) {
    const gifSignature = header
      .subarray(0, 6)
      .toString("ascii");

    if (
      gifSignature === "GIF87a" ||
      gifSignature === "GIF89a"
    ) {
      return SUPPORTED_IMAGE_TYPES.get(
        "image/gif"
      );
    }
  }

  if (
    header.length >= 12 &&
    header
      .subarray(0, 4)
      .toString("ascii") === "RIFF" &&
    header
      .subarray(8, 12)
      .toString("ascii") === "WEBP"
  ) {
    return SUPPORTED_IMAGE_TYPES.get(
      "image/webp"
    );
  }

  return null;
}

async function readUploadImageType(file) {
  let handle;

  try {
    handle = await fs.promises.open(
      file.path,
      "r"
    );

    const header = Buffer.alloc(12);

    const {
      bytesRead
    } = await handle.read(
      header,
      0,
      header.length,
      0
    );

    return detectSupportedImageType(
      header.subarray(0, bytesRead)
    );
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

function collectRequestUploadFiles(req) {
  const files = [];

  if (
    req.file &&
    typeof req.file === "object"
  ) {
    files.push(req.file);
  }

  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (
    req.files &&
    typeof req.files === "object"
  ) {
    Object.values(req.files).forEach(
      (value) => {
        if (Array.isArray(value)) {
          files.push(...value);
        }
      }
    );
  }

  return [
    ...new Set(files.filter(Boolean))
  ];
}

function isPathInsideUploadDirectory(
  filePath,
  directory
) {
  const resolvedDirectory =
    path.resolve(directory);

  const resolvedFile = path.resolve(
    String(filePath || "")
  );

  const relativePath = path.relative(
    resolvedDirectory,
    resolvedFile
  );

  return (
    Boolean(relativePath) &&
    relativePath !== ".." &&
    !relativePath.startsWith(
      `..${path.sep}`
    ) &&
    !path.isAbsolute(relativePath)
  );
}

async function safelyDeletePhysicalUploadPath(
  filePath
) {
  const isInsideStaging =
    isPathInsideUploadDirectory(
      filePath,
      uploadStagingDir
    );

  const isInsideUploads =
    isPathInsideUploadDirectory(
      filePath,
      uploadsDir
    );

  if (
    !isInsideStaging &&
    !isInsideUploads
  ) {
    return;
  }

  try {
    await fs.promises.unlink(
      path.resolve(filePath)
    );
  } catch (error) {
    if (
      error?.code !== "ENOENT" &&
      DEBUG
    ) {
      console.error(
        "Upload cleanup failed:",
        {
          name: String(
            error?.name || "Error"
          ),

          code: String(
            error?.code || "UNKNOWN"
          )
        }
      );
    }
  }
}

async function cleanupRequestUploadFiles(req) {
  const paths = [
    ...new Set(
      collectRequestUploadFiles(req)
        .map((file) => file?.path)
        .filter(Boolean)
    )
  ];

  await Promise.all(
    paths.map(
      safelyDeletePhysicalUploadPath
    )
  );
}

async function createFinalUploadPath(
  extension
) {
  for (
    let attempt = 0;
    attempt < 5;
    attempt += 1
  ) {
    const filename =
      `${crypto
        .randomBytes(16)
        .toString("hex")}${extension}`;

    const finalPath = path.join(
      uploadsDir,
      filename
    );

    try {
      await fs.promises.access(
        finalPath,
        fs.constants.F_OK
      );
    } catch (error) {
      if (error?.code === "ENOENT") {
        return {
          filename,
          finalPath
        };
      }

      throw error;
    }
  }

  throw createUploadProcessingError(
    UPLOAD_ERROR_CODES.INTERNAL_PROCESSING
  );
}

async function validateAndFinalizeRequestUploads(
  req
) {
  const files =
    collectRequestUploadFiles(req);

  const validatedFiles = [];

  for (const file of files) {
    const detectedType =
      await readUploadImageType(file);

    const claimedMime =
      normalizeClaimedImageMime(
        file.mimetype
      );

    if (
      !detectedType ||
      detectedType.mime !== claimedMime
    ) {
      throw createUploadProcessingError(
        UPLOAD_ERROR_CODES.INVALID_SIGNATURE
      );
    }

    validatedFiles.push({
      file,
      detectedType
    });
  }

  for (
    const {
      file,
      detectedType
    } of validatedFiles
  ) {
    const {
      filename,
      finalPath
    } = await createFinalUploadPath(
      detectedType.extension
    );

    await fs.promises.rename(
      file.path,
      finalPath
    );

    file.originalname =
      normalizeUploadOriginalName(
        file.originalname
      );

    file.filename = filename;
    file.path = finalPath;
    file.destination = uploadsDir;
    file.mimetype = detectedType.mime;
  }
}

function safeUploadErrorResponse(
  req,
  res,
  error
) {
  let status = 500;

  let message =
    "Unable to process the uploaded image.";

  if (error instanceof multer.MulterError) {
    if (
      error.code === "LIMIT_FILE_SIZE"
    ) {
      status = 413;

      message =
        "The selected image is too large. Choose an image up to 5 MB.";
    } else if (
      [
        "LIMIT_UNEXPECTED_FILE",
        "LIMIT_FILE_COUNT",
        "LIMIT_FIELD_COUNT",
        "LIMIT_PART_COUNT",
        "LIMIT_FIELD_KEY",
        "LIMIT_FIELD_VALUE"
      ].includes(error.code)
    ) {
      status = 400;

      message =
        "The selected upload field or file count is not supported.";
    }
  } else if (
    error?.code ===
    UPLOAD_ERROR_CODES.UNSUPPORTED_MIME
  ) {
    status = 400;

    message =
      "Only JPEG, PNG, WebP, or GIF image files are allowed.";
  } else if (
    error?.code ===
    UPLOAD_ERROR_CODES.INVALID_SIGNATURE
  ) {
    status = 400;

    message =
      "The selected file is not a valid supported image.";
  }

  if (DEBUG) {
    console.error(
      "Upload processing failed:",
      {
        name: String(
          error?.name || "Error"
        ).slice(0, 80),

        code: String(
          error?.code || "UNKNOWN"
        ).slice(0, 80),

        method: req.method,

        route:
          typeof req.route?.path ===
          "string"
            ? req.route.path
            : "upload-route"
      }
    );
  }

  return res.status(status).json({
    message
  });
}

function attachUploadFailureCleanup(
  req,
  res
) {
  let cleanupStarted = false;
  let responseFinished = false;

  const cleanupOnce = () => {
    if (cleanupStarted) {
      return;
    }

    cleanupStarted = true;

    cleanupRequestUploadFiles(req).catch(
      (error) => {
        if (DEBUG) {
          console.error(
            "Upload response cleanup failed:",
            {
              name: String(
                error?.name || "Error"
              ).slice(0, 80),

              code: String(
                error?.code || "UNKNOWN"
              ).slice(0, 80)
            }
          );
        }
      }
    );
  };

  res.once("finish", () => {
    responseFinished = true;

    if (res.statusCode >= 400) {
      cleanupOnce();
    }
  });

  res.once("close", () => {
    if (!responseFinished) {
      cleanupOnce();
    }
  });
}

function createSecureImageUploadMiddleware(
  multerMiddleware
) {
  return function secureImageUploadMiddleware(
    req,
    res,
    next
  ) {
    multerMiddleware(
      req,
      res,
      async (error) => {
        if (error) {
          await cleanupRequestUploadFiles(
            req
          );

          return safeUploadErrorResponse(
            req,
            res,
            error
          );
        }

        try {
          await validateAndFinalizeRequestUploads(
            req
          );

          attachUploadFailureCleanup(
            req,
            res
          );

          next();
        } catch (processingError) {
          await cleanupRequestUploadFiles(
            req
          );

          return safeUploadErrorResponse(
            req,
            res,
            processingError
          );
        }
      }
    );
  };
}

function secureSingleImageUpload(
  fieldName
) {
  return createSecureImageUploadMiddleware(
    upload.single(fieldName)
  );
}

function secureImageUploadFields(fields) {
  return createSecureImageUploadMiddleware(
    upload.fields(fields)
  );
}

function safeDeleteUploadFile(filePath) {
  const cleanPath = String(
    filePath || ""
  ).trim();

  if (
    !cleanPath ||
    !cleanPath.startsWith("/uploads/")
  ) {
    return;
  }

  const filename =
    path.basename(cleanPath);

  const absolutePath = path.resolve(
    uploadsDir,
    filename
  );

  if (
    !absolutePath.startsWith(
      path.resolve(uploadsDir)
    )
  ) {
    return;
  }

  fs.unlink(absolutePath, (error) => {
    if (
      error &&
      error.code !== "ENOENT"
    ) {
      console.error(
        "Upload cleanup failed:",
        {
          name: String(
            error?.name || "Error"
          ),

          code: String(
            error?.code || "UNKNOWN"
          )
        }
      );
    }
  });
}

function serviceRequestUploadPaths(req) {
  return [
    ...(req.files?.image || []).map(
      (file) =>
        `/uploads/${file.filename}`
    ),

    ...(
      req.files?.dish_images || []
    ).map(
      (file) =>
        `/uploads/${file.filename}`
    )
  ];
}

function packageRequestUploadPaths(req) {
  return [
    ...(req.files?.image || []).map(
      (file) =>
        `/uploads/${file.filename}`
    ),

    ...(req.files?.images || []).map(
      (file) =>
        `/uploads/${file.filename}`
    )
  ];
}

function bookingRequestUploadPaths(req) {
  return (
    req.files?.host_reference_images ||
    []
  ).map(
    (file) =>
      `/uploads/${file.filename}`
  );
}

const secureBookingUpload =
  secureImageUploadFields([
    {
      name: "host_reference_images",
      maxCount: 10
    }
  ]);

const secureAiConfigurationUpload =
  secureImageUploadFields([
    {
      name: "configuration_references",
      maxCount: 20
    }
  ]);

function handleBookingUpload(
  req,
  res,
  next
) {
  return secureBookingUpload(
    req,
    res,
    next
  );
}

module.exports = {
  secureSingleImageUpload,
  secureImageUploadFields,
  safeDeleteUploadFile,
  serviceRequestUploadPaths,
  packageRequestUploadPaths,
  bookingRequestUploadPaths,
  handleBookingUpload,
  secureAiConfigurationUpload
};
