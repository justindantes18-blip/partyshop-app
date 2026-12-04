const OpenAI = require("openai");
const {
  toFile
} = require("openai");
const crypto = require("crypto");

const {
  dbQuery
} = require("../../../database/query");

const {
  safeJsonParse
} = require("../../../utils/shared/json");

const {
  logServerError
} = require("../../../utils/shared/logger");

const {
  resolveAiFeatureKey,
  normalizeAiRequestActor
} = require("./ai-request-attribution");

function createOpenAiRuntime({
  aiEnabled,
  defaultModel,
  inputCostPer1M,
  cachedInputCostPer1M,
  outputCostPer1M
}) {
  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY
  });

  const AI_DEFAULT_TIMEOUT_MS = 30000;
  const aiInFlightRequests = new Map();

async function callOpenAI(
  prompt = "",
  options = {}
) {
  if (!aiEnabled) {
    return (
      options.mockText ||
      "AI is disabled for development."
    );
  }

  if (!process.env.OPENAI_API_KEY) {
    console.error(
      "Missing OPENAI_API_KEY in .env"
    );

    return null;
  }

  const startedAt = Date.now();

  const model =
    String(
      options.model ||
      defaultModel
    ).trim();

  const feature =
    resolveAiFeatureKey(options.feature);

  if (!options.actor && process.env.NODE_ENV !== "production") {
    console.warn("[AI usage] OpenAI request used the internal System actor fallback.");
  }

  const actor =
    normalizeAiRequestActor(options.actor);

  const timeoutMs = Math.max(
    5000,
    Math.min(
      120000,
      Number(
        options.timeoutMs ||
        options.timeout ||
        AI_DEFAULT_TIMEOUT_MS
      ) || AI_DEFAULT_TIMEOUT_MS
    )
  );

  const controller =
    new AbortController();

  const timeoutHandle =
    setTimeout(() => {
      controller.abort();
    }, timeoutMs);

  try {
    const requestBody = {
      model,
      input: String(prompt || ""),

      temperature:
        typeof options.temperature === "number"
          ? options.temperature
          : 0.2,

      // Keep the existing general safety boundary.
      // This is not being reduced as a cost-control rule.
      max_output_tokens:
        options.max_output_tokens ||
        options.num_predict ||
        2000
    };

    if (Array.isArray(options.input)) {
      requestBody.input = options.input;
    }

    const instructions =
      String(options.instructions || "")
        .trim()
        .slice(0, 12000);

    if (instructions) {
      requestBody.instructions = instructions;
    }

    const promptCacheKey =
      String(
        options.promptCacheKey ||
        ""
      )
        .trim()
        .slice(0, 64);

    if (promptCacheKey) {
      requestBody.prompt_cache_key =
        promptCacheKey;
    }

    const response =
      await openai.responses.create(
        requestBody,
        {
          signal: controller.signal
        }
      );

      const requestId =
        response._request_id ||
        response.request_id ||
        null;

      const usageLogId =
        await recordAiUsage({
          ...actor,
          feature,
          model,
          usage: response.usage || {},
          durationMs:
            Date.now() - startedAt,
          status: "success",
          requestId
        });

      if (
        typeof options.onUsageRecorded ===
        "function"
      ) {
        options.onUsageRecorded({
          usageLogId,
          requestId,
          status: "success"
        });
      }

      return (
        response.output_text?.trim() ||
        null
      );
  } catch (error) {
    const timedOut =
      controller.signal.aborted;

   await recordAiUsage({
      ...actor,
      feature,
      model,
      usage: {},
      durationMs:
        Date.now() - startedAt,
      status: "failed",

      errorCode:
        timedOut
          ? "AI_REQUEST_TIMEOUT"
          : error?.code ||
            error?.name ||
            "AI_REQUEST_FAILED"
    });

    logServerError(
      timedOut
        ? "OpenAI request timeout"
        : "request OpenAI completion",
      error
    );

    return null;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

async function transcribeAudio({
  buffer,
  mimeType,
  extension,
  model,
  actor,
  feature =
    "customer_chatbot_transcription"
} = {}) {
  if (!aiEnabled) {
    return null;
  }

  if (!process.env.OPENAI_API_KEY) {
    console.error(
      "Missing OPENAI_API_KEY in .env"
    );

    return null;
  }

  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return null;
  }

  const startedAt = Date.now();
  const trustedModel = String(
    model ||
    "gpt-4o-mini-transcribe"
  )
    .trim()
    .slice(0, 100);

  const trustedExtension = String(
    extension || "webm"
  )
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8) || "webm";

  const trustedActor =
    normalizeAiRequestActor(actor);

  const trustedFeature =
    resolveAiFeatureKey(feature);

  const controller = new AbortController();
  const timeoutHandle = setTimeout(
    () => controller.abort(),
    60000
  );

  try {
    const file = await toFile(
      buffer,
      `speech-${crypto.randomUUID()}.${trustedExtension}`,
      {
        type: String(
          mimeType || "application/octet-stream"
        )
          .trim()
          .slice(0, 100)
      }
    );

    const response =
      await openai.audio.transcriptions.create(
        {
          file,
          model: trustedModel,
          response_format: "json"
        },
        {
          signal: controller.signal
        }
      );

    await recordAiUsage({
      ...trustedActor,
      feature: trustedFeature,
      model: trustedModel,
      usage: response?.usage || {},
      durationMs:
        Date.now() - startedAt,
      status: "success",
      requestId:
        response?._request_id ||
        response?.request_id ||
        null
    });

    return String(
      response?.text || ""
    ).trim() || null;
  } catch (error) {
    const timedOut =
      controller.signal.aborted;

    await recordAiUsage({
      ...trustedActor,
      feature: trustedFeature,
      model: trustedModel,
      usage: {},
      durationMs:
        Date.now() - startedAt,
      status: "failed",
      errorCode:
        timedOut
          ? "AI_TRANSCRIPTION_TIMEOUT"
          : error?.code ||
            error?.name ||
            "AI_TRANSCRIPTION_FAILED"
    });

    logServerError(
      timedOut
        ? "OpenAI transcription timeout"
        : "request OpenAI transcription",
      error
    );

    return null;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function normalizeAiUsageInteger(value) {
  const number = Number(value || 0);

  return Number.isFinite(number) && number > 0
    ? Math.floor(number)
    : 0;
}

function calculateOpenAiCostUsd(usage = {}) {
  const inputTokens =
    normalizeAiUsageInteger(
      usage.input_tokens
    );

  const cachedInputTokens = Math.min(
    inputTokens,
    normalizeAiUsageInteger(
      usage.input_tokens_details?.cached_tokens
    )
  );

  const uncachedInputTokens =
    Math.max(
      0,
      inputTokens - cachedInputTokens
    );

  const outputTokens =
    normalizeAiUsageInteger(
      usage.output_tokens
    );

  const cost =
    (
      uncachedInputTokens *
        inputCostPer1M +
      cachedInputTokens *
        cachedInputCostPer1M +
      outputTokens *
        outputCostPer1M
    ) / 1_000_000;

  return Number(cost.toFixed(8));
}

async function recordAiUsage({
  actorUserId = null,
  actorType = "system",
  actorName = "System",
  feature = "unclassified_openai_request",
  model = defaultModel,
  usage = {},
  durationMs = 0,
  status = "success",
  requestId = null,
  errorCode = null
} = {}) {
  const actor = normalizeAiRequestActor({
    actorUserId,
    actorType,
    actorName,
    actorRole: actorType
  });

  const trustedFeature =
    resolveAiFeatureKey(feature);

  const inputTokens =
    normalizeAiUsageInteger(
      usage.input_tokens
    );

  const cachedInputTokens =
    normalizeAiUsageInteger(
      usage.input_tokens_details?.cached_tokens
    );

  const outputTokens =
    normalizeAiUsageInteger(
      usage.output_tokens
    );

  const totalTokens =
    normalizeAiUsageInteger(
      usage.total_tokens
    ) ||
    inputTokens + outputTokens;

  try {
    const result = await dbQuery(
      `INSERT INTO ai_usage_logs
       (
         actor_user_id,
         actor_type,
         actor_name_snapshot,
         feature,
         model,
         input_tokens,
         cached_input_tokens,
         output_tokens,
         total_tokens,
         estimated_cost_usd,
         duration_ms,
         status,
         request_id,
         error_code,
         created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [
        actor.actorUserId,

        actor.actorType
          .slice(0, 30),

        actor.actorName
          .slice(0, 150),

        trustedFeature,

        String(model || defaultModel)
          .trim()
          .slice(0, 100),

        inputTokens,
        cachedInputTokens,
        outputTokens,
        totalTokens,

        calculateOpenAiCostUsd(usage),

        Math.max(
          0,
          Math.floor(
            Number(durationMs) || 0
          )
        ),

        String(status || "success")
          .trim()
          .slice(0, 20),

        requestId
          ? String(requestId)
              .replace(/[^A-Za-z0-9._:-]/g, "")
              .slice(0, 160)
          : null,

        errorCode
          ? String(errorCode)
              .toUpperCase()
              .replace(/[^A-Z0-9_-]/g, "_")
              .slice(0, 80)
          : null
      ]
    );

    return (
      Number(result?.insertId) ||
      null
    );
  } catch (error) {
    logServerError(
      "record AI token usage",
      error
    );

    /*
     * Logging failure must not destroy
     * an otherwise successful AI response.
     */
    return null;
  }
}

function createAiCacheKey(
  feature,
  model,
  payload
) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        feature,
        model,
        payload
      })
    )
    .digest("hex");
}

async function readAiResponseCache(cacheKey) {
  const rows = await dbQuery(
    `SELECT
       response_json,
       generated_at
     FROM ai_response_cache
     WHERE cache_key = ?
     LIMIT 1`,
    [cacheKey]
  );

  if (!rows.length) {
    return null;
  }

  const data = safeJsonParse(
    rows[0].response_json,
    null
  );

  if (!data || typeof data !== "object") {
    return null;
  }

  return {
    data,
    generatedAt:
      rows[0].generated_at || null
  };
}

async function writeAiResponseCache({
  cacheKey,
  feature,
  model,
  data
}) {
  await dbQuery(
    `INSERT INTO ai_response_cache
     (
       cache_key,
       feature,
       model,
       response_json,
       generated_at
     )
     VALUES (?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE
       feature = VALUES(feature),
       model = VALUES(model),
       response_json = VALUES(response_json),
       generated_at = UTC_TIMESTAMP()`,
    [
      cacheKey,
      feature,
      model,
      JSON.stringify(data)
    ]
  );
}


async function runAiSingleFlight(
  key,
  task
) {
  if (aiInFlightRequests.has(key)) {
    return aiInFlightRequests.get(key);
  }

  const promise = Promise
    .resolve()
    .then(task)
    .finally(() => {
      aiInFlightRequests.delete(key);
    });

  aiInFlightRequests.set(key, promise);

  return promise;
}

function extractJsonObjectFromText(text = "") {
  const cleaned = String(text || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");

  if (first === -1 || last === -1 || last <= first) {
    return "";
  }

  return cleaned.slice(first, last + 1);
}

  return {
    callOpenAI,
    transcribeAudio,
    createAiCacheKey,
    readAiResponseCache,
    writeAiResponseCache,
    runAiSingleFlight,
    extractJsonObjectFromText
  };
}

module.exports = {
  createOpenAiRuntime
};
