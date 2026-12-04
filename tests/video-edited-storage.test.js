const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { PutObjectCommand, HeadObjectCommand, ListObjectVersionsCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
const { createVideoEditedStorage, validateEditedKey } = require("../src/services/video-studio/video-edited-storage");
const original = { id: 21, project_id: 15, asset_role: "original" };
const metadata = { file_size: 8, duration_seconds: 4.5, width: 1920, height: 1080, fps: 24, video_codec: "h264", audio_codec: "aac" };
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "partyshop-video-highlight-"));
  t.after(async () => { assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^partyshop-video-highlight-/); await fs.rm(directory, { recursive: true, force: true }); });
  const f = { calls: [], file: path.join(directory, "highlight.mp4"), versions: [], head: { ContentLength: 8, ContentType: "video/mp4" } };
  await fs.writeFile(f.file, "rendered");
  f.service = createVideoEditedStorage({ getBucket: () => "private", getClient: () => ({ send: async command => {
    f.calls.push(command);
    if (command instanceof PutObjectCommand) {
      assert.equal(Buffer.isBuffer(command.input.Body), false); assert.equal(typeof command.input.Body.pipe, "function");
      let bytes = 0; for await (const chunk of command.input.Body) bytes += chunk.length;
      assert.equal(bytes, 8); f.body = command.input.Body;
      f.versions.push({ Key: command.input.Key, VersionId: "owned-v1" });
      if (f.putFailure) throw new Error("B2 credentials private-path");
      f.afterPut?.(); return {};
    }
    if (command instanceof HeadObjectCommand) { if (f.headFailure) throw f.headFailure; return f.head; }
    if (command instanceof ListObjectVersionsCommand) return { Versions: [...f.versions], DeleteMarkers: f.markers || [], IsTruncated: false };
    if (command instanceof DeleteObjectCommand) { f.versions = f.versions.filter(value => value.Key !== command.input.Key || value.VersionId !== command.input.VersionId); return {}; }
    assert.fail("Unexpected storage command");
  } }) });
  f.asset = f.service.prepare(original, metadata);
  return f;
}
test("edited keys are private, server-generated, strictly scoped and immutable", async t => {
  const f = await fixture(t);
  assert.match(f.asset.storage_key, /^ai-video-studio\/projects\/15\/edited\/[a-f0-9-]{36}\.mp4$/);
  assert.equal(validateEditedKey(f.asset.storage_key, 15), f.asset.storage_key);
  assert.notEqual(f.service.prepare(original, metadata).storage_key, f.asset.storage_key);
  assert.equal(Object.isFrozen(f.asset), true);
  assert.equal(f.asset.asset_role, "edited"); assert.equal(f.asset.source_asset_id, 21);
  for (const key of [f.asset.storage_key.replace("/15/", "/16/"), ...["originals", "proxies", "analysis", "../edited"].map(folder => f.asset.storage_key.replace("/edited/", `/${folder}/`)),
    "customers/15/a.mp4", `https://example/${f.asset.storage_key}`, f.asset.storage_key.replace(".mp4", ".mov"), f.asset.storage_key.replace(/[^/]+$/, "foo.mp4")]) assert.throws(() => validateEditedKey(key, 15));
  assert.throws(() => f.service.prepare({ ...original, asset_role: "proxy" }, metadata));
});
test("stream upload requires exact HeadObject verification and returns trusted fields only", async t => {
  const f = await fixture(t);
  assert.equal(await f.service.upload(f.asset, f.file), f.asset);
  assert.deepEqual(f.calls.map(command => command.constructor.name), ["PutObjectCommand", "HeadObjectCommand"]);
  const put = f.calls[0].input;
  assert.equal(put.ContentType, "video/mp4"); assert.equal(put.ContentLength, 8); assert.equal(put.ACL, undefined);
  assert.equal(f.body.destroyed, true);
  await assert.rejects(f.service.upload(f.asset, f.file), { code: "EDITED_UPLOAD_FAILED" });
});
test("verification failure, ambiguous PUT and cancellation remove only this attempt's versions", async t => {
  for (const mode of ["length", "mime", "outage", "missing", "put", "abort"]) {
    const f = await fixture(t), controller = new AbortController();
    const unrelated = ["originals/source.mp4", "proxies/source.mp4", "analysis/original-21.json", "edited/another.mp4"].map(name => ({ Key: `ai-video-studio/projects/15/${name}`, VersionId: name }));
    f.versions.push(...unrelated);
    f.markers = [{ Key: f.asset.storage_key, VersionId: "owned-marker" }, { Key: f.asset.storage_key + "other", VersionId: "foreign-marker" }];
    if (mode === "length") f.head.ContentLength = 9;
    if (mode === "mime") f.head.ContentType = "image/jpeg";
    if (mode === "outage") f.headFailure = new Error("credentials private-path");
    if (mode === "missing") f.headFailure = Object.assign(new Error("missing"), { name: "NoSuchKey" });
    if (mode === "put") f.putFailure = true;
    if (mode === "abort") f.afterPut = () => controller.abort();
    await assert.rejects(f.service.upload(f.asset, f.file, { signal: controller.signal }), error =>
      error.code === (mode === "abort" ? "WORKER_STOPPED" : mode === "put" ? "EDITED_UPLOAD_FAILED" : "EDITED_VERIFICATION_FAILED") && !/credentials|private-path/.test(error.message));
    assert.deepEqual(f.versions, unrelated);
    assert.deepEqual(f.calls.filter(command => command instanceof DeleteObjectCommand).map(command => [command.input.Key, command.input.VersionId]),
      [[f.asset.storage_key, "owned-v1"], [f.asset.storage_key, "owned-marker"]]);
    assert.equal(await fs.readFile(f.file, "utf8"), "rendered");
  }
});
test("later failure can clean a verified upload, while arbitrary assets cannot be uploaded or removed", async t => {
  const f = await fixture(t); await f.service.upload(f.asset, f.file); await f.service.remove(f.asset);
  assert.equal(f.versions.length, 0);
  const count = f.calls.length; await f.service.remove(f.asset); assert.equal(f.calls.length, count);
  await assert.rejects(f.service.remove({ ...f.asset }), { code: "EDITED_UPLOAD_FAILED" });
  await assert.rejects(f.service.upload({ ...f.asset }, f.file), { code: "EDITED_UPLOAD_FAILED" });
});

test("concurrent uploads cannot reuse an attempt and invalid local files never reach B2", async t => {
  const f = await fixture(t);
  const results = await Promise.allSettled([f.service.upload(f.asset, f.file), f.service.upload(f.asset, f.file)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(f.calls.filter(command => command instanceof PutObjectCommand).length, 1);
  for (const file of [path.resolve("public/highlight.mp4"), path.join(path.dirname(f.file), "original.mp4"), "../highlight.mp4"]) {
    const asset = f.service.prepare(original, metadata);
    await assert.rejects(f.service.upload(asset, file), { code: "INVALID_EDITED_VIDEO" });
  }
  assert.equal(f.calls.filter(command => command instanceof PutObjectCommand).length, 1);
});
