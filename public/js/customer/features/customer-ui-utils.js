(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CustomerUiUtils = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  const TIME_PICKER_VISIBLE_ROWS = 5;
  function parseLocalDateParts(value = "") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const local = new Date(year, month - 1, day);
    if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== day) return null;
    return { year, month: month - 1, day };
  }

  function parseLocalDate(value = "") {
    const parts = parseLocalDateParts(value);
    return parts
      ? new Date(parts.year, parts.month, parts.day)
      : new Date(Number.NaN);
  }

function formatTimestamp(value = "") {
  if (!value) return "";

  const sharedFormatter =
    globalThis.PartyShopBusinessTime
      ?.formatDateTime;

  if (
    typeof sharedFormatter ===
    "function"
  ) {
    return sharedFormatter(value);
  }

  const raw =
    String(value || "").trim();

  const sqlTimestampWithoutZone =
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;

  const normalized =
    sqlTimestampWithoutZone.test(raw)
      ? `${raw.replace(" ", "T")}Z`
      : raw;

  const timestamp =
    new Date(normalized);

  return Number.isNaN(
    timestamp.getTime()
  )
    ? ""
    : timestamp.toLocaleString(
        "en-PH",
        {
          timeZone: "Asia/Manila",
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "numeric",
          minute: "2-digit"
        }
      );
}

  function toLocalDateValue(year, zeroBasedMonth, day) {
    return `${String(year).padStart(4, "0")}-${String(zeroBasedMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function isDateUnavailable(value, { minDate = "", maxDate = "", disabledDates = [] } = {}) {
    if (!parseLocalDateParts(value)) return true;
    if (minDate && value < minDate) return true;
    if (maxDate && value > maxDate) return true;
    return new Set(disabledDates || []).has(value);
  }

  function normalizeTimeValue(value = "") {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
    if (!match) return "";
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
      ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
      : "";
  }

  function getHalfHourTimeOptions() {
    return Array.from({ length: 48 }, (_, index) => {
      const minutes = index * 30;
      return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    });
  }

  function validateEventDateTimeRange({
    startDate = "",
    startTime = "",
    endDate = "",
    endTime = ""
  } = {}) {
    const normalizedStartTime = normalizeTimeValue(startTime);
    const normalizedEndTime = normalizeTimeValue(endTime);

    if (!parseLocalDateParts(startDate) || !normalizedStartTime) {
      return { ok: false, field: "start", message: "Select the event start date and time." };
    }

    if (!parseLocalDateParts(endDate) || !normalizedEndTime) {
      return { ok: false, field: "end", message: "Select the event end date and time." };
    }

    if (
      endDate < startDate ||
      (endDate === startDate && normalizedEndTime <= normalizedStartTime)
    ) {
      return {
        ok: false,
        field: "end",
        message: "Event end date and time must be later than the event start date and time."
      };
    }

    return { ok: true, field: "", message: "" };
  }

  function deriveEventEndDateTime({ startDate = "", startTime = "", durationHours = 0 } = {}) {
    const parts = parseLocalDateParts(startDate);
    const normalizedStartTime = normalizeTimeValue(startTime);
    const duration = Number(durationHours);
    if (!parts || !normalizedStartTime || !Number.isFinite(duration) || duration <= 0) return null;
    const [hour, minute] = normalizedStartTime.split(":").map(Number);
    const start = new Date(Date.UTC(parts.year, parts.month, parts.day, hour, minute));
    const end = new Date(start.getTime() + Math.round(duration * 60) * 60000);
    return {
      endDate: `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, "0")}-${String(end.getUTCDate()).padStart(2, "0")}`,
      endTime: `${String(end.getUTCHours()).padStart(2, "0")}:${String(end.getUTCMinutes()).padStart(2, "0")}`
    };
  }

  function isReturnableRentalInventory(item = {}) {
    if (!item || typeof item !== "object") return false;
    const itemTypes = [item.item_type, item.configuration?.item_type]
      .map(value => String(value || "").trim().toLowerCase());
    if (itemTypes.some(itemType => ["for_rent", "event_addon"].includes(itemType))) return true;
    return [item.rawItems, item.includedItems]
      .filter(Array.isArray)
      .some(items => items.some(isReturnableRentalInventory));
  }

  function hasReturnableRentalInventory(items = []) {
    return (Array.isArray(items) ? items : []).some(isReturnableRentalInventory);
  }

  function getChoiceInstruction(minimum = 0, maximum = 0) {
    const min = Math.max(0, Number(minimum || 0));
    const configuredMax = Math.max(0, Number(maximum || 0));
    const max = configuredMax > 0 ? Math.max(min, configuredMax) : 0;
    if (max === 0) return min > 0 ? `Choose at least ${min}` : "Optional";
    if (min === max) return min === 1 ? "Choose 1" : `Choose exactly ${min}`;
    if (min === 0) return `Choose up to ${max}`;
    return `Choose ${min}\u2013${max}`;
  }

  function getChoiceGroupState({ selectedCount = 0, minimum = 0, maximum = 0, label = "option" } = {}) {
    const selected = Math.max(0, Number(selectedCount || 0));
    const min = Math.max(0, Number(minimum || 0));
    const configuredMax = Math.max(0, Number(maximum || 0));
    const max = configuredMax > 0 ? Math.max(min, configuredMax) : 0;
    let error = "";
    if (selected < min) {
      const remaining = min - selected;
      error = `Choose ${remaining} more ${label} option${remaining === 1 ? "" : "s"}.`;
    } else if (max > 0 && selected > max) {
      error = `Select only ${max} ${label} option${max === 1 ? "" : "s"}.`;
    }
    return { minimum: min, maximum: max, selectedCount: selected, atMaximum: max > 0 && selected >= max, instruction: getChoiceInstruction(min, max), error };
  }

  function normalizePositiveDurationLimit(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  }

  function getDurationRange({ minimum = null, maximum = null } = {}) {
    const min = normalizePositiveDurationLimit(minimum);
    const maxCandidate = normalizePositiveDurationLimit(maximum);
    const max = maxCandidate != null && (min == null || maxCandidate >= min)
      ? maxCandidate
      : null;
    const hourLabel = value => `${value} ${value === 1 ? "hour" : "hours"}`;
    const text = [
      min != null ? `Minimum ${hourLabel(min)}` : "",
      max != null ? `Maximum ${hourLabel(max)}` : ""
    ].filter(Boolean).join(" \u00b7 ");
    return { minimum: min, maximum: max, text };
  }

  function getCanonicalDuration({ minimum = null, maximum = null, configured = null } = {}) {
    return normalizePositiveDurationLimit(maximum)
      ?? normalizePositiveDurationLimit(configured)
      ?? normalizePositiveDurationLimit(minimum);
  }

  return { TIME_PICKER_VISIBLE_ROWS, parseLocalDateParts, parseLocalDate, formatTimestamp, toLocalDateValue, isDateUnavailable, normalizeTimeValue, getHalfHourTimeOptions, validateEventDateTimeRange, deriveEventEndDateTime, isReturnableRentalInventory, hasReturnableRentalInventory, getChoiceInstruction, getChoiceGroupState, getDurationRange, getCanonicalDuration };
});
