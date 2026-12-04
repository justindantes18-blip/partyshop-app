
function openClosureCalendar(fieldName) {
  if (document.getElementById('closure-calendar')) return;
  const form = document.getElementById('businessClosureForm');
  const input = form?.elements[fieldName];
  const today = window.BusinessAvailability.timing()?.today;
  if (!input || !today) return;
  const trigger = document.querySelector(`[data-closure-date="${fieldName}"]`);
  const dialog = document.createElement('dialog');
  dialog.id = 'closure-calendar';
  dialog.className = 'closure-calendar';
  dialog.setAttribute('aria-label', fieldName === 'start_date' ? 'Closed from' : 'Closed until');
  let selected = input.value || today;
  let month = new Date(`${selected.slice(0, 7)}-01T12:00:00`);
  const minimum = fieldName === 'end_date' && form.elements.start_date.value > today ? form.elements.start_date.value : today;
  const close = () => { dialog.close(); dialog.remove(); trigger?.focus(); };
  const render = () => {
    dialog.innerHTML = `<header><button type="button" data-month="-1" aria-label="Previous month"><span class="material-symbols-rounded">chevron_left</span></button><strong>${month.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })}</strong><button type="button" data-month="1" aria-label="Next month"><span class="material-symbols-rounded">chevron_right</span></button></header>
      <div class="closure-calendar-weekdays" aria-hidden="true">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day => `<span>${day}</span>`).join('')}</div>
      <div class="closure-calendar-grid">${PartyCalendar.monthDays(month.getFullYear(), month.getMonth()).map(cell => {
        if (!cell) return '<span></span>';
        const closed = configuredBusinessClosures.some(row => row.is_active && cell.value >= row.start_date && cell.value <= row.end_date);
        const inRange = cell.value >= form.elements.start_date.value && cell.value <= form.elements.end_date.value;
        return `<button type="button" data-day="${cell.value}" class="${cell.value === selected ? 'is-selected' : ''} ${inRange ? 'is-range' : ''} ${closed ? 'is-closed' : ''}" ${cell.value < minimum ? 'disabled' : ''} aria-pressed="${cell.value === selected}" aria-label="${cell.value}${closed ? ', already closed' : ''}">${cell.day}</button>`;
      }).join('')}</div><footer><span>Underlined dates are already closed.</span><button type="button" data-close>Close</button></footer>`;
    dialog.querySelector(`[data-day="${selected}"]:not(:disabled)`)?.focus();
  };
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-close')) return close();
    if (button.dataset.month) { month = new Date(month.getFullYear(), month.getMonth() + Number(button.dataset.month), 1); render(); return; }
    if (button.dataset.day) {
      input.value = button.dataset.day;
      if (fieldName === 'start_date' && (!form.elements.end_date.value || form.elements.end_date.value < input.value)) form.elements.end_date.value = input.value;
      syncClosureDateLabels();
      close();
    }
  });
  dialog.addEventListener('keydown', event => {
    const value = event.target.dataset.day;
    if (!value) return;
    const date = new Date(`${value}T12:00:00`);
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -date.getDay(), End: 6 - date.getDay() };
    if (event.key in offsets) date.setDate(date.getDate() + offsets[event.key]);
    else if (event.key === 'PageUp' || event.key === 'PageDown') date.setMonth(date.getMonth() + (event.key === 'PageUp' ? -1 : 1), 1);
    else return;
    event.preventDefault();
    selected = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    if (selected < minimum) selected = minimum;
    month = new Date(`${selected.slice(0,7)}-01T12:00:00`);
    render();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  document.body.append(dialog);
  render();
  dialog.showModal();
  dialog.querySelector(`[data-day="${selected}"]:not(:disabled), [data-day]:not(:disabled)`)?.focus();
}
