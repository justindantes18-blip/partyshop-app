const express = require("express");
const { dbQuery } = require("../../../database/query");
const { requireBackOffice } = require("../../../middleware/auth");
const { logServerError } = require("../../../utils/shared/logger");
const {
  getAiFeatureLabel,
  resolveStoredAiActor
} = require("../../../services/ai/runtime/ai-request-attribution");

function createAdminBusinessInsightSnapshotRoutes({
  formatBusinessSnapshotDateOnly,
  parseBusinessSnapshotJson
}) {
  const router = express.Router();

router.get(
  "/admin-business-insights/snapshots",
  
    requireBackOffice,
  
    async (req, res) => {
      try {
        const requestedLimit =
          Number(req.query.limit || 20);
  
        const limit = Math.max(
          1,
          Math.min(
            50,
            Number.isInteger(
              requestedLimit
            )
              ? requestedLimit
              : 20
          )
        );
  
        const rows = await dbQuery(
          `SELECT
             s.id,
             s.snapshot_key,
             s.source_data_hash,
             s.period_start,
             s.period_end,
             s.methodology_version,
             s.generation_mode,
             s.status,
             s.model,
              s.ai_summary,
              s.ai_findings_json,
              s.ai_recommendations_json,
              s.metrics_json,
              s.generated_by,
              s.generated_at,
              s.created_at,
  
             u.full_name AS generated_by_name,
             u.role AS generated_by_role
  
           FROM business_insight_snapshots s
  
           LEFT JOIN users u
             ON u.id = s.generated_by
  
          ORDER BY
            s.created_at DESC,
            s.id DESC
  
           LIMIT ${limit}`
        );
  
        return res.json(
  rows.map(row => {
    const metrics =
      parseBusinessSnapshotJson(
        row.metrics_json,
        {}
      );
  
    const businessHealth =
      metrics.businessHealth &&
      typeof metrics.businessHealth ===
        "object"
        ? metrics.businessHealth
        : {};
  
    const summary =
      metrics.summary &&
      typeof metrics.summary === "object"
        ? metrics.summary
        : {};
  
    const rawHealthScore =
      businessHealth.score ??
      summary.businessHealthScore;
  
    const parsedHealthScore =
      rawHealthScore === null ||
      rawHealthScore === undefined ||
      rawHealthScore === ""
        ? null
        : Number(rawHealthScore);
  
    return {
      id:
        Number(row.id),
  
      snapshotKey:
        row.snapshot_key,
  
      sourceDataHash:
        row.source_data_hash,
  
      periodStart:
         formatBusinessSnapshotDateOnly(
            row.period_start
          ),
  
      periodEnd:
         formatBusinessSnapshotDateOnly(
            row.period_end
          ),
  
      methodologyVersion:
        row.methodology_version,
  
      generationMode:
        row.generation_mode,
  
      status:
        row.status,
  
      model:
        row.model,
  
      summaryPreview:
        String(
          row.ai_summary || ""
        )
          .trim()
          .slice(0, 240),
  
      findingCount:
        parseBusinessSnapshotJson(
          row.ai_findings_json,
          []
        ).length,

      riskCount:
        Array.isArray(metrics.aiRisks)
          ? metrics.aiRisks.length
          : 0,
  
      recommendationCount:
        parseBusinessSnapshotJson(
          row.ai_recommendations_json,
          []
        ).length,
  
      businessHealthScore:
        Number.isFinite(parsedHealthScore)
          ? parsedHealthScore
          : null,
  
      businessHealthStatus:
        String(
          businessHealth.status ||
          summary.businessHealthStatus ||
          ""
        ),
  
      generatedBy: {
        id:
          Number(
            row.generated_by || 0
          ) || null,
  
        name:
          row.generated_by_name ||
          "Former or unknown user",
  
        role:
          row.generated_by_role ||
          ""
      },
  
      analysisGeneratedAt:
        row.generated_at,
  
      savedAt:
        row.created_at
    };
  })
        );
      } catch (error) {
        logServerError(
          "list business insight snapshots",
          error
        );
  
        return res.status(500).json({
          message:
            "Unable to load previous AI analyses."
        });
      }
    }
  );

router.get(
  "/admin-business-insights/snapshots/:snapshotId",

  requireBackOffice,

  async (req, res) => {
    try {
      const snapshotId =
        Number(req.params.snapshotId);

      if (
        !Number.isInteger(snapshotId) ||
        snapshotId <= 0
      ) {
        return res.status(400).json({
          message:
            "A valid snapshot ID is required."
        });
      }
    const snapshotRows =
      await dbQuery(
        `SELECT
          s.*,

          u.full_name
            AS generated_by_name,

          u.role
            AS generated_by_role,

          usage_log.id
            AS usage_id,

          usage_log.actor_user_id
            AS usage_actor_user_id,

          usage_log.actor_type
            AS usage_actor_type,

          usage_log.actor_name_snapshot
            AS usage_actor_name_snapshot,

          usage_log.feature
            AS usage_feature,

          usage_log.model
            AS usage_model,

          usage_log.input_tokens
            AS usage_input_tokens,

          usage_log.cached_input_tokens
            AS usage_cached_input_tokens,

          usage_log.output_tokens
            AS usage_output_tokens,

          usage_log.total_tokens
            AS usage_total_tokens,

          usage_log.estimated_cost_usd
            AS usage_estimated_cost_usd,

          usage_log.duration_ms
            AS usage_duration_ms,

          usage_log.status
            AS usage_status,

          usage_log.request_id
            AS usage_request_id,

          usage_log.error_code
            AS usage_error_code,

          usage_log.created_at
            AS usage_created_at,

          usage_actor.full_name
            AS usage_actor_name,

          usage_actor.role
            AS usage_actor_role

        FROM business_insight_snapshots s

        LEFT JOIN users u
          ON u.id = s.generated_by

        LEFT JOIN ai_usage_logs usage_log
          ON usage_log.id =
            s.usage_log_id

        LEFT JOIN users usage_actor
          ON usage_actor.id =
            usage_log.actor_user_id

        WHERE s.id = ?

        LIMIT 1`,
        [snapshotId]
      );
      if (!snapshotRows.length) {
        return res.status(404).json({
          message:
            "The requested previous analysis was not found."
        });
      }

      const evidenceRows =
        await dbQuery(
          `SELECT
             id,
             evidence_key,
             evidence_group,
             label,
             numeric_value,
             text_value,
             unit,
             source_table,
             source_record_id,
             details_json,
             created_at

           FROM business_insight_evidence

           WHERE snapshot_id = ?

           ORDER BY
             evidence_group ASC,
             id ASC`,
          [snapshotId]
        );

      const row =
        snapshotRows[0];

      return res.json({
        id:
          Number(row.id),

        snapshotKey:
          row.snapshot_key,

        sourceDataHash:
          row.source_data_hash,

        cacheKey:
          row.cache_key,

        periodStart:
          formatBusinessSnapshotDateOnly(
            row.period_start
          ),

        periodEnd:
          formatBusinessSnapshotDateOnly(
            row.period_end
          ),

        methodologyVersion:
          row.methodology_version,

        generationMode:
          row.generation_mode,

        status:
          row.status,

        model:
          row.model,

        metrics:
          parseBusinessSnapshotJson(
            row.metrics_json,
            {}
          ),

        risks:
          parseBusinessSnapshotJson(
            row.risks_json,
            []
          ),

        seasonalContext:
          parseBusinessSnapshotJson(
            row
              .seasonal_context_json,
            []
          ),

        aiSummary:
          String(
            row.ai_summary || ""
          ),

        aiInsights:
          parseBusinessSnapshotJson(
            row.ai_findings_json,
            []
          ),

        // Older snapshots do not contain aiRisks; an empty array keeps the
        // previous-analysis viewer backward compatible.
        aiRisks:
          Array.isArray(
            parseBusinessSnapshotJson(
              row.metrics_json,
              {}
            ).aiRisks
          )
            ? parseBusinessSnapshotJson(
                row.metrics_json,
                {}
              ).aiRisks
            : [],

aiRecommendations:
  parseBusinessSnapshotJson(
    row
      .ai_recommendations_json,
    []
  ),

usage:
  row.usage_id === null ||
  row.usage_id === undefined
    ? null
    : {
        id:
          Number(row.usage_id),

        actor: resolveStoredAiActor({
          actor_user_id: row.usage_actor_user_id,
          actor_type: row.usage_actor_type,
          actor_name_snapshot: row.usage_actor_name_snapshot,
          actor_name: row.usage_actor_name,
          actor_role: row.usage_actor_role
        }),

        featureKey:
          String(row.usage_feature || "openai_request"),

        featureLabel:
          getAiFeatureLabel(row.usage_feature || "openai_request"),

        model:
          String(
            row.usage_model || ""
          ),

        inputTokens:
          Number(
            row
              .usage_input_tokens ||
            0
          ),

        cachedInputTokens:
          Number(
            row
              .usage_cached_input_tokens ||
            0
          ),

        outputTokens:
          Number(
            row
              .usage_output_tokens ||
            0
          ),

        totalTokens:
          Number(
            row
              .usage_total_tokens ||
            0
          ),

        estimatedCostUsd:
          Number(
            row
              .usage_estimated_cost_usd ||
            0
          ),

        durationMs:
          Number(
            row
              .usage_duration_ms ||
            0
          ),

        status:
          String(
            row.usage_status ||
            "unknown"
          ),

        requestId:
          row.usage_request_id ||
          null,

        errorCode:
          row.usage_error_code ||
          null,

        createdAt:
          row.usage_created_at
      },

generatedBy: {
          id:
            Number(
              row.generated_by || 0
            ) || null,

          name:
            row.generated_by_name ||
            "Former or unknown user",

          role:
            row.generated_by_role ||
            ""
        },

          generatedAt:
            row.generated_at,

          savedAt:
            row.created_at,

          evidence:
          evidenceRows.map(
            evidence => ({
              id:
                Number(evidence.id),

              key:
                evidence.evidence_key,

              group:
                evidence.evidence_group,

              label:
                evidence.label,

              numericValue:
                evidence.numeric_value ===
                  null
                  ? null
                  : Number(
                      evidence
                        .numeric_value
                    ),

              textValue:
                evidence.text_value,

              unit:
                evidence.unit,

              sourceTable:
                evidence.source_table,

              sourceRecordId:
                evidence
                  .source_record_id ===
                  null
                  ? null
                  : Number(
                      evidence
                        .source_record_id
                    ),

              details:
                parseBusinessSnapshotJson(
                  evidence.details_json,
                  null
                ),

              createdAt:
                evidence.created_at
            })
          )
      });
    } catch (error) {
      logServerError(
        "load business insight snapshot",
        error
      );

      return res.status(500).json({
        message:
          "Unable to load the previous AI analysis."
      });
    }
  }
);

  return router;
}

module.exports = {
  createAdminBusinessInsightSnapshotRoutes
};
