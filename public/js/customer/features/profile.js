function custSettings(){
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const user = getLoggedInCustomer() || {};
  const initial = String(user.full_name || user.email || "C").trim().charAt(0).toUpperCase() || "C";
  const hasProfileImage = !!getCustomerProfileImage(user);

  return `
    <div class="customer-settings-page">
      <div class="page-header customer-settings-header">
        <div>
          <h1>Settings</h1>
          <p>Manage your profile, security, and display preferences.</p>
        </div>
      </div>

      <div class="customer-settings-grid">
        <div class="customer-settings-main">
          <section class="customer-settings-card">
            <div class="customer-settings-card-head">
              <span class="customer-settings-icon material-symbols-rounded">person</span>
              <div>
                <h3>Profile Information</h3>
                <p>Keep your contact details ready for bookings, rentals, and orders.</p>
              </div>
            </div>

            <div class="customer-profile-photo-row">
              <div class="customer-profile-photo-preview" id="cs-profile-preview">
                ${hasProfileImage ? `<img src="${escHtml(getCustomerProfileImage(user))}" alt="${escHtml(user.full_name || "Customer")} profile photo">` : escHtml(initial)}
              </div>
              <div class="customer-profile-photo-actions">
                <input type="file" id="cs-profile-image" accept="image/*" hidden onchange="previewCustomerProfileImage(this)">
                <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('cs-profile-image')?.click()">
                  Change Photo
                </button>
                <button type="button" class="btn btn-ghost btn-sm ${hasProfileImage ? "" : "is-hidden"}" id="cs-remove-profile-image" onclick="removeCustomerProfileImagePreview()">
                  Remove Photo
                </button>
                <p class="customer-settings-help">Use a square JPG or PNG image for the cleanest crop.</p>
              </div>
            </div>

            <div class="customer-settings-form-grid">
              <div class="form-group customer-floating-field">
                <label class="form-label is-required" for="cs-name">Full Name</label>
                <input class="form-input" id="cs-name" placeholder=" " autocomplete="name">
              </div>
              <div class="form-group customer-floating-field">
                <label class="form-label is-required" for="cs-email">Email Address</label>
                <input class="form-input" type="email" id="cs-email" placeholder=" " autocomplete="email">
              </div>
              <div class="form-group customer-floating-field">
                <label class="form-label" for="cs-phone">Phone Number</label>
                <input class="form-input" placeholder=" " id="cs-phone" inputmode="numeric" autocomplete="tel" oninput="this.value=this.value.replace(/[^0-9+\\-\\s]/g,'').slice(0,11)">
              </div>
              <div class="form-group customer-settings-full customer-floating-field">
                <label class="form-label is-required" for="cs-address">Complete Address</label>
                <input id="cs-address" class="form-input" type="text" placeholder=" " autocomplete="street-address">
              </div>
            </div>

            <div class="customer-settings-actions">
              <button class="btn btn-primary" onclick="saveCustomerProfile()">Save Changes</button>
            </div>
          </section>

          <section class="customer-settings-card">
            <div class="customer-settings-card-head">
              <span class="customer-settings-icon material-symbols-rounded">lock</span>
              <div>
                <h3>Security</h3>
                <p>Update your password regularly to keep your account protected.</p>
              </div>
            </div>

            <div class="customer-settings-security-grid">
              <div class="form-group customer-floating-field customer-floating-password">
                <label class="form-label" for="cs-oldpw">Current Password</label>
                <div class="password-wrap customer-password-wrap">
                  <input class="form-input" type="password" id="cs-oldpw" placeholder=" " required maxlength="128" autocomplete="current-password">
                  <button type="button" class="eye-btn" onclick="togglePassword('cs-oldpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
                </div>
              </div>
              <div class="form-group customer-floating-field customer-floating-password">
                <label class="form-label" for="cs-newpw">New Password</label>
                <div class="password-wrap customer-password-wrap">
                  <input class="form-input" type="password" id="cs-newpw" placeholder=" " required minlength="8" maxlength="128" autocomplete="new-password">
                  <button type="button" class="eye-btn" onclick="togglePassword('cs-newpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
                </div>
              </div>
              <div class="form-group customer-floating-field customer-floating-password">
                <label class="form-label" for="cs-conpw">Confirm New Password</label>
                <div class="password-wrap customer-password-wrap">
                  <input class="form-input" type="password" id="cs-conpw" placeholder=" " required minlength="8" maxlength="128" autocomplete="new-password">
                  <button type="button" class="eye-btn" onclick="togglePassword('cs-conpw', this)" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
                </div>
              </div>
            </div>

            <p class="customer-settings-help">Use at least 8 characters with a mix of letters and numbers.</p>
            <div class="customer-settings-actions">
              <button type="button" class="btn btn-primary" id="customer-password-submit" onclick="changePassword()">Update Password</button>
            </div>
          </section>
        </div>

        <aside class="customer-settings-side">
          <section class="customer-settings-card customer-account-card">
            <div class="customer-account-avatar ${hasProfileImage ? "has-image" : ""}">
              ${hasProfileImage ? `<img src="${escHtml(getCustomerProfileImage(user))}" alt="${escHtml(user.full_name || "Customer")} profile photo">` : escHtml(initial)}
            </div>
            <div>
              <h3>${escHtml(user.full_name || "Customer")}</h3>
              <p>${escHtml(user.email || "No email saved")}</p>
              <span class="customer-account-role">Customer</span>
            </div>
          </section>

          <section class="customer-settings-card">
            <div class="customer-settings-card-head">
              <span class="customer-settings-icon material-symbols-rounded">palette</span>
              <div>
                <h3>Appearance</h3>
                <p>Choose your preferred display mode.</p>
              </div>
            </div>
            <div class="customer-theme-grid">
          <button type="button" class="theme-option ${!isDark ? 'active' : ''}" id="theme-light-btn" data-theme-option="light" onclick="setTheme('light')" aria-pressed="${!isDark ? 'true' : 'false'}">
                <div class="theme-preview theme-preview-light"></div>
                <span>Light Mode</span>
              </button>
          <button type="button" class="theme-option ${isDark ? 'active' : ''}" id="theme-dark-btn" data-theme-option="dark" onclick="setTheme('dark')" aria-pressed="${isDark ? 'true' : 'false'}">
                <div class="theme-preview theme-preview-dark"></div>
                <span>Dark Mode</span>
              </button>
            </div>
          </section>

          <section class="customer-settings-card">
            <div class="customer-settings-card-head">
              <span class="customer-settings-icon material-symbols-rounded">bolt</span>
              <div>
                <h3>Quick Actions</h3>
                <p>Jump back to records and planning tools.</p>
              </div>
            </div>
            <div class="customer-settings-quick-list">
              <button type="button" class="customer-settings-quick-btn" onclick="custNav('bookings')"><span class="material-symbols-rounded">event_note</span>View My Bookings</button>
              <button type="button" class="customer-settings-quick-btn" onclick="custNav('orders')"><span class="material-symbols-rounded">receipt_long</span>View My Orders</button>
              <button type="button" class="customer-settings-quick-btn" onclick="custNav('budget')"><span class="material-symbols-rounded">auto_awesome</span>Open AI Helper</button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  `;
}
async function saveCustomerProfile() {
  const user = getLoggedInCustomer();
  if (!user) {
    showCustomAlert("No logged in user found.", "Error");
    return;
  }

  const full_name = document.getElementById("cs-name")?.value.trim();
  const email = document.getElementById("cs-email")?.value.trim();
  const phone = document.getElementById("cs-phone")?.value.trim();
  const address = document.getElementById("cs-address")?.value.trim();
  const profileInput = document.getElementById("cs-profile-image");

  if (!full_name || !email || !address) {
    showCustomAlert("Full name, email, and address are required.", "Missing Fields");
    return;
  }

  try {
    const formData = new FormData();
    formData.append("full_name", full_name);
    formData.append("email", email);
    formData.append("phone", phone || "");
    formData.append("address", address);
    if (profileInput?.files?.[0]) {
      formData.append("profile_image", profileInput.files[0]);
    }
    if (window.customerProfileImageRemoveRequested) {
      formData.append("remove_profile_image", "1");
    }

    const response = await fetch(`/api/profile/${user.id}`, {
      method: "PUT",
      body: formData
    });

    const data = await response.json();

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      showCustomAlert(data.message || "Failed to update profile.", "Error");
      return;
    }

    setAuthenticatedCustomer(data.user);
    window.customerProfileImageRemoveRequested = false;

    switchView("customer", "dashboard");
    updateCustomerHeaderUI();

    showCustomAlert("Profile updated successfully.", "Success");
  } catch (error) {
    console.error("Profile update error:", error);
    showCustomAlert("Something went wrong while updating profile.", "Error");
  }
}

function previewCustomerProfileImage(input) {
  const file = input?.files?.[0];
  if (!file) return;

  if (!file.type || !file.type.startsWith("image/")) {
    input.value = "";
    showCustomAlert("Please choose an image file.", "Invalid File");
    return;
  }

  window.customerProfileImageRemoveRequested = false;
  const preview = document.getElementById("cs-profile-preview");
  const removeBtn = document.getElementById("cs-remove-profile-image");
  const reader = new FileReader();

  reader.onload = () => {
    if (preview) {
      preview.classList.add("has-image");
      preview.innerHTML = `<img src="${reader.result}" alt="Profile photo preview">`;
    }
    removeBtn?.classList.remove("is-hidden");
  };

  reader.readAsDataURL(file);
}

function removeCustomerProfileImagePreview() {
  const user = getLoggedInCustomer() || {};
  const input = document.getElementById("cs-profile-image");
  const preview = document.getElementById("cs-profile-preview");
  const removeBtn = document.getElementById("cs-remove-profile-image");
  const initial = String(user.full_name || user.email || "C").trim().charAt(0).toUpperCase() || "C";

  if (input) input.value = "";
  window.customerProfileImageRemoveRequested = true;
  if (preview) {
    preview.classList.remove("has-image");
    preview.textContent = initial;
  }
  removeBtn?.classList.add("is-hidden");
}

function loadCustomerSettings() {
  const user = getLoggedInCustomer();

  if (!user) return;
  window.customerProfileImageRemoveRequested = false;

  const nameEl = document.getElementById("cs-name");
  const emailEl = document.getElementById("cs-email");
  const phoneEl = document.getElementById("cs-phone");
  const addressEl = document.getElementById("cs-address");

  if (nameEl) nameEl.value = user.full_name || "";
  if (emailEl) emailEl.value = user.email || "";
  if (phoneEl) phoneEl.value = user.phone || "";
  if (addressEl) addressEl.value = user.address || "";
}

function syncThemeButtons(mode) {
  document.querySelectorAll('[data-theme-option]').forEach(el => {
    el.classList.remove('active');
    el.setAttribute('aria-pressed', 'false');
  });
  document.querySelectorAll('[data-theme-option="light"]').forEach(el => { el.classList.toggle('active', mode === 'light'); el.setAttribute('aria-pressed', mode === 'light' ? 'true' : 'false'); });
  document.querySelectorAll('[data-theme-option="dark"]').forEach(el => { el.classList.toggle('active', mode === 'dark'); el.setAttribute('aria-pressed', mode === 'dark' ? 'true' : 'false'); });
}

function loadSavedTheme(){
  const savedTheme = localStorage.getItem('customerTheme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
  syncThemeButtons(savedTheme);
}
// -- ADMIN NAV ------------------------------------------------

function setTheme(mode){
  const nextTheme = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', nextTheme);
  localStorage.setItem('customerTheme', nextTheme);
  if (typeof syncThemeButtons === 'function') syncThemeButtons(nextTheme);
  showToast('success', nextTheme === 'dark' ? 'Dark mode enabled' : 'Light mode enabled');
}

function getCustomerProfileImage(user = getLoggedInUser()) {
  return String(user?.profile_image || user?.avatar || "").trim();
}

function renderCustomerAvatarContent(user = getLoggedInUser(), extraClass = "") {
  const image = getCustomerProfileImage(user);
  if (image) {
    return `<img class="${extraClass}" src="${escHtml(image)}" alt="${escHtml(user?.full_name || "Customer")} profile photo">`;
  }
  return escHtml((user?.full_name || user?.email || "C").trim().charAt(0).toUpperCase() || "C");
}
