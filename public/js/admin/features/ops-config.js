// Shared operational shop configuration loading, rendering, and form handling.

async function loadSettings() {
  const data = await fetchFirstAvailable([API.settings], null);
  appState.data.settings = data || null;
  renderSettings();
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
  const updatedAt = firstValue(settings, ["updated_at", "updatedAt"], "");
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
      </div>
      <div class="form-actions">
        <button type="button" class="btn-ghost" id="settingsResetBtn">Reset</button>
        <button type="submit" class="btn-primary"><span class="material-symbols-rounded">save</span>Save Settings</button>
      </div>
    </form>
  `;
  if (preview) {
    const rows = [
      ["Theme", currentTheme === "light" ? "Light Mode" : "Dark Mode"],
      ["Shop Name", shopName || "—"],
      ["Contact Email", contactEmail || "—"],
      ["Phone", phone || "—"],
      ["Address", address || "—"],
      ["Last Updated", updatedAt ? `${formatDate(updatedAt)}${formatTime(updatedAt) ? ` ${formatTime(updatedAt)}` : ""}` : "Not updated yet"],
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
    address: String(form.elements.address?.value || "").trim(),
  };

  if (!payload.shop_name || !payload.contact_email) {
    showToast("Shop name and contact email are required.", "error");
    return;
  }

  try {
    const data = await fetchJson(API.settings, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    appState.data.settings = data?.settings || data || payload;
    showToast("Shop settings saved successfully.", "success");
    await loadSettings();
  } catch (error) {
    showToast(error.message || "Unable to save shop settings.", "error");
  }
}

function setupSettingsForm() {
  document.addEventListener("submit", (event) => {
    if (event.target.id === "shopSettingsForm") saveShopSettings(event);
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("#settingsResetBtn")) renderSettings();
    const themeChoice = event.target.closest("[data-theme-choice]");
    if (themeChoice) {
      applyTheme(themeChoice.dataset.themeChoice || "dark");
      return;
    }
  });
}
