const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  loadCandidateBooking,
  loadTeamCommitments
} = require("../src/services/booking/service-team-scheduling-evidence");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const routingFields = [
  "venue_latitude",
  "venue_longitude",
  "venue_geocode_status",
  "venue_coordinate_fingerprint"
];

test("authoritative Service Team scheduling queries exclude optional routing metadata", async () => {
  const sql = [];
  await loadCandidateBooking(20, async statement => {
    sql.push(statement);
    return [{ id: 20 }];
  });
  await loadTeamCommitments({
    teamIds: [1],
    query: async statement => {
      sql.push(statement);
      return [];
    }
  });

  const authoritativeSql = sql.join("\n");
  for (const field of routingFields) {
    assert.doesNotMatch(authoritativeSql, new RegExp(`\\b${field}\\b`));
  }
  for (const field of [
    "venue_barangay",
    "venue_barangay_code",
    "venue_city",
    "venue_city_code",
    "venue_province",
    "venue_province_code"
  ]) {
    assert.match(authoritativeSql, new RegExp(`\\b${field}\\b`));
  }
});

test("prepared Booking checkout locks structured venue facts without route cache metadata", () => {
  const source = read("src/services/checkout/prepared-booking-checkout.js");
  const lockedBookingSelect = source.match(
    /`SELECT[\s\S]*?FROM bookings[\s\S]*?FOR UPDATE`/
  )?.[0] || "";

  assert.ok(lockedBookingSelect);
  for (const field of routingFields) {
    assert.doesNotMatch(lockedBookingSelect, new RegExp(`\\b${field}\\b`));
  }
  for (const field of [
    "venue",
    "venue_name",
    "venue_house_unit",
    "venue_street",
    "venue_barangay",
    "venue_barangay_code",
    "venue_city",
    "venue_city_code",
    "venue_province",
    "venue_province_code"
  ]) {
    assert.match(lockedBookingSelect, new RegExp(`\\b${field}\\b`));
  }
  assert.match(source, /validateStoredStructuredVenue\(booking\)/);
  assert.match(source, /checkExistingBookingInTransaction\(connection/);
  assert.match(source, /validateBookingAvailabilityInTransaction\(/);
});

test("fingerprint and cached-coordinate fields remain in the advisory routing layers", () => {
  const routing = read("src/services/booking/booking-venue-routing.js");
  const geocoding = read("src/services/location/venue-geocoding-service.js");
  for (const field of [
    ...routingFields,
    "venue_geocoded_at"
  ]) {
    assert.match(routing, new RegExp(`\\b${field}\\b`));
  }
  assert.match(routing, /storedVerifiedVenueCoordinate/);
  assert.match(routing, /createVenueFingerprint\(booking\)/);
  assert.match(geocoding, /booking\.venue_coordinate_fingerprint/);
  assert.match(geocoding, /fingerprintMatches/);
});

test("the authoritative reservation service has no geocoding or routing dependency", () => {
  const server = read("server.js");
  const reservations = read("src/services/booking/service-team-reservations.js");
  assert.match(
    server,
    /const serviceTeamReservations\s*=\s*createServiceTeamReservationService\(\s*\);/
  );
  assert.doesNotMatch(
    reservations,
    /geocodingService|routingService|geocodeBookingVenue|getShopVenueRoutes|venue_coordinate_fingerprint/
  );
});

test("focused cleanup adds no SQL DDL or schema setup", () => {
  const sources = [
    "src/services/booking/service-team-scheduling-evidence.js",
    "src/services/checkout/prepared-booking-checkout.js",
    "src/routes/booking/booking-conflict-routes.js"
  ].map(read).join("\n");
  assert.doesNotMatch(sources, /\b(?:CREATE|ALTER|DROP)\s+TABLE\b|\bmigrations?\b/i);
});
