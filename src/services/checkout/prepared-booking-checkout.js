const { businessClosures } = require("../booking/business-closures");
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
  releaseBookingEventDatesInTransaction
} = require(
  "../booking/event-date-reservations"
);

const {
  validateStoredStructuredVenue
} = require("../location/structured-venue");

function createPreparedBookingCheckoutRevalidator({
  parseBookingJsonValue,
  serviceTeamReservations = null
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
             event_start_time,
             event_end_date,
             event_end_time,
             venue,
             venue_name,
             venue_house_unit,
             venue_street,
             venue_barangay,
             venue_barangay_code,
             venue_city,
             venue_city_code,
             venue_province,
             venue_province_code,
             package_id,
             guest_count,
             payment_option,
             subtotal,
             downpayment_required,
             amount_paid,
             payment_status,
             paymongo_checkout_id,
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

    try {
      validateStoredStructuredVenue(booking);
    } catch (_venueError) {
      throw checkoutReviewRequired(
        "The prepared Event Venue could not be verified. Please review your checkout."
      );
    }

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

    // Confirmed commitments and live provider sessions keep their existing
    // payment lifecycle; advance notice applies only to a new checkout.
    const acceptedBooking = ["pending", "confirmed"].includes(String(booking.status || "").toLowerCase());
    if (!acceptedBooking && !booking.paymongo_checkout_id) {
      await businessClosures.assertNewBooking({
        startDate: normalizeDateOnly(booking.event_date),
        startTime: booking.event_start_time,
        endDate: normalizeDateOnly(booking.event_end_date || booking.event_date)
      }, { connection });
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

    const storedCustomerServices =
      Array.isArray(
        customerSelections
          .structured_services
      )
        ? customerSelections
            .structured_services
        : [];

    const storedServiceRows = await transactionQuery(
      connection,
      `SELECT service_id, package_id, source_type, selection_json
       FROM booking_service_selections
       WHERE booking_id = ?
       ORDER BY id ASC
       FOR UPDATE`,
      [Number(booking.id)]
    );
    if (
      storedCustomerServices.length &&
      storedServiceRows.length !== new Set(
        storedCustomerServices.map(service => Number(service?.service_id || 0))
      ).size
    ) {
      throw checkoutReviewRequired(
        "The stored Service manifest is incomplete. Please ask Owner/Admin to review this checkout."
      );
    }
    const storedServices = storedServiceRows.map(row => {
      let selection;
      try {
        selection = typeof row.selection_json === "string"
          ? JSON.parse(row.selection_json || "{}")
          : row.selection_json || {};
      } catch (_error) {
        throw checkoutReviewRequired(
          "The stored Service manifest is unreadable. Please ask Owner/Admin to review this checkout."
        );
      }
      return {
        ...selection,
        service_id: Number(row.service_id),
        package_id: Number(row.package_id || 0) || null,
        source_type: String(row.source_type || selection.source_type || "")
      };
    });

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

    /*
     * This Booking already has an authoritative stored manifest. Rebuilding it
     * through today's Package and Service configuration would silently change
     * historical contents. Availability remains current, while service facts,
     * timing, teams, and the quoted total come from stored booking evidence.
     */
    if (
      storedSelectionData.prepared.length !== storedServices.length ||
      storedSelectionData.prepared.some(service =>
        !Number.isInteger(Number(service?.service_id || 0)) ||
        Number(service.service_id) <= 0
      )
    ) {
      throw checkoutReviewRequired(
        "The stored Service manifest is incomplete. Please ask Owner/Admin to review this checkout."
      );
    }

    const trustedStructured = {
      services: preparedPrimary,
      total: 0
    };
    const trustedServiceAddons = {
      items: preparedAddons.length ? preparedAddons : addonConfigurations,
      total: 0
    };

    const trustedScheduledServices = [
      ...trustedStructured.services,
      ...trustedServiceAddons.items
    ];
    const serviceTeamScheduling = trustedScheduledServices.length
      ? await serviceTeamReservations?.checkExistingBookingInTransaction(connection, {
          booking,
          preparationItems: normalizedItems,
          checkoutAttemptId,
          checkoutGroupId
        })
      : { scheduler_covered: false, required_teams: [] };

    if (trustedScheduledServices.length && !serviceTeamScheduling?.scheduler_covered) {
      throw checkoutReviewRequired("Service Team scheduling could not be verified. Please review your checkout.");
    }

    await releaseBookingEventDatesInTransaction(
      connection,
      { bookingId: Number(booking.id) }
    );

    const inventorySubtotal = Number(booking.subtotal || 0);

    const trustedSubtotal =
      Number(
        (
          inventorySubtotal
        ).toFixed(2)
      );

    const trustedRequiredPayment =
      Number(booking.downpayment_required || 0);

    if (
      !Number.isFinite(trustedSubtotal) ||
      trustedSubtotal <= 0 ||
      !Number.isFinite(trustedRequiredPayment) ||
      trustedRequiredPayment < 0 ||
      trustedRequiredPayment > trustedSubtotal
    ) {
      throw checkoutReviewRequired(
        "The stored trusted payment totals are incomplete. Please ask Owner/Admin to review this checkout."
      );
    }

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
      },

      serviceTeamScheduling
    };
  };
}

module.exports = {
  createPreparedBookingCheckoutRevalidator
};
