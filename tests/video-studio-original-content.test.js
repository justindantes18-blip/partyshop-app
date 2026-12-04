const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { PassThrough, Readable } = require("node:stream");
const { GetObjectCommand } = require("@aws-sdk/client-s3");

const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };

const {
  createVideoOriginalContentService,
  parseVideoRange
} = require("../src/services/video-studio/video-original-content");
const {
  createVideoProjectRoutes,
  isExpectedVideoClientDisconnect,
  pipeVideoOriginalContent
} = require("../src/routes/video-studio/video-project-routes");
const { globalErrorHandler } = require("../src/middleware/errors");

const ORIGINAL = {
  id: 21,
  project_id: 15,
  asset_role: "original",
  storage_key: "ai-video-studio/projects/15/originals/550e8400-e29b-41d4-a716-446655440000.mp4",
  mime_type: "video/mp4",
  file_size: 1000
};

function serviceFixture({ asset = ORIGINAL } = {}) {
  let b2Calls = 0;
  const service = createVideoOriginalContentService({
    query: async (sql, params) => {
      if (/FROM video_projects/.test(sql)) return Number(params[0]) === 15 ? [{ id: 15 }] : [];
      if (/FROM video_assets/.test(sql)) {
        return Number(params[0]) === Number(asset?.id) && Number(params[1]) === 15 && asset?.asset_role === "original"
          ? [asset]
          : [];
      }
      throw new Error("unexpected query");
    },
    getBucket: () => "private",
    getClient: () => ({ async send(command) {
      b2Calls += 1;
      assert.ok(command instanceof GetObjectCommand);
      const range = command.input.Range;
      const length = range ? 100 : 1000;
      const body = Readable.from([Buffer.alloc(length, 1)]);
      body.transformToByteArray = () => { throw new Error("whole-video buffering is forbidden"); };
      return { Body: body, ContentLength: length, ContentType: asset.mime_type };
    } })
  });
  return { service, get b2Calls() { return b2Calls; } };
}

function streamLifecycleFixture(overrides = {}) {
  const req = Object.assign(new EventEmitter(), {
    aborted: false,
    destroyed: false
  }, overrides.req);
  const res = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    headersSent: false,
    destroyCalls: 0,
    destroy() { this.destroyCalls += 1; this.destroyed = true; }
  }, overrides.res);
  const body = Object.assign(new EventEmitter(), {
    destroyed: false,
    destroyCalls: 0,
    destroy() { this.destroyCalls += 1; this.destroyed = true; }
  }, overrides.body);
  return { req, res, body };
}

test("single HTTP video ranges are normalized and invalid or multiple ranges are rejected", () => {
  assert.deepEqual(parseVideoRange("bytes=100-199", 1000), {
    start: 100, end: 199, length: 100, header: "bytes=100-199"
  });
  assert.deepEqual(parseVideoRange("bytes=950-", 1000), {
    start: 950, end: 999, length: 50, header: "bytes=950-999"
  });
  assert.deepEqual(parseVideoRange("bytes=-50", 1000), {
    start: 950, end: 999, length: 50, header: "bytes=950-999"
  });
  for (const value of ["items=0-1", "bytes=", "bytes=1000-", "bytes=20-10", "bytes=0-1,4-5"]) {
    assert.throws(() => parseVideoRange(value, 1000), error =>
      error.statusCode === 416 && error.contentRange === "bytes */1000");
  }
});

test("confirmed browser disconnect errors close B2 quietly and remove lifecycle listeners", async () => {
  for (const code of ["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "ECONNABORTED", "ERR_STREAM_UNABLE_TO_PIPE"]) {
    const fixture = streamLifecycleFixture();
    let logged = 0;
    await pipeVideoOriginalContent(fixture.req, fixture.res, fixture.body, {
      pipe: async () => {
        fixture.res.destroyed = true;
        fixture.res.emit("close");
        throw Object.assign(new Error("client closed"), { code });
      },
      logError: () => { logged += 1; }
    });
    assert.equal(fixture.body.destroyCalls, 1);
    assert.equal(logged, 0);
    assert.equal(fixture.req.listenerCount("aborted"), 0);
    assert.equal(fixture.res.listenerCount("close"), 0);
    assert.equal(fixture.body.listenerCount("error"), 0);
    assert.equal(isExpectedVideoClientDisconnect({ code }, {
      clientClosed: true, req: fixture.req, res: fixture.res
    }), true);
  }
});

test("disconnect-shaped errors without confirmed client closure remain genuine failures", async () => {
  for (const code of ["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET"]) {
    const fixture = streamLifecycleFixture();
    const failure = Object.assign(new Error("upstream failed"), { code });
    await assert.rejects(pipeVideoOriginalContent(fixture.req, fixture.res, fixture.body, {
      pipe: async () => { throw failure; },
      logError: () => { throw new Error("must not log before response start"); }
    }), failure);
    assert.equal(fixture.body.destroyCalls, 1);
  }
});

test("genuine upstream failures after response start are logged and never write a second response", async () => {
  for (const responseState of [
    { destroyed: true, headersSent: true },
    { writableEnded: true, headersSent: true }
  ]) {
    const fixture = streamLifecycleFixture({ res: responseState });
    const failure = Object.assign(new Error("private upstream detail"), { code: "B2_STREAM_FAILED" });
    const logs = [];
    await pipeVideoOriginalContent(fixture.req, fixture.res, fixture.body, {
      pipe: async () => {
        fixture.body.emit("error", failure);
        throw failure;
      },
      logError: (operation, error) => logs.push({ operation, error })
    });
    assert.equal(fixture.body.destroyCalls, 1);
    assert.equal(fixture.res.destroyCalls, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].operation, "stream private Video Studio original");
    assert.equal(logs[0].error.code, "B2_STREAM_FAILED");
    assert.doesNotMatch(logs[0].error.message, /private upstream detail/);
  }
});

test("normal successful piping does not invoke disconnect cleanup", async () => {
  const fixture = streamLifecycleFixture({ res: { writableEnded: true } });
  await pipeVideoOriginalContent(fixture.req, fixture.res, fixture.body, {
    pipe: async () => {},
    logError: () => { throw new Error("unexpected log"); }
  });
  assert.equal(fixture.body.destroyCalls, 0);
  assert.equal(fixture.res.destroyCalls, 0);
});

test("private original content uses authoritative DB identity and streams an exact B2 range", async () => {
  const fixture = serviceFixture();
  const opened = await fixture.service.open(15, 21, "bytes=100-199");
  assert.equal(opened.contentType, "video/mp4");
  assert.equal(opened.contentLength, 100);
  assert.equal(opened.totalSize, 1000);
  let received = 0;
  for await (const chunk of opened.body) received += chunk.length;
  assert.equal(received, 100);
  assert.equal(fixture.b2Calls, 1);
});

test("normal streaming and MOV originals retain trusted lengths and MIME types", async () => {
  const mp4 = serviceFixture();
  const full = await mp4.service.open(15, 21);
  assert.equal(full.range, null);
  assert.equal(full.contentLength, 1000);
  full.body.destroy();

  const mov = serviceFixture({ asset: {
    ...ORIGINAL,
    storage_key: "ai-video-studio/projects/15/originals/550e8400-e29b-41d4-a716-446655440000.mov",
    mime_type: "video/quicktime"
  } });
  const opened = await mov.service.open(15, 21, "bytes=0-99");
  assert.equal(opened.contentType, "video/quicktime");
  opened.body.destroy();
});

test("wrong-project, non-original, and invalid-prefix assets never reach B2", async () => {
  const wrongProject = serviceFixture();
  await assert.rejects(wrongProject.service.open(16, 21), error => error.statusCode === 404);
  assert.equal(wrongProject.b2Calls, 0);
  for (const asset of [
    { ...ORIGINAL, asset_role: "thumbnail" },
    { ...ORIGINAL, storage_key: "customers/15/events/1/videos/file.mp4" },
    { ...ORIGINAL, storage_key: "ai-video-studio/projects/15/originals/../../file.mp4" }
  ]) {
    const fixture = serviceFixture({ asset });
    await assert.rejects(fixture.service.open(15, 21), error => error.statusCode === 404);
    assert.equal(fixture.b2Calls, 0);
  }
});

test("same-origin content endpoint emits a 206 streaming response with video range headers", async t => {
  let authorizationChecks = 0;
  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(_req, _res, next) { authorizationChecks += 1; next(); },
    originalContent: { async open(projectId, assetId, range) {
      assert.equal(projectId, "15");
      assert.equal(assetId, "21");
      assert.equal(range, "bytes=0-3");
      return {
        body: Readable.from([Buffer.from("mp4!")]),
        contentType: "video/mp4",
        contentLength: 4,
        totalSize: 1000,
        range: { start: 0, end: 3, length: 4 }
      };
    } },
    deletion: { async remove() { throw new Error("unused"); } }
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/video-studio/projects/15/originals/21/content`,
    { headers: { Range: "bytes=0-3" } }
  );
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-range"), "bytes 0-3/1000");
  assert.equal(response.headers.get("content-length"), "4");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from("mp4!"));
  assert.equal(authorizationChecks, 1);
});

test("complete content endpoint streams a full private original with status 200", async t => {
  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(_req, _res, next) { next(); },
    originalContent: { async open(_projectId, _assetId, range) {
      assert.equal(range, undefined);
      return {
        body: Readable.from([Buffer.from("full-video")]),
        contentType: "video/mp4",
        contentLength: 10,
        totalSize: 10,
        range: null
      };
    } },
    deletion: { async remove() { throw new Error("unused"); } }
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/video-studio/projects/15/originals/21/content`
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-range"), null);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from("full-video"));
});

test("invalid endpoint Range returns 416 with the authoritative total size", async t => {
  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(_req, _res, next) { next(); },
    originalContent: { async open() {
      throw Object.assign(new Error("Requested Range Not Satisfiable"), {
        statusCode: 416,
        contentRange: "bytes */1000"
      });
    } },
    deletion: { async remove() { throw new Error("unused"); } }
  }));
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/video-studio/projects/15/originals/21/content`,
    { headers: { Range: "bytes=1000-" } }
  );
  assert.equal(response.status, 416);
  assert.equal(response.headers.get("content-range"), "bytes */1000");
  assert.deepEqual(await response.json(), { message: "Requested Range Not Satisfiable" });
});

test("an HTTP client abort closes the live B2 body without reaching the global error path", async t => {
  const body = new PassThrough();
  const originalDestroy = body.destroy.bind(body);
  let bodyDestroyCalls = 0;
  let routeLogs = 0;
  let globalErrors = 0;
  let writer;
  body.destroy = (...args) => {
    bodyDestroyCalls += 1;
    return originalDestroy(...args);
  };

  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(_req, _res, next) { next(); },
    originalContent: { async open() {
      writer = setInterval(() => {
        if (!body.destroyed) body.write(Buffer.alloc(1024, 1));
      }, 5);
      body.once("close", () => clearInterval(writer));
      return {
        body,
        contentType: "video/mp4",
        contentLength: 1_000_000,
        totalSize: 1_000_000,
        range: { start: 0, end: 999_999, length: 1_000_000 }
      };
    } },
    streamLogError() { routeLogs += 1; },
    deletion: { async remove() { throw new Error("unused"); } }
  }));
  app.use((error, _req, res, _next) => {
    globalErrors += 1;
    if (!res.headersSent) res.status(500).end();
    else if (!res.destroyed) res.destroy(error);
  });

  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => {
    clearInterval(writer);
    return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });

  const bodyClosed = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("upstream body was not closed")), 1000);
    body.once("close", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
  await new Promise((resolve, reject) => {
    const request = http.get({
      hostname: "127.0.0.1",
      port: server.address().port,
      path: "/api/video-studio/projects/15/originals/21/content",
      headers: { Range: "bytes=0-999999" }
    }, response => {
      response.once("data", () => {
        response.destroy();
        request.destroy();
        resolve();
      });
      response.on("error", error => {
        if (error.code !== "ECONNRESET") reject(error);
      });
    });
    request.on("error", error => {
      if (error.code !== "ECONNRESET") reject(error);
    });
  });
  await bodyClosed;

  assert.equal(body.destroyed, true);
  assert.ok(bodyDestroyCalls >= 1);
  assert.equal(routeLogs, 0);
  assert.equal(globalErrors, 0);
});
