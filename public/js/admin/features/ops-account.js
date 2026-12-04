

let adminAccountProfileImageRemoveRequested = false;
let adminPasswordUpdateSubmitting = false;

let adminPasskeysLoading = false;

let adminPasskeyRegistrationSubmitting = false;
let adminPasskeyReauthSubmitting = false;
let adminPasskeyReauthContinuation = null;
let adminPasskeyReauthRequiresExplicitContinue = false;

const adminPasskeyDeleteSubmitting =
  new Set();

function setAdminAccountAvatar(element, user = appState.adminUser || {}) {
  if (!element) return;
  const name = String(user.full_name || "Management User").trim() || "Management User";
  const imagePath = String(user.profile_image || "").trim();
  element.replaceChildren();
  element.classList.toggle("has-image", Boolean(imagePath));
  if (!imagePath) {
    element.textContent = name.charAt(0).toUpperCase() || "A";
    return;
  }
  const image = document.createElement("img");
  image.src = imagePath;
  image.alt = `${name} profile photo`;
  element.appendChild(image);
}

function syncAdminAccountThemeLabel() {
  const theme = document.documentElement?.dataset.theme === "light" ? "light" : "dark";
  const label = $("#adminAccountThemeLabel");
  const toggle = $("#adminAccountThemeToggle");
  if (label) label.textContent = "Dark Mode";
  if (toggle) toggle.checked = theme === "dark";
}

function formatAdminPasskeyDate(value) {
  if (!value) {
    return "Never";
  }

  const formatted =
    globalThis.PartyShopBusinessTime
      ?.formatDateTime?.(value);

  return formatted ||
    "Unavailable";
}


function getAdminPasskeyDeviceLabel(
  passkey = {}
) {
  const deviceType =
    String(
      passkey.device_type || ""
    ).trim();

  if (deviceType === "multiDevice") {
    return "Synced Passkey";
  }

  if (deviceType === "singleDevice") {
    return "This Device";
  }

  return "Passkey";
}


function renderAdminPasskeys(
  passkeys = []
) {
  const container =
    $("#adminPasskeyList");

  const count =
    $("#adminPasskeyCount");

  if (!container) {
    return;
  }

  const rows =
    Array.isArray(passkeys)
      ? passkeys
      : [];

  if (count) {
    count.textContent =
      String(rows.length);
  }

  if (!rows.length) {
    container.innerHTML = `
      <div class="admin-passkey-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          key_off
        </span>

        <div>
          <strong>
            No Passkeys registered
          </strong>

          <p>
            Add a Passkey to use passwordless
            Management Login.
          </p>
        </div>
      </div>
    `;

    return;
  }

  container.innerHTML =
    rows.map(
      passkey => {
        const label =
          String(
            passkey.label ||
            "Management Passkey"
          ).trim();

        const deviceLabel =
          getAdminPasskeyDeviceLabel(
            passkey
          );

        const backupLabel =
          passkey.backed_up
            ? "Synced"
            : "Device only";

        return `
          <article
            class="admin-passkey-item"
            data-passkey-id="${Number(
              passkey.id
            )}"
          >
            <div
              class="admin-passkey-item-icon"
              aria-hidden="true"
            >
              <span
                class="material-symbols-rounded"
              >
                key
              </span>
            </div>

            <div
              class="admin-passkey-item-details"
            >
              <strong>
                ${esc(label)}
              </strong>

              <div
                class="admin-passkey-item-meta"
              >
                <span>
                  ${esc(deviceLabel)}
                </span>

                <span>
                  ${esc(backupLabel)}
                </span>
              </div>

              <small>
                Added:
                ${esc(
                  formatAdminPasskeyDate(
                    passkey.created_at
                  )
                )}
              </small>

              <small>
                Last used:
                ${esc(
                  formatAdminPasskeyDate(
                    passkey.last_used_at
                  )
                )}
              </small>
            </div>

            <button
              type="button"
              class="btn-ghost admin-passkey-remove"
              data-admin-passkey-remove="${Number(
                passkey.id
              )}"
            >
              <span
                class="material-symbols-rounded"
                aria-hidden="true"
              >
                delete
              </span>

              Remove
            </button>
          </article>
        `;
      }
    ).join("");
}


async function loadAdminPasskeys() {
  const container =
    $("#adminPasskeyList");

  if (
    !container ||
    adminPasskeysLoading
  ) {
    return;
  }

  adminPasskeysLoading = true;

  container.innerHTML = `
    <div class="admin-passkey-empty">
      <span
        class="material-symbols-rounded"
        aria-hidden="true"
      >
        progress_activity
      </span>

      <div>
        <strong>
          Loading Passkeys
        </strong>

        <p>
          Checking registered credentials...
        </p>
      </div>
    </div>
  `;

  try {
    const data =
      await fetchJson(
        API.passkeys
      );

    renderAdminPasskeys(
      Array.isArray(data?.passkeys)
        ? data.passkeys
        : []
    );

  } catch (error) {
    container.innerHTML = `
      <div class="admin-passkey-empty">
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          error
        </span>

        <div>
          <strong>
            Unable to load Passkeys
          </strong>

          <p>
            Please reopen Account Settings
            and try again.
          </p>
        </div>
      </div>
    `;

    showToast(
      error.message ||
        "Unable to load Passkeys.",
      "error"
    );

  } finally {
    adminPasskeysLoading = false;
  }
}

function renderAdminAccountPages() {
  const user = appState.adminUser || {};
  const name = String(user.full_name || "Management User").trim() || "Management User";
  const roleLabel = managementRoleLabel(user.role || "admin");
  const values = {
    adminAccountName: name,
    adminAccountEmail: String(user.email || ""),
    adminAccountPhone: String(user.phone || ""),
    adminAccountAddress: String(user.address || ""),
    adminAccountRole: roleLabel
  };
  Object.entries(values).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input) input.value = value;
  });
  setText("adminAccountSummaryName", name);
  setText("adminAccountSummaryEmail", user.email || "No email saved");
  setText("adminMenuName", name);
  setText("adminMenuRole", roleLabel);
  setAdminAccountAvatar($("#adminAvatarInitial"), user);
  setAdminAccountAvatar($("#adminMenuAvatar"), user);
  setAdminAccountAvatar($("#adminAccountPhotoPreview"), user);
  setAdminAccountAvatar($("#adminAccountSummaryAvatar"), user);
  $("#adminAccountPhotoRemove")?.classList.toggle("is-hidden", !user.profile_image);
  adminAccountProfileImageRemoveRequested = false;
  syncAdminAccountThemeLabel();

  if ($("#adminPasskeyList")) {
    loadAdminPasskeys();
}
}

function previewAdminAccountPhoto(input) {
  const file = input?.files?.[0];
  if (!file) return;
  if (!file.type || !file.type.startsWith("image/")) {
    input.value = "";
    showToast("Please choose a JPG or PNG image.", "error");
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    const preview = $("#adminAccountPhotoPreview");
    if (!preview) return;
    preview.replaceChildren();
    preview.classList.add("has-image");
    const image = document.createElement("img");
    image.src = String(reader.result || "");
    image.alt = "Profile photo preview";
    preview.appendChild(image);
    $("#adminAccountPhotoRemove")?.classList.remove("is-hidden");
  }, { once: true });
  adminAccountProfileImageRemoveRequested = false;
  reader.readAsDataURL(file);
}

function removeAdminAccountPhotoPreview() {
  const input = $("#adminAccountPhotoInput");
  if (input) input.value = "";
  adminAccountProfileImageRemoveRequested = true;
  const preview = $("#adminAccountPhotoPreview");
  if (preview) {
    preview.replaceChildren();
    preview.classList.remove("has-image");
    preview.textContent = String(appState.adminUser?.full_name || "A").trim().charAt(0).toUpperCase() || "A";
  }
  $("#adminAccountPhotoRemove")?.classList.add("is-hidden");
}

async function saveAdminAccountProfile(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const fullName = String($("#adminAccountName")?.value || "").trim();
  const email = String($("#adminAccountEmail")?.value || "").trim();
  const phone = String($("#adminAccountPhone")?.value || "").trim();
  const address = String($("#adminAccountAddress")?.value || "").trim();
  if (!fullName || !email || !address) {
    showToast("Full name, email, and address are required.", "error");
    return;
  }
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  try {
    const body = new FormData();
    body.append("full_name", fullName);
    body.append("email", email);
    body.append("phone", phone);
    body.append("address", address);
    const photo = $("#adminAccountPhotoInput")?.files?.[0];
    if (photo) body.append("profile_image", photo);
    if (adminAccountProfileImageRemoveRequested) body.append("remove_profile_image", "1");

    const response = await apiFetch("/api/profile/me", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Accept": "application/json" },
      body
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Unable to update the profile right now.");
    setAdminSession(data.user);
    renderAdminAccountPages();
    showToast("Profile updated successfully.", "success");
  } catch (error) {
    showToast(error.message || "Unable to update the profile right now.", "error");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}

function toggleAdminAccountPassword(button) {
  const input = document.getElementById(button.dataset.adminPasswordToggle || "");
  const icon = button.querySelector(".material-symbols-rounded");
  if (!input) return;
  const showPassword = input.type === "password";
  input.type = showPassword ? "text" : "password";
  if (icon) icon.textContent = showPassword ? "visibility_off" : "visibility";
  button.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  button.setAttribute("aria-pressed", String(showPassword));
}

function updateAdminAccountPasswordUx() {
  const password = String($("#adminNewPassword")?.value || "");
  const confirmPassword = String($("#adminConfirmPassword")?.value || "");
  const confirmTouched = $("#adminConfirmPassword")?.dataset.validationTouched === "1"
    || $("#adminConfirmPassword")?.dataset.validationInvalid === "1";
  const lengthMet = password.length >= 8 && password.length <= 128;
  const contentMet = /\S/.test(password);
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  const score = Number(lengthMet) + Number(contentMet);
  const strength = password.length === 0 ? "empty" : score === 2 ? "strong" : score === 1 ? "medium" : "weak";
  const bar = $("#admin-password-strength-bar");
  const label = $("#admin-password-strength-label");
  const matchFeedback = $("#admin-password-match");
  const confirmInput = $("#adminConfirmPassword");
  const submitButton = $("#adminPasswordUpdateButton");

  if (bar) bar.dataset.strength = strength;
  if (label) {
    label.textContent = strength === "strong" ? "Strong" : strength === "medium" ? "Medium" : "Weak";
    label.dataset.strength = strength;
  }
  $("#admin-password-length")?.classList.toggle("is-met", lengthMet);
  $("#admin-password-content")?.classList.toggle("is-met", contentMet);
  if (matchFeedback) {
    matchFeedback.classList.toggle("is-match", confirmTouched && matches);
    matchFeedback.classList.toggle("is-mismatch", confirmTouched && !matches);
    matchFeedback.textContent = !confirmTouched
      ? ""
      : confirmPassword.length === 0
        ? "Confirm your password."
        : matches
          ? "Passwords match."
          : "Passwords do not match.";
  }
  if (confirmInput) {
    if (confirmTouched && !matches) {
      confirmInput.dataset.validationInvalid = "1";
      confirmInput.setAttribute("aria-invalid", "true");
    } else {
      delete confirmInput.dataset.validationInvalid;
      confirmInput.removeAttribute("aria-invalid");
    }
  }
  if (submitButton) submitButton.disabled = adminPasswordUpdateSubmitting;
}

function setAdminPasswordFieldValidation(inputId, feedbackId, message = "") {
  const input = document.getElementById(inputId);
  const feedback = document.getElementById(feedbackId);
  if (!input || !feedback) return !message;
  feedback.textContent = message;
  if (message) {
    input.dataset.validationInvalid = "1";
    input.setAttribute("aria-invalid", "true");
  } else {
    delete input.dataset.validationInvalid;
    input.removeAttribute("aria-invalid");
  }
  return !message;
}

function validateAdminPasswordField(id, force = false) {
  const input = document.getElementById(id);
  if (!input) return true;
  const shouldValidate = force || input.dataset.validationTouched === "1" || input.dataset.validationInvalid === "1";
  if (!shouldValidate) return true;
  const password = String($("#adminNewPassword")?.value || "");
  const confirmPassword = String($("#adminConfirmPassword")?.value || "");
  if (id === "adminCurrentPassword") {
    return setAdminPasswordFieldValidation(id, "admin-current-password-feedback", input.value ? "" : "Enter your current password.");
  }
  if (id === "adminNewPassword") {
    const valid = password.length >= 8 && password.length <= 128 && /\S/.test(password);
    return setAdminPasswordFieldValidation(id, "admin-new-password-feedback", valid ? "" : "Password does not meet the requirements.");
  }
  updateAdminAccountPasswordUx();
  return confirmPassword.length > 0 && password === confirmPassword;
}

function validateAdminPasswordForm({ focusInvalid = false } = {}) {
  const ids = ["adminCurrentPassword", "adminNewPassword", "adminConfirmPassword"];
  ids.forEach(id => {
    const input = document.getElementById(id);
    if (input) input.dataset.validationTouched = "1";
    validateAdminPasswordField(id, true);
  });
  const valid = ids.every(id => document.getElementById(id)?.getAttribute("aria-invalid") !== "true");
  if (!valid && focusInvalid) {
    const input = ids.map(id => document.getElementById(id)).find(element => element?.getAttribute("aria-invalid") === "true");
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus({ preventScroll: true });
  }
  return valid;
}

async function saveAdminAccountPassword(event) {
  event.preventDefault();
  const currentPassword = String($("#adminCurrentPassword")?.value || "");
  const newPassword = String($("#adminNewPassword")?.value || "");
  const confirmPassword = String($("#adminConfirmPassword")?.value || "");
  if (!validateAdminPasswordForm({ focusInvalid: true })) return;
  const submitButton = $("#adminPasswordUpdateButton");
  adminPasswordUpdateSubmitting = true;
  if (submitButton) submitButton.disabled = true;
  try {
    await fetchJson("/api/change-password", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
    });
    clearAdminSession();
    resetAdminAppState();
    resetAdminLoginForm();
    showAdminLoginScreen();
    showToast("Password updated successfully. Please sign in again.", "success");
    $("#adminLoginEmail")?.focus();
  } catch (error) {
    showToast(error.message || "Unable to update the password right now.", "error");
  } finally {
    adminPasswordUpdateSubmitting = false;
    updateAdminAccountPasswordUx();
  }
}

function adminPasskeyRegistrationSupported() {
  return Boolean(
    window.isSecureContext &&
    window.PublicKeyCredential &&
    window.SimpleWebAuthnBrowser &&
    typeof window
      .SimpleWebAuthnBrowser
      .startRegistration === "function"
  );
}


function getAdminPasskeyDefaultLabel() {
  const userAgent =
    String(
      navigator.userAgent || ""
    );

  if (
    /Android|iPhone|iPad|iPod/i
      .test(userAgent)
  ) {
    return "Management Mobile Device";
  }

  return "Management Device";
}


function setAdminPasskeyAddLoading(
  isLoading
) {
  const button =
    $("#adminAddPasskey");

  if (!button) {
    return;
  }

  button.disabled =
    isLoading;

  button.innerHTML =
    isLoading
      ? `
        <span
          class="material-symbols-rounded modal-loading-icon"
        >
          progress_activity
        </span>
        Preparing...
      `
      : `
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >
          add
        </span>
        Add Passkey
      `;
}


function setAdminPasskeyReauthStep(
  identityConfirmed = false,
  message = ""
) {
  const title =
    $("#adminPasskeyReauthTitle");
  const description =
    $("#adminPasskeyReauthDescription");
  const form =
    $("#adminPasskeyReauthForm");
  const confirmed =
    $("#adminPasskeyReauthConfirmed");
  const continueButton =
    $("#adminPasskeyReauthContinue");

  if (title) {
    title.textContent = identityConfirmed
      ? "Identity Confirmed"
      : "Confirm Your Identity";
  }

  if (description) {
    description.textContent = identityConfirmed
      ? "Your identity has been confirmed. Continue to add a Passkey to this device. Use Face ID, Touch ID, or your device passcode when prompted."
      : (
          message ||
          "Enter your current password before changing Passkeys."
        );
  }

  if (form) {
    form.hidden = identityConfirmed;
  }

  if (confirmed) {
    confirmed.hidden = !identityConfirmed;
  }

  if (continueButton) {
    continueButton.disabled = false;
    continueButton.textContent =
      "Continue to Add Passkey";
  }
}


function openAdminPasskeyReauth(
  continuation,
  {
    requireExplicitContinue = false,
    message = ""
  } = {}
) {
  const modal =
    $("#adminPasskeyReauthModal");

  const passwordInput =
    $("#adminPasskeyReauthPassword");

  const errorBox =
    $("#adminPasskeyReauthError");

  if (
    !modal
  ) {
    return;
  }

  adminPasskeyReauthContinuation =
    typeof continuation === "function"
      ? continuation
      : null;
  adminPasskeyReauthRequiresExplicitContinue =
    Boolean(requireExplicitContinue);

  setAdminPasskeyReauthStep(
    false,
    message
  );

  if (passwordInput) {
    passwordInput.value = "";
    passwordInput.type = "password";
  }

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  modal.classList.add(
    "is-open"
  );

  modal.setAttribute(
    "aria-hidden",
    "false"
  );

  syncAdminModalScrollLock();

  requestAnimationFrame(
    () =>
      passwordInput?.focus()
  );
}


function closeAdminPasskeyReauth(
  force = false
) {
  if (
    adminPasskeyReauthSubmitting &&
    !force
  ) {
    return;
  }

  const modal =
    $("#adminPasskeyReauthModal");

  const passwordInput =
    $("#adminPasskeyReauthPassword");

  const errorBox =
    $("#adminPasskeyReauthError");

  modal?.classList.remove(
    "is-open"
  );

  modal?.setAttribute(
    "aria-hidden",
    "true"
  );

  if (passwordInput) {
    passwordInput.value = "";
    passwordInput.type = "password";
  }

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  adminPasskeyReauthContinuation =
    null;
  adminPasskeyReauthRequiresExplicitContinue =
    false;

  setAdminPasskeyReauthStep(false);

  syncAdminModalScrollLock();
}


async function submitAdminPasskeyReauth(
  event
) {
  event?.preventDefault();

  if (adminPasskeyReauthSubmitting) {
    return;
  }

  const passwordInput =
    $("#adminPasskeyReauthPassword");

  const submitButton =
    $("#adminPasskeyReauthSubmit");

  const cancelButton =
    $("#adminPasskeyReauthCancel");

  const closeButton =
    $("#adminPasskeyReauthClose");

  const errorBox =
    $("#adminPasskeyReauthError");

  const password =
    String(
      passwordInput?.value || ""
    );

  if (!password) {
    if (errorBox) {
      errorBox.textContent =
        "Enter your current password.";

      errorBox.hidden = false;
    }

    passwordInput?.focus();
    return;
  }

  adminPasskeyReauthSubmitting = true;

  if (submitButton) {
    submitButton.disabled = true;

    submitButton.innerHTML = `
      <span
        class="material-symbols-rounded modal-loading-icon"
      >
        progress_activity
      </span>
      Confirming...
    `;
  }

  if (cancelButton) {
    cancelButton.disabled = true;
  }

  if (closeButton) {
    closeButton.disabled = true;
  }

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  try {
    const response =
      await apiFetch(
        API.passkeyManagementReauth,
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Accept":
              "application/json",

            "Content-Type":
              "application/json"
          },

          body:
            JSON.stringify({
              password
            })
        }
      );

    const data =
      await response
        .json()
        .catch(() => ({}));

    if (!response.ok) {
      if (
        response.status === 401 &&
        data.code ===
          "CURRENT_PASSWORD_INVALID"
      ) {
        if (errorBox) {
          errorBox.textContent =
            data.message ||
            "Current password is incorrect.";

          errorBox.hidden = false;
        }

        passwordInput?.select();
        return;
      }

      if (errorBox) {
        errorBox.textContent =
          data.message ||
          "Unable to confirm your identity.";

        errorBox.hidden = false;
      }

      return;
    }

    if (passwordInput) {
      passwordInput.value = "";
    }

    if (
      adminPasskeyReauthRequiresExplicitContinue
    ) {
      setAdminPasskeyReauthStep(true);
      return;
    }

    const continuation =
      adminPasskeyReauthContinuation;

    adminPasskeyReauthContinuation =
      null;

    closeAdminPasskeyReauth(true);

    if (
      typeof continuation ===
        "function"
    ) {
      await continuation();
    }

  } catch (error) {
    console.error(
      "Management Passkey identity confirmation error:",
      error
    );

    if (errorBox) {
      errorBox.textContent =
        "Unable to confirm your identity right now.";

      errorBox.hidden = false;
    }

  } finally {
    adminPasskeyReauthSubmitting = false;

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent =
        "Confirm Identity";
    }

    if (cancelButton) {
      cancelButton.disabled = false;
    }

    if (closeButton) {
      closeButton.disabled = false;
    }
  }
}


function adminPasskeyRegistrationErrorMessage(
  error
) {
  const name = String(error?.name || "");

  if (name === "NotAllowedError") {
    return "Passkey setup was cancelled or could not start. Please try again.";
  }

  if (name === "InvalidStateError") {
    return "A Passkey for this account may already exist on this device.";
  }

  if (name === "NotSupportedError") {
    return "Passkeys are not supported by this browser or device.";
  }

  if (name === "SecurityError") {
    return "Passkey setup could not verify this website. Please reopen the secure site and try again.";
  }

  return "Unable to add the Passkey right now.";
}


function addAdminPasskey() {
  if (
    adminPasskeyRegistrationSubmitting
  ) {
    return;
  }

  openAdminPasskeyReauth(
    null,
    {
      requireExplicitContinue: true
    }
  );
}

async function continueAdminPasskeyRegistration() {
  if (
    adminPasskeyRegistrationSubmitting
  ) {
    return;
  }

  if (
    !adminPasskeyRegistrationSupported()
  ) {
    showToast(
      "Passkeys are not supported by this browser or device.",
      "error"
    );

    return;
  }

  adminPasskeyRegistrationSubmitting =
    true;

  const registrationButton =
    $("#adminPasskeyReauthContinue");

  if (registrationButton) {
    registrationButton.disabled = true;
    registrationButton.textContent =
      "Preparing...";
  }

  try {
    const optionsResponse =
      await apiFetch(
        API.passkeyRegisterOptions,
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Accept":
              "application/json",

            "Content-Type":
              "application/json"
          },

          body: "{}"
        }
      );

    const optionsJSON =
      await optionsResponse
        .json()
        .catch(() => ({}));

    if (!optionsResponse.ok) {
      if (
        optionsResponse.status === 428 &&
        optionsJSON.code ===
          "PASSKEY_REAUTH_REQUIRED"
      ) {
        openAdminPasskeyReauth(
          null,
          {
            requireExplicitContinue: true,
            message:
              "Confirm your identity again before adding a Passkey."
          }
        );

        return;
      }

      if (optionsResponse.status === 401) {
        handleAdminSessionExpired();
        return;
      }

      throw new Error(
        "Unable to start Passkey registration."
      );
    }

    const registrationResponse =
      await window
        .SimpleWebAuthnBrowser
        .startRegistration({
          optionsJSON
        });

    const verifyResponse =
      await apiFetch(
        API.passkeyRegisterVerify,
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Accept":
              "application/json",

            "Content-Type":
              "application/json"
          },

          body:
            JSON.stringify({
              response:
                registrationResponse,

              label:
                getAdminPasskeyDefaultLabel()
            })
        }
      );

    const data =
      await verifyResponse
        .json()
        .catch(() => ({}));

    if (!verifyResponse.ok) {
      throw new Error(
        verifyResponse.status === 409
          ? "A Passkey for this account may already exist on this device."
          : "Passkey setup could not be verified. Please try again."
      );
    }

    showToast(
      "Passkey added successfully.",
      "success"
    );

    closeAdminPasskeyReauth();

    await loadAdminPasskeys();

  } catch (error) {
    console.warn(
      "Management Passkey registration failed:",
      {
        name: String(error?.name || "Error"),
        message: String(error?.message || "")
      }
    );

    const errorName =
      String(error?.name || "");

    showToast(
      [
        "NotAllowedError",
        "InvalidStateError",
        "NotSupportedError",
        "SecurityError"
      ].includes(errorName)
        ? adminPasskeyRegistrationErrorMessage(
            error
          )
        : (
            error.message ||
            "Unable to add the Passkey right now."
          ),
      "error"
    );

  } finally {
    adminPasskeyRegistrationSubmitting =
      false;

    if (registrationButton) {
      registrationButton.disabled = false;
      registrationButton.textContent =
        "Continue to Add Passkey";
    }
  }
}

async function removeAdminPasskey(
  passkeyId,
  identityConfirmed = false
) {
  const id =
    Number(passkeyId);

  if (
    !Number.isInteger(id) ||
    id <= 0 ||
    adminPasskeyDeleteSubmitting.has(id)
  ) {
    return;
  }


  if (!identityConfirmed) {
    openAdminPasskeyReauth(
      () =>
        removeAdminPasskey(
          id,
          true
        )
    );

    return;
  }

  adminPasskeyDeleteSubmitting.add(id);

  const button =
    document.querySelector(
      `[data-admin-passkey-remove="${id}"]`
    );

  const originalContent =
    button?.innerHTML || "";

  if (button) {
    button.disabled = true;

    button.innerHTML = `
      <span
        class="material-symbols-rounded modal-loading-icon"
        aria-hidden="true"
      >
        progress_activity
      </span>

      Removing...
    `;
  }

  try {
    const response =
      await apiFetch(
        `${API.passkeys}/${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          credentials: "same-origin",

          headers: {
            "Accept":
              "application/json"
          }
        }
      );

    const data =
      await response
        .json()
        .catch(() => ({}));


    if (
      response.status === 428 &&
      data.code ===
        "PASSKEY_REAUTH_REQUIRED"
    ) {
      openAdminPasskeyReauth(
        () =>
          removeAdminPasskey(
            id,
            true
          )
      );

      return;
    }

    if (!response.ok) {
      throw new Error(
        data.message ||
        "Unable to remove this Passkey."
      );
    }

    showToast(
      "Passkey removed successfully.",
      "success"
    );

    await loadAdminPasskeys();

  } catch (error) {
    console.warn(
      "Management Passkey removal failed:",
      error
    );

    showToast(
      error.message ||
        "Unable to remove this Passkey.",
      "error"
    );

  } finally {
    adminPasskeyDeleteSubmitting.delete(id);


    if (
      button &&
      document.body.contains(button)
    ) {
      button.disabled = false;
      button.innerHTML = originalContent;
    }
  }
}

function setupAdminAccount() {
  $("#adminAddPasskey")
  ?.addEventListener(
    "click",
    () => addAdminPasskey()
  );

$("#adminPasskeyReauthForm")
  ?.addEventListener(
    "submit",
    submitAdminPasskeyReauth
  );

$("#adminPasskeyReauthContinue")
  ?.addEventListener(
    "click",
    continueAdminPasskeyRegistration
  );

$("#adminPasskeyReauthConfirmedCancel")
  ?.addEventListener(
    "click",
    () =>
      closeAdminPasskeyReauth()
  );

$("#adminPasskeyReauthCancel")
  ?.addEventListener(
    "click",
    () =>
      closeAdminPasskeyReauth()
  );

$("#adminPasskeyReauthClose")
  ?.addEventListener(
    "click",
    () =>
      closeAdminPasskeyReauth()
  );

$("#adminPasskeyReauthModal")
  ?.addEventListener(
    "click",
    event => {
      if (
        event.target?.id ===
          "adminPasskeyReauthModal"
      ) {
        closeAdminPasskeyReauth();
      }
    }
  );
  $("#adminPasskeyList")
  ?.addEventListener(
    "click",
    event => {
      const button =
        event.target.closest(
          "[data-admin-passkey-remove]"
        );

      if (!button) {
        return;
      }

      const passkeyId =
        Number(
          button.dataset
            .adminPasskeyRemove
        );

      removeAdminPasskey(
        passkeyId
      );
    }
  );
  $("#adminAccountPhotoButton")?.addEventListener("click", () => $("#adminAccountPhotoInput")?.click());
  $("#adminAccountPhotoInput")?.addEventListener("change", event => previewAdminAccountPhoto(event.currentTarget));
  $("#adminAccountPhotoRemove")?.addEventListener("click", removeAdminAccountPhotoPreview);
  $("#adminAccountProfileForm")?.addEventListener("submit", saveAdminAccountProfile);
  $("#adminAccountPasswordForm")?.addEventListener("submit", saveAdminAccountPassword);
  ["adminCurrentPassword", "adminNewPassword", "adminConfirmPassword"].forEach(id => {
    const input = document.getElementById(id);
    input?.addEventListener("input", () => {
      updateAdminAccountPasswordUx();
      if (input.dataset.validationInvalid === "1") validateAdminPasswordField(id, true);
      if (id === "adminNewPassword" && $("#adminConfirmPassword")?.dataset.validationTouched === "1") {
        validateAdminPasswordField("adminConfirmPassword", true);
      }
    });
    input?.addEventListener("blur", () => {
      input.dataset.validationTouched = "1";
      validateAdminPasswordField(id, true);
      updateAdminAccountPasswordUx();
    });
  });
  $all("[data-admin-password-toggle]").forEach(button => {
    button.addEventListener("click", () => toggleAdminAccountPassword(button));
  });
  $("#adminAccountThemeToggle")?.addEventListener("change", event => {
    applyTheme(event.currentTarget.checked ? "dark" : "light");
    syncAdminAccountThemeLabel();
  });

  updateAdminAccountPasswordUx();
}
