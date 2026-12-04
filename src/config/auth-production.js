"use strict";

const { getPublicAppUrl } = require("../utils/auth/public-url");
const { getFaceVerifierConfig } = require("../services/auth/face-verification-service");

function validateProductionAuthConfiguration(environment = process.env) {
  if (environment.NODE_ENV !== "production") return;
  getPublicAppUrl(environment);
  getFaceVerifierConfig(environment);
  for (const name of ["SESSION_SECRET", "EMAIL_USER", "EMAIL_PASS"]) {
    if (!String(environment[name] || "").trim()) throw new Error(`${name} is required in production.`);
  }
  if (environment.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new Error("TLS certificate verification must remain enabled.");
  }
}

module.exports = { validateProductionAuthConfiguration };
