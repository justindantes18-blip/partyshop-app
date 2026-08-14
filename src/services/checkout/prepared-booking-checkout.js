const {
  transactionQuery
} = require("../../database/query");

const {
  normalizeDateOnly
} = require("../../utils/shared/date-time");

const {
  isAvailableInventoryStatus
} = require("../../utils/inventory/inventory-status");

const {
  computeRequiredPayment
} = require("../../utils/booking/booking-payment-plan");

const {
  checkoutReviewRequired,
  checkoutTotalChanged
} = require("../../utils/checkout/checkout-errors");

const {
  prepareStoredServiceSelections
} = require("../../utils/booking/stored-service-selections");

const {
  validateBookingAvailabilityInTransaction
} = require("../booking/booking-availability");

const {
  reserveBookingEventDatesInTransaction,
  releaseBookingEventDatesInTransaction
} = require(
  "../booking/event-date-reservations"
);

const {
  isTrustedRentalOnlyBooking
} = require(
  "../booking/booking-exclusivity"
);

const {
  packageSupportsEvent
} = require("../packages/package-event-compatibility");

const {
  SERVICE_EVENT_TYPE_LABELS,
  serviceSupportsEvent
} = require("../services/service-event-compatibility");

function createPreparedBookingCheckoutRevalidator({
  parseBookingJsonValue,
  validateStructuredServiceSelections,
  validateTrustedServiceAddons
}) {
  return async function revalidatePreparedBookingCheckout(
    connection,
    {
      bookingId,
      customerId,
      checkoutAttemptId = null,
      checkoutGroupId = null,
      lockedBooking = null
    } = {}
  ) {
    const rows = lockedBooking
      ? [lockedBooking]
      : await transactionQuery(
          connection,
          `SELECT
             id,
             booking_code,
             customer_id,
             event_type,
             event_date,
             event_end_date,
             package_id,
             guest_count,
             payment_option,
             subtotal,
             downpayment_required,
             amount_paid,
             payment_status,
             status,
             customer_selections,
             selected_addons
           FROM bookings
           WHERE id = ?
             AND customer_id = ?
           LIMIT 1
           FOR UPDATE`,
          [
            Number(bookingId),
            Number(customerId)
          ]
        );

    if (!rows.length) {
      throw checkoutReviewRequired(
        "This prepared booking is no longer available. Please review your checkout."
      );
    }

    const booking = rows[0];

    if (
      Number(booking.customer_id) !==
      Number(customerId)
    ) {
      throw checkoutReviewRequired(
        "This prepared booking is no longer available. Please review your checkout."
      );
    }

    if (
      Number(
        booking.amount_paid || 0
      ) > 0 ||
      ![
        "unpaid",
        "awaiting_payment"
      ].includes(
        String(
          booking.payment_status ||
          "unpaid"
        ).toLowerCase()
      )
    ) {
      throw checkoutReviewRequired(
        "This booking is no longer eligible for its original payment checkout."
      );
    }

    if (
      [
        "cancelled",
        "completed"
      ].includes(
        String(
          booking.status || ""
        ).toLowerCase()
      )
    ) {
      throw checkoutReviewRequired(
        "This booking is no longer eligible for payment."
      );
    }

    const bookingItems =
      await transactionQuery(
        connection,
        `SELECT
           bi.inventory_id,
           bi.qty,
           bi.item_name,
           i.item_type,
           i.status,
           i.price,
           i.quantity
         FROM booking_items bi
         LEFT JOIN inventory i
           ON i.id = bi.inventory_id
         WHERE bi.booking_id = ?
         ORDER BY bi.inventory_id ASC
         FOR UPDATE`,
        [booking.id]
      );

    if (
      bookingItems.some(
        (item) =>
          !item.inventory_id ||
          !isAvailableInventoryStatus(
            item.status
          )
      )
    ) {
      throw checkoutReviewRequired();
    }

    const normalizedItems =
      bookingItems.map(
        (item) => ({
          inventory_id:
            Number(
              item.inventory_id
            ),

          qty:
            Number(
              item.qty || 0
            ),

          item_name:
            item.item_name,

          item_type:
            String(
              item.item_type || ""
            ).toLowerCase(),

          price:
            Number(
              item.price || 0
            ),

          quantity:
            Number(
              item.quantity || 0
            )
        })
      );

    if (
      normalizedItems.some(
        (item) =>
          ![
            "for_rent",
            "for_sale",
            "event_addon"
          ].includes(
            item.item_type
          ) ||
          !Number.isInteger(
            item.qty
          ) ||
          item.qty <= 0
      )
    ) {
      throw checkoutReviewRequired();
    }

    if (
      normalizedItems.some(
        (item) =>
          item.item_type ===
            "for_sale" &&
          item.quantity < item.qty
      )
    ) {
      throw checkoutReviewRequired();
    }

    const startDate =
      normalizeDateOnly(
        booking.event_date
      );

    const endDate =
      normalizeDateOnly(
        booking.event_end_date
      ) || startDate;

    try {
      await validateBookingAvailabilityInTransaction(
        connection,
        normalizedItems,
        startDate,
        endDate,
        {
          excludeBookingId:
            Number(booking.id)
        }
      );
    } catch {
      throw checkoutReviewRequired();
    }

    const customerSelections =
      parseBookingJsonValue(
        booking.customer_selections,
        {}
      );

    const selectedAddons =
      parseBookingJsonValue(
        booking.selected_addons,
        []
      );

    const storedServices =
      Array.isArray(
        customerSelections
          .structured_services
      )
        ? customerSelections
            .structured_services
        : [];

    const storedCateringPax =
      storedServices.reduce(
        (
          resolved,
          service
        ) => {
          if (resolved !== null) {
            return resolved;
          }

          const value = Number(
            service?.catering_pax ??
            service?.service_options
              ?.catering_pax ??
            0
          );

          return (
            Number.isInteger(
              value
            ) &&
            value > 0
          )
            ? value
            : null;
        },
        null
      );

    const serviceAddonIds =
      new Set(
        selectedAddons
          .map(
            (item) =>
              Number(
                item?.service_id ||
                0
              )
          )
          .filter(Boolean)
      );

    const primaryServices =
      storedServices.filter(
        (item) =>
          !serviceAddonIds.has(
            Number(
              item?.service_id ||
              0
            )
          )
      );

    const addonConfigurations =
      storedServices.filter(
        (item) =>
          serviceAddonIds.has(
            Number(
              item?.service_id ||
              0
            )
          )
      );

    const serviceAddons =
      selectedAddons
        .filter(
          (item) =>
            Number(
              item?.service_id ||
              0
            ) > 0
        )
        .map(
          (item) => ({
            ...item,
            item_type:
              "event_service",
            qty: 1
          })
        );

    const storedSelectionData =
      prepareStoredServiceSelections(
        storedServices
      );

    const primaryIds =
      new Set(
        primaryServices.map(
          (item) =>
            Number(
              item?.service_id ||
              0
            )
        )
      );

    const preparedPrimary =
      storedSelectionData
        .prepared
        .filter(
          (item) =>
            primaryIds.has(
              Number(
                item?.service_id ||
                0
              )
            )
        );

    const preparedAddons =
      storedSelectionData
        .prepared
        .filter(
          (item) =>
            serviceAddonIds.has(
              Number(
                item?.service_id ||
                0
              )
            )
        );

    let trustedStructured;
    let trustedServiceAddons;

    try {
      trustedStructured =
        await validateStructuredServiceSelections(
          preparedPrimary,
          storedSelectionData
            .uploadedReferences,
          booking.event_type,
          booking.package_id,
          booking.guest_count,
          null,
          storedCateringPax
        );

      trustedServiceAddons =
        await validateTrustedServiceAddons(
          serviceAddons,
          {
            configurations:
              preparedAddons.length
                ? preparedAddons
                : addonConfigurations,

            eventType:
              booking.event_type,

            guestCount:
              booking.guest_count,

            uploadedReferences:
              storedSelectionData
                .uploadedReferences,

            trustedCateringPax:
              storedCateringPax
          }
        );
    } catch {
      throw checkoutReviewRequired();
    }

    const rentalOnlyBooking = isTrustedRentalOnlyBooking({
      packageId: booking.package_id,
      inventoryItems: normalizedItems,
      structuredServices:
        trustedStructured.services,
      serviceAddons:
        trustedServiceAddons.items
    });

    if (rentalOnlyBooking) {
      await releaseBookingEventDatesInTransaction(
        connection,
        {
          bookingId:
            Number(booking.id)
        }
      );
    } else {
      await reserveBookingEventDatesInTransaction(
        connection,
        {
          startDate,
          endDate,

          bookingId:
            Number(booking.id),

          customerId:
            Number(booking.customer_id),

          checkoutAttemptId,
          checkoutGroupId,

          reservationStatus:
            "prepared",

          holdExpiresAt:
            null
        }
      );
    }

    let inventorySubtotal = 0;

    if (
      Number(
        booking.package_id || 0
      ) > 0
    ) {
      const packageRows =
        await transactionQuery(
          connection,
          `SELECT
             id,
             price,
             status,
             event_type,
             applies_to_all_events
           FROM packages
           WHERE id = ?
           LIMIT 1
           FOR UPDATE`,
          [
            Number(
              booking.package_id
            )
          ]
        );

      if (
        !packageRows.length ||
        String(
          packageRows[0]
            .status || ""
        ).toLowerCase() !==
          "active"
      ) {
        throw checkoutReviewRequired();
      }

      const packageEventRows = await transactionQuery(
        connection,
        `SELECT event_type
         FROM package_event_types
         WHERE package_id = ?
         FOR UPDATE`,
        [Number(booking.package_id)]
      );

      if (!packageSupportsEvent({ ...packageRows[0], event_types: packageEventRows.map(row => row.event_type) }, booking.event_type)) {
        throw checkoutReviewRequired();
      }

      const packageServices =
        await transactionQuery(
          connection,
          `SELECT
             ps.service_id,
             ps.is_included,
             s.service_name,
             s.status,
             s.applies_to_all_events
           FROM package_services ps
           LEFT JOIN services s
             ON s.id = ps.service_id
           WHERE ps.package_id = ?
           FOR UPDATE`,
          [
            Number(
              booking.package_id
            )
          ]
        );

      if (
        packageServices.some(
          (service) =>
            !service.service_id ||
            String(
              service.status || ""
            ).toLowerCase() !==
              "active"
        )
      ) {
        throw checkoutReviewRequired();
      }

      const packageServiceIds = packageServices.map(service => Number(service.service_id)).filter(Boolean);
      const serviceEventRows = packageServiceIds.length
        ? await transactionQuery(
            connection,
            `SELECT service_id, event_type
             FROM service_event_types
             WHERE service_id IN (?)
             FOR UPDATE`,
            [packageServiceIds]
          )
        : [];
      const eventTypesByService = new Map();
      for (const row of serviceEventRows) {
        const serviceId = Number(row.service_id);
        if (!eventTypesByService.has(serviceId)) eventTypesByService.set(serviceId, []);
        eventTypesByService.get(serviceId).push(row.event_type);
      }
      const packageEventTypes = Number(packageRows[0].applies_to_all_events) === 1
        ? SERVICE_EVENT_TYPE_LABELS
        : packageEventRows.map(row => row.event_type);
      const incompatiblePackageService = packageServices
        .filter(service => Number(service.is_included) === 1)
        .find(service => packageEventTypes.some(eventType => !serviceSupportsEvent({
          ...service,
          event_types: eventTypesByService.get(Number(service.service_id)) || []
        }, eventType)));
      if (incompatiblePackageService) throw checkoutReviewRequired();

      inventorySubtotal =
        Number(
          packageRows[0].price ||
          0
        );

      const inventoryPrices =
        new Map(
          normalizedItems.map(
            (item) => [
              item.inventory_id,
              item.price
            ]
          )
        );

      inventorySubtotal +=
        selectedAddons
          .filter(
            (item) =>
              Number(
                item?.inventory_id ||
                0
              ) > 0 &&
              !Number(
                item?.service_id ||
                0
              )
          )
          .reduce(
            (sum, item) =>
              sum +
              Number(
                inventoryPrices.get(
                  Number(
                    item.inventory_id
                  )
                ) || 0
              ) *
                Number(
                  item.qty || 0
                ),
            0
          );
    } else {
      inventorySubtotal =
        normalizedItems.reduce(
          (sum, item) =>
            sum +
            item.price *
              item.qty,
          0
        );
    }

    const trustedSubtotal =
      Number(
        (
          inventorySubtotal +
          trustedStructured.total +
          trustedServiceAddons.total
        ).toFixed(2)
      );

    const trustedRequiredPayment =
      computeRequiredPayment(
        trustedSubtotal,
        booking.payment_option
      );

    if (
      Math.abs(
        trustedSubtotal -
        Number(
          booking.subtotal || 0
        )
      ) > 0.001 ||
      Math.abs(
        trustedRequiredPayment -
        Number(
          booking
            .downpayment_required ||
          0
        )
      ) > 0.001
    ) {
      throw checkoutTotalChanged();
    }

    return {
      booking,

      bookingItems:
        normalizedItems,

      trustedTotals: {
        booking_subtotal:
          trustedSubtotal,

        booking_payment_required:
          trustedRequiredPayment,

        sales_subtotal: 0,
        sales_payment_required: 0,

        payment_required_now:
          trustedRequiredPayment,

        remaining_booking_balance:
          Number(
            (
              trustedSubtotal -
              trustedRequiredPayment
            ).toFixed(2)
          )
      }
    };
  };
}

module.exports = {
  createPreparedBookingCheckoutRevalidator
};
