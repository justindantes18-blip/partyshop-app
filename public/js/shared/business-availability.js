(function initializeBusinessAvailability(global) {
  const ranges = new Map();
  let clock = null;
  let generation = 0;
  const stamp = () => global.performance.now();
  const notice = "Bookings must be made at least 4 hours before the event start time. Please select a later schedule.";
  const unavailable = "Schedule availability is being refreshed. Please try again.";
  function timing() {
    if (!clock) return null;
    const serverNow = clock.utc + Math.max(0, stamp() - clock.received);
    const earliest = Math.ceil((serverNow + 240 * 60000) / 60000) * 60000;
    const local = new Date(earliest + 8 * 3600000).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 16), today: new Date(serverNow + 8 * 3600000).toISOString().slice(0, 10) };
  }
  function accept(data) {
    const utc = Date.parse(data?.server_now);
    if (!Number.isFinite(utc)) return;
    clock = { utc, received: stamp() };
    for (const [key, row] of ranges) {
      if (stamp() - row.received >= 60000 || (row.start_date <= data.end_date && row.end_date >= data.start_date)) ranges.delete(key);
    }
    if (data.start_date && data.end_date) ranges.set(`${data.start_date}:${data.end_date}`, { ...data, received: stamp() });
  }
  async function load(start, end = start, { force = false } = {}) {
    const key = `${start}:${end}`;
    const cached = ranges.get(key);
    if (!force && cached && stamp() - cached.received < 30000) return cached;
    const version = generation;
    const response = await fetch(`/api/shop-settings/availability?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}`, { credentials: "same-origin", cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || unavailable);
    if (generation !== version) return load(start, end, { force: true });
    accept(data);
    return data;
  }
  function covering(start, end = start) {
    return [...ranges.values()].find(row => row.start_date <= start && row.end_date >= end && stamp() - row.received < 60000);
  }
  function closed(date) {
    return [...ranges.values()].some(row => (row.closures || []).some(closure => closure.start_date <= date && closure.end_date >= date));
  }
  function validate(start, time, end = start) {
    const minimum = timing();
    if (!minimum || !covering(start, end)) return { ok: false, message: unavailable };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) return { ok: false, message: "Select a valid event date and start time." };
    if (start < minimum.date || (start === minimum.date && time < minimum.time)) return { ok: false, message: notice };
    const overlap = covering(start, end).closures.some(row => row.start_date <= end && row.end_date >= start);
    return overlap ? { ok: false, message: "PartyShop is closed on the selected date. Please choose another available date." } : { ok: true, message: "" };
  }
  function disabledDates() {
    const dates = new Set();
    for (const row of ranges.values()) for (const closure of stamp() - row.received < 60000 ? row.closures || [] : []) {
      let value = closure.start_date < row.start_date ? row.start_date : closure.start_date;
      const last = closure.end_date > row.end_date ? row.end_date : closure.end_date;
      for (let count = 0; value <= last && count < 366; count += 1) {
        dates.add(value);
        value = new Date(Date.parse(`${value}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
      }
    }
    return [...dates];
  }
  function invalidate() {
    generation += 1;
    ranges.clear();
    document.dispatchEvent(new CustomEvent("partyshop:availability-invalidated"));
  }
  document.addEventListener("partyshop:realtime", event => { if (event.detail?.type === "business_closures.changed") invalidate(); });
  document.addEventListener("partyshop:realtime-resync", invalidate);
  global.addEventListener("focus", invalidate);

  global.BusinessAvailability = Object.freeze({ load, accept, timing, covering, closed, validate, disabledDates, invalidate });
})(window);
