const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const {
  strictDateOnly, businessDateString,
  validateEventStartDateTime, bookingNoticeMetadata
} = require("../../utils/shared/date-time");

// Shared by closure mutations and every new booking/revalidation transaction.
// MySQL connection-scoped locks also coordinate separate Node processes.
const BOOKING_SCHEDULE_LOCK = "partyshop:booking-schedule";
const MAX_SCHEDULE_RANGE_DAYS = 366;
const CLOSED_MESSAGE = "PartyShop is closed on the selected date. Please choose another available date.";
const fail = (message, code, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });

function validateScheduleRange(start, end = start) {
  if (!strictDateOnly(start) || !strictDateOnly(end) || end < start) {
    throw fail("Choose a valid start and end date.", "INVALID_SCHEDULE_RANGE");
  }
  if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 >= MAX_SCHEDULE_RANGE_DAYS) {
    throw fail(`Choose a date range of no more than ${MAX_SCHEDULE_RANGE_DAYS} days.`, "SCHEDULE_RANGE_TOO_LONG");
  }
  return { start, end };
}

async function withBookingScheduleTransaction(work, transaction = withDbTransaction) {
  try { return await transaction(work, { advisoryLocks: [BOOKING_SCHEDULE_LOCK] }); }
  catch (error) {
    if (error.code === "CATALOG_MUTATION_BUSY") throw fail("The booking schedule is being updated. Please try again.", "BOOKING_SCHEDULE_BUSY", 409);
    throw error;
  }
}

function createBusinessClosureService({ query = dbQuery, transaction = withDbTransaction,
  txQuery = transactionQuery, now = () => new Date(), afterSave = () => {},
  activityWriter = null } = {}) {
  async function list(start, end, { includeInactive = false, privateDetails = false, read = query, lockRows = false } = {}) {
    validateScheduleRange(start, end);
    return read(
      `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
              ${privateDetails ? ", id, reason, is_active" : ""}
       FROM business_closures
       WHERE start_date <= ? AND end_date >= ? ${includeInactive ? "" : "AND is_active = 1"}
       ORDER BY start_date, end_date, id ${lockRows ? "FOR UPDATE" : ""}`,
      [end, start]
    );
  }

  async function assertNewBooking({ startDate, startTime, endDate = startDate }, { connection = null } = {}) {
    const error = validateEventStartDateTime(startDate, startTime, now());
    if (error) throw fail(error, "BOOKING_ADVANCE_NOTICE");
    validateScheduleRange(startDate, endDate);
    const closures = await list(startDate, endDate, {
      read: connection ? (sql, params) => txQuery(connection, sql, params) : query,
      lockRows: Boolean(connection)
    });
    if (closures.length) {
      const affectedDate = closures[0].start_date < startDate ? startDate : closures[0].start_date;
      throw Object.assign(fail(`${CLOSED_MESSAGE}${endDate !== startDate ? ` Closed date: ${affectedDate}.` : ""}`, "BUSINESS_CLOSED", 409), { affectedDate });
    }
  }

  async function availability(start, end) {
    const closures = await list(start, end);
    return { ...bookingNoticeMetadata(now()), start_date: start, end_date: end, closures };
  }

  async function configured() {
    const closures = await query(`SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
      DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, reason, is_active
      FROM business_closures WHERE end_date >= ? ORDER BY start_date, end_date, id`,
    [businessDateString(now())]);
    return { ...bookingNoticeMetadata(now()), closures };
  }

  async function save(input, actor, id = null) {
    if (!["owner", "admin"].includes(actor?.role)) throw fail("Only an Owner or Admin can manage closed dates.", "FORBIDDEN", 403);
    if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) throw fail("Choose a valid closure.", "INVALID_CLOSURE");
    if (typeof input.is_active !== "boolean") throw fail("Choose an active or inactive closure status.", "INVALID_CLOSURE");
    const start = input.start_date;
    const end = input.end_date || start;
    validateScheduleRange(start, end);
    if (start < businessDateString(now())) throw fail("Only current or future closed dates can be changed.", "HISTORICAL_CLOSURE");
    const reason = input.reason == null ? "" : input.reason;
    if (typeof reason !== "string" || reason.trim().length > 255) throw fail("Closure reasons must be 255 characters or fewer.", "INVALID_CLOSURE");

    return withBookingScheduleTransaction(async connection => {
      const read = (sql, params) => txQuery(connection, sql, params);
      if (id !== null) {
        const rows = await read("SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date FROM business_closures WHERE id = ? FOR UPDATE", [id]);
        if (!rows.length) throw fail("Closed date not found.", "CLOSURE_NOT_FOUND", 404);
        if (rows[0].start_date < businessDateString(now())) throw fail("Historical closed dates cannot be changed.", "HISTORICAL_CLOSURE");
      }
      if (id === null && !input.is_active) {
        const existing = await list(start, end, { includeInactive: true, privateDetails: true, read, lockRows: true });
        if (existing.some(row => !row.is_active && row.start_date === start && row.end_date === end)) {
          throw fail("An inactive closure already exists for these dates. Edit that closure instead.", "CLOSURE_DUPLICATE", 409);
        }
      }
      if (input.is_active) {
        const overlapping = await list(start, end, { privateDetails: true, read, lockRows: true });
        if (overlapping.some(row => Number(row.id) !== id)) throw fail("These dates overlap an existing active closure.", "CLOSURE_OVERLAP", 409);
        // Unresolved nonterminal booking records (including awaiting_payment)
        // conservatively protect manual payment/status recovery too. Expiring a
        // resource hold alone does not cancel its booking. Never cancel here.
        const bookings = await read(
          `SELECT b.id FROM bookings b
           WHERE b.event_date <= ? AND COALESCE(b.event_end_date, b.event_date) >= ?
             AND LOWER(COALESCE(b.status, '')) NOT IN ('cancelled', 'canceled', 'completed')
             AND (LOWER(COALESCE(b.status, '')) IN ('awaiting_payment', 'pending', 'confirmed', 'ongoing', 'in_progress')
               OR COALESCE(b.amount_paid, 0) > 0
               OR NULLIF(b.paymongo_checkout_id, '') IS NOT NULL
               OR EXISTS (SELECT 1 FROM checkout_attempts ca WHERE ca.booking_id = b.id
                 AND ca.status IN ('prepared', 'processing', 'awaiting_payment', 'provider_ambiguous', 'provider_manual_review', 'paid')))
           FOR UPDATE`, [end, start]
        );
        if (bookings.length) throw fail("These dates overlap existing bookings or active checkouts. Resolve those commitments before closing the shop.", "CLOSURE_BOOKING_CONFLICT", 409);
      }
      let savedId = id;
      if (id === null) {
        const result = await read("INSERT INTO business_closures (start_date, end_date, reason, is_active, created_by) VALUES (?, ?, ?, ?, ?)", [start, end, reason.trim() || null, input.is_active ? 1 : 0, actor.id]);
        savedId = result.insertId;
      } else {
        await read("UPDATE business_closures SET start_date = ?, end_date = ?, reason = ?, is_active = ? WHERE id = ?", [start, end, reason.trim() || null, input.is_active ? 1 : 0, id]);
      }
      if (typeof activityWriter === "function") {
        await activityWriter({
          admin_id: actor.id,
          admin_name: `${actor.full_name || actor.name || actor.email || "Management User"} (${actor.role})`,
          action_type: id === null
            ? "business_closure_created"
            : input.is_active
              ? "business_closure_updated"
              : "business_closure_deactivated",
          module: "shop_settings",
          target_id: savedId,
          target_name: `${start} to ${end}`,
          details: `Business closure ${id === null ? "created" : "updated"} for ${start} through ${end} with ${input.is_active ? "active" : "inactive"} status.`
        }, connection);
      }
      afterSave(connection);
      return { id: savedId, start_date: start, end_date: end, reason: reason.trim(), is_active: input.is_active };
    }, transaction);
  }
  return { list, availability, configured, assertNewBooking, save };
}

const businessClosures = createBusinessClosureService();
module.exports = { BOOKING_SCHEDULE_LOCK, MAX_SCHEDULE_RANGE_DAYS, CLOSED_MESSAGE,
  validateScheduleRange, withBookingScheduleTransaction, createBusinessClosureService, businessClosures };
