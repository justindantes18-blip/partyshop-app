const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  buildVenueGeocodingQueries,
  buildStructuredVenueGeocodingRequests,
  createVenueFingerprint,
  createVenueGeocodingService,
  resolveConflictLocation
} = require("../src/services/location/venue-geocoding-service");
const {
  formatBarangayDisplay,
  formatStructuredVenue
} = require("../src/services/location/structured-venue");
const {
  publicRouteEvidence
} = require("../src/services/booking/booking-operational-review");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const calamba = Object.freeze({
  venue_name: "Private Celebration Venue",
  venue_house_unit: "Unit 12",
  venue_street: "Confidential Street",
  venue_barangay: "Barangay 3",
  venue_barangay_code: "0403405040",
  venue_city: "City of Calamba",
  venue_city_code: "0403405000",
  venue_province: "Laguna",
  venue_province_code: "0403400000"
});

const directory = Object.freeze({
  available: true,
  resolveHierarchy({ provinceCode, cityCode, barangayCode }) {
    if (
      provinceCode !== calamba.venue_province_code ||
      cityCode !== calamba.venue_city_code ||
      barangayCode !== calamba.venue_barangay_code
    ) return null;
    return {
      province: { code: provinceCode, name: "Laguna" },
      city: { code: cityCode, name: "City of Calamba" },
      barangay: { code: barangayCode, name: "Barangay 3" }
    };
  }
});

function matchingCandidate() {
  return {
    latitude: 14.2117,
    longitude: 121.1653,
    metadata: {
      layer: "neighbourhood",
      country: "Philippines",
      country_a: "PHL",
      region: "Laguna",
      locality: "City of Calamba",
      neighbourhood: "Barangay 3",
      name: "Barangay 3",
      confidence: 0.9
    }
  };
}

test("1. Barangay 3 stays labeled in the provider query", () => {
  assert.equal(
    buildVenueGeocodingQueries(calamba)[0],
    "Barangay 3, City of Calamba, Laguna, Philippines"
  );
});

test("2. Barangay 3 is never reduced to a plain 3 query", () => {
  const query = buildVenueGeocodingQueries(calamba)[0];
  assert.doesNotMatch(query, /^3(?:,|\s)/);
  assert.match(query, /^Barangay 3,/);
});

test("3. the provider query contains Barangay, City, and Province", () => {
  const query = buildVenueGeocodingQueries(calamba)[0];
  for (const part of ["Barangay 3", "City of Calamba", "Laguna"]) {
    assert.match(query, new RegExp(part));
  }
});

test("4. venue_name is excluded from scheduling geocoding", () => {
  assert.doesNotMatch(buildVenueGeocodingQueries(calamba)[0], /Private Celebration Venue/);
});

test("5. venue_house_unit is excluded from scheduling geocoding", () => {
  assert.doesNotMatch(buildVenueGeocodingQueries(calamba)[0], /Unit 12/);
});

test("6. venue_street is excluded from scheduling geocoding", () => {
  assert.doesNotMatch(buildVenueGeocodingQueries(calamba)[0], /Confidential Street/);
});

test("7. structured geocoding preserves the numbered Barangay", () => {
  const requests = buildStructuredVenueGeocodingRequests(calamba);
  assert.equal(requests[0].neighbourhood, "Barangay 3");
  assert.equal(requests[0].locality, "City of Calamba");
  assert.equal(requests[0].region, "Laguna");
});

test("8. trusted PSGC codes and names resolve as one authoritative hierarchy", () => {
  const resolved = resolveConflictLocation(calamba, directory);
  assert.equal(resolved.status, "verified");
  assert.equal(resolved.source, "psgc");
  assert.equal(resolved.barangay, "Barangay 3");
});

test("9. an invalid PSGC hierarchy or mismatched trusted name fails closed", () => {
  assert.equal(
    resolveConflictLocation({ ...calamba, venue_barangay_code: "9999999999" }, directory).status,
    "needs_review"
  );
  assert.equal(
    resolveConflictLocation({ ...calamba, venue_barangay: "Tampered Barangay" }, directory).reason,
    "psgc_location_names_do_not_match_codes"
  );
});

test("10. a verified administrative candidate is accepted for scheduling", async () => {
  let suppliedQuery = null;
  const service = createVenueGeocodingService({
    directory,
    diagnosticLog: () => {},
    provider: {
      name: "test-provider",
      async geocode({ text }) {
        suppliedQuery = text;
        return { status: "ok", provider: "test-provider", candidates: [matchingCandidate()] };
      }
    }
  });
  const result = await service.geocodeBookingVenue(calamba);
  assert.equal(result.status, "verified");
  assert.equal(result.location_basis, "barangay_city_province");
  assert.equal(suppliedQuery, "Barangay 3, City of Calamba, Laguna, Philippines");
});

test("11. operational review evidence preserves advisory ORS duration_seconds", () => {
  const evidence = publicRouteEvidence({
    status: "verified",
    route: {
      status: "verified",
      duration_seconds: 3661,
      distance_meters: 1000,
      provider: "openrouteservice"
    }
  });
  assert.equal(evidence.travel_status, "available");
  assert.equal(evidence.estimated_travel_minutes, 62);
  assert.equal(evidence.duration_seconds, 3661);
});

test("12. scheduling cache identity prefers the complete PSGC code hierarchy", () => {
  assert.equal(
    createVenueFingerprint(calamba),
    createVenueFingerprint({
      ...calamba,
      venue_barangay: "Different display text",
      venue_city: "Different display text",
      venue_province: "Different display text"
    })
  );
});

test("13. two exact addresses in one Barangay share scheduling identity", () => {
  assert.equal(
    createVenueFingerprint(calamba),
    createVenueFingerprint({
      ...calamba,
      venue_name: "Another Venue",
      venue_house_unit: "99",
      venue_street: "Another Street"
    })
  );
});

test("14. different Barangay codes produce different scheduling fingerprints", () => {
  assert.notEqual(
    createVenueFingerprint(calamba),
    createVenueFingerprint({ ...calamba, venue_barangay_code: "0403405041" })
  );
});

test("15. numbered Barangay display never duplicates its label", () => {
  assert.equal(formatBarangayDisplay("Barangay 3"), "Barangay 3");
  assert.equal(
    formatStructuredVenue({
      venue_barangay: "Barangay 3",
      venue_city: "City of Calamba",
      venue_province: "Laguna"
    }),
    "Barangay 3, City of Calamba, Laguna"
  );
  assert.doesNotMatch(
    read("public/js/customer/features/checkout.js"),
    /`Barangay \$\{venue\.venue_barangay\}`/
  );
});

test("16. no-rental preview branches return the requested message", () => {
  for (const relative of [
    "src/services/booking/customer-flexible-availability.js",
    "src/routes/booking/customer-availability-routes.js",
    "public/js/customer/app.js"
  ]) {
    assert.match(read(relative), /No rental items selected\./);
  }
});

test("17. customers retain non-technical unable-to-verify wording", () => {
  const { serviceStatusMessage } = require("../src/services/booking/customer-flexible-availability");
  const { SERVICE_TEAM_SCHEDULING_STATUS } = require("../src/services/booking/service-team-scheduler");
  const route = read("src/routes/booking/customer-availability-routes.js");
  for (const status of [SERVICE_TEAM_SCHEDULING_STATUS.SYSTEM_UNAVAILABLE, SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY]) {
    const message = serviceStatusMessage(status);
    assert.match(message, /couldn't confirm this service's availability/);
    assert.match(message, /try again/i);
    assert.doesNotMatch(message, /SQL|stack|geocod|exception/i);
  }
  assert.match(route, /serviceStatusMessage\(schedulingStatus\)/);
  assert.doesNotMatch(route, /previewFailure\(schedulingStatus,\s*error\?\.scheduling\?\.reason/);
});

test("18. internal preview diagnostics are development-only and narrowly scoped", () => {
  const route = read("src/routes/booking/customer-availability-routes.js");
  assert.match(route, /process\.env\.NODE_ENV !== "production"/);
  for (const field of ["reason", "geocoding_reason", "location_basis"]) {
    assert.match(route, new RegExp(`${field}:`));
  }
  assert.doesNotMatch(route, /logScheduleDiagnostic\([^)]*(?:api_key|session|payment|req\.body)/is);
});

test("19. customer preview calls only the read-only Service Team check", () => {
  const preview = read("src/services/booking/customer-flexible-availability.js");
  assert.match(preview, /checkRequiredTeamsReadOnly\(/);
  assert.doesNotMatch(preview, /reservePreparedInTransaction|INSERT INTO service_team_reservations/);
});

test("20. final checkout transaction recheck and reservation remain in place", () => {
  const createRoute = read("src/routes/booking/booking-create-routes.js");
  const prepared = read("src/services/checkout/prepared-booking-checkout.js");
  assert.match(createRoute, /checkRequiredTeamsInTransaction\(connection/);
  assert.match(createRoute, /reservePreparedInTransaction\(connection/);
  assert.match(prepared, /checkExistingBookingInTransaction\(connection/);
});
