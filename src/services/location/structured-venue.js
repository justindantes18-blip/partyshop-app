const {
  psgcDirectory
} = require("./psgc-directory");

const VENUE_TEXT_LIMITS = Object.freeze({
  venue_name: 160,
  venue_house_unit: 120,
  venue_street: 180,
  venue: 500
});

function venueError(message, statusCode = 400, code = "INVALID_EVENT_VENUE") {
  return Object.assign(new Error(message), { statusCode, code });
}

function normalizeVenueText(value, maximum) {
  const raw = String(value ?? "");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) throw venueError("Event venue contains unsupported characters.");
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length > maximum) throw venueError("One or more Event Venue fields are too long.");
  return text;
}

function comparableName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase("en-PH");
}

function formatBarangayDisplay(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return /^(?:barangay|brgy\.?)\b/i.test(text)
    ? text
    : `Barangay ${text}`;
}

function formatStructuredVenue(venue = {}) {
  const parts = [
    venue.venue_name,
    venue.venue_house_unit,
    venue.venue_street,
    formatBarangayDisplay(venue.venue_barangay),
    venue.venue_city,
    venue.venue_province
  ].map(value => String(value || "").trim()).filter(Boolean);
  const canonical = parts.join(", ");
  if (!canonical) throw venueError("Complete the required Event Venue fields.");
  if (canonical.length > VENUE_TEXT_LIMITS.venue) throw venueError("The complete Event Venue is too long.");
  return canonical;
}

function submittedStructuredVenue(payload = {}) {
  return [
    "venue_name",
    "venue_house_unit",
    "venue_street",
    "venue_barangay",
    "venue_barangay_code",
    "venue_city",
    "venue_city_code",
    "venue_province",
    "venue_province_code"
  ].some(key => String(payload?.[key] ?? "").trim());
}

function validateStructuredVenue(payload = {}, { directory = psgcDirectory, allowLegacy = true } = {}) {
  const hasStructured = submittedStructuredVenue(payload);
  if (!hasStructured && allowLegacy) {
    const legacyVenue = normalizeVenueText(payload.venue || payload.venue_address, VENUE_TEXT_LIMITS.venue);
    if (!legacyVenue) throw venueError("Complete the required Event Venue fields.");
    return Object.freeze({
      venue_name: null,
      venue_house_unit: null,
      venue_street: null,
      venue_barangay: null,
      venue_barangay_code: null,
      venue_city: null,
      venue_city_code: null,
      venue_province: null,
      venue_province_code: null,
      venue: legacyVenue,
      is_structured: false
    });
  }
  if (!directory?.available) {
    throw venueError(
      "The official PSGC location directory is temporarily unavailable. Event Venue selection cannot be verified.",
      503,
      "PSGC_DIRECTORY_UNAVAILABLE"
    );
  }

  const venueName = normalizeVenueText(payload.venue_name, VENUE_TEXT_LIMITS.venue_name);
  const houseUnit = normalizeVenueText(payload.venue_house_unit, VENUE_TEXT_LIMITS.venue_house_unit);
  const street = normalizeVenueText(payload.venue_street, VENUE_TEXT_LIMITS.venue_street);
  if (!street) throw venueError("Street / Subdivision / Purok is required.");
  const hierarchy = directory.resolveHierarchy({
    provinceCode: payload.venue_province_code,
    cityCode: payload.venue_city_code,
    barangayCode: payload.venue_barangay_code
  });
  if (!hierarchy) throw venueError("Select a valid Province, City / Municipality, and Barangay combination.");

  const submittedNames = [
    [payload.venue_province, hierarchy.province.name],
    [payload.venue_city, hierarchy.city.name],
    [payload.venue_barangay, hierarchy.barangay.name]
  ];
  if (submittedNames.some(([submitted, trusted]) => comparableName(submitted) !== comparableName(trusted))) {
    throw venueError("Event Venue names and PSGC codes do not match.");
  }

  const trusted = {
    venue_name: venueName || null,
    venue_house_unit: houseUnit || null,
    venue_street: street,
    venue_barangay: hierarchy.barangay.name,
    venue_barangay_code: hierarchy.barangay.code,
    venue_city: hierarchy.city.name,
    venue_city_code: hierarchy.city.code,
    venue_province: hierarchy.province.name,
    venue_province_code: hierarchy.province.code
  };
  return Object.freeze({
    ...trusted,
    venue: formatStructuredVenue(trusted),
    is_structured: true
  });
}

function validateStoredStructuredVenue(booking = {}, options = {}) {
  const hasCodes = booking.venue_province_code || booking.venue_city_code || booking.venue_barangay_code;
  let selections = {};
  try {
    selections = typeof booking.customer_selections === "string"
      ? JSON.parse(booking.customer_selections || "{}")
      : booking.customer_selections || {};
  } catch (_error) {
    selections = {};
  }
  return validateStructuredVenue({
    ...booking,
    venue_address: booking.venue || booking.venue_address || selections.venue_address
  }, {
    ...options,
    allowLegacy: !hasCodes
  });
}

module.exports = {
  VENUE_TEXT_LIMITS,
  normalizeVenueText,
  submittedStructuredVenue,
  formatBarangayDisplay,
  formatStructuredVenue,
  validateStructuredVenue,
  validateStoredStructuredVenue
};
