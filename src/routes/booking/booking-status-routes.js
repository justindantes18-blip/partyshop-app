const express =
  require("express");

const {
  dbQuery
} = require(
  "../../database/query"
);

const {
  requireBackOffice
} = require(
  "../../middleware/auth"
);

const bookingStatusRoutes =
  express.Router();

bookingStatusRoutes.put(
  "/bookings/:id/status",
  requireBackOffice,
  async (req, res) => {
    const bookingId =
      Number(
        req.params.id || 0
      );

    const newStatus =
      String(
        req.body.status || ""
      )
        .trim()
        .toLowerCase();

    if (
      !Number.isInteger(bookingId) ||
      bookingId <= 0
    ) {
      return res
        .status(400)
        .json({
          message:
            "Invalid booking id."
        });
    }

    /*
     * Cancellation must use the dedicated
     * cancellation review/approval flow.
     *
     * That flow is responsible for:
     * - restoring applicable stock
     * - setting the Booking to cancelled
     * - releasing event-date reservations
     */
    if (
      newStatus === "cancelled"
    ) {
      return res
        .status(409)
        .json({
          message:
            "Bookings must be cancelled through the cancellation review and approval process."
        });
    }

    if (newStatus === "completed") {
      return res
        .status(409)
        .json({
          message:
            "Bookings must be completed through the fulfillment review action."
        });
    }

    if (
      ![
        "awaiting_payment",
        "pending",
        "confirmed"
      ].includes(newStatus)
    ) {
      return res
        .status(400)
        .json({
          message:
            "Invalid status."
        });
    }

    try {
      const rows =
        await dbQuery(
          `SELECT
             id,
             status
           FROM bookings
           WHERE id = ?
           LIMIT 1`,
          [
            bookingId
          ]
        );

      if (!rows.length) {
        return res
          .status(404)
          .json({
            message:
              "Booking not found."
          });
      }

      const currentStatus =
        String(
          rows[0].status || ""
        )
          .trim()
          .toLowerCase();

      /*
       * A cancelled Booking has already had
       * its event-date reservation released.
       *
       * Do not allow this generic route to
       * reactivate it without safely reserving
       * its dates again.
       */
      if (
        currentStatus ===
        "cancelled"
      ) {
        return res
          .status(409)
          .json({
            message:
              "A cancelled booking cannot be reactivated through the status endpoint."
          });
      }

      if (currentStatus === "completed") {
        return res
          .status(409)
          .json({
            message:
              "A completed Booking cannot be reopened through the generic status endpoint."
          });
      }

      await dbQuery(
        `UPDATE bookings
         SET status = ?
         WHERE id = ?`,
        [
          newStatus,
          bookingId
        ]
      );

      return res.json({
        message:
          "Booking status updated successfully.",

        status:
          newStatus
      });
    } catch (error) {
      return res
        .status(500)
        .json({
          message:
            "Unable to update the booking status right now."
        });
    }
  }
);

module.exports = {
  bookingStatusRoutes
};
