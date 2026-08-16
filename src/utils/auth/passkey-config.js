"use strict";

const RP_NAME =
  String(process.env.PASSKEY_RP_NAME || "YUS Party Favors").trim();

const PASSKEY_CONFIGS = [
  {
    name: "local",
    rpID: String(
      process.env.PASSKEY_LOCAL_RP_ID || "localhost"
    ).trim(),
    origin: String(
      process.env.PASSKEY_LOCAL_ORIGIN || "http://localhost:5000"
    ).trim()
  },
  {
    name: "ngrok",
    rpID: String(
      process.env.PASSKEY_NGROK_RP_ID || ""
    ).trim(),
    origin: String(
      process.env.PASSKEY_NGROK_ORIGIN || ""
    ).trim()
  }
].filter(config => config.rpID && config.origin);

function normalizeOrigin(value) {
  return String(value || "")
    .trim()
    .replace(/\/+$/, "");
}

function getPasskeyConfigForOrigin(origin) {
  const normalizedOrigin = normalizeOrigin(origin);

  const config = PASSKEY_CONFIGS.find(
    item => normalizeOrigin(item.origin) === normalizedOrigin
  );

  if (!config) {
    return null;
  }

  return {
    rpName: RP_NAME,
    rpID: config.rpID,
    origin: normalizeOrigin(config.origin)
  };
}

function getPasskeyConfigForRequest(req) {
  const requestOrigin = normalizeOrigin(req?.get?.("origin"));

  if (!requestOrigin) {
    return null;
  }

  return getPasskeyConfigForOrigin(requestOrigin);
}

function getAllowedPasskeyOrigins() {
  return PASSKEY_CONFIGS.map(config =>
    normalizeOrigin(config.origin)
  );
}

module.exports = {
  RP_NAME,
  getPasskeyConfigForOrigin,
  getPasskeyConfigForRequest,
  getAllowedPasskeyOrigins
};