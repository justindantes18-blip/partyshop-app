(function initializeBackofficeRealtime(global) {
  const client = global.PartyShopRealtime?.createClient({
    eventNames: global.PartyShopRealtime?.BACKOFFICE_EVENT_NAMES
  });
  const dirtyFeatures = new Set();

  global.BackofficeRealtimeInvalidation = Object.freeze({
    mark(...features) {
      features.filter(Boolean).forEach(feature => dirtyFeatures.add(String(feature)));
    },
    clear(...features) {
      features.filter(Boolean).forEach(feature => dirtyFeatures.delete(String(feature)));
    },
    isDirty(feature) {
      return dirtyFeatures.has(String(feature || ""));
    },
    reset() {
      dirtyFeatures.clear();
    }
  });

  global.startBackofficeRealtime = userId =>
    client?.start(`backoffice:${Number(userId || 0)}`);

  global.stopBackofficeRealtime = () => client?.stop();
})(window);
