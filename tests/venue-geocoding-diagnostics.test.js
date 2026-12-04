const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createVenueGeocodingService,
  selectTrustedCandidate
} = require("../src/services/location/venue-geocoding-service");
const {
  createOpenRouteServiceProvider
} = require("../src/services/routing/openrouteservice-provider");

const venue = Object.freeze({
  venue_name: "DO NOT LOG THIS VENUE",
  venue_house_unit: "DO NOT LOG THIS UNIT",
  venue_street: "DO NOT LOG THIS STREET",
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

function candidate(metadata = {}, coordinates = {}) {
  return {
    latitude: coordinates.latitude ?? 14.21,
    longitude: coordinates.longitude ?? 121.16,
    metadata: {
      name: "Barangay 3",
      layer: "neighbourhood",
      country: "Philippines",
      country_a: "PHL",
      region: "Laguna",
      locality: "City of Calamba",
      neighbourhood: "Barangay 3",
      confidence: 0.8,
      ...metadata
    }
  };
}

test("development diagnostics identify every attempt and log only safe candidate metadata", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  const entries = [];
  const cityCentroid = candidate({
    name: "City of Calamba",
    layer: "locality",
    region: "CALABARZON",
    county: "Laguna",
    neighbourhood: null,
    label: "DO NOT LOG FULL PROVIDER LABEL",
    api_key: "DO NOT LOG API KEY"
  });

  try {
    const service = createVenueGeocodingService({
      directory,
      diagnosticLog: (message, details) => entries.push({ message, details }),
      provider: {
        name: "test-provider",
        geocodeStructured: async () => ({ status: "ok", candidates: [cityCentroid] }),
        geocode: async () => ({ status: "ok", candidates: [cityCentroid] }),
        geocodeOsmBarangay: async () => ({ status: "ok", candidates: [cityCentroid] })
      }
    });

    const result = await service.geocodeBookingVenue(venue);
    assert.equal(result.reason, "inconsistent_or_unresolved_location");

    const attempts = entries.filter(entry => entry.message === "Venue geocode attempt:");
    const attemptTypes = attempts.map(entry => entry.details.query_type);
    assert.ok(attemptTypes.includes("structured locality"));
    assert.ok(attemptTypes.includes("structured county"));
    assert.ok(attemptTypes.includes("text fallback"));
    assert.ok(attemptTypes.includes("osm barangay fallback"));
    assert.ok(attemptTypes.indexOf("text fallback") > attemptTypes.indexOf("structured locality"));
    for (const attempt of attempts) {
      assert.deepEqual(attempt.details.administrative_query, {
        barangay: "Barangay 3",
        city: "City of Calamba",
        province: "Laguna"
      });
      assert.equal(attempt.details.provider_status, "ok");
    }

    const candidates = entries.filter(entry => entry.message === "Venue geocode candidate:");
    assert.equal(candidates.length, attempts.length);
    assert.deepEqual(Object.keys(candidates[0].details), [
      "name", "layer", "country", "country_a", "region", "region_a",
      "county", "locality", "localadmin", "borough", "neighbourhood",
      "source", "confidence", "latitude", "longitude"
    ]);

    const serialized = JSON.stringify(entries);
    assert.doesNotMatch(
      serialized,
      /DO NOT LOG THIS VENUE|DO NOT LOG THIS UNIT|DO NOT LOG THIS STREET|DO NOT LOG FULL PROVIDER LABEL|DO NOT LOG API KEY/
    );

    const rejection = entries.find(entry => entry.message === "Venue geocode candidate rejected:");
    assert.equal(rejection.details.reason, "barangay_mismatch");
    assert.equal(rejection.details.expected, "3");
    assert.equal(rejection.details.actual.name, "City of Calamba");
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("matcher diagnostics preserve all existing fail-closed rejection branches", () => {
  const rejections = [];
  selectTrustedCandidate([
    candidate({}, { latitude: 91 }),
    candidate({ country: "United States", country_a: "USA" }),
    candidate({ layer: "address" }),
    candidate({ region: "CALABARZON" }),
    candidate({ locality: "City of Cabuyao" }),
    candidate({ neighbourhood: "Barangay 4", name: "Barangay 4" })
  ], venue, {
    onRejected: (_candidate, reason, details) => rejections.push({ reason, details })
  });

  assert.deepEqual(rejections.map(entry => entry.reason), [
    "invalid_coordinate",
    "wrong_country",
    "unsupported_layer",
    "province_mismatch",
    "city_mismatch",
    "barangay_mismatch"
  ]);
  assert.equal(rejections[3].details.expected, "laguna");
  assert.deepEqual(rejections[3].details.actual, { region: "CALABARZON" });
  assert.equal(rejections[4].details.expected, "calamba");
  assert.deepEqual(rejections[4].details.actual, { locality: "City of Cabuyao" });
});

test("production bypasses venue diagnostics while keeping fail-closed behavior", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  const entries = [];

  try {
    const service = createVenueGeocodingService({
      directory,
      diagnosticLog: (...args) => entries.push(args),
      provider: {
        name: "test-provider",
        geocode: async () => ({
          status: "ok",
          candidates: [candidate({ region: "CALABARZON" })]
        }),
        geocodeOsmBarangay: async () => ({
          status: "ok",
          candidates: [candidate({ region: "CALABARZON" })]
        })
      }
    });

    const result = await service.geocodeBookingVenue(venue);
    assert.equal(result.status, "needs_review");
    assert.equal(entries.length, 0);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("development diagnostics include safe provider failure reason and HTTP status", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  const entries = [];

  try {
    const provider = createOpenRouteServiceProvider({
      apiKey: "test-key-that-must-not-be-logged",
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({})
      })
    });
    const service = createVenueGeocodingService({
      directory,
      diagnosticLog: (message, details) => entries.push({ message, details }),
      provider
    });

    const result = await service.geocodeBookingVenue(venue);
    assert.equal(result.status, "unavailable");
    const providerFailures = entries.filter(
      entry => entry.message === "Venue geocode provider failure:"
    );
    assert.ok(providerFailures.length >= 4);
    assert.ok(providerFailures.some(entry => entry.details.query_type === "structured locality"));
    assert.ok(providerFailures.some(entry => entry.details.query_type === "structured county"));
    assert.ok(providerFailures.some(entry => entry.details.query_type === "text fallback"));
    assert.deepEqual(providerFailures.at(-1).details, {
      query_type: "osm barangay fallback",
      provider_status: "unavailable",
      provider_reason: "provider_http_error",
      http_status: 400
    });
    assert.doesNotMatch(
      JSON.stringify(providerFailures),
      /Authorization|test-key-that-must-not-be-logged|Private|payment|token/i
    );
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

async function verifyPhilippineBarangayFallback({ barangay, city, latitude, longitude }) {
  const trustedVenue = {
    venue_barangay: barangay,
    venue_barangay_code: "trusted-barangay-code",
    venue_city: city,
    venue_city_code: "trusted-city-code",
    venue_province: "Laguna",
    venue_province_code: "trusted-province-code"
  };
  const calls = [];
  const cityCentroid = candidate({
    name: city,
    layer: "locality",
    region: "CALABARZON",
    county: "Laguna",
    locality: city,
    neighbourhood: null
  }, { latitude, longitude });
  const barangayCandidate = candidate({
    name: barangay,
    layer: "neighbourhood",
    region: "CALABARZON",
    county: "Laguna",
    locality: city,
    neighbourhood: barangay
  }, { latitude, longitude });
  const service = createVenueGeocodingService({
    directory: {
      available: true,
      resolveHierarchy: () => ({
        province: { code: "trusted-province-code", name: "Laguna" },
        city: { code: "trusted-city-code", name: city },
        barangay: { code: "trusted-barangay-code", name: barangay }
      })
    },
    diagnosticLog: () => {},
    provider: {
      name: "test-provider",
      geocodeStructured: async request => {
        calls.push(request.locality ? "structured locality" : "structured county");
        return { status: "ok", candidates: [cityCentroid] };
      },
      geocode: async () => {
        calls.push("text fallback");
        return { status: "ok", candidates: [barangayCandidate] };
      }
    }
  });
  return { result: await service.geocodeBookingVenue(trustedVenue), calls };
}

test("Dita, City of Santa Rosa, Laguna accepts a later verified Barangay fallback", async () => {
  const { result, calls } = await verifyPhilippineBarangayFallback({
    barangay: "Dita",
    city: "City of Santa Rosa",
    latitude: 14.312,
    longitude: 121.105
  });
  assert.equal(result.status, "verified");
  assert.equal(result.reason, "provider_geocode");
  assert.ok(calls.includes("structured locality"));
  assert.ok(calls.includes("text fallback"));
});

test("Bagong Silang, City of San Pedro, Laguna accepts a later verified Barangay fallback", async () => {
  const { result, calls } = await verifyPhilippineBarangayFallback({
    barangay: "Bagong Silang",
    city: "City of San Pedro",
    latitude: 14.348,
    longitude: 121.061
  });
  assert.equal(result.status, "verified");
  assert.equal(result.reason, "provider_geocode");
  assert.ok(calls.includes("structured county"));
  assert.ok(calls.includes("text fallback"));
});
