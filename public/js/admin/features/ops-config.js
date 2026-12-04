

const SERVICE_BOOKING_INTERVAL_OPTIONS = Object.freeze([
  { value: 60, label: "1 hour" },
  { value: 90, label: "1 hour 30 minutes" },
  { value: 120, label: "2 hours" },
  { value: 150, label: "2 hours 30 minutes" },
  { value: 180, label: "3 hours" }
]);

function serviceBookingIntervalValue(value) {
  const number = Number(value);
  return SERVICE_BOOKING_INTERVAL_OPTIONS.some(option => option.value === number)
    ? number
    : 60;
}

function serviceBookingIntervalLabel(value) {
  const normalizedValue = serviceBookingIntervalValue(value);
  return SERVICE_BOOKING_INTERVAL_OPTIONS.find(
    option => option.value === normalizedValue
  )?.label || "1 hour";
}

function canEditBusinessSchedulingConfiguration() {
  return ["owner", "admin"].includes(normalize(appState.adminUser?.role));
}

async function loadSettings() {
  const data = await fetchFirstAvailable([API.settings], null);
  appState.data.settings = data || null;
  renderSettings();
  await loadBusinessClosures();
  return data;
}

function renderSettings() {
  const box = $("#shopSettingsFields");
  const preview = $("#shopProfilePreview");
  if (!box) return;
  const settings = appState.data.settings || {};
  const currentTheme = document.documentElement?.dataset.theme || readStoredTheme();
  const shopName = firstValue(settings, ["shop_name", "name"], "");
  const contactEmail = firstValue(settings, ["contact_email", "email", "support_email"], "");
  const phone = firstValue(settings, ["phone", "contact_number"], "");
  const address = firstValue(settings, ["address", "location"], "");
  const serviceBookingInterval = serviceBookingIntervalValue(
    firstValue(settings, ["minimum_turnaround_minutes"], 60)
  );
  const canEditScheduling = canEditBusinessSchedulingConfiguration();
  const updatedAt = firstValue(settings, ["updated_at", "updatedAt"], "");
  const teams = Array.isArray(appState.data.serviceTeams)
    ? appState.data.serviceTeams
    : [];

  box.innerHTML = `
    <form id="shopSettingsForm" class="management-form">
      <section class="settings-section">
        <div class="settings-section-head">
          <div>
            <h4>Appearance</h4>
            <p>Choose the management console theme used across the login page and dashboard.</p>
          </div>
        </div>
        <input type="hidden" id="settingsThemeInput" value="${esc(currentTheme)}">
        <div class="theme-segmented-control" role="group" aria-label="Theme preference">
          <button type="button" class="theme-option${currentTheme === "dark" ? " is-active" : ""}" data-theme-choice="dark" aria-pressed="${currentTheme === "dark" ? "true" : "false"}">
            <span class="material-symbols-rounded">dark_mode</span>
            <span>Dark Mode</span>
          </button>
          <button type="button" class="theme-option${currentTheme === "light" ? " is-active" : ""}" data-theme-choice="light" aria-pressed="${currentTheme === "light" ? "true" : "false"}">
            <span class="material-symbols-rounded">light_mode</span>
            <span>Light Mode</span>
          </button>
        </div>
      </section>

      <div class="management-form-grid">
        <label>Shop Name<input name="shop_name" required value="${esc(shopName)}"></label>
        <label>Contact Email<input name="contact_email" type="email" required value="${esc(contactEmail)}"></label>
        <label>Phone<input name="phone" value="${esc(phone)}"></label>
        <label class="wide">Address<textarea name="address" rows="3">${esc(address)}</textarea></label>
        <label class="wide"><span class="field-label-text">Time Between Service Bookings</span><select name="minimum_turnaround_minutes"${canEditScheduling ? "" : " disabled aria-disabled=\"true\""}>${SERVICE_BOOKING_INTERVAL_OPTIONS.map(option => `<option value="${option.value}"${option.value === serviceBookingInterval ? " selected" : ""}>${esc(option.label)}</option>`).join("")}</select><small>Minimum buffer required between bookings assigned to the same Service Team.</small>${canEditScheduling ? "" : "<small>View only. An Owner or Admin can change this setting.</small>"}</label>
      </div>
      <div class="form-actions">
        <button type="button" class="btn-ghost" id="settingsResetBtn">Reset</button>
        <button type="submit" class="btn-primary"><span class="material-symbols-rounded">save</span>Save Settings</button>
      </div>
    </form>

    ${renderBusinessClosureSettings()}
    <section class="settings-section service-team-settings">
      <div class="settings-section-head">
        <div><h4>Service Teams</h4><p>Configure how many teams are available for each business-defined service type.</p></div>
      </div>
      <form id="serviceTeamsForm" class="management-form">
        <div class="service-team-admin-list">
          ${teams.length ? teams.map(team => `<label class="service-team-admin-card"><span><strong>${esc(team.team_name)}</strong></span><span class="service-team-count"><small>Available Teams</small><input type="number" min="1" max="10000" step="1" required data-service-team-count="${esc(team.id)}" value="${esc(team.available_team_count)}"${canEditScheduling ? "" : " disabled aria-disabled=\"true\""}></span></label>`).join("") : `<p class="muted-text">Service Teams are temporarily unavailable.</p>`}
        </div>
        ${canEditScheduling && teams.length ? `<div class="form-actions"><button type="submit" class="btn-primary"><span class="material-symbols-rounded">save</span>Save Service Teams</button></div>` : ""}
      </form>
    </section>

  `;

  if (preview) {
    const rows = [
      ["Theme", currentTheme === "light" ? "Light Mode" : "Dark Mode"],
      ["Shop Name", shopName || "—"],
      ["Contact Email", contactEmail || "—"],
      ["Phone", phone || "—"],
      ["Address", address || "—"],
      ["Time Between Service Bookings", serviceBookingIntervalLabel(serviceBookingInterval)],
      ["Last Updated", updatedAt ? `${formatDate(updatedAt)}${formatTime(updatedAt) ? ` ${formatTime(updatedAt)}` : ""}` : "Not updated yet"]
    ];
    preview.innerHTML = rows.map(([label, value]) => `<p><span class="material-symbols-rounded">chevron_right</span><strong>${esc(label)}:</strong> ${esc(value)}</p>`).join("");
  }
}

async function saveShopSettings(event) {
  event.preventDefault();
  const form = event.target;
  const payload = {
    shop_name: String(form.elements.shop_name?.value || "").trim(),
    contact_email: String(form.elements.contact_email?.value || "").trim(),
    phone: String(form.elements.phone?.value || "").trim(),
    address: String(form.elements.address?.value || "").trim()
  };

  if (canEditBusinessSchedulingConfiguration()) {
    payload.minimum_turnaround_minutes = Number(
      form.elements.minimum_turnaround_minutes?.value || 60
    );
  }

  if (!payload.shop_name || !payload.contact_email) {
    showToast("Shop name and contact email are required.", "error");
    return;
  }

  try {
    const data = await fetchJson(API.settings, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    appState.data.settings = data?.settings || data || payload;
    showToast("Shop settings saved successfully.", "success");
    await loadSettings();
  } catch (error) {
    showToast(error.message || "Unable to save shop settings.", "error");
  }
}

async function saveServiceTeams(event) {
  event.preventDefault();
  if (!canEditBusinessSchedulingConfiguration()) {
    showToast("Only an Owner or Admin can change Service Team configuration.", "error");
    return;
  }

  const changes = [...event.target.querySelectorAll("[data-service-team-count]")].map(input => ({
    id: Number(input.dataset.serviceTeamCount),
    available_team_count: Number(input.value)
  }));
  if (changes.some(change =>
    !Number.isInteger(change.id) || change.id < 1 ||
    !Number.isInteger(change.available_team_count) ||
    change.available_team_count < 1 || change.available_team_count > 10000
  )) {
    showToast("Available Teams must be a whole number from 1 to 10,000.", "error");
    return;
  }

  try {
    await Promise.all(changes.map(change => fetchJson(
      `${API.serviceTeams}/${encodeURIComponent(change.id)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ available_team_count: change.available_team_count })
      }
    )));
    await Promise.all([loadServiceTeams(), loadInventoryAndServices()]);
    renderSettings();
    showToast("Service Team configuration saved successfully.", "success");
  } catch (error) {
    showToast(error.message || "Unable to save Service Team configuration.", "error");
  }
}

function setupSettingsForm() {
  document.addEventListener("submit", event => {
    if (event.target.id === "shopSettingsForm") saveShopSettings(event);
    if (event.target.id === "serviceTeamsForm") saveServiceTeams(event);
    if (event.target.id === "businessClosureForm") saveBusinessClosure(event);
  });
  document.addEventListener("click", event => {
    if (event.target.closest("#settingsResetBtn")) { renderSettings(); loadBusinessClosures(); }
    if (event.target.closest("#closureResetBtn")) resetBusinessClosureForm();
    const dateButton = event.target.closest("[data-closure-date]");
    if (dateButton) openClosureCalendar(dateButton.dataset.closureDate);
    const closureAction = event.target.closest("[data-closure-edit], [data-closure-deactivate]");
    if (closureAction) editBusinessClosure(Number(closureAction.dataset.closureEdit || closureAction.dataset.closureDeactivate), Boolean(closureAction.dataset.closureDeactivate));
    const themeChoice = event.target.closest("[data-theme-choice]");
    if (themeChoice) {
      applyTheme(themeChoice.dataset.themeChoice || "dark");
    }
  });
}

let configuredBusinessClosures = [];
let businessClosureListVersion = 0;
let businessClosureLoadPromise = null;
let businessClosureRefreshTimer = null;
function closureDateLabel(value) {
  return value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : "Choose date";
}
function syncClosureDateLabels() {
  const form = $("#businessClosureForm");
  if (!form) return;
  for (const name of ["start_date", "end_date"]) {
    form.querySelector(`[data-closure-date="${name}"] span`).textContent = closureDateLabel(form.elements[name].value);
  }
}
function renderBusinessClosureSettings() {
  return `<section class="settings-section business-closure-settings">
    <div class="settings-section-head"><div><h4>Shop Closed Dates</h4><p>Choose dates when PartyShop will not accept new event bookings.</p></div></div>
    ${canEditBusinessSchedulingConfiguration() ? `<form id="businessClosureForm" class="management-form">
      <input type="hidden" name="closure_id"><input type="hidden" name="is_active" value="true"><div class="management-form-grid">
        ${[["start_date", "Closed from"], ["end_date", "Closed until"]].map(([name, label]) => `<label>${label}<input type="hidden" name="${name}"><button type="button" class="closure-date-trigger" data-closure-date="${name}" aria-label="${label}"><span>Choose date</span><i class="material-symbols-rounded" aria-hidden="true">calendar_month</i></button></label>`).join("")}
        <label class="wide">Reason for closing (optional)<input name="reason" maxlength="255"><small>Visible only to staff, admins, and owners.</small></label>
      </div><p class="muted-text">Selecting a start date also selects that day as the end date. Choose a later end date for a longer closure.</p>
      <div class="form-actions"><button type="button" class="btn-ghost" id="closureResetBtn">Clear</button><button type="submit" class="btn-primary"><span class="material-symbols-rounded" aria-hidden="true">event_busy</span><span id="closureSaveLabel">Close Selected Dates</span></button></div>
      <p id="closureFormFeedback" role="status" aria-live="polite"></p>
    </form>` : '<p class="muted-text">View only. An Owner or Admin can manage closed dates.</p>'}
    <p class="muted-text">Current and upcoming closed dates</p>
    <div id="businessClosureList" class="business-closure-list" aria-live="polite"><p>Loading closed dates...</p></div>
  </section>`;
}
function loadBusinessClosures() {
  if (businessClosureLoadPromise) return businessClosureLoadPromise;
  const host = $("#businessClosureList");
  if (!host) return Promise.resolve();
  const version = ++businessClosureListVersion;
  const start = window.BusinessAvailability.timing()?.today || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  businessClosureLoadPromise = (async () => {
    try {
      const data = await fetchJson("/api/shop-settings/closures");
      if (version !== businessClosureListVersion || !host.isConnected) return;
      configuredBusinessClosures = data.closures || [];
      window.BusinessAvailability.accept({ ...data, closures: configuredBusinessClosures.filter(row => row.is_active) });
      const today = window.BusinessAvailability.timing()?.today || start;
      host.innerHTML = configuredBusinessClosures.length ? configuredBusinessClosures.map(row => `<article class="business-closure-card ${row.is_active ? "is-active" : "is-inactive"}"><div class="business-closure-info"><div class="business-closure-title-row"><strong class="business-closure-dates">${esc(closureDateLabel(row.start_date))}${row.end_date !== row.start_date ? ` to ${esc(closureDateLabel(row.end_date))}` : ""}</strong><span class="closure-status-badge ${row.is_active ? "is-closed" : "is-reopened"}">${row.is_active ? "Shop Closed" : "Reopened"}</span></div><p class="business-closure-meta">${row.reason ? esc(row.reason) : (row.is_active ? "New event bookings paused for selected dates." : "Dates reopened for new event bookings.")}</p></div>${canEditBusinessSchedulingConfiguration() && row.start_date >= today ? `<div class="form-actions business-closure-actions"><button type="button" class="btn-secondary closure-action-btn" data-closure-edit="${esc(row.id)}">Edit Dates</button>${row.is_active ? `<button type="button" class="btn-ghost closure-action-btn closure-reopen-btn" data-closure-deactivate="${esc(row.id)}">Reopen Dates</button>` : ""}</div>` : ""}</article>`).join("") : '<p class="muted-text">No current or upcoming closed dates.</p>';
    } catch (error) { if (version === businessClosureListVersion) host.textContent = error.message || "Unable to load closed dates."; }
  })().finally(() => { businessClosureLoadPromise = null; });
  return businessClosureLoadPromise;
}
function resetBusinessClosureForm() {
  const form = $("#businessClosureForm");
  form?.reset();
  if (form) form.elements.closure_id.value = "";
  if ($("#closureSaveLabel")) $("#closureSaveLabel").textContent = "Close Selected Dates";
  if ($("#closureFormFeedback")) $("#closureFormFeedback").textContent = "";
  syncClosureDateLabels();
}
function editBusinessClosure(id, deactivate = false) {
  if (!canEditBusinessSchedulingConfiguration()) return;
  const row = configuredBusinessClosures.find(value => Number(value.id) === id);
  const form = $("#businessClosureForm");
  if (!row || !form) return;
  form.elements.closure_id.value = row.id;
  form.elements.start_date.value = row.start_date;
  form.elements.end_date.value = row.end_date;
  form.elements.reason.value = row.reason || "";
  form.elements.is_active.value = deactivate ? "false" : "true";
  $("#closureSaveLabel").textContent = deactivate ? "Reopen Selected Dates" : "Save Date Changes";
  $("#closureFormFeedback").textContent = deactivate ? "Review the dates, then reopen them for new bookings." : "Editing closed dates.";
  syncClosureDateLabels();
  form.scrollIntoView({ block: "nearest", behavior: "smooth" });
  form.querySelector("[data-closure-date]").focus();
}
async function saveBusinessClosure(event) {
  event.preventDefault();
  if (!canEditBusinessSchedulingConfiguration()) return;
  const form = event.target;
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  if (!form.elements.start_date.value || !form.elements.end_date.value) {
    $("#closureFormFeedback").textContent = "Choose the dates to close.";
    return;
  }
  button.disabled = true;
  const id = form.elements.closure_id.value;
  try {
    const data = await fetchJson(`/api/shop-settings/closures${id ? `/${encodeURIComponent(id)}` : ""}`, {
      method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start_date: form.elements.start_date.value, end_date: form.elements.end_date.value, reason: form.elements.reason.value, is_active: form.elements.is_active.value === "true" })
    });
    resetBusinessClosureForm();
    $("#closureFormFeedback").textContent = data.message;
    showToast(data.message, "success");
    window.BusinessAvailability.invalidate();
  } catch (error) {
    $("#closureFormFeedback").textContent = error.message || "Unable to save closed dates.";
    showToast(error.message || "Unable to save closed dates.", "error");
  } finally { button.disabled = false; }
}
if (typeof document !== "undefined") document.addEventListener("partyshop:availability-invalidated", () => {
  if (!appState.adminUser || !$("#businessClosureList")) return;
  clearTimeout(businessClosureRefreshTimer);
  businessClosureRefreshTimer = setTimeout(async () => {
    if (businessClosureLoadPromise) await businessClosureLoadPromise;
    loadBusinessClosures();
  }, 200);
});
