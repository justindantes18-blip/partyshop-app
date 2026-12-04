"use strict";

const RP_NAME =
  String(process.env.PASSKEY_RP_NAME || "YUS Party Favors").trim();

function createPasskeyConfigs(environment = process.env) {
  const production = environment.NODE_ENV === "production";
  const productionOrigin = String(environment.PASSKEY_ORIGIN || "").trim();
  const productionRpID = String(environment.PASSKEY_RP_ID || "").trim();
  if ((production || productionOrigin || productionRpID) && !(productionOrigin && productionRpID)) {
    throw new Error("PASSKEY_ORIGIN and PASSKEY_RP_ID must both be configured.");
  }
  const configs = [
    {
      name: "production",
      rpID: productionRpID,
      origin: productionOrigin
    },
    ...(!production ? [
      {
        name: "local",
        rpID: String(environment.PASSKEY_LOCAL_RP_ID || "localhost").trim(),
        origin: String(environment.PASSKEY_LOCAL_ORIGIN || "http://localhost:5000").trim()
      },
      {
        name: "ngrok",
        rpID: String(environment.PASSKEY_NGROK_RP_ID || "").trim(),
        origin: String(environment.PASSKEY_NGROK_ORIGIN || "").trim()
      }
    ] : [])
  ].filter(config => config.rpID && config.origin);
  return configs.map(config => {
    let url;
    try { url = new URL(config.origin); }
    catch { throw new Error("Passkey origins must be valid website origins."); }
    const local = url.hostname === "localhost";
    const rpID = config.rpID.toLowerCase();
    if (url.username || url.password || url.search || url.hash || url.hostname.includes("*") || !/^\/*$/.test(url.pathname)
        || (url.protocol !== "https:" && !(url.protocol === "http:" && local && !production))
        || (production && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
        || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(rpID)
        || (url.hostname !== rpID && !url.hostname.endsWith(`.${rpID}`))) {
      throw new Error("Passkeys require an explicit HTTPS origin and matching RP ID (HTTP localhost is allowed in development).");
    }
    return { ...config, rpID, origin: url.origin };
  });
}

const PASSKEY_CONFIGS = createPasskeyConfigs();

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
  createPasskeyConfigs,
  RP_NAME,
  getPasskeyConfigForOrigin,
  getPasskeyConfigForRequest,
  getAllowedPasskeyOrigins
};
