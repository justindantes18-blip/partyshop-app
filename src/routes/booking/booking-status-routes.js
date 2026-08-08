const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const bookingStatusRoutes =
  express.Router();

bookingStatusRoutes.put(
  "/bookings/:id/status",
  requireBackOffice,
  (req, res) => {
    const { id } = req.params;

    const newStatus = String(
      req.body.status || ""
    ).toLowerCase();

    if (
      ![
        "awaiting_payment",
        "pending",
        "confirmed",
        "completed",
        "cancelled"
      ].includes(newStatus)
    ) {
      return res
        .status(400)
        .json({
          message:
            "Invalid status"
        });
    }

    db.query(
      `UPDATE bookings
       SET
         status = ?,

         stock_deducted =
           CASE
             WHEN ? = 'cancelled'
               THEN 0
             ELSE stock_deducted
           END

       WHERE id = ?`,
      [
        newStatus,
        newStatus,
        id
      ],
      (updateError, result) => {
        if (updateError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to update the booking status right now."
            });
        }

        if (
          !result.affectedRows
        ) {
          return res
            .status(404)
            .json({
              message:
                "Booking not found"
            });
        }

        return res.json({
          message:
            "Booking status updated successfully. Rental stock is computed from active reservations.",

          stock_restored: false
        });
      }
    );
  }
);

module.exports = {
  bookingStatusRoutes
};