const {
  strictDateOnly,
  validateSalesOrderPickupSchedule
} = require("../../utils/shared/date-time");
const { withBookingScheduleTransaction } = require("../../services/booking/business-closures");
const express = require("express");

const {
  verifyTrustedBookingManifestInTransaction
} = require("../../services/booking/trusted-booking-manifest-consistency");

const {
  createCustomPackageBookingIdentity
} = require("../../services/booking/customer-booking-display");

const {
  updateBookingEventDateReservationStatusInTransaction,
  releaseBookingEventDatesInTransaction
} = require(
  "../../services/booking/event-date-reservations"
);
const {
  markServiceTeamReservationsAwaitingPaymentInTransaction,
  releaseServiceTeamReservationsInTransaction
} = require("../../services/booking/service-team-reservations");

const {
  classifyPayMongoCreationFailure,
  expirePayMongoCheckoutSession
} = require("../../services/checkout/paymongo-checkout");

const {
  PROVIDER_AMBIGUOUS_STATUS,
  preparePayMongoCreationAttempt,
  markPayMongoCreationAmbiguous,
  recoverAmbiguousPayMongoCheckoutAttempt,
  manualReviewError
} = require("../../services/checkout/paymongo-creation-recovery");

const {
  EXPIRED_RENTAL_CHECKOUT_MESSAGE,
  expireStaleRentalCheckoutHolds,
  consumeExpiredRentalCheckoutNotice
} = require(
  "../../services/booking/rental-checkout-holds"
);

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

const {
  validateStructuredVenue
} = require("../../services/location/structured-venue");

const {
  deriveTrustedRentalReturnSchedule
} = require(
  "../../services/booking/booking-return-policy"
);

const {
  stageCustomizationRequestDraftsInTransaction
} = require("../../services/custom-requests/customization-request-activation");

const {
  resolveTrustedBookingEventSchedule
} = require(
  "../../services/booking/booking-event-schedule"
);

function createCombinedCheckoutPrepareRoutes({
  requireCustomer,
  handleBookingUpload,
  bookingRequestUploadPaths,
  safeDeleteUploadFile,

  checkoutGroupStorageReady,
  bookingSelectionColumnsReady,
  checkoutAttemptStorageReady,

  getCheckoutGroupStorageError,
  getBookingSelectionColumnsError,

  parseBookingJsonValue,
  isAiCheckoutDraftRequest,
  deriveTrustedAiCheckoutPayload,

  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  claimCheckoutAttempt,
  checkoutAttemptResponse,

  validateSubmittedBookingSelectionIdentity,

  normalizeDateOnly,
  normalizeTimeOnly,
  validateEventStartDateTime,

  resolveTrustedBookingGuestCount,
  buildTrustedBookingInventoryItems,
  validateStructuredServiceSelections,
  validateTrustedServiceAddons,
  resolveTrustedBookingManifest,
  calculateTrustedNonHostBookingAmount,

  validateTrustedSalesItems,

  normalizeBookingPaymentPlan,
  calculateTrustedCheckoutPayment,

  dbQuery,
  transactionQuery,
  withDbTransaction,

  readCheckoutAttemptForUpdate,
  revalidatePreparedBookingCheckout,

  checkoutReviewRequired,
  checkoutTotalChanged,

  validateBookingAvailabilityInTransaction,

  createCheckoutCode,
  createBookingInTransaction,
  createSalesOrderInTransaction,

  updateCheckoutAttempt,
  markCheckoutAttemptFailed,

  createPayMongoCheckoutSession,

  checkoutAttemptHttpError,
  logServerError
}) {
  const router = express.Router();
  const withScheduleTransaction = work => withBookingScheduleTransaction(work, withDbTransaction);

  router.post(
    "/api/combined-checkout/prepare",
    requireCustomer,
    handleBookingUpload,
    async (req, res) => {
    
  const uploadedBookingPaths = bookingRequestUploadPaths(req);
  const cleanupFailedCombinedUploads = () => uploadedBookingPaths.forEach(safeDeleteUploadFile);
  let preparedCheckout = null;
  let checkoutAttempt = null;
  let paymongoCreated = null;
  let paymongoRequestStarted = false;
  try {
    await Promise.all([checkoutGroupStorageReady, bookingSelectionColumnsReady, checkoutAttemptStorageReady]);
    const checkoutGroupStorageError =
    getCheckoutGroupStorageError();

    if (checkoutGroupStorageError) {
    throw checkoutGroupStorageError;
    }
    const bookingSelectionColumnsError =
    getBookingSelectionColumnsError();

    if (bookingSelectionColumnsError) {
    throw bookingSelectionColumnsError;
    }

    const submittedPayload = req.body?.payload ? parseBookingJsonValue(req.body.payload, {}) : req.body;
    const customerId = Number(req.authUser.id);
    let booking = submittedPayload?.booking && typeof submittedPayload.booking === "object" ? submittedPayload.booking : {};
    let sale = submittedPayload?.sale_order && typeof submittedPayload.sale_order === "object" ? submittedPayload.sale_order : {};
    const submittedPayment = submittedPayload?.payment && typeof submittedPayload.payment === "object" ? submittedPayload.payment : {};
    const agreed = value => value === true || value === 1 || value === "1";
    if (!customerId) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });
    const aiCheckout = isAiCheckoutDraftRequest(submittedPayload) ? await deriveTrustedAiCheckoutPayload(req, submittedPayload) : null;
    const customerBookingIdentity = aiCheckout
      ? createCustomPackageBookingIdentity({
          packageId: aiCheckout.packageId,
          packageName: aiCheckout.packageName,
          trustedCheckout: aiCheckout
        })
      : null;
    if (aiCheckout) {
      const trustedReferences = [];
      const cleanServices = aiCheckout.structuredServices.map(({ _package_service, _reference_path, ...service }) => { if (_reference_path) { service.reference_image_index = trustedReferences.length; trustedReferences.push({ path: _reference_path, name: "AI configuration reference" }); } return service; });
      req.aiTrustedReferences = trustedReferences;
      const primaryIds = aiCheckout.packageId ? aiCheckout.structuredServices.filter(item => item._package_service).map(item => item.service_id) : cleanServices.map(item => item.service_id);
      const standaloneServiceAddons = aiCheckout.packageId ? aiCheckout.structuredServices.filter(item => !item._package_service).map(item => ({ service_id: item.service_id, inventory_id: item.service_id, item_type: "event_service", qty: 1 })) : [];
      booking = { ...booking, package_id: aiCheckout.packageId, package_name: aiCheckout.packageName, event_type: aiCheckout.eventType, event_date: aiCheckout.eventDate, event_end_date: aiCheckout.eventEndDate, event_start_time: aiCheckout.eventStartTime, event_end_time: aiCheckout.eventEndTime, guest_count: aiCheckout.guestCount, booking_items: aiCheckout.bookingItems, event_addons: standaloneServiceAddons, structured_services: cleanServices, primary_service_ids: primaryIds, customization_requests: aiCheckout.customizationRequests.filter(request => request.transaction_kind === "booking") };
      req.trustedAiCateringPax = aiCheckout.cateringPax;
      req.preserveTrustedAiGuestCount = true;
      sale = { ...sale, order_items: aiCheckout.salesItems, customization_requests: aiCheckout.customizationRequests.filter(request => request.transaction_kind === "sale") };
    }
    if (Object.keys(booking).length) {
      const trustedVenue = validateStructuredVenue(booking);
      booking = {
        ...booking,
        ...trustedVenue,
        venue_address: trustedVenue.venue
      };
      if (submittedPayload.booking && typeof submittedPayload.booking === "object") {
        submittedPayload.booking = booking;
      }
    }
    if (!agreed(submittedPayment.agreed_payment) || !agreed(submittedPayment.agreed_terms)) {
      throw Object.assign(new Error("You must accept the payment agreement and terms."), { statusCode: 400 });
    }
    const checkoutMode = ["booking", "sale", "combined"].includes(String(submittedPayload?.checkout_mode || "").toLowerCase())
      ? String(submittedPayload.checkout_mode).toLowerCase()
      : "combined";
    const attemptKey = normalizeCheckoutAttemptKey(submittedPayload?.checkout_attempt_key);
    const requestHash = buildCheckoutRequestHash({ customerId, checkoutMode, payload: submittedPayload });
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
    const claim = await claimCheckoutAttempt({ customerId, attemptKey, checkoutMode, requestHash, acknowledged: true });
    checkoutAttempt = claim.attempt;
    if (!claim.isNew && String(checkoutAttempt.status) === PROVIDER_AMBIGUOUS_STATUS) {
      const recovery = await recoverAmbiguousPayMongoCheckoutAttempt(checkoutAttempt.id);
      cleanupFailedCombinedUploads();
      if (recovery.outcome === "recovered") {
        return res.json({ already_prepared: true, ...recovery.response });
      }
      if (recovery.outcome === "manual_review") throw manualReviewError();
      throw Object.assign(
        new Error("PayMongo is still reconciling this checkout. Capacity remains protected; please try again shortly."),
        { statusCode: 503, code: "PAYMONGO_PROVIDER_AMBIGUOUS" }
      );
    }
    if (!claim.isNew && ["awaiting_payment", "paid"].includes(String(checkoutAttempt.status))) {
      cleanupFailedCombinedUploads();
      console.info("Combined checkout reused prepared records", { checkout_attempt_key: checkoutAttempt.attempt_key, customer_id: customerId, existing_booking_id: Number(checkoutAttempt.booking_id || 0) || null, existing_sales_order_id: Number(checkoutAttempt.sales_order_id || 0) || null });
      return res.json({ already_prepared: true, already_paid: String(checkoutAttempt.status) === "paid", ...checkoutAttemptResponse(checkoutAttempt) });
    }

    const submittedBookingItems = Array.isArray(booking.booking_items) ? booking.booking_items : [];
    const submittedAddons = Array.isArray(booking.event_addons) ? booking.event_addons : [];
    const submittedStructuredServices = Array.isArray(booking.structured_services) ? booking.structured_services : [];
    const submittedSalesItems = Array.isArray(sale.order_items) ? sale.order_items : [];
    let trustedSalesInput = [...submittedSalesItems];
    if (!aiCheckout && submittedBookingItems.some(item => Number(item?.package_id || 0) > 0)) {
      throw Object.assign(new Error("Packages must be booked through the package booking checkout."), { statusCode: 400 });
    }

    const physicalAddons = submittedAddons.filter(item => String(item?.item_type || "").toLowerCase() !== "event_service");
    const serviceAddons = submittedAddons.filter(item => String(item?.item_type || "").toLowerCase() === "event_service");
    const submittedInventoryLines = [...submittedBookingItems, ...physicalAddons];
    if (submittedInventoryLines.some(item => !Number.isInteger(Number(item?.inventory_id || 0)) || Number(item.inventory_id) <= 0 || !Number.isInteger(Number(item?.qty || 0)) || Number(item.qty) <= 0)) {
      throw Object.assign(new Error("One or more booking item quantities are invalid."), { statusCode: 400 });
    }
    const classifiedServiceSelections = validateSubmittedBookingSelectionIdentity({
      structuredServices: submittedStructuredServices,
      serviceAddons,
      physicalAddons,
      primaryServiceIds: booking.primary_service_ids
    });
    const primaryStructuredServices = classifiedServiceSelections.primaryServices;
    const serviceAddonConfigurations = classifiedServiceSelections.addonConfigurations;
    const hasSubmittedBookingItems = Boolean(aiCheckout) || Number(booking.package_id || 0) > 0 || submittedBookingItems.length > 0 || physicalAddons.length > 0 || serviceAddons.length > 0 || submittedStructuredServices.length > 0;
    let hasSubmittedSalesItems = trustedSalesInput.length > 0;
    if (!hasSubmittedBookingItems && !hasSubmittedSalesItems) {
      throw Object.assign(new Error("Your checkout has no eligible items."), { statusCode: 400 });
    }

    let startDate = "";
    let endDate = "";
    let eventStartTime = "";
    let eventEndTime = "";
    let trustedReturnSchedule = null;
    let trustedInventory = { bookingItems: [], eventAddons: [] };
    let trustedStructuredSelections = { services: [], total: 0 };
    let trustedServiceAddons = { items: [], total: 0 };
    let bookingSubtotal = 0;
    let trustedManifest = null;
    let uploadedReferences = (req.files?.host_reference_images || []).map(file => ({
      path: `/uploads/${file.filename}`,
      name: file.originalname
    }));
    if (hasSubmittedBookingItems) {
      booking.alternate_contact_phone = normalizeOptionalPhone(booking.alternate_contact_phone);
      startDate = strictDateOnly(booking.event_date);
      endDate = strictDateOnly(booking.event_end_date) || startDate;
      eventStartTime = normalizeTimeOnly(booking.event_start_time);
      eventEndTime = normalizeTimeOnly(booking.event_end_time);
      if ((booking.event_end_date && !strictDateOnly(booking.event_end_date)) || !startDate || !eventStartTime || !String(booking.event_type || "").trim() || !String(booking.venue || "").trim()) {
        throw Object.assign(new Error("Complete the required event details."), { statusCode: 400 });
      }
      // A persisted checkout is checked against its stored booking under the
      // scheduling lock below. That revalidator preserves confirmed commitments.
      const eventStartError = checkoutAttempt.checkout_group_id
        ? ""
        : validateEventStartDateTime(startDate, eventStartTime);
      if (eventStartError) throw Object.assign(new Error(eventStartError), { statusCode: 400 });
      const submittedCateringGuestCount = String(booking.guest_count ?? "").trim();
      booking.guest_count = await resolveTrustedBookingGuestCount({
        packageId: Number(booking.package_id || 0) || null,
        submittedGuestCount: submittedCateringGuestCount,
        preserveGeneralGuestCount: Boolean(req.preserveTrustedAiGuestCount)
      });
      uploadedReferences = req.aiTrustedReferences || uploadedReferences;
      trustedManifest = await resolveTrustedBookingManifest({
        packageId: Number(booking.package_id || 0) || null,
        eventType: String(booking.event_type || "").trim(),
        guestCount: submittedCateringGuestCount,
        uploadedReferences,
        structuredServices: primaryStructuredServices,
        serviceAddons,
        serviceAddonConfigurations,
        bookingItems: submittedBookingItems,
        eventAddons: physicalAddons,
        selectedVariants: booking.selected_variants || {},
        physicalReferenceSelections: booking.reference_images || [],
        trustedCateringPax: req.trustedAiCateringPax ?? null,
        eventDate: startDate,
        eventStartTime,
        eventEndDate: endDate,
        eventEndTime,
        source: aiCheckout ? "ai" : "customer"
      });
      trustedInventory = trustedManifest.trustedInventory;
      trustedStructuredSelections = trustedManifest.trustedStructuredSelections;
      trustedServiceAddons = trustedManifest.trustedServiceAddons;
      const optionalPackageSaleItems = (trustedManifest.sale_items || []).map(item => ({
        inventory_id: Number(item.inventory_id),
        variant_id: Number(item.variant_id || 0) || null,
        qty: Number(item.qty)
      }));
      if (optionalPackageSaleItems.length) {
        trustedSalesInput = [...trustedSalesInput, ...optionalPackageSaleItems];
        hasSubmittedSalesItems = true;
      }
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
        rentalReturnMethod: booking.rental_return_method,
        trustedBookingItems: trustedInventory.bookingItems,
        trustedEventAddons: trustedInventory.eventAddons
      });
      booking.rental_return_method = trustedReturnSchedule.rentalReturnMethod;
      booking.guest_count = await resolveTrustedBookingGuestCount({
        packageId: Number(booking.package_id || 0) || null,
        submittedGuestCount: submittedCateringGuestCount,
        structuredServices: trustedStructuredSelections.services,
        serviceAddons: trustedServiceAddons.items,
        preserveGeneralGuestCount: Boolean(req.preserveTrustedAiGuestCount)
      });
      const inventorySubtotal = await calculateTrustedNonHostBookingAmount({
        packageId: Number(booking.package_id || 0) || null,
        bookingItems: trustedInventory.bookingItems,
        eventAddons: trustedInventory.eventAddons
      });
      bookingSubtotal = Number((inventorySubtotal + trustedStructuredSelections.total + trustedServiceAddons.total).toFixed(2));
      if (bookingSubtotal <= 0 && !(aiCheckout && hasSubmittedSalesItems)) {
        throw Object.assign(new Error("The booking total is invalid."), { statusCode: 400 });
      }
    }

    let trustedSales = { items: [], subtotal: 0 };
    if (hasSubmittedSalesItems) {
      const fulfillmentMethod = String(sale.fulfillment_method || "").toLowerCase();
      const fulfillmentDate = normalizeDateOnly(sale.fulfillment_date);
      const fulfillmentTime = normalizeTimeOnly(sale.fulfillment_time);
      if (!["pickup", "delivery"].includes(fulfillmentMethod) || !fulfillmentDate || !fulfillmentTime) {
        throw Object.assign(new Error("Complete the required Shop fulfillment details."), { statusCode: 400 });
      }
      sale.fulfillment_method = fulfillmentMethod;
      sale.fulfillment_date = fulfillmentDate;
      sale.fulfillment_time = fulfillmentTime;
      const isStandaloneShopCheckout = !hasSubmittedBookingItems && !aiCheckout && hasSubmittedSalesItems;
      if (isStandaloneShopCheckout && fulfillmentMethod === "pickup" && !checkoutAttempt.checkout_group_id) {
        const pickupError = validateSalesOrderPickupSchedule(fulfillmentDate, fulfillmentTime, fulfillmentMethod);
        if (pickupError) {
          throw Object.assign(new Error(pickupError), { statusCode: 400 });
        }
      }
      sale.contact_phone = normalizeOptionalPhone(sale.contact_phone);
      if (!sale.contact_phone) {
        throw Object.assign(new Error("Enter a valid Shop contact phone number."), { statusCode: 400 });
      }
      sale.delivery_address = fulfillmentMethod === "delivery" ? String(sale.delivery_address || "").trim() : "";
      if (fulfillmentMethod === "delivery" && !sale.delivery_address) {
        throw Object.assign(new Error("Enter the delivery address."), { statusCode: 400 });
      }
      trustedSales = await validateTrustedSalesItems(trustedSalesInput);
      if (trustedSales.subtotal <= 0) throw Object.assign(new Error("The Shop Items total is invalid."), { statusCode: 400 });
    }

    const paymentOption = hasSubmittedBookingItems
      ? normalizeBookingPaymentPlan(submittedPayment.option)
      : "full";
    let trustedPayment = calculateTrustedCheckoutPayment({
      bookingSubtotal,
      salesSubtotal: trustedSales.subtotal,
      paymentOption
    });
    if (hasSubmittedBookingItems) {
      await expireStaleRentalCheckoutHolds({
        inventoryIds: [
          ...trustedInventory.bookingItems,
          ...trustedInventory.eventAddons
        ].map(item => Number(item.inventory_id || 0)),
        startDate,
        endDate
      });
    }
    const customerRows = await dbQuery("SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1", [customerId]);
    if (!customerRows.length) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });

    const reusedPreparedCheckout = Number(checkoutAttempt.checkout_group_id || 0) > 0;
    if (reusedPreparedCheckout) {
      const revalidated = await withScheduleTransaction(async connection => {
        const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
        if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw checkoutReviewRequired("The prepared checkout is no longer available. Please review your checkout.");
        const groups = await transactionQuery(
          connection,
          `SELECT * FROM checkout_groups WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE`,
          [Number(checkoutAttempt.checkout_group_id), customerId]
        );
        if (!groups.length) throw checkoutReviewRequired("The prepared checkout records are no longer available. Please review your checkout.");
        const group = groups[0];
        let bookingValidation = null;
        let salesValidation = { items: [], subtotal: 0 };
        let bookingCode = null;
        let orderCode = null;
        if (Number(group.booking_id || 0) > 0) {
         bookingValidation =
        await revalidatePreparedBookingCheckout(
          connection,
          {
            bookingId:
              Number(
                group.booking_id
              ),

            customerId,

            checkoutAttemptId:
              lockedAttempt.id,

            checkoutGroupId:
              group.id
          }
        );
          bookingCode = bookingValidation.booking.booking_code;
        }
        if (Number(group.sales_order_id || 0) > 0) {
          const orders = await transactionQuery(
            connection,
            "SELECT id, order_code, total_amount, amount_paid, payment_status, status FROM sales_orders WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE",
            [Number(group.sales_order_id), customerId]
          );
          if (!orders.length || Number(orders[0].amount_paid || 0) > 0 || !["unpaid", "awaiting_payment"].includes(String(orders[0].payment_status || "unpaid").toLowerCase())) throw checkoutReviewRequired("The prepared Shop order is no longer available. Please review your checkout.");
          const orderItems = await transactionQuery(connection, "SELECT inventory_id, variant_id, qty FROM sales_order_items WHERE order_id = ?", [orders[0].id]);
          try {
            salesValidation = await validateTrustedSalesItems(orderItems, connection, true);
          } catch {
            throw checkoutReviewRequired("Some Shop Items are no longer available. Please review your checkout.");
          }
          if (Math.abs(Number(salesValidation.subtotal) - Number(orders[0].total_amount || 0)) > 0.001) throw checkoutTotalChanged("Shop Item pricing changed. Please review your checkout before paying.");
          orderCode = orders[0].order_code;
        }
        const revalidatedBookingSubtotal = Number(bookingValidation?.trustedTotals.booking_subtotal || 0);
        const recalculatedPayment = calculateTrustedCheckoutPayment({
          bookingSubtotal: revalidatedBookingSubtotal,
          salesSubtotal: Number(salesValidation.subtotal || 0),
          paymentOption: group.payment_option
        });
        const comparisons = [
          [revalidatedBookingSubtotal, group.booking_subtotal],
          [salesValidation.subtotal, group.sales_subtotal],
          [recalculatedPayment.bookingPaymentRequired, group.booking_payment_required],
          [recalculatedPayment.salesPaymentRequired, group.sales_payment_required],
          [recalculatedPayment.paymentRequiredNow, group.payment_required_now],
          [recalculatedPayment.remainingBookingBalance, group.remaining_booking_balance]
        ];
        if (comparisons.some(([current, stored]) => Math.abs(Number(current || 0) - Number(stored || 0)) > 0.001)) throw checkoutTotalChanged("Checkout pricing changed. Please review your checkout before paying.");
        return { group, bookingValidation, salesValidation, recalculatedPayment, bookingCode, orderCode };
      });
      bookingSubtotal = Number(revalidated.bookingValidation?.trustedTotals.booking_subtotal || 0);
      trustedSales = revalidated.salesValidation;
      trustedPayment = revalidated.recalculatedPayment;
      preparedCheckout = {
        checkoutGroupId: Number(revalidated.group.id),
        checkoutCode: revalidated.group.checkout_code,
        bookingRecord: revalidated.group.booking_id ? { bookingId: Number(revalidated.group.booking_id), bookingCode: revalidated.bookingCode } : null,
        salesRecord: revalidated.group.sales_order_id ? { orderId: Number(revalidated.group.sales_order_id), orderCode: revalidated.orderCode } : null
      };
      cleanupFailedCombinedUploads();
    } else preparedCheckout = await withScheduleTransaction(async connection => {
      const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
      if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw new Error("Checkout attempt is unavailable.");
      if (lockedAttempt.checkout_group_id) throw Object.assign(new Error("Checkout records were already prepared."), { statusCode: 409, code: "CHECKOUT_PROCESSING" });
      const lockedCustomers = await transactionQuery(
        connection,
        "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1 FOR UPDATE",
        [customerId]
      );
      if (!lockedCustomers.length) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });
      const customer = lockedCustomers[0];
      if (hasSubmittedBookingItems) {
        await verifyTrustedBookingManifestInTransaction(
          connection,
          trustedManifest,
          undefined,
          {
            additionalInventoryIds: trustedSalesInput.map(item => Number(item.inventory_id || 0)),
            additionalVariantIds: trustedSalesInput.map(item => Number(item.variant_id || 0))
          }
        );
      }
      if (hasSubmittedSalesItems) {
        const lockedSales = await validateTrustedSalesItems(trustedSalesInput, connection, true);
        if (Math.abs(Number(lockedSales.subtotal) - Number(trustedSales.subtotal)) > 0.001) {
          throw Object.assign(new Error("Shop Item pricing changed. Please review your checkout."), { statusCode: 409 });
        }
        trustedSales = lockedSales;
      }
      if (hasSubmittedBookingItems) {
        await validateBookingAvailabilityInTransaction(
          connection,
          [...trustedInventory.bookingItems, ...trustedInventory.eventAddons],
          startDate,
          endDate
        );
      }
      const checkoutCode = createCheckoutCode("CG");
      const groupResult = await transactionQuery(
        connection,
        `INSERT INTO checkout_groups
         (checkout_code, customer_id, booking_subtotal, sales_subtotal, booking_payment_required,
          sales_payment_required, payment_required_now, remaining_booking_balance, payment_option,
          payment_status, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', 'pending')`,
        [checkoutCode, customer.id, bookingSubtotal, trustedSales.subtotal, trustedPayment.bookingPaymentRequired,
          trustedPayment.salesPaymentRequired, trustedPayment.paymentRequiredNow,
          trustedPayment.remainingBookingBalance, paymentOption]
      );
      const checkoutGroupId = groupResult.insertId;
      let bookingRecord = null;
      let salesRecord = null;
      if (hasSubmittedBookingItems) {
        bookingRecord = await createBookingInTransaction(connection, {
          customer,
          booking: {
            ...booking,
            event_date: startDate,
            event_end_date: endDate,
            event_start_time: eventStartTime,
            event_end_time: eventEndTime,
            payment_option: paymentOption
          },
          trustedBookingItems: trustedInventory.bookingItems,
          trustedEventAddons: trustedInventory.eventAddons,
          trustedServiceAddons: trustedServiceAddons.items,
          trustedStructuredSelections,
          bookingSubtotal,
          payment: trustedPayment,
          checkoutGroupId,
          checkoutAttemptId:
            lockedAttempt.id,

          customerBookingIdentity
        });
      }
      if (hasSubmittedSalesItems) {
        salesRecord = await createSalesOrderInTransaction(connection, { customer, sale, trustedSales, checkoutGroupId });
      }
      const stagedCustomizationDrafts = [];
      if (bookingRecord) {
        stagedCustomizationDrafts.push(...await stageCustomizationRequestDraftsInTransaction(connection, {
          customerId: customer.id,
          bookingId: bookingRecord.bookingId,
          requests: booking.customization_requests || [],
          uploadedReferences,
          allowTrustedReferencePaths: Boolean(req.aiTrustedReferences)
        }));
      }
      if (salesRecord) {
        stagedCustomizationDrafts.push(...await stageCustomizationRequestDraftsInTransaction(connection, {
          customerId: customer.id,
          salesOrderId: salesRecord.orderId,
          requests: sale.customization_requests || [],
          uploadedReferences,
          allowTrustedReferencePaths: Boolean(req.aiTrustedReferences)
        }));
      }
      const trustedManifestReferences = trustedManifest
        ? [
            ...(trustedManifest.physical_items || []).flatMap(item => item.reference_images || []),
            ...(trustedStructuredSelections.services || []).flatMap(item => item.reference_images || []),
            ...(trustedServiceAddons.items || []).flatMap(item => item.reference_images || [])
          ]
        : [];
      const claimedUploadPaths = new Set([
        ...trustedManifestReferences.map(image => String(image?.path || "")),
        ...stagedCustomizationDrafts.map(draft => String(draft.referenceImage || ""))
      ].filter(Boolean));
      if (uploadedBookingPaths.some(uploadPath => !claimedUploadPaths.has(uploadPath))) {
        throw Object.assign(
          new Error("One or more uploaded reference images are not attached to a checkout item."),
          { statusCode: 400 }
        );
      }
      await transactionQuery(
        connection,
        "UPDATE checkout_groups SET booking_id = ?, sales_order_id = ? WHERE id = ?",
        [bookingRecord?.bookingId || null, salesRecord?.orderId || null, checkoutGroupId]
      );
      const preparedResponse = {
        checkout_group_id: checkoutGroupId,
        checkout_code: checkoutCode,
        booking_id: bookingRecord?.bookingId || null,
        booking_code: bookingRecord?.bookingCode || null,
        sales_order_id: salesRecord?.orderId || null,
        order_code: salesRecord?.orderCode || null
      };
      await updateCheckoutAttempt(lockedAttempt.id, {
        status: "prepared",
        booking_id: bookingRecord?.bookingId || null,
        sales_order_id: salesRecord?.orderId || null,
        checkout_group_id: checkoutGroupId,
        trusted_totals_json: JSON.stringify({
          booking_subtotal: bookingSubtotal,
          sales_subtotal: trustedSales.subtotal,
          booking_payment_required: trustedPayment.bookingPaymentRequired,
          sales_payment_required: trustedPayment.salesPaymentRequired,
          payment_required_now: trustedPayment.paymentRequiredNow,
          remaining_booking_balance: trustedPayment.remainingBookingBalance
        }),
        response_json: JSON.stringify(preparedResponse)
      }, connection);
      return { checkoutGroupId, checkoutCode, bookingRecord, salesRecord };
    });

    console.info(reusedPreparedCheckout ? "Combined checkout reused prepared records" : "Combined checkout inserted prepared records", {
      checkout_attempt_key: checkoutAttempt.attempt_key,
      customer_id: customerId,
      [reusedPreparedCheckout ? "existing_booking_id" : "new_booking_id"]: Number(preparedCheckout.bookingRecord?.bookingId || 0) || null,
      [reusedPreparedCheckout ? "existing_sales_order_id" : "new_sales_order_id"]: Number(preparedCheckout.salesRecord?.orderId || 0) || null
    });

    try {
      const lineItems = [];
      if (customerBookingIdentity) {
        lineItems.push({
          currency: "PHP",
          amount: Math.round(trustedPayment.paymentRequiredNow * 100),
          name: "Custom Package Payment",
          quantity: 1
        });
      } else if (trustedPayment.bookingPaymentRequired > 0) {
        lineItems.push({ currency: "PHP", amount: Math.round(trustedPayment.bookingPaymentRequired * 100), name: "Event Booking Payment", quantity: 1 });
      }
      if (!customerBookingIdentity && trustedPayment.salesPaymentRequired > 0) {
        lineItems.push({ currency: "PHP", amount: Math.round(trustedPayment.salesPaymentRequired * 100), name: "Shop Items Payment", quantity: 1 });
      }

      const providerResponseTemplate = {
        checkout_group_id: preparedCheckout.checkoutGroupId,
        checkout_code: preparedCheckout.checkoutCode,
        booking_id: preparedCheckout.bookingRecord?.bookingId || null,
        booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
        sales_order_id: preparedCheckout.salesRecord?.orderId || null,
        order_code: preparedCheckout.salesRecord?.orderCode || null,
        trusted_totals: {
          booking_subtotal: bookingSubtotal,
          sales_subtotal: trustedSales.subtotal,
          booking_payment_required: trustedPayment.bookingPaymentRequired,
          sales_payment_required: trustedPayment.salesPaymentRequired,
          payment_required_now: trustedPayment.paymentRequiredNow,
          remaining_booking_balance: trustedPayment.remainingBookingBalance
        }
      };
      const providerCreation = await preparePayMongoCreationAttempt({
        attempt: checkoutAttempt,
        purpose: "combined_checkout_initial",
        request: {
          lineItems,
          description: `Yus Party Shop checkout ${preparedCheckout.checkoutCode}`,
          successUrl: `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&checkout_group_id=${preparedCheckout.checkoutGroupId}`,
          cancelUrl: `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&checkout_group_id=${preparedCheckout.checkoutGroupId}`,
          metadata: {
            payment_for: "combined_checkout",
            checkout_group_id: String(preparedCheckout.checkoutGroupId),
            checkout_code: preparedCheckout.checkoutCode,
            booking_id: String(preparedCheckout.bookingRecord?.bookingId || ""),
            sales_order_id: String(preparedCheckout.salesRecord?.orderId || ""),
            booking_payment_required: trustedPayment.bookingPaymentRequired.toFixed(2),
            sales_payment_required: trustedPayment.salesPaymentRequired.toFixed(2),
            checkout_attempt_key: checkoutAttempt.attempt_key
          }
        },
        target: {
          kind: "combined_checkout",
          checkout_group_id: preparedCheckout.checkoutGroupId,
          booking_id: preparedCheckout.bookingRecord?.bookingId || null,
          sales_order_id: preparedCheckout.salesRecord?.orderId || null
        },
        responseTemplate: providerResponseTemplate,
        updateAttempt: updateCheckoutAttempt
      });
      paymongoRequestStarted = true;
      paymongoCreated = await createPayMongoCheckoutSession({
        ...providerCreation.request,
        idempotencyKey: providerCreation.idempotencyKey
      });
      await withDbTransaction(async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
        const groups = await transactionQuery(connection, "SELECT id, payment_status FROM checkout_groups WHERE id = ? FOR UPDATE", [preparedCheckout.checkoutGroupId]);
        if (!groups.length || !["awaiting_payment", "failed"].includes(String(groups[0].payment_status))) throw new Error("Checkout group is no longer available.");
        await transactionQuery(connection, "UPDATE checkout_groups SET paymongo_checkout_id = ?, payment_status = 'awaiting_payment', status = 'pending' WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.checkoutGroupId]);
        if (preparedCheckout.bookingRecord) {
          await transactionQuery(
            connection,
            `UPDATE bookings
            SET paymongo_checkout_id = ?
            WHERE id = ?`,
            [
              paymongoCreated.checkoutId,
              preparedCheckout.bookingRecord.bookingId
            ]
          );

          await updateBookingEventDateReservationStatusInTransaction(
            connection,
            {
              bookingId:
                preparedCheckout.bookingRecord.bookingId,

              reservationStatus:
                "awaiting_payment",

              holdExpiresAt: null
            }
          );
          await markServiceTeamReservationsAwaitingPaymentInTransaction(connection, {
            bookingId: preparedCheckout.bookingRecord.bookingId,
            checkoutAttemptId: checkoutAttempt.id,
            checkoutGroupId: preparedCheckout.checkoutGroupId
          });
        }
        if (preparedCheckout.salesRecord) await transactionQuery(connection, "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.salesRecord.orderId]);
        const finalResponse = {
          checkout_group_id: preparedCheckout.checkoutGroupId, checkout_code: preparedCheckout.checkoutCode,
          booking_id: preparedCheckout.bookingRecord?.bookingId || null, booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
          service_team_scheduling: preparedCheckout.bookingRecord?.serviceTeamScheduling?.scheduler_covered ? preparedCheckout.bookingRecord.serviceTeamScheduling : null,
          sales_order_id: preparedCheckout.salesRecord?.orderId || null, order_code: preparedCheckout.salesRecord?.orderCode || null,
          checkout_url: paymongoCreated.checkoutUrl,
          trusted_totals: { booking_subtotal: bookingSubtotal, sales_subtotal: trustedSales.subtotal, booking_payment_required: trustedPayment.bookingPaymentRequired, sales_payment_required: trustedPayment.salesPaymentRequired, payment_required_now: trustedPayment.paymentRequiredNow, remaining_booking_balance: trustedPayment.remainingBookingBalance }
        };
        await updateCheckoutAttempt(checkoutAttempt.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, trusted_totals_json: JSON.stringify(finalResponse.trusted_totals), response_json: JSON.stringify(finalResponse) }, connection);
      });
      return res.json({
        checkout_group_id: preparedCheckout.checkoutGroupId,
        checkout_code: preparedCheckout.checkoutCode,
        booking_id: preparedCheckout.bookingRecord?.bookingId || null,
        booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
        service_team_scheduling: preparedCheckout.bookingRecord?.serviceTeamScheduling?.scheduler_covered ? preparedCheckout.bookingRecord.serviceTeamScheduling : null,
        sales_order_id: preparedCheckout.salesRecord?.orderId || null,
        order_code: preparedCheckout.salesRecord?.orderCode || null,
        checkout_url: paymongoCreated.checkoutUrl,
        trusted_totals: {
          booking_subtotal: bookingSubtotal,
          sales_subtotal: trustedSales.subtotal,
          booking_payment_required: trustedPayment.bookingPaymentRequired,
          sales_payment_required: trustedPayment.salesPaymentRequired,
          payment_required_now: trustedPayment.paymentRequiredNow,
          remaining_booking_balance: trustedPayment.remainingBookingBalance
        }
      });
      } catch (paymentError) {
        if (!paymongoCreated) {
          const creationFailure = classifyPayMongoCreationFailure(paymentError, {
            requestStarted: paymongoRequestStarted,
            sessionCreated: false
          });

          const requiresProviderManualReview =
            paymentError?.code === "PAYMONGO_PROVIDER_MANUAL_REVIEW";

          const canSafelyReleasePreparedDate =
            creationFailure === "definitive" &&
            !requiresProviderManualReview;

          if (
            canSafelyReleasePreparedDate &&
            preparedCheckout
              ?.bookingRecord
              ?.bookingId
          ) {
            await withDbTransaction(
              async (connection) => {
                await releaseBookingEventDatesInTransaction(
                  connection,
                  {
                    bookingId:
                      preparedCheckout
                        .bookingRecord
                        .bookingId
                  }
                );
                await releaseServiceTeamReservationsInTransaction(
                  connection,
                  preparedCheckout.bookingRecord.bookingId
                );
              }
            ).catch(
              (reservationError) =>
                logServerError(
                  "release failed combined checkout event date",
                  reservationError
                )
            );
          }

          if (creationFailure === "definitive" && !requiresProviderManualReview) {
            await dbQuery(
              `UPDATE checkout_groups
               SET payment_status = 'failed',
                   status = 'failed'
               WHERE id = ?
                 AND payment_status = 'awaiting_payment'`,
              [preparedCheckout.checkoutGroupId]
            ).catch(updateError =>
              logServerError("mark combined checkout as failed", updateError)
            );
            await markCheckoutAttemptFailed(checkoutAttempt?.id, paymentError);
          } else if (!requiresProviderManualReview) {
            await markPayMongoCreationAmbiguous(
              checkoutAttempt?.id,
              paymentError,
              updateCheckoutAttempt
            ).catch(updateError =>
              logServerError("preserve ambiguous combined checkout attempt", updateError)
            );
            logServerError("ambiguous combined PayMongo checkout creation", paymentError);
          }
        } else {
        const recoveryResponse = {
          checkout_group_id: preparedCheckout.checkoutGroupId,
          checkout_code: preparedCheckout.checkoutCode,
          booking_id: preparedCheckout.bookingRecord?.bookingId || null,
          booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
          sales_order_id: preparedCheckout.salesRecord?.orderId || null,
          order_code: preparedCheckout.salesRecord?.orderCode || null,
          checkout_url: paymongoCreated.checkoutUrl,
          trusted_totals: { booking_subtotal: bookingSubtotal, sales_subtotal: trustedSales.subtotal, booking_payment_required: trustedPayment.bookingPaymentRequired, sales_payment_required: trustedPayment.salesPaymentRequired, payment_required_now: trustedPayment.paymentRequiredNow, remaining_booking_balance: trustedPayment.remainingBookingBalance }
        };
        const recovered = await withDbTransaction(async connection => {
      await require('../../services/inventory/product-stock-holds').lockPaymentAttempts(connection, { customerId: req.authUser.id });
          const groupUpdate = await transactionQuery(
            connection,
            "UPDATE checkout_groups SET paymongo_checkout_id = ?, payment_status = 'awaiting_payment', status = 'pending' WHERE id = ?",
            [paymongoCreated.checkoutId, preparedCheckout.checkoutGroupId]
          );
          if (Number(groupUpdate?.affectedRows || 0) !== 1) {
            throw new Error("PayMongo checkout could not be linked to its checkout group.");
          }
          if (preparedCheckout.bookingRecord?.bookingId) {
            await transactionQuery(
              connection,
              "UPDATE bookings SET paymongo_checkout_id = ? WHERE id = ?",
              [paymongoCreated.checkoutId, preparedCheckout.bookingRecord.bookingId]
            );
            await updateBookingEventDateReservationStatusInTransaction(
              connection,
              {
                bookingId: preparedCheckout.bookingRecord.bookingId,
                reservationStatus: "awaiting_payment",
                holdExpiresAt: null
              }
            );
            await markServiceTeamReservationsAwaitingPaymentInTransaction(connection, {
              bookingId: preparedCheckout.bookingRecord.bookingId,
              checkoutAttemptId: checkoutAttempt?.id || null,
              checkoutGroupId: preparedCheckout.checkoutGroupId
            });
          }
          if (preparedCheckout.salesRecord?.orderId) {
            await transactionQuery(
              connection,
              "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ?",
              [paymongoCreated.checkoutId, preparedCheckout.salesRecord.orderId]
            );
          }
          await updateCheckoutAttempt(
            checkoutAttempt?.id,
            {
              status: "awaiting_payment",
              paymongo_checkout_id: paymongoCreated.checkoutId,
              checkout_url: paymongoCreated.checkoutUrl,
              trusted_totals_json: JSON.stringify(recoveryResponse.trusted_totals),
              response_json: JSON.stringify(recoveryResponse),
              last_error: String(paymentError.message || paymentError).slice(0, 2000)
            },
            connection
          );
          return true;
        }).catch(recoveryError => {
          logServerError(
            "recover combined state after PayMongo checkout creation",
            recoveryError
          );
          return false;
        });
        logServerError(
          recovered
            ? "initial combined PayMongo persistence recovered"
            : "PayMongo combined checkout created but persistence remains unresolved",
          paymentError
        );
        if (!recovered) {
          await expirePayMongoCheckoutSession(paymongoCreated.checkoutId)
            .catch(expirationError =>
              logServerError(
                "unable to confirm expiration of unpersisted combined PayMongo checkout",
                expirationError
              )
            );
        }
      }
      logServerError("create combined PayMongo checkout", paymentError);
      return res.status(503).json({
        retryable: true,
        message: "Payment checkout could not be started. Please try again.",
        checkout_group_id: preparedCheckout.checkoutGroupId,
        checkout_code: preparedCheckout.checkoutCode,
        booking_id: preparedCheckout.bookingRecord?.bookingId || null,
        sales_order_id: preparedCheckout.salesRecord?.orderId || null
      });
    }
  } catch (error) {
    const responseError = checkoutAttempt?.checkout_group_id && error.statusCode && error.statusCode < 500 && !error.code
      ? checkoutReviewRequired()
      : error;
    if (!paymongoCreated) await markCheckoutAttemptFailed(checkoutAttempt?.id, responseError);
    if (!preparedCheckout?.bookingRecord?.bookingId) cleanupFailedCombinedUploads();
    logServerError("prepare combined checkout", error);
    return checkoutAttemptHttpError(res, responseError);
  }
    }
  );

  return router;
}

module.exports = {
  createCombinedCheckoutPrepareRoutes
};
