const express = require("express");
const multer = require("multer");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { dbQuery, transactionQuery } = require("../../database/query");
const { withDbTransaction } = require("../../database/transaction");
const { saveCurrentSession } = require("../../middleware/auth");
const { createBoundedRequestLimiter, requestIpKey } = require("../../middleware/rate-limit");
const { normalizeAuthEmail, isValidAuthEmail, normalizeAuthFullName,
  isValidAuthFullName, isValidNewAuthPassword, createAuthActionError } = require("../../utils/shared/auth-validation");
const { transporter } = require("../../services/auth/auth-mail-service");
const { createSignupVerificationEmail } = require("../../services/auth/auth-email-templates");
const { verifySignupIdentity, UNAVAILABLE } = require("../../services/auth/face-verification-service");

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const PENDING_TTL_MS = 30 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const RETRY_MESSAGE = "Too many verification attempts. Please wait and try again.";
const EXPIRED_MESSAGE = "Your signup has expired. Please enter your account details again.";
const CONSENT_MESSAGE = "Consent is required to continue Identity Verification.";
const fail = createAuthActionError;
const fingerprint = value => crypto.createHash("sha256").update(value).digest("hex");

function validateIdentityFile(file) {
  if (!Buffer.isBuffer(file?.buffer) || !file.buffer.length) throw fail(400, "Select a government ID and capture a selfie.");
  if (file.buffer.length > MAX_IMAGE_BYTES) throw fail(413, "Use images up to 5 MB each.");
  const data = file.buffer;
  const jpeg = data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255;
  const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!((jpeg && file.mimetype === "image/jpeg") || (png && file.mimetype === "image/png"))) {
    throw fail(400, "Use JPEG or PNG images only.");
  }
}

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  // Busboy emits partsLimit upon reaching the count, so allow the closing part.
  // files: 2 and fields: 1 reject extras; the sole text value must be "1".
  // Busboy marks a value truncated at fieldSize, so allow two bytes for "1".
  limits: { fileSize: MAX_IMAGE_BYTES, files: 2, fields: 1, parts: 4, fieldNameSize: 40, fieldSize: 2 },
  fileFilter(req, file, callback) {
    callback(["image/jpeg", "image/png"].includes(file.mimetype) ? null : fail(400, "Use JPEG or PNG images only."), true);
  }
}).fields([{ name: "government_id", maxCount: 1 }, { name: "selfie", maxCount: 1 }]);

function createSignupRoutes(dependencies = {}) {
  const query = dependencies.dbQuery || dbQuery;
  const transact = dependencies.withDbTransaction || withDbTransaction;
  const txQuery = dependencies.transactionQuery || transactionQuery;
  const mailer = dependencies.transporter || transporter;
  const verify = dependencies.verifySignupIdentity || verifySignupIdentity;
  const now = dependencies.now || Date.now;
  const router = express.Router();
  const busySessions = new Set();
  const limit = (name, maxRequests, windowMs, key = requestIpKey) => createBoundedRequestLimiter({
    windowMs, maxRequests, keyForRequest: req => `${name}:${key(req)}`, message: RETRY_MESSAGE
  });
  const startLimit = limit("signup-ip", 5, 60 * 60 * 1000);
  const emailSendLimit = limit("signup-mail", 5, 30 * 60 * 1000,
    req => fingerprint(normalizeAuthEmail(req.body?.email || req.session?.pendingSignup?.email || "")));
  const otpLimit = limit("signup-otp", 15, 15 * 60 * 1000);
  const identityIpLimit = limit("signup-identity-ip", 15, 10 * 60 * 1000);
  const identitySessionLimit = limit("signup-identity-session", 5, 10 * 60 * 1000, req => req.sessionID);

  function pending(req, requireEmail = false) {
    const state = req.session?.pendingSignup;
    if (!state || !Number.isFinite(state.createdAt) || now() >= state.createdAt + PENDING_TTL_MS) {
      if (req.session) delete req.session.pendingSignup;
      throw fail(400, EXPIRED_MESSAGE);
    }
    if (requireEmail && state.emailVerified !== true) throw fail(403, "Verify your email before verifying your identity.");
    return state;
  }

  async function sendCode(state) {
    const code = String(crypto.randomInt(100000, 1000000));
    // HMAC prevents offline guessing of a six-digit code from session-store data.
    state.otpHash = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`${state.id}:${code}`).digest("hex");
    state.otpExpiresAt = now() + OTP_TTL_MS;
    state.otpSentAt = now();
    state.otpAttempts = 0;
    await mailer.sendMail({
      from: `"PartyShop | YUS Party Favors" <${process.env.EMAIL_USER}>`,
      to: state.email,
      subject: "Verify your PartyShop signup email",
      ...createSignupVerificationEmail({ code, fullName: state.fullName })
    });
  }

  // Serialize this session's signup actions, including file parsing and inference.
  // Reload after acquiring the lock to avoid stale concurrent session snapshots.
  router.use("/signup", async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!req.session || req.session.user) return res.status(403).json({ message: "Sign out before creating a new account." });
    const key = req.sessionID;
    if (busySessions.has(key)) {
      req.session = null; // Do not resave a stale snapshot over the active request.
      return res.status(409).json({ message: "A signup request is already in progress. Please wait." });
    }
    busySessions.add(key);
    const release = () => busySessions.delete(key);
    res.once("finish", release);
    // Do not unlock early on client disconnect; the server operation may still finish.
    req.releaseSignupLock = release;
    try {
      if (req.session.pendingSignup) {
        await new Promise((resolve, reject) => req.session.reload(error => error ? reject(error) : resolve()));
      }
      next();
    } catch {
      release();
      req.session = null;
      res.status(503).json({ message: "Unable to resume signup. Please try again." });
    }
  });

  function action(work) {
    return async (req, res) => {
      let status = 200;
      let body;
      try {
        body = await work(req);
      } catch (error) {
        status = error?.isPublicAuthError ? error.statusCode : error?.code === "ER_DUP_ENTRY" ? 409 : 503;
        body = { message: error?.isPublicAuthError ? error.message : status === 409 ? "Email already exists." : "Unable to complete signup right now. Please try again." };
      }
      try {
        await saveCurrentSession(req);
      } catch {
        status = 503;
        body = { message: "Unable to save signup progress. Please try again." };
        req.session = null;
      } finally {
        // Multer never wrote to disk. Drop request references to sensitive buffers.
        for (const files of Object.values(req.files || {})) {
          for (const file of files) { file.buffer?.fill(0); delete file.buffer; }
        }
        delete req.files;
        if (req.body) delete req.body.identity_consent;
      }
      res.status(status).json(body);
      if (res.destroyed) req.releaseSignupLock();
    };
  }

  router.post("/signup", startLimit, emailSendLimit, action(async req => {
    const fullName = normalizeAuthFullName(req.body?.full_name);
    const email = normalizeAuthEmail(req.body?.email);
    const password = req.body?.password;
    if (!isValidAuthFullName(fullName)) throw fail(400, "Enter a valid full name.");
    if (!isValidAuthEmail(email)) throw fail(400, "Enter a valid email address.");
    if (!isValidNewAuthPassword(password)) throw fail(400, "Password must be between 8 and 128 characters and contain at least one non-whitespace character.");
    const existing = await query("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", [email]);
    if (existing.length) throw fail(409, "Email already exists.");
    delete req.session.pendingSignup;
    const state = { id: crypto.randomBytes(24).toString("hex"), fullName, email,
      passwordHash: await bcrypt.hash(password, 10), emailVerified: false, createdAt: now() };
    try { await sendCode(state); } catch { throw fail(503, "Unable to send the verification email. Please try again."); }
    req.session.pendingSignup = state;
    return { step: "email", message: "Enter the verification code sent to your email." };
  }));

  router.post("/signup/resend-email", otpLimit, emailSendLimit, action(async req => {
    const state = pending(req);
    if (state.emailVerified) return { step: "identity", message: "Email already verified." };
    if (now() < state.otpSentAt + 60000) throw fail(429, "Please wait one minute before requesting another code.");
    // Invalidate the previous code even if delivery fails.
    try { await sendCode(state); } catch {
      delete state.otpHash;
      throw fail(503, "Unable to send the verification email. Please try again.");
    }
    return { step: "email", message: "A new verification code has been sent." };
  }));

  router.post("/signup/verify-email", otpLimit, action(async req => {
    const state = pending(req);
    if (state.emailVerified) return { step: "identity", message: "Email verified." };
    if (!state.otpHash || now() >= state.otpExpiresAt) throw fail(400, "The code has expired. Request a new code.");
    if (state.otpAttempts >= 5) throw fail(429, "Too many incorrect codes. Request a new code after one minute.");
    state.otpAttempts += 1;
    const code = String(req.body?.code || "");
    const hash = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`${state.id}:${code}`).digest();
    if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(hash, Buffer.from(state.otpHash, "hex"))) throw fail(400, "The verification code is incorrect.");
    state.emailVerified = true;
    for (const key of ["otpHash", "otpExpiresAt", "otpAttempts", "otpSentAt"]) delete state[key];
    return { step: "identity", message: "Email verified. Continue to identity verification." };
  }));

  router.post("/signup/cancel", action(async req => {
    delete req.session.pendingSignup;
    return { message: "Signup cancelled." };
  }));

  router.post("/signup/verify-identity", identityIpLimit, identitySessionLimit, action(async req => {
    const state = pending(req, true); // Before parsing sensitive multipart uploads.
    const existing = await query("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", [state.email]);
    if (existing.length) { delete req.session.pendingSignup; throw fail(409, "Email already exists."); }
    try {
      await new Promise((resolve, reject) => memoryUpload(req, req.res, error => error ? reject(error) : resolve()));
    } catch (error) {
      if (["LIMIT_FIELD_COUNT", "LIMIT_FIELD_VALUE", "LIMIT_FIELD_KEY"].includes(error?.code)) {
        throw fail(400, CONSENT_MESSAGE);
      }
      throw fail(error?.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Submit exactly one JPEG or PNG ID and one selfie, up to 5 MB each.");
    }
    if (!req.is("multipart/form-data") || Object.keys(req.body || {}).length !== 1
        || req.body.identity_consent !== "1") {
      throw fail(400, CONSENT_MESSAGE);
    }
    delete req.body.identity_consent; // Never put consent in the session or forward it to Python.
    const government_id = req.files?.government_id?.[0];
    const selfie = req.files?.selfie?.[0];
    validateIdentityFile(government_id);
    validateIdentityFile(selfie);
    let result;
    try { result = await verify({ government_id, selfie }); } catch { throw fail(503, UNAVAILABLE); }
    if (result?.success !== true) throw fail(result?.code === "SERVICE_UNAVAILABLE" ? 503 : 422, result?.message || UNAVAILABLE);
    if (result.verified !== true || result.result !== "MATCH") {
      throw fail(422, "We couldn't verify that the selfie matches the photo on the submitted ID. Please check your ID and retake your selfie.");
    }
    pending(req, true); // Recheck expiry after inference.
    // Serialize final creation by normalized email, including across Node processes.
    await transact(async connection => {
      const duplicates = await txQuery(connection, "SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1 FOR UPDATE", [state.email]);
      if (duplicates.length) throw fail(409, "Email already exists.");
      await txQuery(connection,
        `INSERT INTO users (full_name, email, password, role, status)
         VALUES (?, ?, ?, 'customer', 'active')`,
        [state.fullName, state.email, state.passwordHash]);
    }, { advisoryLocks: [`signup:${fingerprint(state.email).slice(0, 56)}`] });
    delete req.session.pendingSignup;
    return { step: "complete", message: "Identity verified successfully. Signup successful." };
  }));

  return router;
}

module.exports = { createSignupRoutes, validateIdentityFile, MAX_IMAGE_BYTES };
