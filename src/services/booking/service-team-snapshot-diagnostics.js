function logMissingHistoricalServiceTeamSnapshots({
  candidate = {},
  excludeBookingId = null,
  missingSnapshotRows = []
} = {}) {
  if (
    process.env.NODE_ENV === "production" ||
    !Array.isArray(missingSnapshotRows) ||
    missingSnapshotRows.length === 0
  ) {
    return;
  }

  console.log("Historical Service Team snapshot check:", {
    candidate_event_date:
      candidate.event_date || null,
    candidate_event_end_date:
      candidate.event_end_date || candidate.event_date || null,
    exclude_booking_id:
      excludeBookingId || null,
    missing_bookings:
      missingSnapshotRows.map(row => ({
        booking_id:
          row.id || row.booking_id || null,
        booking_code:
          row.booking_code || null,
        event_date:
          row.event_date || null,
        event_end_date:
          row.event_end_date || row.event_date || null,
        event_start_time:
          row.event_start_time || null,
        event_end_time:
          row.event_end_time || null,
        status:
          row.status || null
      }))
  });
}

module.exports = {
  logMissingHistoricalServiceTeamSnapshots
};
