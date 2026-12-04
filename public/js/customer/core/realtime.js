(function initializeCustomerRealtime(global) {
  const client = global.PartyShopRealtime?.createClient();
  const dirtyFeatures = new Set();
  let currentPage = "dashboard";

  global.CustomerRealtimeInvalidation = Object.freeze({
    mark(...features) {
      features.filter(Boolean).forEach(feature => dirtyFeatures.add(String(feature)));
    },
    clear(...features) {
      features.filter(Boolean).forEach(feature => dirtyFeatures.delete(String(feature)));
    },
    isDirty(feature) {
      return dirtyFeatures.has(String(feature || ""));
    },
    setCurrentPage(page) {
      currentPage = String(page || "");
    },
    isPageActive(page) {
      return currentPage === String(page || "");
    },
    reset() {
      dirtyFeatures.clear();
      currentPage = "dashboard";
    }
  });

  global.startCustomerRealtime = customerId =>
    client?.start(`customer:${Number(customerId || 0)}`);

  global.stopCustomerRealtime = () => client?.stop();
})(window);
