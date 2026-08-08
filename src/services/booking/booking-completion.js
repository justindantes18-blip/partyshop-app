const {
  dbQuery
} = require("../../database/query");

const {
  logServerError
} = require("../../utils/shared/logger");

function createAutomaticBookingCompletion({
  logAdminActivity
} = {}) {
  if (
    typeof logAdminActivity !==
    "function"
  ) {
    throw new TypeError(
      "logAdminActivity must be a function."
    );
  }

  return async function runAutomaticBookingCompletion() {
    try {
      const result = await dbQuery(`
        UPDATE bookings
        SET status = 'completed'
        WHERE status = 'confirmed'
          AND LOWER(payment_status) = 'paid'
          AND DATE(
            COALESCE(
              event_end_date,
              event_date
            )
          ) < CURDATE()
          AND (
            return_status = 'returned'
            OR rental_return_date IS NULL
            OR rental_return_date = ''
          )
      `);

      const affected = Number(
        result?.affectedRows || 0
      );

      if (affected > 0) {
        logAdminActivity({
          admin_name: "System",
          action_type: "edit",
          module: "bookings",

          details:
            `Automatic booking completion processed ` +
            `${affected} booking(s).`
        });
      }
    } catch (error) {
      logServerError(
        "complete eligible bookings automatically",
        error
      );
    }
  };
}

module.exports = {
  createAutomaticBookingCompletion
};