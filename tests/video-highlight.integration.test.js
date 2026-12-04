const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { probeVideoFile } = require("../src/services/video-studio/video-probe");
const { buildVideoHighlightPlan } = require("../src/services/video-studio/video-highlight-plan");
const { renderVideoHighlight } = require("../src/services/video-studio/video-highlight-renderer");
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { createVideoProcessingWorker } = require("../src/services/video-studio/video-processing-worker");
const execute = promisify(execFile);
const ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobePath = process.env.FFPROBE_PATH || "ffprobe";
const options = { shell: false, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 };

test("real original footage produces accurate chronological highlights with audio, silent and portrait sources", { timeout: 180000 }, async t => {
  try { await execute(ffmpegPath, ["-version"], options); await execute(ffprobePath, ["-version"], options); }
  catch (error) {
    if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) { t.skip("FFmpeg/ffprobe unavailable; set FFMPEG_PATH and FFPROBE_PATH to installed binaries."); return; }
    throw error;
  }
  for (const [size, audio] of [["1920x1080", true], ["360x640", false]]) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-video-highlight-"));
    const source = path.join(directory, "original.mp4"), output = path.join(directory, "highlight.mp4");
    try {
      // Three distinct source intervals let decoded pixels prove selection/order.
      const colors = ["red", "lime", "blue"].map((color, i) => `color=c=${color}:s=${size}:r=24:d=3[c${i}]`).join(";");
      await execute(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `${colors};[c0][c1][c2]concat=n=3:v=1:a=0`,
        ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []), "-t", "9",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...(audio ? ["-c:a", "aac"] : []), source], options);
      const hash = async () => createHash("sha256").update(await fs.readFile(source)).digest("hex");
      const before = await hash();
      const original = { ...await probeVideoFile(source, { ffprobePath, includeStreamSelection: true }), asset_role: "original" };
      const plan = buildVideoHighlightPlan({ summary: "Synthetic test only", moments: [
        { start_seconds: 5, end_seconds: 7.5, score: 1, reason: "Test" },
        { start_seconds: 1, end_seconds: 3, score: 0.5, reason: "Test" }
      ] }, original.duration_seconds);
      const result = await renderVideoHighlight(source, output, original, plan, { ffmpegPath, ffprobePath, timeoutMs: 60000 });
      assert.ok(Math.abs(result.duration_seconds - 4.5) < 0.2);
      assert.equal(result.video_codec, "h264"); assert.equal(result.audio_codec, audio ? "aac" : null);
      assert.equal(result.width, original.width); assert.equal(result.height, original.height);
      assert.equal(await hash(), before);
      await execute(ffmpegPath, ["-v", "error", "-i", output, "-f", "null", "-"], options);
      for (const [time, channel] of [[0.5, 0], [2.5, 1], [3.5, 2]]) {
        const { stdout } = await execute(ffmpegPath, ["-v", "error", "-ss", String(time), "-i", output,
          "-frames:v", "1", "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { ...options, encoding: "buffer" });
        assert.equal(stdout.length, 3); assert.ok(stdout[channel] > 200);
        assert.ok([...stdout].every((value, index) => index === channel || value < 40), `Incorrect source interval at ${time}s`);
      }
      t.diagnostic(`${size}, ${audio ? "AAC" : "silent"}: ${result.duration_seconds}s, ${result.file_size} bytes; decoded cuts and original checksum verified.`);
    } finally {
      assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
      assert.match(path.basename(directory), /^partyshop-video-highlight-/);
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});

test("production worker connection renders a trusted saved plan and registers verified metadata", { timeout: 120000 }, async t => {
  try { await execute(ffmpegPath, ["-version"], options); await execute(ffprobePath, ["-version"], options); }
  catch (error) {
    if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) { t.skip("FFmpeg/ffprobe unavailable; set FFMPEG_PATH and FFPROBE_PATH to installed binaries."); return; }
    throw error;
  }
  const sourceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-video-highlight-source-"));
  const source = path.join(sourceDirectory, "source.mp4");
  try {
    await execute(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
      "testsrc2=s=320x180:r=24:d=6", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:d=6",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source], options);
    const checksum = async () => createHash("sha256").update(await fs.readFile(source)).digest("hex");
    const before = await checksum();
    const metadata = await probeVideoFile(source, { ffprobePath, includeStreamSelection: true });
    const stat = await fs.stat(source);
    const original = { id: 21, project_id: 15, asset_role: "original", extension: "mp4",
      storage_key: "ai-video-studio/projects/15/originals/550e8400-e29b-41d4-a716-446655440000.mp4",
      mime_type: "video/mp4", file_size: stat.size, created_by: 1, ...metadata };
    const analysis = { summary: "Trusted synthetic fixture", moments: [
      { start_seconds: 1, end_seconds: 2.5, score: 1, reason: "first" },
      { start_seconds: 4, end_seconds: 5.5, score: 0.8, reason: "second" }
    ] };
    const plan = buildVideoHighlightPlan(analysis, metadata.duration_seconds);
    const stages = []; let claimed = false; let uploaded; let registered;
    const jobs = {
      async claim() { if (claimed) return null; claimed = true; return { id: 1, project_id: 15, original_asset_id: 21,
        target_duration_seconds: 3, attempt_count: 1, work_kind: "highlight_render" }; },
      async loadOriginal() { return original; },
      async highlightContext() { return { context: { target_duration_seconds: 3 }, plan, render_identity: "a".repeat(64) }; },
      async stage(_job, name, progress) { stages.push([name, progress]); },
      async finishHighlight(_job, _original, asset, identity) { registered = { asset, identity }; },
      async fail(_job, stage, error) { assert.fail(`Production connection failed at ${stage}: ${error.code}`); }
    };
    const editedStorage = {
      prepare(_original, rendered) { return { ...rendered, project_id: 15, source_asset_id: 21,
        asset_role: "edited", mime_type: "video/mp4", storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440001.mp4" }; },
      async upload(asset, outputPath) { uploaded = { asset, metadata: await probeVideoFile(outputPath, { ffprobePath }) }; },
      async remove() { assert.fail("successful integration output must not be orphan-cleaned"); }
    };
    const worker = createVideoProcessingWorker({ jobs, editedStorage,
      configuration: { ffmpegPath, ffprobePath, downloadTimeoutMs: 60000 },
      download: async (_original, destination) => fs.copyFile(source, destination),
      gemini: { configurationStatus() { assert.fail("render must not consult Gemini"); }, analyzeVideoProxy() { assert.fail("render must not call Gemini"); } },
      logInfo() {}, logError() { assert.fail("successful integration must not log an error"); }
    });
    assert.equal(await worker.runOnce(), true);
    assert.ok(uploaded);
    assert.ok(registered);
    assert.ok(Math.abs(uploaded.metadata.duration_seconds - 3) < 0.2);
    assert.equal(uploaded.metadata.video_codec, "h264");
    assert.equal(uploaded.metadata.audio_codec, "aac");
    assert.equal(registered.asset.source_asset_id, original.id);
    assert.deepEqual(registered.identity, { renderIdentity: "a".repeat(64), targetDurationSeconds: 3 });
    assert.equal(await checksum(), before);
    assert.ok(stages.some(([stage]) => stage === "rendering_highlight"));
    assert.ok(stages.some(([stage, progress]) => stage === "registering_edited_video" && progress === 99));
    t.diagnostic(`Phase 6B worker rendered ${uploaded.metadata.duration_seconds}s and preserved the original checksum.`);
  } finally {
    await fs.rm(sourceDirectory, { recursive: true, force: true });
  }
});
