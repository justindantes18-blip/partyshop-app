function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function createRoutingCache({
  maxEntries = 300,
  ttlMs = 15 * 60 * 1000,
  now = () => Date.now()
} = {}) {
  const maximum = positiveInteger(maxEntries, 300);
  const defaultTtl = positiveInteger(ttlMs, 15 * 60 * 1000);
  const entries = new Map();

  function removeExpired(currentTime = now()) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= currentTime) entries.delete(key);
    }
  }

  function get(key) {
    const cacheKey = String(key || "");
    if (!cacheKey) return undefined;
    const entry = entries.get(cacheKey);
    if (!entry) return undefined;
    if (entry.expiresAt <= now()) {
      entries.delete(cacheKey);
      return undefined;
    }
    entries.delete(cacheKey);
    entries.set(cacheKey, entry);
    return entry.value;
  }

  function set(key, value, entryTtlMs = defaultTtl) {
    const cacheKey = String(key || "");
    if (!cacheKey) return value;
    const lifetime = positiveInteger(entryTtlMs, defaultTtl);
    removeExpired();
    entries.delete(cacheKey);
    entries.set(cacheKey, {
      value,
      expiresAt: now() + lifetime
    });
    while (entries.size > maximum) {
      entries.delete(entries.keys().next().value);
    }
    return value;
  }

  function clear() {
    entries.clear();
  }

  return Object.freeze({
    get,
    set,
    clear,
    removeExpired,
    get size() {
      removeExpired();
      return entries.size;
    }
  });
}

module.exports = {
  createRoutingCache
};
