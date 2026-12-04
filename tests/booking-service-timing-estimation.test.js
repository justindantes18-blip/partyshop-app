const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  MAX_TIMING_MINUTES,
  BOOKING_SERVICE_TIMING_INSTRUCTIONS,
  buildTrustedTimingEvidence,
  createTimingEvidenceFingerprint,
  validateTimingEstimateOutput,
  createBookingServiceTimingEstimator
} = require("../src/services/ai/booking-timing/booking-service-timing-estimator");

const {
  timingSchemaSql,
  hasStoredEstimate,
  storedTimingRecord,
  loadStoredBookingServiceTiming,
  createBookingServiceTimingAnalysis
} = require(
  "../src/services/booking/booking-service-timing"
);

const booking = { event_type: "Wedding", event_date: "2026-10-10", event_start_time: "15:00", guest_count: 150 };
function row(overrides = {}) {
  return {
    id: 1,
    booking_id: 20,
    service_id: 10,
    package_id: null,
    source_type: "standalone",
    service_name_snapshot: "Premium Catering",
    category_snapshot: "Catering",
    quantity: 1,
    guest_count: 150,
    duration_hours: null,
    selection_json: JSON.stringify({
      catering_pax: 150,
      serving_style_name: "Buffet",
      dish_groups: [
        { category_name: "Main", dishes: [{ dish_id: 1, dish_name: "Dish A" }, { dish_id: 2, dish_name: "Dish B" }] }
      ]
    }),
    ...overrides
  };
}

test("Catering evidence uses trusted pax, serving style, and selected dishes", () => {
  const evidence = buildTrustedTimingEvidence(row(), booking);
  assert.deepEqual(evidence.catering, {
    pax: 150,
    serving_style: "Buffet",
    dish_groups: [{ category: "Main", dishes: ["Dish A", "Dish B"] }],
    dish_count: 2
  });
  assert.equal(evidence.event.guest_count, 150);
  assert.equal(JSON.stringify(evidence).includes("email"), false);
});

test("different Catering booking configurations produce different fingerprints", () => {
  const buffet = buildTrustedTimingEvidence(row(), booking);
  const packed = buildTrustedTimingEvidence(row({ selection_json: JSON.stringify({ catering_pax: 60, serving_style_name: "Packed Meal", dish_groups: [] }) }), { ...booking, guest_count: 60 });
  assert.notEqual(createTimingEvidenceFingerprint(buffet), createTimingEvidenceFingerprint(packed));
});

test("Photography coverage is labeled separately and Host duration is not preparation evidence", () => {
  const photo = buildTrustedTimingEvidence(row({
    service_id: 11,
    service_name_snapshot: "Photo Team",
    category_snapshot: "Photography & Video",
    duration_hours: 8,
    selection_json: JSON.stringify({ coverage_name: "Full Event", included_deliverables: [{ deliverable_name: "Edited Photos", quantity: 100, unit: "files" }] })
  }), booking);
  assert.equal(photo.photography.coverage_duration_hours, 8);
  assert.match(BOOKING_SERVICE_TIMING_INSTRUCTIONS, /coverage duration is NOT setup duration/);
  const host = buildTrustedTimingEvidence(row({ service_id: 12, category_snapshot: "Host / Emcee", duration_hours: 6, selection_json: "{}" }), booking);
  assert.equal(Object.hasOwn(host, "duration_hours"), false);
  assert.match(BOOKING_SERVICE_TIMING_INSTRUCTIONS, /Host or entertainment duration is NOT preparation duration/);
});

test("Package Services use the same evidence builder", () => {
  const evidence = buildTrustedTimingEvidence(row({ source_type: "package", package_id: 8 }), booking);
  assert.equal(evidence.source_type, "package");
  assert.equal(evidence.package_id, 8);
});

test("multiple Services validate independently and zero minutes are valid", () => {
  const result = validateTimingEstimateOutput({ estimates: [
    { service_id: 10, preparation_minutes: 0, setup_minutes: 60, confidence: "high", reason: "Trusted buffet configuration requires on-site setup." },
    { service_id: 11, preparation_minutes: 20, setup_minutes: 0, confidence: "low", reason: "Limited trusted setup requirements were supplied." }
  ] }, [10, 11]);
  assert.equal(result.length, 2);
  assert.equal(result[0].preparation_minutes, 0);
  assert.equal(result[1].setup_minutes, 0);
  assert.equal(result[1].confidence, "low");
});

test("negative, non-number, absurd, unknown, duplicate, and missing results are rejected", () => {
  const estimate = (overrides = {}) => ({ service_id: 10, preparation_minutes: 20, setup_minutes: 10, confidence: "medium", reason: "Trusted requirements support this estimate.", ...overrides });
  assert.equal(validateTimingEstimateOutput({ estimates: [estimate({ preparation_minutes: -1 })] }, [10]), null);
  assert.equal(validateTimingEstimateOutput({ estimates: [estimate({ setup_minutes: "ten" })] }, [10]), null);
  assert.equal(validateTimingEstimateOutput({ estimates: [estimate({ setup_minutes: MAX_TIMING_MINUTES + 1 })] }, [10]), null);
  assert.equal(validateTimingEstimateOutput({ estimates: [estimate({ service_id: 99 })] }, [10]), null);
  assert.equal(validateTimingEstimateOutput({ estimates: [estimate(), estimate()] }, [10]), null);
  assert.equal(validateTimingEstimateOutput({ estimates: [] }, [10]), null);
});

test("AI estimator uses structured JSON and preserves low confidence", async () => {
  let requestOptions;
  const estimator = createBookingServiceTimingEstimator({
    aiEnabled: true,
    model: "test-model",
    callOpenAI: async (_prompt, options) => {
      requestOptions = options;
      return JSON.stringify({ estimates: [{ service_id: 10, preparation_minutes: 15, setup_minutes: 0, confidence: "low", reason: "Only limited trusted requirements are available." }] });
    },
    extractJsonObjectFromText: text => text
  });
  const result = await estimator.estimateServices([buildTrustedTimingEvidence(row(), booking)], { actor: { actorType: "staff" } });
  assert.equal(result.status, "estimated");
  assert.equal(result.estimates[0].confidence, "low");
  assert.equal(requestOptions.feature, "ai_booking_service_timing_estimate");
});

test("AI disabled, outage, and invalid output remain unavailable or Needs Review", async () => {
  const evidence = [buildTrustedTimingEvidence(row(), booking)];
  const disabled = createBookingServiceTimingEstimator({ aiEnabled: false });
  assert.equal((await disabled.estimateServices(evidence)).status, "unavailable");
  const outage = createBookingServiceTimingEstimator({ aiEnabled: true, callOpenAI: async () => null });
  assert.equal((await outage.estimateServices(evidence)).status, "unavailable");
  const invalid = createBookingServiceTimingEstimator({ aiEnabled: true, callOpenAI: async () => "not-json", extractJsonObjectFromText: text => text });
  assert.equal((await invalid.estimateServices(evidence)).status, "needs_review");
});

test("stored estimates require two explicit non-null integers and the current material fingerprint", () => {
  const evidence = buildTrustedTimingEvidence(row(), booking);
  const fingerprint = createTimingEvidenceFingerprint(evidence);
  const service = (preparation, setup, selectionFingerprint = fingerprint) => ({
    row: {
      ...row(),
      preparation_minutes: preparation,
      setup_minutes: setup,
      selection_fingerprint: selectionFingerprint
    },
    evidence,
    fingerprint
  });

  assert.equal(hasStoredEstimate(service(null, null)), false);
  assert.equal(hasStoredEstimate(service(null, 0)), false);
  assert.equal(hasStoredEstimate(service(0, null)), false);
  assert.equal(hasStoredEstimate(service(undefined, undefined)), false);
  assert.equal(hasStoredEstimate(service("", "0")), false);
  assert.equal(hasStoredEstimate(service(0, 0)), true);
  assert.equal(hasStoredEstimate(service(25, 15)), true);
  assert.equal(hasStoredEstimate(service(0, 0, "different-fingerprint")), false);
});

test("fresh Booking Service rows with NULL timing call the estimator and persist the validated estimate", async () => {
  const serviceRow = row({ preparation_minutes: null, setup_minutes: null });
  const fingerprint = createTimingEvidenceFingerprint(buildTrustedTimingEvidence(serviceRow, booking));
  serviceRow.selection_fingerprint = fingerprint;
  let estimatorCalls = 0;
  let transactionCalls = 0;
  const writes = [];
  const columns = ["selection_fingerprint", "preparation_minutes", "setup_minutes"];
  const analysis = createBookingServiceTimingAnalysis({
    estimateServices: async () => {
      estimatorCalls += 1;
      return {
        status: "estimated",
        estimates: [{
          service_id: 10,
          preparation_minutes: 0,
          setup_minutes: 20,
          confidence: "medium",
          reason: "Trusted configuration requires an explicit setup estimate."
        }]
      };
    },
    query: async sql => sql.startsWith("SHOW COLUMNS")
      ? columns.map(Field => ({ Field }))
      : sql.includes("FROM bookings") ? [{ id: 20, ...booking }] : [serviceRow],
    transaction: async callback => {
      transactionCalls += 1;
      return callback({ id: "tx" });
    },
    txQuery: async (_connection, sql, values) => {
      writes.push({ sql, values });
      return { affectedRows: 1 };
    }
  });

  const result = await analysis.analyzeBooking(20);
  assert.equal(estimatorCalls, 1);
  assert.equal(transactionCalls, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].values.slice(0, 2), [0, 20]);
  assert.equal(result.reused, false);
});

test("production timing persistence imports the shared transaction dependency from database/transaction", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-service-timing.js"), "utf8");
  assert.match(source, /const\s*\{\s*dbQuery,\s*transactionQuery\s*\}\s*=\s*require\("\.\.\/\.\.\/database\/query"\)/);
  assert.match(source, /const\s*\{\s*withDbTransaction\s*\}\s*=\s*require\("\.\.\/\.\.\/database\/transaction"\)/);
  assert.doesNotMatch(source, /\{[^}]*withDbTransaction[^}]*\}\s*=\s*require\("\.\.\/\.\.\/database\/query"\)/s);
});

test("invalid AI analysis never opens a persistence transaction", async () => {
  let transactionCalls = 0;
  const analysis = createBookingServiceTimingAnalysis({
    estimateServices: async () => ({ status: "needs_review", estimates: [] }),
    query: async sql => sql.startsWith("SHOW COLUMNS")
      ? ["selection_fingerprint", "preparation_minutes", "setup_minutes"].map(Field => ({ Field }))
      : sql.includes("FROM bookings") ? [{ id: 20, ...booking }] : [row({ selection_fingerprint: "old" })],
    transaction: async callback => { transactionCalls += 1; return callback({}); },
    txQuery: async () => { throw new Error("must not write"); }
  });
  const result = await analysis.analyzeBooking(20);
  assert.equal(result.status, "needs_review");
  assert.equal(transactionCalls, 0);
});

test("validated independent estimates persist only to their matching booked Service rows", async () => {
  const writes = [];
  const columns = ["selection_fingerprint", "preparation_minutes", "setup_minutes", "timing_source", "timing_confidence", "timing_reason", "timing_estimated_at"];
  const services = [row(), row({ id: 2, service_id: 11, service_name_snapshot: "Photo Team", category_snapshot: "Photography & Video", selection_json: "{}" })];
  const analysis = createBookingServiceTimingAnalysis({
    estimateServices: async () => ({ status: "estimated", estimates: [
      { service_id: 10, preparation_minutes: 255, setup_minutes: 60, confidence: "high", reason: "Large trusted buffet configuration." },
      { service_id: 11, preparation_minutes: 20, setup_minutes: 30, confidence: "medium", reason: "Selected photography deliverables require equipment setup." }
    ] }),
    query: async sql => sql.startsWith("SHOW COLUMNS")
      ? columns.map(Field => ({ Field }))
      : sql.includes("FROM bookings") ? [{ id: 20, ...booking }] : services,
    transaction: async callback => callback({ id: "tx" }),
    txQuery: async (_connection, sql, values) => { writes.push({ sql, values }); return { affectedRows: 1 }; }
  });
  const result = await analysis.analyzeBooking(20);
  assert.equal(result.status, "estimated");
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.map(write => write.values.slice(0, 2)), [[255, 60], [20, 30]]);
  assert.ok(writes.every(write => /WHERE id = \? AND booking_id = \? AND service_id = \?/.test(write.sql)));
});

test("missing schema is reported with manual SQL and never altered automatically", () => {
  const sql = timingSchemaSql(["preparation_minutes", "setup_minutes", "timing_confidence"]);
  assert.match(sql, /^ALTER TABLE booking_service_selections/);
  const source = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-service-timing.js"), "utf8");
  assert.doesNotMatch(source, /(?:query|txQuery)\s*\([^)]*ALTER TABLE/s);
});

test("Service editors use trusted catalog timing fields and reject the legacy setup value", () => {
  const admin = fs.readFileSync(path.join(__dirname, "../public/js/admin/features/ops-service-manager.js"), "utf8");
  const schema = fs.readFileSync(path.join(__dirname, "../src/services/services/service-customer-options-schema.js"), "utf8");
  const validator = fs.readFileSync(path.join(__dirname, "../src/services/services/structured-service-selection-validation.js"), "utf8");
  const snapshots = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-service-selection-storage.js"), "utf8");
  assert.match(admin, /name="preparation_minutes"/);
  assert.match(admin, /name="setup_minutes"/);
  assert.doesNotMatch(admin, /Setup Time Before Event|name=.*setup_time/);
  assert.doesNotMatch(schema, /\bsetup_time\b|preparation_minutes|setup_minutes/);
  assert.doesNotMatch(validator, /\bsetup_time\b|services\.preparation_minutes|services\.setup_minutes/);
  assert.match(snapshots, /timing_source/);
  assert.match(snapshots, /service_config/);
});

test("timing estimation stays outside booking checkout, payment, routing, and inline UI", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/routes/booking/booking-service-timing-routes.js"), "utf8");
  const service = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-service-timing.js"), "utf8");
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  const ui = fs.readFileSync(path.join(__dirname, "../public/js/admin/features/ops-booking-desk.js"), "utf8");
  assert.match(route, /requireBackOffice/);
  assert.match(server, /aiBookingConflictLimiter/);
  assert.doesNotMatch(`${route}\n${service}`, /openrouteservice|geocod|route distance|setTimeout/i);
  assert.doesNotMatch(ui, /<style|style=|<script/i);
  assert.doesNotMatch(`${route}\n${service}`, /paymongo|checkout_attempt|createBookingInTransaction/);
});

test("Package and AI Builder bookings converge on saved booking Service selections", () => {
  const creation = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-creation.js"), "utf8");
  const normal = fs.readFileSync(path.join(__dirname, "../src/routes/booking/booking-create-routes.js"), "utf8");
  const timing = fs.readFileSync(path.join(__dirname, "../src/services/booking/booking-service-timing.js"), "utf8");
  assert.match(creation, /saveBookingServiceSelections/);
  assert.match(normal, /saveBookingServiceSelections/);
  assert.match(timing, /FROM booking_service_selections/);
  assert.doesNotMatch(timing, /aiCheckoutDraft|package builder recommendation/i);
});

test(
  "read-only stored timing exposes a current explicit AI estimate",
  () => {
    const evidence =
      buildTrustedTimingEvidence(
        row(),
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    const result =
      storedTimingRecord({
        row: row({
          preparation_minutes: 240,
          setup_minutes: 45,
          timing_source:
            "ai_estimate",
          timing_confidence:
            "high",
          timing_reason:
            "Trusted Booking configuration supports this estimate.",
          timing_estimated_at:
            "2026-08-21 08:00:00",
          selection_fingerprint:
            fingerprint
        }),

        evidence,
        fingerprint
      });

    assert.equal(
      result.status,
      "estimated"
    );

    assert.equal(
      result.timing_available,
      true
    );

    assert.equal(
      result.fingerprint_valid,
      true
    );

    assert.equal(
      result.preparation_minutes,
      240
    );

    assert.equal(
      result.setup_minutes,
      45
    );

    assert.equal(
      result.confidence,
      "high"
    );
  }
);

test(
  "read-only stored timing never converts NULL timing to zero",
  () => {
    const evidence =
      buildTrustedTimingEvidence(
        row(),
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    const result =
      storedTimingRecord({
        row: row({
          preparation_minutes: null,
          setup_minutes: null,
          selection_fingerprint:
            fingerprint
        }),

        evidence,
        fingerprint
      });

    assert.equal(
      result.status,
      "needs_review"
    );

    assert.equal(
      result.timing_available,
      false
    );

    assert.equal(
      result.preparation_minutes,
      null
    );

    assert.equal(
      result.setup_minutes,
      null
    );
  }
);

test(
  "explicit zero-minute stored timing remains valid",
  () => {
    const evidence =
      buildTrustedTimingEvidence(
        row(),
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    const result =
      storedTimingRecord({
        row: row({
          preparation_minutes: 0,
          setup_minutes: 0,
          timing_confidence:
            "high",
          timing_source:
            "ai_estimate",
          selection_fingerprint:
            fingerprint
        }),

        evidence,
        fingerprint
      });

    assert.equal(
      result.status,
      "estimated"
    );

    assert.equal(
      result.preparation_minutes,
      0
    );

    assert.equal(
      result.setup_minutes,
      0
    );
  }
);

test(
  "stale timing fingerprint becomes Needs Review and does not expose stale minutes as current",
  () => {
    const evidence =
      buildTrustedTimingEvidence(
        row(),
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    const result =
      storedTimingRecord({
        row: row({
          preparation_minutes: 240,
          setup_minutes: 45,
          timing_confidence:
            "high",
          selection_fingerprint:
            "stale-fingerprint"
        }),

        evidence,
        fingerprint
      });

    assert.equal(
      result.status,
      "needs_review"
    );

    assert.equal(
      result.fingerprint_valid,
      false
    );

    assert.equal(
      result.timing_available,
      false
    );

    assert.equal(
      result.preparation_minutes,
      null
    );

    assert.equal(
      result.setup_minutes,
      null
    );
  }
);

test(
  "low-confidence stored timing is preserved but requires review",
  () => {
    const evidence =
      buildTrustedTimingEvidence(
        row(),
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    const result =
      storedTimingRecord({
        row: row({
          preparation_minutes: 180,
          setup_minutes: 30,
          timing_confidence:
            "low",
          timing_source:
            "ai_estimate",
          selection_fingerprint:
            fingerprint
        }),

        evidence,
        fingerprint
      });

    assert.equal(
      result.status,
      "needs_review"
    );

    assert.equal(
      result.timing_available,
      true
    );

    assert.equal(
      result.preparation_minutes,
      180
    );

    assert.equal(
      result.setup_minutes,
      30
    );

    assert.equal(
      result.confidence,
      "low"
    );
  }
);

test(
  "stored Booking timing loader is read-only and does not call AI",
  async () => {
    const serviceRow =
      row();

    const evidence =
      buildTrustedTimingEvidence(
        serviceRow,
        booking
      );

    const fingerprint =
      createTimingEvidenceFingerprint(
        evidence
      );

    serviceRow.preparation_minutes =
      240;

    serviceRow.setup_minutes =
      45;

    serviceRow.timing_source =
      "ai_estimate";

    serviceRow.timing_confidence =
      "high";

    serviceRow.timing_reason =
      "Trusted requirements support this estimate.";

    serviceRow.selection_fingerprint =
      fingerprint;

    const queries = [];

    const schema = {
      available: true,

      columns: new Set([
        "selection_fingerprint",
        "preparation_minutes",
        "setup_minutes",
        "timing_source",
        "timing_confidence",
        "timing_reason",
        "timing_estimated_at"
      ]),

      missing_columns: []
    };

    const result =
      await loadStoredBookingServiceTiming(
        20,
        {
          schema,

          query:
            async (
              sql,
              params
            ) => {
              queries.push({
                sql,
                params
              });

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
                  {
                    id: 20,
                    ...booking
                  }
                ];
              }

              if (
                /FROM booking_service_selections/.test(
                  sql
                )
              ) {
                return [
                  serviceRow
                ];
              }

              throw new Error(
                "Unexpected timing query."
              );
            }
        }
      );

    assert.equal(
      result.status,
      "estimated"
    );

    assert.equal(
      result.services.length,
      1
    );

    assert.equal(
      result.services[0]
        .preparation_minutes,
      240
    );

    assert.equal(
      result.services[0]
        .setup_minutes,
      45
    );

    assert.ok(
      queries.length >= 2
    );
  }
);

test(
  "stored Booking timing loader reports no Services as not applicable",
  async () => {
    const schema = {
      available: true,

      columns: new Set([
        "selection_fingerprint",
        "preparation_minutes",
        "setup_minutes"
      ]),

      missing_columns: []
    };

    const result =
      await loadStoredBookingServiceTiming(
        20,
        {
          schema,

          query:
            async sql => {
              if (
                /FROM bookings/.test(
                  sql
                )
              ) {
                return [
                  {
                    id: 20,
                    ...booking
                  }
                ];
              }

              if (
                /FROM booking_service_selections/.test(
                  sql
                )
              ) {
                return [];
              }

              throw new Error(
                "Unexpected timing query."
              );
            }
        }
      );

    assert.equal(
      result.status,
      "not_applicable"
    );

    assert.deepEqual(
      result.services,
      []
    );
  }
);
