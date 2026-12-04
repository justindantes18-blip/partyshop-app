const { businessClosures } = require("./business-closures");
const {
  transactionQuery
} = require("../../database/query");

const {
  resolveTrustedBookingEventSchedule
} = require("./booking-event-schedule");

const {
  deriveTrustedRentalReturnSchedule
} = require("./booking-return-policy");

const {
  reserveBusinessCode
} = require(
  "../../utils/shared/business-code-sequence"
);

const {
  initializeBookingServiceFulfillmentsInTransaction
} = require(
  "./booking-fulfillment"
);

const {
  withCustomPackageBookingIdentity
} = require("./customer-booking-display");

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");

const {
  validateStructuredVenue
} = require("../location/structured-venue");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queueBookingRealtimeEventAfterCommit
} = require("../realtime/booking-realtime");



function createBookingInTransactionFactory({
  normalizeServiceCategory,
  createBookingQrToken,
  saveBookingServiceSelections,
  serviceTeamReservations = null
}) {
  return async function createBookingInTransaction(
    connection,
    {
      customer,
      booking,
      trustedBookingItems,
      trustedEventAddons,
      trustedServiceAddons,
      trustedStructuredSelections,
      bookingSubtotal,
      payment,
      checkoutGroupId = null,
      checkoutAttemptId = null,
      customerBookingIdentity = null
    }
  ) {
    const eventSchedule = resolveTrustedBookingEventSchedule({
      eventDate: booking.event_date,
      eventStartTime: booking.event_start_time,
      submittedEventEndDate: booking.event_end_date,
      submittedEventEndTime: booking.event_end_time,
      trustedStructuredServices: trustedStructuredSelections.services,
      trustedServiceAddons
    });
    const startDate = eventSchedule.eventDate;
    const endDate = eventSchedule.eventEndDate;
    const eventStartTime = eventSchedule.eventStartTime;
    const eventEndTime = eventSchedule.eventEndTime;
    await businessClosures.assertNewBooking({ startDate, startTime: eventStartTime, endDate }, { connection });
    const trustedVenue = validateStructuredVenue(booking);

    const alternateContactPhone = normalizeOptionalPhone(
      booking.alternate_contact_phone
    );

    const returnSchedule =
      deriveTrustedRentalReturnSchedule({
        eventEndDate: endDate,
        rentalReturnMethod:
          booking.rental_return_method,
        trustedBookingItems,
        trustedEventAddons
      });

    const bookingCode =
  await reserveBusinessCode({
    connection,
    codeType: "BK",
    padLength: 3
  });


    const componentSummary = [
      ...new Set(
        [
          ...trustedBookingItems.map(
            (item) =>
              item.item_name
          ),

          ...trustedEventAddons.map(
            (item) =>
              item.item_name
          ),

          ...trustedServiceAddons.map(
            (item) =>
              item.service_name
          ),

          ...trustedStructuredSelections
            .services
            .map(
              (service) =>
                service.service_name
            )
        ].filter(Boolean)
      )
    ]
      .join(", ")
      .slice(0, 255) ||
      "Event Booking";

  const packageName =
  customerBookingIdentity
    ? "Custom Package"
    : Number(
        booking.package_id || 0
      ) > 0
      ? String(
          booking.package_name || ""
        ).trim()
      : componentSummary;

    if (
      Number(
        booking.package_id || 0
      ) > 0 &&
      !packageName
    ) {
      throw Object.assign(
        new Error(
          "The selected Package name is unavailable."
        ),
        {
          statusCode: 409
        }
      );
    }

    const selectedAddons = [
      ...trustedEventAddons,
      ...trustedServiceAddons
    ];

    const allStructuredServices = [
      ...trustedStructuredSelections
        .services,
      ...trustedServiceAddons
    ];

    const cateringServices =
      allStructuredServices.filter(
        (service) =>
          normalizeServiceCategory(
            service.category
          ) === "Catering"
      );

    const selectedCateringDishes =
      cateringServices.map(
        (service) => ({
          package_id: null,

          service_id:
            Number(
              service.service_id
            ),

          service_name:
            service.service_name,

          dish_groups:
            Array.isArray(
              service.dish_groups
            )
              ? service.dish_groups
              : [],

          dishes:
            (
              Array.isArray(
                service.dish_groups
              )
                ? service.dish_groups
                : []
            ).flatMap(
              (group) =>
                group.dishes || []
            )
        })
      );

    const cateringServiceOptions =
      Object.fromEntries(
        cateringServices.map(
          (service) => [
            `service:${Number(
              service.service_id
            )}`,
            {
              service_id:
                Number(
                  service.service_id
                ),

              service_name:
                service.service_name,

              catering_pax:
                Number(
                  service.catering_pax ||
                  service.guest_count ||
                  0
                ) || null,

              serving_style_id:
                service.serving_style_id ||
                null,

              serving_style_name:
                service.serving_style_name ||
                ""
            }
          ]
        )
      );

    const serviceReferenceImages =
      [
        ...trustedBookingItems,
        ...trustedEventAddons,
        ...allStructuredServices
      ].flatMap(
        (service) =>
          Array.isArray(
            service.reference_images
          )
            ? service.reference_images
            : []
      );

    const serviceTeamScheduling = allStructuredServices.length
      ? await serviceTeamReservations?.checkRequiredTeamsInTransaction(connection, {
          candidate: {
            commitment_key: "candidate",
            event_date: startDate,
            event_start_time: `${eventStartTime}:00`,
            event_end_date: endDate,
            event_end_time: `${eventEndTime}:00`,
            ...trustedVenue
          },
          services: allStructuredServices,
          preparationItems: [
            ...trustedBookingItems,
            ...trustedEventAddons
          ]
        })
      : { scheduler_covered: false, required_teams: [] };

    if (allStructuredServices.length && !serviceTeamScheduling?.scheduler_covered) {
      throw Object.assign(
        new Error("We can't check this service's schedule yet. Please try again later or contact us."),
        { statusCode: 503, code: "SERVICE_TEAM_SCHEDULER_UNAVAILABLE" }
      );
    }

    const result =
      await transactionQuery(
        connection,
        `INSERT INTO bookings
         (booking_code, customer_id, customer_name, event_type, event_date, event_start_time, event_end_date, event_end_time,
          venue_name, venue_house_unit, venue_street, venue_barangay, venue_barangay_code, venue_city, venue_city_code,
          venue_province, venue_province_code, venue, guest_count,
          rental_return_method, rental_return_date, rental_return_time, rental_pickup_date,
          rental_pickup_window_start, rental_pickup_window_end, booking_qr_token, package_id, package_name, subtotal,
          downpayment_required, amount_paid, payment_status, stock_deducted, amount, status, payment_option,
          required_payment, paid_amount, balance, agreed_partial_payment, agreed_terms, customer_selections,
          selected_addons, selected_variants, selected_catering_dishes, reference_images, service_options,
          alternate_contact_phone, checkout_group_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', 0, ?, 'awaiting_payment', ?, ?, 0, ?, 1, 1, ?, ?, '{}', ?, ?, ?, ?, ?)`,
        [
          bookingCode,
          customer.id,
          customer.full_name,
          booking.event_type,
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

          booking.guest_count == null
            ? null
            : Number(
                booking.guest_count
              ),

          returnSchedule.rentalReturnMethod,
          returnSchedule.rentalReturnDate,
          returnSchedule.rentalReturnTime,
          returnSchedule.rentalPickupDate,
          returnSchedule.rentalPickupWindowStart,
          returnSchedule.rentalPickupWindowEnd,

          createBookingQrToken(),

          Number(
            booking.package_id || 0
          ) || null,

          packageName,
          bookingSubtotal,
          payment.bookingPaymentRequired,
          bookingSubtotal,
          booking.payment_option,
          payment.bookingPaymentRequired,
          bookingSubtotal,

          JSON.stringify(customerBookingIdentity ? withCustomPackageBookingIdentity({
            structured_services:
              allStructuredServices,

            guest_count:
              Number(
                booking.guest_count ||
                0
              ),

            venue_address: trustedVenue.venue,

            booking_notes:
              String(
                booking.notes || ""
              ).trim()
          }, customerBookingIdentity) : {
            structured_services: allStructuredServices,
            guest_count: Number(booking.guest_count || 0),
            venue_address: trustedVenue.venue,
            booking_notes: String(booking.notes || "").trim()
          }),

          JSON.stringify(
            selectedAddons
          ),

          JSON.stringify(
            selectedCateringDishes
          ),

          JSON.stringify(
            serviceReferenceImages
          ),

          JSON.stringify(
            cateringServiceOptions
          ),

          alternateContactPhone,
          checkoutGroupId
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
          trustedServiceAddons
      }
    );

    const expectedServiceCount = new Set(
      allStructuredServices
        .map(service => Number(service?.service_id || 0))
        .filter(serviceId => Number.isInteger(serviceId) && serviceId > 0)
    ).size;
    const savedServiceCount = await saveBookingServiceSelections(
      connection,
      {
        bookingId,
        services: allStructuredServices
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
        checkoutAttemptId,
        checkoutGroupId
      });
    }

    const allInventoryItems = [
      ...trustedBookingItems,
      ...trustedEventAddons
    ];

    if (
      allInventoryItems.length
    ) {
      await transactionQuery(
        connection,
        `INSERT INTO booking_items
         (booking_id, inventory_id, qty, item_name, qty_released, qty_returned, qty_damaged, qty_lost, release_status, return_status)
         VALUES ?`,
        [
          allInventoryItems.map(
            (item) => [
              bookingId,
              item.inventory_id,
              item.qty,
              item.item_name,
              0,
              0,
              0,
              0,
              "reserved",
              "pending_return"
            ]
          )
        ]
      );
    }

    queueBookingRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.BOOKING_CREATED,
      bookingId,
      customerId: customer.id
    });

    return {
      bookingId,
      bookingCode,
      serviceTeamScheduling
    };
  };
}

module.exports = {
  createBookingInTransactionFactory
};
