const {
  createRoutingCache
} = require("./routing-cache");

function normalizeCoordinate(point = {}) {
  if (
    point.latitude === null ||
    point.latitude === undefined ||
    String(point.latitude).trim() === "" ||
    point.longitude === null ||
    point.longitude === undefined ||
    String(point.longitude).trim() === ""
  ) return null;
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return Object.freeze({ latitude, longitude });
}

function coordinateKey(point) {
  return `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
}

function routeCacheKey(origin, destination, profile = "driving-car") {
  return `${profile}:${coordinateKey(origin)}>${coordinateKey(destination)}`;
}

function presentationValues(
  distanceMeters,
  durationSeconds
) {
  const distance = Number(distanceMeters);
  const hasDuration = durationSeconds !== null &&
    durationSeconds !== undefined &&
    String(durationSeconds).trim() !== "";
  const providerDurationSeconds =
    Number(durationSeconds);

  if (
    !Number.isFinite(distance) ||
    distance < 0 ||
    !hasDuration ||
    !Number.isFinite(providerDurationSeconds) ||
    providerDurationSeconds < 0
  ) {
    return null;
  }

  return Object.freeze({
    distance_km:
      Math.round(
        (distance / 1000) *
        10
      ) / 10,
    travel_minutes:
      Math.ceil(
        providerDurationSeconds /
        60
      ),

    travel_time_basis:
      "ors_route_duration"
  });
}

function unavailableRoute(reason, status = "unavailable") {
  return Object.freeze({
    status,
    reason,
    message: status === "needs_review"
      ? "Route coordinates need review."
      : "Road route information is currently unavailable."
  });
}

function createRoutingService({
  provider = null,
  cache = createRoutingCache(),
  shopLatitude = process.env.SHOP_LATITUDE,
  shopLongitude = process.env.SHOP_LONGITUDE
} = {}) {
  const shop = normalizeCoordinate({
    latitude: shopLatitude,
    longitude: shopLongitude
  });

  async function getDrivingRoute({ origin, destination } = {}) {
    const normalizedOrigin = normalizeCoordinate(origin);
    const normalizedDestination = normalizeCoordinate(destination);
    if (!normalizedOrigin || !normalizedDestination) {
      return unavailableRoute("invalid_coordinates", "needs_review");
    }
    if (!provider || typeof provider.getDrivingRoute !== "function") {
      return unavailableRoute("routing_provider_unavailable");
    }
    const key = routeCacheKey(normalizedOrigin, normalizedDestination);
    const cached = cache.get(key);
    if (cached) return Object.freeze({ ...cached, reused: true });

    const result = await provider.getDrivingRoute({
      origin: normalizedOrigin,
      destination: normalizedDestination
    });
    if (result?.status !== "verified") {
      return unavailableRoute(
        String(result?.reason || "routing_provider_unavailable"),
        result?.status === "needs_review" ? "needs_review" : "unavailable"
      );
    }
    const distance = Number(result.distance_meters);
    const duration = Number(result.duration_seconds);
    if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(duration) || duration < 0) {
      return unavailableRoute("malformed_provider_response");
    }
    const presentation = presentationValues(distance, duration);
    if (!presentation) {
      return unavailableRoute("malformed_provider_response");
    }
    const normalized = Object.freeze({
      status: "verified",
      distance_meters: distance,
      duration_seconds: duration,
      ...presentation,
      provider: String(result.provider || provider.name || "routing_provider"),
      profile: "driving-car",
      reused: false
    });
    cache.set(key, normalized);
    return normalized;
  }

  async function getPartyShopToVenueRoute(
  venue
) {
  const normalizedVenue =
    normalizeCoordinate(venue);

  if (!shop) {
    return unavailableRoute(
      "invalid_shop_coordinates"
    );
  }

  if (!normalizedVenue) {
    return unavailableRoute(
      "invalid_venue_coordinates",
      "needs_review"
    );
  }

  return getDrivingRoute({
    origin: shop,
    destination: normalizedVenue
  });
}

async function getVenueToPartyShopRoute(
  venue
) {
  const normalizedVenue =
    normalizeCoordinate(venue);

  if (!shop) {
    return unavailableRoute(
      "invalid_shop_coordinates"
    );
  }

  if (!normalizedVenue) {
    return unavailableRoute(
      "invalid_venue_coordinates",
      "needs_review"
    );
  }

  return getDrivingRoute({
    origin: normalizedVenue,
    destination: shop
  });
}

async function getShopVenueRoutes(
  venue
) {
  const [
    outbound,
    inbound
  ] = await Promise.all([
    getPartyShopToVenueRoute(
      venue
    ),

    getVenueToPartyShopRoute(
      venue
    )
  ]);

  return Object.freeze({
    status:
      outbound.status === "verified" &&
      inbound.status === "verified"
        ? "verified"
        : outbound.status ===
            "needs_review" ||
          inbound.status ===
            "needs_review"
          ? "needs_review"
          : "unavailable",

    reason:
      outbound.status === "verified" &&
      inbound.status === "verified"
        ? null
        : outbound.reason ||
          inbound.reason ||
          "routing_unavailable",

    partyshop_to_venue:
      outbound,

    venue_to_partyshop:
      inbound
  });
}

return Object.freeze({
  shop,

  getDrivingRoute,

  getPartyShopToVenueRoute,

  getVenueToPartyShopRoute,

  getShopVenueRoutes
});
}

module.exports = {
  normalizeCoordinate,
  routeCacheKey,
  presentationValues,
  createRoutingService
};
