const express = require("express");

const {
  PUBLIC_DIR,
  UPLOADS_DIR
} = require("../config/paths");

const uploadedFilesMiddleware =
  express.static(UPLOADS_DIR, {
    dotfiles: "deny",
    index: false,
    fallthrough: true,

    setHeaders: (res) => {
      res.setHeader(
        "Cross-Origin-Resource-Policy",
        "same-origin"
      );
    }
  });

const publicFilesMiddleware =
  express.static(PUBLIC_DIR);

module.exports = {
  uploadedFilesMiddleware,
  publicFilesMiddleware
};