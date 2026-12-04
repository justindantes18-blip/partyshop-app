const fs = require("fs");
const path = require("path");

const PSGC_REFERENCE = Object.freeze({
  version: "PSGC_2Q_2026",
  reference_date: "2026-06-30",
  source: "Philippine Statistics Authority",
  source_file: "PSGC-2Q-2026-Publication-Datafile.xlsx"
});

const DEFAULT_SNAPSHOT_PATH = path.resolve(
  __dirname,
  "../../../data/location/psgc-2q-2026.json"
);

function cleanName(value, maximum = 160) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maximum);
}

function cleanCode(value) {
  const code = String(value ?? "").trim();
  return /^\d{10}$/.test(code) ? code : "";
}

function normalizeEntries(entries, level) {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap(entry => {
    const code = cleanCode(entry?.code);
    const name = cleanName(entry?.name);
    if (!code || !name) return [];
    if (level === "province") return [{ code, name }];
    if (level === "city") {
      const provinceCode = cleanCode(entry?.province_code);
      return provinceCode ? [{ code, name, province_code: provinceCode }] : [];
    }
    const cityCode = cleanCode(entry?.city_code);
    const provinceCode = cleanCode(entry?.province_code);
    return cityCode && provinceCode ? [{ code, name, city_code: cityCode, province_code: provinceCode }] : [];
  });
}

function createPsgcDirectory({ snapshot = null, snapshotPath = DEFAULT_SNAPSHOT_PATH } = {}) {
  let source = snapshot;
  let loadError = null;
  if (!source) {
    try {
      source = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    } catch (error) {
      loadError = error;
      source = null;
    }
  }

  const provinces = normalizeEntries(source?.provinces, "province");
  const cities = normalizeEntries(source?.cities, "city");
  const barangays = normalizeEntries(source?.barangays, "barangay");
  const provincePresentationNames = [
    source?.metadata?.primary_service_area,
    ...(Array.isArray(source?.metadata?.scope) ? source.metadata.scope : [])
  ].map(name => cleanName(name).toLocaleLowerCase("en-PH")).filter(Boolean);
  const provincePresentationOrder = new Map(
    [...new Set(provincePresentationNames)].map((name, index) => [name, index])
  );
  const provinceByCode = new Map(provinces.map(item => [item.code, item]));
  const cityByCode = new Map(cities.map(item => [item.code, item]));
  const barangayByCode = new Map(barangays.map(item => [item.code, item]));
  const structurallyComplete = provinces.length > 0 && cities.length > 0 && barangays.length > 0 &&
    cities.every(item => provinceByCode.has(item.province_code)) &&
    barangays.every(item => cityByCode.has(item.city_code) && item.province_code === cityByCode.get(item.city_code).province_code);

  function list(level, { parentCode = "", query = "", limit = 50 } = {}) {
    if (!structurallyComplete) return [];
    const q = cleanName(query, 80).toLocaleLowerCase("en-PH");
    const parent = cleanCode(parentCode);
    const collection = level === "province"
      ? provinces
      : level === "city"
        ? cities.filter(item => item.province_code === parent)
        : level === "barangay"
          ? barangays.filter(item => item.city_code === parent)
          : [];
    return collection
      .filter(item => !q || item.name.toLocaleLowerCase("en-PH").includes(q))
      .slice()
      .sort((left, right) => {
        if (level === "province") {
          const fallback = Number.MAX_SAFE_INTEGER;
          const leftOrder = provincePresentationOrder.get(left.name.toLocaleLowerCase("en-PH")) ?? fallback;
          const rightOrder = provincePresentationOrder.get(right.name.toLocaleLowerCase("en-PH")) ?? fallback;
          if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        }
        return left.name.localeCompare(right.name, "en-PH");
      })
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 50)))
      .map(item => ({ ...item }));
  }

  function resolveHierarchy({ provinceCode, cityCode, barangayCode } = {}) {
    if (!structurallyComplete) return null;
    const province = provinceByCode.get(cleanCode(provinceCode));
    const city = cityByCode.get(cleanCode(cityCode));
    const barangay = barangayByCode.get(cleanCode(barangayCode));
    if (!province || !city || !barangay) return null;
    if (city.province_code !== province.code) return null;
    if (barangay.city_code !== city.code || barangay.province_code !== province.code) return null;
    return {
      province: { ...province },
      city: { ...city },
      barangay: { ...barangay }
    };
  }

  return Object.freeze({
    available: structurallyComplete,
    reference: Object.freeze({ ...PSGC_REFERENCE, ...(source?.metadata || {}) }),
    snapshotPath,
    loadError,
    list,
    resolveHierarchy
  });
}

const psgcDirectory = createPsgcDirectory();

module.exports = {
  PSGC_REFERENCE,
  DEFAULT_SNAPSHOT_PATH,
  cleanCode,
  createPsgcDirectory,
  psgcDirectory
};
