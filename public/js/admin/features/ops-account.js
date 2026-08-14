// Shared Owner, Admin, and Staff personal account presentation and actions.

let adminAccountProfileImageRemoveRequested = false;
let adminPasswordUpdateSubmitting = false;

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

    const response = await fetch("/api/profile/me", {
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

function setupAdminAccount() {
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
  renderAdminAccountPages();
  updateAdminAccountPasswordUx();
}
