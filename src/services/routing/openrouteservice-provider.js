const ORS_PROVIDER_NAME = "openrouteservice";
const ORS_BASE_URL = "https://api.heigit.org";

const ADMIN_GEOCODING_LAYERS = Object.freeze([
  "neighbourhood",
  "borough",
  "localadmin",
  "locality",
  "county"
]);

const ALLOWED_GEOCODING_SOURCES = Object.freeze([
  "openstreetmap"
]);

const OSM_BARANGAY_GEOCODING_LAYERS = Object.freeze([
  "venue"
]);

function safeProviderFailure(reason, status = "unavailable", details = {}) {
  return Object.freeze({
    status,
    reason,
    provider: ORS_PROVIDER_NAME,
    ...details
  });
}

function validCoordinatePair(coordinates) {
  return Array.isArray(coordinates) &&
    coordinates.length >= 2 &&
    Number.isFinite(Number(coordinates[0])) &&
    Number(coordinates[0]) >= -180 &&
    Number(coordinates[0]) <= 180 &&
    Number.isFinite(Number(coordinates[1])) &&
    Number(coordinates[1]) >= -90 &&
    Number(coordinates[1]) <= 90;
}

function cleanMetadata(properties = {}) {
  const fields = [
    "label",
    "name",
    "layer",
    "country",
    "country_a",
    "region",
    "region_a",
    "county",
    "locality",
    "localadmin",
    "borough",
    "neighbourhood",
    "source",
    "confidence"
  ];

  return Object.fromEntries(fields.flatMap(field => {
    const value = properties?.[field];

    if (field === "confidence") {
      return Number.isFinite(Number(value))
        ? [[field, Number(value)]]
        : [];
    }

    const text = String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);

    return text ? [[field, text]] : [];
  }));
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (_error) {
    return null;
  }
}

function boundedResultSize(value, fallback = 10) {
  return Math.max(
    1,
    Math.min(10, Number(value) || fallback)
  );
}

function cleanLayerList(layers) {
  const source = Array.isArray(layers)
    ? layers
    : String(layers || "")
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);

  const allowed = new Set(ADMIN_GEOCODING_LAYERS);
  return [...new Set(source.filter(layer => allowed.has(layer)))];
}

function cleanSourceList(sources) {
  const source = Array.isArray(sources)
    ? sources
    : String(sources || "")
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);
  const allowed = new Set(ALLOWED_GEOCODING_SOURCES);

  return [
    ...new Set(
      source
        .map(value => String(value || "").trim().toLowerCase())
        .filter(value => allowed.has(value))
    )
  ];
}

function featuresToCandidates(features, size) {
  return (Array.isArray(features) ? features : [])
    .slice(0, boundedResultSize(size))
    .flatMap(feature => {
      const coordinates = feature?.geometry?.coordinates;
      if (!validCoordinatePair(coordinates)) return [];

      return [{
        longitude: Number(coordinates[0]),
        latitude: Number(coordinates[1]),
        metadata: cleanMetadata(feature?.properties)
      }];
    });
}

function createOpenRouteServiceProvider({
  apiKey = process.env.ORS_API_KEY,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  baseUrl = ORS_BASE_URL
} = {}) {
  const key = String(apiKey || "").trim();
  const boundedTimeout = Math.max(
    1000,
    Math.min(20000, Number(timeoutMs) || 8000)
  );
  const endpoint = String(baseUrl || ORS_BASE_URL).replace(/\/+$/, "");

  async function request(url, options = {}) {
    if (!key) return safeProviderFailure("missing_api_key");
    if (typeof fetchImpl !== "function") return safeProviderFailure("fetch_unavailable");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), boundedTimeout);

    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(options.headers || {}),
          Authorization: key
        }
      });

      if (!response?.ok) {
        const httpStatus = Number(response?.status);
        return safeProviderFailure(
          response?.status === 404
            ? "route_or_location_unavailable"
            : "provider_http_error",
          "unavailable",
          Number.isInteger(httpStatus) && httpStatus > 0
            ? { http_status: httpStatus }
            : {}
        );
      }

      const body = await readJson(response);
      return body || safeProviderFailure("malformed_provider_response");
    } catch (error) {
      return safeProviderFailure(
        error?.name === "AbortError"
          ? "provider_timeout"
          : "provider_unavailable"
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function runTextGeocode({
    text,
    size,
    layers,
    sources = []
  }) {
    const query = String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);

    if (!query) {
      return safeProviderFailure(
        "invalid_geocoding_query",
        "needs_review"
      );
    }

    const resultSize = boundedResultSize(size);
    const requestedSources = cleanSourceList(sources);
    const url = new URL(`${endpoint}/pelias/v1/search`);

    url.searchParams.set("text", query);
    url.searchParams.set("boundary.country", "PH");
    url.searchParams.set("size", String(resultSize));

    if (layers.length) {
      url.searchParams.set("layers", layers.join(","));
    }
    if (requestedSources.length) {
      url.searchParams.set("sources", requestedSources.join(","));
    }

    const body = await request(url.toString());
    if (body?.status) return body;
    if (!Array.isArray(body?.features)) {
      return safeProviderFailure("malformed_provider_response");
    }

    return Object.freeze({
      status: "ok",
      provider: ORS_PROVIDER_NAME,
      candidates: featuresToCandidates(body.features, resultSize)
    });
  }

  async function geocode({
    text,
    size = 10,
    layers = ADMIN_GEOCODING_LAYERS
  } = {}) {
    return runTextGeocode({
      text,
      size,
      layers: cleanLayerList(layers)
    });
  }

  async function geocodeOsmBarangay({
    text,
    size = 10
  } = {}) {
    return runTextGeocode({
      text,
      size,
      layers: [...OSM_BARANGAY_GEOCODING_LAYERS],
      sources: ["openstreetmap"]
    });
  }

  async function geocodeStructured({
    neighbourhood = "",
    locality = "",
    county = "",
    region = "",
    country = "PH",
    size = 10,
    layers = ADMIN_GEOCODING_LAYERS
  } = {}) {
    // Preserve official administrative labels (for example "Barangay 3" and
    // "City of Calamba") in provider input. Matching normalization belongs in
    // the venue verification service, not in query formatting.
    const clean = value => String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);

    const parts = {
      neighbourhood: clean(neighbourhood),
      locality: clean(locality),
      county: clean(county),
      region: clean(region),
      country: clean(country) || "PH"
    };

    const hasAdministrativeParents = Boolean(
      parts.region && (parts.locality || parts.county)
    ) || Boolean(parts.locality && parts.county);

    if (!parts.neighbourhood || !hasAdministrativeParents) {
      return safeProviderFailure(
        "invalid_geocoding_query",
        "needs_review"
      );
    }

    const resultSize = boundedResultSize(size);
    const requestedLayers = cleanLayerList(layers);
    const url = new URL(`${endpoint}/pelias/v1/search/structured`);

    for (const [keyName, value] of Object.entries(parts)) {
      if (value) url.searchParams.set(keyName, value);
    }

    url.searchParams.set("boundary.country", "PH");
    url.searchParams.set("size", String(resultSize));

    if (requestedLayers.length) {
      url.searchParams.set("layers", requestedLayers.join(","));
    }

    const body = await request(url.toString());
    if (body?.status) return body;
    if (!Array.isArray(body?.features)) {
      return safeProviderFailure("malformed_provider_response");
    }

    return Object.freeze({
      status: "ok",
      provider: ORS_PROVIDER_NAME,
      candidates: featuresToCandidates(body.features, resultSize)
    });
  }

  async function getDrivingRoute({ origin, destination } = {}) {
    const originPair = [
      Number(origin?.longitude),
      Number(origin?.latitude)
    ];
    const destinationPair = [
      Number(destination?.longitude),
      Number(destination?.latitude)
    ];

    if (!validCoordinatePair(originPair) || !validCoordinatePair(destinationPair)) {
      return safeProviderFailure("invalid_coordinates", "needs_review");
    }

    const body = await request(
      `${endpoint}/openrouteservice/v2/directions/driving-car`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coordinates: [originPair, destinationPair],
          instructions: false
        })
      }
    );

    if (body?.status) return body;

    const summary = body?.routes?.[0]?.summary;
    const distance = Number(summary?.distance);
    const duration = Number(summary?.duration);

    if (
      !Number.isFinite(distance) ||
      distance < 0 ||
      !Number.isFinite(duration) ||
      duration < 0
    ) {
      return safeProviderFailure("malformed_provider_response");
    }

    return Object.freeze({
      status: "verified",
      distance_meters: distance,
      duration_seconds: duration,
      provider: ORS_PROVIDER_NAME,
      profile: "driving-car"
    });
  }

  return Object.freeze({
    name: ORS_PROVIDER_NAME,
    configured: Boolean(key),
    geocode,
    geocodeOsmBarangay,
    geocodeStructured,
    getDrivingRoute
  });
}

module.exports = {
  ORS_PROVIDER_NAME,
  ORS_BASE_URL,
  ADMIN_GEOCODING_LAYERS,
  ALLOWED_GEOCODING_SOURCES,
  OSM_BARANGAY_GEOCODING_LAYERS,
  cleanSourceList,
  createOpenRouteServiceProvider
};
