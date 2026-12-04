const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const {
  S3Client, AbortMultipartUploadCommand, CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand, HeadObjectCommand, ListPartsCommand, UploadPartCommand
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

let activeFixture;
const dbPath = require.resolve("../db");
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    query(sql, params, callback) {
      Promise.resolve().then(() => activeFixture.query(sql, params))
        .then(rows => callback(null, rows), callback);
    }
  }
};
const { MEDIA_UPLOAD_EXPIRY_SECONDS, VIDEO_MAX_BYTES } = require("../src/services/media/direct-media-upload");
const { createVideoOriginalUploadService } = require("../src/services/video-studio/video-original-upload");
const { listVideoOriginalAssets } = require("../src/services/video-studio/video-original-assets");
const { createVideoOriginalUploadRoutes } = require("../src/routes/video-studio/video-original-upload-routes");
const { createVideoProjectRoutes } = require("../src/routes/video-studio/video-project-routes");
const { globalErrorHandler } = require("../src/middleware/errors");
const {
  protectAuthenticatedApiWritesByOrigin, preventAuthenticatedApiCaching
} = require("../src/middleware/security");

const INPUT = { fileName: "Party.mp4", contentType: "video/mp4", fileSize: 1024 };
const ACTOR = { actorId: 1 };
const missing = name => Object.assign(new Error("Private B2 object unavailable"), {
  name, $metadata: { httpStatusCode: 404 }
});

function fixture() {
  const f = {
    time: 100000, commands: [], sql: [], signed: [], assets: [], audits: [],
    projects: new Set([15, 16]), pending: new Map(), objects: new Map(),
    users: new Map([
      [1, { id: 1, role: "staff", status: "active", full_name: "Staff" }],
      [2, { id: 2, role: "owner", status: "active", full_name: "Owner" }],
      [3, { id: 3, role: "admin", status: "active", full_name: "Admin" }],
      [4, { id: 4, role: "customer", status: "active", full_name: "Customer" }],
      [5, { id: 5, role: "staff", status: "inactive", full_name: "Inactive" }]
    ]),
    bucket: "private-test-bucket", secret: "test-session-secret-never-returned",
    insertError: null, signError: null, headPatch: null, sendError: null,
    completeErrorAfterWrite: false, hideCompletedHead: false, commitError: false, lockTail: Promise.resolve(),
    async query(sql, params = []) {
      f.sql.push({ sql, params });
      assert.equal((sql.match(/\?/g) || []).length, params.length);
      assert.doesNotMatch(sql, /^\s*(?:ALTER|CREATE|DROP|DELETE|UPDATE)\b/i);
      if (/FROM users/.test(sql)) return f.users.has(params[0]) ? [{ ...f.users.get(params[0]) }] : [];
      if (/FROM video_projects/.test(sql)) {
        return f.projects.has(params[0]) ? [{ id: params[0], project_name: "Project", status: "draft" }] : [];
      }
      if (/INSERT INTO video_assets/.test(sql)) {
        if (f.insertError) throw f.insertError;
        const [project_id, storage_key, original_name, mime_type, file_size, created_by] = params;
        assert.match(sql, /VALUES \(\?, 'original', NULL, \?, \?, \?, \?, 1, \?\)/);
        if (f.assets.some(row => row.storage_key === storage_key)) {
          throw Object.assign(new Error("duplicate key"), { code: "ER_DUP_ENTRY" });
        }
        const row = {
          id: f.assets.length + 1, project_id, storage_key, original_name, mime_type,
          file_size, created_by, asset_role: "original", source_asset_id: null,
          version_number: 1, created_at: "2026-09-06T00:00:00Z"
        };
        f.assets.push(row);
        return { insertId: row.id };
      }
      if (/FROM video_assets/.test(sql)) {
        assert.doesNotMatch(sql, /SELECT\s+\*/);
        if (/WHERE storage_key = \?/.test(sql)) return f.assets.filter(row => row.storage_key === params[0]);
        assert.match(sql, /WHERE project_id = \? AND asset_role = 'original'/);
        return f.assets.filter(row => row.project_id === params[0] && row.asset_role === "original");
      }
      if (/INSERT INTO admin_activity_logs/.test(sql)) { f.audits.push(params); return {}; }
      throw new Error("Unexpected SQL");
    },
    async send(command) {
      f.commands.push(command);
      const i = command.input;
      assert.equal(i.Bucket, f.bucket);
      assert.match(i.Key, /^ai-video-studio\/projects\/(15|16)\/originals\/[0-9a-f-]+\.(mp4|mov)$/);
      assert.equal(i.ACL, undefined);
      if (f.sendError) throw f.sendError;
      if (command instanceof HeadObjectCommand) {
        if (!f.objects.has(i.Key) || f.hideCompletedHead) throw missing("NotFound");
        return { ...f.objects.get(i.Key), ...(f.headPatch || {}) };
      }
      if (command instanceof CreateMultipartUploadCommand) {
        const UploadId = `upload-${f.pending.size + 1}`;
        f.pending.set(UploadId, { ...i, parts: [] });
        return { UploadId };
      }
      if (command instanceof ListPartsCommand) {
        const pending = f.pending.get(i.UploadId);
        if (!pending) throw missing("NoSuchUpload");
        assert.equal(pending.Key, i.Key);
        return { Parts: pending.parts, IsTruncated: false };
      }
      if (command instanceof CompleteMultipartUploadCommand) {
        const pending = f.pending.get(i.UploadId);
        if (!pending) throw missing("NoSuchUpload");
        assert.equal(i.MultipartUpload.Parts[0].ETag, pending.parts[0].ETag);
        assert.equal(f.objects.has(i.Key), false, "never overwrite a completed original");
        f.objects.set(i.Key, {
          ContentType: pending.ContentType, ContentLength: pending.parts[0].Size,
          Metadata: pending.Metadata, VersionId: "b2-version-1"
        });
        f.pending.delete(i.UploadId);
        if (f.completeErrorAfterWrite) throw new Error("B2 response lost after completion");
        return { ETag: "completed-etag" };
      }
      if (command instanceof AbortMultipartUploadCommand) { f.pending.delete(i.UploadId); return {}; }
      throw new Error("Unexpected B2 operation");
    },
    upload(index = f.signed.length - 1, size) {
      const i = f.signed[index].command.input;
      const pending = f.pending.get(i.UploadId);
      if (!pending) throw missing("NoSuchUpload");
      pending.parts = [{ PartNumber: 1, Size: size ?? i.ContentLength, ETag: "server-verified-etag" }];
    }
  };
  f.options = {
    query: f.query,
    // Model project-row serialization and rollback while preserving B2 state.
    runTransaction: async work => {
      const previous = f.lockTail;
      let release;
      f.lockTail = new Promise(resolve => { release = resolve; });
      await previous;
      const saved = structuredClone(f.assets);
      try {
        const result = await work({});
        if (f.commitError) throw new Error("commit response lost");
        return result;
      } catch (error) { f.assets = saved; throw error; }
      finally { release(); }
    },
    queryTransaction: (_connection, sql, params) => f.query(sql, params),
    getClient: () => ({ send: f.send }), getBucket: () => f.bucket,
    getSecret: () => f.secret, now: () => f.time,
    presign: async (_client, command, options) => {
      if (f.signError) throw f.signError;
      assert.ok(command instanceof UploadPartCommand);
      f.signed.push({ command, options });
      return `https://private-b2.example/upload-${f.signed.length}`;
    }
  };
  f.service = createVideoOriginalUploadService(f.options);
  f.issue = (input = INPUT, actor = ACTOR, projectId = 15) => f.service.requestUpload(projectId, input, actor);
  f.confirm = (issued, body = {}, actor = ACTOR, projectId = 15) =>
    f.service.confirmUpload(projectId, { ...body, confirmationToken: issued.confirmationToken }, actor);
  return f;
}

async function appFor(t, f) {
  activeFixture = f;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get("x-test-user")) req.session = {
      user: { id: Number(req.get("x-test-user")), role: "owner" },
      save: done => done(), destroy: done => done()
    };
    next();
  });
  app.use(preventAuthenticatedApiCaching);
  app.use(protectAuthenticatedApiWritesByOrigin);
  app.use("/api", createVideoProjectRoutes());
  app.use("/api", createVideoOriginalUploadRoutes({ uploads: f.service }));
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return async (suffix, body, userId = 1, method = "POST", customOrigin = origin) => {
    const response = await fetch(`${origin}/api/video-studio/projects/${suffix}`, {
      method, headers: {
        origin: customOrigin, "content-type": "application/json",
        ...(userId === null ? {} : { "x-test-user": String(userId) })
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
}

test("real back-office auth and origin protection guard both upload endpoints and original detail", async t => {
  const f = fixture();
  const request = await appFor(t, f);
  for (const suffix of ["15/originals/upload-url", "15/originals/confirm-upload"]) {
    assert.equal((await request(suffix, INPUT, null)).status, 401);
    for (const actor of [4, 5]) assert.equal((await request(suffix, INPUT, actor)).status, 403);
    assert.equal((await request(suffix, INPUT, 1, "POST", "https://attacker.example")).status, 403);
  }
  assert.equal((await request("15", undefined, null, "GET")).status, 401);
  assert.equal((await request("15", undefined, 4, "GET")).status, 403);
  assert.equal(f.commands.length, 0);
  for (const actor of [1, 2, 3]) {
    const issued = await request("15/originals/upload-url", INPUT, actor);
    assert.equal(issued.status, 200);
    f.upload();
    const result = await request("15/originals/confirm-upload", {
      confirmationToken: issued.body.confirmationToken, created_by: 999, asset_role: "edited",
      storage_key: "customers/1/events/2/videos/evil.mp4", version_number: 999, source_asset_id: 7
    }, actor);
    assert.equal(result.status, 201);
    assert.equal(result.body.asset.created_by, actor);
    assert.equal(result.body.asset.asset_role, "original");
    assert.equal(result.body.asset.version_number, 1);
    assert.equal(result.body.asset.source_asset_id, null);
    assert.equal(result.body.asset.storage_key, undefined);
  }
  assert.equal(f.assets.length, 3);
  assert.equal(f.audits.length, 3);
  const detail = await request("15", undefined, 2, "GET");
  assert.equal(detail.status, 200);
  assert.equal(detail.body.original_assets.length, 3);
  assert.equal(detail.headers.get("cache-control"), "no-store");
  assert.equal(JSON.stringify(detail.body).includes("storage_key"), false);
  const other = await request("16", undefined, 2, "GET");
  assert.deepEqual(other.body.original_assets, []);
});

test("projects and actor IDs are validated before any B2 call", async () => {
  const f = fixture();
  for (const id of [0, -1, "15/../16", "%2e%2e", "15 OR 1=1", {}, true]) {
    await assert.rejects(f.issue(INPUT, ACTOR, id), error => error.statusCode === 400);
  }
  await assert.rejects(f.issue(INPUT, ACTOR, 999), error => error.statusCode === 404);
  await assert.rejects(f.issue(INPUT, { actorId: undefined }), error => error.statusCode === 400);
  assert.equal(f.commands.length, 0);
});

test("MP4 and MOV reuse the supported size limit and generate unique project-only keys", async () => {
  const f = fixture();
  for (const input of [INPUT, { fileName: "Party.MOV", contentType: " video/quicktime ", fileSize: VIDEO_MAX_BYTES }]) {
    const issued = await f.issue({ ...input, prefix: "../../", bucketName: "evil", storage_key: "evil" });
    assert.equal(issued.expiresIn, MEDIA_UPLOAD_EXPIRY_SECONDS);
    assert.equal(issued.confirmationExpiresIn, 86400);
    assert.equal(issued.method, "PUT");
    assert.equal(JSON.stringify(issued).includes(f.secret), false);
    assert.deepEqual(Object.keys(issued).sort(), [
      "uploadUrl", "method", "headers", "confirmationToken", "expiresIn", "confirmationExpiresIn"
    ].sort());
    const command = f.signed.at(-1).command;
    assert.equal(command.input.ContentLength, input.fileSize);
    assert.equal(command.input.PartNumber, 1);
    assert.equal(command.input.Bucket, f.bucket);
    assert.match(command.input.Key, /^ai-video-studio\/projects\/15\/originals\/[0-9a-f-]+\.(mp4|mov)$/);
    f.upload();
    assert.equal((await f.confirm(issued)).asset.file_size, input.fileSize);
  }
  assert.notEqual(f.signed[0].command.input.Key, f.signed[1].command.input.Key);
  assert.equal(f.assets.length, 2);
});

test("unsupported MIME/extension, invalid filenames and unsafe sizes are rejected", async () => {
  const f = fixture();
  for (const fileName of ["", " ", null, {}, 123, "x".repeat(256), "bad\n.mp4"]) {
    await assert.rejects(f.issue({ ...INPUT, fileName }), error => error.statusCode === 400);
  }
  for (const fileName of ["image.jpg", "archive.zip", "script.exe", "clip.webm", "clip.mov", ".mp4"]) {
    await assert.rejects(f.issue({ ...INPUT, fileName }), error => error.statusCode === 415);
  }
  for (const contentType of ["application/octet-stream", "image/jpeg", "video/webm", "video/mov", {}, null]) {
    await assert.rejects(f.issue({ ...INPUT, contentType }), error => error.statusCode === 415);
  }
  for (const fileSize of [0, -1, 1.5, true, [], {}, "", "1e3", "0x400", Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(f.issue({ ...INPUT, fileSize }), error => error.statusCode === 400);
  }
  await assert.rejects(f.issue({ ...INPUT, fileSize: VIDEO_MAX_BYTES + 1 }), error => error.statusCode === 413);
  assert.equal(f.commands.length, 0);
});

test("path-like display names cannot control object identity or escape the project namespace", async () => {
  const f = fixture();
  for (const fileName of ["../../evil.mp4", "C:\\video\\evil.mp4", "%2e%2e%2fother.mp4", "/absolute/path/video.mp4"]) {
    const issued = await f.issue({ ...INPUT, fileName, key: "other-project", projectId: 16 });
    const key = f.signed.at(-1).command.input.Key;
    assert.match(key, /^ai-video-studio\/projects\/15\/originals\/[0-9a-f-]+\.mp4$/);
    assert.doesNotMatch(key, /customers\/|\.\.|%|\\/);
    f.upload();
    const result = await f.confirm(issued, { fileName: "attack.exe", key: "../../evil" });
    assert.match(result.asset.original_name, /^[a-zA-Z0-9_-]+\.mp4$/);
  }
});

test("tickets bind actor, project, bucket and expected metadata and expire independently of PUT URLs", async () => {
  const f = fixture();
  const issued = await f.issue();
  await assert.rejects(f.confirm(issued, {}, { actorId: 2 }), error => error.statusCode === 403);
  await assert.rejects(f.confirm(issued, {}, ACTOR, 16), error => error.statusCode === 403);
  const [payload, signature] = issued.confirmationToken.split(".");
  const tampered = JSON.parse(Buffer.from(payload, "base64url"));
  tampered.projectId = 16;
  tampered.fileSize = 1;
  const forged = `${Buffer.from(JSON.stringify(tampered)).toString("base64url")}.${signature}`;
  await assert.rejects(f.confirm({ confirmationToken: forged }), error => error.statusCode === 400);
  for (const confirmationToken of [undefined, "../x", "a.b", "x".repeat(4097), {}, null]) {
    await assert.rejects(f.confirm({ confirmationToken }), error => error.statusCode === 400);
  }
  f.bucket = "another-private-bucket";
  await assert.rejects(f.confirm(issued), error => error.statusCode === 400);
  f.bucket = "private-test-bucket";
  f.time += MEDIA_UPLOAD_EXPIRY_SECONDS * 1000 + 1;
  f.upload();
  assert.equal((await f.confirm(issued)).asset.asset_role, "original");
  f.time += 86400 * 1000;
  await assert.rejects(f.confirm(issued), error => error.statusCode === 410);
});

test("confirmation independently lists B2 parts, completes with B2 ETag and verifies HEAD", async () => {
  const f = fixture();
  const issued = await f.issue();
  await assert.rejects(f.confirm(issued, { success: true }), error => error.statusCode === 409);
  assert.equal(f.assets.length, 0);
  f.upload();
  const result = await f.confirm(issued, { ETag: "forged-etag", fileSize: 2, contentType: "image/jpeg" });
  assert.equal(result.alreadyConfirmed, false);
  assert.ok(f.commands.some(command => command instanceof ListPartsCommand));
  const completion = f.commands.find(command => command instanceof CompleteMultipartUploadCommand);
  assert.deepEqual(completion.input.MultipartUpload.Parts, [{ PartNumber: 1, ETag: "server-verified-etag" }]);
  assert.ok(f.commands.at(-1) instanceof HeadObjectCommand);
  assert.equal(f.assets.length, 1);
  assert.equal(f.assets[0].mime_type, INPUT.contentType);
  assert.equal(f.assets[0].file_size, INPUT.fileSize);
  assert.ok(f.sql.some(call => /FROM video_projects.*FOR UPDATE/.test(call.sql)));
});

test("missing objects, malformed parts and post-upload MIME/size/intent mismatches never register an asset", async () => {
  for (const headPatch of [
    { ContentType: "image/jpeg" }, { ContentLength: 1025 },
    { ContentLength: "9007199254740993" }, { Metadata: {} }
  ]) {
    const f = fixture();
    const issued = await f.issue();
    f.upload();
    f.headPatch = headPatch;
    await assert.rejects(f.confirm(issued), error => error.statusCode === 409);
    assert.equal(f.assets.length, 0);
  }
  const f = fixture();
  const issued = await f.issue();
  f.upload(undefined, 1);
  await assert.rejects(f.confirm(issued), error => error.statusCode === 409);
  assert.equal(f.commands.some(command => command instanceof CompleteMultipartUploadCommand), false);
  f.pending.clear();
  await assert.rejects(f.confirm(issued), error => error.statusCode === 404);
  assert.equal(f.assets.length, 0);
  const missingHead = fixture();
  const pendingHead = await missingHead.issue();
  missingHead.upload();
  missingHead.hideCompletedHead = true;
  await assert.rejects(missingHead.confirm(pendingHead), error => error.statusCode === 404);
  assert.equal(missingHead.assets.length, 0);
});

test("sequential and concurrent confirmations return one original and completed upload URLs cannot replace it", async () => {
  const f = fixture();
  const issued = await f.issue();
  f.upload();
  const results = await Promise.all([f.confirm(issued), f.confirm(issued), f.confirm(issued)]);
  assert.equal(f.assets.length, 1);
  assert.equal(results.filter(result => !result.alreadyConfirmed).length, 1);
  assert.deepEqual(results.map(result => result.asset.id), [1, 1, 1]);
  assert.equal((await f.confirm(issued)).alreadyConfirmed, true);
  const original = structuredClone([...f.objects.values()][0]);
  assert.throws(() => f.upload(), error => error.name === "NoSuchUpload");
  assert.deepEqual([...f.objects.values()][0], original);
  assert.equal(f.commands.filter(command => command instanceof CompleteMultipartUploadCommand).length, 1);
});

test("DB failure or lost B2 completion response is retryable after a service restart without another write to B2", async () => {
  for (const failure of ["insertError", "commitError", "completeErrorAfterWrite"]) {
    const f = fixture();
    const issued = await f.issue();
    f.upload();
    f[failure] = failure === "insertError" ? new Error("registration failed") : true;
    await assert.rejects(f.confirm(issued));
    assert.equal(f.assets.length, 0);
    assert.equal(f.objects.size, 1);
    f[failure] = false;
    f.service = createVideoOriginalUploadService(f.options);
    const recovered = await f.confirm(issued);
    assert.equal(recovered.asset.id, 1);
    assert.equal(f.assets.length, 1);
    assert.equal(f.commands.filter(command => command instanceof CompleteMultipartUploadCommand).length, 1);
  }
});

test("confirmation checks project existence again and no asset leaks across project listings", async () => {
  const f = fixture();
  const issued = await f.issue();
  f.upload();
  f.projects.delete(15);
  await assert.rejects(f.confirm(issued), error => error.statusCode === 404);
  assert.equal(f.assets.length, 0);
  f.projects.add(15);
  await f.confirm(issued);
  f.assets.push({ ...f.assets[0], id: 2, project_id: 16 });
  f.assets.push({ ...f.assets[0], id: 3, asset_role: "edited" });
  const rows = await listVideoOriginalAssets(15, { query: f.query });
  assert.deepEqual(rows.map(row => row.id), [1]);
  assert.equal(rows[0].storage_key, undefined);
});

test("presign failure aborts only its unissued multipart upload and generates no asset", async () => {
  const f = fixture();
  f.signError = new Error("signing unavailable");
  await assert.rejects(f.issue(), /signing unavailable/);
  assert.ok(f.commands.at(-1) instanceof AbortMultipartUploadCommand);
  assert.equal(f.pending.size, 0);
  assert.equal(f.assets.length, 0);
});

test("real presigner binds key, upload ID, part number and content length without network calls", async () => {
  const f = fixture();
  const client = new S3Client({
    endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004",
    credentials: { accessKeyId: "test-access-id", secretAccessKey: "test-secret-do-not-expose" }
  });
  f.service = createVideoOriginalUploadService({
    ...f.options, presign: (_client, command, options) => getSignedUrl(client, command, options)
  });
  const issued = await f.issue();
  const url = new URL(issued.uploadUrl);
  assert.match(url.pathname, /ai-video-studio\/projects\/15\/originals\/[0-9a-f-]+\.mp4$/);
  assert.equal(url.searchParams.get("partNumber"), "1");
  assert.equal(url.searchParams.get("uploadId"), "upload-1");
  assert.equal(url.searchParams.get("X-Amz-Expires"), String(MEDIA_UPLOAD_EXPIRY_SECONDS));
  assert.match(url.searchParams.get("X-Amz-SignedHeaders"), /content-length/);
  assert.equal([...url.searchParams.keys()].some(key => key.includes("checksum")), false);
  assert.equal(await client.config.requestChecksumCalculation(), "WHEN_SUPPORTED");
  assert.equal(issued.uploadUrl.includes("test-secret-do-not-expose"), false);
  client.destroy();
});

test("central error handler hides storage/SQL details and duplicate confirmation does not duplicate audit", async t => {
  const f = fixture();
  const request = await appFor(t, f);
  const logs = [];
  t.mock.method(console, "error", (...args) => logs.push(args));
  const issued = await request("15/originals/upload-url", INPUT);
  f.upload();
  f.insertError = Object.assign(new Error("SQL secret=private-token stack details"), { code: "ER_TEST_ERROR" });
  const body = { confirmationToken: issued.body.confirmationToken };
  const failed = await request("15/originals/confirm-upload", body);
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, { message: "An unexpected server error occurred." });
  assert.equal(JSON.stringify(logs).includes("private-token"), false);
  assert.equal(f.audits.length, 0);
  f.insertError = null;
  assert.equal((await request("15/originals/confirm-upload", body)).status, 201);
  assert.equal((await request("15/originals/confirm-upload", body)).status, 200);
  assert.equal(f.audits.length, 1);
  f.sendError = new Error("B2 secret=private-token");
  const b2Failed = await request("15/originals/upload-url", INPUT);
  assert.equal(b2Failed.status, 500);
  assert.equal(JSON.stringify(b2Failed.body).includes("private-token"), false);
});

test("upload route registration inherits existing global security and no processing is introduced", () => {
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  const position = server.indexOf("createVideoOriginalUploadRoutes()");
  assert.ok(position > server.indexOf("app.use(protectAuthenticatedApiWritesByOrigin)"));
  assert.ok(position < server.indexOf("app.use(globalErrorHandler)"));
  const service = fs.readFileSync(path.join(__dirname, "../src/services/video-studio/video-original-upload.js"), "utf8");
  assert.doesNotMatch(service, /video_processing_jobs|PutObjectCommand|CopyObjectCommand|GetObjectCommand|customers\//);
});
