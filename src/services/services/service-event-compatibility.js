const { normalizeCheckoutEventTypeKey } = require("../../utils/checkout/checkout-event-type");
const { normalizeServiceCategory } = require("../../utils/shared/service-category");
const {
  PACKAGE_EVENT_TYPE_LABELS,
  resolvePackageEventTypeLabel,
  normalizePackageAllEventsFlag
} = require("../packages/package-event-compatibility");

const SERVICE_EVENT_TYPE_LABELS = PACKAGE_EVENT_TYPE_LABELS;

function serviceEventTypesFromRow(service = {}) {
  if (Array.isArray(service.event_types)) {
    return [...new Set(service.event_types.map(value => String(value || "").trim()).filter(Boolean))];
  }
  const text = String(service.event_types_text || "").trim();
  return text ? [...new Set(text.split("|||").map(value => value.trim()).filter(Boolean))] : [];
}

function serviceSupportsEvent(service = {}, eventType = "") {
  if (normalizePackageAllEventsFlag(service.applies_to_all_events)) return true;
  const requested = resolvePackageEventTypeLabel(eventType)
    || (normalizeCheckoutEventTypeKey(eventType) ? "Others" : null);
  if (!requested) return false;
  return serviceEventTypesFromRow(service).some(value => resolvePackageEventTypeLabel(value) === requested);
}

function parseServiceEventTypes(value) {
  let parsed = value;
  if (parsed === undefined || parsed === null || parsed === "") parsed = [];
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw Object.assign(new Error("Service event types must be a valid list."), { statusCode: 400 });
    }
  }
  if (!Array.isArray(parsed) || parsed.length > SERVICE_EVENT_TYPE_LABELS.length) {
    throw Object.assign(new Error("Service event types must be a valid list."), { statusCode: 400 });
  }
  const normalized = parsed.map(value => {
    const label = typeof value === "string" ? resolvePackageEventTypeLabel(value) : null;
    if (!label) throw Object.assign(new Error("One or more Service event types are invalid."), { statusCode: 400 });
    return label;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw Object.assign(new Error("Service event types cannot contain duplicates."), { statusCode: 400 });
  }
  return normalized;
}

function normalizeServiceEventSelection({ appliesToAllEvents, eventTypes } = {}) {
  const appliesToAll = normalizePackageAllEventsFlag(appliesToAllEvents);
  const normalizedEventTypes = parseServiceEventTypes(eventTypes);
  if (!appliesToAll && !normalizedEventTypes.length) {
    throw Object.assign(
      new Error("Select at least one event type or make this Service available for all events."),
      { statusCode: 400 }
    );
  }
  return { appliesToAllEvents: appliesToAll, eventTypes: appliesToAll ? [] : normalizedEventTypes };
}

async function attachServiceEventTypes(services = [], query) {
  const rows = Array.isArray(services) ? services : [];
  const ids = [...new Set(rows
    .map(row => Number(row.id || row.service_id || 0))
    .filter(id => Number.isInteger(id) && id > 0))];
  const mappings = ids.length
    ? await query(
        `SELECT service_id, event_type
         FROM service_event_types
         WHERE service_id IN (?)
         ORDER BY service_id, event_type`,
        [ids]
      )
    : [];
  const byService = new Map();
  for (const mapping of mappings || []) {
    const serviceId = Number(mapping.service_id);
    if (!byService.has(serviceId)) byService.set(serviceId, []);
    byService.get(serviceId).push(String(mapping.event_type || "").trim());
  }
  return rows.map(service => ({
    ...service,
    applies_to_all_events: normalizePackageAllEventsFlag(service.applies_to_all_events),
    event_types: byService.get(Number(service.id || service.service_id || 0)) || []
  }));
}

function evaluateServiceEventCompatibility(service = {}, eventType = "") {
  const category = normalizeServiceCategory(service.category);
  const serviceName = String(service.service_name || service.name || category || "Service").trim();
  const eventLabel = String(eventType || "selected event type").trim();
  const supportedEventTypes = serviceEventTypesFromRow(service);
  const supported = serviceSupportsEvent(service, eventType);
  return {
    supported,
    category,
    supportedEventTypes,
    message: supported ? "" : `${serviceName} is not currently available for ${eventLabel} events.`
  };
}

module.exports = {
  SERVICE_EVENT_TYPE_LABELS,
  serviceEventTypesFromRow,
  serviceSupportsEvent,
  parseServiceEventTypes,
  normalizeServiceEventSelection,
  attachServiceEventTypes,
  evaluateServiceEventCompatibility,
  normalizeCheckoutEventTypeKey
};
