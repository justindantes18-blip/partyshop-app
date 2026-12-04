const {
  dbQuery
} = require("../../database/query");

const CUSTOMER_MEDIA_BOOKING_BATCH_SIZE = 200;

function normalizeIds(values = []) {
  return [...new Set(
    values
      .map(Number)
      .filter(value =>
        Number.isSafeInteger(value) && value > 0
      )
  )];
}

async function loadEligibleCustomerMediaBookings(
  customerId,
  bookingIds,
  query = dbQuery
) {
  const normalizedCustomerId = Number(customerId);
  const normalizedBookingIds = normalizeIds(bookingIds);

  if (
    !Number.isSafeInteger(normalizedCustomerId) ||
    normalizedCustomerId <= 0 ||
    !normalizedBookingIds.length
  ) {
    return [];
  }

  const bookings = [];

  for (
    let index = 0;
    index < normalizedBookingIds.length;
    index += CUSTOMER_MEDIA_BOOKING_BATCH_SIZE
  ) {
    const batch = normalizedBookingIds.slice(
      index,
      index + CUSTOMER_MEDIA_BOOKING_BATCH_SIZE
    );
    const placeholders = batch.map(() => "?").join(", ");
    const rows = await query(
      `SELECT
         b.id,
         b.booking_code,
         b.customer_id,
         b.event_type,
         DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date
       FROM bookings b
       WHERE b.customer_id = ?
         AND b.id IN (${placeholders})
         AND EXISTS (
           SELECT 1
           FROM booking_service_selections bss
           WHERE bss.booking_id = b.id
         )`,
      [normalizedCustomerId, ...batch]
    );

    bookings.push(...(rows || []));
  }

  return bookings
    .map(booking => ({
      bookingId: Number(booking.id),
      bookingCode:
        String(booking.booking_code || "").trim() ||
        `Booking #${booking.id}`,
      eventType:
        String(booking.event_type || "").trim() ||
        "Event",
      eventDate: String(booking.event_date || "").slice(0, 10)
    }))
    .sort((left, right) =>
      String(right.eventDate).localeCompare(
        String(left.eventDate)
      ) || right.bookingId - left.bookingId
    );
}

module.exports = {
  loadEligibleCustomerMediaBookings,
  normalizeIds
};
