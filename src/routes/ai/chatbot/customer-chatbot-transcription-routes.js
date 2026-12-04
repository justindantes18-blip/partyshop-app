const express = require("express");

const {
  loadOptionalSessionUser
} = require("../../../middleware/auth");

const {
  AUDIO_TRANSCRIPTION_MAX_BYTES,
  detectAudioFamily,
  validateAudioUpload,
  handleAudioTranscriptionUpload,
  createAudioTranscriptionHandler
} = require(
  "../transcription/audio-transcription-core"
);

const CHATBOT_TRANSCRIPTION_MAX_BYTES =
  AUDIO_TRANSCRIPTION_MAX_BYTES;

const validateChatbotAudioUpload =
  validateAudioUpload;

function createCustomerChatbotTranscriptionRoutes({
  aiEnabled,
  aiTranscriptionLimiter,
  aiTranscriptionBurstLimiter,
  transcribeAudio,
  transcriptionModel
}) {
  const router = express.Router();

  router.post(
    "/ai/chatbot/transcribe",
    aiTranscriptionBurstLimiter,
    aiTranscriptionLimiter,
    loadOptionalSessionUser,
    handleAudioTranscriptionUpload,
    createAudioTranscriptionHandler({
      aiEnabled,
      transcribeAudio,
      transcriptionModel,
      usageFeature:
        "customer_chatbot_transcription",
      logContext:
        "transcribe customer chatbot audio"
    })
  );

  return router;
}

module.exports = {
  CHATBOT_TRANSCRIPTION_MAX_BYTES,
  detectAudioFamily,
  validateChatbotAudioUpload,
  createCustomerChatbotTranscriptionRoutes
};
