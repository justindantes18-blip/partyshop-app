const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const multer = require("multer");

const { requireBackOffice } = require("../../../middleware/auth");
const {
  resolveAiRequestActor
} = require("../../../services/ai/runtime/ai-request-attribution");
const {
  probeVideoFile
} = require("../../../services/video-studio/video-probe");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 180;

const CLAIMED_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "video/mp4"
]);

function routeError(code, message, status = 400) {
  return Object.assign(new Error(message), {
    code,
    status
  });
}

function normalizeClaimedType(value) {
  const type = String(value || "").trim().toLowerCase();
  return type === "image/jpg" ? "image/jpeg" : type;
}

function detectMediaType(header) {
  if (
    header.length >= 3 &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff
  ) {
    return { kind: "image", mimeType: "image/jpeg" };
  }

  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47,
    0x0d, 0x0a, 0x1a, 0x0a
  ]);

  if (
    header.length >= png.length &&
    header.subarray(0, png.length).equals(png)
  ) {
    return { kind: "image", mimeType: "image/png" };
  }

  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString("ascii") === "RIFF" &&
    header.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { kind: "image", mimeType: "image/webp" };
  }

  if (
    header.length >= 12 &&
    header.subarray(4, 8).toString("ascii") === "ftyp"
  ) {
    return { kind: "video", mimeType: "video/mp4" };
  }

  return null;
}

async function validateMediaFile(
  file,
  { probe = probeVideoFile } = {}
) {
  if (!file?.path) {
    throw routeError(
      "MEDIA_CAPTION_FILE_REQUIRED",
      "Choose a photo or MP4 video to analyze."
    );
  }

  const info = await fs.stat(file.path);
  if (!info.isFile() || info.size <= 0) {
    throw routeError(
      "MEDIA_CAPTION_FILE_EMPTY",
      "The selected media file is empty."
    );
  }

  const handle = await fs.open(file.path, "r");
  let header;

  try {
    header = Buffer.alloc(64);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    header = header.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }

  const detected = detectMediaType(header);
  const claimed = normalizeClaimedType(file.mimetype);

  if (!detected || detected.mimeType !== claimed) {
    throw routeError(
      "MEDIA_CAPTION_FILE_TYPE_INVALID",
      "Upload a valid JPEG, PNG, WebP, or MP4 file.",
      415
    );
  }

  if (detected.kind === "image" && info.size > MAX_IMAGE_BYTES) {
    throw routeError(
      "MEDIA_CAPTION_IMAGE_TOO_LARGE",
      "Photos must be 10 MB or smaller.",
      413
    );
  }

  if (detected.kind === "video") {
    if (info.size > MAX_VIDEO_BYTES) {
      throw routeError(
        "MEDIA_CAPTION_VIDEO_TOO_LARGE",
        "Videos must be 50 MB or smaller.",
        413
      );
    }

    let metadata;
    try {
      metadata = await probe(file.path, {
        timeoutMs: 60000
      });
    } catch (error) {
      throw routeError(
        error?.code === "FFPROBE_NOT_FOUND"
          ? "MEDIA_CAPTION_VIDEO_VALIDATION_UNAVAILABLE"
          : "MEDIA_CAPTION_VIDEO_INVALID",
        error?.code === "FFPROBE_NOT_FOUND"
          ? "Video validation is not available on this server."
          : "The selected MP4 is not a valid supported video.",
        error?.code === "FFPROBE_NOT_FOUND" ? 503 : 415
      );
    }

    if (Number(metadata?.duration_seconds || 0) > MAX_VIDEO_SECONDS) {
      throw routeError(
        "MEDIA_CAPTION_VIDEO_TOO_LONG",
        "Videos must be 3 minutes or shorter.",
        413
      );
    }

    detected.metadata = metadata;
  }

  return {
    ...detected,
    size: info.size
  };
}

function safeOriginalName(value) {
  return path.basename(
    String(value || "media")
      .replace(/\0/g, "")
      .replace(/[\\/]+/g, path.sep)
  )
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180) || "media";
}

function createAdminMediaCaptionRoutes({
  authorize = requireBackOffice,
  limiter = (_req, _res, next) => next(),
  generator,
  probe = probeVideoFile,
  tempRoot = os.tmpdir(),
  fileSystem = fs
} = {}) {
  if (!generator) {
    throw new Error("Media caption generator is required.");
  }

  const router = express.Router();
  const root = path.resolve(tempRoot);

  const upload = multer({
    storage: multer.diskStorage({
      destination(req, _file, callback) {
        fileSystem
          .mkdtemp(path.join(root, "partyshop-media-caption-"))
          .then(directory => {
            req.mediaCaptionDirectory = directory;
            callback(null, directory);
          })
          .catch(callback);
      },
      filename(_req, _file, callback) {
        callback(null, `${crypto.randomUUID()}.upload`);
      }
    }),
    limits: {
      fileSize: MAX_VIDEO_BYTES,
      files: 1,
      fields: 3,
      parts: 4,
      fieldSize: 16 * 1024
    },
    fileFilter(_req, file, callback) {
      if (!CLAIMED_TYPES.has(String(file.mimetype || "").toLowerCase())) {
        callback(routeError(
          "MEDIA_CAPTION_FILE_TYPE_INVALID",
          "Upload a JPEG, PNG, WebP, or MP4 file.",
          415
        ));
        return;
      }

      file.originalname = safeOriginalName(file.originalname);
      file.mimetype = normalizeClaimedType(file.mimetype);
      callback(null, true);
    }
  });

  async function cleanup(req) {
    const directory = path.resolve(String(req.mediaCaptionDirectory || ""));
    const relative = path.relative(root, directory);

    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative) ||
      !path.basename(directory).startsWith("partyshop-media-caption-")
    ) {
      return;
    }

    await fileSystem.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100
    });
  }

  function receiveMedia(req, res, next) {
    upload.single("media")(req, res, error => {
      if (!error) {
        next();
        return;
      }

      cleanup(req)
        .catch(() => undefined)
        .finally(() => {
          const tooLarge = error?.code === "LIMIT_FILE_SIZE";
          res.status(tooLarge ? 413 : Number(error?.status) || 400).json({
            code: tooLarge
              ? "MEDIA_CAPTION_FILE_TOO_LARGE"
              : error?.code || "MEDIA_CAPTION_UPLOAD_FAILED",
            message: tooLarge
              ? "Photos must be 10 MB or smaller and videos must be 50 MB or smaller."
              : error?.message || "The media upload could not be processed."
          });
        });
    });
  }

  router.get(
    "/admin/ai-media-caption/status",
    authorize,
    (_req, res) => {
      res.json(generator.configurationStatus());
    }
  );

  router.post(
    "/admin/ai-media-caption",
    authorize,
    limiter,
    receiveMedia,
    async (req, res) => {
      let responseStatus = 200;
      let responseBody;

      try {
        const media = await validateMediaFile(req.file, { probe });
        const input = {
          style: req.body?.style,
          eventDetails: req.body?.event_details,
          actor: resolveAiRequestActor(req)
        };

        const result = media.kind === "image"
          ? await generator.generateImageCaption({
              ...input,
              buffer: await fileSystem.readFile(req.file.path),
              mimeType: media.mimeType
            })
          : await generator.generateVideoCaption({
              ...input,
              filePath: req.file.path,
              mimeType: media.mimeType,
              metadata: media.metadata
            });

        responseBody = {
          caption: result.caption,
          media_type: media.kind,
          provider: result.provider,
          model: result.model,
          analysis_scope: result.analysisScope
        };
      } catch (error) {
        responseStatus = Number(error?.status) || 500;
        responseBody = {
          code: error?.code || "MEDIA_CAPTION_FAILED",
          message: (
            error?.code?.startsWith?.("MEDIA_CAPTION_") ||
            (Number(error?.status) && Number(error.status) < 500)
          )
            ? error.message
            : "Caption generation is unavailable right now."
        };
      } finally {
        await cleanup(req).catch(() => undefined);
      }

      res.status(responseStatus).json(responseBody);
    }
  );

  return router;
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  detectMediaType,
  validateMediaFile,
  safeOriginalName,
  createAdminMediaCaptionRoutes
};
