// Customer auth helpers restored for forgot/reset password flow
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
    err.style.display = 'none';
    err.textContent = '';
  }

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (err) {
      err.textContent = 'Enter a valid email address.';
      err.style.display = 'block';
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
        err.style.display = 'block';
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

  if (!token || !newPassword || !confirmPassword) {
    showCustomAlert('Please fill in all reset password fields.', 'Missing Fields');
    return;
  }

  if (newPassword.length < 8 || newPassword.length > 128 || !/\S/.test(newPassword)) {
    showCustomAlert('Password must be between 8 and 128 characters and contain at least one non-whitespace character.', 'Weak Password');
    return;
  }

  if (newPassword !== confirmPassword) {
    showCustomAlert('Passwords do not match.', 'Password Mismatch');
    return;
  }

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
    submitButton.disabled = false;
    submitButton.textContent = 'Reset Password';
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
    invalidateCustomerDashboardLoads();
    invalidateCustomerNotificationState();
    DB.set("bookings", []);
    if (typeof customerBookingState !== "undefined") {
      customerBookingState.bookings = [];
      customerBookingState.availabilityBookings = [];
    }
  }
  authenticatedCustomer = nextCustomer;
  checkoutAuthenticatedCustomer = authenticatedCustomer;
  customerProtectedRequestsEnabled = true;
  customerUnauthorizedHandled = false;
  localStorage.setItem("user", JSON.stringify(authenticatedCustomer));
  localStorage.setItem("loggedInUser", JSON.stringify(authenticatedCustomer));
  return authenticatedCustomer;
}

function clearCustomerAuthenticationState() {
  invalidateCustomerDashboardLoads();
  invalidateCustomerNotificationState();
  authenticatedCustomer = null;
  checkoutAuthenticatedCustomer = null;
  customerProtectedRequestsEnabled = false;
  currentUser = null;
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

// -- ACTIVITY + NOTIFICATIONS --------------------------------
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

function updateSignupValidationFeedback({ name, email, password, confirmPassword }) {
  const nameTouched = document.getElementById("su-name")?.dataset.signupTouched === "1";
  const emailTouched = document.getElementById("su-email")?.dataset.signupTouched === "1";
  const confirmTouched = document.getElementById("su-confirm-pass")?.dataset.signupTouched === "1";
  const nameIsValid = isValidCustomerAuthFullName(name);
  const emailIsValid = isValidCustomerAuthEmail(email);

  setSignupFieldFeedback(
    "su-name",
    nameTouched && !nameIsValid ? "Enter a valid full name." : "",
    nameTouched && !nameIsValid ? "error" : "neutral"
  );
  setSignupFieldFeedback(
    "su-email",
    emailTouched && !emailIsValid ? "Enter a valid email address." : "",
    emailTouched && !emailIsValid ? "error" : "neutral"
  );

  if (!password) {
    setSignupFieldFeedback("su-pass", "Use 8–128 characters.");
  } else if (!/\S/.test(password)) {
    setSignupFieldFeedback(
      "su-pass",
      "Password must contain at least one non-whitespace character.",
      "error"
    );
  } else if (password.length < 8) {
    setSignupFieldFeedback(
      "su-pass",
      `Password needs at least 8 characters. ${password.length}/8`,
      "error"
    );
  } else if (password.length > 128) {
    setSignupFieldFeedback(
      "su-pass",
      "Password must not exceed 128 characters.",
      "error"
    );
  } else {
    setSignupFieldFeedback("su-pass", "Password length is valid.");
  }

  if (!confirmPassword) {
    setSignupFieldFeedback("su-confirm-pass", "");
  } else if (confirmTouched && password !== confirmPassword) {
    setSignupFieldFeedback("su-confirm-pass", "Passwords do not match.", "error");
  } else if (confirmTouched && password === confirmPassword) {
    setSignupFieldFeedback("su-confirm-pass", "Passwords match.");
  }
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

  btn.disabled = customerSignupSubmitting || !formIsValid;
  updateSignupValidationFeedback({ name, email, password, confirmPassword });

  if (!status) return;
  status.classList.remove("field-error");
  status.textContent = customerSignupSubmitting
    ? "Creating your account..."
    : formIsValid
      ? "Your account details are ready."
      : "";
}

function bindSignupValidation() {
  ["su-name", "su-email", "su-pass", "su-confirm-pass"].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.signupBound === "1") return;

    el.addEventListener("input", () => {
      el.dataset.signupTouched = "1";
      if (id === "su-pass") {
        checkPwdStrength(el.value);
      }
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
  ['login','signup','forgot','reset'].forEach(x=>{
    const el = document.getElementById('auth-' + x);
    if (el) el.style.display = (x === s) ? 'block' : 'none';
  });

  if (s === "login") {
    bindLoginEnterKey();
  }
  if (s === "signup") {
    bindSignupValidation();
    updateSignupButtonState();
  }
}

function resetAuthForms(){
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
      if (id.startsWith("su-")) {
        delete el.dataset.signupTouched;
        el.removeAttribute("aria-invalid");
      }
    }
  });

  ["login-pass", "su-pass", "su-confirm-pass", "reset-new-pass",
    "reset-confirm-pass"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.type = "password";
  });

  checkPwdStrength("");
  updateSignupButtonState();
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

// -- CART -----------------------------------------------------

function checkPwdStrength(val){
  const bar = document.getElementById("pwd-bar");
  if (!bar) return;

  if (!val) {
    bar.style.width = "0%";
    bar.style.background = "#e2e8f0";
    return;
  }

  if (val.length < 8 || val.length > 128 || !/\S/.test(val)) {
    bar.style.width = "33%";
    bar.style.background = "#ef4444";
    return;
  }

  const strengthSignals = [
    val.length >= 12,
    /[A-Z]/.test(val) && /[a-z]/.test(val),
    /[0-9]/.test(val),
    /[^A-Za-z0-9]/.test(val)
  ].filter(Boolean).length;
  const isStrong = strengthSignals >= 2;

  bar.style.width = isStrong ? "100%" : "66%";
  bar.style.background = isStrong ? "#22c55e" : "#f59e0b";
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

  if (!full_name || !email || !password || !confirmPassword) {
    showCustomAlert("All fields are required.", "Missing Fields");
    return;
  }
  if (!isValidCustomerAuthFullName(full_name)) {
    showCustomAlert("Enter a valid full name.", "Invalid Name");
    return;
  }
  if (!isValidCustomerAuthEmail(email)) {
    showCustomAlert("Please enter a valid email address.", "Invalid Email");
    return;
  }
  if (!isValidCustomerNewPassword(password)) {
    showCustomAlert(
      "Password must be between 8 and 128 characters and contain at least one non-whitespace character.",
      "Invalid Password"
    );
    return;
  }
  if (password !== confirmPassword) {
    showCustomAlert("Passwords do not match.", "Password Mismatch");
    return;
  }

  customerSignupSubmitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Creating Account...";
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

    if (!response.ok) {
      showCustomAlert(
        data.message || "Unable to create the account right now.",
        response.status === 429 ? "Too Many Attempts" : "Signup Error"
      );
      return;
    }

    showCustomAlert("Signup successful!", "Success");

    clearAuthFields();

    showAuthSection("login");
  } catch {
    console.warn("Customer signup request could not be completed.");
    showCustomAlert("Unable to create the account right now.", "Signup Error");
  } finally {
    customerSignupSubmitting = false;
    if (submitButton) submitButton.textContent = "Create Account";
    updateSignupButtonState();
  }
}

function getLoggedInUser() {
  try {
    const storedUser = JSON.parse(localStorage.getItem("loggedInUser")) ||
      JSON.parse(localStorage.getItem("user")) ||
      null;
    return storedUser?.role === "customer" ? authenticatedCustomer : storedUser;
  } catch {
    return null;
  }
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

    if (data.user?.role !== "customer") {
      window.location.href = "/admin.html";
      return;
    }

    if (!setAuthenticatedCustomer(data.user)) {
      showCustomAlert("Unable to establish a customer session.", "Login Error");
      return;
    }

        const redirectAfterLogin = sessionStorage.getItem("redirect_after_login");
        sessionStorage.removeItem("redirect_after_login");

        if (redirectAfterLogin === "products_cart") {
          currentUser = "customer";

          switchView("customer", "products");
          updateCustomerHeaderUI();
          custNav("products");

          setTimeout(() => {
            openCartPanel();
            showToast("success", "You are logged in. Review your summary to continue.");
          }, 150);

          return;
        }

        if (["packages", "services", "rentals", "products"].includes(redirectAfterLogin)) {
          const pendingKeys = {
            packages: "pending_package_id",
            services: "pending_service_id",
            rentals: "pending_rental_id",
            products: "pending_product_id"
          };
          const pendingItemId = Number(sessionStorage.getItem(pendingKeys[redirectAfterLogin]) || 0);
          Object.values(pendingKeys).forEach(key => sessionStorage.removeItem(key));
          currentUser = "customer";
          switchView("customer", redirectAfterLogin);
          updateCustomerHeaderUI();
          custNav(redirectAfterLogin);
          let restoreAttempts = 0;
          const restoreCatalogueItem = () => {
            if (!pendingItemId) return;
            if (redirectAfterLogin === "packages" && customerPackagesCache.some(item => Number(item.id) === pendingItemId)) {
              openCustomerPackageDetail(pendingItemId);
              return;
            }
            if (redirectAfterLogin === "services" && customerServicesCache.some(item => Number(item.id) === pendingItemId)) {
              openServiceDetailModal(pendingItemId, { stage: "overview", scope: "customer" });
              return;
            }
            const inventorySource = redirectAfterLogin === "rentals" ? customerRentalsCache : customerInventoryCache;
            if (["rentals", "products"].includes(redirectAfterLogin) && inventorySource.some(item => Number(item.id) === pendingItemId)) {
              openProductDetailModal(pendingItemId);
              return;
            }
            if (restoreAttempts++ < 20) setTimeout(restoreCatalogueItem, 100);
          };
          setTimeout(restoreCatalogueItem, 100);
          return;
        }

        switchView("customer", "dashboard");
        updateCustomerHeaderUI();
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
        el.removeAttribute("aria-invalid");
      }
    }
  });

  const pwdBar = document.getElementById('pwd-bar');
  if(pwdBar) pwdBar.style.width = '0%';

  updateSignupButtonState();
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

  if (!currentPassword || !newPassword || !confirmPassword) {
    showCustomAlert("All password fields are required.", "Missing Fields");
    return;
  }
  if (currentPassword.length > 128) {
    showCustomAlert("Current password is incorrect.", "Password Error");
    return;
  }
  if (!isValidCustomerNewPassword(newPassword)) {
    showCustomAlert(
      "Password must be between 8 and 128 characters and contain at least one non-whitespace character.",
      "Invalid Password"
    );
    return;
  }
  if (newPassword !== confirmPassword) {
    showCustomAlert("New passwords do not match.", "Password Mismatch");
    return;
  }
  if (newPassword === currentPassword) {
    showCustomAlert(
      "Choose a password different from your current password.",
      "Password Unchanged"
    );
    return;
  }

  customerPasswordChangeSubmitting = true;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Updating Password...";
  }

  try {
    const response = await fetch(`/api/change-password/${user.id}`, {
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
      submitButton.disabled = false;
      submitButton.textContent = "Update Password";
    }
  }
}

function getLoggedInCustomer() {
  return customerProtectedRequestsEnabled && authenticatedCustomer?.role === "customer"
    ? authenticatedCustomer
    : null;
}

async function restoreSessionOnLoad() {
  let savedUser = null;
  try {
    savedUser =
      JSON.parse(localStorage.getItem("loggedInUser") || "null") ||
      JSON.parse(localStorage.getItem("user") || "null");
  } catch {
    localStorage.removeItem("loggedInUser");
    localStorage.removeItem("user");
  }

  if (savedUser?.role === "admin") {
    localStorage.removeItem("loggedInUser");
    localStorage.removeItem("user");
    showCustomAlert("Admin accounts must sign in through the admin page.", "Access Denied");
    switchView("auth", "login");
    return false;
  }

  try {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.authenticated && data.user?.role === "customer") {
      setAuthenticatedCustomer(data.user);
      switchView("customer");
      updateCustomerHeaderUI();
      return true;
    }
    if (response.status === 401 && savedUser?.role === "customer") {
      handleCustomerUnauthorized();
      return false;
    }
    clearCustomerAuthenticationState();
  } catch (error) {
    console.error("Customer session validation failed:", error);
  }
  return false;
}

function openRequestedAuthViewFromUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.get("auth") !== "login") return false;

  switchView("auth", "login");
  url.searchParams.delete("auth");

  const query = url.searchParams.toString();
  const cleanUrl = `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
  history.replaceState({}, document.title, cleanUrl);
  return true;
}
