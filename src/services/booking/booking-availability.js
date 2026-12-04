const {
  transactionQuery
} = require("../../database/query");

const {
  eachDateInclusive,
  normalizeDateOnly
} = require("../../utils/shared/date-time");

const {
  CHECKOUT_HOLD_MINUTES
} = require("../checkout/checkout-hold-policy");

const {
  ACTIVE_CAPACITY_PROTECTION_STATUS_SQL
} = require("../checkout/checkout-attempt-status");

const RENTAL_CHECKOUT_HOLD_MINUTES = CHECKOUT_HOLD_MINUTES;

function mergeRentalAvailabilityItems(items = []) {
  return Array.from(
    items.reduce((map, item) => {
      const inventoryId = Number(item?.inventory_id || 0);
      const itemType = String(item?.item_type || "").toLowerCase();

      if (!inventoryId || !["for_rent", "event_addon"].includes(itemType)) {
        return map;
      }

      const quantity = Number(item?.qty || 0);
      const current = map.get(inventoryId);
      if (current) {
        current.qty += quantity;
      } else {
        map.set(inventoryId, {
          ...item,
          inventory_id: inventoryId,
          qty: quantity
        });
      }
      return map;
    }, new Map()).values()
  );
}

function calculateUsableRentalQuantity(row = {}) {
  const physicalQuantity = Number(row.quantity ?? row.physical_quantity ?? 0);
  const itemType = String(row.item_type || "").toLowerCase();

  return ["for_rent", "event_addon"].includes(itemType)
    ? Math.max(
        0,
        physicalQuantity -
          Number(row.damaged_quantity || 0) -
          Number(row.lost_quantity || 0)
      )
    : physicalQuantity;
}

function calculateRangeRentalAvailability({
  stockRows = [],
  reservationRows = [],
  startDate,
  endDate
} = {}) {
  const requestedDates = eachDateInclusive(startDate, endDate);
  const requestedDateSet = new Set(requestedDates);
  const reservedByInventoryAndDate = new Map();
  const conflictsByInventory = new Map();

  for (const [rowIndex, row] of (reservationRows || []).entries()) {
    const inventoryId = Number(row?.inventory_id || 0);
    const originalQuantity = Number(row?.qty ?? row?.reserved_qty ?? 0);
    if (!inventoryId || !Number.isFinite(originalQuantity) || originalQuantity <= 0) continue;

    const reservationStart = normalizeDateOnly(row.event_date) || requestedDates[0];
    const reservationEnd = normalizeDateOnly(row.event_end_date) || reservationStart || requestedDates.at(-1);
    const reservationDates = eachDateInclusive(reservationStart, reservationEnd);
    const returnDate = normalizeDateOnly(row.returned_at);
    const accountedQuantity = Math.max(
      0,
      Number(row.qty_returned || 0) +
        Number(row.qty_damaged || 0) +
        Number(row.qty_lost || 0)
    );

    for (const date of reservationDates) {
      if (!requestedDateSet.has(date)) continue;
      const quantity = returnDate && date > returnDate
        ? Math.max(0, originalQuantity - accountedQuantity)
        : originalQuantity;
      if (quantity <= 0) continue;
      const key = `${inventoryId}:${date}`;
      reservedByInventoryAndDate.set(
        key,
        Number(reservedByInventoryAndDate.get(key) || 0) + quantity
      );

      const conflictKey = String(row.booking_id || row.booking_code || `row-${rowIndex}`);
      if (!conflictsByInventory.has(inventoryId)) conflictsByInventory.set(inventoryId, new Map());
      const inventoryConflicts = conflictsByInventory.get(inventoryId);
      if (!inventoryConflicts.has(conflictKey)) {
        inventoryConflicts.set(conflictKey, {
          booking_code: String(row.booking_code || ""),
          event_date: reservationStart,
          event_end_date: reservationEnd,
          booking_status: String(row.booking_status || row.status || ""),
          reservedByDate: new Map()
        });
      }
      const conflict = inventoryConflicts.get(conflictKey);
      conflict.reservedByDate.set(
        date,
        Number(conflict.reservedByDate.get(date) || 0) + quantity
      );
    }
  }

  return new Map((stockRows || []).map(row => {
    const inventoryId = Number(row.id || 0);
    const physicalQuantity = Number(row.quantity || 0);
    const usablePhysicalQuantity = calculateUsableRentalQuantity(row);
    let maximumReservedOnOneDay = 0;
    let peakReservedDate = requestedDates[0] || "";
    requestedDates.forEach(date => {
      const reserved = Number(reservedByInventoryAndDate.get(`${inventoryId}:${date}`) || 0);
      if (reserved > maximumReservedOnOneDay) {
        maximumReservedOnOneDay = reserved;
        peakReservedDate = date;
      }
    });
    const conflictingReservations = Array.from(conflictsByInventory.get(inventoryId)?.values() || [])
      .map(conflict => ({
        booking_code: conflict.booking_code,
        event_date: conflict.event_date,
        event_end_date: conflict.event_end_date,
        reserved_quantity: Number(conflict.reservedByDate.get(peakReservedDate) || 0),
        booking_status: conflict.booking_status
      }))
      .filter(conflict => conflict.booking_code && conflict.reserved_quantity > 0)
      .sort((left, right) => left.event_date.localeCompare(right.event_date) || left.booking_code.localeCompare(right.booking_code));

    return [inventoryId, {
      ...row,
      physical_quantity: physicalQuantity,
      usable_physical_quantity: usablePhysicalQuantity,
      reserved_quantity: maximumReservedOnOneDay,
      available_quantity: usablePhysicalQuantity - maximumReservedOnOneDay,
      peak_reserved_date: peakReservedDate,
      conflicting_reservations: conflictingReservations
    }];
  }));
}

function createBookingAvailabilitySnapshotLoader({
  query = transactionQuery,
  lockRows = true
} = {}) {
  return async function loadBookingAvailabilitySnapshot(
    connection,
    inventoryIds,
    startDate,
    endDate,
    { excludeBookingId = null } = {}
  ) {
    const ids = [...new Set((inventoryIds || []).map(Number).filter(id => id > 0))]
      .sort((a, b) => a - b);

    if (!ids.length) return new Map();

    const lockClause = lockRows ? " FOR UPDATE" : "";
    const stockRows = await query(
      connection,
      `SELECT id, item_name, quantity, item_type,
              COALESCE(damaged_quantity, 0) AS damaged_quantity,
              COALESCE(lost_quantity, 0) AS lost_quantity
       FROM inventory
       WHERE id IN (?)${lockClause}`,
      [ids]
    );

    const reservationRows = await query(
      connection,
      `SELECT
         bi.inventory_id,
         b.id AS booking_id,
         b.booking_code,
         b.status AS booking_status,
         bi.qty,
         COALESCE(bi.qty_returned, 0) AS qty_returned,
         COALESCE(bi.qty_damaged, 0) AS qty_damaged,
         COALESCE(bi.qty_lost, 0) AS qty_lost,
         DATE_FORMAT(bi.returned_at, '%Y-%m-%d') AS returned_at,
         DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
         DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date
       FROM booking_items bi
       INNER JOIN bookings b ON b.id = bi.booking_id
       WHERE LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled')
         AND bi.inventory_id IN (?)
         AND DATE(b.event_date) <= ?
         AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?
         AND (? IS NULL OR b.id <> ?)
         AND (
           LOWER(COALESCE(b.status, '')) <> 'awaiting_payment'
           OR EXISTS (
             SELECT 1
             FROM checkout_attempts ca
             WHERE ca.booking_id = b.id
               AND LOWER(COALESCE(ca.status, '')) IN
                 (${ACTIVE_CAPACITY_PROTECTION_STATUS_SQL})
           )
         )${lockClause}`,
      [
        ids,
        endDate,
        startDate,
        excludeBookingId || null,
        excludeBookingId || null
      ]
    );

    return calculateRangeRentalAvailability({
      stockRows,
      reservationRows,
      startDate,
      endDate
    });
  };
}

function createBookingAvailabilityValidator({
  query = transactionQuery
} = {}) {
  const loadSnapshot = createBookingAvailabilitySnapshotLoader({
    query,
    lockRows: true
  });

  return async function validateBookingAvailabilityInTransaction(
    connection,
    items,
    startDate,
    endDate,
    { excludeBookingId = null } = {}
  ) {
    const merged = mergeRentalAvailabilityItems(items);
    if (!merged.length) return;

    const availability = await loadSnapshot(
      connection,
      merged.map(item => item.inventory_id),
      startDate,
      endDate,
      { excludeBookingId }
    );

    for (const item of merged) {
      const row = availability.get(item.inventory_id);
      const available = Number(row?.available_quantity || 0);

      if (!row || available < item.qty) {
        throw Object.assign(
          new Error(
            available <= 0
              ? `${row?.item_name || item.item_name || "Rental item"} is fully booked for the selected dates.`
              : `Only ${available} ${row.item_name} are available for the selected dates.`
          ),
          { statusCode: 409 }
        );
      }
    }
  };
}

const validateBookingAvailabilityInTransaction =
  createBookingAvailabilityValidator();

module.exports = {
  RENTAL_CHECKOUT_HOLD_MINUTES,
  mergeRentalAvailabilityItems,
  calculateUsableRentalQuantity,
  calculateRangeRentalAvailability,
  createBookingAvailabilitySnapshotLoader,
  createBookingAvailabilityValidator,
  validateBookingAvailabilityInTransaction
};
