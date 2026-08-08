const express = require("express");

const db = require("../../../db");

const {
  requireAuth,
  requireSelf
} = require("../../middleware/auth");

const {
  secureSingleImageUpload
} = require("../../middleware/uploads");

const profileRoutes =
  express.Router();

profileRoutes.put(
  "/profile/:id",
  requireAuth,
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
      phone,
      address,
      remove_profile_image
    } = req.body;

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

module.exports = {
  profileRoutes
};