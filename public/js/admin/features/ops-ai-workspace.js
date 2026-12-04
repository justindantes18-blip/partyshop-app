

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
const AI_WORKSPACE_PROVENANCE_SOURCES = new Set([
  "Bookings", "Transactions", "Sales Orders", "Rental Assets",
  "Inventory", "Packages", "Services", "AI Business Insights"
]);
const AI_WORKSPACE_STARTERS = Object.freeze([
  "What bookings need attention?",
  "What inventory is low or unavailable?",
  "Compare bookings this year with last year.",
  "Compare revenue this year with the same period last year.",
  "Show monthly revenue for this year.",
  "Compare package and Sales Order revenue this year.",
  "Which packages generated the most collected revenue this year?",
  "Which services were booked most this year?",
  "Explain the latest AI Business Insights."
]);
let aiWorkspacePending = false;
let aiWorkspaceChartSequence = 0;
const AI_WORKSPACE_VOICE_MAX_MS = 60 * 1000;
const AI_WORKSPACE_VOICE_MAX_BYTES = 10 * 1024 * 1024;
let aiWorkspaceVoiceState = "idle";
let aiWorkspaceVoiceController = null;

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

function aiWorkspaceVoiceIsBusy() {
  return Boolean(aiWorkspaceVoiceController?.isBusy());
}

function syncAiWorkspaceComposerState() {
  const input = document.getElementById("aiWorkspaceInput");
  const send = document.getElementById("aiWorkspaceSend");
  const clear = document.getElementById("aiWorkspaceClear");
  const microphone = document.getElementById("aiWorkspaceMicrophone");
  const voiceBusy = aiWorkspaceVoiceIsBusy();

  if (input) input.disabled = aiWorkspacePending;
  if (send) {
    send.disabled = aiWorkspacePending || voiceBusy;
    const label = send.querySelector("span:last-child");
    if (label) label.textContent = aiWorkspacePending ? "Thinking..." : "Send";
  }
  if (clear) clear.disabled = aiWorkspacePending;
  if (microphone) {
    microphone.disabled = aiWorkspacePending ||
      aiWorkspaceVoiceState === "requesting" ||
      aiWorkspaceVoiceState === "transcribing";
  }
}

function setAiWorkspaceLoading(isLoading) {
  aiWorkspacePending = Boolean(isLoading);
  syncAiWorkspaceComposerState();
}

function setAiWorkspaceVoiceUi({ state = "idle", message = "" } = {}) {
  aiWorkspaceVoiceState = state;
  const microphone = document.getElementById("aiWorkspaceMicrophone");
  const icon = microphone?.querySelector(".material-symbols-rounded");
  const status = document.getElementById("aiWorkspaceVoiceStatus");
  const recording = state === "recording";
  const transcribing = state === "transcribing";
  const requesting = state === "requesting";

  if (microphone) {
    microphone.classList.toggle("is-recording", recording);
    microphone.classList.toggle("is-transcribing", transcribing || requesting);
    microphone.setAttribute("aria-pressed", String(recording));
    microphone.setAttribute(
      "aria-label",
      recording
        ? "Stop recording"
        : transcribing
          ? "Transcribing recording"
          : "Record a question to transcribe"
    );
  }

  if (icon) {
    icon.textContent = recording
      ? "stop"
      : transcribing || requesting
        ? "progress_activity"
        : "mic";
  }

  if (status) {
    status.className = `ai-workspace-voice-status is-${state}`;
    status.textContent = state === "error" ? "" : String(message || "");
    status.hidden = !status.textContent;
  }

  if (state === "error") {
    setAiWorkspaceError(message);
  }

  syncAiWorkspaceComposerState();
}

function insertAiWorkspaceTranscript(transcript) {
  const input = document.getElementById("aiWorkspaceInput");
  if (!input) return;

  const text = String(transcript || "").trim();
  const maximumLength = Number(input.maxLength) > 0 ? Number(input.maxLength) : 1000;
  const wasTruncated = text.length > maximumLength;
  input.value = text.slice(0, maximumLength);
  input.dispatchEvent(new Event("input", { bubbles: true }));

  if (wasTruncated) {
    setAiWorkspaceError(
      `The transcript exceeded ${maximumLength.toLocaleString()} characters. The first ${maximumLength.toLocaleString()} characters were inserted for review.`
    );
  } else {
    setAiWorkspaceError("");
  }

  input.focus();
}

async function requestAiWorkspaceTranscription({ endpoint, formData, signal }) {
  try {
    return await fetchJson(endpoint, {
      method: "POST",
      body: formData,
      signal
    });
  } catch (error) {
    const safeStatuses = new Set([400, 403, 413, 415, 422, 429, 503]);
    const safeMessage = safeStatuses.has(Number(error?.status))
      ? String(error?.message || "").trim()
      : "";
    const voiceError = new Error(
      safeMessage || "Voice transcription is temporarily unavailable. Please try again."
    );
    voiceError.userSafe = true;
    throw voiceError;
  }
}

function getAiWorkspaceVoiceController() {
  if (aiWorkspaceVoiceController) return aiWorkspaceVoiceController;

  const voice = globalThis.PartyShopVoiceTranscription;
  if (!voice?.createController) return null;

  aiWorkspaceVoiceController = voice.createController({
    endpoint: API.aiWorkspaceTranscribe,
    maxDurationMs: AI_WORKSPACE_VOICE_MAX_MS,
    maxBytes: AI_WORKSPACE_VOICE_MAX_BYTES,
    request: requestAiWorkspaceTranscription,
    onStateChange: setAiWorkspaceVoiceUi,
    onTranscript: insertAiWorkspaceTranscript
  });

  return aiWorkspaceVoiceController;
}

function cancelAiWorkspaceVoiceInput() {
  if (aiWorkspaceVoiceController) {
    aiWorkspaceVoiceController.cancel();
  } else {
    setAiWorkspaceVoiceUi({ state: "idle" });
  }
}

function toggleAiWorkspaceVoiceInput() {
  if (aiWorkspacePending) return;

  const controller = getAiWorkspaceVoiceController();
  if (!controller) {
    setAiWorkspaceVoiceUi({
      state: "error",
      message: "Voice input is not supported in this browser."
    });
    return;
  }

  if (!controller.isBusy()) setAiWorkspaceError("");
  controller.toggle();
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
  const bookingId = Number(block.evidence?.bookingId || 0);
  const bookingCode = String(block.evidence?.bookingCode || "").toUpperCase();
  const hasBookingReference = page === "bookings" && Number.isInteger(bookingId) && bookingId > 0 && /^BK-[A-Z0-9-]{1,36}$/.test(bookingCode);
  const button = workspaceElement("button", "btn-secondary small ai-workspace-nav", String(block.label || "Open management page").slice(0, 60));
  button.type = "button";
  button.prepend(workspaceElement("span", "material-symbols-rounded", "open_in_new"));
  button.addEventListener("click", () => {
    if (hasBookingReference && typeof handleAiRiskNavigation === "function") {
      handleAiRiskNavigation({ targetPage: "bookings", evidence: { bookingId, bookingCode } });
      return;
    }
    showPage(page);
  });
  host.append(button);
}

function renderAiWorkspaceBlocks(blocks, host) {
  (Array.isArray(blocks) ? blocks : []).slice(0, 9).forEach(block => {
    if (!block || typeof block !== "object") return;
    if (block.type === "card") renderAiWorkspaceCard(block, host);
    if (block.type === "table") renderAiWorkspaceTable(block, host);
    if (block.type === "chart") renderAiWorkspaceChart(block, host);
    if (block.type === "navigation") renderAiWorkspaceNavigation(block, host);
  });
}

function renderAiWorkspaceMetadata(metadata, host) {
  if (!metadata || typeof metadata !== "object") return;
  const sources = (Array.isArray(metadata.sources) ? metadata.sources : [])
    .filter(source => AI_WORKSPACE_PROVENANCE_SOURCES.has(source))
    .slice(0, 8);
  if (!sources.length) return;
  const sourceText = sources.length > 1
    ? `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}`
    : sources[0];
  const freshness = String(metadata.freshness || "");
  const asOf = formatDateTime(metadata.data_as_of, "");
  const snapshotAsOf = formatDateTime(metadata.snapshot_data_as_of, "");
  const label = freshness === "snapshot" ? "Saved insight" : "Verified data";
  const timing = freshness === "snapshot"
    ? (asOf ? `Generated ${asOf}` : "")
    : (asOf ? `As of ${asOf}` : "");
  const mixedSnapshot = freshness === "mixed" && snapshotAsOf
    ? `Saved insight generated ${snapshotAsOf}`
    : "";
  const text = [label, `Based on ${sourceText}`, timing, mixedSnapshot].filter(Boolean).join(" · ");
  host.append(workspaceElement("small", "ai-workspace-result-meta", text));
}

function renderAiWorkspaceAnswer(content, host) {
  const wrapper = workspaceElement("div", "ai-workspace-answer");
  const lines = String(content || "").slice(0, 4000).split(/\r?\n/);
  let list = null;
  let nestedList = null;
  let parentItem = null;

  const resetList = () => {
    list = null;
    nestedList = null;
    parentItem = null;
  };

  lines.forEach(line => {
    const bullet = line.match(/^(\s*)[-*]\s+(.+)$/);
    if (bullet) {
      const nested = bullet[1].length >= 2 && parentItem;
      if (!list) {
        list = workspaceElement("ul", "ai-workspace-answer-list");
        wrapper.append(list);
      }
      if (nested) {
        if (!nestedList) {
          nestedList = workspaceElement("ul", "ai-workspace-answer-list is-nested");
          parentItem.append(nestedList);
        }
        nestedList.append(workspaceElement("li", "", bullet[2]));
        return;
      }
      parentItem = workspaceElement("li", "", bullet[2]);
      list.append(parentItem);
      nestedList = null;
      return;
    }

    if (!line.trim()) {
      resetList();
      return;
    }

    resetList();
    wrapper.append(workspaceElement("p", "", line));
  });

  host.append(wrapper);
}

function appendAiWorkspaceMessage(role, content, blocks = [], metadata = null, answerKind = "") {
  const conversation = document.getElementById("aiWorkspaceConversation");
  if (!conversation) return;
  document.getElementById("aiWorkspaceEmpty")?.remove();
  const message = workspaceElement("article", `ai-workspace-message is-${role}`);
  const badge = workspaceElement("span", "ai-workspace-message-icon material-symbols-rounded", role === "user" ? "person" : "smart_toy");
  const body = workspaceElement("div", "ai-workspace-message-body");
  body.append(workspaceElement("strong", "", role === "user" ? "You" : "AI Agent"));
  if (role === "assistant" && answerKind === "ai_explanation") {
    body.append(workspaceElement("small", "ai-workspace-answer-kind", "AI explanation"));
  }
  if (role === "assistant") {
    renderAiWorkspaceAnswer(content, body);
  } else {
    body.append(workspaceElement("p", "", String(content || "").slice(0, 4000)));
  }
  if (role === "assistant") renderAiWorkspaceMetadata(metadata, body);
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
  if (!message || aiWorkspacePending || aiWorkspaceVoiceIsBusy()) return;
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
    const answer = String(response?.answer || "AI Agent couldn't complete that request right now.").slice(0, 4000);
    const blocks = Array.isArray(response?.blocks) ? response.blocks : [];
    const metadata = response?.metadata && typeof response.metadata === "object" ? response.metadata : null;
    const answerKind = response?.answer_kind === "ai_explanation" ? "ai_explanation" : "verified_notice";
    appendAiWorkspaceMessage("assistant", answer, blocks, metadata, answerKind);
    appState.data.workspaceMessages.push({ role: "assistant", content: answer, blocks, metadata, answerKind });
  } catch (error) {
    loading.remove();
    setAiWorkspaceError(error.message || "AI Agent couldn't complete that request right now.");
  } finally {
    setAiWorkspaceLoading(false);
    document.getElementById("aiWorkspaceInput")?.focus();
  }
}

async function clearAiWorkspace() {
  cancelAiWorkspaceVoiceInput();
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
    showToast("AI Agent conversation cleared.", "success");
  } catch (error) {
    setAiWorkspaceError(error.message || "Unable to clear the AI Agent conversation.");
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
  document.getElementById("aiWorkspaceMicrophone")?.addEventListener("click", toggleAiWorkspaceVoiceInput);
  document.getElementById("aiWorkspaceConversation")?.addEventListener("click", event => {
    const button = event.target.closest("[data-workspace-question]");
    if (button) sendAiWorkspaceQuestion(button.dataset.workspaceQuestion);
  });
  window.addEventListener("pagehide", cancelAiWorkspaceVoiceInput);
}
