const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { HeadObjectCommand, PutObjectCommand, ListObjectVersionsCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { createVideoProxyStorage, validateProxyKey } = require("../src/services/video-studio/video-proxy-storage");
const original = { id: 21, project_id: 15, duration_seconds: 10, audio_codec: "aac" };
const metadata = { duration_seconds: 10, width: 1280, height: 720, fps: 30, video_codec: "h264", audio_codec: "aac", file_size: 5 };

test("private proxy upload streams from disk with a generated project UUID and verifies exact B2 metadata", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-proxy-storage-test-"));
  t.after(async () => {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("partyshop-proxy-storage-test-"));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const file = path.join(directory, "analysis-proxy.mp4");
  await fs.writeFile(file, "proxy");
  let bytes = 0;
  const service = createVideoProxyStorage({
    getBucket: () => "private-bucket", getClient: () => ({ send: async (command, options) => {
      assert.equal(command.input.Bucket, "private-bucket");
      assert.equal(command.input.ACL, undefined);
      assert.ok(options.abortSignal);
      if (command instanceof PutObjectCommand) {
        assert.ok(command.input.Body instanceof Readable);
        assert.equal(command.input.ContentType, "video/mp4");
        assert.equal(command.input.ContentLength, 5);
        for await (const chunk of command.input.Body) bytes += chunk.length;
        return { VersionId: "new-version" };
      }
      assert.ok(command instanceof HeadObjectCommand);
      return { ContentLength: 5, ContentType: "video/mp4" };
    } })
  });
  const proxy = service.prepare({ ...original, storage_key: "attacker" }, metadata);
  assert.match(proxy.storage_key, /^ai-video-studio\/projects\/15\/proxies\/[a-f0-9-]{36}\.mp4$/);
  assert.notEqual(service.prepare(original, metadata).storage_key, proxy.storage_key);
  await service.upload(proxy, file);
  assert.equal(bytes, 5);
  assert.equal(await service.verify(proxy), true);
  for (const key of ["customers/file.mp4", "../file", proxy.storage_key.replace("/15/", "/16/")]) {
    assert.throws(() => validateProxyKey(key, 15), { code: "INVALID_PROXY" });
  }
});

test("reuse checks newest valid metadata and B2 presence; missing or corrupt objects permit a new version", async () => {
  let rows = [];
  let head = { ContentLength: 5, ContentType: "video/mp4" };
  let calls = 0;
  const service = createVideoProxyStorage({
    query: async (sql, params) => { assert.match(sql, /source_asset_id = \?.*asset_role = 'proxy'/s); assert.deepEqual(params, [15, 21]); return rows; },
    getBucket: () => "private", getClient: () => ({ send: async () => { calls++; if (head instanceof Error) throw head; return head; } })
  });
  const proxy = { ...service.prepare(original, metadata), id: 100, asset_role: "proxy", version_number: 1 };
  rows = [proxy];
  assert.equal((await service.findValid(original)).id, 100);
  assert.equal((await service.findValid(original)).storage_key, proxy.storage_key);
  head = { ContentLength: 10, ContentType: "video/mp4" };
  assert.equal(await service.findValid(original), null);
  head = { ContentLength: 5, ContentType: "text/html" };
  assert.equal(await service.findValid(original), null);
  head = Object.assign(new Error("missing"), { name: "NotFound" });
  assert.equal(await service.findValid(original), null);
  head = new Error("credentials private");
  await assert.rejects(service.findValid(original), { code: "PROXY_VERIFICATION_FAILED" });
  const before = calls;
  rows = [{ ...proxy, source_asset_id: 999 }, { ...proxy, storage_key: "customers/private" }, { ...proxy, duration_seconds: 1 }];
  assert.equal(await service.findValid(original), null);
  assert.equal(calls, before);
});

test("orphan cleanup deletes only exact newly generated key versions, including lost PUT responses", async () => {
  const deleted = [];
  const service = createVideoProxyStorage({
    getBucket: () => "private", getClient: () => ({ send: async command => {
      if (command instanceof ListObjectVersionsCommand) return {
        Versions: [{ Key: command.input.Prefix, VersionId: "owned-version" }, { Key: `${command.input.Prefix}-other`, VersionId: "unrelated" }]
      };
      assert.ok(command instanceof DeleteObjectCommand);
      deleted.push(command.input);
      return {};
    } })
  });
  const proxy = service.prepare(original, metadata);
  await service.remove(proxy);
  assert.deepEqual(deleted, [{ Bucket: "private", Key: proxy.storage_key, VersionId: "owned-version" }]);
});
