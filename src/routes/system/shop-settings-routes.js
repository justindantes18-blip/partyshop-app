const express = require("express");

const db = require("../../../db");

const {
  requireBackOffice
} = require("../../middleware/auth");

const shopSettingsRoutes =
  express.Router();

shopSettingsRoutes.get(
  "/shop-settings",
  (req, res) => {
    db.query(
      `SELECT
         shop_name,
         contact_email,
         phone,
         address
       FROM shop_settings
       ORDER BY id ASC
       LIMIT 1`,
      (error, results) => {
        if (error) {
          return res
            .status(500)
            .json({
              message:
                "Unable to load shop settings right now."
            });
        }

        if (
          results.length === 0
        ) {
          return res
            .status(404)
            .json({
              message:
                "Shop settings not found"
            });
        }

        return res.json(
          results[0]
        );
      }
    );
  }
);

shopSettingsRoutes.put(
  "/shop-settings",
  requireBackOffice,
  (req, res) => {
    const {
      shop_name,
      contact_email,
      phone,
      address
    } = req.body;

    if (
      !shop_name ||
      !contact_email
    ) {
      return res
        .status(400)
        .json({
          message:
            "Shop name and contact email are required"
        });
    }

    db.query(
      `SELECT id
       FROM shop_settings
       ORDER BY id ASC
       LIMIT 1`,
      (findError, rows) => {
        if (findError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to save the settings right now."
            });
        }

        const values = [
          shop_name,
          contact_email,
          phone || null,
          address || null
        ];

        const finish = () => {
          db.query(
            `SELECT *
             FROM shop_settings
             ORDER BY id ASC
             LIMIT 1`,
            (
              fetchError,
              results
            ) => {
              if (fetchError) {
                return res
                  .status(500)
                  .json({
                    message:
                      "Unable to save the settings right now."
                  });
              }

              return res.json({
                message:
                  "Shop settings saved successfully",

                settings:
                  results[0]
              });
            }
          );
        };

        if (!rows.length) {
          db.query(
            `INSERT INTO shop_settings
             (
               shop_name,
               contact_email,
               phone,
               address
             )
             VALUES (?, ?, ?, ?)`,
            values,
            (insertError) => {
              if (insertError) {
                return res
                  .status(500)
                  .json({
                    message:
                      "Unable to save the settings right now."
                  });
              }

              finish();
            }
          );

          return;
        }

        db.query(
          `UPDATE shop_settings
           SET
             shop_name = ?,
             contact_email = ?,
             phone = ?,
             address = ?
           WHERE id = ?`,
          [
            ...values,
            rows[0].id
          ],
          (updateError) => {
            if (updateError) {
              return res
                .status(500)
                .json({
                  message:
                    "Unable to save the settings right now."
                });
            }

            finish();
          }
        );
      }
    );
  }
);

module.exports = {
  shopSettingsRoutes
};