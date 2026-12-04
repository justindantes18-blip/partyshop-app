const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  createVenueGeocodingService,
  selectTrustedCandidate,
  buildStructuredVenueGeocodingRequests
} = require("../src/services/location/venue-geocoding-service");
const {
  ADMIN_GEOCODING_LAYERS,
  OSM_BARANGAY_GEOCODING_LAYERS,
  createOpenRouteServiceProvider
} = require("../src/services/routing/openrouteservice-provider");
const { publicRouteEvidence } = require("../src/services/booking/booking-operational-review");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const venue = Object.freeze({
  venue_name: "Private Venue Name",
  venue_house_unit: "Private Unit 8",
  venue_street: "Private Street",
  venue_barangay: "Barangay 3",
  venue_barangay_code: "0403405040",
  venue_city: "City of Calamba",
  venue_city_code: "0403405000",
  venue_province: "Laguna",
  venue_province_code: "0403400000"
});

const directory = Object.freeze({
  available: true,
  resolveHierarchy() {
    return {
      province: { code: "0403400000", name: "Laguna" },
      city: { code: "0403405000", name: "City of Calamba" },
      barangay: { code: "0403405040", name: "Barangay 3" }
    };
  }
});

function administrativeCandidate({ name = "City of Calamba", locality = "City of Calamba" } = {}) {
  return {
    latitude: 14.19504,
    longitude: 121.11704,
    metadata: {
      name,
      layer: "locality",
      source: "whosonfirst",
      country: "Philippines",
      country_a: "PHL",
      region: "Laguna",
      county: "Calamba",
      locality,
      neighbourhood: null,
      confidence: 0.8
    }
  };
}

function osmVenueCandidate(overrides = {}) {
  return {
    latitude: 14.21167,
    longitude: 121.16528,
    metadata: {
      name: "Barangay 3",
      layer: "venue",
      source: "openstreetmap",
      country: "Philippines",
      country_a: "PHL",
      region: "Laguna",
      county: "Calamba",
      locality: "City of Calamba",
      confidence: 0.8,
      ...overrides
    }
  };
}

async function providerSearchUrl(method, args) {
  let requestUrl = null;
  const provider = createOpenRouteServiceProvider({
    apiKey: "test-key",
    fetchImpl: async url => {
      requestUrl = new URL(url);
      return { ok: true, json: async () => ({ features: [] }) };
    }
  });
  await provider[method](args);
  return requestUrl;
}

async function runFallback({ osmCandidates = [osmVenueCandidate()], diagnosticLog = () => {} } = {}) {
  const calls = [];
  const cityOnly = administrativeCandidate();
  const provider = {
    name: "test-provider",
    async geocodeStructured(request) {
      calls.push({ type: request.locality ? "structured locality" : "structured county", request });
      return { status: "ok", provider: "test-provider", candidates: [cityOnly] };
    },
    async geocode(request) {
      calls.push({ type: "text fallback", request });
      return { status: "ok", provider: "test-provider", candidates: [cityOnly] };
    },
    async geocodeOsmBarangay(request) {
      calls.push({ type: "osm barangay fallback", request });
      return { status: "ok", provider: "test-provider", candidates: osmCandidates };
    }
  };
  const service = createVenueGeocodingService({ directory, provider, diagnosticLog });
  return { calls, result: await service.geocodeBookingVenue(venue) };
}

test("1. dedicated OSM fallback URL uses sources=openstreetmap", async () => {
  const url = await providerSearchUrl("geocodeOsmBarangay", {
    text: "Barangay 3, City of Calamba, Laguna, Philippines"
  });
  assert.equal(url.searchParams.get("sources"), "openstreetmap");
});

test("2. dedicated OSM fallback URL uses layers=venue", async () => {
  const url = await providerSearchUrl("geocodeOsmBarangay", {
    text: "Barangay 3, City of Calamba, Laguna, Philippines"
  });
  assert.equal(url.searchParams.get("layers"), "venue");
  assert.deepEqual(OSM_BARANGAY_GEOCODING_LAYERS, ["venue"]);
});

test("3. OSM source is never combined with administrative layers", async () => {
  const url = await providerSearchUrl("geocodeOsmBarangay", {
    text: "Barangay 3, City of Calamba, Laguna, Philippines"
  });
  assert.equal(url.searchParams.get("sources"), "openstreetmap");
  assert.doesNotMatch(url.searchParams.get("layers"), /neighbourhood|localadmin|locality/);
});

test("4. normal geocoding retains the administrative layer allowlist", async () => {
  const url = await providerSearchUrl("geocode", {
    text: "Barangay 3, City of Calamba, Laguna, Philippines",
    layers: ADMIN_GEOCODING_LAYERS
  });
  assert.equal(url.searchParams.get("layers"), "neighbourhood,borough,localadmin,locality,county");
  assert.equal(url.searchParams.has("sources"), false);
  assert.equal(ADMIN_GEOCODING_LAYERS.includes("venue"), false);
});

test("5. ordinary City of Calamba locality remains rejected", () => {
  assert.equal(selectTrustedCandidate([administrativeCandidate()], venue).status, "no_match");
});

test("6. ordinary Calamba locality remains rejected", () => {
  assert.equal(
    selectTrustedCandidate([administrativeCandidate({ name: "Calamba", locality: "Calamba" })], venue).status,
    "no_match"
  );
});

test("7. exact OSM Barangay venue with correct parents may be accepted", () => {
  assert.equal(
    selectTrustedCandidate([osmVenueCandidate()], venue, { allowOsmBarangayVenue: true }).status,
    "verified"
  );
});

test("8. random OSM business venue is rejected even if its label mentions Barangay 3", () => {
  assert.equal(
    selectTrustedCandidate([
      osmVenueCandidate({ name: "Calamba Celebration Hall", label: "Calamba Celebration Hall, Barangay 3" })
    ], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("9. OSM Barangay 4 is rejected when Barangay 3 is selected", () => {
  assert.equal(
    selectTrustedCandidate([osmVenueCandidate({ name: "Barangay 4" })], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("10. correct OSM Barangay with wrong parent City is rejected", () => {
  assert.equal(
    selectTrustedCandidate([
      osmVenueCandidate({ locality: "City of Cabuyao", county: "Cabuyao" })
    ], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("11. correct OSM Barangay with wrong Province is rejected", () => {
  assert.equal(
    selectTrustedCandidate([osmVenueCandidate({ region: "Cavite" })], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("12. geonames venue cannot use the OSM special path", () => {
  assert.equal(
    selectTrustedCandidate([osmVenueCandidate({ source: "geonames" })], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("13. OpenStreetMap address cannot use the venue-only special path", () => {
  assert.equal(
    selectTrustedCandidate([osmVenueCandidate({ layer: "address" })], venue, { allowOsmBarangayVenue: true }).status,
    "no_match"
  );
});

test("14. OSM fallback query excludes venue_name", async () => {
  const { calls } = await runFallback();
  const query = calls.find(call => call.type === "osm barangay fallback").request.text;
  assert.doesNotMatch(query, /Private Venue Name/);
});

test("15. OSM fallback query excludes house or unit", async () => {
  const { calls } = await runFallback();
  const query = calls.find(call => call.type === "osm barangay fallback").request.text;
  assert.doesNotMatch(query, /Private Unit 8/);
});

test("16. OSM fallback query excludes street and remains administrative-only", async () => {
  const { calls, result } = await runFallback();
  const query = calls.find(call => call.type === "osm barangay fallback").request.text;
  assert.equal(query, "Barangay 3, City of Calamba, Laguna, Philippines");
  assert.doesNotMatch(query, /Private Street/);
  assert.equal(result.reason, "provider_osm_barangay_geocode");
});

test("17. ORS duration_seconds remains available as operational advisory evidence", async () => {
  let routeRequest = null;
  const provider = createOpenRouteServiceProvider({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      routeRequest = { url, options };
      return { ok: true, json: async () => ({ routes: [{ summary: { distance: 1000, duration: 3661 } }] }) };
    }
  });
  const route = await provider.getDrivingRoute({
    origin: { latitude: 14.2, longitude: 121.1 },
    destination: { latitude: 14.3, longitude: 121.2 }
  });
  const evidence = publicRouteEvidence({ status: "verified", route });
  assert.match(routeRequest.url, /directions\/driving-car$/);
  assert.equal(route.duration_seconds, 3661);
  assert.equal(evidence.travel_status, "available");
  assert.equal(evidence.estimated_travel_minutes, 62);
  assert.equal(evidence.duration_seconds, 3661);
});

test("18. production diagnostics remain disabled for the venue-only OSM attempt", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const entries = [];
  try {
    const { result } = await runFallback({
      osmCandidates: [osmVenueCandidate({ name: "Random Business" })],
      diagnosticLog: (...args) => entries.push(args)
    });
    assert.equal(result.status, "needs_review");
    assert.equal(entries.length, 0);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("19. geocoding and ORS road routing use separate provider configuration", () => {
  const server = read("server.js");
  assert.match(server, /process\.env\.ROUTING_PROVIDER/);
  assert.match(server, /process\.env\.GEOCODING_PROVIDER/);
  assert.match(server, /createVenueGeocodingService\(\{\s*provider:\s*venueGeocodingProvider/);
  assert.match(server, /createRoutingService\(\{\s*provider:\s*venueRoutingProvider/);
});

test("20. Philippine Pelias county may prove Province when region is CALABARZON", () => {
  const santaRosaVenue = {
    venue_barangay: "Dila",
    venue_city: "City of Santa Rosa",
    venue_province: "Laguna"
  };
  const result = selectTrustedCandidate([{
    latitude: 14.312,
    longitude: 121.105,
    metadata: {
      name: "Dila",
      layer: "neighbourhood",
      source: "whosonfirst",
      country: "Philippines",
      country_a: "PHL",
      region: "CALABARZON",
      county: "Laguna",
      locality: "City of Santa Rosa",
      neighbourhood: "Dila",
      confidence: 0.9
    }
  }], santaRosaVenue);
  assert.equal(result.status, "verified");
});

test("21. alternate Philippine hierarchy still rejects wrong Province, wrong City, and city-only results", () => {
  const santaRosaVenue = {
    venue_barangay: "Dila",
    venue_city: "City of Santa Rosa",
    venue_province: "Laguna"
  };
  const base = {
    latitude: 14.312,
    longitude: 121.105,
    metadata: {
      name: "Dila",
      layer: "neighbourhood",
      source: "whosonfirst",
      country: "Philippines",
      country_a: "PHL",
      region: "CALABARZON",
      county: "Laguna",
      locality: "City of Santa Rosa",
      neighbourhood: "Dila"
    }
  };
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, county: "Cavite" } }], santaRosaVenue).status, "no_match");
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, locality: "City of San Pablo" } }], santaRosaVenue).status, "no_match");
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, name: "City of Santa Rosa", layer: "locality", neighbourhood: null } }], santaRosaVenue).status, "no_match");
});

test("22. narrow OSM civic fallback accepts Barangay Hall but rejects unrelated venues", () => {
  const santaRosaVenue = {
    venue_barangay: "Dila",
    venue_city: "City of Santa Rosa",
    venue_province: "Laguna"
  };
  const base = {
    latitude: 14.312,
    longitude: 121.105,
    metadata: {
      layer: "venue",
      source: "openstreetmap",
      country: "Philippines",
      country_a: "PHL",
      region: "CALABARZON",
      county: "Laguna",
      locality: "City of Santa Rosa"
    }
  };
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, name: "Dila Barangay Hall" } }], santaRosaVenue, { allowOsmBarangayVenue: true }).status, "verified");
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, name: "Barangay Dila Hall" } }], santaRosaVenue, { allowOsmBarangayVenue: true }).status, "verified");
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, name: "Dila Resort" } }], santaRosaVenue, { allowOsmBarangayVenue: true }).status, "no_match");
  assert.equal(selectTrustedCandidate([{ ...base, metadata: { ...base.metadata, name: "Dila Health Center" } }], santaRosaVenue, { allowOsmBarangayVenue: true }).status, "no_match");
});

test("23. structured geocoding includes neighbourhood-locality-county Philippine hierarchy", async () => {
  const requests = buildStructuredVenueGeocodingRequests({
    venue_barangay: "Dila",
    venue_city: "City of Santa Rosa",
    venue_province: "Laguna"
  });
  assert.ok(requests.some(request =>
    request.neighbourhood === "Dila" &&
    request.locality === "City of Santa Rosa" &&
    request.county === "Laguna" &&
    !request.region
  ));
  const url = await providerSearchUrl("geocodeStructured", requests[2]);
  assert.equal(url.searchParams.get("neighbourhood"), "Dila");
  assert.equal(url.searchParams.get("locality"), "City of Santa Rosa");
  assert.equal(url.searchParams.get("county"), "Laguna");
  assert.equal(url.searchParams.get("boundary.country"), "PH");
});
