const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { downloadVideoOriginal } = require("../src/services/video-studio/video-original-download");
const { createVideoProcessingWorker, mapHighlightRenderProgress } = require("../src/services/video-studio/video-processing-worker");
const { parseVideoProbeOutput } = require("../src/services/video-studio/video-probe");
const { videoProcessingError } = require("../src/services/video-studio/video-processing-errors");

const ORIGINAL = {
  id: 21, project_id: 15, asset_role: "original", file_size: 1024, mime_type: "video/mp4", extension: "mp4",
  storage_key: "ai-video-studio/projects/15/originals/550e8400-e29b-41d4-a716-446655440000.mp4", created_by: 1
};
const METADATA = { duration_seconds: 10, width: 1920, height: 1080, fps: 30, video_codec: "h264", audio_codec: null };
const JOB = { id: 1, project_id: 15, original_asset_id: 21, target_duration_seconds: 7, attempt_count: 1 };

async function tempDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-probe-test-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("partyshop-probe-test-"));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return directory;
}

function fixture() {
  const f = { claimed: false, stages: [], successes: [], failures: [], logs: [], paths: [] };
  f.jobs = {
    async claim() { if (f.claimed) return null; f.claimed = true; return { ...JOB }; },
    async loadOriginal(job) { assert.equal(job.original_asset_id, ORIGINAL.id); return { ...ORIGINAL }; },
    async stage(_job, name, progress) { f.stages.push([name, progress]); },
    async saveMetadata(job, original, metadata) { f.successes.push({ job, original, metadata }); },
    async finishProxy(_job, _original, _proxy, options) { f.ready = true; f.finishProxyOptions = options; },
    async fail(job, stage, error) { f.failures.push({ job, stage, error }); }
  };
  f.options = {
    jobs: f.jobs,
    gemini: {
      configurationStatus() { assert.fail("Phase 4 must not consult Gemini"); },
      analyzeVideoProxy() { assert.fail("Phase 4 must not invoke Gemini"); }
    },
    proxies: { async findValid() { return null; }, prepare: (original, metadata) => ({ ...metadata, project_id: original.project_id }),
      async upload() {}, async verify() { return true; }, async remove() { f.removed = true; } },
    async generateProxy(originalPath, proxyPath) { assert.equal(originalPath, f.paths[0]); f.paths.push(proxyPath); await fs.writeFile(proxyPath, "proxy"); },
    async validateProxy() { return { ...METADATA, width: 1280, height: 720, file_size: 5 }; },
    async download(original, filePath) {
      assert.equal(original.storage_key, ORIGINAL.storage_key);
      f.paths.push(filePath);
      await fs.writeFile(filePath, "small test video");
    },
    async probe(filePath) { assert.ok((await fs.stat(filePath)).isFile()); return { ...METADATA }; },
    logError(operation, error) { f.logs.push({ operation, error }); },
    logInfo(message) { f.logs.push(message); }
  };
  return f;
}

function aiFixture() {
  const f = fixture();
  f.jobs.claim = async () => { if (f.claimed) return null; f.claimed = true; return { ...JOB, work_kind: "ai_analysis" }; };
  f.context = { project_id: 15, original_asset_id: 21, proxy_asset_id: 31, model: "test-model",
    duration: 10, target_duration_seconds: 7 };
  f.jobs.analysisContext = async () => f.context;
  f.events = [];
  f.jobs.finishAnalysis = async (_job, options) => { f.finishAnalysisOptions = options; f.events.push("ready"); };
  f.options.analyses = {
    read: async () => f.saved || null,
    save: async (context, analysis) => { assert.deepEqual(context, f.context); assert.deepEqual(analysis, { summary: "Event", moments: [] }); f.events.push("saved"); }
  };
  f.options.gemini = {
    configurationStatus: () => ({ gemini_configured: f.configured !== false }),
    analyzeVideoProxy: async (input, options) => {
      assert.deepEqual(input, { projectId: 15, originalAssetId: 21, targetDurationSeconds: 7 });
      assert.equal(options.explicitAction, true);
      f.events.push("gemini");
      for (const stage of ["downloading_ai_proxy", "uploading_to_gemini", "waiting_for_gemini", "analyzing_with_gemini", "saving_ai_analysis"]) await options.onStage(stage);
      return { gemini_configured: true, skipped: false, model: "test-model", proxy_asset_id: 31,
        target_duration_seconds: 7, analysis: { summary: "Event", moments: [] } };
    }
  };
  for (const operation of ["download", "probe", "generateProxy", "validateProxy"]) f.options[operation] = async () => assert.fail(`AI called Phase 4 ${operation}`);
  return f;
}

function renderFixture() {
  const f = fixture();
  f.original = { ...ORIGINAL, ...METADATA };
  f.plan = { moments: [{ start_seconds: 1, end_seconds: 8, duration_seconds: 7 }], target_duration_seconds: 7 };
  f.context = { project_id: 15, original_asset_id: 21, proxy_asset_id: 31, model: "test-model",
    duration: 10, target_duration_seconds: 7 };
  f.events = [];
  f.jobs.claim = async () => { if (f.claimed) return null; f.claimed = true; return { ...JOB, work_kind: "highlight_render" }; };
  f.jobs.loadOriginal = async () => { f.events.push("load-original"); return { ...f.original }; };
  f.jobs.highlightContext = async (original, options) => {
    assert.deepEqual(original, f.original);
    assert.equal(options.targetDurationSeconds, 7);
    f.events.push("saved-analysis");
    return { context: f.context, plan: f.plan, render_identity: "a".repeat(64) };
  };
  f.jobs.stage = async (_job, name, progress) => { f.stages.push([name, progress]); f.events.push(`stage:${name}:${progress}`); };
  f.jobs.finishHighlight = async (_job, original, asset, options) => {
    assert.equal(original.asset_role, "original");
    assert.equal(asset.asset_role, "edited");
    assert.deepEqual(options, { renderIdentity: "a".repeat(64), targetDurationSeconds: 7 });
    f.events.push("registered");
    f.finished = true;
  };
  f.options.configuration = { downloadTimeoutMs: 1000, ffmpegPath: "ffmpeg", ffprobePath: "ffprobe" };
  f.options.download = async (original, filePath) => {
    assert.equal(original.asset_role, "original");
    f.paths.push(filePath);
    f.events.push("downloaded-original");
    await fs.writeFile(filePath, "authoritative original");
  };
  f.options.renderHighlight = async (originalPath, outputPath, original, plan, options) => {
    assert.equal(originalPath, f.paths[0]);
    assert.equal(path.basename(originalPath), "original.mp4");
    assert.equal(path.basename(outputPath), "highlight.mp4");
    assert.deepEqual(original, f.original);
    assert.deepEqual(plan, f.plan);
    assert.doesNotMatch(JSON.stringify(plan), /summary|reason|score|proxy/);
    assert.equal(options.ffmpegPath, "ffmpeg");
    assert.equal(options.ffprobePath, "ffprobe");
    if (f.expectedSignal) assert.equal(options.signal, f.expectedSignal);
    f.paths.push(outputPath);
    f.events.push("rendered");
    await fs.writeFile(outputPath, "private highlight");
    for (const progress of [0, 15, 50, 99, 100]) await options.onProgress(progress);
    return { ...METADATA, duration_seconds: 7, file_size: 17 };
  };
  f.options.editedStorage = {
    prepare(original, metadata) {
      assert.equal(original.asset_role, "original");
      assert.equal(metadata.duration_seconds, 7);
      f.events.push("prepared-upload");
      return { ...metadata, project_id: 15, source_asset_id: 21, asset_role: "edited", mime_type: "video/mp4",
        storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440000.mp4" };
    },
    async upload(_asset, outputPath) { assert.equal(outputPath, f.paths[1]); f.events.push("uploaded"); },
    async remove() { f.removedEdited = (f.removedEdited || 0) + 1; f.events.push("removed-upload"); }
  };
  f.options.gemini = {
    configurationStatus() { assert.fail("highlight render must not consult Gemini"); },
    analyzeVideoProxy() { assert.fail("highlight render must not invoke Gemini"); }
  };
  f.options.analyses = { read() { assert.fail("worker must use the trusted jobs highlight context"); } };
  for (const operation of ["probe", "generateProxy", "validateProxy"]) {
    f.options[operation] = async () => assert.fail(`highlight render called Phase 4 ${operation}`);
  }
  return f;
}

test("explicit AI worker reuses proxy, advances truthfully and saves before terminal success", async () => {
  const f = aiFixture();
  await createVideoProcessingWorker(f.options).runOnce();
  assert.deepEqual(f.events, ["gemini", "saved", "ready"]);
  assert.deepEqual(f.stages.slice(0, 5), [["downloading_ai_proxy", 78], ["uploading_to_gemini", 80], ["waiting_for_gemini", 82], ["analyzing_with_gemini", 84], ["saving_ai_analysis", 84]]);
  assert.deepEqual(f.failures, []); assert.equal(f.removed, undefined); assert.equal(f.ready, undefined);
  assert.deepEqual(f.finishAnalysisOptions, { continueAutoEdit: true });
});
test("worker reuses an already saved artifact without spending Gemini credits", async () => {
  const f = aiFixture(); f.saved = { analysis: {} };
  await createVideoProcessingWorker(f.options).runOnce();
  assert.deepEqual(f.events, ["ready"]);
});
test("explicit reanalysis always calls Gemini, saves a new selection, and never reuses the previous artifact", async () => {
  const f = aiFixture();
  f.saved = { analysis: { summary: "Previous selection", moments: [] } };
  f.jobs.claim = async () => {
    if (f.claimed) return null;
    f.claimed = true;
    return { ...JOB, work_kind: "ai_reanalysis" };
  };
  f.options.analyses.read = async () => assert.fail("reanalysis must not read/reuse the saved selection");
  await createVideoProcessingWorker(f.options).runOnce();
  assert.deepEqual(f.events, ["gemini", "saved", "ready"]);
  assert.deepEqual(f.stages.slice(0, 5), [
    ["downloading_ai_proxy_for_reanalysis", 78],
    ["uploading_to_gemini_for_reanalysis", 80],
    ["waiting_for_gemini_reanalysis", 82],
    ["analyzing_with_gemini_reanalysis", 84],
    ["saving_ai_reanalysis", 84]
  ]);
  assert.ok(f.logs.some(entry => typeof entry === "string" && entry.includes("new AI highlight selection")));
  assert.equal(f.finished, undefined);
  assert.equal(f.removedEdited, undefined);
  assert.deepEqual(f.finishAnalysisOptions, { continueAutoEdit: true });
});
test("missing key, Gemini failure and storage failure fail only AI without deleting Phase 4 data", async () => {
  for (const code of ["GEMINI_NOT_CONFIGURED", "GEMINI_AUTH_FAILED", "GEMINI_RATE_LIMITED", "GEMINI_UPLOAD_FAILED", "GEMINI_INVALID_RESULT", "AI_ANALYSIS_STORAGE_FAILED"]) {
    const f = aiFixture();
    if (code === "GEMINI_NOT_CONFIGURED") f.configured = false;
    else {
      const fail = async () => { throw Object.assign(new Error("secret SQL private-key"), { code }); };
      if (code === "AI_ANALYSIS_STORAGE_FAILED") f.options.analyses.save = fail;
      else f.options.gemini.analyzeVideoProxy = fail;
    }
    await createVideoProcessingWorker(f.options).runOnce();
    assert.equal(f.events.includes("ready"), false);
    assert.equal(f.failures[0].error.code, code);
    assert.doesNotMatch(f.failures[0].error.message, /secret|SQL|private-key/);
    assert.equal(f.removed, undefined);
  }
});
test("AI cancellation cannot finish ready and concurrent runOnce cannot claim another heavy job", async () => {
  const f = aiFixture(), controller = new AbortController(); let release;
  f.options.gemini.analyzeVideoProxy = async () => new Promise(resolve => { release = resolve; });
  const worker = createVideoProcessingWorker(f.options);
  const running = worker.runOnce({ signal: controller.signal });
  while (!release) await new Promise(resolve => setImmediate(resolve));
  assert.equal(await worker.runOnce(), false);
  controller.abort();
  release({ gemini_configured: true, model: "test-model", proxy_asset_id: 31,
    target_duration_seconds: 7, analysis: { summary: "Event", moments: [] } });
  await running;
  assert.equal(f.events.includes("ready"), false);
  assert.equal(f.failures[0].error.code, "GEMINI_CANCELLED");
});

test("highlight render downloads the original, renders saved timestamps and registers only after private upload", async () => {
  const f = renderFixture();
  const controller = new AbortController();
  f.expectedSignal = controller.signal;
  assert.equal(await createVideoProcessingWorker(f.options).runOnce({ signal: controller.signal }), true);
  assert.deepEqual(f.stages, [["downloading_original_for_render", 87], ["rendering_highlight", 90],
    ["rendering_highlight", 91], ["rendering_highlight", 93], ["rendering_highlight", 96],
    ["validating_highlight", 97], ["uploading_edited_video", 98], ["registering_edited_video", 99]]);
  assert.ok(f.events.indexOf("downloaded-original") < f.events.indexOf("rendered"));
  assert.ok(f.events.indexOf("rendered") < f.events.indexOf("uploaded"));
  assert.ok(f.events.indexOf("uploaded") < f.events.indexOf("registered"));
  assert.equal(f.finished, true);
  assert.equal(f.removedEdited, undefined);
  assert.match(path.basename(path.dirname(f.paths[0])), /^partyshop-video-highlight-/);
  for (const filePath of f.paths) await assert.rejects(fs.stat(filePath), { code: "ENOENT" });
  assert.ok(f.logs.some(item => typeof item === "string" && item.includes("final highlight ready (100%)")));
});

test("highlight progress is bounded, monotonic-friendly and reserves completion for registration", () => {
  assert.deepEqual([-1, NaN, Infinity, 101].map(mapHighlightRenderProgress), [null, null, null, null]);
  assert.equal(mapHighlightRenderProgress(0), 90);
  assert.equal(mapHighlightRenderProgress(50), 93);
  assert.equal(mapHighlightRenderProgress(99.99), 96);
  assert.equal(mapHighlightRenderProgress(100), 97);
});

test("highlight failures clean only their new upload and never finish ready", async () => {
  for (const mode of ["download", "render", "validation", "upload", "verification", "register"]) {
    const f = renderFixture();
    if (mode === "download") f.options.download = async () => { throw new Error("B2 credential"); };
    if (mode === "render") f.options.renderHighlight = async () => { throw new Error("ffmpeg private path"); };
    if (mode === "validation") f.options.renderHighlight = async () => { throw videoProcessingError("INVALID_EDITED_VIDEO"); };
    if (mode === "upload") f.options.editedStorage.upload = async () => { throw new Error("B2 credential"); };
    if (mode === "verification") f.options.editedStorage.upload = async () => { throw videoProcessingError("EDITED_VERIFICATION_FAILED"); };
    if (mode === "register") f.jobs.finishHighlight = async () => { throw new Error("SQL password"); };
    await createVideoProcessingWorker(f.options).runOnce();
    assert.equal(f.finished, undefined);
    assert.equal(f.failures.length, 1);
    assert.equal(f.failures[0].error.code, { download: "B2_DOWNLOAD_FAILED", render: "HIGHLIGHT_RENDER_FAILED",
      validation: "INVALID_EDITED_VIDEO", upload: "EDITED_UPLOAD_FAILED",
      verification: "EDITED_VERIFICATION_FAILED", register: "DATABASE_UPDATE_FAILED" }[mode]);
    assert.equal(f.removedEdited || 0, ["upload", "verification", "register"].includes(mode) ? 1 : 0);
    assert.doesNotMatch(f.failures[0].error.message, /credential|password|SQL|ffmpeg private path/);
    for (const filePath of f.paths) await assert.rejects(fs.stat(filePath), { code: "ENOENT" });
  }
});

test("Phase 6B rejects a proxy before creating paths or calling the renderer", async () => {
  const f = renderFixture();
  f.jobs.loadOriginal = async () => ({ ...f.original, asset_role: "proxy" });
  let rendered = false;
  f.options.renderHighlight = async () => { rendered = true; };
  await createVideoProcessingWorker(f.options).runOnce();
  assert.equal(rendered, false);
  assert.equal(f.paths.length, 0);
  assert.equal(f.failures[0].error.code, "INVALID_ORIGINAL_ASSET");
});

test("highlight cancellation removes temporary files without uploading or marking ready", async () => {
  const f = renderFixture();
  const controller = new AbortController();
  f.options.renderHighlight = async (_input, outputPath) => {
    f.paths.push(outputPath);
    await fs.writeFile(outputPath, "partial");
    controller.abort();
    throw videoProcessingError("WORKER_STOPPED");
  };
  await createVideoProcessingWorker(f.options).runOnce({ signal: controller.signal });
  assert.equal(f.finished, undefined);
  assert.equal(f.removedEdited, undefined);
  assert.equal(f.events.includes("uploaded"), false);
  assert.equal(f.failures[0].error.code, "WORKER_STOPPED");
  for (const filePath of f.paths) await assert.rejects(fs.stat(filePath), { code: "ENOENT" });
});

test("B2 original download uses the authoritative key and a streaming pipeline with backpressure", async t => {
  const directory = await tempDirectory(t);
  let chunks = 0;
  const body = Readable.from((async function* () {
    for (let i = 0; i < 16; i++) { chunks++; yield Buffer.alloc(64, i); }
  })());
  body.transformToByteArray = () => { throw new Error("whole video buffering is forbidden"); };
  const filePath = path.join(directory, "original.mp4");
  await downloadVideoOriginal(ORIGINAL, filePath, {
    getBucket: () => "private-bucket",
    getClient: () => ({ async send(command, options) {
      assert.ok(command instanceof GetObjectCommand);
      assert.deepEqual(command.input, { Bucket: "private-bucket", Key: ORIGINAL.storage_key });
      assert.ok(options.abortSignal);
      return { Body: body, ContentLength: 1024, ContentType: "video/mp4" };
    } })
  });
  assert.equal(chunks, 16);
  assert.equal((await fs.stat(filePath)).size, 1024);
});

test("download rejects arbitrary DB paths, B2 errors, wrong MIME/length and truncated or excessive streams", async t => {
  const directory = await tempDirectory(t);
  let count = 0;
  const options = body => ({
    getBucket: () => "private",
    getClient: () => ({ async send() { return { Body: body, ContentLength: 1024, ContentType: "video/mp4" }; } })
  });
  await assert.rejects(downloadVideoOriginal({ ...ORIGINAL, storage_key: "../../secret" }, path.join(directory, "bad"), {
    getClient() { throw new Error("must not reach B2"); }
  }), error => error.code === "INVALID_ORIGINAL_ASSET");
  for (const size of [1, 2048]) {
    await assert.rejects(downloadVideoOriginal(ORIGINAL, path.join(directory, `file-${count++}`), options(Readable.from([Buffer.alloc(size)]))),
      error => error.code === "B2_DOWNLOAD_FAILED");
  }
  const broken = Readable.from((async function* () { yield Buffer.alloc(1); throw new Error("credential details"); })());
  await assert.rejects(downloadVideoOriginal(ORIGINAL, path.join(directory, "broken"), options(broken)), error =>
    error.code === "B2_DOWNLOAD_FAILED" && !error.message.includes("credential"));
  for (const extra of [{ ContentType: "image/jpeg" }, { ContentLength: 2 }]) {
    const body = Readable.from([Buffer.alloc(1024)]);
    await assert.rejects(downloadVideoOriginal(ORIGINAL, path.join(directory, `bad-${count++}`), {
      getBucket: () => "private", getClient: () => ({ async send() {
        return { Body: body, ContentLength: 1024, ContentType: "video/mp4", ...extra };
      } })
    }), error => error.code === "B2_DOWNLOAD_FAILED");
    assert.equal(body.destroyed, true);
  }
  await assert.rejects(downloadVideoOriginal(ORIGINAL, path.join(directory, "missing", "file"), options(Readable.from([Buffer.alloc(1024)]))),
    error => error.code === "TEMP_FILE_FAILED");
});

test("worker enriches metadata, records phase progress and removes its private OS temp directory", async () => {
  const f = fixture();
  assert.equal(await createVideoProcessingWorker(f.options).runOnce(), true);
  assert.deepEqual(f.stages, [["downloading", 15], ["probing", 30], ["saving_metadata", 40],
    ["generating_proxy", 55], ["validating_proxy", 70], ["validating_proxy", 72], ["uploading_proxy", 73], ["uploading_proxy", 74]]);
  assert.equal(f.ready, true);
  assert.deepEqual(f.finishProxyOptions, { continueAutoEdit: true });
  assert.deepEqual(f.successes[0].metadata, METADATA);
  assert.equal(f.successes[0].original.storage_key, ORIGINAL.storage_key);
  assert.equal(Object.hasOwn(f.successes[0], "thumbnail"), false);
  assert.equal(f.failures.length, 0);
  assert.match(path.basename(path.dirname(f.paths[0])), /^partyshop-video-probe-/);
  assert.equal(path.dirname(path.dirname(f.paths[0])), path.resolve(os.tmpdir()));
  for (const filePath of f.paths) await assert.rejects(fs.stat(filePath), error => error.code === "ENOENT");
  await assert.rejects(fs.stat(path.dirname(f.paths[0])), error => error.code === "ENOENT");
  assert.ok(f.logs.some(item => typeof item === "string" && item.includes("temporary files removed")));
});

test("ffprobe, invalid metadata and DB save failures all clean the temporary file and persist safe failure state", async () => {
  for (const mode of ["probe", "metadata", "database", "download"]) {
    const f = fixture();
    if (mode === "probe") f.options.probe = async () => { throw videoProcessingError("FFPROBE_FAILED"); };
    if (mode === "metadata") f.options.probe = async () => parseVideoProbeOutput("not json");
    if (mode === "database") f.jobs.saveMetadata = async () => { throw new Error("SQL stack C:/secret"); };
    if (mode === "download") {
      const download = f.options.download;
      f.options.download = async (...args) => { await download(...args); throw new Error("B2 access secret"); };
    }
    await createVideoProcessingWorker(f.options).runOnce();
    assert.equal(f.successes.length, 0);
    assert.equal(f.failures.length, 1);
    assert.equal(f.failures[0].error.code, {
      probe: "FFPROBE_FAILED", metadata: "INVALID_VIDEO_METADATA", database: "DATABASE_UPDATE_FAILED", download: "B2_DOWNLOAD_FAILED"
    }[mode]);
    assert.equal(f.failures[0].stage, { probe: "probing", metadata: "probing", database: "saving_metadata", download: "downloading" }[mode]);
    assert.doesNotMatch(f.failures[0].error.message, /SQL|secret|stack/);
    await assert.rejects(fs.stat(f.paths[0]), error => error.code === "ENOENT");
  }
});

test("worker handles temp creation failure and cleanup errors without hiding the primary failure", async () => {
  const f = fixture();
  f.options.files = { ...fs, async mkdtemp() { throw new Error("no disk space C:/private"); } };
  await createVideoProcessingWorker(f.options).runOnce();
  assert.equal(f.failures[0].error.code, "TEMP_FILE_FAILED");
  const cleanup = fixture();
  cleanup.options.probe = async () => { throw videoProcessingError("INVALID_VIDEO"); };
  cleanup.options.files = { ...fs, async rm(directory, options) {
    await fs.rm(directory, options);
    throw new Error("simulated cleanup reporting failure C:/private");
  } };
  await createVideoProcessingWorker(cleanup.options).runOnce();
  assert.equal(cleanup.failures[0].error.code, "INVALID_VIDEO");
  assert.ok(cleanup.logs.some(row => row?.operation === "clean Video Studio temporary files"));
});

test("one worker instance never processes two heavy jobs simultaneously", async () => {
  const f = fixture();
  let ready;
  const entered = new Promise(resolve => { ready = resolve; });
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const download = f.options.download;
  f.options.download = async (...args) => { await download(...args); ready(); await paused; };
  const worker = createVideoProcessingWorker(f.options);
  const first = worker.runOnce();
  await entered;
  assert.equal(await worker.runOnce(), false);
  release();
  await first;
  assert.equal(f.successes.length, 1);
});

test("polling survives database/job errors and empty queues, stops claiming on shutdown", async () => {
  const f = fixture();
  const controller = new AbortController();
  let claims = 0;
  let waits = 0;
  f.jobs.claim = async () => {
    claims++;
    if (claims === 1) throw new Error("database unavailable password");
    if (claims === 2) return null;
    return { ...JOB };
  };
  f.options.wait = async milliseconds => {
    assert.equal(milliseconds, 5000);
    waits++;
    if (waits === 3) controller.abort();
  };
  const worker = createVideoProcessingWorker(f.options);
  await worker.run({ signal: controller.signal });
  assert.equal(claims, 3);
  assert.equal(f.successes.length, 1);
  assert.equal(await worker.runOnce({ signal: controller.signal }), false);
  assert.equal(claims, 3);
});

test("shutdown during work records interruption and removes the temporary video", async () => {
  const f = fixture();
  const controller = new AbortController();
  const download = f.options.download;
  f.options.download = async (...args) => { await download(...args); controller.abort(); throw videoProcessingError("WORKER_STOPPED"); };
  await createVideoProcessingWorker(f.options).runOnce({ signal: controller.signal });
  assert.equal(f.failures[0].error.code, "WORKER_STOPPED");
  await assert.rejects(fs.stat(f.paths[0]), error => error.code === "ENOENT");
  assert.equal(f.successes.length, 0);
});

test("existing verified proxy is reused without downloading or generating again", async () => {
  const f = fixture();
  f.options.proxies.findValid = async () => ({ id: 100 });
  await createVideoProcessingWorker(f.options).runOnce();
  assert.equal(f.ready, true);
  assert.equal(f.paths.length, 0);
  assert.equal(f.successes.length, 0);
  assert.equal(f.removed, undefined);
});

test("Phase 4 failures always clean both local files and clean only a newly uploaded proxy", async () => {
  for (const mode of ["generation", "validation", "upload", "verify", "register"]) {
    const f = fixture();
    const code = { generation: "FFMPEG_FAILED", validation: "INVALID_PROXY", upload: "PROXY_UPLOAD_FAILED",
      verify: "PROXY_VERIFICATION_FAILED", register: "PROXY_REGISTRATION_FAILED" }[mode];
    const fail = async () => { throw videoProcessingError(code); };
    if (mode === "generation") f.options.generateProxy = fail;
    if (mode === "validation") f.options.validateProxy = fail;
    if (mode === "upload") f.options.proxies.upload = fail;
    if (mode === "verify") f.options.proxies.verify = async () => false;
    if (mode === "register") f.jobs.finishProxy = fail;
    await createVideoProcessingWorker(f.options).runOnce();
    assert.equal(f.failures[0].error.code, code);
    assert.equal(f.ready, undefined);
    assert.equal(Boolean(f.removed), ["upload", "verify", "register"].includes(mode));
    for (const p of f.paths) await assert.rejects(fs.stat(p), { code: "ENOENT" });
  }
});

test("private upload is verified before registration and disk preflight fails before download", async () => {
  const f = fixture();
  const sequence = [];
  f.options.proxies.upload = async () => sequence.push("upload");
  f.options.proxies.verify = async () => { sequence.push("verify"); return true; };
  f.jobs.finishProxy = async () => sequence.push("register");
  await createVideoProcessingWorker(f.options).runOnce();
  assert.deepEqual(sequence, ["upload", "verify", "register"]);
  const lowDisk = fixture();
  lowDisk.options.files = { ...fs, statfs: async () => ({ bavail: 1, bsize: 4096 }) };
  await createVideoProcessingWorker(lowDisk.options).runOnce();
  assert.equal(lowDisk.failures[0].error.code, "TEMP_STORAGE_INSUFFICIENT");
  assert.equal(lowDisk.paths.length, 0);
});
