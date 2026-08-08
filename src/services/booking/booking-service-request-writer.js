const {
  dbQuery
} = require(
  "../../database/query"
);

function createBookingServiceRequestWriter({
  hostRequestColumnsReady,
  normalizeServiceCategory
}) {
  async function createStructuredServiceBookingRequests({
    bookingId,
    customerId,
    customerName,
    eventDate,
    eventType,
    services = []
  } = {}) {
    const messages = (
      Array.isArray(services)
        ? services
        : []
    ).filter(service => {
      const message =
        String(
          service.special_hosting_requests
          || service.special_performance_requests
          || service.special_sound_requests
          || service.special_lighting_requests
          || ""
        ).trim();

      const reference = (
        Array.isArray(
          service.reference_images
        )
          ? service.reference_images
          : []
      ).some(
        image =>
          String(
            image?.path || ""
          ).startsWith(
            "/uploads/"
          )
      );

      return message || reference;
    });

    if (!messages.length) {
      return;
    }

    await hostRequestColumnsReady;

    for (
      const service
      of messages
    ) {
      const isClown =
        normalizeServiceCategory(
          service.category
        ) ===
        "Clown / Magician";

      const isSoundOperator =
        normalizeServiceCategory(
          service.category
        ) ===
        "Sound Operator";

      const isLightOperator =
        normalizeServiceCategory(
          service.category
        ) ===
        "Light Operator";

      const requestType =
        isClown
          ? "Clown / Magician Request"
          : isSoundOperator
            ? "Sound Operator Request"
            : isLightOperator
              ? "Light Operator Request"
              : "Host / Emcee Request";

      const message =
        String(
          isClown
            ? service.special_performance_requests
            : isSoundOperator
              ? service.special_sound_requests
              : isLightOperator
                ? service.special_lighting_requests
                : service.special_hosting_requests
        ).slice(
          0,
          1000
        );

      const referenceImage =
        String(
          (
            Array.isArray(
              service.reference_images
            )
              ? service.reference_images
              : []
          ).find(
            image =>
              image?.path
          )?.path || ""
        );

      const existing =
        await dbQuery(
          "SELECT id FROM custom_item_requests WHERE booking_id = ? AND service_id = ? AND request_type = ? LIMIT 1",
          [
            bookingId,
            Number(
              service.service_id
            ),
            requestType
          ]
        );

      if (existing.length) {
        await dbQuery(
          "UPDATE custom_item_requests SET message = ?, reference_image = COALESCE(?, reference_image) WHERE id = ?",
          [
            message,
            referenceImage || null,
            existing[0].id
          ]
        );

        continue;
      }

      const result =
        await dbQuery(
          `INSERT INTO custom_item_requests
           (customer_id, customer_name, inventory_id, item_name, message, reference_image, status, request_type, booking_id, service_id, event_date, event_type)
           VALUES (?, ?, NULL, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
          [
            customerId,
            customerName,

            service.service_name
            || normalizeServiceCategory(
              service.category
            ),

            message,
            referenceImage || null,
            requestType,
            bookingId,

            Number(
              service.service_id
            ),

            eventDate,
            eventType
          ]
        );

      await dbQuery(
        `INSERT INTO custom_request_messages
         (request_id, sender_role, sender_id, sender_name, message, image)
         VALUES (?, 'customer', ?, ?, ?, ?)`,
        [
          result.insertId,
          customerId,
          customerName,
          message,
          referenceImage || null
        ]
      );
    }
  }

  return {
    createStructuredServiceBookingRequests
  };
}

module.exports = {
  createBookingServiceRequestWriter
};