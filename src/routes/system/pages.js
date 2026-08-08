const express = require("express");
const path = require("path");

const {
  PUBLIC_DIR
} = require("../../config/paths");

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

module.exports = {
  pageRoutes
};