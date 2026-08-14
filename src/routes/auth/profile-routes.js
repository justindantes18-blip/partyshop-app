const express = require("express");

const db = require("../../../db");

const {
  requireAuth,
  requireCustomer,
  requireSelf
} = require("../../middleware/auth");

const {
  isValidPhone,
  normalizePhone
} = require("../../utils/shared/phone");

const {
  secureSingleImageUpload
} = require("../../middleware/uploads");

const profileRoutes =
  express.Router();

profileRoutes.put(
  [
    "/profile/me",
    "/profile/:id"
  ],
  requireAuth,
  (req, res, next) => {
    if (req.params.id === undefined) {
      req.params.id = String(
        req.authUser.id
      );
    }

    next();
  },
  requireSelf,
  secureSingleImageUpload(
    "profile_image"
  ),
  (req, res) => {
    const id = Number(
      req.authUser.id
    );

    const {
      full_name,
      email,
      phone: rawPhone,
      address,
      remove_profile_image
    } = req.body;

    const phone = normalizePhone(rawPhone);
    const role = String(req.authUser.role || "").trim().toLowerCase();

    if (
      !full_name ||
      !email ||
      !address
    ) {
      return res
        .status(400)
        .json({
          message:
            "Full name, email, and address are required"
        });
    }

    if ((role === "customer" || phone) && !isValidPhone(phone)) {
      return res.status(400).json({
        message: "Enter a valid phone number containing 7 to 15 digits."
      });
    }

    db.query(
      `SELECT id
       FROM users
       WHERE email = ?
         AND id <> ?`,
      [email, id],
      (
        checkError,
        checkResults
      ) => {
        if (checkError) {
          return res
            .status(500)
            .json({
              message:
                "Unable to update the profile right now."
            });
        }

        if (
          checkResults.length > 0
        ) {
          return res
            .status(400)
            .json({
              message:
                "Email is already used by another account"
            });
        }

        const nextProfileImage =
          req.file
            ? `/uploads/${req.file.filename}`
            : null;

        const wantsRemoveImage =
          String(
            remove_profile_image ||
              ""
          ) === "1";

        const imageSql = req.file
          ? ", profile_image = ?"
          : wantsRemoveImage
            ? ", profile_image = NULL"
            : "";

        const values = [
          full_name,
          email,
          phone || null,
          address || null
        ];

        if (req.file) {
          values.push(
            nextProfileImage
          );
        }

        values.push(id);

        db.query(
          `UPDATE users
           SET
             full_name = ?,
             email = ?,
             phone = ?,
             address = ?
             ${imageSql}
           WHERE id = ?`,
          values,
          (updateError) => {
            if (updateError) {
              return res
                .status(500)
                .json({
                  message:
                    "Unable to update the profile right now."
                });
            }

            db.query(
              `SELECT
                 id,
                 full_name,
                 email,
                 phone,
                 address,
                 profile_image,
                 role
               FROM users
               WHERE id = ?`,
              [id],
              (
                fetchError,
                results
              ) => {
                if (fetchError) {
                  return res
                    .status(500)
                    .json({
                      message:
                        "Unable to load the updated profile right now."
                    });
                }

                if (
                  results.length === 0
                ) {
                  return res
                    .status(404)
                    .json({
                      message:
                        "User not found"
                    });
                }

                return res.json({
                  message:
                    "Profile updated successfully",

                  user: results[0]
                });
              }
            );
          }
        );
      }
    );
  }
);

profileRoutes.patch(
  "/profile/me/phone",
  requireCustomer,
  (req, res) => {
    const id = Number(req.authUser.id);
    const phone = normalizePhone(req.body?.phone);

    if (!isValidPhone(phone)) {
      return res.status(400).json({
        message: "Enter a valid phone number containing 7 to 15 digits."
      });
    }

    db.query(
      `UPDATE users
       SET phone = ?
       WHERE id = ?
         AND role = 'customer'`,
      [phone, id],
      (updateError, result) => {
        if (updateError) {
          return res.status(500).json({
            message: "Unable to update the phone number right now."
          });
        }

        if (!Number(result.affectedRows || 0)) {
          return res.status(404).json({ message: "Customer account not found." });
        }

        db.query(
          `SELECT id, full_name, email, phone, address, profile_image, role
           FROM users
           WHERE id = ?
             AND role = 'customer'
           LIMIT 1`,
          [id],
          (fetchError, rows) => {
            if (fetchError || !rows.length) {
              return res.status(500).json({
                message: "Unable to load the updated profile right now."
              });
            }

            return res.json({
              message: "Phone number updated successfully.",
              user: rows[0]
            });
          }
        );
      }
    );
  }
);

module.exports = {
  profileRoutes
};
