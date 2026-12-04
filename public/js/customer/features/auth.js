
function showForgotPassword() {
  showAuthSection('forgot');
}

async function doForgotPassword() {
  const emailInput = document.getElementById('forgot-email');
  const submitButton = document.getElementById('forgot-password-submit');
  if (submitButton?.disabled) return;

  const email = String(emailInput?.value || '').trim().toLowerCase();
  const err = document.getElementById('forgot-email-error');
  const genericMessage = 'If an account exists for that email, a password reset link has been sent.';
  if (err) {
    err.hidden = true;
    err.textContent = '';
  }

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (err) {
      err.textContent = 'Enter a valid email address.';
      err.hidden = false;
    }
    showCustomAlert('Enter a valid email address.', 'Password Reset');
    return;
  }

  if (emailInput) emailInput.value = email;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = 'Sending...';
  }

  try {
    const response = await fetch('/api/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    await response.json().catch(() => ({}));

    if (!response.ok) {
      const message = response.status === 429
        ? 'Too many password reset requests. Please try again later.'
        : 'Unable to process the password reset request right now.';
      if (err) {
        err.textContent = message;
        err.hidden = false;
      }
      showCustomAlert(message, 'Password Reset');
      return;
    }

    showCustomAlert(genericMessage, 'Password Reset');
    showAuthSection('login');
  } catch {
    showCustomAlert('Unable to process the password reset request right now.', 'Password Reset');
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = 'Send Reset Link';
    }
  }
}

async function doResetPassword() {
  const token = document.getElementById('reset-token')?.value.trim();
  const newPassword = document.getElementById('reset-new-pass')?.value || '';
  const confirmPassword = document.getElementById('reset-confirm-pass')?.value || '';
  const submitButton = document.getElementById('manual-reset-submit');
  if (submitButton?.disabled) return;

  if (!validateManualResetForm({ focusInvalid: true })) return;

  customerManualResetSubmitting = true;
  submitButton.disabled = true;
  submitButton.textContent = 'Resetting...';

  try {
    const response = await fetch('/api/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, newPassword })
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 429) {
        showCustomAlert('Too many password reset attempts. Please try again later.', 'Password Reset');
      } else if (response.status === 400 && data.message === 'Password must be between 8 and 128 characters and contain at least one non-whitespace character.') {
        showCustomAlert(data.message, 'Password Reset');
      } else if (response.status === 400) {
        showCustomAlert('Invalid or expired password reset link.', 'Password Reset');
      } else {
        showCustomAlert('Unable to reset the password right now.', 'Password Reset');
      }
      return;
    }

    document.getElementById('reset-token').value = '';
    document.getElementById('reset-new-pass').value = '';
    document.getElementById('reset-confirm-pass').value = '';
    showCustomAlert('Password reset successful.', 'Password Reset');
    showAuthSection('login');
  } catch {
    showCustomAlert('Unable to reset the password right now.', 'Password Reset');
  } finally {
    customerManualResetSubmitting = false;
    submitButton.textContent = 'Reset Password';
    updateManualResetPasswordUx();
  }
}

let authenticatedCustomer = null;
let customerProtectedRequestsEnabled = false;
let customerUnauthorizedHandled = false;
let customerDashboardLoadVersion = 0;

function invalidateCustomerDashboardLoads() {
  customerDashboardLoadVersion += 1;
}

function setAuthenticatedCustomer(user) {
  if (!user || user.role !== "customer" || !Number(user.id || 0)) return null;
  const nextCustomer = { ...user, id: Number(user.id), role: "customer" };
  const accountChanged = Number(authenticatedCustomer?.id || 0) !== nextCustomer.id;
  if (accountChanged) {
    globalThis.CustomerRealtimeInvalidation?.reset();
    invalidateCustomerDashboardLoads();
    invalidateCustomerNotificationState();
    if (typeof resetCustomerCustomRequestState === "function") {
      resetCustomerCustomRequestState();
    }
    if (typeof resetCustomerMediaState === "function") {
      resetCustomerMediaState();
    }
    DB.set("bookings", []);
    if (typeof customerBookingState !== "undefined") {
      customerBookingState.bookings = [];
      customerBookingState.availabilityBookings = [];
    }
  }
  authenticatedCustomer = nextCustomer;
  customerProtectedRequestsEnabled = true;
  customerUnauthorizedHandled = false;
  globalThis.startCustomerRealtime?.(nextCustomer.id);
  return authenticatedCustomer;
}

function clearCustomerAuthenticationState() {
  if (typeof clearPendingCustomerCheckout === "function") clearPendingCustomerCheckout();
  globalThis.stopCustomerRealtime?.();
  globalThis.CustomerRealtimeInvalidation?.reset();
  invalidateCustomerDashboardLoads();
  invalidateCustomerNotificationState();
  if (typeof resetCustomerCustomRequestState === "function") {
    resetCustomerCustomRequestState();
  }
  if (typeof resetCustomerMediaState === "function") {
    resetCustomerMediaState();
  }
  authenticatedCustomer = null;
  customerProtectedRequestsEnabled = false;
  localStorage.removeItem("user");
  localStorage.removeItem("loggedInUser");
  DB.set("bookings", []);
  if (typeof customerBookingState !== "undefined") {
    customerBookingState.bookings = [];
    customerBookingState.availabilityBookings = [];
  }
  if (typeof customerOrdersState !== "undefined") customerOrdersState.orders = [];
  if (typeof notificationCache !== "undefined") notificationCache.customer = [];
}

function handleCustomerUnauthorized() {
  if (customerUnauthorizedHandled) return true;
  customerUnauthorizedHandled = true;
  clearCustomerAuthenticationState();
  closeAllDrops();
  closeCartPanel();
  closeCustomRequestPanel();
  closeReferenceImageViewer();
  hideChatbot();
  document.querySelectorAll(".modal-overlay.open, .confirm-modal.open").forEach(dialog => {
    deactivateCustomerDialog(dialog, { returnFocus: false });
  });
  switchView("auth", "login");
  showCustomAlert("Your session has expired. Please sign in again.", "Session Expired");
  return true;
}

function handleCustomerUnauthorizedResponse(response) {
  if (response?.status !== 401) return false;
  return handleCustomerUnauthorized();
}

let customerLogoutSubmitting = false;
let customerSignupSubmitting = false;
let customerLoginSubmitting = false;
let customerPasswordChangeSubmitting = false;
let customerManualResetSubmitting = false;

async function doLogout(){
  if (customerLogoutSubmitting) return;
  customerLogoutSubmitting = true;
  let serverLogoutSucceeded = false;

  try {
    const response = await fetch("/api/logout", {
      method: "POST",
      credentials: "same-origin"
    });
    await response.json().catch(() => ({}));
    serverLogoutSucceeded = response.ok;
  } catch {
    console.warn("Customer logout request could not be completed.");
  } finally {
    try {
      clearCustomerAuthenticationState();
      customerUnauthorizedHandled = false;

      clearDirectPackageBooking();
      clearCheckoutSelectionSource();
      clearPendingCustomerCheckout();
      if (typeof clearCheckoutAttemptMetadata === "function") {
        clearCheckoutAttemptMetadata();
      }
      [
        "checkout_mode",
        "checkout_event_addons",
        "redirect_after_login",
        "pending_package_id",
        "pending_service_id",
        "pending_rental_id",
        "pending_product_id"
      ].forEach(key => sessionStorage.removeItem(key));
      setSelectedCheckoutAddons([]);
      DB.set("cart", []);

      closeAllDrops();
      hideChatbot();
      clearChatbotMessages();

      const sidebar = document.getElementById("cart-sidebar");
      const overlay = document.getElementById("cart-overlay");
      if (sidebar) sidebar.classList.remove("open");
      if (overlay) overlay.classList.remove("open");

      try {
        await updateCartUI();
      } catch {
        console.warn("Customer cart display could not refresh during logout.");
      }
      switchView("guest");
      showSection("guest", "home");
      clearChatbotMessages();
      showToast(
        serverLogoutSucceeded ? "success" : "warning",
        serverLogoutSucceeded
          ? "Logged out successfully."
          : "Your local session was cleared, but server logout could not be confirmed."
      );
    } finally {
      customerLogoutSubmitting = false;
    }
  }
}


function normalizeCustomerAuthFullName(value) {
  const rawName = String(value || "");
  if (/[\u0000-\u001f\u007f]/.test(rawName)) return "";
  return rawName.trim().replace(/ {2,}/g, " ");
}

function isValidCustomerAuthFullName(value) {
  const name = normalizeCustomerAuthFullName(value);
  return name.length >= 2 && name.length <= 100;
}

function normalizeCustomerAuthEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function isValidCustomerAuthEmail(value) {
  const email = normalizeCustomerAuthEmail(value);
  return email.length > 0
    && email.length <= 254
    && !/\s/.test(email)
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidCustomerNewPassword(value) {
  return typeof value === "string"
    && value.length >= 8
    && value.length <= 128
    && /\S/.test(value);
}

function updateCustomerPasswordExperience({
  password = "",
  confirmPassword = "",
  barId,
  labelId,
  lengthId,
  contentId,
  matchId,
  confirmInputId,
  showMatch = false
}) {
  const lengthMet = password.length >= 8 && password.length <= 128;
  const contentMet = /\S/.test(password);
  const valid = lengthMet && contentMet;
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  const score = Number(lengthMet) + Number(contentMet);
  const strength = password.length === 0 ? "empty" : score === 2 ? "strong" : score === 1 ? "medium" : "weak";
  const label = document.getElementById(labelId);
  const bar = document.getElementById(barId);
  const lengthRequirement = document.getElementById(lengthId);
  const contentRequirement = document.getElementById(contentId);
  const matchFeedback = document.getElementById(matchId);
  const confirmInput = document.getElementById(confirmInputId);

  if (bar) bar.dataset.strength = strength;
  if (label) {
    label.textContent = strength === "strong" ? "Strong" : strength === "medium" ? "Medium" : "Weak";
    label.dataset.strength = strength;
  }
  lengthRequirement?.classList.toggle("is-met", lengthMet);
  contentRequirement?.classList.toggle("is-met", contentMet);

  if (matchFeedback) {
    matchFeedback.classList.toggle("is-match", showMatch && matches);
    matchFeedback.classList.toggle("is-mismatch", showMatch && !matches);
    matchFeedback.textContent = !showMatch
      ? ""
      : confirmPassword.length === 0
        ? "Confirm your password."
        : matches
          ? "Passwords match."
          : "Passwords do not match.";
  }
  if (confirmInput) {
    if (showMatch && !matches) {
      confirmInput.dataset.validationInvalid = "1";
      confirmInput.setAttribute("aria-invalid", "true");
    } else {
      delete confirmInput.dataset.validationInvalid;
      confirmInput.removeAttribute("aria-invalid");
    }
  }

  return { valid, matches };
}

function updateSignupPasswordUx(password, confirmPassword) {
  const confirmInput = document.getElementById("su-confirm-pass");
  return updateCustomerPasswordExperience({
    password,
    confirmPassword,
    barId: "pwd-bar",
    labelId: "signup-password-strength-label",
    lengthId: "signup-password-length",
    contentId: "signup-password-content",
    matchId: "su-confirm-pass-feedback",
    confirmInputId: "su-confirm-pass",
    showMatch: confirmInput?.dataset.validationTouched === "1"
      || confirmInput?.dataset.validationInvalid === "1"
  });
}

function updateManualResetPasswordUx() {
  const password = document.getElementById("reset-new-pass")?.value || "";
  const confirmPassword = document.getElementById("reset-confirm-pass")?.value || "";
  const confirmInput = document.getElementById("reset-confirm-pass");
  updateCustomerPasswordExperience({
    password,
    confirmPassword,
    barId: "manual-reset-password-strength-bar",
    labelId: "manual-reset-password-strength-label",
    lengthId: "manual-reset-password-length",
    contentId: "manual-reset-password-content",
    matchId: "manual-reset-password-match",
    confirmInputId: "reset-confirm-pass",
    showMatch: confirmInput?.dataset.validationTouched === "1"
      || confirmInput?.dataset.validationInvalid === "1"
  });
  const submitButton = document.getElementById("manual-reset-submit");
  if (submitButton) submitButton.disabled = customerManualResetSubmitting;
}

function setInlineFieldValidation(inputId, feedbackId, message = "") {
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

function focusFirstInvalidField(ids) {
  const input = ids.map(id => document.getElementById(id)).find(element => element?.getAttribute("aria-invalid") === "true");
  if (!input) return;
  input.scrollIntoView({ behavior: "smooth", block: "center" });
  input.focus({ preventScroll: true });
}

function validateManualResetField(id, force = false) {
  const input = document.getElementById(id);
  if (!input) return true;
  const shouldValidate = force || input.dataset.validationTouched === "1" || input.dataset.validationInvalid === "1";
  if (!shouldValidate) return true;
  const password = document.getElementById("reset-new-pass")?.value || "";
  const confirmPassword = document.getElementById("reset-confirm-pass")?.value || "";
  if (id === "reset-token") {
    return setInlineFieldValidation(id, "reset-token-feedback", input.value.trim() ? "" : "Enter your reset token.");
  }
  if (id === "reset-new-pass") {
    return setInlineFieldValidation(id, "reset-new-pass-feedback", isValidCustomerNewPassword(password) ? "" : "Password does not meet the requirements.");
  }
  updateManualResetPasswordUx();
  return confirmPassword.length > 0 && password === confirmPassword;
}

function validateManualResetForm({ focusInvalid = false } = {}) {
  const ids = ["reset-token", "reset-new-pass", "reset-confirm-pass"];
  ids.forEach(id => {
    const input = document.getElementById(id);
    if (input) input.dataset.validationTouched = "1";
    validateManualResetField(id, true);
  });
  const valid = ids.every(id => document.getElementById(id)?.getAttribute("aria-invalid") !== "true");
  if (!valid && focusInvalid) focusFirstInvalidField(ids);
  return valid;
}

function bindManualResetPasswordUx() {
  ["reset-token", "reset-new-pass", "reset-confirm-pass"].forEach(id => {
    const input = document.getElementById(id);
    if (!input || input.dataset.passwordUxBound === "1") return;
    input.addEventListener("input", () => {
      updateManualResetPasswordUx();
      if (input.dataset.validationInvalid === "1") validateManualResetField(id, true);
      if (id === "reset-new-pass" && document.getElementById("reset-confirm-pass")?.dataset.validationTouched === "1") {
        validateManualResetField("reset-confirm-pass", true);
      }
    });
    input.addEventListener("blur", () => {
      input.dataset.validationTouched = "1";
      validateManualResetField(id, true);
      updateManualResetPasswordUx();
    });
    input.dataset.passwordUxBound = "1";
  });
  updateManualResetPasswordUx();
}

function setSignupFieldFeedback(fieldId, message, state = "neutral") {
  const input = document.getElementById(fieldId);
  const feedback = document.getElementById(`${fieldId}-feedback`);
  if (!input || !feedback) return;

  feedback.textContent = message;
  feedback.classList.toggle("field-error", state === "error");

  if (state === "error") {
    input.setAttribute("aria-invalid", "true");
  } else {
    input.removeAttribute("aria-invalid");
  }
}

function updateSignupValidationFeedback() {
  return ["su-name", "su-email", "su-pass", "su-confirm-pass"]
    .map(id => validateSignupField(id))
    .every(Boolean);
}

function validateSignupField(id, force = false) {
  const input = document.getElementById(id);
  if (!input) return true;
  const shouldValidate = force || input.dataset.validationTouched === "1" || input.dataset.validationInvalid === "1";
  if (!shouldValidate) return true;
  const value = input.value || "";
  let message = "";
  if (id === "su-name") {
    message = !value.trim()
      ? "Enter your full name."
      : isValidCustomerAuthFullName(value) ? "" : "Enter a valid full name.";
  } else if (id === "su-email") {
    message = !value.trim()
      ? "Enter your email address."
      : isValidCustomerAuthEmail(value) ? "" : "Enter a valid email address.";
  } else if (id === "su-pass") {
    message = isValidCustomerNewPassword(value) ? "" : "Password does not meet the requirements.";
  } else if (id === "su-confirm-pass") {
    const password = document.getElementById("su-pass")?.value || "";
    message = !value ? "Confirm your password." : value === password ? "" : "Passwords do not match.";
  }
  setSignupFieldFeedback(id, message, message ? "error" : "neutral");
  if (message) input.dataset.validationInvalid = "1";
  else delete input.dataset.validationInvalid;
  return !message;
}

function validateSignupForm({ focusInvalid = false } = {}) {
  const ids = ["su-name", "su-email", "su-pass", "su-confirm-pass"];
  ids.forEach(id => {
    const input = document.getElementById(id);
    if (input) input.dataset.validationTouched = "1";
    validateSignupField(id, true);
  });
  const valid = ids.every(id => document.getElementById(id)?.getAttribute("aria-invalid") !== "true");
  if (!valid && focusInvalid) focusFirstInvalidField(ids);
  return valid;
}

function updateSignupButtonState() {
  const name = document.getElementById("su-name")?.value || "";
  const email = document.getElementById("su-email")?.value || "";
  const password = document.getElementById("su-pass")?.value || "";
  const confirmPassword = document.getElementById("su-confirm-pass")?.value || "";
  const btn = document.getElementById("signup-btn");

  if (!btn) return;

  const nameIsValid = isValidCustomerAuthFullName(name);
  const emailIsValid = isValidCustomerAuthEmail(email);
  const passwordIsValid = isValidCustomerNewPassword(password);
  const passwordsMatch = password === confirmPassword && confirmPassword.length > 0;
  const formIsValid = nameIsValid && emailIsValid && passwordIsValid && passwordsMatch;
  const status = document.getElementById("signup-form-status");

  btn.disabled = customerSignupSubmitting;
  updateSignupPasswordUx(password, confirmPassword);

  if (!status) return;
  status.classList.remove("field-error");
  status.textContent = customerSignupSubmitting
    ? "Sending your email verification code..."
    : formIsValid
      ? "Your account details are ready."
      : "";
}

function bindSignupValidation() {
  ["su-name", "su-email", "su-pass", "su-confirm-pass"].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.signupBound === "1") return;

    el.addEventListener("input", () => {
      if (el.dataset.validationInvalid === "1") validateSignupField(id, true);
      if (id === "su-pass" && document.getElementById("su-confirm-pass")?.dataset.validationTouched === "1") {
        validateSignupField("su-confirm-pass", true);
      }
      updateSignupButtonState();
    });

    el.addEventListener("blur", () => {
      el.dataset.validationTouched = "1";
      validateSignupField(id, true);
      updateSignupButtonState();
    });

    el.dataset.signupBound = "1";
  });

  updateSignupButtonState();
}

function togglePassword(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;

  const isHidden = input.type === "password";
  input.type = isHidden ? "text" : "password";

  const eyeIcon = btn.querySelector(".eye-icon");
  if (eyeIcon) eyeIcon.textContent = isHidden ? "visibility_off" : "visibility";

  btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
}

function confirmLogout(){
  showConfirm({
    icon: "logout",
    title: "Confirm Logout",
    msg: "Are you sure you want to log out?",
    btnLabel: "Logout",
    btnClass: "btn-danger",
    onConfirm: doLogout
  });
}

function showAuthSection(s){
  if (s !== "signup" && typeof resetSignupVerification === "function") resetSignupVerification();
  ['login','signup','forgot','reset'].forEach(x=>{
    const el = document.getElementById('auth-' + x);
    if (el) el.hidden = x !== s;
  });

  if (s === "login") {
    bindLoginEnterKey();
  }
  if (s === "signup") {
    bindSignupValidation();
    updateSignupButtonState();
  }
  if (s === "reset") {
    bindManualResetPasswordUx();
  }
}

function resetAuthForms(){
  if (typeof resetSignupVerification === "function") resetSignupVerification();
  const ids = [
    "login-email",
    "login-pass",
    "su-name",
    "su-email",
    "su-pass",
    "su-confirm-pass",
    "forgot-email",
    "reset-token",
    "reset-new-pass",
    "reset-confirm-pass"
  ];

  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.value = "";
      delete el.dataset.signupTouched;
      delete el.dataset.validationTouched;
      delete el.dataset.validationInvalid;
      el.removeAttribute("aria-invalid");
    }
  });

  ["login-pass", "su-pass", "su-confirm-pass", "reset-new-pass",
    "reset-confirm-pass"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.type = "password";
  });

  checkPwdStrength("");
  updateManualResetPasswordUx();
  updateSignupButtonState();
  ["su-name", "su-email", "su-pass", "su-confirm-pass", "reset-token", "reset-new-pass"].forEach(id => {
    const feedback = document.getElementById(`${id}-feedback`);
    if (feedback) feedback.textContent = "";
  });
  const manualMatch = document.getElementById("manual-reset-password-match");
  if (manualMatch) manualMatch.textContent = "";
}

function requestGuestCatalogueLogin({ section, itemId = null, action = "continue", message = "" } = {}) {
  if (getLoggedInCustomer()) return false;

  closeProductDetailModal();
  closeCustomerPackageDetail();
  if (document.getElementById("custom-alert")?.classList.contains("open")) closeCustomAlert();
  if (document.getElementById("confirm-modal")?.classList.contains("open")) closeConfirm();

  const normalizedSection = ["packages", "services", "rentals", "products"].includes(section)
    ? section
    : "products";
  const pendingKeys = {
    packages: "pending_package_id",
    services: "pending_service_id",
    rentals: "pending_rental_id",
    products: "pending_product_id"
  };
  Object.values(pendingKeys).forEach(key => sessionStorage.removeItem(key));
  sessionStorage.setItem("redirect_after_login", normalizedSection);
  if (Number(itemId) > 0) sessionStorage.setItem(pendingKeys[normalizedSection], String(Number(itemId)));

  const messages = {
    packages: "Please log in to continue booking this package.",
    services: "Please log in to continue booking this service.",
    rentals: "Please log in to add this rental item.",
    products: "Please log in to add this shop item to your cart."
  };
  showToast("info", message || messages[normalizedSection] || `Please log in to ${action}.`);
  switchView("auth", "login");
  return true;
}



function checkPwdStrength(val){
  updateSignupPasswordUx(
    String(val || ""),
    document.getElementById("su-confirm-pass")?.value || ""
  );
}

async function doSignup() {
  if (customerSignupSubmitting) return;
  const full_name = normalizeCustomerAuthFullName(
    document.getElementById("su-name")?.value
  );
  const email = normalizeCustomerAuthEmail(
    document.getElementById("su-email")?.value
  );
  const password = document.getElementById("su-pass")?.value;
  const confirmPassword = document.getElementById("su-confirm-pass")?.value;
  const submitButton = document.getElementById("signup-btn");

  if (!validateSignupForm({ focusInvalid: true })) return;

  const signupGeneration = signupVerification.generation;
  customerSignupSubmitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Sending Code...";
  }
  updateSignupButtonState();

  try {
    const response = await fetch("/api/signup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ full_name, email, password })
    });

    const data = await response.json().catch(() => ({}));

    if (signupGeneration !== signupVerification.generation) {
      if (response.ok) void fetch("/api/signup/cancel", { method: "POST", keepalive: true }).catch(() => {});
      return;
    }
    if (!response.ok) {
      showCustomAlert(
        data.message || "Unable to create the account right now.",
        response.status === 429 ? "Too Many Attempts" : "Signup Error"
      );
      return;
    }

    if (data.step !== "email") throw new Error("Unexpected signup response");
    document.getElementById("su-pass").value = "";
    document.getElementById("su-confirm-pass").value = "";
    beginSignupEmailVerification();
  } catch {
    console.warn("Customer signup request could not be completed.");
    if (signupGeneration === signupVerification.generation) showCustomAlert("Unable to create the account right now.", "Signup Error");
  } finally {
    customerSignupSubmitting = false;
    if (submitButton) submitButton.textContent = "Continue to Email Verification";
    updateSignupButtonState();
  }
}

function getLoggedInUser() {
  return getLoggedInCustomer();
}

function getUserDisplayName() {
  const user = getLoggedInUser();
  return user?.full_name || user?.name || user?.customer_name || "Customer";
}

function getUserInitial() {
  const name = getUserDisplayName().trim();
  return name ? name.charAt(0).toUpperCase() : "C";
}

function updateCustomerHeaderUI() {
  const user = getLoggedInUser();
  if (!user) return;

  const displayName = user.full_name || user.name || user.customer_name || "Customer";
  const displayRole = user.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : "Customer";

  document.querySelectorAll(".js-customer-name").forEach(el => {
    el.textContent = displayName;
  });

  document.querySelectorAll(".js-customer-role").forEach(el => {
    el.textContent = displayRole;
  });

  document.querySelectorAll(".js-customer-email").forEach(el => {
    el.textContent = user.email || "Customer account";
  });

  document.querySelectorAll(".js-customer-initial").forEach(el => {
    const image = getCustomerProfileImage(user);
    el.classList.toggle("has-image", !!image);
    el.innerHTML = image
      ? `<img src="${escHtml(image)}" alt="${escHtml(displayName)} profile photo">`
      : escHtml(displayName.charAt(0).toUpperCase());
  });
}

function completeCustomerLogin(user) {
  if (user?.role !== "customer") {
    window.location.href = "/admin.html";
    return true;
  }

  if (!setAuthenticatedCustomer(user)) {
    showCustomAlert(
      "Unable to establish a customer session.",
      "Login Error"
    );
    return false;
  }

  const redirectAfterLogin =
    sessionStorage.getItem("redirect_after_login");

  sessionStorage.removeItem("redirect_after_login");

  if (redirectAfterLogin === "products_cart") {
    switchView("customer", "products");
    updateCustomerHeaderUI();
    custNav("products");

    setTimeout(() => {
      openCartPanel();

      showToast(
        "success",
        "You are logged in. Review your summary to continue."
      );
    }, 150);

    return true;
  }

  if (
    ["packages", "services", "rentals", "products"]
      .includes(redirectAfterLogin)
  ) {
    const pendingKeys = {
      packages: "pending_package_id",
      services: "pending_service_id",
      rentals: "pending_rental_id",
      products: "pending_product_id"
    };

    const pendingItemId =
      Number(
        sessionStorage.getItem(
          pendingKeys[redirectAfterLogin]
        ) || 0
      );

    Object.values(pendingKeys)
      .forEach(key => {
        sessionStorage.removeItem(key);
      });

    switchView(
      "customer",
      redirectAfterLogin
    );

    updateCustomerHeaderUI();
    custNav(redirectAfterLogin);

    let restoreAttempts = 0;

    const restoreCatalogueItem = () => {
      if (!pendingItemId) return;

      if (
        redirectAfterLogin === "packages" &&
        customerPackagesCache.some(
          item =>
            Number(item.id) ===
            pendingItemId
        )
      ) {
        openCustomerPackageDetail(
          pendingItemId
        );
        return;
      }

      if (
        redirectAfterLogin === "services" &&
        customerServicesCache.some(
          item =>
            Number(item.id) ===
            pendingItemId
        )
      ) {
        openServiceDetailModal(
          pendingItemId,
          {
            stage: "overview",
            scope: "customer"
          }
        );
        return;
      }

      const inventorySource =
        redirectAfterLogin === "rentals"
          ? customerRentalsCache
          : customerInventoryCache;

      if (
        ["rentals", "products"]
          .includes(redirectAfterLogin) &&
        inventorySource.some(
          item =>
            Number(item.id) ===
            pendingItemId
        )
      ) {
        openProductDetailModal(
          pendingItemId
        );
        return;
      }

      if (restoreAttempts++ < 20) {
        setTimeout(
          restoreCatalogueItem,
          100
        );
      }
    };

    setTimeout(
      restoreCatalogueItem,
      100
    );

    return true;
  }

  switchView(
    "customer",
    "dashboard"
  );

  updateCustomerHeaderUI();

  return true;
}

async function doLogin() {
  if (customerLoginSubmitting) return;
  const email = normalizeCustomerAuthEmail(
    document.getElementById("login-email")?.value
  );
  const password = document.getElementById("login-pass")?.value;
  const submitButton = document.getElementById("customer-login-submit");

  if (!email || !password) {
    showCustomAlert("Email and password are required.", "Login Error");
    return;
  }
  if (!isValidCustomerAuthEmail(email) || password.length > 128) {
    showCustomAlert("Invalid email or password", "Login Error");
    return;
  }

  customerLoginSubmitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Signing In...";
  }
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      showCustomAlert(
        data.message || "Unable to sign in right now.",
        response.status === 429 ? "Too Many Attempts" : "Login Error"
      );
      return;
    }

    const passwordInput = document.getElementById("login-pass");
    if (passwordInput) passwordInput.value = "";

 completeCustomerLogin(data.user);
  }
  catch {
    console.warn("Customer login request could not be completed.");
    showCustomAlert("Unable to connect to the server.", "Error");
  } finally {
    customerLoginSubmitting = false;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Log In";
    }
  }
}

function bindLoginEnterKey() {
  ["login-email", "login-pass"].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.enterBound === "1") return;

    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        doLogin();
      }
    });

    el.dataset.enterBound = "1";
  });
}

function clearAuthFields(){
  const ids = ['login-email','login-pass','su-name','su-email','su-pass','su-confirm-pass'];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if(el) {
      el.value = '';
      if (id.startsWith("su-")) {
        delete el.dataset.signupTouched;
        delete el.dataset.validationTouched;
        delete el.dataset.validationInvalid;
        el.removeAttribute("aria-invalid");
      }
    }
  });

  const pwdBar = document.getElementById('pwd-bar');
  if(pwdBar) pwdBar.dataset.strength = 'empty';

  updateSignupButtonState();
}

function updateCustomerPasswordChangeUx() {
  const password = document.getElementById("cs-newpw")?.value || "";
  const confirmPassword = document.getElementById("cs-conpw")?.value || "";
  const confirmInput = document.getElementById("cs-conpw");
  updateCustomerPasswordExperience({
    password,
    confirmPassword,
    barId: "customer-change-password-strength-bar",
    labelId: "customer-change-password-strength-label",
    lengthId: "customer-change-password-length",
    contentId: "customer-change-password-content",
    matchId: "customer-change-password-match",
    confirmInputId: "cs-conpw",
    showMatch: confirmInput?.dataset.validationTouched === "1"
      || confirmInput?.dataset.validationInvalid === "1"
  });
  const submitButton = document.getElementById("customer-password-submit");
  if (submitButton) submitButton.disabled = customerPasswordChangeSubmitting;
}

function validateCustomerPasswordChangeField(id, force = false) {
  const input = document.getElementById(id);
  if (!input) return true;
  const shouldValidate = force || input.dataset.validationTouched === "1" || input.dataset.validationInvalid === "1";
  if (!shouldValidate) return true;
  const currentPassword = document.getElementById("cs-oldpw")?.value || "";
  const password = document.getElementById("cs-newpw")?.value || "";
  const confirmPassword = document.getElementById("cs-conpw")?.value || "";
  if (id === "cs-oldpw") {
    return setInlineFieldValidation(id, "cs-oldpw-feedback", currentPassword ? "" : "Enter your current password.");
  }
  if (id === "cs-newpw") {
    const message = !isValidCustomerNewPassword(password)
      ? "Password does not meet the requirements."
      : currentPassword && password === currentPassword
        ? "Choose a password different from your current password."
        : "";
    return setInlineFieldValidation(id, "cs-newpw-feedback", message);
  }
  updateCustomerPasswordChangeUx();
  return confirmPassword.length > 0 && password === confirmPassword;
}

function validateCustomerPasswordChangeForm({ focusInvalid = false } = {}) {
  const ids = ["cs-oldpw", "cs-newpw", "cs-conpw"];
  ids.forEach(id => {
    const input = document.getElementById(id);
    if (input) input.dataset.validationTouched = "1";
    validateCustomerPasswordChangeField(id, true);
  });
  const valid = ids.every(id => document.getElementById(id)?.getAttribute("aria-invalid") !== "true");
  if (!valid && focusInvalid) focusFirstInvalidField(ids);
  return valid;
}

function bindCustomerPasswordChangeUx() {
  ["cs-oldpw", "cs-newpw", "cs-conpw"].forEach(id => {
    const input = document.getElementById(id);
    if (!input || input.dataset.passwordUxBound === "1") return;
    input.addEventListener("input", () => {
      updateCustomerPasswordChangeUx();
      if (input.dataset.validationInvalid === "1") validateCustomerPasswordChangeField(id, true);
      if (id === "cs-newpw" && document.getElementById("cs-conpw")?.dataset.validationTouched === "1") {
        validateCustomerPasswordChangeField("cs-conpw", true);
      }
      if (id === "cs-oldpw" && document.getElementById("cs-newpw")?.dataset.validationTouched === "1") {
        validateCustomerPasswordChangeField("cs-newpw", true);
      }
    });
    input.addEventListener("blur", () => {
      input.dataset.validationTouched = "1";
      validateCustomerPasswordChangeField(id, true);
      updateCustomerPasswordChangeUx();
    });
    input.dataset.passwordUxBound = "1";
  });
  updateCustomerPasswordChangeUx();
}

async function changePassword() {
  if (customerPasswordChangeSubmitting) return;
  const user = getLoggedInCustomer();
  if (!user) {
    showCustomAlert("No logged in user found.", "Error");
    return;
  }

  const currentPassword = document.getElementById("cs-oldpw")?.value;
  const newPassword = document.getElementById("cs-newpw")?.value;
  const confirmPassword = document.getElementById("cs-conpw")?.value;
  const submitButton = document.getElementById("customer-password-submit");

  if (!validateCustomerPasswordChangeForm({ focusInvalid: true })) return;

  customerPasswordChangeSubmitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Updating Password...";
  }

  try {
    const response = await fetch("/api/change-password", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        currentPassword,
        newPassword,
        confirmPassword
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (handleCustomerUnauthorizedResponse(response)) return;
      showCustomAlert(
        data.message || "Unable to update the password right now.",
        response.status === 429 ? "Too Many Attempts" : "Password Error"
      );
      return;
    }

    document.getElementById("cs-oldpw").value = "";
    document.getElementById("cs-newpw").value = "";
    document.getElementById("cs-conpw").value = "";

    clearCustomerAuthenticationState();
    customerUnauthorizedHandled = false;
    closeAllDrops();
    closeCartPanel();
    closeCustomRequestPanel();
    closeReferenceImageViewer();
    hideChatbot();
    switchView("auth", "login");
    showCustomAlert(
      "Password updated successfully. Please sign in again.",
      "Success"
    );
  } catch {
    console.warn("Customer password-change request could not be completed.");
    showCustomAlert("Unable to update the password right now.", "Password Error");
  } finally {
    customerPasswordChangeSubmitting = false;
    if (submitButton) {
      submitButton.textContent = "Update Password";
    }
    updateCustomerPasswordChangeUx();
  }
}

function getLoggedInCustomer() {
  return customerProtectedRequestsEnabled && authenticatedCustomer?.role === "customer"
    ? authenticatedCustomer
    : null;
}

async function restoreSessionOnLoad() {


  localStorage.removeItem("loggedInUser");
  localStorage.removeItem("user");

  try {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.authenticated && data.user?.role === "customer") {
      setAuthenticatedCustomer(data.user);
      switchView(
        "customer",
        typeof requestedCustomerPageFromLocation === "function"
          ? requestedCustomerPageFromLocation()
          : "dashboard"
      );
      updateCustomerHeaderUI();
      return true;
    }
    clearCustomerAuthenticationState();
  } catch (error) {
    console.error("Customer session validation failed:", error);
  }
  return false;
}

function openRequestedAuthViewFromUrl() {
  const url = new URL(window.location.href);
  const requestedAuthView = url.searchParams.get("auth");
  if (!["login", "forgot"].includes(requestedAuthView)) return false;

  switchView("auth", requestedAuthView);
  url.searchParams.delete("auth");

  const query = url.searchParams.toString();
  const cleanUrl = `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
  history.replaceState({}, document.title, cleanUrl);
  return true;
}
