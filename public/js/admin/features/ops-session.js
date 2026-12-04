

const ADMIN_STORAGE_KEY = "adminUser";
const ADMIN_ROLES = new Set(["admin", "staff", "owner"]);

function isAllowedAdminRole(role) {
  return ADMIN_ROLES.has(normalize(role));
}

function safeAdminUser(user = {}) {
  if (!user || typeof user !== "object") return null;
  const role = normalize(firstValue(user, ["role"], ""));
  if (!isAllowedAdminRole(role)) return null;
  const name = String(firstValue(user, ["full_name", "name", "username"], "Management User")).trim() || "Management User";
  return {
    id: firstValue(user, ["id", "user_id"], ""),
    full_name: name,
    email: String(firstValue(user, ["email"], "")).trim(),
    phone: String(firstValue(user, ["phone"], "")).trim(),
    address: String(firstValue(user, ["address"], "")).trim(),
    profile_image: String(firstValue(user, ["profile_image"], "")).trim(),
    role,
  };
}

function managementRoleLabel(roleValue = "") {
  const role = normalize(roleValue);
  return {
    admin: "System Administrator",
    owner: "Owner",
    staff: "Staff",
    customer: "Customer"
  }[role] || role.replaceAll("_", " ").replace(/\b\w/g, character =>
    character.toUpperCase()
  );
}

function syncAdminRoleVisibility() {
  const administrator =
    normalize(appState.adminUser?.role) === "admin";

  $all("[data-admin-role-only]").forEach(element => {
    element.hidden = !administrator;
  });
}

function updateAdminProfile(user = {}) {
  const name = String(firstValue(user, ["full_name", "name"], "Management User")).trim() || "Management User";
  const role = normalize(firstValue(user, ["role"], "admin")) || "admin";
  const roleLabel = managementRoleLabel(role);
  setText("adminProfileName", name);
  setText("adminProfileRole", roleLabel);
  setText("adminAvatarInitial", name.charAt(0).toUpperCase() || "A");
  if (typeof renderAdminAccountPages === "function") renderAdminAccountPages();
}

function setAdminSession(user) {
  const safeUser = safeAdminUser(user);

  if (!safeUser) {
    return null;
  }

  resetAdminSessionExpiryHandling();
  appState.adminUser = safeUser;
  syncAdminRoleVisibility();
  updateAdminProfile(safeUser);



  localStorage.removeItem(ADMIN_STORAGE_KEY);
  localStorage.removeItem("adminName");
  localStorage.removeItem("adminRole");

  return safeUser;
}

function clearAdminSession() {
  globalThis.cancelAiWorkspaceVoiceInput?.();
  globalThis.resetMediaCaptionState?.();
  globalThis.resetVideoStudioState?.();
  globalThis.stopBackofficeRealtime?.();
  appState.adminUser = null;
  syncAdminRoleVisibility();
  localStorage.removeItem(ADMIN_STORAGE_KEY);
  localStorage.removeItem("adminName");
  localStorage.removeItem("adminRole");
}

function setAdminAuthError(message = "") {
  const errorEl = $("#adminLoginError");
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.classList.toggle("is-hidden", !message);
}

function setAdminLoginLoading(isLoading) {
  const submitBtn = $("#adminLoginSubmit");
  const submitText = $("#adminLoginSubmitText");
  const emailInput = $("#adminLoginEmail");
  const passwordInput = $("#adminLoginPassword");
  const toggleBtn = $("#adminPasswordToggle");
  if (submitBtn) submitBtn.disabled = isLoading;
  if (emailInput) emailInput.disabled = isLoading;
  if (passwordInput) passwordInput.disabled = isLoading;
  if (toggleBtn) toggleBtn.disabled = isLoading;
  if (submitText) submitText.textContent = isLoading ? "Signing in..." : "Login";
}

function showAdminShell() {
  document.body.classList.remove("auth-pending");
  $("#adminAuthScreen")?.classList.add("is-hidden");
  $("#adminAuthScreen")?.setAttribute("aria-hidden", "true");
  const shell = $("#adminShell");
  shell?.classList.remove("is-hidden");
  shell?.setAttribute("aria-hidden", "false");
}

function showAdminLoginScreen() {
  document.body.classList.remove("auth-pending", "modal-open", "mobile-sidebar-open", "sidebar-collapsed");
  $("#adminShell")?.classList.add("is-hidden");
  $("#adminShell")?.setAttribute("aria-hidden", "true");
  $("#adminAuthScreen")?.classList.remove("is-hidden");
  $("#adminAuthScreen")?.setAttribute("aria-hidden", "false");
}

function resetAdminLoginForm() {
  $("#adminLoginForm")?.reset();
  const passwordInput = $("#adminLoginPassword");
  const toggleIcon = $("#adminPasswordToggleIcon");
  const toggleBtn = $("#adminPasswordToggle");
  if (passwordInput) passwordInput.type = "password";
  if (toggleIcon) toggleIcon.textContent = "visibility";
  if (toggleBtn) {
    toggleBtn.setAttribute("aria-label", "Show password");
    toggleBtn.setAttribute("aria-pressed", "false");
  }
  setAdminAuthError("");
  setAdminLoginLoading(false);
  adminPasskeyLoginSubmitting = false;
setAdminPasskeyLoginLoading(false);
}

let adminPasskeyLoginSubmitting = false;


function adminPasskeysSupported() {
  return Boolean(
    window.isSecureContext &&
    window.PublicKeyCredential &&
    window.SimpleWebAuthnBrowser &&
    typeof window
      .SimpleWebAuthnBrowser
      .startAuthentication === "function"
  );
}


function setAdminPasskeyLoginLoading(
  isLoading
) {
  const button =
    $("#adminPasskeyLogin");

  const text =
    $("#adminPasskeyLoginText");

  if (button) {
    button.disabled = isLoading;
  }

  if (text) {
    text.textContent =
      isLoading
        ? "Preparing Passkey..."
        : "Sign in with Passkey";
  }
}


function adminPasskeyErrorMessage(error) {
  const name =
    String(error?.name || "");

  if (name === "NotAllowedError") {
    return (
      "Passkey sign-in was cancelled or timed out."
    );
  }

  if (name === "SecurityError") {
    return (
      "Passkey sign-in is not available from this website address."
    );
  }

  return (
    error?.message ||
    "Unable to sign in with a Passkey right now."
  );
}


async function signInAdminWithPasskey() {
  if (adminPasskeyLoginSubmitting) {
    return;
  }

  if (!adminPasskeysSupported()) {
    setAdminAuthError(
      "Passkeys are not available in this browser or connection."
    );

    return;
  }

  adminPasskeyLoginSubmitting = true;

  setAdminAuthError("");
  setAdminPasskeyLoginLoading(true);

  try {
    const options =
      await fetchJson(
        API.passkeyAuthOptions,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json"
          },

          body: "{}"
        }
      );

    const authenticationResponse =
      await window
        .SimpleWebAuthnBrowser
        .startAuthentication({
          optionsJSON: options
        });

    const result =
      await fetchJson(
        API.passkeyAuthVerify,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json"
          },

          body: JSON.stringify({
            response:
              authenticationResponse
          })
        }
      );

    const user =
      result?.user ||
      result?.account ||
      null;

    const safeUser =
      safeAdminUser(user);


    if (!safeUser) {
      try {
        await fetchJson(
          "/api/logout",
          {
            method: "POST"
          }
        );
      } catch (logoutError) {
        if (DEBUG) {
          console.warn(
            "Unauthorized Passkey management session cleanup failed:",
            logoutError.message
          );
        }
      }

      clearAdminSession();
      showAdminLoginScreen();

      setAdminAuthError(
        "This account cannot access the management console."
      );

      return;
    }

    resetAdminLoginForm();

    await openAdminConsole(
      safeUser
    );

  } catch (error) {
    clearAdminSession();

    showAdminLoginScreen();

    setAdminAuthError(
      adminPasskeyErrorMessage(
        error
      )
    );

  } finally {
    adminPasskeyLoginSubmitting =
      false;

    setAdminPasskeyLoginLoading(
      false
    );
  }
}

function setupAdminAuth() {
  $("#adminPasskeyLogin")
  ?.addEventListener(
    "click",
    signInAdminWithPasskey
  );
  $("#adminPasswordToggle")?.addEventListener("click", () => {
    const passwordInput = $("#adminLoginPassword");
    const toggleBtn = $("#adminPasswordToggle");
    const toggleIcon = $("#adminPasswordToggleIcon");
    if (!passwordInput || !toggleBtn || !toggleIcon) return;
    const showPassword = passwordInput.type === "password";
    passwordInput.type = showPassword ? "text" : "password";
    toggleIcon.textContent = showPassword ? "visibility_off" : "visibility";
    toggleBtn.setAttribute("aria-pressed", String(showPassword));
    toggleBtn.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  });

  $("#adminLoginForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = String($("#adminLoginEmail")?.value || "").trim();
    const password = String($("#adminLoginPassword")?.value || "");

    if (!email || !password) {
      setAdminAuthError("Please enter your email and password.");
      return;
    }

    setAdminAuthError("");
    setAdminLoginLoading(true);

    try {
      const response = await fetchJson(API.login, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

   const user = response?.user || response?.account || response;
    const safeUser = safeAdminUser(user);

    if (!safeUser) {


      try {
        await fetchJson("/api/logout", {
          method: "POST",
        });
      } catch (logoutError) {
        if (DEBUG) {
          console.warn(
            "Unauthorized management session cleanup failed:",
            logoutError.message
          );
        }
      }

      clearAdminSession();
      showAdminLoginScreen();

      setAdminAuthError(
        "This account cannot access the management console."
      );

      return;
    }

    resetAdminLoginForm();
    await openAdminConsole(safeUser);

    } catch (error) {
      const message = normalize(error.message) === "invalid email or password"
        ? "Invalid email or password."
        : (error.message || "Unable to sign in right now.");
      clearAdminSession();
      showAdminLoginScreen();
      setAdminAuthError(message);
    } finally {
      setAdminLoginLoading(false);
    }
  });

      $("#logoutBtn")?.addEventListener(
        "click",
        () => {

          $("#profileMenu")?.classList.remove(
            "is-open"
          );

          openConfirmModal({
            title: "Confirm Logout",

            message:
              "Are you sure you want to log out of the management console?",

            actionText: "Logout",

            onConfirm: async () => {
              try {
                await fetchJson(
                  "/api/logout",
                  {
                    method: "POST"
                  }
                );
              } catch (error) {
                if (DEBUG) {
                  console.warn(
                    "Server logout failed:",
                    error.message
                  );
                }


                throw new Error(
                  "Unable to log out right now. Please try again."
                );
              }

              clearAdminSession();
              resetAdminAppState();
              resetAdminLoginForm();


              $all(
                ".admin-modal.is-open:not(#confirmModal)"
              ).forEach((modal) => {
                modal.classList.remove(
                  "is-open"
                );

                modal.setAttribute(
                  "aria-hidden",
                  "true"
                );
              });

              $("#customerDrawer")
                ?.classList.remove(
                  "is-open"
                );

              $("#customerDrawer")
                ?.setAttribute(
                  "aria-hidden",
                  "true"
                );

              $("#profileMenu")
                ?.classList.remove(
                  "is-open"
                );

              $("#notifDropdown")
                ?.classList.remove(
                  "is-open"
                );

              $("#requestShortcutDropdown")
                ?.classList.remove(
                  "is-open"
                );

              syncAdminModalScrollLock();

              showAdminLoginScreen();

              requestAnimationFrame(() => {
                $("#adminLoginEmail")
                  ?.focus();
              });
            }
          });
        }
      );
}

async function initializeAdminAuth() {
  try {
    const response = await fetchJson("/api/auth/me");
    const safeUser = safeAdminUser(response?.user);

    if (!safeUser) {


      try {
        await fetchJson("/api/logout", {
          method: "POST",
        });
      } catch (logoutError) {
        if (DEBUG) {
          console.warn(
            "Invalid management session cleanup failed:",
            logoutError.message
          );
        }
      }

      clearAdminSession();
      resetAdminAppState();
      resetAdminLoginForm();
      showAdminLoginScreen();

      setAdminAuthError(
        "This account cannot access the management console."
      );

      $("#adminLoginEmail")?.focus();
      return;
    }

    await openAdminConsole(safeUser);
  } catch (error) {
    clearAdminSession();
    resetAdminAppState();
    resetAdminLoginForm();
    showAdminLoginScreen();

    $("#adminLoginEmail")?.focus();

    const message = normalize(error.message);


    if (
      message !== "authentication required." &&
      message !== "account not found."
    ) {
      setAdminAuthError(
        "Unable to verify your login session. Please try again."
      );

      if (DEBUG) {
        console.warn(
          "Back-office session validation failed:",
          error.message
        );
      }
    }
  }
}
