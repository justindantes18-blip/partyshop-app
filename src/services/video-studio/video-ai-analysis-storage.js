const { GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { getB2Client, getB2BucketName } = require("../../config/b2");
const { validateVideoProjectId } = require("./video-project-validation");
const { videoProjectStoragePrefix } = require("./video-projects");
const { validateVideoAnalysis } = require("./video-gemini-validation");
const { HIGHLIGHT_POLICY_VERSION, resolveHighlightTarget } = require("./video-highlight-policy");
const { videoProcessingError } = require("./video-processing-errors");

const MAX_ANALYSIS_BYTES = 128 * 1024;
function analysisKey(context) {
  return `${videoProjectStoragePrefix(validateVideoProjectId(context.project_id))}analysis/original-${validateVideoProjectId(context.original_asset_id)}.json`;
}
function validateEnvelope(value, context) {
  const fields = ["schema_version", "highlight_policy_version", "project_id", "original_asset_id", "proxy_asset_id",
    "model", "target_duration_seconds", "created_at", "analysis"];
  const target = resolveHighlightTarget(context.duration, context.target_duration_seconds);
  if (!value || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key)) ||
    value.schema_version !== 1 || value.highlight_policy_version !== HIGHLIGHT_POLICY_VERSION ||
    !["project_id", "original_asset_id", "proxy_asset_id"].every(key =>
      Number.isSafeInteger(value[key]) && value[key] > 0 && value[key] === Number(context[key])) ||
    typeof value.model !== "string" || !value.model || value.model.length > 200 || value.model !== context.model ||
    !Number.isFinite(value.target_duration_seconds) || Math.abs(value.target_duration_seconds - target) > 1e-6 ||
    typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) throw new Error("Invalid analysis envelope.");
  return { ...value, analysis: validateVideoAnalysis(value.analysis, context.duration, target) };
}
function createVideoAIAnalysisStorage({ getClient = getB2Client, getBucket = getB2BucketName, now = () => new Date() } = {}) {
  async function read(context, { signal } = {}) {
    let body;
    try {
      const response = await getClient().send(new GetObjectCommand({ Bucket: getBucket(), Key: analysisKey(context) }),
        { abortSignal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30000)]) });
      body = response.Body;
      const size = Number(response.ContentLength);
      if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ANALYSIS_BYTES ||
        String(response.ContentType || "").split(";")[0].trim().toLowerCase() !== "application/json") return null;
      if (!body?.[Symbol.asyncIterator]) throw new Error("Storage body unavailable.");
      const chunks = []; let count = 0;
      for await (const chunk of body) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        count += bytes.length;
        if (count > MAX_ANALYSIS_BYTES || count > size) return null;
        chunks.push(bytes);
      }
      if (count !== size) return null;
      try { return validateEnvelope(JSON.parse(Buffer.concat(chunks).toString("utf8")), context); }
      catch { return null; }
    } catch (error) {
      if (!signal?.aborted && (error?.$metadata?.httpStatusCode === 404 || ["NoSuchKey", "NotFound"].includes(error?.name))) return null;
      throw videoProcessingError("AI_ANALYSIS_STORAGE_FAILED");
    } finally { body?.destroy?.(); }
  }
  async function save(context, analysis, { signal } = {}) {
    try {
      const envelope = validateEnvelope({ schema_version: 1, highlight_policy_version: HIGHLIGHT_POLICY_VERSION,
        project_id: Number(context.project_id),
        original_asset_id: Number(context.original_asset_id), proxy_asset_id: Number(context.proxy_asset_id),
        model: context.model, target_duration_seconds: resolveHighlightTarget(context.duration, context.target_duration_seconds),
        created_at: now().toISOString(), analysis }, context);
      const body = Buffer.from(JSON.stringify(envelope));
      if (body.length > MAX_ANALYSIS_BYTES) throw new Error("Analysis too large.");
      await getClient().send(new PutObjectCommand({ Bucket: getBucket(), Key: analysisKey(context),
        Body: body, ContentLength: body.length, ContentType: "application/json" }),
      { abortSignal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30000)]) });
      const stored = await read(context, { signal });
      if (!stored || JSON.stringify(stored) !== JSON.stringify(envelope)) throw new Error("Analysis verification failed.");
      return stored;
    } catch { throw videoProcessingError("AI_ANALYSIS_STORAGE_FAILED"); }
  }
  return { read, save };
}
module.exports = { createVideoAIAnalysisStorage, MAX_ANALYSIS_BYTES, analysisKey };
