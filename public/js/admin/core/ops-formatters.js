// Operational stateless formatting and value helpers.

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

function toDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dateKey(value) {
  const d = toDate(value);
  if (!d) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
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
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "2-digit" });
}

function currentMonthYearLabel(date = new Date()) {
  return date.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
}

function formatTime(value) {
  if (!value) return "";
  const raw = String(value);
  if (/^\d{2}:\d{2}/.test(raw)) {
    const [h, m] = raw.split(":").map(Number);
    const d = new Date();
    d.setHours(h, m || 0, 0, 0);
    return d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  }
  const d = toDate(value);
  return d ? d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : "";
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
