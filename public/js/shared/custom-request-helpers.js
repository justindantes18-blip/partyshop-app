(function initializeCustomRequestHelpers(global) {
  "use strict";

  const BUSINESS_TIME_ZONE = "Asia/Manila";
  const SQL_TIMESTAMP_WITHOUT_ZONE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;
  const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

  function parseInstant(value) {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
    }
    if (typeof value === "number") {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const raw = String(value || "").trim();
    if (!raw || DATE_ONLY.test(raw)) return null;

    // The database session is UTC. Legacy SQL DATETIME strings without a
    // suffix therefore represent UTC instants and must be made explicit.
    const normalized = SQL_TIMESTAMP_WITHOUT_ZONE.test(raw)
      ? `${raw.replace(" ", "T")}Z`
      : raw;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatter(options = {}) {
    return new Intl.DateTimeFormat("en-PH", {
      ...options,
      timeZone: BUSINESS_TIME_ZONE
    });
  }

  function formatDate(value, options = { month: "long", day: "numeric", year: "numeric" }) {
    const date = parseInstant(value);
    return date ? formatter(options).format(date) : "";
  }

  function formatShortTime(value) {
    const date = parseInstant(value);
    return date
      ? formatter({ hour: "numeric", minute: "2-digit" }).format(date)
      : "";
  }

  function formatDateTime(value) {
    const date = parseInstant(value);
    return date
      ? formatter({
          month: "short",
          day: "2-digit",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit"
        }).format(date)
      : "";
  }

  function dateKey(value) {
    const date = parseInstant(value);
    if (!date) return "";
    const parts = formatter({ year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date)
      .reduce((result, part) => {
        if (part.type !== "literal") result[part.type] = part.value;
        return result;
      }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function calendarOrdinal(key) {
    const match = String(key || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
  }

  function formatDateSeparator(value, now = new Date()) {
    const messageKey = dateKey(value);
    const todayKey = dateKey(now);
    const messageDay = calendarOrdinal(messageKey);
    const today = calendarOrdinal(todayKey);
    if (messageDay === null || today === null) return "";
    if (messageDay === today) return "Today";
    if (messageDay === today - 1) return "Yesterday";
    return formatDate(value);
  }

  function isTouchOnlyDevice() {
    if (typeof global.matchMedia !== "function") return false;
    return global.matchMedia("(pointer: coarse)").matches &&
      !global.matchMedia("(any-pointer: fine)").matches;
  }

  function shouldSendOnEnter(event) {
    return event?.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      !isTouchOnlyDevice();
  }

  global.PartyShopBusinessTime = Object.freeze({
    timeZone: BUSINESS_TIME_ZONE,
    parseInstant,
    dateKey,
    formatDate,
    formatDateTime,
    formatShortTime,
    formatDateSeparator
  });

  global.PartyShopMessageComposer = Object.freeze({ shouldSendOnEnter });
})(globalThis);
