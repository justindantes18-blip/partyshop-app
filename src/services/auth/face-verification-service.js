const UNAVAILABLE = "Identity verification is temporarily unavailable. Please try again.";
const FACE_MESSAGES = Object.freeze({
  FACE_NOT_DETECTED: "We couldn't detect a clear face. Please use a clear, front-facing, well-lit image and try again.",
  MULTIPLE_SELFIE_FACES: "Only one person should appear in the selfie.",
  INVALID_IMAGE: "Use clear JPEG or PNG images up to 5 MB each."
});

function unavailable() {
  return { success: false, verified: false, code: "SERVICE_UNAVAILABLE", message: UNAVAILABLE };
}

function getFaceVerifierConfig(environment = process.env) {
  const production = environment.NODE_ENV === "production";
  const endpoint = String(environment.FACE_VERIFIER_URL || "").trim();
  if (production && !endpoint) throw new Error("FACE_VERIFIER_URL is required in production.");
  let url;
  try { url = new URL(endpoint || "http://127.0.0.1:5001/verify"); }
  catch { throw new Error("FACE_VERIFIER_URL must be a valid URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash
      || (url.protocol !== "https:" && !(url.protocol === "http:" && local && !production))) {
    throw new Error("FACE_VERIFIER_URL requires HTTPS (HTTP loopback is allowed in development).");
  }
  const secret = String(environment.FACE_VERIFIER_SECRET || "");
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error("FACE_VERIFIER_SECRET must contain 64 random hexadecimal characters.");
  return { url: url.href, secret };
}

async function verifySignupIdentity({ government_id, selfie }, { fetchImpl = fetch, timeoutMs = 20000, environment = process.env } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const config = getFaceVerifierConfig(environment);
    const form = new FormData();
    for (const [name, file] of Object.entries({ government_id, selfie })) {
      if (!Buffer.isBuffer(file?.buffer) || !file.buffer.length || file.buffer.length > 5 * 1024 * 1024
          || !["image/jpeg", "image/png"].includes(file.mimetype)) return unavailable();
      form.append(name, new Blob([file.buffer], { type: file.mimetype }), `${name}.image`);
    }
    const response = await fetchImpl(config.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.secret}` },
      body: form,
      signal: controller.signal,
      redirect: "error"
    });
    // Limit response size as well as time; never trust arbitrary service output.
    let text = "";
    let responseBytes = 0;
    for await (const chunk of response.body) {
      responseBytes += chunk.byteLength;
      if (responseBytes > 4096) { controller.abort(); return unavailable(); }
      text += Buffer.from(chunk).toString("utf8");
    }
    const data = JSON.parse(text);
    if (response.status === 200 && data?.success === true) {
      if (data.verified === true && data.result === "MATCH") return { success: true, verified: true, result: "MATCH" };
      if (data.verified === false && data.result === "NOT_MATCH") return { success: true, verified: false, result: "NOT_MATCH" };
    }
    if ([400, 413, 422].includes(response.status) && data?.success === false && data.verified === false
        && Object.hasOwn(FACE_MESSAGES, data.code)) {
      return { success: false, verified: false, code: data.code, message: FACE_MESSAGES[data.code] };
    }
    return unavailable();
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { verifySignupIdentity, getFaceVerifierConfig, UNAVAILABLE };
