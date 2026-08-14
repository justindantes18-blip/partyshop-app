const express = require("express");
const { dbQuery } = require("../../../database/query");
const { requireBackOffice } = require("../../../middleware/auth");
const { logServerError } = require("../../../utils/shared/logger");
const {
  getAiFeatureLabel,
  resolveStoredAiActor
} = require("../../../services/ai/runtime/ai-request-attribution");
const {
  BUSINESS_SQL_UTC_OFFSET,
  BUSINESS_SQL_LOCAL_OFFSET
} = require("../../../services/ai/business-insights/business-insight-periods");

function createAdminBusinessInsightUsageRoutes({
  formatBusinessSnapshotDateOnly
}) {
  const router = express.Router();

router.get(
  "/admin-business-insights/usage",
  
    requireBackOffice,
  
    async (req, res) => {
      try {
        const requestedDays =
          Number(req.query.days || 30);
  
        const periodDays = Math.max(
          1,
          Math.min(
            365,
            Number.isInteger(requestedDays)
              ? requestedDays
              : 30
          )
        );
  
      const periodFilter =
        `DATE_SUB(
          UTC_TIMESTAMP(),
          INTERVAL ${periodDays} DAY
        )`;
  
        const [
          summaryRows,
          cachedRows,
          featureRows,
          modelRows,
          dailyUsageRows,
          dailyCachedRows,
          recentRows
        ] = await Promise.all([
          dbQuery(`
            SELECT
              COUNT(*) AS actual_openai_requests,
  
              COALESCE(
                SUM(status = 'success'),
                0
              ) AS successful_requests,
  
              COALESCE(
                SUM(status = 'failed'),
                0
              ) AS failed_requests,
  
              COALESCE(
                SUM(input_tokens),
                0
              ) AS input_tokens,
  
              COALESCE(
                SUM(cached_input_tokens),
                0
              ) AS cached_input_tokens,
  
              COALESCE(
                SUM(output_tokens),
                0
              ) AS output_tokens,
  
              COALESCE(
                SUM(total_tokens),
                0
              ) AS total_tokens,
  
              COALESCE(
                SUM(estimated_cost_usd),
                0
              ) AS estimated_cost_usd,
  
              COALESCE(
                AVG(duration_ms),
                0
              ) AS average_duration_ms
  
            FROM ai_usage_logs
  
            WHERE created_at >=
              ${periodFilter}
          `),
  
          /*
           * Cached Business Insights snapshots
           * reused an existing AI response.
           * They are not paid OpenAI requests.
           */
          dbQuery(`
            SELECT
              COUNT(*)
                AS cached_analysis_reuses
  
            FROM business_insight_snapshots
  
            WHERE generation_mode = 'cached'
              AND created_at >=
                ${periodFilter}
          `),
  
          dbQuery(`
            SELECT
              feature,
  
              COUNT(*)
                AS request_count,
  
              COALESCE(
                SUM(status = 'success'),
                0
              ) AS successful_requests,
  
              COALESCE(
                SUM(status = 'failed'),
                0
              ) AS failed_requests,
  
              COALESCE(
                SUM(total_tokens),
                0
              ) AS total_tokens,
  
              COALESCE(
                SUM(estimated_cost_usd),
                0
              ) AS estimated_cost_usd,
  
              COALESCE(
                AVG(duration_ms),
                0
              ) AS average_duration_ms
  
            FROM ai_usage_logs
  
            WHERE created_at >=
              ${periodFilter}
  
            GROUP BY feature
  
            ORDER BY
              request_count DESC,
              feature ASC
          `),
  
          dbQuery(`
            SELECT
              model,
  
              COUNT(*)
                AS request_count,
  
              COALESCE(
                SUM(status = 'success'),
                0
              ) AS successful_requests,
  
              COALESCE(
                SUM(status = 'failed'),
                0
              ) AS failed_requests,
  
              COALESCE(
                SUM(total_tokens),
                0
              ) AS total_tokens,
  
              COALESCE(
                SUM(estimated_cost_usd),
                0
              ) AS estimated_cost_usd,
  
              COALESCE(
                AVG(duration_ms),
                0
              ) AS average_duration_ms
  
            FROM ai_usage_logs
  
            WHERE created_at >=
              ${periodFilter}
  
            GROUP BY model
  
            ORDER BY
              request_count DESC,
              model ASC
          `),
  
  dbQuery(`
    SELECT
      DATE(
        CONVERT_TZ(
          created_at,
          '${BUSINESS_SQL_UTC_OFFSET}',
          '${BUSINESS_SQL_LOCAL_OFFSET}'
        )
      ) AS usage_date,
  
      COUNT(*) AS request_count,
  
      COALESCE(
        SUM(status = 'success'),
        0
      ) AS successful_requests,
  
      COALESCE(
        SUM(status = 'failed'),
        0
      ) AS failed_requests,
  
      COALESCE(
        SUM(total_tokens),
        0
      ) AS total_tokens,
  
      COALESCE(
        SUM(estimated_cost_usd),
        0
      ) AS estimated_cost_usd
  
    FROM ai_usage_logs
  
    WHERE created_at >=
      ${periodFilter}
  
    GROUP BY
      DATE(
        CONVERT_TZ(
          created_at,
          '${BUSINESS_SQL_UTC_OFFSET}',
          '${BUSINESS_SQL_LOCAL_OFFSET}'
        )
      )
  
    ORDER BY
      usage_date ASC
  `),
  
  dbQuery(`
    SELECT
      DATE(
        CONVERT_TZ(
          created_at,
          '${BUSINESS_SQL_UTC_OFFSET}',
          '${BUSINESS_SQL_LOCAL_OFFSET}'
        )
      ) AS usage_date,
  
      COUNT(*) AS cached_analysis_reuses
  
    FROM business_insight_snapshots
  
    WHERE generation_mode = 'cached'
      AND created_at >=
        ${periodFilter}
  
    GROUP BY
      DATE(
        CONVERT_TZ(
          created_at,
          '${BUSINESS_SQL_UTC_OFFSET}',
          '${BUSINESS_SQL_LOCAL_OFFSET}'
        )
      )
  
    ORDER BY
      usage_date ASC
  `),
          dbQuery(`
            SELECT
              l.id,
              l.actor_user_id,
              l.actor_type,
              l.actor_name_snapshot,
              l.feature,
              l.model,
              l.input_tokens,
              l.cached_input_tokens,
              l.output_tokens,
              l.total_tokens,
              l.estimated_cost_usd,
              l.duration_ms,
              l.status,
              l.request_id,
              l.error_code,
              l.created_at,
  
              u.full_name AS actor_name,
              u.role AS actor_role
  
            FROM ai_usage_logs l
  
            LEFT JOIN users u
              ON u.id = l.actor_user_id
  
            WHERE l.created_at >=
              ${periodFilter}
  
            ORDER BY
              l.created_at DESC,
              l.id DESC
  
            LIMIT 50
          `)
        ]);
  
        const summaryRow =
          summaryRows[0] || {};
  
        const cachedRow =
          cachedRows[0] || {};
  
        /*
         * Merge real OpenAI activity and cached
         * Business Insights reuse by date.
         */
        const dailyMap = new Map();
  
        for (const row of dailyUsageRows) {
          const date =
            formatBusinessSnapshotDateOnly(
              row.usage_date
            );
  
          if (!date) {
            continue;
          }
  
          dailyMap.set(date, {
            date,
  
            requestCount:
              Number(
                row.request_count || 0
              ),
  
            successfulRequests:
              Number(
                row.successful_requests || 0
              ),
  
            failedRequests:
              Number(
                row.failed_requests || 0
              ),
  
            cachedAnalysisReuses: 0,
  
            totalTokens:
              Number(
                row.total_tokens || 0
              ),
  
            estimatedCostUsd:
              Number(
                row.estimated_cost_usd || 0
              )
          });
        }
  
        for (const row of dailyCachedRows) {
          const date =
            formatBusinessSnapshotDateOnly(
              row.usage_date
            );
  
          if (!date) {
            continue;
          }
  
          const existing =
            dailyMap.get(date) || {
              date,
              requestCount: 0,
              successfulRequests: 0,
              failedRequests: 0,
              cachedAnalysisReuses: 0,
              totalTokens: 0,
              estimatedCostUsd: 0
            };
  
          existing.cachedAnalysisReuses =
            Number(
              row.cached_analysis_reuses ||
              0
            );
  
          dailyMap.set(
            date,
            existing
          );
        }
  
        return res.json({
          periodDays,
  
          summary: {
            actualOpenAiRequests:
              Number(
                summaryRow
                  .actual_openai_requests ||
                0
              ),
  
            successfulRequests:
              Number(
                summaryRow
                  .successful_requests ||
                0
              ),
  
            failedRequests:
              Number(
                summaryRow.failed_requests ||
                0
              ),
  
            cachedAnalysisReuses:
              Number(
                cachedRow
                  .cached_analysis_reuses ||
                0
              ),
  
            inputTokens:
              Number(
                summaryRow.input_tokens ||
                0
              ),
  
            cachedInputTokens:
              Number(
                summaryRow
                  .cached_input_tokens ||
                0
              ),
  
            outputTokens:
              Number(
                summaryRow.output_tokens ||
                0
              ),
  
            totalTokens:
              Number(
                summaryRow.total_tokens ||
                0
              ),
  
            estimatedCostUsd:
              Number(
                summaryRow
                  .estimated_cost_usd ||
                0
              ),
  
            averageDurationMs:
              Math.round(
                Number(
                  summaryRow
                    .average_duration_ms ||
                  0
                )
              )
          },
  
          byFeature:
            featureRows.map(row => {
              const featureKey = String(row.feature || "openai_request").trim() || "openai_request";
              return {
              featureKey,
              featureLabel: getAiFeatureLabel(featureKey),
  
              requestCount:
                Number(
                  row.request_count || 0
                ),
  
              successfulRequests:
                Number(
                  row.successful_requests ||
                  0
                ),
  
              failedRequests:
                Number(
                  row.failed_requests || 0
                ),
  
              totalTokens:
                Number(
                  row.total_tokens || 0
                ),
  
              estimatedCostUsd:
                Number(
                  row.estimated_cost_usd ||
                  0
                ),
  
              averageDurationMs:
                Math.round(
                  Number(
                    row.average_duration_ms ||
                    0
                  )
                )
            }}),
  
          byModel:
            modelRows.map(row => ({
              model:
                String(
                  row.model || "unknown"
                ),
  
              requestCount:
                Number(
                  row.request_count || 0
                ),
  
              successfulRequests:
                Number(
                  row.successful_requests ||
                  0
                ),
  
              failedRequests:
                Number(
                  row.failed_requests || 0
                ),
  
              totalTokens:
                Number(
                  row.total_tokens || 0
                ),
  
              estimatedCostUsd:
                Number(
                  row.estimated_cost_usd ||
                  0
                ),
  
              averageDurationMs:
                Math.round(
                  Number(
                    row.average_duration_ms ||
                    0
                  )
                )
            })),
  
          dailyTrend:
            [...dailyMap.values()]
              .sort(
                (left, right) =>
                  left.date.localeCompare(
                    right.date
                  )
              ),
  
          recentRequests:
            recentRows.map(row => {
              const featureKey = String(row.feature || "openai_request").trim() || "openai_request";
              return {
              id:
                Number(row.id),
  
              actor: resolveStoredAiActor(row),
  
              featureKey,
              featureLabel: getAiFeatureLabel(featureKey),
  
              model:
                String(
                  row.model || "unknown"
                ),
  
              inputTokens:
                Number(
                  row.input_tokens || 0
                ),
  
              cachedInputTokens:
                Number(
                  row.cached_input_tokens ||
                  0
                ),
  
              outputTokens:
                Number(
                  row.output_tokens || 0
                ),
  
              totalTokens:
                Number(
                  row.total_tokens || 0
                ),
  
              estimatedCostUsd:
                Number(
                  row.estimated_cost_usd ||
                  0
                ),
  
              durationMs:
                Number(
                  row.duration_ms || 0
                ),
  
              status:
                String(
                  row.status || "unknown"
                ),
  
              requestId:
                row.request_id || null,
  
              errorCode:
                row.error_code || null,
  
              createdAt:
                row.created_at
            }} )
        });
      } catch (error) {
        logServerError(
          "load AI usage monitoring",
          error
        );
  
        return res.status(500).json({
          message:
            "Unable to load AI usage and cost monitoring."
        });
      }
    }
  );

    return router;
}

module.exports = {
  createAdminBusinessInsightUsageRoutes
};
