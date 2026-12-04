const multer = require("multer");

const {
  resolveAiRequestActor
} = require(
  "../../../services/ai/runtime/ai-request-attribution"
);

const {
  logServerError
} = require("../../../utils/shared/logger");

const AUDIO_TRANSCRIPTION_MAX_BYTES =
  10 * 1024 * 1024;

const AUDIO_TRANSCRIPTION_MAX_TEXT_LENGTH =
  4000;

const AUDIO_TRANSCRIPTION_MIME_FAMILIES =
  Object.freeze({
    "audio/webm": "webm",
    "audio/mp4": "mp4",
    "audio/m4a": "mp4",
    "audio/x-m4a": "mp4",
    "audio/wav": "wav",
    "audio/wave": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/ogg": "ogg"
  });

const AUDIO_TRANSCRIPTION_EXTENSIONS =
  Object.freeze({
    webm: "webm",
    mp4: "m4a",
    wav: "wav",
    mp3: "mp3",
    ogg: "ogg"
  });

function createTranscriptionUploadError(
  statusCode,
  message
) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeAudioMimeType(value = "") {
  return String(value || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
}

function detectAudioFamily(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    return "";
  }

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return "webm";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(4, 8).toString("ascii") === "ftyp"
  ) {
    return "mp4";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return "wav";
  }

  if (
    buffer.length >= 4 &&
    buffer.subarray(0, 4).toString("ascii") === "OggS"
  ) {
    return "ogg";
  }

  if (
    buffer.length >= 3 &&
    buffer.subarray(0, 3).toString("ascii") === "ID3"
  ) {
    return "mp3";
  }

  if (
    buffer.length >= 2 &&
    buffer[0] === 0xff &&
    (buffer[1] & 0xe0) === 0xe0
  ) {
    return "mp3";
  }

  return "";
}

function validateAudioUpload(file) {
  if (
    !Buffer.isBuffer(file?.buffer) ||
    file.buffer.length === 0
  ) {
    throw createTranscriptionUploadError(
      400,
      "Record some audio before transcribing."
    );
  }

  if (
    file.buffer.length >
    AUDIO_TRANSCRIPTION_MAX_BYTES
  ) {
    throw createTranscriptionUploadError(
      413,
      "Voice recordings must be 10 MB or smaller."
    );
  }

  const mimeType =
    normalizeAudioMimeType(file.mimetype);

  const expectedFamily =
    AUDIO_TRANSCRIPTION_MIME_FAMILIES[
      mimeType
    ];

  const detectedFamily =
    detectAudioFamily(file.buffer);

  if (
    !expectedFamily ||
    !detectedFamily ||
    expectedFamily !== detectedFamily
  ) {
    throw createTranscriptionUploadError(
      415,
      "This audio format is not supported."
    );
  }

  return {
    mimeType,
    extension:
      AUDIO_TRANSCRIPTION_EXTENSIONS[
        detectedFamily
      ]
  };
}

const audioTranscriptionUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize:
      AUDIO_TRANSCRIPTION_MAX_BYTES,
    files: 1,
    fields: 0,
    parts: 2,
    fieldNameSize: 30
  },
  fileFilter(_req, file, callback) {
    const mimeType =
      normalizeAudioMimeType(
        file?.mimetype
      );

    if (
      !AUDIO_TRANSCRIPTION_MIME_FAMILIES[
        mimeType
      ]
    ) {
      callback(
        createTranscriptionUploadError(
          415,
          "This audio format is not supported."
        )
      );
      return;
    }

    callback(null, true);
  }
}).single("audio");

function handleAudioTranscriptionUpload(
  req,
  res,
  next
) {
  audioTranscriptionUpload(
    req,
    res,
    error => {
      if (!error) {
        next();
        return;
      }

      if (
        error instanceof multer.MulterError &&
        error.code === "LIMIT_FILE_SIZE"
      ) {
        return res.status(413).json({
          message:
            "Voice recordings must be 10 MB or smaller."
        });
      }

      const statusCode =
        Number(error?.statusCode) ||
        (error instanceof multer.MulterError
          ? 400
          : 415);

      return res.status(statusCode).json({
        message:
          statusCode === 415
            ? "This audio format is not supported."
            : "The voice recording could not be uploaded."
      });
    }
  );
}

function createAudioTranscriptionHandler({
  aiEnabled,
  transcribeAudio,
  transcriptionModel,
  usageFeature =
    "customer_chatbot_transcription",
  logContext = "transcribe audio"
}) {
  return async function handleAudioTranscription(
    req,
    res
  ) {
    if (!aiEnabled) {
      return res.status(503).json({
        message:
          "Voice transcription is temporarily unavailable."
      });
    }

    if (typeof transcribeAudio !== "function") {
      return res.status(503).json({
        message:
          "Voice transcription is temporarily unavailable."
      });
    }

    try {
      const audio = validateAudioUpload(
        req.file
      );

      const text = String(
        await transcribeAudio({
          buffer: req.file.buffer,
          mimeType: audio.mimeType,
          extension: audio.extension,
          model: transcriptionModel,
          actor: resolveAiRequestActor(req),
          feature: usageFeature
        }) || ""
      )
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .trim()
        .slice(
          0,
          AUDIO_TRANSCRIPTION_MAX_TEXT_LENGTH
        );

      if (!text) {
        return res.status(503).json({
          message:
            "We could not transcribe that recording. Please try again."
        });
      }

      return res.json({
        success: true,
        text
      });
    } catch (error) {
      const statusCode =
        Number(error?.statusCode);

      if (
        Number.isInteger(statusCode) &&
        statusCode >= 400 &&
        statusCode < 500
      ) {
        return res.status(statusCode).json({
          message:
            statusCode === 413
              ? "Voice recordings must be 10 MB or smaller."
              : statusCode === 415
                ? "This audio format is not supported."
                : "Record some audio before transcribing."
        });
      }

      logServerError(logContext, error);

      return res.status(503).json({
        message:
          "Voice transcription is temporarily unavailable. Please try again."
      });
    }
  };
}

module.exports = {
  AUDIO_TRANSCRIPTION_MAX_BYTES,
  AUDIO_TRANSCRIPTION_MAX_TEXT_LENGTH,
  detectAudioFamily,
  validateAudioUpload,
  handleAudioTranscriptionUpload,
  createAudioTranscriptionHandler
};
