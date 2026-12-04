

let chatOpen = false;
let chatInitialized = false;
let chatBusy = false;
let customerChatResetPromise = null;

const CUSTOMER_CHAT_RECORDING_MAX_MS =
  60 * 1000;
const CUSTOMER_CHAT_RECORDING_MAX_BYTES =
  10 * 1024 * 1024;

let customerChatVoiceState = "idle";
let customerChatVoiceController = null;

function formatCustomerChatRecordingTime(
  elapsedMs = 0
) {
  const totalSeconds = Math.min(
    60,
    Math.max(
      0,
      Math.floor(elapsedMs / 1000)
    )
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function setCustomerChatVoiceUi(
  state = "idle",
  message = ""
) {
  customerChatVoiceState = state;

  const button =
    document.getElementById(
      "chat-microphone"
    );

  const icon =
    button?.querySelector(
      ".material-symbols-rounded"
    );

  const status =
    document.getElementById(
      "chat-recording-status"
    );

  const recording =
    state === "recording";
  const transcribing =
    state === "transcribing";
  const requesting =
    state === "requesting";

  if (button) {
    button.classList.toggle(
      "is-recording",
      recording
    );

    button.setAttribute(
      "aria-pressed",
      String(recording)
    );

    button.setAttribute(
      "aria-label",
      recording
        ? "Stop recording"
        : transcribing
          ? "Transcribing recording"
          : "Record a message to transcribe"
    );

    button.disabled =
      requesting ||
      transcribing ||
      (chatBusy && !recording);
  }

  if (icon) {
    icon.textContent =
      recording
        ? "stop"
        : transcribing || requesting
          ? "progress_activity"
          : "mic";
  }

  if (status) {
    status.className =
      `chat-recording-status is-${state}`;

    status.textContent =
      String(message || "");

    status.hidden =
      !status.textContent;
  }
}

function customerChatVoiceLibrary() {
  return globalThis.PartyShopVoiceTranscription || null;
}

function cancelCustomerChatRecording() {
  if (customerChatVoiceController) {
    customerChatVoiceController.cancel();
  } else {
    setCustomerChatVoiceUi("idle");
  }
}

function releaseCustomerChatMicrophone() {
  cancelCustomerChatRecording();
}

function customerChatRecorderMimeType() {
  return customerChatVoiceLibrary()?.supportedMimeType() || "";
}

function customerChatAudioFilename(mimeType = "") {
  return customerChatVoiceLibrary()?.recordingFilename(mimeType) || "voice-input.webm";
}

function customerChatMicrophoneErrorMessage(error) {
  return customerChatVoiceLibrary()?.microphoneErrorMessage(error) ||
    "The microphone could not start. Please try again.";
}

function insertCustomerChatTranscript(transcript) {
  const input = document.getElementById("chat-input");
  if (!input) return;

  input.value = String(transcript || "").trim();
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

function getCustomerChatVoiceController() {
  if (customerChatVoiceController) return customerChatVoiceController;

  const voice = customerChatVoiceLibrary();
  if (!voice?.createController) return null;

  customerChatVoiceController = voice.createController({
    endpoint: "/api/ai/chatbot/transcribe",
    maxDurationMs: CUSTOMER_CHAT_RECORDING_MAX_MS,
    maxBytes: CUSTOMER_CHAT_RECORDING_MAX_BYTES,
    onStateChange: ({ state, message }) => setCustomerChatVoiceUi(state, message),
    onTranscript: insertCustomerChatTranscript
  });

  return customerChatVoiceController;
}

function transcribeCustomerChatRecording(blob) {
  const controller = getCustomerChatVoiceController();
  if (!controller) {
    setCustomerChatVoiceUi("error", "Voice input is not supported in this browser.");
    return Promise.resolve();
  }
  return controller.transcribe(blob);
}

function stopCustomerChatRecording() {
  getCustomerChatVoiceController()?.stop();
}

function startCustomerChatRecording() {
  if (chatBusy) return Promise.resolve(false);

  const controller = getCustomerChatVoiceController();
  if (!controller) {
    setCustomerChatVoiceUi("error", "Voice input is not supported in this browser.");
    return Promise.resolve(false);
  }

  return controller.start();
}

function toggleCustomerChatRecording() {
  if (chatBusy && customerChatVoiceState !== "recording") return;

  const controller = getCustomerChatVoiceController();
  if (!controller) {
    setCustomerChatVoiceUi("error", "Voice input is not supported in this browser.");
    return;
  }

  controller.toggle();
}

function showChatbotFab() {
  const fab = document.getElementById("chatbot-fab");
  if (!fab) return;

  if (isTransactionalCustomerUiActive()) {
    hideChatbot();
    return;
  }

  fab.classList.toggle("show", !chatOpen);
}

function hideChatbot() {
  const fab = document.getElementById("chatbot-fab");
  const panel = document.getElementById("chatbot-panel");

  if (fab) {
    fab.classList.remove("show");
  }

  if (panel) {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  }
  cancelCustomerChatRecording();
  chatOpen = false;
}

function isTransactionalCustomerUiActive() {
  const customerCheckoutOpen = document.getElementById("view-customer")?.classList.contains("active")
    && Boolean(document.querySelector(".party-checkout-page"));
  return Boolean(
    document.getElementById("cart-sidebar")?.classList.contains("open")
    || Boolean(document.querySelector(".modal-overlay.open"))
    || document.getElementById("service-image-viewer")?.classList.contains("open")
    || document.getElementById("custom-alert")?.classList.contains("open")
    || document.getElementById("confirm-modal")?.classList.contains("open")
    || customerCheckoutOpen
  );
}

function syncTransactionalChatbotVisibility() {
  if (isTransactionalCustomerUiActive()) {
    hideChatbot();
    return;
  }
  if (document.getElementById("view-customer")?.classList.contains("active") || document.getElementById("view-guest")?.classList.contains("active")) {
    showChatbotFab();
  }
}

window.addEventListener("resize", syncTransactionalChatbotVisibility);

function clearChatbotMessages() {
  const msgs = document.getElementById("chat-messages");
  const quick = document.getElementById("chat-quick");
  const input = document.getElementById("chat-input");

  if (msgs) msgs.innerHTML = "";
  if (quick) quick.innerHTML = "";
  if (input) input.value = "";

  cancelCustomerChatRecording();

  chatInitialized = false;
  chatBusy = false;
}

function setChatbotOpen(shouldOpen, { clear = false } = {}) {
  const panel = document.getElementById("chatbot-panel");
  const fab = document.getElementById("chatbot-fab");
  if (!panel) return;

  if (shouldOpen && isTransactionalCustomerUiActive()) return;
  if (shouldOpen) closeAllDrops();
  chatOpen = Boolean(shouldOpen);
  panel.classList.toggle("open", chatOpen);
  panel.setAttribute("aria-hidden", String(!chatOpen));
  if (fab) {
    fab.classList.toggle("show", !chatOpen);
  }

  if (chatOpen && !chatInitialized) initChat();
  if (chatOpen) requestAnimationFrame(() => document.getElementById("chat-input")?.focus());
  if (!chatOpen) cancelCustomerChatRecording();
  if (!chatOpen && clear) clearChatbotMessages();
}

function toggleChatbot() {
  setChatbotOpen(!chatOpen);
}

function minimizeChatbot() {
  setChatbotOpen(false);
}

function resetCustomerChatSession() {
  if (customerChatResetPromise) {
    return customerChatResetPromise;
  }

  customerChatResetPromise = fetch(
    "/api/chatbot/reset",
    {
      method: "POST",
      credentials: "same-origin"
    }
  )
    .then(async response => {
      if (response.ok) {
        return true;
      }

      const data = await response
        .json()
        .catch(() => ({}));

      throw new Error(
        data?.message ||
        "The assistant conversation could not be reset."
      );
    })
    .catch(error => {
      console.warn(
        "Customer chatbot reset failed:",
        error
      );

      return false;
    })
    .finally(() => {
      customerChatResetPromise = null;
    });

  return customerChatResetPromise;
}

function closeChatbot() {
  setChatbotOpen(
    false,
    {
      clear: true
    }
  );

  void resetCustomerChatSession();
}

function initChat() {
  chatInitialized = true;

  const msgs = document.getElementById("chat-messages");
  if (!msgs) return;

  msgs.innerHTML = "";

  const title = document.createElement("div");
  title.className = "chat-faq-title";
  title.innerHTML = `
    <div class="chat-faq-kicker">FAQs</div>
    <div class="chat-faq-subtitle">Common questions about booking and party services</div>
  `;
  msgs.appendChild(title);

  appendCustomerChatText(
    "bot",
    "Hi! I'm Yus Party Assistant. I can explain booking, verified payments, receipts, AI planning tools, custom requests, cancellations, and refund procedures. I provide guidance only and cannot complete transactions or change records."
  );

  buildChatQuickButtons();
}

function buildChatQuickButtons() {
  const quick = document.getElementById("chat-quick");
  if (!quick) return;

  const isCustomer = Boolean(getLoggedInCustomer());

  const buttons = isCustomer
    ? [
        "How do I book a package?",
        "Estimate my event budget",
        "Build a custom package",
        "Where is my payment status?",
        "View my orders and receipts",
        "How do I request a cancellation or refund?",
        "Where are my custom requests?"
      ]
    : [
        "How do I book a package?",
        "Estimate my event budget",
        "Browse Packages",
        "What payment options are available?",
        "How do cancellations and refunds work?"
      ];

  quick.innerHTML = buttons
    .map(text => `<button type="button" class="chat-quick-btn" data-csp-click="chatQuick" data-csp-arg-0="${text}" data-csp-arg-0-kind="string">${text}</button>`)
    .join("");

  quick.hidden = false;
}








function appendCustomerChatText(
  sender,
  text,
  extraClass = ""
) {
  const messages =
    document.getElementById(
      "chat-messages"
    );

  if (!messages) return null;

  const row =
    document.createElement("div");

  row.className = [
    "chat-msg",
    sender === "user"
      ? "user"
      : "bot",
    extraClass
  ]
    .filter(Boolean)
    .join(" ");

if (sender !== "user") {
  const icon =
    document.createElement("div");

  icon.className =
    "chat-bot-icon";

  const image =
    document.createElement("img");

  image.className =
    "chatbot-logo-image";

  image.src =
    "./images/yus-party-assistant.png";

  image.alt = "";

  image.setAttribute(
    "aria-hidden",
    "true"
  );

  icon.appendChild(image);
  row.appendChild(icon);
}

  const bubble =
    document.createElement("div");

  bubble.className =
    "chat-bubble";

  bubble.textContent =
    String(text || "");

  row.appendChild(bubble);
  messages.appendChild(row);

  messages.scrollTop =
    messages.scrollHeight;

  return row;
}

function appendCustomerChatLoading() {
  const row =
    appendCustomerChatText(
      "bot",
      "Checking the latest PartyShop information…",
      "chat-msg-loading"
    );

  const bubble =
    row?.querySelector(
      ".chat-bubble"
    );

  if (bubble) {
    bubble.setAttribute(
      "aria-live",
      "polite"
    );
  }

  return row;
}

function formatCustomerChatPrice(
  value
) {
  const amount =
    Number(value);

  if (!Number.isFinite(amount)) {
    return "";
  }

  return new Intl.NumberFormat(
    "en-PH",
    {
      style: "currency",
      currency: "PHP",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }
  ).format(amount);
}

function appendCustomerChatCards(
  cards = []
) {
  const messages =
    document.getElementById(
      "chat-messages"
    );

  if (
    !messages ||
    !Array.isArray(cards) ||
    !cards.length
  ) {
    return;
  }

  const container =
    document.createElement("div");

  container.className =
    "chat-result-list";

  cards.forEach(card => {
    if (
      !card ||
      typeof card !== "object"
    ) {
      return;
    }

    const article =
      document.createElement(
        "article"
      );

    article.className =
      "chat-result-card";

    if (card.type) {
      article.dataset.type =
        String(card.type);
    }

    if (card.ref) {
      article.dataset.ref =
        String(card.ref);
    }

    const heading =
      document.createElement(
        "div"
      );

    heading.className =
      "chat-result-card-heading";

    const title =
      document.createElement(
        "strong"
      );

    title.className =
      "chat-result-title";

    title.textContent =
      String(
        card.title ||
        "PartyShop option"
      );

    heading.appendChild(title);

    const price =
      formatCustomerChatPrice(
        card.price
      );

    if (price) {
      const priceElement =
        document.createElement(
          "span"
        );

      priceElement.className =
        "chat-result-price";

      priceElement.textContent =
        price;

      heading.appendChild(
        priceElement
      );
    }

    article.appendChild(heading);

    if (card.subtitle) {
      const subtitle =
        document.createElement(
          "p"
        );

      subtitle.className =
        "chat-result-subtitle";

      subtitle.textContent =
        String(card.subtitle);

      article.appendChild(
        subtitle
      );
    }

    if (card.status) {
      const status =
        document.createElement(
          "span"
        );

      status.className =
        "chat-result-status";

      status.textContent =
        String(card.status);

      article.appendChild(status);
    }

    if (
      Array.isArray(card.meta) &&
      card.meta.length
    ) {
      const meta =
        document.createElement(
          "div"
        );

      meta.className =
        "chat-result-meta";

      card.meta
        .filter(Boolean)
        .forEach(value => {
          const item =
            document.createElement(
              "span"
            );

          item.textContent =
            String(value);

          meta.appendChild(item);
        });

      article.appendChild(meta);
    }

    if (card.ref) {
      const askButton =
        document.createElement("button");

      askButton.type = "button";
      askButton.className =
        "chat-result-ask";
      askButton.textContent =
        "Ask about this";

      askButton.addEventListener(
        "click",
        () => {
          const input =
            document.getElementById(
              "chat-input"
            );

          if (!input || chatBusy) {
            return;
          }

          input.value = `Tell me more about ${String(card.title || "this option")}`;
          sendChat(String(card.ref));
        }
      );

      article.appendChild(askButton);
    }

    container.appendChild(article);
  });

  if (!container.children.length) {
    return;
  }

  messages.appendChild(container);

  messages.scrollTop =
    messages.scrollHeight;
}

function openCustomerChatTarget(
  target
) {
  const cleanTarget =
    String(target || "")
      .trim()
      .toLowerCase();

  const customerOnlyTargets =
    new Set([
      "bookings",
      "orders",
      "requests",
      "media"
    ]);

  const isCustomer = Boolean(getLoggedInCustomer());

  if (
    customerOnlyTargets.has(
      cleanTarget
    ) &&
    !isCustomer
  ) {
    if (
      typeof switchView ===
      "function"
    ) {
      switchView(
        "auth",
        "login"
      );
    }

    return;
  }

  if (
    isCustomer &&
    typeof custNav ===
      "function"
  ) {
    custNav(cleanTarget);
    return;
  }

  if (
    typeof showSection ===
    "function"
  ) {
    showSection(
      "guest",
      cleanTarget
    );
  }
}

function openCustomerChatAiTool(
  tab
) {
  const cleanTab =
    tab === "builder"
      ? "builder"
      : "budget";

  const isCustomer = Boolean(getLoggedInCustomer());

  if (
    cleanTab === "builder" &&
    !isCustomer
  ) {
    if (
      typeof switchView ===
      "function"
    ) {
      switchView(
        "auth",
        "login"
      );
    }

    return;
  }

  if (isCustomer) {
    if (
      typeof custNav ===
      "function"
    ) {
      custNav("budget");
    }

    window.setTimeout(() => {
      if (
        typeof switchCustomerAiTab ===
        "function"
      ) {
        switchCustomerAiTab(
          cleanTab
        );
      }
    }, 80);

    return;
  }

  if (
    typeof showSection ===
    "function"
  ) {
    showSection(
      "guest",
      "budget"
    );
  }
}

function handleCustomerChatAction(
  action
) {
  if (
    !action ||
    typeof action !== "object"
  ) {
    return;
  }

  const type =
    String(action.type || "")
      .trim()
      .toLowerCase();

  if (type === "login") {
    if (
      typeof switchView ===
      "function"
    ) {
      switchView(
        "auth",
        "login"
      );
    }

    return;
  }

  if (type === "navigate") {
    openCustomerChatTarget(
      action.target
    );

    return;
  }

  if (
    type ===
    "open_budget_estimator"
  ) {
    openCustomerChatAiTool(
      "budget"
    );

    return;
  }

  if (
    type ===
    "open_custom_package_builder"
  ) {
    openCustomerChatAiTool(
      "builder"
    );
  }
}

function appendCustomerChatActions(
  actions = []
) {
  const messages =
    document.getElementById(
      "chat-messages"
    );

  if (
    !messages ||
    !Array.isArray(actions) ||
    !actions.length
  ) {
    return;
  }

  const container =
    document.createElement("div");

  container.className =
    "chat-response-actions";

  actions.forEach(action => {
    if (
      !action ||
      typeof action !== "object" ||
      !action.label
    ) {
      return;
    }

    const button =
      document.createElement(
        "button"
      );

    button.type = "button";

    button.className =
      "chat-response-action";

    button.textContent =
      String(action.label);

    button.addEventListener(
      "click",
      () => {
        handleCustomerChatAction(
          action
        );
      }
    );

    container.appendChild(button);
  });

  if (!container.children.length) {
    return;
  }

  messages.appendChild(container);

  messages.scrollTop =
    messages.scrollHeight;
}

function setCustomerChatBusy(
  isBusy
) {
  chatBusy =
    Boolean(isBusy);

  const input =
    document.getElementById(
      "chat-input"
    );

  const sendButton =
    document.querySelector(
      "#chatbot-panel .chat-send"
    );

  const voiceButton =
    document.getElementById(
      "chat-microphone"
    );

  if (input) {
    input.disabled =
      chatBusy;

    input.setAttribute(
      "aria-busy",
      chatBusy
        ? "true"
        : "false"
    );
  }

  if (sendButton) {
    sendButton.disabled =
      chatBusy;

    sendButton.setAttribute(
      "aria-busy",
      chatBusy
        ? "true"
        : "false"
    );
  }

  if (voiceButton) {
    voiceButton.disabled =
      customerChatVoiceState ===
        "requesting" ||
      customerChatVoiceState ===
        "transcribing" ||
      (chatBusy &&
        customerChatVoiceState !==
          "recording");
  }
}

async function sendChat(selectedRef = "") {
  const input =
    document.getElementById(
      "chat-input"
    );

  if (
    !input ||
    chatBusy
  ) {
    return;
  }

  const message =
    input.value
      .trim()
      .slice(0, 1200);

  if (!message) {
    return;
  }

  let loadingMessage = null;

  try {
    setCustomerChatBusy(true);


    if (customerChatResetPromise) {
      await customerChatResetPromise;
    }

    appendCustomerChatText(
      "user",
      message
    );

    input.value = "";

    const quick =
      document.getElementById(
        "chat-quick"
      );

    if (quick) {
      quick.hidden = true;
    }

    loadingMessage =
      appendCustomerChatLoading();

    const response =
      await fetch(
        "/api/chatbot/query",
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Content-Type":
              "application/json"
          },

          body:
            JSON.stringify({
              message,
              ...(selectedRef
                ? {
                    selected_ref:
                      String(selectedRef)
                        .trim()
                        .slice(0, 80)
                  }
                : {})
            })
        }
      );

    const data =
      await response
        .json()
        .catch(() => ({}));

    loadingMessage?.remove();
    loadingMessage = null;

    if (!response.ok) {
      throw new Error(
        data?.message ||
        "The assistant could not complete that request."
      );
    }

    appendCustomerChatText(
      "bot",
      data?.reply ||
      "The assistant did not return a response."
    );

    appendCustomerChatCards(
      data?.cards
    );

    appendCustomerChatActions(
      data?.actions
    );
  } catch (error) {
    loadingMessage?.remove();

    console.error(
      "Customer chatbot request failed:",
      error
    );

    appendCustomerChatText(
      "bot",
      error?.message ||
      "The assistant could not connect to the server. Please try again.",
      "chat-msg-error"
    );
  } finally {
    setCustomerChatBusy(false);

    input.focus();
  }
}

function chatQuick(label) {
  const input =
    document.getElementById(
      "chat-input"
    );

  if (
    !input ||
    chatBusy
  ) {
    return;
  }

  input.value =
    String(label || "");

  sendChat();
}
