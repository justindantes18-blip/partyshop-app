const {
  normalizeCheckoutEventTypeKey
} = require("../../utils/checkout/checkout-event-type");

const PACKAGE_EVENT_TYPE_LABELS = Object.freeze([
  "Birthday",
  "Wedding",
  "Debut",
  "Christening / Baptism",
  "Corporate",
  "Graduation",
  "Anniversary",
  "Kids Party",
  "Others"
]);

const PACKAGE_EVENT_TYPE_ALIASES = new Map([
  ["birthday", "Birthday"],
  ["wedding", "Wedding"],
  ["debut", "Debut"],
  ["baptism", "Christening / Baptism"],
  ["christening", "Christening / Baptism"],
  ["christening baptism", "Christening / Baptism"],
  ["baptism christening", "Christening / Baptism"],
  ["corporate", "Corporate"],
  ["graduation", "Graduation"],
  ["anniversary", "Anniversary"],
  ["kids", "Kids Party"],
  ["other", "Others"],
  ["others", "Others"]
]);

function resolvePackageEventTypeLabel(value) {
  return PACKAGE_EVENT_TYPE_ALIASES.get(normalizeCheckoutEventTypeKey(value)) || null;
}

function packageEventCompatibilityKey(value, unknownAsOther = false) {
  const supported = resolvePackageEventTypeLabel(value);
  if (supported) return supported === "Christening / Baptism" ? "baptism" : normalizeCheckoutEventTypeKey(supported);
  const normalized = normalizeCheckoutEventTypeKey(value);
  return normalized && unknownAsOther ? "others" : normalized;
}

function normalizePackageAllEventsFlag(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value === undefined || value === null) return false;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off", ""].includes(normalized)) return false;
  throw Object.assign(new Error("Suitable for all event types must be true or false."), { statusCode: 400 });
}

function parsePackageEventTypes(value) {
  let parsed = value;
  if (parsed === undefined || parsed === null || parsed === "") parsed = [];
  else if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw Object.assign(new Error("Suitable event types must be a valid list."), { statusCode: 400 });
    }
  }
  if (!Array.isArray(parsed) || parsed.length > PACKAGE_EVENT_TYPE_LABELS.length) throw Object.assign(new Error("Suitable event types must be a valid list."), { statusCode: 400 });
  const normalized = parsed.map(value => {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 100) throw Object.assign(new Error("A suitable event type is invalid."), { statusCode: 400 });
    const label = resolvePackageEventTypeLabel(value);
    if (!label) throw Object.assign(new Error(`Unsupported suitable event type: ${value.trim()}.`), { statusCode: 400 });
    return label;
  });
  if (new Set(normalized).size !== normalized.length) throw Object.assign(new Error("Suitable event types cannot contain duplicates."), { statusCode: 400 });
  return normalized;
}

function normalizePackageEventSelection({ appliesToAllEvents, eventTypes, legacyEventType } = {}) {
  const appliesToAll = normalizePackageAllEventsFlag(appliesToAllEvents);
  const source = eventTypes === undefined && legacyEventType ? [legacyEventType] : eventTypes;
  const normalizedEventTypes = parsePackageEventTypes(source);
  if (!appliesToAll && !normalizedEventTypes.length) throw Object.assign(new Error("Select at least one suitable event type or choose Suitable for all event types."), { statusCode: 400 });
  const restrictedEventTypes = appliesToAll ? [] : normalizedEventTypes;
  return {
    appliesToAllEvents: appliesToAll,
    eventTypes: restrictedEventTypes,
    legacyEventType: !appliesToAll && restrictedEventTypes.length === 1 ? restrictedEventTypes[0] : null
  };
}

function packageEventTypesFromRow(packageData = {}) {
  if (Array.isArray(packageData.event_types)) return packageData.event_types.map(value => String(value || "").trim()).filter(Boolean);
  const text = String(packageData.event_types_text || "").trim();
  return text ? text.split("|||").map(value => value.trim()).filter(Boolean) : [];
}

function packageSupportsEvent(packageData, requestedEventType) {
  if (normalizePackageAllEventsFlag(packageData?.applies_to_all_events)) return true;
  const requestedKey = packageEventCompatibilityKey(requestedEventType, true);
  if (!requestedKey) return false;
  return packageEventTypesFromRow(packageData).some(eventType => packageEventCompatibilityKey(eventType) === requestedKey);
}

function packageEventTypeDisplay(packageData, visibleLimit = 3) {
  if (normalizePackageAllEventsFlag(packageData?.applies_to_all_events)) return "All Events";
  const eventTypes = packageEventTypesFromRow(packageData);
  if (!eventTypes.length) return "No suitable events";
  const shown = eventTypes.slice(0, Math.max(1, visibleLimit));
  return `${shown.join(", ")}${eventTypes.length > shown.length ? ` +${eventTypes.length - shown.length}` : ""}`;
}

module.exports = {
  PACKAGE_EVENT_TYPE_LABELS,
  resolvePackageEventTypeLabel,
  normalizePackageAllEventsFlag,
  parsePackageEventTypes,
  normalizePackageEventSelection,
  packageEventTypesFromRow,
  packageSupportsEvent,
  packageEventTypeDisplay
};
