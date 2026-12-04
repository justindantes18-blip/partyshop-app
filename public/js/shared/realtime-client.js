(function initializePartyShopRealtime(global) {
  const DEFAULT_EVENT_NAMES = Object.freeze([
    "business_closures.changed",
    "notification.created",
    "notification.updated",
    "booking.created",
    "booking.updated",
    "booking.status_changed",
    "booking.cancellation_requested",
    "booking.cancellation_updated",
    "payment.updated",
    "custom_request.created",
    "custom_request.updated",
    "custom_request.message_created",
    "sales_order.created",
    "sales_order.updated",
    "sales_order.payment_updated"
  ]);

  const BACKOFFICE_EVENT_NAMES = Object.freeze([
    ...DEFAULT_EVENT_NAMES,
    "booking_conflict.invalidated"
  ]);

  function safeEventPayload(event) {
    try {
      const payload = JSON.parse(String(event?.data || "{}"));
      return payload && typeof payload === "object" && !Array.isArray(payload)
        ? payload
        : {};
    } catch {
      return {};
    }
  }

  function createClient({
    endpoint = "/api/realtime/events",
    eventNames = DEFAULT_EVENT_NAMES,
    dispatchEventName = "partyshop:realtime"
  } = {}) {
    let eventSource = null;
    let ownerKey = "";
    let hasOpened = false;

    function stop() {
      eventSource?.close();
      eventSource = null;
      ownerKey = "";
      hasOpened = false;
    }

    function start(nextOwnerKey) {
      const normalizedOwnerKey = String(nextOwnerKey || "").trim();
      if (!normalizedOwnerKey || typeof global.EventSource !== "function") {
        stop();
        return null;
      }

      if (eventSource && ownerKey === normalizedOwnerKey) return eventSource;
      stop();
      ownerKey = normalizedOwnerKey;
      eventSource = new global.EventSource(endpoint);

      eventSource.addEventListener("open", () => {
        if (hasOpened) {
          document.dispatchEvent(new CustomEvent(
            "partyshop:realtime-resync"
          ));
        }
        hasOpened = true;
      });

      eventNames.forEach(type => {
        eventSource.addEventListener(type, event => {
          document.dispatchEvent(new CustomEvent(dispatchEventName, {
            detail: {
              type,
              payload: safeEventPayload(event)
            }
          }));
        });
      });

      return eventSource;
    }

    global.addEventListener?.("beforeunload", stop, { once: true });

    return {
      start,
      stop,
      isConnected() {
        return Boolean(eventSource);
      }
    };
  }

  function createDebouncedTask(task, delayMs = 180) {
    let timer = null;
    let running = false;
    let queued = false;

    async function run() {
      timer = null;
      if (running) {
        queued = true;
        return;
      }

      running = true;
      try {
        await task();
      } finally {
        running = false;
        if (queued) {
          queued = false;
          schedule();
        }
      }
    }

    function schedule() {
      global.clearTimeout(timer);
      timer = global.setTimeout(run, delayMs);
    }

    schedule.cancel = () => {
      global.clearTimeout(timer);
      timer = null;
      queued = false;
    };

    return schedule;
  }

  global.PartyShopRealtime = Object.freeze({
    DEFAULT_EVENT_NAMES,
    BACKOFFICE_EVENT_NAMES,
    createClient,
    createDebouncedTask
  });
})(window);
