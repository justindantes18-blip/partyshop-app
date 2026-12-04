let customerPasskeyLoginSubmitting = false;

function customerPasskeysSupported() {
  return Boolean(
    window.isSecureContext &&
    window.PublicKeyCredential &&
    window.SimpleWebAuthnBrowser &&
    typeof window
      .SimpleWebAuthnBrowser
      .startAuthentication === "function"
  );
}

function customerPasskeyErrorMessage(error) {
  const name =
    String(error?.name || "");

  if (name === "NotAllowedError") {
    return "Passkey sign-in was cancelled or timed out.";
  }

  if (name === "SecurityError") {
    return "Passkey sign-in is not available from this website address.";
  }

  return "Unable to sign in with a passkey right now.";
}

async function signInWithPasskey() {
  if (customerPasskeyLoginSubmitting) {
    return;
  }

  const button =
    document.getElementById(
      "customer-passkey-login-submit"
    );

  if (!customerPasskeysSupported()) {
    showCustomAlert(
      "Passkeys are not supported by this browser or connection.",
      "Passkey Sign In"
    );
    return;
  }

  customerPasskeyLoginSubmitting = true;

  if (button) {
    button.disabled = true;

    button.innerHTML = `
      <span class="material-symbols-rounded">
        progress_activity
      </span>
      Preparing Passkey...
    `;
  }

  try {
    const optionsResponse =
      await fetch(
        "/api/passkeys/auth/options",
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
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
      showCustomAlert(
        optionsJSON.message ||
          "Unable to start passkey sign-in.",
        optionsResponse.status === 429
          ? "Too Many Attempts"
          : "Passkey Sign In"
      );

      return;
    }


    const authenticationResponse =
      await window
        .SimpleWebAuthnBrowser
        .startAuthentication({
          optionsJSON
        });

    const verificationResponse =
      await fetch(
        "/api/passkeys/auth/verify",
        {
          method: "POST",

          credentials:
            "same-origin",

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

    const data =
      await verificationResponse
        .json()
        .catch(() => ({}));

    if (!verificationResponse.ok) {
      showCustomAlert(
        data.message ||
          "Passkey sign-in could not be verified.",
        verificationResponse.status === 429
          ? "Too Many Attempts"
          : "Passkey Sign In"
      );

      return;
    }

    if (!data.user) {
      showCustomAlert(
        "Unable to establish an authenticated session.",
        "Passkey Sign In"
      );
      return;
    }

    completeCustomerLogin(
      data.user
    );

  } catch (error) {
    console.warn(
      "Customer passkey sign-in failed:",
      error
    );

    showCustomAlert(
      customerPasskeyErrorMessage(
        error
      ),
      "Passkey Sign In"
    );

  } finally {
    customerPasskeyLoginSubmitting =
      false;

    if (button) {
      button.disabled = false;

      button.innerHTML = `
        <span class="material-symbols-rounded">
          key
        </span>
        Sign in with Passkey
      `;
    }
  }
}

let customerPasskeyRegistrationSubmitting = false;
const customerPasskeyDeleteSubmitting = new Set();

let customerPasskeyReauthSubmitting = false;
let customerPasskeyReauthContinuation = null;
let customerPasskeyReauthRequiresExplicitContinue = false;

function setCustomerPasskeyReauthStep(
  identityConfirmed = false,
  message = ""
) {
  const title = document.getElementById(
    "customer-passkey-reauth-title"
  );
  const description = document.getElementById(
    "customer-passkey-reauth-message"
  );
  const form = document.getElementById(
    "customer-passkey-reauth-form"
  );
  const confirmed = document.getElementById(
    "customer-passkey-reauth-confirmed"
  );
  const continueButton = document.getElementById(
    "customer-passkey-reauth-continue"
  );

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
          "Enter your current password before making changes to your Passkeys."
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

function openCustomerPasskeyReauth(
  continuation,
  {
    requireExplicitContinue = false,
    message = ""
  } = {}
) {
  const modal =
    document.getElementById(
      "customer-passkey-reauth-modal"
    );

  const passwordInput =
    document.getElementById(
      "customer-passkey-reauth-password"
    );

  const errorBox =
    document.getElementById(
      "customer-passkey-reauth-error"
    );

  if (!modal || !passwordInput) {
    showCustomAlert(
      "Unable to open identity confirmation.",
      "Passkeys"
    );

    return;
  }

  customerPasskeyReauthContinuation =
    typeof continuation === "function"
      ? continuation
      : null;
  customerPasskeyReauthRequiresExplicitContinue =
    Boolean(requireExplicitContinue);

  setCustomerPasskeyReauthStep(
    false,
    message
  );

  passwordInput.value = "";

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  activateCustomerDialog(
    modal,
    passwordInput
  );
}


function closeCustomerPasskeyReauth() {
  if (customerPasskeyReauthSubmitting) {
    return;
  }

  const modal =
    document.getElementById(
      "customer-passkey-reauth-modal"
    );

  const passwordInput =
    document.getElementById(
      "customer-passkey-reauth-password"
    );

  const errorBox =
    document.getElementById(
      "customer-passkey-reauth-error"
    );

  if (passwordInput) {
    passwordInput.value = "";
  }

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  customerPasskeyReauthContinuation =
    null;
  customerPasskeyReauthRequiresExplicitContinue =
    false;

  setCustomerPasskeyReauthStep(false);

  deactivateCustomerDialog(modal);
}


function customerPasskeyNeedsReauth(
  response,
  data
) {
  return Boolean(
    response?.status === 428 &&
    data?.code ===
      "PASSKEY_REAUTH_REQUIRED"
  );
}


async function submitCustomerPasskeyReauth() {
  if (customerPasskeyReauthSubmitting) {
    return;
  }

  const modal =
    document.getElementById(
      "customer-passkey-reauth-modal"
    );

  const passwordInput =
    document.getElementById(
      "customer-passkey-reauth-password"
    );

  const submitButton =
    document.getElementById(
      "customer-passkey-reauth-submit"
    );

  const cancelButton =
    document.getElementById(
      "customer-passkey-reauth-cancel"
    );

  const errorBox =
    document.getElementById(
      "customer-passkey-reauth-error"
    );

  const password =
    passwordInput?.value || "";

  if (!password) {
    if (errorBox) {
      errorBox.textContent =
        "Enter your current password.";

      errorBox.hidden = false;
    }

    passwordInput?.focus();
    return;
  }

  customerPasskeyReauthSubmitting = true;

  if (submitButton) {
    submitButton.disabled = true;

    submitButton.innerHTML = `
      <span class="material-symbols-rounded modal-loading-icon">
        progress_activity
      </span>
      Confirming...
    `;
  }

  if (cancelButton) {
    cancelButton.disabled = true;
  }

  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }

  try {
    const response =
      await fetch(
        "/api/passkeys/manage/reauth",
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Content-Type":
              "application/json"
          },

          body: JSON.stringify({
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


        if (
            typeof handleCustomerUnauthorizedResponse ===
            "function" &&
            handleCustomerUnauthorizedResponse(
            response
            )
        ) {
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
      customerPasskeyReauthRequiresExplicitContinue
    ) {
      setCustomerPasskeyReauthStep(true);
      return;
    }

    const continuation =
      customerPasskeyReauthContinuation;

    customerPasskeyReauthContinuation =
      null;

    deactivateCustomerDialog(
      modal,
      {
        returnFocus: false
      }
    );

    if (
      typeof continuation ===
      "function"
    ) {
      await continuation();
    }

  } catch (error) {
    console.error(
      "Passkey identity confirmation error:",
      error
    );

    if (errorBox) {
      errorBox.textContent =
        "Unable to confirm your identity right now.";

      errorBox.hidden = false;
    }

  } finally {
    customerPasskeyReauthSubmitting =
      false;

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent =
        "Confirm Identity";
    }

    if (cancelButton) {
      cancelButton.disabled = false;
    }
  }
}

function formatCustomerPasskeyDate(value) {
  if (!value) {
    return "Never";
  }

  const formatted =
    globalThis.PartyShopBusinessTime
      ?.formatDateTime?.(value);

  return formatted ||
    "Unavailable";
}

function getCustomerPasskeyDeviceLabel(passkey = {}) {
  const deviceType =
    String(passkey.device_type || "").trim();

  if (deviceType === "multiDevice") {
    return "Synced Passkey";
  }

  if (deviceType === "singleDevice") {
    return "This Device";
  }

  return "Passkey";
}

function renderCustomerPasskeys(passkeys = []) {
  const container =
    document.getElementById(
      "customer-passkey-list"
    );

  const count =
    document.getElementById(
      "customer-passkey-count"
    );

  if (!container) {
    return;
  }

  const safePasskeys =
    Array.isArray(passkeys)
      ? passkeys
      : [];

  if (count) {
    count.textContent =
      String(safePasskeys.length);
  }

  if (!safePasskeys.length) {
    container.innerHTML = `
      <div class="customer-passkey-empty">
        <span class="material-symbols-rounded">
          passkey
        </span>

        <div>
          <strong>No Passkeys registered</strong>
          <p>
            Add a Passkey to sign in using your
            device&apos;s fingerprint, face, PIN,
            or screen lock.
          </p>
        </div>
      </div>
    `;

    return;
  }

  container.innerHTML =
    safePasskeys.map(passkey => {
      const id =
        Number(passkey.id || 0);

      const label =
        String(
          passkey.label ||
          getCustomerPasskeyDeviceLabel(
            passkey
          )
        );

      const deviceLabel =
        getCustomerPasskeyDeviceLabel(
          passkey
        );

      const backupLabel =
        passkey.backed_up
          ? "Backed up"
          : "Device bound";

      const created =
        formatCustomerPasskeyDate(
          passkey.created_at
        );

      const lastUsed =
        formatCustomerPasskeyDate(
          passkey.last_used_at
        );

      return `
        <article
          class="customer-passkey-item"
          data-passkey-id="${id}"
        >
          <div class="customer-passkey-item-icon">
            <span class="material-symbols-rounded">
              passkey
            </span>
          </div>

          <div class="customer-passkey-item-main">
            <div class="customer-passkey-item-heading">
              <strong>
                ${escHtml(label)}
              </strong>

              <span class="customer-passkey-status">
                ${escHtml(backupLabel)}
              </span>
            </div>

            <div class="customer-passkey-meta">
              <span>
                <span class="material-symbols-rounded">
                  devices
                </span>
                ${escHtml(deviceLabel)}
              </span>

              <span>
                <span class="material-symbols-rounded">
                  calendar_add_on
                </span>
                Added ${escHtml(created)}
              </span>

              <span>
                <span class="material-symbols-rounded">
                  history
                </span>
                Last used ${escHtml(lastUsed)}
              </span>
            </div>
          </div>

          <button
            type="button"
            class="btn btn-ghost btn-sm customer-passkey-remove"
            data-csp-click="removeCustomerPasskey"
            data-csp-arg-0="${id}"
            data-csp-arg-0-kind="string"
            aria-label="Remove ${escHtml(label)}"
          >
            <span class="material-symbols-rounded">
              delete
            </span>
            Remove
          </button>
        </article>
      `;
    }).join("");
}

async function loadCustomerPasskeys() {
  const container =
    document.getElementById(
      "customer-passkey-list"
    );

  if (!container) {
    return;
  }

  container.innerHTML = `
    <div class="customer-passkey-empty">
      <span class="material-symbols-rounded">
        progress_activity
      </span>

      <p>Loading registered Passkeys...</p>
    </div>
  `;

  try {
    const response =
      await fetch(
        "/api/passkeys",
        {
          method: "GET",
          credentials: "same-origin"
        }
      );

    const data =
      await response
        .json()
        .catch(() => ({}));

    if (!response.ok) {
      if (
        typeof handleCustomerUnauthorizedResponse ===
          "function" &&
        handleCustomerUnauthorizedResponse(
          response
        )
      ) {
        return;
      }

      throw new Error(
        data.message ||
        "Unable to load Passkeys."
      );
    }

    const passkeys =
      Array.isArray(data)
        ? data
        : Array.isArray(data.passkeys)
          ? data.passkeys
          : [];

    renderCustomerPasskeys(
      passkeys
    );

  } catch (error) {
    console.error(
      "Load customer Passkeys error:",
      error
    );

    container.innerHTML = `
      <div class="customer-passkey-empty">
        <span class="material-symbols-rounded">
          error
        </span>

        <div>
          <strong>
            Unable to load Passkeys
          </strong>

          <p>
            Please try opening Account Settings again.
          </p>
        </div>
      </div>
    `;
  }
}

function getCustomerPasskeyDefaultLabel() {
  const userAgent =
    String(
      navigator.userAgent || ""
    );

  if (
    /Android|iPhone|iPad|iPod/i
      .test(userAgent)
  ) {
    return "Mobile Device";
  }

  return "My Device";
}

function customerPasskeyRegistrationErrorMessage(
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

function addCustomerPasskey() {
  if (
    customerPasskeyRegistrationSubmitting
  ) {
    return;
  }

  if (
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    !window.SimpleWebAuthnBrowser ||
    typeof window
      .SimpleWebAuthnBrowser
      .startRegistration !== "function"
  ) {
    showCustomAlert(
      "Passkeys are not supported by this browser or device.",
      "Passkeys"
    );

    return;
  }

  openCustomerPasskeyReauth(
    null,
    {
      requireExplicitContinue: true
    }
  );
}

async function continueCustomerPasskeyRegistration() {
  if (
    customerPasskeyRegistrationSubmitting
  ) {
    return;
  }

  if (
    !window.isSecureContext ||
    !window.PublicKeyCredential ||
    !window.SimpleWebAuthnBrowser ||
    typeof window
      .SimpleWebAuthnBrowser
      .startRegistration !== "function"
  ) {
    showCustomAlert(
      "Passkeys are not supported by this browser or device.",
      "Passkeys"
    );

    return;
  }

  const registrationButton =
    document.getElementById(
      "customer-passkey-reauth-continue"
    );

  customerPasskeyRegistrationSubmitting =
    true;

  if (registrationButton) {
    registrationButton.disabled = true;

    registrationButton.innerHTML = `
      <span class="material-symbols-rounded">
        progress_activity
      </span>
      Preparing...
    `;
  }

  try {
    const optionsResponse =
      await fetch(
        "/api/passkeys/register/options",
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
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
             customerPasskeyNeedsReauth(
                optionsResponse,
                optionsJSON
            )
            ) {
            openCustomerPasskeyReauth(
                null,
                {
                  requireExplicitContinue: true,
                  message:
                    "Confirm your identity again before adding a Passkey."
                }
            );

            return;
            }
      if (
        typeof handleCustomerUnauthorizedResponse ===
          "function" &&
        handleCustomerUnauthorizedResponse(
          optionsResponse
        )
      ) {
        return;
      }

      showCustomAlert(
        optionsJSON.message ||
          "Unable to start Passkey registration.",
        "Passkeys"
      );

      return;
    }

    const registrationResponse =
      await window
        .SimpleWebAuthnBrowser
        .startRegistration({
          optionsJSON
        });

    const verificationResponse =
      await fetch(
        "/api/passkeys/register/verify",
        {
          method: "POST",

          credentials:
            "same-origin",

          headers: {
            "Content-Type":
              "application/json"
          },

          body: JSON.stringify({
            response:
              registrationResponse,

            label:
              getCustomerPasskeyDefaultLabel()
          })
        }
      );

    const data =
      await verificationResponse
        .json()
        .catch(() => ({}));

    if (!verificationResponse.ok) {
      showCustomAlert(
        verificationResponse.status === 409
          ? "A Passkey for this account may already exist on this device."
          : "Passkey setup could not be verified. Please try again.",
        "Passkeys"
      );

      return;
    }

    showToast(
      "success",
      "Passkey added successfully."
    );

    closeCustomerPasskeyReauth();

    await loadCustomerPasskeys();

  } catch (error) {
    console.warn(
      "Customer Passkey registration failed:",
      {
        name: String(error?.name || "Error"),
        message: String(error?.message || "")
      }
    );

    showCustomAlert(
      customerPasskeyRegistrationErrorMessage(
        error
      ),
      "Passkeys"
    );

  } finally {
    customerPasskeyRegistrationSubmitting =
      false;

    if (registrationButton) {
      registrationButton.disabled = false;

      registrationButton.textContent =
        "Continue to Add Passkey";
    }
  }
}

async function removeCustomerPasskey(
  passkeyId,
  identityConfirmed = false
) {
  const id =
    Number(passkeyId);

  if (
    !Number.isInteger(id) ||
    id <= 0 ||
    customerPasskeyDeleteSubmitting
      .has(id)
  ) {
    return;
  }


  if (!identityConfirmed) {
    openCustomerPasskeyReauth(
      () =>
        removeCustomerPasskey(
          id,
          true
        )
    );

    return;
  }

  customerPasskeyDeleteSubmitting
    .add(id);

  try {
    const response =
      await fetch(
        `/api/passkeys/${id}`,
        {
          method: "DELETE",
          credentials: "same-origin"
        }
      );

    const data =
      await response
        .json()
        .catch(() => ({}));

    if (!response.ok) {
      if (
        customerPasskeyNeedsReauth(
          response,
          data
        )
      ) {
        openCustomerPasskeyReauth(
          () =>
            removeCustomerPasskey(
              id,
              true
            )
        );

        return;
      }

      if (
        typeof handleCustomerUnauthorizedResponse ===
          "function" &&
        handleCustomerUnauthorizedResponse(
          response
        )
      ) {
        return;
      }

      showCustomAlert(
        data.message ||
          "Unable to remove this Passkey.",
        "Passkeys"
      );

      return;
    }

    showToast(
      "success",
      "Passkey removed."
    );

    await loadCustomerPasskeys();

  } catch (error) {
    console.error(
      "Remove customer Passkey error:",
      error
    );

    showCustomAlert(
      "Something went wrong while removing the Passkey.",
      "Passkeys"
    );

  } finally {
    customerPasskeyDeleteSubmitting
      .delete(id);
  }
}

document.addEventListener(
  "submit",
  event => {
    if (
      event.target?.id !==
      "customer-passkey-reauth-form"
    ) {
      return;
    }

    event.preventDefault();

    submitCustomerPasskeyReauth();
  }
);

document
  .getElementById(
    "customer-passkey-reauth-continue"
  )
  ?.addEventListener(
    "click",
    continueCustomerPasskeyRegistration
  );

document
  .getElementById(
    "customer-passkey-reauth-confirmed-cancel"
  )
  ?.addEventListener(
    "click",
    closeCustomerPasskeyReauth
  );
