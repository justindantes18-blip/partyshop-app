const assert = require("node:assert/strict");
const test = require("node:test");
const { parseVideoFrameRate, parseVideoProbeOutput, probeVideoFile } = require("../src/services/video-studio/video-probe");
const { getVideoWorkerConfiguration } = require("../src/config/video-worker");

function valid() {
  return { format: { duration: "12.3456" }, streams: [
    { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30000/1001", r_frame_rate: "30/1", duration: "12" },
    { codec_type: "audio", codec_name: "aac" }
  ] };
}

test("valid video/audio metadata uses format duration and fractional average FPS", () => {
  assert.deepEqual(parseVideoProbeOutput(JSON.stringify(valid())), {
    duration_seconds: 12.346, width: 1920, height: 1080, fps: 29.97, video_codec: "h264", audio_codec: "aac"
  });
  assert.ok(Math.abs(parseVideoFrameRate("30000/1001") - 29.97002997) < 0.000001);
  assert.ok(Math.abs(parseVideoFrameRate("24000/1001") - 23.976023976) < 0.000001);
  assert.equal(parseVideoFrameRate("30/1"), 30);
  assert.equal(parseVideoFrameRate("60/1"), 60);
  for (const rate of ["0/0", "30/0", "NaN", "Infinity", undefined, {}, [], "-1/1", "1/2/3"]) {
    assert.equal(parseVideoFrameRate(rate), null);
  }
});

test("silent video, stream duration fallback, nominal FPS fallback and unknown FPS are supported", () => {
  const input = valid();
  input.format.duration = "N/A";
  input.streams.pop();
  input.streams[0].avg_frame_rate = "0/0";
  let parsed = parseVideoProbeOutput(JSON.stringify(input));
  assert.equal(parsed.duration_seconds, 12);
  assert.equal(parsed.audio_codec, null);
  assert.equal(parsed.fps, 30);
  input.streams[0].r_frame_rate = "0/0";
  parsed = parseVideoProbeOutput(JSON.stringify(input));
  assert.equal(parsed.fps, null);
});

test("attached artwork is skipped and default video/audio streams are preferred", () => {
  const input = valid();
  input.streams.unshift({ codec_type: "video", codec_name: "mjpeg", disposition: { attached_pic: 1 } });
  input.streams.push({ ...input.streams[1], width: 3840, height: 2160, disposition: { default: 1 } });
  input.streams.push({ codec_type: "audio", codec_name: "pcm_s16le", disposition: { default: 1 } });
  const parsed = parseVideoProbeOutput(JSON.stringify(input));
  assert.equal(parsed.width, 3840);
  assert.equal(parsed.audio_codec, "pcm_s16le");
});

test("malformed output, absent video, corrupt durations/dimensions/codecs are rejected", () => {
  for (const input of ["{bad", "null", "{}", JSON.stringify({ streams: [{ codec_type: "audio" }] })]) {
    assert.throws(() => parseVideoProbeOutput(input), error => ["INVALID_VIDEO", "INVALID_VIDEO_METADATA"].includes(error.code));
  }
  for (const duration of ["NaN", "Infinity", "-1", "0", "0.00001", "1000000000"]) {
    const input = valid();
    input.format.duration = duration;
    input.streams[0].duration = duration;
    assert.throws(() => parseVideoProbeOutput(JSON.stringify(input)), error => error.code === "INVALID_VIDEO_METADATA");
  }
  for (const override of [{ width: 0 }, { height: -1 }, { width: 1.1 }, { width: 2147483648 }, { codec_name: "../../secret" }]) {
    const input = valid();
    Object.assign(input.streams[0], override);
    assert.throws(() => parseVideoProbeOutput(JSON.stringify(input)), error => error.code === "INVALID_VIDEO_METADATA");
  }
});

test("ffprobe runs with an argument array, bounded JSON output, no shell or external track access", async () => {
  const suspiciousPath = "C:/temp space/$(unsafe);video.mp4";
  const metadata = await probeVideoFile(suspiciousPath, {
    ffprobePath: "custom ffprobe", timeoutMs: 1234,
    execute(binary, args, options, callback) {
      assert.equal(binary, "custom ffprobe");
      assert.equal(args.at(-1), suspiciousPath);
      assert.ok(args.includes("json"));
      assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file");
      assert.equal(args[args.indexOf("-format_whitelist") + 1], "mov");
      assert.equal(args[args.indexOf("-enable_drefs") + 1], "0");
      assert.equal(args[args.indexOf("-use_absolute_path") + 1], "0");
      assert.equal(options.shell, false);
      assert.equal(options.windowsHide, true);
      assert.equal(options.timeout, 1234);
      assert.equal(options.maxBuffer, 1024 * 1024);
      callback(null, JSON.stringify(valid()));
    }
  });
  assert.equal(metadata.video_codec, "h264");
});

test("missing executable, process failure, timeout, bad JSON and cancellation return safe categories", async () => {
  for (const [error, expected] of [
    [{ code: "ENOENT" }, "FFPROBE_NOT_FOUND"], [{ code: 1 }, "FFPROBE_FAILED"], [{ killed: true }, "FFPROBE_TIMEOUT"]
  ]) {
    await assert.rejects(probeVideoFile("internal.mp4", {
      execute(_binary, _args, _options, callback) { callback({ ...error, message: "secret path /home/private" }, "secret"); }
    }), result => result.code === expected && !result.message.includes("secret"));
  }
  await assert.rejects(probeVideoFile("internal.mp4", {
    execute(_binary, _args, _options, callback) { callback(null, "bad JSON"); }
  }), error => error.code === "INVALID_VIDEO_METADATA");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(probeVideoFile("internal.mp4", {
    signal: controller.signal,
    execute(_binary, _args, _options, callback) { callback(new Error("abort")); }
  }), error => error.code === "WORKER_STOPPED");
});

test("portable worker configuration defaults conservatively and rejects aggressive polling", () => {
  assert.deepEqual(getVideoWorkerConfiguration({}), {
    ffprobePath: "ffprobe", ffmpegPath: "ffmpeg", proxyTimeoutMs: 21600000, pollIntervalMs: 5000,
    probeTimeoutMs: 120000, downloadTimeoutMs: 1800000
  });
  assert.equal(getVideoWorkerConfiguration({ FFPROBE_PATH: "/opt/bin/ffprobe" }).ffprobePath, "/opt/bin/ffprobe");
  for (const value of ["NaN", "0", "1", "1000.5", "60001"]) {
    assert.throws(() => getVideoWorkerConfiguration({ VIDEO_WORKER_POLL_INTERVAL_MS: value }));
  }
});
