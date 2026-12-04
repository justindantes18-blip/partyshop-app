const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
let active;
const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  query(sql, params, callback) {
    Promise.resolve().then(() => active.query(sql, params)).then(rows => callback(null, rows), callback);
  }
} };
const { createVideoProcessingJobs, videoJobResponse } = require("../src/services/video-studio/video-processing-jobs");
const { highlightRenderName } = require("../src/services/video-studio/video-highlight-render-identity");
const { createVideoProcessingRoutes } = require("../src/routes/video-studio/video-processing-routes");
const { globalErrorHandler } = require("../src/middleware/errors");
const { protectAuthenticatedApiWritesByOrigin } = require("../src/middleware/security");

const METADATA = { duration_seconds: 10, width: 1920, height: 1080, fps: 29.97, video_codec: "h264", audio_codec: "aac" };
function prepareAI(f) {
  f.configured = true;
  Object.assign(f.asset, METADATA);
  f.validProxy = { id: 31, duration_seconds: 9.9 };
  f.ai = () => f.service.startAI(15, 21, { actorId: 1 });
}

function prepareHighlight(f) {
  prepareAI(f);
  f.savedAnalysis = {
    schema_version: 1, highlight_policy_version: 1, project_id: 15, original_asset_id: 21,
    proxy_asset_id: 31, model: "test-model", target_duration_seconds: 7,
    created_at: "2026-09-07T00:00:00.000Z",
    analysis: { summary: "Saved", moments: [{ start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Payoff" }] }
  };
  f.highlight = () => f.service.startHighlight(15, 21, { actorId: 1 });
}

function prepareCompletedFinal(f) {
  prepareHighlight(f);
  const asset = {
    id: 250, project_id: 15, source_asset_id: 21, asset_role: "edited", mime_type: "video/mp4",
    storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440002.mp4",
    original_name: "highlight-previous-selection.mp4", file_size: 700, duration_seconds: 7,
    width: 1920, height: 1080, fps: 29.97, video_codec: "h264", audio_codec: "aac",
    version_number: 1, created_by: 1
  };
  f.edited.push(asset);
  f.jobs.push({
    id: 1, project_id: 15, original_asset_id: 21, edited_asset_id: asset.id,
    status: "probe_completed", progress_percent: 100, current_stage: "edited_video_ready",
    target_duration_seconds: 7, attempt_count: 1, error_code: null, error_message: null,
    created_by: 1, created_at: "2026-09-07T00:00:00Z", started_at: "2026-09-07T00:01:00Z",
    completed_at: "2026-09-07T00:02:00Z", updated_at: "2026-09-07T00:02:00Z"
  });
  return asset;
}

test("AI routes require real current back-office authorization and reject cross-origin writes", async t => {
  const f = fixture(); prepareAI(f);
  const request = await appFor(t, f);
  for (const [suffix, method] of [["ai-status", "GET"], ["15/originals/21/analyze-with-ai", "POST"],
    ["15/originals/21/ai-analysis", "GET"], ["15/originals/21/create-highlight", "POST"],
    ["15/originals/21/generate-another-highlight", "POST"],
    ["15/processing-jobs", "GET"]]) {
    for (const [actor, status] of [[null, 401], [4, 403], [5, 403]]) {
      assert.equal((await request(suffix, undefined, actor, method)).status, status);
    }
  }
  for (const actor of [1, 2, 3]) assert.deepEqual((await request("ai-status", undefined, actor, "GET")).body, { gemini_configured: true });
  assert.equal((await request("15/originals/21/analyze-with-ai", {}, 1, "POST", "https://attacker.example")).status, 403);
  const queued = await request("15/originals/21/analyze-with-ai", {
    storage_key: "attacker", model: "attacker", created_by: 999, target_duration_seconds: 1, moments: [{ start_seconds: 0 }]
  });
  assert.equal(queued.status, 202);
  assert.equal(queued.body.job.current_stage, "queued_ai_analysis");
  assert.equal(queued.body.job.created_by, 1);
  assert.equal(queued.body.job.target_duration_seconds, 7);
  assert.equal((await request("15/originals/21/analyze-with-ai", {})).status, 200);
  assert.doesNotMatch(JSON.stringify(queued.body), /storage_key|attacker|work_kind/);
  assert.deepEqual((await request("15/originals/21/ai-analysis", undefined, 1, "GET")).body, { ready: false });
  assert.equal((await request("16/originals/21/ai-analysis", undefined, 1, "GET")).status, 404);
  assert.equal((await request("15/originals/999/ai-analysis", undefined, 1, "GET")).status, 404);
  const latest = (await request("15/processing-jobs", undefined, 1, "GET")).body.jobs;
  assert.equal(latest.length, 1);
  assert.equal(latest[0].id, queued.body.job.id);
  assert.doesNotMatch(JSON.stringify(latest), /storage_key|work_kind/);
});

test("AI enqueue preserves Phase 4 on missing config and rejects missing or cross-project resources", async () => {
  const f = fixture(); prepareAI(f);
  await f.start(); Object.assign(f.jobs[0], { status: "probe_completed", current_stage: "proxy_ready", progress_percent: 75 });
  const before = structuredClone(f.jobs);
  f.configured = false;
  await assert.rejects(f.ai(), { code: "GEMINI_NOT_CONFIGURED", statusCode: 409 });
  assert.deepEqual(f.jobs, before);
  f.configured = true;
  for (const [project, asset, status] of [[999, 21, 404], [16, 21, 404], [15, 999, 404], ["../15", 21, 400]]) {
    await assert.rejects(f.service.startAI(project, asset, { actorId: 1 }), { statusCode: status });
  }
  f.validProxy = null;
  await assert.rejects(f.ai(), { code: "GEMINI_PROXY_UNAVAILABLE" });
  assert.deepEqual(f.jobs, before);
});

test("AI starts serialize, claim preserves AI work and attempt guards protect terminal success", async () => {
  const f = fixture(); prepareAI(f);
  const results = await Promise.all([f.ai(), f.ai(), f.ai()]);
  assert.equal(f.jobs.length, 1);
  assert.equal(results.filter(row => !row.reused).length, 1);
  assert.equal(results[0].job.progress_percent, 75);
  const claims = await Promise.all([f.service.claim(), f.service.claim()]);
  const job = claims.find(Boolean);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(job.work_kind, "ai_analysis");
  assert.equal(job.current_stage, "preparing_ai_analysis");
  assert.equal(job.progress_percent, 76);
  assert.equal(job.target_duration_seconds, 7);
  await assert.rejects(f.service.finishAnalysis({ ...job, attempt_count: 99 }), { code: "DATABASE_UPDATE_FAILED" });
  await f.service.finishAnalysis(job);
  assert.equal(f.jobs[0].current_stage, "ai_analysis_ready");
  assert.equal(f.jobs[0].progress_percent, 85);
  assert.equal(f.jobs[0].edited_asset_id, null);
});

test("validated artifacts bypass the queue and real storage failure never silently spends again", async () => {
  const f = fixture(); prepareAI(f);
  f.savedAnalysis = { model: "test-model", target_duration_seconds: 7,
    analysis: { summary: "Saved", moments: [{ start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Payoff" }] } };
  const result = await f.ai();
  assert.equal(result.reused, true);
  assert.equal(result.job.current_stage, "ai_analysis_ready");
  assert.ok(result.job.completed_at);
  assert.equal(await f.service.claim(), null);
  assert.equal(f.analysisContext.duration, 9.9);
  assert.equal(f.analysisContext.target_duration_seconds, 7);
  assert.deepEqual(await f.service.getAnalysis(15, 21), { ready: true, model: "test-model", summary: "Saved",
    moments: [{ start_seconds: 1, end_seconds: 8, score: 0.9, reason: "Payoff" }] });
  f.savedAnalysis = null; f.storageFailure = true;
  await assert.rejects(f.ai(), { code: "AI_ANALYSIS_STORAGE_FAILED" });
  assert.equal(f.jobs.length, 1);
  f.storageFailure = false;
  assert.equal((await f.ai()).job.current_stage, "queued_ai_analysis");
});

test("explicit highlight action trusts only the saved current analysis and authenticated actor", async t => {
  const f = fixture(); prepareHighlight(f);
  const request = await appFor(t, f);
  assert.equal((await request("15/originals/21/create-highlight", {}, 1, "POST", "https://attacker.example")).status, 403);
  const queued = await request("15/originals/21/create-highlight", {
    moments: [{ start_seconds: 0, end_seconds: 1 }], target_duration_seconds: 1,
    storage_key: "attacker", created_by: 999, progress_percent: 100
  });
  assert.equal(queued.status, 202);
  assert.equal(queued.body.job.current_stage, "queued_highlight_render");
  assert.equal(queued.body.job.progress_percent, 85);
  assert.equal(queued.body.job.target_duration_seconds, 7);
  assert.equal(queued.body.job.created_by, 1);
  assert.doesNotMatch(JSON.stringify(queued.body), /attacker|storage_key|moments|work_kind/);
  assert.equal(f.activities.length, 1);
  assert.equal((await request("15/originals/21/create-highlight", {})).status, 200);
  assert.equal(f.jobs.length, 1);
});

test("highlight enqueue fails closed for missing, legacy or conflicting analysis state", async () => {
  const f = fixture(); prepareAI(f);
  await assert.rejects(f.service.startHighlight(15, 21, { actorId: 1 }),
    { code: "HIGHLIGHT_ANALYSIS_REQUIRED", statusCode: 409 });
  f.savedAnalysis = { analysis: { summary: "Legacy", moments: [{ start_seconds: 1, end_seconds: 8, score: 1, reason: "x" }] } };
  await assert.rejects(f.service.startHighlight(15, 21, { actorId: 1 }),
    { code: "HIGHLIGHT_ANALYSIS_REQUIRED", statusCode: 409 });
  prepareHighlight(f);
  f.savedAnalysis.analysis.moments = [{ start_seconds: 1, end_seconds: 50, score: 1, reason: "invalid" }];
  await assert.rejects(f.highlight(), { code: "AI_HIGHLIGHT_SELECTION_INVALID", statusCode: 409 });
  prepareHighlight(f);
  for (const [projectId, assetId, statusCode] of [[999, 21, 404], [16, 21, 404], [15, 999, 404], ["../15", 21, 400]]) {
    await assert.rejects(f.service.startHighlight(projectId, assetId, { actorId: 1 }), { statusCode });
  }
  f.savedAnalysis = null;
  await f.start();
  await assert.rejects(f.service.startHighlight(15, 21, { actorId: 1 }), { statusCode: 409 });
  assert.equal(f.jobs.length, 1);
});

test("highlight jobs serialize, claim once and atomically register the private edited asset", async () => {
  const f = fixture(); prepareHighlight(f);
  const starts = await Promise.all([f.highlight(), f.highlight(), f.highlight()]);
  assert.equal(f.jobs.length, 1);
  assert.equal(starts.filter(result => !result.reused).length, 1);
  const claims = await Promise.all([f.service.claim(), f.service.claim()]);
  const job = claims.find(Boolean);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(job.work_kind, "highlight_render");
  assert.equal(job.current_stage, "preparing_highlight_render");
  assert.equal(job.progress_percent, 85);
  const original = await f.service.loadOriginal(job);
  const trusted = await f.service.highlightContext(original, { targetDurationSeconds: job.target_duration_seconds });
  const edited = { project_id: 15, source_asset_id: 21, asset_role: "edited", mime_type: "video/mp4",
    storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440000.mp4",
    file_size: 700, duration_seconds: 7, width: 1920, height: 1080, fps: 29.97,
    video_codec: "h264", audio_codec: "aac" };
  f.edited.push({ ...edited, id: 199, original_name: "highlight-older-selection.mp4", version_number: 3, created_by: 1 });
  await assert.rejects(f.service.finishHighlight({ ...job, attempt_count: 99 }, original, edited, {
    renderIdentity: trusted.render_identity, targetDurationSeconds: 7
  }), { code: "DATABASE_UPDATE_FAILED" });
  assert.equal(f.edited.length, 1);
  await f.service.finishHighlight(job, original, edited, {
    renderIdentity: trusted.render_identity, targetDurationSeconds: 7
  });
  assert.equal(f.edited.length, 2);
  assert.match(f.edited[1].original_name, /^highlight-[a-f0-9]{64}\.mp4$/);
  assert.equal(f.edited[1].version_number, 4);
  assert.equal(f.jobs[0].status, "probe_completed");
  assert.equal(f.jobs[0].current_stage, "edited_video_ready");
  assert.equal(f.jobs[0].progress_percent, 100);
  assert.equal(f.jobs[0].edited_asset_id, f.edited[1].id);
  assert.equal((await f.highlight()).reused, true);
  assert.equal(f.jobs.length, 1);
});

test("failed highlight retry creates render work from the same saved analysis without restarting AI", async () => {
  const f = fixture(); prepareHighlight(f);
  const first = await f.highlight();
  const job = await f.service.claim();
  await f.service.fail(job, "rendering_highlight", Object.assign(new Error("raw ffmpeg"), { code: "HIGHLIGHT_RENDER_FAILED" }));
  const readsBefore = f.sql.length;
  const retry = await f.highlight();
  assert.equal(first.reused, false);
  assert.equal(retry.reused, false);
  assert.equal(retry.job.current_stage, "queued_highlight_render");
  assert.equal(retry.job.target_duration_seconds, 7);
  assert.equal(f.jobs.length, 2);
  assert.equal(f.jobs[0].status, "failed");
  assert.equal(f.sql.slice(readsBefore).some(call => /INSERT INTO video_processing_jobs/.test(call.sql)), true);
  assert.equal(f.sql.some(call => /queued_ai_analysis/.test(call.sql)), false);
});

test("a verified edited asset for the exact render identity is reused without another render", async () => {
  const f = fixture(); prepareHighlight(f);
  const trusted = await f.service.highlightContext({ ...f.asset }, { targetDurationSeconds: 7 });
  f.edited.push({ id: 250, project_id: 15, source_asset_id: 21, asset_role: "edited", mime_type: "video/mp4",
    storage_key: "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440002.mp4",
    original_name: highlightRenderName(trusted.render_identity), file_size: 700, duration_seconds: 7,
    width: 1920, height: 1080, fps: 29.97, video_codec: "h264", audio_codec: "aac",
    version_number: 2, created_by: 1 });
  const result = await f.highlight();
  assert.equal(result.reused, true);
  assert.equal(result.job.status, "probe_completed");
  assert.equal(result.job.current_stage, "edited_video_ready");
  assert.equal(result.job.progress_percent, 100);
  assert.equal(result.job.edited_asset_id, 250);
  assert.equal(await f.service.claim(), null);
});

test("Generate Another Highlight queues a fresh Gemini selection and automatically continues to rendering without replacing the prior asset", async () => {
  const f = fixture();
  const previous = prepareCompletedFinal(f);
  const starts = await Promise.all([
    f.service.startNewAnalysis(15, 21, { actorId: 1 }),
    f.service.startNewAnalysis(15, 21, { actorId: 1 }),
    f.service.startNewAnalysis(15, 21, { actorId: 1 })
  ]);
  assert.equal(starts.filter(result => !result.reused).length, 1);
  assert.equal(f.jobs.length, 2);
  assert.equal(f.jobs[1].current_stage, "queued_ai_reanalysis");
  assert.equal(f.jobs[1].progress_percent, 75);
  assert.equal(f.jobs[1].target_duration_seconds, 7);
  assert.equal(f.analysisReads, 0);
  assert.deepEqual(f.edited, [previous]);

  const claimed = await f.service.claim();
  assert.equal(claimed.work_kind, "ai_reanalysis");
  assert.equal(claimed.current_stage, "preparing_ai_reanalysis");
  assert.equal(claimed.progress_percent, 76);
  await f.service.finishAnalysis(claimed, { continueAutoEdit: true });
  assert.equal(f.jobs[1].status, "queued");
  assert.equal(f.jobs[1].current_stage, "queued_highlight_render");
  assert.equal(f.jobs.length, 2, "the same reanalysis job must continue automatically");
  assert.deepEqual(f.edited, [previous]);

  const render = await f.service.claim();
  assert.equal(render.work_kind, "highlight_render");
  assert.equal(render.current_stage, "preparing_highlight_render");
  assert.equal(f.jobs.length, 2);
  assert.deepEqual(f.edited, [previous]);
});

test("Generate Another Highlight requires a verified completed final and records only the explicit request", async t => {
  const missing = fixture(); prepareAI(missing);
  await assert.rejects(missing.service.startNewAnalysis(15, 21, { actorId: 1 }), { statusCode: 409 });

  const unavailable = fixture();
  const asset = prepareCompletedFinal(unavailable);
  unavailable.invalidEdited = asset;
  await assert.rejects(unavailable.service.startNewAnalysis(15, 21, { actorId: 1 }), { statusCode: 409 });
  assert.equal(unavailable.jobs.length, 1);
  assert.equal(unavailable.edited.length, 1);

  const f = fixture(); prepareCompletedFinal(f);
  const request = await appFor(t, f);
  assert.equal((await request("15/originals/21/generate-another-highlight", {}, 1, "POST", "https://attacker.example")).status, 403);
  const queued = await request("15/originals/21/generate-another-highlight", {
    storage_key: "attacker", moments: [{ start_seconds: 0 }], created_by: 999
  });
  assert.equal(queued.status, 202);
  assert.equal(queued.body.job.current_stage, "queued_ai_reanalysis");
  assert.equal(queued.body.job.created_by, 1);
  assert.doesNotMatch(JSON.stringify(queued.body), /storage_key|attacker|moments|work_kind/);
  assert.equal(f.activities.length, 1);
  assert.equal((await request("15/originals/21/generate-another-highlight", {})).status, 200);
  assert.equal(f.activities.length, 1);
  assert.equal(f.edited.length, 1);
});
function fixture() {
  const f = {
    sql: [], jobs: [], proxies: [], edited: [], projectIds: new Set([15, 16]), activities: [], analysisReads: 0,
    asset: {
      id: 21, project_id: 15, asset_role: "original", mime_type: "video/mp4", file_size: 1024,
      storage_key: "ai-video-studio/projects/15/originals/550e8400-e29b-41d4-a716-446655440000.mp4",
      source_asset_id: null, version_number: 1, created_by: 1
    },
    users: [
      { id: 1, role: "staff", status: "active" }, { id: 2, role: "owner", status: "active" },
      { id: 3, role: "admin", status: "active" }, { id: 4, role: "customer", status: "active" },
      { id: 5, role: "staff", status: "inactive" }
    ],
    failSuccessUpdate: false,
    async query(sql, params = []) {
      f.sql.push({ sql, params });
      assert.equal((sql.match(/\?/g) || []).length, params.length);
      assert.doesNotMatch(sql, /^\s*(?:CREATE|ALTER|DROP)\b/i);
      if (/FROM users/.test(sql)) return f.users.filter(row => row.id === params[0]);
      if (/INSERT INTO admin_activity_logs/.test(sql)) { f.activities.push(params); return {}; }
      if (/FROM video_projects/.test(sql)) return f.projectIds.has(params[0]) ? [{ id: params[0] }] : [];
      if (/SELECT COALESCE\(MAX\(version_number/.test(sql)) {
        const assets = /asset_role = 'edited'/.test(sql) ? f.edited : f.proxies;
        return [{ version_number: Math.max(0, ...assets.map(row => row.version_number)) }];
      }
      if (/INSERT INTO video_assets/.test(sql)) {
        const edited = /VALUES \(\?, 'edited'/.test(sql);
        const assets = edited ? f.edited : f.proxies;
        const id = (edited ? 200 : 100) + assets.length;
        assets.push({ id, project_id: params[0], source_asset_id: params[1], storage_key: params[2],
          original_name: params[3], file_size: params[4], duration_seconds: params[5], width: params[6], height: params[7],
          fps: params[8], video_codec: params[9], audio_codec: params[10], version_number: params[11], created_by: params[12],
          asset_role: edited ? "edited" : "proxy", mime_type: "video/mp4" });
        return { insertId: id };
      }
      if (/SELECT.*FROM video_assets/s.test(sql)) {
        if (/asset_role = 'edited'/.test(sql)) {
          if (/WHERE id = \? AND project_id = \?/.test(sql)) {
            return f.edited.filter(row => row.id === params[0] && row.project_id === params[1]).map(row => ({ ...row }));
          }
          return f.edited.filter(row => row.project_id === params[0] && row.source_asset_id === params[1] &&
            row.original_name === params[2]).map(row => ({ ...row }));
        }
        return f.asset && f.asset.id === params[0] && f.asset.project_id === params[1] && f.asset.asset_role === "original"
          ? [{ ...f.asset }] : [];
      }
      if (/INSERT INTO video_processing_jobs/.test(sql)) {
        const aiJob = params.length === 7;
        const renderJob = /queued_highlight_render|edited_video_ready/.test(sql);
        const reanalysisJob = /queued_ai_reanalysis/.test(sql);
        const row = {
          id: f.jobs.length + 1, project_id: params[0], original_asset_id: params[1], created_by: aiJob ? params[6] : renderJob || reanalysisJob ? params.at(-1) : params[2],
          status: "queued", current_stage: "queued", progress_percent: 0, attempt_count: 0,
          edited_asset_id: null, target_duration_seconds: null, error_code: null, error_message: null,
          started_at: null, completed_at: null, created_at: "2026-09-07T00:00:00Z"
        };
        if (aiJob) Object.assign(row, { status: params[2], progress_percent: params[3], current_stage: params[4],
          target_duration_seconds: params[5], created_by: params[6], completed_at: /UTC_TIMESTAMP/.test(sql) ? "now" : null });
        if (renderJob && /queued_highlight_render/.test(sql)) Object.assign(row, {
          status: "queued", progress_percent: 85, current_stage: "queued_highlight_render",
          target_duration_seconds: params[2], created_by: params[3]
        });
        if (renderJob && /edited_video_ready/.test(sql)) Object.assign(row, {
          edited_asset_id: params[2], status: "probe_completed", progress_percent: 100,
          current_stage: "edited_video_ready", target_duration_seconds: params[3], created_by: params[4], completed_at: "now"
        });
        if (reanalysisJob) Object.assign(row, {
          status: "queued", progress_percent: 75, current_stage: "queued_ai_reanalysis",
          target_duration_seconds: params[2], created_by: params[3]
        });
        f.jobs.push(row);
        return { insertId: row.id };
      }
      if (/SELECT.*FROM video_processing_jobs/s.test(sql)) {
        let rows = f.jobs;
        if (/SELECT MAX\(id\)/.test(sql)) {
          assert.deepEqual(params, [15, 15]);
          rows = [...new Map(rows.filter(row => row.project_id === params[0]).map(row => [row.original_asset_id, row])).values()];
        } else if (/edited_asset_id = \?/.test(sql)) {
          rows = rows.filter(row => row.project_id === params[0] && row.original_asset_id === params[1] &&
            row.edited_asset_id === params[2] && row.status === "probe_completed" && row.current_stage === "edited_video_ready");
        } else if (/WHERE project_id = \? AND original_asset_id = \?/.test(sql)) {
          rows = rows.filter(row => row.project_id === params[0] && row.original_asset_id === params[1] &&
            (!/status = 'probe_completed'/.test(sql) || (row.status === "probe_completed" && row.current_stage === "edited_video_ready" && row.edited_asset_id != null)));
          rows = rows.sort((a, b) => b.id - a.id).slice(0, 1);
        } else if (/WHERE original_asset_id/.test(sql)) {
          rows = rows.filter(row => row.original_asset_id === params[0] && row.project_id === params[1] &&
            (/status IN \('queued', 'processing'\)/.test(sql)
              ? ["queued", "processing"].includes(row.status)
              : /status = 'probe_completed'/.test(sql) ? row.status === "probe_completed" : true));
        } else if (/WHERE status = 'queued'/.test(sql)) rows = rows.filter(row => row.status === "queued").slice(0, 1);
        else {
          rows = rows.filter(row => row.id === params[0]);
          if (/AND project_id/.test(sql)) rows = rows.filter(row => row.project_id === params[1]);
          if (/AND status = 'processing'/.test(sql)) rows = rows.filter(row => row.status === "processing" && row.attempt_count === params[1]);
        }
        return rows.map(row => ({ ...row }));
      }
      if (/UPDATE video_assets/.test(sql)) {
        assert.match(sql, /SET duration_seconds = \?, width = \?, height = \?, fps = \?, video_codec = \?, audio_codec = \?/);
        Object.keys(METADATA).forEach((field, index) => { f.asset[field] = params[index]; });
        return { affectedRows: 1 };
      }
      if (/UPDATE video_processing_jobs/.test(sql)) {
        let job;
        if (/status = 'processing', current_stage = 'preparing(?:_ai_analysis|_ai_reanalysis|_highlight_render)?'/.test(sql)) {
          job = f.jobs.find(row => row.id === params[0] && row.status === "queued");
          if (job) Object.assign(job, { status: "processing", current_stage: sql.includes("preparing_ai_reanalysis") ? "preparing_ai_reanalysis" : sql.includes("preparing_ai_analysis") ? "preparing_ai_analysis" : sql.includes("preparing_highlight_render") ? "preparing_highlight_render" : "preparing", progress_percent: sql.includes("preparing_ai_reanalysis") || sql.includes("preparing_ai_analysis") ? 76 : sql.includes("preparing_highlight_render") ? 85 : 5,
            attempt_count: job.attempt_count + 1, started_at: "2026-09-07T01:00:00Z" });
        } else {
          job = f.jobs.find(row => row.id === params.at(-2) && row.attempt_count === params.at(-1) && row.status === "processing");
          if (job && /SET status = 'queued'/.test(sql)) {
            if (f.failSuccessUpdate) throw new Error("SQL password secret");
            const queuedRender = sql.includes("queued_highlight_render");
            Object.assign(job, {
              status: "queued",
              current_stage: queuedRender ? "queued_highlight_render" : "queued_ai_analysis",
              progress_percent: queuedRender ? 85 : 75,
              completed_at: null,
              ...(queuedRender ? {} : { target_duration_seconds: params[0] })
            });
          } else if (job && /SET status = 'probe_completed'/.test(sql)) {
            if (f.failSuccessUpdate) throw new Error("SQL password secret");
            const highlight = sql.includes("edited_video_ready");
            Object.assign(job, { status: "probe_completed", current_stage: highlight ? "edited_video_ready" : sql.includes("ai_analysis_ready") ? "ai_analysis_ready" : "proxy_ready", progress_percent: highlight ? 100 : sql.includes("ai_analysis_ready") ? 85 : 75,
              ...(highlight ? { edited_asset_id: params[0], target_duration_seconds: params[1] } : {}) });
          } else if (job && /SET current_stage = 'probe_completed'/.test(sql)) {
            if (f.failSuccessUpdate) throw new Error("SQL password secret");
            Object.assign(job, { current_stage: "probe_completed", progress_percent: 50 });
          } else if (job && /SET status = 'failed'/.test(sql)) {
            Object.assign(job, { status: "failed", current_stage: params[0], error_code: params[1], error_message: params[2] });
          } else if (job) Object.assign(job, { current_stage: params[0], progress_percent: params[1] });
        }
        return { affectedRows: job ? 1 : 0 };
      }
      throw new Error("Unexpected SQL");
    }
  };
  let tail = Promise.resolve();
  f.options = {
    configured: () => f.configured === true, model: () => f.model || "test-model",
    analyses: { read: async context => { f.analysisReads += 1; f.analysisContext = context; if (f.storageFailure) throw Object.assign(new Error("safe"), { code: "AI_ANALYSIS_STORAGE_FAILED" }); return f.savedAnalysis || null; } },
    edited: { verify: async asset => !f.invalidEdited || Number(f.invalidEdited.id) !== Number(asset.id) },
    query: f.query, proxies: { async findValid() { return f.validProxy || null; } },
    queryTransaction: (_connection, sql, params) => f.query(sql, params),
    runTransaction: async work => {
      const previous = tail;
      let release;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      const before = structuredClone({ jobs: f.jobs, asset: f.asset, proxies: f.proxies, edited: f.edited });
      try { return await work({}); }
      catch (error) { f.jobs = before.jobs; f.asset = before.asset; f.proxies = before.proxies; f.edited = before.edited; throw error; }
      finally { release(); }
    }
  };
  f.service = createVideoProcessingJobs(f.options);
  f.start = (body = {}, project = 15, actor = 1) => f.service.start(project, { original_asset_id: 21, ...body }, { actorId: actor });
  return f;
}

async function appFor(t, f) {
  active = f;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get("x-test-user")) req.session = {
      user: { id: Number(req.get("x-test-user")), role: "owner" }, save: done => done(), destroy: done => done()
    };
    next();
  });
  app.use(protectAuthenticatedApiWritesByOrigin);
  app.use("/api", createVideoProcessingRoutes({ jobs: f.service, configured: () => f.configured === true }));
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return async (suffix, body, actor = 1, method = "POST", requestOrigin = origin) => {
    const response = await fetch(`${origin}/api/video-studio/${suffix === "ai-status" ? suffix : `projects/${suffix}`}`, {
      method, headers: { "content-type": "application/json", origin: requestOrigin,
        ...(actor === null ? {} : { "x-test-user": String(actor) }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, body: await response.json() };
  };
}

test("start/status endpoints use real back-office auth and current database roles", async t => {
  const f = fixture();
  const request = await appFor(t, f);
  for (const [suffix, body, method] of [["15/start-auto-edit", { original_asset_id: 21 }, "POST"], ["15/processing-jobs/1", undefined, "GET"]]) {
    assert.equal((await request(suffix, body, null, method)).status, 401);
    assert.equal((await request(suffix, body, 4, method)).status, 403);
    assert.equal((await request(suffix, body, 5, method)).status, 403);
  }
  assert.equal((await request("15/start-auto-edit", { original_asset_id: 21 }, 1, "POST", "https://attacker.example")).status, 403);
  for (const actor of [1, 2, 3]) {
    const result = await request("15/start-auto-edit", {
      original_asset_id: 21, created_by: 999, status: "completed", progress_percent: 100,
      storage_key: "customers/secret", edited_asset_id: 999, target_duration_seconds: 60
    }, actor);
    assert.equal(result.status, actor === 1 ? 202 : 200);
    assert.equal(result.body.job.created_by, 1);
    assert.equal(result.body.job.status, "queued");
    assert.equal(result.body.job.progress_percent, 0);
    assert.equal(result.body.job.edited_asset_id, null);
    assert.equal(result.body.job.target_duration_seconds, null);
    assert.equal(result.body.job.attempt_count, 0);
    assert.equal(JSON.stringify(result.body).includes("storage_key"), false);
  }
  assert.equal(f.activities.length, 1);
  assert.equal((await request("15/processing-jobs/1", undefined, 1, "GET")).status, 200);
  assert.equal((await request("16/processing-jobs/1", undefined, 1, "GET")).status, 404);
});

test("invalid/missing project and original combinations are rejected without enqueue", async () => {
  const f = fixture();
  for (const id of [0, true, "15 OR 1=1", "../15", {}]) {
    await assert.rejects(f.start({}, id), error => error.statusCode === 400);
    await assert.rejects(f.start({ original_asset_id: id }), error => error.statusCode === 400);
  }
  await assert.rejects(f.start({}, 999), error => error.statusCode === 404);
  await assert.rejects(f.start({ original_asset_id: 999 }), error => error.statusCode === 404);
  await assert.rejects(f.start({}, 16), error => error.statusCode === 404);
  f.asset.asset_role = "edited";
  await assert.rejects(f.start(), error => error.statusCode === 404);
  f.asset.asset_role = "original";
  f.asset.storage_key = "customers/15/events/15/videos/clip.mp4";
  await assert.rejects(f.start(), error => error.statusCode === 404);
  assert.equal(f.jobs.length, 0);
});

test("simultaneous starts serialize on DB rows and reuse the same active/probe-complete job", async () => {
  const f = fixture();
  const results = await Promise.all([f.start(), f.start(), f.start()]);
  assert.equal(f.jobs.length, 1);
  assert.equal(results.filter(result => !result.reused).length, 1);
  assert.ok(f.sql.some(call => /FROM video_projects.*FOR UPDATE/.test(call.sql)));
  assert.ok(f.sql.some(call => /FROM video_assets[\s\S]*FOR UPDATE/.test(call.sql)));
  assert.ok(f.sql.some(call => /status IN \('queued', 'processing'\)/.test(call.sql)));
  const job = await f.service.claim();
  assert.equal((await f.start()).reused, true);
  const original = await f.service.loadOriginal(job);
  await f.service.saveMetadata(job, original, METADATA);
  assert.equal((await f.start()).reused, true);
  assert.equal(f.jobs.length, 1);
});

test("legacy completed probing without a proxy queues the missing Phase 4 work", async () => {
  const f = fixture();
  await f.start();
  const job = await f.service.claim();
  const original = await f.service.loadOriginal(job);
  await f.service.saveMetadata(job, original, METADATA);
  Object.assign(f.jobs[0], { status: "probe_completed", current_stage: "probe_completed", progress_percent: 50 });
  const restarted = await f.start();
  assert.equal(restarted.reused, false);
  assert.equal(restarted.job.status, "queued");
  assert.equal(f.jobs.length, 2);
  assert.equal(f.sql.some(call => /asset_role = 'thumbnail'/.test(call.sql)), false);
});

test("two worker services claim a queued job only once and increment attempt count once", async () => {
  const f = fixture();
  await f.start();
  const other = createVideoProcessingJobs(f.options);
  const claimed = await Promise.all([f.service.claim(), other.claim()]);
  assert.equal(claimed.filter(Boolean).length, 1);
  assert.equal(f.jobs[0].attempt_count, 1);
  assert.equal(f.jobs[0].status, "processing");
  assert.equal(await f.service.claim(), null);
  assert.equal(f.jobs[0].attempt_count, 1);
  const select = f.sql.find(call => /WHERE status = 'queued' ORDER/.test(call.sql));
  assert.match(select.sql, /LIMIT 1/);
  assert.ok(f.sql.some(call => /FROM video_projects.*FOR UPDATE/s.test(call.sql)));
  const update = f.sql.find(call => /attempt_count = attempt_count \+ 1/.test(call.sql));
  assert.match(update.sql, /WHERE id = \? AND status = 'queued'/);
});

test("probe metadata saves atomically without creating an asset or modifying original identity", async () => {
  const f = fixture();
  await f.start();
  const job = await f.service.claim();
  const original = await f.service.loadOriginal(job);
  const identity = { ...f.asset };
  await f.service.stage(job, "probing", 30);
  await f.service.saveMetadata(job, original, METADATA);
  assert.deepEqual(f.asset, { ...identity, ...METADATA });
  assert.equal(f.jobs[0].status, "processing");
  assert.equal(f.jobs[0].current_stage, "probe_completed");
  assert.equal(f.jobs[0].progress_percent, 50);
  assert.equal(f.jobs[0].completed_at, null);
  assert.equal(f.jobs[0].edited_asset_id, null);
  assert.equal(f.sql.some(call => /INSERT INTO video_assets/.test(call.sql)), false);
});

test("failed final job update rolls back metadata and a stale attempt cannot write success", async () => {
  const f = fixture();
  await f.start();
  const job = await f.service.claim();
  const original = await f.service.loadOriginal(job);
  f.failSuccessUpdate = true;
  await assert.rejects(f.service.saveMetadata(job, original, METADATA));
  assert.equal(f.asset.duration_seconds, undefined);
  assert.equal(f.jobs[0].status, "processing");
  f.failSuccessUpdate = false;
  f.jobs[0].attempt_count = 2;
  await assert.rejects(f.service.saveMetadata(job, original, METADATA));
  assert.equal(f.asset.duration_seconds, undefined);
});

test("failed jobs store allowlisted messages and status never exposes raw stored errors", async () => {
  const f = fixture();
  await f.start();
  const job = await f.service.claim();
  await f.service.fail(job, "downloading", Object.assign(new Error("B2 secret C:/private"), { code: "B2_DOWNLOAD_FAILED" }));
  const response = await f.service.get(15, 1);
  assert.equal(response.status, "failed");
  assert.equal(response.current_stage, "downloading");
  assert.equal(response.error_code, "B2_DOWNLOAD_FAILED");
  assert.doesNotMatch(response.error_message, /secret|C:\//);
  const legacy = videoJobResponse({ ...f.jobs[0], error_code: "raw SQL", error_message: "secret" });
  assert.equal(legacy.error_code, "VIDEO_PROCESSING_FAILED");
  assert.doesNotMatch(legacy.error_message, /SQL|secret/);
  assert.equal((await f.start()).reused, false);
  assert.equal(f.jobs.length, 2);
});

test("proxy registration is versioned, atomic with ready state, and reuses verified results", async () => {
  const f = fixture();
  f.proxies.push({ version_number: 3 });
  await f.start();
  const job = await f.service.claim();
  const original = await f.service.loadOriginal(job);
  await f.service.saveMetadata(job, original, METADATA);
  Object.assign(original, METADATA);
  const proxy = { ...METADATA, project_id: 15, source_asset_id: 21, file_size: 100,
    width: 1280, height: 720, storage_key: "ai-video-studio/projects/15/proxies/550e8400-e29b-41d4-a716-446655440000.mp4" };
  await f.service.finishProxy(job, original, proxy);
  assert.equal(f.proxies[1].version_number, 4);
  assert.equal(f.proxies[1].source_asset_id, 21);
  assert.equal(f.proxies[1].created_by, 1);
  assert.equal(f.jobs[0].status, "probe_completed");
  assert.equal(f.jobs[0].current_stage, "proxy_ready");
  assert.equal(f.jobs[0].progress_percent, 75);
  assert.equal(f.jobs[0].edited_asset_id, null);
  f.validProxy = f.proxies[1];
  assert.equal((await f.start()).reused, true);
  assert.equal(f.jobs.length, 1);
  f.validProxy = null;
  assert.equal((await f.start()).reused, false);
  const next = await f.service.claim();
  f.failSuccessUpdate = true;
  await assert.rejects(f.service.finishProxy(next, original, proxy));
  assert.equal(f.proxies.length, 2, "failed job finalization rolls back proxy insertion");
  assert.equal(f.jobs[1].status, "processing");
  f.failSuccessUpdate = false;
  await assert.rejects(f.service.finishProxy({ ...next, attempt_count: 99 }, original, proxy));
  assert.equal(f.proxies.length, 2);
});

test("one Start Auto Edit job advances automatically from proxy to Gemini to final rendering", async () => {
  const f = fixture();
  f.configured = true;
  await f.start();
  const preparation = await f.service.claim();
  const original = await f.service.loadOriginal(preparation);
  await f.service.saveMetadata(preparation, original, METADATA);
  Object.assign(original, METADATA);
  const proxy = {
    ...METADATA,
    project_id: 15,
    source_asset_id: 21,
    file_size: 100,
    width: 1280,
    height: 720,
    storage_key: "ai-video-studio/projects/15/proxies/550e8400-e29b-41d4-a716-446655440000.mp4"
  };
  await f.service.finishProxy(preparation, original, proxy, { continueAutoEdit: true });
  assert.equal(f.jobs.length, 1);
  assert.equal(f.jobs[0].status, "queued");
  assert.equal(f.jobs[0].current_stage, "queued_ai_analysis");
  assert.equal(f.jobs[0].progress_percent, 75);
  assert.equal(f.jobs[0].target_duration_seconds, 7);

  const ai = await f.service.claim();
  assert.equal(ai.work_kind, "ai_analysis");
  assert.equal(ai.current_stage, "preparing_ai_analysis");
  await f.service.finishAnalysis(ai, { continueAutoEdit: true });
  assert.equal(f.jobs.length, 1);
  assert.equal(f.jobs[0].status, "queued");
  assert.equal(f.jobs[0].current_stage, "queued_highlight_render");
  assert.equal(f.jobs[0].progress_percent, 85);

  const render = await f.service.claim();
  assert.equal(render.work_kind, "highlight_render");
  assert.equal(render.current_stage, "preparing_highlight_render");
  assert.equal(f.jobs.length, 1);
});
