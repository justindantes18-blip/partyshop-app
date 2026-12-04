const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const { validateVideoProjectId } = require("./video-project-validation");
const { videoProjectStoragePrefix } = require("./video-projects");
const { ORIGINAL_UUID_PATTERN } = require("./video-original-intents");
const { VIDEO_MAX_BYTES } = require("../media/direct-media-upload");
const { videoProcessingError, safeVideoProcessingError } = require("./video-processing-errors");
const { createVideoProxyStorage, validateProxyKey } = require("./video-proxy-storage");
const { validateProxyMetadata } = require("./video-proxy");
const { isGeminiConfigured, getVideoAIModel } = require("./video-gemini");
const { createVideoAIAnalysisStorage } = require("./video-ai-analysis-storage");
const { resolveHighlightTarget } = require("./video-highlight-policy");
const { buildVideoHighlightPlan } = require("./video-highlight-plan");
const { createVideoEditedStorage, validateEditedKey } = require("./video-edited-storage");
const { validateEditedMetadata } = require("./video-edited-validation");
const { createHighlightRenderIdentity, highlightRenderName } = require("./video-highlight-render-identity");

const JOB_COLUMNS = `id, project_id, original_asset_id, edited_asset_id, status,
  progress_percent, current_stage, target_duration_seconds, attempt_count,
  error_code, created_by, created_at, started_at, completed_at, updated_at`;
const ORIGINAL_COLUMNS = `id, project_id, asset_role, storage_key, mime_type, file_size, created_by,
  duration_seconds, width, height, fps, video_codec, audio_codec`;
const EDITED_COLUMNS = `id, project_id, source_asset_id, asset_role, storage_key, original_name, mime_type,
  file_size, duration_seconds, width, height, fps, video_codec, audio_codec, version_number, created_by`;

function videoJobResponse(row) {
  const failure = row.error_code ? safeVideoProcessingError({ code: row.error_code }) : null;
  return {
    id: row.id, project_id: row.project_id, original_asset_id: row.original_asset_id,
    edited_asset_id: row.edited_asset_id, status: row.status,
    progress_percent: row.progress_percent, current_stage: row.current_stage,
    target_duration_seconds: row.target_duration_seconds, attempt_count: row.attempt_count,
    error_code: failure?.code || null, error_message: failure?.message || null,
    created_by: row.created_by, created_at: row.created_at,
    started_at: row.started_at, completed_at: row.completed_at, updated_at: row.updated_at
  };
}

function validateProcessingOriginal(row, projectId) {
  if (!row || Number(row.project_id) !== Number(projectId) || row.asset_role !== "original") {
    throw videoProcessingError("INVALID_ORIGINAL_ASSET");
  }
  const prefix = `${videoProjectStoragePrefix(projectId)}originals/`;
  const key = typeof row.storage_key === "string" ? row.storage_key : "";
  const name = key.startsWith(prefix) ? key.slice(prefix.length) : "";
  const match = name.match(/^(.+)\.(mp4|mov)$/);
  const size = Number(row.file_size);
  if (
    !match || !ORIGINAL_UUID_PATTERN.test(match[1]) ||
    row.mime_type !== (match[2] === "mp4" ? "video/mp4" : "video/quicktime") ||
    !Number.isSafeInteger(size) || size <= 0 || size > VIDEO_MAX_BYTES
  ) throw videoProcessingError("INVALID_ORIGINAL_ASSET");
  return { ...row, file_size: size, extension: match[2] };
}

function createVideoProcessingJobs({
  query = dbQuery,
  runTransaction = withDbTransaction,
  queryTransaction = transactionQuery,
  proxies = createVideoProxyStorage(), analyses = createVideoAIAnalysisStorage(), edited = createVideoEditedStorage(),
  configured = isGeminiConfigured, model = getVideoAIModel
} = {}) {
  const transact = work => runTransaction(connection => work(
    (sql, params) => queryTransaction(connection, sql, params)
  ));

  async function start(projectId, input, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(input?.original_asset_id, "original asset ID");
    const actor = validateVideoProjectId(actorId, "creator ID");
    // Target duration has no current UI contract; this phase always stores NULL.
    return transact(async tx => {
      const projects = await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      const rows = await tx(
        `SELECT ${ORIGINAL_COLUMNS} FROM video_assets
         WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`,
        [assetId, id]
      );
      try { validateProcessingOriginal(rows[0], id); }
      catch { throw Object.assign(new Error("Original video asset not found or unavailable for this project."), { statusCode: 404 }); }
      // Active jobs remain exclusive; legacy 50% probing must be able to continue.
      const active = await tx(
        `SELECT ${JOB_COLUMNS} FROM video_processing_jobs
         WHERE original_asset_id = ? AND project_id = ?
           AND status IN ('queued', 'processing')
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [assetId, id]
      );
      if (active.length) return { job: videoJobResponse(active[0]), reused: true };
      const completed = await tx(
        `SELECT ${JOB_COLUMNS} FROM video_processing_jobs
         WHERE original_asset_id = ? AND project_id = ? AND status = 'probe_completed'
         ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [assetId, id]
      );
      const ready = completed.find(row => ["proxy_ready", "ai_analysis_ready"].includes(row.current_stage));
      if (ready && await proxies.findValid(rows[0], { query: tx })) {
        return { job: videoJobResponse(ready), reused: true };
      }
      const inserted = await tx(
        `INSERT INTO video_processing_jobs
         (project_id, original_asset_id, status, progress_percent, current_stage, created_by)
         VALUES (?, ?, 'queued', 0, 'queued', ?)`,
        [id, assetId, actor]
      );
      const jobs = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? LIMIT 1`, [inserted.insertId]);
      return { job: videoJobResponse(jobs[0]), reused: false };
    });
  }

  async function get(projectId, jobId) {
    const rows = await query(
      `SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? AND project_id = ? LIMIT 1`,
      [validateVideoProjectId(jobId, "processing job ID"), validateVideoProjectId(projectId)]
    );
    if (!rows.length) throw Object.assign(new Error("Video processing job not found."), { statusCode: 404 });
    return videoJobResponse(rows[0]);
  }

  async function analysisContext(original, { query: lookup = query, signal, targetDurationSeconds } = {}) {
    const proxy = await proxies.findValid(original, { query: lookup, signal });
    if (!proxy) throw Object.assign(videoProcessingError("GEMINI_PROXY_UNAVAILABLE"), { statusCode: 409 });
    const duration = Math.min(Number(original.duration_seconds), Number(proxy.duration_seconds));
    if (!Number.isFinite(duration) || duration <= 0) throw Object.assign(videoProcessingError("GEMINI_PROXY_UNAVAILABLE"), { statusCode: 409 });
    return { project_id: Number(original.project_id), original_asset_id: Number(original.id),
      proxy_asset_id: Number(proxy.id), model: model(), duration,
      target_duration_seconds: resolveHighlightTarget(duration, targetDurationSeconds) };
  }

  async function highlightContext(original, { query: lookup = query, signal, targetDurationSeconds } = {}) {
    const context = await analysisContext(original, { query: lookup, signal, targetDurationSeconds });
    const saved = await analyses.read(context, { signal });
    if (!saved) throw Object.assign(videoProcessingError("HIGHLIGHT_ANALYSIS_REQUIRED"), { statusCode: 409 });
    try {
      const plan = buildVideoHighlightPlan(saved.analysis, context.duration);
      return { context, saved, plan, render_identity: createHighlightRenderIdentity(context, saved, plan) };
    } catch (error) {
      if (error.code === "HIGHLIGHT_ANALYSIS_REQUIRED") throw Object.assign(error, { statusCode: 409 });
      throw Object.assign(videoProcessingError("AI_HIGHLIGHT_SELECTION_INVALID"), { statusCode: 409 });
    }
  }

  async function findValidEdited(original, renderIdentity, { query: lookup = query, signal } = {}) {
    const rows = await lookup(`SELECT ${EDITED_COLUMNS} FROM video_assets
      WHERE project_id = ? AND source_asset_id = ? AND asset_role = 'edited' AND original_name = ?
      ORDER BY version_number DESC, id DESC`,
    [original.project_id, original.id, highlightRenderName(renderIdentity)]);
    for (const row of rows) {
      const candidate = { ...row, project_id: Number(row.project_id), source_asset_id: Number(row.source_asset_id),
        file_size: Number(row.file_size), duration_seconds: Number(row.duration_seconds), width: Number(row.width),
        height: Number(row.height), fps: row.fps === null ? null : Number(row.fps) };
      try {
        if (candidate.asset_role !== "edited" || candidate.project_id !== Number(original.project_id) ||
          candidate.source_asset_id !== Number(original.id) || candidate.mime_type !== "video/mp4") continue;
        validateEditedKey(candidate.storage_key, original.project_id);
        validateEditedMetadata(candidate);
      } catch { continue; }
      if (await edited.verify(candidate, { signal })) return candidate;
    }
    return null;
  }

  async function findLatestCompletedEdited(original, { query: lookup = query, signal } = {}) {
    const completed = await lookup(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
      WHERE project_id = ? AND original_asset_id = ? AND status = 'probe_completed'
        AND current_stage = 'edited_video_ready' AND edited_asset_id IS NOT NULL
      ORDER BY id DESC LIMIT 1`, [original.project_id, original.id]);
    if (!completed.length) return null;
    const rows = await lookup(`SELECT ${EDITED_COLUMNS} FROM video_assets
      WHERE id = ? AND project_id = ? AND asset_role = 'edited' LIMIT 1`,
    [completed[0].edited_asset_id, original.project_id]);
    const row = rows[0];
    const candidate = row && { ...row, project_id: Number(row.project_id), source_asset_id: Number(row.source_asset_id),
      file_size: Number(row.file_size), duration_seconds: Number(row.duration_seconds), width: Number(row.width),
      height: Number(row.height), fps: row.fps === null ? null : Number(row.fps) };
    try {
      if (!candidate || candidate.asset_role !== "edited" || candidate.project_id !== Number(original.project_id) ||
        candidate.source_asset_id !== Number(original.id) || candidate.mime_type !== "video/mp4") return null;
      validateEditedKey(candidate.storage_key, original.project_id);
      validateEditedMetadata(candidate);
    } catch { return null; }
    return await edited.verify(candidate, { signal }) ? { job: completed[0], asset: candidate } : null;
  }

  async function startAI(projectId, originalAssetId, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(originalAssetId, "original asset ID");
    const actor = validateVideoProjectId(actorId, "creator ID");
    return transact(async tx => {
      const projects = await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      const rows = await tx(`SELECT ${ORIGINAL_COLUMNS} FROM video_assets
        WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`, [assetId, id]);
      let original;
      try { original = validateProcessingOriginal(rows[0], id); }
      catch { throw Object.assign(new Error("Original video asset not found for this project."), { statusCode: 404 }); }
      if (!configured()) throw Object.assign(videoProcessingError("GEMINI_NOT_CONFIGURED"), { statusCode: 409 });
      const active = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
        WHERE original_asset_id = ? AND project_id = ? AND status IN ('queued', 'processing')
        ORDER BY id DESC LIMIT 1 FOR UPDATE`, [assetId, id]);
      if (active.length) {
        if (!isAIStage(active[0].current_stage)) throw Object.assign(new Error("Wait for video preparation to finish."), { statusCode: 409 });
        return { job: videoJobResponse(active[0]), reused: true };
      }
      const context = await analysisContext(original, { query: tx });
      const saved = await analyses.read(context);
      const inserted = await tx(`INSERT INTO video_processing_jobs
        (project_id, original_asset_id, status, progress_percent, current_stage, target_duration_seconds, created_by, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ${saved ? "UTC_TIMESTAMP()" : "NULL"})`,
      [id, assetId, saved ? "probe_completed" : "queued", saved ? 85 : 75,
        saved ? "ai_analysis_ready" : "queued_ai_analysis", context.target_duration_seconds, actor]);
      const jobs = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? LIMIT 1`, [inserted.insertId]);
      return { job: videoJobResponse(jobs[0]), reused: Boolean(saved) };
    });
  }

  async function startNewAnalysis(projectId, originalAssetId, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(originalAssetId, "original asset ID");
    const actor = validateVideoProjectId(actorId, "creator ID");
    return transact(async tx => {
      const projects = await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      const rows = await tx(`SELECT ${ORIGINAL_COLUMNS} FROM video_assets
        WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`, [assetId, id]);
      let original;
      try { original = validateProcessingOriginal(rows[0], id); }
      catch { throw Object.assign(new Error("Original video asset not found for this project."), { statusCode: 404 }); }
      if (!configured()) throw Object.assign(videoProcessingError("GEMINI_NOT_CONFIGURED"), { statusCode: 409 });
      const active = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
        WHERE original_asset_id = ? AND project_id = ? AND status IN ('queued', 'processing')
        ORDER BY id DESC LIMIT 1 FOR UPDATE`, [assetId, id]);
      if (active.length) {
        if (!isReanalysisStage(active[0].current_stage)) {
          throw Object.assign(new Error("Wait for current video processing to finish."), { statusCode: 409 });
        }
        return { job: videoJobResponse(active[0]), reused: true };
      }
      const latest = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
        WHERE original_asset_id = ? AND project_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`, [assetId, id]);
      const mayRetry = latest[0]?.status === "failed" && isReanalysisStage(latest[0].current_stage);
      if (!mayRetry && !(latest[0]?.status === "probe_completed" && latest[0]?.current_stage === "edited_video_ready")) {
        throw Object.assign(new Error("Generate another highlight only after the current highlight is ready."), { statusCode: 409 });
      }
      if (!await findLatestCompletedEdited(original, { query: tx })) {
        throw Object.assign(new Error("The current final highlight file is unavailable."), { statusCode: 409 });
      }
      const context = await analysisContext(original, { query: tx });
      const inserted = await tx(`INSERT INTO video_processing_jobs
        (project_id, original_asset_id, status, progress_percent, current_stage, target_duration_seconds, created_by)
        VALUES (?, ?, 'queued', 75, 'queued_ai_reanalysis', ?, ?)`,
      [id, assetId, context.target_duration_seconds, actor]);
      const jobs = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? LIMIT 1`, [inserted.insertId]);
      return { job: videoJobResponse(jobs[0]), reused: false };
    });
  }

  async function startHighlight(projectId, originalAssetId, { actorId } = {}) {
    const id = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(originalAssetId, "original asset ID");
    const actor = validateVideoProjectId(actorId, "creator ID");
    return transact(async tx => {
      const projects = await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!projects.length) throw Object.assign(new Error("Video Studio project not found."), { statusCode: 404 });
      const rows = await tx(`SELECT ${ORIGINAL_COLUMNS} FROM video_assets
        WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`, [assetId, id]);
      let original;
      try { original = validateProcessingOriginal(rows[0], id); }
      catch { throw Object.assign(new Error("Original video asset not found for this project."), { statusCode: 404 }); }
      const active = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
        WHERE original_asset_id = ? AND project_id = ? AND status IN ('queued', 'processing')
        ORDER BY id DESC LIMIT 1 FOR UPDATE`, [assetId, id]);
      if (active.length) {
        if (!isRenderStage(active[0].current_stage)) throw Object.assign(new Error("Wait for current video processing to finish."), { statusCode: 409 });
        return { job: videoJobResponse(active[0]), reused: true };
      }
      const trusted = await highlightContext(original, { query: tx });
      const existing = await findValidEdited(original, trusted.render_identity, { query: tx });
      if (existing) {
        const completed = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
          WHERE project_id = ? AND original_asset_id = ? AND edited_asset_id = ?
            AND status = 'probe_completed' AND current_stage = 'edited_video_ready'
          ORDER BY id DESC LIMIT 1 FOR UPDATE`, [id, assetId, existing.id]);
        if (completed.length) return { job: videoJobResponse(completed[0]), reused: true };
        const inserted = await tx(`INSERT INTO video_processing_jobs
          (project_id, original_asset_id, edited_asset_id, status, progress_percent, current_stage,
           target_duration_seconds, created_by, completed_at)
          VALUES (?, ?, ?, 'probe_completed', 100, 'edited_video_ready', ?, ?, UTC_TIMESTAMP())`,
        [id, assetId, existing.id, trusted.context.target_duration_seconds, actor]);
        const jobs = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? LIMIT 1`, [inserted.insertId]);
        return { job: videoJobResponse(jobs[0]), reused: true };
      }
      const inserted = await tx(`INSERT INTO video_processing_jobs
        (project_id, original_asset_id, status, progress_percent, current_stage, target_duration_seconds, created_by)
        VALUES (?, ?, 'queued', 85, 'queued_highlight_render', ?, ?)`,
      [id, assetId, trusted.context.target_duration_seconds, actor]);
      const jobs = await tx(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs WHERE id = ? LIMIT 1`, [inserted.insertId]);
      return { job: videoJobResponse(jobs[0]), reused: false };
    });
  }

  async function getAnalysis(projectId, originalAssetId) {
    const identity = { project_id: validateVideoProjectId(projectId),
      original_asset_id: validateVideoProjectId(originalAssetId, "original asset ID") };
    let original;
    try { original = await loadOriginal(identity); }
    catch (error) {
      if (error.code === "INVALID_ORIGINAL_ASSET") throw Object.assign(new Error("Original video asset not found for this project."), { statusCode: 404 });
      throw error;
    }
    let context;
    try { context = await analysisContext(original); }
    catch (error) { if (error.code === "GEMINI_PROXY_UNAVAILABLE") return { ready: false }; throw error; }
    const saved = await analyses.read(context);
    return saved ? { ready: true, model: saved.model, ...saved.analysis } : { ready: false };
  }

  async function latest(projectId) {
    const id = validateVideoProjectId(projectId);
    const rows = await query(`SELECT ${JOB_COLUMNS} FROM video_processing_jobs
      WHERE project_id = ? AND id IN (SELECT MAX(id) FROM video_processing_jobs WHERE project_id = ? GROUP BY original_asset_id)`, [id, id]);
    return rows.map(videoJobResponse);
  }

  async function claim() {
    return transact(async tx => {
      // Select a candidate, then take the shared project -> job lock order.
      // Project deletion cannot pass this point while a claim is created.
      const candidates = await tx(
        `SELECT ${JOB_COLUMNS} FROM video_processing_jobs
         WHERE status = 'queued' ORDER BY created_at ASC, id ASC LIMIT 1`, []
      );
      if (!candidates.length) return null;
      await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [candidates[0].project_id]);
      const rows = await tx(
        `SELECT ${JOB_COLUMNS} FROM video_processing_jobs
         WHERE id = ? AND status = 'queued' LIMIT 1 FOR UPDATE`, [candidates[0].id]
      );
      if (!rows.length) return null;
      const workKind = rows[0].current_stage === "queued_ai_reanalysis" ? "ai_reanalysis"
        : rows[0].current_stage === "queued_ai_analysis" ? "ai_analysis"
          : rows[0].current_stage === "queued_highlight_render" ? "highlight_render" : "prepare_proxy";
      const preparingStage = workKind === "ai_reanalysis" ? "preparing_ai_reanalysis"
        : workKind === "ai_analysis" ? "preparing_ai_analysis"
        : workKind === "highlight_render" ? "preparing_highlight_render" : "preparing";
      const preparingProgress = ["ai_analysis", "ai_reanalysis"].includes(workKind) ? 76 : workKind === "highlight_render" ? 85 : 5;
      const result = await tx(
        `UPDATE video_processing_jobs SET status = 'processing', current_stage = '${preparingStage}',
         progress_percent = ${preparingProgress}, attempt_count = attempt_count + 1, started_at = UTC_TIMESTAMP(),
         completed_at = NULL, error_code = NULL, error_message = NULL, updated_at = UTC_TIMESTAMP()
         WHERE id = ? AND status = 'queued'`, [rows[0].id]
      );
      if (result.affectedRows !== 1) return null;
      return { ...rows[0], status: "processing", work_kind: workKind,
        current_stage: preparingStage, progress_percent: preparingProgress, attempt_count: Number(rows[0].attempt_count) + 1 };
    });
  }

  async function loadOriginal(job) {
    const rows = await query(
      `SELECT ${ORIGINAL_COLUMNS} FROM video_assets
       WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1`,
      [job.original_asset_id, job.project_id]
    );
    return validateProcessingOriginal(rows[0], job.project_id);
  }

  async function stage(job, name, progress) {
    const result = await query(
      `UPDATE video_processing_jobs SET current_stage = ?, progress_percent = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'processing' AND attempt_count = ?`,
      [name, progress, job.id, job.attempt_count]
    );
    if (result.affectedRows !== 1) throw videoProcessingError("DATABASE_UPDATE_FAILED");
  }

  async function saveMetadata(job, original, metadata) {
    return transact(async tx => {
      // Keep the same project -> asset -> job lock order as enqueue/registration.
      await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [job.project_id]);
      const assets = await tx(
        `SELECT ${ORIGINAL_COLUMNS} FROM video_assets
         WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`,
        [job.original_asset_id, job.project_id]
      );
      const current = validateProcessingOriginal(assets[0], job.project_id);
      if (current.storage_key !== original.storage_key || current.file_size !== original.file_size) {
        throw videoProcessingError("INVALID_ORIGINAL_ASSET");
      }
      const jobs = await tx(
        "SELECT id FROM video_processing_jobs WHERE id = ? AND status = 'processing' AND attempt_count = ? LIMIT 1 FOR UPDATE",
        [job.id, job.attempt_count]
      );
      if (!jobs.length) throw videoProcessingError("DATABASE_UPDATE_FAILED");
      await tx(
        `UPDATE video_assets SET duration_seconds = ?, width = ?, height = ?, fps = ?, video_codec = ?, audio_codec = ?
         WHERE id = ? AND project_id = ? AND asset_role = 'original'`,
        [metadata.duration_seconds, metadata.width, metadata.height, metadata.fps,
          metadata.video_codec, metadata.audio_codec, job.original_asset_id, job.project_id]
      );
      await tx(
        `UPDATE video_processing_jobs SET current_stage = 'probe_completed',
         progress_percent = 50, error_code = NULL, error_message = NULL, updated_at = UTC_TIMESTAMP()
         WHERE id = ? AND status = 'processing' AND attempt_count = ?`, [job.id, job.attempt_count]
      );
    });
  }

  async function finishProxy(job, original, proxy, { continueAutoEdit = false } = {}) {
    validateProxyKey(proxy.storage_key, job.project_id);
    validateProxyMetadata(proxy, original);
    if (Number(proxy.project_id) !== Number(job.project_id) || Number(proxy.source_asset_id) !== Number(original.id)) {
      throw videoProcessingError("INVALID_PROXY");
    }
    return transact(async tx => {
      await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [job.project_id]);
      const assets = await tx(`SELECT ${ORIGINAL_COLUMNS} FROM video_assets
        WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`,
      [job.original_asset_id, job.project_id]);
      const current = validateProcessingOriginal(assets[0], job.project_id);
      if (current.storage_key !== original.storage_key || current.file_size !== original.file_size) {
        throw videoProcessingError("INVALID_ORIGINAL_ASSET");
      }
      const owned = await tx("SELECT id FROM video_processing_jobs WHERE id = ? AND status = 'processing' AND attempt_count = ? LIMIT 1 FOR UPDATE",
        [job.id, job.attempt_count]);
      if (!owned.length) throw videoProcessingError("DATABASE_UPDATE_FAILED");
      if (!proxy.id) {
        const versions = await tx(`SELECT COALESCE(MAX(version_number), 0) AS version_number FROM video_assets
          WHERE project_id = ? AND source_asset_id = ? AND asset_role = 'proxy'`, [job.project_id, original.id]);
        const version = Number(versions[0].version_number) + 1;
        if (!Number.isSafeInteger(version) || version < 1) throw videoProcessingError("PROXY_REGISTRATION_FAILED");
        await tx(`INSERT INTO video_assets
          (project_id, asset_role, source_asset_id, storage_key, original_name, mime_type, file_size,
           duration_seconds, width, height, fps, video_codec, audio_codec, version_number, created_by)
          VALUES (?, 'proxy', ?, ?, ?, 'video/mp4', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [job.project_id, original.id, proxy.storage_key, "analysis-proxy.mp4", proxy.file_size,
          proxy.duration_seconds, proxy.width, proxy.height, proxy.fps, proxy.video_codec, proxy.audio_codec,
          version, job.created_by || original.created_by]);
      }
      const nextTarget = resolveHighlightTarget(
        Math.min(Number(current.duration_seconds), Number(proxy.duration_seconds)),
        job.target_duration_seconds
      );
      const result = await tx(`UPDATE video_processing_jobs SET status = '${continueAutoEdit ? "queued" : "probe_completed"}',
        current_stage = '${continueAutoEdit ? "queued_ai_analysis" : "proxy_ready"}', progress_percent = 75,
        target_duration_seconds = ?, completed_at = ${continueAutoEdit ? "NULL" : "UTC_TIMESTAMP()"},
        error_code = NULL, error_message = NULL, updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'processing' AND attempt_count = ?`, [nextTarget, job.id, job.attempt_count]);
      if (result.affectedRows !== 1) throw videoProcessingError("DATABASE_UPDATE_FAILED");
    });
  }

  async function fail(job, stageName, error) {
    const safe = safeVideoProcessingError(error);
    await query(
      `UPDATE video_processing_jobs SET status = 'failed', current_stage = ?, error_code = ?, error_message = ?,
       completed_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'processing' AND attempt_count = ?`,
      [stageName, safe.code, safe.message, job.id, job.attempt_count]
    );
  }

  async function finishAnalysis(job, { continueAutoEdit = false } = {}) {
    return transact(async tx => {
      await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [job.project_id]);
      const result = await tx(`UPDATE video_processing_jobs SET status = '${continueAutoEdit ? "queued" : "probe_completed"}',
        current_stage = '${continueAutoEdit ? "queued_highlight_render" : "ai_analysis_ready"}', progress_percent = 85,
        completed_at = ${continueAutoEdit ? "NULL" : "UTC_TIMESTAMP()"}, error_code = NULL, error_message = NULL, updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'processing' AND attempt_count = ?`, [job.id, job.attempt_count]);
      if (result.affectedRows !== 1) throw videoProcessingError("DATABASE_UPDATE_FAILED");
    });
  }

  async function finishHighlight(job, original, asset, { renderIdentity, targetDurationSeconds } = {}) {
    const currentOriginal = validateProcessingOriginal(original, job.project_id);
    const target = resolveHighlightTarget(Number(currentOriginal.duration_seconds), targetDurationSeconds);
    if (Number(job.target_duration_seconds) !== target || asset?.asset_role !== "edited" ||
      Number(asset.project_id) !== Number(job.project_id) || Number(asset.source_asset_id) !== Number(original.id) ||
      asset.mime_type !== "video/mp4") throw videoProcessingError("INVALID_EDITED_VIDEO");
    validateEditedKey(asset.storage_key, job.project_id);
    validateEditedMetadata(asset);
    const originalName = highlightRenderName(renderIdentity);
    return transact(async tx => {
      await tx("SELECT id FROM video_projects WHERE id = ? LIMIT 1 FOR UPDATE", [job.project_id]);
      const originals = await tx(`SELECT ${ORIGINAL_COLUMNS} FROM video_assets
        WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1 FOR UPDATE`,
      [job.original_asset_id, job.project_id]);
      const authoritative = validateProcessingOriginal(originals[0], job.project_id);
      if (authoritative.storage_key !== currentOriginal.storage_key || authoritative.file_size !== currentOriginal.file_size) {
        throw videoProcessingError("INVALID_ORIGINAL_ASSET");
      }
      const owned = await tx(`SELECT id FROM video_processing_jobs
        WHERE id = ? AND status = 'processing' AND attempt_count = ? LIMIT 1 FOR UPDATE`,
      [job.id, job.attempt_count]);
      if (!owned.length) throw videoProcessingError("DATABASE_UPDATE_FAILED");
      const versions = await tx(`SELECT COALESCE(MAX(version_number), 0) AS version_number FROM video_assets
        WHERE project_id = ? AND source_asset_id = ? AND asset_role = 'edited'`, [job.project_id, original.id]);
      const version = Number(versions[0].version_number) + 1;
      if (!Number.isSafeInteger(version) || version < 1) throw videoProcessingError("DATABASE_UPDATE_FAILED");
      const inserted = await tx(`INSERT INTO video_assets
        (project_id, asset_role, source_asset_id, storage_key, original_name, mime_type, file_size,
         duration_seconds, width, height, fps, video_codec, audio_codec, version_number, created_by)
        VALUES (?, 'edited', ?, ?, ?, 'video/mp4', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [job.project_id, original.id, asset.storage_key, originalName, asset.file_size, asset.duration_seconds,
        asset.width, asset.height, asset.fps, asset.video_codec, asset.audio_codec, version,
        job.created_by || original.created_by]);
      const result = await tx(`UPDATE video_processing_jobs SET status = 'probe_completed',
        current_stage = 'edited_video_ready', progress_percent = 100, edited_asset_id = ?,
        target_duration_seconds = ?, completed_at = UTC_TIMESTAMP(), error_code = NULL, error_message = NULL,
        updated_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'processing' AND attempt_count = ?`,
      [inserted.insertId, target, job.id, job.attempt_count]);
      if (result.affectedRows !== 1) throw videoProcessingError("DATABASE_UPDATE_FAILED");
      return { edited_asset_id: inserted.insertId, version_number: version };
    });
  }
  return { start, startAI, startNewAnalysis, startHighlight, getAnalysis, latest, analysisContext, highlightContext,
    findValidEdited, findLatestCompletedEdited,
    get, claim, loadOriginal, stage, saveMetadata, finishProxy, finishAnalysis, finishHighlight, fail };
}

function isAIStage(stage) {
  return ["queued_ai_analysis", "preparing_ai_analysis", "downloading_ai_proxy", "uploading_to_gemini",
    "waiting_for_gemini", "analyzing_with_gemini", "saving_ai_analysis", "ai_analysis_ready",
    "queued_ai_reanalysis", "preparing_ai_reanalysis", "downloading_ai_proxy_for_reanalysis",
    "uploading_to_gemini_for_reanalysis", "waiting_for_gemini_reanalysis", "analyzing_with_gemini_reanalysis",
    "saving_ai_reanalysis"].includes(stage);
}

function isReanalysisStage(stage) {
  return ["queued_ai_reanalysis", "preparing_ai_reanalysis", "downloading_ai_proxy_for_reanalysis",
    "uploading_to_gemini_for_reanalysis", "waiting_for_gemini_reanalysis", "analyzing_with_gemini_reanalysis",
    "saving_ai_reanalysis"].includes(stage);
}

function isRenderStage(stage) {
  return ["queued_highlight_render", "preparing_highlight_render", "downloading_original_for_render",
    "rendering_highlight", "validating_highlight", "uploading_edited_video", "registering_edited_video",
    "edited_video_ready"].includes(stage);
}

module.exports = { createVideoProcessingJobs, validateProcessingOriginal, videoJobResponse, isRenderStage, isReanalysisStage };
