"use strict";

function getPublicAppUrl(environment = process.env) {
  const configured = [environment.APP_BASE_URL, environment.BASE_URL]
    .map(value => String(value || "").trim()).find(Boolean);
  const production = environment.NODE_ENV === "production";
  if (!configured && production) throw new Error("APP_BASE_URL is required in production.");
  let url;
  try { url = new URL(configured || "http://localhost:5000"); }
  catch { throw new Error("APP_BASE_URL must be a valid website origin."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.hostname.includes("*") || !/^\/*$/.test(url.pathname)
      || (url.protocol !== "https:" && !(url.protocol === "http:" && local && !production))
      || (production && local)) {
    throw new Error("APP_BASE_URL must be an HTTPS website origin (HTTP loopback is allowed in development).");
  }
  return url.origin;
}

module.exports = { getPublicAppUrl };
