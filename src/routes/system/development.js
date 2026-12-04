const express = require("express");

const {
  HeadObjectCommand,
  PutObjectCommand
} = require("@aws-sdk/client-s3");

const db = require("../../../db");

const {
  getB2BucketName,
  getB2Client
} = require("../../config/b2");

const {
  logServerError
} = require("../../utils/shared/logger");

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

developmentRoutes.get(
  "/test-b2",
  async (req, res) => {
    const key = "test/partyshop-test.txt";

    try {
      const client = getB2Client();
      const bucketName = getB2BucketName();

      await client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: "Backblaze B2 is connected to Party Shop!",
          ContentType: "text/plain"
        })
      );

      await client.send(
        new HeadObjectCommand({
          Bucket: bucketName,
          Key: key
        })
      );

      return res.json({
        success: true,
        message:
          "Backblaze B2 connection and upload successful",
        key
      });
    } catch (error) {
      logServerError(
        "test Backblaze B2 connection and upload",
        error
      );

      return res.status(500).json({
        success: false,
        message:
          "Backblaze B2 connection test failed."
      });
    }
  }
);

module.exports = {
  developmentRoutes
};
