
const signupVerification = {
  step: "account", busy: false, emailVerified: false, consent: false, submittingIdentity: false,
  id: null, selfie: null, stream: null, idUrl: "", selfieUrl: "", generation: 0, mediaGeneration: 0
};
const signupElement = id => document.getElementById(id);

function signupVerificationMessage(message, error = false) {
  const status = signupElement("signup-verification-status");
  signupElement("signup-verification-status-text").textContent = message;
  signupElement("signup-verification-status-icon").textContent = error ? "error_outline" : "info";
  status.hidden = !message;
  status.classList.toggle("is-warning", error);
  status.setAttribute("role", error ? "alert" : "status");
  status.setAttribute("aria-live", error ? "assertive" : "polite");
}

function stopSignupCamera() {
  signupVerification.stream?.getTracks().forEach(track => track.stop());
  signupVerification.stream = null;
  const video = signupElement("signup-camera");
  video.pause();
  video.srcObject = null;
  video.hidden = true;
  signupElement("signup-capture-selfie").disabled = true;
}

function releaseSignupPhoto(kind) {
  const urlKey = kind === "id" ? "idUrl" : "selfieUrl";
  if (signupVerification[urlKey]) URL.revokeObjectURL(signupVerification[urlKey]);
  signupVerification[urlKey] = "";
  signupVerification[kind] = null;
  const preview = signupElement(kind === "id" ? "signup-id-preview" : "signup-selfie-preview");
  preview.removeAttribute("src");
  preview.hidden = true;
  if (kind === "id") signupElement("signup-id-preview-card").hidden = true;
}

function updateSignupVerificationControls() {
  const state = signupVerification;
  for (const id of ["signup-verify-email", "signup-resend-email", "signup-start-over"]) {
    signupElement(id).disabled = state.busy;
  }
  const mayUseImages = state.step === "identity" && state.emailVerified && state.consent;
  for (const id of ["signup-government-id", "signup-choose-id", "signup-open-camera", "signup-retake-selfie"]) {
    signupElement(id).disabled = state.busy || !mayUseImages;
  }


  signupElement("signup-identity-consent").disabled = state.submittingIdentity;
  signupElement("signup-capture-selfie").disabled = state.busy || !mayUseImages || !state.stream;
  signupElement("signup-capture-selfie").hidden = !state.stream;
  signupElement("signup-open-camera").hidden = Boolean(state.stream || state.selfie);
  signupElement("signup-verify-identity").disabled = state.busy || !mayUseImages || !state.id || !state.selfie;
  signupElement("signup-verify-identity").textContent = state.busy && state.step === "identity"
    && state.submittingIdentity ? "Verifying Identity..." : "Verify Identity & Create Account";
  signupElement("signup-retake-selfie").hidden = !state.selfie;
  signupElement("signup-id-upload-title").textContent = state.id ? "Government ID selected" : "Upload Government ID";
  signupElement("signup-id-filename").textContent = state.id ? state.id.name || "Government ID image" : "JPEG or PNG · Maximum 5 MB";
  signupElement("signup-choose-id").textContent = state.id ? "Change ID" : "Choose ID Image";
  signupElement("signup-id-upload-card").classList.toggle("is-disabled", !mayUseImages || state.busy);
}

function showSignupVerificationStep(step) {
  stopSignupCamera();
  signupVerification.step = step;
  signupElement("auth-signup").classList.toggle("signup-identity-active", step === "identity");
  for (const name of ["account", "email", "identity"]) signupElement(`signup-${name}-step`).hidden = name !== step;
  signupElement("signup-start-over").hidden = step === "account";
  signupElement("signup-step-label").textContent = {
    account: "Step 1 of 3: Account information", email: "Step 2 of 3: Email verification", identity: "Step 3 of 3"
  }[step];
  updateSignupVerificationControls();
}

function resetSignupVerification({ cancel = true } = {}) {
  const hadPending = signupVerification.step !== "account";
  signupVerification.generation += 1;
  signupVerification.mediaGeneration += 1;
  stopSignupCamera();
  releaseSignupPhoto("id");
  releaseSignupPhoto("selfie");
  signupVerification.busy = false;
  signupVerification.emailVerified = false;
  signupVerification.consent = false;
  signupVerification.submittingIdentity = false;
  signupElement("signup-identity-consent").checked = false;
  signupElement("signup-government-id").value = "";
  signupElement("signup-email-code").value = "";
  showSignupVerificationStep("account");
  signupVerificationMessage("");
  if (hadPending && cancel) {
    void fetch("/api/signup/cancel", { method: "POST", keepalive: true }).catch(() => {});
  }
}

function beginSignupEmailVerification() {
  resetSignupVerification({ cancel: false });
  showSignupVerificationStep("email");
  signupVerificationMessage("A verification code has been sent to your email.");
  signupElement("signup-email-code").focus();
}

async function submitSignupEmail(resend = false) {
  if (signupVerification.busy || signupVerification.step !== "email") return;
  const code = signupElement("signup-email-code").value.trim();
  if (!resend && !/^\d{6}$/.test(code)) return signupVerificationMessage("Enter the six-digit email code.", true);
  const generation = signupVerification.generation;
  signupVerification.busy = true;
  updateSignupVerificationControls();
  signupVerificationMessage(resend ? "Sending code..." : "Verifying email...");
  try {
    const response = await fetch(`/api/signup/${resend ? "resend-email" : "verify-email"}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(resend ? {} : { code })
    });
    const data = await response.json();
    if (generation !== signupVerification.generation) return;
    if (!response.ok) throw new Error(data.message || "Unable to verify your email. Please try again.");
    if (data.step === "identity") {
      signupVerification.emailVerified = true;
      signupElement("signup-email-code").value = "";
      showSignupVerificationStep("identity");
    }
    signupVerificationMessage(data.message);
  } catch (error) {
    if (generation === signupVerification.generation) signupVerificationMessage(error.message || "Unable to verify email. Please try again.", true);
  } finally {
    if (generation === signupVerification.generation) {
      signupVerification.busy = false;
      updateSignupVerificationControls();
    }
  }
}

function changeSignupConsent() {
  const state = signupVerification;
  if (state.submittingIdentity) {
    signupElement("signup-identity-consent").checked = state.consent;
    return;
  }
  state.consent = signupElement("signup-identity-consent").checked
    && state.emailVerified && state.step === "identity";
  if (!state.consent) {
    state.mediaGeneration += 1;
    stopSignupCamera();
    releaseSignupPhoto("id");
    releaseSignupPhoto("selfie");
    signupElement("signup-government-id").value = "";
    state.busy = false;
    signupVerificationMessage("Your temporary images have been cleared. Consent is required to continue.");
  } else {
    signupVerificationMessage("");
  }
  updateSignupVerificationControls();
}

function chooseSignupId() {
  if (signupVerification.busy || !signupVerification.consent || !signupVerification.emailVerified || signupVerification.step !== "identity") return;
  signupElement("signup-government-id").click();
}

function selectSignupId() {
  const input = signupElement("signup-government-id");
  if (!signupVerification.consent || !signupVerification.emailVerified || signupVerification.step !== "identity") {
    input.value = "";
    return;
  }
  if (signupVerification.busy) return;
  const file = input.files?.[0];
  if (!file) return;
  releaseSignupPhoto("id");
  if (file) {
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 5 * 1024 * 1024 || file.size === 0) {
      input.value = "";
      signupVerificationMessage("Choose a JPEG or PNG ID image up to 5 MB.", true);
    } else {
      signupVerification.id = file;
      signupVerification.idUrl = URL.createObjectURL(file);
      const preview = signupElement("signup-id-preview");
      preview.src = signupVerification.idUrl;
      preview.hidden = false;
      signupElement("signup-id-preview-card").hidden = false;
      signupVerificationMessage("ID selected. Capture a clear selfie to continue.");
    }
  }
  updateSignupVerificationControls();
}

async function openSignupCamera() {
  if (signupVerification.busy || !signupVerification.consent || !signupVerification.emailVerified || signupVerification.step !== "identity") return;
  if (!window.isSecureContext) {
    signupVerificationMessage("Camera access requires a secure connection. Open PartyShop using HTTPS or localhost, then try again.", true);
    return;
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    signupVerificationMessage("Camera access is not supported in this browser or environment.", true);
    return;
  }
  stopSignupCamera();
  releaseSignupPhoto("selfie");
  const generation = signupVerification.generation;
  const mediaGeneration = ++signupVerification.mediaGeneration;
  signupVerification.busy = true;
  updateSignupVerificationControls();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    if (generation !== signupVerification.generation || mediaGeneration !== signupVerification.mediaGeneration
        || !signupVerification.consent || signupVerification.step !== "identity" || document.hidden) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    signupVerification.stream = stream;
    const video = signupElement("signup-camera");
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    if (generation !== signupVerification.generation || mediaGeneration !== signupVerification.mediaGeneration) return;
    signupVerificationMessage("Position your face in good lighting, then capture your selfie.");
  } catch (error) {
    if (generation === signupVerification.generation && mediaGeneration === signupVerification.mediaGeneration) {
      stopSignupCamera();
      const cameraErrors = {
        NotAllowedError: "Camera permission was denied. Allow camera access for PartyShop in your browser settings, then try again.",
        NotFoundError: "No camera was detected on this device.",
        NotReadableError: "Your camera could not be started. Close other apps that may be using it and try again.",
        SecurityError: "Camera access was blocked by browser security settings. Use HTTPS or localhost and allow camera access for PartyShop, then try again."
      };
      const message = Object.hasOwn(cameraErrors, error?.name) ? cameraErrors[error.name]
        : "Unable to open the camera. Please check your camera settings and try again.";
      signupVerificationMessage(message, true);
    }
  } finally {
    if (generation === signupVerification.generation && mediaGeneration === signupVerification.mediaGeneration) {
      signupVerification.busy = false;
      updateSignupVerificationControls();
    }
  }
}

async function captureSignupSelfie() {
  if (signupVerification.busy || !signupVerification.consent || !signupVerification.stream) return;
  const video = signupElement("signup-camera");
  if (!video.videoWidth || !video.videoHeight) return signupVerificationMessage("Wait for the camera preview, then try again.", true);
  const generation = signupVerification.generation;
  const mediaGeneration = signupVerification.mediaGeneration;
  signupVerification.busy = true;
  updateSignupVerificationControls();
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (generation !== signupVerification.generation || mediaGeneration !== signupVerification.mediaGeneration || !signupVerification.consent) return;
    if (!blob) throw new Error("CAPTURE_FAILED");
    releaseSignupPhoto("selfie");
    signupVerification.selfie = blob;
    signupVerification.selfieUrl = URL.createObjectURL(blob);
    const preview = signupElement("signup-selfie-preview");
    preview.src = signupVerification.selfieUrl;
    preview.hidden = false;
    stopSignupCamera();
    signupVerificationMessage("Selfie captured. Review both images before verifying.");
  } catch {
    if (generation === signupVerification.generation && mediaGeneration === signupVerification.mediaGeneration) signupVerificationMessage("Unable to capture the selfie. Please try again.", true);
  } finally {
    canvas.width = canvas.height = 0;
    if (generation === signupVerification.generation && mediaGeneration === signupVerification.mediaGeneration) {
      signupVerification.busy = false;
      updateSignupVerificationControls();
    }
  }
}

async function submitSignupIdentity() {
  if (signupVerification.busy || !signupVerification.consent || !signupVerification.emailVerified || !signupVerification.id || !signupVerification.selfie) return;
  const unavailableMessage = "Identity verification is temporarily unavailable. Please try again.";
  const generation = signupVerification.generation;
  signupVerification.busy = true;
  signupVerification.submittingIdentity = true;
  stopSignupCamera();
  updateSignupVerificationControls();
  signupVerificationMessage("Verifying Identity...");
  const form = new FormData();
  form.append("identity_consent", "1");
  form.append("government_id", signupVerification.id, "government-id.image");
  form.append("selfie", signupVerification.selfie, "camera-selfie.jpg");
  try {
    const response = await fetch("/api/signup/verify-identity", { method: "POST", body: form });
    const data = await response.json();
    if (generation !== signupVerification.generation) return;
    if (!response.ok || data?.step !== "complete") {
      const message = response.status < 500 && typeof data?.message === "string" && data.message
        ? data.message : unavailableMessage;
      signupVerificationMessage(message, true);
      return;
    }
    resetSignupVerification({ cancel: false });
    clearAuthFields();
    showCustomAlert("Identity verified successfully. Signup successful!", "Success");
    showAuthSection("login");
  } catch {
    if (generation === signupVerification.generation) signupVerificationMessage(unavailableMessage, true);
  } finally {
    if (generation === signupVerification.generation) {
      signupVerification.busy = false;
      signupVerification.submittingIdentity = false;
      updateSignupVerificationControls();
    }
  }
}

signupElement("signup-verify-email").addEventListener("click", () => submitSignupEmail());
signupElement("signup-resend-email").addEventListener("click", () => submitSignupEmail(true));
signupElement("signup-government-id").addEventListener("change", selectSignupId);
signupElement("signup-choose-id").addEventListener("click", chooseSignupId);
signupElement("signup-identity-consent").addEventListener("change", changeSignupConsent);
signupElement("signup-id-preview").addEventListener("error", () => {
  releaseSignupPhoto("id");
  signupElement("signup-government-id").value = "";
  signupVerificationMessage("The ID image could not be read. Choose a JPEG or PNG.", true);
  updateSignupVerificationControls();
});
signupElement("signup-open-camera").addEventListener("click", openSignupCamera);
signupElement("signup-retake-selfie").addEventListener("click", openSignupCamera);
signupElement("signup-capture-selfie").addEventListener("click", captureSignupSelfie);
signupElement("signup-verify-identity").addEventListener("click", submitSignupIdentity);
signupElement("signup-start-over").addEventListener("click", () => resetSignupVerification());
window.addEventListener("pagehide", () => resetSignupVerification());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { stopSignupCamera(); updateSignupVerificationControls(); }
});
new MutationObserver(() => {
  if (!signupElement("view-auth").classList.contains("active") && (signupVerification.step !== "account" || customerSignupSubmitting)) resetSignupVerification();
}).observe(signupElement("view-auth"), { attributes: true, attributeFilter: ["class"] });
