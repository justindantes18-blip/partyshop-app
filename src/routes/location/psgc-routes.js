const express = require("express");

const {
  psgcDirectory
} = require("../../services/location/psgc-directory");

function createPsgcRoutes({ directory = psgcDirectory } = {}) {
  const router = express.Router();

  router.get("/locations/psgc", (req, res) => {
    if (!directory.available) {
      return res.status(503).json({
        message: "The official PSGC location directory is temporarily unavailable.",
        code: "PSGC_DIRECTORY_UNAVAILABLE",
        reference: directory.reference
      });
    }

    const level = String(req.query.level || "").trim().toLowerCase();
    if (!["province", "city", "barangay"].includes(level)) {
      return res.status(400).json({ message: "A valid PSGC location level is required." });
    }
    const parentCode = String(req.query.parent_code || "").trim();
    if (level !== "province" && !/^\d{10}$/.test(parentCode)) {
      return res.status(400).json({ message: "A valid parent PSGC code is required." });
    }
    const query = String(req.query.q || "").replace(/\s+/g, " ").trim().slice(0, 80);
    return res.json({
      level,
      parent_code: level === "province" ? null : parentCode,
      reference: directory.reference,
      options: directory.list(level, { parentCode, query, limit: 50 })
        .map(({ code, name }) => ({ code, name }))
    });
  });

  return router;
}

module.exports = {
  createPsgcRoutes
};
