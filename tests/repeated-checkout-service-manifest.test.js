const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildTrustedTimingEvidence,
  createTimingEvidenceFingerprint,
  createBookingServiceSelectionFingerprint
} = require("../src/services/ai/booking-timing/booking-service-timing-estimator");

const {
  saveBookingServiceSelections
} = require("../src/services/booking/booking-service-selection-storage");

const {
  currentFingerprintMatches,
  hasStoredEstimate,
  storedTimingRecord,
  loadStoredBookingServiceTiming,
  createBookingServiceTimingAnalysis
} = require("../src/services/booking/booking-service-timing");

const {
  createPreparedBookingCheckoutRevalidator
} = require("../src/services/checkout/prepared-booking-checkout");

const {
  createBookingInTransactionFactory
} = require("../src/services/booking/booking-creation");

const {
  calculateTrustedCheckoutPayment
} = require("../src/utils/checkout/checkout-payment");

/**
 * In-memory relational harness that enforces MySQL's exact unique constraints
 * on `booking_service_selections`:
 *   1. PRIMARY KEY (`id`)
 *   2. UNIQUE KEY `uniq_booking_service` (`booking_id`, `service_id`)
 *   3. UNIQUE KEY `uniq_selection_fingerprint` (`selection_fingerprint`) -- GLOBAL!
 * Plus transactional snapshot/rollback semantics (`runTransaction`).
 */
function createInMemoryBookingDb({
  initialBookingId = 1147,
  availableTeams = 2
} = {}) {
  const state = {
    nextBookingId: initialBookingId,
    nextSelectionId: 5000,
    nextSnapshotId: 8000,
    nextHoldId: 9000,
    bookings: [],
    bookingItems: [],
    bookingServiceSelections: [],
    bookingServiceTeamSnapshots: [],
    serviceTeamReservations: [],
    productStockHolds: [],
    catalogServices: new Map([
      [
        201,
        {
          id: 201,
          service_name: "Full Event Styling",
          category: "Entertainment",
          price: 7500,
          price_unit: "per event",
          preparation_minutes: 60,
          setup_minutes: 90,
          service_team_id: 4,
          team_code: "ENTERTAINMENT",
          team_name: "Entertainment Team",
          service_team_is_active: 1,
          available_team_count: availableTeams
        }
      ],
      [
        202,
        {
          id: 202,
          service_name: "Signature Photo & Video",
          category: "Photography & Video",
          price: 6500,
          price_unit: "per event",
          preparation_minutes: 30,
          setup_minutes: 60,
          service_team_id: 1,
          team_code: "PHOTO_VIDEO",
          team_name: "Photo & Video Team",
          service_team_is_active: 1,
          available_team_count: availableTeams
        }
      ],
      [
        203,
        {
          id: 203,
          service_name: "Premium Catering",
          category: "Catering",
          price: 12000,
          price_unit: "per event",
          preparation_minutes: 180,
          setup_minutes: 60,
          service_team_id: 2,
          team_code: "CATERING",
          team_name: "Catering Team",
          service_team_is_active: 1,
          available_team_count: availableTeams
        }
      ]
    ]),
    packageServices: new Map([
      ["10:202", { id: 71, package_id: 10, service_id: 202 }],
      ["10:203", { id: 72, package_id: 10, service_id: 203 }]
    ])
  };

  function cloneState() {
    return {
      nextBookingId: state.nextBookingId,
      nextSelectionId: state.nextSelectionId,
      nextSnapshotId: state.nextSnapshotId,
      nextHoldId: state.nextHoldId,
      bookings: structuredClone(state.bookings),
      bookingItems: structuredClone(state.bookingItems),
      bookingServiceSelections: structuredClone(state.bookingServiceSelections),
      bookingServiceTeamSnapshots: structuredClone(state.bookingServiceTeamSnapshots),
      serviceTeamReservations: structuredClone(state.serviceTeamReservations),
      productStockHolds: structuredClone(state.productStockHolds)
    };
  }

  function restoreState(snapshot) {
    state.nextBookingId = snapshot.nextBookingId;
    state.nextSelectionId = snapshot.nextSelectionId;
    state.nextSnapshotId = snapshot.nextSnapshotId;
    state.nextHoldId = snapshot.nextHoldId;
    state.bookings = snapshot.bookings;
    state.bookingItems = snapshot.bookingItems;
    state.bookingServiceSelections = snapshot.bookingServiceSelections;
    state.bookingServiceTeamSnapshots = snapshot.bookingServiceTeamSnapshots;
    state.serviceTeamReservations = snapshot.serviceTeamReservations;
    state.productStockHolds = snapshot.productStockHolds;
  }

  async function executeQuery(_conn, sql, params = []) {
    const normalizedSql = String(sql).replace(/\s+/g, " ").trim();

    if (/^SHOW COLUMNS FROM booking_service_selections/i.test(normalizedSql)) {
      return [
        "id",
        "booking_id",
        "service_id",
        "package_id",
        "package_service_id",
        "source_type",
        "service_name_snapshot",
        "category_snapshot",
        "price_unit_snapshot",
        "quantity",
        "guest_count",
        "duration_hours",
        "preparation_minutes",
        "setup_minutes",
        "timing_source",
        "timing_confidence",
        "timing_reason",
        "timing_estimated_at",
        "base_price_snapshot",
        "additional_charge",
        "total_value",
        "data_quality",
        "selection_fingerprint",
        "selection_json"
      ].map(Field => ({ Field }));
    }

    if (/FROM business_closures/i.test(normalizedSql)) {
      return [];
    }

    if (/INSERT INTO bookings/i.test(normalizedSql)) {
      state.nextBookingId += 1;
      const id = state.nextBookingId;
      const [
        bookingCode,
        customerId,
        customerName,
        eventType,
        eventDate,
        eventStartTime,
        eventEndDate,
        eventEndTime,
        venueName,
        venueHouseUnit,
        venueStreet,
        venueBarangay,
        venueBarangayCode,
        venueCity,
        venueCityCode,
        venueProvince,
        venueProvinceCode,
        venue,
        guestCount,
        rentalReturnMethod,
        rentalReturnDate,
        rentalReturnTime,
        rentalPickupDate,
        rentalPickupWindowStart,
        rentalPickupWindowEnd,
        bookingQrToken,
        packageId,
        packageName,
        subtotal,
        downpaymentRequired,
        amount,
        paymentOption,
        requiredPayment,
        balance,
        customerSelections,
        selectedAddons,
        selectedCateringDishes,
        referenceImages,
        serviceOptions,
        alternateContactPhone,
        checkoutGroupId
      ] = params;

      state.bookings.push({
        id,
        booking_code: bookingCode,
        customer_id: Number(customerId),
        customer_name: customerName,
        event_type: eventType,
        event_date: String(eventDate).slice(0, 10),
        event_start_time: String(eventStartTime).slice(0, 5),
        event_end_date: String(eventEndDate).slice(0, 10),
        event_end_time: String(eventEndTime).slice(0, 5),
        venue_name: venueName,
        venue_house_unit: venueHouseUnit,
        venue_street: venueStreet,
        venue_barangay: venueBarangay,
        venue_barangay_code: venueBarangayCode,
        venue_city: venueCity,
        venue_city_code: venueCityCode,
        venue_province: venueProvince,
        venue_province_code: venueProvinceCode,
        venue,
        guest_count: guestCount,
        rental_return_method: rentalReturnMethod,
        rental_return_date: rentalReturnDate,
        rental_return_time: rentalReturnTime,
        rental_pickup_date: rentalPickupDate,
        rental_pickup_window_start: rentalPickupWindowStart,
        rental_pickup_window_end: rentalPickupWindowEnd,
        booking_qr_token: bookingQrToken,
        package_id: packageId,
        package_name: packageName,
        subtotal: Number(subtotal),
        downpayment_required: Number(downpaymentRequired),
        amount_paid: 0,
        payment_status: "unpaid",
        stock_deducted: 0,
        amount: Number(amount),
        status: "awaiting_payment",
        payment_option: paymentOption,
        required_payment: Number(requiredPayment),
        paid_amount: 0,
        balance: Number(balance),
        paymongo_checkout_id: null,
        customer_selections: customerSelections,
        selected_addons: selectedAddons,
        selected_catering_dishes: selectedCateringDishes,
        reference_images: referenceImages,
        service_options: serviceOptions,
        alternate_contact_phone: alternateContactPhone,
        checkout_group_id: checkoutGroupId
      });
      return { insertId: id, affectedRows: 1 };
    }

    if (/FROM bookings WHERE id = \? AND customer_id = \?/i.test(normalizedSql)) {
      const [bookingId, customerId] = params.map(Number);
      return state.bookings.filter(
        b => b.id === bookingId && b.customer_id === customerId
      );
    }

    if (/FROM bookings WHERE id = \?/i.test(normalizedSql)) {
      const bookingId = Number(params[0]);
      return state.bookings.filter(b => b.id === bookingId);
    }

    if (/FROM services s/i.test(normalizedSql)) {
      const [packageId, serviceId] = params.map(Number);
      const svc = state.catalogServices.get(serviceId);
      if (!svc) return [];
      const pkgRel = packageId > 0
        ? state.packageServices.get(`${packageId}:${serviceId}`) || null
        : null;
      return [
        {
          ...svc,
          package_service_id: pkgRel ? pkgRel.id : null
        }
      ];
    }

    if (/FROM service_team_assignments sta/i.test(normalizedSql)) {
      const serviceId = Number(params[0]);
      const svc = state.catalogServices.get(serviceId);
      if (!svc || Number(svc.service_team_is_active) !== 1) return [];
      return [
        {
          service_team_id: svc.service_team_id,
          team_code: svc.team_code,
          team_name: svc.team_name
        }
      ];
    }

    if (/INSERT INTO booking_service_team_snapshots/i.test(normalizedSql)) {
      const [bookingId, teamId, teamCode, teamName] = params;
      const exists = state.bookingServiceTeamSnapshots.find(
        s => s.booking_id === Number(bookingId) && s.service_team_id === Number(teamId)
      );
      if (!exists) {
        state.nextSnapshotId += 1;
        state.bookingServiceTeamSnapshots.push({
          id: state.nextSnapshotId,
          booking_id: Number(bookingId),
          service_team_id: Number(teamId),
          team_code_snapshot: teamCode,
          team_name_snapshot: teamName
        });
      }
      return { insertId: exists ? exists.id : state.nextSnapshotId, affectedRows: 1 };
    }

    if (
      /SELECT id, booking_id, selection_fingerprint FROM booking_service_selections WHERE booking_id = \? AND service_id = \?/i.test(
        normalizedSql
      )
    ) {
      const [bookingId, serviceId] = params.map(Number);
      return state.bookingServiceSelections.filter(
        r => r.booking_id === bookingId && r.service_id === serviceId
      );
    }

    if (/INSERT INTO booking_service_selections/i.test(normalizedSql)) {
      if (/ON DUPLICATE KEY UPDATE/i.test(normalizedSql)) {
        throw new Error("Cross-booking ON DUPLICATE KEY UPDATE must not be used in saveBookingServiceSelections.");
      }
      const [
        bookingId,
        serviceId,
        packageId,
        packageServiceId,
        sourceType,
        serviceNameSnapshot,
        categorySnapshot,
        priceUnitSnapshot,
        quantity,
        guestCount,
        durationHours,
        preparationMinutes,
        setupMinutes,
        timingSource,
        timingConfidence,
        timingReason,
        timingEstimatedAt,
        basePriceSnapshot,
        additionalCharge,
        totalValue,
        dataQuality,
        selectionFingerprint,
        selectionJson
      ] = params;

      // Enforce global UNIQUE(selection_fingerprint)
      const fingerprintCollision = state.bookingServiceSelections.find(
        r => r.selection_fingerprint === selectionFingerprint
      );
      if (fingerprintCollision) {
        const dup = new Error(
          `Duplicate entry '${selectionFingerprint}' for key 'booking_service_selections.uniq_selection_fingerprint'`
        );
        dup.code = "ER_DUP_ENTRY";
        throw dup;
      }

      // Enforce UNIQUE(booking_id, service_id)
      const bookingServiceCollision = state.bookingServiceSelections.find(
        r => r.booking_id === Number(bookingId) && r.service_id === Number(serviceId)
      );
      if (bookingServiceCollision) {
        const dup = new Error(
          `Duplicate entry '${bookingId}-${serviceId}' for key 'booking_service_selections.uniq_booking_service'`
        );
        dup.code = "ER_DUP_ENTRY";
        throw dup;
      }

      if (state.simulateDropInsertForBookingId === Number(bookingId)) {
        return { insertId: 999999, affectedRows: 1 };
      }

      state.nextSelectionId += 1;
      const row = {
        id: state.nextSelectionId,
        booking_id: Number(bookingId),
        service_id: Number(serviceId),
        package_id: packageId == null ? null : Number(packageId),
        package_service_id: packageServiceId == null ? null : Number(packageServiceId),
        source_type: sourceType,
        service_name_snapshot: serviceNameSnapshot,
        category_snapshot: categorySnapshot,
        price_unit_snapshot: priceUnitSnapshot,
        quantity: Number(quantity),
        guest_count: guestCount,
        duration_hours: durationHours,
        preparation_minutes: preparationMinutes,
        setup_minutes: setupMinutes,
        timing_source: timingSource,
        timing_confidence: timingConfidence,
        timing_reason: timingReason,
        timing_estimated_at: timingEstimatedAt,
        base_price_snapshot: basePriceSnapshot,
        additional_charge: Number(additionalCharge),
        total_value: Number(totalValue),
        data_quality: dataQuality,
        selection_fingerprint: selectionFingerprint,
        selection_json: selectionJson,
        updated_at: "2026-11-08T21:00:00.000Z"
      };
      state.bookingServiceSelections.push(row);
      return { insertId: row.id, affectedRows: 1 };
    }

    if (/UPDATE booking_service_selections/i.test(normalizedSql)) {
      const bookingId = Number(params.at(-1));
      const rowId = Number(params.at(-2));
      const target = state.bookingServiceSelections.find(
        r => r.id === rowId && r.booking_id === bookingId
      );
      if (!target) return { affectedRows: 0 };

      const newFingerprint = String(params.at(-4));
      const otherCollision = state.bookingServiceSelections.find(
        r => r.id !== rowId && r.selection_fingerprint === newFingerprint
      );
      if (otherCollision) {
        const dup = new Error(
          `Duplicate entry '${newFingerprint}' for key 'booking_service_selections.uniq_selection_fingerprint'`
        );
        dup.code = "ER_DUP_ENTRY";
        throw dup;
      }

      target.package_id = params[0] == null ? null : Number(params[0]);
      target.package_service_id = params[1] == null ? null : Number(params[1]);
      target.source_type = params[2];
      target.service_name_snapshot = params[3];
      target.category_snapshot = params[4];
      target.price_unit_snapshot = params[5];
      target.quantity = Number(params[6]);
      target.guest_count = params[7];
      target.duration_hours = params[8];
      target.base_price_snapshot = params[9];
      target.additional_charge = Number(params[10]);
      target.total_value = Number(params[11]);
      target.data_quality = params[12];
      target.selection_fingerprint = newFingerprint;
      target.selection_json = params.at(-3);
      target.updated_at = "2026-11-08T21:05:00.000Z";
      return { affectedRows: 1 };
    }

    if (/FROM booking_service_selections WHERE booking_id = \?/i.test(normalizedSql) ||
        /FROM booking_service_selections bss WHERE bss\.booking_id = \?/i.test(normalizedSql)) {
      const bookingId = Number(params[0]);
      return state.bookingServiceSelections
        .filter(r => r.booking_id === bookingId)
        .sort((a, b) => a.id - b.id);
    }

    if (/FROM booking_items bi/i.test(normalizedSql)) {
      const bookingId = Number(params[0]);
      return state.bookingItems.filter(i => i.booking_id === bookingId);
    }

    if (/DELETE FROM event_date_reservations/i.test(normalizedSql)) {
      return { affectedRows: 0 };
    }

    throw new Error(`Unhandled SQL in test harness: ${normalizedSql}`);
  }

  async function runTransaction(work) {
    const snapshot = cloneState();
    try {
      return await work({ inTransaction: true });
    } catch (error) {
      restoreState(snapshot);
      throw error;
    }
  }

  return { state, executeQuery, runTransaction };
}

function patchQueryModuleForHarness(harness, callback) {
  const queryModule = require("../src/database/query");
  const businessCodeModule = require("../src/utils/shared/business-code-sequence");
  const fulfillmentModule = require("../src/services/booking/booking-fulfillment");
  const realtimeModule = require("../src/services/realtime/booking-realtime");

  const origTxQuery = queryModule.transactionQuery;
  const origDbQuery = queryModule.dbQuery;
  const origReserveCode = businessCodeModule.reserveBusinessCode;
  const origInitFulfillment = fulfillmentModule.initializeBookingServiceFulfillmentsInTransaction;
  const origQueueRealtime = realtimeModule.queueBookingRealtimeEventAfterCommit;

  queryModule.transactionQuery = harness.executeQuery;
  queryModule.dbQuery = (sql, params) => harness.executeQuery(null, sql, params);
  businessCodeModule.reserveBusinessCode = async () => `BK-2026-${harness.state.nextBookingId + 1}`;
  fulfillmentModule.initializeBookingServiceFulfillmentsInTransaction = async () => {};
  realtimeModule.queueBookingRealtimeEventAfterCommit = () => {};

  // Reload modules that destructure transactionQuery at load time
  const modulesToReload = [
    "../src/services/services/service-scheduling-configuration",
    "../src/services/booking/booking-service-selection-storage",
    "../src/services/booking/business-closures",
    "../src/services/booking/event-date-reservations",
    "../src/services/booking/booking-availability",
    "../src/services/booking/booking-creation",
    "../src/services/checkout/prepared-booking-checkout"
  ];
  for (const mod of modulesToReload) {
    delete require.cache[require.resolve(mod)];
  }

  return Promise.resolve()
    .then(() => callback({
      saveBookingServiceSelections: require("../src/services/booking/booking-service-selection-storage").saveBookingServiceSelections,
      createBookingInTransactionFactory: require("../src/services/booking/booking-creation").createBookingInTransactionFactory,
      createPreparedBookingCheckoutRevalidator: require("../src/services/checkout/prepared-booking-checkout").createPreparedBookingCheckoutRevalidator
    }))
    .finally(() => {
      queryModule.transactionQuery = origTxQuery;
      queryModule.dbQuery = origDbQuery;
      businessCodeModule.reserveBusinessCode = origReserveCode;
      fulfillmentModule.initializeBookingServiceFulfillmentsInTransaction = origInitFulfillment;
      realtimeModule.queueBookingRealtimeEventAfterCommit = origQueueRealtime;
      for (const mod of modulesToReload) {
        delete require.cache[require.resolve(mod)];
      }
    });
}

const { psgcDirectory } = require("../src/services/location/psgc-directory");
const { validateStructuredVenue } = require("../src/services/location/structured-venue");

function sampleVenue() {
  const province = psgcDirectory.list("province")[0];
  const city = psgcDirectory.list("city", { parentCode: province.code })[0];
  const barangay = psgcDirectory.list("barangay", { parentCode: city.code })[0];
  const validated = validateStructuredVenue({
    venue_name: "Emerald Ballroom",
    venue_house_unit: "Unit 2",
    venue_street: "Rizal Ave",
    venue_barangay: barangay.name,
    venue_barangay_code: barangay.code,
    venue_city: city.name,
    venue_city_code: city.code,
    venue_province: province.name,
    venue_province_code: province.code
  });
  return {
    venue_name: validated.venue_name,
    venue_house_unit: validated.venue_house_unit,
    venue_street: validated.venue_street,
    venue_barangay: validated.venue_barangay,
    venue_barangay_code: validated.venue_barangay_code,
    venue_city: validated.venue_city,
    venue_city_code: validated.venue_city_code,
    venue_province: validated.venue_province,
    venue_province_code: validated.venue_province_code,
    venue: validated.venue
  };
}

// 1. Five consecutive cancelled/replaced checkout attempts with identical service & schedule (Bookings 1148..1152)
test("Regression 1: five consecutive cancelled/replaced checkout attempts for the same service and schedule persist 1 row per booking and never trigger incomplete Service manifest", async () => {
  const harness = createInMemoryBookingDb({ initialBookingId: 1147 });

  await patchQueryModuleForHarness(harness, async ({
    saveBookingServiceSelections: saveSelections,
    createBookingInTransactionFactory: makeCreateBooking,
    createPreparedBookingCheckoutRevalidator: makeRevalidator
  }) => {
    const createBookingInTransaction = makeCreateBooking({
      normalizeServiceCategory: v => String(v || ""),
      createBookingQrToken: () => "qr-token",
      saveBookingServiceSelections: saveSelections,
      serviceTeamReservations: {
        checkRequiredTeamsInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        }),
        reservePreparedInTransaction: async (_conn, { bookingId, checkoutAttemptId }) => {
          harness.state.serviceTeamReservations.push({
            booking_id: bookingId,
            service_team_id: 4,
            checkout_attempt_id: checkoutAttemptId,
            status: "prepared"
          });
        }
      }
    });

    const revalidatePreparedBookingCheckout = makeRevalidator({
      parseBookingJsonValue: (val, fallback) => (typeof val === "string" ? JSON.parse(val) : val || fallback),
      serviceTeamReservations: {
        checkExistingBookingInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        })
      }
    });

    const createdBookingIds = [];
    const savedFingerprints = new Set();

    for (let attemptIndex = 1; attemptIndex <= 5; attemptIndex += 1) {
      const paymentOption = attemptIndex % 2 === 1 ? "50_percent" : "full";
      const payment = calculateTrustedCheckoutPayment({
        bookingSubtotal: 7500,
        salesSubtotal: 0,
        paymentOption
      });

      const { bookingId } = await harness.runTransaction(conn =>
        createBookingInTransaction(conn, {
          customer: { id: 7, full_name: "Maria Santos" },
          booking: {
            event_type: "Birthday",
            event_date: "2027-05-20",
            event_end_date: "2027-05-20",
            event_start_time: "14:00",
            event_end_time: "18:00",
            guest_count: 80,
            payment_option: paymentOption,
            ...sampleVenue()
          },
          trustedBookingItems: [],
          trustedEventAddons: [],
          trustedServiceAddons: [],
          trustedStructuredSelections: {
            services: [
              {
                service_id: 201,
                service_name: "Full Event Styling",
                category: "Entertainment",
                source_type: "standalone",
                duration_hours: 4,
                trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
              }
            ],
            total: 7500
          },
          bookingSubtotal: 7500,
          payment,
          checkoutAttemptId: 247 + attemptIndex
        })
      );

      createdBookingIds.push(bookingId);

      // Revalidate prepared booking (exact path called by /api/paymongo/checkout)
      const revalidated = await harness.runTransaction(conn =>
        revalidatePreparedBookingCheckout(conn, {
          bookingId,
          customerId: 7,
          checkoutAttemptId: 247 + attemptIndex
        })
      );

      const expectedDueNow = paymentOption === "50_percent" ? 3750 : 7500;
      assert.equal(revalidated.trustedTotals.booking_subtotal, 7500);
      assert.equal(revalidated.trustedTotals.payment_required_now, expectedDueNow);

      const rowsForBooking = harness.state.bookingServiceSelections.filter(
        r => r.booking_id === bookingId
      );
      assert.equal(rowsForBooking.length, 1, `Booking ${bookingId} must have exactly 1 saved service row`);
      assert.match(rowsForBooking[0].selection_fingerprint, /^[0-9a-f]{64}$/);
      savedFingerprints.add(rowsForBooking[0].selection_fingerprint);

      // Simulate cancelling/expiring this unpaid attempt before the next checkout replacement
      if (attemptIndex < 5) {
        const bookingRow = harness.state.bookings.find(b => b.id === bookingId);
        bookingRow.status = "expired";
        harness.state.serviceTeamReservations = harness.state.serviceTeamReservations.map(r =>
          r.booking_id === bookingId ? { ...r, status: "released" } : r
        );
      }
    }

    assert.deepEqual(createdBookingIds, [1148, 1149, 1150, 1151, 1152]);
    assert.equal(harness.state.bookingServiceSelections.length, 5);
    assert.equal(savedFingerprints.size, 5, "All 5 bookings must have distinct booking-scoped selection fingerprints");
  });
});

// 2. Same service with different booking IDs never collides or mutates another booking's record
test("Regression 2: identical service evidence produces distinct fingerprints across booking IDs and never modifies earlier booking rows", async () => {
  const harness = createInMemoryBookingDb({ initialBookingId: 2000 });

  await patchQueryModuleForHarness(harness, async ({ saveBookingServiceSelections: saveSelections }) => {
    for (const id of [2001, 2002]) {
      harness.state.bookings.push({
        id,
        booking_code: `BK-${id}`,
        customer_id: 7,
        event_type: "Wedding",
        event_date: "2027-06-12",
        event_start_time: "16:00",
        event_end_date: "2027-06-12",
        event_end_time: "20:00",
        guest_count: 100
      });
    }

    const identicalService = {
      service_id: 201,
      source_type: "standalone",
      duration_hours: 4,
      trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
    };

    await harness.runTransaction(conn =>
      saveSelections(conn, { bookingId: 2001, services: [identicalService] })
    );
    const firstRowBefore = structuredClone(
      harness.state.bookingServiceSelections.find(r => r.booking_id === 2001)
    );

    await harness.runTransaction(conn =>
      saveSelections(conn, { bookingId: 2002, services: [identicalService] })
    );
    const firstRowAfter = harness.state.bookingServiceSelections.find(r => r.booking_id === 2001);
    const secondRow = harness.state.bookingServiceSelections.find(r => r.booking_id === 2002);

    assert.deepEqual(firstRowAfter, firstRowBefore, "Booking 2001 row must remain completely untouched");
    assert.ok(secondRow);
    assert.equal(secondRow.booking_id, 2002);
    assert.notEqual(firstRowAfter.selection_fingerprint, secondRow.selection_fingerprint);
  });
});

// 3. Two customers booking identical services where Service Team capacity allows
test("Regression 3: two different customers booking identical services at the same date/time where capacity=2 both persist complete manifests", async () => {
  const harness = createInMemoryBookingDb({ initialBookingId: 3000, availableTeams: 2 });

  await patchQueryModuleForHarness(harness, async ({
    saveBookingServiceSelections: saveSelections,
    createBookingInTransactionFactory: makeCreateBooking,
    createPreparedBookingCheckoutRevalidator: makeRevalidator
  }) => {
    const activeReservationsForSlot = () =>
      harness.state.serviceTeamReservations.filter(r => r.status !== "released").length;

    const createBooking = makeCreateBooking({
      normalizeServiceCategory: v => String(v || ""),
      createBookingQrToken: () => "qr",
      saveBookingServiceSelections: saveSelections,
      serviceTeamReservations: {
        checkRequiredTeamsInTransaction: async () => ({
          scheduler_covered: activeReservationsForSlot() < 2,
          required_teams: [{ service_team_id: 4 }]
        }),
        reservePreparedInTransaction: async (_conn, { bookingId }) => {
          harness.state.serviceTeamReservations.push({
            booking_id: bookingId,
            service_team_id: 4,
            status: "prepared"
          });
        }
      }
    });

    const revalidate = makeRevalidator({
      parseBookingJsonValue: (v, fb) => (typeof v === "string" ? JSON.parse(v) : v || fb),
      serviceTeamReservations: {
        checkExistingBookingInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        })
      }
    });

    const sharedSchedule = {
      event_type: "Corporate Gala",
      event_date: "2027-08-14",
      event_end_date: "2027-08-14",
      event_start_time: "18:00",
      event_end_time: "22:00",
      guest_count: 120,
      payment_option: "50_percent",
      ...sampleVenue()
    };
    const sharedServices = {
      services: [
        {
          service_id: 201,
          service_name: "Full Event Styling",
          category: "Entertainment",
          source_type: "standalone",
          duration_hours: 4,
          trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
        }
      ],
      total: 7500
    };
    const payment = calculateTrustedCheckoutPayment({
      bookingSubtotal: 7500,
      salesSubtotal: 0,
      paymentOption: "50_percent"
    });

    const customerA = await harness.runTransaction(conn =>
      createBooking(conn, {
        customer: { id: 101, full_name: "Customer A" },
        booking: sharedSchedule,
        trustedBookingItems: [],
        trustedEventAddons: [],
        trustedServiceAddons: [],
        trustedStructuredSelections: sharedServices,
        bookingSubtotal: 7500,
        payment,
        checkoutAttemptId: 1
      })
    );

    const customerB = await harness.runTransaction(conn =>
      createBooking(conn, {
        customer: { id: 102, full_name: "Customer B" },
        booking: sharedSchedule,
        trustedBookingItems: [],
        trustedEventAddons: [],
        trustedServiceAddons: [],
        trustedStructuredSelections: sharedServices,
        bookingSubtotal: 7500,
        payment,
        checkoutAttemptId: 2
      })
    );

    const revalA = await harness.runTransaction(conn =>
      revalidate(conn, { bookingId: customerA.bookingId, customerId: 101, checkoutAttemptId: 1 })
    );
    const revalB = await harness.runTransaction(conn =>
      revalidate(conn, { bookingId: customerB.bookingId, customerId: 102, checkoutAttemptId: 2 })
    );

    assert.equal(revalA.trustedTotals.payment_required_now, 3750);
    assert.equal(revalB.trustedTotals.payment_required_now, 3750);
    assert.equal(harness.state.bookingServiceSelections.length, 2);
    assert.equal(harness.state.bookingServiceTeamSnapshots.length, 2);
  });
});

// 4. Package services (included + optional) and standalone services preserve pricing, team snapshots, and timing
test("Regression 4: package-included, package-optional, and standalone services persist accurate pricing and team snapshots across bookings", async () => {
  const harness = createInMemoryBookingDb({ initialBookingId: 4000 });

  await patchQueryModuleForHarness(harness, async ({
    saveBookingServiceSelections: saveSelections,
    createPreparedBookingCheckoutRevalidator: makeRevalidator
  }) => {
    const revalidate = makeRevalidator({
      parseBookingJsonValue: (v, fb) => (typeof v === "string" ? JSON.parse(v) : v || fb),
      serviceTeamReservations: {
        checkExistingBookingInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 1 }, { service_team_id: 2 }, { service_team_id: 4 }]
        })
      }
    });

    const services = [
      {
        service_id: 202,
        package_id: 10,
        source_type: "package_included",
        coverage_name: "Full Event",
        duration_hours: 6,
        trusted_price_metadata: { base_price: 6500, pricing_engine_total: 0 }
      },
      {
        service_id: 203,
        package_id: 10,
        source_type: "package_optional",
        catering_pax: 100,
        serving_style_name: "Buffet",
        additional_charge: 1500,
        trusted_price_metadata: { base_price: 12000, pricing_engine_total: 13500 }
      },
      {
        service_id: 201,
        package_id: null,
        source_type: "standalone",
        duration_hours: 4,
        trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
      }
    ];

    for (const bookingId of [4001, 4002]) {
      harness.state.bookings.push({
        id: bookingId,
        booking_code: `BK-${bookingId}`,
        customer_id: 7,
        event_type: "Debut",
        event_date: "2027-09-18",
        event_start_time: "17:00",
        event_end_date: "2027-09-18",
        event_end_time: "22:00",
        package_id: 10,
        guest_count: 100,
        payment_option: "50_percent",
        subtotal: 41000,
        downpayment_required: 20500,
        amount_paid: 0,
        payment_status: "unpaid",
        status: "awaiting_payment",
        customer_selections: JSON.stringify({ structured_services: services }),
        selected_addons: JSON.stringify([{ service_id: 201, item_type: "event_service" }]),
        ...sampleVenue()
      });

      const saved = await harness.runTransaction(conn =>
        saveSelections(conn, { bookingId, services })
      );
      assert.equal(saved, 3);

      const revalidated = await harness.runTransaction(conn =>
        revalidate(conn, { bookingId, customerId: 7, checkoutAttemptId: bookingId })
      );
      assert.equal(revalidated.trustedTotals.booking_subtotal, 41000);
      assert.equal(revalidated.trustedTotals.payment_required_now, 20500);
    }

    const b4002Rows = harness.state.bookingServiceSelections.filter(r => r.booking_id === 4002);
    assert.equal(b4002Rows.length, 3);

    const includedRow = b4002Rows.find(r => r.service_id === 202);
    const optionalRow = b4002Rows.find(r => r.service_id === 203);
    const standaloneRow = b4002Rows.find(r => r.service_id === 201);

    assert.equal(includedRow.source_type, "package");
    assert.equal(includedRow.package_service_id, 71);
    assert.equal(includedRow.base_price_snapshot, null);
    assert.equal(includedRow.total_value, 0);
    assert.equal(includedRow.preparation_minutes, 30);
    assert.equal(includedRow.setup_minutes, 60);

    assert.equal(optionalRow.source_type, "package");
    assert.equal(optionalRow.package_service_id, 72);
    assert.equal(optionalRow.base_price_snapshot, 12000);
    assert.equal(optionalRow.additional_charge, 1500);
    assert.equal(optionalRow.total_value, 13500);

    assert.equal(standaloneRow.source_type, "standalone");
    assert.equal(standaloneRow.package_id, null);
    assert.equal(standaloneRow.base_price_snapshot, 7500);
    assert.equal(standaloneRow.total_value, 7500);
  });
});

// 5. Historical un-scoped timing fingerprints AND new booking-scoped fingerprints both validate cleanly
test("Regression 5: booking-service-timing validates both historical un-scoped fingerprints and new booking-scoped fingerprints while rejecting wrong-booking or stale fingerprints", async () => {
  const booking = {
    id: 1148,
    booking_code: "BK-2026-1148",
    event_type: "Birthday",
    event_date: "2027-05-20",
    event_start_time: "14:00",
    guest_count: 80
  };
  const baseRow = {
    id: 5001,
    booking_id: 1148,
    service_id: 201,
    package_id: null,
    source_type: "standalone",
    service_name_snapshot: "Full Event Styling",
    category_snapshot: "Entertainment",
    quantity: 1,
    guest_count: 80,
    duration_hours: 4,
    preparation_minutes: 60,
    setup_minutes: 90,
    timing_source: "ai_estimate",
    timing_confidence: "high",
    timing_reason: "Trusted setup requirements.",
    timing_estimated_at: "2026-11-08 12:00:00",
    selection_json: JSON.stringify({ custom_preference: "Pastel balloon arch" })
  };

  const evidence = buildTrustedTimingEvidence(baseRow, booking);
  const legacyFingerprint = createTimingEvidenceFingerprint(evidence);
  const scopedFingerprint1148 = createBookingServiceSelectionFingerprint({
    bookingId: 1148,
    evidence,
    sourceType: "standalone",
    packageId: null,
    serviceId: 201
  });
  const scopedFingerprint9999 = createBookingServiceSelectionFingerprint({
    bookingId: 9999,
    evidence,
    sourceType: "standalone",
    packageId: null,
    serviceId: 201
  });

  assert.notEqual(legacyFingerprint, scopedFingerprint1148);
  assert.notEqual(scopedFingerprint1148, scopedFingerprint9999);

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

  // Historical un-scoped fingerprint remains valid without mutating historical DB rows
  const historicalLoaded = await loadStoredBookingServiceTiming(1148, {
    schema,
    query: async sql =>
      /FROM bookings/i.test(sql)
        ? [booking]
        : [{ ...baseRow, selection_fingerprint: legacyFingerprint }]
  });
  assert.equal(historicalLoaded.status, "estimated");
  assert.equal(historicalLoaded.services[0].fingerprint_valid, true);
  assert.equal(historicalLoaded.services[0].preparation_minutes, 60);

  // New booking-scoped fingerprint validates cleanly
  const scopedLoaded = await loadStoredBookingServiceTiming(1148, {
    schema,
    query: async sql =>
      /FROM bookings/i.test(sql)
        ? [booking]
        : [{ ...baseRow, selection_fingerprint: scopedFingerprint1148 }]
  });
  assert.equal(scopedLoaded.status, "estimated");
  assert.equal(scopedLoaded.services[0].fingerprint_valid, true);
  assert.equal(scopedLoaded.services[0].setup_minutes, 90);

  // Another booking's scoped fingerprint on booking 1148 is rejected
  const foreignLoaded = await loadStoredBookingServiceTiming(1148, {
    schema,
    query: async sql =>
      /FROM bookings/i.test(sql)
        ? [booking]
        : [{ ...baseRow, selection_fingerprint: scopedFingerprint9999 }]
  });
  assert.equal(foreignLoaded.status, "needs_review");
  assert.equal(foreignLoaded.services[0].fingerprint_valid, false);
  assert.equal(foreignLoaded.services[0].timing_available, false);

  // analyzeBooking writes booking-scoped fingerprints when estimating new rows so identical bookings never collide
  const writtenFingerprints = [];
  for (const targetBookingId of [1149, 1150]) {
    const analysis = createBookingServiceTimingAnalysis({
      estimateServices: async () => ({
        status: "estimated",
        estimates: [
          {
            service_id: 201,
            preparation_minutes: 45,
            setup_minutes: 75,
            confidence: "high",
            reason: "Trusted equipment configuration."
          }
        ]
      }),
      query: async sql => {
        if (sql.startsWith("SHOW COLUMNS")) {
          return [...schema.columns].map(Field => ({ Field }));
        }
        if (/FROM bookings/i.test(sql)) {
          return [{ ...booking, id: targetBookingId }];
        }
        return [
          {
            ...baseRow,
            booking_id: targetBookingId,
            preparation_minutes: null,
            setup_minutes: null,
            selection_fingerprint: ""
          }
        ];
      },
      transaction: async cb => cb({}),
      txQuery: async (_conn, _sql, values) => {
        writtenFingerprints.push(values[2]);
        return { affectedRows: 1 };
      }
    });

    const res = await analysis.analyzeBooking(targetBookingId);
    assert.equal(res.status, "estimated");
  }
  assert.equal(writtenFingerprints.length, 2);
  assert.notEqual(writtenFingerprints[0], writtenFingerprints[1]);
});

// 6. Transaction rollback when service-selection persistence is incomplete
test("Regression 6: incomplete service persistence aborts with BOOKING_SERVICE_MANIFEST_INCOMPLETE and rolls back the entire booking transaction", async () => {
  const harness = createInMemoryBookingDb({ initialBookingId: 6000 });
  harness.state.simulateDropInsertForBookingId = 6001;

  await patchQueryModuleForHarness(harness, async ({
    saveBookingServiceSelections: saveSelections,
    createBookingInTransactionFactory: makeCreateBooking
  }) => {
    const createBooking = makeCreateBooking({
      normalizeServiceCategory: v => String(v || ""),
      createBookingQrToken: () => "qr",
      saveBookingServiceSelections: saveSelections,
      serviceTeamReservations: {
        checkRequiredTeamsInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        }),
        reservePreparedInTransaction: async (_conn, { bookingId }) => {
          harness.state.serviceTeamReservations.push({ booking_id: bookingId, status: "prepared" });
        }
      }
    });

    await assert.rejects(
      () =>
        harness.runTransaction(conn =>
          createBooking(conn, {
            customer: { id: 7, full_name: "Maria Santos" },
            booking: {
              event_type: "Birthday",
              event_date: "2027-05-20",
              event_end_date: "2027-05-20",
              event_start_time: "14:00",
              event_end_time: "18:00",
              guest_count: 80,
              payment_option: "50_percent",
              ...sampleVenue()
            },
            trustedBookingItems: [],
            trustedEventAddons: [],
            trustedServiceAddons: [],
            trustedStructuredSelections: {
              services: [
                {
                  service_id: 201,
                  service_name: "Full Event Styling",
                  category: "Entertainment",
                  source_type: "standalone",
                  trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
                }
              ],
              total: 7500
            },
            bookingSubtotal: 7500,
            payment: calculateTrustedCheckoutPayment({
              bookingSubtotal: 7500,
              salesSubtotal: 0,
              paymentOption: "50_percent"
            }),
            checkoutAttemptId: 901
          })
        ),
      err => err && err.code === "BOOKING_SERVICE_MANIFEST_INCOMPLETE"
    );

    assert.equal(harness.state.bookings.length, 0, "Rolled-back transaction must leave zero orphan bookings");
    assert.equal(harness.state.bookingServiceSelections.length, 0);
    assert.equal(harness.state.bookingServiceTeamSnapshots.length, 0);
    assert.equal(harness.state.serviceTeamReservations.length, 0);
  });
});

// 7. End-to-end Update Checkout + PayMongo amounts + product hold release across repeated updates
test("Regression 7: repeated Update Checkout transitions (combined ₱4,050 -> service 50% ₱3,750 -> service full ₱7,500) release holds, persist manifests, and compute exact PayMongo amounts", async () => {
  const { createCheckoutAttemptResolutionRoutes } = require("../src/routes/checkout/checkout-attempt-resolution-routes");
  const harness = createInMemoryBookingDb({ initialBookingId: 1147 });

  await patchQueryModuleForHarness(harness, async ({
    saveBookingServiceSelections: saveSelections,
    createBookingInTransactionFactory: makeCreateBooking,
    createPreparedBookingCheckoutRevalidator: makeRevalidator
  }) => {
    const createBooking = makeCreateBooking({
      normalizeServiceCategory: v => String(v || ""),
      createBookingQrToken: () => "qr",
      saveBookingServiceSelections: saveSelections,
      serviceTeamReservations: {
        checkRequiredTeamsInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        }),
        reservePreparedInTransaction: async (_conn, { bookingId, checkoutAttemptId }) => {
          harness.state.serviceTeamReservations.push({
            booking_id: bookingId,
            service_team_id: 4,
            checkout_attempt_id: checkoutAttemptId,
            status: "awaiting_payment"
          });
        }
      }
    });

    const revalidate = makeRevalidator({
      parseBookingJsonValue: (v, fb) => (typeof v === "string" ? JSON.parse(v) : v || fb),
      serviceTeamReservations: {
        checkExistingBookingInTransaction: async () => ({
          scheduler_covered: true,
          required_teams: [{ service_team_id: 4 }]
        })
      }
    });

    const attempts = new Map();
    const resolveRouter = createCheckoutAttemptResolutionRoutes({
      requireCustomer: (_req, _res, next) => next(),
      dbQuery: async (_sql, params) => {
        const found = attempts.get(params[1]);
        if (!found || Number(found.customer_id) !== Number(params[0])) return [];
        return [{
          ...found,
          attempt_id: found.id,
          attempt_paymongo_id: found.paymongo_checkout_id,
          booking_paid: 0,
          sales_paid: 0
        }];
      },
      withDbTransaction: cb => harness.runTransaction(cb),
      transactionQuery: async (_conn, sql, params) => {
        if (/SELECT[\s\S]*FROM checkout_attempts ca/i.test(sql)) {
          for (const a of attempts.values()) {
            if (Number(a.id) === Number(params[0]) && Number(a.customer_id) === Number(params[1])) {
              return [{ ...a, booking_paid: 0, sales_paid: 0 }];
            }
          }
          return [];
        }
        if (/UPDATE checkout_attempts/i.test(sql)) {
          for (const a of attempts.values()) {
            if (Number(a.id) === Number(params[1])) {
              a.status = "expired";
              a.paymongo_checkout_id = null;
            }
          }
          return { affectedRows: 1 };
        }
        return { affectedRows: 1 };
      },
      lockPaymentAttempts: async () => {},
      retrievePayMongoCheckoutSession: async id => ({ id, attributes: { status: "active" } }),
      expirePayMongoCheckoutSession: async id => ({ id, attributes: { status: "expired" } }),
      finalizeBookingPayment: async () => {},
      finalizeSalesOrderPayment: async () => {},
      finalizeCombinedCheckoutPayment: async () => {},
      recoverAmbiguousPayMongoCheckoutAttempt: async () => ({ outcome: "definitive_failure" }),
      releaseBookingEventDatesInTransaction: async () => {},
      releaseServiceTeamReservationsInTransaction: async (_conn, bookingId) => {
        const targetId = typeof bookingId === "object" ? bookingId?.bookingId : bookingId;
        harness.state.serviceTeamReservations = harness.state.serviceTeamReservations.map(r =>
          Number(r.booking_id) === Number(targetId) ? { ...r, status: "released" } : r
        );
      },
      releaseAttemptProductHold: async (_conn, attemptId) => {
        harness.state.productStockHolds = harness.state.productStockHolds.map(h =>
          Number(h.checkout_attempt_id) === Number(attemptId) ? { ...h, status: "released" } : h
        );
      }
    });
    const resolveHandler = resolveRouter.stack.find(l => l.route?.path === "/api/checkout-attempts/:key/resolve").route.stack.at(-1).handle;
    const resolveAttempt = async key => {
      const res = { code: 200, data: null, set() {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } };
      await resolveHandler({ authUser: { id: 7 }, params: { key } }, res);
      assert.equal(res.code, 200);
      assert.equal(res.data.resolved, true);
    };

    const baseSchedule = {
      event_type: "Birthday",
      event_date: "2027-05-20",
      event_end_date: "2027-05-20",
      event_start_time: "14:00",
      event_end_time: "18:00",
      guest_count: 80,
      ...sampleVenue()
    };
    const stylingService = {
      services: [
        {
          service_id: 201,
          service_name: "Full Event Styling",
          category: "Entertainment",
          source_type: "standalone",
          duration_hours: 4,
          trusted_price_metadata: { base_price: 7500, pricing_engine_total: 7500 }
        }
      ],
      total: 7500
    };

    // Attempt 1 (Booking 1148): Combined ₱7,500 service + ₱600 shop item at 50% => PayMongo ₱4,050
    const payment1 = calculateTrustedCheckoutPayment({ bookingSubtotal: 7500, salesSubtotal: 600, paymentOption: "50_percent" });
    assert.equal(payment1.paymentRequiredNow, 4050);
    const b1 = await harness.runTransaction(conn =>
      createBooking(conn, {
        customer: { id: 7, full_name: "Maria Santos" },
        booking: { ...baseSchedule, payment_option: "50_percent" },
        trustedBookingItems: [],
        trustedEventAddons: [],
        trustedServiceAddons: [],
        trustedStructuredSelections: stylingService,
        bookingSubtotal: 7500,
        payment: payment1,
        checkoutGroupId: 88,
        checkoutAttemptId: 248
      })
    );
    harness.state.productStockHolds.push({ id: 1, checkout_attempt_id: 248, inventory_id: 301, qty: 1, status: "active" });
    attempts.set("attempt-248", {
      id: 248,
      customer_id: 7,
      attempt_key: "attempt-248",
      status: "awaiting_payment",
      booking_id: b1.bookingId,
      sales_order_id: 501,
      checkout_group_id: 88,
      paymongo_checkout_id: "cs_248"
    });

    // Customer cancels at PayMongo, removes ₱600 shop item, clicks Update Checkout
    await resolveAttempt("attempt-248");
    assert.equal(harness.state.productStockHolds[0].status, "released");

    // Attempt 2 (Booking 1149): Service-only ₱7,500 at 50% => PayMongo ₱3,750
    const payment2 = calculateTrustedCheckoutPayment({ bookingSubtotal: 7500, salesSubtotal: 0, paymentOption: "50_percent" });
    assert.equal(payment2.paymentRequiredNow, 3750);
    const b2 = await harness.runTransaction(conn =>
      createBooking(conn, {
        customer: { id: 7, full_name: "Maria Santos" },
        booking: { ...baseSchedule, payment_option: "50_percent" },
        trustedBookingItems: [],
        trustedEventAddons: [],
        trustedServiceAddons: [],
        trustedStructuredSelections: stylingService,
        bookingSubtotal: 7500,
        payment: payment2,
        checkoutAttemptId: 249
      })
    );
    const reval2 = await harness.runTransaction(conn =>
      revalidate(conn, { bookingId: b2.bookingId, customerId: 7, checkoutAttemptId: 249 })
    );
    assert.equal(reval2.trustedTotals.payment_required_now, 3750);
    attempts.set("attempt-249", {
      id: 249,
      customer_id: 7,
      attempt_key: "attempt-249",
      status: "awaiting_payment",
      booking_id: b2.bookingId,
      paymongo_checkout_id: "cs_249"
    });

    // Customer returns again, switches to 100% Full Payment => PayMongo ₱7,500
    await resolveAttempt("attempt-249");

    const payment3 = calculateTrustedCheckoutPayment({ bookingSubtotal: 7500, salesSubtotal: 0, paymentOption: "full" });
    assert.equal(payment3.paymentRequiredNow, 7500);
    const b3 = await harness.runTransaction(conn =>
      createBooking(conn, {
        customer: { id: 7, full_name: "Maria Santos" },
        booking: { ...baseSchedule, payment_option: "full" },
        trustedBookingItems: [],
        trustedEventAddons: [],
        trustedServiceAddons: [],
        trustedStructuredSelections: stylingService,
        bookingSubtotal: 7500,
        payment: payment3,
        checkoutAttemptId: 250
      })
    );
    const reval3 = await harness.runTransaction(conn =>
      revalidate(conn, { bookingId: b3.bookingId, customerId: 7, checkoutAttemptId: 250 })
    );
    assert.equal(reval3.trustedTotals.payment_required_now, 7500);
    assert.equal(
      harness.state.productStockHolds.filter(h => h.status === "active").length,
      0,
      "Removed ₱600 shop product must have zero active stock holds"
    );
    assert.equal(harness.state.bookingServiceSelections.length, 3);
  });
});
