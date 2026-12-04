

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function num(value) {
  return Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPeso(value) {
  return `₱${num(value)}`;
}

function formatCount(value) {
  return Number(value || 0).toLocaleString("en-PH");
}

function parseDateOnlyValue(value) {
  const raw =
    String(value || "").trim();

  const match =
    /^(\d{4})-(\d{2})-(\d{2})$/
      .exec(raw);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const monthIndex =
    Number(match[2]) - 1;
  const day = Number(match[3]);

  const date =
    new Date(
      year,
      monthIndex,
      day
    );

  return (
    date.getFullYear() === year &&
    date.getMonth() === monthIndex &&
    date.getDate() === day
  )
    ? date
    : null;
}

function toDate(value) {
  if (!value) return null;

  const dateOnly =
    parseDateOnlyValue(value);

  if (dateOnly) {
    return dateOnly;
  }

  const businessParser =
    globalThis.PartyShopBusinessTime
      ?.parseInstant;

  if (
    typeof businessParser ===
    "function"
  ) {
    const parsed =
      businessParser(value);

    if (parsed) {
      return parsed;
    }
  }

  const d = new Date(value);

  return Number.isNaN(d.getTime())
    ? null
    : d;
}

function dateKey(value) {
  const raw =
    String(value || "").trim();

  if (
    /^\d{4}-\d{2}-\d{2}$/.test(raw)
  ) {
    return raw;
  }

  const businessDateKey =
    globalThis.PartyShopBusinessTime
      ?.dateKey;

  if (
    typeof businessDateKey ===
    "function"
  ) {
    const key =
      businessDateKey(value);

    if (key) {
      return key;
    }
  }

  const d = toDate(value);

  if (!d) return "";

  const y = d.getFullYear();

  const m =
    String(
      d.getMonth() + 1
    ).padStart(2, "0");

  const day =
    String(
      d.getDate()
    ).padStart(2, "0");

  return `${y}-${m}-${day}`;
}

function endOfMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0);
}

function parseFlexibleDate(value, useEndOfMonth = false) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const iso = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(`${iso}T00:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const yearOnly = raw.match(/^(\d{4})$/);
  if (yearOnly) {
    const year = Number(yearOnly[1]);
    return useEndOfMonth
      ? new Date(year, 11, 31)
      : new Date(year, 0, 1);
  }

  const isoMonthOnly = raw.match(/^(\d{4})-(\d{2})$/);
  if (isoMonthOnly) {
    const year = Number(isoMonthOnly[1]);
    const monthIndex = Number(isoMonthOnly[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) return null;
    return useEndOfMonth
      ? endOfMonth(year, monthIndex)
      : new Date(year, monthIndex, 1);
  }

  const monthOnly = raw.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (monthOnly) {
    const monthName = monthOnly[1];
    const year = Number(monthOnly[2]);
    const parsed = new Date(`${monthName} 1, ${year}`);
    const monthIndex = parsed.getMonth();

    if (Number.isNaN(monthIndex)) return null;

    return useEndOfMonth
      ? endOfMonth(year, monthIndex)
      : new Date(year, monthIndex, 1);
  }

  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? null
    : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function formatDate(value) {
  if (!value) return "—";

  const dateOnly =
    parseDateOnlyValue(value);

  if (dateOnly) {
    return dateOnly
      .toLocaleDateString(
        "en-PH",
        {
          year: "numeric",
          month: "short",
          day: "2-digit"
        }
      );
  }

  const businessFormatter =
    globalThis.PartyShopBusinessTime
      ?.formatDate;

  if (
    typeof businessFormatter ===
    "function"
  ) {
    const formatted =
      businessFormatter(
        value,
        {
          year: "numeric",
          month: "short",
          day: "2-digit"
        }
      );

    if (formatted) {
      return formatted;
    }
  }

  const d = toDate(value);

  if (!d) return "—";

  return d.toLocaleDateString(
    "en-PH",
    {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "short",
      day: "2-digit"
    }
  );
}

function currentMonthYearLabel(date = new Date()) {
  return date.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "long", year: "numeric" });
}

function formatTime(value) {
  if (!value) return "";

  const raw =
    String(value).trim();


  if (/^\d{2}:\d{2}/.test(raw)) {
    const [h, m] =
      raw.split(":").map(Number);

    if (
      !Number.isInteger(h) ||
      !Number.isInteger(m) ||
      h < 0 ||
      h > 23 ||
      m < 0 ||
      m > 59
    ) {
      return "";
    }

    const d =
      new Date(
        Date.UTC(
          2000,
          0,
          1,
          h,
          m
        )
      );

    return d.toLocaleTimeString(
      "en-PH",
      {
        timeZone: "UTC",
        hour: "numeric",
        minute: "2-digit"
      }
    );
  }

  const businessFormatter =
    globalThis.PartyShopBusinessTime
      ?.formatShortTime;

  if (
    typeof businessFormatter ===
    "function"
  ) {
    const formatted =
      businessFormatter(value);

    if (formatted) {
      return formatted;
    }
  }

  const d = toDate(value);

  return d
    ? d.toLocaleTimeString(
        "en-PH",
        {
          timeZone: "Asia/Manila",
          hour: "numeric",
          minute: "2-digit"
        }
      )
    : "";
}

function formatDateTime(
  value,
  fallback = ""
) {
  if (!value) {
    return fallback;
  }

  const date =
    formatDate(value);

  const time =
    formatTime(value);

  if (date === "—") {
    return fallback;
  }

  return time
    ? `${date} ${time}`
    : date;
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function firstValue(obj, keys, fallback = "") {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") return obj[key];
  }
  return fallback;
}

function statusClass(status = "") {
  const s = normalize(status).replaceAll("_", "-");
  if (["paid", "active", "approved", "confirmed", "completed", "success"].includes(s)) return "paid";
  if (["partial", "processing", "quoted", "in-progress", "reviewed"].includes(s)) return "partial";
  if (["pending", "unpaid", "draft", "new"].includes(s)) return "pending";
  if (["cancelled", "canceled", "declined", "rejected", "failed"].includes(s)) return "cancelled";
  if (["low", "low-stock", "warning"].includes(s)) return "low";
  return "blue";
}

function badge(status) {
  const text = String(status || "—").replaceAll("_", " ");
  return `<span class="status ${statusClass(status)}">${esc(text)}</span>`;
}

function isEnabledFlag(value, defaultValue = false) {
  if (value === undefined || value === null || value === "") return Boolean(defaultValue);
  return ["1", "true", "yes", "on"].includes(normalize(value));
}

function boolLabel(value) {
  return isEnabledFlag(value) ? `<span class="yes">Yes</span>` : `<span class="no">No</span>`;
}

function emptyStateMessage(entity = "records", state = "empty") {
  const label = String(entity || "records").trim().toLowerCase() || "records";
  if (state === "filtered") return "No records match your search or filters.";
  if (state === "error") return `Unable to load ${label} right now. Please try again.`;
  return `No ${label} available.`;
}

function emptyRow(colspan, entity = "records", state = "empty") {
  return `<tr><td colspan="${colspan}" class="table-empty"><span class="table-empty-state"><span class="material-symbols-rounded" aria-hidden="true">inbox</span><span>${esc(emptyStateMessage(entity, state))}</span></span></td></tr>`;
}

function formatFileSize(bytes = 0) {
  const size = Number(bytes) || 0;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}

function formatUploadFileSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


const ADMIN_DATE_RANGE_PRESETS = Object.freeze([
  "all",
  "today",
  "this_week",
  "this_month",
  "last_month",
  "this_year",
  "last_year",
  "custom"
]);

function isValidIsoDateKey(value) {
  const raw = String(value || "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function manilaTodayKey(now = new Date()) {
  if (typeof now === "string" && isValidIsoDateKey(now.trim())) {
    return now.trim();
  }
  const businessDate = globalThis.PartyShopBusinessTime?.dateKey?.(now);
  if (isValidIsoDateKey(businessDate)) return businessDate;

  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const map = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
    const formatted = `${map.year}-${map.month}-${map.day}`;
    if (isValidIsoDateKey(formatted)) return formatted;
  } catch {

  }
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function addDaysToIsoKey(isoKey, deltaDays) {
  if (!isValidIsoDateKey(isoKey)) return "";
  const [year, month, day] = isoKey.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + Number(deltaDays || 0)));
  return [
    String(next.getUTCFullYear()).padStart(4, "0"),
    String(next.getUTCMonth() + 1).padStart(2, "0"),
    String(next.getUTCDate()).padStart(2, "0")
  ].join("-");
}

function isoDateDaysInMonth(year, monthNumber) {
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

function isoKeyToLocalCalendarDate(isoKey, useEndOfDay = false) {
  if (!isValidIsoDateKey(isoKey)) return null;
  const [year, month, day] = isoKey.split("-").map(Number);
  return useEndOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
}

function formatDisplayDateFromIsoKey(isoKey, options = { month: "short", day: "numeric", year: "numeric" }) {
  if (!isValidIsoDateKey(isoKey)) return "";
  const [year, month, day] = isoKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-PH", {
    ...options,
    timeZone: "UTC"
  });
}

function formatAdminDateRangeSummary({ mode, preset, startKey, endKey }) {
  if (mode === "all" || preset === "all") return "All recorded dates";
  if (!startKey || !endKey) return "";
  if (mode === "month") {
    return formatDisplayDateFromIsoKey(startKey, { month: "long", year: "numeric" });
  }
  if (startKey === endKey) {
    return formatDisplayDateFromIsoKey(startKey, { month: "short", day: "numeric", year: "numeric" });
  }
  return `${formatDisplayDateFromIsoKey(startKey, { month: "short", day: "numeric", year: "numeric" })} – ${formatDisplayDateFromIsoKey(endKey, { month: "short", day: "numeric", year: "numeric" })}`;
}

function normalizeAdminDatePresetValue(value) {
  const normalized = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized) return "";
  if (normalized === "all_dates") return "all";
  return ADMIN_DATE_RANGE_PRESETS.includes(normalized) ? normalized : "";
}

function resolveAdminDatePresetRange(preset, now = new Date()) {
  const normalized = normalizeAdminDatePresetValue(preset);
  if (!normalized || normalized === "custom") return null;

  if (normalized === "all") {
    return {
      valid: true,
      mode: "all",
      preset: "all",
      startKey: "",
      endKey: "",
      start: null,
      end: null,
      summary: "All recorded dates"
    };
  }

  const todayKey = manilaTodayKey(now);
  if (!todayKey) return null;

  const [year, month, day] = todayKey.split("-").map(Number);
  const pad = (value) => String(value).padStart(2, "0");
  let mode = "range";
  let startKey = todayKey;
  let endKey = todayKey;

  if (normalized === "today") {
    mode = "date";
  } else if (normalized === "this_week") {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    startKey = addDaysToIsoKey(todayKey, mondayOffset);
    endKey = addDaysToIsoKey(startKey, 6);
    mode = "range";
  } else if (normalized === "this_month") {
    mode = "month";
    startKey = `${year}-${pad(month)}-01`;
    endKey = `${year}-${pad(month)}-${pad(isoDateDaysInMonth(year, month))}`;
  } else if (normalized === "last_month") {
    mode = "month";
    const targetMonth = month === 1 ? 12 : month - 1;
    const targetYear = month === 1 ? year - 1 : year;
    startKey = `${targetYear}-${pad(targetMonth)}-01`;
    endKey = `${targetYear}-${pad(targetMonth)}-${pad(isoDateDaysInMonth(targetYear, targetMonth))}`;
  } else if (normalized === "this_year") {
    mode = "year";
    startKey = `${year}-01-01`;
    endKey = `${year}-12-31`;
  } else if (normalized === "last_year") {
    mode = "year";
    startKey = `${year - 1}-01-01`;
    endKey = `${year - 1}-12-31`;
  }

  return {
    valid: true,
    mode,
    preset: normalized,
    startKey,
    endKey,
    start: isoKeyToLocalCalendarDate(startKey, false),
    end: isoKeyToLocalCalendarDate(endKey, true),
    summary: formatAdminDateRangeSummary({ mode, preset: normalized, startKey, endKey })
  };
}

function getDateRangeControlElements(prefix) {
  if (typeof document === "undefined") return {};
  return {
    select: document.getElementById(`${prefix}DateFilter`),
    customGroup: document.getElementById(`${prefix}DateCustomGroup`),
    fromInput: document.getElementById(`${prefix}DateFrom`),
    toInput: document.getElementById(`${prefix}DateTo`),
    summaryEl: document.getElementById(`${prefix}DateSummary`),
    errorEl: document.getElementById(`${prefix}DateError`)
  };
}

function resolveDateRangeControlState(prefix, { defaultPreset = "all", now = new Date() } = {}) {
  const { select, fromInput, toInput } = getDateRangeControlElements(prefix);
  const rawValue = String(select?.value || defaultPreset).trim() || defaultPreset;
  const preset = normalizeAdminDatePresetValue(rawValue);

  if (preset && preset !== "custom") {
    return resolveAdminDatePresetRange(preset, now);
  }

  if (preset === "custom") {
    const rawFrom = String(fromInput?.value || "").trim();
    const rawTo = String(toInput?.value || "").trim();

    if (!rawFrom && !rawTo) {
      return {
        valid: false,
        incomplete: true,
        preset: "custom",
        fromKey: "",
        toKey: "",
        summary: "Select From Date and To Date",
        error: "Please select both From Date and To Date for a custom range."
      };
    }

    if (!rawFrom || !rawTo) {
      return {
        valid: false,
        incomplete: true,
        preset: "custom",
        fromKey: rawFrom,
        toKey: rawTo,
        summary: "Select both From Date and To Date",
        error: "Please select both From Date and To Date for a custom range."
      };
    }

    if (!isValidIsoDateKey(rawFrom) || !isValidIsoDateKey(rawTo)) {
      return {
        valid: false,
        invalidDate: true,
        preset: "custom",
        fromKey: rawFrom,
        toKey: rawTo,
        summary: "Invalid custom date",
        error: "Please choose valid calendar dates for From Date and To Date."
      };
    }

    if (rawFrom > rawTo) {
      return {
        valid: false,
        reversed: true,
        preset: "custom",
        fromKey: rawFrom,
        toKey: rawTo,
        summary: "Invalid date range",
        error: "From Date cannot be later than To Date."
      };
    }

    const mode = rawFrom === rawTo ? "date" : "range";
    return {
      valid: true,
      mode,
      preset: "custom",
      startKey: rawFrom,
      endKey: rawTo,
      start: isoKeyToLocalCalendarDate(rawFrom, false),
      end: isoKeyToLocalCalendarDate(rawTo, true),
      summary: formatAdminDateRangeSummary({ mode, preset: "custom", startKey: rawFrom, endKey: rawTo })
    };
  }

  return resolveAdminDatePresetRange(defaultPreset, now);
}

function syncDateRangeControlUi(
  prefix,
  {
    defaultPreset = "all",
    showIncompleteError = false,
    notifyInvalid = false,
    focusCustom = false
  } = {}
) {
  const {
    select,
    customGroup,
    fromInput,
    toInput,
    summaryEl,
    errorEl
  } = getDateRangeControlElements(prefix);
  const state = resolveDateRangeControlState(prefix, { defaultPreset });
  const isCustom = state?.preset === "custom" || select?.value === "custom";

  if (customGroup) customGroup.hidden = !isCustom;

  const shouldShowError = Boolean(
    state &&
      !state.valid &&
      (!state.incomplete || showIncompleteError)
  );
  const errorMessage = shouldShowError ? state.error : "";

  if (errorEl) {
    errorEl.textContent = errorMessage;
    errorEl.hidden = !errorMessage;
  }

  [fromInput, toInput].forEach((input) => {
    if (!input) return;
    if (errorMessage) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  });

  if (summaryEl) {
    summaryEl.textContent = state?.summary || "";
    summaryEl.hidden = !state?.summary;
  }

  if (focusCustom && isCustom && fromInput && !fromInput.value) {
    fromInput.focus();
  }

  if (errorMessage && notifyInvalid && typeof showToast === "function") {
    showToast(errorMessage, "error");
  }

  return state;
}
