let resetToken = "";
let resetSubmitting = false;
let resetTokenValidated = false;

function setResetFormControlsDisabled(disabled) {
  document.getElementById("newPassword").disabled = disabled;
  document.getElementById("confirmPassword").disabled = disabled;
  document.querySelectorAll("[data-password-toggle]").forEach(button => {
    button.disabled = disabled;
  });
  document.getElementById("resetPasswordSubmit").disabled = disabled;
}

function showResetLinkExpired() {
  resetToken = "";
  resetTokenValidated = false;
  setResetFormControlsDisabled(true);
  document.getElementById("reset-link-loading").hidden = true;
  document.getElementById("reset-form-content").hidden = true;
  document.getElementById("reset-link-expired").hidden = false;
}

function showResetValidationUnavailable() {
  const state = document.getElementById("reset-link-loading");
  state.querySelector("h2").textContent = "Unable to verify reset link";
  state.querySelector("p").textContent = "Please try the secure link check again.";
  document.getElementById("reset-link-retry").hidden = false;
  state.hidden = false;
  document.getElementById("reset-form-content").hidden = true;
  document.getElementById("reset-link-expired").hidden = true;
}

function showValidatedResetForm() {
  resetTokenValidated = true;
  setResetFormControlsDisabled(false);
  document.getElementById("reset-link-loading").hidden = true;
  document.getElementById("reset-link-expired").hidden = true;
  document.getElementById("reset-form-content").hidden = false;
  updateResetPasswordUx();
}

function updateResetPasswordUx() {
  const password = document.getElementById("newPassword")?.value || "";
  const confirmPassword = document.getElementById("confirmPassword")?.value || "";
  const confirmTouched = document.getElementById("confirmPassword")?.dataset.validationTouched === "1"
    || document.getElementById("confirmPassword")?.dataset.validationInvalid === "1";
  const lengthMet = password.length >= 8 && password.length <= 128;
  const contentMet = /\S/.test(password);
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  const score = Number(lengthMet) + Number(contentMet);
  const strength = password.length === 0 ? "empty" : score === 2 ? "strong" : score === 1 ? "medium" : "weak";
  const bar = document.getElementById("reset-password-strength-bar");
  const label = document.getElementById("reset-password-strength-label");
  const matchFeedback = document.getElementById("reset-password-match");
  const confirmInput = document.getElementById("confirmPassword");
  const submitButton = document.getElementById("resetPasswordSubmit");

  if (bar) bar.dataset.strength = strength;
  if (label) {
    label.textContent = strength === "empty"
      ? "Not entered"
      : strength === "strong"
        ? "Strong"
        : strength === "medium"
          ? "Medium"
          : "Weak";
    label.dataset.strength = strength;
  }
  document.getElementById("reset-password-length")?.classList.toggle("is-met", lengthMet);
  document.getElementById("reset-password-content")?.classList.toggle("is-met", contentMet);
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
  if (submitButton) {
    submitButton.disabled = resetSubmitting || !resetToken || !resetTokenValidated;
  }
}

function setResetPasswordFieldValidation(inputId, feedbackId, message = "") {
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

function validateResetPasswordField(id, force = false) {
  const input = document.getElementById(id);
  if (!input) return true;
  const shouldValidate = force || input.dataset.validationTouched === "1" || input.dataset.validationInvalid === "1";
  if (!shouldValidate) return true;
  const password = document.getElementById("newPassword")?.value || "";
  const confirmPassword = document.getElementById("confirmPassword")?.value || "";
  if (id === "newPassword") {
    const valid = password.length >= 8 && password.length <= 128 && /\S/.test(password);
    return setResetPasswordFieldValidation(id, "reset-new-password-feedback", valid ? "" : "Password does not meet the requirements.");
  }
  updateResetPasswordUx();
  return confirmPassword.length > 0 && password === confirmPassword;
}

function validateResetPasswordForm({ focusInvalid = false } = {}) {
  const ids = ["newPassword", "confirmPassword"];
  ids.forEach(id => {
    const input = document.getElementById(id);
    if (input) input.dataset.validationTouched = "1";
    validateResetPasswordField(id, true);
  });
  const valid = ids.every(id => document.getElementById(id)?.getAttribute("aria-invalid") !== "true");
  if (!valid && focusInvalid) {
    const input = ids.map(id => document.getElementById(id)).find(element => element?.getAttribute("aria-invalid") === "true");
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus({ preventScroll: true });
  }
  return valid;
}

function toggleResetPassword(button) {
  const input = document.getElementById(button.dataset.passwordToggle || "");
  if (!input) return;
  const showPassword = input.type === "password";
  input.type = showPassword ? "text" : "password";
  button.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  button.setAttribute("aria-pressed", String(showPassword));
}

async function validateResetLink() {
  const state = document.getElementById("reset-link-loading");
  state.querySelector("h2").textContent = "Checking reset link...";
  state.querySelector("p").textContent = "Please wait while we verify your secure reset link.";
  document.getElementById("reset-link-retry").hidden = true;
  state.hidden = false;

  try {
    const response = await fetch("/api/reset-password/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ token: resetToken })
    });
    const data = await response.json().catch(() => ({}));

    if (response.ok && data.valid === true) {
      showValidatedResetForm();
      return;
    }

    if (response.status === 400) {
      showResetLinkExpired();
      return;
    }

    showResetValidationUnavailable();
  } catch {
    showResetValidationUnavailable();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.search);
  resetToken = String(params.get("token") || "").trim();
  history.replaceState({}, document.title, window.location.pathname);

  ["newPassword", "confirmPassword"].forEach(id => {
    const input = document.getElementById(id);
    input?.addEventListener("input", () => {
      updateResetPasswordUx();
      if (input.dataset.validationInvalid === "1") validateResetPasswordField(id, true);
      if (id === "newPassword" && document.getElementById("confirmPassword")?.dataset.validationTouched === "1") {
        validateResetPasswordField("confirmPassword", true);
      }
    });
    input?.addEventListener("blur", () => {
      input.dataset.validationTouched = "1";
      validateResetPasswordField(id, true);
      updateResetPasswordUx();
    });
  });
  document.querySelectorAll("[data-password-toggle]").forEach(button => {
    button.addEventListener("click", () => toggleResetPassword(button));
  });
  document.getElementById("reset-link-retry").addEventListener("click", validateResetLink);
  updateResetPasswordUx();

  if (!/^[a-f0-9]{64}$/i.test(resetToken)) {
    showResetLinkExpired();
    return;
  }

  document.getElementById("resetPasswordForm").addEventListener("submit", resetPassword);
  validateResetLink();
});

async function resetPassword(event) {
  event.preventDefault();
  if (resetSubmitting) return;

  const newPasswordInput = document.getElementById("newPassword");
  const confirmPasswordInput = document.getElementById("confirmPassword");
  const submitButton = document.getElementById("resetPasswordSubmit");
  const newPassword = newPasswordInput.value;
  const confirmPassword = confirmPasswordInput.value;
  const msg = document.getElementById("msg");

  msg.textContent = "";

  if (!resetToken || !resetTokenValidated) {
    showResetLinkExpired();
    return;
  }

  if (!validateResetPasswordForm({ focusInvalid: true })) return;

  resetSubmitting = true;
  submitButton.disabled = true;
  submitButton.textContent = "Resetting...";

  try {
    const response = await fetch("/api/reset-password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ token: resetToken, newPassword })
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 429) {
        msg.textContent = "Too many password reset attempts. Please try again later.";
      } else if (response.status === 400 && data.message === "Password must be between 8 and 128 characters and contain at least one non-whitespace character.") {
        msg.textContent = data.message;
      } else if (response.status === 400) {
        showResetLinkExpired();
      } else {
        msg.textContent = "Unable to reset the password right now.";
      }
      return;
    }

    newPasswordInput.value = "";
    confirmPasswordInput.value = "";
    resetToken = "";
    msg.textContent = "Password reset successful.";

    setTimeout(() => {
      window.location.href = "/?auth=login";
    }, 1500);
  } catch {
    msg.textContent = "Unable to reset the password right now.";
  } finally {
    resetSubmitting = false;
    submitButton.textContent = "Reset Password";
    updateResetPasswordUx();
  }
}
