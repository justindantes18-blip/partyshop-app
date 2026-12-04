const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const http = require("node:http");
const { PassThrough, Readable } = require("node:stream");
const { CopyObjectCommand, GetObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");

const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };

const {
  createVideoFinalHighlightService,
  finalHighlightDownloadName
} = require("../src/services/video-studio/video-final-highlights");
const { createVideoProcessingRoutes } = require("../src/routes/video-studio/video-processing-routes");
const { globalErrorHandler } = require("../src/middleware/errors");

const EDITED = {
  id: 44,
  project_id: 15,
  source_asset_id: 21,
  asset_role: "edited",
  storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440000.mp4",
  mime_type: "video/mp4",
  file_size: 1000,
  duration_seconds: 26.25,
  width: 1916,
  height: 950,
  fps: 30,
  video_codec: "h264",
  audio_codec: "aac",
  version_number: 2,
  created_at: "2026-09-16T00:00:00.000Z"
};

function serviceFixture({ asset = EDITED, completed = true, missing = false, failGet = false,
  booking = null, approved = false } = {}) {
  const commands = [];
  let customerMediaApproved = approved;
  const query = async (sql, params) => {
    if (/FROM video_projects/.test(sql)) return Number(params[0]) === 15
      ? [{ id: 15, booking_id: booking?.id ?? null }]
      : [];
    if (/FROM bookings b/.test(sql)) return booking && Number(params[0]) === Number(booking.id)
      ? [{ ...booking }]
      : [];
    if (/SELECT id FROM video_assets/.test(sql)) {
      return Number(params[0]) === 21 && Number(params[1]) === 15 ? [{ id: 21 }] : [];
    }
    if (/FROM video_processing_jobs/.test(sql) && !/INNER JOIN/.test(sql)) {
      return completed && Number(params[0]) === 15 && Number(params[1]) === 21
        ? [{ id: 9, edited_asset_id: asset?.id }]
        : [];
    }
    if (/INNER JOIN video_processing_jobs/.test(sql)) {
      return completed && Number(params[0]) === Number(asset?.id) && Number(params[1]) === 15
        ? [{ ...asset, completed_original_asset_id: 21 }]
        : [];
    }
    if (/FROM video_assets/.test(sql)) {
      return Number(params[0]) === Number(asset?.id) && Number(params[1]) === 15 ? [{ ...asset }] : [];
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const service = createVideoFinalHighlightService({
    query,
    getBucket: () => "private-partyshop",
    getClient: () => ({ async send(command) {
      commands.push(command);
      assert.equal(command.input.Bucket, "private-partyshop");
      if (command instanceof CopyObjectCommand) {
        assert.equal(command.input.CopySource, `private-partyshop/${EDITED.storage_key}`);
        assert.match(command.input.Key, new RegExp(`^customers/${booking.customer_id}/events/${booking.id}/videos/`));
        assert.match(command.input.Key, /partyshop-highlight-project-15-v2\.mp4$/);
        assert.equal(command.input.Metadata.partyshopeditedassetid, "44");
        customerMediaApproved = true;
        return { CopyObjectResult: { ETag: "copied" } };
      }
      if (command instanceof HeadObjectCommand) {
        if (command.input.Key !== EDITED.storage_key) {
          if (!customerMediaApproved) throw Object.assign(new Error("missing"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
          return {
            ContentLength: EDITED.file_size,
            ContentType: "video/mp4",
            Metadata: {
              partyshopprojectid: "15", partyshopeditedassetid: "44",
              partyshopversion: "2", partyshopbookingid: String(booking.id)
            }
          };
        }
        if (missing) throw Object.assign(new Error("hidden"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
        return { ContentLength: EDITED.file_size, ContentType: "video/mp4" };
      }
      assert.ok(command instanceof GetObjectCommand);
      assert.equal(command.input.Key, EDITED.storage_key);
      if (failGet) throw Object.assign(new Error("private upstream detail"), { code: "B2_FAILURE" });
      if (missing) throw Object.assign(new Error("hidden"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
      const range = command.input.Range;
      const match = range?.match(/^bytes=(\d+)-(\d+)$/);
      const length = match ? Number(match[2]) - Number(match[1]) + 1 : EDITED.file_size;
      const body = Readable.from([Buffer.alloc(length, 1)]);
      body.transformToByteArray = () => { throw new Error("whole-video buffering is forbidden"); };
      return { Body: body, ContentLength: length, ContentType: "video/mp4" };
    } })
  });
  return { service, commands, isApproved: () => customerMediaApproved };
}

function unusedJobs() {
  return new Proxy({}, { get() { return async () => { throw new Error("unused jobs service"); }; } });
}

async function routeApp(t, finalHighlights, { activity = () => {}, streamLogError = () => {} } = {}) {
  const app = express();
  app.use((req, res, next) => {
    if (req.get("x-back-office") === "yes") {
      req.authUser = { id: 1, name: "Owner" };
      return next();
    }
    return res.status(401).json({ message: "Authentication required." });
  });
  app.use("/api", createVideoProcessingRoutes({
    authorize(_req, _res, next) { next(); },
    jobs: unusedJobs(),
    finalHighlights,
    recordActivity: activity,
    streamLogError
  }));
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/api/video-studio/projects`;
}

test("current final highlight uses the completed job identity and returns metadata without private storage fields", async () => {
  const f = serviceFixture();
  const result = await f.service.current(15, 21);
  assert.deepEqual(result, { ready: true, asset: {
    id: 44, version_number: 2, file_size: 1000, duration_seconds: 26.25,
    width: 1916, height: 950, fps: 30, video_codec: "h264", audio_codec: "aac",
    created_at: "2026-09-16T00:00:00.000Z"
  }, booking: null, approval: { available: false, approved: false, customer_media_available: false } });
  assert.doesNotMatch(JSON.stringify(result), /storage_key|private-partyshop|ai-video-studio/);
  assert.ok(f.commands[0] instanceof HeadObjectCommand);
  assert.deepEqual(await serviceFixture({ completed: false }).service.current(15, 21), { ready: false });
});

test("Booking-linked final metadata exposes explicit approval capability without approving or copying at 100%", async () => {
  const booking = {
    id: 1129,
    customer_id: 162,
    booking_code: "BK-2026-992",
    event_type: "Wedding",
    event_date: "2026-09-18"
  };
  const f = serviceFixture({ booking });
  const result = await f.service.current(15, 21);
  assert.deepEqual(result.booking, {
    id: 1129,
    booking_code: "BK-2026-992",
    event_type: "Wedding",
    event_date: "2026-09-18"
  });
  assert.deepEqual(result.approval, {
    available: true,
    approved: false,
    customer_media_available: false
  });
  assert.equal(f.commands.filter(command => command instanceof CopyObjectCommand).length, 0);
  assert.equal(f.isApproved(), false);
});

test("explicit approval copies only the exact completed version to the authoritative Booking Customer Media path", async () => {
  const booking = {
    id: 1129,
    customer_id: 162,
    booking_code: "BK-2026-992",
    event_type: "Wedding",
    event_date: "2026-09-18"
  };
  const f = serviceFixture({ booking });
  const approved = await f.service.approve(15, 44);
  assert.equal(approved.asset.id, 44);
  assert.equal(approved.asset.version_number, 2);
  assert.equal(approved.booking.id, 1129);
  assert.equal(approved.already_approved, false);
  assert.equal(f.commands.filter(command => command instanceof CopyObjectCommand).length, 1);
  assert.equal(f.isApproved(), true);

  const current = await f.service.current(15, 21);
  assert.deepEqual(current.approval, {
    available: true,
    approved: true,
    customer_media_available: true
  });
  const repeated = await f.service.approve(15, 44);
  assert.equal(repeated.already_approved, true);
  assert.equal(f.commands.filter(command => command instanceof CopyObjectCommand).length, 1);
  assert.doesNotMatch(JSON.stringify({ approved, current, repeated }), /customer_id|storage_key|ai-video-studio/);
});

test("approval rejects unlinked projects and arbitrary browser destination fields are never authoritative", async t => {
  const unlinked = serviceFixture();
  await assert.rejects(unlinked.service.approve(15, 44), error => error.statusCode === 422);
  assert.equal(unlinked.commands.length, 0);

  const booking = {
    id: 1129,
    customer_id: 162,
    booking_code: "BK-2026-992",
    event_type: "Wedding",
    event_date: "2026-09-18"
  };
  const linked = serviceFixture({ booking });
  const activities = [];
  const base = await routeApp(t, linked.service, { activity: entry => activities.push(entry) });
  const response = await fetch(`${base}/15/edited-assets/44/approve`, {
    method: "POST",
    headers: { "x-back-office": "yes", "content-type": "application/json" },
    body: JSON.stringify({ booking_id: 999, customer_id: 999, destination: "customers/999/private" })
  });
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.booking.id, 1129);
  assert.equal(payload.approval.approved, true);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].target_id, 44);
  assert.doesNotMatch(JSON.stringify(payload), /customer_id|destination|storage_key/);
});

test("missing or invalid completed edited objects fail closed without revealing storage internals", async () => {
  const missing = serviceFixture({ missing: true });
  assert.deepEqual(await missing.service.current(15, 21), {
    ready: false, unavailable: true, message: "The final highlight file is unavailable."
  });
  for (const asset of [
    { ...EDITED, project_id: 16 },
    { ...EDITED, source_asset_id: 99 },
    { ...EDITED, asset_role: "original" },
    { ...EDITED, storage_key: "customers/1/events/2/videos/private.mp4" }
  ]) {
    const f = serviceFixture({ asset });
    assert.deepEqual(await f.service.current(15, 21), {
      ready: false, unavailable: true, message: "The final highlight file is unavailable."
    });
    assert.equal(f.commands.length, 0);
  }
});

test("edited playback opens only a completed project-scoped asset and supports full, open and suffix ranges", async () => {
  for (const [range, expected, length] of [[undefined, undefined, 1000], ["bytes=100-199", "bytes=100-199", 100],
    ["bytes=950-", "bytes=950-999", 50], ["bytes=-25", "bytes=975-999", 25]]) {
    const f = serviceFixture();
    const opened = await f.service.open(15, 44, range);
    assert.equal(opened.contentType, "video/mp4");
    assert.equal(opened.contentLength, length);
    assert.equal(opened.totalSize, 1000);
    assert.equal(f.commands[0].input.Range, expected);
    let received = 0;
    for await (const chunk of opened.body) received += chunk.length;
    assert.equal(received, length);
  }
});

test("edited playback rejects cross-project, unfinished, wrong-role and malformed range requests before B2", async () => {
  for (const [f, projectId] of [[serviceFixture(), 16], [serviceFixture({ completed: false }), 15],
    [serviceFixture({ asset: { ...EDITED, asset_role: "original" } }), 15]]) {
    await assert.rejects(f.service.open(projectId, 44), { statusCode: 404 });
    assert.equal(f.commands.length, 0);
  }
  for (const range of ["bytes=", "bytes=1000-", "bytes=20-10", "bytes=0-1,4-5"]) {
    const f = serviceFixture();
    await assert.rejects(f.service.open(15, 44, range), error =>
      error.statusCode === 416 && error.contentRange === "bytes */1000");
    assert.equal(f.commands.length, 0);
  }
});

test("authenticated edited playback emits correct 200/206 headers and never exposes a B2 URL", async t => {
  const f = serviceFixture();
  const base = await routeApp(t, f.service);
  assert.equal((await fetch(`${base}/15/originals/21/final-highlight`)).status, 401);
  const metadata = await fetch(`${base}/15/originals/21/final-highlight`, { headers: { "x-back-office": "yes" } });
  assert.equal(metadata.status, 200);
  const details = await metadata.json();
  assert.equal(details.ready, true);
  assert.equal(details.asset.id, 44);
  assert.doesNotMatch(JSON.stringify(details), /storage_key|private-partyshop|ai-video-studio/);
  assert.equal((await fetch(`${base}/15/edited-assets/44/content`)).status, 401);
  const ranged = await fetch(`${base}/15/edited-assets/44/content`, {
    headers: { "x-back-office": "yes", Range: "bytes=0-3" }
  });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("accept-ranges"), "bytes");
  assert.equal(ranged.headers.get("content-range"), "bytes 0-3/1000");
  assert.equal(ranged.headers.get("content-length"), "4");
  assert.equal(ranged.headers.get("content-type"), "video/mp4");
  assert.equal(ranged.headers.get("cache-control"), "private, no-store");
  assert.equal((await ranged.arrayBuffer()).byteLength, 4);
  assert.doesNotMatch(JSON.stringify([...ranged.headers]), /backblaze|storage_key|ai-video-studio/);

  const full = await fetch(`${base}/15/edited-assets/44/content`, { headers: { "x-back-office": "yes" } });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-range"), null);
  assert.equal((await full.arrayBuffer()).byteLength, 1000);

  const invalid = await fetch(`${base}/15/edited-assets/44/content`, {
    headers: { "x-back-office": "yes", Range: "bytes=1000-" }
  });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */1000");
  assert.deepEqual(await invalid.json(), { message: "The requested video range is invalid." });
});

test("download is authenticated, streams privately with a safe server filename and records one completed action", async t => {
  const f = serviceFixture();
  const activities = [];
  const base = await routeApp(t, f.service, { activity: entry => activities.push(entry) });
  assert.equal((await fetch(`${base}/15/edited-assets/44/download`)).status, 401);
  const response = await fetch(`${base}/15/edited-assets/44/download`, { headers: { "x-back-office": "yes" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("content-length"), "1000");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="partyshop-highlight-project-15-v2.mp4"');
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal((await response.arrayBuffer()).byteLength, 1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(activities.length, 1);
  assert.match(activities[0].details, /version 2/);
  assert.doesNotMatch(JSON.stringify(activities), /storage_key|ai-video-studio/);
  assert.equal(finalHighlightDownloadName(15, 2), "partyshop-highlight-project-15-v2.mp4");
});

test("edited browser disconnect closes the B2 body quietly while a genuine upstream stream failure is logged safely", async t => {
  const liveBody = new PassThrough();
  const originalDestroy = liveBody.destroy.bind(liveBody);
  let destroys = 0;
  liveBody.destroy = (...args) => { destroys += 1; return originalDestroy(...args); };
  let timer;
  const finalHighlights = { async open() {
    timer = setInterval(() => { if (!liveBody.destroyed) liveBody.write(Buffer.alloc(1024)); }, 5);
    liveBody.once("close", () => clearInterval(timer));
    return { body: liveBody, contentType: "video/mp4", contentLength: 1_000_000, totalSize: 1_000_000,
      range: { start: 0, end: 999_999 }, asset: { version_number: 2 } };
  } };
  const logs = [];
  const base = await routeApp(t, finalHighlights, { streamLogError: (...args) => logs.push(args) });
  const url = new URL(`${base}/15/edited-assets/44/content`);
  await new Promise((resolve, reject) => {
    const request = http.get({ hostname: url.hostname, port: url.port, path: url.pathname,
      headers: { "x-back-office": "yes", Range: "bytes=0-999999" } }, response => {
      response.once("data", () => { request.destroy(); resolve(); });
    });
    request.once("error", error => error.code === "ECONNRESET" ? resolve() : reject(error));
  });
  await new Promise(resolve => liveBody.once("close", resolve));
  assert.ok(destroys >= 1);
  assert.equal(logs.length, 0);

  const upstreamLogs = [];
  const failingStream = { async open() {
    const body = new PassThrough();
    setImmediate(() => body.destroy(Object.assign(new Error("private B2 response"), { code: "B2_STREAM_FAILED" })));
    return { body, contentType: "video/mp4", contentLength: 1000, totalSize: 1000,
      range: { start: 0, end: 999 }, asset: { version_number: 2 } };
  } };
  const failingBase = await routeApp(t, failingStream, { streamLogError: (...args) => upstreamLogs.push(args) });
  await fetch(`${failingBase}/15/edited-assets/44/content`, {
    headers: { "x-back-office": "yes", Range: "bytes=0-999" }
  }).then(response => response.arrayBuffer()).catch(() => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(upstreamLogs.length, 1);
  assert.equal(upstreamLogs[0][0], "stream private Video Studio edited highlight");
  assert.equal(upstreamLogs[0][1].code, "B2_STREAM_FAILED");
  assert.doesNotMatch(upstreamLogs[0][1].message, /private B2 response/);

  const failure = serviceFixture({ failGet: true });
  await assert.rejects(failure.service.open(15, 44), error => error.code === "B2_FAILURE");
});
