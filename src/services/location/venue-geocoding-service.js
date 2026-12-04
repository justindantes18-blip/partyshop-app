const crypto = require("crypto");
const {
  createRoutingCache
} = require("../routing/routing-cache");
const {
  normalizeCoordinate
} = require("../routing/routing-service");
const {
  psgcDirectory
} = require("./psgc-directory");

const GEOCODE_STATUS_LABELS = Object.freeze({
  verified: "Verified",
  needs_review: "Needs Review",
  unavailable: "Unavailable"
});

/*
 * Service Team scheduling routing is intentionally based only on the
 * administrative location of the booking. Exact venue details such as
 * venue name, house/unit, street, subdivision, and the formatted venue
 * string are for staff/owner operations and MUST NOT affect geocoding,
 * routing, or routing-cache identity.
 */
const FINGERPRINT_FIELDS = Object.freeze([
  "venue_barangay",
  "venue_barangay_code",
  "venue_city",
  "venue_city_code",
  "venue_province",
  "venue_province_code"
]);

const ADMIN_CANDIDATE_LAYERS = Object.freeze(new Set([
  "neighbourhood",
  "borough",
  "localadmin",
  "locality",
  "county"
]));

function normalizedIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-PH")
    .replace(/\b(?:city|municipality|province|barangay|brgy)\s+of\b/g, " ")
    .replace(/\b(?:city|municipality|province|barangay|brgy)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanCode(value) {
  return String(value ?? "").trim();
}

function createVenueFingerprint(booking = {}) {
  const provinceCode = cleanCode(booking.venue_province_code);
  const cityCode = cleanCode(booking.venue_city_code);
  const barangayCode = cleanCode(booking.venue_barangay_code);

  const hasCompleteCodes = Boolean(
    provinceCode && cityCode && barangayCode
  );

  const identity = hasCompleteCodes
    ? [
        "psgc",
        provinceCode,
        cityCode,
        barangayCode
      ]
    : [
        "names",
        normalizedIdentity(booking.venue_province),
        normalizedIdentity(booking.venue_city),
        normalizedIdentity(booking.venue_barangay)
      ];

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(identity))
    .digest("hex");
}

function geocoderAdminText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function sameTrustedPsgcName(submitted, trusted) {
  const clean = value => String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("en-PH");

  return Boolean(clean(submitted)) && clean(submitted) === clean(trusted);
}

function resolveConflictLocation(booking = {}, directory = psgcDirectory) {
  const provinceCode = cleanCode(booking.venue_province_code);
  const cityCode = cleanCode(booking.venue_city_code);
  const barangayCode = cleanCode(booking.venue_barangay_code);

  const codeValues = [provinceCode, cityCode, barangayCode];
  const hasAnyCode = codeValues.some(Boolean);
  const hasAllCodes = codeValues.every(Boolean);

  if (hasAnyCode && !hasAllCodes) {
    return {
      status: "needs_review",
      reason: "incomplete_psgc_location_identity"
    };
  }

  if (hasAllCodes) {
    if (!directory?.available || typeof directory.resolveHierarchy !== "function") {
      return {
        status: "unavailable",
        reason: "psgc_directory_unavailable"
      };
    }

    const hierarchy = directory.resolveHierarchy({
      provinceCode,
      cityCode,
      barangayCode
    });

    if (!hierarchy) {
      return {
        status: "needs_review",
        reason: "invalid_psgc_location_hierarchy"
      };
    }

    if (
      !sameTrustedPsgcName(booking.venue_province, hierarchy.province.name) ||
      !sameTrustedPsgcName(booking.venue_city, hierarchy.city.name) ||
      !sameTrustedPsgcName(booking.venue_barangay, hierarchy.barangay.name)
    ) {
      return {
        status: "needs_review",
        reason: "psgc_location_names_do_not_match_codes"
      };
    }

    return {
      status: "verified",
      province: hierarchy.province.name,
      province_code: hierarchy.province.code,
      city: hierarchy.city.name,
      city_code: hierarchy.city.code,
      barangay: hierarchy.barangay.name,
      barangay_code: hierarchy.barangay.code,
      source: "psgc"
    };
  }

  const province = String(booking.venue_province || "").trim();
  const city = String(booking.venue_city || "").trim();
  const barangay = String(booking.venue_barangay || "").trim();

  if (!province || !city || !barangay) {
    return {
      status: "needs_review",
      reason: "insufficient_location_information"
    };
  }

  return {
    status: "verified",
    province,
    province_code: null,
    city,
    city_code: null,
    barangay,
    barangay_code: null,
    source: "stored_names"
  };
}

function locationBookingShape(location = {}, booking = {}) {
  return {
    ...booking,
    venue_province: location.province || booking.venue_province || null,
    venue_province_code: location.province_code || booking.venue_province_code || null,
    venue_city: location.city || booking.venue_city || null,
    venue_city_code: location.city_code || booking.venue_city_code || null,
    venue_barangay: location.barangay || booking.venue_barangay || null,
    venue_barangay_code: location.barangay_code || booking.venue_barangay_code || null
  };
}

function buildVenueGeocodingQueries(booking = {}) {
  const barangay = geocoderAdminText(booking.venue_barangay);
  const city = geocoderAdminText(booking.venue_city);
  const province = geocoderAdminText(booking.venue_province);

  if (!barangay || !city || !province) return [];

  return [
    `${barangay}, ${city}, ${province}, Philippines`
  ];
}

function buildStructuredVenueGeocodingRequests(booking = {}) {
  const barangay = geocoderAdminText(booking.venue_barangay);
  const city = geocoderAdminText(booking.venue_city);
  const province = geocoderAdminText(booking.venue_province);

  if (!barangay || !city || !province) return [];

  return [
    {
      neighbourhood: barangay,
      locality: city,
      region: province,
      country: "PH",
      size: 10
    },
    {
      neighbourhood: barangay,
      county: city,
      region: province,
      country: "PH",
      size: 10
    },
    {
      neighbourhood: barangay,
      locality: city,
      county: province,
      country: "PH",
      size: 10
    }
  ];
}

function equivalentLocationName(expected, actual) {
  const left = normalizedIdentity(expected);
  const right = normalizedIdentity(actual);
  return Boolean(left && right && left === right);
}

function metadataValues(
  metadata,
  fields,
  {
    includeName = false
  } = {}
) {
  const values = fields
    .map(field => metadata?.[field])
    .filter(value =>
      String(value || "").trim()
    );

  if (
    includeName &&
    String(metadata?.name || "").trim()
  ) {
    values.push(metadata.name);
  }

  return [
    ...new Set(
      values
        .map(value =>
          String(value)
            .replace(/\s+/g, " ")
            .trim()
        )
        .filter(Boolean)
    )
  ];
}

function candidateMatchesExpected(
  expected,
  actualValues = []
) {
  const wanted =
    String(expected || "").trim();

  if (
    !wanted ||
    !actualValues.length
  ) {
    return false;
  }

  return actualValues.some(
    actual =>
      equivalentLocationName(
        wanted,
        actual
      )
  );
}

function safeDiagnosticText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300) || null;
}

function safeCandidateDiagnostic(candidate = {}) {
  const metadata = candidate?.metadata || {};
  const numberOrNull = value => {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };

  return Object.freeze({
    name: safeDiagnosticText(metadata.name),
    layer: safeDiagnosticText(metadata.layer),
    country: safeDiagnosticText(metadata.country),
    country_a: safeDiagnosticText(metadata.country_a),
    region: safeDiagnosticText(metadata.region),
    region_a: safeDiagnosticText(metadata.region_a),
    county: safeDiagnosticText(metadata.county),
    locality: safeDiagnosticText(metadata.locality),
    localadmin: safeDiagnosticText(metadata.localadmin),
    borough: safeDiagnosticText(metadata.borough),
    neighbourhood: safeDiagnosticText(metadata.neighbourhood),
    source: safeDiagnosticText(metadata.source),
    confidence: numberOrNull(metadata.confidence),
    latitude: numberOrNull(candidate.latitude),
    longitude: numberOrNull(candidate.longitude)
  });
}

function mismatchDiagnostic(expected, metadata, fields, { includeName = false } = {}) {
  const actual = Object.fromEntries(
    fields.flatMap(field => {
      const value = safeDiagnosticText(metadata?.[field]);
      return value ? [[field, value]] : [];
    })
  );
  const candidateName = includeName
    ? safeDiagnosticText(metadata?.name)
    : null;
  if (candidateName) actual.name = candidateName;

  return {
    expected: normalizedIdentity(expected),
    actual
  };
}

function layerPriority(layer) {
  switch (normalizedIdentity(layer)) {
    case "neighbourhood":
      return 5;
    case "borough":
      return 4;
    case "localadmin":
      return 3;
    case "locality":
      return 2;
    case "county":
      return 1;
    default:
      return 0;
  }
}

function trustedOsmBarangayCivicName(expectedBarangay, candidateName) {
  if (equivalentLocationName(expectedBarangay, candidateName)) return true;

  const rawName = String(candidateName || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-PH")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\b(?:barangay|brgy\.?)\b/.test(rawName) || !/\bhall\b/.test(rawName)) {
    return false;
  }

  const civicIdentity = normalizedIdentity(candidateName)
    .replace(/\bhall\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Boolean(civicIdentity) &&
    civicIdentity === normalizedIdentity(expectedBarangay);
}

function scoreCandidate(candidate, booking, {
  onRejected = null,
  allowOsmBarangayVenue = false
} = {}) {
  const metadata = candidate?.metadata || {};
  const countryCode = normalizedIdentity(metadata.country_a);
  const countryName = normalizedIdentity(metadata.country);

  const reject = (reason, details = {}) => {
    if (typeof onRejected === "function") {
      onRejected(reason, details);
    }
    return null;
  };

  if (
    (countryCode && !["ph", "phl"].includes(countryCode)) ||
    (countryName && countryName !== "philippines")
  ) {
    return reject("wrong_country", {
      expected: "philippines",
      actual: {
        country: safeDiagnosticText(metadata.country),
        country_a: safeDiagnosticText(metadata.country_a)
      }
    });
  }

  const candidateLayer = normalizedIdentity(metadata.layer);
  const candidateSource = normalizedIdentity(metadata.source);
  const isVerifiedOsmBarangayVenue = Boolean(
    allowOsmBarangayVenue &&
    candidateSource === "openstreetmap" &&
    candidateLayer === "venue"
  );
  if (
    !candidateLayer ||
    (
      allowOsmBarangayVenue
        ? !isVerifiedOsmBarangayVenue
        : !ADMIN_CANDIDATE_LAYERS.has(candidateLayer)
    )
  ) {
    return reject("unsupported_layer", {
      expected: allowOsmBarangayVenue
        ? [...ADMIN_CANDIDATE_LAYERS, "openstreetmap:venue"]
        : [...ADMIN_CANDIDATE_LAYERS],
      actual: {
        layer: safeDiagnosticText(metadata.layer),
        source: safeDiagnosticText(metadata.source)
      }
    });
  }

  const expectedProvince = String(booking.venue_province || "").trim();
  const expectedCity = String(booking.venue_city || "").trim();
  const expectedBarangay = String(booking.venue_barangay || "").trim();

  if (!expectedProvince || !expectedCity || !expectedBarangay) {
    return reject(
      !expectedProvince
        ? "province_mismatch"
        : !expectedCity
          ? "city_mismatch"
          : "barangay_mismatch",
      {
        expected: "",
        actual: {}
      }
    );
  }

/*
 * Only structured administrative metadata
 * may verify the conflict-routing location.
 *
 * The provider's human-readable `label`
 * must never be used as proof because it
 * can conflict with the structured fields.
 */
const provinceValues = metadataValues(
  metadata,
  ["region", "county"]
);

const cityValues = metadataValues(
  metadata,
  [
    "locality",
    "localadmin",
    "county"
  ]
);

const barangayValues = isVerifiedOsmBarangayVenue
  ? metadataValues(metadata, [], { includeName: true })
  : metadataValues(
      metadata,
      [
        "neighbourhood",
        "borough"
      ],
      {
        includeName: [
          "neighbourhood",
          "borough",
          "localadmin",
          "locality"
        ].includes(candidateLayer)
      }
    );

  if (!candidateMatchesExpected(expectedProvince, provinceValues)) {
    return reject(
      "province_mismatch",
      mismatchDiagnostic(expectedProvince, metadata, [
        "region",
        "region_a",
        "county"
      ])
    );
  }

  if (!candidateMatchesExpected(expectedCity, cityValues)) {
    return reject(
      "city_mismatch",
      mismatchDiagnostic(expectedCity, metadata, [
        "locality",
        "localadmin",
        "county"
      ])
    );
  }

  const barangayMatches = isVerifiedOsmBarangayVenue
    ? trustedOsmBarangayCivicName(expectedBarangay, metadata.name)
    : candidateMatchesExpected(expectedBarangay, barangayValues);

  if (!barangayMatches) {
    return reject(
      "barangay_mismatch",
      mismatchDiagnostic(
        expectedBarangay,
        metadata,
        isVerifiedOsmBarangayVenue
          ? []
          : ["neighbourhood", "borough"],
        {
          includeName: isVerifiedOsmBarangayVenue || [
              "neighbourhood",
              "borough",
              "localadmin",
              "locality"
            ].includes(candidateLayer)
        }
      )
    );
  }

  const confidence = Number(metadata.confidence);
  const boundedConfidence = Number.isFinite(confidence)
    ? Math.max(0, Math.min(1, confidence))
    : 0;

  const barangayNamedCandidate = equivalentLocationName(
    expectedBarangay,
    metadata.name
  );

  return {
    candidate,
    confidence: boundedConfidence,
    layer_priority: layerPriority(candidateLayer),
    barangay_named_candidate: barangayNamedCandidate,
    score:
      30 +
      layerPriority(candidateLayer) +
      (barangayNamedCandidate ? 2 : 0) +
      boundedConfidence
  };
}

function selectTrustedCandidate(candidates = [], booking = {}, {
  onRejected = null,
  allowOsmBarangayVenue = false
} = {}) {
  const ranked = candidates
    .map(candidate => {
      const coordinate = normalizeCoordinate(candidate);
      if (!coordinate) {
        if (typeof onRejected === "function") {
          onRejected(candidate, "invalid_coordinate", {
            actual: {
              latitude: safeCandidateDiagnostic(candidate).latitude,
              longitude: safeCandidateDiagnostic(candidate).longitude
            }
          });
        }
        return null;
      }
      return scoreCandidate(
        { ...candidate, ...coordinate },
        booking,
        {
          allowOsmBarangayVenue,
          onRejected: (reason, details) => {
            if (typeof onRejected === "function") {
              onRejected(candidate, reason, details);
            }
          }
        }
      );
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score);

  if (!ranked.length) {
    return { status: "no_match" };
  }

  if (ranked.length > 1) {
    const first = ranked[0];
    const second = ranked[1];
    const samePoint =
      Math.abs(first.candidate.latitude - second.candidate.latitude) < 0.00001 &&
      Math.abs(first.candidate.longitude - second.candidate.longitude) < 0.00001;

    if (
      !samePoint &&
      Math.abs(first.score - second.score) < 0.15
    ) {
      return { status: "ambiguous" };
    }
  }

  return {
    status: "verified",
    candidate: ranked[0].candidate
  };
}

function venueStatus(status, reason, extras = {}) {
  const normalizedStatus = GEOCODE_STATUS_LABELS[status]
    ? status
    : "unavailable";

  return Object.freeze({
    status: normalizedStatus,
    status_label: GEOCODE_STATUS_LABELS[normalizedStatus],
    reason,
    ...extras
  });
}

function createVenueGeocodingService({
  provider = null,
  directory = psgcDirectory,
  diagnosticLog = console.warn,
  geocodeCache = createRoutingCache({
    maxEntries: 250,
    ttlMs: 24 * 60 * 60 * 1000
  }),
  bookingTrustCache = createRoutingCache({
    maxEntries: 1000,
    ttlMs: 24 * 60 * 60 * 1000
  })
} = {}) {
  const developmentDiagnostics = process.env.NODE_ENV !== "production";

  function logDevelopmentDiagnostic(message, details) {
    if (developmentDiagnostics && typeof diagnosticLog === "function") {
      diagnosticLog(message, details);
    }
  }

  function logGeocodingAttempt(queryType, trustedBooking, response) {
    logDevelopmentDiagnostic("Venue geocode attempt:", {
      query_type: queryType,
      administrative_query: {
        barangay: safeDiagnosticText(trustedBooking.venue_barangay),
        city: safeDiagnosticText(trustedBooking.venue_city),
        province: safeDiagnosticText(trustedBooking.venue_province)
      },
      provider_status: safeDiagnosticText(response?.status) || "missing"
    });

    if (response?.status !== "ok") {
      const httpStatus = Number(response?.http_status);
      logDevelopmentDiagnostic("Venue geocode provider failure:", {
        query_type: queryType,
        provider_status: safeDiagnosticText(response?.status) || "missing",
        provider_reason: safeDiagnosticText(response?.reason) || "unknown",
        http_status: Number.isInteger(httpStatus) && httpStatus > 0
          ? httpStatus
          : null
      });
    }

    for (const candidate of Array.isArray(response?.candidates)
      ? response.candidates
      : []) {
      logDevelopmentDiagnostic(
        "Venue geocode candidate:",
        safeCandidateDiagnostic(candidate)
      );
    }
  }

  function selectCandidateWithDiagnostics(
    candidates,
    trustedBooking,
    options = {}
  ) {
    return selectTrustedCandidate(candidates, trustedBooking, {
      ...options,
      onRejected: (_candidate, reason, details) => {
        logDevelopmentDiagnostic("Venue geocode candidate rejected:", {
          reason,
          ...details
        });
      }
    });
  }

  async function geocodeBookingVenue(booking = {}) {
    const location = resolveConflictLocation(booking, directory);

    if (location.status !== "verified") {
      return venueStatus(
        location.status === "needs_review" ? "needs_review" : "unavailable",
        location.reason || "insufficient_location_information"
      );
    }

    const trustedBooking = locationBookingShape(location, booking);
    const fingerprint = createVenueFingerprint(trustedBooking);
    const bookingId = Number(booking.id || 0);

    const currentCoordinate = normalizeCoordinate({
      latitude: booking.venue_latitude,
      longitude: booking.venue_longitude
    });

    const knownFingerprint = bookingId
      ? bookingTrustCache.get(`booking:${bookingId}`)
      : null;

    const storedFingerprint = String(
      booking.venue_coordinate_fingerprint || ""
    ).trim();

    const fingerprintMatches = Boolean(storedFingerprint) &&
      storedFingerprint === fingerprint &&
      (!knownFingerprint || knownFingerprint === fingerprint);

    if (
      String(booking.venue_geocode_status || "").toLowerCase() === "verified" &&
      currentCoordinate &&
      fingerprintMatches
    ) {
      if (bookingId) {
        bookingTrustCache.set(`booking:${bookingId}`, fingerprint);
      }

      return venueStatus("verified", "stored_coordinates", {
        ...currentCoordinate,
        fingerprint,
        provider: "stored",
        reused: true,
        location_basis: "barangay_city_province"
      });
    }

    const cached = geocodeCache.get(`venue:${fingerprint}`);
    if (cached) {
      if (bookingId) {
        bookingTrustCache.set(`booking:${bookingId}`, fingerprint);
      }

      return venueStatus("verified", "cached_geocode", {
        ...cached,
        fingerprint,
        reused: true,
        location_basis: "barangay_city_province"
      });
    }

    const queries = buildVenueGeocodingQueries(trustedBooking);
    const structuredRequests = buildStructuredVenueGeocodingRequests(trustedBooking);

    if (!queries.length) {
      return venueStatus(
        "needs_review",
        "insufficient_location_information",
        { fingerprint }
      );
    }

    if (!provider || typeof provider.geocode !== "function") {
      return venueStatus(
        "unavailable",
        "geocoding_provider_unavailable",
        { fingerprint }
      );
    }

    let providerResponded = false;
    let sawAmbiguousResult = false;
    let lastProviderFailure = null;

    const acceptVerifiedCandidate = (response, selected, reason) => {
      /*
       * This is a verified representative coordinate for the trusted
       * Barangay/City/Province hierarchy. It is intentionally suitable for
       * administrative-area travel estimation, not an exact venue point.
       */
      const resolved = Object.freeze({
        latitude: Number(selected.candidate.latitude),
        longitude: Number(selected.candidate.longitude),
        provider: String(
          response.provider ||
          provider.name ||
          "geocoding_provider"
        )
      });

      geocodeCache.set(`venue:${fingerprint}`, resolved);

      if (bookingId) {
        bookingTrustCache.set(`booking:${bookingId}`, fingerprint);
      }

      return venueStatus("verified", reason, {
        ...resolved,
        fingerprint,
        reused: false,
        location_basis: "barangay_city_province"
      });
    };

    if (typeof provider.geocodeStructured === "function") {
      for (const request of structuredRequests) {
        const response = await provider.geocodeStructured(request);
        logGeocodingAttempt(
          request.locality ? "structured locality" : "structured county",
          trustedBooking,
          response
        );

        if (response?.status !== "ok") {
          lastProviderFailure = response || lastProviderFailure;
          continue;
        }

        providerResponded = true;

        const selected = selectCandidateWithDiagnostics(
          response.candidates,
          trustedBooking
        );

        if (selected.status === "ambiguous") {
          sawAmbiguousResult = true;
          continue;
        }

        if (selected.status === "verified") {
          return acceptVerifiedCandidate(
            response,
            selected,
            "provider_structured_geocode"
          );
        }
      }
    }

    for (const query of queries) {
      const response = await provider.geocode({
        text: query,
        size: 10,
        layers: [
          "neighbourhood",
          "borough",
          "localadmin",
          "locality",
          "county"
        ]
      });
      logGeocodingAttempt("text fallback", trustedBooking, response);

      if (response?.status !== "ok") {
        lastProviderFailure = response || lastProviderFailure;
        continue;
      }

      providerResponded = true;

      const selected = selectCandidateWithDiagnostics(
        response.candidates,
        trustedBooking
      );

      if (selected.status === "ambiguous") {
        sawAmbiguousResult = true;
        continue;
      }

      if (selected.status === "verified") {
        return acceptVerifiedCandidate(
          response,
          selected,
          "provider_geocode"
        );
      }
    }

    /*
     * Pelias may omit Philippine Barangays from its blended result set. This
     * final source-filtered attempt still uses only the trusted PSGC names and
     * must pass the same country/province/city/Barangay matcher. A City of
     * Calamba or Calamba locality result therefore remains insufficient.
     */
    for (const query of queries) {
      const response = typeof provider.geocodeOsmBarangay === "function"
        ? await provider.geocodeOsmBarangay({
            text: query,
            size: 10
          })
        : {
            status: "unavailable",
            reason: "osm_barangay_geocoding_unavailable",
            provider: String(provider.name || "geocoding_provider")
          };
      logGeocodingAttempt("osm barangay fallback", trustedBooking, response);

      if (response?.status !== "ok") {
        lastProviderFailure = response || lastProviderFailure;
        continue;
      }

      providerResponded = true;

      const selected = selectCandidateWithDiagnostics(
        response.candidates,
        trustedBooking,
        { allowOsmBarangayVenue: true }
      );

      if (selected.status === "ambiguous") {
        sawAmbiguousResult = true;
        continue;
      }

      if (selected.status === "verified") {
        return acceptVerifiedCandidate(
          response,
          selected,
          "provider_osm_barangay_geocode"
        );
      }
    }

    if (!providerResponded && lastProviderFailure) {
      return venueStatus(
        lastProviderFailure.status === "needs_review"
          ? "needs_review"
          : "unavailable",
        String(
          lastProviderFailure.reason ||
          "geocoding_provider_unavailable"
        ),
        {
          fingerprint,
          provider: String(
            lastProviderFailure.provider ||
            provider.name ||
            "geocoding_provider"
          )
        }
      );
    }

    return venueStatus(
      "needs_review",
      sawAmbiguousResult
        ? "ambiguous_geocoding_result"
        : "inconsistent_or_unresolved_location",
      {
        fingerprint,
        provider: String(provider.name || "geocoding_provider")
      }
    );
  }

  function invalidateBookingVenue(bookingId) {
    const id = Number(bookingId || 0);
    if (id) {
      bookingTrustCache.set(`booking:${id}`, "invalidated");
    }
  }

  return Object.freeze({
    geocodeBookingVenue,
    invalidateBookingVenue
  });
}

module.exports = {
  GEOCODE_STATUS_LABELS,
  FINGERPRINT_FIELDS,
  createVenueFingerprint,
  buildVenueGeocodingQueries,
  buildStructuredVenueGeocodingRequests,
  resolveConflictLocation,
  equivalentLocationName,
  trustedOsmBarangayCivicName,
  selectTrustedCandidate,
  createVenueGeocodingService
};
