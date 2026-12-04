const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { highlightArguments, highlightProgress, renderVideoHighlight } = require("../src/services/video-studio/video-highlight-renderer");
const { validateEditedVideo, EDITED_MAX_BYTES } = require("../src/services/video-studio/video-edited-validation");
const { buildVideoHighlightPlan } = require("../src/services/video-studio/video-highlight-plan");
const original = { asset_role: "original", duration_seconds: 10, width: 1920, height: 1080, fps: 24, video_codec: "h264", audio_codec: "aac" };
const plan = buildVideoHighlightPlan({ summary: "Test", moments: [
  { start_seconds: 5, end_seconds: 7.5, score: 0.9, reason: "Test" }, { start_seconds: 1, end_seconds: 3, score: 0.1, reason: "Test" }
] }, 10);
const source = path.join(os.tmpdir(), "partyshop-video-highlight-test", "original.mp4");
const output = path.join(path.dirname(source), "highlight.mp4");
const metadata = { duration_seconds: 4.5, width: 1920, height: 1080, fps: 24, video_codec: "h264", audio_codec: "aac" };
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-video-highlight-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert.match(path.basename(dir), /^partyshop-video-highlight-/);
    await fs.rm(dir, { recursive: true, force: true });
  });
  const f = { source: path.join(dir, "original.mp4"), output: path.join(dir, "highlight.mp4"), closed: false, kills: [], progress: [] };
  await fs.writeFile(f.source, "original unchanged");
  f.options = { probe: async () => metadata, onProgress: value => f.progress.push(value),
    launch: (binary, args, options) => {
      assert.equal(binary, "ffmpeg"); assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
      assert.equal(args[args.indexOf("-i") + 1], f.source);
      const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.kill = signal => { f.kills.push(signal); setImmediate(() => child.emit("close", null, signal)); };
      child.once("close", () => { f.closed = true; });
      setImmediate(async () => {
        await fs.writeFile(f.output, "rendered");
        if (f.run) f.run(child);
        else { child.stderr.write("ordinary diagnostics\n".repeat(10000)); child.emit("close", 0, null); }
      });
      return child;
    } };
  return f;
}
test("arguments accurately trim/concat selected original streams with high quality and no scale/copy", () => {
  const args = highlightArguments(source, output, { ...original, video_stream_index: 2, audio_stream_index: 4 }, plan);
  const graph = args[args.indexOf("-filter_complex") + 1];
  assert.match(graph, /^\[0:2\]/); assert.match(graph, /\[0:4\]/);
  assert.ok(graph.indexOf("trim=start=1.000000000:end=3.000000000") < graph.indexOf("trim=start=5.000000000:end=7.500000000"));
  assert.match(graph, /atrim=start=1\.000000000:end=3\.000000000,asetpts=PTS-STARTPTS/);
  assert.match(graph, /\[v0\]\[a0\]\[v1\]\[a1\]concat=n=2:v=1:a=1/);
  assert.doesNotMatch(graph, /scale|score|reason|movie=/);
  for (const value of ["libx264", "20", "fast", "yuv420p", "aac", "192k", "+faststart", "-sn", "-dn", "-n", "pipe:1"]) assert.ok(args.includes(value));
  assert.equal(args.filter(value => value === source).length, 1); assert.equal(args.at(-1), output);
  assert.equal(args[args.indexOf("-map_metadata") + 1], "-1"); assert.equal(args[args.indexOf("-map_chapters") + 1], "-1");
  assert.equal(args.includes("copy"), false);
  const silent = highlightArguments(source, output, { ...original, audio_codec: null }, plan);
  assert.ok(silent.includes("-an")); assert.equal(silent.includes("aac"), false);
  assert.doesNotMatch(silent[silent.indexOf("-filter_complex") + 1], /atrim|asplit|\[audio\]/);
  assert.throws(() => highlightArguments(source, output, { ...original, asset_role: "proxy" }, plan), { code: "INVALID_ORIGINAL_ASSET" });
  for (const [input, dest] of [[source, source], ["../original.mp4", output], [source, "../highlight.mp4"],
    [source.replace("original.mp4", "analysis-proxy.mp4"), output], [source, output.replace("highlight.mp4", "original.mov")],
    [path.resolve("public/original.mp4"), path.resolve("public/highlight.mp4")]]) assert.throws(() => highlightArguments(input, dest, original, plan));
  assert.throws(() => highlightArguments(source, output, { ...original, video_stream_index: "2;evil" }, plan));
  const maximum = buildVideoHighlightPlan({ summary: "Test", moments: Array.from({ length: 30 }, (_, i) => ({ start_seconds: i, end_seconds: i + 1, score: 0, reason: "" })) }, 30);
  assert.match(highlightArguments(source, output, { ...original, duration_seconds: 30 }, maximum).join(" "), /concat=n=30:v=1:a=1/);
});
test("progress handles microsecond fields and rejects malformed and nonfinite input", () => {
  assert.equal(highlightProgress("out_time_us=2250000", 4.5), 50);
  assert.equal(highlightProgress("out_time_ms=9000000", 4.5), 100);
  assert.equal(highlightProgress("out_time_us=0", 4.5), 0);
  for (const line of ["out_time_us=-1", "out_time_us=NaN", "out_time_us=Infinity", "out_time_us=" + "9".repeat(400), "frame=2"]) assert.equal(highlightProgress(line, 4.5), null);
  for (const duration of [0, -1, NaN, Infinity]) assert.equal(highlightProgress("out_time_us=1", duration), null);
});
test("render waits for close, tolerates stderr, validates output and emits bounded fragmented progress", async t => {
  const f = await fixture(t); let now = 0;
  f.options.now = () => now;
  f.run = child => {
    child.stderr.write("diagnostic ".repeat(10000));
    child.stdout.write("out_time_"); child.stdout.write("us=2250000\n");
    now = 1000; child.stdout.write("out_time_ms=3500000\n");
    child.stdout.write("out_time_us=9999999999\n"); child.emit("close", 0, null);
  };
  assert.deepEqual(await renderVideoHighlight(f.source, f.output, original, plan, f.options), { ...metadata, file_size: 8 });
  assert.equal(f.closed, true); assert.deepEqual(f.progress, [0, 50, 77, 100]);
  assert.equal(await fs.readFile(f.source, "utf8"), "original unchanged");
});
test("failure, cancellation, timeout and callback failure close the process and remove only incomplete output", async t => {
  for (const [mode, code] of [["exit", "HIGHLIGHT_RENDER_FAILED"], ["abort", "WORKER_STOPPED"], ["timeout", "HIGHLIGHT_RENDER_TIMEOUT"],
    ["callback", "HIGHLIGHT_RENDER_FAILED"], ["missing", "FFMPEG_NOT_FOUND"], ["disk", "TEMP_STORAGE_INSUFFICIENT"]]) {
    const f = await fixture(t), controller = new AbortController();
    f.options.signal = controller.signal;
    if (mode === "timeout") f.options.timeoutMs = 30;
    if (mode === "callback") f.options.onProgress = async value => { if (value > 0) throw new Error("raw secret path"); };
    f.run = child => {
      if (mode === "abort") controller.abort();
      if (mode === "callback") child.stdout.write("out_time_us=2250000\n");
      if (mode === "disk") child.stderr.write("C:/secret: No space left on device");
      if (mode === "missing") child.emit("error", Object.assign(new Error("C:/secret"), { code: "ENOENT" }));
      if (["exit", "missing"].includes(mode)) child.emit("close", 1, null);
    };
    await assert.rejects(renderVideoHighlight(f.source, f.output, original, plan, f.options), error => error.code === code && !/secret|stderr/.test(error.message));
    assert.equal(f.closed, true); await assert.rejects(fs.stat(f.output), { code: "ENOENT" });
    assert.equal(await fs.readFile(f.source, "utf8"), "original unchanged");
  }
});
test("preexisting output and proxy input are protected; corrupt success is removed", async t => {
  const f = await fixture(t); await fs.writeFile(f.output, "keep existing");
  await assert.rejects(renderVideoHighlight(f.source, f.output, original, plan, f.options), { code: "INVALID_EDITED_VIDEO" });
  assert.equal(await fs.readFile(f.output, "utf8"), "keep existing");
  await fs.unlink(f.output);
  await assert.rejects(renderVideoHighlight(f.source, f.output, { ...original, asset_role: "proxy" }, plan, f.options), { code: "INVALID_ORIGINAL_ASSET" });
  f.options.probe = async () => { throw new Error("corrupt private file"); };
  await assert.rejects(renderVideoHighlight(f.source, f.output, original, plan, f.options), { code: "INVALID_EDITED_VIDEO" });
  await assert.rejects(fs.stat(f.output), { code: "ENOENT" });
});

test("missing executables, pre-aborted calls and callbacks without progress listeners remain safe", async t => {
  const f = await fixture(t);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(renderVideoHighlight(f.source, f.output, original, plan, { ...f.options, signal: controller.signal }), { code: "WORKER_STOPPED" });
  assert.equal(f.closed, false);
  await assert.rejects(renderVideoHighlight(f.source, f.output, original, plan, { ...f.options,
    launch: () => { throw Object.assign(new Error("private executable path"), { code: "ENOENT" }); }
  }), { code: "FFMPEG_NOT_FOUND" });
  await assert.rejects(fs.stat(f.output), { code: "ENOENT" });
  delete f.options.onProgress;
  assert.equal((await renderVideoHighlight(f.source, f.output, original, plan, f.options)).duration_seconds, 4.5);
});

test("Phase 6A remains isolated while Phase 6B connects it through the existing worker and explicit action", async () => {
  for (const file of ["video-highlight-plan.js", "video-highlight-renderer.js", "video-edited-validation.js", "video-edited-storage.js"]) {
    const content = await fs.readFile(`src/services/video-studio/${file}`, "utf8");
    assert.doesNotMatch(content, /@google\/genai|analyzeVideoProxy|GEMINI_API_KEY|shell:\s*true|dbQuery|video-ai-analysis-storage|https?:\/\//);
  }
  const worker = await fs.readFile("src/services/video-studio/video-processing-worker.js", "utf8");
  const renderBranch = worker.slice(worker.indexOf('if (job.work_kind === "highlight_render")'),
    worker.indexOf('if (job.work_kind === "ai_analysis")'));
  assert.match(renderBranch, /renderHighlight\(originalPath, outputPath, original, trusted\.plan/);
  assert.match(renderBranch, /editedStorage\.upload/);
  assert.match(renderBranch, /jobs\.finishHighlight/);
  assert.doesNotMatch(renderBranch, /analyzeVideoProxy|gemini\./);
  assert.match(await fs.readFile("src/routes/video-studio/video-processing-routes.js", "utf8"), /create-highlight/);
  assert.match(await fs.readFile("public/js/admin/features/ops-video-studio.js", "utf8"), /data-video-action="create-highlight"/);
});
test("ffprobe is authoritative for edited metadata, duration tolerance, audio and safe size", async () => {
  const files = { lstat: async () => ({ size: 12, isFile: () => true, isSymbolicLink: () => false }) };
  for (const change of [{ duration_seconds: 0 }, { video_codec: "hevc" }, { width: 1280 }, { fps: NaN }, { audio_codec: "mp3" }, { audio_codec: null }]) {
    await assert.rejects(validateEditedVideo(output, original, plan, { files, probe: async () => ({ ...metadata, ...change }) }), { code: "INVALID_EDITED_VIDEO" });
  }
  await assert.rejects(validateEditedVideo(output, original, plan, { files, probe: async () => ({ ...metadata, duration_seconds: 9 }) }), { code: "HIGHLIGHT_DURATION_MISMATCH" });
  const valid = await validateEditedVideo(output, original, plan, { files, probe: async () => ({ ...metadata, duration_seconds: 4.6, fps: null }) });
  assert.equal(valid.duration_seconds, 4.6); assert.equal(valid.file_size, 12); assert.equal(valid.fps, null);
  assert.equal((await validateEditedVideo(output, { ...original, audio_codec: null }, plan, { files, probe: async () => ({ ...metadata, audio_codec: null }) })).audio_codec, null);
  for (const size of [0, EDITED_MAX_BYTES + 1]) await assert.rejects(validateEditedVideo(output, original, plan, {
    files: { lstat: async () => ({ size, isFile: () => true, isSymbolicLink: () => false }) }, probe: async () => metadata
  }), { code: "INVALID_EDITED_VIDEO" });
  await assert.rejects(validateEditedVideo(output, original, plan, { files: { lstat: async () => { throw new Error("missing"); } } }), { code: "INVALID_EDITED_VIDEO" });
});
