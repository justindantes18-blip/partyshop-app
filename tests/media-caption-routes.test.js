const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

process.env.DB_HOST = "127.0.0.1";
process.env.DB_PORT = "1";

const {
  MAX_IMAGE_BYTES,
  createAdminMediaCaptionRoutes,
  detectMediaType,
  validateMediaFile
} = require("../src/routes/ai/media-caption/admin-media-caption-routes");

function testGenerator(overrides = {}) {
  return {
    configurationStatus: () => ({
      enabled: true,
      image: { available: true, provider: "OpenAI", model: "test-image" },
      video: { available: true, provider: "Google Gemini", model: "test-video" }
    }),
    generateImageCaption: async () => ({
      caption: "Photo caption",
      provider: "OpenAI",
      model: "test-image",
      analysisScope: "The single uploaded image was analyzed."
    }),
    generateVideoCaption: async () => ({
      caption: "Video caption",
      provider: "Google Gemini",
      model: "test-video",
      analysisScope: "The complete uploaded MP4 was submitted for direct video analysis."
    }),
    ...overrides
  };
}

async function withServer(router, task) {
  const app = express();
  app.use("/api", router);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  try {
    await task(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function authorized(req, _res, next) {
  req.authUser = {
    id: 7,
    role: "staff",
    full_name: "Staff Member"
  };
  next();
}

function pngBytes(size = 32) {
  const buffer = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  return buffer;
}

function mp4Bytes() {
  const buffer = Buffer.alloc(32);
  buffer.writeUInt32BE(24, 0);
  buffer.write("ftyp", 4, "ascii");
  buffer.write("isom", 8, "ascii");
  return buffer;
}

test("media type detection uses file signatures", () => {
  assert.deepEqual(detectMediaType(pngBytes()), {
    kind: "image",
    mimeType: "image/png"
  });
  assert.deepEqual(detectMediaType(mp4Bytes()), {
    kind: "video",
    mimeType: "video/mp4"
  });
  assert.equal(detectMediaType(Buffer.from("not media")), null);
});

test("unauthenticated and customer requests stop before upload or generation", async () => {
  for (const [status, authorize] of [
    [401, (_req, res) => res.status(401).json({ message: "Authentication required." })],
    [403, (_req, res) => res.status(403).json({ message: "Back-office access required." })]
  ]) {
    let generated = false;
    const router = createAdminMediaCaptionRoutes({
      authorize,
      generator: testGenerator({
        generateImageCaption: async () => {
          generated = true;
          return {};
        }
      })
    });

    await withServer(router, async base => {
      const response = await fetch(`${base}/api/admin/ai-media-caption`, {
        method: "POST"
      });
      assert.equal(response.status, status);
      assert.equal(generated, false);
    });
  }
});

test("valid photos and MP4 videos generate captions and local request files are cleaned", async t => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-caption-route-test-"));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));

  const seen = [];
  const router = createAdminMediaCaptionRoutes({
    authorize: authorized,
    tempRoot,
    probe: async () => ({ duration_seconds: 24, width: 1280, height: 720 }),
    generator: testGenerator({
      generateImageCaption: async input => {
        seen.push(["image", input.style, input.actor.actorType]);
        assert.equal(Buffer.isBuffer(input.buffer), true);
        return {
          caption: "Editable photo caption",
          provider: "OpenAI",
          model: "test-image",
          analysisScope: "The single uploaded image was analyzed."
        };
      },
      generateVideoCaption: async input => {
        seen.push(["video", input.style, input.actor.actorType]);
        assert.match(input.filePath, /partyshop-media-caption-/);
        return {
          caption: "Editable video caption",
          provider: "Google Gemini",
          model: "test-video",
          analysisScope: "The complete uploaded MP4 was submitted for direct video analysis."
        };
      }
    })
  });

  await withServer(router, async base => {
    const photo = new FormData();
    photo.append("media", new Blob([pngBytes()], { type: "image/png" }), "event.png");
    photo.append("style", "Friendly");
    photo.append("event_details", "Pastel party");
    const photoResponse = await fetch(`${base}/api/admin/ai-media-caption`, {
      method: "POST",
      body: photo
    });
    assert.equal(photoResponse.status, 200);
    assert.equal((await photoResponse.json()).caption, "Editable photo caption");
    assert.deepEqual(await fs.readdir(tempRoot), []);

    const video = new FormData();
    video.append("media", new Blob([mp4Bytes()], { type: "video/mp4" }), "event.mp4");
    video.append("style", "Professional");
    const videoResponse = await fetch(`${base}/api/admin/ai-media-caption`, {
      method: "POST",
      body: video
    });
    assert.equal(videoResponse.status, 200);
    assert.equal((await videoResponse.json()).caption, "Editable video caption");
    assert.deepEqual(await fs.readdir(tempRoot), []);
  });

  assert.deepEqual(seen, [
    ["image", "Friendly", "staff"],
    ["video", "Professional", "staff"]
  ]);
});

test("unsupported and oversized image uploads are rejected before generation", async t => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-caption-validation-test-"));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  let generated = false;
  const router = createAdminMediaCaptionRoutes({
    authorize: authorized,
    tempRoot,
    generator: testGenerator({
      generateImageCaption: async () => {
        generated = true;
        return {};
      }
    })
  });

  await withServer(router, async base => {
    const form = new FormData();
    form.append("media", new Blob(["plain text"], { type: "text/plain" }), "notes.txt");
    form.append("style", "Professional");
    const response = await fetch(`${base}/api/admin/ai-media-caption`, {
      method: "POST",
      body: form
    });
    assert.equal(response.status, 415);
    assert.equal(generated, false);
    assert.deepEqual(await fs.readdir(tempRoot), []);
  });

  const oversizedPath = path.join(tempRoot, "oversized.png");
  await fs.writeFile(oversizedPath, pngBytes(MAX_IMAGE_BYTES + 1));
  await assert.rejects(
    validateMediaFile({
      path: oversizedPath,
      mimetype: "image/png"
    }),
    error => error.code === "MEDIA_CAPTION_IMAGE_TOO_LARGE" && error.status === 413
  );
});

test("temporary request directory is cleaned after provider failure", async t => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-caption-failure-test-"));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  const router = createAdminMediaCaptionRoutes({
    authorize: authorized,
    tempRoot,
    generator: testGenerator({
      generateImageCaption: async () => {
        throw Object.assign(new Error("Caption service is temporarily unavailable."), {
          code: "MEDIA_CAPTION_PROVIDER_FAILED",
          status: 502
        });
      }
    })
  });

  await withServer(router, async base => {
    const form = new FormData();
    form.append("media", new Blob([pngBytes()], { type: "image/png" }), "event.png");
    form.append("style", "Professional");
    const response = await fetch(`${base}/api/admin/ai-media-caption`, {
      method: "POST",
      body: form
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await fs.readdir(tempRoot), []);
  });
});
