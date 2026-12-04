function custProfile(){
  const user = getLoggedInCustomer() || {};
  const initial = String(user.full_name || user.email || "C").trim().charAt(0).toUpperCase() || "C";
  const hasProfileImage = !!getCustomerProfileImage(user);

  return `
    <div class="customer-settings-page customer-profile-page">
      <div class="page-header customer-settings-header">
        <div>
          <h1>My Profile</h1>
          <p>Keep your personal and contact information ready for bookings, rentals, and orders.</p>
        </div>
      </div>

      <div class="customer-settings-grid">
        <div class="customer-settings-main">
          <section class="customer-settings-card">
            <div class="customer-settings-card-head">
              <span class="customer-settings-icon material-symbols-rounded">person</span>
              <div>
                <h3>Profile Information</h3>
                <p>Update the account information PartyShop uses for your customer records.</p>
              </div>
            </div>

            <div class="customer-profile-field-label">Profile Photo</div>
            <div class="customer-profile-photo-row">
              <div class="customer-profile-photo-preview" id="cs-profile-preview">
                ${hasProfileImage ? `<img src="${escHtml(getCustomerProfileImage(user))}" alt="${escHtml(user.full_name || "Customer")} profile photo">` : escHtml(initial)}
              </div>
              <div class="customer-profile-photo-actions">
                <input type="file" id="cs-profile-image" accept="image/*" hidden data-csp-change="previewCustomerProfileImage" data-csp-arg-0="" data-csp-arg-0-kind="element">
                <button type="button" class="btn btn-outline btn-sm" data-csp-click="clickElement" data-csp-arg-0="cs-profile-image" data-csp-arg-0-kind="string">
                  Change Photo
                </button>
                <button type="button" class="btn btn-ghost btn-sm ${hasProfileImage ? "" : "is-hidden"}" id="cs-remove-profile-image" data-csp-click="removeCustomerProfileImagePreview">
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
                <label class="form-label is-required" for="cs-phone">Phone Number</label>
                <input class="form-input" type="tel" placeholder=" " id="cs-phone" inputmode="tel" autocomplete="tel" maxlength="24" aria-describedby="cs-phone-feedback" data-csp-input="sanitizeCustomerPhone" data-csp-arg-0="" data-csp-arg-0-kind="element">
                <small class="field-validation-feedback" id="cs-phone-feedback" aria-live="polite"></small>
              </div>
              <div class="form-group customer-settings-full customer-floating-field">
                <label class="form-label is-required" for="cs-address">Complete Address</label>
                <input id="cs-address" class="form-input" type="text" placeholder=" " autocomplete="street-address">
              </div>
            </div>

            <div class="customer-settings-actions">
              <button type="button" class="btn btn-primary" data-csp-click="saveCustomerProfile">Save Changes</button>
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
        </aside>
      </div>
    </div>
  `;
}

function custAccountSettings(){
  const darkModeEnabled = document.documentElement.getAttribute("data-theme") === "dark";
  return `
    <div class="customer-settings-page customer-account-settings-page">
      <div class="page-header customer-settings-header">
        <div>
          <h1>Account Settings</h1>
          <p>Manage your appearance preference, password, and account security.</p>
        </div>
      </div>

      <div class="customer-account-settings-layout">
        <section class="customer-settings-card customer-appearance-card">
          <div class="customer-settings-card-head customer-appearance-card-head">
            <span class="customer-settings-icon material-symbols-rounded">dark_mode</span>
            <div>
              <span class="customer-settings-kicker">Appearance</span>
              <h3>Display Theme</h3>
              <p>Use a darker interface throughout the Customer portal.</p>
            </div>
          </div>
          <label class="customer-theme-switch-row" for="customer-dark-mode-toggle">
            <span>
              <strong>Dark Mode</strong>
              <small>Turn off to return to Light Mode.</small>
            </span>
            <span class="customer-theme-switch">
              <input type="checkbox" id="customer-dark-mode-toggle" role="switch" aria-label="Dark Mode" data-customer-theme-toggle data-csp-change="setCustomerDarkModeFromToggle" data-csp-arg-0="" data-csp-arg-0-kind="element"${darkModeEnabled ? " checked" : ""}>
              <span class="customer-theme-switch-track" aria-hidden="true">
                <span class="customer-theme-switch-state customer-theme-switch-state--off">OFF</span>
                <span class="customer-theme-switch-state customer-theme-switch-state--on">ON</span>
                <span class="customer-theme-switch-thumb"></span>
              </span>
            </span>
          </label>
        </section>

        <section class="customer-settings-card customer-security-card">
          <div class="customer-settings-card-head">
            <span class="customer-settings-icon material-symbols-rounded">lock</span>
            <div>
              <span class="customer-settings-kicker">Security</span>
              <h3>Change Password</h3>
              <p>Use your current password to protect this account with a new one.</p>
            </div>
          </div>

          <div class="customer-settings-security-grid">
            <div class="form-group customer-floating-field customer-floating-password customer-settings-full">
              <label class="form-label" for="cs-oldpw">Current Password</label>
              <div class="password-wrap customer-password-wrap">
                <input class="form-input" type="password" id="cs-oldpw" placeholder=" " required maxlength="128" autocomplete="current-password" aria-describedby="cs-oldpw-feedback">
                <button type="button" class="eye-btn" data-csp-click="togglePassword" data-csp-arg-0="cs-oldpw" data-csp-arg-0-kind="string" data-csp-arg-1="" data-csp-arg-1-kind="element" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
              </div>
              <small class="field-validation-feedback" id="cs-oldpw-feedback" aria-live="polite"></small>
            </div>
            <div class="form-group customer-floating-field customer-floating-password">
              <label class="form-label" for="cs-newpw">New Password</label>
              <div class="password-wrap customer-password-wrap">
                <input class="form-input" type="password" id="cs-newpw" placeholder=" " required minlength="8" maxlength="128" autocomplete="new-password" aria-describedby="cs-newpw-feedback customer-change-password-requirements">
                <button type="button" class="eye-btn" data-csp-click="togglePassword" data-csp-arg-0="cs-newpw" data-csp-arg-0-kind="string" data-csp-arg-1="" data-csp-arg-1-kind="element" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
              </div>
              <small class="field-validation-feedback" id="cs-newpw-feedback" aria-live="polite"></small>
            </div>
            <div class="form-group customer-floating-field customer-floating-password">
              <label class="form-label" for="cs-conpw">Confirm New Password</label>
              <div class="password-wrap customer-password-wrap">
                <input class="form-input" type="password" id="cs-conpw" placeholder=" " required minlength="8" maxlength="128" autocomplete="new-password" aria-describedby="customer-change-password-match">
                <button type="button" class="eye-btn" data-csp-click="togglePassword" data-csp-arg-0="cs-conpw" data-csp-arg-0-kind="string" data-csp-arg-1="" data-csp-arg-1-kind="element" aria-label="Show password"><span class="material-symbols-rounded eye-icon">visibility</span></button>
              </div>
              <small class="password-match-feedback" id="customer-change-password-match" aria-live="polite"></small>
            </div>
            <div class="password-strength-panel customer-settings-full">
              <div class="password-strength-heading"><span>Password Strength</span><strong id="customer-change-password-strength-label">Weak</strong></div>
              <div class="password-strength-track" aria-hidden="true"><div class="pwd-strength" id="customer-change-password-strength-bar" data-strength="empty"></div></div>
              <ul class="password-requirements" id="customer-change-password-requirements" aria-live="polite">
                <li id="customer-change-password-length"><span aria-hidden="true">&#10003;</span>Use at least 8 characters.</li>
                <li id="customer-change-password-content"><span aria-hidden="true">&#10003;</span>At least one non-whitespace character</li>
              </ul>
            </div>
          </div>

          <div class="customer-settings-actions">
            <button type="button" class="btn btn-primary" id="customer-password-submit" data-csp-click="changePassword" disabled>Update Password</button>
          </div>
        </section>
                <section class="customer-settings-card customer-passkeys-card">
          <div class="customer-settings-card-head">
            <span class="customer-settings-icon material-symbols-rounded">
              passkey
            </span>

            <div>
              <span class="customer-settings-kicker">
                Security
              </span>

              <h3>Passkeys</h3>

              <p>
                Sign in securely using your device&apos;s
                fingerprint, face, PIN, or screen lock.
              </p>
            </div>
          </div>

          <div class="customer-passkey-security-note">
            <span
              class="material-symbols-rounded"
              aria-hidden="true"
            >
              verified_user
            </span>

            <p>
              Your biometric information stays on your
              device. PartyShop only stores the
              cryptographic credential required for
              Passkey authentication.
            </p>
          </div>

          <div class="customer-passkey-card-actions">
            <button
              type="button"
              class="btn btn-primary"
              id="customer-add-passkey"
              data-csp-click="addCustomerPasskey"
            >
              <span class="material-symbols-rounded">
                add
              </span>
              Add Passkey
            </button>
          </div>

          <div class="customer-passkey-list-section">
            <div class="customer-passkey-list-heading">
              <div>
                <strong>Registered Passkeys</strong>
                <small>
                  Devices that can sign in to this account.
                </small>
              </div>

              <span
                class="customer-passkey-count"
                id="customer-passkey-count"
              >
                0
              </span>
            </div>

            <div
              class="customer-passkey-list"
              id="customer-passkey-list"
              aria-live="polite"
            >
              <div class="customer-passkey-empty">
                <span class="material-symbols-rounded">
                  passkey
                </span>

                <p>
                  Loading registered Passkeys...
                </p>
              </div>
            </div>
          </div>
        </section>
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
  const phoneInput = document.getElementById("cs-phone");
  const phone = String(phoneInput?.value || "").trim();
  const address = document.getElementById("cs-address")?.value.trim();
  const profileInput = document.getElementById("cs-profile-image");

  if (!full_name || !email || !address) {
    showCustomAlert("Full name, email, and address are required.", "Missing Fields");
    return;
  }

  const phoneValidationMessage = getCustomerProfilePhoneValidationMessage(phone);
  setCustomerProfilePhoneValidation(phoneValidationMessage);
  if (phoneValidationMessage) {
    phoneInput?.focus();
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

    const response = await fetch("/api/profile/me", {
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

    custNav("profile");
    updateCustomerHeaderUI();

    showCustomAlert("Profile updated successfully.", "Success");
  } catch (error) {
    console.error("Profile update error:", error);
    showCustomAlert("Something went wrong while updating profile.", "Error");
  }
}

function getCustomerProfilePhoneValidationMessage(value = "") {
  const phone = String(value || "").trim();
  if (!phone) return "Enter your current phone number.";
  if (!/^[+0-9().\-\s]+$/.test(phone)) return "Use only digits and standard phone formatting characters.";
  if ((phone.match(/\+/g) || []).length > 1 || (phone.includes("+") && !phone.startsWith("+"))) {
    return "Place the + sign only at the beginning of an international number.";
  }
  const digitCount = phone.replace(/\D/g, "").length;
  if (digitCount < 7 || digitCount > 15) return "Enter a phone number containing 7 to 15 digits.";
  return "";
}

function setCustomerProfilePhoneValidation(message = "") {
  const input = document.getElementById("cs-phone");
  const feedback = document.getElementById("cs-phone-feedback");
  if (input) {
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
  if (feedback) feedback.textContent = message;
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

  reader.addEventListener("load", () => {
    if (preview) {
      preview.classList.add("has-image");
      preview.innerHTML = `<img src="${reader.result}" alt="Profile photo preview">`;
    }
    removeBtn?.classList.remove("is-hidden");
  }, { once: true });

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

function loadCustomerProfile() {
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

function toggleCustomerAccountTheme() {
  const currentTheme = document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
  setTheme(currentTheme === "dark" ? "light" : "dark");
  closeAllDrops();
}

function togglePublicTheme() {
  const currentTheme = document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
  setTheme(currentTheme === "dark" ? "light" : "dark");
}

function syncThemeButtons(mode) {
  document.querySelectorAll('[data-customer-theme-toggle]').forEach(toggle => {
    toggle.checked = mode === 'dark';
  });
}

function setCustomerDarkModeFromToggle(toggle) {
  setTheme(toggle?.checked ? 'dark' : 'light');
}

function loadSavedTheme(){
  let savedTheme = 'light';
  if (globalThis.PartyShopTheme) {
    savedTheme = globalThis.PartyShopTheme.read();
    globalThis.PartyShopTheme.apply(savedTheme);
  } else {
    try {
      savedTheme = localStorage.getItem('customerTheme') === 'dark' ? 'dark' : 'light';
    } catch {
      savedTheme = 'light';
    }
    document.documentElement.setAttribute('data-theme', savedTheme);
  }
  syncThemeButtons(savedTheme);
}


function setTheme(mode){
  const nextTheme = mode === 'dark' ? 'dark' : 'light';
  if (globalThis.PartyShopTheme) {
    globalThis.PartyShopTheme.apply(nextTheme, { persist: true });
  } else {
    document.documentElement.setAttribute('data-theme', nextTheme);
    try {
      localStorage.setItem('customerTheme', nextTheme);
    } catch {
    }
  }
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
