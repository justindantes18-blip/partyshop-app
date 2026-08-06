const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "../..");

module.exports = Object.freeze({
  PROJECT_ROOT,
  PUBLIC_DIR: path.join(PROJECT_ROOT, "public"),
  UPLOADS_DIR: path.join(PROJECT_ROOT, "uploads"),
  UPLOAD_STAGING_DIR: path.join(
    PROJECT_ROOT,
    ".upload-staging"
  )
});