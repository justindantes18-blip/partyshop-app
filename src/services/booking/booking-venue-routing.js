const {
  dbQuery
} = require("../../database/query");
const {
  createVenueFingerprint
} = require("../location/venue-geocoding-service");

/*
 * Booking Conflict routing uses only the administrative location.
 * Exact venue details remain stored elsewhere for staff/owner operations,
 * but they do not participate in conflict-distance geocoding or routing.
 */
const BOOKING_ROUTING_COLUMNS = Object.freeze([
  "venue_barangay",
  "venue_barangay_code",
  "venue_city",
  "venue_city_code",
  "venue_province",
  "venue_province_code",
  "venue_latitude",
  "venue_longitude",
  "venue_geocode_status",
  "venue_geocoded_at",
  "venue_coordinate_fingerprint"
]);

const SNAPSHOT_FIELDS = Object.freeze([
  "venue_barangay",
  "venue_barangay_code",
  "venue_city",
  "venue_city_code",
  "venue_province",
  "venue_province_code"
]);

async function inspectBookingRoutingSchema(query = dbQuery) {
  let rows;

  try {
    rows = await query("SHOW COLUMNS FROM bookings");
  } catch (_error) {
    return {
      available: false,
      missing_columns: [...BOOKING_ROUTING_COLUMNS]
    };
  }

  const columns = new Set(
    (rows || []).map(row => String(row.Field || ""))
  );

  const missing = BOOKING_ROUTING_COLUMNS.filter(
    column => !columns.has(column)
  );

  return {
    available: missing.length === 0,
    missing_columns: missing
  };
}

async function loadBookingVenue(bookingId, query = dbQuery) {
  const id = Number(bookingId);

  if (!Number.isInteger(id) || id <= 0) {
    throw Object.assign(
      new Error("A valid Booking ID is required."),
      { statusCode: 400 }
    );
  }

  const rows = await query(
    `SELECT
       id,
       booking_code,
       ${BOOKING_ROUTING_COLUMNS.join(",\n       ")}
     FROM bookings
     WHERE id = ?
     LIMIT 1`,
    [id]
  );

  if (!rows.length) {
    throw Object.assign(
      new Error("Booking not found."),
      { statusCode: 404 }
    );
  }

  return rows[0];
}

function storedVerifiedVenueCoordinate(booking) {
  if (
    String(
      booking?.venue_geocode_status || ""
    ).toLowerCase() !== "verified"
  ) {
    return null;
  }

  const storedFingerprint = String(
    booking?.venue_coordinate_fingerprint || ""
  ).trim();

  const currentFingerprint = createVenueFingerprint(booking);

  if (
    !storedFingerprint ||
    storedFingerprint !== currentFingerprint
  ) {
    return null;
  }

  if (
    booking?.venue_latitude === null ||
    booking?.venue_latitude === undefined ||
    booking?.venue_longitude === null ||
    booking?.venue_longitude === undefined
  ) {
    return null;
  }

  const latitude = Number(booking.venue_latitude);
  const longitude = Number(booking.venue_longitude);

  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90
  ) {
    return null;
  }

  if (
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return Object.freeze({
    latitude,
    longitude
  });
}

async function loadStoredBookingVenueRoute(
  bookingId,
  direction,
  {
    query = dbQuery,
    routingService
  } = {}
) {
  const id = Number(bookingId);

  if (!Number.isInteger(id) || id <= 0) {
    throw Object.assign(
      new Error("A valid Booking ID is required."),
      { statusCode: 400 }
    );
  }

  const allowedDirections = new Set(
    Object.values(BOOKING_ROUTE_DIRECTIONS)
  );

  if (!allowedDirections.has(direction)) {
    throw Object.assign(
      new Error("A valid Booking route direction is required."),
      { statusCode: 400 }
    );
  }

  const schema = await inspectBookingRoutingSchema(query);

  if (!schema.available) {
    return {
      status: "unavailable",
      reason: "booking_routing_schema_unavailable",
      booking_id: id,
      direction,
      route: null,
      missing_columns: schema.missing_columns
    };
  }

  const booking = await loadBookingVenue(id, query);
  const coordinate = storedVerifiedVenueCoordinate(booking);

  if (!coordinate) {
    return {
      status: "needs_review",
      reason: "verified_venue_coordinates_unavailable",
      booking_id: id,
      booking_code: booking.booking_code,
      direction,
      route: null
    };
  }

  if (!routingService) {
    return {
      status: "unavailable",
      reason: "routing_service_unavailable",
      booking_id: id,
      booking_code: booking.booking_code,
      direction,
      route: null
    };
  }

  let route;

  if (
    direction ===
    BOOKING_ROUTE_DIRECTIONS.PARTYSHOP_TO_VENUE
  ) {
    if (
      typeof routingService.getPartyShopToVenueRoute !== "function"
    ) {
      return {
        status: "unavailable",
        reason: "routing_service_unavailable",
        booking_id: id,
        booking_code: booking.booking_code,
        direction,
        route: null
      };
    }

    route = await routingService.getPartyShopToVenueRoute(coordinate);
  } else {
    if (
      typeof routingService.getVenueToPartyShopRoute !== "function"
    ) {
      return {
        status: "unavailable",
        reason: "routing_service_unavailable",
        booking_id: id,
        booking_code: booking.booking_code,
        direction,
        route: null
      };
    }

    route = await routingService.getVenueToPartyShopRoute(coordinate);
  }

  if (route?.status !== "verified") {
    return {
      status:
        route?.status === "needs_review"
          ? "needs_review"
          : "unavailable",
      reason:
        route?.reason ||
        "routing_unavailable",
      booking_id: id,
      booking_code: booking.booking_code,
      direction,
      route: route || null
    };
  }

  return {
    status: "verified",
    reason: null,
    booking_id: id,
    booking_code: booking.booking_code,
    direction,
    route: {
      status: "verified",
      distance_meters: Number(route.distance_meters),
      duration_seconds: Number(route.duration_seconds),
      distance_km: Number(route.distance_km),
      travel_minutes:
        Math.ceil(Number(route.duration_seconds) / 60),

      travel_time_basis:
        "ors_route_duration",

      provider:
        String(
        route.provider || "routing_provider"
      ).slice(0, 80),
      profile: String(
        route.profile || "driving-car"
      ).slice(0, 40),
      reused: Boolean(route.reused)
    }
  };
}

function snapshotWhere(booking) {
  return {
    sql: SNAPSHOT_FIELDS
      .map(field => `${field} <=> ?`)
      .join(" AND "),
    values: SNAPSHOT_FIELDS.map(
      field => booking?.[field] ?? null
    )
  };
}

async function persistVenueGeocode(
  booking,
  geocode,
  query = dbQuery
) {
  const snapshot = snapshotWhere(booking);
  const verified = geocode?.status === "verified";

  const fingerprint = verified
    ? String(geocode?.fingerprint || "")
        .trim()
        .slice(0, 64)
    : null;

  if (verified && !fingerprint) {
    return false;
  }

  const params = verified
    ? [
        Number(geocode.latitude),
        Number(geocode.longitude),
        "verified",
        fingerprint
      ]
    : [
        null,
        null,
        geocode?.status === "needs_review"
          ? "needs_review"
          : "unavailable",
        null
      ];

  const result = await query(
    `UPDATE bookings
     SET venue_latitude = ?,
         venue_longitude = ?,
         venue_geocode_status = ?,
         venue_coordinate_fingerprint = ?,
         venue_geocoded_at = ${verified ? "UTC_TIMESTAMP()" : "NULL"}
     WHERE id = ?
       AND ${snapshot.sql}`,
    [
      ...params,
      Number(booking.id),
      ...snapshot.values
    ]
  );

  return Number(result?.affectedRows || 0) > 0;
}

function createBookingVenueRoutingAnalysis({
  query = dbQuery,
  geocodingService,
  routingService
} = {}) {
  async function analyzeBookingVenueInternal(
    bookingId,
    { persistCoordinates = true } = {}
  ) {
    const id = Number(bookingId);

    if (!Number.isInteger(id) || id <= 0) {
      throw Object.assign(
        new Error("A valid Booking ID is required."),
        { statusCode: 400 }
      );
    }

    const schema = await inspectBookingRoutingSchema(query);

    if (!schema.available) {
      return {
        status: "unavailable",
        reason: "booking_routing_schema_unavailable",
        booking_id: id,
        missing_columns: schema.missing_columns
      };
    }

    const booking = await loadBookingVenue(id, query);

    if (
      !geocodingService ||
      typeof geocodingService.geocodeBookingVenue !== "function"
    ) {
      return {
        status: "unavailable",
        reason: "geocoding_service_unavailable",
        booking_id: id
      };
    }

    const geocode = await geocodingService.geocodeBookingVenue(booking);

    const reusedStoredCoordinates =
      geocode.reused === true &&
      geocode.reason === "stored_coordinates";

    if (persistCoordinates && !reusedStoredCoordinates) {
      const saved = await persistVenueGeocode(
        booking,
        geocode,
        query
      );

      if (!saved) {
        geocodingService.invalidateBookingVenue?.(id);

        return {
          status: "needs_review",
          reason: "venue_changed_during_analysis",
          booking_id: id,
          geocoding: {
            status: "needs_review",
            status_label: "Needs Review"
          }
        };
      }
    }

    const publicGeocode = {
      status: geocode.status,
      status_label: geocode.status_label,
      reason: geocode.reason,
      provider: geocode.provider || null,
      latitude:
        geocode.status === "verified"
          ? Number(geocode.latitude)
          : null,
      longitude:
        geocode.status === "verified"
          ? Number(geocode.longitude)
          : null,
      reused: Boolean(geocode.reused),
      location_basis: "barangay_city_province"
    };

    if (geocode.status !== "verified") {
      return {
        status: geocode.status,
        reason: geocode.reason,
        booking_id: id,
        booking_code: booking.booking_code,
        geocoding: publicGeocode,
        routes: null
      };
    }

    if (
      !routingService ||
      typeof routingService.getShopVenueRoutes !== "function"
    ) {
      return {
        status: "unavailable",
        reason: "routing_service_unavailable",
        booking_id: id,
        booking_code: booking.booking_code,
        geocoding: publicGeocode,
        routes: null
      };
    }

    const routes = await routingService.getShopVenueRoutes({
      latitude: geocode.latitude,
      longitude: geocode.longitude
    });

    return {
      status: routes.status,
      reason: routes.reason || null,
      booking_id: id,
      booking_code: booking.booking_code,
      geocoding: publicGeocode,
      routes,
      provenance: {
        coordinates: geocode.provider || "stored",
        road_routes:
          routes.partyshop_to_venue?.provider ||
          routes.venue_to_partyshop?.provider ||
          null,
        location_basis: "barangay_city_province",
        ai_used: false
      }
    };
  }

  const analyzeBookingVenue = bookingId =>
    analyzeBookingVenueInternal(bookingId, { persistCoordinates: true });

  const analyzeBookingVenueAdvisory = bookingId =>
    analyzeBookingVenueInternal(bookingId, { persistCoordinates: false });

  return Object.freeze({
    analyzeBookingVenue,
    analyzeBookingVenueAdvisory
  });
}

const BOOKING_ROUTE_DIRECTIONS = Object.freeze({
  PARTYSHOP_TO_VENUE: "partyshop_to_venue",
  VENUE_TO_PARTYSHOP: "venue_to_partyshop"
});

module.exports = {
  BOOKING_ROUTING_COLUMNS,
  SNAPSHOT_FIELDS,
  BOOKING_ROUTE_DIRECTIONS,
  inspectBookingRoutingSchema,
  loadBookingVenue,
  storedVerifiedVenueCoordinate,
  loadStoredBookingVenueRoute,
  persistVenueGeocode,
  createBookingVenueRoutingAnalysis
};
