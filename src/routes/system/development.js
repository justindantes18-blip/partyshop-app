const express = require("express");

const db = require("../../../db");

const developmentRoutes =
  express.Router();

developmentRoutes.get(
  "/test",
  (req, res) => {
    res.json({
      message: "Backend is working"
    });
  }
);

developmentRoutes.get(
  "/test-db",
  (req, res) => {
    db.query(
      "SELECT 1",
      (error) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Database connectivity test failed."
            });
        }

        return res.json({
          message: "Database connected "
        });
      }
    );
  }
);

module.exports = {
  developmentRoutes
};