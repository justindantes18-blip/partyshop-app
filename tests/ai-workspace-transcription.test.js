const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const express = require("express");

const db = require("../db");
const {
  applyGlobalSecurityHeaders
} = require("../src/middleware/security");
const {
  AUDIO_TRANSCRIPTION_MAX_BYTES,
  validateAudioUpload,
  handleAudioTranscriptionUpload
} = require(
  "../src/routes/ai/transcription/audio-transcription-core"
);
const {
  CHATBOT_TRANSCRIPTION_MAX_BYTES,
  validateChatbotAudioUpload
} = require(
  "../src/routes/ai/chatbot/customer-chatbot-transcription-routes"
);
const {
  requireAiWorkspaceAccess,
  createAiWorkspaceRoutes
} = require(
  "../src/routes/ai/workspace/ai-workspace-routes"
);

const projectRoot = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(
  path.join(projectRoot, relativePath),
  "utf8"
);

function allowRequest(_req, _res, next) {
  next();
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

function webmFormData() {
  const body = new FormData();
  body.append(
    "audio",
    new Blob(
      [validWebmBytes()],
      { type: "audio/webm" }
    ),
    "question.webm"
  );
  return body;
}

async function listen(app) {
  return new Promise(resolve => {
    const server = app.listen(
      0,
      "127.0.0.1",
      () => resolve(server)
    );
  });
}

async function closeServer(server) {
  server.closeAllConnections?.();
  await new Promise((resolve, reject) => {
    server.close(error =>
      error ? reject(error) : resolve()
    );
  });
}

async function withAuthorizedWorkspaceServer(
  {
    aiEnabled = true,
    transcribeAudio,
    burstLimiter = allowRequest,
    normalLimiter = allowRequest
  },
  task
) {
  const originalQuery = db.query;
  const users = new Map([
    [101, {
      id: 101,
      full_name: "Authorized Admin",
      email: "admin@example.test",
      phone: "",
      address: "",
      profile_image: null,
      role: "admin",
      status: "active"
    }],
    [202, {
      id: 202,
      full_name: "Customer Account",
      email: "customer@example.test",
      phone: "",
      address: "",
      profile_image: null,
      role: "customer",
      status: "active"
    }]
  ]);

  db.query = (_sql, params, callback) => {
    const user = users.get(Number(params?.[0]));
    callback(null, user ? [user] : []);
  };

  const app = express();
  app.use((req, _res, next) => {
    const userId = Number(
      req.get("x-test-session-user") || 0
    );
    req.session = {
      save(callback) {
        callback();
      },
      destroy(callback) {
        callback();
      }
    };
    if (userId > 0) {
      req.session.user = { id: userId };
    }
    next();
  });
  app.use(express.json());
  app.use(
    "/api",
    createAiWorkspaceRoutes({
      aiEnabled,
      aiWorkspaceLimiter: allowRequest,
      aiTranscriptionBurstLimiter:
        burstLimiter,
      aiTranscriptionLimiter:
        normalLimiter,
      answerWorkspaceQuestion:
        async () => ({
          context: {},
          response: {}
        }),
      transcribeAudio,
      transcriptionModel:
        "gpt-4o-mini-transcribe"
    })
  );

  const server = await listen(app);

  try {
    const address = server.address();
    await task(
      `http://127.0.0.1:${address.port}`
    );
  } finally {
    db.query = originalQuery;
    await closeServer(server);
  }
}

test(
  "Permissions-Policy permits microphones only to same-origin documents",
  () => {
    for (const route of [
      "/",
      "/index.html",
      "/admin",
      "/customer",
      "/api/ai-workspace/transcribe"
    ]) {
      const headers = {};
      applyGlobalSecurityHeaders(
        { path: route },
        {
          setHeader(name, value) {
            headers[name] = value;
          }
        },
        () => {}
      );

      const policy =
        headers["Permissions-Policy"];
      assert.match(
        policy,
        /(?:^|, )microphone=\(self\)(?:, |$)/
      );
      assert.doesNotMatch(
        policy,
        /microphone=(?:\(\)|\*)/
      );
      assert.match(
        policy,
        /(?:^|, )geolocation=\(\)(?:, |$)/
      );
      assert.match(
        policy,
        ["/", "/index.html"].includes(route)
          ? /(?:^|, )camera=\(self\)(?:, |$)/
          : /(?:^|, )camera=\(\)(?:, |$)/
      );
    }
  }
);

test(
  "customer and AI Agent routes share one in-memory upload validator and 10 MB boundary",
  () => {
    assert.equal(
      AUDIO_TRANSCRIPTION_MAX_BYTES,
      10 * 1024 * 1024
    );
    assert.equal(
      CHATBOT_TRANSCRIPTION_MAX_BYTES,
      AUDIO_TRANSCRIPTION_MAX_BYTES
    );
    assert.equal(
      validateChatbotAudioUpload,
      validateAudioUpload
    );

    const supportedFixtures = [
      ["audio/webm", validWebmBytes(), "webm"],
      [
        "audio/mp4",
        Buffer.from([
          0x00, 0x00, 0x00, 0x18,
          0x66, 0x74, 0x79, 0x70,
          0x6d, 0x70, 0x34, 0x32
        ]),
        "m4a"
      ],
      [
        "audio/wav",
        Buffer.from("RIFF0000WAVE", "ascii"),
        "wav"
      ],
      [
        "audio/mpeg",
        Buffer.from("ID3safe", "ascii"),
        "mp3"
      ],
      [
        "audio/ogg",
        Buffer.from("OggSsafe", "ascii"),
        "ogg"
      ]
    ];

    for (const [mimetype, buffer, extension] of supportedFixtures) {
      assert.deepEqual(
        validateAudioUpload({ mimetype, buffer }),
        {
          mimeType: mimetype,
          extension
        }
      );
    }

    assert.throws(
      () => validateAudioUpload({
        mimetype: "audio/webm",
        buffer: Buffer.from("not-a-webm")
      }),
      error => error.statusCode === 415
    );

    const customerRouteSource = read(
      "src/routes/ai/chatbot/customer-chatbot-transcription-routes.js"
    );
    const workspaceRouteSource = read(
      "src/routes/ai/workspace/ai-workspace-routes.js"
    );
    const sharedCoreSource = read(
      "src/routes/ai/transcription/audio-transcription-core.js"
    );

    assert.match(
      sharedCoreSource,
      /multer\.memoryStorage\(\)/
    );
    assert.match(
      sharedCoreSource,
      /validateAudioUpload/
    );
    assert.doesNotMatch(
      `${customerRouteSource}\n${workspaceRouteSource}`,
      /multer\.memoryStorage|diskStorage|writeFile|\/uploads/
    );
    assert.doesNotMatch(
      sharedCoreSource,
      /diskStorage|writeFile|\/uploads/
    );
  }
);

test(
  "AI Agent transcription middleware authorizes before shared rate limits and upload parsing",
  () => {
    function burstLimiter(_req, _res, next) {
      next();
    }
    function normalLimiter(_req, _res, next) {
      next();
    }

    const router = createAiWorkspaceRoutes({
      aiEnabled: true,
      aiWorkspaceLimiter: allowRequest,
      aiTranscriptionBurstLimiter:
        burstLimiter,
      aiTranscriptionLimiter:
        normalLimiter,
      answerWorkspaceQuestion: async () => ({
        context: {},
        response: {}
      }),
      transcribeAudio: async () => "Question",
      transcriptionModel:
        "gpt-4o-mini-transcribe"
    });
    const route = router.stack.find(
      layer =>
        layer.route?.path ===
          "/ai-workspace/transcribe" &&
        layer.route?.methods?.post
    )?.route;

    assert.ok(route);
    assert.equal(
      route.stack[0].handle,
      requireAiWorkspaceAccess
    );
    assert.equal(
      route.stack[1].handle,
      burstLimiter
    );
    assert.equal(
      route.stack[2].handle,
      normalLimiter
    );
    assert.equal(
      route.stack[3].handle,
      handleAudioTranscriptionUpload
    );
    assert.equal(
      route.stack.at(-1).handle.name,
      "handleAudioTranscription"
    );
  }
);

test(
  "AI Agent transcription accepts a trusted admin and rejects guest, customer, and spoofed roles",
  async () => {
    const transcriptionCalls = [];
    const limiterActors = [];
    const captureLimiter = label =>
      (req, _res, next) => {
        limiterActors.push([
          label,
          Number(req.session?.user?.id || 0),
          String(req.authUser?.role || "")
        ]);
        next();
      };

    await withAuthorizedWorkspaceServer(
      {
        burstLimiter:
          captureLimiter("burst"),
        normalLimiter:
          captureLimiter("normal"),
        async transcribeAudio(options) {
          transcriptionCalls.push(options);
          return "Show me yung bookings that need attention.";
        }
      },
      async baseUrl => {
        const allowed = await fetch(
          `${baseUrl}/api/ai-workspace/transcribe`,
          {
            method: "POST",
            headers: {
              "x-test-session-user": "101"
            },
            body: webmFormData()
          }
        );
        assert.equal(allowed.status, 200);
        assert.deepEqual(
          await allowed.json(),
          {
            success: true,
            text:
              "Show me yung bookings that need attention."
          }
        );

        const spoofedCustomer = await fetch(
          `${baseUrl}/api/ai-workspace/transcribe`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-test-session-user": "202"
            },
            body: JSON.stringify({
              userId: 101,
              role: "admin"
            })
          }
        );
        assert.equal(spoofedCustomer.status, 403);

        const spoofedGuest = await fetch(
          `${baseUrl}/api/ai-workspace/transcribe`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              userId: 101,
              role: "owner"
            })
          }
        );
        assert.equal(spoofedGuest.status, 401);
      }
    );

    assert.equal(transcriptionCalls.length, 1);
    assert.equal(
      transcriptionCalls[0].model,
      "gpt-4o-mini-transcribe"
    );
    assert.equal(
      transcriptionCalls[0].feature,
      "ai_workspace_transcription"
    );
    assert.equal(
      transcriptionCalls[0].actor.actorUserId,
      101
    );
    assert.equal(
      transcriptionCalls[0].actor.actorType,
      "admin"
    );
    assert.deepEqual(limiterActors, [
      ["burst", 101, "admin"],
      ["normal", 101, "admin"]
    ]);
  }
);

test(
  "AI Agent transcription failures return a safe 503 without exposing provider details",
  async () => {
    await withAuthorizedWorkspaceServer(
      {
        async transcribeAudio() {
          throw new Error(
            "OPENAI_API_KEY=secret provider payload"
          );
        }
      },
      async baseUrl => {
        const response = await fetch(
          `${baseUrl}/api/ai-workspace/transcribe`,
          {
            method: "POST",
            headers: {
              "x-test-session-user": "101"
            },
            body: webmFormData()
          }
        );
        const body = await response.json();

        assert.equal(response.status, 503);
        assert.match(
          body.message,
          /temporarily unavailable/i
        );
        assert.doesNotMatch(
          JSON.stringify(body),
          /OPENAI_API_KEY|secret|provider payload/i
        );
      }
    );
  }
);

function loadVoiceTranscriptionApi(overrides = {}) {
  const context = vm.createContext({
    AbortController,
    Blob,
    FormData,
    console,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    ...overrides
  });
  vm.runInContext(
    read("public/js/shared/voice-transcription.js"),
    context
  );
  return context.PartyShopVoiceTranscription;
}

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

async function waitFor(condition) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (condition()) return;
    await new Promise(resolve =>
      setTimeout(resolve, 5)
    );
  }
  assert.fail("Timed out waiting for voice transcription state.");
}

test(
  "shared recorder requests permission only on explicit start, stops tracks, and returns editable text",
  async () => {
    const voice = loadVoiceTranscriptionApi();
    const states = [];
    const transcripts = [];
    let permissionRequests = 0;
    let stoppedTracks = 0;
    let transcriptionRequests = 0;

    assert.equal(
      voice.DEFAULT_MAX_DURATION_MS,
      60 * 1000
    );
    assert.equal(
      voice.DEFAULT_MAX_BYTES,
      10 * 1024 * 1024
    );
    assert.equal(
      voice.formatElapsedTime(8000),
      "00:08"
    );
    assert.match(
      voice.microphoneErrorMessage({
        name: "NotAllowedError"
      }),
      /permission was denied/i
    );

    const controller = voice.createController({
      endpoint: "/api/ai-workspace/transcribe",
      MediaRecorderClass: FakeMediaRecorder,
      mediaDevices: {
        async getUserMedia() {
          permissionRequests += 1;
          return {
            getTracks() {
              return [{
                stop() {
                  stoppedTracks += 1;
                }
              }];
            }
          };
        }
      },
      async request({ endpoint, signal }) {
        transcriptionRequests += 1;
        assert.equal(
          endpoint,
          "/api/ai-workspace/transcribe"
        );
        assert.equal(signal.aborted, false);
        return {
          text:
            "Magkano ang revenue this month?"
        };
      },
      onStateChange(state) {
        states.push(state);
      },
      onTranscript(text) {
        transcripts.push(text);
      }
    });

    assert.equal(permissionRequests, 0);
    assert.equal(controller.getState(), "idle");

    await controller.start();
    assert.equal(permissionRequests, 1);
    assert.equal(controller.getState(), "recording");
    assert.match(
      states.at(-1).message,
      /^Recording 00:00$/
    );

    assert.equal(controller.stop(), true);
    await waitFor(
      () => controller.getState() === "idle"
    );

    assert.equal(transcriptionRequests, 1);
    assert.equal(stoppedTracks, 1);
    assert.deepEqual(transcripts, [
      "Magkano ang revenue this month?"
    ]);
    assert.ok(
      states.some(item =>
        item.state === "transcribing" &&
        item.message === "Transcribing..."
      )
    );
  }
);

test(
  "shared recorder cancellation aborts pending transcription and releases microphone resources",
  async () => {
    const voice = loadVoiceTranscriptionApi();
    const states = [];
    let stoppedTracks = 0;
    let requestSignal = null;
    let transcriptCalls = 0;

    const controller = voice.createController({
      endpoint: "/api/ai-workspace/transcribe",
      MediaRecorderClass: FakeMediaRecorder,
      mediaDevices: {
        async getUserMedia() {
          return {
            getTracks() {
              return [{
                stop() {
                  stoppedTracks += 1;
                }
              }];
            }
          };
        }
      },
      request({ signal }) {
        requestSignal = signal;
        return new Promise((resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              const error = new Error("aborted");
              error.name = "AbortError";
              reject(error);
            },
            { once: true }
          );
        });
      },
      onStateChange(state) {
        states.push(state);
      },
      onTranscript() {
        transcriptCalls += 1;
      }
    });

    await controller.start();
    controller.stop();
    await waitFor(() => Boolean(requestSignal));
    controller.cancel();
    await new Promise(resolve =>
      setTimeout(resolve, 0)
    );

    assert.equal(requestSignal.aborted, true);
    assert.equal(stoppedTracks, 1);
    assert.equal(transcriptCalls, 0);
    assert.equal(controller.isBusy(), false);
    assert.equal(controller.getState(), "idle");
    assert.equal(states.at(-1).state, "idle");
  }
);

test(
  "stale recorder events and timers cannot affect a replacement recording",
  async () => {
    const intervalCallbacks = [];
    const timeoutCallbacks = [];
    const voice = loadVoiceTranscriptionApi({
      setInterval(callback) {
        intervalCallbacks.push(callback);
        return intervalCallbacks.length;
      },
      clearInterval() {},
      setTimeout(callback) {
        timeoutCallbacks.push(callback);
        return timeoutCallbacks.length;
      },
      clearTimeout() {}
    });

    class DelayedMediaRecorder {
      static count = 0;

      static isTypeSupported(type) {
        return type.startsWith("audio/webm");
      }

      constructor(_stream, options = {}) {
        this.id = ++DelayedMediaRecorder.count;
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
        const bytes = this.id === 1
          ? Buffer.from([0x01, 0x02, 0x03])
          : validWebmBytes();
        const delay = this.id === 1 ? 10 : 0;
        setTimeout(() => {
          this.listeners.get("dataavailable")?.({
            data: new Blob(
              [bytes],
              { type: "audio/webm" }
            )
          });
          this.listeners.get("stop")?.();
          if (this.id === 1) {
            this.listeners.get("error")?.();
          }
        }, delay);
      }
    }

    const trackStops = [0, 0];
    let streamIndex = 0;
    const uploadedSizes = [];
    const transcripts = [];
    const controller = voice.createController({
      endpoint: "/api/ai-workspace/transcribe",
      MediaRecorderClass: DelayedMediaRecorder,
      mediaDevices: {
        async getUserMedia() {
          const index = streamIndex++;
          let stopped = false;
          return {
            getTracks() {
              return [{
                stop() {
                  if (stopped) return;
                  stopped = true;
                  trackStops[index] += 1;
                }
              }];
            }
          };
        }
      },
      async request({ formData }) {
        uploadedSizes.push(
          formData.get("audio").size
        );
        return { text: "Second recording" };
      },
      onTranscript(text) {
        transcripts.push(text);
      }
    });

    await controller.start();
    controller.cancel();
    await controller.start();

    intervalCallbacks[0]();
    timeoutCallbacks[0]();
    await new Promise(resolve =>
      setTimeout(resolve, 20)
    );

    assert.equal(controller.getState(), "recording");
    assert.deepEqual(trackStops, [1, 0]);
    assert.deepEqual(uploadedSizes, []);

    assert.equal(controller.stop(), true);
    await waitFor(
      () => controller.getState() === "idle"
    );

    assert.deepEqual(trackStops, [1, 1]);
    assert.deepEqual(uploadedSizes, [
      validWebmBytes().length
    ]);
    assert.deepEqual(transcripts, [
      "Second recording"
    ]);
  }
);

function createClassList() {
  const values = new Set();
  return {
    toggle(name, force) {
      if (force === undefined) {
        if (values.has(name)) values.delete(name);
        else values.add(name);
      } else if (force) {
        values.add(name);
      } else {
        values.delete(name);
      }
    },
    contains(name) {
      return values.has(name);
    }
  };
}

function createEventTarget(properties = {}) {
  const listeners = new Map();
  return {
    ...properties,
    listeners,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    }
  };
}

test(
  "AI Agent microphone is accessible, lazy, editable, and never auto-submits a transcript",
  async () => {
    const html = read("public/admin.html");
    const frontend = read(
      "public/js/admin/features/ops-ai-workspace.js"
    );
    const client = read(
      "public/js/admin/core/ops-client.js"
    );

    const sharedScriptIndex = html.indexOf(
      "js/shared/voice-transcription.js"
    );
    const workspaceScriptIndex = html.indexOf(
      "js/admin/features/ops-ai-workspace.js"
    );
    assert.ok(sharedScriptIndex >= 0);
    assert.ok(
      sharedScriptIndex < workspaceScriptIndex
    );
    assert.match(
      html,
      /id="aiWorkspaceMicrophone"[^>]*aria-label="Record a question to transcribe"[^>]*aria-pressed="false"/
    );
    assert.match(
      html,
      /id="aiWorkspaceVoiceStatus"[^>]*role="status"[^>]*aria-live="polite"/
    );
    assert.match(
      client,
      /aiWorkspaceTranscribe:\s*"\/api\/ai-workspace\/transcribe"/
    );
    assert.doesNotMatch(
      `${html}\n${frontend}\n${client}`,
      /OPENAI_API_KEY|api\.openai\.com/
    );

    let controllerCreations = 0;
    let controllerToggles = 0;
    let controllerCancels = 0;
    let controllerBusy = false;
    let controllerOptions = null;
    let queryRequests = 0;
    let inputFocuses = 0;
    const windowListeners = new Map();

    const microphoneIcon = {
      textContent: "mic"
    };
    const microphone = createEventTarget({
      disabled: false,
      classList: createClassList(),
      attributes: new Map(),
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      querySelector(selector) {
        return selector ===
          ".material-symbols-rounded"
          ? microphoneIcon
          : null;
      }
    });
    const voiceStatus = {
      className: "",
      textContent: "",
      hidden: true
    };
    const input = createEventTarget({
      value: "",
      maxLength: 1000,
      disabled: false,
      dispatchEvent() {},
      focus() {
        inputFocuses += 1;
      }
    });
    const sendLabel = { textContent: "Send" };
    const send = {
      disabled: false,
      querySelector() {
        return sendLabel;
      }
    };
    const clear = createEventTarget({
      disabled: false
    });
    const error = {
      textContent: "",
      classList: createClassList()
    };
    const form = createEventTarget();
    const conversation = createEventTarget({
      append() {},
      replaceChildren() {}
    });

    const elements = {
      aiWorkspaceMicrophone: microphone,
      aiWorkspaceVoiceStatus: voiceStatus,
      aiWorkspaceInput: input,
      aiWorkspaceSend: send,
      aiWorkspaceClear: clear,
      aiWorkspaceError: error,
      aiWorkspaceForm: form,
      aiWorkspaceConversation: conversation
    };

    const context = vm.createContext({
      API: {
        aiWorkspaceTranscribe:
          "/api/ai-workspace/transcribe",
        aiWorkspaceQuery:
          "/api/ai-workspace/query",
        aiWorkspaceContext:
          "/api/ai-workspace/context"
      },
      Event,
      console,
      appState: {
        charts: {},
        data: { workspaceMessages: [] }
      },
      document: {
        getElementById(id) {
          return elements[id] || null;
        },
        createElement() {
          throw new Error(
            "No message rendering was expected."
          );
        }
      },
      window: {
        addEventListener(type, listener) {
          windowListeners.set(type, listener);
        }
      },
      PartyShopVoiceTranscription: {
        createController(options) {
          controllerCreations += 1;
          controllerOptions = options;
          return {
            isBusy() {
              return controllerBusy;
            },
            toggle() {
              controllerToggles += 1;
            },
            cancel() {
              controllerCancels += 1;
              controllerBusy = false;
            }
          };
        }
      },
      async fetchJson() {
        queryRequests += 1;
        return {};
      },
      showToast() {},
      destroyChart() {},
      showPage() {},
      handleAiRiskNavigation() {},
      formatDateTime() { return ""; },
      Chart: class {}
    });

    vm.runInContext(frontend, context);
    context.setupAiWorkspace();

    assert.equal(controllerCreations, 0);
    assert.equal(queryRequests, 0);

    microphone.listeners.get("click")();
    assert.equal(controllerCreations, 1);
    assert.equal(controllerToggles, 1);
    assert.equal(
      controllerOptions.endpoint,
      "/api/ai-workspace/transcribe"
    );
    assert.equal(
      controllerOptions.maxDurationMs,
      60 * 1000
    );
    assert.equal(
      controllerOptions.maxBytes,
      10 * 1024 * 1024
    );

    controllerBusy = true;
    controllerOptions.onStateChange({
      state: "recording",
      message: "Recording 00:08"
    });
    assert.equal(
      microphone.attributes.get("aria-label"),
      "Stop recording"
    );
    assert.equal(
      microphone.attributes.get("aria-pressed"),
      "true"
    );
    assert.equal(microphoneIcon.textContent, "stop");
    assert.equal(voiceStatus.hidden, false);
    assert.equal(
      voiceStatus.textContent,
      "Recording 00:08"
    );
    assert.equal(send.disabled, true);

    await context.sendAiWorkspaceQuestion(
      "This incomplete recording must not submit"
    );
    assert.equal(queryRequests, 0);

    controllerOptions.onStateChange({
      state: "transcribing",
      message: "Transcribing..."
    });
    assert.equal(
      microphone.attributes.get("aria-label"),
      "Transcribing recording"
    );
    assert.equal(microphone.disabled, true);

    const transcript =
      "Compare bookings this year sa last year.";
    controllerOptions.onTranscript(transcript);
    assert.equal(input.value, transcript);
    assert.equal(queryRequests, 0);
    assert.ok(inputFocuses > 0);

    input.value = `${input.value} Please show a chart.`;
    assert.match(input.value, /Please show a chart/);

    controllerBusy = false;
    controllerOptions.onStateChange({
      state: "idle",
      message: ""
    });
    assert.equal(send.disabled, false);
    assert.equal(microphone.disabled, false);

    controllerOptions.onTranscript(
      "x".repeat(1005)
    );
    assert.equal(input.value.length, 1000);
    assert.match(error.textContent, /exceeded 1,000/i);

    context.setAiWorkspaceLoading(true);
    assert.equal(microphone.disabled, true);
    assert.equal(send.disabled, true);
    await context.clearAiWorkspace();
    assert.equal(controllerCancels, 1);
    assert.equal(queryRequests, 0);

    windowListeners.get("pagehide")();
    assert.equal(controllerCancels, 2);
  }
);

test(
  "leaving the AI Agent page cancels voice input before loading another page",
  () => {
    const routing = read(
      "public/js/admin/features/ops-routing.js"
    );
    let cancelCalls = 0;
    let dashboardLoads = 0;

    const context = vm.createContext({
      appState: {
        adminUser: { id: 1 },
        currentPage: "ai-workspace",
        data: {
          bookings: [],
          packages: [],
          services: [],
          inventory: [],
          transactions: [],
          salesOrders: [],
          customers: [],
          requests: [],
          insights: null,
          insightSnapshots: [],
          aiUsage: null,
          logs: []
        }
      },
      cancelAiWorkspaceVoiceInput() {
        cancelCalls += 1;
      },
      canManageCustomerMedia() { return true; },
      resetVideoStudioState() {},
      $all() { return []; },
      $() { return null; },
      setText() {},
      document: {
        addEventListener() {},
        getElementById() {
          return {
            dataset: {
              title: "Dashboard",
              crumb: "Dashboard"
            }
          };
        }
      },
      window: {
        location: { pathname: "/admin" },
        history: { replaceState() {} }
      },
      loadDashboard() {
        dashboardLoads += 1;
      },
      loadBookings() {},
      renderBookings() {},
      loadPackages() {},
      renderPackages() {},
      loadInventoryAndServices() {},
      renderServices() {},
      renderInventory() {},
      renderShopItems() {},
      loadTransactions() {},
      renderTransactions() {},
      loadCustomers() {},
      loadCustomerMediaPage() {},
      loadRequests() {},
      renderRequests() {},
      renderAiWorkspace() {},
      loadVideoStudioPage() {},
      loadInsights() {},
      renderInsights() {},
      loadInsightSnapshots() {},
      renderInsightSnapshots() {},
      loadAiUsage() {},
      renderAiUsage() {},
      loadActivityLogs() {},
      renderAdminAccountPages() {},
      renderSettings() {},
      resetFilters() {},
      updateBookingTabs() {},
      renderTransactions() {},
      requestAnimationFrame(callback) {
        callback();
      },
      asArray(value) {
        return Array.isArray(value) ? value : [];
      },
      console
    });

    vm.runInContext(routing, context);
    context.showPage("dashboard");

    assert.equal(cancelCalls, 1);
    assert.equal(dashboardLoads, 1);
    assert.equal(
      context.appState.currentPage,
      "dashboard"
    );
  }
);
