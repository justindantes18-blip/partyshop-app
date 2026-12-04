const nodemailer = require("nodemailer");

// Shared with the existing password-reset flow; retain its transport settings.
const transporter = nodemailer.createTransport({
  service: "gmail",
  disableFileAccess: true,
  disableUrlAccess: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

module.exports = { transporter };
