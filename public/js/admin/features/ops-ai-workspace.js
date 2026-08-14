// Read-only AI Workspace conversation and structured response renderer.

const AI_WORKSPACE_NAVIGATION = Object.freeze({
  bookings: "bookings",
  transactions: "transactions",
  inventory: "inventory",
  sales_orders: "transactions",
  customers: "customers",
  packages: "packages",
  services: "services",
  business_insights: "ai"
});

const AI_WORKSPACE_CHART_TYPES = new Set(["line", "bar", "pie", "doughnut"]);
const AI_WORKSPACE_STARTERS = Object.freeze([
  "What bookings need attention?",
  "What inventory is low or unavailable?",
  "Compare bookings this year with last year.",
  "Compare revenue this year with the same period last year.",
  "Show monthly revenue for this year.",
  "Compare package and Sales Order revenue this year.",
  "Which packages generated the most collected revenue this year?",
  "Explain the latest AI Business Insights."
]);
let aiWorkspacePending = false;
let aiWorkspaceChartSequence = 0;

function workspaceElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== "") element.textContent = String(text);
  return element;
}

function setAiWorkspaceError(message = "") {
  const error = document.getElementById("aiWorkspaceError");
  if (!error) return;
  error.textContent = String(message || "");
  error.classList.toggle("is-hidden", !message);
}

function setAiWorkspaceLoading(isLoading) {
  aiWorkspacePending = Boolean(isLoading);
  const input = document.getElementById("aiWorkspaceInput");
  const send = document.getElementById("aiWorkspaceSend");
  const clear = document.getElementById("aiWorkspaceClear");
  if (input) input.disabled = aiWorkspacePending;
  if (send) {
    send.disabled = aiWorkspacePending;
    const label = send.querySelector("span:last-child");
    if (label) label.textContent = aiWorkspacePending ? "Thinking..." : "Send";
  }
  if (clear) clear.disabled = aiWorkspacePending;
}

function renderAiWorkspaceCard(block, host) {
  const card = workspaceElement("article", "ai-workspace-result-card");
  card.append(workspaceElement("h4", "", String(block.title || "Verified record").slice(0, 100)));
  const grid = workspaceElement("dl", "ai-workspace-card-grid");
  (Array.isArray(block.fields) ? block.fields : []).slice(0, 8).forEach(field => {
    const item = workspaceElement("div");
    item.append(
      workspaceElement("dt", "", String(field?.label || "Field").slice(0, 60)),
      workspaceElement("dd", "", String(field?.value ?? "—").slice(0, 500))
    );
    grid.append(item);
  });
  card.append(grid);
  host.append(card);
}

function renderAiWorkspaceTable(block, host) {
  const columns = (Array.isArray(block.columns) ? block.columns : []).slice(0, 10).filter(column =>
    column && typeof column.key === "string" && /^[a-zA-Z0-9_]+$/.test(column.key)
  );
  if (!columns.length) return;
  const card = workspaceElement("article", "ai-workspace-table-card");
  card.append(workspaceElement("h4", "", String(block.title || "Verified results").slice(0, 100)));
  const wrap = workspaceElement("div", "table-wrap ai-workspace-table-wrap");
  const table = workspaceElement("table");
  const head = workspaceElement("thead");
  const headRow = workspaceElement("tr");
  columns.forEach(column => headRow.append(workspaceElement("th", "", String(column.label || column.key).slice(0, 60))));
  head.append(headRow);
  const body = workspaceElement("tbody");
  (Array.isArray(block.rows) ? block.rows : []).slice(0, 20).forEach(row => {
    const tableRow = workspaceElement("tr");
    columns.forEach(column => tableRow.append(workspaceElement("td", "", String(row?.[column.key] ?? "—").slice(0, 500))));
    body.append(tableRow);
  });
  table.append(head, body);
  wrap.append(table);
  card.append(wrap);
  host.append(card);
}

function validWorkspaceChart(block) {
  if (!block || block.type !== "chart" || !AI_WORKSPACE_CHART_TYPES.has(block.chartType)) return null;
  const labels = Array.isArray(block.labels) ? block.labels.slice(0, 24).map(value => String(value).slice(0, 60)) : [];
  const datasets = Array.isArray(block.datasets) ? block.datasets.slice(0, 4).map(dataset => {
    const values = Array.isArray(dataset?.values) ? dataset.values.slice(0, 24).map(Number) : [];
    if (values.length !== labels.length || values.some(value => !Number.isFinite(value))) return null;
    return { label: String(dataset.label || "Values").slice(0, 60), values };
  }).filter(Boolean) : [];
  const valueFormat = ["currency", "count", "number"].includes(block.valueFormat) ? block.valueFormat : "number";
  return labels.length && datasets.length ? { chartType: block.chartType, title: String(block.title || "Verified chart").slice(0, 100), valueFormat, labels, datasets } : null;
}

function renderAiWorkspaceChart(block, host) {
  const chart = validWorkspaceChart(block);
  if (!chart || !window.Chart) return;
  const card = workspaceElement("article", "ai-workspace-chart-card");
  card.append(workspaceElement("h4", "", chart.title));
  const box = workspaceElement("div", "chart-box ai-workspace-chart-box");
  const canvas = document.createElement("canvas");
  const canvasId = `aiWorkspaceChart${++aiWorkspaceChartSequence}`;
  canvas.id = canvasId;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", chart.title);
  box.append(canvas);
  card.append(box);
  host.append(card);
  const context = canvas.getContext("2d");
  if (!context) return;
  const colors = ["#ff2f92", "#8a3ffc", "#168cff", "#29df75"];
  const circular = chart.chartType === "pie" || chart.chartType === "doughnut";
  const formatChartValue = value => chart.valueFormat === "currency"
    ? formatPeso(Number(value || 0))
    : Number(value || 0).toLocaleString("en-PH");
  appState.charts[canvasId] = new Chart(context, {
    type: chart.chartType,
    data: {
      labels: chart.labels,
      datasets: chart.datasets.map((dataset, index) => ({
        label: dataset.label,
        data: dataset.values,
        borderColor: circular ? "rgba(5,12,26,.9)" : colors[index],
        backgroundColor: circular ? colors.slice(0, chart.labels.length) : `${colors[index]}99`,
        borderWidth: circular ? 3 : 2,
        borderRadius: chart.chartType === "bar" ? 8 : 0,
        tension: chart.chartType === "line" ? 0.32 : 0,
        fill: false
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: circular ? "bottom" : "top" },
        tooltip: { callbacks: { label: context => `${context.dataset.label}: ${formatChartValue(context.raw)}` } }
      },
      scales: circular ? {} : {
        x: { grid: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { callback: value => formatChartValue(value) },
          grid: { color: "rgba(151,174,209,.13)" }
        }
      }
    }
  });
}

function renderAiWorkspaceNavigation(block, host) {
  const page = AI_WORKSPACE_NAVIGATION[String(block.destination || "")];
  if (!page || page !== String(block.page || "")) return;
  const button = workspaceElement("button", "btn-secondary small ai-workspace-nav", String(block.label || "Open management page").slice(0, 60));
  button.type = "button";
  button.prepend(workspaceElement("span", "material-symbols-rounded", "open_in_new"));
  button.addEventListener("click", () => showPage(page));
  host.append(button);
}

function renderAiWorkspaceBlocks(blocks, host) {
  (Array.isArray(blocks) ? blocks : []).slice(0, 6).forEach(block => {
    if (!block || typeof block !== "object") return;
    if (block.type === "card") renderAiWorkspaceCard(block, host);
    if (block.type === "table") renderAiWorkspaceTable(block, host);
    if (block.type === "chart") renderAiWorkspaceChart(block, host);
    if (block.type === "navigation") renderAiWorkspaceNavigation(block, host);
  });
}

function appendAiWorkspaceMessage(role, content, blocks = []) {
  const conversation = document.getElementById("aiWorkspaceConversation");
  if (!conversation) return;
  document.getElementById("aiWorkspaceEmpty")?.remove();
  const message = workspaceElement("article", `ai-workspace-message is-${role}`);
  const badge = workspaceElement("span", "ai-workspace-message-icon material-symbols-rounded", role === "user" ? "person" : "smart_toy");
  const body = workspaceElement("div", "ai-workspace-message-body");
  body.append(
    workspaceElement("strong", "", role === "user" ? "You" : "AI Workspace"),
    workspaceElement("p", "", String(content || "").slice(0, 4000))
  );
  renderAiWorkspaceBlocks(blocks, body);
  message.append(badge, body);
  conversation.append(message);
  conversation.scrollTop = conversation.scrollHeight;
}

function createAiWorkspaceEmptyState(title = "What would you like to review?", message = "Start with an operational or historical question. Results come from verified PartyShop records.") {
  const empty = workspaceElement("div", "ai-workspace-empty");
  empty.id = "aiWorkspaceEmpty";
  empty.append(
    workspaceElement("span", "ai-workspace-empty-icon material-symbols-rounded", "forum"),
    workspaceElement("h3", "", title),
    workspaceElement("p", "", message)
  );
  const suggestions = workspaceElement("div", "ai-workspace-suggestions");
  AI_WORKSPACE_STARTERS.forEach(question => {
    const button = workspaceElement("button", "", question);
    button.type = "button";
    button.dataset.workspaceQuestion = question;
    suggestions.append(button);
  });
  empty.append(suggestions);
  return empty;
}

function renderAiWorkspace() {
  document.getElementById("aiWorkspaceInput")?.focus();
}

async function sendAiWorkspaceQuestion(question) {
  const message = String(question || "").trim().slice(0, 1000);
  if (!message || aiWorkspacePending) return;
  setAiWorkspaceError("");
  appendAiWorkspaceMessage("user", message);
  appState.data.workspaceMessages.push({ role: "user", content: message });
  const input = document.getElementById("aiWorkspaceInput");
  if (input) input.value = "";
  setAiWorkspaceLoading(true);
  const conversation = document.getElementById("aiWorkspaceConversation");
  const loading = workspaceElement("div", "ai-workspace-loading");
  loading.append(workspaceElement("span", "material-symbols-rounded", "progress_activity"), workspaceElement("span", "", "Reviewing verified PartyShop records..."));
  conversation?.append(loading);
  try {
    const response = await fetchJson(API.aiWorkspaceQuery, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    loading.remove();
    const answer = String(response?.answer || "AI Workspace couldn't complete that request right now.").slice(0, 4000);
    const blocks = Array.isArray(response?.blocks) ? response.blocks : [];
    appendAiWorkspaceMessage("assistant", answer, blocks);
    appState.data.workspaceMessages.push({ role: "assistant", content: answer, blocks });
  } catch (error) {
    loading.remove();
    setAiWorkspaceError(error.message || "AI Workspace couldn't complete that request right now.");
  } finally {
    setAiWorkspaceLoading(false);
    document.getElementById("aiWorkspaceInput")?.focus();
  }
}

async function clearAiWorkspace() {
  if (aiWorkspacePending) return;
  setAiWorkspaceError("");
  try {
    await fetchJson(API.aiWorkspaceContext, { method: "DELETE" });
    Object.keys(appState.charts).filter(id => id.startsWith("aiWorkspaceChart")).forEach(destroyChart);
    appState.data.workspaceMessages = [];
    const conversation = document.getElementById("aiWorkspaceConversation");
    if (conversation) {
      conversation.replaceChildren();
      conversation.append(createAiWorkspaceEmptyState("Conversation cleared", "Ask another verified operational question when you're ready."));
    }
    showToast("AI Workspace conversation cleared.", "success");
  } catch (error) {
    setAiWorkspaceError(error.message || "Unable to clear the Workspace conversation.");
  }
}

function setupAiWorkspace() {
  document.getElementById("aiWorkspaceForm")?.addEventListener("submit", event => {
    event.preventDefault();
    sendAiWorkspaceQuestion(document.getElementById("aiWorkspaceInput")?.value);
  });
  document.getElementById("aiWorkspaceInput")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendAiWorkspaceQuestion(event.currentTarget.value);
    }
  });
  document.getElementById("aiWorkspaceClear")?.addEventListener("click", clearAiWorkspace);
  document.getElementById("aiWorkspaceConversation")?.addEventListener("click", event => {
    const button = event.target.closest("[data-workspace-question]");
    if (button) sendAiWorkspaceQuestion(button.dataset.workspaceQuestion);
  });
}
