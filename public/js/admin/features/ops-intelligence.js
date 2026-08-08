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
  value
) {
  const labels = {
    ai_business_insights:
      "AI Business Insights",

    customer_party_assistant:
      "Customer Party Assistant",

    ai_workspace:
      "AI Workspace",

    budget_estimator:
      "Budget Estimator",

    openai_request:
      "General OpenAI Request"
  };

  const normalized =
    normalize(value);

  return (
    labels[normalized] ||
    String(value || "Unknown feature")
      .replaceAll("_", " ")
      .replace(/\b\w/g, character =>
        character.toUpperCase()
      )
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
                item.feature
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

  if (!data.length) {
    destroyChart(
      "aiUsageTrendChart"
    );

    empty?.classList.remove(
      "is-hidden"
    );

    if (canvas) {
      canvas.hidden = true;
    }

    return;
  }

  empty?.classList.add(
    "is-hidden"
  );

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
                  request.feature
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
                  "System or unknown user"
                )}
              </strong>

              ${
                actor.role
                  ? `
                    <small class="table-subtext">
                      ${esc(actor.role)}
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
    "aiUsageSuccessCount",
    formatCount(
      summary.successfulRequests
    )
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
                forecast
                  .modelQuality ||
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
                          .confidenceLabel ||
                        "Confidence unavailable"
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
                            .historicalMonthsUsed
                            ? `${formatCount(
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
                          quality
                            .meanAbsoluteError ===
                            undefined ||
                          quality
                            .meanAbsoluteError ===
                            null
                            ? "—"
                            : esc(
                                formatter(
                                  quality
                                    .meanAbsoluteError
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
                                    .month_label ||
                                  point
                                    .month_key ||
                                  "Forecast"
                                )}
                              </span>

                              <strong>
                                ${esc(
                                  formatter(
                                    point[
                                      valueKey
                                    ]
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
      .replaceAll("_", " ");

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
              "System or unknown user"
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
                usage.feature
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
                Verified Conditions
              </span>

              <h4>
                Risks &amp; Alerts
              </h4>
            </div>
          </div>

          <div
            class="ai-snapshot-risk-list"
          >
            ${renderInsightSnapshotRisks(
              snapshot.risks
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
    showToast(
      error?.message ||
      "Unable to generate AI Business Insights right now.",
      "error"
    );
  } finally {
    if (button) {
      button.disabled = false;
    }

    if (buttonText) {
      buttonText.textContent =
        "Refresh AI Analysis";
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
    `Methodology ${methodologyVersion}`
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

        const percent =
          maximum > 0
            ? Math.max(
                0,
                Math.min(
                  100,

                  componentScore /
                  maximum *
                  100
                )
              )
            : 0;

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
              <ul
                class="ai-health-deductions"
              >
                ${deductions
                  .map(
                    deduction => `
                      <li>
                        <span>
                          ${esc(
                            deduction.message ||
                            "Verified deduction"
                          )}
                        </span>

                        <strong>
                          −${esc(
                            formatBusinessHealthPoints(
                              deduction.points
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
              <p
                class="ai-health-no-deduction"
              >
                No deduction identified.
              </p>
            `;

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
                  ${esc(
                    componentStatus
                      .replaceAll(
                        "_",
                        " "
                      )
                  )}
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

            <div
              class="ai-health-progress"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="${esc(maximum)}"
              aria-valuenow="${esc(
                componentScore
              )}"
            >
              <span
                style="width: ${percent.toFixed(
                  2
                )}%"
              ></span>
            </div>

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
    safeForecast.modelQuality &&
    typeof safeForecast.modelQuality ===
      "object"
      ? safeForecast.modelQuality
      : {};

  const confidence =
    normalizeForecastConfidence(
      safeForecast.confidence
    );

  const confidenceLabel =
    String(
      safeForecast.confidenceLabel ||
      "Limited forecast information"
    ).trim();

  const historyMonths =
    Number(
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
    quality.meanAbsoluteError ===
      null ||
    quality.meanAbsoluteError ===
      undefined
      ? null
      : Number(
          quality.meanAbsoluteError
        );

  const model =
    String(
      safeForecast.model ||
      safeForecast.method ||
      "Forecast model unavailable"
    ).trim();

  const note =
    String(
      safeForecast.note ||
      "Forecasts are estimates based on completed historical data."
    ).trim();

  box.className =
    `ai-forecast-quality-item ` +
    `is-${confidence}`;

  box.innerHTML = `
    <div
      class="ai-forecast-quality-head"
    >
      <div>
        <span>
          ${esc(title)}
        </span>

        <strong>
          ${esc(model)}
        </strong>
      </div>

      <span
        class="ai-forecast-confidence"
      >
        ${esc(confidenceLabel)}
      </span>
    </div>

    <div
      class="ai-forecast-quality-metrics"
    >
      <div>
        <span>History Used</span>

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
        <span>Fit Score</span>

        <strong>
          ${
            Number.isFinite(fitScore)
              ? `${fitScore.toFixed(
                  0
                )}/100`
              : "Unavailable"
          }
        </strong>
      </div>

      <div>
        <span>
          Mean Absolute Error
        </span>

        <strong>
          ${
            Number.isFinite(
              meanAbsoluteError
            )
              ? esc(
                  maeFormatter(
                    meanAbsoluteError
                  )
                )
              : "Unavailable"
          }
        </strong>
      </div>
    </div>

    <p>
      ${esc(note)}
    </p>

    <small>
      Model quality describes historical
      fit. It does not guarantee future
      results.
    </small>
  `;
}

function renderForecastQuality(
  data = {}
) {
  const salesForecast =
    data.salesForecast ||
    data.revenueForecast ||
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
          value
        )} booking(s)`
  });
}

function renderInsights() {
  const data =
    appState.data.insights || {};

  const summary =
    data.summary || {};

  const salesForecast =
    data.salesForecast ||
    data.revenueForecast ||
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

  const recommendations = asArray(
    data.aiRecommendations ||
    data.recommendations
  );

  const risks = asArray(
    data.risks ||
    data.alerts ||
    data.operationalAlerts
  );

  setText(
    "aiBookingForecast",
    formatCount(
      firstValue(
        demandPoints[0] || summary,
        [
          "forecast_bookings",
          "forecast",
          "bookings",
          "totalBookings",
          "projectedBookings"
        ],
        0
      )
    )
  );

  setText(
    "aiRevenueForecast",
    formatPeso(
      firstValue(
        points[0] || summary,
        [
          "forecast_revenue",
          "forecast",
          "revenue",
          "projectedRevenue",
          "paidRevenue"
        ],
        0
      )
    )
  );

  setText(
    "aiHighDemand",
    formatCount(
      asArray(
        data.serviceDemand ||
        data.highDemandServices ||
        data.demandByServiceCategory
      ).length
    )
  );

  setText(
    "aiRiskAlerts",
    formatCount(risks.length)
  );

  renderBusinessHealth(data);
  renderForecastQuality(data);

  renderForecastCone(data);
  renderDemandChart(data);

  renderAiPackagePerformance(
    data.topPackages
  );

  renderAiShopProductPerformance(
    data.topShopProducts ||
    data.bestSellingItems
  );

  renderStackList(
    "aiSummaryList",
    normalizeInsights(
      data.aiSummary ||
      data.summaryText ||
      data.observations ||
      []
    )
  );

  const generatedInsights =
    asArray(data.aiInsights)
      .map(insight => {
        const title = firstValue(
          insight,
          ["title", "type"],
          ""
        );

        const message = firstValue(
          insight,
          ["message", "text"],
          ""
        );

        if (title && message) {
          return `${title}: ${message}`;
        }

        return message || title;
      })
      .filter(Boolean);

  renderStackList(
    "aiGeneratedInsightsList",
    generatedInsights
  );

  renderStackList(
    "aiRecommendationsList",
    recommendations.map(item =>
      firstValue(
        item,
        [
          "message",
          "text",
          "recommendation"
        ],
        item
      )
    )
  );

    renderAiRiskCards(risks);

  const seasonalContext =
      asArray(
        data.philippineSeasonalContext ||
        data.seasonalContext ||
        data.localContext
      );

    renderAiSeasonalContext(
      seasonalContext
    );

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
    generatedAt
      ? `Last AI analysis: ${formatDate(
          generatedAt
        )} ${formatTime(generatedAt)}`
      : "Database metrics are available without using the OpenAI API."
  );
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

    function getAiRiskActionLabel(
      targetPage
    ) {
      const labels = {
        bookings:
          "Review Booking",

        inventory:
          "Open Rental Assets",

        "shop-items":
          "Open Shop Products",

        transactions:
          "View Transactions"
      };

      return (
        labels[targetPage] ||
        "Review Details"
      );
    }

    function renderAiRiskCards(
      risks = []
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
            )
          : [];

      box.classList.remove(
        "stack-list"
      );

      box.classList.add(
        "ai-risk-list"
      );

      if (!safeRisks.length) {
        box.innerHTML = `
          <div class="ai-risk-empty">
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              verified
            </span>

            <div>
              <strong>
                No active risk alerts
              </strong>

              <p>
                No records currently meet the
                configured warning thresholds.
              </p>
            </div>
          </div>
        `;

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

            const evidenceRows =
              getAiRiskEvidenceRows(
                risk
              );

            const evidenceHtml =
              evidenceRows.length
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
                risk.targetPage || ""
              ).trim();

            const actionHtml =
              targetPage
                ? `
                  <div
                    class="ai-risk-actions"
                  >
                    <button
                      type="button"
                      class="btn-secondary small ai-risk-review-btn"
                      data-ai-risk-id="${esc(
                        risk.id || ""
                      )}"
                    >
                      <span
                        class="material-symbols-rounded"
                        aria-hidden="true"
                      >
                        open_in_new
                      </span>

                      ${esc(
                        getAiRiskActionLabel(
                          targetPage
                        )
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
                        severity.toUpperCase()
                      )}
                    </span>

                    <span
                      class="ai-risk-category"
                    >
                      ${esc(
                        category.toUpperCase()
                      )}
                    </span>
                  </div>
                </div>

                <div class="ai-risk-content">
                  <h4 class="ai-risk-title">
                    ${esc(title)}
                  </h4>

                  <p class="ai-risk-message">
                    ${esc(message)}
                  </p>
                </div>

                ${evidenceHtml}
                ${actionHtml}
              </article>
            `;
          })
          .join("");
    }
function formatAiSeasonalDate(
  value
) {
  const raw =
    String(value || "").trim();

  const match =
    raw.match(
      /^(\d{4})-(\d{2})-(\d{2})$/
    );

  if (!match) {
    return formatDate(value);
  }

  const date =
    new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3])
    );

  return date.toLocaleDateString(
    "en-PH",
    {
      year: "numeric",
      month: "short",
      day: "2-digit"
    }
  );
}

function formatAiSeasonalType(
  value
) {
  return String(
    value || "custom"
  )
    .trim()
    .replaceAll("_", " ")
    .replace(
      /\b\w/g,
      character =>
        character.toUpperCase()
    );
}

function renderAiSeasonalContext(
  items = []
) {
  const box =
    document.getElementById(
      "aiSeasonalList"
    );

  if (!box) {
    return;
  }

  const contextItems =
    (
      Array.isArray(items)
        ? items
        : []
    )
      .filter(item =>
        item &&
        typeof item === "object"
      );

  box.classList.remove(
    "stack-list"
  );

  box.classList.add(
    "ai-seasonal-list"
  );

  if (!contextItems.length) {
    box.innerHTML = `
      <div class="ai-seasonal-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          event_available
        </span>

        <div>
          <strong>
            No seasonal occasions matched
          </strong>

          <p>
            No active configured occasion
            overlaps the current forecast
            months.
          </p>
        </div>
      </div>
    `;

    return;
  }

  box.innerHTML =
    contextItems
      .map(item => {
        const occasionName =
          String(
            firstValue(
              item,
              [
                "occasionName",
                "occasion_name",
                "name"
              ],
              "Seasonal Occasion"
            )
          ).trim();

        const occasionType =
          formatAiSeasonalType(
            firstValue(
              item,
              [
                "occasionType",
                "occasion_type",
                "type"
              ],
              "custom"
            )
          );

        const forecastMonth =
          String(
            firstValue(
              item,
              [
                "forecastMonthLabel",
                "forecast_month_label",
                "monthLabel",
                "month_label"
              ],
              "Forecast period"
            )
          ).trim();

        const phase =
          normalize(
            firstValue(
              item,
              ["phase"],
              "active"
            )
          ) === "preparation"
            ? "preparation"
            : "active";

        const phaseLabel =
          String(
            firstValue(
              item,
              [
                "phaseLabel",
                "phase_label"
              ],
              phase === "active"
                ? "Active occasion period"
                : "Preparation window"
            )
          ).trim();

        const periodStart =
          firstValue(
            item,
            [
              "occasionPeriodStart",
              "occasion_period_start"
            ],
            ""
          );

        const periodEnd =
          firstValue(
            item,
            [
              "occasionPeriodEnd",
              "occasion_period_end"
            ],
            ""
          );

        const preparationStart =
          firstValue(
            item,
            [
              "preparationStart",
              "preparation_start"
            ],
            ""
          );

        const preparationLeadDays =
          Number(
            firstValue(
              item,
              [
                "preparationLeadDays",
                "preparation_lead_days"
              ],
              0
            )
          );

        const notes =
          String(
            firstValue(
              item,
              [
                "notes",
                "message",
                "context"
              ],
              ""
            )
          ).trim();

        const eventTypes =
          asArray(
            firstValue(
              item,
              [
                "applicableEventTypes",
                "applicable_event_types"
              ],
              []
            )
          )
            .map(value =>
              String(value || "")
                .trim()
            )
            .filter(Boolean);

        const periodText =
          periodStart &&
          periodEnd
            ? `${formatAiSeasonalDate(
                periodStart
              )} – ${formatAiSeasonalDate(
                periodEnd
              )}`
            : "Recurring configured period";

        const preparationText =
          preparationLeadDays > 0
            ? `${formatCount(
                preparationLeadDays
              )} days`
            : "No preparation period";

        const eventTypesHtml =
          eventTypes.length
            ? `
              <div
                class="ai-seasonal-tags"
                aria-label="Applicable event types"
              >
                ${eventTypes
                  .map(
                    eventType => `
                      <span>
                        ${esc(eventType)}
                      </span>
                    `
                  )
                  .join("")}
              </div>
            `
            : "";

        const preparationStartHtml =
          phase === "preparation" &&
          preparationStart
            ? `
              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Preparation Starts
                </span>

                <strong>
                  ${esc(
                    formatAiSeasonalDate(
                      preparationStart
                    )
                  )}
                </strong>
              </div>
            `
            : "";

        return `
          <article
            class="ai-seasonal-card is-${esc(
              phase
            )}"
          >
            <div
              class="ai-seasonal-head"
            >
              <div
                class="ai-seasonal-labels"
              >
                <span
                  class="ai-seasonal-phase"
                >
                  ${esc(
                    phaseLabel
                      .toUpperCase()
                  )}
                </span>

                <span
                  class="ai-seasonal-month"
                >
                  ${esc(forecastMonth)}
                </span>
              </div>

              <span
                class="material-symbols-rounded ai-seasonal-icon"
                aria-hidden="true"
              >
                ${
                  phase === "active"
                    ? "celebration"
                    : "calendar_clock"
                }
              </span>
            </div>

            <div
              class="ai-seasonal-content"
            >
              <h4>
                ${esc(occasionName)}
              </h4>

              <p
                class="ai-seasonal-type"
              >
                ${esc(occasionType)}
              </p>
            </div>

            <div
              class="ai-seasonal-details"
            >
              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Occasion Period
                </span>

                <strong>
                  ${esc(periodText)}
                </strong>
              </div>

              <div
                class="ai-seasonal-detail"
              >
                <span>
                  Preparation Lead
                </span>

                <strong>
                  ${esc(preparationText)}
                </strong>
              </div>

              ${preparationStartHtml}
            </div>

            ${
              notes
                ? `
                  <div
                    class="ai-seasonal-context"
                  >
                    <span
                      class="material-symbols-rounded"
                      aria-hidden="true"
                    >
                      lightbulb
                    </span>

                    <p>
                      ${esc(notes)}
                    </p>
                  </div>
                `
                : ""
            }

            ${eventTypesHtml}
          </article>
        `;
      })
      .join("");
}
    
function normalizeInsights(value) {
  if (Array.isArray(value)) return value.map((v) => firstValue(v, ["message", "text", "title"], v)).filter(Boolean);
  if (typeof value === "string" && value.trim()) return value.split(/\n|•/).map((x) => x.trim()).filter(Boolean);
  return [];
}

function renderStackList(id, items) {
  const box = document.getElementById(id);
  if (!box) return;
  box.innerHTML = items.length ? items.map((item) => `<p><span class="material-symbols-rounded">chevron_right</span>${esc(item)}</p>`).join("") : `<p class="muted-text">No data available for this section.</p>`;
}

function renderForecastCone(data) {
  const salesPoints = asArray(
    data?.salesForecast?.points ||
    data?.revenueForecast?.points ||
    data?.forecastPoints
  );

  const demandPoints = asArray(
    data?.bookingDemandForecast?.points ||
    data?.packageDemandForecast?.points ||
    data?.bookingForecast?.points ||
    data?.demandForecast?.points
  );

  const labels = Array.from(
    new Set(
      [
        ...salesPoints,
        ...demandPoints
      ]
        .map(point =>
          firstValue(
            point,
            [
              "month_label",
              "month_key",
              "month",
              "label",
              "period",
              "date"
            ],
            ""
          )
        )
        .filter(Boolean)
    )
  );

  const bookingExpected =
    labels.map(label =>
      findPointValue(
        demandPoints,
        label,
        [
          "forecast_bookings",
          "forecast",
          "expected",
          "bookings",
          "value"
        ]
      )
    );

  const revenueExpected =
    labels.map(label =>
      findPointValue(
        salesPoints,
        label,
        [
          "forecast_revenue",
          "forecast",
          "expected",
          "revenue",
          "value"
        ]
      )
    );

  createLineChart(
    "aiForecastChart",
    labels,
    [
      {
        label:
          "Expected Booking Forecast",

        data:
          bookingExpected,

        borderColor:
          "#ff2f92",

        borderDash:
          [7, 7],

        pointRadius:
          4,

        tension:
          0.35,

        yAxisID:
          "y"
      },

      {
        label:
          "Expected Revenue Forecast",

        data:
          revenueExpected,

        borderColor:
          "#168cff",

        borderDash:
          [7, 7],

        pointRadius:
          4,

        tension:
          0.35,

        yAxisID:
          "y1"
      }
    ],
    {
      tooltip: {
        callbacks: {
          label: context =>
            context.dataset.yAxisID === "y1"
              ? `${context.dataset.label}: ${formatPeso(
                  context.raw
                )}`
              : `${context.dataset.label}: ${
                  context.raw ?? 0
                } bookings`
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

          grid: {
            color:
              "rgba(151,174,209,.13)"
          },

          title: {
            display: true,
            text: "Bookings"
          }
        },

        y1: {
          position: "right",
          beginAtZero: true,

          grid: {
            drawOnChartArea: false
          },

          ticks: {
            callback: value =>
              `₱${Number(
                value
              ).toLocaleString("en-PH")}`
          },

          title: {
            display: true,
            text: "Revenue"
          }
        }
      }
    }
  );
}

function findPointValue(
  points,
  label,
  keys
) {
  const point = points.find(item => {
    const pointLabel =
      firstValue(
        item,
        [
          "month_label",
          "month_key",
          "month",
          "label",
          "period",
          "date"
        ],
        ""
      );

    return (
      String(pointLabel) ===
      String(label)
    );
  });

  if (!point) {
    return null;
  }

  const value =
    firstValue(
      point,
      keys,
      null
    );

  return value === null
    ? null
    : Number(value);
}

function renderDemandChart(data) {
  const demand = asArray(
    data?.serviceDemand ||
    data?.demandByServiceCategory ||
    data?.highDemandServices
  );

  const labels = demand.map(item =>
    firstValue(
      item,
      [
        "service_name",
        "service",
        "name",
        "category",
        "label"
      ],
      "Service"
    )
  );

  const values = demand.map(item =>
    Number(
      firstValue(
        item,
        [
          "booking_count",
          "total_quantity",
          "demand",
          "count",
          "bookings",
          "value"
        ],
        0
      )
    )
  );

  createDoughnutChart(
    "aiDemandChart",
    labels,
    values,
    "aiDemandLegend"
  );
}
