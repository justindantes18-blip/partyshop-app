const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  createRoutingCache
} = require("../src/services/routing/routing-cache");
const {
  createOpenRouteServiceProvider
} = require("../src/services/routing/openrouteservice-provider");
const {
  normalizeCoordinate,
  routeCacheKey,
  presentationValues,
  createRoutingService
} = require("../src/services/routing/routing-service");
const {
  createVenueFingerprint,
  buildVenueGeocodingQueries,
  selectTrustedCandidate,
  createVenueGeocodingService
} = require("../src/services/location/venue-geocoding-service");

const databaseQueryPath = require.resolve("../src/database/query");
require.cache[databaseQueryPath] = {
  id: databaseQueryPath,
  filename: databaseQueryPath,
  loaded: true,
  exports: {
    dbQuery: async () => {
      throw new Error("DB access is not available in this unit test.");
    }
  }
};
const dbPoolPath = require.resolve("../db");
require.cache[dbPoolPath] = {
  id: dbPoolPath,
  filename: dbPoolPath,
  loaded: true,
  exports: {}
};

const {
  BOOKING_ROUTING_COLUMNS,
  BOOKING_ROUTE_DIRECTIONS,

  inspectBookingRoutingSchema,

  storedVerifiedVenueCoordinate,
  loadStoredBookingVenueRoute,

  persistVenueGeocode,
  createBookingVenueRoutingAnalysis
} = require(
  "../src/services/booking/booking-venue-routing"
);
const {
  createBookingVenueRoutingRoutes
} = require("../src/routes/booking/booking-venue-routing-routes");
const {
  requireBackOffice
} = require("../src/middleware/auth");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function structuredVenue(overrides = {}) {
  return {
    id: 20,
    booking_code: "BK-ROUTE",
    venue: "The Garden, 12 Aguinaldo Highway, Barangay Habay I, Bacoor City, Cavite",
    venue_name: "The Garden",
    venue_house_unit: "12",
    venue_street: "Aguinaldo Highway",
    venue_barangay: "Habay I",
    venue_barangay_code: "0421030100",
    venue_city: "City of Bacoor",
    venue_city_code: "0421030000",
    venue_province: "Cavite",
    venue_province_code: "0421000000",
    venue_latitude: null,
    venue_longitude: null,
    venue_geocode_status: null,
    venue_geocoded_at: null,
    ...overrides
  };
}

function candidate(overrides = {}) {
  return {
    latitude: 14.4594,
    longitude: 120.9575,
    metadata: {
      name: "Habay I",
      layer: "neighbourhood",
      source: "whosonfirst",
      country: "Philippines",
      country_a: "PHL",
      region: "Cavite",
      locality: "Bacoor",
      neighbourhood: "Habay I",
      confidence: 0.9
    },
    ...overrides
  };
}

const structuredVenueDirectory = Object.freeze({
  available: true,
  resolveHierarchy() {
    return {
      province: { code: "0421000000", name: "Cavite" },
      city: { code: "0421030000", name: "City of Bacoor" },
      barangay: { code: "0421030100", name: "Habay I" }
    };
  }
});

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

test("scheduling geocoding uses only the trusted administrative location", () => {
  const queries = buildVenueGeocodingQueries({
    ...structuredVenue(),
    customer_name: "Secret Customer",
    phone: "09171234567",
    email: "private@example.com",
    payment_reference: "pay_secret"
  });
  assert.equal(queries.length, 1);
  assert.equal(queries[0], "Habay I, City of Bacoor, Cavite, Philippines");
  assert.equal(queries.every(query => query.endsWith("Philippines")), true);
  assert.doesNotMatch(
    queries.join(" "),
    /The Garden|Aguinaldo Highway|Secret Customer|09171234567|private@example|pay_secret/
  );
});

test("name fallback geocodes only with a complete administrative hierarchy", () => {
  assert.deepEqual(buildVenueGeocodingQueries({ venue: "Legacy Hall" }), []);
  assert.deepEqual(
    buildVenueGeocodingQueries({
      venue: "Legacy Hall",
      venue_barangay: "Habay I",
      venue_city: "City of Bacoor",
      venue_province: "Cavite"
    }),
    ["Habay I, City of Bacoor, Cavite, Philippines"]
  );
});

test("venue fingerprint uses PSGC identity and ignores exact-address fields", () => {
  const first = createVenueFingerprint({ ...structuredVenue(), customer_name: "A" });
  const same = createVenueFingerprint({ ...structuredVenue(), customer_name: "B", phone: "999" });
  const sameBarangay = createVenueFingerprint({ ...structuredVenue(), venue_street: "New Road" });
  const changed = createVenueFingerprint({ ...structuredVenue(), venue_barangay_code: "0421030101" });
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, same);
  assert.equal(first, sameBarangay);
  assert.notEqual(first, changed);
});

test("trusted geocode selection rejects invalid, foreign, wrong Province, and wrong City results", () => {
  assert.equal(selectTrustedCandidate([{ ...candidate(), latitude: 91 }], structuredVenue()).status, "no_match");
  assert.equal(selectTrustedCandidate([{ ...candidate(), longitude: -181 }], structuredVenue()).status, "no_match");
  assert.equal(selectTrustedCandidate([candidate({ metadata: { ...candidate().metadata, country_a: "USA" } })], structuredVenue()).status, "no_match");
  assert.equal(selectTrustedCandidate([candidate({ metadata: { ...candidate().metadata, region: "Laguna" } })], structuredVenue()).status, "no_match");
  assert.equal(selectTrustedCandidate([candidate({ metadata: { ...candidate().metadata, locality: "Imus" } })], structuredVenue()).status, "no_match");
  assert.equal(selectTrustedCandidate([candidate()], structuredVenue()).status, "verified");
});

test("equally plausible different geocoding results require review", () => {
  const result = selectTrustedCandidate([
    candidate(),
    candidate({ latitude: 14.47, longitude: 120.96 })
  ], structuredVenue());
  assert.equal(result.status, "ambiguous");
});

test("OpenRouteService geocoding uses Authorization header and validates its feature structure", async () => {
  let request;
  const provider = createOpenRouteServiceProvider({
    apiKey: "ors-super-secret",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return response({ features: [{ geometry: { coordinates: [120.9575, 14.4594] }, properties: candidate().metadata }] });
    }
  });
  const result = await provider.geocode({ text: "The Garden, Bacoor, Cavite, Philippines" });
  assert.equal(result.status, "ok");
  assert.deepEqual(result.candidates[0].latitude, 14.4594);
  assert.equal(request.options.headers.Authorization, "ors-super-secret");
  assert.doesNotMatch(request.url, /ors-super-secret/);
  assert.match(request.url, /boundary\.country=PH/);
  assert.equal(JSON.stringify(result).includes("ors-super-secret"), false);
});

test("missing key, timeout, HTTP failure, and malformed geocoding response are safely mapped", async () => {
  let calls = 0;
  const missing = createOpenRouteServiceProvider({ apiKey: "", fetchImpl: async () => { calls += 1; } });
  assert.equal((await missing.geocode({ text: "Bacoor" })).reason, "missing_api_key");
  assert.equal(calls, 0);
  const timeout = createOpenRouteServiceProvider({ apiKey: "secret", fetchImpl: async () => {
    const error = new Error("secret should not escape");
    error.name = "AbortError";
    throw error;
  } });
  assert.deepEqual(await timeout.geocode({ text: "Bacoor" }), {
    status: "unavailable",
    reason: "provider_timeout",
    provider: "openrouteservice"
  });
  const failure = createOpenRouteServiceProvider({ apiKey: "secret", fetchImpl: async () => response({}, 503) });
  assert.equal((await failure.geocode({ text: "Bacoor" })).reason, "provider_http_error");
  const malformed = createOpenRouteServiceProvider({ apiKey: "secret", fetchImpl: async () => response({ no_features: true }) });
  assert.equal((await malformed.geocode({ text: "Bacoor" })).reason, "malformed_provider_response");
});

test("venue geocoding accepts valid results and safely maps ambiguity, inconsistency, and provider failure", async () => {
  const verified = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => ({ status: "ok", provider: "mock", candidates: [candidate()] }) }
  });
  assert.equal((await verified.geocodeBookingVenue(structuredVenue())).status, "verified");

  const ambiguous = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => ({ status: "ok", candidates: [candidate(), candidate({ latitude: 14.47 })] }) }
  });
  assert.equal((await ambiguous.geocodeBookingVenue(structuredVenue())).reason, "ambiguous_geocoding_result");

  const mismatch = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => ({ status: "ok", candidates: [candidate({ metadata: { region: "Laguna" } })] }) }
  });
  assert.equal((await mismatch.geocodeBookingVenue(structuredVenue())).status, "needs_review");

  const unavailable = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => ({ status: "unavailable", reason: "provider_timeout" }) }
  });
  assert.equal((await unavailable.geocodeBookingVenue(structuredVenue())).status, "unavailable");
});

test("valid administrative coordinates are reused when only the exact street changes", async () => {
  let calls = 0;
  const service = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => {
      calls += 1;
      return { status: "ok", candidates: [candidate()] };
    } }
  });
  const stored = structuredVenue({
    venue_latitude: 14.4594,
    venue_longitude: 120.9575,
    venue_geocode_status: "verified",
    venue_coordinate_fingerprint: createVenueFingerprint(structuredVenue())
  });
  const reused = await service.geocodeBookingVenue(stored);
  assert.equal(reused.reused, true);
  assert.equal(calls, 0);
  const changed = await service.geocodeBookingVenue({ ...stored, venue_street: "Changed Street" });
  assert.equal(changed.reason, "stored_coordinates");
  assert.equal(changed.reused, true);
  assert.equal(calls, 0);
});

test("identical geocoding requests reuse cache instead of repeating provider calls", async () => {
  let calls = 0;
  const service = createVenueGeocodingService({
    directory: structuredVenueDirectory,
    provider: { name: "mock", geocode: async () => { calls += 1; return { status: "ok", candidates: [candidate()] }; } }
  });
  await service.geocodeBookingVenue(structuredVenue({ id: 0 }));
  const second = await service.geocodeBookingVenue(structuredVenue({ id: 0 }));
  assert.equal(second.reused, true);
  assert.equal(calls, 1);
});

test("routing coordinates enforce finite bounds and missing shop values do not become zero", () => {
  assert.deepEqual(normalizeCoordinate({ latitude: "14.5", longitude: "120.9" }), { latitude: 14.5, longitude: 120.9 });
  assert.equal(normalizeCoordinate({ latitude: "", longitude: "" }), null);
  assert.equal(normalizeCoordinate({ latitude: 91, longitude: 120 }), null);
  assert.equal(normalizeCoordinate({ latitude: 14, longitude: 181 }), null);
});

test("OpenRouteService driving route sends lon/lat and retains authoritative base units", async () => {
  let request;
  const provider = createOpenRouteServiceProvider({
    apiKey: "ors-secret",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return response({ routes: [{ summary: { distance: 12840.5, duration: 1980.25 } }] });
    }
  });
  const result = await provider.getDrivingRoute({
    origin: { latitude: 14.5, longitude: 120.9 },
    destination: { latitude: 14.6, longitude: 121.0 }
  });
  assert.equal(result.distance_meters, 12840.5);
  assert.equal(result.duration_seconds, 1980.25);
  assert.match(request.url, /v2\/directions\/driving-car$/);
  assert.deepEqual(JSON.parse(request.options.body).coordinates, [[120.9, 14.5], [121, 14.6]]);
  assert.equal(JSON.stringify(result).includes("ors-secret"), false);
});

test("routing service supports PartyShop to venue and venue to PartyShop as distinct driving legs", async () => {
  const calls = [];
  const service = createRoutingService({
    shopLatitude: 14.4,
    shopLongitude: 120.9,
    provider: { name: "mock", getDrivingRoute: async input => {
      calls.push(input);
      return { status: "verified", distance_meters: calls.length * 1000, duration_seconds: calls.length * 60, provider: "mock" };
    } }
  });
  const routes = await service.getShopVenueRoutes({ latitude: 14.5, longitude: 121 });
  assert.equal(routes.status, "verified");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].origin, { latitude: 14.4, longitude: 120.9 });
  assert.deepEqual(calls[1].destination, { latitude: 14.4, longitude: 120.9 });
  assert.equal(routes.partyshop_to_venue.distance_meters, 1000);
  assert.equal(routes.venue_to_partyshop.distance_meters, 2000);
});

test("route conversion is presentation-only and uses one decimal km plus ceiling minutes", () => {
  assert.deepEqual(presentationValues(12840, 1980), {
    distance_km: 12.8,
    travel_minutes: 33,
    travel_time_basis: "ors_route_duration"
  });
  assert.deepEqual(presentationValues(250000, 2400), {
    distance_km: 250,
    travel_minutes: 40,
    travel_time_basis: "ors_route_duration"
  });
});

test("route cache is directional, expires, remains bounded, and rerender-equivalent calls reuse it", async () => {
  let now = 1000;
  const cache = createRoutingCache({ maxEntries: 2, ttlMs: 100, now: () => now });
  const a = { latitude: 14.1, longitude: 120.1 };
  const b = { latitude: 14.2, longitude: 120.2 };
  assert.notEqual(routeCacheKey(a, b), routeCacheKey(b, a));
  cache.set("one", 1);
  cache.set("two", 2);
  cache.set("three", 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.get("one"), undefined);
  now = 1200;
  assert.equal(cache.get("two"), undefined);

  let providerCalls = 0;
  const routeCache = createRoutingCache({ ttlMs: 100, now: () => now });
  const service = createRoutingService({ cache: routeCache, provider: {
    name: "mock",
    getDrivingRoute: async () => { providerCalls += 1; return { status: "verified", distance_meters: 5000, duration_seconds: 600, provider: "mock" }; }
  } });
  const input = { origin: a, destination: b };
  await service.getDrivingRoute(input);
  const rerender = await service.getDrivingRoute(input);
  assert.equal(rerender.reused, true);
  assert.equal(providerCalls, 1);
  now += 101;
  await service.getDrivingRoute(input);
  assert.equal(providerCalls, 2);
});

test("failed routes are not cached and malformed, timeout, unavailable, and invalid routes stay safe", async () => {
  let calls = 0;
  const service = createRoutingService({ provider: {
    name: "mock",
    getDrivingRoute: async () => { calls += 1; return { status: "unavailable", reason: "provider_timeout", secret: "must-not-return" }; }
  } });
  const input = { origin: { latitude: 14, longitude: 120 }, destination: { latitude: 15, longitude: 121 } };
  const first = await service.getDrivingRoute(input);
  await service.getDrivingRoute(input);
  assert.equal(calls, 2);
  assert.equal(first.reason, "provider_timeout");
  assert.equal(JSON.stringify(first).includes("must-not-return"), false);
  assert.equal((await service.getDrivingRoute({ origin: { latitude: 999, longitude: 120 }, destination: input.destination })).status, "needs_review");

  const malformedProvider = createOpenRouteServiceProvider({ apiKey: "key", fetchImpl: async () => response({ routes: [{}] }) });
  assert.equal((await malformedProvider.getDrivingRoute(input)).reason, "malformed_provider_response");
  const unavailableProvider = createOpenRouteServiceProvider({ apiKey: "key", fetchImpl: async () => response({}, 404) });
  assert.equal((await unavailableProvider.getDrivingRoute(input)).reason, "route_or_location_unavailable");
  const missingKeyProvider = createOpenRouteServiceProvider({ apiKey: "", fetchImpl: async () => { throw new Error("must not call"); } });
  assert.equal((await missingKeyProvider.getDrivingRoute(input)).reason, "missing_api_key");
  const timeoutProvider = createOpenRouteServiceProvider({ apiKey: "key", fetchImpl: async () => {
    const error = new Error("key must not escape");
    error.name = "AbortError";
    throw error;
  } });
  assert.equal((await timeoutProvider.getDrivingRoute(input)).reason, "provider_timeout");
});

test("missing shop coordinates make both routing legs unavailable without a provider call", async () => {
  let calls = 0;
  const service = createRoutingService({
    shopLatitude: "",
    shopLongitude: "",
    provider: { getDrivingRoute: async () => { calls += 1; } }
  });
  const result = await service.getShopVenueRoutes({ latitude: 14.5, longitude: 120.9 });
  assert.equal(result.reason, "invalid_shop_coordinates");
  assert.equal(calls, 0);
});

test("routing schema inspection reports missing fields and never mutates schema", async () => {
  const capability = await inspectBookingRoutingSchema(async () => [{ Field: "venue" }]);
  assert.equal(capability.available, false);
  assert.ok(capability.missing_columns.includes("venue_latitude"));
  const source = read("src/services/booking/booking-venue-routing.js");
  assert.doesNotMatch(source, /ALTER TABLE|CREATE TABLE|DROP TABLE/i);
});

test("coordinate persistence uses parameterized unchanged-venue guards and stores only verified coordinates", async () => {
  const writes = [];
  const query = async (sql, values) => { writes.push({ sql, values }); return { affectedRows: 1 }; };
  await persistVenueGeocode(structuredVenue(), {
    status: "verified",
    latitude: 14.5,
    longitude: 120.9,
    fingerprint: createVenueFingerprint(structuredVenue())
  }, query);
  await persistVenueGeocode(structuredVenue(), { status: "needs_review" }, query);
  assert.match(writes[0].sql, /venue_geocoded_at = UTC_TIMESTAMP\(\)/);
  assert.match(writes[0].sql, /venue_barangay <=> \?/);
  assert.deepEqual(writes[0].values.slice(0, 3), [14.5, 120.9, "verified"]);
  assert.deepEqual(writes[1].values.slice(0, 3), [null, null, "needs_review"]);
  assert.match(writes[1].sql, /venue_geocoded_at = NULL/);
});

test("explicit Booking analysis geocodes, persists outside transactions, and returns both normalized routes", async () => {
  const booking = structuredVenue();
  const writes = [];
  const query = async (sql, values = []) => {
    if (sql.startsWith("SHOW COLUMNS")) return BOOKING_ROUTING_COLUMNS.map(Field => ({ Field }));
    if (sql.includes("FROM bookings")) return [booking];
    writes.push({ sql, values });
    return { affectedRows: 1 };
  };
  const analysis = createBookingVenueRoutingAnalysis({
    query,
    geocodingService: { geocodeBookingVenue: async () => ({ status: "verified", status_label: "Verified", reason: "provider_geocode", provider: "mock", latitude: 14.5, longitude: 120.9, fingerprint: createVenueFingerprint(booking), reused: false }) },
    routingService: { getShopVenueRoutes: async () => ({
      status: "verified",
      partyshop_to_venue: { status: "verified", distance_meters: 1000, duration_seconds: 120, provider: "mock" },
      venue_to_partyshop: { status: "verified", distance_meters: 1100, duration_seconds: 130, provider: "mock" }
    }) }
  });
  const result = await analysis.analyzeBookingVenue(20);
  assert.equal(writes.length, 1);
  assert.equal(result.routes.partyshop_to_venue.distance_meters, 1000);
  assert.equal(result.routes.venue_to_partyshop.duration_seconds, 130);
  assert.equal(result.provenance.ai_used, false);
});

test("analysis does not overwrite when the venue changes during provider work", async () => {
  const query = async sql => {
    if (sql.startsWith("SHOW COLUMNS")) return BOOKING_ROUTING_COLUMNS.map(Field => ({ Field }));
    if (sql.includes("FROM bookings")) return [structuredVenue()];
    return { affectedRows: 0 };
  };
  let routed = false;
  const analysis = createBookingVenueRoutingAnalysis({
    query,
    geocodingService: { geocodeBookingVenue: async () => ({ status: "verified", status_label: "Verified", latitude: 14.5, longitude: 120.9, fingerprint: createVenueFingerprint(structuredVenue()), reused: false }) },
    routingService: { getShopVenueRoutes: async () => { routed = true; } }
  });
  const result = await analysis.analyzeBookingVenue(20);
  assert.equal(result.reason, "venue_changed_during_analysis");
  assert.equal(routed, false);
});

test("routing analysis is staff-only, explicitly requested, rate-limited, and absent from checkout/payment code", () => {
  assert.equal(typeof createBookingVenueRoutingRoutes, "function");
  assert.equal(typeof requireBackOffice, "function");
  const route = read("src/routes/booking/booking-venue-routing-routes.js");
  const server = read("server.js");
  const checkout = [
    read("src/routes/booking/booking-create-routes.js"),
    read("src/services/booking/booking-creation.js"),
    read("src/services/checkout/prepared-booking-checkout.js")
  ].join("\n");
  assert.match(route, /requireBackOffice/);
  assert.match(route, /venue-routing\/analyze/);
  assert.match(server, /routingAnalysisLimiter/);
  assert.doesNotMatch(checkout, /openrouteservice|venue-routing|geocodeBookingVenue|getShopVenueRoutes/i);
});

test("routing foundation adds no map library, visible map, AI geocoding, or final conflict arithmetic", () => {
  const packageJson = read("package.json");
  const foundation = [
    read("src/services/routing/openrouteservice-provider.js"),
    read("src/services/routing/routing-service.js"),
    read("src/services/location/venue-geocoding-service.js"),
    read("src/services/booking/booking-venue-routing.js")
  ].join("\n");
  assert.doesNotMatch(packageJson, /leaflet|maplibre|google.maps/i);
  assert.doesNotMatch(foundation, /callOpenAI|haversine|previous event end|setup_minutes|preparation_minutes/i);
  assert.doesNotMatch(foundation, /customer_name|customer_phone|email|paymongo|booking_qr_token/i);
  assert.doesNotMatch(read("src/services/routing/openrouteservice-provider.js"), /console\.|logServerError/);
});

test(
  "directional routing requests only PartyShop to venue when requested",
  async () => {
    const calls = [];

    const service =
      createRoutingService({
        shopLatitude: 14.4,
        shopLongitude: 120.9,

        provider: {
          name: "mock",

          getDrivingRoute:
            async input => {
              calls.push(input);

              return {
                status:
                  "verified",

                distance_meters:
                  5000,

                duration_seconds:
                  600,

                provider:
                  "mock"
              };
            }
        }
      });

    const result =
      await service
        .getPartyShopToVenueRoute({
          latitude: 14.5,
          longitude: 121
        });

    assert.equal(
      result.status,
      "verified"
    );

    assert.equal(
      calls.length,
      1
    );

    assert.deepEqual(
      calls[0].origin,
      {
        latitude: 14.4,
        longitude: 120.9
      }
    );

    assert.deepEqual(
      calls[0].destination,
      {
        latitude: 14.5,
        longitude: 121
      }
    );
  }
);

test(
  "directional routing requests only venue to PartyShop when requested",
  async () => {
    const calls = [];

    const service =
      createRoutingService({
        shopLatitude: 14.4,
        shopLongitude: 120.9,

        provider: {
          name: "mock",

          getDrivingRoute:
            async input => {
              calls.push(input);

              return {
                status:
                  "verified",

                distance_meters:
                  7000,

                duration_seconds:
                  900,

                provider:
                  "mock"
              };
            }
        }
      });

    const result =
      await service
        .getVenueToPartyShopRoute({
          latitude: 14.5,
          longitude: 121
        });

    assert.equal(
      result.status,
      "verified"
    );

    assert.equal(
      calls.length,
      1
    );

    assert.deepEqual(
      calls[0].origin,
      {
        latitude: 14.5,
        longitude: 121
      }
    );

    assert.deepEqual(
      calls[0].destination,
      {
        latitude: 14.4,
        longitude: 120.9
      }
    );
  }
);

test(
  "stored Booking routing requires verified stored coordinates",
  () => {
    const verifiedBooking = structuredVenue({
      venue_geocode_status: "verified",
      venue_latitude: "14.5",
      venue_longitude: "120.9"
    });
    verifiedBooking.venue_coordinate_fingerprint = createVenueFingerprint(verifiedBooking);
    assert.deepEqual(
      storedVerifiedVenueCoordinate(verifiedBooking),

      {
        latitude: 14.5,
        longitude: 120.9
      }
    );

    assert.equal(
      storedVerifiedVenueCoordinate({
        venue_geocode_status:
          "needs_review",

        venue_latitude:
          14.5,

        venue_longitude:
          120.9
      }),

      null
    );

    assert.equal(
      storedVerifiedVenueCoordinate({
        ...verifiedBooking,
        venue_coordinate_fingerprint: null
      }),
      null
    );

    assert.equal(
      storedVerifiedVenueCoordinate({
        ...verifiedBooking,
        venue_barangay_code: "0421030101"
      }),
      null
    );

    assert.equal(
      storedVerifiedVenueCoordinate({
        venue_geocode_status:
          "verified",

        venue_latitude:
          null,

        venue_longitude:
          null
      }),

      null
    );
  }
);

test(
  "stored Booking route loader reads verified coordinates without geocoding or database writes",
  async () => {
    const queries = [];

    let outboundCalls = 0;
    let inboundCalls = 0;

    const allColumns =
      BOOKING_ROUTING_COLUMNS.map(
        Field => ({
          Field
        })
      );

    const booking =
      structuredVenue({
        venue_latitude:
          14.4594,

        venue_longitude:
          120.9575,

        venue_geocode_status:
          "verified",

        venue_coordinate_fingerprint:
          createVenueFingerprint(structuredVenue())
      });

    const result =
      await loadStoredBookingVenueRoute(
        20,

        BOOKING_ROUTE_DIRECTIONS
          .PARTYSHOP_TO_VENUE,

        {
          query:
            async (
              sql,
              params
            ) => {
              queries.push({
                sql,
                params
              });

              if (
                /^SHOW COLUMNS/i.test(
                  sql.trim()
                )
              ) {
                return allColumns;
              }

              assert.match(
                sql.trim(),
                /^SELECT/i
              );

              assert.doesNotMatch(
                sql,
                /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i
              );

              if (
                /FROM bookings/.test(
                  sql
                )
              ) {
                return [
                  booking
                ];
              }

              throw new Error(
                "Unexpected routing query."
              );
            },

          routingService: {
            getPartyShopToVenueRoute:
              async coordinate => {
                outboundCalls += 1;

                assert.deepEqual(
                  coordinate,
                  {
                    latitude:
                      14.4594,

                    longitude:
                      120.9575
                  }
                );

                return {
                  status:
                    "verified",

                  distance_meters:
                    12000,

                  duration_seconds:
                    1800,

                  distance_km:
                    12,

                  travel_minutes:
                    30,

                  provider:
                    "mock",

                  profile:
                    "driving-car",

                  reused:
                    false
                };
              },

            getVenueToPartyShopRoute:
              async () => {
                inboundCalls += 1;

                throw new Error(
                  "Wrong direction called."
                );
              }
          }
        }
      );

    assert.equal(
      result.status,
      "verified"
    );

    assert.equal(
      result.direction,
      "partyshop_to_venue"
    );

    assert.equal(
      result.route
        .duration_seconds,
      1800
    );

    assert.equal(
      outboundCalls,
      1
    );

    assert.equal(
      inboundCalls,
      0
    );

    assert.equal(
      queries.length,
      2
    );
  }
);

test(
  "stored Booking routing does not geocode missing coordinates and returns Needs Review",
  async () => {
    let routingCalls = 0;

    const result =
      await loadStoredBookingVenueRoute(
        20,

        BOOKING_ROUTE_DIRECTIONS
          .VENUE_TO_PARTYSHOP,

        {
          query:
            async sql => {
              if (
                /^SHOW COLUMNS/i.test(
                  sql.trim()
                )
              ) {
                return (
                  BOOKING_ROUTING_COLUMNS
                    .map(
                      Field => ({
                        Field
                      })
                    )
                );
              }

              if (
                /FROM bookings/.test(
                  sql
                )
              ) {
                return [
                  structuredVenue({
                    venue_latitude:
                      null,

                    venue_longitude:
                      null,

                    venue_geocode_status:
                      null
                  })
                ];
              }

              throw new Error(
                "Unexpected query."
              );
            },

          routingService: {
            getVenueToPartyShopRoute:
              async () => {
                routingCalls += 1;

                throw new Error(
                  "Routing must not run."
                );
              }
          }
        }
      );

    assert.equal(
      result.status,
      "needs_review"
    );

    assert.equal(
      result.reason,
      "verified_venue_coordinates_unavailable"
    );

    assert.equal(
      routingCalls,
      0
    );
  }
);
