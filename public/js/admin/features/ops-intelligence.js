// Operational AI Business Insights
// Classic script: consumes the shared appState and central operational helpers.

function formatAiUsageCost(
  value
) {
  const amount =
    Number(value);

  if (!Number.isFinite(amount)) {
    return "$0.000000";
  }

  return amount.toLocaleString(
    "en-US",
    {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 6,
      maximumFractionDigits: 6
    }
  );
}

function formatAiUsageDuration(
  value
) {
  const milliseconds =
    Math.max(
      0,
      Number(value) || 0
    );

  if (milliseconds < 1000) {
    return `${Math.round(
      milliseconds
    ).toLocaleString("en-PH")} ms`;
  }

  const seconds =
    milliseconds / 1000;

  if (seconds < 60) {
    return `${seconds.toLocaleString(
      "en-PH",
      {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
      }
    )} sec`;
  }

  const minutes =
    seconds / 60;

  return `${minutes.toLocaleString(
    "en-PH",
    {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    }
  )} min`;
}

function formatAiUsageFeature(
  value,
  providedLabel = ""
) {
  if (String(providedLabel || "").trim()) {
    return String(providedLabel).trim();
  }

  const labels = {
    ai_business_insights:
      "AI Business Insights",
    customer_chatbot_intent_classification:
      "Customer Chatbot — Intent Classification",
    customer_chatbot_intent_repair:
      "Customer Chatbot — Classification Repair",
    customer_chatbot_response:
      "Customer Chatbot — Response Generation",
    ai_budget_estimator:
      "AI Budget Estimator — Recommendation",
    ai_budget_estimator_repair:
      "AI Budget Estimator — Response Repair",
    ai_package_builder_requested_plan:
      "AI Package Builder — Requested Plan",
    ai_package_builder_best_fit_plan:
      "AI Package Builder — Best-Fit Plan",
    ai_package_builder_modification:
      "AI Package Builder — Plan Modification",
    ai_workspace:
      "AI Workspace",
    unclassified_openai_request:
      "Unclassified AI Request",
    openai_request:
      "Unclassified AI Request (legacy)"
  };

  const normalized =
    normalize(value);

  return (
    labels[normalized] ||
    "Unclassified AI Request (legacy)"
  );
}

function formatAiUsageDateTime(
  value
) {
  const date =
    toDate(value);

  if (!date) {
    return "—";
  }

  return `${formatDate(date)} ${formatTime(
    date
  )}`;
}

function renderAiUsageBreakdown(
  items,
  {
    hostId,
    type
  }
) {
  const host =
    document.getElementById(hostId);

  if (!host) {
    return;
  }

  const rows =
    asArray(items);

  const panel = host.closest(".ai-usage-panel");
  const isSingleModel = type === "model" && rows.length === 1;
  host.classList.toggle("is-single-model", isSingleModel);
  panel?.classList.toggle("is-model-summary", isSingleModel);
  setText("aiUsageModelHeading", isSingleModel ? "Model Summary" : "Usage by Model");

  if (!rows.length) {
    host.innerHTML = `
      <div class="ai-usage-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          ${type === "model"
            ? "deployed_code"
            : "category"}
        </span>

        <div>
          <strong>
            No ${esc(type)} usage recorded
          </strong>

          <p>
            New OpenAI requests will be grouped
            here.
          </p>
        </div>
      </div>
    `;

    return;
  }

  host.innerHTML =
    rows
      .map(item => {
        const label =
          type === "model"
            ? item.model ||
              "Unknown model"
            : formatAiUsageFeature(
                item.featureKey,
                item.featureLabel
              );

        return `
          <article
            class="ai-usage-breakdown-item"
          >
            <div
              class="ai-usage-breakdown-head"
            >
              <div>
                <strong>
                  ${esc(label)}
                </strong>

                <small>
                  ${formatCount(
                    item.requestCount
                  )}
                  actual request(s)
                </small>
              </div>

              <span>
                ${esc(
                  formatAiUsageCost(
                    item.estimatedCostUsd
                  )
                )}
              </span>
            </div>

            <div
              class="ai-usage-breakdown-metrics"
            >
              <div>
                <span>Successful</span>

                <strong>
                  ${formatCount(
                    item.successfulRequests
                  )}
                </strong>
              </div>

              <div>
                <span>Failed</span>

                <strong>
                  ${formatCount(
                    item.failedRequests
                  )}
                </strong>
              </div>

              <div>
                <span>Tokens</span>

                <strong>
                  ${formatCount(
                    item.totalTokens
                  )}
                </strong>
              </div>

              <div>
                <span>Average Time</span>

                <strong>
                  ${esc(
                    formatAiUsageDuration(
                      item.averageDurationMs
                    )
                  )}
                </strong>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
}

function renderAiUsageTrend(
  rows
) {
  const data =
    asArray(rows);

  const empty =
    document.getElementById(
      "aiUsageTrendEmpty"
    );

  const canvas =
    document.getElementById(
      "aiUsageTrendChart"
    );

  const chartBox =
    canvas?.closest(".ai-usage-chart-box") || null;

  if (!data.length) {
    chartBox?.classList.remove("is-one-day");
    destroyChart(
      "aiUsageTrendChart"
    );

    empty?.classList.remove(
      "is-hidden"
    );

    if (canvas) {
      canvas.hidden = true;
    }

    if (empty) {
      empty.innerHTML = `
        <span class="material-symbols-rounded" aria-hidden="true">monitoring</span>
        <div>
          <strong>No AI usage recorded</strong>
          <p>New OpenAI requests and cached analysis reuse will appear here.</p>
        </div>
      `;
    }

    return;
  }

  if (data.length === 1) {
    chartBox?.classList.add("is-one-day");
    const day = data[0];
    destroyChart("aiUsageTrendChart");
    if (canvas) canvas.hidden = true;
    empty?.classList.remove("is-hidden");
    empty?.classList.add("is-one-day");
    if (empty) {
      empty.innerHTML = `
        <span class="material-symbols-rounded" aria-hidden="true">today</span>
        <div>
          <strong>Activity recorded on ${esc(formatDate(day.date))}</strong>
          <p>
            ${formatCount(day.requestCount)} OpenAI requests ·
            ${formatCount(day.cachedAnalysisReuses)} cached reuses ·
            ${esc(formatAiUsageCost(day.estimatedCostUsd))} estimated cost
          </p>
        </div>
      `;
    }
    return;
  }

  empty?.classList.add(
    "is-hidden"
  );
  empty?.classList.remove("is-one-day");
  chartBox?.classList.remove("is-one-day");

  if (canvas) {
    canvas.hidden = false;
  }

  const labels =
    data.map(row =>
      formatDate(row.date)
    );

  createLineChart(
    "aiUsageTrendChart",
    labels,
    [
      {
        label:
          "Actual OpenAI Requests",

        data:
          data.map(row =>
            Number(
              row.requestCount || 0
            )
          ),

        borderColor:
          "#168cff",

        backgroundColor:
          "rgba(22, 140, 255, 0.12)",

        tension: 0.3,
        fill: false,
        yAxisID: "y"
      },

      {
        label:
          "Cached Analysis Reuse",

        data:
          data.map(row =>
            Number(
              row.cachedAnalysisReuses ||
              0
            )
          ),

        borderColor:
          "#8a3ffc",

        backgroundColor:
          "rgba(138, 63, 252, 0.12)",

        tension: 0.3,
        fill: false,
        yAxisID: "y"
      },

      {
        label:
          "Estimated Cost (USD)",

        data:
          data.map(row =>
            Number(
              row.estimatedCostUsd || 0
            )
          ),

        borderColor:
          "#29df75",

        backgroundColor:
          "rgba(41, 223, 117, 0.10)",

        borderDash: [6, 5],
        tension: 0.3,
        fill: false,
        yAxisID: "yCost"
      }
    ],
    {
      tooltip: {
        callbacks: {
          label: context => {
            if (
              context.dataset.yAxisID ===
              "yCost"
            ) {
              return (
                `${context.dataset.label}: ` +
                formatAiUsageCost(
                  context.raw
                )
              );
            }

            return (
              `${context.dataset.label}: ` +
              formatCount(
                context.raw
              )
            );
          }
        }
      },

      scales: {
        x: {
          grid: {
            display: false
          }
        },

        y: {
          beginAtZero: true,
          position: "left",

          ticks: {
            precision: 0
          },

          grid: {
            color:
              "rgba(151,174,209,.13)"
          }
        },

        yCost: {
          beginAtZero: true,
          position: "right",

          grid: {
            drawOnChartArea: false
          },

          ticks: {
            callback: value =>
              `$${Number(
                value
              ).toFixed(4)}`
          }
        }
      }
    }
  );
}

function renderAiUsageRecentRequests(
  rows
) {
  const body =
    document.getElementById(
      "aiUsageRecentBody"
    );

  if (!body) {
    return;
  }

  const requests =
    asArray(rows);

  if (!requests.length) {
    body.innerHTML = `
      <tr>
        <td
          colspan="8"
          class="table-empty"
        >
          <span
            class="table-empty-state"
          >
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              smart_toy
            </span>

            <span>
              No actual OpenAI requests were
              recorded in this period.
            </span>
          </span>
        </td>
      </tr>
    `;

    return;
  }

  body.innerHTML =
    requests
      .map(request => {
        const actor =
          request.actor || {};

        const actorType =
          normalize(actor.type);

        const actorMeta = managementRoleLabel(
          actor.role ||
          (["admin", "owner", "staff", "customer"].includes(actorType)
            ? actorType
            : "")
        );

        const status =
          normalize(
            request.status
          ) || "unknown";

        return `
          <tr>
            <td>
              <strong>
                ${esc(
                  formatAiUsageDateTime(
                    request.createdAt
                  )
                )}
              </strong>
            </td>

            <td>
              ${esc(
                formatAiUsageFeature(
                  request.featureKey,
                  request.featureLabel
                )
              )}
            </td>

            <td>
              <strong>
                ${esc(
                  request.model ||
                  "Unknown model"
                )}
              </strong>
            </td>

            <td>
              <strong>
                ${esc(
                  actor.name ||
                  "Unknown (legacy)"
                )}
              </strong>

              ${
                actorMeta
                  ? `
                    <small class="table-subtext">
                      ${esc(actorMeta)}
                    </small>
                  `
                  : ""
              }
            </td>

            <td>
              <strong>
                ${formatCount(
                  request.totalTokens
                )}
              </strong>

              <small class="table-subtext">
                ${formatCount(
                  request.inputTokens
                )}
                input ·
                ${formatCount(
                  request.cachedInputTokens
                )}
                cached ·
                ${formatCount(
                  request.outputTokens
                )}
                output
              </small>
            </td>

            <td>
              ${esc(
                formatAiUsageCost(
                  request.estimatedCostUsd
                )
              )}
            </td>

            <td>
              ${esc(
                formatAiUsageDuration(
                  request.durationMs
                )
              )}
            </td>

            <td>
              ${badge(status)}

              ${
                request.errorCode
                  ? `
                    <small
                      class="table-subtext is-error"
                    >
                      ${esc(
                        request.errorCode
                      )}
                    </small>
                  `
                  : ""
              }
            </td>
          </tr>
        `;
      })
      .join("");
}

function renderAiUsage() {
  const data =
    appState.data.aiUsage || {};

  const summary =
    data.summary || {};

  const periodDays =
    Number(
      data.periodDays ||
      appState.aiUsageDays ||
      30
    );

  setText(
    "aiUsageRequestCount",
    formatCount(
      summary.actualOpenAiRequests
    )
  );

  setText(
    "aiUsageRequestSuccessMeta",
    `${formatCount(summary.successfulRequests)} successful requests`
  );

  setText(
    "aiUsageFailureCount",
    formatCount(
      summary.failedRequests
    )
  );

  setText(
    "aiUsageCachedCount",
    formatCount(
      summary.cachedAnalysisReuses
    )
  );

  setText(
    "aiUsageTokenCount",
    formatCount(
      summary.totalTokens
    )
  );

  setText(
    "aiUsageTokenBreakdown",
    `${formatCount(
      summary.inputTokens
    )} input · ${formatCount(
      summary.cachedInputTokens
    )} cached · ${formatCount(
      summary.outputTokens
    )} output`
  );

  setText(
    "aiUsageEstimatedCost",
    formatAiUsageCost(
      summary.estimatedCostUsd
    )
  );

  setText(
    "aiUsageAverageDuration",
    formatAiUsageDuration(
      summary.averageDurationMs
    )
  );

  setText(
    "aiUsagePeriodLabel",
    `Last ${formatCount(
      periodDays
    )} days`
  );

  const periodInput =
    document.getElementById(
      "aiUsagePeriod"
    );

  if (periodInput) {
    periodInput.value =
      String(periodDays);
  }

  renderAiUsageTrend(
    data.dailyTrend
  );

  renderAiUsageBreakdown(
    data.byFeature,
    {
      hostId:
        "aiUsageByFeature",

      type: "feature"
    }
  );

  renderAiUsageBreakdown(
    data.byModel,
    {
      hostId:
        "aiUsageByModel",

      type: "model"
    }
  );

  renderAiUsageRecentRequests(
    data.recentRequests
  );
}

async function loadAiUsage({
  days =
    appState.aiUsageDays,

  silent = false
} = {}) {
  const parsedDays =
    Number(days);

  appState.aiUsageDays =
    [7, 30, 90, 365]
      .includes(parsedDays)
      ? parsedDays
      : 30;

  try {
    const data =
      await fetchJson(
        `${API.insightUsage}?days=${encodeURIComponent(
          appState.aiUsageDays
        )}`
      );

    appState.data.aiUsage =
      data || {
        periodDays:
          appState.aiUsageDays,

        summary: {},
        byFeature: [],
        byModel: [],
        dailyTrend: [],
        recentRequests: []
      };

    renderAiUsage();

    return appState.data.aiUsage;
  } catch (error) {
    appState.data.aiUsage =
      null;

    destroyChart(
      "aiUsageTrendChart"
    );

    const body =
      document.getElementById(
        "aiUsageRecentBody"
      );

    if (body) {
      body.innerHTML = `
        <tr>
          <td
            colspan="8"
            class="table-empty"
          >
            Unable to load AI usage and
            cost monitoring.
          </td>
        </tr>
      `;
    }

    for (
      const hostId of [
        "aiUsageByFeature",
        "aiUsageByModel"
      ]
    ) {
      const host =
        document.getElementById(
          hostId
        );

      if (host) {
        host.innerHTML = `
          <div
            class="ai-usage-empty is-error"
          >
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              error
            </span>

            <div>
              <strong>
                Unable to load usage data
              </strong>

              <p>
                ${esc(
                  error?.message ||
                  "Please try again."
                )}
              </p>
            </div>
          </div>
        `;
      }
    }

    if (!silent) {
      showToast(
        error?.message ||
        "Unable to load AI usage monitoring.",
        "error"
      );
    }

    return null;
  }
}

function formatInsightSnapshotMode(
  value
) {
  return {
    cached:
      "Cached AI result",

    llm_generated:
      "New AI generation",

    metrics_fallback:
      "Metrics fallback",

    metrics_only:
      "Metrics only",

    disabled:
      "AI disabled"
  }[normalize(value)] ||
    "Saved analysis";
}

function formatInsightSnapshotNumber(
  value
) {
  const number =
    Number(value);

  if (!Number.isFinite(number)) {
    return "—";
  }

  return number.toLocaleString(
    "en-PH",
    {
      minimumFractionDigits:
        Number.isInteger(number)
          ? 0
          : 1,

      maximumFractionDigits: 2
    }
  );
}

function getInsightSnapshotHealthClass(
  score
) {
  const value =
    Number(score);

  if (!Number.isFinite(value)) {
    return "unknown";
  }

  if (value >= 90) {
    return "excellent";
  }

  if (value >= 75) {
    return "good";
  }

  if (value >= 60) {
    return "attention";
  }

  if (value >= 40) {
    return "risk";
  }

  return "critical";
}

function fitInsightSnapshotListToTwoCards() {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  if (!host) {
    return;
  }

  const cards =
    Array.from(
      host.children
    ).filter(element =>
      element.classList.contains(
        "ai-snapshot-card"
      )
    );

  host.style.removeProperty(
    "--ai-snapshot-list-height"
  );

  /*
   * One or two cards do not need a
   * restricted scrollable height.
   */
  if (cards.length <= 2) {
    return;
  }

  const computedStyle =
    window.getComputedStyle(host);

  const gap =
    Number.parseFloat(
      computedStyle.rowGap ||
      computedStyle.gap
    ) || 0;

  const visibleCards =
    cards.slice(0, 2);

  const visibleHeight =
    visibleCards.reduce(
      (total, card) =>
        total +
        card.getBoundingClientRect()
          .height,
      0
    ) + gap;

  host.style.setProperty(
    "--ai-snapshot-list-height",
    `${Math.ceil(visibleHeight)}px`
  );
}

function renderInsightSnapshots() {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  const snapshots =
    asArray(
      appState.data
        .insightSnapshots
    );

  setText(
    "aiSnapshotCount",
    `${formatCount(
      snapshots.length
    )} saved`
  );

  if (!host) {
    return;
  }

  if (!snapshots.length) {
    host.innerHTML = `
      <div class="ai-snapshot-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          history
        </span>

        <div>
          <strong>
            No saved analyses yet
          </strong>

          <p>
            Generate or refresh the AI
            analysis to save a read-only
            historical snapshot.
          </p>
        </div>
      </div>
    `;

    return;
  }

  host.innerHTML =
    snapshots
      .map(snapshot => {
        const score =
          snapshot
            .businessHealthScore ===
              null ||
          snapshot
            .businessHealthScore ===
              undefined
            ? null
            : Number(
                snapshot
                  .businessHealthScore
              );

        const hasScore =
          Number.isFinite(score);

        const generatedBy =
          snapshot.generatedBy ||
          {};

        const savedTime =
          formatTime(
            snapshot.savedAt
          );

        const periodStart =
          formatDate(
            snapshot.periodStart
          );

        const periodEnd =
          formatDate(
            snapshot.periodEnd
          );

        return `
          <article
            class="ai-snapshot-card"
          >
            <div
              class="ai-snapshot-card-head"
            >
              <div>
                <span>
                  Saved Analysis
                  #${esc(snapshot.id)}
                </span>

                <h4>
                  ${esc(
                    snapshot
                      .businessHealthStatus ||
                    "Status unavailable"
                  )}
                </h4>
              </div>

              <div
                class="ai-snapshot-score is-${esc(
                  getInsightSnapshotHealthClass(
                    score
                  )
                )}"
              >
                <strong>
                  ${
                    hasScore
                      ? esc(
                          formatInsightSnapshotNumber(
                            score
                          )
                        )
                      : "—"
                  }
                </strong>

                <small>/100</small>
              </div>
            </div>

            <div
              class="ai-snapshot-meta-grid"
            >
              <div>
                <span>Period</span>

                <strong>
                  ${esc(periodStart)}
                  –
                  ${esc(periodEnd)}
                </strong>
              </div>

              <div>
                <span>Saved</span>

                <strong>
                  ${esc(
                    formatDate(
                      snapshot.savedAt
                    )
                  )}
                  ${
                    savedTime
                      ? esc(savedTime)
                      : ""
                  }
                </strong>
              </div>

              <div>
                <span>Generated By</span>

                <strong>
                  ${esc(
                    generatedBy.name ||
                    "Former or unknown user"
                  )}
                </strong>
              </div>

              <div>
                <span>Model / Mode</span>

                <strong>
                  ${esc(
                    snapshot.model ||
                    "Unavailable"
                  )}
                  ·
                  ${esc(
                    formatInsightSnapshotMode(
                      snapshot
                        .generationMode
                    )
                  )}
                </strong>
              </div>
            </div>

            <p>
              ${esc(
                snapshot.summaryPreview ||
                "No saved summary was recorded."
              )}
            </p>

            <footer>
              <div>
                <span>
                  ${formatCount(
                    snapshot.findingCount
                  )}
                  finding(s)
                </span>

                <span>
                  ${formatCount(
                    snapshot
                      .recommendationCount
                  )}
                  recommendation(s)
                </span>
              </div>

              <button
                type="button"
                class="btn-secondary small"
                data-view-ai-snapshot="${esc(
                  snapshot.id
                )}"
              >
                <span
                  class="material-symbols-rounded"
                  aria-hidden="true"
                >
                  visibility
                </span>

                View Analysis
              </button>
            </footer>
          </article>
        `;
            })
      .join("");

  host.scrollTop = 0;

  requestAnimationFrame(() => {
    fitInsightSnapshotListToTwoCards();
  });
}

let insightSnapshotResizeFrame = 0;
let insightSnapshotResizeListenerBound = false;

function handleInsightSnapshotResize() {
  cancelAnimationFrame(
    insightSnapshotResizeFrame
  );

  insightSnapshotResizeFrame =
    requestAnimationFrame(() => {
      fitInsightSnapshotListToTwoCards();
    });
}

async function loadInsightSnapshots({
  silent = false
} = {}) {
  const host =
    document.getElementById(
      "aiSnapshotList"
    );

  if (host && !silent) {
    host.innerHTML = `
      <p class="muted-text">
        Loading previous analyses.
      </p>
    `;
  }

  try {
    const data =
      await fetchJson(
        `${API.insightSnapshots}?limit=20`
      );

    appState.data
      .insightSnapshots =
        asArray(data);

    renderInsightSnapshots();

    return appState.data
      .insightSnapshots;
  } catch (error) {
    appState.data
      .insightSnapshots = [];

    setText(
      "aiSnapshotCount",
      "Unavailable"
    );

    if (host) {
      host.innerHTML = `
        <div
          class="ai-snapshot-empty is-error"
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            error
          </span>

          <div>
            <strong>
              Unable to load previous
              analyses
            </strong>

            <p>
              ${esc(
                error?.message ||
                "Please try again."
              )}
            </p>
          </div>
        </div>
      `;
    }

    if (!silent) {
      showToast(
        error?.message ||
        "Unable to load previous AI analyses.",
        "error"
      );
    }

    return [];
  }
}

function formatInsightEvidenceValue(
  item = {}
) {
  if (
    item.textValue !== null &&
    item.textValue !== undefined &&
    item.textValue !== ""
  ) {
    return String(
      item.textValue
    );
  }

  const value =
    Number(
      item.numericValue
    );

  if (!Number.isFinite(value)) {
    return "Recorded evidence";
  }

  const unit =
    normalize(item.unit);

  if (unit === "php") {
    return formatPeso(value);
  }

  if (unit === "percent") {
    return (
      `${formatInsightSnapshotNumber(
        value
      )}%`
    );
  }

  return (
    `${formatInsightSnapshotNumber(
      value
    )}${
      item.unit
        ? ` ${item.unit}`
        : ""
    }`
  );
}

function formatInsightEvidenceGroup(
  value
) {
  return {
    business_health:
      "Business Health",

    bookings:
      "Bookings",

    revenue:
      "Revenue",

    revenue_momentum:
      "Revenue Momentum",

    forecast_quality:
      "Forecast Quality",

    risk:
      "Risks",

    package_performance:
      "Package Performance",

    shop_product_performance:
      "Shop Product Performance",

    service_demand:
      "Service Demand"
  }[normalize(value)] ||
    String(
      value ||
      "Other Evidence"
    ).replaceAll("_", " ");
}

function renderInsightEvidenceGroups(
  evidence = []
) {
  const groups =
    new Map();

  asArray(evidence)
    .forEach(item => {
      const key =
        String(
          item?.group ||
          "other"
        );

      if (!groups.has(key)) {
        groups.set(key, []);
      }

      groups
        .get(key)
        .push(item);
    });

  if (!groups.size) {
    return `
      <p class="muted-text">
        No supporting evidence was saved.
      </p>
    `;
  }

  return [...groups.entries()]
    .map(
      ([group, items]) => `
        <details
          class="ai-snapshot-evidence-group"
          ${
            [
              "business_health",
              "revenue_momentum",
              "risk"
            ].includes(group)
              ? "open"
              : ""
          }
        >
          <summary>
            <span>
              ${esc(
                formatInsightEvidenceGroup(
                  group
                )
              )}
            </span>

            <small>
              ${formatCount(
                items.length
              )}
              item(s)
            </small>
          </summary>

          <div>
            ${items
              .map(item => `
                <article
                  class="ai-snapshot-evidence-row"
                >
                  <div>
                    <strong>
                      ${esc(
                        item.label ||
                        "Evidence"
                      )}
                    </strong>

                    ${
                      item.sourceTable
                        ? `
                          <small>
                            Source:
                            ${esc(
                              item.sourceTable
                            )}
                            ${
                              item
                                .sourceRecordId
                                ? ` #${esc(
                                    item
                                      .sourceRecordId
                                  )}`
                                : ""
                            }
                          </small>
                        `
                        : ""
                    }
                  </div>

                  <span>
                    ${esc(
                      formatInsightEvidenceValue(
                        item
                      )
                    )}
                  </span>
                </article>
              `)
              .join("")}
          </div>
        </details>
      `
    )
    .join("");
}

function renderInsightSnapshotItems(
  items = [],
  emptyMessage =
    "No saved entries."
) {
  const rows =
    asArray(items);

  if (!rows.length) {
    return `
      <p class="muted-text">
        ${esc(emptyMessage)}
      </p>
    `;
  }

  return rows
    .map(
      (item, index) => `
        <article
          class="ai-snapshot-text-item"
        >
          <strong>
            ${esc(
              firstValue(
                item,
                [
                  "title",
                  "type",
                  "priority"
                ],
                `Item ${index + 1}`
              )
                .toString()
                .replaceAll("_", " ")
            )}
          </strong>

          <p>
            ${esc(
              firstValue(
                item,
                [
                  "message",
                  "action",
                  "reason",
                  "description",
                  "text"
                ],
                "No saved message."
              )
            )}
          </p>
        </article>
      `
    )
    .join("");
}

function renderInsightSnapshotHealth(
  snapshot = {}
) {
  const metrics =
    snapshot.metrics || {};

  const health =
    metrics.businessHealth || {};

  const summary =
    metrics.summary || {};

  const score =
    Number(
      health.score ??
      summary.businessHealthScore
    );

  const components =
    asArray(
      health.components
    );

  return `
    <section
      class="ai-snapshot-viewer-section"
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>
            Deterministic Score
          </span>

          <h4>Business Health</h4>
        </div>

        <div
          class="ai-snapshot-score is-${esc(
            getInsightSnapshotHealthClass(
              score
            )
          )}"
        >
          <strong>
            ${
              Number.isFinite(score)
                ? esc(
                    formatInsightSnapshotNumber(
                      score
                    )
                  )
                : "—"
            }
          </strong>

          <small>/100</small>
        </div>
      </div>

      <p>
        ${esc(
          health.summary ||
          summary
            .businessHealthStatus ||
          "No saved health summary."
        )}
      </p>

      <div
        class="ai-snapshot-component-grid"
      >
        ${
          components.length
            ? components
                .map(component => `
                  <article>
                    <div>
                      <strong>
                        ${esc(
                          component.label ||
                          component.key ||
                          "Component"
                        )}
                      </strong>

                      <span>
                        ${esc(
                          formatInsightSnapshotNumber(
                            component.score
                          )
                        )}
                        /
                        ${esc(
                          formatInsightSnapshotNumber(
                            component.maximum
                          )
                        )}
                      </span>
                    </div>

                    ${
                      asArray(
                        component
                          .deductions
                      ).length
                        ? `
                          <ul>
                            ${asArray(
                              component
                                .deductions
                            )
                              .map(
                                deduction => `
                                  <li>
                                    ${esc(
                                      deduction
                                        .message ||
                                      "Deduction"
                                    )}

                                    <strong>
                                      −${esc(
                                        formatInsightSnapshotNumber(
                                          deduction
                                            .points
                                        )
                                      )}
                                    </strong>
                                  </li>
                                `
                              )
                              .join("")}
                          </ul>
                        `
                        : `
                          <small>
                            No deduction identified.
                          </small>
                        `
                    }
                  </article>
                `)
                .join("")
            : `
              <p class="muted-text">
                No health-component breakdown
                was saved.
              </p>
            `
        }
      </div>
    </section>
  `;
}

function renderInsightSnapshotForecast(
  snapshot = {}
) {
  const metrics =
    snapshot.metrics || {};

  const forecasts = [
    [
      "Revenue Forecast",

      metrics.revenueForecast ||
        metrics.salesForecast ||
        {},

      "forecast_revenue",

      value =>
        formatPeso(value)
    ],

    [
      "Booking Forecast",

      metrics
        .bookingDemandForecast ||
        {},

      "forecast_bookings",

      value =>
        `${formatInsightSnapshotNumber(
          value
        )} booking(s)`
    ]
  ];

  return `
    <section
      class="ai-snapshot-viewer-section"
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>
            Statistical Estimates
          </span>

          <h4>
            Forecast Quality &amp;
            Projections
          </h4>
        </div>
      </div>

      <div
        class="ai-snapshot-forecast-grid"
      >
        ${forecasts
          .map(
            ([
              title,
              forecast,
              valueKey,
              formatter
            ]) => {
              const quality =
                forecast.validation ||
                forecast.modelQuality ||
                {};

              return `
                <article
                  class="ai-snapshot-forecast-card"
                >
                  <div>
                    <span>
                      ${esc(title)}
                    </span>

                    <strong>
                      ${esc(
                        forecast.model ||
                        "Model unavailable"
                      )}
                    </strong>

                    <small>
                      ${esc(
                        forecast
                          .reliability?.label ||
                        forecast
                          .confidenceLabel ||
                        "Reliability unavailable"
                      )}
                    </small>
                  </div>

                  <div
                    class="ai-snapshot-forecast-metrics"
                  >
                    <div>
                      <span>History</span>

                      <strong>
                        ${
                          forecast
                            .historyMonthsUsed ||
                          forecast
                            .historicalMonthsUsed
                            ? `${formatCount(
                              forecast
                                  .historyMonthsUsed ||
                                forecast
                                  .historicalMonthsUsed
                              )} months`
                            : "—"
                        }
                      </strong>
                    </div>

                    <div>
                      <span>Fit</span>

                      <strong>
                        ${
                          quality.fitScore ===
                            undefined ||
                          quality.fitScore ===
                            null
                            ? "—"
                            : `${esc(
                                formatInsightSnapshotNumber(
                                  quality
                                    .fitScore
                                )
                              )}/100`
                        }
                      </strong>
                    </div>

                    <div>
                      <span>MAE</span>

                      <strong>
                        ${
                          (quality.mae ?? quality.meanAbsoluteError) ===
                            undefined ||
                          (quality.mae ?? quality.meanAbsoluteError) ===
                            null
                            ? "—"
                            : esc(
                                formatter(
                                  quality.mae ??
                                    quality.meanAbsoluteError
                                )
                              )
                        }
                      </strong>
                    </div>
                  </div>

                  <div
                    class="ai-snapshot-forecast-points"
                  >
                    ${
                      asArray(
                        forecast.points
                      )
                        .map(
                          point => `
                            <div>
                              <span>
                                ${esc(
                                  point
                                    .monthLabel ||
                                  point
                                    .monthKey ||
                                  point
                                    .month_label ||
                                  point
                                    .month_key ||
                                  "Forecast"
                                )}
                              </span>

                              <strong>
                                ${esc(
                                  formatter(
                                    point.expected ??
                                    point[valueKey]
                                  )
                                )}
                              </strong>
                            </div>
                          `
                        )
                        .join("") ||
                      `
                        <p class="muted-text">
                          No forecast points
                          were saved.
                        </p>
                      `
                    }
                  </div>
                </article>
              `;
            }
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderInsightSnapshotRisks(
  risks = []
) {
  const rows =
    asArray(risks);

  if (!rows.length) {
    return `
      <p class="muted-text">
        No saved risks or alerts.
      </p>
    `;
  }

  return rows
    .map(risk => {
      const severity =
        normalizeAiRiskSeverity(
          risk.severity
        );

      const evidenceRows =
        getAiRiskEvidenceRows(
          risk
        );

      return `
        <article
          class="ai-snapshot-risk is-${esc(
            severity
          )}"
        >
          <div>
            <span>
              ${esc(
                severity.toUpperCase()
              )}
            </span>

            <strong>
              ${esc(
                risk.title ||
                "Saved risk"
              )}
            </strong>

            <small>
              ${esc(
                String(
                  risk.category ||
                  "risk"
                ).replaceAll(
                  "_",
                  " "
                )
              )}
            </small>
          </div>

          <p>
            ${esc(
              risk.message ||
              "No saved risk message."
            )}
          </p>

          ${
            evidenceRows.length
              ? `
                <div
                  class="ai-snapshot-risk-evidence"
                >
                  ${evidenceRows
                    .map(
                      row => `
                        <div>
                          <span>
                            ${esc(
                              row.label
                            )}
                          </span>

                          <strong>
                            ${esc(
                              row.value
                            )}
                          </strong>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }
        </article>
      `;
    })
    .join("");
}

function renderInsightSnapshotUsage(
  snapshot = {}
) {
  const generationMode =
    normalize(
      snapshot.generationMode
    );

  const usage =
    snapshot.usage;

  if (generationMode === "cached") {
    return `
      <section
        class="
          ai-snapshot-viewer-section
          ai-snapshot-usage-section
        "
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>API Audit</span>

            <h4>
              OpenAI Request Details
            </h4>
          </div>
        </div>

        <div
          class="
            ai-snapshot-usage-note
            is-cached
          "
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            cached
          </span>

          <div>
            <strong>
              Cached response reuse
            </strong>

            <p>
              This analysis reused a cached
              response and did not create a
              new OpenAI request or additional
              token cost.
            </p>
          </div>
        </div>
      </section>
    `;
  }

  if (
    !usage ||
    typeof usage !== "object"
  ) {
    return `
      <section
        class="
          ai-snapshot-viewer-section
          ai-snapshot-usage-section
        "
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>API Audit</span>

            <h4>
              OpenAI Request Details
            </h4>
          </div>
        </div>

        <div
          class="
            ai-snapshot-usage-note
            is-unavailable
          "
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            link_off
          </span>

          <div>
            <strong>
              Request record unavailable
            </strong>

            <p>
              No linked OpenAI usage record
              was found for this saved
              analysis.
            </p>
          </div>
        </div>
      </section>
    `;
  }

  const actor =
    usage.actor || {};

  const normalizedStatus =
    normalize(
      usage.status
    );

  const status =
    [
      "success",
      "failed"
    ].includes(normalizedStatus)
      ? normalizedStatus
      : "unknown";

  const actorRole =
    String(
      actor.role || ""
    )
      .trim()
      .replaceAll("_", " ")
      .replace(/\b\w/g, character => character.toUpperCase());

  const requestId =
    String(
      usage.requestId || ""
    ).trim();

  const errorCode =
    String(
      usage.errorCode || ""
    ).trim();

  return `
    <section
      class="
        ai-snapshot-viewer-section
        ai-snapshot-usage-section
      "
    >
      <div
        class="ai-snapshot-section-head"
      >
        <div>
          <span>API Audit</span>

          <h4>
            OpenAI Request Details
          </h4>
        </div>

        <span
          class="
            ai-snapshot-usage-status
            is-${esc(status)}
          "
        >
          ${esc(status)}
        </span>
      </div>

      <div
        class="ai-snapshot-usage-grid"
      >
        <article>
          <span>Requested By</span>

          <strong>
            ${esc(
              actor.name ||
              "Unknown (legacy)"
            )}
          </strong>

          ${
            actorRole
              ? `
                <small>
                  ${esc(actorRole)}
                </small>
              `
              : ""
          }
        </article>

        <article>
          <span>Feature</span>

          <strong>
            ${esc(
              formatAiUsageFeature(
                usage.featureKey,
                usage.featureLabel
              )
            )}
          </strong>
        </article>

        <article>
          <span>Model</span>

          <strong>
            ${esc(
              usage.model ||
              "Unknown model"
            )}
          </strong>
        </article>

        <article>
          <span>Requested At</span>

          <strong>
            ${esc(
              formatAiUsageDateTime(
                usage.createdAt
              )
            )}
          </strong>
        </article>

        <article>
          <span>Input Tokens</span>

          <strong>
            ${formatCount(
              usage.inputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Cached Input</span>

          <strong>
            ${formatCount(
              usage.cachedInputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Output Tokens</span>

          <strong>
            ${formatCount(
              usage.outputTokens
            )}
          </strong>
        </article>

        <article>
          <span>Total Tokens</span>

          <strong>
            ${formatCount(
              usage.totalTokens
            )}
          </strong>
        </article>

        <article>
          <span>Estimated Cost</span>

          <strong>
            ${esc(
              formatAiUsageCost(
                usage.estimatedCostUsd
              )
            )}
          </strong>
        </article>

        <article>
          <span>Duration</span>

          <strong>
            ${esc(
              formatAiUsageDuration(
                usage.durationMs
              )
            )}
          </strong>
        </article>

        <article class="is-wide">
          <span>OpenAI Request ID</span>

          ${
            requestId
              ? `
                <code>
                  ${esc(requestId)}
                </code>
              `
              : `
                <strong>
                  Request ID unavailable
                </strong>
              `
          }
        </article>

        ${
          errorCode
            ? `
              <article
                class="is-wide is-error"
              >
                <span>Error Code</span>

                <code>
                  ${esc(errorCode)}
                </code>
              </article>
            `
            : ""
        }
      </div>
    </section>
  `;
}

function renderInsightSnapshotViewer(
  snapshot = {}
) {
  const generatedBy =
    snapshot.generatedBy ||
    {};

  const generatedTime =
    formatTime(
      snapshot.generatedAt
    );

  const savedTime =
    formatTime(
      snapshot.savedAt
    );

  return `
    <div class="ai-snapshot-viewer">
      <div
        class="ai-snapshot-readonly-banner"
      >
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          lock
        </span>

        <div>
          <strong>
            Saved historical analysis —
            read only
          </strong>

          <p>
            Opening this record does not
            call OpenAI or change current
            business records.
          </p>
        </div>
      </div>

      <div
        class="management-detail-grid ai-snapshot-viewer-meta"
      >
        <div>
          <small>Analysis Period</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.periodStart
              )
            )}
            –
            ${esc(
              formatDate(
                snapshot.periodEnd
              )
            )}
          </strong>
        </div>

        <div>
          <small>Generated By</small>

          <strong>
            ${esc(
              generatedBy.name ||
              "Former or unknown user"
            )}
          </strong>
        </div>

        <div>
          <small>AI Generated</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.generatedAt
              )
            )}
            ${
              generatedTime
                ? esc(generatedTime)
                : ""
            }
          </strong>
        </div>

        <div>
          <small>Snapshot Saved</small>

          <strong>
            ${esc(
              formatDate(
                snapshot.savedAt
              )
            )}
            ${
              savedTime
                ? esc(savedTime)
                : ""
            }
          </strong>
        </div>

        <div>
          <small>Model</small>

          <strong>
            ${esc(
              snapshot.model ||
              "Model unavailable"
            )}
          </strong>
        </div>

        <div>
          <small>
            Generation Mode
          </small>

          <strong>
            ${esc(
              formatInsightSnapshotMode(
                snapshot
                  .generationMode
              )
            )}
          </strong>
        </div>
      </div>

      ${renderInsightSnapshotUsage(
        snapshot
      )}

      ${renderInsightSnapshotHealth(
        snapshot
      )}

      ${renderInsightSnapshotForecast(
        snapshot
      )}

      <div
        class="ai-snapshot-viewer-grid"
      >
        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                OpenAI Explanation
              </span>

              <h4>AI Summary</h4>
            </div>
          </div>

          <p>
            ${esc(
              snapshot.aiSummary ||
              "No saved AI summary."
            )}
          </p>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Grounded Results
              </span>

              <h4>
                Generated Findings
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-text-list"
          >
            ${renderInsightSnapshotItems(
              snapshot.aiInsights,
              "No saved findings."
            )}
          </div>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Manual Actions
              </span>

              <h4>
                Smart Recommendations
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-text-list"
          >
            ${renderInsightSnapshotItems(
              snapshot
                .aiRecommendations,
              "No saved recommendations."
            )}
          </div>
        </section>

        <section
          class="ai-snapshot-viewer-section"
        >
          <div
            class="ai-snapshot-section-head"
          >
            <div>
              <span>
                Grounded Risk Analysis
              </span>

              <h4>
                AI Risk Signals
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-risk-list"
          >
            ${renderInsightSnapshotRisks(
              asArray(snapshot.aiRisks).length
                ? snapshot.aiRisks
                : snapshot.risks
            )}
          </div>
        </section>
      </div>

      <section
        class="ai-snapshot-viewer-section"
      >
        <div
          class="ai-snapshot-section-head"
        >
          <div>
            <span>
              Audit Trail
            </span>

            <h4>
              Supporting Evidence
            </h4>
          </div>
        </div>

        <div
          class="ai-snapshot-evidence-groups"
        >
          ${renderInsightEvidenceGroups(
            snapshot.evidence
          )}
        </div>
      </section>
    </div>
  `;
}

async function openInsightSnapshot(
  snapshotId
) {
  const id =
    Number(snapshotId);

  if (
    !Number.isInteger(id) ||
    id <= 0
  ) {
    showToast(
      "A valid saved analysis is required.",
      "error"
    );

    return;
  }

  openManagementModal(
    `Saved Analysis #${id}`,

    "Loading saved historical analysis.",

    `
      <div
        class="ai-snapshot-viewer-loading"
      >
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          progress_activity
        </span>

        <p>
          Loading the saved analysis and
          supporting evidence.
        </p>
      </div>
    `
  );

  document
    .getElementById(
      "managementModal"
    )
    ?.classList.add(
      "ai-snapshot-viewer-modal"
    );

  try {
    const snapshot =
      await fetchJson(
        API.insightSnapshot(id)
      );

    setText(
      "managementModalTitle",
      `Saved Analysis #${snapshot.id}`
    );

    setText(
      "managementModalSubtitle",
      "Saved historical analysis — read only"
    );

    const body =
      document.getElementById(
        "managementModalBody"
      );

    if (body) {
      body.innerHTML =
        renderInsightSnapshotViewer(
          snapshot
        );
    }
  } catch (error) {
    const body =
      document.getElementById(
        "managementModalBody"
      );

    if (body) {
      body.innerHTML = `
        <div
          class="ai-snapshot-empty is-error"
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            error
          </span>

          <div>
            <strong>
              Unable to open this saved
              analysis
            </strong>

            <p>
              ${esc(
                error?.message ||
                "Please try again."
              )}
            </p>
          </div>
        </div>
      `;
    }
  }
}

async function loadInsights() {
  const data = await fetchFirstAvailable([API.insights], null);
  appState.data.insights = data || null;
  renderInsights();
  return appState.data.insights;
}

async function generateBusinessInsights() {
  const button =
    document.getElementById(
      "refreshAiInsightsBtn"
    );

  const buttonText =
    document.getElementById(
      "refreshAiInsightsText"
    );

  if (button?.disabled) {
    return;
  }

  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }

  if (buttonText) {
    buttonText.textContent =
      "Generating analysis...";
  }

  try {
    const data = await fetchJson(
      API.insightsGenerate,
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json"
        },

        body: JSON.stringify({})
      }
    );

    appState.data.insights =
      data || null;

    renderInsights();

    await Promise.all([
      loadInsightSnapshots({
        silent: true
      }),

      loadAiUsage({
        days:
          appState.aiUsageDays,

        silent: true
      })
    ]);

    showToast(
      data?.ai?.cached
        ? "The existing AI analysis was reused because the business data has not changed."
        : "AI Business Insights generated successfully.",
      "success"
    );
  } catch (error) {
    if (appState.data.insights) {
      appState.data.insights = {
        ...appState.data.insights,
        aiSummary: "",
        aiInsights: [],
        aiRisks: [],
        aiRecommendations: [],
        ai: {
          ...(appState.data.insights.ai || {}),
          mode: "metrics_fallback",
          analysis_available: false,
          cached: false,
          availabilityMessage:
            "Verified metrics and forecasts are available. AI interpretation is temporarily unavailable."
        }
      };
      renderInsights();
    }

    showToast(
      error?.message ||
      "Unable to generate AI Business Insights right now.",
      "error"
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }

    if (buttonText) {
      buttonText.textContent =
        appState.data.insights?.ai?.mode === "llm_generated"
          ? "Refresh AI Analysis"
          : "Generate AI Analysis";
    }
  }
}

function setupBusinessInsightsActions() {
  if (!insightSnapshotResizeListenerBound) {
    window.addEventListener(
      "resize",
      handleInsightSnapshotResize
    );
    insightSnapshotResizeListenerBound = true;
  }

  document
    .getElementById(
      "refreshAiInsightsBtn"
    )

    ?.addEventListener(
      "click",
      generateBusinessInsights
    );
  document
  .getElementById(
    "aiUsagePeriod"
  )
  ?.addEventListener(
    "change",
    event => {
      loadAiUsage({
        days:
          Number(
            event.target.value
          )
      });
    }
  );

  document
    .getElementById(
      "aiSnapshotList"
    )
    ?.addEventListener(
      "click",
      event => {
        const button =
          event.target.closest(
            "[data-view-ai-snapshot]"
          );

        if (!button) {
          return;
        }

        openInsightSnapshot(
          button.dataset
            .viewAiSnapshot
        );
      }
    );
}

function renderAiPackagePerformance(
  packages = []
) {
  const box =
    document.getElementById(
      "aiPackagePerformanceList"
    );

  if (!box) {
    return;
  }

  const rows = asArray(packages)
    .filter(
      item =>
        item &&
        typeof item === "object"
    )
    .slice(0, 5);

  if (!rows.length) {
    box.innerHTML = `
      <div class="ai-performance-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          inventory_2
        </span>

        <div>
          <strong>
            No package-performance data
          </strong>

          <p>
            No eligible package bookings
            are available for this ranking.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML = rows
    .map((item, index) => {
      const bookingCount =
        Number(
          firstValue(
            item,
            [
              "booking_count",
              "total_orders"
            ],
            0
          )
        );

      const revenue =
        Number(
          firstValue(
            item,
            [
              "attributed_revenue",
              "total_sales"
            ],
            0
          )
        );

      const averageRevenue =
        Number(
          firstValue(
            item,
            [
              "average_revenue_per_booking"
            ],
            bookingCount > 0
              ? revenue / bookingCount
              : 0
          )
        );

      return `
        <article
          class="ai-performance-item"
        >
          <span
            class="ai-performance-rank"
          >
            ${index + 1}
          </span>

          <div
            class="ai-performance-copy"
          >
            <strong>
              ${esc(
                firstValue(
                  item,
                  [
                    "package_name",
                    "name"
                  ],
                  "Unnamed Package"
                )
              )}
            </strong>

            <span>
              Ranked by eligible booking count
            </span>
          </div>

          <div
            class="ai-performance-metrics"
          >
            <div>
              <span>Bookings</span>

              <strong>
                ${formatCount(
                  bookingCount
                )}
              </strong>
            </div>

            <div>
              <span>
                Collected Revenue
              </span>

              <strong>
                ${formatPeso(revenue)}
              </strong>
            </div>

            <div>
              <span>
                Average / Booking
              </span>

              <strong>
                ${formatPeso(
                  averageRevenue
                )}
              </strong>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderAiShopProductPerformance(
  products = []
) {
  const box =
    document.getElementById(
      "aiShopProductPerformanceList"
    );

  if (!box) {
    return;
  }

  const rows = asArray(products)
    .filter(
      item =>
        item &&
        typeof item === "object" &&
        normalize(
          firstValue(
            item,
            ["type"],
            "sales_item"
          )
        ) !== "package"
    )
    .slice(0, 5);

  if (!rows.length) {
    box.innerHTML = `
      <div class="ai-performance-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          storefront
        </span>

        <div>
          <strong>
            No shop-product sales data
          </strong>

          <p>
            No paid product orders are
            available for this ranking.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML = rows
    .map((item, index) => {
      const unitsSold =
        Number(
          firstValue(
            item,
            [
              "units_sold",
              "total_orders"
            ],
            0
          )
        );

      const orderCount =
        Number(
          firstValue(
            item,
            ["order_count"],
            0
          )
        );

      const revenue =
        Number(
          firstValue(
            item,
            [
              "sales_revenue",
              "total_sales"
            ],
            0
          )
        );

      return `
        <article
          class="ai-performance-item"
        >
          <span
            class="ai-performance-rank"
          >
            ${index + 1}
          </span>

          <div
            class="ai-performance-copy"
          >
            <strong>
              ${esc(
                firstValue(
                  item,
                  [
                    "item_name",
                    "name"
                  ],
                  "Unnamed Product"
                )
              )}
            </strong>

            <span>
              Ranked by paid units sold
            </span>
          </div>

          <div
            class="ai-performance-metrics"
          >
            <div>
              <span>Units Sold</span>

              <strong>
                ${formatCount(
                  unitsSold
                )}
              </strong>
            </div>

            <div>
              <span>Paid Orders</span>

              <strong>
                ${formatCount(
                  orderCount
                )}
              </strong>
            </div>

            <div>
              <span>Sales Revenue</span>

              <strong>
                ${formatPeso(revenue)}
              </strong>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function normalizeBusinessHealthStatusKey(
  value,
  score
) {
  const normalized =
    normalize(value)
      .replaceAll(" ", "_")
      .replaceAll("-", "_");

  if (
    [
      "excellent",
      "good",
      "needs_attention",
      "at_risk",
      "critical"
    ].includes(normalized)
  ) {
    return normalized;
  }

  const safeScore = Math.max(
    0,
    Math.min(
      100,
      Number(score || 0)
    )
  );

  if (safeScore >= 90) return "excellent";
  if (safeScore >= 75) return "good";
  if (safeScore >= 60) return "needs_attention";
  if (safeScore >= 40) return "at_risk";

  return "critical";
}

function businessHealthStatusLabel(key) {
  const labels = {
    excellent: "Excellent",
    good: "Good",
    needs_attention: "Needs attention",
    at_risk: "At risk",
    critical: "Critical"
  };

  return (
    labels[key] ||
    "Needs attention"
  );
}

function businessHealthComponentStatusLabel(value) {
  const labels = {
    strong: "Strong",
    stable: "Healthy",
    watch: "Needs attention",
    risk: "Needs attention"
  };

  return labels[normalize(value)] || "Needs attention";
}

function formatBusinessHealthPoints(
  value
) {
  const numeric =
    Number(value || 0);

  return Number.isInteger(numeric)
    ? formatCount(numeric)
    : numeric.toLocaleString(
        "en-PH",
        {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2
        }
      );
}

function renderBusinessHealth(
  data = {}
) {
  const card =
    document.getElementById(
      "aiBusinessHealthCard"
    );

  if (!card) {
    return;
  }

  const summary =
    data.summary &&
    typeof data.summary === "object"
      ? data.summary
      : {};

  const health =
    data.businessHealth &&
    typeof data.businessHealth === "object"
      ? data.businessHealth
      : {};

  const score = Math.max(
    0,
    Math.min(
      100,

      Math.round(
        Number(
          firstValue(
            health,
            ["score"],

            firstValue(
              summary,
              ["businessHealthScore"],
              0
            )
          ) || 0
        )
      )
    )
  );

  const statusKey =
    normalizeBusinessHealthStatusKey(
      firstValue(
        health,
        ["statusKey", "status_key"],

        firstValue(
          summary,
          ["businessHealthStatus"],
          ""
        )
      ),

      score
    );

  const statusLabel =
    String(
      firstValue(
        health,
        ["status"],

        businessHealthStatusLabel(
          statusKey
        )
      )
    ).trim();

  const summaryText =
    String(
      firstValue(
        health,
        ["summary"],

        "The detailed health breakdown is not available yet."
      )
    ).trim();

  const methodologyVersion =
    String(
      firstValue(
        health,
        [
          "methodologyVersion",
          "methodology_version"
        ],

        firstValue(
          data.settingsUsed || {},
          ["methodologyVersion"],
          "1.0"
        )
      )
    ).trim();

  const ring =
    document.getElementById(
      "aiBusinessHealthRing"
    );

  if (ring) {
    ring.style.setProperty(
      "--health-angle",
      `${score * 3.6}deg`
    );

    ring.setAttribute(
      "aria-label",

      `Business health score is ${score} out of 100, ${statusLabel}.`
    );
  }

  card.classList.remove(
    "is-loading",
    "is-excellent",
    "is-good",
    "is-needs-attention",
    "is-at-risk",
    "is-critical"
  );

  card.classList.add(
    `is-${statusKey.replaceAll(
      "_",
      "-"
    )}`
  );

  setText(
    "aiBusinessHealthScore",
    formatCount(score)
  );

  setText(
    "aiBusinessHealthStatus",
    statusLabel
  );

  setText(
    "aiBusinessHealthSummary",
    summaryText
  );

  setText(
    "aiBusinessHealthMethodology",
    `Methodology v${methodologyVersion}`
  );

  const componentBox =
    document.getElementById(
      "aiBusinessHealthComponents"
    );

  if (!componentBox) {
    return;
  }

  const components =
    asArray(health.components)
      .filter(
        component =>
          component &&
          typeof component === "object"
      );

  const methodologyWeights =
    document.getElementById(
      "aiBusinessHealthMethodologyWeights"
    );

  if (methodologyWeights) {
    methodologyWeights.innerHTML = components.length
      ? components
          .map(component => `
            <div>
              <dt>${esc(component.label || "Health component")}</dt>
              <dd>${esc(formatBusinessHealthPoints(component.maximum))} points</dd>
            </div>
          `)
          .join("")
      : `
          <div>
            <dt>Components</dt>
            <dd>Point weights unavailable</dd>
          </div>
        `;
  }

  const strongAreasBox =
    document.getElementById(
      "aiBusinessHealthStrongAreas"
    );

  if (strongAreasBox) {
    const strongAreas = components.filter(component => {
      const componentScore = Number(component.score || 0);
      const maximum = Number(component.maximum || 0);
      const deductions = asArray(component.deductions);
      return maximum > 0 && componentScore >= maximum && !deductions.length;
    });

    strongAreasBox.innerHTML = strongAreas.length
      ? `
          <strong>Strong areas</strong>
          <ul>
            ${strongAreas
              .map(component => `<li>${esc(component.label || "Health component")}</li>`)
              .join("")}
          </ul>
        `
      : "";
    strongAreasBox.classList.toggle("is-empty", !strongAreas.length);
  }

  if (!components.length) {
    componentBox.innerHTML = `
      <div class="ai-health-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          monitoring
        </span>

        <div>
          <strong>
            Breakdown is not available
          </strong>

          <p>
            The summary score is available,
            but component details were not
            returned.
          </p>
        </div>
      </div>
    `;

    return;
  }

  componentBox.innerHTML =
    components
      .map(component => {
        const componentScore =
          Math.max(
            0,
            Number(
              component.score || 0
            )
          );

        const maximum =
          Math.max(
            0,
            Number(
              component.maximum || 0
            )
          );

        const componentStatus =
          normalize(
            component.status ||
            "watch"
          );

        const deductions =
          asArray(
            component.deductions
          ).filter(
            deduction =>
              deduction &&
              typeof deduction ===
                "object"
          );

        const deductionsHtml =
          deductions.length
            ? `
              <p class="ai-health-factor-summary">
                ${esc(formatCount(deductions.length))} score ${deductions.length === 1 ? "factor" : "factors"} reduced this component score.
              </p>
              <details class="ai-health-deduction-details">
                <summary>
                  <span>${esc(formatCount(deductions.length))} score ${deductions.length === 1 ? "factor" : "factors"}</span>
                  <span class="ai-health-details-action">View details</span>
                </summary>
                <ul class="ai-health-deductions">
                  ${deductions
                    .map(
                      deduction => `
                        <li>
                          <p>${esc(deduction.message || "Verified deduction")}</p>
                          <small>
                            Impact on score:
                            <strong>−${esc(formatBusinessHealthPoints(deduction.points))} points</strong>
                          </small>
                        </li>
                      `
                    )
                    .join("")}
                </ul>
              </details>
            `
            : `
              <p
                class="ai-health-no-deduction"
              >
                <span class="material-symbols-rounded" aria-hidden="true">check_circle</span>
                No issues detected in this component.
              </p>
            `;

        const componentStatusLabel =
          businessHealthComponentStatusLabel(componentStatus);

        return `
          <article
            class="ai-health-component is-${esc(
              componentStatus
            )}"
          >
            <div
              class="ai-health-component-head"
            >
              <div>
                <strong>
                  ${esc(
                    component.label ||
                    "Health Component"
                  )}
                </strong>

                <span>
                  ${esc(componentStatusLabel)}
                </span>
              </div>

              <strong
                class="ai-health-component-score"
              >
                ${esc(
                  formatBusinessHealthPoints(
                    componentScore
                  )
                )}

                <small>
                  /${esc(
                    formatBusinessHealthPoints(
                      maximum
                    )
                  )}
                </small>
              </strong>
            </div>

            <progress
              class="ai-health-progress"
              max="${esc(maximum)}"
              value="${esc(componentScore)}"
              aria-label="${esc(component.label || "Health component")} score: ${esc(formatBusinessHealthPoints(componentScore))} out of ${esc(formatBusinessHealthPoints(maximum))}, ${esc(componentStatusLabel)}"
            >
              ${esc(formatBusinessHealthPoints(componentScore))} out of ${esc(formatBusinessHealthPoints(maximum))}
            </progress>

            ${deductionsHtml}
          </article>
        `;
      })
      .join("");
}

function normalizeForecastConfidence(
  value
) {
  const normalized =
    normalize(value)
      .replaceAll(" ", "_")
      .replaceAll("-", "_");

  if (
    [
      "good",
      "high",
      "higher",
      "strong"
    ].includes(normalized)
  ) {
    return "good";
  }

  if (
    [
      "moderate",
      "fair"
    ].includes(normalized)
  ) {
    return "moderate";
  }

  if (
    [
      "insufficient",
      "unavailable",
      "none"
    ].includes(normalized)
  ) {
    return "insufficient";
  }

  return "limited";
}

function renderForecastQualityItem({
  targetId,
  title,
  forecast,
  maeFormatter
}) {
  const box =
    document.getElementById(
      targetId
    );

  if (!box) {
    return;
  }

  const safeForecast =
    forecast &&
    typeof forecast === "object"
      ? forecast
      : {};

  const quality =
    safeForecast.validation &&
    typeof safeForecast.validation ===
      "object"
      ? safeForecast.validation
      : safeForecast.modelQuality &&
          typeof safeForecast.modelQuality === "object"
        ? safeForecast.modelQuality
        : {};

  const confidence =
    normalizeForecastConfidence(
      safeForecast.reliability?.label ||
      safeForecast.confidence
    );

  const confidenceLabel =
    String(
      safeForecast.reliability?.label ||
      safeForecast.confidenceLabel ||
      "Limited forecast information"
    ).trim();

  const reliabilityLabel =
    confidenceLabel.replace(/\s+reliability$/i, "") ||
    "Lower";

  const historyMonths =
    Number(
      safeForecast
        .historyMonthsUsed ||
      safeForecast
        .historicalMonthsUsed ||
      0
    );

  const fitScore =
    quality.fitScore === null ||
    quality.fitScore === undefined
      ? null
      : Number(
          quality.fitScore
        );

  const meanAbsoluteError =
    (quality.mae ?? quality.meanAbsoluteError) ===
      null ||
    (quality.mae ?? quality.meanAbsoluteError) ===
      undefined
      ? null
      : Number(
          quality.mae ?? quality.meanAbsoluteError
        );

  const model =
    String(
      safeForecast.model ||
      safeForecast.method ||
      "Forecast model unavailable"
    ).trim();

  const horizonMonths =
    Number(
      safeForecast.forecastHorizonMonths ||
      safeForecast.points?.length ||
      0
    );

  const uncertaintyBehavior =
    String(
      safeForecast.reliability?.uncertaintyBehavior ||
      "The estimated range widens farther into the future."
    ).trim();

  const note =
    String(
      safeForecast.reliability?.explanation ||
      safeForecast.note ||
      "Forecasts are estimates based on completed historical data."
    ).trim();

  box.className =
    `ai-forecast-quality-item ` +
    `is-${confidence}`;

  if (
    safeForecast.status === "unavailable" ||
    !asArray(safeForecast.points).length
  ) {
    box.innerHTML = `
      <div class="ai-forecast-quality-head">
        <div>
          <span>${esc(title)}</span>
          <strong>Forecast unavailable</strong>
        </div>
        <span class="ai-forecast-confidence">Lower reliability</span>
      </div>
      <div class="ai-compact-state">
        <span class="material-symbols-rounded" aria-hidden="true">data_alert</span>
        <p>Not enough historical data for a reliable forecast.</p>
      </div>
    `;
    return;
  }

  box.innerHTML = `
    <div
      class="ai-forecast-quality-head"
    >
      <div>
        <span>
          ${esc(title)}
        </span>

        <strong>
          ${esc(title)}
        </strong>
      </div>

      <span
        class="ai-forecast-confidence"
      >
        ${esc(reliabilityLabel)}
      </span>
    </div>

    <div
      class="ai-forecast-quality-metrics"
    >
      <div>
        <span>History available</span>

        <strong>
          ${
            historyMonths > 0
              ? `${formatCount(
                  historyMonths
                )} months`
              : "Unavailable"
          }
        </strong>
      </div>

      <div>
        <span>Typical historical error</span>

        <strong>
          ${
            Number.isFinite(meanAbsoluteError)
              ? `±${esc(maeFormatter(meanAbsoluteError))}`
              : "Unavailable"
          }
        </strong>
      </div>

      <div>
        <span>
          Forecast horizon
        </span>

        <strong>
          ${
            horizonMonths > 0
              ? `${formatCount(horizonMonths)} months`
              : "Unavailable"
          }
        </strong>
      </div>
    </div>

    <p>
      <strong>Uncertainty:</strong>
      ${esc(uncertaintyBehavior)}
    </p>

    <details class="ai-methodology-details">
      <summary>Methodology</summary>
      <p>${esc(model)}</p>
      <small>
        ${Number.isFinite(fitScore) ? `Historical fit score: ${fitScore.toFixed(0)}/100. ` : ""}
        ${esc(note)} This score is not a probability of forecast correctness.
      </small>
    </details>
  `;
}

function renderForecastQuality(
  data = {}
) {
  const salesForecast =
    data.revenueForecast ||
    data.salesForecast ||
    {};

  const bookingForecast =
    data.bookingDemandForecast ||
    data.packageDemandForecast ||
    data.bookingForecast ||
    {};

  renderForecastQualityItem({
    targetId:
      "aiRevenueForecastQuality",

    title:
      "Revenue Forecast",

    forecast:
      salesForecast,

    maeFormatter:
      value =>
        formatPeso(value)
  });

  renderForecastQualityItem({
    targetId:
      "aiBookingForecastQuality",

    title:
      "Booking Forecast",

    forecast:
      bookingForecast,

    maeFormatter:
      value =>
        `${formatCount(
          Math.round(value)
        )} bookings`
  });
}

function getAiAnalysisState(data = {}) {
  const ai = data.ai || {};

  if (
    ai.analysis_available === true ||
    ai.mode === "llm_generated"
  ) {
    return { available: true, message: "" };
  }

  if (ai.mode === "metrics_fallback") {
    return {
      available: false,
      message:
        "Verified metrics and forecasts are available. AI interpretation is temporarily unavailable."
    };
  }

  if (ai.mode === "disabled") {
    return {
      available: false,
      message:
        "AI interpretation is disabled. Verified metrics and forecasts remain available."
    };
  }

  return {
    available: false,
    message:
      "Generate an AI analysis to add grounded interpretation to the verified metrics and forecasts."
  };
}

function renderAiSectionState(target, message, icon = "auto_awesome") {
  if (!target) return;
  target.innerHTML = `
    <div class="ai-analysis-empty">
      <span class="material-symbols-rounded" aria-hidden="true">${esc(icon)}</span>
      <p>${esc(message)}</p>
    </div>
  `;
}

function evidenceSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function getForecastPointByKey(forecast, monthKey) {
  return asArray(forecast?.points).find(
    point =>
      String(point.monthKey || point.month_key || "") ===
      String(monthKey || "")
  );
}

function getAiEvidenceChipLabels(evidenceKeys, data = {}, limit = 3) {
  const labels = [];
  const summary = data.summary || {};
  const bookingForecast =
    data.bookingDemandForecast || data.packageDemandForecast || {};
  const revenueForecast =
    data.revenueForecast || data.salesForecast || {};
  const add = label => {
    const text = String(label || "").trim();
    if (text && !labels.includes(text) && labels.length < limit) labels.push(text);
  };

  asArray(evidenceKeys).forEach(rawKey => {
    if (labels.length >= limit) return;
    const key = String(rawKey || "");

    if (key === "forecast.bookings.diagnostics") {
      const history = bookingForecast.historyMonthsUsed ?? bookingForecast.historicalMonthsUsed;
      const mae = bookingForecast.validation?.mae ?? bookingForecast.modelQuality?.meanAbsoluteError;
      if (Number(history) > 0) add(`${formatCount(history)} months history`);
      if (Number.isFinite(Number(mae))) add(`Historical error: ±${formatCount(Math.round(Number(mae)))}`);
      return;
    }

    if (key === "forecast.revenue.diagnostics") {
      const history = revenueForecast.historyMonthsUsed ?? revenueForecast.historicalMonthsUsed;
      const mae = revenueForecast.validation?.mae ?? revenueForecast.modelQuality?.meanAbsoluteError;
      if (Number(history) > 0) add(`${formatCount(history)} months history`);
      if (Number.isFinite(Number(mae))) add(`Historical error: ±${formatPeso(mae)}`);
      return;
    }

    const forecastMatch = key.match(/^forecast\.(bookings|revenue)\.(\d{4}-\d{2})$/);
    if (forecastMatch) {
      const forecast = forecastMatch[1] === "bookings" ? bookingForecast : revenueForecast;
      const point = getForecastPointByKey(forecast, forecastMatch[2]);
      if (point) {
        const value = forecastMatch[1] === "bookings"
          ? `${formatCount(point.expected)} bookings`
          : formatPeso(point.expected);
        add(`${point.monthLabel || point.month_label || forecastMatch[2]}: ${value}`);
      }
      return;
    }

    if (key.startsWith("summary.")) {
      const field = key.slice("summary.".length);
      const value = summary[field];
      const summaryLabels = {
        totalBookings: "Total bookings",
        completedBookings: "Completed bookings",
        cancelledBookings: "Cancelled bookings",
        repeatCustomers: "Repeat customers",
        delayedPayments: "Delayed payments",
        averageLeadTimeDays: "Average lead time",
        cancellationRate: "Cancellation rate"
      };
      if (value !== undefined && summaryLabels[field]) {
        const suffix = field === "averageLeadTimeDays"
          ? " days"
          : field === "cancellationRate"
            ? "%"
            : "";
        add(`${summaryLabels[field]}: ${formatCount(value)}${suffix}`);
      }
      return;
    }

    if (key === "business-health.verified") {
      add(`Business health: ${formatCount(data.businessHealth?.score ?? summary.businessHealthScore ?? 0)}/100`);
      return;
    }

    if (key === "outlook.next-month") {
      const outlook = data.nextMonthOutlook;
      if (outlook?.monthLabel) add(`Outlook: ${outlook.monthLabel}`);
      return;
    }

    if (key === "booking-patterns.peak-months") {
      const peak = asArray(data.peakBookingMonths)[0];
      if (peak) {
        add(`${peak.month_label || peak.month || "Peak month"}: ${formatCount(peak.total_bookings || peak.booking_count || 0)} bookings`);
      }
      return;
    }

    if (key === "current-month.partial") {
      const current = data.currentMonthToDate;
      if (current?.month_label) add(`${current.month_label}: month-to-date`);
      return;
    }

    const reviewSignalMatch = key.match(/^verified-review-signal\.(\d+)$/);
    if (reviewSignalMatch) {
      const signal = asArray(data.risks)[Number(reviewSignalMatch[1]) - 1];
      if (signal) add(signal.title || "Verified review signal");
      return;
    }

    if (key === "payment-signal.delayedpayments") {
      add(`Delayed payments: ${formatCount(summary.delayedPayments || 0)}`);
      return;
    }

    if (key === "customer-signal.repeatcustomers") {
      add(`Repeat customers: ${formatCount(summary.repeatCustomers || 0)}`);
      return;
    }

    if (key === "customer-signal.averageleadtimedays") {
      add(`Average lead time: ${formatCount(summary.averageLeadTimeDays || 0)} days`);
      return;
    }

    if (key.startsWith("inventory-risk.")) {
      const wanted = key.slice("inventory-risk.".length);
      const item = asArray(data.lowStockItems).find(row =>
        evidenceSlug(row?.id) === wanted
      );
      if (item) add(`${item.item_name || "Inventory item"}: ${formatCount(item.quantity)} available`);
      return;
    }

    const collectionSpecs = [
      ["package.", data.topPackages, "package_id", "package_name", "booking_count", "bookings"],
      ["product.", data.topShopProducts, "inventory_id", "item_name", "units_sold", "units"],
      ["service-historical.", data.serviceDemand, "service_name", "service_name", "booking_count", "bookings"],
      ["service-category-historical.", data.serviceCategoryDemand, "category", "category", "booking_occurrences", "service bookings"],
      ["event-type-historical.", data.eventTypeTrends, "event_type", "event_type", "total_bookings", "bookings"],
      ["weekday-historical.", data.preferredEventDays, "weekday_name", "weekday_name", "total_bookings", "bookings"]
    ];

    for (const [prefix, rows, idField, labelField, valueField, unit] of collectionSpecs) {
      if (!key.startsWith(prefix)) continue;
      const wanted = key.slice(prefix.length);
      const item = asArray(rows).find(row => evidenceSlug(row?.[idField]) === wanted);
      if (item) add(`${item[labelField]}: ${formatCount(item[valueField])} ${unit}`);
      return;
    }

    const trendMatch = key.match(/^(monthly-revenue|booking-trend)\.(\d{4}-\d{2})$/);
    if (trendMatch) {
      const rows = trendMatch[1] === "monthly-revenue" ? data.monthlyRevenue : data.bookingTrends;
      const row = asArray(rows).find(item => item.month_key === trendMatch[2]);
      if (row) {
        add(
          trendMatch[1] === "monthly-revenue"
            ? `${row.month_label}: ${formatPeso(row.revenue)}`
            : `${row.month_label}: ${formatCount(row.total_bookings)} bookings`
        );
      }
    }
  });

  return labels.slice(0, limit);
}

function renderEvidenceChips(keys, data) {
  const labels = getAiEvidenceChipLabels(keys, data);
  return labels.length
    ? `<div class="ai-evidence-chips" aria-label="Supporting evidence">${labels
        .map(label => `<span>${esc(label)}</span>`)
        .join("")}</div>`
    : "";
}

function renderAiExecutiveSummary(data = {}) {
  const box = document.getElementById("aiSummaryList");
  if (!box) return;
  const state = getAiAnalysisState(data);
  const summary = String(data.aiSummary || "").trim();

  if (!state.available || !summary) {
    renderAiSectionState(box, state.message || "No executive summary was returned.");
    return;
  }

  box.innerHTML = `<p>${esc(summary)}</p>`;
}

function renderAiFindingCards(data = {}) {
  const box = document.getElementById("aiGeneratedInsightsList");
  if (!box) return;
  const state = getAiAnalysisState(data);
  const findings = asArray(data.aiInsights).filter(Boolean).slice(0, 5);

  if (!state.available || !findings.length) {
    renderAiSectionState(box, state.message || "No material AI findings were returned.");
    return;
  }

  box.innerHTML = findings.map(finding => {
    const confidence = normalize(finding.confidence || "lower");
    return `
      <article class="ai-finding-card">
        <div class="ai-analysis-card-head">
          <h4>${esc(finding.title || String(finding.type || "Finding").replaceAll("_", " "))}</h4>
          <span class="ai-confidence-chip is-${esc(confidence)}">${esc(confidence)} confidence</span>
        </div>
        <p>${esc(finding.message || "")}</p>
        ${renderEvidenceChips(finding.evidence_keys, data)}
      </article>
    `;
  }).join("");
}

const AI_REVIEW_PAGE_LABELS = Object.freeze({
  transactions: "Review Transactions",
  bookings: "Review Bookings & Rentals",
  inventory: "Review Rental Assets",
  services: "Review Services",
  packages: "Review Packages",
  "shop-items": "Review Shop Products"
});

function renderAiRecommendationCards(data = {}) {
  const box = document.getElementById("aiRecommendationsList");
  if (!box) return;
  const state = getAiAnalysisState(data);
  const recommendations = asArray(data.aiRecommendations).filter(Boolean).slice(0, 4);

  if (!state.available || !recommendations.length) {
    renderAiSectionState(box, state.message || "No grounded recommendations were returned.");
    return;
  }

  box.innerHTML = recommendations.map(recommendation => {
    const page = AI_REVIEW_PAGE_LABELS[recommendation.review_page]
      ? recommendation.review_page
      : "";
    const action = String(recommendation.action || recommendation.message || "").trim();
    return `
      <article class="ai-recommendation-card">
        <div class="ai-analysis-card-head">
          <h4>${esc(recommendation.title || "Manual review recommendation")}</h4>
          <span class="ai-priority-chip is-${esc(normalize(recommendation.priority || "medium"))}">${esc(recommendation.priority || "medium")} priority</span>
        </div>
        <dl class="ai-recommendation-details">
          <div><dt>Action</dt><dd>${esc(action)}</dd></div>
          <div><dt>Why</dt><dd>${esc(recommendation.reason || "Review the supporting evidence before deciding.")}</dd></div>
          <div><dt>Expected benefit</dt><dd>${esc(recommendation.expected_benefit || "Helps support an informed manual decision.")}</dd></div>
        </dl>
        ${renderEvidenceChips(recommendation.evidence_keys, data)}
        ${page ? `<button type="button" class="btn-secondary small ai-manual-review-btn" data-page-target="${esc(page)}">${esc(AI_REVIEW_PAGE_LABELS[page])} <span aria-hidden="true">→</span></button>` : ""}
      </article>
    `;
  }).join("");
}

function renderAiServiceDemand(data = {}) {
  const box = document.getElementById("aiServiceDemandList");
  if (!box) return;
  const rows = asArray(data.serviceDemand).filter(Boolean).slice(0, 5);

  if (!rows.length) {
    renderAiSectionState(box, "No recorded individual-service demand is available.", "history");
    return;
  }

  box.innerHTML = rows.map((service, index) => `
    <article class="ai-performance-item ai-service-demand-item">
      <span class="ai-performance-rank">${index + 1}</span>
      <div class="ai-performance-copy">
        <strong>${esc(service.service_name || "Unnamed Service")}</strong>
        <span>${esc(service.category || "Uncategorized")} · Historical</span>
      </div>
      <div class="ai-performance-metrics">
        <div><span>Bookings</span><strong>${formatCount(service.booking_count)}</strong></div>
        <div><span>Quantity</span><strong>${formatCount(service.total_quantity)}</strong></div>
        <div><span>Revenue</span><strong>${formatPeso(service.attributed_revenue)}</strong></div>
      </div>
    </article>
  `).join("");
}

function renderAiBookingPatterns(data = {}) {
  const box = document.getElementById("aiBookingPatternsList");
  if (!box) return;
  const summary = data.summary || {};
  const eventType = asArray(data.eventTypeTrends)[0];
  const weekday = asArray(data.preferredEventDays)[0];
  const rows = [
    eventType && {
      icon: "celebration",
      label: "Most recorded event type",
      value: `${eventType.event_type}: ${formatCount(eventType.total_bookings)} bookings`
    },
    weekday && {
      icon: "calendar_month",
      label: "Most preferred event day",
      value: `${weekday.weekday_name}: ${formatCount(weekday.total_bookings)} bookings`
    },
    {
      icon: "group",
      label: "Repeat customers",
      value: formatCount(summary.repeatCustomers || 0)
    },
    {
      icon: "schedule",
      label: "Average booking lead time",
      value: `${formatCount(summary.averageLeadTimeDays || 0)} days`
    }
  ].filter(Boolean);

  box.innerHTML = rows.map(row => `
    <div class="ai-pattern-item">
      <span class="material-symbols-rounded" aria-hidden="true">${esc(row.icon)}</span>
      <div><small>${esc(row.label)}</small><strong>${esc(row.value)}</strong></div>
    </div>
  `).join("");
}

function renderInsights() {
  const data =
    appState.data.insights || {};

  const summary =
    data.summary || {};

  const salesForecast =
    data.revenueForecast ||
    data.salesForecast ||
    {};

  const demandForecast =
    data.bookingDemandForecast ||
    data.packageDemandForecast ||
    data.bookingForecast ||
    {};

  const points = asArray(
    salesForecast.points ||
    data.forecastPoints ||
    []
  );

  const demandPoints = asArray(
    demandForecast.points || []
  );

  const risks = asArray(
    data.aiRisks
  );

  const outlook =
    data.nextMonthOutlook || {};

  const bookingOutlook =
    outlook.bookings || null;

  const revenueOutlook =
    outlook.revenue || null;

  setText(
    "aiBookingForecast",
    bookingOutlook
      ? `${formatCount(bookingOutlook.expected)} bookings`
      : demandPoints[0]
        ? `${formatCount(firstValue(demandPoints[0], ["expected", "forecast_bookings"], 0))} bookings`
        : "—"
  );

  setText(
    "aiBookingForecastMonth",
    outlook.monthLabel ||
      firstValue(demandPoints[0] || {}, ["monthLabel", "month_label"], "Next month")
  );

  setText(
    "aiBookingForecastRange",
    bookingOutlook
      ? `Estimated range: ${formatCount(bookingOutlook.lowerEstimate)}–${formatCount(bookingOutlook.upperEstimate)} bookings`
      : "Estimated range unavailable"
  );

  setText(
    "aiRevenueForecast",
    revenueOutlook
      ? formatPeso(revenueOutlook.expected)
      : points[0]
        ? formatPeso(firstValue(points[0], ["expected", "forecast_revenue"], 0))
        : "—"
  );

  setText(
    "aiRevenueForecastMonth",
    outlook.monthLabel ||
      firstValue(points[0] || {}, ["monthLabel", "month_label"], "Next month")
  );

  setText(
    "aiRevenueForecastRange",
    revenueOutlook
      ? `Estimated range: ${formatPeso(revenueOutlook.lowerEstimate)}–${formatPeso(revenueOutlook.upperEstimate)}`
      : "Estimated range unavailable"
  );

  setText(
    "aiMostBookedService",
    firstValue(
      asArray(data.serviceDemand)[0] || data.summary || {},
      ["service_name", "mostBookedService"],
      "—"
    )
  );

  const leadingService = asArray(data.serviceDemand)[0];
  setText(
    "aiMostBookedServiceDetail",
    leadingService
      ? `${formatCount(leadingService.booking_count)} recorded bookings`
      : "No recorded service demand yet."
  );

  setText(
    "aiRiskAlerts",
    formatCount(risks.length)
  );

  renderBusinessHealth(data);
  renderForecastQuality(data);

  renderForecastCharts(data);

  renderAiPackagePerformance(
    data.topPackages
  );

  renderAiShopProductPerformance(
    data.topShopProducts ||
    data.bestSellingItems
  );

  renderAiServiceDemand(data);
  renderAiBookingPatterns(data);

  renderAiExecutiveSummary(data);
  renderAiFindingCards(data);
  renderAiRiskCards(risks, data);
  renderAiRecommendationCards(data);

  const aiMeta =
    data.ai || {};

  const statusLabel =
    aiMeta.cached
      ? "Cached AI result"
      : aiMeta.mode === "llm_generated"
        ? "AI generated"
        : aiMeta.mode === "disabled"
          ? "AI disabled"
          : aiMeta.mode === "metrics_fallback"
            ? "Metrics only"
            : "Not generated";

  setText(
    "aiGenerationStatus",
    statusLabel
  );

  const generatedAt =
    aiMeta.generated_at;

  setText(
    "aiGeneratedAt",
    getAiAnalysisState(data).available && generatedAt
      ? `Last AI analysis: ${formatDate(
          generatedAt
        )} ${formatTime(generatedAt)}`
      : aiMeta.availabilityMessage ||
        "Verified business metrics and forecasts are available before generating an AI analysis."
  );

  const refreshText = document.getElementById("refreshAiInsightsText");
  if (refreshText) {
    refreshText.textContent =
      aiMeta.mode === "llm_generated"
        ? "Refresh AI Analysis"
        : "Generate AI Analysis";
  }
}

    function normalizeAiRiskSeverity(
      severity
    ) {
      const normalized =
        normalize(severity);

      return [
        "critical",
        "high",
        "medium",
        "low"
      ].includes(normalized)
        ? normalized
        : "medium";
    }

    function getAiRiskEvidenceRows(
      risk = {}
    ) {
      const evidence =
        risk.evidence &&
        typeof risk.evidence === "object"
          ? risk.evidence
          : {};

      const rows = [];

      const addRow = (
        label,
        value,
        formatter = null
      ) => {
        if (
          value === undefined ||
          value === null ||
          value === ""
        ) {
          return;
        }

        rows.push({
          label,
          value:
            typeof formatter ===
            "function"
              ? formatter(value)
              : String(value)
        });
      };

      addRow(
        "Booking",
        evidence.bookingCode
      );

      addRow(
        "Event Date",
        evidence.eventDate,
        value => formatDate(value)
      );

      addRow(
        "Booking Status",
        evidence.bookingStatus,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Payment Status",
        evidence.paymentStatus,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Outstanding Balance",
        evidence.outstandingBalance,
        value => formatPeso(value)
      );

      addRow(
        "Time Remaining",
        evidence.daysRemaining,
        value => {
          const days =
            Number(value || 0);

          if (days === 0) {
            return "Today";
          }

          if (days === 1) {
            return "1 day";
          }

          return `${formatCount(days)} days`;
        }
      );

      addRow(
        "Item",
        evidence.itemName
      );

      addRow(
        "Item Type",
        evidence.itemType,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Current Quantity",
        evidence.quantity,
        value => formatCount(value)
      );

      addRow(
        "Stock Level",
        evidence.stockLevel,
        value =>
          String(value)
            .replaceAll("_", " ")
      );

      addRow(
        "Low-stock Threshold",
        evidence.lowStockThreshold,
        value => formatCount(value)
      );

      addRow(
        "Critical Threshold",
        evidence.criticalStockThreshold,
        value => formatCount(value)
      );

      addRow(
        "Pending Bookings",
        evidence.pendingBookings,
        value => formatCount(value)
      );

      addRow(
        "Warning Threshold",
        evidence.warningThreshold,
        value => formatCount(value)
      );

      addRow(
        "Cancellation Rate",
        evidence.cancellationRatePercent,
        value =>
          `${Number(value || 0).toFixed(1)}%`
      );

            addRow(
        "Previous 3-Month Period",
        Array.isArray(
          evidence.previousPeriodMonths
        )
          ? evidence
              .previousPeriodMonths
              .join(", ")
          : ""
      );

      addRow(
        "Previous Average",
        evidence.previousAverage,
        value =>
          formatPeso(value)
      );

      addRow(
        "Latest 3-Month Period",
        Array.isArray(
          evidence.recentPeriodMonths
        )
          ? evidence
              .recentPeriodMonths
              .join(", ")
          : ""
      );

      addRow(
        "Latest Average",
        evidence.recentAverage,
        value =>
          formatPeso(value)
      );

      addRow(
        "Revenue Decline",
        evidence.declinePercent,
        value =>
          `${Number(
            value || 0
          ).toFixed(1)}%`
      );

      addRow(
        "Zero-Revenue Months",
        evidence
          .recentZeroRevenueMonths,
        value =>
          formatCount(value)
      );

      addRow(
        "Revenue Warning Threshold",
        evidence
          .warningThresholdPercent,
        value =>
          `${Number(
            value || 0
          ).toFixed(1)}%`
      );

      if (
        Number(risk.affectedCount || 0) >
        1
      ) {
        addRow(
          "Affected Records",
          risk.affectedCount,
          value => formatCount(value)
        );
      }

      return rows.slice(0, 8);
    }

    function renderAiRiskCards(
      risks = [],
      data = {}
    ) {
      const box =
        document.getElementById(
          "aiRisksList"
        );

      if (!box) {
        return;
      }

      const safeRisks =
        Array.isArray(risks)
          ? risks.filter(
              risk =>
                risk &&
                typeof risk === "object"
            ).slice(0, 5)
          : [];

      box.classList.remove(
        "stack-list"
      );

      box.classList.add(
        "ai-risk-list"
      );

      const analysisState = getAiAnalysisState(data);

      if (!analysisState.available || !safeRisks.length) {
        renderAiSectionState(
          box,
          analysisState.message || "No material AI risk signals were returned.",
          "verified"
        );
        return;
      }

      box.innerHTML =
        safeRisks
          .map(risk => {
            const severity =
              normalizeAiRiskSeverity(
                risk.severity
              );

            const category =
              String(
                risk.category ||
                risk.type ||
                "operations"
              )
                .trim()
                .replaceAll("_", " ");

            const title =
              String(
                risk.title ||
                "Business risk"
              ).trim();

            const message =
              String(
                risk.message ||
                "This item needs review."
              ).trim();

            const confidence =
              normalize(risk.confidence || "lower");

            const businessImpact =
              String(risk.business_impact || "").trim();

            const evidenceRows =
              getAiRiskEvidenceRows(
                risk
              );

            const evidenceHtml =
              asArray(risk.evidence_keys).length
                ? renderEvidenceChips(
                    risk.evidence_keys,
                    data
                  )
                : evidenceRows.length
                ? `
                  <div
                    class="ai-risk-evidence"
                  >
                    ${evidenceRows
                      .map(
                        row => `
                          <div
                            class="ai-risk-evidence-item"
                          >
                            <span>
                              ${esc(row.label)}
                            </span>

                            <strong>
                              ${esc(row.value)}
                            </strong>
                          </div>
                        `
                      )
                      .join("")}
                  </div>
                `
                : "";

            const targetPage =
              String(
                risk.review_page ||
                risk.targetPage || ""
              ).trim();

            const actionHtml =
              AI_REVIEW_PAGE_LABELS[targetPage]
                ? `
                  <div
                    class="ai-risk-actions"
                  >
                    <button
                      type="button"
                      class="btn-secondary small ai-manual-review-btn"
                      data-page-target="${esc(targetPage)}"
                    >
                      <span
                        class="material-symbols-rounded"
                        aria-hidden="true"
                      >
                        open_in_new
                      </span>

                      ${esc(
                        AI_REVIEW_PAGE_LABELS[targetPage]
                      )}
                    </button>
                  </div>
                `
                : "";

            return `
              <article
                class="ai-risk-card is-${esc(
                  severity
                )}"
              >
                <div class="ai-risk-head">
                  <div
                    class="ai-risk-labels"
                  >
                    <span
                      class="ai-risk-badge"
                    >
                      ${esc(
                        `${severity.toUpperCase()} ATTENTION`
                      )}
                    </span>

                    <span class="ai-confidence-chip is-${esc(confidence)}">
                      ${esc(confidence)} confidence
                    </span>
                  </div>
                </div>

                <div class="ai-risk-content">
                  <h4 class="ai-risk-title">
                    ${esc(title)}
                  </h4>

                  <span class="ai-risk-category">
                    ${esc(category)}
                  </span>

                  <p class="ai-risk-message">
                    ${esc(message)}
                  </p>
                </div>

                ${evidenceHtml}

                ${businessImpact ? `
                  <div class="ai-risk-impact">
                    <strong>Business impact</strong>
                    <p>${esc(businessImpact)}</p>
                  </div>
                ` : ""}
                ${actionHtml}
              </article>
            `;
          })
          .join("");
    }
function setForecastChartState(canvasId, emptyId, message = "") {
  const canvas = document.getElementById(canvasId);
  const empty = document.getElementById(emptyId);
  const hasMessage = Boolean(message);

  canvas?.classList.toggle("is-hidden", hasMessage);
  empty?.classList.toggle("is-hidden", !hasMessage);

  if (empty && hasMessage) {
    empty.innerHTML = `
      <span class="material-symbols-rounded" aria-hidden="true">data_alert</span>
      <div>
        <strong>Forecast unavailable</strong>
        <p>${esc(message)}</p>
      </div>
    `;
  }
}

function finiteForecastChartValue(value) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getForecastMonthTickMeta(point = {}, fallbackLabel = "") {
  const monthKey = String(point.monthKey || point.month_key || "");
  const keyMatch = monthKey.match(/^(\d{4})-(\d{2})$/);
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];

  if (keyMatch) {
    const monthIndex = Number(keyMatch[2]) - 1;
    if (monthNames[monthIndex]) {
      return { year: keyMatch[1], month: monthNames[monthIndex] };
    }
  }

  const labelMatch = String(fallbackLabel)
    .trim()
    .match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/);
  return labelMatch
    ? { year: labelMatch[2], month: labelMatch[1] }
    : null;
}

function compactForecastMonthLabel(label, point = {}) {
  const meta = getForecastMonthTickMeta(point, label);
  return meta ? `${meta.month} '${meta.year.slice(-2)}` : String(label);
}

function createForecastBoundaryPlugin(
  firstForecastIndex,
  { lineColor, textColor, label = "Forecast" }
) {
  return {
    id: "forecastBoundary",
    afterDraw(chart) {
      if (firstForecastIndex < 0 || !chart?.scales?.x || !chart.chartArea) {
        return;
      }

      const { ctx, chartArea, scales } = chart;
      const forecastX = scales.x.getPixelForValue(firstForecastIndex);
      const previousX = firstForecastIndex > 0
        ? scales.x.getPixelForValue(firstForecastIndex - 1)
        : chartArea.left;
      const dividerX = firstForecastIndex > 0
        ? (forecastX + previousX) / 2
        : forecastX;

      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(dividerX, chartArea.top + 16);
      ctx.lineTo(dividerX, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = textColor;
      ctx.font = "700 9px Inter, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const labelWidth = ctx.measureText(label).width;
      const labelX = Math.min(
        Math.max(dividerX + 6, chartArea.left + 2),
        chartArea.right - labelWidth - 2
      );
      ctx.fillText(label, labelX, chartArea.top + 2);
      ctx.restore();
    }
  };
}

function renderSingleForecastChart({
  canvasId,
  emptyId,
  historicalRows,
  historicalValueKey,
  gapMonth,
  forecast,
  unit
}) {
  const points = asArray(forecast?.points);

  if (forecast?.status === "unavailable" || !points.length) {
    destroyChart(canvasId);
    setForecastChartState(
      canvasId,
      emptyId,
      "Not enough historical data for a reliable forecast."
    );
    return;
  }

  const history = asArray(historicalRows).slice(-12);
  const labels = [];
  const actualByLabel = new Map();
  const forecastByLabel = new Map();

  history.forEach(row => {
    const label = row.month_label || row.monthLabel || row.month_key || row.monthKey;
    if (!label) return;
    labels.push(String(label));
    const value = finiteForecastChartValue(row[historicalValueKey]);
    if (value !== null) actualByLabel.set(String(label), value);
  });

  const currentGapLabel = gapMonth?.is_partial === true
    ? String(
        gapMonth.month_label ||
        gapMonth.monthLabel ||
        gapMonth.month_key ||
        gapMonth.monthKey ||
        ""
      )
    : "";

  if (currentGapLabel && !labels.includes(currentGapLabel)) {
    labels.push(currentGapLabel);
  }

  points.forEach(point => {
    const label = point.monthLabel || point.month_label || point.monthKey || point.month_key;
    if (!label) return;
    if (!labels.includes(String(label))) labels.push(String(label));
    forecastByLabel.set(String(label), point);
  });

  if (!labels.length) {
    destroyChart(canvasId);
    setForecastChartState(canvasId, emptyId, "No meaningful forecast points are available.");
    return;
  }

  setForecastChartState(canvasId, emptyId);

  const actualValues = labels.map(label =>
    actualByLabel.has(label) ? actualByLabel.get(label) : null
  );
  const lowerValues = labels.map(label => {
    const point = forecastByLabel.get(label);
    return point
      ? finiteForecastChartValue(point.lowerEstimate)
      : null;
  });
  const upperValues = labels.map(label => {
    const point = forecastByLabel.get(label);
    return point
      ? finiteForecastChartValue(point.upperEstimate)
      : null;
  });
  const expectedValues = labels.map(label => {
    const point = forecastByLabel.get(label);
    return point ? finiteForecastChartValue(point.expected) : null;
  });

  const firstForecastIndex = labels.findIndex(label => forecastByLabel.has(label));
  let lastHistoricalIndex = -1;

  for (let index = firstForecastIndex - 1; index >= 0; index -= 1) {
    if (Number.isFinite(actualValues[index])) {
      lastHistoricalIndex = index;
      break;
    }
  }

  const forecastDisplayValues = labels.map(() => null);
  if (lastHistoricalIndex >= 0) {
    forecastDisplayValues[lastHistoricalIndex] = actualValues[lastHistoricalIndex];
  }
  labels.forEach((label, index) => {
    if (forecastByLabel.has(label) && expectedValues[index] !== null) {
      forecastDisplayValues[index] = expectedValues[index];
    }
  });

  const forecastTickMetaByLabel = new Map();
  points.forEach(point => {
    const label = String(
      point.monthLabel || point.month_label || point.monthKey || point.month_key || ""
    );
    const meta = getForecastMonthTickMeta(point, label);
    if (label && meta) forecastTickMetaByLabel.set(label, meta);
  });
  const forecastYears = new Set(
    Array.from(forecastTickMetaByLabel.values()).map(meta => meta.year)
  );
  const singleForecastYear = forecastYears.size === 1
    ? Array.from(forecastYears)[0]
    : "";
  const forecastDividerLabel = singleForecastYear
    ? `Forecast · ${singleForecastYear}`
    : "Forecast";

  const isRevenue = unit === "revenue";
  const lightTheme =
    document.documentElement?.dataset.theme === "light";
  const expectedColor = isRevenue ? "#168cff" : "#ff2f92";
  const historicalColor = isRevenue ? "#2fc8c1" : "#8a3ffc";
  const rangeColor = isRevenue
    ? `rgba(22, 140, 255, ${lightTheme ? "0.075" : "0.10"})`
    : `rgba(255, 47, 146, ${lightTheme ? "0.07" : "0.095"})`;
  const chartTextColor = lightTheme ? "#46526a" : "#b8c4dc";
  const gridColor = lightTheme
    ? "rgba(70, 82, 106, 0.12)"
    : "rgba(151, 174, 209, 0.13)";
  const boundaryColor = lightTheme
    ? "rgba(70, 82, 106, 0.34)"
    : "rgba(184, 196, 220, 0.32)";
  const historicalTickStep = Math.max(1, Math.ceil(history.length / 5));
  const tooltipValue = value =>
    isRevenue ? formatPeso(value) : formatCount(value);

  createLineChart(
    canvasId,
    labels,
    [
      {
        label: "Historical actual",
        role: "historical",
        data: actualValues,
        borderColor: historicalColor,
        backgroundColor: historicalColor,
        borderWidth: 2,
        pointRadius: 2,
        pointHoverRadius: 5,
        pointStyle: "circle",
        tension: 0.28,
        spanGaps: false
      },
      {
        label: "Lower estimate",
        role: "lower",
        data: lowerValues,
        borderColor: "rgba(0,0,0,0)",
        backgroundColor: "rgba(0,0,0,0)",
        borderWidth: 0,
        pointRadius: 0,
        pointStyle: false,
        tension: 0.3,
        fill: false,
        spanGaps: false
      },
      {
        label: "Estimated range",
        role: "range",
        data: upperValues,
        borderColor: "rgba(0,0,0,0)",
        backgroundColor: rangeColor,
        borderWidth: 0,
        pointRadius: 0,
        pointStyle: "rectRounded",
        tension: 0.3,
        fill: "-1",
        spanGaps: false
      },
      {
        label: "Expected forecast",
        role: "expected",
        data: forecastDisplayValues,
        borderColor: expectedColor,
        backgroundColor: expectedColor,
        borderWidth: 3,
        borderDash: [7, 5],
        pointRadius: context =>
          forecastByLabel.has(labels[context.dataIndex]) ? 4 : 0,
        pointHoverRadius: context =>
          forecastByLabel.has(labels[context.dataIndex]) ? 6 : 0,
        pointStyle: "line",
        tension: 0.3,
        spanGaps: true
      }
    ],
    {
      tooltip: {
        filter: context =>
          context.dataset.role === "historical" ||
          (
            context.dataset.role === "expected" &&
            forecastByLabel.has(String(context.label || ""))
          ),
        callbacks: {
          title: contexts => contexts[0]?.label || "",
          label: context => {
            if (context.dataset.role === "historical") {
              return isRevenue
                ? `Collected revenue: ${tooltipValue(context.raw)}`
                : `Actual bookings: ${tooltipValue(context.raw)}`;
            }
            const point = forecastByLabel.get(String(context.label || ""));
            return point
              ? [
                  `${isRevenue ? "Expected revenue" : "Expected bookings"}: ${tooltipValue(point.expected)}`,
                  `Estimated range: ${tooltipValue(point.lowerEstimate)}–${tooltipValue(point.upperEstimate)}`
                ]
              : "";
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            maxRotation: 0,
            autoSkip: false,
            callback(value, index) {
              const label = String(this.getLabelForValue(value));
              if (forecastByLabel.has(label)) {
                const meta = forecastTickMetaByLabel.get(label);
                if (singleForecastYear && meta) return meta.month;
                return compactForecastMonthLabel(label, forecastByLabel.get(label));
              }
              if (label === currentGapLabel) return "";
              const compactLabel = compactForecastMonthLabel(label);
              if (index === lastHistoricalIndex) return compactLabel;
              return index % historicalTickStep === 0 ? compactLabel : "";
            }
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: gridColor },
          ticks: {
            precision: isRevenue ? undefined : 0,
            callback: value => {
              if (!isRevenue && !Number.isInteger(Number(value))) return "";
              if (!isRevenue) return formatCount(value);
              const compact = new Intl.NumberFormat("en-PH", {
                notation: "compact",
                maximumFractionDigits: 0
              }).format(Number(value));
              return `₱${compact}`;
            }
          }
        }
      },
      chartPlugins: [
        createForecastBoundaryPlugin(firstForecastIndex, {
          lineColor: boundaryColor,
          textColor: chartTextColor,
          label: forecastDividerLabel
        })
      ]
    }
  );

  const chart = appState.charts[canvasId];
  if (chart) {
    chart.options.plugins.legend.position = "bottom";
    chart.options.plugins.legend.align = "start";
    chart.options.plugins.legend.labels.filter = item =>
      !["lower"].includes(
        chart.data.datasets[item.datasetIndex]?.role
      );
    chart.options.plugins.legend.labels.color = chartTextColor;
    chart.options.plugins.legend.labels.boxWidth = 18;
    chart.options.plugins.legend.labels.boxHeight = 7;
    chart.options.plugins.legend.labels.padding = 12;
    chart.options.plugins.legend.labels.font = { size: 10, weight: "600" };
    chart.options.scales.x.ticks.color = chartTextColor;
    chart.options.scales.y.ticks.color = chartTextColor;
    chart.update("none");
  }
}

function renderForecastCharts(data = {}) {
  renderSingleForecastChart({
    canvasId: "aiBookingForecastChart",
    emptyId: "aiBookingForecastEmpty",
    historicalRows: data.bookingTrends,
    historicalValueKey: "total_bookings",
    gapMonth: data.currentMonthToDate,
    forecast:
      data.bookingDemandForecast || data.packageDemandForecast || {},
    unit: "bookings"
  });

  renderSingleForecastChart({
    canvasId: "aiRevenueForecastChart",
    emptyId: "aiRevenueForecastEmpty",
    historicalRows: data.monthlyRevenue,
    historicalValueKey: "revenue",
    gapMonth: data.currentMonthToDate,
    forecast: data.revenueForecast || data.salesForecast || {},
    unit: "revenue"
  });
}
