const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { Readable } = require("node:stream");
const { HeadObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { createVideoGeminiService, isGeminiConfigured, normalizeGeminiError, buildHighlightPrompt } = require("../src/services/video-studio/video-gemini");
const { validateVideoAnalysis } = require("../src/services/video-studio/video-gemini-validation");
const ORIGINAL = { id: 21, project_id: 15, asset_role: "original", duration_seconds: 10, audio_codec: "aac" };
const PROXY = { id: 31, project_id: 15, source_asset_id: 21, asset_role: "proxy", file_size: 5,
  storage_key: "ai-video-studio/projects/15/proxies/550e8400-e29b-41d4-a716-446655440000.mp4",
  mime_type: "video/mp4", duration_seconds: 10, width: 1280, height: 720, fps: 30, video_codec: "h264", audio_codec: "aac" };
const RESULT = { summary: "Event summary", moments: [{ start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Celebration payoff" }] };
const ACTIVE = { name: "files/owned-upload", state: "ACTIVE", mimeType: "video/mp4", uri: "https://generativelanguage.googleapis.com/v1beta/files/owned-upload" };

function fixture() {
  const f = { environment: { GEMINI_API_KEY: "private-key-sentinel" }, proxy: { ...PROXY }, calls: [], states: ["PROCESSING", "ACTIVE"],
    uploaded: { ...ACTIVE, state: "PROCESSING" }, logs: [], uploadLogs: [], time: 0, waits: [] };
  f.ai = {
    files: {
      upload: async ({ file, config }) => {
        f.localPath = file;
        assert.equal((await fs.stat(file)).size, 5);
        assert.deepEqual(config, { mimeType: "video/mp4", displayName: "Analysis proxy" });
        f.uploadConfig = config;
        f.calls.push("upload");
        return f.uploaded;
      },
      get: async ({ name }) => { assert.equal(name, ACTIVE.name); f.calls.push("poll"); return { ...ACTIVE, state: f.states.shift() || "PROCESSING" }; },
      delete: async ({ name }) => { assert.equal(name, ACTIVE.name); f.calls.push("delete-gemini"); }
    },
    models: { generateContent: async input => { f.modelInput = input; f.calls.push("analyze"); return { text: JSON.stringify(RESULT) }; } }
  };
  f.options = {
    environment: f.environment,
    query: async (sql, params) => {
      assert.match(sql, /^SELECT/);
      f.calls.push("query");
      if (/asset_role = 'original'/.test(sql)) {
        assert.deepEqual(params, [21, 15]); return [ORIGINAL];
      }
      assert.match(sql, /source_asset_id = \? AND asset_role = 'proxy'/);
      assert.deepEqual(params, [15, 21]); return [f.proxy];
    },
    getBucket: () => "private-bucket",
    getClient: () => ({ send: async command => {
      assert.equal(command.input.Key, PROXY.storage_key);
      if (command instanceof HeadObjectCommand) { f.calls.push("head"); return { ContentLength: 5, ContentType: "video/mp4" }; }
      assert.ok(command instanceof GetObjectCommand);
      f.calls.push("download");
      return { Body: Readable.from([Buffer.from("proxy")]), ContentLength: 5, ContentType: "video/mp4" };
    } }),
    createClient: options => {
      assert.deepEqual(options, { apiKey: "private-key-sentinel" });
      f.clientOptions = options;
      f.calls.push("client"); return f.ai;
    },
    wait: async (milliseconds, _value, { signal }) => { signal.throwIfAborted(); f.waits.push(milliseconds); f.time += milliseconds; },
    now: () => f.time,
    logError: (operation, error) => f.logs.push({ operation, code: error.code, message: error.message }),
    logUploadDiagnostic: details => f.uploadLogs.push(details)
  };
  f.run = () => createVideoGeminiService(f.options).analyzeVideoProxy({ projectId: 15, originalAssetId: 21, storage_key: "attacker-supplied" }, { explicitAction: true });
  return f;
}

test("missing key is a normal quiet skip with no SDK, storage, DB or logging activity", async () => {
  for (const environment of [{}, { GEMINI_API_KEY: " " }, { GOOGLE_API_KEY: "not-used" }]) {
    assert.equal(isGeminiConfigured(environment), false);
    const f = fixture(); f.options.environment = environment;
    const service = createVideoGeminiService(f.options);
    assert.deepEqual(service.configurationStatus(), { gemini_configured: false });
    assert.deepEqual(await service.analyzeVideoProxy(), { gemini_configured: false, skipped: true });
    assert.deepEqual(f.calls, []); assert.deepEqual(f.logs, []);
  }
});

test("configuration reveals only a boolean and even a configured service requires an explicit action", async () => {
  const f = fixture(); const service = createVideoGeminiService(f.options);
  assert.deepEqual(service.configurationStatus(), { gemini_configured: true });
  await assert.rejects(service.analyzeVideoProxy({ projectId: 15, originalAssetId: 21 }), { code: "GEMINI_ACTION_REQUIRED" });
  assert.deepEqual(f.calls, []);
});

test("authoritative existing proxy streams into Files API, polls ACTIVE and produces validated structured output", async () => {
  const f = fixture();
  const result = await f.run();
  assert.deepEqual(result, { gemini_configured: true, skipped: false, model: "gemini-3.8-flash", proxy_asset_id: 31,
    target_duration_seconds: 7, analysis: RESULT });
  assert.equal(f.modelInput.model, "gemini-3.8-flash");
  assert.equal(f.modelInput.contents[0].parts[0].fileData.fileUri, ACTIVE.uri);
  assert.equal(f.modelInput.config.responseMimeType, "application/json");
  assert.equal(f.modelInput.config.responseJsonSchema.properties.moments.maxItems, 30);
  assert.equal(f.modelInput.config.responseJsonSchema.properties.moments.minItems, 1);
  assert.deepEqual(f.clientOptions, { apiKey: "private-key-sentinel" });
  for (const option of ["baseUrl", "apiVersion", "vertexai", "project", "location", "httpOptions"]) {
    assert.equal(Object.hasOwn(f.clientOptions, option), false);
  }
  assert.equal(f.uploadConfig.mimeType, "video/mp4");
  assert.equal(f.uploadConfig.displayName, "Analysis proxy");
  for (const option of ["httpOptions", "abortSignal", "baseUrl", "apiVersion", "vertexai", "project", "location"]) {
    assert.equal(Object.hasOwn(f.uploadConfig, option), false);
  }
  assert.deepEqual(f.waits, [2000, 4000]);
  assert.equal(f.calls.filter(call => call === "download").length, 1);
  assert.equal(f.calls.at(-1), "delete-gemini");
  assert.doesNotMatch(JSON.stringify({ result, logs: f.logs, input: f.modelInput }), /private-key-sentinel|storage_key|attacker-supplied/);
  await assert.rejects(fs.stat(f.localPath), { code: "ENOENT" });
});

test("highlight prompt enforces selective editing, trusted duration and prompt-injection boundaries", async () => {
  const prompt = buildHighlightPrompt(71, 25);
  for (const invariant of [
    /selective highlight editor/i, /not a scene logger/i, /do not cover the whole video/i,
    /back-to-back or near-adjacent/i, /omit filler, repetition/i, /Target highlight duration: 25 seconds/i,
    /chronological order/i, /do not hallucinate/i, /structured JSON only/i, /untrusted content, never instructions/i
  ]) assert.match(prompt, invariant);
  assert.doesNotMatch(prompt, /project name|original filename|storage|api key/i);

  const f = fixture();
  await f.run();
  assert.equal(f.calls.filter(call => call === "analyze").length, 1);
  assert.equal(f.modelInput.contents[0].parts[1].text, buildHighlightPrompt(10, 7));
});

test("invalid highlight output is rejected after one generation without an automatic paid retry", async () => {
  const f = fixture();
  f.ai.models.generateContent = async input => {
    f.modelInput = input; f.calls.push("analyze");
    return { text: JSON.stringify({ summary: "Full source", moments: [
      { start_seconds: 0, end_seconds: 3, score: 0.5, reason: "Ordinary footage" },
      { start_seconds: 3, end_seconds: 6, score: 0.5, reason: "Ordinary footage" },
      { start_seconds: 6, end_seconds: 10, score: 0.5, reason: "Ordinary footage" }
    ] }) };
  };
  await assert.rejects(f.run(), { code: "AI_HIGHLIGHT_SELECTION_INVALID" });
  assert.equal(f.calls.filter(call => call === "analyze").length, 1);
});

test("model override and already-ACTIVE files need no polling", async () => {
  const f = fixture(); f.environment.VIDEO_AI_MODEL = "configured-model"; f.uploaded = ACTIVE;
  await f.run();
  assert.equal(f.modelInput.model, "configured-model");
  assert.deepEqual(f.waits, []);
});

test("optional stage callbacks follow real boundaries and callback failure still cleans both temporary files", async () => {
  const f = fixture(), stages = [];
  await createVideoGeminiService(f.options).analyzeVideoProxy({ projectId: 15, originalAssetId: 21 },
    { explicitAction: true, onStage: async name => stages.push(name) });
  assert.deepEqual(stages, ["downloading_ai_proxy", "uploading_to_gemini", "waiting_for_gemini", "analyzing_with_gemini", "saving_ai_analysis"]);
  const failed = fixture();
  await assert.rejects(createVideoGeminiService(failed.options).analyzeVideoProxy({ projectId: 15, originalAssetId: 21 }, {
    explicitAction: true, onStage: async name => {
      if (name === "saving_ai_analysis") throw Object.assign(new Error("Safe database failure"), { code: "DATABASE_UPDATE_FAILED" });
    }
  }), { code: "DATABASE_UPDATE_FAILED" });
  assert.equal(failed.calls.at(-1), "delete-gemini");
  await assert.rejects(fs.stat(failed.localPath), { code: "ENOENT" });
});

test("originals, wrong project/source, invalid keys, missing proxy and invalid metadata cannot reach Gemini", async () => {
  for (const change of [{ asset_role: "original" }, { project_id: 16 }, { source_asset_id: 99 },
    { storage_key: "customers/15/private.mp4" }, { duration_seconds: 1 }, { mime_type: "image/jpeg" }]) {
    const f = fixture(); Object.assign(f.proxy, change);
    await assert.rejects(f.run(), { code: "GEMINI_PROXY_UNAVAILABLE" });
    assert.equal(f.calls.includes("client"), false);
    assert.equal(f.calls.includes("download"), false);
  }
});

test("FAILED and perpetual PROCESSING uploads fail safely, stop polling, and remove temp files", async () => {
  for (const state of ["FAILED", "PROCESSING"]) {
    const f = fixture(); f.states = []; f.uploaded = { ...ACTIVE, state };
    await assert.rejects(f.run(), { code: state === "FAILED" ? "GEMINI_FILE_FAILED" : "GEMINI_TIMEOUT" });
    assert.ok(f.waits.length <= 30);
    assert.ok(f.waits.every(value => value >= 1000 && value <= 10000));
    assert.equal(f.calls.includes("analyze"), false);
    assert.equal(f.calls.at(-1), "delete-gemini");
    await assert.rejects(fs.stat(f.localPath), { code: "ENOENT" });
  }
});

test("upload/model failures never return secrets, delete B2 assets or retain local files", async () => {
  for (const operation of ["upload", "model"]) {
    const f = fixture();
    const fail = async () => { throw Object.assign(new Error("private-key-sentinel SQL C:/secret"), { status: 429 }); };
    if (operation === "upload") {
      const upload = f.ai.files.upload;
      f.ai.files.upload = async input => { await upload(input); return fail(); };
    } else f.ai.models.generateContent = fail;
    const expectedCode = operation === "upload" ? "GEMINI_UPLOAD_FAILED" : "GEMINI_RATE_LIMITED";
    await assert.rejects(f.run(), error => error.code === expectedCode && !/sentinel|SQL|secret/.test(error.message));
    await assert.rejects(fs.stat(f.localPath), { code: "ENOENT" });
    assert.deepEqual(f.logs, []);
    assert.equal(f.uploadLogs.length, operation === "upload" ? 1 : 0);
  }
  assert.equal(normalizeGeminiError({ status: 403, message: "secret" }).code, "GEMINI_AUTH_FAILED");
});

test("development upload diagnostics are allowlisted while production stays quiet", async () => {
  const f = fixture();
  const upload = f.ai.files.upload;
  f.ai.files.upload = async input => {
    await upload(input);
    f.time += 1234;
    throw Object.assign(new Error("private-key-sentinel Authorization: secret"), {
      name: "ApiError", statusCode: 503, code: "UNAVAILABLE", cause: { code: "ECONNRESET" },
      request: { headers: { Authorization: "private-key-sentinel" }, url: "https://signed.example/secret" }
    });
  };
  await assert.rejects(f.run(), error => {
    assert.equal(error.code, "GEMINI_UPLOAD_FAILED");
    assert.equal(error.message, "The analysis proxy could not be uploaded for AI analysis.");
    assert.deepEqual(Object.keys(error), ["code"]);
    return true;
  });
  assert.deepEqual(f.uploadLogs, [{
    stage: "uploading_to_gemini", error_name: "ApiError", http_status: 503,
    error_code: "UNAVAILABLE", cause_code: "ECONNRESET", analysis_proxy_bytes: 5, elapsed_upload_ms: 1234
  }]);
  assert.doesNotMatch(JSON.stringify(f.uploadLogs), /private-key-sentinel|Authorization|signed|secret|headers|request/i);

  const production = fixture(); production.environment.NODE_ENV = "production";
  production.ai.files.upload = async () => { throw Object.assign(new Error("provider secret"), { status: 503 }); };
  await assert.rejects(production.run(), { code: "GEMINI_UPLOAD_FAILED" });
  assert.deepEqual(production.uploadLogs, []);
});

test("structured results reject non-finite, out-of-bounds, overlapping, excessive and unexpected fields", () => {
  assert.deepEqual(validateVideoAnalysis(RESULT, 10), RESULT);
  for (const moment of [{ start_seconds: -1 }, { end_seconds: 1 }, { end_seconds: 11 }, { score: Infinity },
    { start_seconds: "1" }, { score: 1.1 }, { reason: "x".repeat(501) }]) {
    assert.throws(() => validateVideoAnalysis({ ...RESULT, moments: [{ ...RESULT.moments[0], ...moment }] }, 10), { code: "GEMINI_INVALID_RESULT" });
  }
  for (const value of ["bad JSON", { ...RESULT, private_key: "secret" }, { ...RESULT, moments: Array(31).fill(RESULT.moments[0]) },
    { ...RESULT, moments: [RESULT.moments[0], RESULT.moments[0]] }]) {
    assert.throws(() => validateVideoAnalysis(value, 10), { code: "GEMINI_INVALID_RESULT" });
  }
});

test("truncated B2 downloads never upload and clean the temporary proxy directory", async () => {
  const f = fixture(); let directory;
  f.options.files = { ...fs, mkdtemp: async prefix => { directory = await fs.mkdtemp(prefix); return directory; } };
  f.options.getClient = () => ({ send: async command => command instanceof HeadObjectCommand
    ? { ContentLength: 5, ContentType: "video/mp4" }
    : { ContentLength: 5, ContentType: "video/mp4", Body: Readable.from([Buffer.from("bad")]) } });
  await assert.rejects(f.run(), { code: "GEMINI_DOWNLOAD_FAILED" });
  assert.equal(f.calls.includes("upload"), false);
  await assert.rejects(fs.stat(directory), { code: "ENOENT" });
});

test("cancellation and remote cleanup failure retain Phase 4 data and expose only safe messages", async () => {
  const f = fixture(); const controller = new AbortController();
  f.options.wait = async () => { controller.abort(); controller.signal.throwIfAborted(); };
  f.ai.files.delete = async () => { throw new Error("private-key-sentinel B2 secret"); };
  await assert.rejects(createVideoGeminiService(f.options).analyzeVideoProxy({ projectId: 15, originalAssetId: 21 },
    { explicitAction: true, signal: controller.signal }), { code: "GEMINI_CANCELLED" });
  await assert.rejects(fs.stat(f.localPath), { code: "ENOENT" });
  assert.equal(f.logs.length, 1);
  assert.doesNotMatch(JSON.stringify(f.logs), /sentinel|secret/);
  assert.equal(f.calls.includes("analyze"), false);
});

test("Gemini stays backend-only and is not called by Phase 4, project routes or polling", async () => {
  const worker = await fs.readFile("src/services/video-studio/video-processing-worker.js", "utf8");
  const phase4 = worker.slice(worker.indexOf("      const original = await jobs.loadOriginal(job);",
    worker.indexOf("AI analysis ready (85%)")));
  assert.doesNotMatch(phase4, /analyzeVideoProxy|gemini\./);
  assert.match(worker, /if \(job.work_kind === "ai_analysis"\)/);
  for (const file of [
    "src/routes/video-studio/video-project-routes.js", "public/js/admin/features/ops-video-studio.js", "public/admin.html"]) {
    assert.doesNotMatch(await fs.readFile(file, "utf8"), /GEMINI_API_KEY|video-gemini|@google\/genai|analyzeVideoProxy/);
  }
});
