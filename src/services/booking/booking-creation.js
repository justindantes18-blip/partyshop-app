const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeDateOnly,
  normalizeTimeOnly,
  addDaysToDateOnly
} = require("../../utils/shared/date-time");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  reserveBusinessCode
} = require(
  "../../utils/shared/business-code-sequence"
);

const {
  reserveBookingEventDatesInTransaction
} = require(
  "./event-date-reservations"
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
  isTrustedRentalOnlyBooking
} = require("./booking-exclusivity");

const {
  normalizeOptionalPhone
} = require("../../utils/shared/phone");



function createBookingInTransactionFactory({
  normalizeServiceCategory,
  createBookingQrToken,
  saveBookingServiceSelections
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
    const startDate =
      normalizeDateOnly(
        booking.event_date
      );

    const endDate =
      normalizeDateOnly(
        booking.event_end_date
      ) || startDate;

    const eventStartTime =
      normalizeTimeOnly(
        booking.event_start_time
      );

    const alternateContactPhone = normalizeOptionalPhone(
      booking.alternate_contact_phone
    );

    const hasRentals = [
      ...trustedBookingItems,
      ...trustedEventAddons
    ].some(
      (item) =>
        [
          "for_rent",
          "event_addon"
        ].includes(
          item.item_type
        )
    );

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

    const rentalOnlyBooking = isTrustedRentalOnlyBooking({
      packageId: booking.package_id,
      inventoryItems: [
        ...trustedBookingItems,
        ...trustedEventAddons
      ],
      structuredServices:
        trustedStructuredSelections.services,
      serviceAddons:
        trustedServiceAddons
    });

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
      allStructuredServices.flatMap(
        (service) =>
          Array.isArray(
            service.reference_images
          )
            ? service.reference_images
            : []
      );

    const result =
      await transactionQuery(
        connection,
        `INSERT INTO bookings
         (booking_code, customer_id, customer_name, event_type, event_date, event_start_time, event_end_date, guest_count,
          rental_return_date, rental_return_time, booking_qr_token, package_id, package_name, subtotal,
          downpayment_required, amount_paid, payment_status, stock_deducted, amount, status, payment_option,
          required_payment, paid_amount, balance, agreed_partial_payment, agreed_terms, customer_selections,
          selected_addons, selected_variants, selected_catering_dishes, reference_images, service_options,
          alternate_contact_phone, checkout_group_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', 0, ?, 'awaiting_payment', ?, ?, 0, ?, 1, 1, ?, ?, '{}', ?, ?, ?, ?, ?)`,
        [
          bookingCode,
          customer.id,
          customer.full_name,
          booking.event_type,
          startDate,
          `${eventStartTime}:00`,
          endDate,

          booking.guest_count == null
            ? null
            : Number(
                booking.guest_count
              ),

          hasRentals
            ? addDaysToDateOnly(
                endDate,
                1
              )
            : null,

          hasRentals
            ? "09:00:00"
            : null,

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

            venue_address:
              String(
                booking.venue_address ||
                ""
              ).trim(),

            booking_notes:
              String(
                booking.notes || ""
              ).trim()
          }, customerBookingIdentity) : {
            structured_services: allStructuredServices,
            guest_count: Number(booking.guest_count || 0),
            venue_address: String(booking.venue_address || "").trim(),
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

    if (!rentalOnlyBooking) {
      await reserveBookingEventDatesInTransaction(
        connection,
        {
          startDate,
          endDate,
          bookingId,
          customerId:
            customer.id,
          checkoutAttemptId,
          checkoutGroupId,
          reservationStatus:
            "prepared",
          holdExpiresAt: null
        }
      );
    }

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

    try {
      await saveBookingServiceSelections(
        connection,
        {
          bookingId,
          services:
            allStructuredServices
        }
      );
    } catch (serviceHistoryError) {
      logServerError(
        "save combined booking service history",
        serviceHistoryError
      );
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

    return {
      bookingId,
      bookingCode
    };
  };
}

module.exports = {
  createBookingInTransactionFactory
};
