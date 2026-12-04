const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createHash } = require("node:crypto");
const { generateVideoProxy, validateVideoProxy } = require("../src/services/video-studio/video-proxy");
const { probeVideoFile } = require("../src/services/video-studio/video-probe");
const execute = promisify(execFile);

test("real FFmpeg produces landscape, portrait and small silent proxies without changing originals", {
  skip: process.env.VIDEO_PROXY_INTEGRATION !== "1", timeout: 120000
}, async t => {
  const ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg";
  const ffprobePath = process.env.FFPROBE_PATH || "ffprobe";
  for (const [size, audio, expected] of [["1920x1080", true, [1280, 720]], ["1080x1920", false, [405, 720]], ["320x240", false, [320, 240]]]) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-video-probe-integration-"));
    try {
      const input = path.join(directory, "original.mp4");
      const output = path.join(directory, "analysis-proxy.mp4");
      await execute(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=24`,
        ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"] : []),
        "-t", "1.2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        ...(audio ? ["-c:a", "aac"] : []), input], { shell: false, windowsHide: true, timeout: 30000 });
      const before = createHash("sha256").update(await fs.readFile(input)).digest("hex");
      const original = await probeVideoFile(input, { ffprobePath, includeStreamSelection: true });
      await generateVideoProxy(input, output, original, { ffmpegPath, timeoutMs: 30000 });
      const proxy = await validateVideoProxy(output, original, { probe: probeVideoFile, ffprobePath });
      // FFmpeg versions differ in which adjacent even width they choose for 405.
      assert.ok(Math.abs(proxy.width - expected[0]) <= (size === "1080x1920" ? 1 : 0));
      assert.equal(proxy.height, expected[1]);
      assert.equal(proxy.width % 2, 0);
      assert.equal(proxy.video_codec, "h264");
      assert.equal(proxy.audio_codec, audio ? "aac" : null);
      await execute(ffmpegPath, ["-v", "error", "-i", output, "-f", "null", "-"], { shell: false, windowsHide: true, timeout: 30000 });
      assert.equal(createHash("sha256").update(await fs.readFile(input)).digest("hex"), before);
      t.diagnostic(`${size} -> ${proxy.width}x${proxy.height}, ${proxy.duration_seconds}s, ${proxy.file_size} bytes, ${proxy.audio_codec || "silent"}`);
    } finally {
      assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
      assert.ok(path.basename(directory).startsWith("partyshop-video-probe-integration-"));
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});
