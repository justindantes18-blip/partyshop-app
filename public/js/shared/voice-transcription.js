(function initializePartyShopVoiceTranscription(globalScope) {
  "use strict";

  const DEFAULT_MAX_DURATION_MS = 60 * 1000;
  const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
  const RECORDING_MIME_TYPES = Object.freeze([
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4"
  ]);

  function formatElapsedTime(elapsedMs = 0, maximumMs = DEFAULT_MAX_DURATION_MS) {
    const maximumSeconds = Math.max(0, Math.floor(Number(maximumMs || 0) / 1000));
    const totalSeconds = Math.min(
      maximumSeconds,
      Math.max(0, Math.floor(Number(elapsedMs || 0) / 1000))
    );
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function supportedMimeType(MediaRecorderClass = globalScope.MediaRecorder) {
    if (
      typeof MediaRecorderClass === "undefined" ||
      typeof MediaRecorderClass.isTypeSupported !== "function"
    ) {
      return "";
    }

    return RECORDING_MIME_TYPES.find(type => MediaRecorderClass.isTypeSupported(type)) || "";
  }

  function recordingFilename(mimeType = "") {
    const normalized = String(mimeType || "")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();

    if (normalized === "audio/mp4" || normalized === "audio/m4a" || normalized === "audio/x-m4a") {
      return "voice-input.m4a";
    }
    if (normalized === "audio/wav" || normalized === "audio/x-wav" || normalized === "audio/wave") {
      return "voice-input.wav";
    }
    if (normalized === "audio/mpeg" || normalized === "audio/mp3") {
      return "voice-input.mp3";
    }
    if (normalized === "audio/ogg") {
      return "voice-input.ogg";
    }
    return "voice-input.webm";
  }

  function microphoneErrorMessage(error) {
    const name = String(error?.name || "");

    if (name === "NotAllowedError" || name === "SecurityError") {
      return "Microphone permission was denied. Allow access to try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found on this device.";
    }
    if (
      name === "NotReadableError" ||
      name === "TrackStartError" ||
      name === "AbortError"
    ) {
      return "The microphone is unavailable. Close other apps using it and try again.";
    }
    return "The microphone could not start. Please try again.";
  }

  function userSafeError(message, status = 0) {
    const error = new Error(String(message || ""));
    error.status = Number(status) || 0;
    error.userSafe = true;
    return error;
  }

  async function defaultTranscriptionRequest({ endpoint, formData, signal }) {
    const response = await globalScope.fetch(endpoint, {
      method: "POST",
      credentials: "same-origin",
      body: formData,
      signal
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const safeStatuses = new Set([400, 403, 413, 415, 422, 429, 503]);
      const serverMessage = safeStatuses.has(response.status)
        ? String(data?.message || "").trim()
        : "";
      throw userSafeError(
        serverMessage || "Voice transcription is temporarily unavailable. Please try again.",
        response.status
      );
    }

    return data;
  }

  function createController({
    endpoint,
    maxDurationMs = DEFAULT_MAX_DURATION_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    request = defaultTranscriptionRequest,
    onStateChange = () => {},
    onTranscript = () => {},
    mediaDevices = globalScope.navigator?.mediaDevices,
    MediaRecorderClass = globalScope.MediaRecorder
  } = {}) {
    const transcriptionEndpoint = String(endpoint || "").trim();
    const durationLimit = Math.max(1000, Number(maxDurationMs) || DEFAULT_MAX_DURATION_MS);
    const byteLimit = Math.max(1, Number(maxBytes) || DEFAULT_MAX_BYTES);

    let state = "idle";
    let recorder = null;
    let stream = null;
    let recordingChunks = [];
    let recordingBytes = 0;
    let recordingStartedAt = 0;
    let recordingTimer = null;
    let recordingTimeout = null;
    let operationToken = 0;
    let transcriptionController = null;

    function emitState(nextState, message = "") {
      state = nextState;
      onStateChange({ state, message: String(message || "") });
    }

    function clearTimers() {
      if (recordingTimer) globalScope.clearInterval(recordingTimer);
      if (recordingTimeout) globalScope.clearTimeout(recordingTimeout);
      recordingTimer = null;
      recordingTimeout = null;
    }

    function stopStream(target = stream) {
      target?.getTracks?.().forEach(track => track.stop());
      if (target === stream) stream = null;
    }

    function isBusy() {
      return state === "requesting" || state === "recording" || state === "transcribing";
    }

    function cancel() {
      operationToken += 1;
      clearTimers();
      transcriptionController?.abort();
      transcriptionController = null;

      const activeRecorder = recorder;
      recorder = null;
      recordingChunks = [];
      recordingBytes = 0;

      if (activeRecorder && activeRecorder.state !== "inactive") {
        try {
          activeRecorder.stop();
        } catch (error) {

        }
      }

      stopStream();
      emitState("idle");
    }

    async function transcribe(blob, token = operationToken) {
      if (token !== operationToken) return;
      if (!blob?.size) {
        emitState("error", "No audio was recorded. Please try again.");
        return;
      }
      if (blob.size > byteLimit) {
        emitState("error", "The recording is too large. Keep it under 60 seconds.");
        return;
      }
      if (!transcriptionEndpoint) {
        emitState("error", "Voice transcription is temporarily unavailable. Please try again.");
        return;
      }

      emitState("transcribing", "Transcribing...");
      const controller = new globalScope.AbortController();
      transcriptionController = controller;

      try {
        const formData = new globalScope.FormData();
        formData.append("audio", blob, recordingFilename(blob.type));
        const data = await request({
          endpoint: transcriptionEndpoint,
          formData,
          signal: controller.signal
        });

        if (token !== operationToken) return;
        const transcript = String(data?.text || "").trim();
        if (!transcript) {
          throw userSafeError("No speech was detected. Please try again.");
        }

        await onTranscript(transcript);
        if (token === operationToken) emitState("idle");
      } catch (error) {
        if (error?.name === "AbortError" || token !== operationToken) return;
        emitState(
          "error",
          error?.userSafe
            ? error.message
            : "Voice transcription is temporarily unavailable. Please try again."
        );
      } finally {
        if (transcriptionController === controller) transcriptionController = null;
      }
    }

    function stop() {
      if (!recorder || recorder.state === "inactive") return false;
      clearTimers();
      emitState("transcribing", "Transcribing...");

      try {
        recorder.stop();
        return true;
      } catch (error) {
        operationToken += 1;
        stopStream();
        recorder = null;
        recordingChunks = [];
        recordingBytes = 0;
        emitState("error", "The recording could not be stopped. Please try again.");
        return false;
      }
    }

    async function start() {
      if (isBusy()) return false;
      if (
        !mediaDevices?.getUserMedia ||
        typeof MediaRecorderClass === "undefined"
      ) {
        emitState("error", "Voice input is not supported in this browser.");
        return false;
      }

      const token = ++operationToken;
      emitState("requesting", "Starting microphone...");
      let requestedStream = null;

      try {
        requestedStream = await mediaDevices.getUserMedia({ audio: true });
        if (token !== operationToken) {
          stopStream(requestedStream);
          return false;
        }

        const mimeType = supportedMimeType(MediaRecorderClass);
        const activeRecorder = mimeType
          ? new MediaRecorderClass(requestedStream, { mimeType })
          : new MediaRecorderClass(requestedStream);

        stream = requestedStream;
        recorder = activeRecorder;
        recordingChunks = [];
        recordingBytes = 0;
        recordingStartedAt = Date.now();

        activeRecorder.addEventListener("dataavailable", event => {
          if (
            token !== operationToken ||
            recorder !== activeRecorder
          ) return;
          if (!event.data?.size) return;
          recordingChunks.push(event.data);
          recordingBytes += event.data.size;
          if (recordingBytes > byteLimit && activeRecorder.state !== "inactive") stop();
        });

        activeRecorder.addEventListener("error", () => {
          stopStream(requestedStream);
          if (
            token !== operationToken ||
            recorder !== activeRecorder
          ) return;
          operationToken += 1;
          clearTimers();
          recorder = null;
          recordingChunks = [];
          recordingBytes = 0;
          emitState("error", "A recording error occurred. Please try again.");
        });

        activeRecorder.addEventListener("stop", () => {
          stopStream(requestedStream);
          if (
            token !== operationToken ||
            recorder !== activeRecorder
          ) return;
          recorder = null;

          if (recordingBytes > byteLimit) {
            recordingChunks = [];
            recordingBytes = 0;
            emitState("error", "The recording is too large. Keep it under 60 seconds.");
            return;
          }

          const blob = new globalScope.Blob(recordingChunks, {
            type: activeRecorder.mimeType || recordingChunks[0]?.type || "audio/webm"
          });
          recordingChunks = [];
          recordingBytes = 0;
          void transcribe(blob, token);
        });

        activeRecorder.start(1000);
        emitState("recording", "Recording 00:00");
        recordingTimer = globalScope.setInterval(() => {
          if (
            token !== operationToken ||
            recorder !== activeRecorder ||
            activeRecorder.state !== "recording"
          ) return;
          emitState(
            "recording",
            `Recording ${formatElapsedTime(Date.now() - recordingStartedAt, durationLimit)}`
          );
        }, 1000);
        recordingTimeout = globalScope.setTimeout(() => {
          if (
            token === operationToken &&
            recorder === activeRecorder &&
            activeRecorder.state === "recording"
          ) stop();
        }, durationLimit);
        return true;
      } catch (error) {
        stopStream(requestedStream);
        if (requestedStream === stream) stream = null;
        recorder = null;
        clearTimers();
        if (token !== operationToken) return false;
        emitState("error", microphoneErrorMessage(error));
        return false;
      }
    }

    function toggle() {
      if (state === "recording") return stop();
      if (state === "requesting" || state === "transcribing") return false;
      void start();
      return true;
    }

    return Object.freeze({
      start,
      stop,
      toggle,
      cancel,
      destroy: cancel,
      transcribe,
      isBusy,
      getState: () => state
    });
  }

  globalScope.PartyShopVoiceTranscription = Object.freeze({
    DEFAULT_MAX_DURATION_MS,
    DEFAULT_MAX_BYTES,
    formatElapsedTime,
    supportedMimeType,
    recordingFilename,
    microphoneErrorMessage,
    createController
  });
})(globalThis);
