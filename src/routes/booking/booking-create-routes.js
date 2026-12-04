const express = require("express");

const {
  verifyTrustedBookingManifestInTransaction
} = require("../../services/booking/trusted-booking-manifest-consistency");

const {
  isUnresolvedProviderCheckoutAttemptStatus
} = require("../../services/checkout/checkout-attempt-status");

const {
  dbQuery,
  transactionQuery
} = require("../../database/query");

const {
  withBookingScheduleTransaction: withDbTransaction, businessClosures
} = require("../../services/booking/business-closures");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  handleBookingUpload,
  bookingRequestUploadPaths,
  safeDeleteUploadFile
} = require("../../middleware/uploads");

const {
  parseCustomizationRequests,
  stageCustomizationRequestDraftsInTransaction
} = require("../../services/custom-requests/customization-request-activation");

const {
  strictDateOnly: normalizeDateOnly,
  normalizeTimeOnly,
  validateEventStartDateTime
} = require("../../utils/shared/date-time");

const {
  deriveTrustedRentalReturnSchedule
} = require(
  "../../services/booking/booking-return-policy"
);

const {
  resolveTrustedBookingEventSchedule
} = require(
  "../../services/booking/booking-event-schedule"
);

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

const {
  reserveBusinessCode
} = require(
  "../../utils/shared/business-code-sequence"
);

const {
  REALTIME_EVENTS
} = require("../../services/realtime/realtime-events");

const {
  publishBookingRealtimeEvent
} = require("../../services/realtime/booking-realtime");

const {
  createCustomPackageBookingIdentity,
  stripReservedBookingIdentity,
  withCustomPackageBookingIdentity
} = require("../../services/booking/customer-booking-display");

const {
  createBookingAvailabilitySnapshotLoader,
  validateBookingAvailabilityInTransaction
} = require(
  "../../services/booking/booking-availability"
);

const loadRegularBookingAvailabilitySnapshot =
  createBookingAvailabilitySnapshotLoader({
    query: (_connection, sql, params) => dbQuery(sql, params),
    lockRows: false
  });

const {
  EXPIRED_RENTAL_CHECKOUT_MESSAGE,
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
} = require(
  "../../services/booking/rental-checkout-holds"
);

const {
  initializeBookingServiceFulfillmentsInTransaction
} = require(
  "../../services/booking/booking-fulfillment"
);

const {
  validateStructuredVenue
} = require(
  "../../services/location/structured-venue"
);

function createBookingCreateRoutes({
  bookingSelectionSetup,
  cateringSetup,
  parseBookingJsonValue,
  isAiCheckoutDraftRequest,
  deriveTrustedAiCheckoutPayload,
  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  claimCheckoutAttempt,
  checkoutAttemptResponse,
  updateCheckoutAttempt,
  checkoutAttemptHttpError,
  markCheckoutAttemptFailed,
  resolveTrustedBookingGuestCount,
  normalizeBookingPaymentPlan,
  validateSubmittedBookingSelectionIdentity,
  loadTrustedPackageComponents,
  buildTrustedBookingInventoryItems,
  validateStructuredServiceSelections,
  validateTrustedServiceAddons,
  resolveTrustedBookingManifest,
  calculateTrustedNonHostBookingAmount,
  computeRequiredPayment,
  normalizeServiceCategory,
  validateBookingCateringSelections,
  readCheckoutAttemptForUpdate,
  createBookingQrToken,
  saveBookingServiceSelections,
  serviceTeamReservations,
  createStructuredServiceBookingRequests,
  logInventoryMovement
} = {}) {
  const bookingCreateRoutes =
    express.Router();

bookingCreateRoutes.post(
  "/bookings",
  requireCustomer,
  handleBookingUpload,
  async (req, res) => {
  const uploadedBookingPaths = bookingRequestUploadPaths(req);
  const cleanupFailedBookingUploads = () => uploadedBookingPaths.forEach(safeDeleteUploadFile);
  const customerId = Number(req.authUser.id);
  let checkoutAttempt = null;
  let trustedVenue = null;
  try {
  await bookingSelectionSetup.ready;

  if (bookingSelectionSetup.error) {
    throw bookingSelectionSetup.error;
  }
} catch (setupErr) {
  cleanupFailedBookingUploads();

  logServerError(
    "verify booking setup",
    setupErr
  );

  return res.status(500).json({
    message:
      "Unable to prepare the booking. Please try again."
  });
}

 let {
  event_type,
  event_date,
  event_end_date,
  event_start_time,
  event_end_time,
  rental_return_method,
  alternate_contact_phone,
  guest_count,
  package_id,
  package_name,
  agreed_partial_payment,
  agreed_terms,
  booking_items,
  event_addons,   // array of { inventory_id, qty, item_name, item_type } for event add-ons
  customer_selections,
  selected_variants,
  selected_catering_dishes,
  reference_images,
  service_options,
  customization_requests
 } = req.body;

  booking_items = parseBookingJsonValue(booking_items, []);
  event_addons = parseBookingJsonValue(event_addons, []);
  customer_selections = stripReservedBookingIdentity(parseBookingJsonValue(customer_selections, {}));
  selected_variants = parseBookingJsonValue(selected_variants, {});
  selected_catering_dishes = parseBookingJsonValue(selected_catering_dishes, []);
  reference_images = parseBookingJsonValue(reference_images, []);
  service_options = parseBookingJsonValue(service_options, {});
  customization_requests = parseCustomizationRequests(customization_requests);
  let submittedPrimaryServiceIds = parseBookingJsonValue(req.body?.primary_service_ids, customer_selections?.primary_service_ids || []);
  if (isAiCheckoutDraftRequest(req.body)) {
    try {
      const aiCheckout = await deriveTrustedAiCheckoutPayload(req, req.body);
      if (aiCheckout.salesItems.length) {
        throw Object.assign(
          new Error("Custom Packages with Shop Items must use the unified checkout."),
          {
            statusCode: 409,
            code: "CUSTOM_PACKAGE_UNIFIED_CHECKOUT_REQUIRED"
          }
        );
      }
      const trustedReferences = [];
      const cleanServices = aiCheckout.structuredServices.map(({ _package_service, _reference_path, ...service }) => { if (_reference_path) { service.reference_image_index = trustedReferences.length; trustedReferences.push({ path: _reference_path, name: "AI configuration reference" }); } return service; });
      req.aiTrustedReferences = trustedReferences;
      const primaryIds = aiCheckout.packageId ? aiCheckout.structuredServices.filter(item => item._package_service).map(item => item.service_id) : cleanServices.map(item => item.service_id);
      const standaloneServiceAddons = aiCheckout.packageId ? aiCheckout.structuredServices.filter(item => !item._package_service).map(item => ({ service_id: item.service_id, inventory_id: item.service_id, item_type: "event_service", qty: 1 })) : [];
      event_type = aiCheckout.eventType;
      event_date = aiCheckout.eventDate;
      event_end_date = aiCheckout.eventEndDate;
      event_start_time = aiCheckout.eventStartTime;
      event_end_time = aiCheckout.eventEndTime;
      guest_count = aiCheckout.guestCount;
      req.trustedAiCateringPax = aiCheckout.cateringPax;
      req.preserveTrustedAiGuestCount = true;
      package_id = aiCheckout.packageId;
      package_name = "Custom Package";
      booking_items = aiCheckout.bookingItems; event_addons = standaloneServiceAddons;
      customer_selections = withCustomPackageBookingIdentity(
        { structured_services: cleanServices, primary_service_ids: primaryIds },
        createCustomPackageBookingIdentity({
          packageId: aiCheckout.packageId,
          packageName: aiCheckout.packageName,
          trustedCheckout: aiCheckout
        })
      );
      submittedPrimaryServiceIds = customer_selections.primary_service_ids;
      selected_variants = {}; selected_catering_dishes = []; service_options = {};
      customization_requests = aiCheckout.customizationRequests || [];
    } catch (error) { cleanupFailedBookingUploads(); return checkoutAttemptHttpError(res, error); }
  }

  const hasAgreed = value => value === true || value === 1 || value === "1" || value === "true";
  const agreedPartialPayment = hasAgreed(agreed_partial_payment);
  const agreedTerms = hasAgreed(agreed_terms);
  if (!agreedPartialPayment || !agreedTerms) {
    cleanupFailedBookingUploads();
    return res.status(400).json({ message: "You must accept the payment agreement and terms." });
  }

  try {
    alternate_contact_phone = normalizeOptionalPhone(alternate_contact_phone);
    trustedVenue = validateStructuredVenue(req.body);
    const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
    const requestHash = buildCheckoutRequestHash({
      customerId,
      checkoutMode: "booking",
      payload: {
        event_type, event_date, event_end_date, event_start_time, event_end_time, rental_return_method,
        alternate_contact_phone, guest_count, package_id,
        venue: trustedVenue.venue,
        venue_name: trustedVenue.venue_name,
        venue_house_unit: trustedVenue.venue_house_unit,
        venue_street: trustedVenue.venue_street,
        venue_barangay: trustedVenue.venue_barangay,
        venue_barangay_code: trustedVenue.venue_barangay_code,
        venue_city: trustedVenue.venue_city,
        venue_city_code: trustedVenue.venue_city_code,
        venue_province: trustedVenue.venue_province,
        venue_province_code: trustedVenue.venue_province_code,
        notes: req.body?.notes,
        payment_option: req.body?.payment_option, booking_items, event_addons, customer_selections,
        selected_variants, selected_catering_dishes, reference_images, service_options, customization_requests
      }
    });
    await expireStaleRentalCheckoutHolds({
      customerId,
      attemptKey
    });
    if (await consumeExpiredRentalCheckoutNotice({ customerId, attemptKey })) {
      throw Object.assign(
        new Error(EXPIRED_RENTAL_CHECKOUT_MESSAGE),
        { statusCode: 409, code: "CHECKOUT_RESERVATION_EXPIRED" }
      );
    }
    const claim = await claimCheckoutAttempt({ customerId, attemptKey, checkoutMode: "booking", requestHash, acknowledged: true });
    checkoutAttempt = claim.attempt;
    if (!claim.isNew && checkoutAttempt.booking_id) {
      cleanupFailedBookingUploads();
      const response = checkoutAttemptResponse(checkoutAttempt);
      const protectedProviderStatus =
        isUnresolvedProviderCheckoutAttemptStatus(checkoutAttempt.status);
      const reusedStatus = protectedProviderStatus
        ? String(checkoutAttempt.status)
        : String(checkoutAttempt.status) === "paid"
          ? "paid"
          : checkoutAttempt.checkout_url ? "awaiting_payment" : "prepared";
      await updateCheckoutAttempt(checkoutAttempt.id, { status: reusedStatus });
      console.info("Checkout attempt reused existing Booking", { checkout_attempt_key: checkoutAttempt.attempt_key, customer_id: customerId, existing_booking_id: Number(checkoutAttempt.booking_id) });
      return res.json({ success: true, already_prepared: true, already_paid: reusedStatus === "paid", completed: reusedStatus === "paid", ...response });
    }
    if (!claim.isNew && ["awaiting_payment", "paid"].includes(String(checkoutAttempt.status))) {
      cleanupFailedBookingUploads();
      return res.json({ success: true, already_prepared: true, already_paid: String(checkoutAttempt.status) === "paid", ...checkoutAttemptResponse(checkoutAttempt) });
    }
  } catch (attemptError) {
    cleanupFailedBookingUploads();
    return checkoutAttemptHttpError(res, attemptError);
  }

  const startDate = normalizeDateOnly(event_date);
  let endDate = normalizeDateOnly(event_end_date) || startDate;

  const eventStartTime = normalizeTimeOnly(event_start_time);
  let eventEndTime = normalizeTimeOnly(event_end_time);
  const submittedGuestCount = String(guest_count ?? "").trim();
  let guestCount = submittedGuestCount === "" ? null : Number(submittedGuestCount);
  let trustedReturnSchedule = null;
  const bookingQrToken = createBookingQrToken();

  if (
    !event_type ||
    !startDate ||
    (event_end_date && !normalizeDateOnly(event_end_date)) ||
    !package_name
  ) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "All booking fields are required.");
    return res.status(400).json({ message: "All booking fields are required" });
  }

  if (!eventStartTime) {
  cleanupFailedBookingUploads();
  await markCheckoutAttemptFailed(checkoutAttempt?.id, "Event start time is required.");
  return res.status(400).json({
    message: "Event start time is required."
  });
}

  const eventStartError = validateEventStartDateTime(startDate, eventStartTime);
  if (eventStartError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, eventStartError);
    return res.status(400).json({ message: eventStartError });
  }

  try {
    guestCount = await resolveTrustedBookingGuestCount({
      packageId: package_id,
      submittedGuestCount,
      preserveGeneralGuestCount: Boolean(req.preserveTrustedAiGuestCount)
    });
  } catch (capacityError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, capacityError);
    const statusCode = Number(capacityError.statusCode) || 500;
    return res.status(statusCode).json({
      message: statusCode < 500
        ? capacityError.message
        : "Unable to verify the booking capacity."
    });
  }

  if (!agreedPartialPayment || !agreedTerms) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "Payment agreement and terms are required.");
    return res.status(400).json({
      message: "You must accept the payment agreement and terms."
    });
  }

  const normalizedPaymentOption = normalizeBookingPaymentPlan(req.body?.payment_option);
  let subtotal = 0;
  let downpayment_required = 0;
  const submittedEventAddons = Array.isArray(event_addons) ? event_addons : [];
  const unsupportedAddon = submittedEventAddons.find(item => !["for_rent", "for_sale", "event_addon", "event_service"].includes(String(item?.item_type || "").toLowerCase()));
  if (unsupportedAddon) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "Unsupported booking add-on type.");
    return res.status(400).json({ message: "One or more booking add-ons use an unsupported item type." });
  }
  const submittedServiceAddons = submittedEventAddons.filter(item => String(item.item_type || "").toLowerCase() === "event_service");
  const submittedPhysicalAddons = submittedEventAddons.filter(item => String(item.item_type || "").toLowerCase() !== "event_service");
  const submittedStructuredServices = Array.isArray(customer_selections?.structured_services) ? customer_selections.structured_services : [];
  let classifiedServiceSelections;
  try {
    classifiedServiceSelections = validateSubmittedBookingSelectionIdentity({
      structuredServices: submittedStructuredServices,
      serviceAddons: submittedServiceAddons,
      physicalAddons: submittedPhysicalAddons,
      primaryServiceIds: submittedPrimaryServiceIds
    });
  } catch (selectionError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, selectionError);
    return res.status(Number(selectionError.statusCode) || 400).json({ message: selectionError.message });
  }
  const primaryStructuredServices = classifiedServiceSelections.primaryServices;
  const serviceAddonConfigurations = classifiedServiceSelections.addonConfigurations;
  let trustedServiceAddons = { items: [], total: 0 };
  let trustedStructuredSelections = { services: [], total: 0 };
  let trustedPackageComponents = null;
  let trustedManifest = null;
  let uploadedReferences = [];

  try {
    uploadedReferences = req.aiTrustedReferences ||
      (req.files?.host_reference_images || []).map(file => ({
        path: `/uploads/${file.filename}`,
        name: file.originalname
      }));
    const serviceValidationGuestCount = Number(package_id) > 0
      ? guestCount
      : submittedGuestCount;
    trustedManifest = await resolveTrustedBookingManifest({
      packageId: package_id,
      eventType: event_type,
      guestCount: serviceValidationGuestCount,
      uploadedReferences,
      structuredServices: primaryStructuredServices,
      serviceAddons: submittedServiceAddons,
      serviceAddonConfigurations,
      bookingItems: booking_items,
      eventAddons: submittedPhysicalAddons,
      selectedVariants: selected_variants,
      physicalReferenceSelections: reference_images,
      trustedCateringPax: req.trustedAiCateringPax ?? null,
      eventDate: startDate,
      eventStartTime,
      eventEndDate: endDate,
      eventEndTime,
      source: req.preserveTrustedAiGuestCount ? "ai" : "customer"
    });
    if ((trustedManifest.sale_items || []).length) {
      throw Object.assign(
        new Error("Optional Package Shop Items require combined checkout."),
        { statusCode: 400, code: "COMBINED_CHECKOUT_REQUIRED" }
      );
    }
    trustedPackageComponents = trustedManifest.packageComponents;
    trustedStructuredSelections = trustedManifest.trustedStructuredSelections;
    trustedServiceAddons = trustedManifest.trustedServiceAddons;
    booking_items = trustedManifest.trustedInventory.bookingItems;
    event_addons = trustedManifest.trustedInventory.eventAddons;
  } catch (itemValidationError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, itemValidationError);
    const statusCode = Number(itemValidationError.statusCode) || 500;
    return res.status(statusCode).json({
      message: statusCode < 500
        ? itemValidationError.message
        : "Item validation failed. Please try again."
    });
  }

  // --- Pre-flight availability check ---
  // Merge booking_items and event_addons into one list and check stock before inserting.
  const submittedItemsToCheck = [
    ...(Array.isArray(booking_items) ? booking_items : []),
    ...(Array.isArray(event_addons) ? event_addons : [])
  ].filter(it => Number(it.inventory_id) > 0);
  const allItemsToCheck = Array.from(submittedItemsToCheck.reduce((map, item) => {
    const id = Number(item.inventory_id);
    const current = map.get(id);
    if (current) current.qty += Math.max(1, Number(item.qty || 1));
    else map.set(id, { ...item, inventory_id: id, qty: Math.max(1, Number(item.qty || 1)) });
    return map;
  }, new Map()).values());

  const hasSubmittedDurationServices = trustedManifest.services.length > 0;
  if (allItemsToCheck.length && !hasSubmittedDurationServices) {
    try {
      const inventoryIds = allItemsToCheck.map(it => Number(it.inventory_id));

      await expireStaleRentalCheckoutHolds({
        inventoryIds,
        startDate,
        endDate
      });

      const availability = await loadRegularBookingAvailabilitySnapshot(
        null,
        inventoryIds,
        startDate,
        endDate
      );
      const stockMap = {};
      for (const [inventoryId, row] of availability) {
        stockMap[inventoryId] = row;
      }

      const blockedItems = [];
      for (const it of allItemsToCheck) {
        const id = Number(it.inventory_id);
        const needed = Math.max(1, Number(it.qty || 1));
        const stock = stockMap[id];
        if (!stock) {
          blockedItems.push(`"${it.item_name || id}" is not in the catalog.`);
          continue;
        }
        const effective = String(stock.item_type || "").toLowerCase() === "for_sale"
          ? Number(stock.physical_quantity || 0)
          : Number(stock.available_quantity || 0);
        if (effective < needed) {
          blockedItems.push(
            effective <= 0
              ? `"${stock.item_name}" is fully booked on the selected date(s).`
              : `Only ${effective} unit(s) of "${stock.item_name}" available; ${needed} requested.`
          );
        }
      }

      if (blockedItems.length) {
        cleanupFailedBookingUploads();
        await markCheckoutAttemptFailed(checkoutAttempt?.id, "Selected items are unavailable.");
        return res.status(409).json({
          message: "Some selected items are unavailable for the chosen date(s). " +
                   "Please review your selection before proceeding:\n• " + blockedItems.join("\n• ")
        });
      }
    } catch (availErr) {
      logServerError("check booking availability", availErr);
      cleanupFailedBookingUploads();
      await markCheckoutAttemptFailed(checkoutAttempt?.id, availErr);
      return res.status(500).json({ message: "Availability check failed. Please try again." });
    }
  }
  // --- End pre-flight check ---

  try {
    guestCount = await resolveTrustedBookingGuestCount({
      packageId: package_id,
      submittedGuestCount,
      structuredServices: trustedStructuredSelections.services,
      serviceAddons: trustedServiceAddons.items,
      preserveGeneralGuestCount: Boolean(req.preserveTrustedAiGuestCount)
    });
    const trustedEventSchedule = resolveTrustedBookingEventSchedule({
      eventDate: startDate,
      eventStartTime,
      submittedEventEndDate: endDate,
      submittedEventEndTime: eventEndTime,
      trustedStructuredServices: trustedStructuredSelections.services,
      trustedServiceAddons: trustedServiceAddons.items
    });
    endDate = trustedEventSchedule.eventEndDate;
    eventEndTime = trustedEventSchedule.eventEndTime;
    trustedReturnSchedule = deriveTrustedRentalReturnSchedule({
      eventEndDate: endDate,
      rentalReturnMethod: rental_return_method,
      trustedBookingItems: booking_items,
      trustedEventAddons: event_addons
    });
    const trustedOtherAmount = await calculateTrustedNonHostBookingAmount({ packageId: package_id, bookingItems: booking_items, eventAddons: event_addons });
    subtotal = trustedOtherAmount + trustedStructuredSelections.total + trustedServiceAddons.total;
    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      throw Object.assign(new Error("The booking total is invalid."), { statusCode: 400 });
    }
    downpayment_required = computeRequiredPayment(subtotal, normalizedPaymentOption);
  } catch (structuredServiceError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, structuredServiceError);
    const statusCode = Number(structuredServiceError.statusCode) || 500;
    return res.status(statusCode).json({
      message: statusCode < 500
        ? structuredServiceError.message
        : "Service option validation failed. Please try again."
    });
  }

  if (allItemsToCheck.length && hasSubmittedDurationServices) {
    try {
      const inventoryIds = allItemsToCheck.map(item => Number(item.inventory_id));
      await expireStaleRentalCheckoutHolds({ inventoryIds, startDate, endDate });
      const availability = await loadRegularBookingAvailabilitySnapshot(null, inventoryIds, startDate, endDate);
      const stockMap = Object.fromEntries(availability);
      const blockedItems = allItemsToCheck.flatMap(item => {
        const stock = stockMap[Number(item.inventory_id)];
        if (!stock) return [`"${item.item_name || item.inventory_id}" is not in the catalog.`];
        const effective = String(stock.item_type || "").toLowerCase() === "for_sale"
          ? Number(stock.physical_quantity || 0)
          : Number(stock.available_quantity || 0);
        const needed = Math.max(1, Number(item.qty || 1));
        if (effective >= needed) return [];
        return [effective <= 0
          ? `"${stock.item_name}" is fully booked on the selected date(s).`
          : `Only ${effective} unit(s) of "${stock.item_name}" available; ${needed} requested.`];
      });
      if (blockedItems.length) {
        cleanupFailedBookingUploads();
        await markCheckoutAttemptFailed(checkoutAttempt?.id, "Selected items are unavailable.");
        return res.status(409).json({
          message: "Some selected items are unavailable for the chosen date(s). Please review your selection before proceeding:\n• " + blockedItems.join("\n• ")
        });
      }
    } catch (availabilityError) {
      logServerError("check booking availability", availabilityError);
      cleanupFailedBookingUploads();
      await markCheckoutAttemptFailed(checkoutAttempt?.id, availabilityError);
      return res.status(500).json({ message: "Availability check failed. Please try again." });
    }
  }

  let trustedCateringSelections;
  try {
   await cateringSetup.ready;

        if (cateringSetup.error) {
        throw cateringSetup.error;
        }
    const trustedPackageCatering = trustedStructuredSelections.services.filter(service => service.package_id && normalizeServiceCategory(service.category) === "Catering");
    const effectiveSelectedDishes = req.preserveTrustedAiGuestCount ? trustedPackageCatering.map(service => ({ package_id: Number(package_id), service_id: Number(service.service_id), dishes: (service.dish_groups || []).flatMap(group => group.dishes || []) })) : selected_catering_dishes;
    const effectiveServiceOptions = req.preserveTrustedAiGuestCount ? Object.fromEntries(trustedPackageCatering.map(service => [`${Number(package_id)}:${Number(service.service_id)}`, { serving_style_id: service.serving_style_id }])) : service_options;
    trustedCateringSelections = await validateBookingCateringSelections(
      package_id,
      effectiveSelectedDishes,
      effectiveServiceOptions,
      req.trustedAiCateringPax ?? guestCount,
      req.preserveTrustedAiGuestCount ? new Set(trustedPackageCatering.map(service => Number(service.service_id))) : null
    );
    const standaloneCateringServices = [...trustedStructuredSelections.services, ...trustedServiceAddons.items]
      .filter(service => !service.package_id && normalizeServiceCategory(service.category) === "Catering");
    for (const service of standaloneCateringServices) {
      const dishGroups = Array.isArray(service.dish_groups) ? service.dish_groups : [];
      trustedCateringSelections.selected_catering_dishes.push({
        package_id: null,
        service_id: Number(service.service_id),
        service_name: service.service_name,
        dish_groups: dishGroups,
        dishes: dishGroups.flatMap(group => group.dishes || [])
      });
      trustedCateringSelections.service_options[`service:${Number(service.service_id)}`] = {
        service_id: Number(service.service_id),
        service_name: service.service_name,
        catering_pax: Number(req.trustedAiCateringPax ?? service.catering_pax ?? service.guest_count ?? 0) || null,
        serving_style_id: service.serving_style_id || null,
        serving_style_name: service.serving_style_name || ""
      };
    }
  } catch (selectionErr) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, selectionErr);
    const schemaUnavailable = selectionErr.code === "SCHEMA_NOT_READY";
    const statusCode = schemaUnavailable ? 503 : (Number(selectionErr.statusCode) || 500);
    return res.status(statusCode).json({
      message: schemaUnavailable
        ? "Package configuration is temporarily unavailable."
        : (statusCode < 500
          ? selectionErr.message
          : "Catering selection validation failed. Please try again.")
    });
  }

  try {
    const bookingResult = await withDbTransaction(async connection => {
      const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, checkoutAttempt.attempt_key);
      if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw new Error("Checkout attempt is unavailable.");
      if (lockedAttempt.booking_id) return { existing: true, bookingId: Number(lockedAttempt.booking_id), response: checkoutAttemptResponse(lockedAttempt) };
      await businessClosures.assertNewBooking({ startDate, startTime: eventStartTime, endDate }, { connection });
      const customerRows = await transactionQuery(
        connection,
        "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1",
        [customerId]
      );
      if (!customerRows.length) {
        throw Object.assign(new Error("Invalid customer account"), { statusCode: 400 });
      }
      const customer = customerRows[0];

      const bookingCode =
        await reserveBusinessCode({
          connection,
          codeType: "BK",
          padLength: 3
        });

      const submittedPackageId = Number(package_id);

      const normalizedPackageId =
        Number.isInteger(submittedPackageId) &&
        submittedPackageId > 0
          ? submittedPackageId
          : null;

      /*
      * A positive package ID must refer to a real package.
      * Standalone services use NULL, never 0.
      */
      if (normalizedPackageId !== null) {
        const packageRows = await transactionQuery(
          connection,
          `SELECT id
          FROM packages
          WHERE id = ?
          LIMIT 1`,
          [normalizedPackageId]
        );

        if (!packageRows.length) {
          throw Object.assign(
            new Error(
              "The selected package is no longer available. Please review your checkout."
            ),
            {
              statusCode: 409,
              code: "PACKAGE_NOT_AVAILABLE"
            }
          );
        }
      }

      await verifyTrustedBookingManifestInTransaction(
        connection,
        trustedManifest
      );

      const trustedStructuredServices = [...trustedStructuredSelections.services, ...trustedServiceAddons.items];
      const trustedReferenceImages = [
        ...(Array.isArray(reference_images) ? reference_images : []),
        ...trustedManifest.physical_items.flatMap(item =>
          Array.isArray(item.reference_images) ? item.reference_images : []
        ),
        ...trustedStructuredServices.flatMap(service => Array.isArray(service.reference_images) ? service.reference_images : [])
      ].filter((image, index, images) => {
        const path = String(image?.path || "").trim();
        return path && images.findIndex(candidate => String(candidate?.path || "").trim() === path) === index;
      });

      await validateBookingAvailabilityInTransaction(
        connection,
        [
          ...(Array.isArray(booking_items) ? booking_items : []),
          ...(Array.isArray(event_addons) ? event_addons : [])
        ],
        startDate,
        endDate
      );

      const serviceTeamScheduling = trustedStructuredServices.length
        ? await serviceTeamReservations?.checkRequiredTeamsInTransaction(connection, {
            candidate: {
              commitment_key: "candidate",
              event_date: startDate,
              event_start_time: `${eventStartTime}:00`,
              event_end_date: endDate,
              event_end_time: `${eventEndTime}:00`,
              ...trustedVenue
            },
            services: trustedStructuredServices,
            preparationItems: [
              ...(Array.isArray(booking_items) ? booking_items : []),
              ...(Array.isArray(event_addons) ? event_addons : [])
            ]
          })
        : { scheduler_covered: false, required_teams: [] };

      if (trustedStructuredServices.length && !serviceTeamScheduling?.scheduler_covered) {
        throw Object.assign(
          new Error("We can't check this service's schedule yet. Please try again later or contact us."),
          { statusCode: 503, code: "SERVICE_TEAM_SCHEDULER_UNAVAILABLE" }
        );
      }

      const result = await transactionQuery(
        connection,
            `INSERT INTO bookings
            (
              booking_code,
              customer_id,
              customer_name,
              event_type,
              event_date,
              event_start_time,
              event_end_date,
              event_end_time,
              venue_name,
              venue_house_unit,
              venue_street,
              venue_barangay,
              venue_barangay_code,
              venue_city,
              venue_city_code,
              venue_province,
              venue_province_code,
              venue,
              guest_count,
              rental_return_method,
              rental_return_date,
              rental_return_time,
              rental_pickup_date,
              rental_pickup_window_start,
              rental_pickup_window_end,
              booking_qr_token,
              package_id,
              package_name,
              subtotal,
              downpayment_required,
              amount_paid,
              payment_status,
              stock_deducted,
              amount,
              status,
              payment_option,
              required_payment,
              paid_amount,
              balance,
              agreed_partial_payment,
              agreed_terms,
              customer_selections,
              selected_addons,
              selected_variants,
              selected_catering_dishes,
              reference_images,
              service_options,
              alternate_contact_phone
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              bookingCode,
              customer.id,
              customer.full_name,
              event_type,
              startDate,
              `${eventStartTime}:00`,
              endDate,
              `${eventEndTime}:00`,
              trustedVenue.venue_name,
              trustedVenue.venue_house_unit,
              trustedVenue.venue_street,
              trustedVenue.venue_barangay,
              trustedVenue.venue_barangay_code,
              trustedVenue.venue_city,
              trustedVenue.venue_city_code,
              trustedVenue.venue_province,
              trustedVenue.venue_province_code,
              trustedVenue.venue,
              guestCount,
              trustedReturnSchedule.rentalReturnMethod,
              trustedReturnSchedule.rentalReturnDate,
              trustedReturnSchedule.rentalReturnTime,
              trustedReturnSchedule.rentalPickupDate,
              trustedReturnSchedule.rentalPickupWindowStart,
              trustedReturnSchedule.rentalPickupWindowEnd,
              bookingQrToken,
              normalizedPackageId,
              package_name,
              subtotal,
              downpayment_required,
              0,
              "unpaid",
              0,
              subtotal,
              "awaiting_payment",
              normalizedPaymentOption,
              downpayment_required,
              0,
              subtotal,
              agreedPartialPayment ? 1 : 0,
              agreedTerms ? 1 : 0,
              JSON.stringify({
                ...(customer_selections || {}),
                guest_count: guestCount,
                structured_services: trustedStructuredServices,
                venue_address: trustedVenue.venue
              }),
              JSON.stringify([...(Array.isArray(event_addons) ? event_addons : []), ...trustedServiceAddons.items]),
              JSON.stringify(selected_variants || {}),
              JSON.stringify(trustedCateringSelections.selected_catering_dishes || []),
              JSON.stringify(trustedReferenceImages),
              JSON.stringify(trustedCateringSelections.service_options || {}),
              alternate_contact_phone
            ]
      );

      const bookingId =
        result.insertId;

      await initializeBookingServiceFulfillmentsInTransaction(
        connection,
        {
          bookingId,
          primaryServices:
            trustedStructuredSelections.services,
          addonServices:
            trustedServiceAddons.items
        }
      );

      const expectedServiceCount = new Set(
        trustedStructuredServices
          .map(service => Number(service?.service_id || 0))
          .filter(serviceId => Number.isInteger(serviceId) && serviceId > 0)
      ).size;
      const savedServiceCount = await saveBookingServiceSelections(
        connection,
        {
          bookingId,
          services: trustedStructuredServices
        }
      );
      if (expectedServiceCount > 0 && Number(savedServiceCount) !== expectedServiceCount) {
        throw Object.assign(
          new Error("Unable to persist the complete Service manifest for this booking. Please try again."),
          { statusCode: 500, code: "BOOKING_SERVICE_MANIFEST_INCOMPLETE" }
        );
      }

      if (serviceTeamScheduling.scheduler_covered) {
        await serviceTeamReservations.reservePreparedInTransaction(connection, {
          bookingId,
          requiredTeams: serviceTeamScheduling.required_teams,
          checkoutAttemptId: lockedAttempt.id,
          checkoutGroupId: null
        });
      }

      const allItems = [
        ...(Array.isArray(booking_items) ? booking_items : []),
        ...(Array.isArray(event_addons) ? event_addons : [])
      ];
      const values = allItems
        .filter(item => Number(item.inventory_id) > 0 && Number(item.qty) > 0)
        .map(item => [bookingId, Number(item.inventory_id), Number(item.qty), String(item.item_name || "")]);

      if (values.length) {
        await transactionQuery(
          connection,
          `INSERT INTO booking_items
           (booking_id, inventory_id, qty, item_name, qty_released, qty_returned, qty_damaged, qty_lost, release_status, return_status)
           VALUES ?`,
          [values.map(row => [...row, 0, 0, 0, 0, "reserved", "pending_return"])]
        );
      }

      const stagedCustomizationDrafts = await stageCustomizationRequestDraftsInTransaction(connection, {
        customerId: customer.id,
        bookingId,
        requests: customization_requests,
        uploadedReferences,
        allowTrustedReferencePaths: Boolean(req.aiTrustedReferences)
      });

      const claimedUploadPaths = new Set([
        ...trustedReferenceImages.map(image => String(image?.path || "")),
        ...stagedCustomizationDrafts.map(draft => String(draft.referenceImage || ""))
      ].filter(Boolean));
      if (uploadedBookingPaths.some(uploadPath => !claimedUploadPaths.has(uploadPath))) {
        throw Object.assign(
          new Error("One or more uploaded reference images are not attached to a booking item."),
          { statusCode: 400 }
        );
      }

      const trustedTotals = {
        booking_subtotal: subtotal,
        booking_payment_required: downpayment_required,
        sales_subtotal: 0,
        sales_payment_required: 0,
        payment_required_now: downpayment_required,
        remaining_booking_balance: Number((subtotal - downpayment_required).toFixed(2))
      };
      const response = { success: true, booking_id: bookingId, booking_code: bookingCode, required_payment: downpayment_required, trusted_totals: trustedTotals, service_team_scheduling: serviceTeamScheduling.scheduler_covered ? serviceTeamScheduling : null };
      await updateCheckoutAttempt(lockedAttempt.id, {
        status: "prepared",
        booking_id: bookingId,
        trusted_totals_json: JSON.stringify(trustedTotals),
        response_json: JSON.stringify(response)
      }, connection);
      return { bookingId, bookingCode, values, customerName: customer.full_name, trustedTotals, serviceTeamScheduling };
    });

    if (bookingResult.existing) {
      cleanupFailedBookingUploads();
      console.info("Checkout transaction reused existing Booking", { checkout_attempt_key: checkoutAttempt.attempt_key, customer_id: customerId, existing_booking_id: Number(bookingResult.bookingId) });
      return res.json({ success: true, already_prepared: true, ...bookingResult.response });
    }

    publishBookingRealtimeEvent({
      eventName: REALTIME_EVENTS.BOOKING_CREATED,
      bookingId: bookingResult.bookingId,
      customerId
    });

    console.info("Checkout attempt inserted Booking", { checkout_attempt_key: checkoutAttempt.attempt_key, customer_id: customerId, new_booking_id: Number(bookingResult.bookingId) });

    bookingResult.values.forEach(row => {
      logInventoryMovement({
        inventory_id: row[1],
        movement_type: "reserved",
        quantity: row[2],
        reference_type: "booking",
        reference_id: bookingResult.bookingId,
        notes: `Reserved for booking ${bookingResult.bookingCode}`,
        created_by: bookingResult.customerName
      });
    });

    return res.json({
      success: true,
      booking_id: bookingResult.bookingId,
      booking_code: bookingResult.bookingCode,
      required_payment: downpayment_required,
      trusted_totals: bookingResult.trustedTotals,
      service_team_scheduling: bookingResult.serviceTeamScheduling?.scheduler_covered
        ? bookingResult.serviceTeamScheduling
        : null
    });
      } catch (bookingErr) {
        cleanupFailedBookingUploads();

        logServerError(
          "create customer booking",
          bookingErr
        );

        await markCheckoutAttemptFailed(
          checkoutAttempt?.id,
          bookingErr
        );
    const statusCode = Number(bookingErr.statusCode) || 500;
    return res.status(statusCode).json({
      ...(bookingErr.code ? { code: bookingErr.code } : {}),
      message: statusCode < 500
        ? bookingErr.message
        : "Unable to create booking. Please try again."
    });
  }
});

  return bookingCreateRoutes;
}

module.exports = {
  createBookingCreateRoutes
};
