const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { PutObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { createVideoAIAnalysisStorage, analysisKey, MAX_ANALYSIS_BYTES } = require("../src/services/video-studio/video-ai-analysis-storage");
const context = { project_id: 15, original_asset_id: 21, proxy_asset_id: 31, model: "test-model",
  duration: 10, target_duration_seconds: 7 };
const analysis = { summary: "Summary", moments: [{ start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Moment" }] };
function fixture() {
  const f = { calls: [], type: "application/json", bytes: null };
  f.service = createVideoAIAnalysisStorage({ getBucket: () => "private", getClient: () => ({ send: async command => {
    f.calls.push(command);
    assert.equal(command.input.Key, "ai-video-studio/projects/15/analysis/original-21.json");
    if (f.failure) throw f.failure;
    if (command instanceof PutObjectCommand) {
      if (f.dropWrite) return {};
      f.bytes = command.input.Body; return {};
    }
    assert.ok(command instanceof GetObjectCommand);
    if (!f.bytes) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
    f.body = Readable.from([f.bytes]);
    return { Body: f.body, ContentLength: f.size ?? f.bytes.length, ContentType: f.type };
  } }) });
  return f;
}
test("private deterministic JSON is validated, bounded and verified before save returns", async () => {
  const f = fixture();
  assert.equal(await f.service.read(context), null);
  const saved = await f.service.save({ ...context, storage_key: "attacker", GEMINI_API_KEY: "private-key" }, analysis);
  assert.equal(saved.schema_version, 1);
  assert.equal(saved.highlight_policy_version, 1);
  assert.equal(saved.target_duration_seconds, 7);
  assert.deepEqual(saved.analysis, analysis);
  assert.deepEqual(await f.service.read(context), saved);
  const put = f.calls.find(call => call instanceof PutObjectCommand).input;
  assert.equal(put.ContentType, "application/json");
  assert.equal(put.ContentLength, put.Body.length);
  assert.ok(put.Body.length <= MAX_ANALYSIS_BYTES);
  assert.equal(put.ACL, undefined);
  assert.doesNotMatch(put.Body.toString(), /private-key|storage_key|fileUri|attacker/);
  assert.throws(() => analysisKey({ ...context, original_asset_id: "../21" }));
});
test("wrong scope, proxy, model, schema, timestamps and unexpected fields cannot be reused", async () => {
  for (const change of [{ project_id: 16 }, { original_asset_id: 22 }, { proxy_asset_id: 32 }, { model: "old-model" },
    { schema_version: 2 }, { highlight_policy_version: 0 }, { target_duration_seconds: 8 },
    { created_at: "bad" }, { storage_key: "secret" }, { project_id: "15" },
    { analysis: { ...analysis, moments: [{ ...analysis.moments[0], end_seconds: 11 }] } }]) {
    const f = fixture(); const saved = await f.service.save(context, analysis);
    f.bytes = Buffer.from(JSON.stringify({ ...saved, ...change }));
    assert.equal(await f.service.read(context), null);
  }
  const f = fixture(); await f.service.save(context, analysis);
  assert.equal(await f.service.read({ ...context, model: "new-model" }), null);
  assert.equal(await f.service.read({ ...context, proxy_asset_id: 99 }), null);
  assert.equal(await f.service.read({ ...context, target_duration_seconds: 6 }), null);
  assert.equal(await f.service.read({ ...context, duration: 2 }), null);
  const legacy = fixture(); const current = await legacy.service.save(context, analysis);
  const { highlight_policy_version, ...oldEnvelope } = current;
  assert.equal(highlight_policy_version, 1);
  legacy.bytes = Buffer.from(JSON.stringify(oldEnvelope));
  assert.equal(await legacy.service.read(context), null);
});
test("malformed, wrong MIME and oversized or truncated JSON are rejected with bounded reads", async () => {
  for (const change of [{ bytes: Buffer.from("bad") }, { type: "text/html" }, { size: MAX_ANALYSIS_BYTES + 1 },
    { size: 1 }, { size: 10000 }, { bytes: Buffer.alloc(MAX_ANALYSIS_BYTES + 1), size: MAX_ANALYSIS_BYTES }]) {
    const f = fixture(); await f.service.save(context, analysis); Object.assign(f, change);
    assert.equal(await f.service.read(context), null);
    assert.equal(f.body.destroyed, true);
  }
});
test("storage outages and failed write verification fail safely without deleting historical objects", async () => {
  const f = fixture(); f.failure = new Error("credentials SQL C:/private");
  for (const operation of [() => f.service.read(context), () => f.service.save(context, analysis)]) {
    await assert.rejects(operation(), error => error.code === "AI_ANALYSIS_STORAGE_FAILED" && !/credentials|SQL|private\//.test(error.message));
  }
  f.failure = null; f.dropWrite = true;
  await assert.rejects(f.service.save(context, analysis), { code: "AI_ANALYSIS_STORAGE_FAILED" });
  assert.ok(f.calls.every(call => call instanceof PutObjectCommand || call instanceof GetObjectCommand));
});
