const express = require("express");
const path = require("path");

const {
  PUBLIC_DIR
} = require("../../config/paths");

const {
  requireMediaUploader
} = require("../media/media-upload-routes");

const {
  requireCustomer
} = require("../../middleware/auth");

const pageRoutes = express.Router();

pageRoutes.get("/", (req, res) => {
  res.sendFile(
    path.join(
      PUBLIC_DIR,
      "index.html"
    )
  );
});

pageRoutes.get(
  "/admin",
  (req, res) => {
    res.sendFile(
      path.join(
        PUBLIC_DIR,
        "admin.html"
      )
    );
  }
);

pageRoutes.get(
  "/admin/customer-media",
  requireMediaUploader,
  (req, res) => {
    res.sendFile(
      path.join(
        PUBLIC_DIR,
        "admin.html"
      )
    );
  }
);

pageRoutes.get(
  "/my-media",
  requireCustomer,
  (req, res) => {
    res.sendFile(
      path.join(
        PUBLIC_DIR,
        "index.html"
      )
    );
  }
);

module.exports = {
  pageRoutes
};
