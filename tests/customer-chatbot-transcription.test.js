const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const express = require("express");

const {
  CHATBOT_TRANSCRIPTION_MAX_BYTES,
  validateChatbotAudioUpload,
  createCustomerChatbotTranscriptionRoutes
} = require(
  "../src/routes/ai/chatbot/customer-chatbot-transcription-routes"
);

const {
  createAiRateLimiters
} = require("../src/middleware/rate-limit");

function allowRequest(_req, _res, next) {
  next();
}

async function withTranscriptionServer(
  transcribeAudio,
  task
) {
  const app = express();

  app.use(
    "/api",
    createCustomerChatbotTranscriptionRoutes({
      aiEnabled: true,
      aiTranscriptionLimiter:
        allowRequest,
      aiTranscriptionBurstLimiter:
        allowRequest,
      transcribeAudio,
      transcriptionModel:
        "gpt-4o-mini-transcribe"
    })
  );

  const server = await new Promise(resolve => {
    const listening = app.listen(
      0,
      "127.0.0.1",
      () => resolve(listening)
    );
  });

  try {
    const address = server.address();
    await task(
      `http://127.0.0.1:${address.port}`
    );
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error =>
        error ? reject(error) : resolve()
      );
    });
  }
}

function validWebmBytes() {
  return Buffer.from([
    0x1a,
    0x45,
    0xdf,
    0xa3,
    0x42,
    0x86,
    0x81,
    0x01
  ]);
}

test(
  "transcription endpoint accepts in-memory browser audio and returns only safe text",
  async () => {
    let received = null;

    await withTranscriptionServer(
      async options => {
        received = options;
        return "Magkano yung birthday package?";
      },
      async baseUrl => {
        const body = new FormData();
        body.append(
          "audio",
          new Blob(
            [validWebmBytes()],
            { type: "audio/webm" }
          ),
          "untrusted-client-name.webm"
        );

        const response = await fetch(
          `${baseUrl}/api/ai/chatbot/transcribe`,
          {
            method: "POST",
            body
          }
        );

        assert.equal(response.status, 200);
        assert.deepEqual(
          await response.json(),
          {
            success: true,
            text:
              "Magkano yung birthday package?"
          }
        );
      }
    );

    assert.equal(
      received.model,
      "gpt-4o-mini-transcribe"
    );
    assert.equal(received.mimeType, "audio/webm");
    assert.equal(received.extension, "webm");
    assert.ok(Buffer.isBuffer(received.buffer));
    assert.equal(received.actor.actorType, "guest");
  }
);

test(
  "transcription endpoint rejects unsupported and MIME-spoofed uploads",
  async () => {
    let calls = 0;

    await withTranscriptionServer(
      async () => {
        calls += 1;
        return "unexpected";
      },
      async baseUrl => {
        const unsupported = new FormData();
        unsupported.append(
          "audio",
          new Blob(
            [validWebmBytes()],
            { type: "text/plain" }
          ),
          "audio.txt"
        );

        const unsupportedResponse =
          await fetch(
            `${baseUrl}/api/ai/chatbot/transcribe`,
            {
              method: "POST",
              body: unsupported
            }
          );

        assert.equal(
          unsupportedResponse.status,
          415
        );

        const spoofed = new FormData();
        spoofed.append(
          "audio",
          new Blob(
            [Buffer.from("not webm audio")],
            { type: "audio/webm" }
          ),
          "spoofed.webm"
        );

        const spoofedResponse = await fetch(
          `${baseUrl}/api/ai/chatbot/transcribe`,
          {
            method: "POST",
            body: spoofed
          }
        );

        assert.equal(
          spoofedResponse.status,
          415
        );
      }
    );

    assert.equal(calls, 0);
  }
);

test(
  "audio validation enforces the 10 MB limit and matching file signatures",
  () => {
    assert.equal(
      CHATBOT_TRANSCRIPTION_MAX_BYTES,
      10 * 1024 * 1024
    );

    assert.throws(
      () => validateChatbotAudioUpload({
        buffer: Buffer.alloc(
          CHATBOT_TRANSCRIPTION_MAX_BYTES + 1
        ),
        mimetype: "audio/webm"
      }),
      error => error.statusCode === 413
    );

    assert.throws(
      () => validateChatbotAudioUpload({
        buffer: Buffer.alloc(0),
        mimetype: "audio/webm"
      }),
      error => error.statusCode === 400
    );

    assert.throws(
      () => validateChatbotAudioUpload({
        buffer: validWebmBytes(),
        mimetype: "audio/wav"
      }),
      error => error.statusCode === 415
    );
  }
);

function runLimiter(limiter, req) {
  return new Promise(resolve => {
    const response = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolve(this);
      }
    };

    limiter(
      req,
      response,
      () => resolve(response)
    );
  });
}

test(
  "transcription has separate 12-per-15-minute and three-per-minute limits",
  async () => {
    const {
      aiTranscriptionLimiter,
      aiTranscriptionBurstLimiter
    } = createAiRateLimiters();

    const request = {
      session: {
        user: { id: 501 }
      },
      ip: "127.0.0.1"
    };

    for (let index = 0; index < 3; index += 1) {
      const response = await runLimiter(
        aiTranscriptionBurstLimiter,
        request
      );
      assert.equal(response.statusCode, 200);
    }

    const limited = await runLimiter(
      aiTranscriptionBurstLimiter,
      request
    );

    assert.equal(limited.statusCode, 429);
    assert.match(
      limited.body.message,
      /voice transcription/i
    );

    const longWindowRequest = {
      session: {
        user: { id: 502 }
      },
      ip: "127.0.0.1"
    };

    for (let index = 0; index < 12; index += 1) {
      const response = await runLimiter(
        aiTranscriptionLimiter,
        longWindowRequest
      );
      assert.equal(response.statusCode, 200);
    }

    const longWindowLimited = await runLimiter(
      aiTranscriptionLimiter,
      longWindowRequest
    );

    assert.equal(
      longWindowLimited.statusCode,
      429
    );
  }
);

test(
  "voice input asks permission only on click, transcribes, and never auto-sends",
  async () => {
    const source = fs.readFileSync(
      path.join(
        __dirname,
        "../public/js/customer/features/chatbot.js"
      ),
      "utf8"
    );
    const voiceSource = fs.readFileSync(
      path.join(
        __dirname,
        "../public/js/shared/voice-transcription.js"
      ),
      "utf8"
    );

    let permissionRequests = 0;
    let chatbotSends = 0;
    let transcriptionRequests = 0;

    const icon = { textContent: "mic" };
    const button = {
      disabled: false,
      classList: { toggle() {} },
      setAttribute() {},
      querySelector() { return icon; }
    };
    const status = {
      className: "",
      textContent: "",
      hidden: true
    };
    const input = {
      value: "",
      dispatchEvent() {},
      focus() {}
    };

    class FakeMediaRecorder {
      static isTypeSupported(type) {
        return type.startsWith("audio/webm");
      }

      constructor(_stream, options = {}) {
        this.state = "inactive";
        this.mimeType =
          options.mimeType || "audio/webm";
        this.listeners = new Map();
      }

      addEventListener(type, listener) {
        this.listeners.set(type, listener);
      }

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.listeners.get("dataavailable")?.({
          data: new Blob(
            [validWebmBytes()],
            { type: "audio/webm" }
          )
        });
        this.listeners.get("stop")?.();
      }
    }

    const context = vm.createContext({
      AbortController,
      Blob,
      Event,
      FormData,
      MediaRecorder: FakeMediaRecorder,
      URL,
      console,
      setInterval,
      clearInterval,
      setTimeout,
      clearTimeout,
      requestAnimationFrame(callback) {
        callback();
      },
      navigator: {
        mediaDevices: {
          async getUserMedia() {
            permissionRequests += 1;
            return {
              getTracks() {
                return [{ stop() {} }];
              }
            };
          }
        }
      },
      document: {
        addEventListener() {},
        getElementById(id) {
          return {
            "chat-microphone": button,
            "chat-recording-status": status,
            "chat-input": input
          }[id] || null;
        },
        querySelector() { return null; }
      },
      window: {
        addEventListener() {}
      },
      async fetch(url) {
        transcriptionRequests += 1;
        assert.equal(
          url,
          "/api/ai/chatbot/transcribe"
        );
        return {
          ok: true,
          async json() {
            return {
              success: true,
              text:
                "Do you have catering available sa September 25?"
            };
          }
        };
      }
    });

    vm.runInContext(voiceSource, context);
    vm.runInContext(source, context);

    context.sendChat = () => {
      chatbotSends += 1;
    };

    assert.equal(permissionRequests, 0);

    context.toggleCustomerChatRecording();
    await new Promise(resolve =>
      setTimeout(resolve, 0)
    );

    assert.equal(permissionRequests, 1);
    assert.match(status.textContent, /^Recording/);

    context.toggleCustomerChatRecording();
    await new Promise(resolve =>
      setTimeout(resolve, 10)
    );

    assert.equal(transcriptionRequests, 1);
    assert.equal(
      input.value,
      "Do you have catering available sa September 25?"
    );
    assert.equal(chatbotSends, 0);
    assert.match(
      context.customerChatMicrophoneErrorMessage({
        name: "NotAllowedError"
      }),
      /permission was denied/i
    );
  }
);

test(
  "OpenAI key and transcription call remain server-side",
  () => {
    const browserSource = fs.readFileSync(
      path.join(
        __dirname,
        "../public/js/customer/features/chatbot.js"
      ),
      "utf8"
    );
    const sharedVoiceSource = fs.readFileSync(
      path.join(
        __dirname,
        "../public/js/shared/voice-transcription.js"
      ),
      "utf8"
    );
    const runtimeSource = fs.readFileSync(
      path.join(
        __dirname,
        "../src/services/ai/runtime/openai-runtime.js"
      ),
      "utf8"
    );
    const routeSource = fs.readFileSync(
      path.join(
        __dirname,
        "../src/routes/ai/chatbot/customer-chatbot-transcription-routes.js"
      ),
      "utf8"
    );
    const uploadCoreSource = fs.readFileSync(
      path.join(
        __dirname,
        "../src/routes/ai/transcription/audio-transcription-core.js"
      ),
      "utf8"
    );
    const serverSource = fs.readFileSync(
      path.join(__dirname, "../server.js"),
      "utf8"
    );

    assert.doesNotMatch(
      browserSource,
      /OPENAI_API_KEY/
    );
    assert.match(
      runtimeSource,
      /openai\.audio\.transcriptions\.create/
    );
    assert.match(
      runtimeSource,
      /process\.env\.OPENAI_API_KEY/
    );
    assert.match(
      serverSource,
      /process\.env\.OPENAI_TRANSCRIBE_MODEL[\s\S]*?"gpt-4o-mini-transcribe"/
    );
    assert.match(
      uploadCoreSource,
      /multer\.memoryStorage\(\)/
    );
    assert.doesNotMatch(
      `${routeSource}\n${uploadCoreSource}`,
      /\/uploads|diskStorage|writeFile/
    );
    assert.match(
      browserSource,
      /CUSTOMER_CHAT_RECORDING_MAX_MS\s*=\s*60 \* 1000/
    );
    assert.match(
      browserSource,
      /CUSTOMER_CHAT_RECORDING_MAX_BYTES\s*=\s*10 \* 1024 \* 1024/
    );
    assert.match(
      sharedVoiceSource,
      /DEFAULT_MAX_DURATION_MS\s*=\s*60 \* 1000/
    );
    assert.match(
      sharedVoiceSource,
      /DEFAULT_MAX_BYTES\s*=\s*10 \* 1024 \* 1024/
    );
    assert.match(
      browserSource,
      /PartyShopVoiceTranscription/
    );
  }
);
