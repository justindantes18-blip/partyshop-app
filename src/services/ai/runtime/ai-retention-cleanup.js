const { dbQuery } = require("../../../database/query");
const { logServerError } = require("../../../utils/shared/logger");

const {
  DEFAULT_BUSINESS_INSIGHT_SETTINGS,
  normalizeInsightInteger,
  loadBusinessInsightSettings
} = require("../business-insights/business-insight-settings");

function createAiRetentionCleanup({
  debug = false
} = {}) {

    const AI_RETENTION_CLEANUP_INTERVAL_MS =
  24 * 60 * 60 * 1000;

let aiRetentionCleanupInProgress = false;

async function cleanupAiOperationalData() {
  if (aiRetentionCleanupInProgress) {
    return null;
  }

  aiRetentionCleanupInProgress = true;

  try {
    const settings =
      await loadBusinessInsightSettings();

    const cacheRetentionDays =
      normalizeInsightInteger(
        settings.cacheRetentionDays,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .cacheRetentionDays,
        1,
        3650
      );

    const usageLogRetentionDays =
      normalizeInsightInteger(
        settings.usageLogRetentionDays,
        DEFAULT_BUSINESS_INSIGHT_SETTINGS
          .usageLogRetentionDays,
        1,
        3650
      );

    const [
      cacheResult,
      usageResult
    ] = await Promise.all([
      dbQuery(`
      DELETE FROM ai_response_cache

      WHERE generated_at <
        DATE_SUB(
          UTC_TIMESTAMP(),
          INTERVAL ${cacheRetentionDays} DAY
        )
      `),

      dbQuery(`
        DELETE usage_log

        FROM ai_usage_logs usage_log

        LEFT JOIN
          business_insight_snapshots snapshot
          ON snapshot.usage_log_id =
            usage_log.id

        WHERE usage_log.created_at <
          DATE_SUB(
            UTC_TIMESTAMP(),
            INTERVAL ${usageLogRetentionDays} DAY
          )

          AND snapshot.id IS NULL
      `)
    ]);

    const result = {
      cacheRetentionDays,
      usageLogRetentionDays,

      deletedCacheRows:
        Number(
          cacheResult?.affectedRows || 0
        ),

      deletedUsageRows:
        Number(
          usageResult?.affectedRows || 0
        )
    };

        if (debug) {
      console.log(
        "AI retention cleanup complete:",
        result
      );
    }

    return result;
  } catch (error) {
    logServerError(
      "clean AI cache and usage logs",
      error
    );

    return null;
  } finally {
    aiRetentionCleanupInProgress = false;
  }
}

function scheduleAiRetentionCleanup() {
  /*
   * Run shortly after startup, then once
   * every 24 hours.
   */
  const initialTimer = setTimeout(
    () => {
      void cleanupAiOperationalData();
    },
    10_000
  );

  initialTimer.unref?.();

  const intervalTimer = setInterval(
    () => {
      void cleanupAiOperationalData();
    },
    AI_RETENTION_CLEANUP_INTERVAL_MS
  );

  intervalTimer.unref?.();
}

  return {
    scheduleAiRetentionCleanup
  };
}

module.exports = {
  createAiRetentionCleanup
};