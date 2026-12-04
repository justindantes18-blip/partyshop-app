(function (root) {
  function monthDays(year, month) {
    const cells = Array.from({ length: new Date(year, month, 1).getDay() }, () => null);
    for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day++) {
      cells.push({ day, value: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}` });
    }
    return cells;
  }
  root.PartyCalendar = Object.freeze({ monthDays });
  if (typeof module !== 'undefined') module.exports = { monthDays };
})(globalThis);
