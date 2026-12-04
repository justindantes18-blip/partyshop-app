const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { generateVideoProxy, proxyArguments, proxyProgress, validateProxyMetadata, validateVideoProxy } = require("../src/services/video-studio/video-proxy");
const { getVideoWorkerConfiguration } = require("../src/config/video-worker");
const original = { duration_seconds: 100, width: 1920, height: 1080, fps: 30, video_codec: "h264", audio_codec: "aac" };
const proxy = { ...original, width: 1280, height: 720 };
const originalPath = path.join(os.tmpdir(), "partyshop-video-probe-test", "original.mp4");
const proxyPath = path.join(path.dirname(originalPath), "analysis-proxy.mp4");

function childFixture(run) {
  return (binary, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = signal => { child.killed = signal; setImmediate(() => child.emit("close", null, signal)); };
    setImmediate(() => run(child, binary, args, options));
    return child;
  };
}

test("FFmpeg defaults and safe arguments select video/audio, MP4 H264/AAC, even aspect-preserving scale and faststart", () => {
  assert.equal(getVideoWorkerConfiguration({}).ffmpegPath, "ffmpeg");
  assert.equal(getVideoWorkerConfiguration({ FFMPEG_PATH: "/opt/ffmpeg" }).ffmpegPath, "/opt/ffmpeg");
  const args = proxyArguments(originalPath, proxyPath, { ...original, video_stream_index: 2, audio_stream_index: 4 });
  for (const value of ["libx264", "yuv420p", "aac", "128k", "veryfast", "28", "+faststart", "pipe:1", "-nostats", "-n", "0:2", "0:4?"]) assert.ok(args.includes(value));
  assert.equal(args[args.indexOf("-map_metadata") + 1], "-1");
  assert.equal(args[args.indexOf("-format_whitelist") + 1], "mov");
  assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file");
  assert.equal(args[args.indexOf("-f") + 1], "mp4");
  assert.equal(args.at(-1), proxyPath);
  assert.match(args[args.indexOf("-vf") + 1], /min\(iw,1280\).*min\(ih,720\).*force_original_aspect_ratio=decrease:force_divisible_by=2/);
  assert.ok(proxyArguments(originalPath, proxyPath, { ...original, audio_codec: null }).includes("0:a:0?"));
  assert.throws(() => proxyArguments(originalPath, originalPath, original));
  assert.throws(() => proxyArguments("../../private", proxyPath, original));
});

test("progress parses both microsecond fields and bounds malformed, negative and zero-duration values", () => {
  assert.equal(proxyProgress("out_time_us=50000000", 100), 61);
  assert.equal(proxyProgress("out_time_ms=100000000", 100), 68);
  assert.equal(proxyProgress("out_time_us=999999999999", 100), 68);
  assert.equal(proxyProgress("out_time_us=0", 100), 55);
  for (const line of ["out_time_us=NaN", "out_time_us=-100", "out_time_us=Infinity", "frame=1"]) assert.equal(proxyProgress(line, 100), null);
  for (const duration of [0, -1, null, "bad"]) assert.equal(proxyProgress("out_time_us=100", duration), null);
});

test("spawn has no shell, successful stderr is harmless, fragmented progress updates are throttled", async () => {
  let time = 0;
  const updates = [];
  await generateVideoProxy(originalPath, proxyPath, original, {
    now: () => time, onProgress: async value => updates.push(value),
    launch: childFixture((child, binary, args, options) => {
      assert.equal(binary, "ffmpeg");
      assert.equal(options.shell, false);
      assert.equal(options.windowsHide, true);
      child.stderr.write("ordinary diagnostics\n".repeat(10000));
      child.stdout.write("out_time_us=10000000\n");
      time = 3000;
      child.stdout.write("out_time_"); child.stdout.write("us=50000000\n");
      child.stdout.write("out_time_us=90000000\n");
      time = 6000;
      child.stdout.write("out_time_ms=100000000\n");
      child.emit("close", 0, null);
    })
  });
  assert.deepEqual(updates, [61, 68]);
});

test("FFmpeg failure, missing executable, disk exhaustion and abort are sanitized and wait for child close", async () => {
  for (const [kind, expected] of [["missing", "FFMPEG_NOT_FOUND"], ["disk", "TEMP_STORAGE_INSUFFICIENT"], ["failure", "FFMPEG_FAILED"], ["abort", "WORKER_STOPPED"]]) {
    const controller = new AbortController();
    let closed = false;
    await assert.rejects(generateVideoProxy(originalPath, proxyPath, original, {
      signal: controller.signal,
      launch: childFixture(child => {
        child.once("close", () => { closed = true; });
        if (kind === "missing") child.emit("error", Object.assign(new Error("private path"), { code: "ENOENT" }));
        if (kind === "disk") child.stderr.write("private path: No space left on device");
        if (kind === "abort") { controller.abort(); return; }
        child.emit("close", 1, null);
      })
    }), error => error.code === expected && !error.message.includes("private path"));
    assert.equal(closed, true);
  }
});

test("proxy metadata validates codecs, even bounds, fps, audio and tight duration tolerance", () => {
  assert.equal(validateProxyMetadata({ ...proxy, duration_seconds: 100.9 }, original).width, 1280);
  assert.equal(validateProxyMetadata({ ...proxy, width: 404, height: 720 }, original).height, 720);
  assert.equal(validateProxyMetadata({ ...proxy, audio_codec: null }, { ...original, audio_codec: null }).audio_codec, null);
  for (const change of [{ duration_seconds: 0 }, { width: 0 }, { width: 1281 }, { height: 721 }, { fps: null }, { fps: "bad" }, { video_codec: "hevc" }, { audio_codec: null }]) {
    assert.throws(() => validateProxyMetadata({ ...proxy, ...change }, original), { code: "INVALID_PROXY" });
  }
  assert.throws(() => validateProxyMetadata({ ...proxy, duration_seconds: 90 }, original), { code: "PROXY_DURATION_MISMATCH" });
});

test("timeout and progress persistence failure terminate FFmpeg before returning", async () => {
  await assert.rejects(generateVideoProxy(originalPath, proxyPath, original, {
    timeoutMs: 10, launch: childFixture(() => {})
  }), { code: "FFMPEG_TIMEOUT" });
  let time = 0;
  await assert.rejects(generateVideoProxy(originalPath, proxyPath, original, {
    now: () => time, onProgress: async () => { throw new Error("SQL private details"); },
    launch: childFixture(child => { time = 3000; child.stdout.write("out_time_us=50000000\n"); })
  }), { code: "DATABASE_UPDATE_FAILED" });
});

test("local output must exist and contain bytes, and metadata comes from proxy ffprobe", async () => {
  for (const size of [0, -1]) {
    await assert.rejects(validateVideoProxy(proxyPath, original, {
      files: { stat: async () => ({ size, isFile: () => true }) }, probe: async () => proxy
    }), { code: "INVALID_PROXY" });
  }
  await assert.rejects(validateVideoProxy(proxyPath, original, {
    files: { stat: async () => { throw new Error("missing"); } }, probe: async () => proxy
  }), { code: "INVALID_PROXY" });
  const files = { stat: async () => ({ size: 1234, isFile: () => true }) };
  await assert.rejects(validateVideoProxy(proxyPath, original, { files, probe: async () => { throw new Error("no video"); } }), { code: "INVALID_PROXY" });
  assert.deepEqual(await validateVideoProxy(proxyPath, original, { files, probe: async p => { assert.equal(p, proxyPath); return proxy; } }), { ...proxy, file_size: 1234 });
});
